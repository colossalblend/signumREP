//! Ошибка Apple / ipatool → короткая подсказка «что сделать».
//!
//! Текст ошибки задачи к этому моменту обычно уже переведён на русский
//! (`format_process_error`, `friendly_apple_store_error`), но в нём часто
//! нет конкретного действия, а иногда приходит сырой ответ Apple
//! (`failureType`, `customerMessage`, HTTP-код). Здесь одна таблица: по сырым
//! кодам и по русским формулировкам, которые выдают сами переводчики ошибок,
//! подбирается одно действие. Показывается под ошибкой в «Установках».

use std::sync::OnceLock;

use regex::Regex;

/// Код `failureType` Apple, если он есть в тексте («failureType 2034»,
/// «App Store отклонил загрузку (5002)»).
fn failure_code(lowered: &str) -> Option<u32> {
    static CODE: OnceLock<Regex> = OnceLock::new();
    let re = CODE.get_or_init(|| {
        Regex::new(r"(?:failuretype\D{0,4}|отклонил загрузку \(|code[ =:]+|код\s+)(\d{4})\b").unwrap()
    });
    re.captures(lowered)?.get(1)?.as_str().parse().ok()
}

fn has_any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| text.contains(needle))
}

/// Подсказка «что сделать» для ошибки задачи. `None` — если в тексте уже
/// есть раздел «Что сделать» или ошибка не распознана (UI тогда покажет свою
/// общую подсказку).
pub(crate) fn action_hint(error: &str) -> Option<String> {
    let lowered = error.to_lowercase();
    if lowered.trim().is_empty() || lowered.contains("что сделать") {
        return None;
    }
    if crate::incomplete_store_probe(&lowered) {
        return None; // The Store did not confirm ownership either way.
    }
    let hint = match failure_code(&lowered) {
        Some(2034 | 2042) => Some(RELOGIN),
        Some(5002) => Some(APPLE_5002),
        Some(9610 | 1002) => Some(NOT_PURCHASED),
        _ => None,
    };
    if let Some(hint) = hint {
        return Some(hint.into());
    }
    let hint = if has_any(&lowered, &["password token", "passwordtoken", "сессия apple id для app store устарела", "сессия apple id устарела", "not authenticated", "not logged in", "вход в apple id не найден"]) {
        RELOGIN
    } else if has_any(&lowered, &["license not found", "license is required", "empty songlist", "not purchased", "нет в покупках", "не найдено в покупках"]) {
        NOT_PURCHASED
    } else if has_any(&lowered, &["item not available", "not available in your country", "not available for download", "недоступно в вашем регионе", "не отдаёт файл в магазине вашей страны"]) {
        REGION
    } else if has_any(&lowered, &["(429)", "429 ", "too many requests", "слишком много запросов", "частоту запросов"]) {
        RATE_LIMIT
    } else if lowered.contains("нет сети") {
        NETWORK
    } else if has_any(&lowered, &["прокси не отвечает", "proxy"]) {
        PROXY
    } else if has_any(&lowered, &["certificate", "tls", "ssl", "handshake", "защищённое соединение"]) {
        TLS
    } else if has_any(&lowered, &["hash mismatch", "контрольная сумма", "повреждён"]) && lowered.contains("скач") {
        REDOWNLOAD
    } else if has_any(&lowered, &["no space left", "disk full", "недостаточно свободного места", "свободного места"]) {
        DISK
    } else if has_any(&lowered, &["ошибку сервера", "сервис временно недоступен", "service unavailable", "bad gateway", "internal server error"]) {
        APPLE_5XX
    } else if has_any(&lowered, &["timed out", "timeout", "connection refused", "connection reset", "dns", "не ответила вовремя", "не удалось подключиться", "оборвалось", "проверьте интернет"]) {
        NETWORK
    } else {
        return None;
    };
    Some(hint.into())
}

const RELOGIN: &str = "откройте «Аккаунт», выйдите из Apple ID и войдите снова (Apple может запросить код), затем нажмите «Повторить».";
const NOT_PURCHASED: &str = "выберите версию из покупок этого Apple ID или войдите в Apple ID, где приложение уже загружали.";
const REGION: &str = "смените страну Apple ID («Аккаунт» → «Сменить страну») или войдите в Apple ID той страны, где приложение продаётся.";
const RATE_LIMIT: &str = "Apple временно ограничила частоту запросов — подождите 1–2 минуты и нажмите «Повторить».";
const PROXY: &str = "проверьте адрес прокси в «Настройках» или отключите его, затем повторите.";
const TLS: &str = "отключите проверку HTTPS в антивирусе или VPN (он подменяет сертификаты Apple) и повторите.";
const REDOWNLOAD: &str = "отключите VPN или прокси и скачайте приложение заново.";
const DISK: &str = "освободите место на диске (нужно не меньше 2 ГБ) или выберите другую папку загрузок.";
const APPLE_5XX: &str = "это сбой на стороне Apple — подождите несколько минут и нажмите «Повторить».";
const APPLE_5002: &str = "Apple ответила внутренней ошибкой (5002): подождите пару минут и повторите; если повторяется — выйдите из Apple ID и войдите снова.";
const NETWORK: &str = "проверьте интернет и VPN, затем нажмите «Повторить».";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_failure_codes() {
        assert_eq!(action_hint("failureType 2034").as_deref(), Some(RELOGIN));
        assert_eq!(action_hint("App Store отклонил загрузку (5002)").as_deref(), Some(APPLE_5002));
        assert_eq!(action_hint("failureType=9610").as_deref(), Some(NOT_PURCHASED));
    }

    #[test]
    fn maps_raw_and_friendly_texts() {
        assert_eq!(action_hint("license not found").as_deref(), Some(NOT_PURCHASED));
        assert_eq!(action_hint("password token is expired").as_deref(), Some(RELOGIN));
        assert_eq!(action_hint("Item not available").as_deref(), Some(REGION));
        assert_eq!(action_hint("HTTP 429 Too Many Requests").as_deref(), Some(RATE_LIMIT));
        assert_eq!(action_hint("Apple вернула ошибку сервера (503).").as_deref(), Some(APPLE_5XX));
        assert_eq!(action_hint("Нет сети: не удалось подключиться к Apple.").as_deref(), Some(NETWORK));
    }

    #[test]
    fn skips_texts_that_already_advise() {
        assert_eq!(action_hint("Сбой.\n\nЧто сделать:\n1) Войдите снова"), None);
        assert_eq!(action_hint("что-то непонятное"), None);
    }
}
