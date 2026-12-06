//! Зашифрованная резервная копия iPhone: keybag, ключ Manifest.db, ключи файлов.
//!
//! Устройство шифрует копию, если в «Финдере/iTunes» включено «Шифровать
//! резервную копию» (`WillEncrypt` в домене `com.apple.mobile.backup`). Тогда:
//!
//! * `Manifest.plist` → `BackupKeyBag` — keybag в TLV (тег 4 байта ASCII,
//!   длина u32 BE, значение). Ключи классов защиты в нём завёрнуты (AES Key
//!   Wrap, RFC 3394) ключом из пароля копии.
//! * Ключ из пароля (iOS 10.2+): `PBKDF2-HMAC-SHA256(пароль, DPSL, DPIC, 32)`,
//!   затем `PBKDF2-HMAC-SHA1(результат, SALT, ITER, 32)`. На старых iOS (без
//!   DPSL) — только второй шаг по самому паролю.
//! * `Manifest.plist` → `ManifestKey`: 4 байта класса (LE) + завёрнутый ключ;
//!   `Manifest.db` = AES-256-CBC с нулевым IV этим ключом.
//! * Каждый файл: `EncryptionKey` из MBFile (тот же формат «класс + 40 байт»),
//!   содержимое = AES-256-CBC с нулевым IV, PKCS#7.
//!
//! Схема сверена с открытыми реализациями (iphone_backup_decrypt,
//! google iphone-dataprotection, libimobiledevice/idevicebackup2 — последний
//! копии не расшифровывает, только передаёт пароль). На реальном iPhone эта
//! часть Signum не проверялась: тесты ниже — круговые на синтетическом keybag
//! и тестовые векторы RFC 3394.

use aes::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use aes::{Aes128, Aes256};
use cbc::cipher::{BlockDecryptMut, KeyIvInit};
use std::collections::BTreeMap;
use zeroize::Zeroizing;

/// Флаг WRAP: ключ класса завёрнут ключом из пароля.
const WRAP_PASSCODE: u32 = 2;
const KEY_WRAP_IV: [u8; 8] = [0xA6; 8];

pub const WRONG_BACKUP_PASSWORD: &str =
    "Неверный пароль резервных копий iPhone. Это пароль, который задавали при включении \
     «Шифровать локальную копию» в Finder/iTunes (не код-пароль телефона и не пароль Apple ID).";

/// Один TLV-блок keybag.
fn tlv_blocks(data: &[u8]) -> Result<Vec<([u8; 4], &[u8])>, String> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < data.len() {
        if at + 8 > data.len() {
            return Err("keybag обрезан".into());
        }
        let tag = [data[at], data[at + 1], data[at + 2], data[at + 3]];
        let len = u32::from_be_bytes([data[at + 4], data[at + 5], data[at + 6], data[at + 7]]) as usize;
        at += 8;
        if at + len > data.len() {
            return Err("keybag обрезан".into());
        }
        out.push((tag, &data[at..at + len]));
        at += len;
    }
    Ok(out)
}

fn be_u32(value: &[u8]) -> Option<u32> {
    (value.len() == 4).then(|| u32::from_be_bytes([value[0], value[1], value[2], value[3]]))
}

#[derive(Debug, Clone, Default)]
pub struct ClassKey {
    pub class: u32,
    pub wrap: u32,
    pub wrapped: Vec<u8>,
    pub key: Option<Zeroizing<Vec<u8>>>,
}

#[derive(Debug, Clone, Default)]
pub struct Keybag {
    pub kb_type: Option<u32>,
    pub uuid: Option<Vec<u8>>,
    pub wrap: Option<u32>,
    pub attrs: BTreeMap<String, Vec<u8>>,
    pub class_keys: BTreeMap<u32, ClassKey>,
}

impl Keybag {
    pub fn parse(data: &[u8]) -> Result<Self, String> {
        let mut kb = Keybag::default();
        let mut current: Option<BTreeMap<String, Vec<u8>>> = None;
        let finish = |kb: &mut Keybag, cur: BTreeMap<String, Vec<u8>>| {
            if let Some(class) = cur.get("CLAS").and_then(|v| be_u32(v)) {
                kb.class_keys.insert(
                    class,
                    ClassKey {
                        class,
                        wrap: cur.get("WRAP").and_then(|v| be_u32(v)).unwrap_or(0),
                        wrapped: cur.get("WPKY").cloned().unwrap_or_default(),
                        key: None,
                    },
                );
            }
        };
        for (tag, value) in tlv_blocks(data)? {
            let tag = String::from_utf8_lossy(&tag).to_string();
            match tag.as_str() {
                "TYPE" if current.is_none() => kb.kb_type = be_u32(value),
                "UUID" if kb.uuid.is_none() => kb.uuid = Some(value.to_vec()),
                "WRAP" if kb.wrap.is_none() && current.is_none() => kb.wrap = be_u32(value),
                "UUID" => {
                    if let Some(cur) = current.take() {
                        finish(&mut kb, cur);
                    }
                    let mut cur = BTreeMap::new();
                    cur.insert("UUID".to_string(), value.to_vec());
                    current = Some(cur);
                }
                "CLAS" | "WRAP" | "WPKY" | "KTYP" | "PBKY" if current.is_some() => {
                    current.as_mut().unwrap().insert(tag, value.to_vec());
                }
                _ => {
                    kb.attrs.insert(tag, value.to_vec());
                }
            }
        }
        if let Some(cur) = current.take() {
            finish(&mut kb, cur);
        }
        if kb.class_keys.is_empty() {
            return Err("в keybag нет ключей классов".into());
        }
        Ok(kb)
    }

    fn attr_u32(&self, name: &str) -> Option<u32> {
        self.attrs.get(name).and_then(|v| be_u32(v))
    }

    /// Ключ из пароля копии (см. шапку модуля).
    pub fn passcode_key(&self, password: &str) -> Result<Zeroizing<[u8; 32]>, String> {
        let salt = self.attrs.get("SALT").ok_or("в keybag нет SALT")?;
        let iter = self.attr_u32("ITER").ok_or("в keybag нет ITER")?;
        let mut round1 = Zeroizing::new([0u8; 32]);
        let first: &[u8] = match (self.attrs.get("DPSL"), self.attr_u32("DPIC")) {
            (Some(dpsl), Some(dpic)) => {
                pbkdf2::pbkdf2_hmac::<sha2::Sha256>(password.as_bytes(), dpsl, dpic, &mut round1[..]);
                &round1[..]
            }
            _ => password.as_bytes(),
        };
        let mut key = Zeroizing::new([0u8; 32]);
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(first, salt, iter, &mut key[..]);
        Ok(key)
    }

    /// Развернуть ключи классов паролем. Ошибка проверки RFC 3394 = неверный пароль.
    pub fn unlock(&mut self, password: &str) -> Result<(), String> {
        let key = self.passcode_key(password)?;
        self.unlock_with_key(&key[..])
    }

    pub fn unlock_with_key(&mut self, passcode_key: &[u8]) -> Result<(), String> {
        let mut any = false;
        for ck in self.class_keys.values_mut() {
            if ck.wrapped.is_empty() || ck.wrap & WRAP_PASSCODE == 0 {
                continue;
            }
            let k = aes_unwrap(passcode_key, &ck.wrapped).ok_or(WRONG_BACKUP_PASSWORD)?;
            ck.key = Some(Zeroizing::new(k));
            any = true;
        }
        if !any {
            return Err("в keybag нет ключей, защищённых паролем".into());
        }
        Ok(())
    }

    /// Развернуть «класс (4 байта LE) + завёрнутый ключ» (ManifestKey,
    /// EncryptionKey файла).
    pub fn unwrap_persistent_key(&self, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
        if blob.len() < 4 + 24 {
            return Err("ключ файла короче ожидаемого".into());
        }
        let class = u32::from_le_bytes([blob[0], blob[1], blob[2], blob[3]]);
        let ck = self
            .class_keys
            .get(&class)
            .and_then(|ck| ck.key.as_ref())
            .ok_or_else(|| format!("нет ключа класса защиты {class}"))?;
        aes_unwrap(ck, &blob[4..])
            .map(Zeroizing::new)
            .ok_or_else(|| "не удалось развернуть ключ файла".to_string())
    }
}

enum Kek {
    K128(Aes128),
    K256(Aes256),
}

impl Kek {
    fn new(key: &[u8]) -> Option<Self> {
        match key.len() {
            16 => Aes128::new_from_slice(key).ok().map(Kek::K128),
            32 => Aes256::new_from_slice(key).ok().map(Kek::K256),
            _ => None,
        }
    }
    fn decrypt(&self, block: &mut [u8; 16]) {
        let b = GenericArray::from_mut_slice(block);
        match self {
            Kek::K128(c) => c.decrypt_block(b),
            Kek::K256(c) => c.decrypt_block(b),
        }
    }
    fn encrypt(&self, block: &mut [u8; 16]) {
        let b = GenericArray::from_mut_slice(block);
        match self {
            Kek::K128(c) => c.encrypt_block(b),
            Kek::K256(c) => c.encrypt_block(b),
        }
    }
}

/// AES Key Unwrap (RFC 3394). `None` — не сошлась проверка (неверный ключ).
pub fn aes_unwrap(kek: &[u8], wrapped: &[u8]) -> Option<Vec<u8>> {
    if wrapped.len() < 24 || wrapped.len() % 8 != 0 {
        return None;
    }
    let cipher = Kek::new(kek)?;
    let n = wrapped.len() / 8 - 1;
    let mut a = [0u8; 8];
    a.copy_from_slice(&wrapped[..8]);
    let mut r: Vec<[u8; 8]> = wrapped[8..]
        .chunks(8)
        .map(|c| {
            let mut x = [0u8; 8];
            x.copy_from_slice(c);
            x
        })
        .collect();
    for j in (0..6).rev() {
        for i in (1..=n).rev() {
            let t = (n * j + i) as u64;
            let mut block = [0u8; 16];
            let a_xor = u64::from_be_bytes(a) ^ t;
            block[..8].copy_from_slice(&a_xor.to_be_bytes());
            block[8..].copy_from_slice(&r[i - 1]);
            cipher.decrypt(&mut block);
            a.copy_from_slice(&block[..8]);
            r[i - 1].copy_from_slice(&block[8..]);
        }
    }
    if a != KEY_WRAP_IV {
        return None;
    }
    Some(r.concat())
}

/// AES Key Wrap (RFC 3394) — нужен тестам и синтетическим keybag.
pub fn aes_wrap(kek: &[u8], key: &[u8]) -> Option<Vec<u8>> {
    if key.len() < 16 || key.len() % 8 != 0 {
        return None;
    }
    let cipher = Kek::new(kek)?;
    let n = key.len() / 8;
    let mut a = KEY_WRAP_IV;
    let mut r: Vec<[u8; 8]> = key
        .chunks(8)
        .map(|c| {
            let mut x = [0u8; 8];
            x.copy_from_slice(c);
            x
        })
        .collect();
    for j in 0..6 {
        for i in 1..=n {
            let mut block = [0u8; 16];
            block[..8].copy_from_slice(&a);
            block[8..].copy_from_slice(&r[i - 1]);
            cipher.encrypt(&mut block);
            let t = (n * j + i) as u64;
            let msb = u64::from_be_bytes(block[..8].try_into().unwrap()) ^ t;
            a = msb.to_be_bytes();
            r[i - 1].copy_from_slice(&block[8..]);
        }
    }
    let mut out = a.to_vec();
    for block in r {
        out.extend_from_slice(&block);
    }
    Some(out)
}

type Aes256CbcDec = cbc::Decryptor<Aes256>;

/// AES-256-CBC с нулевым IV, без снятия дополнения. Длина кратна 16.
pub fn aes256_cbc_decrypt_raw(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() % 16 != 0 {
        return Err("длина зашифрованных данных не кратна 16".into());
    }
    let mut buf = data.to_vec();
    let dec = Aes256CbcDec::new_from_slices(key, &[0u8; 16]).map_err(|e| e.to_string())?;
    dec.decrypt_padded_mut::<cbc::cipher::block_padding::NoPadding>(&mut buf)
        .map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Расшифровать Manifest.db. Хвостовое PKCS#7-дополнение (если устройство
/// его добавило) SQLite не мешает, но снимаем, когда оно корректно.
pub fn decrypt_manifest_db(keybag: &Keybag, manifest_key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    let key = keybag.unwrap_persistent_key(manifest_key)?;
    let mut plain = aes256_cbc_decrypt_raw(&key, data)?;
    if !plain.starts_with(b"SQLite format 3\0") {
        return Err(WRONG_BACKUP_PASSWORD.into());
    }
    strip_pkcs7_if_page_aligned(&mut plain);
    Ok(plain)
}

/// Снять PKCS#7, если без него длина кратна 512 (минимальная страница SQLite).
fn strip_pkcs7_if_page_aligned(plain: &mut Vec<u8>) {
    if let Some(&pad) = plain.last() {
        let pad = pad as usize;
        if (1..=16).contains(&pad)
            && plain.len() >= pad
            && plain[plain.len() - pad..].iter().all(|&b| b as usize == pad)
            && (plain.len() - pad) % 512 == 0
        {
            plain.truncate(plain.len() - pad);
        }
    }
}

/// Расшифровать файл копии. `size` — размер из MBFile (точнее дополнения).
pub fn decrypt_backup_file(
    keybag: &Keybag,
    encryption_key: &[u8],
    data: &[u8],
    size: Option<u64>,
) -> Result<Vec<u8>, String> {
    if data.is_empty() {
        return Ok(Vec::new());
    }
    let key = keybag.unwrap_persistent_key(encryption_key)?;
    let mut plain = aes256_cbc_decrypt_raw(&key, data)?;
    match size {
        Some(size) if (size as usize) <= plain.len() => plain.truncate(size as usize),
        _ => {
            if let Some(&pad) = plain.last() {
                let pad = pad as usize;
                if (1..=16).contains(&pad) && plain[plain.len() - pad..].iter().all(|&b| b as usize == pad) {
                    plain.truncate(plain.len() - pad);
                }
            }
        }
    }
    Ok(plain)
}

/// Потоковая расшифровка файла копии (AES-256-CBC, нулевой IV): файлы
/// приложений бывают в гигабайты, целиком в память их не читаем.
///
/// Последний блок придерживается до конца потока: если `size` известен,
/// отдаётся ровно `size` байт, иначе снимается корректное PKCS#7.
pub struct CbcDecryptReader<R: std::io::Read> {
    inner: R,
    dec: Aes256CbcDec,
    /// Расшифрованные, но ещё не отданные байты.
    out: Vec<u8>,
    out_pos: usize,
    /// Хвост шифртекста короче блока.
    pending: Vec<u8>,
    /// Последний расшифрованный блок — может оказаться дополнением.
    held: Option<[u8; 16]>,
    remaining: Option<u64>,
    eof: bool,
}

impl<R: std::io::Read> CbcDecryptReader<R> {
    pub fn new(key: &[u8], inner: R, size: Option<u64>) -> Result<Self, String> {
        let dec = Aes256CbcDec::new_from_slices(key, &[0u8; 16]).map_err(|e| e.to_string())?;
        Ok(Self {
            inner,
            dec,
            out: Vec::new(),
            out_pos: 0,
            pending: Vec::new(),
            held: None,
            remaining: size,
            eof: false,
        })
    }

    /// Развернуть ключ файла и открыть поток расшифровки.
    pub fn for_file(keybag: &Keybag, encryption_key: &[u8], inner: R, size: Option<u64>) -> Result<Self, String> {
        let key = keybag.unwrap_persistent_key(encryption_key)?;
        Self::new(&key, inner, size)
    }

    fn emit(&mut self, data: &[u8]) {
        let take = match self.remaining {
            Some(rem) => (rem.min(data.len() as u64)) as usize,
            None => data.len(),
        };
        self.out.extend_from_slice(&data[..take]);
        if let Some(rem) = self.remaining.as_mut() {
            *rem -= take as u64;
        }
    }

    fn fill(&mut self) -> std::io::Result<()> {
        self.out.clear();
        self.out_pos = 0;
        while self.out.is_empty() && !self.eof {
            let mut buf = vec![0u8; 64 * 1024];
            let n = self.inner.read(&mut buf)?;
            if n == 0 {
                self.eof = true;
                if !self.pending.is_empty() {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "длина зашифрованного файла не кратна 16",
                    ));
                }
                if let Some(last) = self.held.take() {
                    let mut last = last.to_vec();
                    if self.remaining.is_none() {
                        let pad = *last.last().unwrap_or(&0) as usize;
                        if (1..=16).contains(&pad) && last[16 - pad..].iter().all(|&b| b as usize == pad) {
                            last.truncate(16 - pad);
                        }
                    }
                    self.emit(&last);
                }
                break;
            }
            self.pending.extend_from_slice(&buf[..n]);
            let whole = self.pending.len() / 16 * 16;
            if whole == 0 {
                continue;
            }
            let mut chunk: Vec<u8> = self.pending.drain(..whole).collect();
            for block in chunk.chunks_exact_mut(16) {
                self.dec.decrypt_block_mut(GenericArray::from_mut_slice(block));
            }
            let mut ready = Vec::with_capacity(chunk.len());
            if let Some(prev) = self.held.take() {
                ready.extend_from_slice(&prev);
            }
            let (body, last) = chunk.split_at(chunk.len() - 16);
            ready.extend_from_slice(body);
            let mut held = [0u8; 16];
            held.copy_from_slice(last);
            self.held = Some(held);
            self.emit(&ready);
        }
        Ok(())
    }
}

impl<R: std::io::Read> std::io::Read for CbcDecryptReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.out_pos >= self.out.len() {
            if self.eof {
                return Ok(0);
            }
            self.fill()?;
            if self.out.is_empty() {
                return Ok(0);
            }
        }
        let n = buf.len().min(self.out.len() - self.out_pos);
        buf[..n].copy_from_slice(&self.out[self.out_pos..self.out_pos + n]);
        self.out_pos += n;
        Ok(n)
    }
}

/// TLV-блок для сборки keybag (тесты и синтетический keybag для восстановления).
pub fn tlv(tag: &[u8; 4], value: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + value.len());
    out.extend_from_slice(tag);
    out.extend_from_slice(&(value.len() as u32).to_be_bytes());
    out.extend_from_slice(value);
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use cbc::cipher::BlockEncryptMut;

    fn hex(s: &str) -> Vec<u8> {
        hex::decode(s.replace(' ', "")).unwrap()
    }

    #[test]
    fn rfc3394_vectors() {
        // 4.1: 128-битный KEK, 128-битный ключ.
        let kek = hex("000102030405060708090A0B0C0D0E0F");
        let key = hex("00112233445566778899AABBCCDDEEFF");
        let wrapped = hex("1FA68B0A8112B447 AEF34BD8FB5A7B82 9D3E862371D2CFE5");
        assert_eq!(aes_wrap(&kek, &key).unwrap(), wrapped);
        assert_eq!(aes_unwrap(&kek, &wrapped).unwrap(), key);
        // 4.6: 256-битный KEK, 256-битный ключ.
        let kek = hex("000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F");
        let key = hex("00112233445566778899AABBCCDDEEFF000102030405060708090A0B0C0D0E0F");
        let wrapped = hex(
            "28C9F404C4B810F4 CBCCB35CFB87F826 3F5786E2D80ED326 CBC7F0E71A99F43B FB988B9B7A02DD21",
        );
        assert_eq!(aes_wrap(&kek, &key).unwrap(), wrapped);
        assert_eq!(aes_unwrap(&kek, &wrapped).unwrap(), key);
        // Не тот KEK — проверка IV не сходится.
        let mut bad = kek.clone();
        bad[0] ^= 1;
        assert!(aes_unwrap(&bad, &wrapped).is_none());
    }

    /// Синтетический зашифрованный keybag: класс 3 и класс 4, пароль `password`.
    /// Возвращает keybag и развёрнутые ключи классов.
    pub(crate) fn synthetic_keybag(password: &str) -> (Vec<u8>, BTreeMap<u32, [u8; 32]>) {
        let dpsl = [3u8; 20];
        let salt = [5u8; 20];
        let (dpic, iter) = (10u32, 5u32);
        let mut round1 = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha2::Sha256>(password.as_bytes(), &dpsl, dpic, &mut round1);
        let mut pk = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(&round1, &salt, iter, &mut pk);
        let mut blob = Vec::new();
        blob.extend(tlv(b"VERS", &4u32.to_be_bytes()));
        blob.extend(tlv(b"TYPE", &1u32.to_be_bytes()));
        blob.extend(tlv(b"UUID", &[9u8; 16]));
        blob.extend(tlv(b"HMCK", &[0u8; 40]));
        blob.extend(tlv(b"WRAP", &0u32.to_be_bytes()));
        blob.extend(tlv(b"SALT", &salt));
        blob.extend(tlv(b"ITER", &iter.to_be_bytes()));
        blob.extend(tlv(b"DPWT", &1u32.to_be_bytes()));
        blob.extend(tlv(b"DPIC", &dpic.to_be_bytes()));
        blob.extend(tlv(b"DPSL", &dpsl));
        let mut keys = BTreeMap::new();
        for class in [3u32, 4] {
            let key = [class as u8 * 17; 32];
            keys.insert(class, key);
            blob.extend(tlv(b"UUID", &[class as u8; 16]));
            blob.extend(tlv(b"CLAS", &class.to_be_bytes()));
            blob.extend(tlv(b"WRAP", &WRAP_PASSCODE.to_be_bytes()));
            blob.extend(tlv(b"KTYP", &0u32.to_be_bytes()));
            blob.extend(tlv(b"WPKY", &aes_wrap(&pk, &key).unwrap()));
        }
        (blob, keys)
    }

    pub(crate) fn persistent_key(class: u32, class_key: &[u8; 32], inner: &[u8; 32]) -> Vec<u8> {
        let mut out = class.to_le_bytes().to_vec();
        out.extend(aes_wrap(class_key, inner).unwrap());
        out
    }

    pub(crate) fn cbc_encrypt(key: &[u8], plain: &[u8], pkcs7: bool) -> Vec<u8> {
        type Enc = cbc::Encryptor<Aes256>;
        let enc = Enc::new_from_slices(key, &[0u8; 16]).unwrap();
        if pkcs7 {
            enc.encrypt_padded_vec_mut::<cbc::cipher::block_padding::Pkcs7>(plain)
        } else {
            enc.encrypt_padded_vec_mut::<cbc::cipher::block_padding::NoPadding>(plain)
        }
    }

    #[test]
    fn keybag_parse_and_unlock() {
        let (blob, keys) = synthetic_keybag("backup-pass");
        let mut kb = Keybag::parse(&blob).unwrap();
        assert_eq!(kb.kb_type, Some(1));
        assert_eq!(kb.wrap, Some(0));
        assert_eq!(kb.class_keys.len(), 2);
        assert_eq!(kb.unlock("nope").unwrap_err(), WRONG_BACKUP_PASSWORD);
        kb.unlock("backup-pass").unwrap();
        for (class, key) in keys {
            assert_eq!(kb.class_keys[&class].key.as_ref().unwrap().as_slice(), &key);
        }
    }

    #[test]
    fn manifest_and_file_decrypt() {
        let (blob, keys) = synthetic_keybag("pw");
        let mut kb = Keybag::parse(&blob).unwrap();
        kb.unlock("pw").unwrap();

        let manifest_key = [0x42u8; 32];
        let mk_blob = persistent_key(4, &keys[&4], &manifest_key);
        let mut db = b"SQLite format 3\0".to_vec();
        db.resize(1024, 0xEE);
        for pkcs7 in [false, true] {
            let enc = cbc_encrypt(&manifest_key, &db, pkcs7);
            assert_eq!(decrypt_manifest_db(&kb, &mk_blob, &enc).unwrap(), db);
        }
        // Чужой ключ Manifest — не SQLite → «неверный пароль».
        let other = persistent_key(4, &keys[&4], &[1u8; 32]);
        let enc = cbc_encrypt(&manifest_key, &db, false);
        assert!(decrypt_manifest_db(&kb, &other, &enc).is_err());

        let file_key = [0x13u8; 32];
        let ek = persistent_key(3, &keys[&3], &file_key);
        let content = b"hello app data".to_vec();
        let enc = cbc_encrypt(&file_key, &content, true);
        assert_eq!(decrypt_backup_file(&kb, &ek, &enc, Some(content.len() as u64)).unwrap(), content);
        assert_eq!(decrypt_backup_file(&kb, &ek, &enc, None).unwrap(), content);
    }

    #[test]
    fn streaming_decrypt_matches_whole_file() {
        use std::io::Read;
        let (blob, keys) = synthetic_keybag("pw");
        let mut kb = Keybag::parse(&blob).unwrap();
        kb.unlock("pw").unwrap();
        let file_key = [0x29u8; 32];
        let ek = persistent_key(3, &keys[&3], &file_key);
        for len in [0usize, 1, 15, 16, 17, 65_535, 65_536, 200_003] {
            let content: Vec<u8> = (0..len).map(|i| (i * 7 + 3) as u8).collect();
            let enc = cbc_encrypt(&file_key, &content, true);
            for size in [Some(len as u64), None] {
                let mut r = CbcDecryptReader::for_file(&kb, &ek, std::io::Cursor::new(&enc), size).unwrap();
                let mut out = Vec::new();
                r.read_to_end(&mut out).unwrap();
                assert_eq!(out, content, "len {len} size {size:?}");
            }
        }
        // Обрезанный шифртекст — ошибка, а не тихо укороченный файл.
        let enc = cbc_encrypt(&file_key, &[1u8; 40], true);
        let mut r = CbcDecryptReader::for_file(&kb, &ek, std::io::Cursor::new(&enc[..enc.len() - 3]), None).unwrap();
        assert!(r.read_to_end(&mut Vec::new()).is_err());
    }

    #[test]
    fn truncated_keybag_rejected() {
        let (blob, _) = synthetic_keybag("pw");
        assert!(Keybag::parse(&blob[..blob.len() - 3]).is_err());
        assert!(Keybag::parse(&tlv(b"VERS", &[0, 0, 0, 4])).is_err());
    }
}
