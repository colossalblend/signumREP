use super::*;
use wifi_sync::DeviceLinks;

// Every consumer sees the same short-lived snapshot. A failed service query must
// never look like an unplug event or cause each waiting job to start the service.
impl InstallQueue {
    pub(super) async fn devices(&self) -> Result<Vec<DeviceLinks>, String> {
        let mut cache = self.links.lock().await;
        if let Some((at, result)) = cache.as_ref() {
            let ttl = if result.is_ok() { 1 } else { 5 };
            if at.elapsed() < Duration::from_secs(ttl) {
                return result.clone();
            }
        }
        let result = read_with_retry(read_links, recover_service).await;
        if let Ok(links) = &result {
            device_insights::invalidate_disconnected(links);
        }
        *cache = Some((Instant::now(), result.clone()));
        result
    }
}

async fn read_links() -> Result<Vec<DeviceLinks>, String> {
    tokio::time::timeout(Duration::from_secs(2), wifi_sync::device_links())
        .await.map_err(|_| "usbmuxd: timeout".to_string())?
}

fn has_link(links: &[DeviceLinks], udid: &str, network: bool) -> bool {
    links.iter().any(|d| d.udid.eq_ignore_ascii_case(udid) && if network { d.wifi } else { d.usb })
}

pub(super) async fn ready_to_dispatch(udid: &str, network: bool) -> bool {
    // Bypass the one-second cache at the last safe point before submission.
    read_links().await.is_ok_and(|links| has_link(&links, udid, network))
}

async fn read_with_retry<F, R>(mut read: impl FnMut() -> F, recover: impl FnOnce() -> R) -> Result<Vec<DeviceLinks>, String>
where
    F: std::future::Future<Output = Result<Vec<DeviceLinks>, String>>,
    R: std::future::Future<Output = ()>,
{
    match read().await {
        Ok(links) => Ok(links),
        Err(_) => {
            diag_log::note("device", "usbmuxd: list failed, retrying");
            recover().await;
            let result = read().await;
            diag_log::note("device", if result.is_ok() { "usbmuxd: recovered" } else { "usbmuxd: unavailable" });
            result
        }
    }
}

async fn recover_service() {
    #[cfg(windows)]
    {
        static LAST_START: StdMutex<Option<Instant>> = StdMutex::new(None);
        let start = {
            let mut last = LAST_START.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let due = last.is_none_or(|at| at.elapsed() >= Duration::from_secs(30));
            if due { *last = Some(Instant::now()); }
            due
        };
        if start {
            // Only request a start. Never stop a running service during an install.
            if tokio::task::spawn_blocking(ensure_apple_mobile_device_service).await.is_err() {
                diag_log::note("device", "AMDS: start task failed");
            }
        }
    }
    tokio::time::sleep(Duration::from_millis(if cfg!(windows) { 1500 } else { 500 })).await;
}

#[tauri::command]
pub(super) async fn device_links(app: AppHandle) -> Result<Vec<DeviceLinks>, String> {
    if demo_active() {
        return Ok(vec![DeviceLinks { udid: demo_device().udid, usb: true, wifi: false }]);
    }
    app.state::<AppState>().queue.devices().await.map_err(|_| usbmuxd_missing_message())
}

#[derive(serde::Serialize)]
pub(super) struct ConnectionReport {
    windows: bool,
    service: String,
    driver: String,
    reachable: bool,
    count: usize,
    usb: Option<bool>,
    wifi: Option<bool>,
    trust: &'static str,
}

fn diagnostic_target<'a>(links: &'a [DeviceLinks], selected: Option<&str>) -> Option<&'a DeviceLinks> {
    match selected {
        Some(id) => links.iter().find(|link| link.udid.eq_ignore_ascii_case(id)),
        None if links.len() == 1 => links.first(),
        None => None,
    }
}

#[cfg(any(windows, test))]
fn stack_status(output: &[u8]) -> Option<(String, String)> {
    let (service, driver) = std::str::from_utf8(output).ok()?.trim().split_once('|')?;
    if !matches!(service, "running" | "stopped" | "missing" | "unknown" | "paused" | "startpending" | "stoppending" | "continuepending" | "pausepending")
        || !matches!(driver, "ok" | "error" | "absent" | "unknown") {
        return None;
    }
    Some((service.into(), driver.into()))
}

#[test]
fn stack_status_rejects_partial_or_mixed_output() {
    assert_eq!(stack_status(b"running|absent\r\n"), Some(("running".into(), "absent".into())));
    assert_eq!(stack_status(b"stopped|error"), Some(("stopped".into(), "error".into())));
    for bad in ["", "stopped", "stopped|", "warning\nrunning|ok", "running|ok|extra"] {
        assert!(stack_status(bad.as_bytes()).is_none());
    }
}

#[cfg(windows)]
async fn apple_stack(start: bool) -> Result<(String, String), String> {
    let script = r#"
$ErrorActionPreference = 'Stop'
$service = 'unknown'
$driver = 'unknown'
try {
    $item = Get-Service | Where-Object { $_.Name -eq 'Apple Mobile Device Service' }
    if (!$item) { $service = 'missing' }
    else {
        if ($env:SIGNUM_START_AMDS -eq '1' -and $item.Status -eq 'Stopped') {
            Start-Service -InputObject $item
            $item.Refresh()
        }
        $service = $item.Status.ToString().ToLowerInvariant()
    }
} catch { $service = 'unknown' }
try {
    $nodes = @(Get-CimInstance Win32_PnPEntity -Filter "Present = TRUE" | Where-Object {
        $_.Service -like 'usbaapl*' -or $_.Name -like 'Apple Mobile Device USB*'
    })
    if (!$nodes.Count) { $driver = 'absent' }
    elseif ($nodes | Where-Object { $null -ne $_.ConfigManagerErrorCode -and $_.ConfigManagerErrorCode -ne 0 }) { $driver = 'error' }
    elseif (!($nodes | Where-Object { $null -eq $_.ConfigManagerErrorCode })) { $driver = 'ok' }
} catch { $driver = 'unknown' }
Write-Output "$service|$driver"
"#;
    let root = std::env::var_os("SystemRoot").ok_or("Не найден системный каталог Windows.")?;
    let mut command = Command::new(std::path::PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    command.args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("SIGNUM_START_AMDS", if start { "1" } else { "0" })
        .creation_flags(0x0800_0000).kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(10), command.output()).await;
    let (service, driver) = match output {
        Ok(Ok(out)) if out.status.success() => stack_status(&out.stdout),
        _ => None,
    }.unwrap_or_else(|| ("unknown".into(), "unknown".into()));
    if start && service != "running" {
        return Err("Запуск не подтверждён. Откройте «Службы» Windows, проверьте Apple Mobile Device Service и повторите диагностику.".into());
    }
    Ok((service, driver))
}

async fn check_trust(app: &AppHandle, target: &DeviceLinks) -> &'static str {
    if !target.usb || !is_usable_device_udid(&target.udid) { return "unknown"; }
    let Ok(tools) = resolve_tool_paths(app) else { return "tools"; };
    let path = tools.idevicepair.clone();
    if !matches!(tokio::task::spawn_blocking(move || tool_available(&path)).await, Ok(true)) {
        return "tools";
    }
    let args = ["-u".into(), target.udid.clone(), "validate".into()];
    let probe = run_process_raw_error(&tools.idevicepair, &args, Duration::from_secs(6), None);
    match device_insights::idle(app, probe).await {
        Some(Ok(_)) => "verified",
        Some(Err(error)) if is_trust_dialog_pair_error(&error) => "pending",
        Some(Err(_)) => "unconfirmed",
        None => "busy",
    }
}

#[tauri::command]
pub(super) async fn diagnose_device(app: AppHandle, udid: Option<String>, start_service: bool) -> Result<ConnectionReport, String> {
    if demo_active() || udid.as_deref().is_some_and(|id| !is_usable_device_udid(id)) {
        return Err("Для проверки выберите реальное устройство.".into());
    }
    #[cfg(windows)]
    let (service, driver) = apple_stack(start_service).await?;
    #[cfg(not(windows))]
    let (service, driver) = if start_service {
        return Err("Запуск службы доступен только в Windows.".into());
    } else { (String::new(), String::new()) };
    // Не вызываем автоматическое восстановление при ручной проверке.
    let result = read_links().await;
    let reachable = result.is_ok();
    let links = result.unwrap_or_default();
    let target = diagnostic_target(&links, udid.as_deref());
    let trust = match target {
        Some(link) => check_trust(&app, link).await,
        None => "unknown",
    };
    Ok(ConnectionReport {
        windows: cfg!(windows), service, driver, reachable, count: links.len(),
        usb: target.map(|link| link.usb), wifi: target.map(|link| link.wifi), trust,
    })
}

#[test]
fn diagnostics_never_substitute_another_phone() {
    let links = [
        DeviceLinks { udid: "A".into(), usb: true, wifi: false },
        DeviceLinks { udid: "B".into(), usb: false, wifi: true },
    ];
    assert!(diagnostic_target(&[], None).is_none());
    assert!(diagnostic_target(&links, None).is_none());
    assert!(diagnostic_target(&links[..1], Some("B")).is_none());
    assert!(diagnostic_target(&links[..1], None).unwrap().usb);
    assert!(diagnostic_target(&links, Some("b")).unwrap().wifi);
}

pub(super) fn verify_identity(expected: Option<&str>, actual: &DeviceInfo) -> Result<(), String> {
    if !is_usable_device_udid(&actual.udid) || expected.is_some_and(|id| !actual.udid.eq_ignore_ascii_case(id)) {
        return Err("Ответил другой iPhone или не удалось проверить устройство. Повторите поиск.".into());
    }
    Ok(())
}

fn description(device: &DeviceInfo) -> String {
    static MODEL: OnceLock<Regex> = OnceLock::new();
    static VERSION: OnceLock<Regex> = OnceLock::new();
    let model = MODEL.get_or_init(|| Regex::new(r"^(?:iPhone|iPad|iPod)[0-9]{1,3},[0-9]{1,3}$").unwrap());
    let version = VERSION.get_or_init(|| Regex::new(r"^[0-9]{1,3}(?:\.[0-9]{1,3}){1,3}$").unwrap());
    let model = device.product_type.as_deref().filter(|v| model.is_match(v)).unwrap_or("unknown");
    let ios = device.product_version.as_deref().filter(|v| version.is_match(v)).unwrap_or("unknown");
    let link = match device.connection.as_str() { "usb" | "wifi" | "both" => &device.connection[..], _ => "unknown" };
    format!("model={model} ios={ios} link={link}")
}

pub(super) fn log_device(device: &DeviceInfo) {
    if diag_log::is_active() { diag_log::note("device", &description(device)); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn recovery_reopens_service_once_but_empty_is_success() {
        for (first, second, expected) in [(true, true, 0), (false, true, 1), (false, false, 1)] {
            let mut retries = 0;
            let mut replies = [first, second].into_iter();
            let result = read_with_retry(|| std::future::ready(if replies.next().unwrap() {
                Ok(vec![])
            } else { Err("service unavailable".into()) }), || {
                retries += 1;
                std::future::ready(())
            }).await;
            assert_eq!(retries, expected);
            assert_eq!(result.is_ok(), first || second);
        }
    }

    #[test]
    fn before_dispatch_requires_the_requested_phone_and_link() {
        let a = "00008030-00000000000000AA";
        let b = "00008030-00000000000000BB";
        let links = wifi_sync::fold_links([(a, true), (b, false)]);
        assert!(!has_link(&[], a, false));
        assert!(!has_link(&links, a, false));
        assert!(has_link(&links, a, true));
        assert!(has_link(&wifi_sync::fold_links([(a, false)]), a, false));
    }

    #[test]
    fn identity_and_diagnostics_exclude_personal_device_data() {
        let mut device = demo_device();
        device.udid = "00008030-00000000000000AB".into();
        device.device_name = Some("private".into());
        device.product_type = Some("iPhone15,4".into());
        device.product_version = Some("18.5.1".into());
        device.connection = "usb".into();
        assert!(verify_identity(Some("00008030-00000000000000ab"), &device).is_ok());
        assert!(verify_identity(Some("00008030-00000000000000AC"), &device).is_err());
        assert_eq!(description(&device), "model=iPhone15,4 ios=18.5.1 link=usb");
        device.product_type = device.device_name.clone();
        device.product_version = Some(device.udid.clone());
        assert_eq!(description(&device), "model=unknown ios=unknown link=usb");
    }
}
