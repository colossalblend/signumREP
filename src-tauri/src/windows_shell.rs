//! Windows taskbar and WebView2 memory policy. Both work independently of the current route.
use super::{AppState, JobStatus};
use std::{sync::atomic::Ordering, time::Duration};
use tauri::{
    window::{ProgressBarState, ProgressBarStatus},
    AppHandle, Listener, Manager, WebviewWindow,
};
use tokio::sync::Notify;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows_core::Interface;

static CHANGED: Notify = Notify::const_new();

pub fn set_in_tray(window: &WebviewWindow, hidden: bool) {
    // A lower working-set target frees discardable renderer resources without
    // suspending IPC, waiting dialogs, or the native installation worker.
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core) = core.cast::<ICoreWebView2_19>() else {
            return;
        };
        let _ = core.SetMemoryUsageTargetLevel(if hidden {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        });
    });
    CHANGED.notify_one();
}

pub fn refresh(_: &AppHandle) {
    CHANGED.notify_one();
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Meter {
    Clear,
    Active(u64),
    Paused(u64),
}

// Waiting for an iPhone must not mask another job that can still progress.
fn meter<'a>(jobs: impl Iterator<Item = (&'a JobStatus, &'a str, f64, bool)>) -> Meter {
    let mut waiting = None;
    let mut active = None;
    for (status, phase, percent, paused) in jobs {
        if !matches!(status, JobStatus::Running | JobStatus::Queued) {
            continue;
        }
        let value = percent.round().clamp(1.0, 100.0) as u64;
        if paused || matches!(phase, "waiting_device" | "paused") {
            waiting = waiting.max(Some(value));
        } else if matches!(status, JobStatus::Running) {
            active = active.max(Some(value));
        }
    }
    active
        .map(Meter::Active)
        .or_else(|| waiting.map(Meter::Paused))
        .unwrap_or(Meter::Clear)
}

pub fn init(app: &AppHandle) {
    app.listen("install-progress", |_| CHANGED.notify_one());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let mut last = None;
        loop {
            CHANGED.notified().await;
            if state.background_mode.load(Ordering::Relaxed) {
                last = None;
                continue;
            }
            let next = {
                let jobs = state.jobs.lock().await;
                meter(jobs.values().map(|job| {
                    let paused = matches!(job.status, JobStatus::Running | JobStatus::Queued)
                        && super::download_is_paused(&job.id);
                    (&job.status, job.phase.as_str(), job.percent, paused)
                }))
            };
            if last == Some(next) {
                continue;
            }
            let (status, progress) = match next {
                Meter::Clear => (ProgressBarStatus::None, None),
                Meter::Active(n) => (ProgressBarStatus::Normal, Some(n)),
                Meter::Paused(n) => (ProgressBarStatus::Paused, Some(n)),
            };
            let Some(window) = app.get_webview_window("main") else {
                break;
            };
            if window
                .set_progress_bar(ProgressBarState {
                    status: Some(status),
                    progress,
                })
                .is_ok()
            {
                last = Some(next);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn taskbar_follows_running_work_then_waiting_then_clears() {
        let waiting = (&JobStatus::Running, "waiting_device", 86.0, false);
        let active = (&JobStatus::Running, "download", 42.6, false);
        let done = (&JobStatus::Done, "done", 100.0, false);
        assert_eq!(
            meter([waiting, done, active].into_iter()),
            Meter::Active(43)
        );
        assert_eq!(meter([done, waiting].into_iter()), Meter::Paused(86));
        assert_eq!(
            meter([done, (&JobStatus::Cancelled, "cancelled", 20.0, true)].into_iter()),
            Meter::Clear
        );
    }
}
