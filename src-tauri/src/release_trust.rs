//! A checksum from the API identifies the bytes, but only the release key
//! can authorize those bytes for a particular platform, package and version.
use super::{compare_versions, managed_tool_target, valid_sha256_hex, OtaUpdateInfo, APP_BUILD, APP_VERSION};
use ring::signature::{UnparsedPublicKey, ED25519};
use std::{path::{Path, PathBuf}, sync::Mutex, time::Duration};
use tauri::Manager;

const KEY: &str = include_str!("../update-public-key.hex");
const REJECTED: &str = "Не удалось подтвердить подпись обновления Signum. Установка остановлена. Текущая версия сохранена.";
const CHANGED: &str = "Данные обновления изменились. Проверьте обновления заново.";

fn verify(key: &[u8], target: &str, slot: &str, version: &str, build: u64, hash: &str, signature: &str) -> bool {
    if !valid_sha256_hex(hash) || signature.trim().len() != 128 || version.is_empty() || version.len() > 64
        || !version.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')) {
        return false;
    }
    let Ok(bytes) = hex::decode(signature.trim()) else { return false };
    let digest = hash.to_ascii_lowercase();
    let message = format!("signum-update-v1\n{target}\n{slot}\n{version}\n{build}\n{digest}\n");
    UnparsedPublicKey::new(&ED25519, key).verify(message.as_bytes(), &bytes).is_ok()
}

fn trusted(target: &str, slot: &str, version: &str, build: u64, hash: &str, signature: &str) -> bool {
    hex::decode(KEY.trim()).is_ok_and(|key| verify(&key, target, slot, version, build, hash, signature))
}

pub(super) fn tool(slot: &str, version: &str, hash: &str, signature: &str) -> bool {
    managed_tool_target().is_some_and(|target| trusted(target, slot, version, 0, hash, signature))
}

pub(super) async fn sidecar(urls: Vec<String>) -> Result<String, String> {
    let client = reqwest::Client::builder().https_only(true).timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| REJECTED)?;
    for url in urls {
        let Ok(mut response) = client.get(format!("{url}.sig")).send().await else { continue };
        if !response.status().is_success() || response.content_length().is_some_and(|n| n > 160) { continue; }
        let mut bytes = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= 160 => bytes.extend_from_slice(&chunk),
                Ok(None) => {
                    let text = String::from_utf8_lossy(&bytes);
                    if text.trim().len() == 128 && text.trim().bytes().all(|c| c.is_ascii_hexdigit()) {
                        return Ok(text.trim().to_owned());
                    }
                    break;
                }
                _ => break,
            }
        }
    }
    Err(REJECTED.into())
}

pub(super) struct Package {
    pub hash: String,
    pub filename: &'static str,
    target: &'static str,
    slot: &'static str,
    version: String,
    build: u64,
    signature: String,
}

fn newer(version: &str, build: u64) -> bool {
    if build == 0 || version.len() > 64 || !(2..=4).contains(&version.split('.').count())
        || !version.split('.').all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()) && v.parse::<u32>().is_ok()) {
        return false;
    }
    let order = compare_versions(version, APP_VERSION);
    order > 0 || (order == 0 && APP_BUILD.parse::<u64>().is_ok_and(|current| build > current))
}

fn release_url(url: &str) -> bool {
    let Ok(source) = reqwest::Url::parse(url) else { return false };
    source.scheme() == "https" && source.username().is_empty() && source.password().is_none()
        && source.query().is_none() && source.fragment().is_none()
        && std::iter::once(super::DEFAULT_API).chain(super::FALLBACK_API).any(|api| {
            url.strip_prefix(api).and_then(|path| path.strip_prefix("/releases/"))
                .is_some_and(super::valid_managed_tool_file_name)
        })
}

fn linux_slot(url: &str, appimage: bool) -> Result<(&'static str, &'static str), String> {
    let name = url.to_ascii_lowercase();
    if appimage && name.ends_with(".appimage") { return Ok(("appimage", "SignumUpdate.AppImage")); }
    if !appimage && name.ends_with(".deb") { return Ok(("deb", "SignumUpdate.deb")); }
    Err(if appimage { "Для этой установки требуется обновление AppImage." }
        else { "Для этой установки нужен пакет .deb. Он пока недоступен." }.into())
}

impl Package {
    pub async fn authorize(ota: OtaUpdateInfo, url: &str, expected: Option<&str>) -> Result<Self, String> {
        let hash = ota.sha256.ok_or(REJECTED)?.to_ascii_lowercase();
        let version = ota.version.ok_or(CHANGED)?;
        let build = ota.build.and_then(|v| v.parse::<u64>().ok()).ok_or(CHANGED)?;
        if !ota.has_update || !ota.release_available || ota.platform.as_deref() != Some(super::update_platform())
            || !newer(&version, build) || !release_url(url) || ota.download_url.as_deref() != Some(url)
            || !expected.is_some_and(|h| h.eq_ignore_ascii_case(&hash)) || !valid_sha256_hex(&hash) {
            return Err(CHANGED.into());
        }
        let (target, slot, filename) = match managed_tool_target() {
            Some("windows-x64") => ("windows-x64", "exe", "SignumSetup.exe"),
            Some("macos-arm64" | "macos-x64") => ("macos-universal", "dmg", "SignumUpdate.dmg"),
            Some(t @ ("linux-x64" | "linux-arm64")) => {
                let (slot, filename) = linux_slot(url, std::env::var_os("APPIMAGE").is_some())?;
                (t, slot, filename)
            }
            _ => return Err(CHANGED.into()),
        };
        if !url.to_ascii_lowercase().ends_with(&format!(".{slot}")) { return Err(CHANGED.into()); }
        let signature = sidecar(super::api_download_urls(url)).await?;
        if !trusted(target, slot, &version, build, &hash, &signature) { return Err(REJECTED.into()); }
        Ok(Self { hash, filename, target, slot, version, build, signature })
    }

    pub fn location(&self, app: &tauri::AppHandle) -> Result<PathBuf, String> {
        let parent = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
        std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
        let dir = parent.join(uuid::Uuid::new_v4().to_string());
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)] {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&dir).map_err(|e| e.to_string())?;
        Ok(dir.join(self.filename))
    }

    pub fn remember(self, file: PathBuf) -> Result<(), String> {
        let previous = READY.lock().map_err(|_| CHANGED)?.replace((file, self));
        if let Some((old, _)) = previous { discard(&old); }
        Ok(())
    }

    pub fn check(&self, file: &Path) -> Result<(), String> {
        if !file.symlink_metadata().is_ok_and(|m| m.is_file())
            || !trusted(self.target, self.slot, &self.version, self.build, &self.hash, &self.signature)
            || !super::sha256_file_hex(file).is_ok_and(|h| h == self.hash) {
            return Err(REJECTED.into());
        }
        Ok(())
    }
}

static READY: Mutex<Option<(PathBuf, Package)>> = Mutex::new(None);

pub(super) fn discard(file: &Path) {
    let _ = std::fs::remove_file(file);
    if let Some(dir) = file.parent() { let _ = std::fs::remove_dir(dir); }
}

pub(super) fn ready_in(dir: &Path) -> bool {
    READY.lock().map_or(true, |ready| {
        ready.as_ref().is_some_and(|(file, _)| file.parent() == Some(dir))
    })
}

pub(super) async fn take(requested: String) -> Result<(PathBuf, Package), String> {
    let (path, package) = {
        let mut ready = READY.lock().map_err(|_| CHANGED)?;
        if !ready.as_ref().is_some_and(|(path, _)| path.as_os_str() == std::ffi::OsStr::new(&requested)) {
            return Err(CHANGED.into());
        }
        ready.take().ok_or(CHANGED)?
    };
    tokio::task::spawn_blocking(move || {
        if let Err(error) = package.check(&path) {
            discard(&path);
            return Err(error);
        }
        Ok((path, package))
    }).await.map_err(|_| REJECTED.to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    #[test]
    fn linux_requires_the_installed_package_format_before_download() {
        assert_eq!(linux_slot("update.DEB", false).unwrap().0, "deb");
        assert_eq!(linux_slot("update.AppImage", true).unwrap().0, "appimage");
        assert!(linux_slot("update.AppImage", false).is_err());
        assert!(linux_slot("update.deb", true).is_err());
        assert!(linux_slot("update.exe", true).is_err());
    }

    #[test]
    fn signatures_bind_package_platform_version_build_and_bytes() {
        let pair = Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let hash = "a".repeat(64);
        let text = format!("signum-update-v1\nlinux-x64\ndeb\n2.0.0\n80\n{hash}\n");
        let sig = hex::encode(pair.sign(text.as_bytes()).as_ref());
        let check = |target, slot, version, build, digest| verify(pair.public_key().as_ref(), target, slot, version, build, digest, &sig);
        assert!(check("linux-x64", "deb", "2.0.0", 80, &hash));
        assert!(!check("linux-arm64", "deb", "2.0.0", 80, &hash));
        assert!(!check("linux-x64", "appimage", "2.0.0", 80, &hash));
        assert!(!check("linux-x64", "deb", "2.1.0", 80, &hash));
        assert!(!check("linux-x64", "deb", "2.0.0", 81, &hash));
        assert!(!check("linux-x64", "deb", "2.0.0", 80, &"0".repeat(64)));
        assert!(!trusted("linux-x64", "deb", "2.0.0", 80, &hash, &sig));
    }

    #[test]
    fn only_known_release_locations_and_forward_updates() {
        assert!(release_url(&format!("{}/releases/Signum_1.2.5-b54_Setup.exe", super::super::DEFAULT_API)));
        assert!(!release_url("https://example.org/releases/update.exe"));
        assert!(!release_url(&format!("{}/releases/../other.exe", super::super::DEFAULT_API)));
        assert!(!newer(APP_VERSION, APP_BUILD.parse().unwrap()));
        assert!(newer(APP_VERSION, APP_BUILD.parse::<u64>().unwrap() + 1));
        assert!(!newer("0.1.0", 9999));
    }
}
