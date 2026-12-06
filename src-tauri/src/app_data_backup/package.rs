//! Пакет данных приложения — общий формат для всех путей:
//!
//! * копия перед откатом версии и «Сохранить данные» (из резервной копии iPhone);
//! * файл `.signumapp` (тот же пакет в ZIP, по желанию зашифрованный);
//! * импорт `.imazingapp` (раскладка iMazing переводится в пакет).
//!
//! На диске пакет — папка:
//!
//! ```text
//! manifest.json                 PackageManifest (что за приложение, домены, список записей)
//! files/<id[0..2]>/<id>         содержимое файлов; id = SHA-1("<домен>-<путь>")
//! app.ipa                       по желанию: само приложение
//! icon.png                      по желанию: значок
//! ```
//!
//! Имена файлов внутри — хэши, как в резервной копии iPhone (mobilebackup2):
//! пути приложений могут содержать символы, запрещённые в Windows, а
//! восстановлению нужен ровно этот вид — файлы берутся без переименования.

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use super::mbfile;

pub const PACKAGE_FORMAT: &str = "signumapp";
pub const PACKAGE_FORMAT_VERSION: u32 = 1;
pub const MANIFEST_FILE: &str = "manifest.json";
pub const IPA_FILE: &str = "app.ipa";
pub const ICON_FILE: &str = "icon.png";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    File,
    Dir,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PackageEntry {
    pub domain: String,
    /// Путь внутри домена через `/`, без ведущего `/`. Пустой — корень домена.
    pub path: String,
    pub kind: EntryKind,
    #[serde(default)]
    pub size: u64,
    /// Unix-время изменения.
    #[serde(default)]
    pub mtime: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protection_class: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PackageManifest {
    pub format: String,
    pub format_version: u32,
    pub id: String,
    pub bundle_id: String,
    #[serde(default)]
    pub app_name: Option<String>,
    #[serde(default)]
    pub app_version: Option<String>,
    #[serde(default)]
    pub app_build: Option<String>,
    #[serde(default)]
    pub app_store_id: Option<String>,
    #[serde(default)]
    pub external_version_id: Option<String>,
    #[serde(default)]
    pub ios_version: Option<String>,
    #[serde(default)]
    pub device_model: Option<String>,
    #[serde(default)]
    pub device_name: Option<String>,
    /// UDID телефона-источника. Только в локальных копиях: в файл `.signumapp`
    /// не выгружается.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_udid: Option<String>,
    pub created_at: u64,
    /// "device" — снято с iPhone, "signumapp" — импорт файла Signum,
    /// "imazing" — импорт файла iMazing.
    pub source: String,
    /// "rollback" — перед откатом версии, "manual" — сохранено вручную.
    #[serde(default)]
    pub reason: Option<String>,
    pub domains: Vec<String>,
    /// Записи связки ключей (логины, токены) в пакете. Signum их не переносит:
    /// они не входят в домены приложения.
    #[serde(default)]
    pub keychain_included: bool,
    #[serde(default)]
    pub includes_ipa: bool,
    #[serde(default)]
    pub includes_icon: bool,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub file_count: u64,
    /// Предупреждения для человека (например, что ключи iMazing не переносятся).
    #[serde(default)]
    pub notes: Vec<String>,
    pub entries: Vec<PackageEntry>,
}

/// ID файла в резервной копии iPhone: SHA-1 от «домен-путь».
pub fn file_id(domain: &str, path: &str) -> String {
    let mut h = Sha1::new();
    h.update(domain.as_bytes());
    h.update(b"-");
    h.update(path.as_bytes());
    hex::encode(h.finalize())
}

pub fn blob_rel_path(id: &str) -> PathBuf {
    PathBuf::from("files").join(&id[..2]).join(id)
}

/// Путь внутри домена из чужого источника: только обычные компоненты через `/`.
pub fn clean_rel_path(path: &str) -> Option<String> {
    let trimmed = path.trim_matches('/');
    if trimmed.is_empty() {
        return Some(String::new());
    }
    let mut parts = Vec::new();
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains('\0') {
            return None;
        }
        parts.push(part);
    }
    Some(parts.join("/"))
}

/// Домен резервной копии: только известные префиксы приложений.
pub fn is_app_domain(domain: &str) -> bool {
    ["AppDomain-", "AppDomainGroup-", "AppDomainPlugin-"]
        .iter()
        .any(|p| domain.strip_prefix(p).is_some_and(|rest| valid_identifier(rest)))
}

fn valid_identifier(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 255
        && !id.starts_with('.')
        && !id.contains("..")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn valid_bundle_id(id: &str) -> bool {
    valid_identifier(id) && id.contains('.')
}

/// Какие домены копии относятся к приложению.
///
/// * `AppDomain-<bundle>` — контейнер самого приложения;
/// * `AppDomainPlugin-<bundle>.*` — расширения (виджеты, share и т. п.):
///   их идентификаторы всегда начинаются с идентификатора приложения;
/// * `AppDomainGroup-<group>` — общие контейнеры групп из entitlements
///   приложения (`groups`, их сообщает installation_proxy). Если список групп
///   неизвестен — группы вида `group.<bundle>*`.
pub fn select_domains<'a>(
    bundle_id: &str,
    available: impl IntoIterator<Item = &'a str>,
    groups: Option<&[String]>,
) -> Vec<String> {
    let app = format!("AppDomain-{bundle_id}");
    let plugin_prefix = format!("AppDomainPlugin-{bundle_id}.");
    let fallback_group = format!("AppDomainGroup-group.{bundle_id}");
    let wanted_groups: BTreeSet<String> = groups
        .unwrap_or(&[])
        .iter()
        .map(|g| format!("AppDomainGroup-{g}"))
        .collect();
    let mut out: Vec<String> = available
        .into_iter()
        .filter(|d| {
            *d == app
                || d.starts_with(&plugin_prefix)
                || wanted_groups.contains(*d)
                || (groups.is_none() && d.starts_with(&fallback_group))
        })
        .map(str::to_string)
        .collect();
    out.sort();
    out.dedup();
    out
}

/// Пропускать при импорте: iOS сама не кладёт кэши и tmp в резервную копию,
/// а восстановление их всё равно не вернёт.
pub fn is_skipped_path(path: &str) -> bool {
    path == "tmp"
        || path.starts_with("tmp/")
        || path == "Library/Caches"
        || path.starts_with("Library/Caches/")
}

/// Сборщик пакета в папке.
pub struct PackageWriter {
    pub dir: PathBuf,
    pub manifest: PackageManifest,
    seen: BTreeSet<(String, String)>,
}

impl PackageWriter {
    pub fn create(dir: &Path, manifest: PackageManifest) -> Result<Self, String> {
        fs::create_dir_all(dir.join("files"))
            .map_err(|e| format!("Не удалось создать папку копии: {e}"))?;
        Ok(Self {
            dir: dir.to_path_buf(),
            manifest,
            seen: BTreeSet::new(),
        })
    }

    pub fn add_dir(&mut self, domain: &str, path: &str, mtime: i64) {
        if !self.seen.insert((domain.to_string(), path.to_string())) {
            return;
        }
        self.manifest.entries.push(PackageEntry {
            domain: domain.into(),
            path: path.into(),
            kind: EntryKind::Dir,
            size: 0,
            mtime,
            protection_class: None,
        });
    }

    /// Записать файл. Повтор того же пути (в архивах iMazing бывают дубли)
    /// перезаписывает содержимое, запись в манифесте одна.
    pub fn add_file(
        &mut self,
        domain: &str,
        path: &str,
        reader: &mut dyn Read,
        mtime: i64,
        protection_class: Option<i64>,
    ) -> Result<u64, String> {
        let id = file_id(domain, path);
        let dest = self.dir.join(blob_rel_path(&id));
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать папку: {e}"))?;
        }
        let mut out = fs::File::create(&dest).map_err(|e| format!("Не удалось записать файл копии: {e}"))?;
        let size = std::io::copy(reader, &mut out).map_err(|e| format!("Не удалось записать файл копии: {e}"))?;
        out.flush().map_err(|e| e.to_string())?;
        let key = (domain.to_string(), path.to_string());
        if self.seen.insert(key) {
            self.manifest.entries.push(PackageEntry {
                domain: domain.into(),
                path: path.into(),
                kind: EntryKind::File,
                size,
                mtime,
                protection_class,
            });
        } else if let Some(entry) = self
            .manifest
            .entries
            .iter_mut()
            .find(|e| e.domain == domain && e.path == path)
        {
            entry.kind = EntryKind::File;
            entry.size = size;
            entry.mtime = mtime;
        }
        Ok(size)
    }

    /// Дописать каталоги-родители и корни доменов, посчитать итоги, сохранить manifest.json.
    pub fn finish(mut self) -> Result<PackageManifest, String> {
        let mut dirs: BTreeSet<(String, String)> = BTreeSet::new();
        for e in &self.manifest.entries {
            dirs.insert((e.domain.clone(), String::new()));
            let mut parent = e.path.as_str();
            while let Some(idx) = parent.rfind('/') {
                parent = &parent[..idx];
                dirs.insert((e.domain.clone(), parent.to_string()));
            }
        }
        for (domain, path) in dirs {
            self.add_dir(&domain, &path, 0);
        }
        let mut domains: BTreeSet<String> = self.manifest.domains.iter().cloned().collect();
        domains.extend(self.manifest.entries.iter().map(|e| e.domain.clone()));
        self.manifest.domains = domains.into_iter().collect();
        self.manifest
            .entries
            .sort_by(|a, b| (&a.domain, &a.path).cmp(&(&b.domain, &b.path)));
        let files = self.manifest.entries.iter().filter(|e| e.kind == EntryKind::File);
        self.manifest.file_count = files.clone().count() as u64;
        self.manifest.total_bytes = files.map(|e| e.size).sum();
        self.manifest.includes_ipa = self.dir.join(IPA_FILE).is_file();
        self.manifest.includes_icon = self.dir.join(ICON_FILE).is_file();
        save_manifest(&self.dir, &self.manifest)?;
        Ok(self.manifest)
    }
}

pub fn save_manifest(dir: &Path, manifest: &PackageManifest) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(manifest).map_err(|e| e.to_string())?;
    let tmp = dir.join("manifest.json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("Не удалось сохранить описание копии: {e}"))?;
    fs::rename(&tmp, dir.join(MANIFEST_FILE)).map_err(|e| format!("Не удалось сохранить описание копии: {e}"))
}

pub fn load_manifest(dir: &Path) -> Result<PackageManifest, String> {
    let raw = fs::read(dir.join(MANIFEST_FILE)).map_err(|e| format!("Копия повреждена: нет описания ({e})"))?;
    let manifest: PackageManifest =
        serde_json::from_slice(&raw).map_err(|e| format!("Копия повреждена: описание не читается ({e})"))?;
    validate_manifest(&manifest)?;
    Ok(manifest)
}

pub fn validate_manifest(manifest: &PackageManifest) -> Result<(), String> {
    if manifest.format != PACKAGE_FORMAT {
        return Err("Это не копия данных Signum.".into());
    }
    if manifest.format_version > PACKAGE_FORMAT_VERSION {
        return Err("Копия создана более новой версией Signum. Обновите приложение.".into());
    }
    if !valid_bundle_id(&manifest.bundle_id) {
        return Err("В копии некорректный идентификатор приложения.".into());
    }
    for e in &manifest.entries {
        if !is_app_domain(&e.domain) {
            return Err(format!("В копии посторонний домен: {}", e.domain));
        }
        if clean_rel_path(&e.path).as_deref() != Some(e.path.as_str()) {
            return Err("В копии недопустимый путь файла.".into());
        }
    }
    Ok(())
}

/// Проверить, что все файлы пакета на месте и размеры сходятся.
pub fn verify_blobs(dir: &Path, manifest: &PackageManifest) -> Result<(), String> {
    for e in manifest.entries.iter().filter(|e| e.kind == EntryKind::File) {
        let path = dir.join(blob_rel_path(&file_id(&e.domain, &e.path)));
        let len = fs::metadata(&path).map(|m| m.len()).map_err(|_| {
            format!("Копия неполная: нет файла {} ({})", e.path, e.domain)
        })?;
        if len != e.size {
            return Err(format!("Копия повреждена: не сходится размер {} ({})", e.path, e.domain));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Собранная резервная копия для восстановления
// ---------------------------------------------------------------------------

/// Keybag для незашифрованной собранной копии, когда настоящего (из копии
/// этого iPhone) нет. Структура как у keybag обычной незашифрованной копии:
/// VERS/TYPE/UUID/HMCK/WRAP/SALT/ITER и ключи классов 1–11. Файлы в копии не
/// зашифрованы, поэтому ключи iOS не разворачивает; значения случайные.
pub fn synthetic_backup_keybag() -> Vec<u8> {
    use super::keybag::tlv;
    use rand::RngCore;
    let mut rng = rand::rngs::OsRng;
    let mut random = |n: usize| {
        let mut v = vec![0u8; n];
        rng.fill_bytes(&mut v);
        v
    };
    let mut kb = Vec::new();
    kb.extend(tlv(b"VERS", &5u32.to_be_bytes()));
    kb.extend(tlv(b"TYPE", &1u32.to_be_bytes()));
    kb.extend(tlv(b"UUID", &random(16)));
    kb.extend(tlv(b"HMCK", &[0u8; 40]));
    kb.extend(tlv(b"WRAP", &0u32.to_be_bytes()));
    kb.extend(tlv(b"SALT", &random(20)));
    kb.extend(tlv(b"ITER", &10_000u32.to_be_bytes()));
    for class in 1u32..=11 {
        let wrap: u32 = match class {
            1..=4 => 2,
            11 => 1,
            _ => 3,
        };
        kb.extend(tlv(b"UUID", &random(16)));
        kb.extend(tlv(b"CLAS", &class.to_be_bytes()));
        kb.extend(tlv(b"WRAP", &wrap.to_be_bytes()));
        kb.extend(tlv(b"KTYP", &0u32.to_be_bytes()));
        kb.extend(tlv(b"WPKY", &random(40)));
    }
    kb
}

/// Что взять из настоящей копии этого iPhone для Manifest.plist.
#[derive(Debug, Clone, Default)]
pub struct RestoreTemplate {
    pub backup_keybag: Option<Vec<u8>>,
    pub lockdown: Option<plist::Dictionary>,
    pub version: Option<String>,
    pub system_domains_version: Option<String>,
}

impl RestoreTemplate {
    /// Из Manifest.plist незашифрованной копии.
    pub fn from_manifest_plist(dict: &plist::Dictionary) -> Self {
        if dict.get("IsEncrypted").and_then(plist::Value::as_boolean) == Some(true) {
            return Self::default();
        }
        Self {
            backup_keybag: dict.get("BackupKeyBag").and_then(plist::Value::as_data).map(<[u8]>::to_vec),
            lockdown: dict.get("Lockdown").and_then(plist::Value::as_dictionary).cloned(),
            version: dict.get("Version").and_then(plist::Value::as_string).map(str::to_string),
            system_domains_version: dict
                .get("SystemDomainsVersion")
                .and_then(plist::Value::as_string)
                .map(str::to_string),
        }
    }
}

fn link_or_copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::hard_link(from, to).is_ok() {
        return Ok(());
    }
    fs::copy(from, to).map(|_| ())
}

/// Собрать из пакета незашифрованную резервную копию iPhone, в которой есть
/// только домены приложения: `<out_root>/<udid>/{Manifest.db, Manifest.plist,
/// Status.plist, Info.plist, xx/<id>}`. Эту папку и отдаём mobilebackup2 на
/// восстановление («разреженная» копия: остальное на телефоне не трогается
/// при `RemoveItemsNotRestored = false`).
pub fn build_restore_backup(
    package_dir: &Path,
    manifest: &PackageManifest,
    out_root: &Path,
    udid: &str,
    template: &RestoreTemplate,
    now_unix: u64,
) -> Result<PathBuf, String> {
    let backup_dir = out_root.join(udid);
    if backup_dir.exists() {
        fs::remove_dir_all(&backup_dir).map_err(|e| format!("Не удалось очистить временную папку: {e}"))?;
    }
    fs::create_dir_all(&backup_dir).map_err(|e| format!("Не удалось создать временную папку: {e}"))?;

    let db_path = backup_dir.join("Manifest.db");
    let mut conn = rusqlite::Connection::open(&db_path).map_err(|e| format!("Manifest.db: {e}"))?;
    conn.execute_batch(
        "CREATE TABLE Files (fileID TEXT PRIMARY KEY, domain TEXT, relativePath TEXT, flags INTEGER, file BLOB);
         CREATE INDEX FilesDomainIdx ON Files(domain);
         CREATE INDEX FilesRelativePathIdx ON Files(relativePath);
         CREATE INDEX FilesFlagsIdx ON Files(flags);
         CREATE TABLE Properties (key TEXT PRIMARY KEY, value BLOB);",
    )
    .map_err(|e| format!("Manifest.db: {e}"))?;
    let tx = conn.transaction().map_err(|e| format!("Manifest.db: {e}"))?;
    {
        let mut insert = tx
            .prepare("INSERT OR REPLACE INTO Files (fileID, domain, relativePath, flags, file) VALUES (?1, ?2, ?3, ?4, ?5)")
            .map_err(|e| format!("Manifest.db: {e}"))?;
        let default_mtime = now_unix as i64;
        for (inode, e) in manifest.entries.iter().enumerate() {
            let id = file_id(&e.domain, &e.path);
            let is_dir = e.kind == EntryKind::Dir;
            let mtime = if e.mtime > 0 { e.mtime } else { default_mtime };
            let blob = mbfile::build(
                &e.path,
                is_dir,
                e.size,
                mtime,
                e.protection_class.unwrap_or(mbfile::DEFAULT_PROTECTION_CLASS),
                inode as u64 + 1,
            );
            let flags = if is_dir { mbfile::FLAG_DIR } else { mbfile::FLAG_FILE };
            insert
                .execute(rusqlite::params![id, e.domain, e.path, flags, blob])
                .map_err(|e| format!("Manifest.db: {e}"))?;
            if !is_dir {
                let src = package_dir.join(blob_rel_path(&id));
                let dest_dir = backup_dir.join(&id[..2]);
                fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
                link_or_copy(&src, &dest_dir.join(&id))
                    .map_err(|err| format!("Копия неполная: нет файла {} ({err})", e.path))?;
            }
        }
    }
    tx.commit().map_err(|e| format!("Manifest.db: {e}"))?;
    drop(conn);

    let mut mp = plist::Dictionary::new();
    mp.insert(
        "BackupKeyBag".into(),
        plist::Value::Data(template.backup_keybag.clone().unwrap_or_else(synthetic_backup_keybag)),
    );
    mp.insert("IsEncrypted".into(), plist::Value::Boolean(false));
    mp.insert(
        "Lockdown".into(),
        plist::Value::Dictionary(template.lockdown.clone().unwrap_or_default()),
    );
    mp.insert(
        "SystemDomainsVersion".into(),
        plist::Value::String(template.system_domains_version.clone().unwrap_or_else(|| "20.0".into())),
    );
    mp.insert(
        "Version".into(),
        plist::Value::String(template.version.clone().unwrap_or_else(|| "10.0".into())),
    );
    mp.insert("WasPasscodeSet".into(), plist::Value::Boolean(true));
    mp.insert("Date".into(), plist::Value::Date(plist_date(now_unix)));
    plist::to_file_xml(backup_dir.join("Manifest.plist"), &plist::Value::Dictionary(mp))
        .map_err(|e| format!("Manifest.plist: {e}"))?;

    let mut status = plist::Dictionary::new();
    status.insert("BackupState".into(), plist::Value::String("new".into()));
    status.insert("Date".into(), plist::Value::Date(plist_date(now_unix)));
    status.insert("IsFullBackup".into(), plist::Value::Boolean(false));
    status.insert("SnapshotState".into(), plist::Value::String("finished".into()));
    status.insert("UUID".into(), plist::Value::String(uuid::Uuid::new_v4().to_string().to_uppercase()));
    status.insert("Version".into(), plist::Value::String("3.3".into()));
    plist::to_file_binary(backup_dir.join("Status.plist"), &plist::Value::Dictionary(status))
        .map_err(|e| format!("Status.plist: {e}"))?;

    let mut info = plist::Dictionary::new();
    info.insert("Target Identifier".into(), plist::Value::String(udid.into()));
    info.insert("Unique Identifier".into(), plist::Value::String(udid.into()));
    info.insert("Last Backup Date".into(), plist::Value::Date(plist_date(now_unix)));
    plist::to_file_xml(backup_dir.join("Info.plist"), &plist::Value::Dictionary(info))
        .map_err(|e| format!("Info.plist: {e}"))?;
    Ok(backup_dir)
}

pub fn plist_date(unix: u64) -> plist::Date {
    plist::Date::from(std::time::UNIX_EPOCH + std::time::Duration::from_secs(unix))
}

/// Строки Files из (расшифрованного) Manifest.db для заданных доменов.
#[derive(Debug, Clone)]
pub struct ManifestRow {
    pub file_id: String,
    pub domain: String,
    pub relative_path: String,
    pub flags: i64,
    pub file: Vec<u8>,
}

pub fn read_manifest_rows(db_path: &Path, domains: &[String]) -> Result<Vec<ManifestRow>, String> {
    let conn = rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Manifest.db не открывается: {e}"))?;
    let mut stmt = conn
        .prepare("SELECT fileID, domain, relativePath, flags, file FROM Files WHERE domain = ?1")
        .map_err(|e| format!("Manifest.db: {e}"))?;
    let mut rows = Vec::new();
    for domain in domains {
        let found = stmt
            .query_map([domain], |r| {
                Ok(ManifestRow {
                    file_id: r.get(0)?,
                    domain: r.get(1)?,
                    relative_path: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    flags: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                    file: r.get::<_, Option<Vec<u8>>>(4)?.unwrap_or_default(),
                })
            })
            .map_err(|e| format!("Manifest.db: {e}"))?;
        for row in found {
            rows.push(row.map_err(|e| format!("Manifest.db: {e}"))?);
        }
    }
    Ok(rows)
}

/// Все домены в Manifest.db (для выбора доменов приложения).
pub fn read_manifest_domains(db_path: &Path) -> Result<Vec<String>, String> {
    let conn = rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Manifest.db не открывается: {e}"))?;
    let mut stmt = conn
        .prepare("SELECT DISTINCT domain FROM Files")
        .map_err(|e| format!("Manifest.db: {e}"))?;
    let domains = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| format!("Manifest.db: {e}"))?
        .filter_map(Result::ok)
        .collect();
    Ok(domains)
}

/// Группировка записей пакета по доменам (для сводки в интерфейсе).
pub fn domain_sizes(manifest: &PackageManifest) -> BTreeMap<String, u64> {
    let mut out = BTreeMap::new();
    for e in &manifest.entries {
        *out.entry(e.domain.clone()).or_insert(0) += e.size;
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("signum-appdata-{tag}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    pub(crate) fn manifest(bundle: &str) -> PackageManifest {
        PackageManifest {
            format: PACKAGE_FORMAT.into(),
            format_version: PACKAGE_FORMAT_VERSION,
            id: "test".into(),
            bundle_id: bundle.into(),
            created_at: 1,
            source: "device".into(),
            ..Default::default()
        }
    }

    #[test]
    fn file_id_matches_backup_convention() {
        // Известный пример из резервных копий iOS: SHA-1("HomeDomain-Library/SMS/sms.db").
        assert_eq!(
            file_id("HomeDomain", "Library/SMS/sms.db"),
            "3d0d7e5fb2ce288813306e4d4636395e047a3d28"
        );
    }

    #[test]
    fn rel_paths_cleaned() {
        assert_eq!(clean_rel_path("/Documents/a.txt").as_deref(), Some("Documents/a.txt"));
        assert_eq!(clean_rel_path("Library//Prefs/./x").as_deref(), Some("Library/Prefs/x"));
        assert_eq!(clean_rel_path("").as_deref(), Some(""));
        assert!(clean_rel_path("Documents/../../etc").is_none());
        assert!(clean_rel_path("a\0b").is_none());
        // Символы, запрещённые в Windows, допустимы: на диск по такому имени не пишем.
        assert_eq!(clean_rel_path("Documents/a:b?.txt").as_deref(), Some("Documents/a:b?.txt"));
    }

    #[test]
    fn domain_selection() {
        let available = [
            "AppDomain-com.foo.app",
            "AppDomain-com.foo.appother",
            "AppDomainPlugin-com.foo.app.widget",
            "AppDomainPlugin-com.bar.widget",
            "AppDomainGroup-group.com.foo.shared",
            "AppDomainGroup-group.com.foo.app",
            "HomeDomain",
        ];
        let groups = vec!["group.com.foo.shared".to_string()];
        assert_eq!(
            select_domains("com.foo.app", available, Some(&groups)),
            vec![
                "AppDomain-com.foo.app",
                "AppDomainGroup-group.com.foo.shared",
                "AppDomainPlugin-com.foo.app.widget",
            ]
        );
        // Группы неизвестны — берём group.<bundle>*.
        assert_eq!(
            select_domains("com.foo.app", available, None),
            vec![
                "AppDomain-com.foo.app",
                "AppDomainGroup-group.com.foo.app",
                "AppDomainPlugin-com.foo.app.widget",
            ]
        );
        assert!(is_app_domain("AppDomainGroup-group.com.x"));
        assert!(!is_app_domain("HomeDomain"));
        assert!(!is_app_domain("AppDomain-../../x"));
    }

    #[test]
    fn writer_adds_parents_and_dedupes() {
        let dir = temp_dir("writer");
        let mut w = PackageWriter::create(&dir, manifest("com.foo.app")).unwrap();
        let d = "AppDomain-com.foo.app";
        w.add_file(d, "Documents/a/b.txt", &mut &b"hello"[..], 10, None).unwrap();
        w.add_file(d, "Documents/a/b.txt", &mut &b"hello!"[..], 11, None).unwrap();
        w.add_dir(d, "Documents", 5);
        let m = w.finish().unwrap();
        let paths: Vec<_> = m.entries.iter().map(|e| (e.path.as_str(), e.kind)).collect();
        assert_eq!(
            paths,
            vec![
                ("", EntryKind::Dir),
                ("Documents", EntryKind::Dir),
                ("Documents/a", EntryKind::Dir),
                ("Documents/a/b.txt", EntryKind::File),
            ]
        );
        assert_eq!(m.file_count, 1);
        assert_eq!(m.total_bytes, 6);
        let loaded = load_manifest(&dir).unwrap();
        verify_blobs(&dir, &loaded).unwrap();
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn restore_backup_layout() {
        let dir = temp_dir("restore-src");
        let mut w = PackageWriter::create(&dir, manifest("com.foo.app")).unwrap();
        w.add_file("AppDomain-com.foo.app", "Library/Preferences/com.foo.app.plist", &mut &b"prefs"[..], 100, Some(3))
            .unwrap();
        w.add_file("AppDomainGroup-group.com.foo", "Library/db.sqlite", &mut &b"db"[..], 0, None).unwrap();
        let m = w.finish().unwrap();
        let out = temp_dir("restore-out");
        let udid = "00008030-000000000000002E";
        let backup = build_restore_backup(&dir, &m, &out, udid, &RestoreTemplate::default(), 1_700_000_000).unwrap();
        assert_eq!(backup, out.join(udid));
        for f in ["Manifest.db", "Manifest.plist", "Status.plist", "Info.plist"] {
            assert!(backup.join(f).is_file(), "{f}");
        }
        let id = file_id("AppDomain-com.foo.app", "Library/Preferences/com.foo.app.plist");
        assert_eq!(fs::read(backup.join(&id[..2]).join(&id)).unwrap(), b"prefs");

        let domains = read_manifest_domains(&backup.join("Manifest.db")).unwrap();
        assert_eq!(domains.len(), 2);
        let rows = read_manifest_rows(&backup.join("Manifest.db"), &["AppDomain-com.foo.app".to_string()]).unwrap();
        let file_row = rows.iter().find(|r| r.flags == mbfile::FLAG_FILE).unwrap();
        assert_eq!(file_row.file_id, id);
        let parsed = mbfile::MbFile::parse(&file_row.file).unwrap();
        assert_eq!(parsed.size, Some(5));
        assert_eq!(parsed.protection_class, Some(3));
        // Корень домена и родительские каталоги — строки-каталоги.
        assert!(rows.iter().any(|r| r.relative_path.is_empty() && r.flags == mbfile::FLAG_DIR));
        assert!(rows.iter().any(|r| r.relative_path == "Library/Preferences" && r.flags == mbfile::FLAG_DIR));

        let mp = plist::Value::from_file(backup.join("Manifest.plist")).unwrap();
        let mp = mp.as_dictionary().unwrap();
        assert_eq!(mp.get("IsEncrypted").and_then(plist::Value::as_boolean), Some(false));
        let kb = mp.get("BackupKeyBag").and_then(plist::Value::as_data).unwrap();
        assert!(super::super::keybag::Keybag::parse(kb).unwrap().class_keys.len() == 11);
        let status = plist::Value::from_file(backup.join("Status.plist")).unwrap();
        assert_eq!(
            status.as_dictionary().unwrap().get("IsFullBackup").and_then(plist::Value::as_boolean),
            Some(false)
        );
        fs::remove_dir_all(dir).ok();
        fs::remove_dir_all(out).ok();
    }

    #[test]
    fn manifest_validation_rejects_foreign_domains_and_paths() {
        let mut m = manifest("com.foo.app");
        m.entries.push(PackageEntry {
            domain: "HomeDomain".into(),
            path: "Library/SMS/sms.db".into(),
            kind: EntryKind::File,
            size: 1,
            mtime: 0,
            protection_class: None,
        });
        assert!(validate_manifest(&m).unwrap_err().contains("посторонний домен"));
        m.entries[0].domain = "AppDomain-com.foo.app".into();
        m.entries[0].path = "../x".into();
        assert!(validate_manifest(&m).is_err());
        let mut newer = manifest("com.foo.app");
        newer.format_version = 99;
        assert!(validate_manifest(&newer).unwrap_err().contains("новой версией"));
    }
}
