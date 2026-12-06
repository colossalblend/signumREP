//! Общая криптография файлов переноса Signum: ключ из пароля (Argon2id) и
//! шифрование AES-256-GCM с аутентифицированным заголовком.
//!
//! Используют:
//! * `settings_transfer` — файл `.signum` (настройки и сессии, целиком в памяти);
//! * `app_data_backup` — файл `.signumapp` (данные приложения iPhone, может
//!   весить гигабайты, поэтому шифруется потоком кусками по 1 МиБ).
//!
//! Заголовок у обоих одинаковой формы, отличаются только `magic` и длина
//! nonce (все числа little-endian):
//!
//! ```text
//! magic    N байт                  "SIGNUM\x01" / "SIGNAPP\x01"
//! version  u8
//! kdf      u8 = 1                  Argon2id v0x13
//! m_cost   u32                     КиБ
//! t_cost   u32
//! p_cost   u32
//! cipher   u8 = 1                  AES-256-GCM
//! salt     u8 длина (16) + байты
//! nonce    u8 длина + байты        12 для `.signum`, 7 (префикс потока) для `.signumapp`
//! ```
//!
//! Заголовок целиком — AAD каждого шифроблока: подмена параметров KDF, соли,
//! версии или nonce ломает проверку тега.
//!
//! Поток (`seal_stream`/`open_stream`) — конструкция STREAM (Hoang–Reyhanitabar–
//! Rogaway–Vizár): nonce куска = префикс(7) ‖ номер куска u32 BE ‖ флаг
//! последнего куска (0/1). Переставить, выкинуть или обрезать куски нельзя —
//! расшифровка упадёт на теге или на отсутствии «последнего» куска.

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use rand::{rngs::OsRng, RngCore};
use std::io::{Read, Write};
use zeroize::Zeroizing;

pub const KDF_ARGON2ID: u8 = 1;
pub const CIPHER_AES256_GCM: u8 = 1;
pub const SALT_LEN: usize = 16;
pub const TAG_LEN: usize = 16;
/// Префикс nonce потока: 12 байт nonce GCM = 7 + 4 (номер) + 1 (флаг).
pub const STREAM_NONCE_PREFIX_LEN: usize = 7;
/// Размер куска открытого текста в потоке.
pub const STREAM_CHUNK: usize = 1024 * 1024;

/// Параметры Argon2id по умолчанию: 64 МиБ, 3 прохода, 1 поток.
pub const DEFAULT_M_COST_KIB: u32 = 64 * 1024;
pub const DEFAULT_T_COST: u32 = 3;
pub const DEFAULT_P_COST: u32 = 1;

/// Чужой файл не должен заставить нас выделить гигабайты памяти или крутить
/// KDF минутами.
pub const MAX_M_COST_KIB: u32 = 1024 * 1024;
pub const MAX_T_COST: u32 = 16;
pub const MAX_P_COST: u32 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfParams {
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            m_cost_kib: DEFAULT_M_COST_KIB,
            t_cost: DEFAULT_T_COST,
            p_cost: DEFAULT_P_COST,
        }
    }
}

impl KdfParams {
    /// Параметры из чужого файла в разумных пределах.
    pub fn is_sane(&self) -> bool {
        self.m_cost_kib <= MAX_M_COST_KIB
            && self.t_cost != 0
            && self.t_cost <= MAX_T_COST
            && self.p_cost != 0
            && self.p_cost <= MAX_P_COST
    }
}

/// Длина заголовка с данными `magic` и длиной nonce.
pub fn header_len(magic_len: usize, nonce_len: usize) -> usize {
    magic_len + 1 + 1 + 4 * 3 + 1 + 1 + SALT_LEN + 1 + nonce_len
}

pub fn build_header(
    magic: &[u8],
    version: u8,
    params: KdfParams,
    salt: &[u8; SALT_LEN],
    nonce: &[u8],
) -> Vec<u8> {
    let mut header = Vec::with_capacity(header_len(magic.len(), nonce.len()));
    header.extend_from_slice(magic);
    header.push(version);
    header.push(KDF_ARGON2ID);
    header.extend_from_slice(&params.m_cost_kib.to_le_bytes());
    header.extend_from_slice(&params.t_cost.to_le_bytes());
    header.extend_from_slice(&params.p_cost.to_le_bytes());
    header.push(CIPHER_AES256_GCM);
    header.push(SALT_LEN as u8);
    header.extend_from_slice(salt);
    header.push(nonce.len() as u8);
    header.extend_from_slice(nonce);
    header
}

/// Почему заголовок не принят. Тексты сообщений — у вызывающего: у каждого
/// формата свои слова («файл настроек», «файл данных приложения»).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeaderError {
    /// Не наш magic.
    Foreign,
    /// Версия формата новее, чем понимает эта сборка.
    NewerVersion,
    /// Версия старше/неизвестна.
    UnknownVersion,
    /// Неизвестный KDF или шифр.
    UnknownAlgorithm,
    /// Порча или враждебные параметры — для пользователя «неверный пароль
    /// или файл повреждён».
    Corrupt,
}

pub struct ParsedHeader<'a> {
    /// Заголовок целиком (AAD).
    pub header: &'a [u8],
    pub params: KdfParams,
    pub salt: &'a [u8],
    pub nonce: &'a [u8],
    /// Всё после заголовка.
    pub body: &'a [u8],
}

fn read_u32(raw: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([raw[at], raw[at + 1], raw[at + 2], raw[at + 3]])
}

pub fn parse_header<'a>(
    blob: &'a [u8],
    magic: &[u8],
    version: u8,
    nonce_len: usize,
) -> Result<ParsedHeader<'a>, HeaderError> {
    if blob.len() < magic.len() || &blob[..magic.len()] != magic {
        return Err(HeaderError::Foreign);
    }
    if blob.len() < header_len(magic.len(), nonce_len) {
        return Err(HeaderError::Corrupt);
    }
    let mut at = magic.len();
    let found = blob[at];
    at += 1;
    if found != version {
        return Err(if found > version {
            HeaderError::NewerVersion
        } else {
            HeaderError::UnknownVersion
        });
    }
    if blob[at] != KDF_ARGON2ID {
        return Err(HeaderError::UnknownAlgorithm);
    }
    at += 1;
    let params = KdfParams {
        m_cost_kib: read_u32(blob, at),
        t_cost: read_u32(blob, at + 4),
        p_cost: read_u32(blob, at + 8),
    };
    at += 12;
    if !params.is_sane() {
        return Err(HeaderError::Corrupt);
    }
    if blob[at] != CIPHER_AES256_GCM {
        return Err(HeaderError::UnknownAlgorithm);
    }
    at += 1;
    if blob[at] as usize != SALT_LEN {
        return Err(HeaderError::Corrupt);
    }
    at += 1;
    let salt = &blob[at..at + SALT_LEN];
    at += SALT_LEN;
    if blob[at] as usize != nonce_len {
        return Err(HeaderError::Corrupt);
    }
    at += 1;
    let nonce = &blob[at..at + nonce_len];
    at += nonce_len;
    Ok(ParsedHeader {
        header: &blob[..at],
        params,
        salt,
        nonce,
        body: &blob[at..],
    })
}

/// Ключ AES-256 из пароля. `bad_params` — сообщение на случай, если
/// параметры не принял сам Argon2 (для пользователя это «файл повреждён»).
pub fn derive_key(
    password: &str,
    salt: &[u8],
    params: KdfParams,
    bad_params: &str,
) -> Result<Zeroizing<[u8; 32]>, String> {
    let argon_params = Params::new(params.m_cost_kib, params.t_cost, params.p_cost, Some(32))
        .map_err(|_| bad_params.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, &mut key[..])
        .map_err(|e| format!("Не удалось получить ключ из пароля: {e}"))?;
    Ok(key)
}

pub fn random_salt() -> [u8; SALT_LEN] {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    salt
}

fn stream_nonce(prefix: &[u8], counter: u32, last: bool) -> [u8; 12] {
    let mut nonce = [0u8; 12];
    nonce[..STREAM_NONCE_PREFIX_LEN].copy_from_slice(prefix);
    nonce[STREAM_NONCE_PREFIX_LEN..STREAM_NONCE_PREFIX_LEN + 4]
        .copy_from_slice(&counter.to_be_bytes());
    nonce[11] = u8::from(last);
    nonce
}

/// Читать, пока буфер не заполнится или не кончится поток.
fn fill(reader: &mut impl Read, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut done = 0;
    while done < buf.len() {
        match reader.read(&mut buf[done..]) {
            Ok(0) => break,
            Ok(n) => done += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(done)
}

/// Зашифровать поток. Пишет заголовок и куски в `writer`.
pub fn seal_stream(
    reader: &mut impl Read,
    writer: &mut impl Write,
    password: &str,
    params: KdfParams,
    magic: &[u8],
    version: u8,
) -> Result<(), String> {
    seal_stream_with_chunk(reader, writer, password, params, magic, version, STREAM_CHUNK)
}

fn seal_stream_with_chunk(
    reader: &mut impl Read,
    writer: &mut impl Write,
    password: &str,
    params: KdfParams,
    magic: &[u8],
    version: u8,
    chunk: usize,
) -> Result<(), String> {
    let salt = random_salt();
    let mut prefix = [0u8; STREAM_NONCE_PREFIX_LEN];
    OsRng.fill_bytes(&mut prefix);
    let header = build_header(magic, version, params, &salt, &prefix);
    let key = derive_key(password, &salt, params, "Неверные параметры шифрования.")?;
    let cipher = Aes256Gcm::new_from_slice(&key[..]).map_err(|e| e.to_string())?;
    let io = |e: std::io::Error| format!("Не удалось записать файл: {e}");
    writer.write_all(&header).map_err(io)?;

    // Читаем на один кусок вперёд, чтобы знать, какой кусок последний.
    let mut current = Zeroizing::new(vec![0u8; chunk]);
    let mut next = Zeroizing::new(vec![0u8; chunk]);
    let mut current_len = fill(reader, &mut current).map_err(|e| format!("Не удалось прочитать данные: {e}"))?;
    let mut counter: u32 = 0;
    loop {
        let next_len = if current_len == chunk {
            fill(reader, &mut next).map_err(|e| format!("Не удалось прочитать данные: {e}"))?
        } else {
            0
        };
        let last = next_len == 0;
        let nonce = stream_nonce(&prefix, counter, last);
        let sealed = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &current[..current_len],
                    aad: &header,
                },
            )
            .map_err(|_| "Не удалось зашифровать файл.".to_string())?;
        writer.write_all(&sealed).map_err(io)?;
        if last {
            break;
        }
        counter = counter
            .checked_add(1)
            .ok_or_else(|| "Файл слишком большой для шифрования.".to_string())?;
        std::mem::swap(&mut current, &mut next);
        current_len = next_len;
    }
    writer.flush().map_err(io)?;
    Ok(())
}

/// Ошибка расшифровки потока.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenStreamError {
    Header(HeaderError),
    /// Неверный пароль, порча или обрезанный файл — не различаем.
    WrongPasswordOrCorrupt,
    Io(String),
}

/// Расшифровать поток, записанный `seal_stream`. Открытый текст пишется в
/// `writer` по кускам: при ошибке на середине вызывающий обязан выбросить
/// уже записанное.
pub fn open_stream(
    reader: &mut impl Read,
    writer: &mut impl Write,
    password: &str,
    magic: &[u8],
    version: u8,
) -> Result<(), OpenStreamError> {
    open_stream_with_chunk(reader, writer, password, magic, version, STREAM_CHUNK)
}

fn open_stream_with_chunk(
    reader: &mut impl Read,
    writer: &mut impl Write,
    password: &str,
    magic: &[u8],
    version: u8,
    chunk: usize,
) -> Result<(), OpenStreamError> {
    let hlen = header_len(magic.len(), STREAM_NONCE_PREFIX_LEN);
    let mut header_buf = vec![0u8; hlen];
    let got = fill(reader, &mut header_buf).map_err(|e| OpenStreamError::Io(e.to_string()))?;
    if got < magic.len() || header_buf[..magic.len()] != *magic {
        return Err(OpenStreamError::Header(HeaderError::Foreign));
    }
    if got < hlen {
        return Err(OpenStreamError::WrongPasswordOrCorrupt);
    }
    let parsed = parse_header(&header_buf, magic, version, STREAM_NONCE_PREFIX_LEN)
        .map_err(OpenStreamError::Header)?;
    let key = derive_key(password, parsed.salt, parsed.params, "")
        .map_err(|_| OpenStreamError::WrongPasswordOrCorrupt)?;
    let cipher =
        Aes256Gcm::new_from_slice(&key[..]).map_err(|_| OpenStreamError::WrongPasswordOrCorrupt)?;
    let sealed_chunk = chunk + TAG_LEN;
    let mut current = vec![0u8; sealed_chunk];
    let mut next = vec![0u8; sealed_chunk];
    let mut current_len = fill(reader, &mut current).map_err(|e| OpenStreamError::Io(e.to_string()))?;
    let mut counter: u32 = 0;
    loop {
        if current_len < TAG_LEN {
            return Err(OpenStreamError::WrongPasswordOrCorrupt);
        }
        let next_len = if current_len == sealed_chunk {
            fill(reader, &mut next).map_err(|e| OpenStreamError::Io(e.to_string()))?
        } else {
            0
        };
        let last = next_len == 0;
        let nonce = stream_nonce(parsed.nonce, counter, last);
        let plain = Zeroizing::new(
            cipher
                .decrypt(
                    Nonce::from_slice(&nonce),
                    Payload {
                        msg: &current[..current_len],
                        aad: parsed.header,
                    },
                )
                .map_err(|_| OpenStreamError::WrongPasswordOrCorrupt)?,
        );
        writer
            .write_all(&plain)
            .map_err(|e| OpenStreamError::Io(e.to_string()))?;
        if last {
            break;
        }
        counter = counter
            .checked_add(1)
            .ok_or(OpenStreamError::WrongPasswordOrCorrupt)?;
        std::mem::swap(&mut current, &mut next);
        current_len = next_len;
    }
    writer.flush().map_err(|e| OpenStreamError::Io(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAGIC: &[u8] = b"TESTMAG\x01";

    fn light() -> KdfParams {
        KdfParams { m_cost_kib: 256, t_cost: 1, p_cost: 1 }
    }

    fn seal_small(plain: &[u8], password: &str, chunk: usize) -> Vec<u8> {
        let mut out = Vec::new();
        seal_stream_with_chunk(&mut &plain[..], &mut out, password, light(), MAGIC, 1, chunk).unwrap();
        out
    }

    fn open_small(sealed: &[u8], password: &str, chunk: usize) -> Result<Vec<u8>, OpenStreamError> {
        let mut out = Vec::new();
        open_stream_with_chunk(&mut &sealed[..], &mut out, password, MAGIC, 1, chunk)?;
        Ok(out)
    }

    #[test]
    fn stream_round_trip_various_sizes() {
        for len in [0usize, 1, 15, 16, 17, 32, 33, 100] {
            let plain: Vec<u8> = (0..len).map(|i| (i * 7) as u8).collect();
            let sealed = seal_small(&plain, "correct horse", 16);
            assert_eq!(open_small(&sealed, "correct horse", 16).unwrap(), plain, "len {len}");
        }
    }

    #[test]
    fn stream_default_chunk_round_trip() {
        let plain = vec![0xABu8; STREAM_CHUNK + 5];
        let mut sealed = Vec::new();
        seal_stream(&mut &plain[..], &mut sealed, "pw-12345", light(), MAGIC, 1).unwrap();
        let mut out = Vec::new();
        open_stream(&mut &sealed[..], &mut out, "pw-12345", MAGIC, 1).unwrap();
        assert_eq!(out, plain);
    }

    #[test]
    fn stream_wrong_password() {
        let sealed = seal_small(b"secret data", "correct horse", 16);
        assert_eq!(
            open_small(&sealed, "wrong horse", 16).unwrap_err(),
            OpenStreamError::WrongPasswordOrCorrupt
        );
    }

    #[test]
    fn stream_truncation_detected() {
        let plain = vec![7u8; 64];
        let sealed = seal_small(&plain, "pw", 16);
        // Отрезали последний кусок целиком: предпоследний не помечен как последний.
        let cut = sealed.len() - (16 + TAG_LEN);
        assert_eq!(
            open_small(&sealed[..cut], "pw", 16).unwrap_err(),
            OpenStreamError::WrongPasswordOrCorrupt
        );
        // Отрезали хвост куска.
        assert!(open_small(&sealed[..sealed.len() - 3], "pw", 16).is_err());
    }

    #[test]
    fn stream_header_authenticated_and_foreign_rejected() {
        let sealed = seal_small(b"abc", "pw", 16);
        let mut tampered = sealed.clone();
        let at = MAGIC.len() + 2 + 12 + 2; // первый байт соли
        tampered[at] ^= 1;
        assert!(open_small(&tampered, "pw", 16).is_err());
        assert_eq!(
            open_small(b"PK\x03\x04whatever-zip-data-here-long-enough", "pw", 16).unwrap_err(),
            OpenStreamError::Header(HeaderError::Foreign)
        );
        let mut newer = sealed.clone();
        newer[MAGIC.len()] = 9;
        assert_eq!(
            open_small(&newer, "pw", 16).unwrap_err(),
            OpenStreamError::Header(HeaderError::NewerVersion)
        );
    }

    #[test]
    fn hostile_params_rejected() {
        let salt = [1u8; SALT_LEN];
        let params = KdfParams { m_cost_kib: u32::MAX, t_cost: 1, p_cost: 1 };
        let header = build_header(MAGIC, 1, params, &salt, &[0u8; 7]);
        assert_eq!(
            parse_header(&header, MAGIC, 1, 7).err(),
            Some(HeaderError::Corrupt)
        );
    }
}
