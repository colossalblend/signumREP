//! Своя папка движка ipatool для Signum и перенос аккаунтов из IPA_Downloader.
//!
//! Движок ipatool-cpp хранит сессию в `<дом>/.ipatool` (`account`, `cookies`,
//! `adi-state`), а дом берёт только из `USERPROFILE`/`HOME` процесса
//! (main.cpp, `home_dir`). Раньше Signum и IPA_Downloader делили один и тот же
//! `~/.ipatool`: Signum шифрует `account` своим случайным ключом
//! (`--keychain-passphrase`), IPA_Downloader — пустым. Вход в одной программе
//! перезаписывал файл, вторая не могла его прочитать и стирала сессию
//! («аккаунт вылетел»).
//!
//! Теперь движку, запущенному из Signum, дом подменяется на
//! `<app_local_data_dir>/engine-home`, и Signum в общий `~/.ipatool` больше не
//! пишет никогда. Привязка шифрования к машине (hwid.cpp) от переменных
//! окружения не зависит, поэтому файлы из общей папки открываются и здесь.
//!
//! Перенос из IPA_Downloader только читает `~/.ipatool`: аккаунт остаётся
//! рабочим в IPA_Downloader, а в Signum попадает копия, перешифрованная ключом
//! Signum.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

const APP_IDENTIFIER: &str = "pw.appbank.signum";
const ENGINE_HOME_DIR: &str = "engine-home";
/// Переезд из общего `~/.ipatool` делается один раз.
const MIGRATION_MARKER: &str = ".migrated-from-shared-v1";
/// Файлы сессии движка, которые переезжают вместе.
const SESSION_FILES: [&str; 5] = [
    "account",
    "cookies",
    "adi-state",
    crate::LIBCURL_JAR_BACKUP,
    crate::GO_JAR_BACKUP,
];
/// Ключ IPA_Downloader на Windows при `KeychainEnabled=True` (DPAPI).
const DOWNLOADER_PASSPHRASE_FILE: &str = "keychain-passphrase";

static ENGINE_HOME: OnceLock<PathBuf> = OnceLock::new();

/// Вызывается первым делом в `setup()`.
pub(crate) fn init(app: &AppHandle) {
    let base = app
        .path()
        .app_local_data_dir()
        .ok()
        .or_else(fallback_local_data_dir);
    if let Some(base) = base {
        let home = base.join(ENGINE_HOME_DIR);
        let _ = fs::create_dir_all(home.join(".ipatool"));
        let _ = ENGINE_HOME.set(home);
    }
}

/// Дом, который получает движок (`USERPROFILE`/`HOME` потомка).
pub(crate) fn home() -> Option<PathBuf> {
    ENGINE_HOME
        .get()
        .cloned()
        .or_else(|| fallback_local_data_dir().map(|base| base.join(ENGINE_HOME_DIR)))
}

/// `<дом движка>/.ipatool` — единственная папка сессии, с которой работает Signum.
pub(crate) fn data_dir() -> Option<PathBuf> {
    home().map(|home| home.join(".ipatool"))
}

/// Настоящий `~/.ipatool` пользователя — папка IPA_Downloader. Только чтение.
pub(crate) fn shared_data_dir() -> Option<PathBuf> {
    user_home().map(|home| home.join(".ipatool"))
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// То же, что `app_local_data_dir()` Tauri, — на случай вызова до `setup()`.
fn fallback_local_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("LOCALAPPDATA")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = user_home().map(|home| home.join("Library").join("Application Support"));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| user_home().map(|home| home.join(".local").join("share")));
    base.map(|base| base.join(APP_IDENTIFIER))
}

fn signum_passphrase(app: &AppHandle) -> Option<String> {
    match crate::resolve_ipatool_keychain(app).ok()? {
        crate::IpatoolKeychain::Passphrase(passphrase) => Some(passphrase),
    }
}

fn own_session_present(dir: &Path) -> bool {
    crate::file_nonempty(&dir.join("account"))
        || crate::file_nonempty(&dir.join("keyring").join("account"))
}

// ── Переезд при обновлении ───────────────────────────────────────────────────

/// Один раз переносит сессию Signum из общего `~/.ipatool` в свою папку.
///
/// Сессия в общей папке считается своей, только если `account` открывается
/// ключом Signum (или это JWE Go-движка, которого у IPA_Downloader нет).
/// Чужую (IPA_Downloader) не трогаем. Общую папку не меняем ни в каком случае.
pub(crate) fn migrate_from_shared(app: &AppHandle) {
    let (Some(own), Some(shared)) = (data_dir(), shared_data_dir()) else {
        return;
    };
    if own == shared {
        return;
    }
    let marker = own.join(MIGRATION_MARKER);
    if marker.exists() {
        return;
    }
    let _ = fs::create_dir_all(&own);
    let outcome = if own_session_present(&own) {
        "своя папка уже с сессией".to_string()
    } else if copy_signum_session_from_shared(app, &shared, &own) {
        "сессия Signum скопирована из общего ~/.ipatool".to_string()
    } else {
        match crate::active_account_email(app)
            .filter(|email| crate::saved_account_session_exists(app, email))
        {
            Some(email) => match crate::restore_ipatool_session_for_account(app, &email) {
                Ok(()) => format!("восстановлена сохранённая сессия {email}"),
                Err(error) => format!("сохранённая сессия не восстановлена: {error}"),
            },
            None => "сессии Signum нет".to_string(),
        }
    };
    // До переезда Signum работал с общим adi-state; копия (только чтение
    // общей папки) сохраняет то устройство ADI, под которым выдавались токены.
    let adi = shared.join("adi-state");
    if !own.join("adi-state").is_file() && adi.is_file() {
        let _ = crate::copy_file_if_exists(&adi, &own.join("adi-state"));
    }
    crate::ipatool_debug_log(&format!("engine-home: {} ({outcome})", own.display()));
    let _ = fs::write(&marker, b"1");
}

fn copy_signum_session_from_shared(app: &AppHandle, shared: &Path, own: &Path) -> bool {
    let account = shared.join("account");
    let keyring_account = shared.join("keyring").join("account");
    let cpp_is_ours = fs::read(&account).ok().is_some_and(|raw| {
        crate::ipatool_account_bytes_are_cpp(&raw)
            && match (crate::apple_store::ipatool_machine_id(), signum_passphrase(app)) {
                (Some(machine), Some(passphrase)) => {
                    crate::apple_store::decrypt_ipatool_account_bytes(&raw, &machine, &passphrase)
                        .is_some()
                }
                _ => false,
            }
    });
    // IPA_Downloader работает только с ipatool-cpp: JWE под keyring/ оставил Signum.
    let go_is_ours = crate::file_nonempty(&keyring_account);
    if !cpp_is_ours && !go_is_ours {
        return false;
    }
    let mut copied = false;
    for name in SESSION_FILES {
        if name == "account" && !cpp_is_ours {
            continue;
        }
        let src = shared.join(name);
        if src.is_file() && crate::copy_file_if_exists(&src, &own.join(name)).is_ok() {
            copied |= name == "account";
        }
    }
    if go_is_ours
        && crate::copy_file_if_exists(&keyring_account, &own.join("keyring").join("account")).is_ok()
    {
        copied = true;
    }
    copied
}

// ── Перенос аккаунтов из IPA_Downloader ──────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DownloaderAccount {
    /// "" — активный аккаунт IPA_Downloader (`~/.ipatool`), иначе имя папки
    /// `~/.ipatool/<папка>` из его мультиаккаунта.
    id: String,
    email: String,
    name: Option<String>,
    active_in_downloader: bool,
    in_signum: bool,
}

struct FoundAccount {
    id: String,
    dir: PathBuf,
    email: String,
    name: Option<String>,
    plaintext: Vec<u8>,
}

/// Ключи, которыми IPA_Downloader мог зашифровать `account`: пустой (по
/// умолчанию) и, на Windows, GUID из `keychain-passphrase`. Ключ Signum —
/// на случай старой сессии самого Signum, оставшейся в общей папке.
fn candidate_passphrases(app: &AppHandle, shared: &Path) -> Vec<String> {
    let mut keys = vec![String::new()];
    keys.extend(downloader_keychain_passphrase(&shared.join(DOWNLOADER_PASSPHRASE_FILE)));
    keys.extend(signum_passphrase(app));
    keys.dedup();
    keys
}

#[cfg(target_os = "windows")]
fn downloader_keychain_passphrase(path: &Path) -> Vec<String> {
    use std::os::windows::process::CommandExt;
    if !path.is_file() {
        return Vec::new();
    }
    let mut keys = Vec::new();
    if let Ok(raw) = fs::read_to_string(path) {
        let plain = raw.trim();
        // Вдруг ключ лежит открытым текстом (GUID).
        if !plain.is_empty() && plain.len() <= 64 {
            keys.push(plain.to_string());
        }
    }
    // DPAPI снимается только от имени того же пользователя — как это делает
    // сам IPA_Downloader. Пробуем оба способа, которыми PowerShell мог его
    // сохранить: ConvertFrom-SecureString и ProtectedData + Base64.
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$raw = (Get-Content -Raw -LiteralPath $env:SIGNUM_DOWNLOADER_KP).Trim()
try {
  $s = ConvertTo-SecureString $raw
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Console]::Out.WriteLine([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
} catch {}
try {
  Add-Type -AssemblyName System.Security
  $p = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($raw), $null, 'CurrentUser')
  [Console]::Out.WriteLine([Text.Encoding]::UTF8.GetString($p))
  [Console]::Out.WriteLine([Text.Encoding]::Unicode.GetString($p))
} catch {}
"#;
    let output = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .env("SIGNUM_DOWNLOADER_KP", path)
        .creation_flags(0x0800_0000)
        .output();
    if let Ok(output) = output {
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let key = line.trim().trim_matches('\0');
            if !key.is_empty() && !keys.iter().any(|known| known == key) {
                keys.push(key.to_string());
            }
        }
    }
    keys
}

#[cfg(not(target_os = "windows"))]
fn downloader_keychain_passphrase(_path: &Path) -> Vec<String> {
    // IPA_Downloader передаёт непустой ключ только на Windows.
    Vec::new()
}

fn open_account(dir: &Path, machine: &str, keys: &[String]) -> Option<(Vec<u8>, serde_json::Value)> {
    let raw = fs::read(dir.join("account")).ok()?;
    if !crate::ipatool_account_bytes_are_cpp(&raw) {
        return None;
    }
    keys.iter().find_map(|key| {
        let plaintext = crate::apple_store::decrypt_ipatool_account_bytes(&raw, machine, key)?;
        let json: serde_json::Value = serde_json::from_slice(&plaintext).ok()?;
        Some((plaintext, json))
    })
}

fn find_downloader_accounts(app: &AppHandle) -> Result<Vec<FoundAccount>, String> {
    let shared = shared_data_dir().ok_or("Не найдена домашняя папка пользователя")?;
    if Some(&shared) == data_dir().as_ref() || !shared.is_dir() {
        return Ok(Vec::new());
    }
    let mut dirs = vec![(String::new(), shared.clone())];
    if let Ok(entries) = fs::read_dir(&shared) {
        let mut subdirs: Vec<(String, PathBuf)> = entries
            .filter_map(Result::ok)
            .filter(|entry| entry.path().is_dir())
            .filter_map(|entry| Some((entry.file_name().into_string().ok()?, entry.path())))
            .filter(|(name, path)| name != "keyring" && path.join("account").is_file())
            .collect();
        subdirs.sort();
        dirs.extend(subdirs);
    }
    dirs.retain(|(_, dir)| crate::file_nonempty(&dir.join("account")));
    if dirs.is_empty() {
        return Ok(Vec::new());
    }
    let machine = crate::apple_store::ipatool_machine_id()
        .ok_or("Не удалось определить идентификатор компьютера")?;
    let keys = candidate_passphrases(app, &shared);

    let mut found: Vec<FoundAccount> = Vec::new();
    for (id, dir) in dirs {
        let Some((plaintext, json)) = open_account(&dir, &machine, &keys) else {
            continue;
        };
        let Some(email) = json
            .get("email")
            .and_then(|value| value.as_str())
            .map(crate::normalize_account_email)
            .filter(|email| !email.is_empty())
        else {
            continue;
        };
        // Активный аккаунт идёт первым и выигрывает у копии в папке.
        if found.iter().any(|known| known.email == email) {
            continue;
        }
        let name = json
            .get("name")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        found.push(FoundAccount { id, dir, email, name, plaintext });
    }
    Ok(found)
}

#[tauri::command]
pub(crate) async fn list_ipa_downloader_accounts(
    app: AppHandle,
) -> Result<Vec<DownloaderAccount>, String> {
    if crate::DEMO_MODE {
        return Ok(Vec::new());
    }
    let app_for_scan = app.clone();
    // reg.exe/PowerShell/ioreg и PBKDF2 — не в потоке интерфейса.
    let found = tauri::async_runtime::spawn_blocking(move || find_downloader_accounts(&app_for_scan))
        .await
        .map_err(|e| e.to_string())??;
    let cache = crate::load_cache(&app);
    Ok(found
        .into_iter()
        .map(|account| DownloaderAccount {
            in_signum: cache
                .apple_accounts
                .iter()
                .any(|known| known.email == account.email),
            active_in_downloader: account.id.is_empty(),
            id: account.id,
            email: account.email,
            name: account.name,
        })
        .collect())
}

#[derive(Deserialize)]
pub(crate) struct ImportDownloaderAccountInput {
    id: String,
}

/// Копирует аккаунт IPA_Downloader в Signum и делает его активным.
///
/// В `~/.ipatool` ничего не пишется: IPA_Downloader продолжает работать с тем
/// же аккаунтом. Копия перешифровывается ключом Signum, кладётся в сохранённые
/// сессии и проверяется `auth info`; при неудаче всё возвращается как было.
#[tauri::command]
pub(crate) async fn import_ipa_downloader_account(
    app: AppHandle,
    state: State<'_, crate::AppState>,
    input: ImportDownloaderAccountInput,
) -> Result<String, String> {
    if crate::DEMO_MODE {
        return Err("Недоступно в демо-режиме".into());
    }
    if input.id.contains(['/', '\\']) || input.id == ".." || input.id == "." {
        return Err("Неверный аккаунт IPA Downloader".into());
    }
    let tools = crate::resolve_tool_paths(&app)?;
    if !crate::is_cpp_ipatool(&tools.ipatool) {
        return Err(
            "Перенос из IPA Downloader работает только с движком ipatool-cpp (v5). \
             Выберите его в настройках и повторите."
                .into(),
        );
    }
    let passphrase = signum_passphrase(&app).ok_or("Не удалось получить ключ сессии Signum")?;

    let _kbsync_cancel = crate::KbsyncCancelGuard::new();
    let _guard = crate::lock_ipatool(&state.ipatool_lock, "переноса из IPA Downloader").await;
    crate::cleanup_stale_cookie_lock(false);

    let app_for_scan = app.clone();
    let wanted = input.id.clone();
    let (account, sealed) = tauri::async_runtime::spawn_blocking(move || {
        let account = find_downloader_accounts(&app_for_scan)?
            .into_iter()
            .find(|account| account.id == wanted)
            .ok_or("Аккаунт IPA Downloader не найден или не открывается. Обновите список.")?;
        let machine = crate::apple_store::ipatool_machine_id()
            .ok_or("Не удалось определить идентификатор компьютера")?;
        let sealed =
            crate::apple_store::encrypt_ipatool_account(&account.plaintext, &machine, &passphrase)
                .ok_or("Не удалось зашифровать сессию ключом Signum")?;
        Ok::<_, String>((account, sealed))
    })
    .await
    .map_err(|e| e.to_string())??;
    let email = account.email.clone();

    let previous_active = crate::active_account_email(&app);
    if let Some(active) = previous_active.as_deref() {
        crate::backup_ipatool_session_for_account(&app, active)?;
    }

    // Прежняя копия сессии этого Apple ID ждёт рядом, пока новая не подтвердится.
    let target = crate::account_session_dir(&app, &email)?;
    let stash = stash_path(&target);
    let _ = fs::remove_dir_all(&stash);
    if target.exists() {
        fs::rename(&target, &stash).map_err(|e| format!("Не удалось сохранить прежнюю сессию: {e}"))?;
    }
    let write_result = write_imported_session(&target, &account.dir, &sealed);

    let outcome = match write_result {
        Err(error) => Err(error),
        Ok(()) => {
            crate::reset_ipatool_local_store();
            crate::forget_login_engine(&app);
            match crate::restore_ipatool_session_for_account(&app, &email) {
                Err(error) => Err(error),
                Ok(()) => match crate::verify_ipatool_session(&app).await {
                    Ok(actual) if actual == email => Ok(()),
                    Ok(actual) => Err(format!(
                        "Движок открыл другой Apple ID ({actual}) вместо {email}."
                    )),
                    Err(error) => Err(crate::with_technical_detail(
                        "Сессия из IPA Downloader не открылась в Signum. \
                         Проверьте, что в IPA Downloader этот аккаунт работает, и повторите.",
                        &error,
                    )),
                },
            }
        }
    };

    match outcome {
        Ok(()) => {
            let _ = fs::remove_dir_all(&stash);
            crate::register_apple_account(&app, &email)?;
            crate::set_active_account(&app, &email)?;
            crate::clear_account_version_cache(&state);
            crate::ipatool_debug_log(&format!(
                "engine-home: перенесён аккаунт IPA Downloader {email} (папка {:?})",
                account.id
            ));
            Ok(email)
        }
        Err(error) => {
            let _ = fs::remove_dir_all(&target);
            if stash.exists() {
                let _ = fs::rename(&stash, &target);
            }
            let _ = crate::rollback_to_previous_active_session(&app, previous_active.as_deref());
            crate::ipatool_debug_log(&format!(
                "engine-home: перенос {email} не удался: {}",
                crate::technical_excerpt(&error, 300)
            ));
            Err(error)
        }
    }
}

fn stash_path(target: &Path) -> PathBuf {
    let mut name = target.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".before-import");
    target.with_file_name(name)
}

fn write_imported_session(target: &Path, source: &Path, sealed: &[u8]) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    let account = target.join("account");
    let tmp = crate::sibling_temp_path(&account);
    fs::write(&tmp, sealed).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &account).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    // cookies и состояние ADI едут вместе с токеном: Apple выдал его этому
    // устройству ADI, и с чужим состоянием он может не приняться.
    for name in ["cookies", "adi-state"] {
        let src = source.join(name);
        if src.is_file() {
            crate::copy_file_if_exists(&src, &target.join(name))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stash_sits_next_to_target() {
        let target = Path::new("/x/accounts/a_b_com");
        assert_eq!(stash_path(target), Path::new("/x/accounts/a_b_com.before-import"));
    }

    #[test]
    fn engine_account_round_trip() {
        let plaintext = br#"{"email":"a@b.com","passwordToken":"t"}"#;
        let sealed = crate::apple_store::encrypt_ipatool_account(plaintext, "machine", "key").unwrap();
        assert_eq!(sealed[0], 2);
        assert_eq!(&sealed[1..5], &16u32.to_le_bytes());
        assert_eq!(sealed.len(), 49 + plaintext.len());
        assert!(crate::ipatool_account_bytes_are_cpp(&sealed));
        assert_eq!(
            crate::apple_store::decrypt_ipatool_account_bytes(&sealed, "machine", "key").unwrap(),
            plaintext
        );
        assert!(crate::apple_store::decrypt_ipatool_account_bytes(&sealed, "machine", "").is_none());
        assert!(crate::apple_store::decrypt_ipatool_account_bytes(&sealed, "other", "key").is_none());
    }

    /// Проверка на настоящем движке: файл, перешифрованный Signum, открывает
    /// ipatool-cpp, а подмена HOME уводит его в нужную папку.
    /// `IPATOOL_BIN=/путь/к/ipatool-cpp cargo test engine_reads_reencrypted -- --ignored`
    #[test]
    #[ignore]
    fn engine_reads_reencrypted_account() {
        let bin = std::env::var("IPATOOL_BIN").expect("IPATOOL_BIN");
        let machine = crate::apple_store::ipatool_machine_id().unwrap();
        let plaintext = serde_json::to_vec_pretty(&serde_json::json!({
            "email": "probe@example.com", "passwordToken": "tok", "directoryServicesID": "1",
            "name": "Probe User", "firstName": "Probe", "lastName": "User",
            "storeFront": "143469-16,29", "password": "", "pod": "", "fserial": "",
        }))
        .unwrap();
        let root = std::env::temp_dir().join(format!("signum-engine-{}", uuid::Uuid::new_v4()));
        let downloader = root.join("downloader");
        let signum = root.join("signum");
        // Как пишет IPA_Downloader: пустой ключ.
        fs::create_dir_all(downloader.join(".ipatool")).unwrap();
        fs::write(
            downloader.join(".ipatool").join("account"),
            crate::apple_store::encrypt_ipatool_account(&plaintext, &machine, "").unwrap(),
        )
        .unwrap();
        // Перенос: открыть пустым ключом, запечатать ключом Signum.
        let raw = fs::read(downloader.join(".ipatool").join("account")).unwrap();
        let (opened, json) = open_account(&downloader.join(".ipatool"), &machine, &[String::new()]).unwrap();
        assert_eq!(json["email"], "probe@example.com");
        fs::create_dir_all(signum.join(".ipatool")).unwrap();
        fs::write(
            signum.join(".ipatool").join("account"),
            crate::apple_store::encrypt_ipatool_account(&opened, &machine, "signum-key").unwrap(),
        )
        .unwrap();

        let run = |home: &Path, key: Option<&str>| {
            let mut command = std::process::Command::new(&bin);
            if let Some(key) = key {
                command.args(["--keychain-passphrase", key]);
            }
            let output = command.args(["auth", "info"]).env("HOME", home).env("USERPROFILE", home).output().unwrap();
            format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr))
        };
        assert!(run(&downloader, None).contains("probe@example.com"), "{}", run(&downloader, None));
        let signum_out = run(&signum, Some("signum-key"));
        assert!(signum_out.contains("probe@example.com"), "{signum_out}");
        assert!(!run(&signum, None).contains("probe@example.com"));
        // Исходный файл IPA_Downloader не изменился.
        assert_eq!(fs::read(downloader.join(".ipatool").join("account")).unwrap(), raw);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn imported_session_lands_beside_its_cookies_and_adi() {
        let root = std::env::temp_dir().join(format!("signum-import-{}", uuid::Uuid::new_v4()));
        let source = root.join("src");
        let target = root.join("accounts").join("a_b_com");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("cookies"), b"# Netscape HTTP Cookie File\n").unwrap();
        fs::write(source.join("adi-state"), b"adi").unwrap();
        fs::write(source.join("login"), b"").unwrap();
        write_imported_session(&target, &source, b"sealed").unwrap();
        assert_eq!(fs::read(target.join("account")).unwrap(), b"sealed");
        assert_eq!(fs::read(target.join("adi-state")).unwrap(), b"adi");
        assert!(target.join("cookies").is_file());
        assert!(!target.join("login").exists());
        // Источник не тронут.
        assert!(source.join("cookies").is_file() && source.join("adi-state").is_file());
        let _ = fs::remove_dir_all(&root);
    }
}
