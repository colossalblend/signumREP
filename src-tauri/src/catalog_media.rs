use super::{
    parse_catalog_banners, parse_catalog_groups, save_catalog_response, CatalogFeed, JsonValue,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{Client, Url};
use std::{path::Path, sync::OnceLock, time::Duration};

pub(super) const MAX_FEED: u64 = 8 * 1024 * 1024;
const MAX_IMAGE: usize = 2 * 1024 * 1024;

fn public_image(raw: &str) -> Option<Url> {
    if raw.len() > 2048 || !raw.starts_with("https://") {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.as_str() != raw
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    if let Some(query) = url.query() {
        let day = query.strip_prefix("signum_cb=")?;
        if day.is_empty() || day.len() > 6 || !day.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
    }
    let host = url.host_str()?;
    let path = url.path();
    let apple = host
        .strip_suffix(".mzstatic.com")
        .and_then(|s| s.strip_prefix("is"))
        .map(|s| s.strip_suffix("-ssl").unwrap_or(s))
        .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()));
    let allowed = (apple && path.starts_with("/image/thumb/"))
        || (host == "pwa.appbank.pw" && path.starts_with("/icons/"))
        || (host == "cdn.appbank.pw"
            && (path.starts_with("/normal/") || path.starts_with("/fake/")));
    if !allowed
        || !path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/-_.~".contains(&b))
        || !matches!(
            path.rsplit('.').next(),
            Some("png" | "jpg" | "jpeg" | "webp")
        )
    {
        return None;
    }
    Some(url)
}

// main.php is anonymous. Never persist detail payloads, activation codes or signed URLs.
fn public_card(item: &JsonValue) -> Option<JsonValue> {
    let fields = item.as_object()?;
    for key in ["id", "title"] {
        if fields.get(key)?.as_str()?.trim().is_empty() {
            return None;
        }
    }
    let mut card = serde_json::Map::new();
    for (key, value) in fields {
        if key == "testflight" {
            if let Some(url) = value.get("url").and_then(JsonValue::as_str) {
                if url.strip_prefix("https://testflight.apple.com/join/").is_some_and(|code| {
                    !code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric())
                }) {
                    card.insert(key.clone(), serde_json::json!({"url": url}));
                }
            }
        } else if public_field(key, value) {
            card.insert(key.clone(), value.clone());
        }
    }
    Some(JsonValue::Object(card))
}

fn public_field(key: &str, value: &JsonValue) -> bool {
    match key {
        "id" | "title" | "badge" | "version" | "min_ios" | "color" | "category" => {
            value.is_string()
        }
        "active" | "in_store" => value.is_boolean(),
        "aliases" | "app_store_ids" | "bundle_ids" => value
            .as_array()
            .is_some_and(|a| a.iter().all(JsonValue::is_string)),
        "icon_url" => value.as_str().and_then(public_image).is_some(),
        _ => false,
    }
}

pub(super) fn snapshot(value: &JsonValue) -> Option<CatalogFeed> {
    let apps = value
        .get("apps")
        .or_else(|| value.get("data"))?
        .as_array()?;
    Some(CatalogFeed {
        apps: apps.iter().map(public_card).collect::<Option<_>>()?,
        groups: parse_catalog_groups(value),
        banners: parse_catalog_banners(value),
        from_cache: true,
        cached_at: value.get("_signum_cached_at").and_then(JsonValue::as_u64),
    })
}

pub(super) fn save_snapshot(path: &Path, feed: &CatalogFeed) -> Result<(), String> {
    let apps = feed
        .apps
        .iter()
        .map(public_card)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| "Некорректная карточка каталога".to_string())?;
    let mut value = serde_json::json!({"groups": feed.groups, "banners": feed.banners});
    value["apps"] = JsonValue::Array(apps);
    if serde_json::to_vec(&value).map_err(|e| e.to_string())?.len() as u64 + 64 > MAX_FEED {
        return Err("Превышен размер снимка каталога".into());
    }
    save_catalog_response(path, &value)
}

#[tauri::command]
pub(crate) async fn public_catalog_image(
    requests: tauri::State<'_, super::CatalogRequests>,
    request_id: String,
    url: String,
) -> Result<Option<String>, String> {
    requests
        .run(request_id, async { Ok(download(&url).await) })
        .await
}

async fn download(url: &str) -> Option<String> {
    static CLIENT: OnceLock<Option<Client>> = OnceLock::new();
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(6);
    let url = public_image(url)?;
    let client = CLIENT
        .get_or_init(|| {
            Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(8))
                .build()
                .ok()
        })
        .as_ref()?;
    let _slot = SLOTS.acquire().await.ok()?;
    let mut response = client.get(url).send().await.ok()?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|n| n > MAX_IMAGE as u64)
        || response.headers().get_all("cache-control").iter().any(|v| {
            let policy = v.to_str().unwrap_or("private").to_ascii_lowercase();
            policy.contains("private") || policy.contains("no-store") || policy.contains("no-cache")
        })
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_IMAGE {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        "jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return None;
    };
    Some(format!(
        "data:image/{mime};base64,{}",
        STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_artwork_is_fetchable() {
        assert!(public_image("https://is1-ssl.mzstatic.com/image/thumb/x/0x300h.png").is_some());
        let url = "https://cdn.appbank.pw/normal/sber/main.png";
        assert!(public_image(&format!("{url}?signum_cb=12345")).is_some());
        for suffix in [
            "?token=x",
            "?signum_cb=1&key=a",
            "#secret",
            "/../private.png",
            "%2Fprivate.png",
        ] {
            assert!(public_image(&format!("{url}{suffix}")).is_none());
        }
        for host in [
            "user@cdn.appbank.pw",
            "cdn.appbank.pw.example",
            "localhost",
            "cdn.appbank.pw:1234",
        ] {
            assert!(public_image(&format!("https://{host}/normal/a.png")).is_none());
        }
    }

    #[test]
    fn saved_feed_round_trips_only_public_fields() {
        let path =
            std::env::temp_dir().join(format!("signum-snapshot-{}.json", uuid::Uuid::new_v4()));
        let mut feed = snapshot(
            &serde_json::json!({"apps":[], "groups":[], "banners":[{"id":"b","title":"B"}]}),
        )
        .unwrap();
        feed.apps.push(
            serde_json::json!({"id":"a","title":"A","token":"secret","bundle_ids":["id.a"],
            "icon_url":"https://cdn.appbank.pw/normal/a.png?signum_cb=12345"}),
        );
        save_snapshot(&path, &feed).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        let (_, cached) =
            super::super::catalog_reply_with_cache(Some(&path), "main.php", Err("offline".into()))
                .unwrap();
        std::fs::remove_file(path).unwrap();
        assert!(!raw.contains("secret"));
        let restored = snapshot(&cached).unwrap();
        assert!(restored.from_cache && restored.cached_at.is_some());
        assert_eq!(restored.banners[0].title, "B");
        assert_eq!(restored.apps[0]["bundle_ids"][0], "id.a");
        assert_eq!(restored.apps[0]["icon_url"], feed.apps[0]["icon_url"]);
    }

    #[test]
    fn snapshot_drops_private_and_untyped_fields() {
        let card = serde_json::json!({"id":"a","title":"A","activation":{"qr_payload":"secret"},
            "icon_url":"https://cdn.appbank.pw/normal/a.png?key=secret", "aliases":[{}],
            "testflight":{"url":"https://testflight.apple.com/join/Ab12","token":"secret"},"versions":[{}]});
        assert_eq!(
            public_card(&card).unwrap(),
            serde_json::json!({"id":"a","title":"A",
            "testflight":{"url":"https://testflight.apple.com/join/Ab12"}})
        );
        assert!(snapshot(&serde_json::json!({"apps":[{"id":"bad"}]})).is_none());
        assert!(snapshot(&serde_json::json!({"apps":[]}))
            .unwrap()
            .apps
            .is_empty());
    }
}
