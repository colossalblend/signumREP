//! Файлы, открытые двойным щелчком (ассоциации из `tauri.conf.json`):
//! `.signumapp` / `.imazingapp` — импорт копии данных приложения,
//! `.signum` — импорт настроек.
//!
//! Откуда приходят пути:
//! * Windows / Linux — аргументы запуска; если Signum уже открыт, вторая
//!   копия передаёт их первой через single-instance;
//! * macOS — событие `RunEvent::Opened` (аргументов там нет).
//!
//! Пути копятся в очереди, интерфейс забирает их командой
//! `take_opened_files` при старте и по событию `signum-open-file` — так файл
//! не теряется, даже если открыт раньше, чем загрузилось окно.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

pub const OPEN_FILE_EVENT: &str = "signum-open-file";
const EXTENSIONS: [&str; 3] = ["signumapp", "imazingapp", "signum"];

fn queue() -> &'static Mutex<Vec<String>> {
    static Q: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
    Q.get_or_init(|| Mutex::new(Vec::new()))
}

/// Подходит ли путь: наше расширение и существующий файл.
pub fn is_openable(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.iter().any(|x| e.eq_ignore_ascii_case(x)))
        && path.is_file()
}

/// Пути файлов из аргументов командной строки (первый — сам Signum).
pub fn paths_from_args<I, S>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .map(|a| a.as_ref().to_string())
        .filter(|a| !a.starts_with("--"))
        .map(|a| {
            // Некоторые оболочки Linux передают file:// URI.
            a.strip_prefix("file://")
                .map(|rest| PathBuf::from(percent_decode(rest)))
                .unwrap_or_else(|| PathBuf::from(a))
        })
        .filter(|p| is_openable(p))
        .collect()
}

fn percent_decode(s: &str) -> String {
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(hi << 4 | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Поставить файлы в очередь и сообщить окну.
pub fn push(app: &AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    {
        let mut q = queue().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        for p in paths {
            let s = p.to_string_lossy().into_owned();
            if !q.contains(&s) {
                q.push(s);
            }
        }
    }
    let _ = app.emit(OPEN_FILE_EVENT, ());
}

/// Аргументы запуска этого процесса (Windows / Linux).
pub fn capture_startup_args() {
    let paths = paths_from_args(std::env::args());
    if paths.is_empty() {
        return;
    }
    let mut q = queue().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    q.extend(paths.into_iter().map(|p| p.to_string_lossy().into_owned()));
}

#[tauri::command]
pub fn take_opened_files() -> Vec<String> {
    std::mem::take(&mut *queue().lock().unwrap_or_else(std::sync::PoisonError::into_inner))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_existing_files_are_taken() {
        let dir = std::env::temp_dir().join(format!("signum-open-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let data = dir.join("Мои данные.signumapp");
        let imazing = dir.join("x.IMAZINGAPP");
        let settings = dir.join("перенос.signum");
        let other = dir.join("x.ipa");
        for f in [&data, &imazing, &settings, &other] {
            std::fs::write(f, b"x").unwrap();
        }
        let args = vec![
            "signum".to_string(),
            "--background".into(),
            data.to_string_lossy().into(),
            imazing.to_string_lossy().into(),
            settings.to_string_lossy().into(),
            other.to_string_lossy().into(),
            dir.join("missing.signumapp").to_string_lossy().into(),
        ];
        assert_eq!(paths_from_args(&args), vec![data.clone(), imazing, settings]);
        // file:// с процентным кодированием (кириллица, пробел).
        let uri = format!(
            "file://{}",
            data.to_string_lossy()
                .bytes()
                .map(|b| if b.is_ascii_alphanumeric() || b == b'/' || b == b'.' || b == b'-' { (b as char).to_string() } else { format!("%{b:02X}") })
                .collect::<String>()
        );
        if cfg!(unix) {
            assert_eq!(paths_from_args(["signum".to_string(), uri]), vec![data]);
        }
        std::fs::remove_dir_all(dir).ok();
    }
}
