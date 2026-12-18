use super::*;

const FRESH: Duration = Duration::from_secs(60);
static DEVICE: StdMutex<Option<(Instant, DeviceInfo)>> = StdMutex::new(None);
static APPS: StdMutex<Option<(Instant, String, Vec<InstalledApp>)>> = StdMutex::new(None);
static READING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(super) fn catalog_ios(app: &AppHandle) -> Option<String> {
    let id = selected_device_udid(app);
    let guard = DEVICE.lock().ok()?;
    let (at, device) = guard.as_ref()?;
    if id.is_some_and(|id| id != device.udid) || at.elapsed() >= FRESH {
        return None;
    }
    device.product_version.clone()
}

pub(super) fn remember_apps(id: &str, apps: &[InstalledApp]) {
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
    } else if let Some(id) = selected {
        let tools = resolve_tool_paths(&app).ok()?;
        let probe = probe_device_on_links(
            &tools.ideviceinfo,
            Some(&id),
            selected_device_connection(&app) == "wifi",
        );
        idle(&app, probe).await.and_then(Result::ok)
    } else {
        let mut list = idle(&app, list_connected_devices_inner(&app)).await?.ok()?;
        if list.len() == 1 {
            list.pop()
        } else {
            None
        }
    };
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
    if selected_device_udid(&app).is_some_and(|id| id != udid) {
        return None;
    }
    if let Some((_, _, apps)) = APPS
        .lock()
        .ok()?
        .as_ref()
        .filter(|(at, id, _)| id == &udid && at.elapsed() < FRESH)
    {
        return Some(apps.clone());
    }
    let probe = tokio::time::timeout(
        Duration::from_secs(8),
        list_apps_for_device(&app, Some(&udid)),
    );
    idle(&app, probe).await?.ok()?.ok()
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
