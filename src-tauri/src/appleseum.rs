use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tokio::io::AsyncWriteExt;
use std::time::Duration;

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tokio::process::{Child, Command};

static ENGINE: tokio::sync::Mutex<Option<(Child, String)>> = tokio::sync::Mutex::const_new(None);

pub fn shutdown() {
    if let Ok(mut guard) = ENGINE.try_lock() {
        if let Some((mut child, _)) = guard.take() {
            let _ = child.start_kill();
        }
    }
}

async fn executable(dir: &Path) -> Result<PathBuf, String> {
    let (name, digest) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "x86_64") => ("appleseum-v1.1.0-darwin-amd64.tar.gz", "e4cf43f62017d99f912722b3f45d54df99ad28c2dcb47dbec6ac2c75384928f0"),
        ("macos", "aarch64") => ("appleseum-v1.1.0-darwin-arm64.tar.gz", "efe5ceb2037b0d8b4a0b65b453584d864ebae2f1dee13cc0327429b8e5ff1b6a"),
        ("linux", "x86_64") => ("appleseum-v1.1.0-linux-amd64.tar.gz", "65a77478f8c5aaa1a4e7920661c7f5dbacc27603deec030045e0bfecad5580dd"),
        ("linux", "aarch64") => ("appleseum-v1.1.0-linux-arm64.tar.gz", "f67c3ee001b49fac016f783071cba31cda1cbe49e3b1fa7132a2203ad23a6f1a"),
        ("windows", "x86_64") => ("appleseum-v1.1.0-windows-amd64.zip", "7a88f19288cc42451c8ed83a6ad7b679416ea9d361b3a1b2260bb9b96c32d66d"),
        _ => return Err("Для этой платформы нет сборки Appleseum".into()),
    };
    tokio::fs::create_dir_all(dir).await.map_err(err)?;
    let archive = dir.join(name);
    let mut bytes = tokio::fs::read(&archive).await.unwrap_or_default();
    if hex::encode(Sha256::digest(&bytes)) != digest {
        let url = format!("https://github.com/hyperion-cs/appleseum/releases/download/appleseum-v1.1.0/{name}");
        let mut response = super::download_http_client(&url, 15)?.get(&url).send().await
            .map_err(err)?.error_for_status().map_err(err)?;
        bytes.clear();
        while let Some(chunk) = response.chunk().await.map_err(err)? {
            if bytes.len() + chunk.len() > 16 * 1024 * 1024 { return Err("Слишком большой архив Appleseum".into()); }
            bytes.extend_from_slice(&chunk);
        }
        if hex::encode(Sha256::digest(&bytes)) != digest { return Err("SHA-256 Appleseum не совпадает".into()); }
        tokio::fs::write(&archive, &bytes).await.map_err(err)?;
    }
    let exe = dir.join(if cfg!(windows) { "appleseum.exe" } else { "appleseum" });
    if cfg!(windows) {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(err)?;
        for item in ["appleseum.exe", "LICENSE", "README.md", "README_RU.md"] {
            let mut entry = zip.by_name(item).map_err(err)?;
            let mut file = std::fs::File::create(dir.join(item)).map_err(err)?;
            std::io::copy(&mut entry, &mut file).map_err(err)?;
        }
    } else {
        let status = Command::new("/usr/bin/tar").arg("-xzf").arg(&archive)
            .arg("-C").arg(dir).args(["appleseum", "LICENSE", "README.md", "README_RU.md"])
            .status().await.map_err(err)?;
        if !status.success() { return Err("Не удалось распаковать Appleseum".into()); }
    }
    Ok(exe)
}

async fn engine(app: &AppHandle) -> Result<String, String> {
    let mut guard = ENGINE.lock().await;
    if let Some((child, address)) = guard.as_mut() {
        if child.try_wait().map_err(err)?.is_none() { return Ok(address.clone()); }
    }
    let root = app.path().app_local_data_dir().map_err(err)?.join("appleseum");
    let exe = executable(&root.join("v1.1.0")).await?;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(err)?;
    let address = listener.local_addr().map_err(err)?.to_string();
    let tls = std::net::TcpListener::bind("127.0.0.1:0").map_err(err)?;
    let https = tls.local_addr().map_err(err)?.to_string();
    let mut cmd = Command::new(exe);
    cmd.args(["--http", &address, "--https", &https, "--data"]).arg(root.join("data"))
        .current_dir(&root).kill_on_drop(true)
        .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    drop(listener);
    drop(tls);
    let mut child = cmd.spawn().map_err(err)?;
    for _ in 0..150 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if let Some(status) = child.try_wait().map_err(err)? {
            return Err(format!("Appleseum завершился при запуске: {status}"));
        }
        if tokio::net::TcpStream::connect(address.as_str()).await.is_ok() {
            let base = format!("http://{address}");
            *guard = Some((child, base.clone()));
            return Ok(base);
        }
    }
    Err("Appleseum не ответил за 15 секунд".into())
}

#[tauri::command]
pub async fn appleseum_setup(app: AppHandle) -> Result<(), String> {
    let url = engine(&app).await?;
    #[cfg(windows)]
    let mut browser = Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut browser = Command::new("open");
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut browser = Command::new("xdg-open");
    browser.arg(url).spawn().map_err(err)?;
    Ok(())
}

const STORE: &str = "hyperion-cs/appleseum-store";

fn err(e: impl std::fmt::Display) -> String { e.to_string() }

struct Session {
    api: String,
    client: reqwest::Client,
    csrf: String,
}

impl Session {
    async fn connect(app: &AppHandle) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .cookie_store(true)
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(90))
            .build().map_err(err)?;
        let api = format!("{}/api", engine(app).await?);
        let mut session = Self { api, client, csrf: String::new() };
        let state = session.request("/state", None).await
            .map_err(|e| format!("Ошибка запуска Appleseum. {e}"))?;
        session.csrf = field(&state, "csrf")?.to_owned();
        Ok(session)
    }

    async fn request(&self, path: &str, data: Option<Value>) -> Result<Value, String> {
        let url = format!("{}{path}", self.api);
        let req = match data {
            Some(body) => self.client.post(url).header("X-CSRF-Token", &self.csrf).json(&body),
            None => self.client.get(url),
        };
        let res = req.send().await.map_err(err)?;
        let status = res.status();
        let body = res.bytes().await.map_err(err)?;
        if !status.is_success() {
            let detail = serde_json::from_slice::<Value>(&body).unwrap_or_default();
            return Err(format!("Appleseum {path}: {status} {}", detail["error"]));
        }
        if body.is_empty() { return Ok(Value::Null); }
        serde_json::from_slice(&body).map_err(err)
    }

    async fn pages(&self, path: &str) -> Result<Vec<Value>, String> {
        let mut rows = Vec::new();
        let mut url = path.to_owned();
        loop {
            let page = self.request(&url, None).await?;
            if page["items"].is_null() && page["total"] == 0 { return Ok(rows); }
            let items = page["items"].as_array().ok_or("Нет данных Appleseum")?;
            rows.extend(items.iter().cloned());
            if page["next"] != true { return Ok(rows); }
            let cursor = field(items.last().ok_or("Пустая страница")?, "cursor")?;
            let next = format!("{path}&move=next&cursor={}", super::urlencoding_component(cursor));
            if next == url || rows.len() > 50000 { return Err("Ошибка страниц Appleseum".into()); }
            url = next;
        }
    }
}

fn field<'a>(row: &'a Value, key: &str) -> Result<&'a str, String> {
    row[key].as_str().filter(|s| !s.is_empty()).ok_or_else(|| format!("Appleseum: отсутствует {key}"))
}

async fn market_apps(session: &Session) -> Result<Vec<Value>, String> {
    let mut apps = Vec::new();
    for row in session.pages("/library?mine=true").await? {
        if row["status"] != "done" { continue; }
        let id = field(&row, "id")?;
        let details = session.request(&format!("/library/details/{}", super::urlencoding_component(id)), None).await?;
        if details["source"] != "import" { continue; }
        apps.push(json!({
            "id": id, "name": details["name"], "bundleId": details["bundle"],
            "version": details["version"], "minimumOs": details["minimumOs"],
            "developer": details["developer"]
        }));
    }
    Ok(apps)
}

#[tauri::command]
pub async fn appleseum_catalog(app: AppHandle, market: Option<bool>) -> Result<Value, String> {
    let session = Session::connect(&app).await?;
    let (apps, warning) = if market.unwrap_or(false) {
        (market_apps(&session).await?, String::new())
    } else {
        let refresh = session.request("/store/refresh", Some(json!({"storeId": STORE}))).await;
        let apps = session.pages("/store/catalog?store=hyperion-cs%2Fappleseum-store").await?;
        let warning = match refresh {
            Err(e) => e,
            Ok(info) => info["error"].as_str().unwrap_or_default().to_owned(),
        };
        (apps, warning)
    };
    let mut accounts = Vec::new();
    if let Ok(keys) = session.request("/drm-keys", None).await {
        for key in keys["items"].as_array().into_iter().flatten() {
            accounts.push(json!({"id": key["dsid"], "label": key["label"]}));
        }
    }
    Ok(json!({"apps": apps, "accounts": accounts, "warning": warning}))
}

#[tauri::command]
pub async fn appleseum_install(
    app: AppHandle, state: State<'_, super::AppState>, bundle: String, version: String, account: String,
    market_id: Option<String>,
    delivery: Option<super::IpaDelivery>,
) -> Result<String, String> {
    let session = Session::connect(&app).await?;
    let package = if let Some(id) = market_id {
        let details = session.request(&format!("/library/details/{}", super::urlencoding_component(&id)), None).await?;
        if details["source"] != "import" || details["id"] != id
            || details["bundle"] != bundle || details["version"] != version {
            return Err("Приложение изменилось. Обновите Маркет.".into());
        }
        id
    } else {
        store_package(&session, &bundle, &version).await?
    };
    let export = session.request("/library/export", Some(json!({
        "ids": [package], "mode": "account", "targetDsid": account
    }))).await?;
    let token = field(&export, "url")?.strip_prefix("/api/library/exports/")
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .ok_or("Неверная ссылка экспорта")?;
    let mut res = session.client.get(format!("{}/library/exports/{token}", session.api))
        .timeout(Duration::from_secs(1800)).send().await.map_err(err)?;
    if !res.status().is_success() { return Err(format!("Экспорт IPA: {}", res.status())); }
    let dir = app.path().app_cache_dir().map_err(err)?.join("appleseum");
    tokio::fs::create_dir_all(&dir).await.map_err(err)?;
    let name: String = bundle.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
    let path = dir.join(format!("{}-{}.ipa", name, uuid::Uuid::new_v4()));
    let result = async {
        let mut file = tokio::fs::File::create_new(&path).await.map_err(err)?;
        while let Some(chunk) = res.chunk().await.map_err(err)? {
            file.write_all(&chunk).await.map_err(err)?;
        }
        file.flush().await.map_err(err)?;
        drop(file);
        let archive = zip::ZipArchive::new(std::fs::File::open(&path).map_err(err)?).map_err(err)?;
        if !archive.file_names().any(|entry| entry.is_ok_and(|n| n.starts_with("Payload/") && n.ends_with(".app/Info.plist"))) {
            return Err("Appleseum вернул некорректный IPA".to_string());
        }
        drop(archive);
        super::enqueue_local_with_delivery(app, state, path.to_string_lossy().into_owned(), delivery).await
    }.await;
    if result.is_err() { let _ = tokio::fs::remove_file(&path).await; }
    result
}

async fn store_package(session: &Session, bundle: &str, version: &str) -> Result<String, String> {
    let apps = session.pages("/store/catalog?store=hyperion-cs%2Fappleseum-store").await?;
    let selected = apps.iter().find(|a| a["bundleId"] == bundle && a["version"] == version)
        .ok_or("Версия изменилась. Обновите каталог.")?;
    let app_id = field(selected, "appId")?;
    if selected["inLibrary"] != true {
        session.request("/store/downloads", Some(json!({
            "storeId": STORE, "selection": {"ids": [bundle]}
        }))).await?;
    }
    let deadline = std::time::Instant::now() + Duration::from_secs(1800);
    let package = loop {
        if std::time::Instant::now() > deadline { return Err("Истекло время загрузки Appleseum".into()); }
        let rows = session.pages("/library?mine=false").await?;
        let mut found = None;
        for row in rows.iter().filter(|r| r["appId"] == app_id) {
            if row["status"] == "failed" { return Err(format!("Ошибка загрузки: {}", row["error"])); }
            if row["status"] != "done" { continue; }
            let id = field(row, "id")?;
            let details = session.request(&format!("/library/details/{}", super::urlencoding_component(id)), None).await?;
            if details["bundle"] != bundle { continue; }
            if details["version"] == version {
                found = Some(id.to_owned());
            } else if let Some(item) = details["versions"].as_array().into_iter().flatten().find(|v| v["version"] == version) {
                found = Some(field(item, "id")?.to_owned());
            }
            if found.is_some() { break; }
        }
        if let Some(id) = found { break id; }
        tokio::time::sleep(Duration::from_secs(3)).await;
    };
    Ok(package)
}
