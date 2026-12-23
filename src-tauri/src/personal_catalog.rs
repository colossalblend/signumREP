use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, net::Ipv4Addr, time::Duration};

const MAX_BYTES: usize = 64 * 1024;
const MAX_IDS: usize = 500;
const FORMAT: &str = "Нужны только App Store ID через запятые или пробелы, JSON-массив или объект с полем ids.";
const ADDRESS: &str = "Укажите публичный HTTPS-адрес с доменным именем без логина, пароля и нестандартного порта.";
const NETWORK: &str = "Не удалось получить список. Проверьте адрес и подключение.";

#[derive(Serialize, Debug)]
pub(crate) struct List {
    ids: Vec<String>,
    duplicates: usize,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Id {
    Text(String),
    Number(u64),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    ids: Vec<Id>,
}

fn valid(id: &str) -> bool {
    (8..=12).contains(&id.len()) && !id.starts_with('0') && id.bytes().all(|b| b.is_ascii_digit())
}

fn parse(text: &str) -> Result<List, String> {
    if text.len() > MAX_BYTES {
        return Err("Размер списка превышает 64 КБ.".into());
    }
    let text = text.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return Err("Список пуст. Добавьте хотя бы один App Store ID.".into());
    }
    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    let mut count = 0;
    let mut push = |id: String| -> Result<(), String> {
        count += 1;
        if count > MAX_IDS {
            return Err(format!("Не более {MAX_IDS} записей, включая повторы."));
        }
        if !valid(&id) {
            return Err(format!("Запись №{count}: нужны 8–12 цифр без начального нуля."));
        }
        if seen.insert(id.clone()) {
            ids.push(id);
        }
        Ok(())
    };
    if text.starts_with('[') || text.starts_with('{') {
        let items = if text.starts_with('[') {
            serde_json::from_str::<Vec<Id>>(text)
        } else {
            serde_json::from_str::<Envelope>(text).map(|v| v.ids)
        }.map_err(|_| FORMAT)?;
        for item in items {
            push(match item { Id::Text(s) => s, Id::Number(n) => n.to_string() })?;
        }
    } else {
        for part in text.split(',') {
            if part.trim().is_empty() {
                return Err(FORMAT.into());
            }
            for id in part.split_whitespace() {
                push(id.to_owned())?;
            }
        }
    }
    if ids.is_empty() {
        return Err("В JSON нет App Store ID.".into());
    }
    Ok(List { duplicates: count - ids.len(), ids })
}

fn public(ip: Ipv4Addr) -> bool {
    !matches!(ip.octets(),
        [0 | 10 | 127 | 224..=255, ..] | [100, 64..=127, ..] | [169, 254, ..] |
        [172, 16..=31, ..] | [192, 0, 0 | 2, _] | [192, 88, 99, _] | [192, 168, ..] |
        [198, 18 | 19, ..] | [198, 51, 100, _] | [203, 0, 113, _] | [168, 63, 129, 16])
}

fn source(raw: &str) -> Result<Url, String> {
    if raw.len() > 2048 || !raw.get(..8).is_some_and(|s| s.eq_ignore_ascii_case("https://"))
        || raw.contains(['\\', '@']) || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(ADDRESS.into());
    }
    let url = Url::parse(raw).map_err(|_| ADDRESS)?;
    let host = url.domain().ok_or(ADDRESS)?;
    if url.scheme() != "https" || url.port().is_some() || url.fragment().is_some()
        || !host.contains('.') || host.len() > 253 || host.ends_with(".local") || host.ends_with(".localhost")
        || host.split('.').any(|s| s.is_empty() || s.len() > 63 || s.starts_with('-') || s.ends_with('-')
            || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
    {
        return Err(ADDRESS.into());
    }
    Ok(url)
}

async fn bounded(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!("Ответ HTTP {}. Нужна прямая ссылка без перенаправлений.", response.status().as_u16()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| NETWORK)? {
        if chunk.len() > limit - bytes.len() {
            return Err(format!("Ответ больше {} КБ.", limit / 1024));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn fetch(raw: &str) -> Result<List, String> {
    let url = source(raw)?;
    let host = url.domain().ok_or(ADDRESS)?;
    // Pin one verified IPv4 address, retaining the original hostname for TLS.
    let mut pinned = None;
    let absolute = format!("{host}.");
    for addr in tokio::net::lookup_host((absolute.as_str(), 443)).await.map_err(|_| NETWORK)? {
        if let std::net::IpAddr::V4(ip) = addr.ip() {
            if !public(ip) {
                return Err(ADDRESS.into());
            }
            pinned = Some(addr);
        }
    }
    let client = Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .no_gzip().no_brotli().no_deflate().no_zstd()
        .resolve(host, pinned.ok_or(ADDRESS)?)
        .build().map_err(|_| NETWORK)?;
    let response = client.get(url).send().await.map_err(|_| NETWORK)?;
    if response.headers().get("content-type").is_some_and(|v| {
        let mime = v.to_str().unwrap_or_default().split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
        !matches!(mime.as_str(), "text/plain" | "text/json" | "application/json" | "application/octet-stream" | "application/gson")
    }) {
        return Err("Источник должен возвращать текст или JSON, а не веб-страницу.".into());
    }
    let bytes = bounded(response, MAX_BYTES).await?;
    parse(std::str::from_utf8(&bytes).map_err(|_| "Нужен текст в кодировке UTF-8.")?)
}

#[tauri::command]
pub(crate) async fn personal_ids(text: Option<String>, url: Option<String>) -> Result<List, String> {
    match (text, url) {
        (Some(text), None) => parse(&text),
        (None, Some(url)) => tokio::time::timeout(Duration::from_secs(15), fetch(&url)).await
            .map_err(|_| "Источник не ответил за 15 секунд.")?,
        _ => Err(FORMAT.into()),
    }
}

#[derive(Serialize)]
pub(crate) struct Label {
    id: String,
    title: String,
    icon: Option<String>,
}

#[tauri::command]
pub(crate) async fn personal_lookup(ids: Vec<String>) -> Result<Vec<Label>, String> {
    if ids.is_empty() || ids.len() > 50 || !ids.iter().all(|id| valid(id)) {
        return Err(FORMAT.into());
    }
    let client = Client::builder().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12)).build().map_err(|_| NETWORK)?;
    let response = client.get("https://itunes.apple.com/lookup")
        .query(&[("id", ids.join(",").as_str()), ("country", "ru"), ("entity", "software")])
        .send().await.map_err(|_| NETWORK)?;
    let bytes = bounded(response, 4 * 1024 * 1024).await?;
    let data: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| NETWORK)?;
    let mut labels = Vec::new();
    for row in data["results"].as_array().ok_or(NETWORK)?.iter().take(ids.len()) {
        let Some(id) = row["trackId"].as_u64().map(|n| n.to_string()) else { continue };
        let Some(title) = row["trackName"].as_str() else { continue };
        if !ids.contains(&id) || title.len() > 512 { continue; }
        let icon = row["artworkUrl100"].as_str().filter(|s| s.len() <= 2048)
            .and_then(|s| Url::parse(s).ok()).filter(|u| u.scheme() == "https" && u.port().is_none()
                && u.username().is_empty() && u.password().is_none() && u.domain().is_some_and(|h| h.ends_with(".mzstatic.com")))
            .map(|u| u.to_string());
        labels.push(Label { id, title: title.into(), icon });
    }
    Ok(labels)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_order_and_duplicates() {
        for text in ["\u{feff}12345678,\r\n987654321012 12345678", r#"[12345678,"987654321012",12345678]"#,
            r#"{"ids":["12345678",987654321012,12345678]}"#] {
            let list = parse(text).unwrap();
            assert_eq!(list.ids, ["12345678", "987654321012"]);
            assert_eq!(list.duplicates, 1);
        }
    }

    #[test]
    fn reject_partial_or_oversized_imports() {
        for text in ["", "[]", "null", "12345678,,23456789", "01234567", "1234567", "1234567890123",
            "[1e8]", "[12345678,null]", "<html>12345678</html>", r#"{"ids":[12345678],"ipa":"x"}"#] {
            assert!(parse(text).is_err());
        }
        assert!(parse(&"12345678 ".repeat(MAX_IDS)).is_ok());
        assert!(parse(&"12345678 ".repeat(MAX_IDS + 1)).is_err());
        assert!(parse(&format!("12345678{}", " ".repeat(MAX_BYTES))).is_err());
    }

    #[test]
    fn deny_local_sources_and_unusual_authorities() {
        for s in ["http://a.example", "https://a.example:8080", "https://u:p@a.example", "https://localhost",
            "https://127.1", "https://2130706433", "https://[::1]", "file:///x"] {
            assert!(source(s).is_err());
        }
        assert!(source("https://a.example/list?key=abc").is_ok());
        for s in ["0.0.0.0", "10.1.1.1", "127.0.0.1", "100.64.1.1", "169.254.169.254", "172.31.0.1", "192.168.0.1", "224.0.0.1"] {
            assert!(!public(s.parse().unwrap()));
        }
    }
}
