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

fn same_pending(a: &PendingJobRecord, b: &PendingJobRecord) -> bool {
    match (&a.local_path, &b.local_path) {
        (Some(a), Some(b)) => Path::new(a) == Path::new(b),
        (None, None) => match (&a.catalog_input, &b.catalog_input) {
            (Some(a), Some(b)) => same_app(a, b),
            _ => false,
        },
        _ => false,
    }
}

pub(super) fn count_resume(mut record: PendingJobRecord, queue_paused: bool) -> PendingJobRecord {
    if !queue_paused && !record.target.manual_retry && !record.target.paused {
        record.resume_attempts = record.resume_attempts.saturating_add(1);
    }
    record
}

pub(super) fn recovery_records(records: Vec<PendingJobRecord>) -> Vec<PendingJobRecord> {
    let priority = |record: &PendingJobRecord| (
        record.target.restore_only.is_some(),
        record.target.manual_retry,
        record.target.resume_stop.is_none(),
        record.target.paused,
        record.target.verified_digest.is_some(),
        record.target.download.is_some(),
    );
    let mut unique: Vec<PendingJobRecord> = Vec::new();
    for mut record in records {
        if record.target.restore_only.is_some() { record.target.manual_retry = true; }
        if let Some(prior) = unique.iter_mut().find(|r| r.id == record.id) {
            let attempts = prior.resume_attempts.max(record.resume_attempts);
            let paused = prior.target.paused || record.target.paused;
            if priority(&record) > priority(prior) { *prior = record; }
            prior.resume_attempts = attempts;
            prior.target.paused = paused;
        } else {
            unique.push(record);
        }
    }
    for record in &mut unique {
        if !record.target.manual_retry && !record.target.paused && record.resume_attempts >= MAX_PENDING_JOB_RESUMES {
            record.target.manual_retry = true;
            record.target.resume_stop = Some(install_ready::ResumeStop::Exhausted);
        }
    }
    for i in 0..unique.len() {
        if unique[i].target.manual_retry { continue; }
        let duplicate = unique.iter().enumerate().any(|(j, other)| {
            let dispatched = other.target.manual_retry && other.target.resume_stop.is_none();
            let preferred = priority(other) > priority(&unique[i]) || (priority(other) == priority(&unique[i]) && j < i);
            (dispatched || (preferred && !other.target.manual_retry)) && same_pending(&unique[i], other)
        });
        let record = &mut unique[i];
        if duplicate {
            record.target.manual_retry = true;
            record.target.resume_stop = Some(install_ready::ResumeStop::Duplicate);
            install_diag::mark(&record.id, "resume_duplicate");
        }
    }
    unique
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
    check_duplicate(jobs.values(), job)?;
    jobs.insert(job.id.clone(), job.clone());
    Ok(())
}

pub(super) fn check_duplicate<'a>(jobs: impl Iterator<Item = &'a InstallJob>, job: &InstallJob) -> Result<(), String> {
    let (input, path) = match &job.retry_payload {
        Some(RetryPayload::Catalog(input) | RetryPayload::Export(input)) => (Some(input), None),
        Some(RetryPayload::Local(path, _)) => (None, Some(path.as_path())),
        _ => (None, None),
    };
    let mut jobs = jobs;
    if let Some(existing) = jobs.find(|j| {
        if j.id == job.id || !matches!(j.status, JobStatus::Queued | JobStatus::Running) { return false; }
        if job.target.preserve_data || j.target.preserve_data {
            return matches!((&j.retry_payload, input), (Some(RetryPayload::Catalog(a)), Some(b)) if same_app(a, b));
        }
        matches_request(j, input, path)
    }) {
        return Err(format!("SIGNUM_ACTIVE:{}:{}", existing.kind, existing.id));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pending(id: &str) -> PendingJobRecord {
        serde_json::from_value(serde_json::json!({
            "id":id, "kind":"install", "title":"App", "subtitle":"", "created_at":0, "local_path":"app.ipa"
        })).unwrap()
    }

    #[test]
    fn restarting_a_paused_queue_does_not_spend_resume_attempts() {
        let mut job = pending("paused");
        for _ in 0..=MAX_PENDING_JOB_RESUMES {
            job = count_resume(recovery_records(vec![job]).pop().unwrap(), true);
        }
        assert_eq!(job.resume_attempts, 0);
        assert!(!job.target.manual_retry);
        assert_eq!(count_resume(job, false).resume_attempts, 1);
    }

    #[test]
    fn recovery_never_replays_a_dispatched_copy_in_either_order() {
        let mut sent = pending("a");
        sent.target.manual_retry = true;
        for records in [vec![pending("a"), sent.clone(), pending("b")], vec![pending("b"), sent.clone(), pending("a")]] {
            let recovered = recovery_records(records);
            assert_eq!(recovered.len(), 2);
            assert!(recovered.iter().all(|job| job.target.manual_retry));
        }
    }

    #[test]
    fn restore_only_cannot_be_downgraded_to_an_install_on_restart() {
        let mut restore = pending("a");
        restore.target.restore_only = Some(("app".into(), Some("1".into())));
        let mut stale = pending("a");
        stale.target.manual_retry = true;
        let records = recovery_records(vec![restore, stale]);
        assert!(records[0].target.manual_retry);
        assert!(records[0].target.restore_only.is_some());
    }

    #[test]
    fn recovery_keeps_one_active_copy_and_does_not_spend_paused_budget() {
        let mut a = pending("a");
        a.target.verified_digest = Some([7; 32]);
        let first = recovery_records(vec![pending("b"), pending("a"), a]);
        let again = recovery_records(first);
        assert_eq!(again.len(), 2);
        assert_eq!(again[1].target.verified_digest, Some([7; 32]));
        assert!(!again[1].target.manual_retry);
        assert!(again[0].target.manual_retry);
        let mut paused = pending("c");
        paused.resume_attempts = MAX_PENDING_JOB_RESUMES;
        paused.target.paused = true;
        assert!(!recovery_records(vec![paused.clone()])[0].target.manual_retry);
        paused.target.paused = false;
        assert!(recovery_records(vec![paused])[0].target.manual_retry);
    }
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
        let mut retry = job.clone();
        retry.id = "another".into();
        assert!(check_duplicate([&job].into_iter(), &retry).is_err());
        assert!(!matches_request(&job, None, Some(Path::new("b.ipa"))));
        job.target.manual_retry = true;
        assert!(!can_redirect(&job));
        job.status = JobStatus::Done;
        assert!(check_duplicate([&job].into_iter(), &retry).is_ok());
        assert!(!matches_request(&job, None, Some(Path::new("a.ipa"))));
    }
}
