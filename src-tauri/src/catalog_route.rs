use std::sync::Mutex;
use std::time::{Duration, Instant};

const RETRY_PRIMARY: Duration = Duration::from_secs(30);
pub(super) const FIRST_HEADERS: Duration = Duration::from_secs(6);

#[derive(Default)]
pub(super) struct Route {
    last: Mutex<Option<(Instant, bool)>>,
}

pub(super) fn for_request(endpoint: &str, urls: &[String]) -> Option<&'static Route> {
    static FEED: Route = Route { last: Mutex::new(None) };
    static DETAILS: Route = Route { last: Mutex::new(None) };
    let route = match endpoint {
        "main.php" => &FEED,
        "info.php" => &DETAILS,
        _ => return None,
    };
    (urls.len() == 2 && urls == super::api_urls(endpoint).as_slice()).then_some(route)
}

impl Route {
    pub(super) fn reserve_first(&self, now: Instant) -> bool {
        self.last.lock().ok().and_then(|state| *state).is_some_and(|(at, failed)| {
            failed && now.saturating_duration_since(at) < RETRY_PRIMARY
        })
    }

    pub(super) fn record_primary(&self, started: Instant, failed: bool) {
        if let Ok(mut state) = self.last.lock() {
            if !matches!(*state, Some((at, _)) if at > started) {
                *state = Some((started, failed));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_recovers_after_cooldown_or_earlier_success() {
        let route = Route::default();
        let now = Instant::now();
        assert!(!route.reserve_first(now));
        route.record_primary(now, true);
        assert!(route.reserve_first(now + Duration::from_secs(1)));
        assert!(!route.reserve_first(now + RETRY_PRIMARY));
        let later = now + Duration::from_secs(2);
        route.record_primary(later, false);
        route.record_primary(now, true);
        assert!(!route.reserve_first(later));
    }

    #[test]
    fn routing_is_limited_to_configured_catalog_pairs() {
        assert!(for_request("main.php", &super::super::api_urls("main.php")).is_some());
        assert!(for_request("ota.php", &super::super::api_urls("ota.php")).is_none());
        assert!(for_request("info.php", &["a".into(), "b".into()]).is_none());
    }
}
