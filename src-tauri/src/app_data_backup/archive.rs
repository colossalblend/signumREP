//! Файлы данных приложения: `.signumapp` (свой формат) и `.imazingapp` (импорт).
//!
//! `.signumapp` — ZIP пакета (см. `package`): `manifest.json`, `files/xx/<id>`,
//! по желанию `app.ipa` и `icon.png`. С паролем ZIP целиком шифруется потоком
//! `transfer_crypto` (Argon2id + AES-256-GCM, magic `SIGNAPP\x01`), тот же
//! подход, что у `.signum`.
//!
//! `.imazingapp` — формат iMazing не документирован. Раскладка взята из
//! реальных файлов (iMazing 3, ZIP без сжатия):
//!
//! ```text
//! iTunesMetadata.plist                       softwareVersionBundleId, bundleShortVersionString,
//!                                            bundleVersion, itemId, itemName, softwareVersionExternalIdentifier
//! .lock                                      зашифрованный блоб (вероятно, связка ключей) — не переносим
//! Payload/<Имя>.app/Info.plist               зашифрован, самого приложения нет — игнорируем
//! Container/Documents/…, Container/Library/… → AppDomain-<bundle>
//! Container/AppGroups/<group>/…              → AppDomainGroup-<group>
//! Container/AppPlugins/<plugin>/…            → AppDomainPlugin-<plugin>
//! ```
//!
//! Каталоги в архиве записаны явно и иногда дважды — дубли схлопываются.

use serde::Serialize;
use std::fs;
use std::io::{BufReader, BufWriter, Read, Seek, Write};
use std::path::{Path, PathBuf};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

use super::package::{
    self, blob_rel_path, clean_rel_path, file_id, is_app_domain, is_skipped_path, EntryKind,
    PackageManifest, PackageWriter, ICON_FILE, IPA_FILE, MANIFEST_FILE,
};
use crate::transfer_crypto::{self, HeaderError, KdfParams, OpenStreamError};

pub const SIGNUMAPP_MAGIC: &[u8] = b"SIGNAPP\x01";
pub const SIGNUMAPP_CRYPT_VERSION: u8 = 1;
pub const MIN_PASSWORD_CHARS: usize = 8;
pub const WRONG_FILE_PASSWORD: &str = "Неверный пароль или файл повреждён.";
pub const IMAZING_UNKNOWN: &str =
    "Этот файл iMazing в неизвестном формате или зашифрован — пришлите его в поддержку, чтобы мы добавили его поддержку.";
pub const KEYCHAIN_NOTE: &str =
    "Связка ключей (сохранённые логины и токены) из файла iMazing не переносится: она зашифрована. \
     После восстановления в приложение, возможно, придётся войти заново.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Signumapp,
    Imazing,
}

/// Что лежит в выбранном файле — до импорта, для окна подтверждения.
#[derive(Debug, Clone, Serialize)]
pub struct FileSummary {
    pub kind: FileKind,
    /// Файл Signum зашифрован: сводку покажем после ввода пароля.
    pub encrypted: bool,
    pub bundle_id: Option<String>,
    pub app_name: Option<String>,
    pub app_version: Option<String>,
    pub app_store_id: Option<String>,
    pub external_version_id: Option<String>,
    pub created_at: Option<u64>,
    pub device_model: Option<String>,
    pub ios_version: Option<String>,
    pub total_bytes: u64,
    pub file_count: u64,
    pub domains: Vec<String>,
    pub includes_ipa: bool,
    pub keychain_included: bool,
    pub notes: Vec<String>,
}

fn sniff(path: &Path) -> Result<Vec<u8>, String> {
    let mut head = vec![0u8; 16];
    let mut f = fs::File::open(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    let n = f.read(&mut head).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    head.truncate(n);
    Ok(head)
}

pub fn is_encrypted_signumapp(path: &Path) -> Result<bool, String> {
    Ok(sniff(path)?.starts_with(SIGNUMAPP_MAGIC))
}

fn kind_by_extension(path: &Path) -> Option<FileKind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "signumapp" => Some(FileKind::Signumapp),
        "imazingapp" => Some(FileKind::Imazing),
        _ => None,
    }
}

fn open_zip(path: &Path) -> Result<ZipArchive<BufReader<fs::File>>, String> {
    let f = fs::File::open(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    ZipArchive::new(BufReader::new(f)).map_err(|_| "Файл повреждён или это не архив данных приложения.".to_string())
}

fn zip_has(zip: &mut ZipArchive<impl Read + Seek>, name: &str) -> bool {
    zip.index_for_name(name).is_some()
}

/// Определить формат и прочитать сводку. Зашифрованный `.signumapp` без
/// пароля — только `encrypted: true`.
pub fn inspect(path: &Path, password: Option<&str>, work_dir: &Path) -> Result<FileSummary, String> {
    let head = sniff(path)?;
    if head.starts_with(SIGNUMAPP_MAGIC) {
        let Some(password) = password.filter(|p| !p.is_empty()) else {
            return Ok(FileSummary {
                kind: FileKind::Signumapp,
                encrypted: true,
                bundle_id: None,
                app_name: None,
                app_version: None,
                app_store_id: None,
                external_version_id: None,
                created_at: None,
                device_model: None,
                ios_version: None,
                total_bytes: 0,
                file_count: 0,
                domains: vec![],
                includes_ipa: false,
                keychain_included: false,
                notes: vec![],
            });
        };
        let plain = decrypt_to_temp(path, password, work_dir)?;
        let result = inspect_zip(&plain, FileKind::Signumapp).map(|mut s| {
            s.encrypted = true;
            s
        });
        fs::remove_file(&plain).ok();
        return result;
    }
    if !head.starts_with(b"PK") {
        return Err(match kind_by_extension(path) {
            Some(FileKind::Imazing) => IMAZING_UNKNOWN.into(),
            _ => "Это не файл данных приложения (.signumapp или .imazingapp).".into(),
        });
    }
    let mut zip = open_zip(path)?;
    let kind = if zip_has(&mut zip, MANIFEST_FILE) {
        FileKind::Signumapp
    } else if zip_has(&mut zip, "iTunesMetadata.plist") {
        FileKind::Imazing
    } else if kind_by_extension(path) == Some(FileKind::Imazing) {
        return Err(IMAZING_UNKNOWN.into());
    } else {
        return Err("Это не файл данных приложения (.signumapp или .imazingapp).".into());
    };
    drop(zip);
    inspect_zip(path, kind)
}

fn inspect_zip(path: &Path, kind: FileKind) -> Result<FileSummary, String> {
    let mut zip = open_zip(path)?;
    match kind {
        FileKind::Signumapp => {
            let manifest = read_signumapp_manifest(&mut zip)?;
            Ok(summary_from_manifest(&manifest, false))
        }
        FileKind::Imazing => {
            let scan = scan_imazing(&mut zip)?;
            Ok(FileSummary {
                kind,
                encrypted: false,
                bundle_id: Some(scan.meta.bundle_id.clone()),
                app_name: scan.meta.name.clone(),
                app_version: scan.meta.version.clone(),
                app_store_id: scan.meta.item_id.clone(),
                external_version_id: scan.meta.external_version_id.clone(),
                created_at: None,
                device_model: None,
                ios_version: None,
                total_bytes: scan.total_bytes,
                file_count: scan.file_count,
                domains: scan.domains.clone(),
                includes_ipa: false,
                keychain_included: false,
                notes: scan.notes.clone(),
            })
        }
    }
}

pub fn summary_from_manifest(m: &PackageManifest, encrypted: bool) -> FileSummary {
    FileSummary {
        kind: FileKind::Signumapp,
        encrypted,
        bundle_id: Some(m.bundle_id.clone()),
        app_name: m.app_name.clone(),
        app_version: m.app_version.clone(),
        app_store_id: m.app_store_id.clone(),
        external_version_id: m.external_version_id.clone(),
        created_at: Some(m.created_at),
        device_model: m.device_model.clone(),
        ios_version: m.ios_version.clone(),
        total_bytes: m.total_bytes,
        file_count: m.file_count,
        domains: m.domains.clone(),
        includes_ipa: m.includes_ipa,
        keychain_included: m.keychain_included,
        notes: m.notes.clone(),
    }
}

fn read_signumapp_manifest(zip: &mut ZipArchive<impl Read + Seek>) -> Result<PackageManifest, String> {
    let mut entry = zip
        .by_name(MANIFEST_FILE)
        .map_err(|_| "В файле нет описания данных — он повреждён.".to_string())?;
    let mut raw = Vec::new();
    entry
        .by_ref()
        .take(64 * 1024 * 1024)
        .read_to_end(&mut raw)
        .map_err(|_| "Файл повреждён.".to_string())?;
    let manifest: PackageManifest =
        serde_json::from_slice(&raw).map_err(|_| "Описание данных в файле не читается — файл повреждён.".to_string())?;
    package::validate_manifest(&manifest)?;
    Ok(manifest)
}

fn decrypt_to_temp(path: &Path, password: &str, work_dir: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(work_dir).map_err(|e| e.to_string())?;
    let tmp = work_dir.join(format!("import-{}.zip", uuid::Uuid::new_v4()));
    let mut input = BufReader::new(fs::File::open(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?);
    let mut out = BufWriter::new(fs::File::create(&tmp).map_err(|e| format!("Не удалось создать временный файл: {e}"))?);
    let result = transfer_crypto::open_stream(&mut input, &mut out, password, SIGNUMAPP_MAGIC, SIGNUMAPP_CRYPT_VERSION);
    drop(out);
    if let Err(e) = result {
        fs::remove_file(&tmp).ok();
        return Err(match e {
            OpenStreamError::Header(HeaderError::NewerVersion) => {
                "Файл создан более новой версией Signum. Обновите приложение.".into()
            }
            OpenStreamError::Header(HeaderError::Foreign) => "Это не зашифрованный файл Signum.".into(),
            OpenStreamError::Header(HeaderError::UnknownAlgorithm) => {
                "Файл зашифрован неизвестным способом.".into()
            }
            OpenStreamError::Io(e) => format!("Не удалось расшифровать файл: {e}"),
            _ => WRONG_FILE_PASSWORD.into(),
        });
    }
    Ok(tmp)
}

// ---------------------------------------------------------------------------
// Экспорт .signumapp
// ---------------------------------------------------------------------------

/// Упаковать пакет в `.signumapp`. `ipa`/`icon` — по желанию. С паролем ZIP
/// шифруется целиком. Файл пишется во временный рядом и переименовывается.
pub fn export_signumapp(
    package_dir: &Path,
    dest: &Path,
    password: Option<&str>,
    ipa: Option<&Path>,
    kdf: KdfParams,
) -> Result<(), String> {
    let mut manifest = package::load_manifest(package_dir)?;
    package::verify_blobs(package_dir, &manifest)?;
    if let Some(p) = password {
        if p.chars().count() < MIN_PASSWORD_CHARS {
            return Err(format!("Пароль должен быть не короче {MIN_PASSWORD_CHARS} символов."));
        }
    }
    // UDID телефона в переносимый файл не кладём.
    manifest.source_udid = None;
    let icon = package_dir.join(ICON_FILE);
    let ipa = ipa.map(Path::to_path_buf).or_else(|| {
        let local = package_dir.join(IPA_FILE);
        local.is_file().then_some(local)
    });
    manifest.includes_ipa = ipa.as_ref().is_some_and(|p| p.is_file());
    manifest.includes_icon = icon.is_file();

    let parent = dest.parent().ok_or("Некорректная папка для сохранения.")?;
    fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать папку: {e}"))?;
    let zip_tmp = parent.join(format!(".{}.zip.part", uuid::Uuid::new_v4()));
    let write_zip = || -> Result<(), String> {
        let f = fs::File::create(&zip_tmp).map_err(|e| format!("Не удалось создать файл: {e}"))?;
        let mut zip = ZipWriter::new(BufWriter::new(f));
        let stored = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .large_file(true);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let err = |e: zip::result::ZipError| format!("Не удалось записать архив: {e}");
        zip.start_file(MANIFEST_FILE, deflated).map_err(err)?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        for e in manifest.entries.iter().filter(|e| e.kind == EntryKind::File) {
            let id = file_id(&e.domain, &e.path);
            let rel = format!("files/{}/{}", &id[..2], id);
            // Данные приложений часто уже сжаты (картинки, базы) — Deflate
            // только для небольших файлов, чтобы не тратить время зря.
            let opts = if e.size <= 4 * 1024 * 1024 { deflated.large_file(false) } else { stored };
            zip.start_file(&rel, opts).map_err(err)?;
            let mut src = fs::File::open(package_dir.join(blob_rel_path(&id)))
                .map_err(|err| format!("Копия неполная: {} ({err})", e.path))?;
            std::io::copy(&mut src, &mut zip).map_err(|e| format!("Не удалось записать архив: {e}"))?;
        }
        if let Some(ipa) = ipa.as_ref().filter(|p| p.is_file()) {
            zip.start_file(IPA_FILE, stored).map_err(err)?;
            let mut src = fs::File::open(ipa).map_err(|e| format!("Не удалось прочитать IPA: {e}"))?;
            std::io::copy(&mut src, &mut zip).map_err(|e| format!("Не удалось записать архив: {e}"))?;
        }
        if icon.is_file() {
            zip.start_file(ICON_FILE, stored).map_err(err)?;
            zip.write_all(&fs::read(&icon).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        }
        let mut inner = zip.finish().map_err(err)?;
        inner.flush().map_err(|e| e.to_string())?;
        Ok(())
    };
    if let Err(e) = write_zip() {
        fs::remove_file(&zip_tmp).ok();
        return Err(e);
    }
    let final_tmp = parent.join(format!(".{}.signumapp.part", uuid::Uuid::new_v4()));
    let result = match password {
        Some(password) => (|| {
            let mut input = BufReader::new(fs::File::open(&zip_tmp).map_err(|e| e.to_string())?);
            let mut out = BufWriter::new(fs::File::create(&final_tmp).map_err(|e| e.to_string())?);
            transfer_crypto::seal_stream(&mut input, &mut out, password, kdf, SIGNUMAPP_MAGIC, SIGNUMAPP_CRYPT_VERSION)?;
            out.flush().map_err(|e| e.to_string())?;
            Ok::<(), String>(())
        })(),
        None => fs::rename(&zip_tmp, &final_tmp).map_err(|e| e.to_string()),
    };
    fs::remove_file(&zip_tmp).ok();
    if let Err(e) = result {
        fs::remove_file(&final_tmp).ok();
        return Err(e);
    }
    if dest.exists() {
        fs::remove_file(dest).map_err(|e| format!("Не удалось заменить файл: {e}"))?;
    }
    fs::rename(&final_tmp, dest).map_err(|e| format!("Не удалось сохранить файл: {e}"))
}

// ---------------------------------------------------------------------------
// Импорт
// ---------------------------------------------------------------------------

/// Распаковать `.signumapp` (зашифрованный — с паролем) в папку пакета.
pub fn import_signumapp(path: &Path, password: Option<&str>, dest_dir: &Path, work_dir: &Path) -> Result<PackageManifest, String> {
    let encrypted = is_encrypted_signumapp(path)?;
    let plain = if encrypted {
        let password = password.filter(|p| !p.is_empty()).ok_or("Файл защищён паролем — введите пароль.")?;
        Some(decrypt_to_temp(path, password, work_dir)?)
    } else {
        None
    };
    let zip_path = plain.as_deref().unwrap_or(path);
    let result = (|| {
        let mut zip = open_zip(zip_path)?;
        let mut manifest = read_signumapp_manifest(&mut zip)?;
        fs::create_dir_all(dest_dir.join("files")).map_err(|e| e.to_string())?;
        for e in manifest.entries.iter().filter(|e| e.kind == EntryKind::File) {
            let id = file_id(&e.domain, &e.path);
            let name = format!("files/{}/{}", &id[..2], id);
            let mut entry = zip
                .by_name(&name)
                .map_err(|_| format!("Файл неполный: нет данных {} ({})", e.path, e.domain))?;
            let target = dest_dir.join(blob_rel_path(&id));
            fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
            let mut out = fs::File::create(&target).map_err(|e| format!("Не удалось записать данные: {e}"))?;
            let copied = std::io::copy(&mut entry.by_ref().take(e.size + 1), &mut out)
                .map_err(|_| "Файл повреждён.".to_string())?;
            if copied != e.size {
                return Err(format!("Файл повреждён: не сходится размер {}", e.path));
            }
        }
        for extra in [IPA_FILE, ICON_FILE] {
            if let Ok(mut entry) = zip.by_name(extra) {
                let mut out = fs::File::create(dest_dir.join(extra)).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|_| "Файл повреждён.".to_string())?;
            }
        }
        manifest.includes_ipa = dest_dir.join(IPA_FILE).is_file();
        manifest.includes_icon = dest_dir.join(ICON_FILE).is_file();
        manifest.source = "signumapp".into();
        package::save_manifest(dest_dir, &manifest)?;
        Ok(manifest)
    })();
    if let Some(p) = plain {
        fs::remove_file(p).ok();
    }
    result
}

#[derive(Debug, Clone, Default)]
pub struct ImazingMeta {
    pub bundle_id: String,
    pub name: Option<String>,
    pub version: Option<String>,
    pub build: Option<String>,
    pub item_id: Option<String>,
    pub external_version_id: Option<String>,
}

fn plist_text(dict: &plist::Dictionary, key: &str) -> Option<String> {
    match dict.get(key)? {
        plist::Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        plist::Value::Integer(i) => i.as_unsigned().map(|v| v.to_string()).or_else(|| i.as_signed().map(|v| v.to_string())),
        _ => None,
    }
}

pub fn parse_itunes_metadata(raw: &[u8]) -> Result<ImazingMeta, String> {
    let value = plist::Value::from_reader(std::io::Cursor::new(raw)).map_err(|_| IMAZING_UNKNOWN.to_string())?;
    let dict = value.as_dictionary().ok_or(IMAZING_UNKNOWN)?;
    let bundle_id = plist_text(dict, "softwareVersionBundleId")
        .filter(|id| package::valid_bundle_id(id))
        .ok_or(IMAZING_UNKNOWN)?;
    Ok(ImazingMeta {
        bundle_id,
        name: plist_text(dict, "itemName").or_else(|| plist_text(dict, "bundleDisplayName")),
        version: plist_text(dict, "bundleShortVersionString"),
        build: plist_text(dict, "bundleVersion"),
        item_id: plist_text(dict, "itemId").filter(|v| v.chars().all(|c| c.is_ascii_digit())),
        external_version_id: plist_text(dict, "softwareVersionExternalIdentifier")
            .filter(|v| v.chars().all(|c| c.is_ascii_digit())),
    })
}

/// Куда ведёт запись архива iMazing: (домен, путь) или `None` — пропустить.
pub fn map_imazing_entry(bundle_id: &str, name: &str) -> Option<(String, String)> {
    let rest = name.strip_prefix("Container/")?;
    let (domain, path) = if let Some(group) = rest.strip_prefix("AppGroups/") {
        let (id, path) = group.split_once('/').unwrap_or((group, ""));
        (format!("AppDomainGroup-{id}"), path)
    } else if let Some(plugin) = rest.strip_prefix("AppPlugins/") {
        let (id, path) = plugin.split_once('/').unwrap_or((plugin, ""));
        (format!("AppDomainPlugin-{id}"), path)
    } else {
        (format!("AppDomain-{bundle_id}"), rest)
    };
    if !is_app_domain(&domain) {
        return None;
    }
    let path = clean_rel_path(path)?;
    if is_skipped_path(&path) {
        return None;
    }
    Some((domain, path))
}

struct ImazingScan {
    meta: ImazingMeta,
    domains: Vec<String>,
    total_bytes: u64,
    file_count: u64,
    notes: Vec<String>,
}

fn scan_imazing(zip: &mut ZipArchive<impl Read + Seek>) -> Result<ImazingScan, String> {
    let meta = {
        let mut entry = zip.by_name("iTunesMetadata.plist").map_err(|_| IMAZING_UNKNOWN.to_string())?;
        if entry.encrypted() {
            return Err(IMAZING_UNKNOWN.into());
        }
        let mut raw = Vec::new();
        entry
            .by_ref()
            .take(16 * 1024 * 1024)
            .read_to_end(&mut raw)
            .map_err(|_| IMAZING_UNKNOWN.to_string())?;
        parse_itunes_metadata(&raw)?
    };
    let mut domains = std::collections::BTreeSet::new();
    let mut total = 0u64;
    let mut files = std::collections::BTreeSet::new();
    let mut has_container = false;
    let mut has_lock = false;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|_| IMAZING_UNKNOWN.to_string())?;
        let name = entry.name().map_err(|_| IMAZING_UNKNOWN.to_string())?.to_string();
        if name == ".lock" {
            has_lock = true;
            continue;
        }
        if name.starts_with("Container/") {
            has_container = true;
        }
        if entry.encrypted() {
            return Err(IMAZING_UNKNOWN.into());
        }
        let Some((domain, path)) = map_imazing_entry(&meta.bundle_id, &name) else {
            continue;
        };
        domains.insert(domain.clone());
        if !entry.is_dir() && files.insert((domain, path)) {
            total += entry.size();
        }
    }
    if !has_container {
        return Err(IMAZING_UNKNOWN.into());
    }
    let mut notes = Vec::new();
    if has_lock {
        notes.push(KEYCHAIN_NOTE.to_string());
    }
    Ok(ImazingScan {
        meta,
        domains: domains.into_iter().collect(),
        total_bytes: total,
        file_count: files.len() as u64,
        notes,
    })
}

fn zip_mtime(dt: Option<zip::DateTime>) -> i64 {
    let Some(dt) = dt else { return 0 };
    // Дни от 1970-01-01 по григорианскому календарю (время в ZIP — местное,
    // для отметки изменения файла точности хватает).
    let (y, m, d) = (dt.year() as i64, dt.month() as i64, dt.day() as i64);
    if !(1..=12).contains(&m) || d < 1 {
        return 0;
    }
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = y_adj.div_euclid(400);
    let yoe = y_adj - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    days * 86_400 + dt.hour() as i64 * 3600 + dt.minute() as i64 * 60 + dt.second() as i64
}

/// Перевести `.imazingapp` в пакет Signum.
pub fn import_imazing(path: &Path, dest_dir: &Path, base: PackageManifest) -> Result<PackageManifest, String> {
    let mut zip = open_zip(path)?;
    let scan = scan_imazing(&mut zip)?;
    let mut manifest = base;
    manifest.bundle_id = scan.meta.bundle_id.clone();
    manifest.app_name = scan.meta.name.clone();
    manifest.app_version = scan.meta.version.clone();
    manifest.app_build = scan.meta.build.clone();
    manifest.app_store_id = scan.meta.item_id.clone();
    manifest.external_version_id = scan.meta.external_version_id.clone();
    manifest.source = "imazing".into();
    manifest.keychain_included = false;
    manifest.notes = scan.notes.clone();
    manifest.domains = scan.domains.clone();
    let mut writer = PackageWriter::create(dest_dir, manifest)?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|_| IMAZING_UNKNOWN.to_string())?;
        let name = entry.name().map_err(|_| IMAZING_UNKNOWN.to_string())?.to_string();
        let Some((domain, path)) = map_imazing_entry(&scan.meta.bundle_id, &name) else {
            continue;
        };
        let mtime = zip_mtime(entry.last_modified());
        if entry.is_dir() || name.ends_with('/') {
            writer.add_dir(&domain, &path, mtime);
        } else {
            if path.is_empty() {
                continue;
            }
            let declared = entry.size();
            let written = writer.add_file(&domain, &path, &mut entry.by_ref().take(declared + 1), mtime, None)?;
            if written != declared {
                return Err("Файл iMazing повреждён: не сходится размер данных.".into());
            }
        }
    }
    writer.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::package::tests::{manifest, temp_dir};

    fn light() -> KdfParams {
        KdfParams { m_cost_kib: 256, t_cost: 1, p_cost: 1 }
    }

    fn itunes_metadata() -> Vec<u8> {
        let mut d = plist::Dictionary::new();
        d.insert("softwareVersionBundleId".into(), "com.example.quiz".into());
        d.insert("bundleShortVersionString".into(), "2.4.1".into());
        d.insert("bundleVersion".into(), "241".into());
        d.insert("itemId".into(), plist::Value::Integer(1234567890u64.into()));
        d.insert("itemName".into(), "Example Quiz".into());
        d.insert("softwareVersionExternalIdentifier".into(), plist::Value::Integer(855512345u64.into()));
        let mut out = Vec::new();
        plist::to_writer_xml(&mut out, &plist::Value::Dictionary(d)).unwrap();
        out
    }

    /// Синтетический `.imazingapp` по раскладке реальных файлов iMazing:
    /// ZIP без сжатия, явные (и задвоенные) каталоги, .lock, Payload без бинаря.
    fn synthetic_imazing(dir: &Path) -> PathBuf {
        let path = dir.join("Example.imazingapp");
        let mut zip = ZipWriter::new(fs::File::create(&path).unwrap());
        let o = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file(".lock", o).unwrap();
        zip.write_all(&[0x5Au8; 64]).unwrap();
        zip.start_file("iTunesMetadata.plist", o).unwrap();
        zip.write_all(&itunes_metadata()).unwrap();
        zip.add_directory("Payload/", o).unwrap();
        zip.add_directory("Payload/Example.app/", o).unwrap();
        zip.start_file("Payload/Example.app/Info.plist", o).unwrap();
        zip.write_all(&[0x11u8; 32]).unwrap();
        zip.add_directory("Container/", o).unwrap();
        zip.add_directory("Container/Documents/", o).unwrap();
        // Второй такой же каталог (как в реальных файлах): ZipWriter дублей не
        // пишет, поэтому имя той же длины потом исправляется в байтах.
        zip.add_directory("Container/Documentz/", o).unwrap();
        zip.start_file("Container/Documents/save.json", o).unwrap();
        zip.write_all(b"{\"level\":7}").unwrap();
        zip.add_directory("Container/Library/", o).unwrap();
        zip.add_directory("Container/Library/Preferences/", o).unwrap();
        zip.start_file("Container/Library/Preferences/com.example.quiz.plist", o).unwrap();
        zip.write_all(b"prefs").unwrap();
        zip.add_directory("Container/Library/Caches/", o).unwrap();
        zip.start_file("Container/Library/Caches/big.bin", o).unwrap();
        zip.write_all(&[0u8; 100]).unwrap();
        zip.add_directory("Container/AppGroups/", o).unwrap();
        zip.add_directory("Container/AppGroups/group.com.example.shared/", o).unwrap();
        zip.add_directory("Container/AppGroups/group.com.example.shared/Library/", o).unwrap();
        zip.start_file("Container/AppGroups/group.com.example.shared/Library/shared.sqlite", o).unwrap();
        zip.write_all(b"group-db").unwrap();
        zip.add_directory("Container/AppPlugins/", o).unwrap();
        zip.add_directory("Container/AppPlugins/com.example.quiz.widget/", o).unwrap();
        zip.add_directory("Container/AppPlugins/com.example.quiz.widget/Documents/", o).unwrap();
        zip.start_file("Container/AppPlugins/com.example.quiz.widget/Documents/w.txt", o).unwrap();
        zip.write_all(b"widget").unwrap();
        zip.finish().unwrap();
        let raw = fs::read(&path).unwrap();
        let needle = b"Container/Documentz/";
        let mut fixed = raw.clone();
        let mut i = 0;
        while i + needle.len() <= fixed.len() {
            if &fixed[i..i + needle.len()] == needle {
                fixed[i + needle.len() - 2] = b's';
            }
            i += 1;
        }
        fs::write(&path, fixed).unwrap();
        path
    }

    /// Проверка на настоящих файлах iMazing — только структура, без вывода
    /// содержимого. Запуск: SIGNUM_IMAZING_SAMPLES=<папка> cargo test -- --ignored real_imazing
    #[test]
    #[ignore]
    fn real_imazing_samples_parse() {
        let Ok(dir) = std::env::var("SIGNUM_IMAZING_SAMPLES") else { return };
        let work = temp_dir("imazing-real");
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("imazingapp") {
                continue;
            }
            let s = inspect(&path, None, &work).unwrap();
            assert_eq!(s.kind, FileKind::Imazing);
            let pkg = work.join(uuid::Uuid::new_v4().to_string());
            let m = import_imazing(&path, &pkg, crate::app_data_backup::package::tests::manifest("com.placeholder.x")).unwrap();
            package::verify_blobs(&pkg, &m).unwrap();
            assert_eq!(m.file_count, s.file_count);
            println!(
                "ok: доменов {}, файлов {}, байт {}, заметок {}, версия есть: {}, itemId есть: {}",
                m.domains.len(), m.file_count, m.total_bytes, m.notes.len(),
                m.app_version.is_some(), m.app_store_id.is_some()
            );
        }
        fs::remove_dir_all(work).ok();
    }

    #[test]
    fn imazing_entry_mapping() {
        let b = "com.example.quiz";
        assert_eq!(
            map_imazing_entry(b, "Container/Documents/a.txt"),
            Some(("AppDomain-com.example.quiz".into(), "Documents/a.txt".into()))
        );
        assert_eq!(
            map_imazing_entry(b, "Container/AppGroups/group.x.y/Library/z"),
            Some(("AppDomainGroup-group.x.y".into(), "Library/z".into()))
        );
        assert_eq!(
            map_imazing_entry(b, "Container/AppPlugins/com.example.quiz.ext/Documents/"),
            Some(("AppDomainPlugin-com.example.quiz.ext".into(), "Documents".into()))
        );
        assert_eq!(map_imazing_entry(b, "Container/Library/Caches/x"), None);
        assert_eq!(map_imazing_entry(b, "Payload/X.app/Info.plist"), None);
        assert_eq!(map_imazing_entry(b, ".lock"), None);
        assert_eq!(map_imazing_entry(b, "Container/Documents/../../evil"), None);
        assert_eq!(map_imazing_entry(b, "Container/AppGroups/../x"), None);
    }

    #[test]
    fn imazing_inspect_and_import() {
        let dir = temp_dir("imazing");
        let file = synthetic_imazing(&dir);
        let summary = inspect(&file, None, &dir).unwrap();
        assert_eq!(summary.kind, FileKind::Imazing);
        assert_eq!(summary.bundle_id.as_deref(), Some("com.example.quiz"));
        assert_eq!(summary.app_version.as_deref(), Some("2.4.1"));
        assert_eq!(summary.app_store_id.as_deref(), Some("1234567890"));
        assert_eq!(summary.external_version_id.as_deref(), Some("855512345"));
        assert_eq!(
            summary.domains,
            vec![
                "AppDomain-com.example.quiz",
                "AppDomainGroup-group.com.example.shared",
                "AppDomainPlugin-com.example.quiz.widget",
            ]
        );
        assert_eq!(summary.file_count, 4);
        assert!(!summary.includes_ipa);
        assert_eq!(summary.notes, vec![KEYCHAIN_NOTE.to_string()]);

        let pkg = dir.join("pkg");
        let m = import_imazing(&file, &pkg, manifest("com.placeholder.x")).unwrap();
        assert_eq!(m.bundle_id, "com.example.quiz");
        assert_eq!(m.source, "imazing");
        assert_eq!(m.file_count, 4);
        package::verify_blobs(&pkg, &m).unwrap();
        let id = file_id("AppDomain-com.example.quiz", "Documents/save.json");
        assert_eq!(fs::read(pkg.join(blob_rel_path(&id))).unwrap(), b"{\"level\":7}");
        // Задвоенный каталог — одна запись.
        assert_eq!(
            m.entries.iter().filter(|e| e.domain == "AppDomain-com.example.quiz" && e.path == "Documents").count(),
            1
        );
        // Кэши пропущены.
        assert!(!m.entries.iter().any(|e| e.path.contains("Caches")));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn imazing_unknown_layouts_rejected() {
        let dir = temp_dir("imazing-bad");
        // Не ZIP (например, зашифрованный файл).
        let enc = dir.join("x.imazingapp");
        fs::write(&enc, [0xA7u8; 256]).unwrap();
        assert_eq!(inspect(&enc, None, &dir).unwrap_err(), IMAZING_UNKNOWN);
        // ZIP без метаданных.
        let empty = dir.join("y.imazingapp");
        let mut zip = ZipWriter::new(fs::File::create(&empty).unwrap());
        zip.start_file("something.bin", SimpleFileOptions::default()).unwrap();
        zip.write_all(b"x").unwrap();
        zip.finish().unwrap();
        assert_eq!(inspect(&empty, None, &dir).unwrap_err(), IMAZING_UNKNOWN);
        // Метаданные есть, контейнера нет.
        let nocont = dir.join("z.imazingapp");
        let mut zip = ZipWriter::new(fs::File::create(&nocont).unwrap());
        zip.start_file("iTunesMetadata.plist", SimpleFileOptions::default()).unwrap();
        zip.write_all(&itunes_metadata()).unwrap();
        zip.finish().unwrap();
        assert_eq!(inspect(&nocont, None, &dir).unwrap_err(), IMAZING_UNKNOWN);
        fs::remove_dir_all(dir).ok();
    }

    fn sample_package(dir: &Path) -> PathBuf {
        let pkg = dir.join("src");
        let mut m = manifest("com.foo.app");
        m.source_udid = Some("UDID-SECRET".into());
        m.app_version = Some("5.0".into());
        let mut w = PackageWriter::create(&pkg, m).unwrap();
        w.add_file("AppDomain-com.foo.app", "Documents/notes.txt", &mut &b"my notes"[..], 1, None).unwrap();
        w.add_file("AppDomain-com.foo.app", "Library/big.bin", &mut &vec![9u8; 5 * 1024 * 1024][..], 1, Some(2))
            .unwrap();
        w.finish().unwrap();
        pkg
    }

    #[test]
    fn signumapp_round_trip_plain_and_encrypted() {
        let dir = temp_dir("signumapp");
        let pkg = sample_package(&dir);
        let ipa = dir.join("in.ipa");
        fs::write(&ipa, b"PK fake ipa").unwrap();

        let plain = dir.join("Foo 5.0.signumapp");
        export_signumapp(&pkg, &plain, None, Some(&ipa), light()).unwrap();
        let s = inspect(&plain, None, &dir).unwrap();
        assert_eq!(s.kind, FileKind::Signumapp);
        assert!(!s.encrypted);
        assert!(s.includes_ipa);
        assert_eq!(s.file_count, 2);
        let out = dir.join("imported-plain");
        let m = import_signumapp(&plain, None, &out, &dir).unwrap();
        assert_eq!(m.source_udid, None, "UDID не должен попадать в файл");
        package::verify_blobs(&out, &m).unwrap();
        assert_eq!(fs::read(out.join(IPA_FILE)).unwrap(), b"PK fake ipa");

        let enc = dir.join("Foo 5.0 enc.signumapp");
        export_signumapp(&pkg, &enc, Some("long-password"), None, light()).unwrap();
        assert!(is_encrypted_signumapp(&enc).unwrap());
        let s = inspect(&enc, None, &dir).unwrap();
        assert!(s.encrypted && s.bundle_id.is_none());
        assert_eq!(inspect(&enc, Some("wrong-password"), &dir).unwrap_err(), WRONG_FILE_PASSWORD);
        let s = inspect(&enc, Some("long-password"), &dir).unwrap();
        assert_eq!(s.bundle_id.as_deref(), Some("com.foo.app"));
        assert!(import_signumapp(&enc, None, &dir.join("x"), &dir).is_err());
        let out2 = dir.join("imported-enc");
        let m2 = import_signumapp(&enc, Some("long-password"), &out2, &dir).unwrap();
        package::verify_blobs(&out2, &m2).unwrap();
        let id = file_id("AppDomain-com.foo.app", "Documents/notes.txt");
        assert_eq!(fs::read(out2.join(blob_rel_path(&id))).unwrap(), b"my notes");
        // Временные файлы расшифровки убраны.
        assert!(!fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("import-")));
        // Короткий пароль не принимаем.
        assert!(export_signumapp(&pkg, &dir.join("s.signumapp"), Some("short"), None, light()).is_err());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn tampered_signumapp_rejected() {
        let dir = temp_dir("signumapp-bad");
        let pkg = sample_package(&dir);
        let file = dir.join("a.signumapp");
        export_signumapp(&pkg, &file, None, None, light()).unwrap();
        // Подменённый манифест с посторонним доменом.
        let evil = dir.join("evil.signumapp");
        let mut zip = ZipWriter::new(fs::File::create(&evil).unwrap());
        let mut m = manifest("com.foo.app");
        m.entries.push(package::PackageEntry {
            domain: "HomeDomain".into(),
            path: "Library/x".into(),
            kind: EntryKind::File,
            size: 1,
            mtime: 0,
            protection_class: None,
        });
        zip.start_file(MANIFEST_FILE, SimpleFileOptions::default()).unwrap();
        zip.write_all(&serde_json::to_vec(&m).unwrap()).unwrap();
        zip.finish().unwrap();
        assert!(inspect(&evil, None, &dir).unwrap_err().contains("посторонний домен"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn zip_time_conversion() {
        let dt = zip::DateTime::from_date_and_time(2024, 3, 1, 12, 30, 10).unwrap();
        assert_eq!(zip_mtime(Some(dt)), 1_709_296_210);
        assert_eq!(zip_mtime(None), 0);
    }
}
