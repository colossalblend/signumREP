use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
    time::{Duration, Instant},
};

pub const PARK: &str = "SIGNUM_DOWNLOAD_PAUSED";

pub fn delay(bytes: u64, limit: u64, elapsed: Duration) -> Option<Duration> {
    if limit == 0 {
        return None;
    }
    Duration::from_secs_f64(bytes as f64 / limit as f64)
        .checked_sub(elapsed)
        .filter(|d| !d.is_zero())
}

pub fn range_total(header: Option<&str>, offset: u64, length: Option<u64>) -> Option<u64> {
    let (interval, total) = header?.strip_prefix("bytes ")?.split_once('/')?;
    let (first, last) = interval.split_once('-')?;
    let total = total.parse::<u64>().ok()?;
    let end = last.parse::<u64>().ok()?.checked_add(1)?;
    (first.parse::<u64>().ok()? == offset
        && offset < end
        && end <= total
        && length.is_none_or(|n| n == end - offset))
    .then_some(total)
}

#[derive(Debug, Default, Clone, serde::Serialize)]
pub struct Stats {
    downloaded_bytes: Option<u64>,
    total_bytes: Option<u64>,
    speed_bps: Option<u64>,
    eta_seconds: Option<u64>,
    can_pause: bool,
    paused: bool,
}

#[derive(Default)]
struct Transfer {
    stats: Stats,
    sample: Option<(Instant, u64)>,
    last_change: Option<Instant>,
    exact: bool,
    stopping: bool,
    parked: bool,
}

impl Transfer {
    fn record(&mut self, now: Instant, bytes: u64, total: Option<u64>) {
        let s = &mut self.stats;
        if s.downloaded_bytes.is_some_and(|prev| bytes < prev)
            || self.last_change.is_some_and(|t| now.duration_since(t) > Duration::from_secs(3))
        {
            self.sample = None;
            s.speed_bps = None;
        }
        if s.downloaded_bytes != Some(bytes) {
            self.last_change = Some(now);
        }
        s.downloaded_bytes = Some(bytes);
        s.total_bytes = total.filter(|&n| n > 0 && n >= bytes);
        s.can_pause = s.total_bytes != Some(bytes);
        let (start, base) = *self.sample.get_or_insert((now, bytes));
        let elapsed = now.duration_since(start);
        if elapsed >= Duration::from_millis(500) {
            // Сглаживаем рывки записи на диск с учётом интервала между замерами.
            let seconds = elapsed.as_secs_f64();
            let rate = (bytes - base) as f64 / seconds;
            let weight = 1.0 - (-seconds / 2.0).exp();
            s.speed_bps = match s.speed_bps {
                Some(prev) => Some((prev as f64 + weight * (rate - prev as f64)).round() as u64),
                None if bytes > base => Some(rate.round() as u64),
                None => None,
            };
            self.sample = Some((now, bytes));
        }
    }

    fn snapshot(&self, now: Instant) -> Stats {
        let mut s = self.stats.clone();
        if s.paused
            || self.stopping
            || self.parked
            || self
                .last_change
                .is_some_and(|t| now.duration_since(t) > Duration::from_secs(3))
        {
            s.speed_bps = Some(0);
        }
        if let (Some(done), Some(total), Some(speed)) = (
            s.downloaded_bytes,
            s.total_bytes,
            s.speed_bps.filter(|&v| v > 0),
        ) {
            s.eta_seconds = Some((total - done).div_ceil(speed));
        }
        s
    }
}

type Transfers = HashMap<String, Transfer>;
static ACTIVE: OnceLock<Mutex<Transfers>> = OnceLock::new();

fn active() -> MutexGuard<'static, Transfers> {
    ACTIVE
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[cfg(windows)]
pub fn try_paused(id: &str) -> bool {
    ACTIVE
        .get()
        .and_then(|m| m.try_lock().ok())
        .is_some_and(|map| map.get(id).is_some_and(|t| t.stats.paused))
}

pub fn paused(id: &str) -> bool {
    active().get(id).is_some_and(|t| t.stats.paused)
}

pub fn restore_paused(id: &str, prefix: Option<u64>) {
    let stats = Stats {
        downloaded_bytes: prefix,
        can_pause: true,
        paused: true,
        ..Default::default()
    };
    active().insert(id.into(), Transfer { stats, parked: true, ..Default::default() });
}

pub fn claim(id: &str) -> bool {
    let mut map = active();
    if map.get(id).is_some_and(|t| t.stats.paused) {
        return false;
    }
    map.remove(id);
    true
}

pub fn stats(id: &str) -> Option<Stats> {
    active().get(id).map(|t| t.snapshot(Instant::now()))
}

pub fn set_paused(id: &str, value: bool) -> Result<bool, String> {
    let mut map = active();
    let t = map
        .get_mut(id)
        .filter(|t| t.stats.can_pause || t.stats.paused)
        .ok_or("Загрузка уже завершена или не поддерживает паузу.")?;
    if t.stats.paused != value {
        t.sample = None;
        t.last_change = None;
        t.stats.speed_bps = None;
        t.stats.paused = value;
    }
    Ok(t.parked)
}

pub fn stop_requested(id: &str) -> bool {
    let mut map = active();
    let Some(t) = map.get_mut(id) else {
        return false;
    };
    t.stopping |= t.stats.paused;
    t.stopping
}

pub fn park(id: &str, prefix: Option<u64>) -> bool {
    let mut map = active();
    let Some(t) = map.get_mut(id).filter(|t| t.stopping) else {
        return false;
    };
    t.parked = true;
    t.stats.can_pause = true;
    t.stats.downloaded_bytes = prefix;
    t.stats.total_bytes = t.stats.total_bytes.filter(|&n| n >= prefix.unwrap_or(0));
    true
}

pub fn clear(id: &str) {
    active().remove(id);
}

pub fn parse_bytes(line: &str) -> Option<(u64, u64)> {
    let (done, total) = line.strip_prefix("IPA_BYTES:")?.split_once(':')?;
    let (done, total) = (done.parse().ok()?, total.parse().ok()?);
    (total == 0 || done <= total).then_some((done, total))
}

pub fn file_sample(id: &str, bytes: u64) {
    let mut map = active();
    let Some(t) = map.get_mut(id).filter(|t| !t.exact && !t.stopping) else {
        return;
    };
    t.record(Instant::now(), bytes, None);
    t.stats.can_pause = false;
}

pub fn record(id: &str, bytes: u64, total: Option<u64>) {
    let mut map = active();
    let Some(t) = map.get_mut(id).filter(|t| !t.stopping) else {
        return;
    };
    if !t.exact {
        t.exact = true;
        t.sample = None;
        t.stats.speed_bps = None;
    }
    t.record(Instant::now(), bytes, total);
}

pub struct Flow {
    pub id: String,
    pub limit_bps: u64,
    cancelled: Arc<AtomicBool>,
    pub progress: Option<crate::ProcessProgress>,
}

impl Flow {
    pub fn new(id: &str, kib: u32, cancelled: Arc<AtomicBool>) -> Self {
        active().insert(id.into(), Transfer::default());
        Self {
            id: id.into(),
            limit_bps: u64::from(kib) * 1024,
            cancelled,
            progress: None,
        }
    }

    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Relaxed) {
            return Err("Загрузка отменена".into());
        }
        if stop_requested(&self.id) {
            return Err(PARK.into());
        }
        Ok(())
    }

    pub async fn interrupt(&self) -> String {
        loop {
            if let Err(e) = self.check() {
                return e;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

impl Drop for Flow {
    fn drop(&mut self) {
        let mut map = active();
        if !map.get(&self.id).is_some_and(|t| t.stopping) {
            map.remove(&self.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restored_pause_requires_an_explicit_resume() {
        let id = "paused-before-exit";
        restore_paused(id, Some(357));
        assert!(!claim(id));
        assert_eq!(stats(id).unwrap().downloaded_bytes, Some(357));
        assert!(set_paused(id, false).unwrap());
        assert!(claim(id));
        assert!(stats(id).is_none());
    }

    #[test]
    fn limit_counts_only_transferred_bytes_and_network_time() {
        assert_eq!(delay(1024, 0, Duration::ZERO), None);
        assert_eq!(
            delay(1024, 1024, Duration::from_millis(250)),
            Some(Duration::from_millis(750))
        );
        assert_eq!(delay(1024, 1024, Duration::from_secs(2)), None);
    }

    #[test]
    fn range_must_match_offset_length_and_size() {
        assert_eq!(range_total(Some("bytes 2-4/5"), 2, Some(3)), Some(5));
        assert_eq!(range_total(Some("bytes 1-4/5"), 2, None), None);
        assert_eq!(range_total(Some("bytes 2-4/5"), 2, Some(5)), None);
        assert_eq!(range_total(Some("bytes 2-5/5"), 2, None), None);
        assert_eq!(range_total(None, 2, None), None);
    }

    #[test]
    fn exact_bytes_and_eta_ignore_previous_session_and_reset_on_restart() {
        let mut t = Transfer::default();
        let start = Instant::now();
        t.record(start, 1_000_000, Some(1_003_001));
        let now = start + Duration::from_secs(1);
        t.record(now, 1_001_000, Some(1_003_001));
        assert_eq!(t.snapshot(now).speed_bps, Some(1000));
        assert_eq!(t.snapshot(now).eta_seconds, Some(3));
        assert_eq!(t.snapshot(now + Duration::from_secs(4)).eta_seconds, None);
        t.record(now, 0, None);
        assert_eq!(t.snapshot(now).speed_bps, None);
        assert_eq!(parse_bytes("IPA_BYTES:4294967297:0"), Some((4294967297, 0)));
        assert_eq!(parse_bytes("IPA_BYTES:7:2"), None);
        assert_eq!(parse_bytes("IPA_BYTES:-1:20"), None);
    }

    #[test]
    fn iphone_summary_requires_upload_and_device_markers_not_percent() {
        let mut p = crate::InstallerProgress::new(false);
        let mb = Some(1_048_576);
        p.parse("Uploading App.ipa --> PublicStaging/App.ipa").unwrap();
        assert!(p.parse("100%").is_none());
        assert_eq!(p.with_transfer_summary("USB", mb), "USB");
        p.parse("Installing 'com.example.test'").unwrap();
        assert!(p.upload_elapsed.is_some());
        p.upload_elapsed = Some(Duration::from_millis(5));
        assert!(!p.with_transfer_summary("USB", mb).contains("МБ/с"));
        p.upload_elapsed = Some(Duration::from_secs(2));
        p.parse("Install: ExtractingPackage (20%)").unwrap();
        assert!(p.with_transfer_summary("USB", mb).contains("1,00 МБ · средняя скорость ≈ 0,50 МБ/с"));
        assert!(!p.with_transfer_summary("USB", None).contains("МБ"));
        let mut wifi = crate::InstallerProgress::new(true);
        wifi.parse("Upgrade: Installing (90%)").unwrap();
        assert_eq!(wifi.with_transfer_summary("Wi-Fi", mb), "Wi-Fi");
    }

    #[test]
    fn burst_is_smoothed_but_a_stall_discards_the_old_rate() {
        let mut t = Transfer::default();
        let at = Instant::now();
        t.record(at, 0, None);
        t.record(at + Duration::from_secs(1), 1000, None);
        assert_eq!(t.snapshot(at + Duration::from_secs(1)).eta_seconds, None);
        t.record(at + Duration::from_secs(2), 4000, Some(10000));
        let rate = t.snapshot(at + Duration::from_secs(2)).speed_bps.unwrap();
        assert!((1001..3000).contains(&rate));
        let resumed = at + Duration::from_secs(8);
        assert_eq!(t.snapshot(resumed).speed_bps, Some(0));
        t.record(resumed, 5000, Some(10000));
        assert_eq!(t.snapshot(resumed).eta_seconds, None);
        t.record(resumed + Duration::from_secs(1), 5500, Some(10000));
        assert_eq!(t.snapshot(resumed + Duration::from_secs(1)).eta_seconds, Some(9));
    }

    #[tokio::test]
    async fn pause_drops_http_body_and_resume_requests_only_missing_bytes() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/ipa", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for resume in [false, true] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut lines = BufReader::new(&mut socket).lines();
                let mut headers = Vec::new();
                while let Some(line) = lines.next_line().await.unwrap() {
                    if line.is_empty() {
                        break;
                    }
                    headers.push(line.to_ascii_lowercase());
                }
                if resume {
                    assert!(headers.iter().any(|h| h == "range: bytes=3-"));
                    assert!(headers.iter().any(|h| h == "if-range: \"ipa\""));
                    socket.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 3-5/6\r\nContent-Length: 3\r\nETag: \"ipa\"\r\nConnection: close\r\n\r\ndef").await.unwrap();
                } else {
                    socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nETag: \"ipa\"\r\nConnection: close\r\n\r\nabc").await.unwrap();
                    let mut eof = String::new();
                    assert_eq!(BufReader::new(socket).read_line(&mut eof).await.unwrap(), 0);
                }
            }
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let dir = crate::catalog_download_temp_dir(&id).unwrap();
        let dest = dir.join("out.ipa");
        let test = async {
            let first = Flow::new(&id, 0, Default::default());
            let error =
                crate::apple_store::stream_ipa_with_resume(&client, &url, &dest, &first, |p| {
                    if p == 50.0 {
                        set_paused(&id, true).unwrap();
                    }
                })
                .await
                .unwrap_err();
            assert_eq!(error, PARK);
            drop(first);
            assert!(!dest.exists());
            assert!(park(&id, Some(3)));
            assert!(set_paused(&id, false).unwrap());
            let second = Flow::new(&id, 0, Default::default());
            crate::apple_store::stream_ipa_with_resume(&client, &url, &dest, &second, |_| {})
                .await
                .unwrap();
            server.await.unwrap();
            assert_eq!(std::fs::read(&dest).unwrap(), b"abcdef");
        };
        tokio::time::timeout(Duration::from_secs(5), test)
            .await
            .unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn pause_is_local_and_cancel_preempts_pause() {
        let flag = Arc::new(AtomicBool::new(false));
        let first = Flow::new("flow-a", 0, flag.clone());
        let second = Flow::new("flow-b", u32::MAX, Default::default());
        assert_eq!(first.limit_bps, 0);
        assert_eq!(second.limit_bps, u64::from(u32::MAX) * 1024);
        record(&first.id, 10, Some(50));
        set_paused(&first.id, true).unwrap();
        assert_eq!(first.check().unwrap_err(), PARK);
        assert!(second.check().is_ok());
        flag.store(true, Ordering::Relaxed);
        assert_eq!(first.interrupt().await, "Загрузка отменена");
        clear(&first.id);
    }
}
