//! Structured, opt-in queue diagnostics. Never log the original error, path,
//! device, account, URL, title or a persisted job ID here.
use super::{diag_log, JobStatus, QueuedInstall};
use std::{collections::hash_map::RandomState, hash::BuildHasher, sync::OnceLock};

fn key(id: &str) -> u64 {
    static KEYS: OnceLock<RandomState> = OnceLock::new();
    KEYS.get_or_init(RandomState::new).hash_one(id)
}

fn number(value: Option<&str>) -> u64 {
    value.and_then(|v| v.trim().parse().ok()).unwrap_or(0)
}

pub(super) fn start(item: &QueuedInstall) {
    if !diag_log::is_active() { return; }
    let (kind, input) = match item {
        QueuedInstall::Catalog { input, .. } => ("catalog", Some(input)),
        QueuedInstall::Export { input, .. } => ("export", Some(input)),
        QueuedInstall::Local { .. } => ("local", None),
        QueuedInstall::SignAndInstall { .. } => ("sign", None),
        QueuedInstall::BankPlistInstall { .. } => ("manifest", None),
        QueuedInstall::OpenExportsFolder { .. } => ("folder", None),
    };
    let store = number(input.and_then(|i| i.app_store_id.as_deref()));
    let version = number(input.and_then(|i| i.external_version_id.as_deref()));
    diag_log::note("task", &format!(
        "job=j{:016x} event=start kind={kind} store={store} version={version}", key(item.id())
    ));
}

fn reason(error: &str) -> &'static str {
    let text = error.to_lowercase();
    for (needle, code) in [
        ("отменена", "CANCELLED"), ("другую сборку", "BUILD_MISMATCH"),
        ("must purchase this app", "NOT_PURCHASED"), ("нет лицензии на эту версию", "NOT_PURCHASED"),
        ("could not resolve", "DNS_ERROR"), ("dns error", "DNS_ERROR"),
        ("timeout was reached", "NETWORK_TIMEOUT"), ("failed writing received data", "DOWNLOAD_WRITE"),
        ("подтвердить выбранную версию", "BUILD_MISSING"),
        ("открыть ipa", "IPA_OPEN"), ("ipa не найден", "IPA_MISSING"),
        ("ipa изменился", "IPA_CHANGED"), ("путь в zip", "ZIP_PATH"),
        ("пустой архив или пересекающиеся", "ZIP_LAYOUT"),
        ("пересекающиеся записи", "ZIP_OVERLAP"), ("размер записи zip", "ZIP_SIZE"),
        ("неполная запись zip", "ZIP_TRUNCATED"), ("checksum", "ZIP_CRC"),
        ("crc32", "ZIP_CRC"), ("unsupported compression", "ZIP_COMPRESSION"),
        ("invalid zip archive", "ZIP_INVALID"), ("invalid zip file", "ZIP_INVALID"),
        ("minimumosversion", "IPA_MIN_IOS"), ("info.plist", "IPA_PLIST"),
        ("исполняемого файла", "IPA_EXECUTABLE"), ("исполняемый файл", "IPA_EXECUTABLE"),
        ("payload", "IPA_PAYLOAD"), ("нет bundle id", "IPA_BUNDLE_MISSING"),
        ("bundle id в ipa", "BUNDLE_MISMATCH"), ("itunesmetadata.plist", "STORE_METADATA"),
        ("sc_info", "STORE_LICENSE"), ("подтвердить app store id", "STORE_ID"),
        ("другого apple id", "OWNER_MISMATCH"), ("подтвердить apple id загрузки", "OWNER_MISSING"),
        ("данные app store внутри ipa", "STORE_BUNDLE"),
        ("не прошёл проверку целостности", "IPA_INTEGRITY"),
        ("подготовить скачанный ipa", "IPA_PREPARE"), ("нужна ios", "IOS_TOO_OLD"),
        ("определить версию ios", "IOS_UNKNOWN"), ("apiinternalerror", "IOS_API_INTERNAL"),
        ("applicationverificationfailed", "IOS_VERIFICATION"), ("afc write error: 18", "DEVICE_FULL"),
        ("ixerrordomain code=46", "IOS_INSTALL_BUSY"), ("applicationalreadyinstalled", "ALREADY_INSTALLED"),
        ("pairing dialog response pending", "DEVICE_TRUST_PENDING"),
        ("afc write error", "AFC_WRITE"), ("не ответил вовремя", "TOOL_TIMEOUT"),
        ("связь прервалась", "LINK_LOST"), ("не подтвердил завершение", "INSTALL_UNCONFIRMED"),
        ("прерывалась перезапуском", "RESTART_LIMIT"), ("не удалось восстановить задачу", "QUEUE_DATA_MISSING"),
    ] {
        if text.contains(needle) { return code; }
    }
    if error.contains(super::INSTALL_TRANSFER_FAILED) { return "TRANSFER_FAILED"; }
    diag_log::classify_en(error).0
}

pub(super) fn installer_failure(id: &str, lines: &[String], error: &str) {
    if !diag_log::is_active() { return; }
    // The UI can map several distinct device errors to the same advice.
    let raw = lines.join("\n");
    let code = match reason(&raw) {
        "UNCLASSIFIED" => reason(error),
        known => known,
    };
    let numbers = super::ios_error_numbers(&raw).split_whitespace().collect::<String>();
    diag_log::note("task", &format!(
        "job=j{:016x} event=error step=ios_reply code={code} ios={numbers}", key(id)
    ));
}

fn record(id: &str, event: &'static str, step: &str, error: Option<&str>) {
    if !diag_log::is_active() { return; }
    let code = error.map(reason).unwrap_or("-");
    diag_log::note("task", &format!("job=j{:016x} event={event} step={step} code={code}", key(id)));
}

pub(super) fn mark(id: &str, step: &'static str) {
    record(id, "begin", step, None);
}

// Intermediate errors can be recovered by a retry. Only a terminal queue
// event determines the final result.
pub(super) fn observe<T>(id: &str, step: &'static str, result: Result<T, String>) -> Result<T, String> {
    match &result {
        Ok(_) => record(id, "ok", step, None),
        Err(e) => record(id, "error", step, Some(e)),
    }
    result
}

pub(super) fn transition(id: &str, phase: &str, status: &JobStatus, error: Option<&str>) {
    let phase = match phase {
        "preparing" | "auth" | "purchase" | "resolve" | "region" | "download" | "export"
        | "verifying" | "waiting_device" | "device" | "install" | "sign" | "shared"
        | "restore_data" | "backup_data" | "complete" | "cancelled" | "resume" => phase,
        _ => "other",
    };
    let event = match status {
        JobStatus::Done => "done",
        JobStatus::Failed => "failed",
        JobStatus::Cancelled => "cancelled",
        JobStatus::Running => "phase",
        JobStatus::Queued => return,
    };
    record(id, event, phase, error);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_key_is_stable_and_store_fields_are_numeric_only() {
        assert_eq!(key("first"), key("first"));
        assert_ne!(key("first"), key("second"));
        assert_eq!(number(Some("511310430")), 511310430);
        assert_eq!(number(Some("511310430\nevent=done")), 0);
        assert_eq!(number(Some("latest")), 0);
    }

    #[test]
    fn classifies_wrapped_errors_without_forwarding_private_values() {
        assert_eq!(reason("IPA не прошёл проверку целостности: Некорректный путь в ZIP"), "ZIP_PATH");
        assert_eq!(reason("IPA получен для другого Apple ID. user@example.org"), "OWNER_MISMATCH");
        assert_eq!(reason("Нет данных лицензии (SC_Info/App.sinf)"), "STORE_LICENSE");
        assert_eq!(reason("Apple вернула другую сборку: 123"), "BUILD_MISMATCH");
        assert_eq!(reason("На iPhone недостаточно места: свободно 1 МиБ"), "DEVICE_FULL");
        assert_eq!(reason("AFC Write error: 1"), "AFC_WRITE");
        assert_eq!(reason("user@example.org /Users/private/f.ipa"), "UNCLASSIFIED");
    }
}
