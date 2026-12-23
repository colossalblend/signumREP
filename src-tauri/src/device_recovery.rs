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
