//! Разговор с iPhone через usbmuxd: lockdown, installation_proxy, mobilebackup2.
//!
//! usbmuxd — это служба Apple Mobile Device (Windows, порт 27015), системный
//! usbmuxd на macOS (`/var/run/usbmuxd`) и демон usbmuxd на Linux — те же, через
//! которые работают ideviceinstaller и iTunes/Finder. Сопряжение («Доверять
//! этому компьютеру») берётся оттуда же.
//!
//! mobilebackup2 запускается с EscrowBag из записи сопряжения, как делает
//! Apple (`AMDeviceSecureStartService`): без него iOS не откроет защищённые
//! данными классы, и восстановление падает с MBErrorDomain 208.

use idevice::{
    mobilebackup2::{BackupDelegate, BackupProgress, DirEntryInfo, FsBackupDelegate, MobileBackup2Client, RestoreOptions},
    installation_proxy::InstallationProxyClient,
    lockdown::LockdownClient,
    pairing_file::PairingFile,
    provider::{IdeviceProvider, UsbmuxdProvider},
    usbmuxd::{Connection, UsbmuxdAddr},
    IdeviceError, IdeviceService,
};
use std::future::Future;
use std::io::{Read, Write};
use std::path::Path;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const LABEL: &str = "signum";

pub struct Device {
    pub udid: String,
    provider: UsbmuxdProvider,
    pairing: PairingFile,
}

#[derive(Debug, Clone, Default)]
pub struct DeviceFacts {
    pub product_version: Option<String>,
    pub product_type: Option<String>,
    pub device_name: Option<String>,
    /// Включено «Шифровать локальную копию».
    pub will_encrypt: bool,
}

#[derive(Debug, Clone, Default)]
pub struct AppFacts {
    pub name: Option<String>,
    pub version: Option<String>,
    pub build: Option<String>,
    /// Группы из entitlements / GroupContainers. `None` — iOS не сообщила.
    pub groups: Option<Vec<String>>,
}

fn usbmuxd_addr() -> UsbmuxdAddr {
    UsbmuxdAddr::from_env_var().unwrap_or_default()
}

fn device_error(e: IdeviceError) -> String {
    let text = e.to_string();
    let lower = text.to_ascii_lowercase();
    if lower.contains("password protected") || lower.contains("passcode") || lower.contains("locked") {
        return "iPhone заблокирован. Разблокируйте экран и повторите.".into();
    }
    if lower.contains("pair") || lower.contains("invalidhostid") || lower.contains("invalid host") {
        return "iPhone не доверяет этому компьютеру. Переподключите кабель и нажмите «Доверять» на телефоне.".into();
    }
    format!("Не удалось связаться с iPhone: {text}")
}

/// Найти iPhone по UDID (USB предпочтительнее Wi-Fi) или первый подключённый.
pub async fn connect(udid: Option<&str>) -> Result<Device, String> {
    let addr = usbmuxd_addr();
    let mut mux = addr.connect(0).await.map_err(|_| {
        "Служба подключения iPhone не отвечает (Apple Mobile Device / usbmuxd). \
         Проверьте, что iPhone подключён и Signum видит его на странице «Устройства»."
            .to_string()
    })?;
    let devices = mux.get_devices().await.map_err(device_error)?;
    let pick = |want_usb: bool| {
        devices.iter().find(|d| {
            udid.is_none_or(|u| d.udid == u) && (matches!(d.connection_type, Connection::Usb) == want_usb)
        })
    };
    let device = pick(true)
        .or_else(|| pick(false))
        .cloned()
        .ok_or("iPhone не найден. Подключите его кабелем, разблокируйте и нажмите «Доверять».")?;
    let provider = device.to_provider(addr, LABEL);
    let pairing = provider
        .get_pairing_file()
        .await
        .map_err(|_| "Нет записи сопряжения с iPhone. Переподключите кабель и нажмите «Доверять» на телефоне.".to_string())?;
    Ok(Device {
        udid: device.udid,
        provider,
        pairing,
    })
}

fn preview_png(bytes: &[u8]) -> bool {
    bytes.len() <= 16 * 1024 * 1024 && bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
}

pub async fn preview(udid: &str) -> Option<(&'static str, Vec<u8>)> {
    use idevice::{screenshotr::ScreenshotService, springboardservices::SpringBoardServicesClient};
    use tokio::time::timeout;

    let dev = connect(Some(udid)).await.ok()?;
    let capture = async {
        let mut service = ScreenshotService::connect(&dev.provider).await?;
        service.take_screenshot().await
    };
    if let Ok(Ok(bytes)) = timeout(Duration::from_millis(1500), capture).await {
        if preview_png(&bytes) {
            return Some(("screenshot", bytes));
        }
    }

    let mut board = SpringBoardServicesClient::connect(&dev.provider).await.ok()?;
    if let Ok(bytes) = board.get_home_screen_wallpaper_preview_pngdata().await {
        if preview_png(&bytes) {
            return Some(("home", bytes));
        }
    }
    let bytes = board.get_lock_screen_wallpaper_preview_pngdata().await.ok()?;
    preview_png(&bytes).then_some(("lock", bytes))
}

async fn lockdown(dev: &Device) -> Result<LockdownClient, String> {
    let mut client = LockdownClient::connect(&dev.provider).await.map_err(device_error)?;
    client.start_session(&dev.pairing).await.map_err(device_error)?;
    Ok(client)
}

fn value_string(v: Option<plist::Value>) -> Option<String> {
    v.and_then(|v| v.as_string().map(str::to_string)).filter(|s| !s.trim().is_empty())
}

pub async fn facts(dev: &Device) -> Result<DeviceFacts, String> {
    let mut ld = lockdown(dev).await?;
    let product_version = value_string(ld.get_value(Some("ProductVersion"), None).await.ok());
    let product_type = value_string(ld.get_value(Some("ProductType"), None).await.ok());
    let device_name = value_string(ld.get_value(Some("DeviceName"), None).await.ok());
    let will_encrypt = ld
        .get_value(Some("WillEncrypt"), Some("com.apple.mobile.backup"))
        .await
        .ok()
        .and_then(|v| v.as_boolean())
        .unwrap_or(false);
    Ok(DeviceFacts {
        product_version,
        product_type,
        device_name,
        will_encrypt,
    })
}

fn string_list(v: Option<&plist::Value>) -> Vec<String> {
    v.and_then(plist::Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_string().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// Сведения о приложении на iPhone. `Ok(None)` — не установлено.
pub async fn app_facts(dev: &Device, bundle_id: &str) -> Result<Option<AppFacts>, String> {
    let mut client = InstallationProxyClient::connect(&dev.provider).await.map_err(device_error)?;
    let apps = client
        .get_apps(Some("Any"), Some(vec![bundle_id.to_string()]))
        .await
        .map_err(device_error)?;
    let Some(info) = apps.get(bundle_id).and_then(plist::Value::as_dictionary) else {
        return Ok(None);
    };
    if info.get("IsPlaceholder").and_then(plist::Value::as_boolean) == Some(true) {
        return Ok(None);
    }
    let text = |k: &str| info.get(k).and_then(plist::Value::as_string).map(str::to_string);
    let mut groups: Vec<String> = info
        .get("GroupContainers")
        .and_then(plist::Value::as_dictionary)
        .map(|d| d.keys().cloned().collect())
        .unwrap_or_default();
    if let Some(ent) = info.get("Entitlements").and_then(plist::Value::as_dictionary) {
        groups.extend(string_list(ent.get("com.apple.security.application-groups")));
    }
    groups.sort();
    groups.dedup();
    let reported = info.contains_key("GroupContainers") || info.contains_key("Entitlements");
    Ok(Some(AppFacts {
        name: text("CFBundleDisplayName").or_else(|| text("CFBundleName")),
        version: text("CFBundleShortVersionString"),
        build: text("CFBundleVersion"),
        groups: reported.then_some(groups),
    }))
}

async fn backup_client(dev: &Device) -> Result<MobileBackup2Client, String> {
    let mut ld = LockdownClient::connect(&dev.provider).await.map_err(device_error)?;
    let legacy = ld.start_session(&dev.pairing).await.map_err(device_error)?;
    let (port, ssl) = ld
        .start_service_with_escrow("com.apple.mobilebackup2", dev.pairing.escrow_bag.clone())
        .await
        .map_err(device_error)?;
    let mut idevice = dev.provider.connect(port).await.map_err(device_error)?;
    if ssl {
        idevice.start_session(&dev.pairing, legacy).await.map_err(device_error)?;
    }
    idevice.set_udid(dev.udid.clone());
    MobileBackup2Client::from_stream(idevice).await.map_err(device_error)
}

/// Делегат файловой системы с передачей прогресса наружу.
struct ProgressDelegate {
    inner: FsBackupDelegate,
    progress: tokio::sync::watch::Sender<f64>,
}

type Fut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

impl BackupDelegate for ProgressDelegate {
    fn get_free_disk_space(&self, path: &Path) -> u64 {
        self.inner.get_free_disk_space(path)
    }
    fn open_file_read<'a>(&'a self, path: &'a Path) -> Fut<'a, Result<Box<dyn Read + Send>, IdeviceError>> {
        self.inner.open_file_read(path)
    }
    fn create_file_write<'a>(&'a self, path: &'a Path) -> Fut<'a, Result<Box<dyn Write + Send>, IdeviceError>> {
        self.inner.create_file_write(path)
    }
    fn create_dir_all<'a>(&'a self, path: &'a Path) -> Fut<'a, Result<(), IdeviceError>> {
        self.inner.create_dir_all(path)
    }
    fn remove<'a>(&'a self, path: &'a Path) -> Fut<'a, Result<(), IdeviceError>> {
        self.inner.remove(path)
    }
    fn rename<'a>(&'a self, from: &'a Path, to: &'a Path) -> Fut<'a, Result<(), IdeviceError>> {
        self.inner.rename(from, to)
    }
    fn copy<'a>(&'a self, src: &'a Path, dst: &'a Path) -> Fut<'a, Result<(), IdeviceError>> {
        self.inner.copy(src, dst)
    }
    fn exists<'a>(&'a self, path: &'a Path) -> Fut<'a, bool> {
        self.inner.exists(path)
    }
    fn is_dir<'a>(&'a self, path: &'a Path) -> Fut<'a, bool> {
        self.inner.is_dir(path)
    }
    fn list_dir<'a>(&'a self, path: &'a Path) -> Fut<'a, Result<Vec<DirEntryInfo>, IdeviceError>> {
        self.inner.list_dir(path)
    }
    fn on_progress(&self, progress: BackupProgress) {
        if progress.overall_progress >= 0.0 {
            self.progress.send_replace(progress.overall_progress.clamp(0.0, 100.0));
        }
    }
}

/// Итог DeviceLink: `ErrorCode` 0 или отсутствует — успех.
pub fn final_status_error(result: Option<&plist::Dictionary>, action: &str) -> Option<String> {
    let dict = result?;
    let code = dict
        .get("ErrorCode")
        .and_then(|v| v.as_signed_integer().or_else(|| v.as_unsigned_integer().map(|u| u as i64)))
        .unwrap_or(0);
    if code == 0 {
        return None;
    }
    let desc = dict
        .get("ErrorDescription")
        .and_then(plist::Value::as_string)
        .unwrap_or("")
        .to_string();
    Some(friendly_backup_error(action, code, &desc))
}

pub fn friendly_backup_error(action: &str, code: i64, desc: &str) -> String {
    let lower = desc.to_ascii_lowercase();
    if lower.contains("find my") || lower.contains("fmip") || lower.contains("findmy") || code == 211 {
        return "iPhone не разрешает восстановление, пока включён «Локатор». Отключите «Найти iPhone» \
                (Настройки → ваше имя → Локатор → Найти iPhone), повторите и затем включите обратно."
            .into();
    }
    if lower.contains("passcode") || lower.contains("locked") || code == 208 {
        return "iPhone заблокирован или не подтвердил операцию кодом-паролем. Разблокируйте экран, \
                введите код-пароль на телефоне, если он спросит, и повторите."
            .into();
    }
    if lower.contains("space") || code == 105 {
        return format!("Не хватает места для {action} (на компьютере или iPhone). Освободите место и повторите.");
    }
    if lower.contains("password") || lower.contains("encrypt") {
        return format!("iPhone отказал: нужен пароль резервных копий ({desc}).");
    }
    if desc.is_empty() {
        format!("iPhone прервал {action} (код {code}).")
    } else {
        format!("iPhone прервал {action}: {desc} (код {code}).")
    }
}

async fn run_with_cancel<T>(
    fut: impl Future<Output = Result<T, String>>,
    cancel: Arc<AtomicBool>,
) -> Result<T, String> {
    tokio::pin!(fut);
    loop {
        tokio::select! {
            r = &mut fut => return r,
            _ = tokio::time::sleep(Duration::from_millis(400)) => {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Отменено".into());
                }
            }
        }
    }
}

/// Резервная копия iPhone в `root/<udid>/` (инкрементальная, если там уже есть
/// прошлая). Прогресс 0..100 — в `progress`.
pub async fn backup(
    dev: &Device,
    root: &Path,
    progress: tokio::sync::watch::Sender<f64>,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let mut client = backup_client(dev).await?;
    let delegate = ProgressDelegate {
        inner: FsBackupDelegate,
        progress,
    };
    let udid = dev.udid.clone();
    let result = run_with_cancel(
        async {
            client
                .backup_from_path(root, Some(&udid), None, &delegate)
                .await
                .map_err(|e| format!("Резервное копирование прервалось: {}", device_error(e)))
        },
        cancel,
    )
    .await?;
    let _ = client.disconnect().await;
    if let Some(err) = final_status_error(result.as_ref(), "резервное копирование") {
        return Err(err);
    }
    Ok(())
}

/// Восстановить из `root/<udid>/` (собранная разреженная копия). iPhone
/// перезагрузится, если `reboot`.
pub async fn restore(
    dev: &Device,
    root: &Path,
    reboot: bool,
    progress: tokio::sync::watch::Sender<f64>,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let mut client = backup_client(dev).await?;
    let delegate = ProgressDelegate {
        inner: FsBackupDelegate,
        progress,
    };
    let options = RestoreOptions::new()
        .with_reboot(reboot)
        .with_copy(true)
        .with_preserve_settings(true)
        .with_system_files(false)
        .with_remove_items_not_restored(false);
    let udid = dev.udid.clone();
    let result = run_with_cancel(
        async {
            client
                .restore_from_path(root, Some(&udid), Some(options), &delegate)
                .await
                .map_err(|e| format!("Восстановление прервалось: {}", device_error(e)))
        },
        cancel,
    )
    .await?;
    let _ = client.disconnect().await;
    if let Some(err) = final_status_error(result.as_ref(), "восстановление") {
        return Err(err);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_rejects_non_png_responses() {
        assert!(!preview_png(&[]));
        assert!(!preview_png(b"II*\0"));
        assert!(!preview_png(b"\x89PNG\r\n\x1a\n"));
        assert!(preview_png(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"));
    }

    #[test]
    fn final_status_mapping() {
        assert_eq!(final_status_error(None, "x"), None);
        let mut ok = plist::Dictionary::new();
        ok.insert("ErrorCode".into(), plist::Value::Integer(0.into()));
        assert_eq!(final_status_error(Some(&ok), "x"), None);
        let mut fmip = plist::Dictionary::new();
        fmip.insert("ErrorCode".into(), plist::Value::Integer(211.into()));
        fmip.insert("ErrorDescription".into(), "Find My iPhone is enabled".into());
        assert!(final_status_error(Some(&fmip), "восстановление").unwrap().contains("Локатор"));
        let mut other = plist::Dictionary::new();
        other.insert("ErrorCode".into(), plist::Value::Integer(1.into()));
        other.insert("ErrorDescription".into(), "Something".into());
        assert_eq!(
            final_status_error(Some(&other), "восстановление").unwrap(),
            "iPhone прервал восстановление: Something (код 1)."
        );
    }
}
