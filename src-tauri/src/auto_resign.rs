//! Автопереподпись: за сутки до конца 7-дневной подписи Signum сам
//! подписывает приложение заново тем же Apple ID и ставит поверх старого
//! (данные на iPhone остаются) — по кабелю или по Wi-Fi, как AltStore, но без
//! отдельного сервера: работает, пока Signum открыт или свёрнут в трей.
//!
//! Устройство модуля:
//! * чистая логика расписания (`verdict`, `plan`, `backoff_secs`,
//!   `after_failure`…) — без ввода-вывода, покрыта тестами;
//! * хранилище исходных IPA (`retain_source`, `prune_sources`) — копия
//!   оригинала в папке данных приложения, чтобы переподписать было из чего,
//!   даже если человек удалил или переместил свой файл;
//! * склейка с остальным Signum: планировщик раз в 30 минут, постановка
//!   задачи в общую очередь установок, отметка результата, уведомления и
//!   команды для интерфейса.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

use crate::{apple_signing, wifi_sync};

// ---------------------------------------------------------------------------
// Параметры расписания
// ---------------------------------------------------------------------------

/// Как часто планировщик просыпается.
pub const CHECK_INTERVAL_SECS: u64 = 30 * 60;
/// Первая проверка после запуска: даём Signum подняться и найти iPhone.
pub const FIRST_CHECK_DELAY_SECS: u64 = 90;
/// За сколько до конца подписи переподписываем.
pub const RESIGN_LEAD_SECS: u64 = 24 * 3600;
/// Пауза после первой неудачи; дальше удваивается.
pub const RETRY_BASE_SECS: u64 = 30 * 60;
/// Самая длинная пауза между попытками.
pub const RETRY_MAX_SECS: u64 = 6 * 3600;
/// Если iPhone не в сети, а до конца подписи меньше этого — напоминаем.
pub const OFFLINE_WARN_SECS: u64 = 6 * 3600;
/// Сколько места можно занять копиями исходных IPA.
pub const SOURCE_CAP_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Событие для окна: список/статусы поменялись — перечитать.
pub const CHANGED_EVENT: &str = "auto-resign-changed";

// ---------------------------------------------------------------------------
// Состояние одной записи
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ResignState {
    /// Ещё не пробовали.
    #[default]
    Idle,
    /// Задача стоит в очереди установок.
    Queued,
    /// Задача выполняется.
    Running,
    Succeeded,
    /// Временная ошибка (сеть, Apple, установка) — повторим с паузой.
    Failed,
    /// Apple просит код 2FA или пароль — сами не повторяем, ждём человека.
    NeedsAuth,
    /// iPhone не виден ни по кабелю, ни по Wi-Fi.
    DeviceOffline,
    /// Лимит бесплатного аккаунта (App ID / 3 приложения).
    LimitReached,
    /// Исходного IPA больше нет.
    NoSource,
}

impl ResignState {
    fn is_problem(self) -> bool {
        matches!(
            self,
            Self::Failed | Self::NeedsAuth | Self::DeviceOffline | Self::LimitReached | Self::NoSource
        )
    }
}

/// Итог последней попытки — хранится в записи подписанного приложения.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResignStatus {
    #[serde(default)]
    pub state: ResignState,
    /// Для человека, без кодов ошибок.
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub last_attempt: Option<u64>,
    #[serde(default)]
    pub last_success: Option<u64>,
    /// Неудачи подряд — от них считается пауза.
    #[serde(default)]
    pub failures: u32,
    /// Раньше этого времени сами не пробуем.
    #[serde(default)]
    pub next_attempt: Option<u64>,
    #[serde(default)]
    pub job_id: Option<String>,
    /// usb | wifi — как ставили в последний раз.
    #[serde(default)]
    pub link: Option<String>,
    /// Последнюю попытку начал планировщик, а не человек.
    #[serde(default)]
    pub automatic: bool,
    /// О каком состоянии уже сообщили уведомлением — чтобы не повторять.
    #[serde(default)]
    pub notified: Option<ResignState>,
}

// ---------------------------------------------------------------------------
// Чистая логика расписания
// ---------------------------------------------------------------------------

/// Когда пора переподписывать подпись, истекающую в `expires`.
pub fn due_at(expires: u64) -> u64 {
    expires.saturating_sub(RESIGN_LEAD_SECS)
}

/// Пауза после `failures` неудач подряд: 30 мин, 1 ч, 2 ч, 4 ч, дальше 6 ч.
pub fn backoff_secs(failures: u32) -> u64 {
    if failures == 0 {
        return 0;
    }
    let shift = (failures - 1).min(16);
    RETRY_BASE_SECS
        .saturating_mul(1u64 << shift)
        .min(RETRY_MAX_SECS)
}

/// Что известно о записи для решения «пора ли».
#[derive(Debug, Clone)]
pub struct Candidate<'a> {
    pub bundle_id: &'a str,
    pub expires_unix: Option<u64>,
    /// Общий переключатель и переключатель приложения.
    pub enabled: bool,
    /// Подписано через Apple ID. Свой сертификат продлением не обновить:
    /// срок задаёт профиль, переподпись им ничего не даст.
    pub supported: bool,
    pub status: &'a ResignStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Verdict {
    Unsupported,
    Off,
    UnknownExpiry,
    NotYet { due_at: u64 },
    /// Задача уже в очереди или выполняется.
    InFlight,
    /// Нужен человек (2FA/пароль).
    NeedsUser,
    Backoff { until: u64 },
    Due,
}

pub fn verdict(c: &Candidate<'_>, now: u64, job_pending: bool) -> Verdict {
    if !c.supported {
        return Verdict::Unsupported;
    }
    if !c.enabled {
        return Verdict::Off;
    }
    if job_pending {
        return Verdict::InFlight;
    }
    let Some(expires) = c.expires_unix else {
        return Verdict::UnknownExpiry;
    };
    let due = due_at(expires);
    if now < due {
        return Verdict::NotYet { due_at: due };
    }
    match c.status.state {
        ResignState::NeedsAuth => return Verdict::NeedsUser,
        // Задачи нет, а статус говорит «в очереди»: Signum закрыли посреди
        // работы или задачу убрали. Не ждём вечно, но и не дёргаем сразу.
        ResignState::Queued | ResignState::Running => {
            let until = c.status.last_attempt.unwrap_or(0) + RETRY_BASE_SECS;
            if now < until {
                return Verdict::Backoff { until };
            }
            return Verdict::Due;
        }
        _ => {}
    }
    match c.status.next_attempt {
        Some(until) if now < until => Verdict::Backoff { until },
        _ => Verdict::Due,
    }
}

/// Какие приложения ставить в очередь сейчас. Каждое — не больше одного раза,
/// и не те, у которых задача уже есть.
pub fn plan<'a>(
    candidates: &[Candidate<'a>],
    now: u64,
    pending: &HashSet<String>,
) -> Vec<&'a str> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for c in candidates {
        if !seen.insert(c.bundle_id) {
            continue;
        }
        if verdict(c, now, pending.contains(c.bundle_id)) == Verdict::Due {
            out.push(c.bundle_id);
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureKind {
    NeedsAuth,
    DeviceOffline,
    LimitReached,
    NoSource,
    Cancelled,
    Transient,
}

/// Разбор текста ошибки задачи подписи.
pub fn classify_failure(error: &str) -> FailureKind {
    let lower = error.to_lowercase();
    if lower.contains("sign_ipa_cancelled") || lower.contains("отменена") {
        return FailureKind::Cancelled;
    }
    if lower.contains("sign_ipa_needs_2fa")
        || lower.contains("sign_ipa_auth_required")
        || (lower.contains("sign_ipa_dev_login_failed")
            && (lower.contains("пароль") || lower.contains("2fa") || lower.contains("код подтверждения")))
    {
        return FailureKind::NeedsAuth;
    }
    if lower.contains("sign_ipa_app_id_limit")
        || lower.contains("maximum number of apps")
        || lower.contains("maximum number of installed apps")
        || lower.contains("free developer profile")
    {
        return FailureKind::LimitReached;
    }
    if lower.contains("sign_ipa_file_required") {
        return FailureKind::NoSource;
    }
    if lower.contains("sign_ipa_device_disconnected")
        || lower.contains("sign_ipa_device_required")
        || lower.contains("iphone не найден")
        || lower.contains("no device found")
    {
        return FailureKind::DeviceOffline;
    }
    FailureKind::Transient
}

/// Убрать служебный код («SIGN_IPA_…: ») — человеку он ни о чём не говорит.
pub fn human_message(error: &str) -> String {
    let trimmed = error.trim();
    let text = match trimmed.split_once(": ") {
        Some((code, rest))
            if !code.is_empty()
                && code
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') =>
        {
            rest.trim()
        }
        _ => trimmed,
    };
    let text = match text {
        "SIGN_IPA_DEVICE_DISCONNECTED" => "iPhone не в сети: ни по кабелю, ни по Wi-Fi.",
        "SIGN_IPA_FILE_REQUIRED" => "Исходный IPA не найден.",
        "SIGN_IPA_AUTH_REQUIRED" => "Нужно войти в Apple ID.",
        "SIGN_IPA_CANCELLED" => "Отменено.",
        other => other,
    };
    let mut out: String = text.chars().take(400).collect();
    if out.is_empty() {
        out = "Неизвестная ошибка".into();
    }
    out
}

pub fn after_queued(prev: &ResignStatus, now: u64, job_id: &str, automatic: bool) -> ResignStatus {
    ResignStatus {
        state: ResignState::Queued,
        message: None,
        last_attempt: Some(now),
        job_id: Some(job_id.to_string()),
        automatic,
        next_attempt: None,
        ..prev.clone()
    }
}

pub fn after_success(prev: &ResignStatus, now: u64, link: Option<&str>) -> ResignStatus {
    ResignStatus {
        state: ResignState::Succeeded,
        message: None,
        last_attempt: prev.last_attempt.or(Some(now)),
        last_success: Some(now),
        failures: 0,
        // Страховка от петли: даже если Apple вдруг выдала профиль с тем же
        // сроком, следующая попытка — не раньше чем через RETRY_MAX.
        next_attempt: Some(now + RETRY_MAX_SECS),
        job_id: None,
        link: link.map(str::to_string).or_else(|| prev.link.clone()),
        automatic: prev.automatic,
        notified: prev.notified,
    }
}

pub fn after_failure(prev: &ResignStatus, kind: FailureKind, error: &str, now: u64) -> ResignStatus {
    let message = Some(human_message(error));
    let mut next = ResignStatus {
        message,
        job_id: None,
        last_attempt: prev.last_attempt.or(Some(now)),
        ..prev.clone()
    };
    match kind {
        FailureKind::NeedsAuth => {
            next.state = ResignState::NeedsAuth;
            next.failures = prev.failures.saturating_add(1);
            // Сами больше не пробуем: каждая попытка — новый код на iPhone.
            next.next_attempt = None;
        }
        FailureKind::DeviceOffline => {
            next.state = ResignState::DeviceOffline;
            // Проверка связи дешёвая — следующий обход планировщика.
            next.next_attempt = None;
        }
        FailureKind::LimitReached => {
            next.state = ResignState::LimitReached;
            next.failures = prev.failures.saturating_add(1);
            next.next_attempt = Some(now + RETRY_MAX_SECS);
        }
        FailureKind::NoSource => {
            next.state = ResignState::NoSource;
            next.next_attempt = None;
        }
        FailureKind::Cancelled => {
            next.state = ResignState::Failed;
            next.message = Some("Отменено. Повторим позже сами или нажмите «Переподписать сейчас».".into());
            next.next_attempt = Some(now + RETRY_MAX_SECS);
        }
        FailureKind::Transient => {
            next.state = ResignState::Failed;
            next.failures = prev.failures.saturating_add(1);
            next.next_attempt = Some(now + backoff_secs(next.failures));
        }
    }
    next
}

/// Нужно ли уведомление при переходе `prev → next`.
///
/// Успех — всегда (раз в неделю это полезно). О проблеме — один раз на
/// состояние: повторные неудачи того же рода молча ждут следующего окна.
/// Про «iPhone не в сети» — только когда до конца подписи осталось мало.
pub fn should_notify(prev: &ResignStatus, next: &ResignStatus, expires: Option<u64>, now: u64) -> bool {
    match next.state {
        ResignState::Succeeded => true,
        ResignState::DeviceOffline => {
            prev.notified != Some(ResignState::DeviceOffline)
                && expires.is_some_and(|at| at <= now + OFFLINE_WARN_SECS)
        }
        state if state.is_problem() => prev.notified != Some(state),
        _ => false,
    }
}

// ---------------------------------------------------------------------------
// Копии исходных IPA
// ---------------------------------------------------------------------------

pub fn sources_dir(app_data: &Path) -> PathBuf {
    app_data.join("resign-sources")
}

pub fn source_file_name(bundle_id: &str) -> String {
    let clean: String = bundle_id
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let clean = clean.trim_matches('.');
    format!("{}.ipa", if clean.is_empty() { "app" } else { clean })
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Сохранить копию исходного IPA. Сначала пробуем жёсткую ссылку — она не
/// занимает места и переживёт удаление оригинала; не вышло (другой диск) —
/// копируем.
pub fn retain_source(dir: &Path, bundle_id: &str, source: &Path) -> Result<PathBuf, String> {
    if !source.is_file() {
        return Err("исходный IPA не найден".into());
    }
    fs::create_dir_all(dir).map_err(|e| format!("папка копий: {e}"))?;
    let dest = dir.join(source_file_name(bundle_id));
    if dest.is_file() && same_file(&dest, source) {
        return Ok(dest);
    }
    let part = dir.join(format!("{}.part", source_file_name(bundle_id)));
    let _ = fs::remove_file(&part);
    if fs::hard_link(source, &part).is_err() {
        fs::copy(source, &part).map_err(|e| {
            let _ = fs::remove_file(&part);
            format!("копия IPA: {e}")
        })?;
    }
    // На Windows rename не заменяет существующий файл.
    let _ = fs::remove_file(&dest);
    fs::rename(&part, &dest).map_err(|e| {
        let _ = fs::remove_file(&part);
        format!("копия IPA: {e}")
    })?;
    Ok(dest)
}

/// Убрать копии приложений, которых больше нет в списке, и самые старые, если
/// копии заняли больше `cap` байт. Самую свежую не трогаем никогда.
/// `keep` — (bundle id, когда подписано).
pub fn prune_sources(dir: &Path, keep: &[(String, u64)], cap: u64) -> Vec<PathBuf> {
    let mut removed = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return removed;
    };
    let wanted: Vec<(String, u64)> = keep
        .iter()
        .map(|(bundle, at)| (source_file_name(bundle), *at))
        .collect();
    let mut kept: Vec<(PathBuf, u64, u64)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        if !path.is_file() {
            continue;
        }
        match wanted.iter().find(|(file, _)| *file == name) {
            Some((_, signed_at)) => {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                kept.push((path, *signed_at, size));
            }
            None => {
                // Недокачанные .part и копии забытых приложений.
                if fs::remove_file(&path).is_ok() {
                    removed.push(path);
                }
            }
        }
    }
    let mut total: u64 = kept.iter().map(|(_, _, size)| size).sum();
    if total <= cap {
        return removed;
    }
    kept.sort_by_key(|(_, signed_at, _)| *signed_at);
    let newest = kept.len().saturating_sub(1);
    for (index, (path, _, size)) in kept.iter().enumerate() {
        if total <= cap || index == newest {
            break;
        }
        if fs::remove_file(path).is_ok() {
            total = total.saturating_sub(*size);
            removed.push(path.clone());
        }
    }
    removed
}

// ---------------------------------------------------------------------------
// Склейка с Signum
// ---------------------------------------------------------------------------

/// Чтение-изменение-запись списка подписанных приложений в cache.json — по
/// одному: планировщик и задача подписи пишут его из разных потоков.
fn cache_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub fn cache_guard() -> std::sync::MutexGuard<'static, ()> {
    cache_lock().lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn wake() -> &'static tokio::sync::Notify {
    static WAKE: OnceLock<tokio::sync::Notify> = OnceLock::new();
    WAKE.get_or_init(tokio::sync::Notify::new)
}

static LAST_CHECK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Разбудить планировщик раньше срока (включили переключатель и т.п.).
pub fn trigger_check() {
    wake().notify_one();
}

fn global_enabled(app: &AppHandle) -> bool {
    crate::load_settings(app)
        .map(|s| s.auto_resign_before_expiry)
        .unwrap_or(false)
}

fn record_supported(record: &crate::SignedAppRecord) -> bool {
    !matches!(record.cert_mode, Some(apple_signing::CertMode::Custom))
        && record.cert_name.is_none()
}

fn record_enabled(record: &crate::SignedAppRecord, global: bool) -> bool {
    global && record.auto_resign.unwrap_or(true)
}

/// Где лежит IPA для переподписи: своя копия, иначе файл человека.
pub fn source_path(record: &crate::SignedAppRecord) -> Option<PathBuf> {
    record
        .source_ipa
        .as_deref()
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| Some(PathBuf::from(&record.ipa_path)).filter(|p| p.is_file()))
}

fn emit_changed(app: &AppHandle) {
    let _ = app.emit(CHANGED_EVENT, serde_json::json!({}));
}

/// Поменять статус записи и, если надо, уведомить.
fn update_status(
    app: &AppHandle,
    bundle_id: &str,
    change: impl FnOnce(&ResignStatus) -> ResignStatus,
) -> Option<(crate::SignedAppRecord, ResignStatus)> {
    let _guard = cache_guard();
    let mut cache = crate::load_cache(app);
    let record = cache
        .signed_apps
        .iter_mut()
        .find(|r| r.bundle_id == bundle_id)?;
    let prev = record.resign.clone();
    let mut next = change(&prev);
    let notify = should_notify(&prev, &next, record.expires_unix, crate::unix_now());
    if notify {
        next.notified = Some(next.state);
    } else if !next.state.is_problem() && next.state != ResignState::Succeeded {
        next.notified = prev.notified;
    }
    record.resign = next.clone();
    let snapshot = record.clone();
    let _ = crate::save_cache(app, &cache);
    drop(_guard);
    emit_changed(app);
    if notify {
        notify_user(app, &snapshot, &next);
    }
    Some((snapshot, prev))
}

fn notify_user(app: &AppHandle, record: &crate::SignedAppRecord, status: &ResignStatus) {
    let title = if record.title.trim().is_empty() {
        record.bundle_id.as_str()
    } else {
        record.title.trim()
    };
    let detail = status.message.clone().unwrap_or_default();
    let (head, body) = match status.state {
        ResignState::Succeeded => (
            "Подпись продлена".to_string(),
            match record.expires_unix {
                Some(at) => format!(
                    "{title}: переподписано, работает до {}. Данные на iPhone на месте.",
                    crate::signing_profile::unix_to_ru_date(at)
                ),
                None => format!("{title}: переподписано. Данные на iPhone на месте."),
            },
        ),
        ResignState::NeedsAuth => (
            "Нужно подтвердить Apple ID для переподписи".to_string(),
            format!("{title}: Apple просит код или пароль. Откройте Signum и нажмите «Переподписать сейчас»."),
        ),
        ResignState::DeviceOffline => (
            "iPhone не в сети".to_string(),
            format!("{title}: подпись скоро истечёт. Подключите iPhone кабелем или к той же сети Wi-Fi, что и компьютер."),
        ),
        ResignState::LimitReached => (
            "Лимит бесплатного Apple ID".to_string(),
            format!("{title}: {detail}"),
        ),
        ResignState::NoSource => (
            "Нет файла для переподписи".to_string(),
            format!("{title}: исходный IPA пропал. Выберите файл и подпишите заново."),
        ),
        _ => (
            "Переподпись не удалась".to_string(),
            format!("{title}: {detail} Повторим сами."),
        ),
    };
    crate::show_signum_notification(app, &head, &body);
}

/// Есть ли задача подписи для этой записи (в очереди или идёт).
async fn pending_bundles(app: &AppHandle) -> (HashSet<String>, HashSet<String>) {
    let state = app.state::<crate::AppState>();
    let jobs = state.jobs.lock().await;
    let mut bundles = HashSet::new();
    let mut paths = HashSet::new();
    for job in jobs.values() {
        if !matches!(job.status, crate::JobStatus::Queued | crate::JobStatus::Running) {
            continue;
        }
        if let Some(crate::RetryPayload::SignAndInstall(input)) = &job.retry_payload {
            if let Some(bundle) = input.renewal_of.as_deref() {
                bundles.insert(bundle.to_string());
            }
            paths.insert(input.ipa_path.clone());
        }
    }
    (bundles, paths)
}

fn record_pending(record: &crate::SignedAppRecord, bundles: &HashSet<String>, paths: &HashSet<String>) -> bool {
    bundles.contains(&record.bundle_id)
        || paths.contains(&record.ipa_path)
        || record.source_ipa.as_ref().is_some_and(|p| paths.contains(p))
}

/// Как сейчас доступен iPhone. Сначала usbmuxd (быстро, знает про Wi-Fi);
/// если он сам не ответил — опрос через ideviceinfo, как везде в Signum.
/// Ответ usbmuxd «такого нет» окончателен: ideviceinfo ходит через него же.
async fn reach_device(app: &AppHandle, udid: &str) -> wifi_sync::DeviceLinks {
    if let Ok(links) = wifi_sync::links_for(udid).await {
        return links;
    }
    let mut links = wifi_sync::DeviceLinks {
        udid: udid.to_string(),
        ..Default::default()
    };
    if let Ok(devices) = crate::list_connected_devices_inner(app).await {
        if let Some(device) = devices.iter().find(|d| d.udid.eq_ignore_ascii_case(udid)) {
            links.usb = matches!(device.connection.as_str(), "usb" | "both");
            links.wifi = matches!(device.connection.as_str(), "wifi" | "both");
        }
    }
    links
}

/// Задача переподписи для записи.
fn build_input(
    record: &crate::SignedAppRecord,
    source: &Path,
    link: &str,
    unattended: bool,
) -> Result<apple_signing::SignAndInstallInput, String> {
    let mut input = crate::renewal_input(record)?;
    input.ipa_path = source.to_string_lossy().into_owned();
    input.renewal_of = Some(record.bundle_id.clone());
    input.unattended = unattended;
    input.apple_id = record.apple_id.clone();
    input.install_link = Some(link.to_string());
    Ok(input)
}

fn has_saved_password(record: &crate::SignedAppRecord, app: &AppHandle) -> bool {
    let email = record
        .apple_id
        .clone()
        .or_else(|| crate::active_account_email(app));
    email.is_some_and(|email| {
        crate::history_secrets::load_history_password(&email)
            .is_some_and(|p| !p.trim().is_empty())
    })
}

/// Поставить переподпись в очередь. `unattended` — начал планировщик: без
/// ожидания кода 2FA и только на тот же iPhone.
pub async fn start_renewal(app: &AppHandle, bundle_id: &str, unattended: bool) -> Result<String, String> {
    let record = crate::load_cache(app)
        .signed_apps
        .into_iter()
        .find(|r| r.bundle_id == bundle_id)
        .ok_or_else(|| "Это приложение не подписывалось через Signum".to_string())?;
    let (bundles, paths) = pending_bundles(app).await;
    if record_pending(&record, &bundles, &paths) {
        return Err("Подпись этого приложения уже в очереди.".into());
    }
    let now = crate::unix_now();
    let Some(source) = source_path(&record) else {
        let error = "SIGN_IPA_FILE_REQUIRED: Исходный IPA-файл больше не лежит по прежнему пути, а копии нет. Выберите файл и подпишите заново.";
        update_status(app, bundle_id, |prev| after_failure(prev, FailureKind::NoSource, error, now));
        return Err(human_message(error));
    };
    let supported = record_supported(&record);
    if supported && !has_saved_password(&record, app) {
        let error = "SIGN_IPA_AUTH_REQUIRED: Пароль Apple ID для переподписи не сохранён. Войдите снова на странице «Аккаунт».";
        update_status(app, bundle_id, |prev| after_failure(prev, FailureKind::NeedsAuth, error, now));
        return Err(human_message(error));
    }
    let Some(udid) = record.udid.clone().filter(|u| !u.trim().is_empty()) else {
        return Err("Неизвестно, на какой iPhone ставилось приложение. Подпишите его заново из файла.".into());
    };
    let links = reach_device(app, &udid).await;
    let Some(link) = links.preferred_link() else {
        let error = "SIGN_IPA_DEVICE_DISCONNECTED: iPhone не виден ни по кабелю, ни по Wi-Fi. Подключите его кабелем или включите подключение по Wi-Fi на странице «Устройства».";
        update_status(app, bundle_id, |prev| after_failure(prev, FailureKind::DeviceOffline, error, now));
        return Err(human_message(error));
    };
    let input = build_input(&record, &source, link, unattended)?;
    let job_id = crate::push_sign_job(app, input).await?;
    update_status(app, bundle_id, |prev| {
        let mut next = after_queued(prev, now, &job_id, unattended);
        next.link = Some(link.to_string());
        next
    });
    Ok(job_id)
}

/// Один обход: что истекает в ближайшие сутки — в очередь.
pub async fn run_check(app: &AppHandle) {
    LAST_CHECK.store(crate::unix_now(), std::sync::atomic::Ordering::Relaxed);
    prune_kept_sources(app);
    if crate::demo_active() || !global_enabled(app) {
        return;
    }
    let now = crate::unix_now();
    let records = crate::load_cache(app).signed_apps;
    let (bundles, paths) = pending_bundles(app).await;
    let pending: HashSet<String> = records
        .iter()
        .filter(|r| record_pending(r, &bundles, &paths))
        .map(|r| r.bundle_id.clone())
        .collect();
    let candidates: Vec<Candidate<'_>> = records
        .iter()
        .map(|r| Candidate {
            bundle_id: &r.bundle_id,
            expires_unix: r.expires_unix,
            enabled: record_enabled(r, true),
            supported: record_supported(r),
            status: &r.resign,
        })
        .collect();
    let due: Vec<String> = plan(&candidates, now, &pending)
        .into_iter()
        .map(str::to_string)
        .collect();
    for bundle in due {
        match start_renewal(app, &bundle, true).await {
            Ok(job) => crate::ipatool_debug_log(&format!("auto-resign {bundle}: queued {job}")),
            Err(error) => crate::ipatool_debug_log(&format!("auto-resign {bundle}: {error}")),
        }
    }
}

/// Планировщик: живёт всё время работы Signum, в том числе в трее.
pub async fn scheduler(app: AppHandle) {
    if crate::DEMO_MODE {
        return;
    }
    let _ = tokio::time::timeout(Duration::from_secs(FIRST_CHECK_DELAY_SECS), wake().notified()).await;
    loop {
        run_check(&app).await;
        let _ = tokio::time::timeout(Duration::from_secs(CHECK_INTERVAL_SECS), wake().notified()).await;
    }
}

fn prune_kept_sources(app: &AppHandle) {
    let Ok(app_data) = app.path().app_data_dir() else {
        return;
    };
    let keep: Vec<(String, u64)> = crate::load_cache(app)
        .signed_apps
        .iter()
        .map(|r| (r.bundle_id.clone(), r.signed_at))
        .collect();
    for path in prune_sources(&sources_dir(&app_data), &keep, SOURCE_CAP_BYTES) {
        crate::ipatool_debug_log(&format!("auto-resign: removed kept IPA {}", path.display()));
    }
}

/// Сохранить исходник подписанного приложения. Тяжёлое копирование — вне
/// потоков рантайма. Ошибка не мешает подписи: переподпишем из файла человека.
pub async fn keep_source(app: &AppHandle, bundle_id: &str, source: &Path) -> Option<PathBuf> {
    let dir = sources_dir(&app.path().app_data_dir().ok()?);
    let bundle = bundle_id.to_string();
    let source = source.to_path_buf();
    let result = tokio::task::spawn_blocking(move || retain_source(&dir, &bundle, &source))
        .await
        .ok()?;
    match result {
        Ok(path) => Some(path),
        Err(error) => {
            crate::ipatool_debug_log(&format!("auto-resign: keep source failed: {error}"));
            None
        }
    }
}

/// Задача подписи взялась за работу.
pub fn job_started(app: &AppHandle, input: &apple_signing::SignAndInstallInput) {
    if let Some(bundle) = input.renewal_of.as_deref() {
        update_status(app, bundle, |prev| ResignStatus {
            state: ResignState::Running,
            ..prev.clone()
        });
    }
}

/// Задача подписи закончилась.
pub fn job_finished(
    app: &AppHandle,
    input: &apple_signing::SignAndInstallInput,
    result: &Result<(), String>,
) {
    let Some(bundle) = input.renewal_of.as_deref() else {
        return;
    };
    let now = crate::unix_now();
    match result {
        Ok(()) => {
            update_status(app, bundle, |prev| after_success(prev, now, input.install_link.as_deref()));
        }
        Err(error) => {
            let kind = classify_failure(error);
            update_status(app, bundle, |prev| after_failure(prev, kind, error, now));
            if kind == FailureKind::NeedsAuth {
                let _ = app.emit("auto-resign-needs-auth", serde_json::json!({ "bundle_id": bundle }));
            }
        }
    }
}

/// Найти iPhone для задачи переподписи. Другой телефон не подставляем: на нём
/// нет этого приложения и его данных.
pub async fn resolve_renewal_device(
    app: &AppHandle,
    input: &apple_signing::SignAndInstallInput,
) -> Result<(String, String), String> {
    let udid = input
        .udid
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .ok_or_else(|| "SIGN_IPA_DEVICE_REQUIRED".to_string())?
        .to_string();
    let links = reach_device(app, &udid).await;
    let wanted = input.install_link.as_deref().unwrap_or("usb");
    let link = if wanted == "wifi" && links.wifi {
        "wifi"
    } else {
        links
            .preferred_link()
            .ok_or_else(|| "SIGN_IPA_DEVICE_DISCONNECTED: iPhone не виден ни по кабелю, ни по Wi-Fi.".to_string())?
    };
    Ok((udid, link.to_string()))
}

/// Поставить подписанный IPA поверх старого на конкретный iPhone.
/// `install` на уже стоящий bundle id — это обновление: данные остаются.
pub async fn install_signed(
    app: &AppHandle,
    job_id: &str,
    ipa: &Path,
    udid: &str,
    link: &str,
) -> Result<(), String> {
    let tools = crate::resolve_tool_paths(app)?;
    crate::require_idevice_tools(&tools)?;
    let run = |network: bool, verb: &'static str| {
        let mut args: Vec<String> = Vec::new();
        if network {
            args.push("-n".into());
        }
        args.extend(["-u".into(), udid.to_string(), verb.into(), ipa.to_string_lossy().into_owned()]);
        let progress = crate::ProcessProgress::new(app.clone(), job_id.into(), "install".into(), 90.0, 99.0);
        let program = tools.ideviceinstaller.clone();
        async move {
            match crate::run_process(&program, &args, Duration::from_secs(360), Some(progress)).await {
                Ok(_) => Ok(()),
                Err(e) if crate::is_sinf_warning_only_install_output(&e) => Ok(()),
                Err(e) => Err(e),
            }
        }
    };
    let network = link == "wifi";
    let error = match run(network, "install").await {
        Ok(()) => return Ok(()),
        Err(error) => error,
    };
    if crate::is_device_missing_error(&error) {
        // Кабель выдернули посреди работы — пробуем по Wi-Fi.
        if !network {
            return run(true, "install").await.map_err(|e| {
                if crate::is_device_missing_error(&e) {
                    "SIGN_IPA_DEVICE_DISCONNECTED: iPhone пропал во время установки.".to_string()
                } else {
                    e
                }
            });
        }
        return Err("SIGN_IPA_DEVICE_DISCONNECTED: iPhone пропал во время установки.".into());
    }
    if crate::install_failure_allows_upgrade_retry(&error, false) {
        return run(network, "upgrade").await.map_err(|_| error);
    }
    Err(error)
}

// ---------------------------------------------------------------------------
// Команды интерфейса
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct AppView {
    #[serde(flatten)]
    pub record: crate::SignedAppRecord,
    pub auto_enabled: bool,
    pub supported: bool,
    pub verdict: Verdict,
    pub due_at: Option<u64>,
    pub source_available: bool,
    pub source_kept: bool,
    pub in_flight: bool,
}

/// Сколько действующих бесплатных подписей на одном iPhone (iOS пускает 3).
#[derive(Debug, Clone, Serialize)]
pub struct FreeDeviceUsage {
    pub udid: String,
    pub apps: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Overview {
    pub enabled: bool,
    pub launch_at_login: bool,
    /// Автозапуск включён ещё и «работой в фоне» в настройках.
    pub background_enabled: bool,
    pub check_interval_secs: u64,
    pub lead_secs: u64,
    pub last_check: Option<u64>,
    pub next_check: Option<u64>,
    pub apps: Vec<AppView>,
    pub needs_auth: Vec<String>,
    pub free_devices: Vec<FreeDeviceUsage>,
    pub devices: Vec<wifi_sync::DeviceLinks>,
    pub devices_error: Option<String>,
}

#[tauri::command]
pub async fn auto_resign_overview(app: AppHandle) -> Result<Overview, String> {
    let settings = crate::load_settings(&app)?;
    let global = settings.auto_resign_before_expiry;
    let now = crate::unix_now();
    let mut records = crate::load_cache(&app).signed_apps;
    records.sort_by_key(|r| std::cmp::Reverse(r.signed_at));
    let (bundles, paths) = pending_bundles(&app).await;
    let mut apps = Vec::new();
    let mut needs_auth = Vec::new();
    let mut free: Vec<FreeDeviceUsage> = Vec::new();
    for record in records {
        let pending = record_pending(&record, &bundles, &paths);
        let supported = record_supported(&record);
        let enabled = record_enabled(&record, global);
        let verdict = verdict(
            &Candidate {
                bundle_id: &record.bundle_id,
                expires_unix: record.expires_unix,
                enabled,
                supported,
                status: &record.resign,
            },
            now,
            pending,
        );
        if record.resign.state == ResignState::NeedsAuth {
            needs_auth.push(record.bundle_id.clone());
        }
        let kept = record
            .source_ipa
            .as_deref()
            .is_some_and(|p| Path::new(p).is_file());
        // Лимит «3 приложения» касается действующих подписей на iPhone.
        if record.team_kind == "free" && record.expires_unix.is_some_and(|at| at > now) {
            let udid = record.udid.clone().unwrap_or_default();
            match free.iter_mut().find(|f| f.udid == udid) {
                Some(slot) => slot.apps += 1,
                None => free.push(FreeDeviceUsage { udid, apps: 1 }),
            }
        }
        apps.push(AppView {
            auto_enabled: record.auto_resign.unwrap_or(true),
            supported,
            verdict,
            due_at: record.expires_unix.map(due_at),
            source_available: source_path(&record).is_some(),
            source_kept: kept,
            in_flight: pending,
            record,
        });
    }
    let (devices, devices_error) = match wifi_sync::device_links().await {
        Ok(list) => (list, None),
        Err(error) => (Vec::new(), Some(error)),
    };
    let last = LAST_CHECK.load(std::sync::atomic::Ordering::Relaxed);
    Ok(Overview {
        enabled: global,
        launch_at_login: settings.launch_at_login,
        background_enabled: settings.background_enabled,
        check_interval_secs: CHECK_INTERVAL_SECS,
        lead_secs: RESIGN_LEAD_SECS,
        last_check: (last > 0).then_some(last),
        next_check: (last > 0).then_some(last + CHECK_INTERVAL_SECS),
        apps,
        needs_auth,
        free_devices: free,
        devices,
        devices_error,
    })
}

#[tauri::command]
pub async fn set_auto_resign_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    let mut settings = crate::load_settings(&app)?;
    settings.auto_resign_before_expiry = enabled;
    crate::save_settings(app.clone(), settings)?;
    emit_changed(&app);
    if enabled {
        trigger_check();
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppToggleInput {
    pub bundle_id: String,
    pub enabled: bool,
}

#[tauri::command]
pub async fn set_app_auto_resign(app: AppHandle, input: AppToggleInput) -> Result<(), String> {
    {
        let _guard = cache_guard();
        let mut cache = crate::load_cache(&app);
        let record = cache
            .signed_apps
            .iter_mut()
            .find(|r| r.bundle_id == input.bundle_id)
            .ok_or_else(|| "Приложение не найдено".to_string())?;
        record.auto_resign = Some(input.enabled);
        crate::save_cache(&app, &cache)?;
    }
    emit_changed(&app);
    if input.enabled {
        trigger_check();
    }
    Ok(())
}

#[tauri::command]
pub async fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let mut settings = crate::load_settings(&app)?;
    settings.launch_at_login = enabled;
    crate::save_settings(app.clone(), settings)?;
    emit_changed(&app);
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleInput {
    pub bundle_id: String,
}

/// «Переподписать сейчас» — человек рядом, так что код 2FA можно спросить.
#[tauri::command]
pub async fn resign_now(app: AppHandle, input: BundleInput) -> Result<String, String> {
    start_renewal(&app, input.bundle_id.trim(), false).await
}

/// Убрать приложение из списка (и его копию IPA).
#[tauri::command]
pub async fn forget_signed_app(app: AppHandle, input: BundleInput) -> Result<(), String> {
    {
        let _guard = cache_guard();
        let mut cache = crate::load_cache(&app);
        cache.signed_apps.retain(|r| r.bundle_id != input.bundle_id);
        crate::save_cache(&app, &cache)?;
    }
    prune_kept_sources(&app);
    emit_changed(&app);
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct UdidInput {
    pub udid: String,
}

#[tauri::command]
pub async fn get_device_wifi_status(input: UdidInput) -> Result<wifi_sync::WifiStatus, String> {
    Ok(wifi_sync::wifi_status(&input.udid).await)
}

/// «Включить подключение по Wi-Fi» — нажатие кнопки и есть согласие.
#[tauri::command]
pub async fn enable_device_wifi(app: AppHandle, input: UdidInput) -> Result<wifi_sync::WifiStatus, String> {
    if crate::demo_active() {
        return Err("Недоступно в демо-режиме".into());
    }
    wifi_sync::enable_wifi_sync(input.udid.trim()).await?;
    crate::ipatool_debug_log("wifi-sync: EnableWifiConnections=true");
    emit_changed(&app);
    Ok(wifi_sync::wifi_status(&input.udid).await)
}

// ---------------------------------------------------------------------------
// Тесты
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;
    const H: u64 = 3600;

    fn cand<'a>(bundle: &'a str, expires: Option<u64>, status: &'a ResignStatus) -> Candidate<'a> {
        Candidate {
            bundle_id: bundle,
            expires_unix: expires,
            enabled: true,
            supported: true,
            status,
        }
    }

    #[test]
    fn renews_only_inside_the_last_day() {
        let idle = ResignStatus::default();
        // 25 часов до конца — рано.
        assert_eq!(
            verdict(&cand("a", Some(NOW + 25 * H), &idle), NOW, false),
            Verdict::NotYet { due_at: NOW + H }
        );
        // Ровно сутки — пора.
        assert_eq!(verdict(&cand("a", Some(NOW + 24 * H), &idle), NOW, false), Verdict::Due);
        assert_eq!(verdict(&cand("a", Some(NOW + 2 * H), &idle), NOW, false), Verdict::Due);
        // Уже истекла — тоже переподписываем: приложение снова откроется.
        assert_eq!(verdict(&cand("a", Some(NOW - 3 * H), &idle), NOW, false), Verdict::Due);
        assert_eq!(verdict(&cand("a", None, &idle), NOW, false), Verdict::UnknownExpiry);
    }

    #[test]
    fn switches_and_custom_certificates_are_respected() {
        let idle = ResignStatus::default();
        let mut c = cand("a", Some(NOW + H), &idle);
        c.enabled = false;
        assert_eq!(verdict(&c, NOW, false), Verdict::Off);
        c.enabled = true;
        c.supported = false;
        assert_eq!(verdict(&c, NOW, false), Verdict::Unsupported);
    }

    #[test]
    fn backoff_doubles_and_is_capped() {
        assert_eq!(backoff_secs(0), 0);
        assert_eq!(backoff_secs(1), 30 * 60);
        assert_eq!(backoff_secs(2), H);
        assert_eq!(backoff_secs(3), 2 * H);
        assert_eq!(backoff_secs(4), 4 * H);
        assert_eq!(backoff_secs(5), 6 * H);
        assert_eq!(backoff_secs(50), 6 * H);
        assert_eq!(backoff_secs(u32::MAX), 6 * H);
    }

    #[test]
    fn transient_failures_wait_longer_each_time() {
        let mut status = ResignStatus::default();
        let mut now = NOW;
        let mut pauses = Vec::new();
        for _ in 0..4 {
            status = after_failure(&status, FailureKind::Transient, "SIGN_IPA_NETWORK: нет сети", now);
            let until = status.next_attempt.unwrap();
            pauses.push(until - now);
            // До конца паузы — не трогаем, после — снова пора.
            let c = cand("a", Some(now + H), &status);
            assert_eq!(verdict(&c, now + 60, false), Verdict::Backoff { until });
            assert_eq!(verdict(&c, until, false), Verdict::Due);
            now = until;
        }
        assert_eq!(pauses, vec![30 * 60, H, 2 * H, 4 * H]);
        assert_eq!(status.state, ResignState::Failed);
        assert_eq!(status.message.as_deref(), Some("нет сети"));
    }

    #[test]
    fn two_factor_stops_automatic_retries() {
        let status = after_failure(
            &ResignStatus::default(),
            classify_failure("SIGN_IPA_NEEDS_2FA: Apple просит код"),
            "SIGN_IPA_NEEDS_2FA: Apple просит код",
            NOW,
        );
        assert_eq!(status.state, ResignState::NeedsAuth);
        // Сколько бы ни прошло — сам не повторяет.
        for later in [NOW, NOW + H, NOW + 48 * H] {
            assert_eq!(verdict(&cand("a", Some(NOW + H), &status), later, false), Verdict::NeedsUser);
        }
        // Человек нажал «Переподписать сейчас» и всё прошло — снова по расписанию.
        let ok = after_success(&after_queued(&status, NOW + 2 * H, "job", false), NOW + 2 * H, Some("usb"));
        assert_eq!(ok.state, ResignState::Succeeded);
        assert_eq!(ok.failures, 0);
        assert_eq!(
            verdict(&cand("a", Some(NOW + 9 * 24 * H), &ok), NOW + 3 * H, false),
            Verdict::NotYet { due_at: NOW + 8 * 24 * H }
        );
    }

    #[test]
    fn success_does_not_loop_even_with_an_old_expiry() {
        let ok = after_success(&ResignStatus::default(), NOW, Some("wifi"));
        // Срок почему-то не сдвинулся — всё равно ждём RETRY_MAX.
        assert_eq!(
            verdict(&cand("a", Some(NOW + H), &ok), NOW + H / 2, false),
            Verdict::Backoff { until: NOW + RETRY_MAX_SECS }
        );
        assert_eq!(ok.link.as_deref(), Some("wifi"));
    }

    #[test]
    fn no_duplicate_jobs() {
        let idle = ResignStatus::default();
        let list = [
            cand("a", Some(NOW + H), &idle),
            cand("a", Some(NOW + H), &idle),
            cand("b", Some(NOW + H), &idle),
            cand("c", Some(NOW + 3 * 24 * H), &idle),
        ];
        let none = HashSet::new();
        assert_eq!(plan(&list, NOW, &none), vec!["a", "b"]);
        // У «a» уже есть задача — второй не будет.
        let pending: HashSet<String> = ["a".to_string()].into_iter().collect();
        assert_eq!(plan(&list, NOW, &pending), vec!["b"]);
        assert_eq!(verdict(&list[0], NOW, true), Verdict::InFlight);
    }

    #[test]
    fn stale_queued_status_is_retried_after_a_pause() {
        let queued = after_queued(&ResignStatus::default(), NOW, "job-1", true);
        let c = cand("a", Some(NOW + H), &queued);
        // Задача ещё живёт — ждём её.
        assert_eq!(verdict(&c, NOW + 10, true), Verdict::InFlight);
        // Задачи нет (Signum перезапустили) — не сразу, а после паузы.
        assert_eq!(
            verdict(&c, NOW + 10, false),
            Verdict::Backoff { until: NOW + RETRY_BASE_SECS }
        );
        assert_eq!(verdict(&c, NOW + RETRY_BASE_SECS, false), Verdict::Due);
    }

    #[test]
    fn offline_device_is_checked_again_next_round() {
        let status = after_failure(
            &ResignStatus::default(),
            FailureKind::DeviceOffline,
            "SIGN_IPA_DEVICE_DISCONNECTED",
            NOW,
        );
        assert_eq!(status.state, ResignState::DeviceOffline);
        assert_eq!(status.failures, 0);
        assert_eq!(verdict(&cand("a", Some(NOW + H), &status), NOW + 1, false), Verdict::Due);
        assert_eq!(status.message.as_deref(), Some("iPhone не в сети: ни по кабелю, ни по Wi-Fi."));
    }

    #[test]
    fn errors_are_sorted_out() {
        assert_eq!(classify_failure("SIGN_IPA_AUTH_REQUIRED"), FailureKind::NeedsAuth);
        assert_eq!(
            classify_failure("SIGN_IPA_DEV_LOGIN_FAILED: Apple не принял пароль. Выйдите и войдите снова"),
            FailureKind::NeedsAuth
        );
        assert_eq!(
            classify_failure("SIGN_IPA_DEV_LOGIN_FAILED: Apple временно не отвечает"),
            FailureKind::Transient
        );
        assert_eq!(classify_failure("SIGN_IPA_APP_ID_LIMIT: лимит"), FailureKind::LimitReached);
        assert_eq!(
            classify_failure("SIGN_IPA_INSTALL_FAILED: ApplicationVerificationFailed: This device has reached the maximum number of installed apps using a free developer profile"),
            FailureKind::LimitReached
        );
        assert_eq!(classify_failure("SIGN_IPA_DEVICE_DISCONNECTED"), FailureKind::DeviceOffline);
        assert_eq!(classify_failure("SIGN_IPA_FILE_REQUIRED"), FailureKind::NoSource);
        assert_eq!(classify_failure("SIGN_IPA_CANCELLED"), FailureKind::Cancelled);
        assert_eq!(classify_failure("Установка отменена"), FailureKind::Cancelled);
        assert_eq!(classify_failure("SIGN_IPA_NETWORK: нет сети"), FailureKind::Transient);
    }

    #[test]
    fn limit_and_cancel_wait_the_longest_pause() {
        let limit = after_failure(&ResignStatus::default(), FailureKind::LimitReached, "SIGN_IPA_APP_ID_LIMIT: x", NOW);
        assert_eq!(limit.next_attempt, Some(NOW + RETRY_MAX_SECS));
        let cancel = after_failure(&ResignStatus::default(), FailureKind::Cancelled, "SIGN_IPA_CANCELLED", NOW);
        assert_eq!(cancel.next_attempt, Some(NOW + RETRY_MAX_SECS));
        assert_eq!(cancel.failures, 0);
    }

    #[test]
    fn one_notification_per_problem() {
        let idle = ResignStatus::default();
        let failed = after_failure(&idle, FailureKind::Transient, "x", NOW);
        assert!(should_notify(&idle, &failed, Some(NOW + H), NOW));
        let announced = ResignStatus {
            notified: Some(ResignState::Failed),
            ..failed.clone()
        };
        let again = after_failure(&announced, FailureKind::Transient, "x", NOW + H);
        assert!(!should_notify(&announced, &again, Some(NOW + H), NOW + H));
        // Другая беда — новое уведомление.
        let auth = after_failure(&announced, FailureKind::NeedsAuth, "SIGN_IPA_NEEDS_2FA", NOW);
        assert!(should_notify(&announced, &auth, Some(NOW + H), NOW));
        // Успех сообщаем всегда.
        let ok = after_success(&announced, NOW, None);
        assert!(should_notify(&announced, &ok, Some(NOW + 7 * 24 * H), NOW));
    }

    #[test]
    fn offline_is_announced_only_when_time_runs_out() {
        let idle = ResignStatus::default();
        let offline = after_failure(&idle, FailureKind::DeviceOffline, "x", NOW);
        assert!(!should_notify(&idle, &offline, Some(NOW + 20 * H), NOW));
        assert!(should_notify(&idle, &offline, Some(NOW + 5 * H), NOW));
    }

    #[test]
    fn human_message_drops_codes() {
        assert_eq!(human_message("SIGN_IPA_NETWORK: Нет связи"), "Нет связи");
        assert_eq!(human_message("Просто текст: с двоеточием"), "Просто текст: с двоеточием");
        assert_eq!(human_message("SIGN_IPA_DEVICE_DISCONNECTED"), "iPhone не в сети: ни по кабелю, ни по Wi-Fi.");
        assert_eq!(human_message(""), "Неизвестная ошибка");
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("signum-resign-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn source_is_kept_and_survives_the_original() {
        let root = temp_dir("keep");
        let original = root.join("Bank.ipa");
        fs::write(&original, b"ipa-bytes").unwrap();
        let store = root.join("store");
        let kept = retain_source(&store, "ru.bank/app", &original).unwrap();
        assert_eq!(kept.file_name().unwrap(), "ru.bank_app.ipa");
        // Повторно с той же копией — ничего не ломается.
        assert_eq!(retain_source(&store, "ru.bank/app", &kept).unwrap(), kept);
        fs::remove_file(&original).unwrap();
        assert_eq!(fs::read(&kept).unwrap(), b"ipa-bytes");
        assert!(retain_source(&store, "x", &original).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn pruning_drops_forgotten_and_oldest_but_never_newest() {
        let dir = temp_dir("prune");
        for (name, size) in [("a.ipa", 40), ("b.ipa", 40), ("c.ipa", 40), ("gone.ipa", 5), ("a.ipa.part", 1)] {
            fs::write(dir.join(name), vec![0u8; size]).unwrap();
        }
        let keep = vec![("a".to_string(), 10), ("b".to_string(), 30), ("c".to_string(), 20)];
        let removed = prune_sources(&dir, &keep, 90);
        let names: HashSet<String> = removed
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        // Забытое и самое старое (a) ушли, b (новейшее) и c остались.
        assert!(names.contains("gone.ipa") && names.contains("a.ipa.part") && names.contains("a.ipa"));
        assert!(dir.join("b.ipa").is_file() && dir.join("c.ipa").is_file());
        // Даже если одна копия больше лимита — новейшую не трогаем.
        let removed = prune_sources(&dir, &keep, 1);
        assert!(dir.join("b.ipa").is_file());
        assert_eq!(removed.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
