//! Извлечение данных одного приложения из полной резервной копии iPhone
//! (папка `<udid>/` от mobilebackup2) в пакет Signum.
//!
//! Незашифрованная копия: файлы лежат как есть, `Manifest.db` — обычная база.
//! Зашифрованная («Шифровать локальную копию»): keybag разворачивается паролем
//! копии, `Manifest.db` расшифровывается во временный файл (удаляется сразу
//! после чтения), каждый файл — потоком через `CbcDecryptReader`, целиком в
//! память ничего не читается. Пароль живёт только в памяти вызывающего.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use super::keybag::{self, CbcDecryptReader, Keybag};
use super::mbfile::{self, MbFile};
use super::package::{self, clean_rel_path, is_skipped_path, PackageManifest, PackageWriter, RestoreTemplate};

pub const NO_PASSWORD: &str = "Резервные копии этого iPhone зашифрованы (включено «Шифровать локальную копию»). \
     Введите пароль резервных копий iPhone — он нужен, чтобы достать данные приложения из копии.";

/// Сводка о полной копии на диске.
pub struct BackupInfo {
    pub encrypted: bool,
    pub manifest_plist: plist::Dictionary,
}

pub fn read_backup_info(backup_dir: &Path) -> Result<BackupInfo, String> {
    let path = backup_dir.join("Manifest.plist");
    let value = plist::Value::from_file(&path)
        .map_err(|e| format!("Резервная копия iPhone неполная: Manifest.plist не читается ({e})"))?;
    let dict = value.into_dictionary().ok_or("Резервная копия iPhone повреждена: Manifest.plist")?;
    Ok(BackupInfo {
        encrypted: dict.get("IsEncrypted").and_then(plist::Value::as_boolean) == Some(true),
        manifest_plist: dict,
    })
}

/// Что взять из копии этого iPhone для собранной копии при восстановлении.
pub fn restore_template(backup_dir: &Path) -> RestoreTemplate {
    read_backup_info(backup_dir)
        .map(|info| RestoreTemplate::from_manifest_plist(&info.manifest_plist))
        .unwrap_or_default()
}

/// Развернуть keybag зашифрованной копии паролем.
pub fn unlock_keybag(info: &BackupInfo, password: &str) -> Result<Keybag, String> {
    let raw = info
        .manifest_plist
        .get("BackupKeyBag")
        .and_then(plist::Value::as_data)
        .ok_or("Резервная копия iPhone повреждена: нет keybag.")?;
    let mut kb = Keybag::parse(raw).map_err(|e| format!("Резервная копия iPhone повреждена: {e}"))?;
    kb.unlock(password)?;
    Ok(kb)
}

/// Проверить пароль на уже лежащей копии (до долгого копирования).
/// `Ok(None)` — проверить нечем (копии нет или она не зашифрована).
pub fn check_password(backup_dir: &Path, password: &str) -> Result<Option<()>, String> {
    let Ok(info) = read_backup_info(backup_dir) else {
        return Ok(None);
    };
    if !info.encrypted {
        return Ok(None);
    }
    unlock_keybag(&info, password).map(|_| Some(()))
}

/// Временный файл, который удаляется при выходе из области видимости
/// (в том числе при ошибке): расшифрованный Manifest.db на диске не остаётся.
struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub struct ExtractRequest<'a> {
    pub bundle_id: &'a str,
    /// Группы приложения от installation_proxy; `None` — iOS не сообщила.
    pub groups: Option<&'a [String]>,
    pub password: Option<&'a str>,
}

/// Достать домены приложения из копии в пакет `dest` (папка создаётся).
/// `progress(готово_байт, всего_байт)`.
pub fn extract_app(
    backup_dir: &Path,
    req: &ExtractRequest<'_>,
    work_dir: &Path,
    dest: &Path,
    base: PackageManifest,
    progress: &mut dyn FnMut(u64, u64),
    cancel: &AtomicBool,
) -> Result<PackageManifest, String> {
    let info = read_backup_info(backup_dir)?;
    let keybag = if info.encrypted {
        let password = req.password.filter(|p| !p.is_empty()).ok_or(NO_PASSWORD)?;
        Some(unlock_keybag(&info, password)?)
    } else {
        None
    };

    let db_raw = backup_dir.join("Manifest.db");
    let plain_db: Option<TempFile> = match &keybag {
        Some(kb) => {
            let manifest_key = info
                .manifest_plist
                .get("ManifestKey")
                .and_then(plist::Value::as_data)
                .ok_or("Резервная копия iPhone повреждена: нет ключа Manifest.db.")?;
            let data = fs::read(&db_raw).map_err(|e| format!("Резервная копия iPhone неполная: Manifest.db ({e})"))?;
            let plain = zeroize::Zeroizing::new(keybag::decrypt_manifest_db(kb, manifest_key, &data)?);
            fs::create_dir_all(work_dir).map_err(|e| e.to_string())?;
            let tmp = TempFile(work_dir.join(format!("manifest-{}.db", uuid::Uuid::new_v4())));
            fs::write(&tmp.0, &plain[..]).map_err(|e| format!("Не удалось записать временный файл: {e}"))?;
            Some(tmp)
        }
        None => None,
    };
    let db_path = plain_db.as_ref().map(|t| t.0.as_path()).unwrap_or(&db_raw);

    let available = package::read_manifest_domains(db_path)?;
    let domains = package::select_domains(req.bundle_id, available.iter().map(String::as_str), req.groups);
    let app_domain = format!("AppDomain-{}", req.bundle_id);
    if !domains.contains(&app_domain) {
        return Err(format!(
            "В резервной копии iPhone нет данных приложения {}. Проверьте, что оно установлено и \
             хотя бы раз открывалось.",
            req.bundle_id
        ));
    }
    let rows = package::read_manifest_rows(db_path, &domains)?;
    drop(plain_db);

    let parsed: Vec<(package::ManifestRow, Option<MbFile>)> = rows
        .into_iter()
        .map(|r| {
            let mb = MbFile::parse(&r.file).ok();
            (r, mb)
        })
        .collect();
    let total: u64 = parsed
        .iter()
        .filter(|(r, _)| r.flags == mbfile::FLAG_FILE)
        .map(|(_, mb)| mb.as_ref().and_then(|m| m.size).unwrap_or(0))
        .sum();

    let mut manifest = base;
    manifest.bundle_id = req.bundle_id.to_string();
    manifest.domains = domains.clone();
    manifest.keychain_included = false;
    let mut writer = PackageWriter::create(dest, manifest)?;
    let mut done = 0u64;
    progress(0, total);
    for (row, mb) in parsed {
        if cancel.load(Ordering::Relaxed) {
            return Err("Отменено".into());
        }
        let Some(path) = clean_rel_path(&row.relative_path) else {
            continue;
        };
        if is_skipped_path(&path) {
            continue;
        }
        let mtime = mb.as_ref().and_then(|m| m.last_modified).unwrap_or(0);
        match row.flags {
            mbfile::FLAG_DIR => writer.add_dir(&row.domain, &path, mtime),
            mbfile::FLAG_FILE if !path.is_empty() => {
                let size = mb.as_ref().and_then(|m| m.size);
                let protection = mb.as_ref().and_then(|m| m.protection_class);
                let blob = backup_dir.join(&row.file_id.get(..2).unwrap_or("00")).join(&row.file_id);
                let file = match fs::File::open(&blob) {
                    Ok(f) => f,
                    // iOS не кладёт содержимое пустых файлов.
                    Err(_) if size.unwrap_or(0) == 0 => {
                        writer.add_file(&row.domain, &path, &mut std::io::empty(), mtime, protection)?;
                        continue;
                    }
                    Err(_) => {
                        return Err(format!(
                            "Резервная копия iPhone неполная: нет файла {path} ({}). Повторите копирование.",
                            row.domain
                        ))
                    }
                };
                let file = std::io::BufReader::new(file);
                let key = mb.as_ref().and_then(|m| m.encryption_key.clone());
                let mut reader: Box<dyn Read> = match (&keybag, key) {
                    (Some(kb), Some(key)) => Box::new(CbcDecryptReader::for_file(kb, &key, file, size)?),
                    (Some(_), None) if size.unwrap_or(0) > 0 => {
                        return Err(format!("Резервная копия iPhone повреждена: нет ключа файла {path}."))
                    }
                    _ => Box::new(file.take(size.unwrap_or(u64::MAX))),
                };
                let written = writer
                    .add_file(&row.domain, &path, &mut reader, mtime, protection)
                    .map_err(|e| format!("{e} ({path})"))?;
                if let Some(size) = size {
                    if written != size {
                        return Err(format!(
                            "Резервная копия iPhone повреждена: не сходится размер {path} ({}).",
                            row.domain
                        ));
                    }
                }
                done += written;
                progress(done, total);
            }
            // Символьные ссылки и прочее iOS восстановит сама или они не нужны.
            _ => {}
        }
    }
    let manifest = writer.finish()?;
    progress(total, total);
    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_data_backup::keybag::tests::{cbc_encrypt, persistent_key, synthetic_keybag};
    use crate::app_data_backup::package::tests::{manifest, temp_dir};
    use crate::app_data_backup::package::{build_restore_backup, file_id, EntryKind};
    use plist::{Dictionary, Uid, Value};

    fn never() -> AtomicBool {
        AtomicBool::new(false)
    }

    #[test]
    fn unencrypted_round_trip_through_restore_layout() {
        // Собранная для восстановления копия — та же раскладка, что у iPhone.
        let pkg = temp_dir("x-pkg");
        let mut w = PackageWriter::create(&pkg, manifest("com.foo.app")).unwrap();
        w.add_file("AppDomain-com.foo.app", "Documents/notes.txt", &mut &b"secret notes"[..], 100, None)
            .unwrap();
        w.add_file("AppDomain-com.foo.app", "Library/Caches/big.bin", &mut &b"cache"[..], 100, None)
            .unwrap();
        w.add_file("AppDomainGroup-group.com.foo.app", "db.sqlite", &mut &b"group"[..], 100, Some(4))
            .unwrap();
        w.add_file("AppDomain-com.other", "Documents/x", &mut &b"other"[..], 100, None).unwrap();
        let m = w.finish().unwrap();
        let out = temp_dir("x-out");
        let backup = build_restore_backup(&pkg, &m, &out, "UDID1", &RestoreTemplate::default(), 1_700_000_000).unwrap();

        let dest = temp_dir("x-dest").join("pkg");
        let mut calls = 0;
        let got = extract_app(
            &backup,
            &ExtractRequest { bundle_id: "com.foo.app", groups: None, password: None },
            &out.join("work"),
            &dest,
            manifest("com.foo.app"),
            &mut |_, _| calls += 1,
            &never(),
        )
        .unwrap();
        assert!(calls >= 2);
        assert_eq!(
            got.domains,
            vec!["AppDomain-com.foo.app".to_string(), "AppDomainGroup-group.com.foo.app".to_string()]
        );
        let files: Vec<_> = got
            .entries
            .iter()
            .filter(|e| e.kind == EntryKind::File)
            .map(|e| (e.domain.as_str(), e.path.as_str()))
            .collect();
        // Кэши не переносим, чужое приложение не попадает.
        assert_eq!(
            files,
            vec![("AppDomain-com.foo.app", "Documents/notes.txt"), ("AppDomainGroup-group.com.foo.app", "db.sqlite")]
        );
        let blob = dest.join(package::blob_rel_path(&file_id("AppDomain-com.foo.app", "Documents/notes.txt")));
        assert_eq!(fs::read(blob).unwrap(), b"secret notes");
        let group = got.entries.iter().find(|e| e.path == "db.sqlite").unwrap();
        assert_eq!(group.protection_class, Some(4));
        package::verify_blobs(&dest, &got).unwrap();

        // Приложения нет в копии — понятная ошибка.
        let err = extract_app(
            &backup,
            &ExtractRequest { bundle_id: "com.absent.app", groups: None, password: None },
            &out.join("work"),
            &temp_dir("x-none").join("pkg"),
            manifest("com.absent.app"),
            &mut |_, _| {},
            &never(),
        )
        .unwrap_err();
        assert!(err.contains("нет данных приложения"));
        for d in [pkg, out] {
            fs::remove_dir_all(d).ok();
        }
    }

    fn encrypted_mbfile(path: &str, size: u64, key: Option<Vec<u8>>) -> Vec<u8> {
        let mut root = Dictionary::new();
        root.insert("RelativePath".into(), Value::Uid(Uid::new(2)));
        root.insert("Size".into(), Value::Integer(size.into()));
        root.insert("LastModified".into(), Value::Integer(1_600_000_000.into()));
        root.insert("ProtectionClass".into(), Value::Integer(3.into()));
        let mut objects = vec![
            Value::String("$null".into()),
            Value::Dictionary(Dictionary::new()),
            Value::String(path.into()),
        ];
        if let Some(key) = key {
            root.insert("EncryptionKey".into(), Value::Uid(Uid::new(3)));
            let mut data = Dictionary::new();
            data.insert("NS.data".into(), Value::Data(key));
            objects.push(Value::Dictionary(data));
        }
        objects[1] = Value::Dictionary(root);
        let mut top = Dictionary::new();
        top.insert("root".into(), Value::Uid(Uid::new(1)));
        let mut archive = Dictionary::new();
        archive.insert("$top".into(), Value::Dictionary(top));
        archive.insert("$objects".into(), Value::Array(objects));
        let mut blob = Vec::new();
        plist::to_writer_binary(&mut blob, &Value::Dictionary(archive)).unwrap();
        blob
    }

    /// Синтетическая зашифрованная копия: keybag с паролем, зашифрованный
    /// Manifest.db, файлы AES-CBC со своими ключами.
    fn encrypted_backup(dir: &Path, password: &str, files: &[(&str, &str, Vec<u8>)]) {
        let (kb_blob, class_keys) = synthetic_keybag(password);
        let manifest_key = [0x55u8; 32];
        let db_plain_path = dir.join("plain.db");
        {
            let conn = rusqlite::Connection::open(&db_plain_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE Files (fileID TEXT PRIMARY KEY, domain TEXT, relativePath TEXT, flags INTEGER, file BLOB);",
            )
            .unwrap();
            conn.execute(
                "INSERT INTO Files VALUES (?1, ?2, ?3, 2, ?4)",
                rusqlite::params![
                    file_id("AppDomain-com.enc.app", "Documents"),
                    "AppDomain-com.enc.app",
                    "Documents",
                    encrypted_mbfile("Documents", 0, None)
                ],
            )
            .unwrap();
            for (i, (domain, path, content)) in files.iter().enumerate() {
                let id = file_id(domain, path);
                let file_key = [i as u8 + 1; 32];
                let ek = persistent_key(3, &class_keys[&3], &file_key);
                let enc = cbc_encrypt(&file_key, content, true);
                fs::create_dir_all(dir.join(&id[..2])).unwrap();
                fs::write(dir.join(&id[..2]).join(&id), enc).unwrap();
                conn.execute(
                    "INSERT INTO Files VALUES (?1, ?2, ?3, 1, ?4)",
                    rusqlite::params![id, domain, path, encrypted_mbfile(path, content.len() as u64, Some(ek))],
                )
                .unwrap();
            }
        }
        let mut db = fs::read(&db_plain_path).unwrap();
        fs::remove_file(&db_plain_path).unwrap();
        while db.len() % 16 != 0 {
            db.push(0);
        }
        fs::write(dir.join("Manifest.db"), cbc_encrypt(&manifest_key, &db, false)).unwrap();
        let mut mp = Dictionary::new();
        mp.insert("IsEncrypted".into(), Value::Boolean(true));
        mp.insert("BackupKeyBag".into(), Value::Data(kb_blob));
        mp.insert("ManifestKey".into(), Value::Data(persistent_key(4, &class_keys[&4], &manifest_key)));
        plist::to_file_xml(dir.join("Manifest.plist"), &Value::Dictionary(mp)).unwrap();
    }

    #[test]
    fn encrypted_backup_is_decrypted_streaming() {
        let backup = temp_dir("enc-backup");
        let big: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        encrypted_backup(
            &backup,
            "backup-pass",
            &[
                ("AppDomain-com.enc.app", "Documents/big.bin", big.clone()),
                ("AppDomain-com.enc.app", "Documents/small.txt", b"hi".to_vec()),
                ("AppDomain-com.other", "Documents/x", b"no".to_vec()),
            ],
        );
        let work = temp_dir("enc-work");
        let req = |pw: Option<&'static str>| ExtractRequest { bundle_id: "com.enc.app", groups: None, password: pw };

        let dest = |tag: &str| temp_dir(tag).join("pkg");
        let no_pw = extract_app(&backup, &req(None), &work, &dest("e1"), manifest("com.enc.app"), &mut |_, _| {}, &never());
        assert_eq!(no_pw.unwrap_err(), NO_PASSWORD);
        let wrong = extract_app(&backup, &req(Some("nope")), &work, &dest("e2"), manifest("com.enc.app"), &mut |_, _| {}, &never());
        assert_eq!(wrong.unwrap_err(), keybag::WRONG_BACKUP_PASSWORD);
        assert!(check_password(&backup, "nope").is_err());
        assert_eq!(check_password(&backup, "backup-pass"), Ok(Some(())));

        let out = dest("e3");
        let mut last = (0, 0);
        let m = extract_app(&backup, &req(Some("backup-pass")), &work, &out, manifest("com.enc.app"), &mut |d, t| last = (d, t), &never())
            .unwrap();
        assert_eq!(last, (big.len() as u64 + 2, big.len() as u64 + 2));
        assert_eq!(m.file_count, 2);
        let read = |path: &str| fs::read(out.join(package::blob_rel_path(&file_id("AppDomain-com.enc.app", path)))).unwrap();
        assert_eq!(read("Documents/big.bin"), big);
        assert_eq!(read("Documents/small.txt"), b"hi");
        // Расшифрованный Manifest.db во временной папке не остался.
        assert_eq!(fs::read_dir(&work).unwrap().count(), 0);

        // Отмена прерывает извлечение.
        let cancelled = AtomicBool::new(true);
        assert_eq!(
            extract_app(&backup, &req(Some("backup-pass")), &work, &dest("e4"), manifest("com.enc.app"), &mut |_, _| {}, &cancelled)
                .unwrap_err(),
            "Отменено"
        );
        fs::remove_dir_all(backup).ok();
        fs::remove_dir_all(work).ok();
    }
}
