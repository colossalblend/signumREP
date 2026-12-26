use super::*;
use wifi_sync::DeviceLinks;

pub(super) const LINK_LOST: &str = "Связь прервалась: iPhone отключён.";

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub(super) enum ResumeStop {
    Duplicate,
    Exhausted,
    BeforeSend,
}

impl ResumeStop {
    pub fn message(self) -> &'static str {
        match self {
            Self::Duplicate => "Такая задача уже есть в очереди. Повторный запуск остановлен.",
            Self::Exhausted => "Задача несколько раз прерывалась перезапуском Signum. Для продолжения нажмите «Повторить».",
            Self::BeforeSend => "Задача остановлена до передачи IPA. Для продолжения нажмите «Повторить».",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct Target {
    pub udid: Option<String>,
    pub method: String,
    pub download: Option<PathBuf>,
    pub verified_digest: Option<[u8; 32]>,
    #[serde(skip)]
    pub version_unconfirmed: bool,
    pub account: Option<String>,
    /// Catalog cards identify the download by App Store ID.
    pub from_catalog: bool,
    pub preserve_data: bool,
    pub restore_only: Option<(String, Option<String>)>,
    pub paused: bool,
    /// Once the IPA may have reached iOS, a restart must not submit it again.
    pub manual_retry: bool,
    pub resume_stop: Option<ResumeStop>,
    pub redirected: bool,
}

impl Target {
    pub(super) fn check_restore(&self, udid: &str, bundle: &str, apps: &HashMap<String, InstalledApp>) -> Result<(), String> {
        let Some((expected, Some(version))) = &self.restore_only else { return Err(INSTALL_UNCONFIRMED.into()) };
        if !self.preserve_data || expected != bundle || version.trim().is_empty()
            || !self.udid.as_deref().is_some_and(|id| id.eq_ignore_ascii_case(udid))
            || !apps.get(bundle).is_some_and(|app| !app.is_placeholder
                && app.marketing_version.as_deref().map(str::trim) == Some(version.trim())) {
            return Err("Не удалось подтвердить версию приложения на исходном iPhone. Данные не изменены.".into());
        }
        Ok(())
    }

    fn check_digest(&self, digest: [u8; 32]) -> Result<(), String> {
        if self.verified_digest.is_some_and(|expected| expected != digest) {
            return Err("IPA изменился после проверки. Выберите файл заново или повторите загрузку.".into());
        }
        Ok(())
    }

    pub(super) fn uses_catalog_id(&self, input: &CatalogInstallInput) -> bool {
        self.from_catalog && !self.preserve_data && !input.direct_identifier
    }

    pub async fn capture(app: &AppHandle) -> Self {
        let mut target = Self::new(app, None);
        if target.udid.is_none() && target.method != "server" && !demo_active() {
            if let Ok(Ok(links)) =
                tokio::time::timeout(Duration::from_millis(500), wifi_sync::device_links()).await
            {
                target.udid =
                    candidate(&links, None, target.method == "wifi").map(|d| d.udid.clone());
            }
        }
        target
    }

    pub fn new(app: &AppHandle, requested: Option<String>) -> Self {
        Self {
            udid: requested.or_else(|| selected_device_udid(app)),
            method: load_settings(app)
                .map(|s| s.install_method.trim().to_ascii_lowercase())
                .ok()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "usb".into()),
            ..Self::default()
        }
    }
}

pub(super) async fn target(app: &AppHandle, id: &str) -> Result<Target, String> {
    let state = app.state::<AppState>();
    let jobs = state.jobs.lock().await;
    let job = jobs.get(id).ok_or("Установка отменена")?;
    let mut target = job.target.clone();
    if target.method.is_empty() {
        let requested = match &job.retry_payload {
            Some(RetryPayload::SignAndInstall(input)) => input.udid.clone(),
            _ => None,
        };
        let fallback = Target::new(app, target.udid.or(requested));
        target.udid = fallback.udid;
        target.method = fallback.method;
    }
    Ok(target)
}

pub(super) fn persist(app: &AppHandle, id: &str, target: &Target) -> Result<(), String> {
    persist_target(app, id, target, false)
}

pub(super) fn persist_handoff(app: &AppHandle, id: &str, target: &Target) -> Result<(), String> {
    persist_target(app, id, target, true)
}

fn persist_target(app: &AppHandle, id: &str, target: &Target, handoff: bool) -> Result<(), String> {
    let _guard = JOB_CACHE_WRITE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut cache = load_cache(app);
    if let Some(record) = cache.pending_jobs.iter_mut().find(|job| job.id == id) {
        record.target = target.clone();
        if handoff && record.local_path.is_some() {
            record.delivery = Some(IpaDelivery::Usb);
        }
        save_locked_cache(app, cache, &_guard)?;
    } else {
        return Err("Не удалось сохранить этап установки. Задача отсутствует в очереди восстановления.".into());
    }
    Ok(())
}

pub(super) async fn save_download(
    app: &AppHandle,
    id: &str,
    path: &Path,
    email: String,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut jobs = state.jobs.lock().await;
    let job = jobs.get_mut(id).ok_or("Установка отменена")?;
    job.target.download = Some(path.to_owned());
    job.target.verified_digest = None;
    job.target.account = Some(email);
    ensure_not_cancelled(&state, id)?;
    persist(app, id, &job.target)
}

pub(super) async fn require_manual_retry(app: &AppHandle, id: &str) -> Result<(), String> {
    commit_route(app, id, None).await.map(|_| ())
}

// Freeze the destination under the same lock as a user-initiated switch.
pub(super) async fn commit_route(app: &AppHandle, id: &str, expected: Option<&Target>) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let mut jobs = state.jobs.lock().await;
    ensure_not_cancelled(&state, id)?;
    let job = jobs.get_mut(id).ok_or("Установка отменена")?;
    if expected.is_some_and(|route| !job.target.same_route(route)) { return Ok(false); }
    let mut target = job.target.clone();
    if expected.is_none() && !target.manual_retry { target.resume_stop = Some(ResumeStop::BeforeSend); }
    target.manual_retry = true;
    if job.retry_payload.is_some() {
        persist(app, id, &target)?;
    }
    job.target = target;
    Ok(true)
}

impl Target {
    fn same_route(&self, other: &Self) -> bool {
        self.method == other.method && self.udid == other.udid
    }
}

pub(super) async fn select_waiting(app: &AppHandle, udid: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    for job in state.jobs.lock().await.values_mut() {
        if job.phase == "waiting_device"
            && matches!(job.status, JobStatus::Running)
            && job.target.udid.is_none()
        {
            job.target.udid = Some(udid.to_owned());
            if job.retry_payload.is_some() { persist(app, &job.id, &job.target)?; }
        }
    }
    Ok(())
}

impl InstallQueue {
    pub(super) async fn active(&self, id: &str) -> bool {
        let current = self.current.lock().await;
        current.as_deref() == Some(id) || self.waiting.lock().unwrap().contains(id)
    }

    pub(super) async fn release(&self, id: &str) {
        let mut current = self.current.lock().await;
        self.waiting.lock().unwrap().remove(id);
        if current.as_deref() == Some(id) {
            *current = None;
            self.changed.notify_one();
        }
    }

    async fn yield_slot(&self, id: &str) {
        let mut current = self.current.lock().await;
        if current.as_deref() == Some(id) {
            self.waiting.lock().unwrap().insert(id.into());
            *current = None;
            self.changed.notify_one();
        }
    }

    pub(super) async fn claim(&self, id: &str) -> bool {
        let mut current = self.current.lock().await;
        if current.as_deref() == Some(id) {
            return true;
        }
        if current.is_some()
            || self.paused.load(Ordering::Relaxed)
            || !self.waiting.lock().unwrap().remove(id)
        {
            return false;
        }
        *current = Some(id.to_owned());
        true
    }

}

fn candidate<'a>(
    links: &'a [DeviceLinks],
    pinned: Option<&str>,
    wifi: bool,
) -> Option<&'a DeviceLinks> {
    let mut eligible = links.iter().filter(|d| {
        is_usable_device_udid(&d.udid)
            && (d.wifi || (!wifi && d.usb))
            && pinned.is_none_or(|id| id.eq_ignore_ascii_case(&d.udid))
    });
    let first = eligible.next()?;
    eligible.next().is_none().then_some(first)
}

pub(super) async fn park(app: &AppHandle, id: &str, percent: f64, message: &str) {
    let state = app.state::<AppState>();
    let changed = state
        .jobs
        .lock()
        .await
        .get(id)
        .is_some_and(|job| job.phase != "waiting_device" || job.message != message);
    if changed {
        update_job(
            app,
            id,
            "waiting_device",
            percent,
            message,
            JobStatus::Running,
            None,
        )
        .await;
        bank_creds_page::update_job_status(id, "waiting_device", percent, message, "running");
    }
    state.queue.yield_slot(id).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
}

pub(super) async fn device(
    app: &AppHandle,
    id: &str,
    percent: f64,
    wifi: bool,
) -> Result<DeviceInfo, String> {
    wait_device(app, id, percent, wifi, None).await?.ok_or_else(|| "Изменилось устройство установки".into())
}

pub(super) async fn wait_device(
    app: &AppHandle, id: &str, percent: f64, wifi: bool, expected: Option<&Target>,
) -> Result<Option<DeviceInfo>, String> {
    let state = app.state::<AppState>();
    let tools = resolve_tool_paths(app)?;
    require_idevice_tools(&tools)?;
    loop {
        ensure_not_cancelled(&state, id)?;
        let current = target(app, id).await?;
        if expected.is_some_and(|route| !current.same_route(route)) { return Ok(None); }
        let Ok(links) = state.queue.devices().await else {
            park(app, id, percent, "Служба связи с iPhone не отвечает. Повторяем поиск автоматически.").await;
            continue;
        };
        let pinned = current.udid;
        if pinned
            .as_deref()
            .is_some_and(|value| !is_usable_device_udid(value))
        {
            return Err("Некорректный UDID устройства.".into());
        }
        let Some(link) = candidate(&links, pinned.as_deref(), wifi) else {
            let message = if pinned.is_none() && links.len() > 1 {
                "Подключено несколько iPhone. Выберите устройство для установки."
            } else if wifi {
                "Ожидаем выбранный iPhone по Wi-Fi."
            } else if pinned.is_some() {
                "Подключите тот же iPhone и разблокируйте его. Установка продолжится автоматически."
            } else {
                "Подключите iPhone и разблокируйте его. Установка начнётся автоматически."
            };
            park(app, id, percent, message).await;
            continue;
        };
        if !state.queue.claim(id).await {
            tokio::time::sleep(Duration::from_millis(350)).await;
            continue;
        }
        ensure_not_cancelled(&state, id)?;
        let network = wifi || !link.usb;
        let probe = tokio::time::timeout(
            Duration::from_secs(5),
            probe_device_info(&tools.ideviceinfo, Some(&link.udid), network),
        )
        .await;
        let info = match probe {
            Ok(Ok(info)) if info.udid.eq_ignore_ascii_case(&link.udid) => info,
            Ok(Err(error)) if error.starts_with("Не удалось запустить") => {
                return Err(error)
            }
            _ => {
                park(
                    app,
                    id,
                    percent,
                    "Разблокируйте iPhone и подтвердите доверие компьютеру.",
                )
                .await;
                continue;
            }
        };
        let mut jobs = state.jobs.lock().await;
        ensure_not_cancelled(&state, id)?;
        let job = jobs.get_mut(id).ok_or("Установка отменена")?;
        if expected.is_some_and(|route| !job.target.same_route(route)) { return Ok(None); }
        if job
            .target
            .udid
            .as_deref()
            .is_some_and(|udid| !udid.eq_ignore_ascii_case(&info.udid))
        {
            continue;
        }
        if job.target.udid.is_none() {
            job.target.udid = Some(info.udid.clone());
            if job.retry_payload.is_some() { persist(app, id, &job.target)?; }
        }
        if let Some(RetryPayload::Catalog(input)) = &job.retry_payload {
            if let (Some(required), Some(current)) = (&input.min_ios, &info.product_version) {
                if compare_versions(current, required) < 0 {
                    return Err(format!(
                        "Нужна iOS {required} или выше; на устройстве iOS {current}"
                    ));
                }
            }
        }
        return Ok(Some(info));
    }
}

/// Only a failed *initial lookup* proves that no install was submitted.
/// Disappearance from usbmuxd after dispatch says nothing about the result.
pub(super) fn reconnect(error: &str, retried: bool) -> bool {
    !retried && error == device_not_found_message()
}

pub(super) async fn renew(
    app: &AppHandle,
    id: &str,
    path: &Path,
    udid: &str,
    link: &str,
) -> Result<(), String> {
    if !target(app, id).await?.udid.as_deref().is_some_and(|id| id.eq_ignore_ascii_case(udid)) {
        return Err("SIGN_IPA_DEVICE_DISCONNECTED".into());
    }
    let verified = verify(app, id, path, 90.0).await?;
    install_verified_on_device(app, id, path, 90.0, 99.0, verified, Some(link == "wifi")).await
}

#[derive(Debug)]
pub(super) struct IpaContents {
    pub bundle: String,
    pub version: Option<String>,
    pub digest: [u8; 32],
    min_ios: Option<String>,
    payload_bytes: u64,
    store_metadata: Option<plist::Dictionary>,
    store_license: bool,
}

impl IpaContents {
    pub(super) fn installed_version<'a>(&self, apps: &'a HashMap<String, InstalledApp>) -> Option<&'a str> {
        let app = apps.get(&self.bundle)?;
        if app.is_placeholder { return None; }
        app.marketing_version.as_deref().map(str::trim).filter(|v| !v.is_empty())
    }

    pub(super) fn is_store_ipa(&self) -> bool {
        self.store_license && self.store_metadata.as_ref().is_some_and(|meta| !meta.is_empty())
    }
}

pub(super) struct Verified {
    pub ipa: IpaContents,
    stamp: (u64, SystemTime),
}

impl Verified {
    pub fn unchanged(&self, path: &Path) -> bool {
        fs::metadata(path)
            .is_ok_and(|m| m.is_file() && m.len() == self.stamp.0 && m.modified().ok() == Some(self.stamp.1))
    }

    pub async fn preflight(&self, tools: &ToolPaths, device: &DeviceInfo) -> Result<(), String> {
        device_recovery::log_device(device);
        check_ios(device.product_version.as_deref(), self.ipa.min_ios.as_deref())?;
        let args = installer_args(&device.udid, device.connection == "wifi", vec![
            "-q".into(), "com.apple.disk_usage".into(),
        ]);
        // The dashboard probe deliberately waits for an idle queue. This is
        // the queue itself, using the same pinned device and transport as install.
        let free = run_process_raw_error(&tools.ideviceinfo, &args, Duration::from_secs(4), None)
            .await.ok().and_then(|output| available_bytes(&output));
        let packed = self.stamp.0;
        let payload = self.ipa.payload_bytes;
        diag_log::note("install", &format!(
            "preflight: link={} archive={packed} payload={payload} free={free:?}", device.connection
        ));
        check_space(free, packed, payload)
    }
}

fn check_ios(current: Option<&str>, required: Option<&str>) -> Result<(), String> {
    let Some(required) = required else { return Ok(()); };
    let valid = |v: &str| v.split('.').all(|part| part.parse::<u32>().is_ok());
    if !valid(required) {
        return Err("Некорректная MinimumOSVersion в Info.plist приложения.".into());
    }
    let current = current.filter(|version| valid(version))
        .ok_or("Не удалось определить версию iOS на выбранном iPhone. Разблокируйте его и проверьте подключение.")?;
    if compare_versions(current, required) < 0 {
        return Err(format!("Для этого IPA нужна iOS {required} или выше; на iPhone iOS {current}. Выберите более раннюю версию приложения или обновите iOS."));
    }
    Ok(())
}

fn available_bytes(output: &str) -> Option<u64> {
    let fields = parse_key_values(output);
    let free = fields.get("TotalDataAvailable").or_else(|| fields.get("AmountDataAvailable"))?
        .parse::<u64>().ok()?;
    if let Some(total) = fields.get("TotalDiskCapacity") {
        let total = total.parse::<u64>().ok()?;
        if total == 0 || free > total { return None; }
    }
    Some(free)
}

fn check_space(free: Option<u64>, packed: u64, payload: u64) -> Result<(), String> {
    // Both the staged archive and the extracted app must fit. Do not assume
    // how much iOS can reclaim or charge a guessed multiplier for updates.
    let minimum = packed.max(payload);
    if let Some(free) = free.filter(|free| *free < minimum) {
        const MIB: u64 = 1024 * 1024;
        return Err(format!("На iPhone недостаточно места: свободно {} МиБ, для этого IPA нужно не менее {} МиБ. Освободите место в «Настройки» → «Основные» → «Хранилище iPhone» и повторите установку.", free / MIB, minimum.div_ceil(MIB)));
    }
    Ok(())
}

// The verifier streams bytes only. Apple resource names can contain colons
// (e.g. localized time formats), which Windows extraction must still reject.
fn valid_ipa_entry(name: &str) -> bool {
    let path = name.strip_suffix('/').unwrap_or(name);
    !path.contains(['\\', '\0']) && path.split('/').all(|segment| {
        !matches!(segment, "" | "." | "..")
            && !(segment.as_bytes().get(1) == Some(&b':') && segment.as_bytes()[0].is_ascii_alphabetic())
    })
}

pub(super) fn snapshot(apps: Vec<InstalledApp>) -> Option<HashMap<String, InstalledApp>> {
    let mut result = HashMap::new();
    for app in apps {
        if app.bundle_id.trim().is_empty() || result.insert(app.bundle_id.clone(), app).is_some() {
            return None;
        }
    }
    Some(result)
}

#[derive(Debug, PartialEq)]
enum VersionCheck { Match, Mismatch, Unknown }

fn compare_installed(want: &str, previous: Option<&str>, current: Option<&str>) -> VersionCheck {
    match current {
        Some(have) if have == want => VersionCheck::Match,
        Some(have) if previous == Some(have) => VersionCheck::Mismatch,
        _ => VersionCheck::Unknown,
    }
}

async fn unconfirmed(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut jobs = state.jobs.lock().await;
    let job = jobs.get_mut(id).ok_or("Установка отменена")?;
    job.target.version_unconfirmed = true;
    Ok(())
}

pub(super) async fn confirm_version(
    app: &AppHandle, id: &str, ipa: &IpaContents, progress: f64, udid: &str, network: bool,
) -> Result<(), String> {
    let Some(want) = ipa.version.as_deref().map(str::trim).filter(|v| !v.is_empty()) else {
        install_diag::mark(id, "version_unknown");
        return unconfirmed(app, id).await;
    };
    install_diag::mark(id, "check_installed_version");
    update_job(app, id, "install", progress, "Проверяем версию приложения на iPhone…", JobStatus::Running, None).await;
    let mut previous = None;
    for attempt in 0..2 {
        if attempt != 0 { tokio::time::sleep(Duration::from_secs(2)).await; }
        ensure_not_cancelled(&app.state::<AppState>(), id)?;
        let apps = installed_snapshot_before_install(app, udid, network).await;
        ensure_not_cancelled(&app.state::<AppState>(), id)?;
        let current = apps.as_ref().and_then(|apps| ipa.installed_version(apps));
        match compare_installed(want, previous.as_deref(), current) {
            VersionCheck::Match => {
                install_diag::mark(id, "version_confirmed");
                return Ok(());
            }
            VersionCheck::Mismatch => {
                install_diag::mark(id, "version_mismatch");
                let have = current.unwrap_or_default();
                return Err(format!("На iPhone установлена версия {have}, ожидалась {want}. Проверьте приложение перед повторной установкой."));
            }
            VersionCheck::Unknown => previous = current.map(str::to_owned),
        }
    }
    install_diag::mark(id, "version_unconfirmed");
    unconfirmed(app, id).await
}

fn inspect<R: Read + Seek>(
    reader: R,
    cancel: &AtomicBool,
) -> Result<IpaContents, String> {
    let mut zip = zip::ZipArchive::new(reader).map_err(|e| e.to_string())?;
    if zip.is_empty() || zip.has_overlapping_entries().map_err(|e| e.to_string())? {
        return Err("Пустой архив или пересекающиеся записи ZIP".into());
    }
    let mut buffer = vec![0; 128 * 1024];
    let mut root = None;
    let mut plist = Vec::new();
    let mut digest = Sha256::new();
    let mut total = 0u64;
    let mut payload_bytes = 0u64;
    let mut metadata = Vec::new();
    let mut store_license = false;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.into_owned();
        if !valid_ipa_entry(&name) {
            return Err("Некорректный путь в ZIP".into());
        }
        let store_info = name == "iTunesMetadata.plist" && entry.is_file()
            && entry.size() <= 8 * 1024 * 1024;
        let mut info = false;
        if let Some((folder, rest)) = name
            .strip_prefix("Payload/")
            .and_then(|path| path.split_once('/'))
        {
            if folder.ends_with(".app") {
                if folder == ".app"
                    || root.get_or_insert_with(|| folder.to_owned()).as_str() != folder
                {
                    return Err("В Payload должно быть ровно одно приложение".into());
                }
                payload_bytes = payload_bytes.saturating_add(entry.size());
                if rest.strip_prefix("SC_Info/").is_some_and(|file| {
                    !file.contains('/') && file.len() > 5 && file.ends_with(".sinf")
                }) && entry.is_file() && entry.size() > 0 {
                    store_license = true;
                }
                info = rest == "Info.plist";
                if info && (!entry.is_file() || !plist.is_empty() || entry.size() > 8 * 1024 * 1024)
                {
                    return Err("Некорректный Info.plist".into());
                }
            }
        }
        total = total.saturating_add(entry.size());
        if total > 64 * 1024 * 1024 * 1024 {
            return Err("Слишком большой объём данных IPA".into());
        }
        digest.update(name.as_bytes());
        digest.update([0]);
        digest.update(entry.size().to_le_bytes());
        let mut size = 0;
        // zip проверяет CRC при чтении до EOF, а не при открытии записи.
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("Установка отменена".into());
            }
            let n = entry
                .read(&mut buffer)
                .map_err(|e| format!("{name}: {e}"))?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if size > entry.size() {
                return Err("Неверный размер записи ZIP".into());
            }
            digest.update(&buffer[..n]);
            if info {
                plist.extend_from_slice(&buffer[..n]);
            } else if store_info {
                metadata.extend_from_slice(&buffer[..n]);
            }
        }
        if size != entry.size() {
            return Err("Неполная запись ZIP".into());
        }
    }
    let root = root.ok_or("Нет Payload/*.app")?;
    let value =
        plist::Value::from_reader(Cursor::new(plist)).map_err(|e| format!("Info.plist: {e}"))?;
    let dict = value.as_dictionary().ok_or("Некорректный Info.plist")?;
    let bundle = plist_string(dict, &["CFBundleIdentifier"])
        .filter(|s| !s.trim().is_empty())
        .ok_or("Нет Bundle ID")?;
    if dict
        .get("CFBundlePackageType")
        .is_some_and(|v| v.as_string() != Some("APPL"))
    {
        return Err("В Payload нет приложения типа APPL".into());
    }
    let binary = plist_string(dict, &["CFBundleExecutable"])
        .filter(|s| !s.trim().is_empty() && !s.contains(['/', '\\', '\0']) && s != "Info.plist")
        .ok_or("Нет имени исполняемого файла")?;
    let file = zip
        .by_name(&format!("Payload/{root}/{binary}"))
        .map_err(|_| "Не найден исполняемый файл приложения")?;
    if !file.is_file() || file.size() == 0 {
        return Err("Пустой исполняемый файл приложения".into());
    }
    let min_ios = plist_string(dict, &["MinimumOSVersion"]);
    if dict.get("MinimumOSVersion").is_some() && min_ios.is_none() {
        return Err("Некорректная MinimumOSVersion в Info.plist приложения".into());
    }
    Ok(IpaContents {
        bundle,
        version: plist_string(dict, &["CFBundleShortVersionString"]),
        digest: digest.finalize().into(),
        min_ios,
        payload_bytes,
        store_metadata: match plist::Value::from_reader(Cursor::new(metadata)) {
            Ok(plist::Value::Dictionary(dict)) => Some(dict),
            _ => None,
        },
        store_license,
    })
}

fn validate_catalog(ipa: &IpaContents, input: &CatalogInstallInput, target: &Target) -> Result<(), String> {
    if target.preserve_data && ipa.version.as_deref().is_none_or(|v| v.trim().is_empty()) {
        return Err("В IPA не указана версия приложения. Откат с сохранением данных остановлен до установки.".into());
    }
    let catalog = target.uses_catalog_id(input);
    let by_store_id = catalog || is_placeholder_bundle_id(&input.bundle_id);
    if !by_store_id && !ipa.bundle.eq_ignore_ascii_case(&input.bundle_id) {
        return Err("Bundle ID в IPA не совпадает с выбранным приложением.".into());
    }
    let metadata = ipa.store_metadata.as_ref().filter(|dict| !dict.is_empty())
        .ok_or("В IPA нет корректных данных App Store (iTunesMetadata.plist). Скачайте приложение заново из покупок.")?;
    if !ipa.store_license {
        return Err("В IPA нет данных лицензии App Store для приложения (SC_Info/*.sinf). Скачайте приложение заново из покупок.".into());
    }
    let actual = metadata.get("itemId").and_then(plist_item_id);
    let expected = normalized_app_store_id(input.app_store_id.as_deref());
    let store_matches = match (expected, actual.as_deref()) {
        (Some(id), Some(found)) => id == found && id.parse::<u64>().is_ok_and(|n| n > 0),
        _ => !by_store_id,
    };
    if !store_matches {
        return Err("Не удалось подтвердить App Store ID выбранного приложения в IPA.".into());
    }
    match (target.account.as_deref(), store_metadata_account(metadata)) {
        (Some(email), Some(found)) if normalize_account_email(email) != found => {
            return Err("IPA получен для другого Apple ID. Скачайте приложение заново из покупок.".into());
        }
        (Some(_), Some(found)) if !found.is_empty() => {}
        _ if catalog => return Err("Не удалось подтвердить Apple ID загрузки в IPA.".into()),
        _ => {}
    }
    // Both values come from the IPA. Older downloads can omit the Store bundle.
    if catalog && metadata.get("softwareVersionBundleId")
        .and_then(plist::Value::as_string)
        .is_some_and(|bundle| !bundle.trim().is_empty() && !bundle.trim().eq_ignore_ascii_case(&ipa.bundle))
    {
        return Err("Данные App Store внутри IPA не соответствуют приложению. Скачайте файл заново.".into());
    }
    validate_store_version(input, || store_metadata_version(metadata))
}

async fn check(path: PathBuf, cancel: Arc<AtomicBool>) -> Result<Verified, String> {
    tokio::task::spawn_blocking(move || {
        let file = fs::File::open(&path).map_err(|e| format!("Не удалось открыть IPA: {e}"))?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Выберите файл IPA".into());
        }
        let stamp = (meta.len(), meta.modified().map_err(|e| e.to_string())?);
        let ipa = inspect(std::io::BufReader::new(file), &cancel)
            .map_err(|e| format!("IPA не прошёл проверку целостности: {e}"))?;
        let verified = Verified { ipa, stamp };
        if !verified.unchanged(&path) {
            return Err("IPA изменился во время проверки".into());
        }
        Ok(verified)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(super) async fn verify(
    app: &AppHandle,
    id: &str,
    path: &Path,
    percent: f64,
) -> Result<Verified, String> {
    let state = app.state::<AppState>();
    ensure_not_cancelled(&state, id)?;
    let message = "Проверяем целостность IPA…";
    update_job(
        app,
        id,
        "verifying",
        percent,
        message,
        JobStatus::Running,
        None,
    )
    .await;
    bank_creds_page::update_job_status(id, "verifying", percent, message, "running");
    install_diag::mark(id, "inspect_ipa");
    let result = check(path.to_owned(), job_cancel_flag(&state, id)).await;
    let result = install_diag::observe(id, "inspect_ipa", result);
    ensure_not_cancelled(&state, id)?;
    let mut jobs = state.jobs.lock().await;
    let job = jobs.get_mut(id).ok_or("Установка отменена")?;
    let catalog = match &job.retry_payload {
        Some(RetryPayload::Catalog(input)) => Some(input),
        Some(RetryPayload::Local(..)) => None,
        _ => return result,
    };
    let verified = match result.and_then(|verified| {
        install_diag::observe(id, "check_digest", job.target.check_digest(verified.ipa.digest))?;
        if let Some(input) = catalog {
            install_diag::observe(id, "catalog_metadata", validate_catalog(&verified.ipa, input, &job.target))?;
        }
        Ok(verified)
    }) {
        Ok(verified) => verified,
        Err(error) => {
            if catalog.is_some() && !is_job_cancelled(&state, id) {
                job.target.download = None;
                job.target.verified_digest = None;
                persist(app, id, &job.target)?;
            }
            return Err(error);
        }
    };
    if job.target.verified_digest.is_none() {
        let mut checkpoint = job.target.clone();
        checkpoint.verified_digest = Some(verified.ipa.digest);
        persist(app, id, &checkpoint)?;
        job.target = checkpoint;
        install_diag::mark(id, "ipa_checkpoint");
    } else {
        install_diag::mark(id, "ipa_revalidated");
    }
    let Some(input) = catalog else { return Ok(verified) };
    let bundle = &verified.ipa.bundle;
    if !job.target.preserve_data && (job.target.from_catalog || is_placeholder_bundle_id(&input.bundle_id)) {
        job.subtitle = bundle.clone();
    }
    let history = job.target.account.clone().zip(input.app_store_id.clone());
    drop(jobs);
    if let Some((email, adam)) = history {
        history_secrets::update_history_app_bundle(&email, &adam, bundle);
    }
    Ok(verified)
}

#[tauri::command(rename = "start_install_server")]
pub async fn start_verified_install_server(
    app: AppHandle,
    ipa_path: String,
    title: Option<String>,
    bundle_id: Option<String>,
    version: Option<String>,
) -> Result<install_server::InstallServerState, String> {
    check(PathBuf::from(&ipa_path), Arc::new(AtomicBool::new(false))).await?;
    install_server::start_install_server(app, ipa_path, title, bundle_id, version).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "00008030-0000000000000001";
    const B: &str = "00008030-0000000000000002";

    #[test]
    fn verified_checkpoint_survives_restart_and_rejects_replaced_ipa() {
        let mut target: Target = serde_json::from_str("{}").unwrap();
        assert!(target.check_digest([1; 32]).is_ok());
        target.verified_digest = Some([1; 32]);
        target.manual_retry = true;
        let restored: Target = serde_json::from_slice(&serde_json::to_vec(&target).unwrap()).unwrap();
        assert!(restored.manual_retry);
        assert!(restored.check_digest([1; 32]).is_ok());
        assert!(restored.check_digest([2; 32]).is_err());
    }

    #[test]
    fn restore_only_requires_same_phone_bundle_and_version() {
        let target = Target { preserve_data: true, udid: Some(A.into()),
            restore_only: Some(("app".into(), Some("1".into()))), ..Target::default() };
        let mut apps = snapshot(vec![InstalledApp { bundle_id: "app".into(), name: None,
            marketing_version: Some("1".into()), version: Some("1".into()), app_store_id: None, is_placeholder: false }]).unwrap();
        assert!(target.check_restore(A, "app", &apps).is_ok());
        assert!(target.check_restore(B, "app", &apps).is_err());
        assert!(target.check_restore(A, "other", &apps).is_err());
        apps.get_mut("app").unwrap().marketing_version = Some("2".into());
        assert!(target.check_restore(A, "app", &apps).is_err());
        apps.get_mut("app").unwrap().marketing_version = None;
        assert!(target.check_restore(A, "app", &apps).is_err());
    }

    #[test]
    fn stale_or_unavailable_version_is_not_a_confirmed_mismatch() {
        assert_eq!(compare_installed("2", None, Some("1")), VersionCheck::Unknown);
        assert_eq!(compare_installed("2", Some("1"), None), VersionCheck::Unknown);
        assert_eq!(compare_installed("2", Some("1"), Some("3")), VersionCheck::Unknown);
        assert_eq!(compare_installed("2", Some("1"), Some("2")), VersionCheck::Match);
        assert_eq!(compare_installed("2", Some("1"), Some("1")), VersionCheck::Mismatch);
    }

    #[test]
    fn installed_version_requires_one_real_app_and_marketing_version() {
        let ipa = inspect(Cursor::new(archive("Payload/App.app", "Program", None)), &AtomicBool::new(false)).unwrap();
        let mut app = InstalledApp { bundle_id: ipa.bundle.clone(), name: None, marketing_version: None,
            version: Some("42".into()), app_store_id: None, is_placeholder: false };
        assert_eq!(ipa.installed_version(&snapshot(vec![app.clone()]).unwrap()), None);
        app.marketing_version = Some("1.2".into());
        assert_eq!(ipa.installed_version(&snapshot(vec![app.clone()]).unwrap()), Some("1.2"));
        assert!(snapshot(vec![app.clone(), app.clone()]).is_none());
        app.is_placeholder = true;
        assert_eq!(ipa.installed_version(&snapshot(vec![app]).unwrap()), None);
    }

    #[test]
    fn no_implicit_first_device_or_substitution_on_reconnect() {
        let links = wifi_sync::fold_links([(A, false), (B, true)]);
        assert!(candidate(&[], None, false).is_none());
        assert!(candidate(&links, None, false).is_none());
        assert!(candidate(&links[1..], Some(A), false).is_none());
        assert!(candidate(&links, Some(A), true).is_none());
        assert_eq!(candidate(&links, Some(B), false).unwrap().udid, B);
        assert_eq!(candidate(&links[..1], None, false).unwrap().udid, A);
        let reconnected = wifi_sync::fold_links([(B, false), (A, true)]);
        assert!(candidate(&reconnected, Some(A), false).unwrap().wifi);
        assert_eq!(
            installer_args(A, true, vec!["upgrade".into()]),
            ["-n", "-u", A, "upgrade"]
        );
    }

    #[test]
    fn reconnect_only_once_for_known_pre_dispatch_failure() {
        assert!(reconnect(&device_not_found_message(), false));
        assert!(!reconnect(&device_not_found_message(), true));
        for error in [LINK_LOST, PROCESS_TIMEOUT_PREFIX, "APIInternalError: connection reset",
            "ApplicationVerificationFailed", "AFC Write error", "IPA not found", "", INSTALL_UNCONFIRMED]
        {
            assert!(!reconnect(error, false), "{error}");
        }
    }

    #[test]
    fn storage_preflight_uses_available_data_bytes_and_checks_both_sizes() {
        assert_eq!(available_bytes("TotalDiskCapacity: 300\nTotalDataAvailable: 0"), Some(0));
        assert_eq!(available_bytes("AmountDataAvailable: 123"), Some(123));
        for bad in ["TotalDiskCapacity: 100", "TotalDataAvailable: -1",
            "TotalDiskCapacity: 100\nTotalDataAvailable: 101", "TotalDataAvailable: unknown"] {
            assert_eq!(available_bytes(bad), None);
        }
        assert!(check_space(None, 100, 800).is_ok());
        assert!(check_space(Some(0), 1, 1).is_err());
        assert!(check_space(Some(799), 100, 800).is_err());
        assert!(check_space(Some(799), 800, 100).is_err());
        assert!(check_space(Some(900), 800, 100).is_ok());
    }

    #[test]
    fn verified_ipa_has_its_own_minimum_ios_even_without_catalog() {
        let contents = inspect(Cursor::new(archive("Payload/App.app", "Program", None)), &AtomicBool::new(false)).unwrap();
        let minimum = contents.min_ios.as_deref();
        assert_eq!(minimum, Some("16.10"));
        assert!(contents.payload_bytes > 7);
        assert!(check_ios(Some("16.9.9"), minimum).is_err());
        assert!(check_ios(Some("16.10.0"), minimum).is_ok());
        assert!(check_ios(Some("17.0"), minimum).is_ok());
        assert!(check_ios(None, minimum).is_err());
        assert!(check_ios(Some("17.0"), Some("?")).is_err());
        assert!(check_ios(Some("17.0"), None).is_ok());
    }

    #[tokio::test]
    async fn waiting_yields_to_export_and_cancel_does_not_release_its_slot() {
        let q = InstallQueue::default();
        for id in ["first", "second", "export"] {
            q.send(QueuedInstall::OpenExportsFolder { job_id: id.into() })
                .await
                .unwrap();
        }
        assert_eq!(q.next().await.id(), "first");
        q.yield_slot("first").await;
        assert!(q.active("first").await);
        assert_eq!(q.next().await.id(), "second");
        q.yield_slot("second").await;
        assert_eq!(q.next().await.id(), "export");
        q.release("first").await;
        assert!(q.active("export").await);
        assert!(!q.claim("second").await);
        q.release("export").await;
        q.paused.store(true, Ordering::Relaxed);
        assert!(!q.claim("second").await);
        q.paused.store(false, Ordering::Relaxed);
        assert!(!q.claim("first").await);
        assert!(q.claim("second").await);
        assert_eq!(q.current.lock().await.as_deref(), Some("second"));
    }

    fn archive(root: &str, binary: &str, extra: Option<&str>) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file(format!("{root}/Info.plist"), options)
            .unwrap();
        zip.write_all(br#"<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.test.app</string><key>CFBundleExecutable</key><string>Program</string><key>MinimumOSVersion</key><string>16.10</string></dict></plist>"#).unwrap();
        zip.start_file(format!("{root}/{binary}"), options).unwrap();
        zip.write_all(b"program").unwrap();
        if let Some(extra) = extra {
            zip.start_file(extra, options).unwrap();
            zip.write_all(b"resource-contents").unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn streamed_apple_resources_allow_colons_but_never_traversal() {
        let data = archive("Payload/App.app", "Program", Some("Payload/App.app/Assets/HH:mm.png"));
        assert!(inspect(Cursor::new(data), &AtomicBool::new(false)).is_ok());
        for path in ["/", "", "/etc/passwd", "../a", "dir/../b", "dir/./b", "dir//x", "\\\\server", "a\0b", "C:/evil", "dir/D:evil"] {
            assert!(!valid_ipa_entry(path), "{path:?}");
        }
    }

    #[test]
    fn crc_checks_resources_beyond_main_executable() {
        let mut data = archive(
            "Payload/App.app",
            "Program",
            Some("Payload/App.app/Assets.car"),
        );
        let cancel = AtomicBool::new(false);
        assert_eq!(
            inspect(Cursor::new(&data), &cancel).unwrap().bundle,
            "org.test.app"
        );
        let at = data.windows(8).position(|w| w == b"resource").unwrap();
        data[at] ^= 1;
        assert!(inspect(Cursor::new(&data), &cancel)
            .unwrap_err()
            .contains("Assets.car"));
    }

    #[test]
    fn catalog_requires_main_app_license_and_matching_store_identity_even_for_latest() {
        let cancel = AtomicBool::new(false);
        let mut target = Target::default();
        let mut input: CatalogInstallInput = serde_json::from_value(serde_json::json!({
            "title": "Demo", "bundle_id": "app.store.123", "app_store_id": "123", "in_store": true
        })).unwrap();
        let raw = inspect(Cursor::new(archive("Payload/App.app", "Program", None)), &cancel).unwrap();
        assert!(validate_catalog(&raw, &input, &target).unwrap_err().contains("iTunesMetadata"));
        let mut metadata = plist::Dictionary::new();
        metadata.insert("itemId".into(), plist::Value::Integer(123u64.into()));
        metadata.insert("softwareVersionExternalIdentifier".into(), plist::Value::String("4242".into()));
        metadata.insert("apple-id".into(), plist::Value::String("owner@example.invalid".into()));
        let mut extension = inspect(Cursor::new(archive("Payload/App.app", "Program",
            Some("Payload/App.app/PlugIns/Widget.appex/SC_Info/Widget.sinf"))), &cancel).unwrap();
        extension.store_metadata = Some(metadata.clone());
        assert!(!extension.is_store_ipa());
        assert!(validate_catalog(&extension, &input, &target).unwrap_err().contains("SC_Info"));
        let mut ready = inspect(Cursor::new(archive("Payload/App.app", "Program",
            Some("Payload/App.app/SC_Info/Program.sinf"))), &cancel).unwrap();
        ready.store_metadata = Some(metadata);
        assert!(ready.is_store_ipa());
        target.account = Some("OWNER@example.invalid".into());
        assert!(validate_catalog(&ready, &input, &target).is_ok());
        target.account = Some("other@example.invalid".into());
        assert!(validate_catalog(&ready, &input, &target).is_err());
        target.account = None;
        input.external_version_id = Some("21".into());
        assert!(validate_catalog(&ready, &input, &target).is_err());
        input.external_version_id = Some("4242".into());
        assert!(validate_catalog(&ready, &input, &target).is_ok());
        input.app_store_id = Some("124".into());
        assert!(validate_catalog(&ready, &input, &target).is_err());
        input.bundle_id = "org.test.other".into();
        assert!(validate_catalog(&ready, &input, &target).unwrap_err().contains("Bundle ID"));
    }

    fn catalog_app() -> (IpaContents, CatalogInstallInput, Target) {
        let mut ipa = inspect(Cursor::new(archive("Payload/App.app", "Program",
            Some("Payload/App.app/SC_Info/Program.sinf"))), &AtomicBool::new(false)).unwrap();
        let mut meta = plist::Dictionary::new();
        meta.insert("itemId".into(), plist::Value::Integer(6447614666u64.into()));
        meta.insert("softwareVersionBundleId".into(), plist::Value::String(ipa.bundle.clone()));
        meta.insert("softwareVersionExternalIdentifier".into(), plist::Value::Integer(42u64.into()));
        meta.insert("appleId".into(), plist::Value::String("owner@example.invalid".into()));
        ipa.store_metadata = Some(meta);
        let input = serde_json::from_value(serde_json::json!({
            "title": "Demo", "bundle_id": "org.test.catalog", "app_store_id": "6447614666",
            "in_store": false, "already_owned": true, "external_version_id": "42"
        })).unwrap();
        let target = Target { from_catalog: true, account: Some("OWNER@example.invalid".into()), ..Target::default() };
        (ipa, input, target)
    }

    #[test]
    fn data_restore_requires_a_verifiable_version_before_install() {
        let (mut ipa, mut input, mut target) = catalog_app();
        input.bundle_id = ipa.bundle.clone();
        target.preserve_data = true;
        ipa.version = Some("1.0".into());
        assert!(validate_catalog(&ipa, &input, &target).is_ok());
        for version in [None, Some("  ".to_string())] {
            ipa.version = version;
            assert!(validate_catalog(&ipa, &input, &target).is_err());
        }
    }

    #[test]
    fn catalog_ignores_stale_or_missing_bundle_for_current_and_delisted_apps() {
        let (mut ipa, mut input, target) = catalog_app();
        assert!(validate_catalog(&ipa, &input, &target).is_ok());
        ipa.store_metadata.as_mut().unwrap().remove("softwareVersionBundleId");
        assert!(validate_catalog(&ipa, &input, &target).is_ok());
        input.in_store = true;
        input.already_owned = false;
        input.external_version_id = None;
        assert!(validate_catalog(&ipa, &input, &target).is_ok());
        input.bundle_id.clear();
        assert!(validate_catalog(&ipa, &input, &target).is_ok());
    }

    #[test]
    fn catalog_requires_the_selected_store_item_even_when_the_bundle_matches() {
        let (mut ipa, mut input, target) = catalog_app();
        input.bundle_id = ipa.bundle.clone();
        for key in ["itemId", "appleId"] {
            let value = ipa.store_metadata.as_mut().unwrap().remove(key).unwrap();
            assert!(validate_catalog(&ipa, &input, &target).is_err(), "missing {key}");
            ipa.store_metadata.as_mut().unwrap().insert(key.into(), value);
        }
        input.app_store_id = Some("417281773".into());
        assert!(validate_catalog(&ipa, &input, &target).is_err());
        input.app_store_id = None;
        assert!(validate_catalog(&ipa, &input, &target).is_err());
    }

    #[test]
    fn catalog_rejects_wrong_payload_owner_build_or_missing_license() {
        let (mut ipa, mut input, mut target) = catalog_app();
        input.external_version_id = Some("43".into());
        assert!(validate_catalog(&ipa, &input, &target).unwrap_err().contains("другую сборку"));
        input.external_version_id = Some("42".into());
        target.account = Some("other@example.invalid".into());
        assert!(validate_catalog(&ipa, &input, &target).unwrap_err().contains("Apple ID"));
        target.account = Some("owner@example.invalid".into());
        ipa.store_license = false;
        assert!(validate_catalog(&ipa, &input, &target).unwrap_err().contains("SC_Info"));
        ipa.store_license = true;
        ipa.bundle = "org.test.unrelated".into();
        assert!(validate_catalog(&ipa, &input, &target).unwrap_err().contains("внутри IPA"));
    }

    #[test]
    fn non_catalog_jobs_and_data_restore_keep_their_exact_bundle() {
        let (ipa, mut input, mut target) = catalog_app();
        let old: Target = serde_json::from_value(serde_json::json!({"account":"owner@example.invalid"})).unwrap();
        assert!(validate_catalog(&ipa, &input, &old).is_err());
        let restored: Target = serde_json::from_value(serde_json::to_value(&target).unwrap()).unwrap();
        assert!(validate_catalog(&ipa, &input, &restored).is_ok());
        target.account = None;
        assert!(validate_catalog(&ipa, &input, &target).is_err());
        target.account = restored.account;
        target.preserve_data = true;
        assert!(validate_catalog(&ipa, &input, &target).is_err());
        target.preserve_data = false;
        input.direct_identifier = true;
        assert!(validate_catalog(&ipa, &input, &target).is_err());
    }

    #[test]
    fn rejects_bad_layout_missing_executable_and_truncation() {
        let cancel = AtomicBool::new(false);
        for data in [
            vec![],
            archive("Other/App.app", "Program", None),
            archive("Payload/App.app", "Other", None),
            archive(
                "Payload/App.app",
                "Program",
                Some("Payload/Other.app/Info.plist"),
            ),
            archive("Payload/App.app", "Program", Some("../escape")),
        ] {
            assert!(inspect(Cursor::new(data), &cancel).is_err());
        }
        let mut data = archive("Payload/App.app", "Program", None);
        data.truncate(data.len() / 2);
        assert!(inspect(Cursor::new(data), &cancel).is_err());
    }

    #[test]
    fn verification_observes_cancellation() {
        let data = archive("Payload/App.app", "Program", None);
        assert_eq!(
            inspect(Cursor::new(data), &AtomicBool::new(true)).unwrap_err(),
            "Установка отменена"
        );
    }
}
