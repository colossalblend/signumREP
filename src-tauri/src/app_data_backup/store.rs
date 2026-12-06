//! Хранилище копий данных на этом компьютере.
//!
//! ```text
//! <app_data>/app-data-backups/
//!   <id>/                      пакет (см. package): manifest.json, files/…
//!   device-cache/<udid>/       полная резервная копия iPhone (mobilebackup2);
//!                              следующая копия того же телефона — инкрементальная
//!   work/                      временные файлы (расшифровка, сборка копии
//!                              для восстановления); чистится при запуске
//!   rollback-plans.json        параметры отката по job_id (без паролей)
//! ```
//!
//! Метаданные копии — её `manifest.json`: отдельной базы нет, список строится
//! обходом папок, поэтому копию можно удалить и руками.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use super::package::{self, PackageManifest};

pub const ROOT_DIR: &str = "app-data-backups";
pub const DEVICE_CACHE_DIR: &str = "device-cache";
pub const WORK_DIR: &str = "work";

/// Строка списка копий для интерфейса (без перечня файлов).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BackupSummary {
    pub id: String,
    pub bundle_id: String,
    pub app_name: Option<String>,
    pub app_version: Option<String>,
    pub app_store_id: Option<String>,
    pub created_at: u64,
    pub total_bytes: u64,
    pub file_count: u64,
    /// "device" | "signumapp" | "imazing"
    pub source: String,
    /// "rollback" | "manual" | None
    pub reason: Option<String>,
    pub source_udid: Option<String>,
    pub device_name: Option<String>,
    pub device_model: Option<String>,
    pub ios_version: Option<String>,
    pub domains: Vec<String>,
    pub includes_ipa: bool,
    pub notes: Vec<String>,
}

impl BackupSummary {
    pub fn from_manifest(m: &PackageManifest) -> Self {
        Self {
            id: m.id.clone(),
            bundle_id: m.bundle_id.clone(),
            app_name: m.app_name.clone(),
            app_version: m.app_version.clone(),
            app_store_id: m.app_store_id.clone(),
            created_at: m.created_at,
            total_bytes: m.total_bytes,
            file_count: m.file_count,
            source: m.source.clone(),
            reason: m.reason.clone(),
            source_udid: m.source_udid.clone(),
            device_name: m.device_name.clone(),
            device_model: m.device_model.clone(),
            ios_version: m.ios_version.clone(),
            domains: m.domains.clone(),
            includes_ipa: m.includes_ipa,
            notes: m.notes.clone(),
        }
    }
}

/// ID копии — UUID. Всё остальное (`..`, служебные папки) отвергаем:
/// ID приходит из интерфейса и превращается в путь.
pub fn valid_backup_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok() && id.len() == 36
}

pub fn new_backup_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn package_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_backup_id(id) {
        return Err("Некорректный идентификатор копии.".into());
    }
    Ok(root.join(id))
}

pub fn device_cache_dir(root: &Path) -> PathBuf {
    root.join(DEVICE_CACHE_DIR)
}

pub fn work_dir(root: &Path) -> PathBuf {
    root.join(WORK_DIR)
}

/// Все целые копии, новые сверху. Битые папки (нет или не читается
/// manifest.json — например, копирование прервалось) пропускаются.
pub fn list(root: &Path) -> Vec<BackupSummary> {
    let Ok(read) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<BackupSummary> = read
        .filter_map(Result::ok)
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !valid_backup_id(&name) {
                return None;
            }
            let manifest = package::load_manifest(&e.path()).ok()?;
            (manifest.id == name).then(|| BackupSummary::from_manifest(&manifest))
        })
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.id.cmp(&b.id)));
    out
}

pub fn load(root: &Path, id: &str) -> Result<(PathBuf, PackageManifest), String> {
    let dir = package_dir(root, id)?;
    if !dir.is_dir() {
        return Err("Копия не найдена — возможно, её уже удалили.".into());
    }
    let manifest = package::load_manifest(&dir)?;
    Ok((dir, manifest))
}

pub fn delete(root: &Path, id: &str) -> Result<(), String> {
    let dir = package_dir(root, id)?;
    if !dir.exists() {
        return Ok(());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("Не удалось удалить копию: {e}"))
}

/// Папка для новой копии. Пишем во временное имя `<id>.part` и
/// переименовываем по готовности (`commit`): недописанная копия не попадёт
/// в список и не будет принята за целую.
pub fn staging_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_backup_id(id) {
        return Err("Некорректный идентификатор копии.".into());
    }
    let dir = root.join(format!("{id}.part"));
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Не удалось очистить папку копии: {e}"))?;
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку копии: {e}"))?;
    Ok(dir)
}

pub fn commit(root: &Path, id: &str) -> Result<PathBuf, String> {
    let from = root.join(format!("{id}.part"));
    let to = package_dir(root, id)?;
    fs::rename(&from, &to).map_err(|e| format!("Не удалось сохранить копию: {e}"))?;
    Ok(to)
}

pub fn discard_staging(root: &Path, id: &str) {
    if valid_backup_id(id) {
        let _ = fs::remove_dir_all(root.join(format!("{id}.part")));
    }
}

/// Убрать недописанные копии и временные файлы прошлых запусков.
pub fn cleanup_leftovers(root: &Path) {
    let _ = fs::remove_dir_all(work_dir(root));
    if let Ok(read) = fs::read_dir(root) {
        for e in read.filter_map(Result::ok) {
            let name = e.file_name().to_string_lossy().to_string();
            if let Some(id) = name.strip_suffix(".part") {
                if valid_backup_id(id) {
                    let _ = fs::remove_dir_all(e.path());
                }
            }
        }
    }
}

/// Сколько места занимает папка (для «кэш полной копии iPhone»).
pub fn dir_size(path: &Path) -> u64 {
    let Ok(read) = fs::read_dir(path) else {
        return 0;
    };
    read.filter_map(Result::ok)
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::package::tests::{manifest, temp_dir};
    use crate::app_data_backup::package::PackageWriter;

    fn make(root: &Path, created_at: u64) -> String {
        let id = new_backup_id();
        let dir = staging_dir(root, &id).unwrap();
        let mut m = manifest("com.example.app");
        m.id = id.clone();
        m.created_at = created_at;
        let mut w = PackageWriter::create(&dir, m).unwrap();
        w.add_file("AppDomain-com.example.app", "Documents/a.txt", &mut &b"abc"[..], 1, None)
            .unwrap();
        w.finish().unwrap();
        commit(root, &id).unwrap();
        id
    }

    #[test]
    fn list_load_delete() {
        let root = temp_dir("store");
        assert!(list(&root).is_empty());
        let old = make(&root, 100);
        let new = make(&root, 200);
        // Недописанная копия и мусор в списке не появляются.
        staging_dir(&root, &new_backup_id()).unwrap();
        fs::create_dir_all(root.join(DEVICE_CACHE_DIR).join("udid")).unwrap();
        fs::create_dir_all(root.join("not-a-backup")).unwrap();
        let ids: Vec<String> = list(&root).into_iter().map(|s| s.id).collect();
        assert_eq!(ids, vec![new.clone(), old.clone()]);
        let (_, m) = load(&root, &old).unwrap();
        assert_eq!(m.total_bytes, 3);
        delete(&root, &old).unwrap();
        assert_eq!(list(&root).len(), 1);
        assert!(load(&root, &old).is_err());
        cleanup_leftovers(&root);
        assert!(fs::read_dir(&root)
            .unwrap()
            .all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part")));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn ids_cannot_escape_root() {
        let root = Path::new("/tmp/x");
        for bad in ["..", "../etc", "device-cache", "work", "", "a/b"] {
            assert!(package_dir(root, bad).is_err(), "{bad}");
            assert!(delete(root, bad).is_err(), "{bad}");
        }
        assert!(package_dir(root, &new_backup_id()).is_ok());
    }
}
