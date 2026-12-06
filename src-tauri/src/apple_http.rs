//! Повторы идемпотентных GET-запросов к Apple/iTunes (lookup, search, bag).
//!
//! Сеть у пользователей бывает нестабильной: VPN переподключается, ноутбук
//! просыпается, Apple отвечает 503 или 429. Один короткий сбой не должен
//! превращаться в «приложение не найдено». Повторяем с экспоненциальной паузой
//! и случайным разбросом (jitter), чтобы параллельные запросы не били в Apple
//! одновременно. Повторяем только то, что повтор может исправить: сетевые
//! сбои, таймауты, 5xx и 429. 4xx, кроме 408/429, возвращаются сразу.

use std::time::Duration;

use rand::Rng;

/// Сколько всего попыток (первая + повторы).
const ATTEMPTS: u32 = 3;
/// Базовая пауза перед первым повтором; дальше удваивается.
const BASE_DELAY_MS: u64 = 400;
/// Сколько максимум ждать по Retry-After от Apple.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(5);

fn backoff_delay(attempt: u32) -> Duration {
    let base = BASE_DELAY_MS.saturating_mul(1u64 << attempt.min(6));
    let jitter = rand::thread_rng().gen_range(0..=base / 2);
    Duration::from_millis(base + jitter)
}

fn retry_status(status: reqwest::StatusCode) -> bool {
    status.is_server_error() || matches!(status.as_u16(), 408 | 429)
}

fn retry_after(response: &reqwest::Response) -> Option<Duration> {
    response
        .headers()
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()
        .map(|secs| Duration::from_secs(secs).min(MAX_RETRY_AFTER))
}

/// Человеческий текст для сетевой ошибки запроса к Apple.
pub(crate) fn transport_error_message(error: &reqwest::Error) -> String {
    let chain = crate::diag_log::error_chain(error).to_ascii_lowercase();
    if chain.contains("proxy") || chain.contains("socks") || chain.contains("407") {
        "Прокси не отвечает: запрос к Apple не прошёл через прокси. \
         Проверьте адрес прокси в Настройках или отключите его и повторите."
            .into()
    } else if chain.contains("certificate")
        || chain.contains("tls")
        || chain.contains("ssl")
        || chain.contains("handshake")
    {
        "Не удалось установить защищённое соединение с Apple (TLS). \
         Обычно это антивирус или прокси, подменяющий сертификаты: отключите проверку HTTPS \
         в антивирусе или VPN и повторите."
            .into()
    } else if error.is_timeout() {
        "Apple не ответила вовремя. Проверьте интернет или VPN и повторите попытку.".into()
    } else if error.is_connect() || chain.contains("dns") || chain.contains("resolve") {
        "Нет сети: не удалось подключиться к Apple. Проверьте интернет, VPN или прокси и повторите."
            .into()
    } else {
        "Сетевая ошибка при обращении к Apple. Проверьте интернет и повторите попытку.".into()
    }
}

/// Человеческий текст для HTTP-статуса Apple.
pub(crate) fn status_error_message(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        429 => "Apple ограничила частоту запросов (429). Подождите минуту и повторите.".into(),
        500..=599 => format!(
            "Apple вернула ошибку сервера ({}). Это сбой на стороне Apple — повторите позже.",
            status.as_u16()
        ),
        code => format!("Apple вернула ошибку (код {code})."),
    }
}

/// Отправить идемпотентный GET с повторами. Успешный ответ (2xx) возвращается
/// как есть; после исчерпания попыток — понятная ошибка на русском.
///
/// `request` должен клонироваться (`try_clone`): у GET без потокового тела это
/// всегда так. Если клонировать нельзя — делаем одну попытку.
pub(crate) async fn get_with_retry(
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, String> {
    let mut last_error = String::from("Не удалось связаться с Apple.");
    let mut pending = Some(request);
    for attempt in 0..ATTEMPTS {
        let Some(current) = pending.take() else { break };
        pending = current.try_clone();
        let (url, outcome) = match current.build_split() {
            (client, Ok(built)) => {
                let url = built.url().to_string();
                (url, client.execute(built).await)
            }
            (_, Err(error)) => return Err(transport_error_message(&error)),
        };
        let last = attempt + 1 >= ATTEMPTS || pending.is_none();
        let wait = match outcome {
            Ok(response) if response.status().is_success() => return Ok(response),
            Ok(response) => {
                let status = response.status();
                if !retry_status(status) {
                    return Err(status_error_message(status));
                }
                crate::diag_log::http("GET", &url, status.as_u16(), "retry", b"");
                last_error = status_error_message(status);
                retry_after(&response)
            }
            Err(error) => {
                crate::diag_log::http_err("GET", &url, &crate::diag_log::error_chain(&error));
                // Запрос собран неверно — повтор не поможет.
                if error.is_builder() {
                    return Err(transport_error_message(&error));
                }
                last_error = transport_error_message(&error);
                None
            }
        };
        if last {
            break;
        }
        tokio::time::sleep(wait.unwrap_or_else(|| backoff_delay(attempt))).await;
    }
    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_and_has_bounded_jitter() {
        for attempt in 0..3 {
            let base = BASE_DELAY_MS << attempt;
            let delay = backoff_delay(attempt).as_millis() as u64;
            assert!(delay >= base && delay <= base + base / 2, "{attempt}: {delay}");
        }
    }

    #[test]
    fn retries_only_transient_statuses() {
        assert!(retry_status(reqwest::StatusCode::SERVICE_UNAVAILABLE));
        assert!(retry_status(reqwest::StatusCode::TOO_MANY_REQUESTS));
        assert!(!retry_status(reqwest::StatusCode::NOT_FOUND));
        assert!(!retry_status(reqwest::StatusCode::FORBIDDEN));
    }

    #[test]
    fn status_messages_are_human() {
        assert!(status_error_message(reqwest::StatusCode::BAD_GATEWAY).contains("Apple вернула ошибку сервера"));
        assert!(status_error_message(reqwest::StatusCode::TOO_MANY_REQUESTS).contains("частоту"));
    }
}
