//! Вход в Apple ID через ConPTY: один процесс ipatool-cpp на оба шага 2FA.
//!
//! Двухпроцессная схема остаётся откатом. Здесь первый запуск `auth login`
//! идёт через псевдотерминал (ConPTY): движок доходит до своей подсказки
//! «Enter 2FA code» и живёт, Signum отдаёт в интерфейс «нужен код» как раньше,
//! а повторный вызов дописывает код в живую сессию. Код проверяется Apple в той
//! же сессии, в которой был отправлен пуш, — как при входе из IPA_Downloader,
//! который запускает ipatool в настоящем терминале. Второй парольный шаг Apple
//! не получает вовсе: меньше запросов, меньше риска лимита.
//!
//! На macOS и Linux то же самое делает обычный псевдотерминал (openpty).
//!
//! Откаты, когда псевдотерминал недоступен (не создался, живая сессия не
//! дожила до кода) — классический второй запуск с --auth-code.

use std::ffi::OsStr;
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex as StdMutex, OnceLock,
};
use std::time::{Duration, Instant};

/// Общий лимит жизни сессии входа, включая ожидание кода от человека.
const OVERALL_TIMEOUT: Duration = Duration::from_secs(600);
/// Первая запись в журнал о том, что вход ещё ждёт ответа движка.
const FIRST_WAIT_REPORT: Duration = Duration::from_secs(20);
/// Как часто повторяем эту запись.
const WAIT_REPORT_EVERY: Duration = Duration::from_secs(60);
/// Как часто опрашиваем вывод движка и канал с кодом.
const POLL: Duration = Duration::from_millis(150);
/// Движок молчит дольше этого до подсказки кода — считаем, что сессия на
/// псевдотерминале зависла (так бывало на Windows: «pty-login spawn ok» и
/// дальше тишина), убиваем её и входим классической схемой без PTY.
const SILENCE_BEFORE_PROMPT: Duration = Duration::from_secs(45);
/// После отправленного кода Apple отвечает за секунды; дольше — зависание.
const SILENCE_AFTER_CODE: Duration = Duration::from_secs(90);
/// Внутренняя пометка: сессия на PTY замолчала, нужен откат на трубы.
const PTY_SILENT_MARKER: &str = "PTY_LOGIN_SILENT";
/// После одного зависания PTY до перезапуска Signum входим без него.
static PTY_DISABLED_AFTER_HANG: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Сколько ждём завершения процесса после kill.
const TERM_WAIT_MS: u32 = 5000;
/// Подсказки, на которых ipatool-cpp ждёт код из stdin (main.cpp, cmd_login).
const PROMPT_MARKERS: [&str; 2] = ["enter 2fa code", "enter verification code"];

// ── Низкоуровневые помощники (кросс-платформенные ради тестов) ──────────────

/// Кавычки в стиле Windows CreateProcess: аргумент целиком или с пробелами,
/// кавычками и обратными слэшами. Правила CommandLineToArgvW: серия из 2n
/// слэшей перед кавычкой разбирается как n слэшей и кавычка-разделитель,
/// из 2n+1 — как n слэшей и литеральная кавычка. Поэтому литеральную кавычку
/// кодируем как 2n+1 слэш + кавычка, а хвостовые слэши удваиваем.
fn quote_arg(value: &str) -> String {
    if !value.is_empty()
        && !value
            .chars()
            .any(|c| c == ' ' || c == '\t' || c == '"' || c == '\n' || c == '\r')
    {
        return value.to_string();
    }
    let mut quoted = String::with_capacity(value.len() + 2);
    quoted.push('"');
    let mut backslashes = 0usize;
    for c in value.chars() {
        match c {
            '\\' => {
                backslashes += 1;
                quoted.push('\\');
            }
            '"' => {
                // Серия уже записана в вывод (count штук); дописываем ещё
                // столько же и экранируем кавычку: 2n+1 слэш → литеральная.
                for _ in 0..backslashes {
                    quoted.push('\\');
                }
                backslashes = 0;
                quoted.push('\\');
                quoted.push('"');
            }
            _ => {
                backslashes = 0;
                quoted.push(c);
            }
        }
    }
    // Хвостовые слэши удваиваем: в выводе уже count, дописываем ещё count.
    for _ in 0..backslashes {
        quoted.push('\\');
    }
    quoted.push('"');
    quoted
}

/// Командная строка для CreateProcessW: программа плюс аргументы.
fn command_line(program: &str, args: &[String]) -> String {
    let mut line = quote_arg(program);
    for arg in args {
        line.push(' ');
        line.push_str(&quote_arg(arg));
    }
    line
}

fn utf16_null(value: &str) -> Vec<u16> {
    let mut out: Vec<u16> = value.encode_utf16().collect();
    out.push(0);
    out
}

/// Блок окружения для CreateProcessW (CREATE_UNICODE_ENVIRONMENT).
///
/// Начинаем с окружения Signum и накладываем правки из std::process::Command:
/// `env()` переопределяет, `env_remove()` стирает. Имена на Windows не зависят
/// от регистра, поэтому сверяемся без учёта регистра и сортируем так же.
fn environment_block<'a, I>(overrides: I) -> Option<Vec<u16>>
where
    I: Iterator<Item = (&'a OsStr, Option<&'a OsStr>)>,
{
    // Родительское окружение; повторы differing only in case схлопываем.
    let mut entries: Vec<(String, String)> = Vec::new();
    for (key, value) in std::env::vars() {
        if key.is_empty() || key.contains('=') || value.contains('\0') {
            continue;
        }
        if !entries
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case(&key))
        {
            entries.push((key, value));
        }
    }
    let apply = |entries: &mut Vec<(String, String)>, key: String, value: Option<String>| {
        if key.is_empty() || key.contains('=') {
            return;
        }
        let at = entries
            .iter()
            .position(|(name, _)| name.eq_ignore_ascii_case(&key));
        match (value, at) {
            (Some(value), Some(at)) => entries[at].1 = value,
            (Some(value), None) => entries.push((key, value)),
            (None, Some(at)) => {
                entries.remove(at);
            }
            (None, None) => {}
        }
    };
    for (key, value) in overrides {
        let key = key.to_string_lossy().to_string();
        match value {
            Some(value) if !value.to_string_lossy().contains('\0') => {
                apply(&mut entries, key, Some(value.to_string_lossy().to_string()));
            }
            Some(_) => {}
            None => apply(&mut entries, key, None),
        }
    }
    entries.sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
    let mut block = String::new();
    for (key, value) in entries {
        block.push_str(&key);
        block.push('=');
        block.push_str(&value);
        block.push('\0');
    }
    if block.is_empty() {
        block.push('\0');
    }
    let mut out: Vec<u16> = block.encode_utf16().collect();
    out.push(0);
    Some(out)
}

/// Текст из потока ConPTY/pty без управляющих последовательностей.
///
/// ConPTY в Windows не печатает текст «как есть», а перерисовывает экран:
/// заголовок окна (OSC), скрытие курсора, позиционирование (`ESC[r;cH`),
/// стирание (`ESC[nX`, `ESC[K`), а пробелы нередко заменяет сдвигом курсора
/// (`ESC[nC`). Прежде вырезались только цвета (`ESC[..m`), и подсказка
/// «Enter 2FA code:» могла не найтись — вход «висел» до общего лимита, хотя
/// движок давно ждал код. Сдвиг курсора превращаем в пробелы, переход в
/// позицию — в перевод строки, остальное выбрасываем.
fn pty_plain_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            if c == '\u{7}' {
                continue;
            }
            out.push(c);
            continue;
        }
        match chars.next() {
            // CSI: ESC [ параметры промежуточные финальный
            Some('[') => {
                let mut params = String::new();
                let mut fin = None;
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        fin = Some(next);
                        break;
                    }
                    params.push(next);
                }
                match fin {
                    Some('C') => {
                        let n = params.parse::<usize>().unwrap_or(1).clamp(1, 512);
                        out.extend(std::iter::repeat(' ').take(n));
                    }
                    Some('H') | Some('f') | Some('E') => out.push('\n'),
                    _ => {}
                }
            }
            // OSC: ESC ] … BEL  или  ESC ] … ESC \
            Some(']') => {
                while let Some(next) = chars.next() {
                    if next == '\u{7}' {
                        break;
                    }
                    if next == '\x1b' {
                        if chars.peek() == Some(&'\\') {
                            chars.next();
                        }
                        break;
                    }
                }
            }
            // Двухсимвольные ESC-команды (ESC 7, ESC =, ESC ( B …).
            Some('(') | Some(')') => {
                chars.next();
            }
            _ => {}
        }
    }
    out
}

/// Строка без пробельных символов: подсказка может прийти разорванной
/// переносом ConPTY или с лишними пробелами после сдвигов курсора.
fn squash_whitespace(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

/// По подсказке в выводе движка определяем, что он ждёт код из stdin.
fn looks_like_2fa_prompt(lowered: &str) -> bool {
    let text = squash_whitespace(lowered);
    PROMPT_MARKERS
        .iter()
        .any(|marker| text.contains(&squash_whitespace(marker)))
}

/// Сколько раз движок уже спросил код. Если после отправленного кода
/// подсказка появилась снова — код не принят, и движок ждёт другой из stdin:
/// без этой проверки сессия висела бы до общего лимита (10 минут).
fn prompt_count(lowered: &str) -> usize {
    let text = squash_whitespace(lowered);
    PROMPT_MARKERS
        .iter()
        .map(|marker| text.matches(&squash_whitespace(marker)).count())
        .sum()
}

// The terminal retains the original prompt after the code has been entered.
// Only discard it when the same process explicitly confirmed the login.
fn completed_login_output(output: &str, sent_code: bool) -> &str {
    if sent_code {
        if let Some(line) = output.lines().rev().find(|line| !line.trim().is_empty()) {
            if line.split_whitespace().any(|field| field == "success=true")
                || serde_json::from_str::<serde_json::Value>(line)
                    .is_ok_and(|value| value["success"] == true)
            {
                return line;
            }
        }
    }
    output
}

// ── Видимая консоль (меню разработчика, Windows) ────────────────────────────

/// Вход в настоящем окне консоли — как у IPA_Downloader. Движок видит живой
/// терминал, сам спрашивает код 2FA в этом окне, человек вводит его там же.
/// Signum вывод не читает и ждёт только код выхода движка (через файл), а не
/// закрытия окна: иначе после успешного входа Signum крутил вход, пока окно
/// ждало Enter.
#[cfg(target_os = "windows")]
mod visible_console {
    use super::*;
    use std::os::windows::process::CommandExt;

    /// Код выхода движка скрипт сразу пишет в файл SIGNUM_EXIT_FILE: Signum
    /// продолжает вход по нему, не дожидаясь, пока человек закроет окно.
    /// При успехе окно закрывается само через 5 с, при ошибке ждёт Enter,
    /// чтобы ответ движка можно было прочитать.
    const SCRIPT: &str = "$ErrorActionPreference = 'Continue'; \
        $host.UI.RawUI.WindowTitle = 'Signum - вход в Apple ID (видимая консоль)'; \
        $a = @(ConvertFrom-Json $env:SIGNUM_IPATOOL_ARGS); \
        Write-Host 'Signum: движок запущен в видимой консоли. Если он спросит код 2FA - введите его здесь.'; \
        Write-Host ''; \
        & $env:SIGNUM_IPATOOL @a; \
        $c = $LASTEXITCODE; \
        if ($null -eq $c) { $c = 1 }; \
        try { [IO.File]::WriteAllText($env:SIGNUM_EXIT_FILE, [string]$c) } catch {}; \
        Write-Host ''; \
        Write-Host ('Код выхода движка: ' + $c); \
        if ($c -eq 0) { \
            Write-Host 'Вход выполнен, Signum продолжает. Окно закроется через 5 секунд.'; \
            Start-Sleep -Seconds 5 \
        } else { \
            Read-Host 'Нажмите Enter, чтобы закрыть окно' | Out-Null \
        }; \
        exit $c";

    pub(super) async fn login(program: &str, args: &[String]) -> Result<(), String> {
        let args: Vec<String> = args
            .iter()
            .filter(|arg| arg.as_str() != "--non-interactive")
            .cloned()
            .collect();
        let program_path = crate::windows_plain_path(Path::new(program));
        let mut command = std::process::Command::new("powershell.exe");
        command.args([
            "-NoLogo",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            SCRIPT,
        ]);
        crate::apply_ipatool_child_env(&mut command, program, &program_path, &args);
        command.env("SIGNUM_IPATOOL", &program_path);
        command.env(
            "SIGNUM_IPATOOL_ARGS",
            serde_json::to_string(&args).unwrap_or_else(|_| "[]".into()),
        );
        let exit_file = std::env::temp_dir().join(format!(
            "signum-login-exit-{}-{}.txt",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        let _ = std::fs::remove_file(&exit_file);
        command.env("SIGNUM_EXIT_FILE", &exit_file);
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        command.creation_flags(CREATE_NEW_CONSOLE);
        let mut child = command
            .spawn()
            .map_err(|error| format!("Не удалось открыть окно консоли для входа: {error}"))?;
        let pid = child.id();
        crate::ipatool_debug_log(&format!(
            "visible-console login spawned pid={pid} args=[{}]",
            crate::redact_cmd_args(&args)
        ));
        let started = Instant::now();
        loop {
            if crate::active_login_cancelled() || started.elapsed() >= OVERALL_TIMEOUT {
                kill_tree(pid);
                let _ = child.wait();
                crate::ipatool_debug_log("visible-console login cancelled or timed out");
                return Err(if started.elapsed() >= OVERALL_TIMEOUT {
                    "Вход в консоли не завершился за 10 минут. Закройте окно и попробуйте ещё раз.".into()
                } else {
                    "Вход отменён.".into()
                });
            }
            // Движок закончил — дальше окно только показывает итог; Signum
            // не ждёт, пока его закроют.
            if let Some(code) = std::fs::read_to_string(&exit_file)
                .ok()
                .and_then(|text| text.trim().parse::<i32>().ok())
            {
                let _ = std::fs::remove_file(&exit_file);
                crate::ipatool_debug_log(&format!(
                    "visible-console engine exit code={code} elapsed_ms={}",
                    started.elapsed().as_millis()
                ));
                // Окно закроется само (успех) или по Enter (ошибка): не держим
                // процесс зомби — дожидаемся его в фоне.
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return exit_result(Some(code));
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    let _ = std::fs::remove_file(&exit_file);
                    let code = status.code();
                    crate::ipatool_debug_log(&format!(
                        "visible-console login exit code={code:?} elapsed_ms={}",
                        started.elapsed().as_millis()
                    ));
                    return exit_result(code);
                }
                Ok(None) => {}
                Err(error) => return Err(format!("Окно консоли входа: {error}")),
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    fn exit_result(code: Option<i32>) -> Result<(), String> {
        if code == Some(0) {
            Ok(())
        } else {
            Err(format!(
                "Вход в видимой консоли не прошёл (код выхода {}). Ответ движка — в окне консоли.",
                code.map(|c| c.to_string()).unwrap_or_else(|| "неизвестен".into())
            ))
        }
    }

    /// Окно консоли — это powershell, а движок — его потомок: гасим всё дерево.
    fn kill_tree(pid: u32) {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

// ── Реализация: Windows (ConPTY) и macOS/Linux (openpty) ────────────────────

#[cfg(any(target_os = "windows", unix))]
mod imp {
    use super::*;

    #[cfg(target_os = "windows")]
    use conpty::{spawn_conpty as spawn_pty, ConPtySession as PtySession};
    #[cfg(unix)]
    use unix_pty::{spawn_pty, PtySession};

    // ── Парковка живой сессии ────────────────────────────────────────────────

    struct ParkedLogin {
        email: String,
        engine: String,
        code_tx: tokio::sync::mpsc::Sender<String>,
        cancel: Arc<AtomicBool>,
        task: tokio::task::JoinHandle<Result<(), String>>,
    }

    fn parked_slot() -> &'static StdMutex<Option<ParkedLogin>> {
        static SLOT: OnceLock<StdMutex<Option<ParkedLogin>>> = OnceLock::new();
        SLOT.get_or_init(|| StdMutex::new(None))
    }

    /// Живая сессия входа больше не нужна: завершаем процесс.
    /// Вызывается перед новым входом и при сбросе локального стора.
    pub(super) fn cancel_parked(reason: &str) {
        let parked = parked_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        if let Some(parked) = parked {
            parked.cancel.store(true, Ordering::Relaxed);
            crate::ipatool_debug_log(&format!("pty-login cancel parked session: {reason}"));
        }
    }

    /// Живая сессия именно этого входа; мёртвую или чужую убираем.
    fn take_live_parked(email: &str, engine: &str) -> Option<ParkedLogin> {
        let mut slot = parked_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let parked = slot.take()?;
        if parked.task.is_finished() {
            return None;
        }
        if parked.email != email || parked.engine != engine {
            parked.cancel.store(true, Ordering::Relaxed);
            return None;
        }
        Some(parked)
    }

    /// Движок входа жив и ждёт код (или проверяет его): его cookies и файл
    /// аккаунта в ~/.ipatool сейчас пишутся, хотя ipatool_lock не занят.
    pub(super) fn live_session() -> bool {
        parked_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .as_ref()
            .is_some_and(|parked| !parked.task.is_finished())
    }

    fn put_parked(parked: ParkedLogin) {
        let mut slot = parked_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(old) = slot.replace(parked) {
            old.cancel.store(true, Ordering::Relaxed);
        }
    }

    struct ParkInfo {
        code_tx: tokio::sync::mpsc::Sender<String>,
        cancel: Arc<AtomicBool>,
    }

    // ── Точка входа ──────────────────────────────────────────────────────────

    /// Вход через ConPTY. `None` — pty не применим, вызывающая сторона делает
    /// классический двухпроцессный запуск.
    pub(super) async fn catalog_login_pty(
        program: &str,
        args: &[String],
        password: &str,
        email: &str,
        engine: &str,
        code: Option<&str>,
        resending: bool,
    ) -> Option<Result<(), String>> {
        if !crate::is_cpp_ipatool(program) {
            return None;
        }
        #[cfg(target_os = "windows")]
        if code.is_none() && crate::VISIBLE_LOGIN_CONSOLE.load(Ordering::Relaxed) {
            cancel_parked("visible console login");
            return Some(visible_console::login(program, args).await);
        }
        if PTY_DISABLED_AFTER_HANG.load(Ordering::Relaxed) {
            crate::ipatool_debug_log("pty-login skipped: PTY hung earlier in this run, classic login");
            return None;
        }
        if let Some(code) = code {
            // Повторный вызов с кодом: код дописываем в живую сессию, если она
            // дожила. Иначе — классический второй запуск с --auth-code.
            let Some(parked) = take_live_parked(email, engine) else {
                return None;
            };
            return Some(continue_parked(parked, code).await);
        }
        if resending {
            // Повторная отправка кода — новый полный вход, пуш уйдёт заново.
            cancel_parked("resend code");
        } else {
            cancel_parked("fresh login");
        }
        fresh_login_pty(program, args, password, email, engine).await
    }

    async fn continue_parked(
        parked: ParkedLogin,
        code: &str,
    ) -> Result<(), String> {
        crate::ipatool_debug_log("pty-login continue: writing 2FA code into live session");
        if parked.code_tx.send(code.to_string()).await.is_err() {
            return Err("Сессия входа завершилась раньше кода. Войдите заново.".into());
        }
        match parked.task.await {
            Ok(result) => result,
            Err(join) => Err(format!("Сессия входа прервана: {join}")),
        }
    }

    async fn fresh_login_pty(
        program: &str,
        args: &[String],
        password: &str,
        email: &str,
        engine: &str,
    ) -> Option<Result<(), String>> {
        // ipatool-cpp не принимает --non-interactive (как и в run_process_inner).
        let args: Vec<String> = args
            .iter()
            .filter(|arg| arg.as_str() != "--non-interactive")
            .cloned()
            .collect();
        // Свой прокси из настроек проверяем до запуска, как run_process_inner:
        // иначе мёртвый прокси выглядел бы минутным зависанием входа.
        if let Some(proxy) = crate::child_proxy_url().filter(|proxy| !proxy.system) {
            if let Err(error) = crate::system_proxy::preflight_configured_proxy(&proxy.url).await {
                return Some(Err(error));
            }
        }
        let program_path = crate::windows_plain_path(Path::new(program));
        let mut command = std::process::Command::new(&program_path);
        command.args(&args);
        crate::apply_ipatool_child_env(&mut command, program, &program_path, &args);

        let session = match unsafe { spawn_pty(&mut command) } {
            Ok(session) => session,
            Err(error) => {
                crate::ipatool_debug_log(&format!("pty-login unavailable: {error}"));
                return None;
            }
        };
        crate::ipatool_debug_log(&format!(
            "pty-login spawn ok args=[{}] {}",
            crate::redact_cmd_args(&args),
            crate::ipatool_session_diag()
        ));

        let cancel = Arc::new(AtomicBool::new(false));
        let (park_tx, park_rx) = tokio::sync::oneshot::channel::<ParkInfo>();
        let mut inner = tokio::spawn(run_flow(
            session,
            cancel.clone(),
            park_tx,
            password.to_string(),
        ));

        tokio::select! {
            park = park_rx => match park {
                Ok(info) => {
                    put_parked(ParkedLogin {
                        email: email.to_string(),
                        engine: engine.to_string(),
                        code_tx: info.code_tx,
                        cancel: info.cancel,
                        task: inner,
                    });
                    crate::ipatool_debug_log("pty-login parked at 2FA prompt");
                    // Тот же текст, что вернул бы движок без TTY: UI показывает
                    // поле ввода кода, сессия тем временем жива.
                    Some(Err(crate::format_login_error(
                        "2FA code is required: the engine waits for the code in a live pty session",
                        password,
                    )))
                }
                Err(_) => match inner.await {
                    Ok(Err(error)) if error == PTY_SILENT_MARKER => None,
                    Ok(result) => Some(result),
                    Err(join) => Some(Err(format!("Вход прерван: {join}"))),
                },
            },
            result = &mut inner => match result {
                Ok(Err(error)) if error == PTY_SILENT_MARKER => None,
                Ok(result) => Some(result),
                Err(join) => Some(Err(format!("Вход прерван: {join}"))),
            },
        }
    }

    // ── Жизненный цикл одной сессии ──────────────────────────────────────────

    async fn run_flow(
        mut session: PtySession,
        cancel: Arc<AtomicBool>,
        park_tx: tokio::sync::oneshot::Sender<ParkInfo>,
        password: String,
    ) -> Result<(), String> {
        let started = Instant::now();
        let mut parked: Option<tokio::sync::mpsc::Receiver<String>> = None;
        let mut code_sent: Option<String> = None;
        let mut prompts_at_code = 0usize;
        let mut park_tx = Some(park_tx);
        let mut last_len = 0usize;
        let mut last_change = Instant::now();
        // Когда в следующий раз записать в журнал, что движок вывел, пока
        // ждём. Без этого в журнале поддержки после «spawn ok» не было ничего,
        // и по логу нельзя было понять, на чём вход стоит.
        let mut next_report = FIRST_WAIT_REPORT;

        loop {
            // Свой флаг (новый вход, сброс стора) или «Отменить» в форме входа.
            if cancel.load(Ordering::Relaxed) || crate::active_login_cancelled() {
                session.kill();
                crate::ipatool_debug_log(&format!(
                    "pty-login cancelled elapsed_ms={} output={}",
                    started.elapsed().as_millis(),
                    diag_excerpt(&session, code_sent.as_deref(), &password)
                ));
                return Err("Вход отменён.".into());
            }
            if parked.is_none() && started.elapsed() >= next_report {
                crate::ipatool_debug_log(&format!(
                    "pty-login waiting elapsed_ms={} bytes={} output={}",
                    started.elapsed().as_millis(),
                    raw_len(&session),
                    diag_excerpt(&session, code_sent.as_deref(), &password)
                ));
                next_report += WAIT_REPORT_EVERY;
            }
            if started.elapsed() >= OVERALL_TIMEOUT {
                session.kill();
                let text = masked_output(&session, code_sent.as_deref());
                crate::ipatool_debug_log(&format!(
                    "pty-login timeout elapsed_ms={} output={}",
                    started.elapsed().as_millis(),
                    crate::technical_excerpt(&text, 800)
                ));
                return Err(if parked.is_some() {
                    "Код подтверждения не введён вовремя. Войдите заново.".into()
                } else {
                    crate::format_login_error(&text, &password)
                });
            }

            let lowered = lowered_output(&session);
            if lowered.len() != last_len {
                last_len = lowered.len();
                last_change = Instant::now();
            }
            if parked.is_none() && last_change.elapsed() >= SILENCE_BEFORE_PROMPT && !session.finished() {
                session.kill();
                PTY_DISABLED_AFTER_HANG.store(true, Ordering::Relaxed);
                let text = masked_output(&session, None);
                crate::ipatool_debug_log(&format!(
                    "pty-login silent for {} ms before any prompt, killing and falling back to classic login; output={}",
                    last_change.elapsed().as_millis(),
                    crate::technical_excerpt(&text, 800)
                ));
                return Err(PTY_SILENT_MARKER.into());
            }
            if code_sent.is_some() && last_change.elapsed() >= SILENCE_AFTER_CODE && !session.finished() {
                session.kill();
                crate::ipatool_debug_log("pty-login silent after 2FA code, killed");
                return Err("Apple не ответил на код подтверждения. Нажмите «Войти» ещё раз.".into());
            }
            if let Some(code_rx) = parked.as_mut() {
                if code_sent.is_none() {
                    if let Ok(code) = code_rx.try_recv() {
                        let payload = format!("{code}\r");
                        if let Err(error) = session.write(payload.as_bytes()).await {
                            session.kill();
                            return Err(format!("Не удалось передать код в сессию входа: {error}"));
                        }
                        code_sent = Some(code);
                        // Waiting for the user must not consume the network timeout.
                        last_change = Instant::now();
                        prompts_at_code = prompt_count(&lowered);
                        crate::ipatool_debug_log("pty-login 2FA code written to live session");
                    }
                } else if prompt_count(&lowered) > prompts_at_code {
                    // Движок снова спрашивает код: Apple его не принял.
                    session.kill();
                    let text = masked_output(&session, code_sent.as_deref());
                    crate::ipatool_debug_log(&format!(
                        "pty-login code re-prompted output={}",
                        crate::technical_excerpt(&text, 1200)
                    ));
                    let clean = crate::strip_ansi(&text);
                    return Err(if crate::is_invalid_2fa_code_error(&clean) {
                        crate::format_login_error(&text, &password)
                    } else {
                        "Apple не принял код подтверждения: неверный код. Запросите новый код и попробуйте ещё раз.".into()
                    });
                }
            } else if looks_like_2fa_prompt(&lowered) {
                let (code_tx, code_rx) = tokio::sync::mpsc::channel(2);
                if let Some(tx) = park_tx.take() {
                    let _ = tx.send(ParkInfo {
                        code_tx,
                        cancel: cancel.clone(),
                    });
                }
                parked = Some(code_rx);
            }

            if session.finished() {
                break;
            }
            tokio::time::sleep(POLL).await;
        }

        let exit_code = session.wait_exit().await;
        let text = masked_output(&session, code_sent.as_deref());
        crate::ipatool_debug_log(&format!(
            "pty-login exit code={exit_code:?} elapsed_ms={} output={}",
            started.elapsed().as_millis(),
            crate::technical_excerpt(&text, 1200)
        ));
        let clean = pty_plain_text(&text);
        let result = completed_login_output(&clean, code_sent.is_some());
        if exit_code == Some(0)
            && !crate::login_output_indicates_failure(result)
            && !crate::is_two_factor_error(result)
        {
            return Ok(());
        }
        if code_sent.is_some() && crate::is_invalid_2fa_code_error(&clean) {
            return Err("Apple не принял код подтверждения: неверный код.".into());
        }
        Err(crate::format_login_error(&text, &password))
    }

    fn raw_output(session: &PtySession) -> String {
        let buffer = session
            .buffer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        String::from_utf8_lossy(&buffer).into_owned()
    }

    fn raw_len(session: &PtySession) -> usize {
        session
            .buffer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }

    /// Вывод движка для журнала: без управляющих последовательностей,
    /// пароль и код скрыты, длина ограничена.
    fn diag_excerpt(session: &PtySession, code: Option<&str>, password: &str) -> String {
        let mut text = pty_plain_text(&masked_output(session, code));
        if !password.is_empty() {
            text = text.replace(password, "[hidden]");
        }
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        crate::technical_excerpt(&text, 600)
    }

    fn lowered_output(session: &PtySession) -> String {
        pty_plain_text(&raw_output(session)).to_ascii_lowercase()
    }

    /// Вывод для журнала: пароль форматируется как обычно, введённый код
    /// маскируем — ConPTY его эхом возвращает в тот же поток.
    fn masked_output(session: &PtySession, code: Option<&str>) -> String {
        let text = raw_output(session);
        match code {
            Some(code) if !code.is_empty() => text.replace(code, "******"),
            _ => text,
        }
    }

    // ── ConPTY (Windows) ─────────────────────────────────────────────────────

    #[cfg(target_os = "windows")]
    mod conpty {
        use super::*;

        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
        use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
        use windows_sys::Win32::System::Console::{ClosePseudoConsole, CreatePseudoConsole, COORD, HPCON};
        use windows_sys::Win32::System::Pipes::CreatePipe;
        use windows_sys::Win32::System::Threading::{
            CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess,
            InitializeProcThreadAttributeList, ResumeThread, TerminateProcess,
            UpdateProcThreadAttribute, WaitForSingleObject, CREATE_UNICODE_ENVIRONMENT,
            EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION,
            STARTUPINFOEXW,
        };

        /// HANDLE в windows-sys — сырой указатель, не Send. В задачи уезжает как
        /// usize, а здесь возвращается обратно (`x as HANDLE`).
        const STILL_ACTIVE: u32 = 259;

        // ── ConPTY ───────────────────────────────────────────────────────────────

        pub(super) struct ConPtySession {
            hpc: HPCON,
            input_write: HANDLE,
            output_read: HANDLE,
            process: HANDLE,
            /// Задание со всем деревом движка (anisette.exe и др. помощники):
            /// TerminateProcess гасит только сам ipatool.exe.
            job: Option<crate::child_guard::ProcessJob>,
            pub(super) buffer: Arc<StdMutex<Vec<u8>>>,
            pub(super) eof: Arc<AtomicBool>,
        }

        // Сессию держит одна задача: хендлы внутри — сырые указатели, но доступ
        // идёт только из владельца (или через Arc<StdMutex> для буфера чтения).
        unsafe impl Send for ConPtySession {}

        impl ConPtySession {
            pub(super) async fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
                // Хендлы — сырые указатели, поэтому в задачи уезжают как usize.
                let handle = self.input_write as usize;
                let payload = bytes.to_vec();
                tokio::task::spawn_blocking(move || unsafe {
                    let mut written: u32 = 0;
                    let ok = WriteFile(
                        handle as HANDLE,
                        payload.as_ptr(),
                        payload.len() as u32,
                        &mut written,
                        std::ptr::null_mut(),
                    );
                    if ok == 0 {
                        Err(format!("WriteFile: {}", std::io::Error::last_os_error()))
                    } else {
                        Ok(())
                    }
                })
                .await
                .map_err(|join| format!("writer task: {join}"))?
            }

            pub(super) async fn wait_exit(&mut self) -> Option<u32> {
                let handle = self.process as usize;
                tokio::task::spawn_blocking(move || unsafe {
                    WaitForSingleObject(handle as HANDLE, TERM_WAIT_MS);
                    let mut code: u32 = 0;
                    if GetExitCodeProcess(handle as HANDLE, &mut code) != 0 && code != STILL_ACTIVE {
                        Some(code)
                    } else {
                        None
                    }
                })
                .await
                .unwrap_or(None)
            }

            /// Вывод дочитан до конца: процесс вышел и conhost отдал конец трубы.
            pub(super) fn finished(&mut self) -> bool {
                // conhost may keep its output open until ClosePseudoConsole.
                // Drain the final frame on the reader thread before parsing it.
                if self.hpc != 0 && unsafe { WaitForSingleObject(self.process, 0) } == 0 {
                    unsafe { ClosePseudoConsole(std::mem::take(&mut self.hpc)); }
                }
                self.eof.load(Ordering::Relaxed)
            }

            pub(super) fn kill(&mut self) {
                crate::child_guard::terminate(&self.job);
                unsafe {
                    TerminateProcess(self.process, 1);
                }
            }
        }

        impl Drop for ConPtySession {
            fn drop(&mut self) {
                // Если приложение закрывается, пока сессия жива, — добиваем
                // процесс: задача runtime уже остановлена, кода никто не введёт.
                self.kill();
                unsafe {
                    // Закрытие псевдоконсоли завершает conhost, и чтение на другом
                    // потоке разблокируется.
                    if self.hpc != 0 { ClosePseudoConsole(self.hpc); }
                    let deadline = Instant::now() + Duration::from_secs(1);
                    while !self.eof.load(Ordering::Relaxed) && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    CloseHandle(self.input_write);
                    CloseHandle(self.output_read);
                    CloseHandle(self.process);
                }
            }
        }

        pub(super) unsafe fn spawn_conpty(
            command: &mut std::process::Command,
        ) -> Result<ConPtySession, String> {
            // Список атрибутов под один PSEUDOCONSOLE.
            let mut attr_size: usize = 0;
            if InitializeProcThreadAttributeList(
                std::ptr::null_mut(),
                1,
                0,
                &mut attr_size,
            ) == 0
                && attr_size == 0
            {
                return Err(format!(
                    "InitializeProcThreadAttributeList: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let mut attr_buf = vec![0u8; attr_size];
            let attr_list = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
            if InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) == 0 {
                return Err(format!(
                    "InitializeProcThreadAttributeList: {}",
                    std::io::Error::last_os_error()
                ));
            }

            // Две трубы: в псевдоконсоль (наш ввод) и из неё (вывод движка).
            let sa = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: std::ptr::null_mut(),
                bInheritHandle: 0,
            };
            let mut input_read: HANDLE = std::ptr::null_mut();
            let mut input_write: HANDLE = std::ptr::null_mut();
            let mut output_read: HANDLE = std::ptr::null_mut();
            let mut output_write: HANDLE = std::ptr::null_mut();
            if CreatePipe(&mut input_read, &mut input_write, &sa, 0) == 0 {
                DeleteProcThreadAttributeList(attr_list);
                return Err(format!(
                    "CreatePipe(input): {}",
                    std::io::Error::last_os_error()
                ));
            }
            if CreatePipe(&mut output_read, &mut output_write, &sa, 0) == 0 {
                DeleteProcThreadAttributeList(attr_list);
                CloseHandle(input_read);
                CloseHandle(input_write);
                return Err(format!(
                    "CreatePipe(output): {}",
                    std::io::Error::last_os_error()
                ));
            }

            let mut hpc: HPCON = std::mem::zeroed();
            let size = COORD { X: 120, Y: 40 };
            let hr = CreatePseudoConsole(size, input_read, output_write, 0, &mut hpc);
            // Эти концы нужны только псевдоконсоли.
            CloseHandle(input_read);
            CloseHandle(output_write);
            if hr != 0 {
                CloseHandle(input_write);
                CloseHandle(output_read);
                DeleteProcThreadAttributeList(attr_list);
                return Err(format!(
                    "CreatePseudoConsole: HRESULT {hr:#x} (нужен Windows 10 1809 или новее)"
                ));
            }

            if UpdateProcThreadAttribute(
                attr_list,
                0,
                windows_sys::Win32::System::Threading::PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                // PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE takes the HPCON itself,
                // not its address. Otherwise the child starts with no PTY I/O.
                hpc as *const std::ffi::c_void,
                std::mem::size_of::<HPCON>(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            ) == 0
            {
                let error = std::io::Error::last_os_error();
                ClosePseudoConsole(hpc);
                CloseHandle(input_write);
                CloseHandle(output_read);
                DeleteProcThreadAttributeList(attr_list);
                return Err(format!("UpdateProcThreadAttribute: {error}"));
            }

            let program = command.get_program().to_string_lossy().to_string();
            let args: Vec<String> = command
                .get_args()
                .map(|arg| arg.to_string_lossy().to_string())
                .collect();
            let mut command_line_utf16 = utf16_null(&command_line(&program, &args));
            let environment = environment_block(command.get_envs());
            let cwd_utf16 = command
                .get_current_dir()
                .map(|dir| utf16_null(&dir.to_string_lossy()));

            let mut startup: STARTUPINFOEXW = std::mem::zeroed();
            startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
            // Null std handles let ConPTY attach its own streams even when the
            // parent is running with redirected stdin/stdout (e.g. cargo test).
            const STARTF_USESHOWWINDOW: u32 = 0x0000_0001;
            const STARTF_USESTDHANDLES: u32 = 0x0000_0100;
            const SW_HIDE: u16 = 0;
            startup.StartupInfo.dwFlags = STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES;
            startup.StartupInfo.wShowWindow = SW_HIDE;
            startup.lpAttributeList = attr_list;
            let mut process_info: PROCESS_INFORMATION = std::mem::zeroed();

            // CREATE_NO_WINDOW detaches the process from ConPTY as well. The
            // pseudoconsole already runs without a visible console window.
            let ok = CreateProcessW(
                std::ptr::null(),
                command_line_utf16.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                // Приостановленным: до первой инструкции движок попадает в
                // Job Object, и порождённые им помощники умрут вместе с ним.
                EXTENDED_STARTUPINFO_PRESENT
                    | CREATE_UNICODE_ENVIRONMENT
                    | crate::child_guard::CREATE_SUSPENDED,
                environment
                    .as_ref()
                    .map(|block| block.as_ptr() as *const std::ffi::c_void)
                    .unwrap_or(std::ptr::null()),
                cwd_utf16
                    .as_ref()
                    .map(|block| block.as_ptr())
                    .unwrap_or(std::ptr::null()),
                &startup.StartupInfo,
                &mut process_info,
            );
            DeleteProcThreadAttributeList(attr_list);
            if ok == 0 {
                let error = std::io::Error::last_os_error();
                ClosePseudoConsole(hpc);
                CloseHandle(input_write);
                CloseHandle(output_read);
                return Err(format!("CreateProcessW: {error}"));
            }
            let job = crate::child_guard::ProcessJob::new()
                .filter(|job| job.assign_handle(process_info.hProcess));
            if ResumeThread(process_info.hThread) == u32::MAX {
                let error = std::io::Error::last_os_error();
                crate::child_guard::terminate(&job);
                TerminateProcess(process_info.hProcess, 1);
                CloseHandle(process_info.hThread);
                CloseHandle(process_info.hProcess);
                ClosePseudoConsole(hpc);
                CloseHandle(input_write);
                CloseHandle(output_read);
                return Err(format!("ResumeThread: {error}"));
            }
            CloseHandle(process_info.hThread);

            // Читаем вывод движка в фоне: как только conhost отдаст конец трубы
            // (после закрытия псевдоконсоли), поток выйдет сам.
            let buffer = Arc::new(StdMutex::new(Vec::new()));
            let eof = Arc::new(AtomicBool::new(false));
            // Хендлы — сырые указатели, не Send: поток чтения получает копию как usize.
            let reader_handle = output_read as usize;
            {
                let buffer = buffer.clone();
                let eof = eof.clone();
                std::thread::spawn(move || unsafe {
                    let mut chunk = [0u8; 4096];
                    loop {
                        let mut got: u32 = 0;
                        let ok = ReadFile(
                            reader_handle as HANDLE,
                            chunk.as_mut_ptr(),
                            chunk.len() as u32,
                            &mut got,
                            std::ptr::null_mut(),
                        );
                        if ok == 0 || got == 0 {
                            break;
                        }
                        buffer
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner())
                            .extend_from_slice(&chunk[..got as usize]);
                    }
                    eof.store(true, Ordering::Relaxed);
                });
            }

            Ok(ConPtySession {
                hpc,
                input_write,
                output_read,
                process: process_info.hProcess,
                job,
                buffer,
                eof,
            })
        }

        #[cfg(test)]
        #[tokio::test]
        async fn console_receives_input_and_drains_output_on_exit() {
            let mut command = std::process::Command::new("cmd.exe");
            command.args(["/d", "/q", "/c", "set /p answer=ready: & echo finished"]);
            let mut session = unsafe { spawn_conpty(&mut command) }.unwrap();
            let deadline = Instant::now() + Duration::from_secs(8);
            while !lowered_output(&session).contains("ready:") {
                assert!(Instant::now() < deadline && !session.finished(), "missing prompt");
                tokio::time::sleep(POLL).await;
            }
            session.write(b"ok\r").await.unwrap();
            while !session.finished() {
                assert!(Instant::now() < deadline, "missing EOF");
                tokio::time::sleep(POLL).await;
            }
            assert_eq!(session.wait_exit().await, Some(0));
            assert!(lowered_output(&session).contains("finished"));
        }
    }

    // ── Псевдотерминал (macOS / Linux) ───────────────────────────────────────

    /// Тот же сценарий, что ConPTY на Windows: движок видит isatty(stdin) и сам
    /// спрашивает «Enter 2FA code:» в том же процессе — второй парольный вход
    /// с --auth-code не нужен.
    #[cfg(unix)]
    mod unix_pty {
        use super::*;
        use std::fs::File;
        use std::io::{Read, Write};
        use std::os::unix::io::{AsRawFd, FromRawFd};
        use std::os::unix::process::CommandExt;
        use std::process::{Child, Stdio};

        /// Сколько после выхода процесса ждём, пока поток чтения выберет
        /// остаток вывода (на случай, если конец трубы держит кто-то ещё).
        const DRAIN_AFTER_EXIT: Duration = Duration::from_millis(400);

        pub(super) struct PtySession {
            master: File,
            child: Child,
            exited_at: Option<Instant>,
            pub(super) buffer: Arc<StdMutex<Vec<u8>>>,
            pub(super) eof: Arc<AtomicBool>,
        }

        impl PtySession {
            pub(super) async fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
                self.master
                    .write_all(bytes)
                    .and_then(|_| self.master.flush())
                    .map_err(|error| format!("write pty: {error}"))
            }

            pub(super) async fn wait_exit(&mut self) -> Option<u32> {
                let deadline = Instant::now() + Duration::from_millis(TERM_WAIT_MS as u64);
                loop {
                    match self.child.try_wait() {
                        Ok(Some(status)) => return status.code().map(|code| code as u32),
                        Ok(None) if Instant::now() < deadline => {
                            tokio::time::sleep(Duration::from_millis(50)).await;
                        }
                        _ => return None,
                    }
                }
            }

            /// Вывод дочитан: мастер отдал EOF/EIO, либо процесс вышел и
            /// остаток вывода уже успели выбрать.
            pub(super) fn finished(&mut self) -> bool {
                if self.eof.load(Ordering::Relaxed) {
                    return true;
                }
                if self.exited_at.is_none() {
                    if let Ok(Some(_)) = self.child.try_wait() {
                        self.exited_at = Some(Instant::now());
                    }
                }
                self.exited_at
                    .is_some_and(|at| at.elapsed() >= DRAIN_AFTER_EXIT)
            }

            pub(super) fn kill(&mut self) {
                if let Ok(None) = self.child.try_wait() {
                    // Движок — лидер своей сессии и группы (setsid в pre_exec):
                    // SIGKILL всей группе, чтобы порождённые им помощники не
                    // держали slave, иначе поток чтения не увидел бы EOF.
                    unsafe {
                        libc::kill(-(self.child.id() as libc::pid_t), libc::SIGKILL);
                    }
                    let _ = self.child.kill();
                    // После SIGKILL ожидание мгновенное; заодно не остаётся зомби.
                    let _ = self.child.wait();
                } else if !self.eof.load(Ordering::Relaxed) {
                    // Движок вышел, а slave всё ещё держит его помощник из
                    // той же группы: добиваем группу, иначе поток чтения и
                    // копия мастера жили бы до конца Signum.
                    unsafe {
                        libc::kill(-(self.child.id() as libc::pid_t), libc::SIGKILL);
                    }
                }
            }
        }

        impl Drop for PtySession {
            fn drop(&mut self) {
                // Приложение закрывается или сессия брошена — процесс не
                // должен пережить её: кода никто уже не введёт.
                self.kill();
            }
        }

        fn cloexec(fd: libc::c_int) {
            unsafe {
                let flags = libc::fcntl(fd, libc::F_GETFD);
                if flags >= 0 {
                    libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
                }
            }
        }

        fn dup_file(fd: libc::c_int, what: &str) -> Result<File, String> {
            let copy = unsafe { libc::dup(fd) };
            if copy < 0 {
                return Err(format!("dup({what}): {}", std::io::Error::last_os_error()));
            }
            cloexec(copy);
            Ok(unsafe { File::from_raw_fd(copy) })
        }

        pub(super) unsafe fn spawn_pty(
            command: &mut std::process::Command,
        ) -> Result<PtySession, String> {
            let mut master: libc::c_int = -1;
            let mut slave: libc::c_int = -1;
            let mut size: libc::winsize = std::mem::zeroed();
            size.ws_row = 40;
            size.ws_col = 120;
            if libc::openpty(
                &mut master,
                &mut slave,
                std::ptr::null_mut(),
                std::ptr::null_mut::<libc::termios>(),
                &mut size,
            ) != 0
            {
                return Err(format!("openpty: {}", std::io::Error::last_os_error()));
            }
            cloexec(master);
            cloexec(slave);
            // Владельцы fd: закроются сами на любом выходе из функции.
            let master = File::from_raw_fd(master);
            let slave = File::from_raw_fd(slave);
            let slave_fd = slave.as_raw_fd();

            let stdin = dup_file(slave_fd, "stdin")?;
            let stdout = dup_file(slave_fd, "stdout")?;
            let stderr = dup_file(slave_fd, "stderr")?;
            command
                .stdin(Stdio::from(stdin))
                .stdout(Stdio::from(stdout))
                .stderr(Stdio::from(stderr));
            // Своя сессия и управляющий терминал — как у программы, запущенной
            // в настоящем терминале. Ошибки не фатальны: движку важен лишь
            // isatty(stdin), а он истинен и без управляющего терминала.
            command.pre_exec(|| {
                libc::setsid();
                libc::ioctl(0, libc::TIOCSCTTY as _, 0);
                Ok(())
            });
            let spawned = command.spawn();
            // Command хранит копии slave до своего уничтожения; без этого
            // мастер не увидел бы EOF после выхода движка.
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            drop(slave);
            let mut child = spawned.map_err(|error| format!("spawn in pty: {error}"))?;

            let buffer = Arc::new(StdMutex::new(Vec::new()));
            let eof = Arc::new(AtomicBool::new(false));
            let mut reader = match master.try_clone() {
                Ok(reader) => reader,
                Err(error) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("pty reader: {error}"));
                }
            };
            {
                let buffer = buffer.clone();
                let eof = eof.clone();
                std::thread::spawn(move || {
                    let mut chunk = [0u8; 4096];
                    loop {
                        // Linux отдаёт EIO, когда все концы slave закрыты, —
                        // это и есть конец вывода.
                        match reader.read(&mut chunk) {
                            Ok(0) => break,
                            Ok(got) => buffer
                                .lock()
                                .unwrap_or_else(|poisoned| poisoned.into_inner())
                                .extend_from_slice(&chunk[..got]),
                            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                            Err(_) => break,
                        }
                    }
                    eof.store(true, Ordering::Relaxed);
                });
            }

            Ok(PtySession {
                master,
                child,
                exited_at: None,
                buffer,
                eof,
            })
        }
    }
}

// ── Обёртки для остальных платформ: классический путь остаётся ──────────────

#[cfg(any(target_os = "windows", unix))]
pub(crate) async fn catalog_login_pty(
    program: &str,
    args: &[String],
    password: &str,
    email: &str,
    engine: &str,
    code: Option<&str>,
    resending: bool,
) -> Option<Result<(), String>> {
    imp::catalog_login_pty(program, args, password, email, engine, code, resending).await
}

/// Вход на подсказке 2FA жив: ~/.ipatool принадлежит ему, хотя замок ipatool
/// между вызовами login_apple свободен. Проверки статуса и фон файлы не трогают.
pub(crate) fn live_login_session() -> bool {
    #[cfg(any(target_os = "windows", unix))]
    return imp::live_session();
    #[cfg(not(any(target_os = "windows", unix)))]
    false
}

/// Живая сессия входа больше не нужна. На других платформах живых сессий нет.
pub(crate) fn cancel_parked(reason: &str) {
    #[cfg(any(target_os = "windows", unix))]
    imp::cancel_parked(reason);
    #[cfg(not(any(target_os = "windows", unix)))]
    let _ = reason;
}

#[cfg(not(any(target_os = "windows", unix)))]
pub(crate) async fn catalog_login_pty(
    _program: &str,
    _args: &[String],
    _password: &str,
    _email: &str,
    _engine: &str,
    _code: Option<&str>,
    _resending: bool,
) -> Option<Result<(), String>> {
    None
}

// ── Тесты ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_args_stay_unquoted() {
        assert_eq!(quote_arg("auth"), "auth");
        assert_eq!(quote_arg("-e"), "-e");
        assert_eq!(quote_arg("user@example.com"), "user@example.com");
    }

    #[test]
    fn spaced_args_are_quoted() {
        assert_eq!(quote_arg("a b"), "\"a b\"");
        assert_eq!(quote_arg(""), "\"\"");
    }

    #[test]
    fn backslashes_before_quotes_follow_argv_rules() {
        // a,"b → кавычка литеральная, слэшей перед ней не было: \"
        assert_eq!(quote_arg("a\"b"), "\"a\\\"b\"");
        // a,\"b → один слэш удваивается перед экранированной кавычкой: \\\"\"
        assert_eq!(quote_arg("a\\\"b"), "\"a\\\\\\\"b\"");
        // Слэш без кавычки рядом остаётся одиночным — аргумент даже не в кавычках.
        assert_eq!(quote_arg("a\\b"), "a\\b");
        // Слэш перед пробелом (не перед кавычкой) остаётся одиночным.
        assert_eq!(quote_arg("a\\ "), "\"a\\ \"");
        // Одиночный хвостовой слэш без пробелов и кавычек не требует кавычек:
        // он всё равно литеральный.
        assert_eq!(quote_arg("a\\"), "a\\");
        // А внутри кавычек хвостовой слэш удваивается перед закрывающей.
        assert_eq!(quote_arg("a b\\"), "\"a b\\\\\"");
    }

    #[test]
    fn command_line_joins_program_and_args() {
        let line = command_line(r"C:\Program Files\Signum\v5\ipatool.exe", &[
            "auth".into(),
            "login".into(),
            "-e".into(),
            "user@example.com".into(),
        ]);
        assert_eq!(
            line,
            "\"C:\\Program Files\\Signum\\v5\\ipatool.exe\" auth login -e user@example.com"
        );
    }

    #[test]
    fn environment_block_overrides_and_removes() {
        let mut command = std::process::Command::new("cmd");
        command.env("SIGNUM_PTY_TEST_SET", "1");
        let existing = std::env::var_os("PATH").is_some();
        command.env_remove("PATH");
        let block = environment_block(command.get_envs()).unwrap();
        let text = String::from_utf16(&block).unwrap();
        assert!(text.contains("SIGNUM_PTY_TEST_SET=1\0"));
        let entries: Vec<&str> = text.trim_end_matches('\0').split('\0').collect();
        if existing {
            assert!(!entries
                .iter()
                .any(|entry| entry
                    .split('=')
                    .next()
                    .is_some_and(|name| name.eq_ignore_ascii_case("PATH"))));
        }
        // Блок обязан заканчиваться двойным NUL.
        assert!(text.ends_with('\0'));
    }

    #[test]
    fn environment_block_is_sorted_case_insensitive() {
        let mut command = std::process::Command::new("cmd");
        command.env("ZZZ_PTY", "1");
        command.env("aaa_PTY", "2");
        command.env("MMM_PTY", "3");
        let block = environment_block(command.get_envs()).unwrap();
        let text = String::from_utf16(&block).unwrap();
        let zzz = text.find("ZZZ_PTY=").unwrap();
        let mmm = text.find("MMM_PTY=").unwrap();
        let aaa = text.find("aaa_PTY=").unwrap();
        // Регистронезависимая сортировка: AAA < MMM < ZZZ, а имя остаётся как задали.
        assert!(aaa < mmm && mmm < zzz);
    }

    #[test]
    fn completed_code_step_does_not_prompt_again() {
        let ok = "Enter 2FA code: ******\r\n12:00 INF storefront=RU success=true\r\n";
        assert!(!crate::is_two_factor_error(completed_login_output(ok, true)));
        assert!(crate::is_two_factor_error(completed_login_output(ok, false)));
        for raw in ["Enter 2FA code: ", "Enter 2FA code: ******\nLogin failed after retry.",
            "Enter 2FA code: ******\nsuccess=false", "success=true\nEnter 2FA code: "] {
            assert!(crate::is_two_factor_error(completed_login_output(raw, true)));
        }
    }

    #[test]
    fn prompt_count_sees_a_repeated_code_prompt() {
        assert_eq!(prompt_count("password ok\nenter 2fa code: "), 1);
        let again = "enter 2fa code: ******\nlogin error: invalid code\nenter 2fa code: ";
        assert_eq!(prompt_count(again), 2);
        assert_eq!(prompt_count("enter verification code: x enter 2fa code:"), 2);
        assert_eq!(prompt_count("success"), 0);
    }

    #[test]
    fn conpty_redraw_sequences_do_not_hide_the_prompt() {
        // Заголовок окна, скрытие курсора, позиционирование, сдвиг вместо пробела.
        let raw = "\x1b[?9001h\x1b[?1004h\x1b]0;C:\\Signum\\ipatool.exe\x07\x1b[?25l\x1b[H\
                   Enter\x1b[1C2FA\x1b[1Ccode:\x1b[K\x1b[?25h";
        let lowered = pty_plain_text(raw).to_ascii_lowercase();
        assert!(looks_like_2fa_prompt(&lowered), "{lowered:?}");
        assert_eq!(prompt_count(&lowered), 1);
        assert!(!lowered.contains("ipatool.exe"));
    }

    #[test]
    fn prompt_split_by_conpty_wrap_is_recognized() {
        let raw = "Logging in...\x1b[2;1HEnter 2FA\x1b[3;1H code: ";
        let lowered = pty_plain_text(raw).to_ascii_lowercase();
        assert!(looks_like_2fa_prompt(&lowered));
    }

    #[test]
    fn erase_and_osc_with_st_terminator_are_dropped() {
        let raw = "a\x1b[5Xb\x1b]0;title\x1b\\c\x1b(Bd";
        assert_eq!(pty_plain_text(raw), "abcd");
    }

    #[test]
    fn prompt_markers_are_recognized() {
        assert!(looks_like_2fa_prompt("...enter 2fa code: "));
        assert!(looks_like_2fa_prompt("please enter verification code"));
        assert!(!looks_like_2fa_prompt("login error: wrong password"));
        assert!(!looks_like_2fa_prompt("success\": true"));
    }
}
