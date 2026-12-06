//! Параметры отката версии для задачи установки — по `job_id`, отдельно от
//! `CatalogInstallInput` (тот уходит в очередь, историю и повтор и паролей
//! знать не должен).
//!
//! * План (без секретов) — `rollback-plans.json` в папке копий: переживает
//!   перезапуск Signum, и возобновлённая задача не поставит старую версию
//!   без копии данных.
//! * Пароль резервных копий iPhone — только в памяти процесса
//!   (`Zeroizing`), на диск и в журнал не попадает. После перезапуска его
//!   нет — задача попросит запустить откат заново.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use zeroize::Zeroizing;

pub const PLANS_FILE: &str = "rollback-plans.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RollbackPlan {
    pub job_id: String,
    pub bundle_id: String,
    #[serde(default)]
    pub app_name: Option<String>,
    /// Версия, на которую откатываемся (для текстов).
    #[serde(default)]
    pub target_version: Option<String>,
    /// Сохранить данные: копия → установка → восстановление.
    pub preserve_data: bool,
    /// Копия уже снята (повтор задачи её переиспользует, а не снимает
    /// заново с уже откаченного приложения).
    #[serde(default)]
    pub backup_id: Option<String>,
    /// Данные уже возвращены — повтор не восстанавливает их второй раз.
    #[serde(default)]
    pub restored: bool,
    pub created_at: u64,
}

fn file_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn read_all(root: &Path) -> BTreeMap<String, RollbackPlan> {
    fs::read(root.join(PLANS_FILE))
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default()
}

fn write_all(root: &Path, plans: &BTreeMap<String, RollbackPlan>) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("Не удалось создать папку копий: {e}"))?;
    let tmp = root.join(format!("{PLANS_FILE}.tmp"));
    let json = serde_json::to_vec_pretty(plans).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| format!("Не удалось сохранить параметры отката: {e}"))?;
    fs::rename(&tmp, root.join(PLANS_FILE)).map_err(|e| format!("Не удалось сохранить параметры отката: {e}"))
}

pub fn save(root: &Path, plan: &RollbackPlan) -> Result<(), String> {
    let _g = file_lock().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut plans = read_all(root);
    plans.insert(plan.job_id.clone(), plan.clone());
    write_all(root, &plans)
}

pub fn get(root: &Path, job_id: &str) -> Option<RollbackPlan> {
    let _g = file_lock().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    read_all(root).remove(job_id)
}

pub fn remove(root: &Path, job_id: &str) {
    let _g = file_lock().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut plans = read_all(root);
    if plans.remove(job_id).is_some() {
        let _ = write_all(root, &plans);
    }
    clear_password(job_id);
}

/// Удалить планы задач, которых больше нет (очередь почищена, задача
/// удалена из истории).
pub fn retain(root: &Path, keep: impl Fn(&str) -> bool) {
    let _g = file_lock().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut plans = read_all(root);
    let before = plans.len();
    plans.retain(|id, _| keep(id));
    if plans.len() != before {
        let _ = write_all(root, &plans);
    }
}

// ---------------------------------------------------------------------------
// Пароль резервных копий iPhone — только в памяти
// ---------------------------------------------------------------------------

fn passwords() -> &'static Mutex<HashMap<String, Zeroizing<String>>> {
    static P: OnceLock<Mutex<HashMap<String, Zeroizing<String>>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Задачи отката, поставленные в этом запуске Signum: только для них
/// отсутствие пароля значит «не ввели», а не «потерян при перезапуске».
fn session_jobs() -> &'static Mutex<std::collections::HashSet<String>> {
    static S: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

pub fn mark_registered_now(job_id: &str) {
    session_jobs()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(job_id.to_string());
}

pub fn registered_now(job_id: &str) -> bool {
    session_jobs()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .contains(job_id)
}

pub fn set_password(job_id: &str, password: Option<String>) {
    let mut map = passwords().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    match password.filter(|p| !p.is_empty()) {
        Some(p) => {
            map.insert(job_id.to_string(), Zeroizing::new(p));
        }
        None => {
            map.remove(job_id);
        }
    }
}

pub fn password(job_id: &str) -> Option<Zeroizing<String>> {
    passwords()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(job_id)
        .cloned()
}

pub fn clear_password(job_id: &str) {
    passwords()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(job_id);
}

// ---------------------------------------------------------------------------
// Тексты для задачи установки
// ---------------------------------------------------------------------------

pub fn backup_failed_message(error: &str) -> String {
    format!(
        "Старая версия не установлена: не удалось сохранить данные приложения, а без копии откат мог \
         бы их потерять. {error}"
    )
}

pub fn restore_failed_message(error: &str) -> String {
    format!(
        "Старая версия установлена, но вернуть данные не удалось: {error} Копия данных сохранена — \
         «Устройства» → «Резервные копии данных» → «Восстановить»."
    )
}

pub fn password_lost_message() -> String {
    "Пароль резервных копий iPhone хранится только до закрытия Signum. Запустите откат заново и введите \
     пароль ещё раз."
        .into()
}

/// Ошибка установки при откате: iOS не дала поставить версию поверх.
/// Обычный совет «удалите приложение» здесь вреден — удаление стирает данные.
pub fn install_error_message(error: &str, has_backup: bool) -> String {
    let lower = error.to_lowercase();
    let conflict = lower.contains("уже стоит приложение")
        || lower.contains("уже установлено")
        || lower.contains("bundleidconflictwithotheridentifier")
        || lower.contains("applicationalreadyinstalled")
        || lower.contains("already installed");
    if !conflict {
        return error.to_string();
    }
    let backup = if has_backup {
        "Копия данных уже сохранена: «Устройства» → «Резервные копии данных». Если всё же удалите \
         приложение, после установки старой версии нажмите там «Восстановить»."
    } else {
        "Если всё же решите удалить приложение, сначала сохраните его данные: «Устройства» → \
         «Резервные копии данных»."
    };
    format!(
        "iPhone не дал поставить старую версию поверх текущей. Не удаляйте приложение просто так — \
         удаление сотрёт его данные. {backup}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::package::tests::temp_dir;

    fn plan(job: &str) -> RollbackPlan {
        RollbackPlan {
            job_id: job.into(),
            bundle_id: "com.foo.app".into(),
            app_name: Some("Foo".into()),
            target_version: Some("1.0".into()),
            preserve_data: true,
            backup_id: None,
            restored: false,
            created_at: 1,
        }
    }

    #[test]
    fn plans_persist_without_passwords() {
        let root = temp_dir("plans");
        assert!(get(&root, "a").is_none());
        save(&root, &plan("a")).unwrap();
        save(&root, &plan("b")).unwrap();
        set_password("a", Some("secret-backup-pass".into()));
        let mut a = get(&root, "a").unwrap();
        assert_eq!(a, plan("a"));
        a.backup_id = Some("x".into());
        save(&root, &a).unwrap();
        assert_eq!(get(&root, "a").unwrap().backup_id.as_deref(), Some("x"));
        // Пароль не попадает в файл планов.
        let raw = fs::read_to_string(root.join(PLANS_FILE)).unwrap();
        assert!(!raw.contains("secret-backup-pass"));
        assert_eq!(password("a").as_deref().map(String::as_str), Some("secret-backup-pass"));
        remove(&root, "a");
        assert!(get(&root, "a").is_none());
        assert!(password("a").is_none());
        retain(&root, |id| id != "b");
        assert!(get(&root, "b").is_none());
        set_password("c", Some(String::new()));
        assert!(password("c").is_none());
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn rollback_install_conflict_never_advises_plain_uninstall() {
        for raw in [
            "На iPhone уже стоит приложение с таким же идентификатором, но подписанное другим сертификатом. Удалите его с телефона и повторите установку.",
            "Такое приложение уже установлено на iPhone. Удалите его и повторите установку.",
            "ApplicationAlreadyInstalled",
        ] {
            for has_backup in [true, false] {
                let text = install_error_message(raw, has_backup);
                assert!(text.contains("сотрёт"), "{text}");
                assert!(!text.contains("Удалите его"), "{text}");
                assert!(text.contains("Резервные копии данных"));
            }
        }
        assert_eq!(install_error_message("Нет места", true), "Нет места");
    }
}
