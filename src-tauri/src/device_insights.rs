use super::*;
use wifi_sync::DeviceLinks;

const FRESH: Duration = Duration::from_secs(60);
static DEVICE: StdMutex<Option<(Instant, DeviceInfo)>> = StdMutex::new(None);
static APPS: StdMutex<Option<(Instant, String, Vec<InstalledApp>)>> = StdMutex::new(None);
static READING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static UNAVAILABLE: StdMutex<Option<(Instant, DeviceLinks)>> = StdMutex::new(None);

fn live_target<'a>(links: &'a [DeviceLinks], selected: Option<&str>) -> Option<&'a DeviceLinks> {
    let mut matching = links.iter().filter(|link| link.reachable()
        && is_usable_device_udid(&link.udid)
        && selected.is_none_or(|id| id.eq_ignore_ascii_case(&link.udid)));
    let link = matching.next()?;
    matching.next().is_none().then_some(link)
}

pub(super) fn invalidate_disconnected(links: &[DeviceLinks]) {
    if let Ok(mut cache) = DEVICE.lock() {
        if cache.as_ref().is_some_and(|(_, d)| live_target(links, Some(&d.udid)).is_none()) {
            *cache = None;
        }
    }
    if let Ok(mut cache) = APPS.lock() {
        if cache.as_ref().is_some_and(|(_, id, _)| live_target(links, Some(id)).is_none()) {
            *cache = None;
        }
    }
    if let Ok(mut failed) = UNAVAILABLE.lock() {
        if failed.as_ref().is_some_and(|(_, link)| !links.contains(link)) { *failed = None; }
    }
}

// Background reads share the catalog cache; manual checks and pre-install
// snapshots always go directly to the chosen phone.
pub(super) async fn background_apps(app: &AppHandle) -> Result<Vec<InstalledApp>, String> {
    if demo_active() { return Ok(Vec::new()); }
    let links = app.state::<AppState>().queue.devices().await?;
    let selected = selected_device_udid(app);
    let link = live_target(&links, selected.as_deref()).ok_or_else(device_not_found_message)?;
    probe_apps(app.clone(), link.udid.clone()).await.ok_or_else(device_not_found_message)
}

pub(super) fn catalog_ios(app: &AppHandle) -> Option<String> {
    let id = selected_device_udid(app);
    let guard = DEVICE.lock().ok()?;
    let (at, device) = guard.as_ref()?;
    if id.is_some_and(|id| !id.eq_ignore_ascii_case(&device.udid)) || at.elapsed() >= FRESH {
        return None;
    }
    device.product_version.clone()
}

pub(super) fn remember_apps(id: &str, apps: &[InstalledApp]) {
    if let Ok(mut failed) = UNAVAILABLE.lock() {
        if failed.as_ref().is_some_and(|(_, link)| link.udid.eq_ignore_ascii_case(id)) { *failed = None; }
    }
    if let Ok(mut cache) = APPS.lock() {
        *cache = Some((Instant::now(), id.into(), apps.to_vec()));
    }
}

pub(super) fn forget_apps() {
    if let Ok(mut cache) = APPS.lock() {
        *cache = None;
    }
}

// Dropping the probe cancels its kill_on_drop child; never hold the job lock across I/O.
pub(super) async fn idle<T>(
    app: &AppHandle,
    probe: impl std::future::Future<Output = T>,
) -> Option<T> {
    let state = app.state::<AppState>();
    tokio::pin!(probe);
    loop {
        if state.jobs.lock().await.values().any(|job| {
            job.kind != "export"
                && matches!(job.status, JobStatus::Running)
                && !matches!(
                    job.phase.as_str(),
                    "download" | "waiting_device" | "verifying" | "purchase"
                )
        }) {
            return None;
        }
        tokio::select! {
            biased;
            _ = tokio::time::sleep(Duration::from_millis(100)) => (),
            result = &mut probe => return Some(result),
        }
    }
}

#[tauri::command]
pub(super) async fn catalog_device(
    app: AppHandle,
    requests: State<'_, CatalogRequests>,
    request_id: String,
) -> Result<Option<DeviceInfo>, String> {
    requests
        .run(request_id, async { Ok(probe_catalog_device(app).await) })
        .await
}

async fn probe_catalog_device(app: AppHandle) -> Option<DeviceInfo> {
    // Opening the catalog must not switch the target of an installation.
    let selected = selected_device_udid(&app);
    let device = if demo_active() {
        Some(demo_device())
    } else {
        let links = app.state::<AppState>().queue.devices().await.ok()?;
        let link = live_target(&links, selected.as_deref())?;
        let tools = resolve_tool_paths(&app).ok()?;
        let probe = probe_device_on_links(
            &tools.ideviceinfo,
            Some(&link.udid),
            !link.usb || (link.wifi && selected_device_connection(&app) == "wifi"),
        );
        idle(&app, probe).await.and_then(Result::ok)
    };
    if let Some(info) = device.as_ref() { device_recovery::log_device(info); }
    if let Ok(mut cache) = DEVICE.lock() {
        *cache = device.clone().map(|d| (Instant::now(), d));
    }
    device
}

#[tauri::command]
pub(super) async fn catalog_installed_apps(
    app: AppHandle,
    udid: String,
    requests: State<'_, CatalogRequests>,
    request_id: String,
) -> Result<Option<Vec<InstalledApp>>, String> {
    requests
        .run(request_id, async { Ok(probe_apps(app, udid).await) })
        .await
}

async fn probe_apps(app: AppHandle, udid: String) -> Option<Vec<InstalledApp>> {
    if demo_active() || !is_usable_device_udid(&udid) {
        return None;
    }
    let _guard = READING.lock().await;
    if selected_device_udid(&app).is_some_and(|id| !id.eq_ignore_ascii_case(&udid)) {
        return None;
    }
    let links = app.state::<AppState>().queue.devices().await.ok()?;
    let link = live_target(&links, Some(&udid))?;
    if UNAVAILABLE.lock().ok()?.as_ref().is_some_and(|(at, failed)| failed == link && at.elapsed() < Duration::from_secs(30)) {
        return None;
    }
    if let Some((_, _, apps)) = APPS
        .lock()
        .ok()?
        .as_ref()
        .filter(|(at, id, _)| id.eq_ignore_ascii_case(&udid) && at.elapsed() < FRESH)
    {
        return Some(apps.clone());
    }
    let probe = tokio::time::timeout(
        Duration::from_secs(8),
        list_apps_on_link(&app, Some(&udid), !link.usb || (link.wifi && selected_device_connection(&app) == "wifi")),
    );
    match idle(&app, probe).await? {
        Ok(Ok(apps)) => Some(apps),
        _ => {
            *UNAVAILABLE.lock().ok()? = Some((Instant::now(), link.clone()));
            None
        }
    }
}

#[cfg(test)]
#[test]
fn background_reads_require_a_live_unambiguous_target() {
    let a = "00008030-00000000000000AA";
    let b = "00008030-00000000000000BB";
    let links = wifi_sync::fold_links([(a, false), (b, true)]);
    assert!(live_target(&[], Some(a)).is_none());
    assert!(live_target(&links, None).is_none());
    assert!(live_target(&links[1..], Some(a)).is_none());
    assert!(live_target(&links, Some(&b.to_ascii_lowercase())).unwrap().wifi);
    assert!(live_target(&links[..1], None).unwrap().usb);
}

#[derive(Debug, PartialEq, Serialize)]
pub(super) struct Storage {
    total: u64,
    free: u64,
}

fn storage(output: &str) -> Option<Storage> {
    let fields = parse_key_values(output);
    let total = fields.get("TotalDiskCapacity")?.parse().ok()?;
    let free = fields
        .get("TotalDataAvailable")
        .or_else(|| fields.get("AmountDataAvailable"))?
        .parse()
        .ok()?;
    (total > 0 && free <= total).then_some(Storage { total, free })
}

#[tauri::command]
pub(super) async fn device_storage(
    app: AppHandle,
    udid: String,
    connection: String,
    requests: State<'_, CatalogRequests>,
    request_id: String,
) -> Result<Option<Storage>, String> {
    requests
        .run(request_id, async {
            Ok(probe_storage(app, udid, connection).await)
        })
        .await
}

async fn probe_storage(app: AppHandle, udid: String, connection: String) -> Option<Storage> {
    if demo_active() || !is_usable_device_udid(&udid) {
        return None;
    }
    let tools = resolve_tool_paths(&app).ok()?;
    let mut args = vec![
        "-u".into(),
        udid,
        "-q".into(),
        "com.apple.disk_usage".into(),
    ];
    for network in [false, true] {
        if connection != "both" && network != matches!(connection.as_str(), "wifi" | "network") {
            continue;
        }
        if network {
            args.push("-n".into());
        }
        let probe = run_process_raw_error(&tools.ideviceinfo, &args, Duration::from_secs(4), None);
        if let Some(usage) = idle(&app, probe)
            .await?
            .ok()
            .and_then(|output| storage(&output))
        {
            return Some(usage);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disk_usage_requires_consistent_byte_counts() {
        let read = |s: &str| storage(&format!("TotalDiskCapacity: 128000000000\n{s}"));
        assert_eq!(
            read("TotalDataAvailable: 60000000000"),
            Some(Storage {
                total: 128000000000,
                free: 60000000000
            })
        );
        assert_eq!(read("TotalDataAvailable: 0").unwrap().free, 0);
        assert_eq!(read("AmountDataAvailable: 42").unwrap().free, 42);
        for bad in [
            "",
            "TotalDataCapacity: 1",
            "TotalDataAvailable: -1",
            "TotalDataAvailable: 128000000001",
        ] {
            assert_eq!(read(bad), None);
        }
        assert_eq!(storage("TotalDiskCapacity: 0\nTotalDataAvailable: 0"), None);
    }

    #[test]
    fn build_number_is_not_a_release_version() {
        let apps = apps_from_plist(
            r#"<plist version="1.0"><array><dict><key>CFBundleIdentifier</key><string>com.example.app</string><key>CFBundleVersion</key><string>1024</string></dict></array></plist>"#,
        );
        assert_eq!(apps[0].version.as_deref(), Some("1024"));
        assert_eq!(apps[0].marketing_version, None);
    }
}
