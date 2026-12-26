use regex::Regex;
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

use crate::{api_http_client, api_urls, APP_BUILD, APP_VERSION};

static DIAG_ACTIVE: AtomicBool = AtomicBool::new(false);
static LOG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagStatus {
    pub active: bool,
    pub has_log: bool,
}

fn diag_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("diag");
    fs::create_dir_all(&dir).map_err(|e| format!("Не удалось подготовить запись: {e}"))?;
    Ok(dir)
}

fn flag_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(diag_dir(app)?.join("active"))
}

fn log_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(diag_dir(app)?.join("session.log"))
}

pub(crate) fn redact(input: &str) -> String {
    let mut text = if input.contains('\x1b') { crate::strip_ansi(input) } else { input.to_string() };
    static EMAIL: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static TOKEN: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static PASS: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static CODE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static PATH_WIN: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static PATH_UNIX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static UDID: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static LOGIN_NAME: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let email = EMAIL.get_or_init(|| {
        Regex::new(r"(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}").unwrap()
    });
    let token = TOKEN.get_or_init(|| {
        Regex::new(r"(?i)(bearer\s+|token[=:]\s*|passwordtoken[=:]\s*|cookie[=:]\s*)[^\s,&]+")
            .unwrap()
    });
    let pass = PASS.get_or_init(|| {
        Regex::new(r"(?i)(--password|-p|--keychain-passphrase|--auth-code|-a)\s+\S+")
            .unwrap()
    });
    let code = CODE.get_or_init(|| Regex::new(r"\b\d{6}\b").unwrap());
    let path_win = PATH_WIN.get_or_init(|| {
        Regex::new(r#"(?i)([A-Z]:\\+Users\\+)[^\\"\r\n]+"#).unwrap()
    });
    let path_unix = PATH_UNIX.get_or_init(|| {
        Regex::new(r"(/(?:Users|home)/)[^/\s]+").unwrap()
    });
    let udid = UDID.get_or_init(|| Regex::new(r"(?i)[0-9a-f]{40}|[0-9a-f]{8}-?[0-9a-f]{16}").unwrap());
    text = udid.replace_all(&text, "[id]").into_owned();
    let login_name = LOGIN_NAME.get_or_init(|| {
        Regex::new(r"(?i)\bname=[^\r\n]*?\s+(storefront|success)=").unwrap()
    });
    text = login_name.replace_all(&text, "name=[hidden] $1=").into_owned();
    text = email.replace_all(&text, "[email]").into_owned();
    text = token.replace_all(&text, "${1}[hidden]").into_owned();
    text = pass.replace_all(&text, "$1 [hidden]").into_owned();
    text = code.replace_all(&text, "[code]").into_owned();
    text = path_win.replace_all(&text, "${1}[user]").into_owned();
    text = path_unix.replace_all(&text, "${1}[user]").into_owned();
    static JSON_SECRET: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static PLIST_SECRET: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static KV_SECRET: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let json_secret = JSON_SECRET.get_or_init(|| {
        // Also cover a clipped last field and escaped quotes inside its value.
        Regex::new(r#"(?im)"([a-z0-9_-]*token|password|authorization|dsPersonId|dsid|myacinfo|cookie|name|firstName|lastName|fullName|phoneNumber|numberWithDialCode|udid|uniqueDeviceID)"\s*:\s*(?:"(?:[^"\\\r\n]|\\.)*(?:"|$)|[0-9]+)"#).unwrap()
    });
    let plist_secret = PLIST_SECRET.get_or_init(|| {
        Regex::new(r"(?im)<key>(password|[a-z0-9_-]*token|dsPersonId|dsid|myacinfo|name|firstName|lastName|udid|uniqueDeviceID)</key>\s*<string>[^<\r\n]*(?:</string>|$)").unwrap()
    });
    let kv_secret = KV_SECRET.get_or_init(|| {
        Regex::new(r"(?i)\b(passwordToken|accessToken|sessionToken|dsPersonId|dsid|myacinfo|guid|password|passphrase|api[_-]?key|secret|udid|authorization|cookie)[ \t]*[:=][^\r\n]*").unwrap()
    });
    text = json_secret.replace_all(&text, r#""$1":"[hidden]""#).into_owned();
    text = plist_secret
        .replace_all(&text, "<key>$1</key><string>[hidden]</string>")
        .into_owned();
    text = kv_secret.replace_all(&text, "$1=[hidden]").into_owned();
    text
}

pub(crate) fn short_url(url: &str) -> String {
    let cut = url.split(['?', '#']).next().unwrap_or(url);
    redact(cut)
}

/// Request metadata only, including for automatic support reports.
pub fn http(method: &str, url: &str, status: u16, _extra: &str, body: &[u8]) {
    if !is_active() {
        return;
    }
    // Login responses and redirects may contain credentials under new field names.
    let direction = if status == 0 { ">>" } else { "<<" };
    note("http", &format!("{direction} {method} {} -> {status} body({}b)", short_url(url), body.len()));
}

/// Текст ошибки вместе со всей цепочкой причин (`source()`).
///
/// reqwest сверху пишет только «error sending request for url (...)», а что
/// именно сломалось — DNS, TCP-подключение, TLS или прокси — лежит в причинах.
/// Без них логи с Windows, где каталог не грузился, нельзя было разобрать.
pub fn error_chain(error: &(dyn std::error::Error + 'static)) -> String {
    let mut out = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !out.contains(&text) {
            out.push_str(" <- ");
            out.push_str(&text);
        }
        source = cause.source();
    }
    out
}

pub fn http_err(method: &str, url: &str, error: &str) {
    if !is_active() {
        return;
    }
    note(
        "http",
        &format!("{method} {} FAIL {}", short_url(url), redact(error)),
    );
}

pub fn proc_out(program: &str, exit: Option<i32>, output: &str) {
    if !is_active() {
        return;
    }
    let name = std::path::Path::new(program)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(program);
    note(
        "proc",
        &format!(
            "{name} exit={} out({}c) {}",
            exit.map(|c| c.to_string()).unwrap_or_else(|| "-".into()),
            output.chars().count(),
            clip(&redact(output), 6000)
        ),
    );
}

pub fn is_technical_fault(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("discarding cookies")
        || lower.contains("cookiejar")
        || lower.contains("illegal base64")
        || lower.contains("cannot unmarshal")
        || lower.contains("failed to get account")
        || lower.contains("failed to get item")
        || lower.contains("cannot load cookies")
        || (lower.contains("panic") && lower.contains("cookie"))
}

fn is_expected_notice(text: &str) -> bool {
    let lower = text.to_lowercase();
    if lower.contains("не удалось сменить страну") {
        return true;
    }
    if lower.contains("нет доступных версий") {
        return true;
    }
    if lower.contains("нет подтвержд") && lower.contains("верси") {
        return true;
    }
    if lower.contains("не найдено в app store")
        || lower.contains("удалили из магазина")
        || (lower.contains("недоступно") && lower.contains("регион"))
    {
        return true;
    }
    false
}

fn skip_auto(message: &str) -> bool {
    let text = message.trim();
    if text.is_empty() {
        return true;
    }
    if is_technical_fault(text) {
        return false;
    }
    let lower = text.to_lowercase();
    if lower.contains("отменено") || lower.contains("cancelled") {
        return true;
    }
    if lower.contains("signum_2fa_required") {
        return true;
    }
    if lower.contains("введите код") || (lower.contains("нужен код") && lower.contains("iphone")) {
        return true;
    }
    is_expected_notice(text)
}

fn clip(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        text.to_string()
    } else {
        format!("{}…", text.chars().take(max).collect::<String>())
    }
}

pub fn is_active() -> bool {
    DIAG_ACTIVE.load(Ordering::Relaxed)
}

fn opted_in(dir: &Path) -> bool {
    dir.parent().and_then(|base| fs::read_to_string(base.join("settings.json")).ok())
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(crate::strip_utf8_bom(&raw)).ok())
        .is_some_and(|settings| settings["auto_diag_opt_in"] == true)
}

fn select_recording(path: Option<PathBuf>, auto: bool) {
    DIAG_ACTIVE.store(false, Ordering::Relaxed);
    if let Ok(mut slot) = LOG_PATH.lock() {
        *slot = path;
        AUTO_SESSION.store(auto, Ordering::Relaxed);
        DIAG_ACTIVE.store(slot.is_some(), Ordering::Relaxed);
    }
}

pub fn apply_preference(app: &AppHandle, enabled: bool) {
    if manual_recording(app) { return; }
    let path = diag_dir(app).ok().map(|dir| dir.join("automatic.log"));
    if enabled {
        select_recording(path, true);
    } else {
        let was_auto = AUTO_SESSION.load(Ordering::Relaxed);
        select_recording(None, false);
        if was_auto {
            if let Some(path) = path { let _ = fs::remove_file(path); }
        }
    }
}

pub fn on_startup(app: &AppHandle) {
    let manual = manual_recording(app);
    let consent = diag_dir(app).is_ok_and(|dir| opted_in(&dir));
    if manual {
        select_recording(log_file_path(app).ok(), false);
    } else {
        apply_preference(app, consent);
    }
    if consent { retry_pending_uploads(app); }
    if is_active() {
        note(
            "session",
            &format!(
                "start version={} build={} os={} запись={}",
                crate::APP_VERSION,
                crate::APP_BUILD,
                std::env::consts::OS,
                if manual { "вручную" } else { "автоматически" },
            ),
        );
    }
}

/// Идёт ли запись, начатая приложением самостоятельно.
static AUTO_SESSION: AtomicBool = AtomicBool::new(false);
static RESTART_FOR_RECORDING: AtomicBool = AtomicBool::new(false);

pub fn note(kind: &str, msg: &str) {
    if !DIAG_ACTIVE.load(Ordering::Relaxed) {
        return;
    }
    let path = {
        let slot = LOG_PATH.lock().ok();
        slot.and_then(|g| g.clone())
    };
    let Some(path) = path else {
        return;
    };
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!("{ts} [{kind}] {}\n", redact(msg));
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

fn report_text(log: &str) -> String {
    // Older versions saved single-line HTTP previews and redirect locations.
    // Pending reports can survive an upgrade. Strip those before exporting or sending.
    static PREVIEW: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let preview = PREVIEW.get_or_init(|| Regex::new(
        r"(?m)^(\d+ \[http\] [^\r\n]*?)(?: loc=| body\(\d+b\) )[^\r\n]*"
    ).unwrap());
    redact(&preview.replace_all(log, "$1"))
}

pub fn export_to(app: &AppHandle, dest: &str) -> Result<(), String> {
    let dest = dest.trim();
    if dest.is_empty() {
        return Err("Укажите файл для отчёта.".into());
    }
    let log = read_log(app);
    if log.trim().is_empty() {
        return Err("Сначала повторите проблему, затем сохраните отчёт.".into());
    }
    fs::write(dest, report_text(&log)).map_err(|_| "Не удалось сохранить отчёт.".to_string())
}

fn manual_recording(app: &AppHandle) -> bool {
    flag_path(app).ok().map(|path| path.is_file()).unwrap_or(false)
}

pub fn status(app: &AppHandle) -> DiagStatus {
    let path = log_file_path(app).ok();
    let has_log = path
        .as_ref()
        .and_then(|p| fs::metadata(p).ok())
        .map(|m| m.len() > 0)
        .unwrap_or(false);
    // The window only cares about a recording the person started. The
    // automatic session keeps writing, but it must not look like that button
    // is already pressed.
    DiagStatus {
        active: manual_recording(app),
        has_log,
    }
}

pub fn enable(app: &AppHandle) -> Result<(), String> {
    let mut preview = PREVIEW.lock().map_err(|_| REVIEW_AGAIN)?;
    *preview = None;
    let flag = flag_path(app)?;
    let log = log_file_path(app)?;
    fs::write(&log, b"").map_err(|e| e.to_string())?;
    fs::write(&flag, b"1").map_err(|e| e.to_string())?;
    select_recording(Some(log), false);
    note(
        "session",
        &format!(
            "start version={} build={} os={}",
            APP_VERSION,
            APP_BUILD,
            std::env::consts::OS
        ),
    );
    Ok(())
}

fn disable(app: &AppHandle) {
    DIAG_ACTIVE.store(false, Ordering::Relaxed);
    if let Ok(flag) = flag_path(app) {
        let _ = fs::remove_file(flag);
    }
}

fn resume_auto(app: &AppHandle) {
    disable(app);
    apply_preference(app, diag_dir(app).is_ok_and(|dir| opted_in(&dir)));
}

fn read_log(app: &AppHandle) -> String {
    log_file_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_default()
}

fn post_log_blocking(body: serde_json::Value) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    for url in api_urls("logs.php") {
        match client.post(url).json(&body).send() {
            Ok(resp) if resp.status().is_success() => return Ok(()),
            Ok(resp) if !resp.status().is_server_error() => {
                return Err("Не удалось отправить отчёт.".into());
            }
            _ => {}
        }
    }
    Err("Не удалось отправить отчёт.".into())
}

async fn post_log_async(body: &str) -> Result<(), String> {
    let client = api_http_client()?;
    for url in api_urls("logs.php") {
        match client.post(url).header("Content-Type", "application/json").body(body.to_owned()).send().await {
            Ok(resp) if resp.status().is_success() => return Ok(()),
            Ok(resp) if !resp.status().is_server_error() => {
                return Err("Не удалось отправить отчёт.".into());
            }
            _ => {}
        }
    }
    Err("Не удалось отправить отчёт.".into())
}

const REVIEW_AGAIN: &str = "Откройте отчёт заново и проверьте его перед отправкой.";
static PREVIEW: Mutex<Option<ManualPreview>> = Mutex::new(None);

#[derive(Clone, Serialize)]
pub struct ManualPreview {
    ticket: String,
    body: String,
}

fn manual_body(app: &AppHandle) -> Result<String, String> {
    if manual_recording(app) { return Err("Сначала остановите ручную запись.".into()); }
    let log = read_log(app);
    if log.trim().is_empty() { return Err("Нет ручного отчёта. Запустите запись и повторите проблему.".into()); }
    serde_json::to_string_pretty(&support_payload(&log, "recording")).map_err(|_| REVIEW_AGAIN.into())
}

#[tauri::command(async)]
pub fn preview_diag_log(app: AppHandle) -> Result<ManualPreview, String> {
    let mut slot = PREVIEW.lock().map_err(|_| REVIEW_AGAIN)?;
    let preview = ManualPreview { ticket: uuid::Uuid::new_v4().to_string(), body: manual_body(&app)? };
    *slot = Some(preview.clone());
    Ok(preview)
}

fn support_payload(log: &str, source: &str) -> serde_json::Value {
    // The support server clips long Telegram batches at the end. Move the
    // compact queue timeline first, without duplicating events or changing
    // the chronological local export. Redact before reordering any lines.
    let mut report = report_text(log);
    if report.contains(" [task] job=") {
        let mut timeline = String::new();
        let mut detail = String::new();
        for line in report.split_inclusive('\n') {
            let priority = line.split_once(' ').is_some_and(|(ts, body)| {
                ts.parse::<u64>().is_ok()
                    && (body.starts_with("[task] job=") || body.starts_with("[session] start "))
            });
            if priority { timeline.push_str(line); } else { detail.push_str(line); }
        }
        if !timeline.is_empty() && !timeline.ends_with('\n') { timeline.push('\n'); }
        timeline.push_str(&detail);
        report = timeline;
    }
    serde_json::json!({
        "kind": "support",
        "source": source,
        "platform": std::env::consts::OS,
        "version": APP_VERSION,
        "build": APP_BUILD,
        "log": report,
    })
}

#[cfg(windows)]
fn roaming_config_dir() -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr::null_mut};
    use windows_sys::Win32::Foundation::{HANDLE, HWND, MAX_PATH};

    // Match Tauri's redirected RoamingAppData folder, not a caller-supplied APPDATA.
    #[link(name = "shell32")]
    extern "system" {
        fn SHGetFolderPathW(hwnd: HWND, folder: i32, token: HANDLE, flags: u32, path: *mut u16) -> i32;
    }
    const CSIDL_APPDATA: i32 = 26;
    let mut buffer = [0u16; MAX_PATH as usize];
    if unsafe { SHGetFolderPathW(null_mut(), CSIDL_APPDATA, null_mut(), 0, buffer.as_mut_ptr()) } != 0 {
        return None;
    }
    let end = buffer.iter().position(|&unit| unit == 0)?;
    Some(PathBuf::from(OsString::from_wide(&buffer[..end])))
}

// The detached process runs before Tauri creates an AppHandle.
fn pending_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = roaming_config_dir()?;
    #[cfg(target_os = "macos")]
    let base = std::env::home_dir()?.join("Library/Application Support");
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| std::env::home_dir().map(|home| home.join(".config")))?;
    base.is_absolute().then(|| base.join("pw.appbank.signum").join("diag"))
}

fn pending_source(dir: &Path, path: &Path) -> Option<&'static str> {
    let name = path.file_name()?.to_str()?;
    if path.as_os_str() != dir.join(name).as_os_str() {
        return None;
    }
    let stem = name.strip_prefix("session-")?.strip_suffix(".pending")?;
    let (source, ids) = stem.split_once('-')?;
    let (time, pid) = ids.split_once('-')?;
    if time.parse::<u64>().ok()?.to_string() != time || pid.parse::<u32>().ok()?.to_string() != pid {
        return None;
    }
    match source {
        "manual" => Some("recording"),
        "auto" => Some("auto-session"),
        _ => None,
    }
}

fn process_pending(dir: &Path, path: &Path, send: impl FnOnce(&str, &str) -> bool) {
    let Some(source) = pending_source(dir, path) else { return };
    remove_checked_file(dir, path, |file| {
        let mut log = String::new();
        file.read_to_string(&mut log).is_ok() && (log.trim().is_empty() || send(&log, source))
    });
}

#[cfg(unix)]
pub(crate) fn remove_checked_file(dir: &Path, path: &Path, remove: impl FnOnce(&mut fs::File) -> bool) -> bool {
    use std::os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawFd, FromRawFd},
    };

    let Some(parent) = dir.parent() else { return false };
    let Ok(app) = fs::OpenOptions::new().read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW).open(parent) else { return false };
    let open = |base: &fs::File, name: &std::ffi::CStr, flags| {
        // Each component is a single name relative to a pinned directory.
        let fd = unsafe { libc::openat(base.as_raw_fd(), name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | flags) };
        (fd >= 0).then(|| unsafe { fs::File::from_raw_fd(fd) })
    };
    let Some(folder) = dir.file_name() else { return false };
    let Ok(folder) = std::ffi::CString::new(folder.as_encoded_bytes()) else { return false };
    let Some(queue) = open(&app, &folder, libc::O_DIRECTORY) else { return false };
    let Some(name) = path.file_name() else { return false };
    let Ok(name) = std::ffi::CString::new(name.as_encoded_bytes()) else { return false };
    let Some(mut file) = open(&queue, &name, libc::O_NONBLOCK) else { return false };
    let Ok(meta) = file.metadata() else { return false };
    if !meta.is_file() || meta.nlink() != 1 || !remove(&mut file) {
        return false;
    }
    let Some(current) = open(&queue, &name, libc::O_NONBLOCK) else { return false };
    let Ok(now) = current.metadata() else { return false };
    if now.nlink() == 1 && (now.dev(), now.ino()) == (meta.dev(), meta.ino()) {
        return unsafe { libc::unlinkat(queue.as_raw_fd(), name.as_ptr(), 0) == 0 };
    }
    false
}

#[cfg(windows)]
pub(crate) fn remove_checked_file(dir: &Path, path: &Path, remove: impl FnOnce(&mut fs::File) -> bool) -> bool {
    use std::os::windows::{fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, GetFileInformationByHandle, SetFileInformationByHandle,
        BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DISPOSITION_INFO,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_READ,
        FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    // Omit FILE_SHARE_DELETE so neither directory can be swapped during upload.
    let pin = |path: &Path| {
        let file = fs::OpenOptions::new().read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path).ok()?;
        let meta = file.metadata().ok()?;
        (meta.is_dir() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0).then_some(file)
    };
    let Some(_app) = dir.parent().and_then(pin) else { return false };
    let Some(_queue) = pin(dir) else { return false };
    let Ok(mut file) = fs::OpenOptions::new().access_mode(FILE_GENERIC_READ | DELETE)
        .share_mode(0).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(path) else { return false };
    let handle = file.as_raw_handle();
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0
        || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || info.nNumberOfLinks != 1 || !file.metadata().is_ok_and(|meta| meta.is_file()) {
        return false;
    }
    if !remove(&mut file) {
        return false;
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    unsafe { SetFileInformationByHandle(handle, FileDispositionInfo,
        std::ptr::from_ref(&disposition).cast(), std::mem::size_of_val(&disposition) as u32) != 0 }
}

fn retry_pending_uploads(app: &AppHandle) {
    let Ok(dir) = diag_dir(app) else { return };
    if pending_dir().as_deref() != Some(&dir) || !dir.ancestors().take(2).all(|path| {
        let Ok(meta) = path.symlink_metadata() else { return false };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return false;
            }
        }
        meta.is_dir()
    }) {
        return;
    }
    let Ok(entries) = fs::read_dir(&dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if pending_source(&dir, &path) == Some("auto-session") && entry.file_type().is_ok_and(|ty| ty.is_file()) {
            launch_pending_upload(path);
        }
    }
}

fn launch_pending_upload(path: PathBuf) {
    let Ok(exe) = std::env::current_exe() else { return };
    let _ = std::process::Command::new(exe)
        .arg("--signum-upload-support")
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
}

/// Run in a detached copy of Signum so the upload outlives the UI process.
pub fn run_pending_upload_mode() -> bool {
    let mut args = std::env::args_os();
    let Some(arg) = args.nth(1) else { return false };
    if arg != "--signum-upload-support" {
        return false;
    }
    let Some(path) = args.next().map(PathBuf::from) else {
        return true;
    };
    if let Some(dir) = pending_dir() {
        if pending_source(&dir, &path) != Some("auto-session") || !opted_in(&dir) { return true; }
        process_pending(&dir, &path, |log, source| {
            post_log_blocking(support_payload(log, source)).is_ok()
        });
    }
    true
}

// Automatic error reports are independent of "Запись для поддержки".
// They never read or write diag/active or session.log.
const AUTO_DEDUP_SECS: u64 = 900;
const AUTO_MAX_PER_HOUR: usize = 30;
static AUTO_RECENT: Mutex<Vec<(u64, u64)>> = Mutex::new(Vec::new());

/// Raw tool output kept for a short while so an automatic report can carry the
/// real English error even when the user only ever sees a friendly Russian
/// sentence. Without this, half of the reports read "Не удалось выполнить
/// операцию" with no way to tell what actually failed.
const RAW_KEEP_SECS: u64 = 120;
static LAST_RAW: Mutex<Vec<(u64, String)>> = Mutex::new(Vec::new());

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Called from the error formatters with the untouched process/HTTP output.
pub fn remember_raw(raw: &str) {
    let text = raw.trim();
    if text.is_empty() {
        return;
    }
    let text = clip(&redact(text), 3000);
    let now = now_secs();
    if let Ok(mut slot) = LAST_RAW.lock() {
        slot.retain(|(at, _)| now.saturating_sub(*at) < RAW_KEEP_SECS);
        if slot.iter().any(|(_, kept)| kept == &text) {
            return;
        }
        slot.push((now, text));
        while slot.len() > 8 {
            slot.remove(0);
        }
    }
}

fn recent_raw() -> Option<String> {
    let now = now_secs();
    let slot = LAST_RAW.lock().ok()?;
    slot.iter()
        .rev()
        .find(|(at, _)| now.saturating_sub(*at) < RAW_KEEP_SECS)
        .map(|(_, text)| text.clone())
}

/// Stable English label for an error, matched on the raw tool output *and* on
/// the Russian sentence the user sees. Reports carry the label instead of the
/// localized text: it reads the same for everyone and — unlike ipatool's JSON,
/// which embeds a wall-clock `time` — it is identical across occurrences, so
/// duplicates actually collapse instead of flooding the feed.
pub fn classify_en(text: &str) -> (&'static str, &'static str) {
    let t = text.to_lowercase();
    let has = |needle: &str| t.contains(needle);

    // --- Apple ID session storage (ipatool keyring) -----------------------
    if has("could not be found in the keyring")
        || has("errkeynotfound")
        || (has("failed to get account") && has("item not found"))
    {
        return (
            "KEYRING_ITEM_MISSING",
            "ipatool keyring has no 'account' item: the saved session was not restored into ~/.ipatool, or it sits in the other engine's layout (v2 keyring/account vs v3 account)",
        );
    }
    if has("keyunwrap") || has("integrity check failed") || has("illegal base64") {
        return (
            "KEYRING_DECRYPT_FAILED",
            "the keychain passphrase does not match the stored account file (key rotated, or the file was written by another install)",
        );
    }
    if has("keychain passphrase is required") || has("use the --keychain-passphrase") {
        return (
            "KEYRING_PASSPHRASE_MISSING",
            "ipatool was called without --keychain-passphrase",
        );
    }
    if has("cookiejar") || has("discarding cookies") || has("cannot load cookies") {
        return (
            "COOKIE_JAR_CORRUPT",
            "the ipatool cookie jar is in the wrong format (Netscape/object where an array is expected)",
        );
    }
    if has("not logged in") || has("вход в apple id не сохранился") {
        return (
            "NOT_LOGGED_IN",
            "ipatool reports no active session for this Apple ID",
        );
    }

    // --- Apple auth -------------------------------------------------------
    if has("password token") || has("сессия apple id для app store устарела") {
        return (
            "PASSWORD_TOKEN_EXPIRED",
            "the App Store passwordToken has expired: Apple requires a fresh sign-in (2FA may be asked)",
        );
    }
    if has("sap helper") || has("sapsigner") || has("0xc0000409") {
        return (
            "SAP_SIGNER_FAILED",
            "the SAP signer helper failed to produce X-Apple-ActionSignature",
        );
    }
    if has("anisette") || has("x-apple-i-md") || (has("adi") && has("fail")) {
        return (
            "ANISETTE_UNAVAILABLE",
            "anisette/ADI headers could not be produced (iCloud/AOSKit missing or blocked on this machine)",
        );
    }
    if has("неверный пароль") || has("bad login") || has("incorrect password") {
        return ("BAD_PASSWORD", "Apple rejected the Apple ID password");
    }
    if has("пароль не найден") || has("sign_ipa_auth_required") || has("нет сохранённого пароля") {
        return (
            "SAVED_PASSWORD_MISSING",
            "no Apple ID password is stored for signing: the credential is gone from the OS keyring",
        );
    }
    if has("сессия устарела") || has("сессия истекла") || has("session expired") || has("unauthorized")
    {
        return (
            "SESSION_EXPIRED",
            "the stored Apple ID session is no longer accepted by Apple",
        );
    }
    if has("сначала войдите в apple id") {
        return (
            "NO_ACTIVE_ACCOUNT",
            "the action needs a signed-in Apple ID but none is active",
        );
    }
    if has("не удалось войти в apple id") {
        return (
            "LOGIN_FAILED",
            "Apple ID sign-in failed (credentials, anisette or network)",
        );
    }
    if has("слишком много попыток") || has("too many") || has("rate limit") {
        return ("RATE_LIMITED", "Apple is throttling sign-in attempts");
    }
    if has("не удалось подготовить вход в apple id") {
        return (
            "AUTH_PREPARE_FAILED",
            "the sign-in prerequisites could not be prepared (anisette/SAP helper); see the raw output",
        );
    }

    // --- Store / purchases ------------------------------------------------
    if crate::incomplete_store_probe(&t) || has("не удалось проверить покупку в app store") {
        return ("STORE_PROBE_INCOMPLETE", "App Store did not return a conclusive ownership result");
    }
    if has("empty songlist") || has("нет в покупках") || has("нет доступных версий") {
        return (
            "NOT_PURCHASED",
            "this build is not in the Apple ID purchase history (Apple answers an empty songList)",
        );
    }
    if has("account not in store") || has("accountnotinstore") || has("storefront ()") {
        return (
            "STOREFRONT_MISMATCH",
            "the Apple ID is not attached to the storefront being queried",
        );
    }
    if has("не найдено в app store") || has("app not found") || has("no longer available") {
        return (
            "APP_NOT_IN_STORE",
            "the listing is gone from the App Store or hidden in this region",
        );
    }
    if has("исчерпал лимит приложений") || has("maximum number of apps") {
        return (
            "SIGNING_LIMIT_REACHED",
            "the free Apple ID hit its signed-app limit (usually 10)",
        );
    }

    // --- Device -----------------------------------------------------------
    if has("iphone не найден") || has("device not found") || has("no device found") {
        return (
            "DEVICE_NOT_FOUND",
            "no iPhone/iPad is reachable over USB (not connected, locked, or not trusted)",
        );
    }
    if has("не удалось установить доверие") || has("pairing") || has("trust") {
        return (
            "DEVICE_TRUST_FAILED",
            "pairing failed: the device did not confirm the Trust prompt",
        );
    }
    if has("applicationverificationfailed") || has("отклонил приложение при проверке") {
        return (
            "APP_VERIFICATION_FAILED",
            "the device refused the signed app (bad signature, entitlements or provisioning profile)",
        );
    }

    if has("is not part of the main app bundle identifier")
        || has("invalid bundle")
        || has("sign_ipa_bundle_invalid")
        || has("расширение с чужим идентификатором")
    {
        return (
            "BUNDLE_EXTENSION_MISMATCH",
            "the IPA carries an app extension whose bundle id is not a child of the main app id; Apple refuses to sign it unless the plugins are stripped",
        );
    }

    // --- Transport / misc --------------------------------------------------
    if has("timed out") || has("timeout") || has("не ответил вовремя") {
        return ("NETWORK_TIMEOUT", "the request timed out");
    }
    if has("connection refused")
        || has("connection reset")
        || has("could not resolve")
        || has("не удалось подключиться")
        || has("network error")
    {
        return ("NETWORK_UNREACHABLE", "the service could not be reached");
    }
    if has("не удалось выполнить поиск") {
        return ("SEARCH_FAILED", "the App Store search request failed");
    }
    if has("не удалось обработать ответ") || has("cannot unmarshal") || has("invalid json") {
        return (
            "RESPONSE_PARSE_FAILED",
            "a service reply could not be parsed",
        );
    }
    if has("на iphone недостаточно места") || has("afc write error: 18") {
        return ("DEVICE_FULL", "not enough free space on the iPhone");
    }
    if has("no space left") || has("disk full") {
        return ("DISK_FULL", "not enough free disk space");
    }
    if has("permission denied") || has("access is denied") {
        return ("PERMISSION_DENIED", "the file or device access was denied");
    }
    if has("не удалось выполнить операцию") {
        return (
            "UNCLASSIFIED_OPERATION_FAILURE",
            "a tool exited with an error Signum has no rule for yet — see the raw output below",
        );
    }
    (
        "UNCLASSIFIED",
        "no matching rule — see the raw output below",
    )
}

/// Fold volatile parts (timestamps, ids, sizes) so repeats of the same fault
/// share one fingerprint.
fn dedup_key(source: &str, code: &str, message: &str) -> String {
    static VOLATILE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let volatile = VOLATILE.get_or_init(|| {
        Regex::new(r"(?i)\d{4}-\d{2}-\d{2}t[\d:.+\-z]+|\b[0-9a-f]{8,}\b|\d+").unwrap()
    });
    format!("{source}|{code}|{}", volatile.replace_all(message, "#"))
}

fn auto_fingerprint(source: &str, message: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    source.hash(&mut hasher);
    message.hash(&mut hasher);
    hasher.finish()
}

fn should_send_auto(fingerprint: u64) -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let Ok(mut recent) = AUTO_RECENT.lock() else {
        return false;
    };
    recent.retain(|(t, _)| now.saturating_sub(*t) < 3600);
    if recent
        .iter()
        .any(|(t, fp)| *fp == fingerprint && now.saturating_sub(*t) < AUTO_DEDUP_SECS)
    {
        return false;
    }
    if recent.len() >= AUTO_MAX_PER_HOUR {
        return false;
    }
    recent.push((now, fingerprint));
    true
}

pub fn report_error(source: &str, message: &str, detail: Option<&str>) {
    // Automatic reports are intentionally disabled: only automatic support
    // session logs are queued and sent in the server's 12-hour batch.
    let _ = (source, message, detail);
}

#[tauri::command]
pub fn report_auto_error(source: String, message: String, detail: Option<String>) {
    report_error(&source, &message, detail.as_deref());
}

fn consume_preview(slot: &mut Option<ManualPreview>, ticket: &str, body: &str) -> Result<ManualPreview, String> {
    slot.take_if(|p| p.ticket == ticket && p.body == body).ok_or_else(|| REVIEW_AGAIN.into())
}

async fn send_reviewed(app: &AppHandle, ticket: &str) -> Result<bool, String> {
    let reviewed = {
        let mut slot = PREVIEW.lock().map_err(|_| REVIEW_AGAIN)?;
        consume_preview(&mut slot, ticket, &manual_body(app)?)?
    };
    post_log_async(&reviewed.body).await?;
    let Ok(slot) = PREVIEW.lock() else { return Ok(false) };
    Ok(slot.is_none() && manual_body(app).is_ok_and(|body| body == reviewed.body)
        && log_file_path(app).is_ok_and(|path| fs::remove_file(path).is_ok()))
}

pub fn on_exit(app: &AppHandle) {
    if RESTART_FOR_RECORDING.load(Ordering::Relaxed) || !DIAG_ACTIVE.swap(false, Ordering::Relaxed) {
        return;
    }
    if !AUTO_SESSION.load(Ordering::Relaxed) {
        disable(app);
        return;
    }
    // Move this run out of the active file so the next launch can start a new
    // recording immediately. Failed uploads stay queued for the next launch.
    let Ok(dir) = diag_dir(app) else { return };
    if !opted_in(&dir) { return; }
    let path = dir.join("automatic.log");
    let pending = path.with_file_name(format!(
        "session-auto-{}-{}.pending",
        now_secs(),
        std::process::id()
    ));
    if fs::rename(&path, &pending).is_err() {
        disable(app);
        return;
    }
    launch_pending_upload(pending);
    disable(app);
}

/// Что человек нажал в окне.
///
/// Без этого лог читался как поток запросов без причины: непонятно, сам ли
/// человек полез за версиями или это фоновая работа. Теперь у каждой цепочки
/// событий видно начало.
#[tauri::command]
pub fn log_ui_action(action: String, detail: Option<String>) {
    let detail = detail.unwrap_or_default();
    if detail.trim().is_empty() {
        note("ui", &action);
    } else {
        note("ui", &format!("{action} — {detail}"));
    }
}

#[tauri::command]
pub fn get_diag_status(app: AppHandle) -> DiagStatus {
    status(&app)
}

#[derive(Serialize)]
pub struct LocalEvent {
    time: u64,
    job: String,
    event: String,
    step: String,
    code: String,
}

fn local_event(line: &str) -> Option<LocalEvent> {
    let (ts, text) = line.split_once(' ')?;
    let time = ts.parse().ok()?;
    if let Some(fields) = text.strip_prefix("[task] job=") {
        let job = fields.split_whitespace().next()?.strip_prefix('j')?;
        if job.len() != 16 || !job.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
        let field = |key: &str| fields.split_whitespace().find_map(|s| s.strip_prefix(key))
            .filter(|s| s.len() <= 48 && s.bytes().all(|b| b == b'_' || b.is_ascii_alphanumeric()))
            .unwrap_or_default().to_owned();
        let event = field("event=");
        if event.is_empty() { return None; }
        let step = field(if event == "start" { "kind=" } else { "step=" });
        return Some(LocalEvent { time, job: job.into(), event, step, code: field("code=") });
    }
    let code = classify_en(text).0;
    if code.starts_with("UNCLASSIFIED") { return None; }
    Some(LocalEvent { time, job: String::new(), event: "notice".into(), step: String::new(), code: code.into() })
}

#[tauri::command(async)]
pub fn local_diag_events(app: AppHandle, automatic: bool) -> Result<Vec<LocalEvent>, String> {
    use std::io::{Seek, SeekFrom};
    let dir = diag_dir(&app)?;
    if automatic && !opted_in(&dir) { return Ok(Vec::new()); }
    let path = dir.join(if automatic { "automatic.log" } else { "session.log" });
    let message = "Не удалось прочитать локальную запись.";
    let size = match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => meta.len(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        _ => return Err(message.into()),
    };
    const LIMIT: u64 = 2 * 1024 * 1024;
    let mut file = fs::File::open(path).map_err(|_| message)?;
    file.seek(SeekFrom::Start(size.saturating_sub(LIMIT))).map_err(|_| message)?;
    let mut tail = Vec::new();
    file.take(LIMIT).read_to_end(&mut tail).map_err(|_| message)?;
    let text = String::from_utf8_lossy(&tail);
    let mut lines = text.lines();
    if size > LIMIT { lines.next(); }
    Ok(lines.rev().filter_map(local_event).take(100).collect())
}

#[cfg(test)]
mod review_tests {
    use super::*;

    #[test]
    fn preview_is_exact_and_single_use() {
        let body = support_payload("1 [ui] password=private\n2 [task] job=j0123456789abcdef event=done step=complete code=-\n", "recording").to_string();
        assert!(!body.contains("private"));
        let mut slot = Some(ManualPreview { ticket: "review".into(), body: body.clone() });
        assert!(consume_preview(&mut slot, "review", "changed").is_err());
        assert!(consume_preview(&mut slot, "wrong", &body).is_err());
        assert_eq!(consume_preview(&mut slot, "review", &body).unwrap().body, body);
        assert!(consume_preview(&mut slot, "review", &body).is_err());
    }

    #[test]
    fn intermediate_error_is_not_a_terminal_failure() {
        let row = local_event("1 [task] job=j0123456789abcdef event=error step=ios_reply code=DEVICE_FULL ios=18").unwrap();
        assert_eq!((row.event.as_str(), row.step.as_str(), row.code.as_str()), ("error", "ios_reply", "DEVICE_FULL"));
        assert!(local_event("1 [task] job=bad event=failed").is_none());
        assert_eq!(local_event("2 [app] errkeynotfound").unwrap().code, "KEYRING_ITEM_MISSING");
    }
}

#[tauri::command]
pub fn start_diag_recording(app: AppHandle) -> Result<(), String> {
    enable(&app)?;
    RESTART_FOR_RECORDING.store(true, Ordering::Relaxed);
    tauri::process::restart(&app.env());
    #[allow(unreachable_code)]
    Ok(())
}

#[tauri::command]
pub async fn send_diag_log(app: AppHandle, ticket: String) -> Result<bool, String> {
    send_reviewed(&app, &ticket).await
}

/// «Остановить запись»: флаг/активность выключаются, файл остаётся —
/// пользователь ещё может отправить его или скачать позже.
#[tauri::command]
pub fn stop_diag_recording(app: AppHandle) -> Result<(), String> {
    resume_auto(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn export_diag_log(app: AppHandle, path: String) -> Result<(), String> {
    export_to(&app, &path)
}

#[cfg(test)]
mod tests {
    use super::{
        classify_en, dedup_key, is_technical_fault, pending_source, process_pending, redact, skip_auto,
        support_payload,
    };

    #[test]
    fn background_upload_requires_explicit_consent() {
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = base.join("diag");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!super::opted_in(&dir));
        for (raw, expected) in [("{", false), (r#"{"auto_diag":true}"#, false),
            (r#"{"auto_diag_opt_in":"true"}"#, false), (r#"{"auto_diag_opt_in":true}"#, true),
            (r#"{"auto_diag_opt_in":false}"#, false)] {
            std::fs::write(base.join("settings.json"), raw).unwrap();
            assert_eq!(super::opted_in(&dir), expected);
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn support_reports_keep_task_results_ahead_of_verbose_output() {
        let input = concat!(
            "1 [session] start version=1.2.5 build=54 os=windows\n",
            "2 [http] << GET https://example.org -> 200 body(10b) private\n",
            "3 [task] job=j1234567890abcdef event=start kind=catalog store=511310430 version=887076786\n",
            "4 [app] device-discovery result=1\n",
            "5 [task] job=j1234567890abcdef event=failed step=verifying code=ZIP_PATH",
        );
        for source in ["auto-session", "recording"] {
            let report = support_payload(input, source);
            let log = report["log"].as_str().unwrap();
            assert_eq!(log.lines().map(|line| line.as_bytes()[0]).collect::<Vec<_>>(), b"13524");
            assert_eq!(log.matches("job=j1234567890abcdef").count(), 2);
            assert!(!log.contains("private"));
        }
    }

    #[test]
    fn automatic_recording_is_a_support_report() {
        let report = support_payload("session started", "auto-session");
        assert_eq!(report["kind"], "support");
        assert_eq!(report["source"], "auto-session");
        assert_eq!(report["log"], "session started");
        assert!(report.get("message").is_none());
    }

    #[test]
    fn pending_upload_preserves_manual_or_automatic_source() {
        let dir = std::env::temp_dir().join("diag");
        assert_eq!(
            pending_source(&dir, &dir.join("session-manual-123-4.pending")),
            Some("recording")
        );
        assert_eq!(
            pending_source(&dir, &dir.join("session-auto-123-4.pending")),
            Some("auto-session")
        );
    }

    #[test]
    fn pending_upload_requires_exact_queue_path_and_generated_name() {
        let dir = std::env::temp_dir().join("diag");
        for name in [
            "other.pending", "session.log", "session-unknown-123-4.pending",
            "session-manual--4.pending", "session-auto-1-2-3.pending",
            "session-auto-1-4294967296.pending", "session-auto-+1-2.pending",
            "session-auto-1-2.pending.bak", "session-auto-1-2.pending:stream",
            "../diag/session-manual-123-4.pending", "nested/session-auto-123-4.pending",
        ] {
            assert_eq!(pending_source(&dir, &dir.join(name)), None, "{name}");
        }
    }

    fn queue_fixture() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()).join("diag");
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn pending_upload_keeps_failed_reports_and_ignores_foreign_files() {
        use std::fs;
        let dir = queue_fixture();
        let root = dir.parent().unwrap();
        let name = "session-manual-123-4.pending";
        for path in [root.join(name), dir.join("other.pending")] {
            fs::write(&path, "private").unwrap();
            process_pending(&dir, &path, |_, _| panic!("foreign upload"));
            assert_eq!(fs::read_to_string(path).unwrap(), "private");
        }
        let path = dir.join(name);
        fs::write(&path, "report").unwrap();
        process_pending(&dir, &path, |_, _| false);
        assert_eq!(fs::read_to_string(&path).unwrap(), "report");
        let mut sent = false;
        process_pending(&dir, &path, |log, source| {
            assert_eq!((log, source), ("report", "recording"));
            sent = true;
            true
        });
        assert!(sent && !path.exists());
        fs::write(&path, " \n").unwrap();
        process_pending(&dir, &path, |_, _| panic!("empty upload"));
        assert!(!path.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn pending_upload_rejects_hard_links() {
        use std::fs;
        let dir = queue_fixture();
        let root = dir.parent().unwrap();
        let target = root.join("private");
        let path = dir.join("session-auto-123-4.pending");
        fs::write(&target, "private").unwrap();
        fs::hard_link(&target, &path).unwrap();
        process_pending(&dir, &path, |_, _| panic!("hard link upload"));
        assert!(path.exists() && target.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn pending_upload_rejects_symlinks_and_preserves_replacements() {
        use std::{fs, os::unix::fs::symlink};
        let dir = queue_fixture();
        let root = dir.parent().unwrap();
        let name = "session-auto-123-4.pending";
        let target = root.join(name);
        let path = dir.join(name);
        fs::write(&target, "private").unwrap();
        symlink(&target, &path).unwrap();
        process_pending(&dir, &path, |_, _| panic!("symlink upload"));
        assert!(path.is_symlink());
        fs::remove_file(&path).unwrap();
        fs::write(&path, "report").unwrap();
        process_pending(&dir, &path, |_, _| {
            fs::rename(&target, &path).unwrap();
            true
        });
        assert_eq!(fs::read_to_string(&path).unwrap(), "private");
        fs::rename(&path, &target).unwrap();
        fs::remove_dir(&dir).unwrap();
        symlink(root, &dir).unwrap();
        process_pending(&dir, &path, |_, _| panic!("linked directory upload"));
        assert!(target.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn classifies_extension_bundle_mismatch_apart_from_login() {
        // Real report: this used to be filed as a sign-in failure, so users were
        // told to sign out and back in for a problem inside the IPA.
        let (code, text) = classify_en(
            "SIGN_IPA_DEV_LOGIN_FAILED: Invalid bundle: Extension AudioCatalogResources is not part of the main app bundle identifier: com.vk.AudioCatalogResources",
        );
        assert_eq!(code, "BUNDLE_EXTENSION_MISMATCH");
        assert!(text.contains("extension"), "{text}");
    }

    #[test]
    fn classifies_keyring_faults_in_english() {
        let (code, text) = classify_en(
            r#"{"level":"error","error":"failed to get account: failed to get item: The specified item could not be found in the keyring","success":false,"time":"2026-08-31T21:30:04+03:00"}"#,
        );
        assert_eq!(code, "KEYRING_ITEM_MISSING");
        assert!(text.contains("keyring"), "{text}");
        assert_eq!(
            classify_en("failed to get item: illegal base64 data at input byte 0").0,
            "KEYRING_DECRYPT_FAILED"
        );
        assert_eq!(
            classify_en("aes.KeyUnwrap(): integrity check failed.").0,
            "KEYRING_DECRYPT_FAILED"
        );
    }

    #[test]
    fn pending_reports_drop_old_apple_bodies_and_identifiers() {
        let input = concat!(
            "1 [http] << GET https://example.org/api/login -> 200 loc=?ticket=private body(23b) {\"token\":\"secret\"}\n",
            "2 [http] >> POST https://example.org request body(44b) arbitrary-private-data\n",
            "3 [proc] No device found with udid 00008030-0000000000000001.\n",
            "4 [app] device-discovery model=iPhone16,1 ios=18.5\n",
        );
        for source in ["auto-session", "manual"] {
            let report = support_payload(input, source);
            let log = report["log"].as_str().unwrap();
            assert!(!log.contains("private") && !log.contains("secret"));
            assert!(log.contains("udid [id].") && log.contains("-> 200"));
            assert!(log.contains("model=iPhone16,1 ios=18.5"));
        }
    }

    #[test]
    fn redact_tokens_before_clipping_and_on_partial_input() {
        for raw in [r#"{"token":"secret+/=","ok":true}"#, r#"{"refresh_token": "secret"#,
            r#"{"ToKeN":"quote\"secret"}"#, "<key>token</key><string>secret</string>",
            "Bearer secret", "token=secret", "{\"UDID\":\"secret\"}"] {
            assert!(!redact(raw).contains("secret"));
        }
        assert_eq!(redact("_00008030-0000000000000001_"), "_[id]_");
        assert_eq!(redact("000080300000000000000001"), "[id]");
        assert_eq!(redact(&"a".repeat(40)), "[id]");
    }

    #[test]
    fn personal_values_go_but_the_fields_stay() {
        // Поле остаётся на месте — уходит только значение. Иначе журнал терял
        // бы структуру, и стало бы непонятно, что именно ответила Apple.
        let raw = r#"{"email":"ivan@mail.ru","name":"Иван Петров","dsid":"1340784009","success":true}"#;
        let out = redact(raw);
        assert!(out.contains(r#""name":"[hidden]""#), "{out}");
        assert!(out.contains(r#""dsid":"[hidden]""#), "{out}");
        assert!(out.contains("[email]"), "{out}");
        // Структура цела: ключи и полезные значения на месте.
        assert!(out.contains(r#""success":true"#), "{out}");
        // Личного не осталось.
        assert!(!out.contains("Иван"), "{out}");
        assert!(!out.contains("Петров"), "{out}");
        assert!(!out.contains("1340784009"), "{out}");
        assert!(!out.contains("ivan@mail.ru"), "{out}");

        // То же в plist-ответах Apple.
        let plist = "<key>name</key><string>Иван Петров</string>";
        let out = redact(plist);
        assert!(out.contains("<key>name</key>"), "{out}");
        assert!(!out.contains("Иван"), "{out}");
    }

    #[test]
    fn classifies_russian_ui_text_too() {
        assert_eq!(
            classify_en("iPhone не найден. Подключите устройство по USB.").0,
            "DEVICE_NOT_FOUND"
        );
        assert_eq!(
            classify_en(
                "Не удалось подготовить вход в Apple ID. Полностью закройте Signum и войдите снова."
            )
            .0,
            "AUTH_PREPARE_FAILED"
        );
        assert_eq!(
            classify_en("Этой версии нет в покупках вашего Apple ID.").0,
            "NOT_PURCHASED"
        );
        assert_eq!(
            classify_en("Не удалось выполнить операцию. Проверьте Apple ID, подключение iPhone.").0,
            "UNCLASSIFIED_OPERATION_FAILURE"
        );
    }

    #[test]
    fn dedup_key_ignores_embedded_timestamps() {
        // ipatool stamps every error with the wall clock; without folding it the
        // 15-minute dedupe never fired and the same fault was sent over and over.
        let a = r#"{"error":"not found in the keyring","time":"2026-08-31T21:30:04+03:00"}"#;
        let b = r#"{"error":"not found in the keyring","time":"2026-08-31T21:31:24+03:00"}"#;
        assert_eq!(
            dedup_key("session", "KEYRING_ITEM_MISSING", a),
            dedup_key("session", "KEYRING_ITEM_MISSING", b)
        );
    }

    #[test]
    fn redact_strips_email_code_and_user_path() {
        let line = redact(r#"No device found with udid 00008110-001A2B3C4D5E801E. USERPROFILE=Some("C:\\Users\\Test User")"#);
        assert!(line.contains("[id]") && !line.contains("Test User"));
        assert_eq!(redact("INF name=Иван Петров storefront=RU success=true"), "INF name=[hidden] storefront=RU success=true");
        let out = redact(r"user@mail.com code 123456 C:\Users\Ivan\AppData panic");
        assert!(!out.contains("user@mail.com"), "{out}");
        assert!(!out.contains("123456"), "{out}");
        assert!(!out.contains(r"\Ivan\"), "{out}");
        assert!(out.contains("[email]"), "{out}");
        assert!(out.contains("[code]"), "{out}");
        let secrets = redact(r#"{"passwordToken":"abc","dsPersonId":"99"} passwordToken=xyz"#);
        assert!(!secrets.contains("abc"), "{secrets}");
        assert!(!secrets.contains("xyz"), "{secrets}");
        assert!(secrets.contains("[hidden]"), "{secrets}");
    }

    #[test]
    fn skip_expected_prompts_not_bugs() {
        assert!(skip_auto("Отменено"));
        assert!(skip_auto("SIGNUM_2FA_REQUIRED:code"));
        assert!(skip_auto("Введите код с iPhone"));
        assert!(skip_auto(
            "Не удалось сменить страну. Подождите минуту и попробуйте снова."
        ));
        assert!(skip_auto(
            "На этом Apple ID нет доступных версий Т-Бизнес в покупках. Войдите в Apple ID, на котором приложение уже приобреталось, и повторите попытку."
        ));
        assert!(skip_auto(
            "Приложение не найдено в App Store — его удалили из магазина или оно недоступно в вашем регионе."
        ));
        assert!(!skip_auto("Не удалось проверить вход в Apple ID."));
        assert!(!skip_auto("Сохранённый вход повреждён. Нажмите «Войти снова»."));
        assert!(!skip_auto(
            r#"discarding cookies in invalid format (error: json: cannot unmarshal object into Go value of type []cookiejar.entry)"#
        ));
        assert!(is_technical_fault(
            r#"failed to get account: failed to get item: illegal base64 data at input byte 0"#
        ));
    }
}
