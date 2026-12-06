//! Перенос Signum на другой компьютер: файл `.signum`.
//!
//! В файл уходит всё, без чего на новом компьютере пришлось бы входить заново:
//! настройки, список Apple ID и выбранный аккаунт, живая сессия ipatool
//! (`~/.ipatool` целиком: account, cookies, состояние ADI и прочее), копии
//! сессий каждого Apple ID, случайный ключ `--keychain-passphrase`, которым эти
//! сессии зашифрованы, пароли и cookie истории покупок и смены страны,
//! сохранённые сертификаты подписи с паролями.
//!
//! Всё, что на этой машине защищено привязанным к ней ключом (Credential
//! Manager / связка ключей, мастер-ключ history-secrets), при экспорте
//! расшифровывается, а при импорте снова кладётся через те же функции, что
//! пишут эти секреты в обычной работе, — то есть защищается уже ключами нового
//! компьютера.
//!
//! Формат файла (все числа little-endian):
//!
//! ```text
//! magic    "SIGNUM\x01"          7 байт
//! version  u8 = 1
//! kdf      u8 = 1                Argon2id v0x13
//! m_cost   u32                   КиБ (65536 = 64 МиБ)
//! t_cost   u32                   3
//! p_cost   u32                   1
//! cipher   u8 = 1                AES-256-GCM
//! salt     u8 длина (16) + байты  OsRng
//! nonce    u8 длина (12) + байты  OsRng
//! ciphertext || tag(16)
//! ```
//!
//! Заголовок целиком (всё до шифртекста) — AAD для AES-GCM: подмена параметров
//! KDF, соли или версии ломает проверку тега так же, как порча шифртекста.
//! Открытый текст — deflate(JSON `Bundle`). Ключ и пароль затираются
//! (`zeroize`) сразу после использования; открытый текст на диск не пишется
//! никогда, временных файлов нет.

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use zeroize::{Zeroize, Zeroizing};

use crate::{AppCache, AppSettings, AppState, JobStatus};

const MAGIC: &[u8; 7] = b"SIGNUM\x01";
const FORMAT_VERSION: u8 = 1;
const KDF_ARGON2ID: u8 = 1;
const CIPHER_AES256_GCM: u8 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;

/// Параметры Argon2id по умолчанию: 64 МиБ, 3 прохода, 1 поток.
pub const DEFAULT_M_COST_KIB: u32 = 64 * 1024;
pub const DEFAULT_T_COST: u32 = 3;
pub const DEFAULT_P_COST: u32 = 1;

/// Чужой файл не должен заставить нас выделить гигабайты памяти или крутить
/// KDF минутами.
const MAX_M_COST_KIB: u32 = 1024 * 1024;
const MAX_T_COST: u32 = 16;
const MAX_P_COST: u32 = 8;
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PLAIN_BYTES: u64 = 1024 * 1024 * 1024;
/// Один файл из `~/.ipatool` или папки аккаунтов; больше — не сессия.
const MAX_EXPORTED_FILE: u64 = 32 * 1024 * 1024;

pub const MIN_PASSWORD_CHARS: usize = 8;
const WRONG_PASSWORD: &str = "Неверный пароль или файл повреждён";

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

fn header_len() -> usize {
    MAGIC.len() + 1 + 1 + 4 * 3 + 1 + 1 + SALT_LEN + 1 + NONCE_LEN
}

fn build_header(params: KdfParams, salt: &[u8; SALT_LEN], nonce: &[u8; NONCE_LEN]) -> Vec<u8> {
    let mut header = Vec::with_capacity(header_len());
    header.extend_from_slice(MAGIC);
    header.push(FORMAT_VERSION);
    header.push(KDF_ARGON2ID);
    header.extend_from_slice(&params.m_cost_kib.to_le_bytes());
    header.extend_from_slice(&params.t_cost.to_le_bytes());
    header.extend_from_slice(&params.p_cost.to_le_bytes());
    header.push(CIPHER_AES256_GCM);
    header.push(SALT_LEN as u8);
    header.extend_from_slice(salt);
    header.push(NONCE_LEN as u8);
    header.extend_from_slice(nonce);
    header
}

struct ParsedHeader<'a> {
    header: &'a [u8],
    params: KdfParams,
    salt: &'a [u8],
    nonce: &'a [u8],
    ciphertext: &'a [u8],
}

fn read_u32(raw: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([raw[at], raw[at + 1], raw[at + 2], raw[at + 3]])
}

fn parse_header(blob: &[u8]) -> Result<ParsedHeader<'_>, String> {
    if blob.len() < MAGIC.len() || &blob[..MAGIC.len()] != MAGIC {
        return Err("Это не файл настроек Signum.".into());
    }
    if blob.len() < header_len() + TAG_LEN {
        return Err(WRONG_PASSWORD.into());
    }
    let mut at = MAGIC.len();
    let version = blob[at];
    at += 1;
    if version != FORMAT_VERSION {
        return Err(if version > FORMAT_VERSION {
            "Файл создан более новой версией Signum. Обновите приложение.".into()
        } else {
            "Неизвестная версия файла настроек Signum.".into()
        });
    }
    if blob[at] != KDF_ARGON2ID {
        return Err("Файл настроек Signum зашифрован неизвестным способом.".into());
    }
    at += 1;
    let params = KdfParams {
        m_cost_kib: read_u32(blob, at),
        t_cost: read_u32(blob, at + 4),
        p_cost: read_u32(blob, at + 8),
    };
    at += 12;
    if params.m_cost_kib > MAX_M_COST_KIB
        || params.t_cost == 0
        || params.t_cost > MAX_T_COST
        || params.p_cost == 0
        || params.p_cost > MAX_P_COST
    {
        return Err(WRONG_PASSWORD.into());
    }
    if blob[at] != CIPHER_AES256_GCM {
        return Err("Файл настроек Signum зашифрован неизвестным способом.".into());
    }
    at += 1;
    if blob[at] as usize != SALT_LEN {
        return Err(WRONG_PASSWORD.into());
    }
    at += 1;
    let salt = &blob[at..at + SALT_LEN];
    at += SALT_LEN;
    if blob[at] as usize != NONCE_LEN {
        return Err(WRONG_PASSWORD.into());
    }
    at += 1;
    let nonce = &blob[at..at + NONCE_LEN];
    at += NONCE_LEN;
    Ok(ParsedHeader {
        header: &blob[..at],
        params,
        salt,
        nonce,
        ciphertext: &blob[at..],
    })
}

fn derive_key(password: &str, salt: &[u8], params: KdfParams) -> Result<Zeroizing<[u8; 32]>, String> {
    let argon_params = Params::new(params.m_cost_kib, params.t_cost, params.p_cost, Some(32))
        .map_err(|_| WRONG_PASSWORD.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, &mut key[..])
        .map_err(|e| format!("Не удалось получить ключ из пароля: {e}"))?;
    Ok(key)
}

/// Сжать и зашифровать открытый текст. `params` — параметры Argon2id
/// (в приложении всегда `KdfParams::default()`, в тестах облегчённые).
pub fn seal(plain: &[u8], password: &str, params: KdfParams) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);
    let header = build_header(params, &salt, &nonce);

    let mut encoder = flate2::write::DeflateEncoder::new(
        Vec::with_capacity(plain.len() / 2 + 64),
        flate2::Compression::best(),
    );
    encoder
        .write_all(plain)
        .map_err(|e| format!("Не удалось сжать данные: {e}"))?;
    let compressed = Zeroizing::new(
        encoder
            .finish()
            .map_err(|e| format!("Не удалось сжать данные: {e}"))?,
    );

    let key = derive_key(password, &salt, params)?;
    let cipher = Aes256Gcm::new_from_slice(&key[..]).map_err(|e| e.to_string())?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: compressed.as_slice(),
                aad: &header,
            },
        )
        .map_err(|_| "Не удалось зашифровать файл.".to_string())?;
    let mut out = header;
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// Расшифровать и распаковать. Любая ошибка ключа, тега или распаковки —
/// одно и то же сообщение: по нему нельзя отличить неверный пароль от порчи.
pub fn open(blob: &[u8], password: &str) -> Result<Zeroizing<Vec<u8>>, String> {
    let parsed = parse_header(blob)?;
    let key = derive_key(password, parsed.salt, parsed.params)?;
    let cipher = Aes256Gcm::new_from_slice(&key[..]).map_err(|e| e.to_string())?;
    let compressed = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(parsed.nonce),
                Payload {
                    msg: parsed.ciphertext,
                    aad: parsed.header,
                },
            )
            .map_err(|_| WRONG_PASSWORD.to_string())?,
    );
    let mut plain = Zeroizing::new(Vec::new());
    flate2::read::DeflateDecoder::new(compressed.as_slice())
        .take(MAX_PLAIN_BYTES)
        .read_to_end(&mut plain)
        .map_err(|_| WRONG_PASSWORD.to_string())?;
    Ok(plain)
}

// ---------------------------------------------------------------------------
// Содержимое файла
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BundleFile {
    /// "ipatool" — `~/.ipatool`, "accounts" — копии сессий по Apple ID,
    /// "certs" — сохранённые сертификаты подписи.
    area: String,
    /// Относительный путь через `/`.
    path: String,
    /// base64.
    data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BundleHistory {
    email: String,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    session: Option<HashMap<String, String>>,
    #[serde(default)]
    region_session: Option<crate::apple_history::AccountAuthSession>,
    #[serde(default)]
    apps_cache: Option<crate::history_secrets::HistoryAppsCache>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BundleCertPassword {
    name: String,
    password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Bundle {
    format: u32,
    created_at: u64,
    app_version: String,
    source_os: String,
    settings: serde_json::Value,
    cache: serde_json::Value,
    #[serde(default)]
    random_passphrase: Option<String>,
    #[serde(default)]
    files: Vec<BundleFile>,
    #[serde(default)]
    history: Vec<BundleHistory>,
    #[serde(default)]
    cert_passwords: Vec<BundleCertPassword>,
    #[serde(default)]
    temporary_region: Option<serde_json::Value>,
}

impl Drop for Bundle {
    fn drop(&mut self) {
        // Лучшее, что можно сделать для строк внутри serde-структур: затереть
        // самые чувствительные из них.
        if let Some(value) = self.random_passphrase.as_mut() {
            value.zeroize();
        }
        for file in &mut self.files {
            file.data.zeroize();
        }
        for entry in &mut self.history {
            if let Some(value) = entry.password.as_mut() {
                value.zeroize();
            }
        }
        for entry in &mut self.cert_passwords {
            entry.password.zeroize();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignumFileSummary {
    created_at: u64,
    app_version: String,
    source_os: String,
    accounts: Vec<String>,
    active_account: Option<String>,
    /// Файлов живой сессии ipatool.
    session_files: usize,
    /// Apple ID с сохранённой копией сессии.
    saved_sessions: usize,
    /// Apple ID с паролем/сессией истории покупок.
    history_accounts: usize,
    certificates: usize,
    has_keychain_passphrase: bool,
    keychain_mode: String,
}

fn summarize(bundle: &Bundle) -> SignumFileSummary {
    let accounts: Vec<String> = bundle
        .cache
        .get("apple_accounts")
        .and_then(|value| value.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|entry| entry.get("email").and_then(|v| v.as_str()))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let active_account = bundle
        .cache
        .get("active_account_email")
        .and_then(|value| value.as_str())
        .map(str::to_string);
    let saved: BTreeSet<&str> = bundle
        .files
        .iter()
        .filter(|file| file.area == "accounts")
        .filter_map(|file| file.path.split('/').next())
        .collect();
    let certs: BTreeSet<&str> = bundle
        .files
        .iter()
        .filter(|file| file.area == "certs")
        .filter_map(|file| file.path.split('/').next())
        .collect();
    SignumFileSummary {
        created_at: bundle.created_at,
        app_version: bundle.app_version.clone(),
        source_os: bundle.source_os.clone(),
        accounts,
        active_account,
        session_files: bundle.files.iter().filter(|f| f.area == "ipatool").count(),
        saved_sessions: saved.len(),
        history_accounts: bundle
            .history
            .iter()
            .filter(|h| h.password.is_some() || h.session.is_some() || h.region_session.is_some())
            .count(),
        certificates: certs.len(),
        has_keychain_passphrase: bundle.random_passphrase.is_some(),
        keychain_mode: bundle
            .settings
            .get("ipatool_keychain_mode")
            .and_then(|v| v.as_str())
            .unwrap_or("random")
            .to_string(),
    }
}

// ---------------------------------------------------------------------------
// Файлы на диске
// ---------------------------------------------------------------------------

/// Разобрать относительный путь из файла. Только обычные компоненты: ни
/// `..`, ни корня, ни буквы диска — чужой файл не должен писать мимо папки.
fn safe_relative(path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.contains('\\') || path.contains('\0') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in path.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains(':') {
            return None;
        }
        let parsed = Path::new(part);
        let mut components = parsed.components();
        match (components.next(), components.next()) {
            (Some(Component::Normal(_)), None) => out.push(part),
            _ => return None,
        }
    }
    Some(out)
}

fn skip_ipatool_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".lock") || lower.ends_with(".tmp") || lower.ends_with(".log")
}

fn collect_dir(root: &Path, area: &str, out: &mut Vec<BundleFile>) -> Result<(), String> {
    fn walk(
        root: &Path,
        dir: &Path,
        area: &str,
        out: &mut Vec<BundleFile>,
    ) -> Result<(), String> {
        let Ok(entries) = fs::read_dir(dir) else {
            return Ok(());
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if meta.is_dir() {
                walk(root, &path, area, out)?;
                continue;
            }
            if !meta.is_file() || meta.len() > MAX_EXPORTED_FILE || skip_ipatool_name(name) {
                continue;
            }
            let Ok(relative) = path.strip_prefix(root) else {
                continue;
            };
            let parts: Vec<String> = relative
                .components()
                .filter_map(|c| match c {
                    Component::Normal(part) => part.to_str().map(str::to_string),
                    _ => None,
                })
                .collect();
            let rel = parts.join("/");
            if safe_relative(&rel).is_none() {
                continue;
            }
            let raw = Zeroizing::new(
                fs::read(&path).map_err(|e| format!("Не удалось прочитать {}: {e}", path.display()))?,
            );
            out.push(BundleFile {
                area: area.to_string(),
                path: rel,
                data: B64.encode(raw.as_slice()),
            });
        }
        Ok(())
    }
    if root.is_dir() {
        walk(root, root, area, out)?;
    }
    Ok(())
}

/// Записать файл через временный рядом и переименование: при сбое на месте
/// остаётся либо старый файл, либо новый целиком.
fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Неверный путь: {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| format!("Не удалось создать {}: {e}", parent.display()))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp = parent.join(format!(".{name}.signum-import-{}", uuid::Uuid::new_v4().simple()));
    let result = (|| {
        let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        file.write_all(data).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        fs::rename(&tmp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| format!("Не удалось записать {}: {e}", path.display()))
}

fn write_bundle_files(bundle: &Bundle, area: &str, root: &Path) -> Result<usize, String> {
    let mut written = 0;
    for file in bundle.files.iter().filter(|f| f.area == area) {
        let Some(relative) = safe_relative(&file.path) else {
            return Err("Файл настроек Signum повреждён: недопустимый путь внутри.".into());
        };
        let data = Zeroizing::new(
            B64.decode(file.data.as_bytes())
                .map_err(|_| "Файл настроек Signum повреждён.".to_string())?,
        );
        write_atomic(&root.join(relative), &data)?;
        written += 1;
    }
    Ok(written)
}

// ---------------------------------------------------------------------------
// Сбор и разбор
// ---------------------------------------------------------------------------

fn source_os() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

/// Случайный ключ ipatool, если он уже есть, — без создания нового.
fn existing_random_passphrase() -> Option<String> {
    if let Ok(guard) = crate::CACHED_IPATOOL_PASSPHRASE.lock() {
        if let Some(value) = guard.as_ref().filter(|v| crate::is_usable_passphrase(v)) {
            return Some(value.trim().to_string());
        }
    }
    if let Ok(entry) = crate::ipatool_passphrase_entry() {
        if let Ok(value) = entry.get_password() {
            if crate::is_usable_passphrase(&value) {
                return Some(value.trim().to_string());
            }
        }
    }
    crate::read_passphrase_from_file()
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

fn collect_bundle(app: &AppHandle) -> Result<Bundle, String> {
    let settings = crate::load_settings(app)?;
    let random_passphrase = if settings.ipatool_keychain_mode == "random" {
        Some(crate::get_or_create_random_passphrase()?)
    } else {
        existing_random_passphrase()
    };

    let mut cache = crate::load_cache(app);
    cache.pending_jobs.clear();

    let mut files = Vec::new();
    if let Some(dir) = crate::ipatool_data_dir() {
        collect_dir(&dir, "ipatool", &mut files)?;
    }
    let config = config_dir(app)?;
    collect_dir(&config.join("accounts"), "accounts", &mut files)?;
    collect_dir(&crate::apple_signing::saved_certs_dir(&config), "certs", &mut files)?;

    let mut emails: BTreeSet<String> = cache
        .apple_accounts
        .iter()
        .map(|account| crate::normalize_account_email(&account.email))
        .collect();
    if let Some(active) = cache.active_account_email.as_deref() {
        emails.insert(crate::normalize_account_email(active));
    }
    emails.retain(|email| !email.is_empty());
    let history = emails
        .into_iter()
        .map(|email| BundleHistory {
            password: crate::history_secrets::load_history_password(&email),
            session: crate::history_secrets::load_history_session(&email),
            region_session: crate::history_secrets::load_region_session(&email),
            apps_cache: crate::history_secrets::load_history_apps_cache(&email),
            email,
        })
        .collect();

    let cert_passwords = crate::apple_signing::list_custom_certs(&config)
        .into_iter()
        .filter_map(|cert| {
            crate::apple_signing::get_custom_cert_password(&cert.name)
                .map(|password| BundleCertPassword { name: cert.name, password })
        })
        .collect();

    let temporary_region = crate::temporary_region_path(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(crate::strip_utf8_bom(&raw)).ok());

    Ok(Bundle {
        format: 1,
        created_at: crate::now(),
        app_version: crate::APP_VERSION.to_string(),
        source_os: source_os(),
        settings: serde_json::to_value(&settings).map_err(|e| e.to_string())?,
        cache: serde_json::to_value(&cache).map_err(|e| e.to_string())?,
        random_passphrase,
        files,
        history,
        cert_passwords,
        temporary_region,
    })
}

fn parse_bundle(plain: &[u8]) -> Result<Bundle, String> {
    let bundle: Bundle =
        serde_json::from_slice(plain).map_err(|_| "Файл настроек Signum повреждён.".to_string())?;
    if bundle.format != 1 {
        return Err("Файл создан более новой версией Signum. Обновите приложение.".into());
    }
    for file in &bundle.files {
        if !matches!(file.area.as_str(), "ipatool" | "accounts" | "certs")
            || safe_relative(&file.path).is_none()
        {
            return Err("Файл настроек Signum повреждён: недопустимый путь внутри.".into());
        }
    }
    Ok(bundle)
}

fn read_signum_file(path: &str) -> Result<Vec<u8>, String> {
    let path = PathBuf::from(path.trim());
    let meta = fs::metadata(&path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("Файл слишком большой для файла настроек Signum.".into());
    }
    fs::read(&path).map_err(|e| format!("Не удалось прочитать файл: {e}"))
}

async fn decrypt_file(path: String, password: Zeroizing<String>) -> Result<Bundle, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let blob = read_signum_file(&path)?;
        let plain = open(&blob, password.as_str())?;
        parse_bundle(&plain)
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn lock_ipatool(state: &AppState) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
    tokio::time::timeout(Duration::from_secs(15), state.ipatool_lock.lock())
        .await
        .map_err(|_| {
            "Signum сейчас работает с Apple ID (вход или загрузка). Дождитесь окончания и повторите.".to_string()
        })
}

async fn ensure_no_running_jobs(state: &AppState) -> Result<(), String> {
    let jobs_busy = state
        .jobs
        .lock()
        .await
        .values()
        .any(|job| matches!(job.status, JobStatus::Queued | JobStatus::Running));
    let current_busy = state.queue.current.lock().await.is_some();
    let pending_busy = !state.queue.pending.lock().await.is_empty();
    if jobs_busy || current_busy || pending_busy {
        return Err(
            "Идёт загрузка или установка. Дождитесь окончания или отмените её, затем повторите импорт."
                .into(),
        );
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Команды
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn export_signum_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    password: String,
) -> Result<SignumFileSummary, String> {
    let password = Zeroizing::new(password);
    if password.chars().count() < MIN_PASSWORD_CHARS {
        return Err(format!("Пароль должен быть не короче {MIN_PASSWORD_CHARS} символов."));
    }
    let target = PathBuf::from(path.trim());
    if target.as_os_str().is_empty() {
        return Err("Не выбран файл для сохранения.".into());
    }
    let target = if target.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("signum")) {
        target
    } else {
        target.with_extension("signum")
    };

    let bundle = {
        let _guard = lock_ipatool(&state).await?;
        // Живая сессия активного аккаунта — ещё и в его копию: после переноса
        // переключение на него и обратно не должно терять свежие cookie.
        if let Some(active) = crate::active_account_email(&app) {
            let _ = crate::backup_ipatool_session_for_account(&app, &active);
        }
        collect_bundle(&app)?
    };
    let summary = summarize(&bundle);
    let plain = Zeroizing::new(serde_json::to_vec(&bundle).map_err(|e| e.to_string())?);
    drop(bundle);

    let sealed = tauri::async_runtime::spawn_blocking(move || {
        seal(&plain, password.as_str(), KdfParams::default())
    })
    .await
    .map_err(|e| e.to_string())??;
    write_atomic(&target, &sealed)?;
    crate::ipatool_debug_log(&format!(
        "settings export: {} accounts, {} ipatool files",
        summary.accounts.len(),
        summary.session_files
    ));
    Ok(summary)
}

/// Проверить пароль и показать, что в файле, ничего не меняя.
#[tauri::command]
pub async fn inspect_signum_file(path: String, password: String) -> Result<SignumFileSummary, String> {
    let bundle = decrypt_file(path, Zeroizing::new(password)).await?;
    Ok(summarize(&bundle))
}

#[tauri::command]
pub async fn import_signum_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    password: String,
) -> Result<SignumFileSummary, String> {
    ensure_no_running_jobs(&state).await?;
    let bundle = decrypt_file(path, Zeroizing::new(password)).await?;
    let summary = summarize(&bundle);

    let imported_settings: AppSettings = serde_json::from_value(bundle.settings.clone())
        .map_err(|_| "Файл настроек Signum повреждён: не читаются настройки.".to_string())?;
    let mut imported_cache: AppCache = serde_json::from_value(bundle.cache.clone())
        .map_err(|_| "Файл настроек Signum повреждён: не читается список аккаунтов.".to_string())?;

    let _guard = lock_ipatool(&state).await?;
    // Пока ждали замок, могла начаться загрузка.
    ensure_no_running_jobs(&state).await?;

    let config = config_dir(&app)?;
    let current_cache = crate::load_cache(&app);

    // 1. Сессия ipatool: старые файлы сессии прочь (это же гасит висящий
    //    вход), затем файлы из переноса.
    // Незавершённый вход (ждёт код 2FA) относится к прежнему аккаунту.
    if let Ok(mut engines) = state.login_2fa_engine.lock() {
        engines.clear();
    }
    crate::reset_ipatool_local_store();
    if let Some(dir) = crate::ipatool_data_dir() {
        write_bundle_files(&bundle, "ipatool", &dir)?;
    }

    // 2. Копии сессий по Apple ID и всё, что Signum хранит для прежних
    //    аккаунтов этого компьютера, — заменяются целиком.
    for account in &current_cache.apple_accounts {
        crate::history_secrets::delete_all_history_secrets(&account.email);
        crate::history_secrets::delete_region_session(&account.email);
        if let Ok(path) = crate::account_catalog_cache_path(&app, &account.email) {
            let _ = fs::remove_file(path);
        }
    }
    let accounts_dir = config.join("accounts");
    if accounts_dir.exists() {
        fs::remove_dir_all(&accounts_dir)
            .map_err(|e| format!("Не удалось очистить сохранённые сессии: {e}"))?;
    }
    write_bundle_files(&bundle, "accounts", &accounts_dir)?;

    // 3. Ключ ipatool: на новом компьютере — в его Credential Manager /
    //    связку ключей и в запасной файл, как при обычном создании.
    if let Some(passphrase) = bundle.random_passphrase.as_deref() {
        if crate::is_usable_passphrase(passphrase) {
            crate::persist_random_passphrase(passphrase.trim())?;
            crate::cache_ipatool_passphrase(passphrase.trim().to_string());
        }
    } else if let Ok(mut guard) = crate::CACHED_IPATOOL_PASSPHRASE.lock() {
        *guard = None;
    }

    // 4. Список аккаунтов и выбранный аккаунт — из файла. Очередь заданий
    //    с прошлого компьютера не переносится.
    imported_cache.pending_jobs.clear();
    if imported_cache.known_app_ids.is_empty() {
        imported_cache.known_app_ids = current_cache.known_app_ids.clone();
    }
    let raw_cache = serde_json::to_string_pretty(&imported_cache).map_err(|e| e.to_string())?;
    write_atomic(&crate::cache_path(&app)?, raw_cache.as_bytes())?;

    // 5. Пароли и cookie истории покупок — шифруются мастер-ключом этого
    //    компьютера.
    for entry in &bundle.history {
        if let Some(password) = entry.password.as_deref() {
            let _ = crate::history_secrets::store_history_password(&entry.email, password);
        }
        if let Some(session) = entry.session.as_ref() {
            let _ = crate::history_secrets::store_history_session(&entry.email, session);
        }
        if let Some(session) = entry.region_session.as_ref() {
            let _ = crate::history_secrets::store_region_session(&entry.email, session);
        }
        if let Some(cache) = entry.apps_cache.as_ref() {
            let _ = crate::history_secrets::store_history_apps_cache(cache);
        }
    }

    // 6. Сертификаты подписи — добавляются к имеющимся (одноимённые
    //    заменяются), пароли — в хранилище этого компьютера.
    write_bundle_files(&bundle, "certs", &crate::apple_signing::saved_certs_dir(&config))?;
    for entry in &bundle.cert_passwords {
        let _ = crate::apple_signing::set_custom_cert_password(&entry.name, &entry.password);
    }

    // 7. Временная смена страны.
    if let Ok(path) = crate::temporary_region_path(&app) {
        match bundle.temporary_region.as_ref() {
            Some(value) => {
                let raw = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
                write_atomic(&path, raw.as_bytes())?;
            }
            None => {
                let _ = fs::remove_file(path);
            }
        }
    }

    // 8. Настройки — последними и через обычное сохранение: оно применяет
    //    прокси, автозапуск и прочее. Папки с прошлого компьютера, которых
    //    здесь не создать, заменяются папками по умолчанию.
    let mut settings = imported_settings;
    let defaults = crate::default_settings(&app)?;
    if settings.downloads_dir.trim().is_empty() || fs::create_dir_all(&settings.downloads_dir).is_err() {
        settings.downloads_dir = defaults.downloads_dir.clone();
    }
    if settings.exports_dir.trim().is_empty() || fs::create_dir_all(&settings.exports_dir).is_err() {
        settings.exports_dir = defaults.exports_dir.clone();
    }
    if settings.ipatool_keychain_mode == "random" && bundle.random_passphrase.is_none() {
        // Без ключа сессии из файла не расшифровать — новый ключ создастся
        // при сохранении, а войти придётся заново.
        crate::ipatool_debug_log("settings import: random keychain mode without passphrase");
    }
    // save_settings берёт список замороженных приложений из файла на диске,
    // а не из переданных настроек, — поэтому файл кладём заранее.
    let raw_settings = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    write_atomic(&crate::settings_path(&app)?, raw_settings.as_bytes())?;
    crate::save_settings(app.clone(), settings)?;

    crate::auth_cache::invalidate_all();
    crate::sanitize_ipatool_session_files();
    crate::clear_account_version_cache(&state);
    crate::ipatool_debug_log(&format!(
        "settings import: {} accounts, {} ipatool files",
        summary.accounts.len(),
        summary.session_files
    ));
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn light() -> KdfParams {
        KdfParams {
            m_cost_kib: 256,
            t_cost: 1,
            p_cost: 1,
        }
    }

    #[test]
    fn round_trip() {
        let plain = b"{\"hello\":\"signum\"}".repeat(100);
        let sealed = seal(&plain, "correct horse", light()).unwrap();
        assert_eq!(&sealed[..7], MAGIC);
        let opened = open(&sealed, "correct horse").unwrap();
        assert_eq!(opened.as_slice(), plain.as_slice());
    }

    #[test]
    fn default_params_round_trip() {
        let sealed = seal(b"payload", "password123", KdfParams::default()).unwrap();
        assert_eq!(open(&sealed, "password123").unwrap().as_slice(), b"payload");
    }

    #[test]
    fn wrong_password() {
        let sealed = seal(b"secret", "correct horse", light()).unwrap();
        assert_eq!(open(&sealed, "wrong horse!").unwrap_err(), WRONG_PASSWORD);
    }

    #[test]
    fn tampered_ciphertext_byte() {
        let mut sealed = seal(b"secret secret secret", "correct horse", light()).unwrap();
        let last = sealed.len() - 1;
        sealed[last] ^= 0x01;
        assert_eq!(open(&sealed, "correct horse").unwrap_err(), WRONG_PASSWORD);
        let mut sealed = seal(b"secret secret secret", "correct horse", light()).unwrap();
        let mid = header_len() + 2;
        sealed[mid] ^= 0x80;
        assert_eq!(open(&sealed, "correct horse").unwrap_err(), WRONG_PASSWORD);
    }

    #[test]
    fn tampered_header_is_authenticated() {
        let sealed = seal(b"secret", "correct horse", light()).unwrap();
        // Соль: другой ключ.
        let mut salted = sealed.clone();
        salted[MAGIC.len() + 2 + 12 + 2] ^= 0x01;
        assert_eq!(open(&salted, "correct horse").unwrap_err(), WRONG_PASSWORD);
        // Nonce: тот же ключ, но другой AAD и nonce.
        let mut nonced = sealed.clone();
        nonced[header_len() - 1] ^= 0x01;
        assert_eq!(open(&nonced, "correct horse").unwrap_err(), WRONG_PASSWORD);
    }

    #[test]
    fn not_a_signum_file() {
        assert!(open(b"PK\x03\x04 zip", "whatever1").unwrap_err().contains("не файл"));
        let mut sealed = seal(b"x", "correct horse", light()).unwrap();
        sealed[MAGIC.len()] = 9;
        assert!(open(&sealed, "correct horse").unwrap_err().contains("новой версией"));
    }

    #[test]
    fn hostile_kdf_params_rejected() {
        let mut sealed = seal(b"x", "correct horse", light()).unwrap();
        let at = MAGIC.len() + 2;
        sealed[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(open(&sealed, "correct horse").unwrap_err(), WRONG_PASSWORD);
    }

    #[test]
    fn relative_paths() {
        assert!(safe_relative("account").is_some());
        assert!(safe_relative("keyring/account").is_some());
        assert!(safe_relative("../x").is_none());
        assert!(safe_relative("a/../../x").is_none());
        assert!(safe_relative("/etc/passwd").is_none());
        assert!(safe_relative("C:/Windows").is_none());
        assert!(safe_relative("a\\b").is_none());
        assert!(safe_relative("").is_none());
        assert!(safe_relative("a//b").is_none());
    }
}
