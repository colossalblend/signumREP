//! One short-lived, encrypted iPhone preview, scoped to the Windows user,
//! selected Apple ID and handset. Never put screenshots in the public artwork DB.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, ptr, time::Duration};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

const TTL: Duration = Duration::from_secs(90);

fn path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_cache_dir().ok()?.join("device-preview.bin"))
}

pub fn clear(app: &AppHandle) {
    if let Some(file) = path(app) {
        let _ = fs::remove_file(file);
    }
}

#[derive(Clone)]
pub(super) struct PreviewCache {
    file: PathBuf,
    scope: [u8; 32],
}

impl PreviewCache {
    pub fn new(app: &AppHandle, udid: &str) -> Option<Self> {
        let account = crate::displayed_account(app).unwrap_or_default();
        Some(Self {
            file: path(app)?,
            scope: Sha256::digest(format!("signum-preview-v1\0{account}\0{udid}")).into(),
        })
    }

    fn crypt(&self, bytes: &[u8], encrypt: bool) -> Option<Vec<u8>> {
        fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
            CRYPT_INTEGER_BLOB {
                cbData: data.len() as u32,
                pbData: data.as_ptr().cast_mut(),
            }
        }
        let input = blob(bytes);
        let entropy = blob(&self.scope);
        let mut output = CRYPT_INTEGER_BLOB::default();
        // DPAPI reads both input blobs and allocates its output via LocalAlloc.
        unsafe {
            let ok = if encrypt {
                CryptProtectData(
                    &input,
                    ptr::null(),
                    &entropy,
                    ptr::null(),
                    ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    ptr::null_mut(),
                    &entropy,
                    ptr::null(),
                    ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            };
            if ok == 0 || output.pbData.is_null() {
                return None;
            }
            let data = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(output.pbData.cast());
            Some(data)
        }
    }

    pub fn load(&self) -> Option<(&'static str, String)> {
        let meta = self.file.metadata().ok()?;
        if meta.len() > 17 * 1024 * 1024 || meta.modified().ok()?.elapsed().ok()? > TTL {
            let _ = fs::remove_file(&self.file);
            return None;
        }
        let raw = self.crypt(&fs::read(&self.file).ok()?, false)?;
        let (tag, png) = raw.split_first()?;
        let source = match tag {
            1 => "screenshot",
            2 => "home",
            3 => "lock",
            _ => return None,
        };
        Some((
            source,
            format!("data:image/png;base64,{}", STANDARD.encode(png)),
        ))
    }

    pub fn store(&self, source: &str, bytes: &[u8]) {
        let mut data = Vec::with_capacity(bytes.len() + 1);
        data.push(match source {
            "screenshot" => 1,
            "home" => 2,
            "lock" => 3,
            _ => return,
        });
        data.extend_from_slice(bytes);
        if let Some(encrypted) = self.crypt(&data, true) {
            let _ = crate::settings_transfer::write_atomic(&self.file, &encrypted);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn another_profile_cannot_read_the_device_preview() {
        let file = std::env::temp_dir().join(format!("signum-preview-{}", uuid::Uuid::new_v4()));
        let cache = PreviewCache {
            file: file.clone(),
            scope: [1; 32],
        };
        let bytes = b"private-test-frame";
        cache.store("screenshot", bytes);
        let raw = fs::read(&file).unwrap();
        assert!(!raw.windows(bytes.len()).any(|window| window == bytes));
        assert_eq!(
            cache.load().unwrap().1,
            format!("data:image/png;base64,{}", STANDARD.encode(bytes))
        );
        assert!(PreviewCache {
            file: file.clone(),
            scope: [2; 32]
        }
        .load()
        .is_none());
        fs::remove_file(file).unwrap();
    }
}
