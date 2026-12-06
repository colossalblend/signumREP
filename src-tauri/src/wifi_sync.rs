//! iPhone по Wi-Fi: видно ли устройство по сети и включена ли на нём
//! «синхронизация по Wi-Fi».
//!
//! Работаем напрямую с usbmuxd (на Windows это служба Apple Mobile Device,
//! TCP 127.0.0.1:27015; на macOS/Linux — сокет /var/run/usbmuxd). Он отдаёт
//! список устройств вместе со способом связи: USB или сеть. Сетевые записи
//! появляются, только если на iPhone включён флаг `EnableWifiConnections`
//! в домене `com.apple.mobile.wireless_lockdown` — тот самый, что ставит
//! галочка «Показывать этот iPhone при подключении к Wi-Fi» в iTunes/Finder.
//!
//! Флаг ставится только по кабелю и только на сопряжённом («Доверять»)
//! устройстве: usbmuxd отдаёт запись сопряжения, по ней открываем сессию
//! lockdown и пишем значение.

use idevice::{
    lockdown::LockdownClient,
    usbmuxd::{Connection, UsbmuxdAddr, UsbmuxdConnection, UsbmuxdDevice},
};
use serde::Serialize;
use std::time::Duration;

const WIRELESS_DOMAIN: &str = "com.apple.mobile.wireless_lockdown";
const WIFI_KEY: &str = "EnableWifiConnections";
const LABEL: &str = "signum";
/// usbmuxd отвечает мгновенно; ждать дольше — значит, службы нет.
const MUX_TIMEOUT: Duration = Duration::from_secs(6);
const LOCKDOWN_TIMEOUT: Duration = Duration::from_secs(15);

/// Как сейчас доступен iPhone.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct DeviceLinks {
    pub udid: String,
    pub usb: bool,
    pub wifi: bool,
}

impl DeviceLinks {
    pub fn reachable(&self) -> bool {
        self.usb || self.wifi
    }

    /// Кабель надёжнее и быстрее — если есть оба пути, берём его.
    pub fn preferred_link(&self) -> Option<&'static str> {
        if self.usb {
            Some("usb")
        } else if self.wifi {
            Some("wifi")
        } else {
            None
        }
    }
}

/// Что известно о Wi-Fi у конкретного iPhone.
#[derive(Debug, Clone, Default, Serialize)]
pub struct WifiStatus {
    pub udid: String,
    pub usb: bool,
    pub wifi: bool,
    /// `None` — узнать не удалось (нет кабеля или нет сопряжения).
    pub wifi_sync_enabled: Option<bool>,
    pub message: Option<String>,
}

fn mux_addr() -> UsbmuxdAddr {
    UsbmuxdAddr::from_env_var().unwrap_or_default()
}

async fn mux() -> Result<UsbmuxdConnection, String> {
    tokio::time::timeout(MUX_TIMEOUT, mux_addr().connect(0))
        .await
        .map_err(|_| "usbmuxd не отвечает".to_string())?
        .map_err(|e| format!("usbmuxd недоступен: {e}"))
}

async fn list_mux_devices() -> Result<Vec<UsbmuxdDevice>, String> {
    let mut conn = mux().await?;
    tokio::time::timeout(MUX_TIMEOUT, conn.get_devices())
        .await
        .map_err(|_| "usbmuxd не ответил списком устройств".to_string())?
        .map_err(|e| format!("usbmuxd: {e}"))
}

/// Свести записи usbmuxd к «UDID → USB / Wi-Fi». Одно устройство часто
/// приходит дважды: по кабелю и по сети.
pub fn fold_links<'a>(entries: impl IntoIterator<Item = (&'a str, bool)>) -> Vec<DeviceLinks> {
    let mut out: Vec<DeviceLinks> = Vec::new();
    for (udid, network) in entries {
        let udid = udid.trim();
        if udid.is_empty() {
            continue;
        }
        let slot = match out.iter_mut().position(|d| d.udid.eq_ignore_ascii_case(udid)) {
            Some(i) => &mut out[i],
            None => {
                out.push(DeviceLinks {
                    udid: udid.to_string(),
                    ..Default::default()
                });
                out.last_mut().expect("just pushed")
            }
        };
        if network {
            slot.wifi = true;
        } else {
            slot.usb = true;
        }
    }
    out
}

/// Все устройства, которые usbmuxd видит прямо сейчас.
pub async fn device_links() -> Result<Vec<DeviceLinks>, String> {
    let devices = list_mux_devices().await?;
    Ok(fold_links(devices.iter().map(|d| {
        (
            d.udid.as_str(),
            matches!(d.connection_type, Connection::Network(_)),
        )
    })))
}

/// Связь с одним iPhone. Ошибка usbmuxd — это «не знаем», а не «нет связи».
pub async fn links_for(udid: &str) -> Result<DeviceLinks, String> {
    let all = device_links().await?;
    Ok(all
        .into_iter()
        .find(|d| d.udid.eq_ignore_ascii_case(udid.trim()))
        .unwrap_or_else(|| DeviceLinks {
            udid: udid.trim().to_string(),
            ..Default::default()
        }))
}

/// Открыть сессию lockdown по кабелю.
async fn usb_lockdown(udid: &str) -> Result<LockdownClient, String> {
    let devices = list_mux_devices().await?;
    let device = devices
        .iter()
        .find(|d| d.udid.eq_ignore_ascii_case(udid) && d.connection_type == Connection::Usb)
        .ok_or_else(|| {
            "WIFI_SYNC_NEEDS_USB: Подключите iPhone кабелем — включить Wi-Fi можно только по USB.".to_string()
        })?;
    let pairing = {
        let mut conn = mux().await?;
        tokio::time::timeout(MUX_TIMEOUT, conn.get_pair_record(&device.udid))
            .await
            .map_err(|_| "usbmuxd не отдал запись сопряжения".to_string())?
            .map_err(|_| {
                "WIFI_SYNC_NOT_PAIRED: iPhone ещё не доверяет этому компьютеру. Разблокируйте его и нажмите «Доверять».".to_string()
            })?
    };
    let conn = mux().await?;
    let idevice = tokio::time::timeout(
        LOCKDOWN_TIMEOUT,
        conn.connect_to_device(device.device_id, LockdownClient::LOCKDOWND_PORT, LABEL),
    )
    .await
    .map_err(|_| "iPhone не ответил по кабелю".to_string())?
    .map_err(|e| format!("Не удалось подключиться к iPhone: {e}"))?;
    let mut lockdown = LockdownClient::new(idevice);
    tokio::time::timeout(LOCKDOWN_TIMEOUT, lockdown.start_session(&pairing))
        .await
        .map_err(|_| "iPhone не открыл защищённую сессию".to_string())?
        .map_err(|e| {
            let text = e.to_string().to_ascii_lowercase();
            if text.contains("password") || text.contains("locked") {
                "WIFI_SYNC_LOCKED: Разблокируйте iPhone и повторите.".to_string()
            } else {
                format!("WIFI_SYNC_NOT_PAIRED: iPhone не принял сопряжение ({e}). Нажмите «Переподключить доверие».")
            }
        })?;
    Ok(lockdown)
}

async fn read_flag(lockdown: &mut LockdownClient) -> Result<bool, String> {
    let value = tokio::time::timeout(
        LOCKDOWN_TIMEOUT,
        lockdown.get_value(Some(WIFI_KEY), Some(WIRELESS_DOMAIN)),
    )
    .await
    .map_err(|_| "iPhone не ответил".to_string())?;
    // Ключа нет, пока Wi-Fi ни разу не включали: это «выключено», не ошибка.
    Ok(value.ok().and_then(|v| v.as_boolean()).unwrap_or(false))
}

/// Включена ли на iPhone синхронизация по Wi-Fi. Нужен кабель.
pub async fn wifi_sync_enabled(udid: &str) -> Result<bool, String> {
    let mut lockdown = usb_lockdown(udid).await?;
    read_flag(&mut lockdown).await
}

/// Включить синхронизацию по Wi-Fi. Нужен кабель и «Доверять».
///
/// После этого usbmuxd/служба Apple видит iPhone в той же сети без кабеля —
/// так Signum может переподписать приложение, пока телефон лежит на зарядке.
pub async fn enable_wifi_sync(udid: &str) -> Result<(), String> {
    let mut lockdown = usb_lockdown(udid).await?;
    tokio::time::timeout(
        LOCKDOWN_TIMEOUT,
        lockdown.set_value(WIFI_KEY, plist::Value::Boolean(true), Some(WIRELESS_DOMAIN)),
    )
    .await
    .map_err(|_| "iPhone не ответил".to_string())?
    .map_err(|e| format!("iPhone не принял настройку: {e}"))?;
    // set_value не проверяет ответ — перечитываем, чтобы не сказать «готово» зря.
    if read_flag(&mut lockdown).await? {
        Ok(())
    } else {
        Err("iPhone не сохранил настройку Wi-Fi. Разблокируйте его и повторите.".into())
    }
}

/// Сводка для интерфейса: пути связи и, если есть кабель, состояние флага.
pub async fn wifi_status(udid: &str) -> WifiStatus {
    let udid = udid.trim().to_string();
    let links = match links_for(&udid).await {
        Ok(links) => links,
        Err(error) => {
            return WifiStatus {
                udid,
                message: Some(error),
                ..Default::default()
            }
        }
    };
    let (wifi_sync_enabled, message) = if links.usb {
        match wifi_sync_enabled(&udid).await {
            Ok(flag) => (Some(flag), None),
            Err(error) => (None, Some(error)),
        }
    } else if links.wifi {
        // Виден по сети — значит, флаг включён.
        (Some(true), None)
    } else {
        (None, None)
    };
    WifiStatus {
        udid,
        usb: links.usb,
        wifi: links.wifi,
        wifi_sync_enabled,
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_iphone_on_cable_and_wifi_is_one_row() {
        let links = fold_links([("AAA", false), ("aaa", true), ("BBB", true), ("", false)]);
        assert_eq!(links.len(), 2);
        assert!(links[0].usb && links[0].wifi);
        assert_eq!(links[0].preferred_link(), Some("usb"));
        assert!(!links[1].usb && links[1].wifi);
        assert_eq!(links[1].preferred_link(), Some("wifi"));
    }

    #[test]
    fn unseen_iphone_is_unreachable() {
        let links = DeviceLinks {
            udid: "X".into(),
            ..Default::default()
        };
        assert!(!links.reachable());
        assert_eq!(links.preferred_link(), None);
    }
}
