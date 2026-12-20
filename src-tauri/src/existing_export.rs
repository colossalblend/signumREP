use super::{
    cached_store_region_for_email, configured_exports_dir, displayed_account, is_placeholder_bundle_id,
    itunes_lookup_client, looks_like_version, normalize_catalog_install_input, normalized_app_store_id,
    plist_item_id, plist_string, store_metadata_account, store_metadata_version, storefront_iso2,
    version_id_string, CatalogInstallInput,
};
use serde::Serialize;
use std::{
    collections::HashMap, fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime},
};

#[derive(Clone)]
struct Metadata {
    bundle: String,
    store_id: Option<String>,
    version: String,
    build: Option<String>,
    account: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExistingExport {
    folder: String,
    filename: String,
    bytes: u64,
    version: String,
    other_account: bool,
    version_confirmed: bool,
}

fn read_plist(zip: &mut zip::ZipArchive<fs::File>, name: &str) -> Option<plist::Value> {
    const LIMIT: u64 = 4 * 1024 * 1024;
    let entry = zip.by_name(name).ok()?;
    if entry.size() > LIMIT { return None; }
    let mut bytes = Vec::new();
    entry.take(LIMIT + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > LIMIT { return None; }
    plist::Value::from_reader(Cursor::new(bytes)).ok()
}

fn inspect(path: &Path) -> Option<Metadata> {
    let mut zip = zip::ZipArchive::new(fs::File::open(path).ok()?).ok()?;
    let name = zip.file_names().flatten().find(|name| {
        name.starts_with("Payload/") && name.ends_with(".app/Info.plist") && name.matches('/').count() == 2
    })?.into_owned();
    let info = read_plist(&mut zip, &name)?;
    let info = info.as_dictionary()?;
    let store = read_plist(&mut zip, "iTunesMetadata.plist");
    let store = store.as_ref().and_then(plist::Value::as_dictionary);
    Some(Metadata {
        bundle: plist_string(info, &["CFBundleIdentifier"])?,
        version: plist_string(info, &["CFBundleShortVersionString", "CFBundleVersion"])
            .filter(|v| !v.trim().is_empty())?,
        store_id: store.and_then(|d| d.get("itemId")).and_then(plist_item_id),
        build: store.and_then(store_metadata_version),
        account: store.and_then(store_metadata_account),
    })
}

// Reuse only unchanged files between clicks, especially during a multi-app export.
type Cache = HashMap<PathBuf, (SystemTime, u64, Metadata)>;
fn metadata(path: &Path, stat: &fs::Metadata) -> Option<Metadata> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let Ok(modified) = stat.modified() else { return inspect(path) };
    if let Ok(entries) = cache.lock() {
        if let Some((time, size, data)) = entries.get(path) {
            if (*time, *size) == (modified, stat.len()) { return Some(data.clone()); }
        }
    }
    let data = inspect(path)?;
    if let Ok(mut entries) = cache.lock() {
        if entries.len() >= 1024 { entries.clear(); }
        entries.insert(path.into(), (modified, stat.len(), data.clone()));
    }
    Some(data)
}

fn same_app(input: &CatalogInstallInput, file: &Metadata) -> bool {
    let bundle = input.bundle_id.trim();
    let real_bundle = !is_placeholder_bundle_id(bundle);
    if real_bundle && !bundle.eq_ignore_ascii_case(file.bundle.trim()) { return false; }
    match (normalized_app_store_id(input.app_store_id.as_deref()), file.store_id.as_deref()) {
        (Some(requested), Some(found)) => requested == found,
        _ => real_bundle,
    }
}

fn version_label(value: &str) -> Option<&str> {
    let v = value.trim().trim_start_matches(['v', 'V']);
    (looks_like_version(v) && !(v.len() >= 8 && v.bytes().all(|c| c.is_ascii_digit()))).then_some(v)
}

fn scan(folder: &Path, input: &CatalogInstallInput) -> Result<Vec<ExistingExport>, String> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("Не удалось проверить папку экспорта: {e}")),
    };
    let build = input.external_version_id.as_deref().map(str::trim)
        .filter(|v| !v.is_empty() && *v != "latest");
    let version = input.version.as_deref().and_then(version_label).filter(|v| Some(*v) != build);
    let mut matches = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.extension().is_some_and(|s| s.eq_ignore_ascii_case("ipa")) { continue; }
        let Ok(stat) = entry.metadata() else { continue };
        if !stat.is_file() || stat.len() == 0 { continue; }
        let Some(file) = metadata(&path, &stat) else { continue };
        if !same_app(input, &file) { continue; }
        // Two builds can share a marketing version. Never substitute one for the other.
        if let (Some(wanted), Some(actual)) = (build, file.build.as_deref()) {
            if wanted != actual { continue; }
        } else if let Some(wanted) = version {
            if version_label(&file.version) != Some(wanted) { continue; }
        } else if build.is_some() { continue; }
        let other_account = input.export_account.as_deref().zip(file.account.as_deref())
            .is_some_and(|(requested, owner)| !requested.trim().eq_ignore_ascii_case(owner));
        let result = ExistingExport {
            folder: folder.to_string_lossy().into_owned(), filename: entry.file_name().to_string_lossy().into_owned(),
            bytes: stat.len(), version: file.version, other_account,
            version_confirmed: if build.is_some() { file.build.is_some() } else { version.is_some() },
        };
        matches.push((stat.modified().ok(), result));
    }
    matches.sort_by_key(|(time, file)| (!file.version_confirmed, file.other_account, std::cmp::Reverse(*time)));
    Ok(matches.into_iter().map(|(_, file)| file).collect())
}

// History and bulk downloads can request the latest release without a version number.
// Only look it up when this app is already on disk. Direct ID downloads stay local.
async fn latest_version(app: &tauri::AppHandle, input: &CatalogInstallInput) -> Option<String> {
    if input.direct_identifier { return None; }
    let id = normalized_app_store_id(input.app_store_id.as_deref())?;
    let region = input.temporary_region.clone().or_else(|| input.temporary_us_region.then(|| "USA".into()))
        .or_else(|| cached_store_region_for_email(app, input.export_account.as_deref()?).map(|r| r.country_code));
    let country = storefront_iso2(region.as_deref()?)?;
    let response = itunes_lookup_client().ok()?.get("https://itunes.apple.com/lookup")
        .query(&[("id", id), ("country", country), ("entity", "software")])
        .timeout(Duration::from_secs(2)).send().await.ok()?.error_for_status().ok()?;
    let json: serde_json::Value = response.json().await.ok()?;
    let app = json["results"].as_array()?.iter().find(|row| version_id_string(&row["trackId"]).as_deref() == Some(id))?;
    version_label(app["version"].as_str()?).map(str::to_owned)
}

#[tauri::command]
pub(crate) async fn find_existing_export(app: tauri::AppHandle, input: CatalogInstallInput) -> Result<Option<ExistingExport>, String> {
    let mut input = normalize_catalog_install_input(input)?;
    if input.export_account.is_none() { input.export_account = displayed_account(&app); }
    let folder = configured_exports_dir(&app)?;
    let (files, input) = tokio::task::spawn_blocking(move || (scan(&folder, &input), input))
        .await.map_err(|e| format!("Не удалось проверить файлы IPA: {e}"))?;
    let files = files?;
    if files.is_empty() { return Ok(None); }
    if input.version.as_deref().and_then(version_label).is_none()
        && input.external_version_id.as_deref().is_none_or(|v| matches!(v.trim(), "" | "latest")) {
        if let Some(version) = latest_version(&app, &input).await {
            return Ok(files.into_iter().find(|f| version_label(&f.version) == Some(version.as_str()))
                .map(|file| ExistingExport { version_confirmed: true, ..file }));
        }
    }
    Ok(files.into_iter().next())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn input() -> CatalogInstallInput {
        serde_json::from_value(serde_json::json!({
            "title": "Example", "bundle_id": "com.example.reader", "app_store_id": "123456789",
            "version": "1.0.1", "in_store": true, "export_account": "reader@example.org"
        })).unwrap()
    }

    fn folder() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("signum-export-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        dir
    }

    fn write_ipa(path: &Path, version: &str, build: Option<u64>) {
        let mut archive = zip::ZipWriter::new(fs::File::create(path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        archive.start_file("Payload/Reader.app/Info.plist", options).unwrap();
        let mut info = plist::Dictionary::new();
        info.insert("CFBundleIdentifier".into(), "com.example.reader".into());
        info.insert("CFBundleShortVersionString".into(), version.into());
        let mut bytes = Vec::new();
        plist::Value::Dictionary(info).to_writer_binary(&mut bytes).unwrap();
        archive.write_all(&bytes).unwrap();
        if let Some(build) = build {
            archive.start_file("iTunesMetadata.plist", options).unwrap();
            write!(archive, r#"<?xml version="1.0"?><plist version="1.0"><dict>
                <key>itemId</key><integer>123456789</integer>
                <key>softwareVersionExternalIdentifier</key><integer>{build}</integer>
                <key>apple-id</key><string>reader@example.org</string></dict></plist>"#).unwrap();
        }
        archive.finish().unwrap();
    }

    #[test]
    fn renamed_ipa_matches_but_another_release_or_another_app_does_not() {
        let dir = folder();
        let path = dir.join("Моя копия_42.IPA");
        write_ipa(&path, "1.0.1", Some(101));
        write_ipa(&dir.join("Example_1.0.1.ipa"), "1.0", Some(100));
        fs::write(dir.join("incomplete.ipa"), b"not an archive").unwrap();
        let mut request = input();
        let found = scan(&dir, &request).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].filename, "Моя копия_42.IPA");
        assert_eq!(found[0].bytes, fs::metadata(&path).unwrap().len());
        assert!(found[0].version_confirmed && !found[0].other_account);
        request.bundle_id = "com.example.other".into();
        assert!(scan(&dir, &request).unwrap().is_empty());
        request.bundle_id.clear();
        assert_eq!(scan(&dir, &request).unwrap().len(), 1);
        request.app_store_id = Some("987654321".into());
        assert!(scan(&dir, &request).unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn selected_build_distinguishes_same_version_and_preserves_both_files() {
        let dir = folder();
        write_ipa(&dir.join("Example_1.0.1.ipa"), "1.0.1", Some(101));
        write_ipa(&dir.join("Example_1.0.1_copy.ipa"), "1.0.1", Some(102));
        let mut request = input();
        request.external_version_id = Some("102".into());
        request.export_account = Some("another@example.org".into());
        let found = scan(&dir, &request).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].other_account && found[0].version_confirmed);
        assert_eq!(found[0].filename, "Example_1.0.1_copy.ipa");
        request.external_version_id = Some("103".into());
        assert!(scan(&dir, &request).unwrap().is_empty());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn missing_version_is_unconfirmed_and_changed_or_deleted_files_are_rechecked() {
        let dir = folder();
        let path = dir.join("Example.ipa");
        let mut request = input();
        write_ipa(&path, "1.0.1", None);
        request.version = None;
        assert!(!scan(&dir, &request).unwrap()[0].version_confirmed);
        request.version = Some("v1.0.1".into());
        assert!(scan(&dir, &request).unwrap()[0].version_confirmed);
        request.external_version_id = Some("101".into());
        assert!(!scan(&dir, &request).unwrap()[0].version_confirmed);
        write_ipa(&path, "2.0", Some(200));
        assert!(scan(&dir, &request).unwrap().is_empty());
        fs::remove_dir_all(&dir).unwrap();
        assert!(scan(&dir, &input()).unwrap().is_empty());
    }
}
