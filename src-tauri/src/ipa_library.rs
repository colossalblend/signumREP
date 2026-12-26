use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet}, fs,
    io::{self, Cursor, Read, Seek, SeekFrom},
    path::{Path, PathBuf}, sync::Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_FILES: usize = 512;
const MAX_INDEX: u64 = 2 * 1024 * 1024;
const MAX_INFO: u64 = 512 * 1024;
const MAX_ICON: u64 = 192 * 1024;
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Default, Deserialize, Serialize)]
struct Index {
    added: BTreeSet<PathBuf>,
    hidden: BTreeSet<String>,
}

#[derive(Serialize)]
pub(crate) struct Library {
    items: Vec<Item>,
    truncated: bool,
    exports_unavailable: bool,
    skipped: usize,
}

#[derive(Serialize)]
struct Item {
    id: String,
    filename: String,
    exported: bool,
    bytes: Option<u64>,
    info: Option<Info>,
    icon: Option<String>,
    revision: String,
}

#[derive(Deserialize, Serialize)]
struct Info {
    #[serde(rename(deserialize = "CFBundleIdentifier"))]
    bundle: String,
    #[serde(rename(deserialize = "CFBundleDisplayName"))]
    name: Option<String>,
    #[serde(rename(deserialize = "CFBundleName"))]
    short_name: Option<String>,
    #[serde(rename(deserialize = "CFBundleShortVersionString"))]
    version: Option<String>,
    #[serde(rename(deserialize = "CFBundleVersion"))]
    build: Option<String>,
    #[serde(rename(deserialize = "MinimumOSVersion"))]
    minimum: Option<String>,
    #[serde(rename(deserialize = "UIDeviceFamily"))]
    families: Option<Vec<u32>>,
}

// Bound central-directory and compressed reads independently of advertised ZIP sizes.
struct LimitedFile(fs::File, usize);

impl Seek for LimitedFile {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> { self.0.seek(pos) }
}

impl Read for LimitedFile {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.1 == 0 { return Err(io::Error::other("ZIP read limit")); }
        let len = buf.len().min(self.1);
        let n = self.0.read(&mut buf[..len])?;
        self.1 -= n;
        Ok(n)
    }
}

fn member(zip: &mut zip::ZipArchive<LimitedFile>, name: &str, limit: u64) -> Option<Vec<u8>> {
    let entry = zip.by_name(name).ok()?;
    let size = entry.size();
    if size == 0 || size > limit || entry.compressed_size() > limit * 2 { return None; }
    let mut bytes = Vec::new();
    entry.take(size + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == size).then_some(bytes)
}

fn png(bytes: &[u8]) -> Option<String> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") { return None; }
    for dim in bytes.get(16..24)?.chunks_exact(4) {
        if !(1..=512).contains(&u32::from_be_bytes(dim.try_into().ok()?)) { return None; }
    }
    if bytes.windows(4).any(|s| matches!(s, b"acTL" | b"iCCP" | b"zTXt" | b"iTXt")) { return None; }
    Some(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

fn inspect(path: &Path, icon_budget: &mut usize) -> Option<(Info, Option<String>)> {
    let file = fs::File::open(path).ok()?;
    if !file.metadata().ok()?.is_file() { return None; }
    let mut zip = zip::ZipArchive::new(LimitedFile(file, 16 * 1024 * 1024)).ok()?;
    if zip.len() > 60_000 { return None; }
    let mut root = None;
    for member_name in zip.file_names() {
        let name = member_name.into_iter().next()?;
        if name.len() > 2048 || name.starts_with('/') || name.contains('\\')
            || name.split('/').any(|p| p == ".." || p == ".") { return None; }
        if name.starts_with("Payload/") && name.ends_with(".app/Info.plist") && name.matches('/').count() == 2 {
            if root.is_some() { return None; }
            root = Some(name.into_owned());
        }
    }
    let root = root?;
    let mut info: Info = plist::from_reader(Cursor::new(member(&mut zip, &root, MAX_INFO)?)).ok()?;
    if info.bundle.is_empty() || info.bundle.len() > 255
        || !info.bundle.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        || info.families.as_ref().is_some_and(|v| v.len() > 16) { return None; }
    for field in [&mut info.name, &mut info.short_name, &mut info.version, &mut info.build, &mut info.minimum] {
        *field = field.take().map(|s| s.trim().chars().filter(|c| !c.is_control()
            && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')).take(120).collect::<String>())
            .filter(|s| !s.is_empty());
    }
    let dir = root.strip_suffix("Info.plist")?;
    let icon = if *icon_budget < 128 { None } else {
        let candidate = zip.file_names().flatten().filter_map(|name| {
            let leaf = name.strip_prefix(dir)?;
            if leaf.contains('/') || !leaf.ends_with(".png") || !leaf.to_ascii_lowercase().contains("icon") { return None; }
            let rank = (!leaf.starts_with("AppIcon"), !leaf.contains("60x60"), !leaf.contains("@3x"));
            Some((rank, name.into_owned()))
        }).min();
        candidate.and_then(|(_, name)| member(&mut zip, &name, MAX_ICON))
            .and_then(|bytes| png(&bytes)).filter(|url| url.len() <= *icon_budget)
    };
    *icon_budget -= icon.as_ref().map_or(0, String::len);
    Some((info, icon))
}

fn local(path: &Path) -> bool {
    if !path.is_absolute() || path.to_str().is_none_or(|s| s.len() > 4096 || s.starts_with("//"))
        || path.components().any(|c| c == std::path::Component::ParentDir) { return false; }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
            || path.to_string_lossy()[2..].contains(':') { return false; }
    }
    true
}

fn plain(path: &Path, directory: bool) -> Option<fs::Metadata> {
    if !local(path) || (!directory && !path.extension()?.eq_ignore_ascii_case("ipa")) { return None; }
    for part in path.ancestors().skip(1).collect::<Vec<_>>().into_iter().rev().chain([path]) {
        let stat = fs::symlink_metadata(part).ok()?;
        if stat.is_symlink() { return None; }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if stat.file_attributes() & 0x400 != 0 { return None; }
        }
        if part == path {
            return (if directory { stat.is_dir() } else { stat.is_file() }).then_some(stat);
        }
    }
    None
}

fn key(path: &Path) -> String {
    format!("{:x}", Sha256::digest(path.as_os_str().as_encoded_bytes()))
}

fn revision(stat: &fs::Metadata) -> String {
    format!("{}:{:?}", stat.len(), stat.modified().ok())
}

fn load(app: &AppHandle) -> Result<(PathBuf, Index), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("ipa-library.json");
    let index = match fs::File::open(&path) {
        Ok(file) => {
            let mut bytes = Vec::new();
            file.take(MAX_INDEX + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            if bytes.len() as u64 > MAX_INDEX { return Err("Слишком большой индекс медиатеки".into()); }
            serde_json::from_slice::<Index>(&bytes).map_err(|_| "Повреждён индекс медиатеки IPA")?
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Index::default(),
        Err(e) => return Err(e.to_string()),
    };
    if index.added.len() > MAX_FILES { return Err("Слишком много файлов в индексе".into()); }
    Ok((path, index))
}

fn sources(dir: &Path, index: &Index, result: &mut Library) -> BTreeMap<String, (PathBuf, bool)> {
    let mut paths = BTreeMap::new();
    for path in &index.added {
        if local(path) && path.extension().is_some_and(|v| v.eq_ignore_ascii_case("ipa")) {
            paths.insert(key(path), (path.clone(), false));
        }
    }
    if !local(dir) { result.exports_unavailable = true; return paths; }
    let Some(entries) = plain(dir, true).and_then(|_| fs::read_dir(dir).ok()) else {
        result.exports_unavailable = !matches!(fs::symlink_metadata(dir), Err(e) if e.kind() == io::ErrorKind::NotFound);
        return paths;
    };
    for (i, entry) in entries.enumerate() {
        if i >= 20_000 { result.truncated = true; break; }
        let Ok(entry) = entry else { result.skipped += 1; continue; };
        let path = entry.path();
        if !path.extension().is_some_and(|v| v.eq_ignore_ascii_case("ipa")) { continue; }
        let id = key(&path);
        if index.hidden.contains(&id) { continue; }
        if paths.len() >= MAX_FILES && !paths.contains_key(&id) { result.truncated = true; continue; }
        if plain(&path, false).is_none() { result.skipped += 1; continue; }
        paths.insert(id, (path, true));
    }
    paths
}

impl Library {
    fn empty() -> Self {
        Self { items: Vec::new(), truncated: false, exports_unavailable: false, skipped: 0 }
    }
}

#[tauri::command]
pub(crate) async fn ipa_library_list(app: AppHandle, add: bool, forget: Option<String>) -> Result<Library, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = if add {
            app.dialog().file().add_filter("IPA", &["ipa"]).blocking_pick_files().unwrap_or_default()
        } else { Vec::new() };
        let _lock = LOCK.lock().map_err(|_| "Медиатека недоступна")?;
        let (file, mut index) = load(&app)?;
        let dir = crate::configured_exports_dir(&app)?;
        let mut result = Library::empty();
        let save = !selected.is_empty() || forget.is_some();
        for item in selected {
            let Ok(path) = item.into_path() else { result.skipped += 1; continue; };
            if plain(&path, false).is_none() { result.skipped += 1; continue; }
            index.hidden.remove(&key(&path));
            index.added.insert(path);
            if index.added.len() > MAX_FILES { return Err(format!("Можно добавить до {MAX_FILES} файлов")); }
        }
        let mut paths = sources(&dir, &index, &mut result);
        if let Some(id) = forget {
            let (path, exported) = paths.remove(&id).ok_or("Обновите список медиатеки")?;
            index.added.remove(&path);
            if exported { index.hidden.insert(id); }
        }
        if save {
            let bytes = serde_json::to_vec(&index).map_err(|e| e.to_string())?;
            if bytes.len() as u64 > MAX_INDEX { return Err("Индекс медиатеки заполнен".into()); }
            crate::settings_transfer::write_atomic(&file, &bytes)?;
        }
        let mut budget = 8 * 1024 * 1024;
        for (id, (path, exported)) in paths {
            let stat = plain(&path, false);
            let (info, icon) = stat.as_ref().and_then(|_| inspect(&path, &mut budget))
                .map_or((None, None), |(info, icon)| (Some(info), icon));
            result.items.push(Item {
                id, exported, info, icon,
                filename: path.file_name().unwrap_or_default().to_string_lossy().into_owned(),
                bytes: stat.as_ref().map(fs::Metadata::len),
                revision: stat.as_ref().map(revision).unwrap_or_default(),
            });
        }
        Ok(result)
    }).await.map_err(|_| "Не удалось прочитать медиатеку".to_string())?
}

#[tauri::command]
pub(crate) async fn ipa_library_install_path(app: AppHandle, id: String, expected: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = LOCK.lock().map_err(|_| "Медиатека недоступна")?;
        let (_, index) = load(&app)?;
        let dir = crate::configured_exports_dir(&app)?;
        let (path, _) = sources(&dir, &index, &mut Library::empty()).remove(&id).ok_or("Обновите медиатеку")?;
        let stat = plain(&path, false).ok_or("Файл недоступен. Обновите медиатеку")?;
        if revision(&stat) != expected || inspect(&path, &mut 0).is_none() {
            return Err("Файл изменился или повреждён. Обновите медиатеку".into());
        }
        Ok(path.to_string_lossy().into_owned())
    }).await.map_err(|_| "Не удалось проверить IPA".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn fixture(entries: &[(&str, &[u8])]) -> PathBuf {
        let base = std::env::temp_dir();
        #[cfg(not(windows))]
        let base = base.canonicalize().unwrap();
        let dir = base.join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let path = dir.join("Reader.IPA");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        for &(name, bytes) in entries {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    const MAIN: &str = "Payload/Reader.app/Info.plist";
    const INFO: &[u8] = br#"<?xml version="1.0"?><plist version="1.0"><dict>
        <key>CFBundleIdentifier</key><string>com.example.reader</string>
        <key>CFBundleShortVersionString</key><string>3.1</string>
        <key>MinimumOSVersion</key><string>16.2</string>
        <key>UIDeviceFamily</key><array><integer>1</integer></array>
        </dict></plist>"#;

    #[test]
    fn reads_only_main_app_and_limits_icons() {
        let path = fixture(&[(MAIN, INFO), ("Payload/Reader.app/PlugIns/A.appex/Info.plist", b"bad"),
            ("Payload/Reader.app/AppIcon.png", b"<svg/>")]);
        let (info, icon) = inspect(&path, &mut 4096).unwrap();
        assert_eq!(info.version.as_deref(), Some("3.1"));
        assert_eq!(info.minimum.as_deref(), Some("16.2"));
        assert_eq!(info.families, Some(vec![1]));
        assert!(icon.is_none());
        assert!(png(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\xff\xff\xff\xff\0\0\0\x20").is_none());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn rejects_ambiguous_malformed_and_oversized_info() {
        for path in [fixture(&[(MAIN, INFO), ("Payload/B.app/Info.plist", INFO)]),
            fixture(&[(MAIN, b"broken")]), fixture(&[(MAIN, &vec![0; MAX_INFO as usize + 1])])] {
            assert!(inspect(&path, &mut 0).is_none());
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
        assert!(!local(Path::new("../example.ipa")));
    }

    #[test]
    fn hiding_an_export_survives_reload_without_deleting_it() {
        let path = fixture(&[(MAIN, INFO)]);
        let dir = path.parent().unwrap();
        fs::write(dir.join("ignore.zip"), INFO).unwrap();
        let mut index = Index::default();
        index.added.insert(path.clone());
        let paths = sources(dir, &index, &mut Library::empty());
        assert_eq!(paths.len(), 1);
        assert!(paths[&key(&path)].1);
        index.added.remove(&path);
        index.hidden.insert(key(&path));
        let saved = serde_json::from_slice(&serde_json::to_vec(&index).unwrap()).unwrap();
        assert!(sources(dir, &saved, &mut Library::empty()).is_empty());
        assert!(path.is_file());
        fs::remove_dir_all(dir).unwrap();
    }
}
