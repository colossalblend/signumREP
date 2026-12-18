//! Оркестрация: снять копию данных приложения с iPhone и вернуть её обратно.
//!
//! Копия: lockdown (шифруются ли копии) → installation_proxy (приложение
//! установлено? его группы) → mobilebackup2 полной копией в
//! `device-cache/<udid>` (следующая того же телефона — инкрементальная) →
//! извлечение доменов приложения в пакет `<id>`.
//!
//! Восстановление: приложение должно быть установлено → из пакета собирается
//! разреженная незашифрованная копия только с доменами приложения →
//! mobilebackup2 restore (`RemoveItemsNotRestored = false`: остальное на
//! телефоне не трогается) → iPhone перезагружается.
//!
//! Тут нет ничего от Tauri: прогресс — колбэк, отмена — флаг. Так это же
//! вызывается и из команд экрана «Устройства», и из задачи установки.

use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use super::device;
use super::extract::{self, ExtractRequest};
use super::package::{self, EntryKind, PackageManifest, PACKAGE_FORMAT, PACKAGE_FORMAT_VERSION};
use super::store;

/// (фаза, проценты 0..100, текст)
pub type Progress = Arc<dyn Fn(&str, f64, &str) + Send + Sync>;

/// Одна операция с iPhone за раз: mobilebackup2 не любит параллельных сеансов,
/// а две полные копии одного телефона в одну папку испортят друг друга.
pub(super) fn device_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Переложить прогресс mobilebackup2 (0..100) в отрезок `from..to` общего.
fn forward_progress(
    progress: Progress,
    phase: &'static str,
    message: String,
    from: f64,
    to: f64,
) -> (tokio::sync::watch::Sender<f64>, tokio::task::JoinHandle<()>) {
    let (tx, mut rx) = tokio::sync::watch::channel(0.0f64);
    let handle = tokio::spawn(async move {
        while rx.changed().await.is_ok() {
            let p = *rx.borrow();
            progress(phase, scale(p, from, to), &format!("{message} — {}%", p.round() as i64));
        }
    });
    (tx, handle)
}

pub fn scale(p: f64, from: f64, to: f64) -> f64 {
    from + (to - from) * (p.clamp(0.0, 100.0) / 100.0)
}

/// Что известно о приложении заранее (из каталога / магазина).
#[derive(Debug, Clone, Default)]
pub struct AppHint {
    pub name: Option<String>,
    pub app_store_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BackupStatus {
    pub udid: String,
    pub device_name: Option<String>,
    pub will_encrypt: bool,
}

pub async fn device_status(udid: Option<&str>) -> Result<BackupStatus, String> {
    let dev = device::connect(udid).await?;
    let facts = device::facts(&dev).await?;
    Ok(BackupStatus {
        udid: dev.udid.clone(),
        device_name: facts.device_name,
        will_encrypt: facts.will_encrypt,
    })
}

/// Снять копию данных приложения. Возвращает сохранённый пакет.
#[allow(clippy::too_many_arguments)]
pub async fn backup_app(
    root: &Path,
    udid: Option<&str>,
    bundle_id: &str,
    hint: AppHint,
    password: Option<&str>,
    reason: &str,
    progress: Progress,
    cancel: Arc<AtomicBool>,
) -> Result<PackageManifest, String> {
    if !package::valid_bundle_id(bundle_id) {
        return Err("Некорректный идентификатор приложения.".into());
    }
    progress("connect", 0.0, "Подключение к iPhone");
    let _lock = device_lock().lock().await;
    if cancel.load(std::sync::atomic::Ordering::Relaxed) { return Err("Сохранение отменено.".into()); }
    let dev = device::connect(udid).await?;
    let facts = device::facts(&dev).await?;
    let app = device::app_facts(&dev, bundle_id).await?.ok_or_else(|| {
        format!(
            "Приложение {} не установлено на iPhone — сохранять нечего.",
            hint.name.as_deref().unwrap_or(bundle_id)
        )
    })?;
    let cache_root = store::device_cache_dir(root);
    let cached = cache_root.join(&dev.udid);
    if facts.will_encrypt {
        let pw = password.filter(|p| !p.is_empty()).ok_or(extract::NO_PASSWORD)?;
        // Прошлая копия того же телефона есть — проверим пароль сразу, а не
        // после долгого копирования.
        extract::check_password(&cached, pw)?;
    }
    std::fs::create_dir_all(&cache_root).map_err(|e| format!("Не удалось создать папку копии: {e}"))?;

    let (tx, fwd) = forward_progress(
        progress.clone(),
        "backup",
        "Резервная копия iPhone".into(),
        2.0,
        80.0,
    );
    progress("backup", 2.0, "Резервная копия iPhone");
    let result = device::backup(&dev, &cache_root, tx, cancel.clone()).await;
    let _ = fwd.await;
    result?;

    let id = store::new_backup_id();
    let staging = store::staging_dir(root, &id)?;
    let base = PackageManifest {
        format: PACKAGE_FORMAT.into(),
        format_version: PACKAGE_FORMAT_VERSION,
        id: id.clone(),
        bundle_id: bundle_id.to_string(),
        app_name: app.name.clone().or(hint.name),
        app_version: app.version.clone(),
        app_build: app.build.clone(),
        app_store_id: hint.app_store_id,
        ios_version: facts.product_version.clone(),
        device_model: facts.product_type.clone(),
        device_name: facts.device_name.clone(),
        source_udid: Some(dev.udid.clone()),
        created_at: now_unix(),
        source: "device".into(),
        reason: Some(reason.to_string()),
        ..Default::default()
    };
    progress("extract", 80.0, "Сохраняем данные приложения");
    let work = store::work_dir(root);
    let bundle = bundle_id.to_string();
    let groups = app.groups.clone();
    let password = password.map(|p| zeroize::Zeroizing::new(p.to_string()));
    let progress_x = progress.clone();
    let cancel_x = cancel.clone();
    let staging_x = staging.clone();
    let extracted = tokio::task::spawn_blocking(move || {
        let req = ExtractRequest {
            bundle_id: &bundle,
            groups: groups.as_deref(),
            password: password.as_deref().map(String::as_str),
        };
        extract::extract_app(
            &cached,
            &req,
            &work,
            &staging_x,
            base,
            &mut |done, total| {
                let p = if total == 0 { 100.0 } else { done as f64 * 100.0 / total as f64 };
                progress_x("extract", scale(p, 80.0, 99.0), "Сохраняем данные приложения");
            },
            &cancel_x,
        )
    })
    .await
    .map_err(|e| format!("Сохранение данных прервалось: {e}"))?;
    let manifest = match extracted {
        Ok(m) => m,
        Err(e) => {
            store::discard_staging(root, &id);
            return Err(e);
        }
    };
    if cancel.load(std::sync::atomic::Ordering::Relaxed) {
        store::discard_staging(root, &id);
        return Err("Сохранение отменено.".into());
    }
    if let Err(error) = store::commit(root, &id) {
        store::discard_staging(root, &id);
        return Err(error);
    }
    progress("done", 100.0, "Данные приложения сохранены");
    Ok(manifest)
}

/// Оставить в пакете для восстановления только группы, которые есть у
/// установленного приложения (если iOS их сообщила): чужой контейнер iOS
/// не создаст, и восстановление целиком упадёт.
pub fn filter_for_target(manifest: &PackageManifest, groups: Option<&[String]>) -> PackageManifest {
    let mut m = manifest.clone();
    if let Some(groups) = groups {
        let keep = |domain: &str| match domain.strip_prefix("AppDomainGroup-") {
            Some(g) => groups.iter().any(|x| x == g),
            None => true,
        };
        m.entries.retain(|e| keep(&e.domain));
        m.domains.retain(|d| keep(d));
    }
    m
}

/// Вернуть данные из сохранённой копии `id` на iPhone.
pub async fn restore_backup(
    root: &Path,
    id: &str,
    udid: Option<&str>,
    progress: Progress,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    let _lock = device_lock().lock().await;
    if cancel.load(std::sync::atomic::Ordering::Relaxed) { return Err("Восстановление отменено.".into()); }
    progress("verify", 0.0, "Проверяем копию");
    let (pkg_dir, manifest) = store::load(root, id)?;
    let (pkg_dir, manifest) = tokio::task::spawn_blocking(move || {
        package::verify_blobs(&pkg_dir, &manifest)?;
        Ok::<_, String>((pkg_dir, manifest))
    }).await.map_err(|_| "Проверка копии прервана.")??;
    progress("connect", 0.0, "Подключение к iPhone");
    let dev = device::connect(udid).await?;
    let name = manifest.app_name.clone().unwrap_or_else(|| manifest.bundle_id.clone());
    let app = device::app_facts(&dev, &manifest.bundle_id).await?.ok_or_else(|| {
        format!(
            "Сначала установите «{name}» на iPhone: данные возвращаются в установленное приложение."
        )
    })?;
    let target = filter_for_target(&manifest, app.groups.as_deref());
    if !target.entries.iter().any(|e| e.kind == EntryKind::File) {
        return Err("В копии нет файлов для восстановления.".into());
    }

    progress("prepare", 3.0, "Готовим данные для iPhone");
    let template = extract::restore_template(&store::device_cache_dir(root).join(&dev.udid));
    let work = store::work_dir(root).join(format!("restore-{}", uuid::Uuid::new_v4()));
    let udid_owned = dev.udid.clone();
    let work_x = work.clone();
    let built = tokio::task::spawn_blocking(move || {
        package::build_restore_backup(&pkg_dir, &target, &work_x, &udid_owned, &template, now_unix())
    })
    .await
    .map_err(|e| format!("Подготовка прервалась: {e}"))?;
    if let Err(e) = built {
        let _ = std::fs::remove_dir_all(&work);
        return Err(e);
    }

    if cancel.load(std::sync::atomic::Ordering::Relaxed) {
        let _ = std::fs::remove_dir_all(&work);
        return Err("Восстановление отменено.".into());
    }
    let (tx, fwd) = forward_progress(progress.clone(), "restore", "Восстановление на iPhone".into(), 10.0, 99.0);
    progress("restore", 10.0, "Восстановление на iPhone");
    let result = device::restore(&dev, &work, true, tx, cancel).await;
    let _ = fwd.await;
    let _ = std::fs::remove_dir_all(&work);
    result?;
    progress(
        "done",
        100.0,
        "Данные возвращены. iPhone перезагрузится — после включения откройте приложение.",
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::package::tests::manifest;
    use crate::app_data_backup::package::PackageEntry;

    #[test]
    fn progress_scaling() {
        assert_eq!(scale(0.0, 10.0, 90.0), 10.0);
        assert_eq!(scale(50.0, 10.0, 90.0), 50.0);
        assert_eq!(scale(150.0, 10.0, 90.0), 90.0);
        assert_eq!(scale(-5.0, 10.0, 90.0), 10.0);
    }

    #[test]
    fn foreign_groups_dropped_for_restore() {
        let mut m = manifest("com.foo.app");
        for domain in ["AppDomain-com.foo.app", "AppDomainGroup-group.keep", "AppDomainGroup-group.gone"] {
            m.domains.push(domain.into());
            m.entries.push(PackageEntry {
                domain: domain.into(),
                path: "a".into(),
                kind: EntryKind::File,
                size: 1,
                mtime: 0,
                protection_class: None,
            });
        }
        let groups = vec!["group.keep".to_string()];
        let t = filter_for_target(&m, Some(&groups));
        assert_eq!(t.domains, vec!["AppDomain-com.foo.app", "AppDomainGroup-group.keep"]);
        assert_eq!(t.entries.len(), 2);
        // iOS не сообщила группы — ничего не выкидываем.
        assert_eq!(filter_for_target(&m, None).entries.len(), 3);
    }
}
