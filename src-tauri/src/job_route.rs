use super::*;

pub(super) fn ordinary(job: &InstallJob) -> bool {
    !job.target.preserve_data && matches!(job.retry_payload, Some(RetryPayload::Catalog(_) | RetryPayload::Local(..)))
}

pub(super) fn can_redirect(job: &InstallJob) -> bool {
    ordinary(job) && !job.target.manual_retry && matches!(job.status, JobStatus::Queued | JobStatus::Running)
}

#[tauri::command]
pub async fn redirect_install(app: AppHandle, job_id: String, method: String, udid: Option<String>) -> Result<(), String> {
    let state = app.state::<AppState>();
    if !matches!(method.as_str(), "usb" | "wifi" | "server") { return Err("Выберите способ установки".into()); }
    if let Some(id) = &udid {
        if method == "server" || !is_usable_device_udid(id) || !state.queue.devices().await?.iter().any(|d|
            d.udid.eq_ignore_ascii_case(id) && (d.wifi || (method == "usb" && d.usb))) {
            return Err("iPhone недоступен. Обновите список устройств.".into());
        }
    }
    let mut jobs = state.jobs.lock().await;
    ensure_not_cancelled(&state, &job_id)?;
    let job = jobs.get_mut(&job_id).ok_or("Задача уже завершена")?;
    if !can_redirect(job) { return Err("Передача уже началась или задача закреплена за iPhone.".into()); }
    let mut target = job.target.clone();
    target.method = method;
    target.redirected = true;
    if udid.is_some() { target.udid = udid; }
    install_ready::persist(&app, &job_id, &target)?;
    job.target = target;
    Ok(())
}

fn same_app(a: &CatalogInstallInput, b: &CatalogInstallInput) -> bool {
    let same_id = match (normalized_app_store_id(a.app_store_id.as_deref()), normalized_app_store_id(b.app_store_id.as_deref())) {
        (Some(a), Some(b)) => a == b,
        _ => !a.bundle_id.is_empty() && !is_placeholder_bundle_id(&a.bundle_id) && a.bundle_id.eq_ignore_ascii_case(&b.bundle_id),
    };
    let pinned = |input: &CatalogInstallInput| input.external_version_id.as_ref()
        .filter(|value| !value.is_empty() && *value != "latest").cloned();
    let same_version = match (pinned(a), pinned(b)) {
        (None, None) => a.version == b.version || a.version.is_none() || b.version.is_none(),
        (left, right) => left == right,
    };
    same_id && same_version
        && !matches!((&a.export_account, &b.export_account), (Some(x), Some(y)) if !x.eq_ignore_ascii_case(y))
}

fn matches_request(job: &InstallJob, input: Option<&CatalogInstallInput>, path: Option<&Path>) -> bool {
    if !matches!(job.status, JobStatus::Queued | JobStatus::Running) || job.target.preserve_data { return false; }
    match &job.retry_payload {
        Some(RetryPayload::Catalog(a) | RetryPayload::Export(a)) => input.is_some_and(|b| same_app(a, b)),
        Some(RetryPayload::Local(a, _)) => path == Some(a.as_path()),
        _ => false,
    }
}

#[tauri::command]
pub async fn active_install(state: State<'_, AppState>, input: Option<CatalogInstallInput>, path: Option<String>) -> Result<Option<(String, String)>, String> {
    let jobs = state.jobs.lock().await;
    Ok(jobs.values().find(|job| matches_request(job, input.as_ref(), path.as_deref().map(Path::new)))
        .map(|job| (job.id.clone(), job.kind.clone())))
}

pub(super) async fn insert(state: &AppState, job: &InstallJob) -> Result<(), String> {
    let mut jobs = state.jobs.lock().await;
    let (input, path) = match &job.retry_payload {
        Some(RetryPayload::Catalog(input) | RetryPayload::Export(input)) => (Some(input), None),
        Some(RetryPayload::Local(path, _)) => (None, Some(path.as_path())),
        _ => (None, None),
    };
    if let Some(existing) = jobs.values().find(|j| matches_request(j, input, path)) {
        return Err(format!("SIGNUM_ACTIVE:{}:{}", existing.kind, existing.id));
    }
    jobs.insert(job.id.clone(), job.clone());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_check_distinguishes_accounts_and_pinned_builds() {
        let a: CatalogInstallInput = serde_json::from_value(serde_json::json!({
            "title":"App", "bundle_id":"com.example.one", "app_store_id":"1234567890",
            "in_store":false, "export_account":"a@example.com", "version":"1.0"
        })).unwrap();
        let mut b = a.clone();
        b.external_version_id = Some("latest".into());
        b.version = None;
        assert!(same_app(&a, &b));
        b.version = Some("2.0".into());
        assert!(!same_app(&a, &b));
        b.version = a.version.clone();
        b.external_version_id = Some("123".into());
        assert!(!same_app(&a, &b));
        b.external_version_id = None;
        b.export_account = Some("b@example.com".into());
        assert!(!same_app(&a, &b));
    }

    #[test]
    fn only_same_active_request_is_blocked_and_dispatch_locks_changes() {
        let mut job: InstallJob = serde_json::from_value(serde_json::json!({"id":"a", "title":"App", "subtitle":"", "phase":"download", "percent":0, "message":"", "status":"running", "created_at":0})).unwrap();
        job.retry_payload = Some(RetryPayload::Local("a.ipa".into(), None));
        assert!(can_redirect(&job));
        assert!(matches_request(&job, None, Some(Path::new("a.ipa"))));
        assert!(!matches_request(&job, None, Some(Path::new("b.ipa"))));
        job.target.manual_retry = true;
        assert!(!can_redirect(&job));
        job.status = JobStatus::Done;
        assert!(!matches_request(&job, None, Some(Path::new("a.ipa"))));
    }
}
