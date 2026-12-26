use std::{path::Path, sync::OnceLock};
use tauri::{path::BaseDirectory, AppHandle, Manager};

include!(concat!(env!("OUT_DIR"), "/bundled_tools.rs"));

static CHECK: OnceLock<Result<usize, String>> = OnceLock::new();

fn verify(root: &Path, pins: &[(&str, &str)]) -> Result<usize, String> {
    let root = root.canonicalize().map_err(|_| "Не найдена папка компонентов Signum.")?;
    for (name, hash) in pins {
        let valid = root.join(name).canonicalize().ok()
            .filter(|p| p.starts_with(&root) && p.is_file())
            .and_then(|p| super::sha256_file_hex(&p).ok())
            .is_some_and(|actual| actual == *hash);
        if !valid {
            return Err(format!("Компонент {name} отсутствует или изменён. Переустановите Signum из официального источника."));
        }
    }
    Ok(pins.len())
}

pub(super) fn check(app: &AppHandle) -> Result<usize, String> {
    CHECK.get_or_init(|| {
        if PINS.is_empty() {
            if cfg!(debug_assertions) { return Ok(0); }
            return Err("В сборке отсутствуют контрольные суммы компонентов. Переустановите Signum.".into());
        }
        let root = app.path().resolve(ROOT, BaseDirectory::Resource).map_err(|_| "Не найдены компоненты Signum.")?;
        let result = verify(&root, PINS);
        super::diag_log::note("integrity", if result.is_ok() { "bundled=verified" } else { "bundled=failed" });
        result
    }).clone()
}

#[tauri::command(async)]
pub(crate) fn bundled_integrity(app: AppHandle) -> Result<usize, String> {
    check(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_or_replaced_helper_blocks_the_toolset() {
        let root = std::env::temp_dir().join(format!("signum-integrity-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("ipatool");
        std::fs::write(&path, b"sample").unwrap();
        let hash = crate::sha256_file_hex(&path).unwrap();
        let pins = [("ipatool", hash.as_str())];
        assert_eq!(verify(&root, &pins), Ok(1));
        std::fs::write(&path, b"change").unwrap();
        assert!(verify(&root, &pins).is_err());
        std::fs::remove_file(path).unwrap();
        assert!(verify(&root, &pins).is_err());
        std::fs::remove_dir(root).unwrap();
    }
}
