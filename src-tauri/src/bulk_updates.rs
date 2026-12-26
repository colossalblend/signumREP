use super::*;

const RECENT_BUILDS: usize = 8;

#[derive(Deserialize, Serialize)]
pub(super) struct Candidate {
    app_id: String,
    bundle_id: String,
    installed_version: String,
    app_store_id: Option<String>,
}

#[derive(Deserialize, Serialize, PartialEq)]
struct Build {
    version: String,
    external_id: String,
    min_ios: String,
}

#[derive(Deserialize, Serialize, PartialEq)]
pub(super) struct Destination {
    udid: String,
    ios: String,
    method: String,
    account: String,
    region: String,
}

#[derive(Serialize)]
struct Offer {
    item: Candidate,
    builds: Vec<Build>,
}

#[derive(Serialize)]
pub(super) struct Preview {
    destination: Destination,
    device_name: String,
    offers: Vec<Offer>,
    skipped: Vec<CatalogInstallSkipped>,
}

#[derive(Deserialize)]
pub(super) struct Selection {
    item: Candidate,
    build: Build,
}

fn validate(items: &[&Candidate]) -> Result<(), String> {
    if items.is_empty() || items.len() > MAX_BULK_INSTALL {
        return Err(format!("Выберите от 1 до {MAX_BULK_INSTALL} приложений."));
    }
    let mut ids = HashSet::new();
    let mut bundles = HashSet::new();
    for item in items {
        if item.app_id.trim().is_empty() || item.app_id.len() > 255
            || !app_data_backup::package::valid_bundle_id(&item.bundle_id)
            || is_placeholder_bundle_id(&item.bundle_id)
            || !ids.insert(item.app_id.trim()) || !bundles.insert(item.bundle_id.to_ascii_lowercase())
        {
            return Err("Повтор или неверный идентификатор приложения. Обновите список.".into());
        }
    }
    Ok(())
}

async fn destination(app: &AppHandle) -> Result<(Destination, String), String> {
    if demo_active() { return Err("Обновления доступны только на подключённом устройстве.".into()); }
    require_auth(app)?;
    let udid = selected_device_udid(app).ok_or("Выберите устройство на странице «Устройства».")?;
    let method = install_ready::Target::new(app, Some(udid.clone())).method;
    if !matches!(method.as_str(), "usb" | "wifi") {
        return Err("Для обновления выберите установку по USB или Wi-Fi.".into());
    }
    let tools = resolve_tool_paths(app)?;
    let device = probe_device_on_links(&tools.ideviceinfo, Some(&udid), method == "wifi").await?;
    if !device.udid.eq_ignore_ascii_case(&udid) { return Err(device_not_found_message()); }
    let ios = device.product_version.filter(|v| valid_min_ios(v)).ok_or("Не удалось определить iOS.")?;
    let account = ensure_active_ipatool_session(app).await?;
    let region = cached_store_region_for_email(app, &account)
        .map(|entry| entry.country_code.trim().to_ascii_uppercase()).unwrap_or_default();
    Ok((Destination { udid, ios, method, account, region }, device.device_name.unwrap_or_else(|| "Устройство".into())))
}

fn installed<'a>(apps: &'a [InstalledApp], item: &Candidate) -> Result<&'a InstalledApp, String> {
    let mut matches = apps.iter().filter(|a| a.bundle_id == item.bundle_id);
    let current = matches.next().ok_or("Приложение не установлено на выбранном устройстве.")?;
    if matches.next().is_some() || current.is_placeholder || !numeric_version(&item.installed_version)
        || current.marketing_version.as_deref() != Some(item.installed_version.as_str())
    {
        return Err("Не удалось подтвердить установленную версию. Обновите список.".into());
    }
    Ok(current)
}

fn numeric_version(value: &str) -> bool {
    value.len() <= 64 && value.split('.').all(|part| {
        part.bytes().all(|b| b.is_ascii_digit()) && part.parse::<u32>().is_ok()
    })
}

fn newer(version: &str, current: &str) -> bool {
    numeric_version(version) && numeric_version(current) && compare_versions(version, current) > 0
}

async fn check(
    app: &AppHandle, state: &AppState, dest: &Destination, apps: &[InstalledApp],
    item: &mut Candidate, selected: Option<&Build>, seen: &mut HashSet<String>,
) -> Result<Vec<Build>, String> {
    let current = installed(apps, item)?;
    let adam = match normalized_app_store_id(current.app_store_id.as_deref()) {
        Some(id) => id.to_owned(),
        None => apple_store::lookup_adam_id(&current.bundle_id).await.ok_or("Не удалось подтвердить App Store ID.")?,
    };
    if !adam.parse::<u64>().is_ok_and(|id| id > 0) || !adam.bytes().all(|b| b.is_ascii_digit())
        || item.app_store_id.as_ref().is_some_and(|id| id != &adam)
        || (selected.is_some() && item.app_store_id.is_none()) || !seen.insert(adam.clone())
    {
        return Err("App Store ID не совпадает или повторяется.".into());
    }
    item.app_store_id = Some(adam.clone());
    if selected.is_some() {
        state.version_probe_cache.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&adam);
    }
    let list = load_owned_version_ids(app, &adam).await.map_err(|e| if is_process_timeout_error(&e) {
        "Apple не ответила вовремя. Повторите проверку позже."
    } else { "Не удалось проверить покупки. Проверьте вход в Apple ID." })?;
    let ids: Vec<_> = list.ids.iter().take(RECENT_BUILDS)
        .filter(|id| id.bytes().all(|b| b.is_ascii_digit()) && id.parse::<u64>().is_ok_and(|n| n > 0))
        .filter(|id| selected.is_none_or(|build| build.external_id == id.as_str())).cloned().collect();
    if ids.is_empty() { return Err("Сборка не подтверждена в покупках этого Apple ID.".into()); }
    let mut builds = Vec::new();
    for row in label_version_page(app, &adam, &list, ids, true).await {
        if !row.already_owned || row.version == row.external_version_id || !newer(&row.version, &item.installed_version) { continue; }
        if version_requests::timed_out() { break; }
        let budget = version_requests::Query::Metadata.budget();
        let Some(min_ios) = resolve_build_min_ios_with_budget(app, &adam, &row.external_version_id, budget).await else { continue; };
        if !valid_min_ios(&min_ios) || device_supports_min_ios(Some(&dest.ios), Some(&min_ios)) != Some(true) { continue; }
        let build = Build { version: row.version, external_id: row.external_version_id, min_ios };
        if selected.is_none_or(|wanted| wanted == &build) { builds.push(build); }
    }
    if builds.is_empty() { return Err(format!("Не подтверждена более новая совместимая сборка для iOS {}.", dest.ios)); }
    builds.sort_by(|a, b| cmp_marketing_version_desc(&a.version, &b.version));
    Ok(builds)
}

#[tauri::command]
pub(super) async fn preview_bulk_updates(
    app: AppHandle, items: Vec<Candidate>, requests: State<'_, CatalogRequests>, request_id: String,
) -> Result<Preview, String> {
    requests.run(request_id, version_requests::batch(preview(&app, items))).await
}

async fn preview(app: &AppHandle, items: Vec<Candidate>) -> Result<Preview, String> {
    validate(&items.iter().collect::<Vec<_>>())?;
    let state = app.state::<AppState>();
    let (destination, device_name) = {
        let _guard = lock_version_background(&state.ipatool_lock, "проверки обновлений").await?;
        destination(app).await?
    };
    let scope = version_requests::scope(&destination.account, &destination.region);
    let apps = list_apps_for_device(app, Some(&destination.udid)).await?;
    let mut result = Preview { destination, device_name, offers: Vec::new(), skipped: Vec::new() };
    let frozen = load_settings(&app)?.frozen_app_ids;
    let mut seen = HashSet::new();
    for mut item in items {
        if frozen.contains(&item.app_id) {
            result.skipped.push(CatalogInstallSkipped { app_id: item.app_id, reason: "Обновления приложения заморожены.".into() });
            continue;
        }
        if version_requests::timed_out() {
            result.skipped.push(CatalogInstallSkipped { app_id: item.app_id, reason: "Проверка остановлена после тайм-аута Apple.".into() });
            continue;
        }
        // Let pending downloads and open cards run between applications.
        let _guard = lock_version_background(&state.ipatool_lock, "проверки обновлений").await?;
        if active_version_scope(app).as_deref() != Some(scope.as_str()) || ensure_active_ipatool_session(app).await? != result.destination.account {
            return Err("Apple ID или регион изменился. Повторите проверку.".into());
        }
        match check(app, &state, &result.destination, &apps, &mut item, None, &mut seen).await {
            Ok(builds) => result.offers.push(Offer { item, builds }),
            Err(reason) => result.skipped.push(CatalogInstallSkipped { app_id: item.app_id, reason }),
        }
    }
    Ok(result)
}

#[tauri::command]
pub(super) async fn enqueue_bulk_updates(
    app: AppHandle, expected: Destination, mut selections: Vec<Selection>,
) -> Result<CatalogInstallManyResult, String> {
    version_requests::batch(enqueue_checked(app, expected, &mut selections)).await
}

async fn enqueue_checked(app: AppHandle, expected: Destination, selections: &mut [Selection]) -> Result<CatalogInstallManyResult, String> {
    validate(&selections.iter().map(|s| &s.item).collect::<Vec<_>>())?;
    let state = app.state::<AppState>();
    let changed = "Устройство, способ установки, Apple ID или регион изменились. Повторите проверку.";
    {
        let _guard = lock_ipatool(&state.ipatool_lock, "проверки обновлений").await;
        if destination(&app).await?.0 != expected { return Err(changed.into()); }
    }
    let scope = version_requests::scope(&expected.account, &expected.region);
    let apps = list_apps_for_device(&app, Some(&expected.udid)).await?;
    let mut seen = HashSet::new();
    let mut ready = Vec::new();
    let mut result = CatalogInstallManyResult { job_ids: Vec::new(), skipped: Vec::new() };
    for Selection { item, build } in selections {
        if version_requests::timed_out() {
            result.skipped.push(CatalogInstallSkipped { app_id: item.app_id.clone(), reason: "Проверка остановлена после тайм-аута Apple.".into() });
            continue;
        }
        let _guard = lock_ipatool(&state.ipatool_lock, "проверки выбранной сборки").await;
        if active_version_scope(&app).as_deref() != Some(scope.as_str()) || ensure_active_ipatool_session(&app).await? != expected.account {
            return Err(changed.into());
        }
        match check(&app, &state, &expected, &apps, item, Some(build), &mut seen).await {
            Ok(_) => ready.push((&*item, &*build)),
            Err(reason) => result.skipped.push(CatalogInstallSkipped { app_id: item.app_id.clone(), reason }),
        }
    }
    if ready.is_empty() { return Ok(result); }
    let _guard = lock_ipatool(&state.ipatool_lock, "постановки обновлений в очередь").await;
    if destination(&app).await?.0 != expected || active_version_scope(&app).as_deref() != Some(scope.as_str()) { return Err(changed.into()); }
    let apps = list_apps_for_device(&app, Some(&expected.udid)).await?;
    let frozen = load_settings(&app)?.frozen_app_ids;
    for (item, build) in ready {
        let queued = async {
            let current = installed(&apps, item)?;
            if frozen.contains(&item.app_id) { return Err("Обновления приложения заморожены.".to_string()); }
            if current.app_store_id.as_ref().is_some_and(|id| Some(id) != item.app_store_id.as_ref()) {
                return Err("App Store ID изменился.".into());
            }
            let mut target = install_ready::Target::new(&app, None);
            if target.udid.as_ref() != Some(&expected.udid) || target.method != expected.method
                || active_account_email(&app).as_ref() != Some(&expected.account) { return Err(changed.into()); }
            target.account = Some(expected.account.clone());
            if state.jobs.lock().await.values().any(|job| {
                matches!(job.status, JobStatus::Queued | JobStatus::Running)
                    && matches!(&job.retry_payload, Some(RetryPayload::Catalog(input))
                        if input.bundle_id.eq_ignore_ascii_case(&item.bundle_id) || input.app_store_id == item.app_store_id)
            }) { return Err("Установка уже в очереди.".into()); }
            let input = CatalogInstallInput {
                title: current.name.clone().unwrap_or_else(|| item.bundle_id.clone()),
                bundle_id: item.bundle_id.clone(), app_store_id: item.app_store_id.clone(),
                version: Some(build.version.clone()), external_version_id: Some(build.external_id.clone()),
                min_ios: Some(build.min_ios.clone()), already_owned: true,
                // A live listing permits automatic re-acquisition after a license error.
                in_store: false, temporary_region: None, temporary_us_region: false,
                direct_identifier: false, export_account: None,
            };
            enqueue_catalog_install_inner(app.clone(), &state, input, None, target).await
        }.await;
        match queued {
            Ok(id) => result.job_ids.push(id),
            Err(reason) => result.skipped.push(CatalogInstallSkipped {
                app_id: item.app_id.clone(),
                reason: if reason.starts_with("SIGNUM_ACTIVE:") { "Установка уже в очереди.".into() } else { reason },
            }),
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_is_bound_to_the_original_storefront() {
        let mut destination = Destination {
            udid: "phone".into(), ios: "17.0".into(), method: "usb".into(),
            account: "owner@example.invalid".into(), region: "USA".into(),
        };
        let preview: Destination = serde_json::from_value(serde_json::to_value(&destination).unwrap()).unwrap();
        assert!(preview == destination);
        destination.region = "CAN".into();
        assert!(preview != destination);
    }

    #[test]
    fn only_strict_numeric_upgrades() {
        assert!(newer("1.10", "1.9"));
        assert!(newer("1.0", "0.9"));
        for value in ["1.9.0", "1.8", "2.beta", "", "2..0"] { assert!(!newer(value, "1.9")); }
    }

    #[test]
    fn reject_empty_oversized_and_duplicate_bundles() {
        let item = |id: &str, bundle: &str| Candidate {
            app_id: id.into(), bundle_id: bundle.into(), installed_version: "1.0".into(), app_store_id: None,
        };
        let a = item("a", "org.example.app");
        let b = item("b", "org.example.App");
        assert!(validate(&[]).is_err());
        assert!(validate(&[&a]).is_ok());
        assert!(validate(&[&a, &b]).is_err());
        assert!(validate(&vec![&a; MAX_BULK_INSTALL + 1]).is_err());
    }
}
