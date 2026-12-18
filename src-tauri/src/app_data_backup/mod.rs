//! Резервные копии данных приложений iPhone: откат версии с сохранением
//! данных, «Сохранить данные в файл» (.signumapp), импорт .signumapp и
//! .imazingapp. Подробности и ограничения — docs/app-data-backup.md.
//!
//! * `ops` — снять копию с iPhone / вернуть её (без Tauri);
//! * `store` — хранилище копий `<app_data>/app-data-backups/<id>`;
//! * `plan` — параметры отката для задачи установки (по `job_id`);
//! * здесь — команды Tauri и событие прогресса `app-data-progress`.

pub mod archive;
pub mod device;
pub mod extract;
pub mod keybag;
pub mod mbfile;
pub mod ops;
pub mod package;
pub mod plan;
pub mod store;
#[cfg(windows)]
pub(crate) mod preview_cache;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use zeroize::Zeroizing;

use crate::transfer_crypto::KdfParams;
use store::BackupSummary;

pub const PROGRESS_EVENT: &str = "app-data-progress";

#[tauri::command]
pub async fn device_preview(
    app: AppHandle, udid: String, refresh: Option<bool>,
    requests: tauri::State<'_, crate::CatalogRequests>, request_id: String,
) -> Result<Option<(&'static str, String)>, String> {
    requests.run(request_id, async {
        Ok(read_preview(&app, &udid, refresh.unwrap_or(false)).await)
    }).await
}

async fn read_preview(app: &AppHandle, udid: &str, refresh: bool) -> Option<(&'static str, String)> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use std::time::Duration;

    if !crate::is_plausible_udid(udid) { return None; }
    #[cfg(windows)]
    let cache = preview_cache::PreviewCache::new(app, udid);
    #[cfg(windows)]
    if !refresh {
        if let Some(entry) = cache.clone() {
            if let Ok(Some(preview)) = tokio::task::spawn_blocking(move || entry.load()).await {
                return Some(preview);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (app, refresh);
    let probe = tokio::time::timeout(Duration::from_secs(4), device::preview(udid));
    let (source, bytes) = crate::device_insights::idle(app, probe).await?.ok()??;
    #[cfg(windows)]
    if let Some(entry) = cache {
        return tokio::task::spawn_blocking(move || {
            entry.store(source, &bytes);
            (source, format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
        }).await.ok();
    }
    let mut url = String::from("data:image/png;base64,");
    STANDARD.encode_string(bytes, &mut url);
    Some((source, url))
}

pub fn root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Не найдена папка данных Signum: {e}"))?
        .join(store::ROOT_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку копий: {e}"))?;
    Ok(dir)
}

/// Убрать временные файлы прошлых запусков (вызывается при старте).
pub fn cleanup_on_startup(app: &AppHandle) {
    if let Ok(root) = root_dir(app) {
        store::cleanup_leftovers(&root);
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressPayload {
    pub op_id: String,
    pub phase: String,
    pub percent: f64,
    pub message: String,
}

fn progress_for(app: &AppHandle, op_id: &str) -> ops::Progress {
    let app = app.clone();
    let op_id = op_id.to_string();
    Arc::new(move |phase: &str, percent: f64, message: &str| {
        let _ = app.emit(
            PROGRESS_EVENT,
            ProgressPayload {
                op_id: op_id.clone(),
                phase: phase.to_string(),
                percent: percent.clamp(0.0, 100.0),
                message: message.to_string(),
            },
        );
    })
}

// ---------------------------------------------------------------------------
// Отмена операций экрана «Устройства»
// ---------------------------------------------------------------------------

fn operations() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static OPS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    OPS.get_or_init(|| Mutex::new(HashMap::new()))
}

struct OpGuard(String);

impl Drop for OpGuard {
    fn drop(&mut self) {
        operations()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.0);
    }
}

fn begin_op(op_id: &str) -> Result<(Arc<AtomicBool>, OpGuard), String> {
    if op_id.trim().is_empty() || op_id.len() > 100 {
        return Err("Некорректный идентификатор операции.".into());
    }
    let flag = Arc::new(AtomicBool::new(false));
    operations()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(op_id.to_string(), flag.clone());
    Ok((flag, OpGuard(op_id.to_string())))
}

#[tauri::command]
pub fn cancel_app_data_operation(op_id: String) {
    if let Some(flag) = operations()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(&op_id)
    {
        flag.store(true, Ordering::Relaxed);
    }
}

// ---------------------------------------------------------------------------
// Команды
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct BackupList {
    pub backups: Vec<BackupSummary>,
    /// Сколько занимают полные копии iPhone (для инкрементальных повторов).
    pub device_cache_bytes: u64,
}

#[tauri::command]
pub async fn list_app_data_backups(app: AppHandle) -> Result<BackupList, String> {
    let root = root_dir(&app)?;
    tokio::task::spawn_blocking(move || BackupList {
        backups: store::list(&root),
        device_cache_bytes: store::dir_size(&store::device_cache_dir(&root)),
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_app_data_backup(app: AppHandle, id: String) -> Result<(), String> {
    let _guard = ops::device_lock().try_lock().map_err(|_| "Дождитесь завершения операции с iPhone.")?;
    let root = root_dir(&app)?;
    tokio::task::spawn_blocking(move || store::delete(&root, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// Удалить полные копии iPhone (кэш для быстрых повторов). Сохранённые копии
/// приложений не трогаются.
#[tauri::command]
pub async fn clear_app_data_device_cache(app: AppHandle) -> Result<(), String> {
    let _guard = ops::device_lock().try_lock().map_err(|_| "Дождитесь завершения операции с iPhone.")?;
    let root = root_dir(&app)?;
    tokio::task::spawn_blocking(move || {
        let dir = store::device_cache_dir(&root);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| format!("Не удалось удалить: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceBackupStatus {
    pub udid: String,
    pub device_name: Option<String>,
    /// Включено «Шифровать локальную копию» — нужен пароль копий iPhone.
    pub will_encrypt: bool,
}

#[tauri::command]
pub async fn get_app_data_backup_status(udid: Option<String>) -> Result<DeviceBackupStatus, String> {
    let s = ops::device_status(udid.as_deref().filter(|u| !u.is_empty())).await?;
    Ok(DeviceBackupStatus {
        udid: s.udid,
        device_name: s.device_name,
        will_encrypt: s.will_encrypt,
    })
}

#[derive(Debug, Deserialize)]
pub struct BackupAppInput {
    pub op_id: String,
    #[serde(default)]
    pub udid: Option<String>,
    pub bundle_id: String,
    #[serde(default)]
    pub app_name: Option<String>,
    #[serde(default)]
    pub app_store_id: Option<String>,
    /// Пароль резервных копий iPhone; только в памяти.
    #[serde(default)]
    pub backup_password: Option<String>,
}

#[tauri::command]
pub async fn backup_app_data(app: AppHandle, input: BackupAppInput) -> Result<BackupSummary, String> {
    let root = root_dir(&app)?;
    let (cancel, _guard) = begin_op(&input.op_id)?;
    let password = input.backup_password.map(Zeroizing::new);
    let manifest = ops::backup_app(
        &root,
        input.udid.as_deref().filter(|u| !u.is_empty()),
        input.bundle_id.trim(),
        ops::AppHint {
            name: input.app_name,
            app_store_id: input.app_store_id,
        },
        password.as_deref().map(String::as_str),
        "manual",
        progress_for(&app, &input.op_id),
        cancel,
    )
    .await?;
    Ok(BackupSummary::from_manifest(&manifest))
}

#[derive(Debug, Deserialize)]
pub struct RestoreInput {
    pub op_id: String,
    pub id: String,
    #[serde(default)]
    pub udid: Option<String>,
}

#[tauri::command]
pub async fn restore_app_data_backup(app: AppHandle, input: RestoreInput) -> Result<(), String> {
    let root = root_dir(&app)?;
    let (cancel, _guard) = begin_op(&input.op_id)?;
    ops::restore_backup(
        &root,
        &input.id,
        input.udid.as_deref().filter(|u| !u.is_empty()),
        progress_for(&app, &input.op_id),
        cancel,
    )
    .await
}

#[derive(Debug, Deserialize)]
pub struct ExportInput {
    pub id: String,
    pub path: String,
    /// Пароль файла; пустой — без шифрования.
    #[serde(default)]
    pub password: Option<String>,
}

#[tauri::command]
pub async fn export_app_data_backup(app: AppHandle, input: ExportInput) -> Result<String, String> {
    let root = root_dir(&app)?;
    let dest = with_extension(Path::new(&input.path), "signumapp");
    let password = input.password.filter(|p| !p.is_empty()).map(Zeroizing::new);
    let shown = dest.display().to_string();
    tokio::task::spawn_blocking(move || {
        let (dir, _) = store::load(&root, &input.id)?;
        archive::export_signumapp(
            &dir,
            &dest,
            password.as_deref().map(String::as_str),
            None,
            KdfParams::default(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(shown)
}

fn with_extension(path: &Path, ext: &str) -> PathBuf {
    let has = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(ext));
    if has {
        path.to_path_buf()
    } else {
        let mut s = path.as_os_str().to_owned();
        s.push(".");
        s.push(ext);
        PathBuf::from(s)
    }
}

#[derive(Debug, Deserialize)]
pub struct FileInput {
    pub path: String,
    #[serde(default)]
    pub password: Option<String>,
}

#[tauri::command]
pub async fn inspect_app_data_file(app: AppHandle, input: FileInput) -> Result<archive::FileSummary, String> {
    let root = root_dir(&app)?;
    let password = input.password.filter(|p| !p.is_empty()).map(Zeroizing::new);
    tokio::task::spawn_blocking(move || {
        archive::inspect(
            Path::new(&input.path),
            password.as_deref().map(String::as_str),
            &store::work_dir(&root),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Импорт `.signumapp` или `.imazingapp` в хранилище копий.
#[tauri::command]
pub async fn import_app_data_file(app: AppHandle, input: FileInput) -> Result<BackupSummary, String> {
    let root = root_dir(&app)?;
    let password = input.password.filter(|p| !p.is_empty()).map(Zeroizing::new);
    tokio::task::spawn_blocking(move || import_file(&root, Path::new(&input.path), password.as_deref().map(String::as_str)))
        .await
        .map_err(|e| e.to_string())?
}

pub fn import_file(root: &Path, path: &Path, password: Option<&str>) -> Result<BackupSummary, String> {
    let work = store::work_dir(root);
    let summary = archive::inspect(path, password, &work)?;
    if summary.encrypted && password.is_none() {
        return Err("Файл защищён паролем — введите пароль.".into());
    }
    let id = store::new_backup_id();
    let staging = store::staging_dir(root, &id)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let result = match summary.kind {
        archive::FileKind::Signumapp => archive::import_signumapp(path, password, &staging, &work).and_then(|mut m| {
            // Своё ID в хранилище; дата создания остаётся исходной.
            m.id = id.clone();
            m.source_udid = None;
            package::save_manifest(&staging, &m)?;
            Ok(m)
        }),
        archive::FileKind::Imazing => {
            let base = package::PackageManifest {
                format: package::PACKAGE_FORMAT.into(),
                format_version: package::PACKAGE_FORMAT_VERSION,
                id: id.clone(),
                created_at: now,
                reason: Some("import".into()),
                ..Default::default()
            };
            archive::import_imazing(path, &staging, base)
        }
    };
    match result {
        Ok(m) => {
            store::commit(root, &id)?;
            Ok(BackupSummary::from_manifest(&m))
        }
        Err(e) => {
            store::discard_staging(root, &id);
            Err(e)
        }
    }
}

// ---------------------------------------------------------------------------
// Откат версии в задаче установки
// ---------------------------------------------------------------------------

/// Параметры отката из интерфейса (рядом с `CatalogInstallInput`).
#[derive(Debug, Clone, Deserialize, Default)]
pub struct RollbackRequest {
    #[serde(default)]
    pub preserve_data: bool,
    /// Пароль резервных копий iPhone; кладётся только в память.
    #[serde(default)]
    pub backup_password: Option<String>,
}

/// Записать план до того, как задача попадёт в очередь.
pub fn register_rollback(
    app: &AppHandle,
    job_id: &str,
    bundle_id: &str,
    app_name: &str,
    target_version: Option<String>,
    request: RollbackRequest,
) -> Result<(), String> {
    let root = root_dir(app)?;
    plan::mark_registered_now(job_id);
    plan::set_password(job_id, request.backup_password);
    plan::save(
        &root,
        &plan::RollbackPlan {
            job_id: job_id.to_string(),
            bundle_id: bundle_id.to_string(),
            app_name: Some(app_name.to_string()).filter(|s| !s.trim().is_empty()),
            target_version,
            preserve_data: request.preserve_data,
            backup_id: None,
            restored: false,
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
        },
    )
}

pub fn rollback_plan(app: &AppHandle, job_id: &str) -> Option<plan::RollbackPlan> {
    let root = root_dir(app).ok()?;
    plan::get(&root, job_id).filter(|p| p.preserve_data)
}

/// Шаг задачи «копия данных перед откатом». Если копия уже снята этой
/// задачей (повтор) и цела — переиспользуется.
pub async fn rollback_backup_step(
    app: &AppHandle,
    job_id: &str,
    udid: &str,
    app_store_id: Option<String>,
    progress: ops::Progress,
    cancel: Arc<AtomicBool>,
) -> Result<String, String> {
    let root = root_dir(app)?;
    let mut plan = plan::get(&root, job_id).ok_or("Параметры отката потеряны. Запустите откат заново.")?;
    if let Some(id) = plan.backup_id.as_deref() {
        if store::load(&root, id).is_ok() {
            return Ok(id.to_string());
        }
    }
    let password = plan::password(job_id);
    let result = ops::backup_app(
        &root,
        Some(udid),
        &plan.bundle_id,
        ops::AppHint {
            name: plan.app_name.clone(),
            app_store_id,
        },
        password.as_deref().map(String::as_str),
        "rollback",
        progress,
        cancel,
    )
    .await;
    let manifest = match result {
        Ok(m) => m,
        // Пароль нужен, а после перезапуска Signum его в памяти нет.
        Err(e) if e == extract::NO_PASSWORD && password.is_none() && !plan::registered_now(job_id) => {
            return Err(format!("{e} {}", plan::password_lost_message()))
        }
        Err(e) => return Err(e),
    };
    plan.backup_id = Some(manifest.id.clone());
    plan::save(&root, &plan)?;
    // Копия снята — пароль больше не нужен.
    plan::clear_password(job_id);
    Ok(manifest.id)
}

/// Шаг «вернуть данные» после установки старой версии.
pub async fn rollback_restore_step(
    app: &AppHandle,
    job_id: &str,
    udid: &str,
    progress: ops::Progress,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let root = root_dir(app)?;
    let mut plan = plan::get(&root, job_id).ok_or("Параметры отката потеряны.")?;
    if plan.restored {
        return Ok(());
    }
    let id = plan.backup_id.clone().ok_or("Копия данных не найдена.")?;
    // iOS после установки ещё несколько секунд регистрирует приложение.
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    ops::restore_backup(&root, &id, Some(udid), progress, cancel).await?;
    plan.restored = true;
    plan::save(&root, &plan)?;
    Ok(())
}

/// Задача завершилась успешно — план больше не нужен (копия остаётся в списке).
pub fn finish_rollback(app: &AppHandle, job_id: &str) {
    if let Ok(root) = root_dir(app) {
        plan::remove(&root, job_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::package::tests::{manifest, temp_dir};
    use crate::app_data_backup::package::PackageWriter;

    #[test]
    fn extension_is_added_once() {
        assert_eq!(with_extension(Path::new("/a/b"), "signumapp"), PathBuf::from("/a/b.signumapp"));
        assert_eq!(with_extension(Path::new("/a/b.SignumApp"), "signumapp"), PathBuf::from("/a/b.SignumApp"));
        assert_eq!(with_extension(Path::new("/a/b.zip"), "signumapp"), PathBuf::from("/a/b.zip.signumapp"));
    }

    #[test]
    fn export_then_import_into_store() {
        let root = temp_dir("mod-root");
        let pkg = temp_dir("mod-pkg");
        let mut m = manifest("com.foo.app");
        m.source_udid = Some("UDID-SECRET".into());
        let mut w = PackageWriter::create(&pkg, m).unwrap();
        w.add_file("AppDomain-com.foo.app", "Documents/a.txt", &mut &b"data"[..], 1, None)
            .unwrap();
        w.finish().unwrap();
        let file = pkg.parent().unwrap().join(format!("{}.signumapp", uuid::Uuid::new_v4()));
        let light = KdfParams { m_cost_kib: 256, t_cost: 1, p_cost: 1 };
        archive::export_signumapp(&pkg, &file, Some("long-password"), None, light).unwrap();

        assert!(import_file(&root, &file, None).unwrap_err().contains("паролем"));
        assert!(import_file(&root, &file, Some("wrong-password")).is_err());
        let s = import_file(&root, &file, Some("long-password")).unwrap();
        assert_eq!(s.bundle_id, "com.foo.app");
        assert_eq!(s.source, "signumapp");
        assert_eq!(s.source_udid, None);
        assert!(store::valid_backup_id(&s.id));
        let listed = store::list(&root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, s.id);
        // Ошибки импорта не оставляют недописанных папок.
        assert_eq!(
            std::fs::read_dir(&root)
                .unwrap()
                .filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().ends_with(".part"))
                .count(),
            0
        );
        for d in [root, pkg] {
            std::fs::remove_dir_all(d).ok();
        }
        std::fs::remove_file(file).ok();
    }
}
