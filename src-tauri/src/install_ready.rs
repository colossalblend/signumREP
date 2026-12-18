use super::*;
use wifi_sync::DeviceLinks;

pub(super) const LINK_LOST: &str = "Связь прервалась: iPhone отключён.";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct Target {
    pub udid: Option<String>,
    pub method: String,
    pub download: Option<PathBuf>,
    pub account: Option<String>,
    pub preserve_data: bool,
    pub paused: bool,
}

impl Target {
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
    let _guard = JOB_CACHE_WRITE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut cache = load_cache(app);
    if let Some(record) = cache.pending_jobs.iter_mut().find(|job| job.id == id) {
        record.target = target.clone();
        save_cache(app, &cache)?;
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
    job.target.account = Some(email);
    ensure_not_cancelled(&state, id)?;
    persist(app, id, &job.target)
}

pub(super) async fn select_waiting(app: &AppHandle, udid: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    for job in state.jobs.lock().await.values_mut() {
        if job.phase == "waiting_device"
            && matches!(job.status, JobStatus::Running)
            && job.target.udid.is_none()
        {
            job.target.udid = Some(udid.to_owned());
            persist(app, &job.id, &job.target)?;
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

    async fn claim(&self, id: &str) -> bool {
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

    async fn devices(&self) -> Vec<DeviceLinks> {
        let mut cache = self.links.lock().await;
        if let Some((at, links)) = cache.as_ref() {
            if at.elapsed() < Duration::from_secs(1) {
                return links.clone();
            }
        }
        let links = tokio::time::timeout(Duration::from_secs(2), wifi_sync::device_links())
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
        *cache = Some((Instant::now(), links.clone()));
        links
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
    let state = app.state::<AppState>();
    let tools = resolve_tool_paths(app)?;
    require_idevice_tools(&tools)?;
    loop {
        ensure_not_cancelled(&state, id)?;
        let links = state.queue.devices().await;
        let pinned = target(app, id).await?.udid;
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
            persist(app, id, &job.target)?;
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
        return Ok(info);
    }
}

pub(super) fn transport_error(error: &str) -> bool {
    let text = error.to_lowercase();
    [
        "iphone не найден",
        "no device",
        "device not found",
        "device disconnected",
        "connection reset",
        "broken pipe",
        "связь прервалась",
        "не удалось установить связь с iphone",
        "sign_ipa_device_disconnected",
    ]
    .iter()
    .any(|needle| text.contains(needle))
}

pub(super) async fn reconnect(udid: &str, network: bool, error: &str, retried: bool) -> bool {
    if error == LINK_LOST {
        return true;
    }
    if error.starts_with("Не удалось запустить")
        || (is_definitive_install_refusal(error) && !transport_error(error))
    {
        return false;
    }
    should_resume(
        wifi_sync::links_for(udid).await.ok(),
        network,
        error,
        retried,
    )
}

fn should_resume(links: Option<DeviceLinks>, network: bool, error: &str, retried: bool) -> bool {
    match links {
        Some(d) if !(if network { d.wifi } else { d.usb }) => true,
        None => transport_error(error) || is_process_timeout_error(error),
        _ => !retried && transport_error(error),
    }
}

pub(super) async fn renew(
    app: &AppHandle,
    id: &str,
    path: &Path,
    udid: &str,
    link: &str,
) -> Result<(), String> {
    let verified = verify(app, id, path, 90.0).await?;
    let mut link = link.to_owned();
    let mut retried = false;
    loop {
        ensure_not_cancelled(&app.state::<AppState>(), id)?;
        if !verified.unchanged(path) {
            return Err("Подписанный IPA изменился.".into());
        }
        update_job(
            app,
            id,
            "install",
            90.0,
            "Установка на iPhone",
            JobStatus::Running,
            None,
        )
        .await;
        let Err(error) = auto_resign::install_signed(app, id, path, udid, &link).await else {
            return Ok(());
        };
        if !reconnect(udid, link == "wifi", &error, retried).await {
            return Err(error);
        }
        retried = true;
        park(
            app,
            id,
            90.0,
            "Связь прервалась. Подключите тот же iPhone для продолжения.",
        )
        .await;
        let info = device(app, id, 90.0, false).await?;
        if !info.udid.eq_ignore_ascii_case(udid) {
            return Err("SIGN_IPA_DEVICE_DISCONNECTED".into());
        }
        link = info.connection;
    }
}

pub(super) struct Verified {
    pub bundle: String,
    pub version: Option<String>,
    pub digest: [u8; 32],
    stamp: (u64, SystemTime),
}

impl Verified {
    pub fn unchanged(&self, path: &Path) -> bool {
        fs::metadata(path)
            .is_ok_and(|m| m.len() == self.stamp.0 && m.modified().ok() == Some(self.stamp.1))
    }
}

fn inspect<R: Read + Seek>(
    reader: R,
    cancel: &AtomicBool,
) -> Result<(String, Option<String>, [u8; 32]), String> {
    let mut zip = zip::ZipArchive::new(reader).map_err(|e| e.to_string())?;
    if zip.is_empty() || zip.has_overlapping_entries().map_err(|e| e.to_string())? {
        return Err("Пустой архив или пересекающиеся записи ZIP".into());
    }
    let mut buffer = vec![0; 128 * 1024];
    let mut root = None;
    let mut plist = Vec::new();
    let mut digest = Sha256::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?.into_owned();
        if name.contains(['\\', '\0'])
            || entry.enclosed_name().is_none()
            || name.split('/').any(|p| matches!(p, "." | ".."))
        {
            return Err("Некорректный путь в ZIP".into());
        }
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
    Ok((
        bundle,
        plist_string(dict, &["CFBundleShortVersionString", "CFBundleVersion"]),
        digest.finalize().into(),
    ))
}

async fn check(path: PathBuf, cancel: Arc<AtomicBool>) -> Result<Verified, String> {
    tokio::task::spawn_blocking(move || {
        let file = fs::File::open(&path).map_err(|e| format!("Не удалось открыть IPA: {e}"))?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Выберите файл IPA".into());
        }
        let stamp = (meta.len(), meta.modified().map_err(|e| e.to_string())?);
        let (bundle, version, digest) = inspect(std::io::BufReader::new(file), &cancel)
            .map_err(|e| format!("IPA не прошёл проверку целостности: {e}"))?;
        let verified = Verified {
            bundle,
            version,
            digest,
            stamp,
        };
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
    let result = check(path.to_owned(), job_cancel_flag(&state, id)).await;
    ensure_not_cancelled(&state, id)?;
    let mut jobs = state.jobs.lock().await;
    let job = jobs.get_mut(id).ok_or("Установка отменена")?;
    if let Some(RetryPayload::Catalog(input)) = &job.retry_payload {
        let checked = result.and_then(|verified| {
            if !is_placeholder_bundle_id(&input.bundle_id)
                && !verified.bundle.eq_ignore_ascii_case(&input.bundle_id)
            {
                return Err("Bundle ID в IPA не совпадает с выбранным приложением.".into());
            }
            validate_requested_ipa_version(path, input)?;
            Ok(verified)
        });
        if checked.is_err() {
            job.target.download = None;
        }
        return checked;
    }
    result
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
    fn interrupted_transfer_can_resume_again_but_connected_errors_do_not_loop() {
        let connected = DeviceLinks {
            udid: A.into(),
            usb: true,
            wifi: false,
        };
        let lost = DeviceLinks {
            udid: A.into(),
            usb: false,
            wifi: true,
        };
        assert!(should_resume(Some(lost), false, "AFC Write error", true));
        assert!(!should_resume(
            Some(connected.clone()),
            false,
            "ApplicationVerificationFailed",
            false
        ));
        assert!(should_resume(
            Some(connected.clone()),
            false,
            "No device found",
            false
        ));
        assert!(!should_resume(
            Some(connected),
            false,
            "No device found",
            true
        ));
        assert!(!transport_error("IPA not found"));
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
        zip.write_all(br#"<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.test.app</string><key>CFBundleExecutable</key><string>Program</string></dict></plist>"#).unwrap();
        zip.start_file(format!("{root}/{binary}"), options).unwrap();
        zip.write_all(b"program").unwrap();
        if let Some(extra) = extra {
            zip.start_file(extra, options).unwrap();
            zip.write_all(b"resource-contents").unwrap();
        }
        zip.finish().unwrap().into_inner()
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
            inspect(Cursor::new(&data), &cancel).unwrap().0,
            "org.test.app"
        );
        let at = data.windows(8).position(|w| w == b"resource").unwrap();
        data[at] ^= 1;
        assert!(inspect(Cursor::new(&data), &cancel)
            .unwrap_err()
            .contains("Assets.car"));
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
