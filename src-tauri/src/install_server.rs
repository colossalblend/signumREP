// QR раздаёт файл по локальной сети. Перейти к установке на доверенном
// устройстве можно только из интерфейса Signum, не запросом к HTTP-серверу.

use serde::Serialize;
use std::io::Read;
use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::task::JoinHandle;

const READ_CHUNK: usize = 64 * 1024;
/// Сколько ждать, пока iPhone скачает приложение (30 минут за глаза).
const WAIT_TIMEOUT: Duration = Duration::from_secs(1800);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallServerState {
    pub url: String,
    pub title: String,
    pub bundle_id: String,
    pub version: String,
    pub size: u64,
    pub downloaded: u64,
    /// Передан файл целиком. Подтверждение установки приходит отдельно от iOS.
    pub complete: bool,
    pub can_install: bool,
    pub can_choose_device: bool,
    /// Сервер остановлен — модалку в интерфейсе можно закрыть.
    pub stopped: bool,
}

struct Server {
    state: InstallServerState,
    downloaded: Arc<AtomicU64>,
    complete: Arc<AtomicBool>,
    handoff: Option<Option<String>>,
    finish: bool,
    shutdown: Arc<AtomicBool>,
    notify: Arc<tokio::sync::Notify>,
    tasks: Mutex<Vec<JoinHandle<()>>>,
}

fn servers() -> &'static Mutex<Option<Server>> {
    static SERVER: OnceLock<Mutex<Option<Server>>> = OnceLock::new();
    SERVER.get_or_init(|| Mutex::new(None))
}

fn snapshot(server: &Server, stopped: bool) -> InstallServerState {
    InstallServerState {
        url: server.state.url.clone(),
        title: server.state.title.clone(),
        bundle_id: server.state.bundle_id.clone(),
        version: server.state.version.clone(),
        size: server.state.size,
        downloaded: server.downloaded.load(Ordering::Relaxed),
        complete: server.complete.load(Ordering::Relaxed),
        can_install: server.state.can_install,
        can_choose_device: server.state.can_choose_device,
        stopped,
    }
}

fn emit_state(app: &AppHandle) {
    let payload = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref().map(|s| snapshot(s, false));
    if let Some(payload) = payload {
        let _ = app.emit("install-server-state", payload);
    }
}

/// Локальный IP в текущей Wi-Fi сети без внешних зависимостей:
/// пакеты наружу не уходят, ядро лишь подбирает маршрут до шлюза.
fn local_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let addr = socket.local_addr().ok()?;
    Some(addr.ip().to_string())
}

/// (title, bundle id, version) из Payload/*.app/Info.plist.
fn ipa_metadata(path: &Path) -> (String, String, String) {
    let fallback = (
        path.file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Приложение".into()),
        String::new(),
        "1.0".into(),
    );
    let Ok(file) = std::fs::File::open(path) else {
        return fallback;
    };
    let Ok(mut zip) = zip::ZipArchive::new(file) else {
        return fallback;
    };
    for i in 0..zip.len() {
        let Ok(mut entry) = zip.by_index(i) else { continue };
        let Ok(name) = entry.name().map(|n| n.into_owned()) else { continue };
        let parts: Vec<&str> = name.split('/').collect();
        if parts.len() != 3 || parts[0] != "Payload" || parts[2] != "Info.plist" {
            continue;
        }
        let mut data = Vec::new();
        if entry.read_to_end(&mut data).is_err() {
            continue;
        }
        let Ok(value) = plist::Value::from_reader(std::io::Cursor::new(data)) else {
            continue;
        };
        let get = |key: &str| {
            value
                .as_dictionary()
                .and_then(|d| d.get(key))
                .and_then(|v| v.as_string())
                .map(|s| s.to_string())
        };
        let title = get("CFBundleDisplayName")
            .or_else(|| get("CFBundleName"))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback.0.clone());
        let bundle_id = get("CFBundleIdentifier").unwrap_or_default();
        if title.is_empty() && bundle_id.is_empty() {
            continue;
        }
        let version = get("CFBundleShortVersionString")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "1.0".into());
        return (title, bundle_id, version);
    }
    fallback
}

/// Действующая ссылка относится только к одной задаче очереди.
fn start_server(
    app: &AppHandle,
    ipa: &Path,
    title: Option<String>,
    bundle_id: Option<String>,
    version: Option<String>,
    can_install: bool,
    can_choose_device: bool,
) -> Result<InstallServerState, String> {
    let size = std::fs::metadata(ipa)
        .map_err(|_| "Файл приложения не найден".to_string())?
        .len();
    if size < 1024 {
        return Err("Файл приложения не найден".into());
    }
    let (meta_title, meta_bundle, meta_version) = ipa_metadata(ipa);
    let title = title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(meta_title);
    let bundle = bundle_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(meta_bundle);
    let version = version
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(meta_version);

    let ip = local_ip().ok_or("Не удалось определить локальный IP-адрес")?;
    let listener = std::net::TcpListener::bind((ip.as_str(), 0))
        .map_err(|e| format!("Не удалось открыть порт: {e}"))?;
    let port = listener.local_addr().map_err(|e| format!("Не удалось определить порт: {e}"))?.port();
    // Блокирующий слушатель уходит в tokio — так проще, чем тащить async bind
    // сквозь select, а соединений тут единицы.
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Сервер: {e}"))?;
    let listener = tokio::net::TcpListener::from_std(listener)
        .map_err(|e| format!("Сервер: {e}"))?;
    let url = format!("http://{ip}:{port}/{}", uuid::Uuid::new_v4());

    let state = InstallServerState {
        url: url.clone(),
        title: title.clone(),
        bundle_id: bundle.clone(),
        version: version.clone(),
        size,
        downloaded: 0,
        complete: false,
        can_install,
        can_choose_device,
        stopped: false,
    };
    let downloaded = Arc::new(AtomicU64::new(0));
    let complete = Arc::new(AtomicBool::new(false));
    let shutdown = Arc::new(AtomicBool::new(false));
    let notify = Arc::new(tokio::sync::Notify::new());

    {
        let mut guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if guard.is_some() {
            return Err("Завершите предыдущую передачу по Wi-Fi и повторите задачу.".into());
        }
        *guard = Some(Server {
            state: state.clone(),
            handoff: None,
            finish: false,
            downloaded: Arc::clone(&downloaded),
            complete: Arc::clone(&complete),
            shutdown: Arc::clone(&shutdown),
            notify: Arc::clone(&notify),
            tasks: Mutex::new(Vec::new()),
        });
    }

    let app_handle = app.clone();
    let ipa_owned = ipa.to_path_buf();
    let base_url = url.clone();
    let accept = tokio::spawn(async move {
        loop {
            if shutdown.load(Ordering::Relaxed) {
                break;
            }
            let accepted = tokio::select! {
                _ = notify.notified() => break,
                accepted = listener.accept() => accepted,
            };
            let Ok((stream, _)) = accepted else { break };
            let mut guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let Some(server) = guard.as_mut().filter(|s| s.state.url == base_url) else { break };
            let mut tasks = server.tasks.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            tasks.retain(|t| !t.is_finished());
            if tasks.len() >= 8 { continue; }
            let conn_app = app_handle.clone();
            let conn_ipa = ipa_owned.clone();
            let conn_base = base_url.clone();
            let conn_downloaded = Arc::clone(&downloaded);
            let conn_complete = Arc::clone(&complete);
            let conn_shutdown = Arc::clone(&shutdown);
            let handle = tokio::spawn(async move {
                handle_connection(
                    conn_app,
                    stream,
                    conn_ipa,
                    conn_base,
                    conn_downloaded,
                    conn_complete,
                    conn_shutdown,
                )
                .await;
            });
            tasks.push(handle);
        }
    });
    if let Some(server) = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_mut().filter(|s| s.state.url == url) {
        server.tasks.lock().unwrap_or_else(std::sync::PoisonError::into_inner).push(accept);
    } else {
        accept.abort();
        return Err("Установка отменена".into());
    }

    emit_state(app);
    Ok(state)
}

#[tauri::command]
pub async fn start_install_server(
    app: AppHandle,
    ipa_path: String,
    title: Option<String>,
    bundle_id: Option<String>,
    version: Option<String>,
) -> Result<InstallServerState, String> {
    let ipa = PathBuf::from(&ipa_path);
    // Блокирующая работа с файлами мала (open + чтение Info.plist), поэтому
    // спокойно делаем её в async-команде.
    let state = start_server(&app, &ipa, title, bundle_id, version, false, false)?;
    let url = state.url.clone();
    tokio::spawn(async move {
        tokio::time::sleep(WAIT_TIMEOUT).await;
        stop_server_inner(&app, &url);
    });
    Ok(state)
}

#[tauri::command]
pub fn stop_install_server(app: AppHandle, url: String) -> Result<(), String> {
    {
        let mut guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(server) = guard.as_mut().filter(|s| s.state.url == url && s.state.can_install) {
            if server.complete.load(Ordering::Relaxed) {
                server.finish = true;
                return Ok(());
            }
        }
    }
    stop_server_inner(&app, &url);
    Ok(())
}

#[tauri::command]
pub fn install_shared_ipa(url: String, udid: Option<String>) -> Result<(), String> {
    if udid.as_deref().is_some_and(|id| !crate::is_usable_device_udid(id)) { return Err("Некорректный iPhone".into()); }
    let mut guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let server = guard.as_mut().filter(|s| s.state.url == url && s.state.can_install && s.handoff.is_none() && !s.finish)
        .ok_or("Сеанс передачи уже завершён.")?;
    if udid.is_some() && !server.state.can_choose_device { return Err("Для этой операции нужен исходный iPhone.".into()); }
    server.handoff = Some(udid);
    Ok(())
}

#[tauri::command]
pub fn get_install_server_state() -> Option<InstallServerState> {
    servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref().map(|s| snapshot(s, false))
}

fn stop_server_inner(app: &AppHandle, url: &str) {
    let payload = {
        let mut guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(server) = guard.as_ref().filter(|s| s.state.url == url) else {
            return;
        };
        let payload = snapshot(server, true);
        server.shutdown.store(true, Ordering::Relaxed);
        server.notify.notify_waiters();
        {
            let mut tasks = server.tasks.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            for task in tasks.drain(..) {
                task.abort();
            }
        }
        *guard = None;
        payload
    };
    let _ = app.emit("install-server-state", payload);
}

pub enum Delivery { File, Device(Option<String>) }

/// Только явное действие в десктопном окне может вернуть Device.
pub async fn install_via_server(
    app: &AppHandle,
    job_id: &str,
    ipa: &Path,
    progress_from: f64,
    progress_to: f64,
) -> Result<Delivery, String> {
    let can_choose = app.state::<crate::AppState>().jobs.lock().await.get(job_id).is_some_and(crate::job_route::ordinary);
    let state = start_server(app, ipa, None, None, None, true, can_choose)?;
    let size = state.size;
    crate::update_job(
        app,
        job_id,
        "shared",
        progress_from,
        "Откройте QR-код для скачивания или выберите установку в Signum.",
        crate::JobStatus::Running,
        None,
    )
    .await;
    let started = tokio::time::Instant::now();
    loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if crate::is_job_cancelled(&app.state::<crate::AppState>(), job_id) {
            stop_server_inner(app, &state.url);
            return Err("Установка отменена".into());
        }
        let (downloaded, complete, handoff, finish) = {
            let guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            match guard.as_ref().filter(|s| s.state.url == state.url) {
                Some(server) => (
                    server.downloaded.load(Ordering::Relaxed),
                    server.complete.load(Ordering::Relaxed),
                    server.handoff.clone(),
                    server.finish,
                ),
                // Сервер остановили руками из интерфейса — считаем отменой.
                None => return Err("Установка отменена".into()),
            }
        };
        if handoff.is_some() || (complete && (finish || started.elapsed() >= WAIT_TIMEOUT)) {
            stop_server_inner(app, &state.url);
            return Ok(handoff.map_or(Delivery::File, Delivery::Device));
        }
        let share = if size > 0 {
            (downloaded as f64 / size as f64).min(1.0)
        } else {
            0.0
        };
        crate::update_job(
            app,
            job_id,
            "shared",
            progress_from + (progress_to - progress_from) * share,
            if complete { "IPA передан. Выберите установку или завершите передачу." }
            else if downloaded == 0 { "Ждём скачивания IPA по Wi-Fi…" } else { "Передаём IPA по Wi-Fi…" },
            crate::JobStatus::Running,
            None,
        )
        .await;
        if !complete && started.elapsed() >= WAIT_TIMEOUT {
            stop_server_inner(app, &state.url);
            return Err(
                "iPhone не скачал приложение за 30 минут. Убедитесь, что оба устройства в одной Wi-Fi сети, и попробуйте снова."
                    .into(),
            );
        }
    }
}

/// Одно соединение: страница, манифест или сама IPA (с поддержкой Range).
#[allow(clippy::too_many_arguments)]
async fn handle_connection(
    app: AppHandle,
    mut stream: TcpStream,
    ipa: PathBuf,
    base_url: String,
    downloaded: Arc<AtomicU64>,
    complete: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
) {
    let mut buf: Vec<u8> = Vec::with_capacity(8 * 1024);
    let mut tmp = [0u8; 8 * 1024];
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    let header_len = loop {
        let Ok(Ok(n)) = tokio::time::timeout_at(deadline, stream.read(&mut tmp)).await else { return };
        if n == 0 {
            return;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = header_end(&buf) {
            break pos;
        }
        if buf.len() > 64 * 1024 {
            return;
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_len]).into_owned();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_ascii_uppercase();
    let path = parts
        .next()
        .unwrap_or("/")
        .split('?')
        .next()
        .unwrap_or("/")
        .to_string();
    let range = head
        .lines()
        .find_map(|l| {
            let lower = l.to_ascii_lowercase();
            lower
                .strip_prefix("range:")
                .map(|v| v.trim().to_string())
        })
        .unwrap_or_default();

    if shutdown.load(Ordering::Relaxed) { return; }
    if !matches!(method.as_str(), "HEAD" | "GET") {
        respond(&mut stream, 405, "text/plain", b"GET or HEAD", false).await;
        return;
    }
    match session_resource(&base_url, &path) {
        Some("" | "/" | "/index.html") => {
            let page = page_html(&base_url);
            respond(&mut stream, 200, "text/html; charset=utf-8", page.as_bytes(), method == "HEAD").await;
        }
        Some("/manifest.plist") => {
            let manifest = build_manifest(&base_url);
            respond(&mut stream, 200, "application/xml", &manifest, method == "HEAD").await;
        }
        Some("/app.ipa") => {
            serve_ipa(
                &mut stream,
                &method,
                &ipa,
                &range,
                &app,
                downloaded,
                complete,
                shutdown,
            )
            .await;
        }
        _ => {
            let help = "Signum · Откройте полную ссылку, включая код после порта, или отсканируйте новый QR-код в Signum.";
            respond(&mut stream, if path == "/" { 200 } else { 404 }, "text/plain; charset=utf-8", help.as_bytes(), method == "HEAD").await;
        }
    }
}

fn session_resource<'a>(base: &str, path: &'a str) -> Option<&'a str> {
    let prefix = base.strip_prefix("http://")?.find('/')? + "http://".len();
    path.strip_prefix(&base[prefix..]).filter(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4)
}

async fn respond(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8], head_only: bool) {
    let reason = match status {
        200 => "OK",
        206 => "Partial Content",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }
    if !head_only {
        let _ = stream.write_all(body).await;
    }
}

fn build_manifest(base_url: &str) -> Vec<u8> {
    let (bundle, version, title) = {
        let guard = servers().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match guard.as_ref().filter(|s| s.state.url == base_url) {
            Some(s) => (
                if s.state.bundle_id.is_empty() {
                    "com.example.app".to_string()
                } else {
                    s.state.bundle_id.clone()
                },
                s.state.version.clone(),
                s.state.title.clone(),
            ),
            None => return Vec::new(),
        }
    };
    let esc = |s: &str| {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    // Манифест маленький и с фиксированным набором ключей — проще собрать
    // XML руками, чем тянуть сериализатор.
    let xml = format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">",
            "<plist version=\"1.0\"><dict><key>items</key><array><dict>",
            "<key>assets</key><array><dict>",
            "<key>kind</key><string>software-package</string>",
            "<key>url</key><string>{}</string>",
            "</dict></array>",
            "<key>metadata</key><dict>",
            "<key>bundle-identifier</key><string>{}</string>",
            "<key>bundle-version</key><string>{}</string>",
            "<key>kind</key><string>software</string>",
            "<key>title</key><string>{}</string>",
            "</dict></dict></array></dict></plist>"
        ),
        esc(&format!("{base_url}/app.ipa")),
        esc(&bundle),
        esc(&version),
        esc(&title),
    );
    xml.into_bytes()
}

#[allow(clippy::too_many_arguments)]
async fn serve_ipa(
    stream: &mut TcpStream,
    method: &str,
    ipa: &Path,
    range: &str,
    app: &AppHandle,
    downloaded: Arc<AtomicU64>,
    complete: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
) {
    let Ok(mut file) = tokio::fs::File::open(ipa).await else {
        return;
    };
    let Ok(meta) = file.metadata().await else {
        return;
    };
    let size = meta.len();
    if size == 0 {
        return;
    }
    let range = if method == "HEAD" { "" } else { range };
    let Some((start, end)) = parse_range(range, size) else {
        let error = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        let _ = stream.write_all(error.as_bytes()).await;
        return;
    };
    let length = end - start + 1;
    if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return;
    }
    let status = if range.is_empty() {
        "200 OK".to_string()
    } else {
        format!("206 Partial Content\r\nContent-Range: bytes {start}-{end}/{size}")
    };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"app.ipa\"\r\nContent-Length: {length}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }
    if method == "HEAD" {
        return;
    }

    let mut remaining = length as usize;
    let mut sent: u64 = 0;
    let mut last_emit = tokio::time::Instant::now()
        .checked_sub(Duration::from_secs(10))
        .unwrap_or_else(tokio::time::Instant::now);
    let mut buf = vec![0u8; READ_CHUNK];
    while remaining > 0 {
        if shutdown.load(Ordering::Relaxed) {
            return;
        }
        let want = remaining.min(READ_CHUNK);
        let read = file.read(&mut buf[..want]).await.unwrap_or(0);
        if read == 0 {
            break;
        }
        if stream.write_all(&buf[..read]).await.is_err() {
            break;
        }
        remaining -= read;
        sent += read as u64;
        record_prefix(&downloaded, start, start + sent);
        let now = tokio::time::Instant::now();
        if now.duration_since(last_emit) >= Duration::from_millis(400) {
            last_emit = now;
            emit_state(app);
        }
    }
    if sent == length && downloaded.load(Ordering::Relaxed) == size && !complete.swap(true, Ordering::Relaxed) {
        emit_state(app);
    }
}

fn record_prefix(downloaded: &AtomicU64, start: u64, next: u64) {
    // Neither a suffix probe nor duplicate bytes prove the file was sent in full.
    let _ = downloaded.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |old| {
        (start <= old && old < next).then_some(next)
    });
}

fn parse_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    if header.is_empty() { return Some((0, last)); }
    let (from, to) = header.strip_prefix("bytes=")?.split_once('-')?;
    if !from.bytes().chain(to.bytes()).all(|b| b.is_ascii_digit()) { return None; }
    if from.is_empty() {
        let suffix = to.parse::<u64>().ok()?;
        return (suffix > 0).then_some((size.saturating_sub(suffix), last));
    }
    let start = from.parse::<u64>().ok()?;
    let end = if to.is_empty() { last } else { to.parse::<u64>().ok()?.min(last) };
    (start <= end).then_some((start, end))
}

fn page_html(base_url: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signum — передача IPA</title>
<style>
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{
    font-family: -apple-system, "SF Pro Display", "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(160deg, #0b1220 0%, #10192b 100%);
    color: #eef2f8; min-height: 100vh;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }}
  .card {{
    max-width: 420px; width: 100%; background: #141d30;
    border: 1px solid rgba(255,255,255,.08); border-radius: 22px; padding: 30px 26px;
    text-align: center;
  }}
  .title {{ font-size: 21px; font-weight: 700; }}
  .hint {{ color: #94a3bd; font-size: 13px; line-height: 1.5; margin-top: 8px; }}
  .install {{
    display: block; margin-top: 22px; padding: 15px 20px; border-radius: 14px;
    background: linear-gradient(135deg, #3b82f6, #2563eb);
    color: #fff; text-decoration: none; font-weight: 700; font-size: 16px;
  }}
  .note {{ color: #b7c8e3; font-size: 13px; margin-top: 18px; line-height: 1.5; }}
  .steps {{ text-align:left; list-style-position:inside; margin-top:16px; }}
  li {{ background:#1b2942; margin-top:8px; padding:12px; border-radius:12px; font-size:14px; line-height:1.5; }}
  li::marker {{ color:#8ebeff; font-weight:bold; }}
  @media (prefers-reduced-motion:no-preference) {{
    @keyframes enter {{ from {{ opacity:0; transform:translateY(6px) }} to {{ opacity:1; transform:none }} }}
    .card, li {{ animation:enter .24s ease-out backwards; }}
    li:nth-child(2) {{ animation-delay:.08s }} li:nth-child(3) {{ animation-delay:.16s }}
  }}
</style>
</head>
<body>
<div class="card">
  <div class="title">Signum · Передача IPA</div>
  <div class="hint">Оставьте Signum открытым до завершения передачи.</div>
  <a class="install" href="{base_url}/app.ipa" download="app.ipa">Скачать файл IPA</a>
  <ol class="steps"><li>В Safari подтвердите «Загрузить».</li><li>Проверьте файл app.ipa в «Файлы» → «Загрузки».</li><li>Для установки с компьютера выберите «Установить на iPhone» в Signum. Нужен USB или ранее настроенная синхронизация по Wi-Fi.</li></ol>
  <p class="note">Safari сохраняет файл. Если нет кабеля и синхронизации, проверьте доступность приложения в App Store.</p>
</div>
</body>
</html>"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_link_is_scoped_and_offers_only_file_on_http() {
        let base = "http://192.168.1.2:40000/token";
        assert_eq!(session_resource(base, "/token"), Some(""));
        assert_eq!(session_resource(base, "/token/app.ipa"), Some("/app.ipa"));
        for path in ["/", "/app.ipa", "/old/app.ipa", "/token2/app.ipa"] {
            assert_eq!(session_resource(base, path), None);
        }
        assert!(page_html(base).contains(&format!("{base}/app.ipa")));
        assert!(!page_html(base).contains("itms-services:"));
    }

    #[test]
    fn install_server_probes_do_not_complete_the_job() {
        let prefix = AtomicU64::new(0);
        assert_eq!(parse_range("bytes=-2", 10), Some((8, 9)));
        assert_eq!(parse_range("bytes=4-", 10), Some((4, 9)));
        for bad in ["bytes=-0", "bytes=10-", "bytes=7-2", "bytes=1-2,4-6", "bytes=2--3"] {
            assert_eq!(parse_range(bad, 10), None);
        }
        record_prefix(&prefix, 8, 10);
        assert_eq!(prefix.load(Ordering::Relaxed), 0);
        for _ in 0..3 { record_prefix(&prefix, 0, 4); }
        assert_eq!(prefix.load(Ordering::Relaxed), 4);
        record_prefix(&prefix, 4, 10);
        assert_eq!(prefix.load(Ordering::Relaxed), 10);
    }
}
