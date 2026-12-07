use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tokio::io::AsyncWriteExt;
use std::time::Duration;

const API: &str = "http://127.0.0.1:8080/api";
const STORE: &str = "hyperion-cs/appleseum-store";

fn err(e: impl std::fmt::Display) -> String { e.to_string() }

struct Session {
    client: reqwest::Client,
    csrf: String,
}

impl Session {
    async fn connect() -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .cookie_store(true)
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(90))
            .build().map_err(err)?;
        let mut session = Self { client, csrf: String::new() };
        let state = session.request("/state", None).await
            .map_err(|e| format!("Проверьте локальный Appleseum на 127.0.0.1:8080. {e}"))?;
        session.csrf = field(&state, "csrf")?.to_owned();
        Ok(session)
    }

    async fn request(&self, path: &str, data: Option<Value>) -> Result<Value, String> {
        let url = format!("{API}{path}");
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

#[tauri::command]
pub async fn appleseum_catalog() -> Result<Value, String> {
    let session = Session::connect().await?;
    let refresh = session.request("/store/refresh", Some(json!({"storeId": STORE}))).await;
    let apps = session.pages("/store/catalog?store=hyperion-cs%2Fappleseum-store").await?;
    let mut accounts = Vec::new();
    if let Ok(keys) = session.request("/drm-keys", None).await {
        for key in keys["items"].as_array().into_iter().flatten() {
            accounts.push(json!({"id": key["dsid"], "label": key["label"]}));
        }
    }
    let warning = match refresh {
        Err(e) => e,
        Ok(info) => info["error"].as_str().unwrap_or_default().to_owned(),
    };
    Ok(json!({"apps": apps, "accounts": accounts, "warning": warning}))
}

#[tauri::command]
pub async fn appleseum_install(
    app: AppHandle, state: State<'_, super::AppState>, bundle: String, version: String, account: String,
) -> Result<String, String> {
    let session = Session::connect().await?;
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
    let export = session.request("/library/export", Some(json!({
        "ids": [package], "mode": "account", "targetDsid": account
    }))).await?;
    let token = field(&export, "url")?.strip_prefix("/api/library/exports/")
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .ok_or("Неверная ссылка экспорта")?;
    let mut res = session.client.get(format!("{API}/library/exports/{token}"))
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
        if !archive.file_names().any(|n| n.starts_with("Payload/") && n.ends_with(".app/Info.plist")) {
            return Err("Appleseum вернул некорректный IPA".to_string());
        }
        drop(archive);
        super::enqueue_local_install(app, state, path.to_string_lossy().into_owned()).await
    }.await;
    if result.is_err() { let _ = tokio::fs::remove_file(&path).await; }
    result
}
