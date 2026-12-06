//! Запись о файле в Manifest.db (`Files.file`): NSKeyedArchiver-plist класса
//! `MBFile`. Разбор — для извлечения данных из копии устройства, сборка — для
//! «собранной» копии, которую отдаём iPhone при восстановлении.
//!
//! Поля, которые пишет iOS (iOS 10+): `Birth`, `Flags`, `GroupID`,
//! `InodeNumber`, `LastModified`, `LastStatusChange`, `Mode`,
//! `ProtectionClass`, `RelativePath` (UID → строка), `Size`, `UserID`, у
//! зашифрованных копий ещё `EncryptionKey` (UID → NSData), у ссылок `Target`.
//! Сборка повторяет набор полей «разреженных» копий из открытых инструментов
//! (SparseRestore/TrollRestore), которые iOS принимает при восстановлении.

use plist::{Dictionary, Uid, Value};

/// Тип строки Files.flags.
pub const FLAG_FILE: i64 = 1;
pub const FLAG_DIR: i64 = 2;
pub const FLAG_SYMLINK: i64 = 4;

/// Владелец данных приложений на iOS — пользователь `mobile`.
pub const MOBILE_UID: i64 = 501;
pub const MODE_FILE: i64 = 0o100644;
pub const MODE_DIR: i64 = 0o40755;
/// NSFileProtectionCompleteUntilFirstUserAuthentication — класс по умолчанию
/// для данных сторонних приложений.
pub const DEFAULT_PROTECTION_CLASS: i64 = 3;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct MbFile {
    pub relative_path: Option<String>,
    pub size: Option<u64>,
    pub mode: Option<i64>,
    pub last_modified: Option<i64>,
    pub birth: Option<i64>,
    pub protection_class: Option<i64>,
    pub encryption_key: Option<Vec<u8>>,
}

fn int(v: &Value) -> Option<i64> {
    match v {
        Value::Integer(i) => i.as_signed().or_else(|| i.as_unsigned().map(|u| u as i64)),
        Value::Real(r) => Some(*r as i64),
        _ => None,
    }
}

fn resolve<'a>(objects: &'a [Value], v: &'a Value) -> &'a Value {
    match v {
        Value::Uid(uid) => objects.get(uid.get() as usize).unwrap_or(v),
        _ => v,
    }
}

impl MbFile {
    pub fn parse(blob: &[u8]) -> Result<Self, String> {
        let value = Value::from_reader(std::io::Cursor::new(blob))
            .map_err(|e| format!("запись MBFile не читается: {e}"))?;
        let top = value.as_dictionary().ok_or("MBFile: не словарь")?;
        let objects = top
            .get("$objects")
            .and_then(Value::as_array)
            .ok_or("MBFile: нет $objects")?;
        let root = top
            .get("$top")
            .and_then(Value::as_dictionary)
            .and_then(|t| t.get("root"))
            .map(|r| resolve(objects, r))
            .and_then(Value::as_dictionary)
            .ok_or("MBFile: нет корня")?;
        let get_int = |key: &str| root.get(key).map(|v| resolve(objects, v)).and_then(int);
        let relative_path = root
            .get("RelativePath")
            .map(|v| resolve(objects, v))
            .and_then(Value::as_string)
            .map(str::to_string);
        let encryption_key = root.get("EncryptionKey").map(|v| resolve(objects, v)).and_then(|v| match v {
            Value::Data(d) => Some(d.clone()),
            Value::Dictionary(d) => d.get("NS.data").and_then(Value::as_data).map(<[u8]>::to_vec),
            _ => None,
        });
        Ok(MbFile {
            relative_path,
            size: get_int("Size").map(|v| v.max(0) as u64),
            mode: get_int("Mode"),
            last_modified: get_int("LastModified"),
            birth: get_int("Birth"),
            protection_class: get_int("ProtectionClass"),
            encryption_key,
        })
    }
}

/// Собрать MBFile для незашифрованной копии.
pub fn build(
    relative_path: &str,
    is_dir: bool,
    size: u64,
    mtime: i64,
    protection_class: i64,
    inode: u64,
) -> Vec<u8> {
    let mut root = Dictionary::new();
    root.insert("$class".into(), Value::Uid(Uid::new(3)));
    root.insert("Birth".into(), Value::Integer(mtime.into()));
    root.insert("Flags".into(), Value::Integer(0.into()));
    root.insert("GroupID".into(), Value::Integer(MOBILE_UID.into()));
    root.insert("InodeNumber".into(), Value::Integer(inode.into()));
    root.insert("LastModified".into(), Value::Integer(mtime.into()));
    root.insert("LastStatusChange".into(), Value::Integer(mtime.into()));
    root.insert(
        "Mode".into(),
        Value::Integer((if is_dir { MODE_DIR } else { MODE_FILE }).into()),
    );
    root.insert("ProtectionClass".into(), Value::Integer(protection_class.into()));
    root.insert("RelativePath".into(), Value::Uid(Uid::new(2)));
    root.insert("Size".into(), Value::Integer((if is_dir { 0 } else { size }).into()));
    root.insert("UserID".into(), Value::Integer(MOBILE_UID.into()));

    let mut class = Dictionary::new();
    class.insert(
        "$classes".into(),
        Value::Array(vec![Value::String("MBFile".into()), Value::String("NSObject".into())]),
    );
    class.insert("$classname".into(), Value::String("MBFile".into()));

    let mut top = Dictionary::new();
    top.insert("root".into(), Value::Uid(Uid::new(1)));

    let mut archive = Dictionary::new();
    archive.insert("$archiver".into(), Value::String("NSKeyedArchiver".into()));
    archive.insert("$version".into(), Value::Integer(100000.into()));
    archive.insert("$top".into(), Value::Dictionary(top));
    archive.insert(
        "$objects".into(),
        Value::Array(vec![
            Value::String("$null".into()),
            Value::Dictionary(root),
            Value::String(relative_path.into()),
            Value::Dictionary(class),
        ]),
    );
    let mut out = Vec::new();
    plist::to_writer_binary(&mut out, &Value::Dictionary(archive)).expect("plist в память");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_then_parse() {
        let blob = build("Library/Preferences/com.x.plist", false, 123, 1_700_000_000, 3, 77);
        assert!(blob.starts_with(b"bplist00"));
        let f = MbFile::parse(&blob).unwrap();
        assert_eq!(f.relative_path.as_deref(), Some("Library/Preferences/com.x.plist"));
        assert_eq!(f.size, Some(123));
        assert_eq!(f.mode, Some(MODE_FILE));
        assert_eq!(f.last_modified, Some(1_700_000_000));
        assert_eq!(f.protection_class, Some(3));
        assert!(f.encryption_key.is_none());

        let dir = MbFile::parse(&build("Documents", true, 999, 5, 3, 1)).unwrap();
        assert_eq!(dir.mode, Some(MODE_DIR));
        assert_eq!(dir.size, Some(0));
    }

    #[test]
    fn parses_encryption_key_as_nsdata_dict() {
        // Так iOS хранит EncryptionKey: UID на словарь NSMutableData.
        let mut root = Dictionary::new();
        root.insert("RelativePath".into(), Value::Uid(Uid::new(2)));
        root.insert("Size".into(), Value::Integer(10.into()));
        root.insert("EncryptionKey".into(), Value::Uid(Uid::new(3)));
        let mut data = Dictionary::new();
        data.insert("NS.data".into(), Value::Data(vec![1, 2, 3, 4]));
        let mut top = Dictionary::new();
        top.insert("root".into(), Value::Uid(Uid::new(1)));
        let mut archive = Dictionary::new();
        archive.insert("$top".into(), Value::Dictionary(top));
        archive.insert(
            "$objects".into(),
            Value::Array(vec![
                Value::String("$null".into()),
                Value::Dictionary(root),
                Value::String("Documents/a.db".into()),
                Value::Dictionary(data),
            ]),
        );
        let mut blob = Vec::new();
        plist::to_writer_binary(&mut blob, &Value::Dictionary(archive)).unwrap();
        let f = MbFile::parse(&blob).unwrap();
        assert_eq!(f.encryption_key, Some(vec![1, 2, 3, 4]));
        assert_eq!(f.relative_path.as_deref(), Some("Documents/a.db"));
    }

    #[test]
    fn garbage_rejected() {
        assert!(MbFile::parse(b"not a plist").is_err());
    }
}
