use super::{is_process_timeout_error, ACCOUNT_VERSION_PROBE_TIMEOUT_SECS};
use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, OnceLock, Weak},
    time::{Duration, Instant},
};
use tokio::sync::watch;

type Signal = watch::Sender<()>;
type Registry = HashMap<String, Weak<Signal>>;

fn registry() -> &'static Mutex<Registry> {
    static REQUESTS: OnceLock<Mutex<Registry>> = OnceLock::new();
    REQUESTS.get_or_init(Default::default)
}

pub(super) fn cancel(app_id: &str) {
    let signal = registry().lock().unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(app_id.trim()).and_then(|weak| weak.upgrade());
    if let Some(signal) = signal {
        let _ = signal.send(());
    }
}

pub(super) async fn run<T>(app_id: String, work: impl Future<Output = Result<T, String>>) -> Result<T, String> {
    let (_signal, mut rx) = {
        let mut requests = registry().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        requests.retain(|_, signal| signal.strong_count() > 0);
        let slot = requests.entry(app_id.trim().to_owned()).or_default();
        let signal = slot.upgrade().unwrap_or_else(|| Arc::new(watch::channel(()).0));
        *slot = Arc::downgrade(&signal);
        let rx = signal.subscribe();
        (signal, rx)
    };
    tokio::select! {
        biased;
        _ = rx.changed() => Err("Запрос отменён".into()),
        result = work => result,
    }
}

#[derive(Clone, Copy)]
pub(super) enum Query {
    List,
    Metadata,
}

#[derive(Default)]
struct Timing {
    estimate: Option<Duration>,
    timeout_at: Option<Instant>,
}

impl Timing {
    fn budget(&self, query: Query) -> Duration {
        let (floor, cold, ceiling) = match query {
            Query::List => (35, 48, ACCOUNT_VERSION_PROBE_TIMEOUT_SECS),
            Query::Metadata => (12, 24, 45),
        };
        let upper = Duration::from_secs(ceiling);
        if self.timeout_at.is_some_and(|at| at.elapsed() < Duration::from_secs(120)) {
            return upper;
        }
        self.estimate.map(|avg| (avg * 2 + Duration::from_secs(6))
            .clamp(Duration::from_secs(floor), upper)).unwrap_or(Duration::from_secs(cold))
    }

    fn observe(&mut self, elapsed: Duration, timeout: bool) {
        self.timeout_at = timeout.then(Instant::now);
        if !timeout {
            self.estimate = Some(self.estimate.map_or(elapsed, |old| (old * 3 + elapsed) / 4));
        }
    }
}

impl Query {
    fn timing(self) -> &'static Mutex<Timing> {
        static LIST: OnceLock<Mutex<Timing>> = OnceLock::new();
        static METADATA: OnceLock<Mutex<Timing>> = OnceLock::new();
        match self {
            Self::List => LIST.get_or_init(Default::default),
            Self::Metadata => METADATA.get_or_init(Default::default),
        }
    }

    pub(super) fn budget(self) -> Duration {
        self.timing().lock().unwrap_or_else(std::sync::PoisonError::into_inner).budget(self)
    }

    pub(super) fn cooling_down(self) -> bool {
        self.timing().lock().unwrap_or_else(std::sync::PoisonError::into_inner)
            .timeout_at.is_some_and(|at| at.elapsed() < Duration::from_secs(8))
    }

    pub(super) fn record(self, started: Instant, result: &Result<String, String>) {
        let timeout = result.as_ref().is_err_and(|e| is_process_timeout_error(e));
        if timeout || result.is_ok() {
            self.timing().lock().unwrap_or_else(std::sync::PoisonError::into_inner)
                .observe(started.elapsed(), timeout);
        }
        if timeout {
            let _ = BATCH_TIMEOUT.try_with(|flag| flag.set(true));
        }
    }
}

tokio::task_local! {
    static BATCH_TIMEOUT: std::cell::Cell<bool>;
}

pub(super) async fn batch<T>(work: impl Future<Output = T>) -> T {
    if BATCH_TIMEOUT.try_with(|_| ()).is_ok() {
        work.await
    } else {
        BATCH_TIMEOUT.scope(std::cell::Cell::new(false), work).await
    }
}

pub(super) fn timed_out() -> bool {
    BATCH_TIMEOUT.try_with(|flag| flag.get()).unwrap_or(false)
}

pub(super) fn scope(email: &str, region: &str) -> String {
    format!("{}|{}", super::normalize_account_email(email), region.trim().to_ascii_uppercase())
}

pub(super) fn fresh(age: Duration, negative: bool) -> bool {
    age < Duration::from_secs(if negative { super::NOT_PURCHASED_RECHECK_SECS } else { super::VERSION_LIST_TTL_SECS })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timings_adapt_without_cutting_off_cold_lists() {
        let mut timing = Timing::default();
        let cold = timing.budget(Query::List);
        timing.observe(Duration::from_secs(1), false);
        assert!(timing.budget(Query::List) < cold);
        assert!(timing.budget(Query::List) > Duration::from_secs(25));
        timing.observe(cold, true);
        assert_eq!(timing.budget(Query::List).as_secs(), ACCOUNT_VERSION_PROBE_TIMEOUT_SECS);
        assert!(timing.budget(Query::Metadata) < cold);
    }

    #[test]
    fn negative_answers_expire_before_owned_lists() {
        let minute = Duration::from_secs(super::super::NOT_PURCHASED_RECHECK_SECS);
        assert!(fresh(Duration::ZERO, true));
        assert!(!fresh(minute, true));
        assert!(fresh(minute, false));
        assert!(!fresh(Duration::from_secs(super::super::VERSION_LIST_TTL_SECS), false));
    }

    #[test]
    fn storefront_and_account_both_partition_ownership() {
        let key = scope(" Owner@example.com ", "usa");
        assert_eq!(key, scope("owner@example.com", "USA"));
        assert_ne!(key, scope("owner@example.com", "DEU"));
        assert_ne!(key, scope("other@example.com", "USA"));
    }

    #[tokio::test]
    async fn cancellation_is_local_and_reopening_starts_a_new_generation() {
        let id = "test-card";
        let (a, b, other) = tokio::join!(biased;
            run::<()>(id.into(), std::future::pending()),
            run::<()>(id.into(), std::future::pending()),
            run("other-card".into(), async { cancel(id); tokio::task::yield_now().await; Ok(()) }),
        );
        assert!(a.is_err() && b.is_err() && other.is_ok());
        assert!(run(id.into(), async { Ok(()) }).await.is_ok());
    }

    #[tokio::test]
    async fn timeout_stops_only_its_own_batch() {
        batch(async {
            BATCH_TIMEOUT.with(|flag| flag.set(true));
            assert!(batch(async { timed_out() }).await);
        }).await;
        assert!(!batch(async { timed_out() }).await);
    }
}
