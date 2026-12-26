use std::{fs, path::Path, sync::Mutex, time::{Duration, SystemTime}};

#[derive(Clone, Copy, Default, serde::Serialize)]
pub(crate) struct CleanupStats {
    files: u64,
    bytes: u64,
}

static TOTAL: Mutex<Option<CleanupStats>> = Mutex::new(None);

pub(crate) fn publish(stats: CleanupStats) {
    if let Ok(mut total) = TOTAL.lock() {
        let current = total.get_or_insert_with(CleanupStats::default);
        current.files += stats.files;
        current.bytes = current.bytes.saturating_add(stats.bytes);
    }
}

#[tauri::command]
pub(crate) fn download_cleanup_stats() -> Option<CleanupStats> {
    TOTAL.lock().ok().and_then(|total| *total)
}

fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 { return false; }
    }
    !meta.is_symlink()
}

pub(crate) fn plain_directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| ordinary(&m) && m.is_dir())
}

fn scratch(name: &str) -> bool {
    if matches!(name, "download.ipa.pack" | "download.ipa.stop") { return true; }
    name.strip_prefix("download.ipa.tmp.dl-").and_then(|s| s.split_once('-'))
        .is_some_and(|(pid, nonce)| pid.parse::<u32>().is_ok_and(|p| p > 0 && p.to_string() == pid)
            && nonce.len() == 16 && nonce.bytes().all(|c| c.is_ascii_hexdigit()))
}

#[cfg(unix)]
fn allocated(file: &fs::File) -> Option<u64> {
    use std::os::unix::{fs::MetadataExt, io::AsRawFd};
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 { return None; }
    file.metadata().ok()?.blocks().checked_mul(512)
}

#[cfg(windows)]
fn allocated(file: &fs::File) -> Option<u64> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandleEx, FileStandardInfo, FILE_STANDARD_INFO};
    let mut info = FILE_STANDARD_INFO::default();
    let ok = unsafe { GetFileInformationByHandleEx(file.as_raw_handle(), FileStandardInfo,
        std::ptr::from_mut(&mut info).cast(), std::mem::size_of::<FILE_STANDARD_INFO>() as u32) };
    if ok == 0 { return None; }
    info.AllocationSize.try_into().ok()
}

pub(crate) fn clean(dir: &Path, age: Duration, now: SystemTime, stats: &mut CleanupStats) -> bool {
    clean_matching(dir, age, now, stats, scratch)
}

pub(crate) fn clean_updates(root: &Path, age: Duration, now: SystemTime) {
    if !plain_directory(root) { return; }
    let Ok(entries) = fs::read_dir(root) else { return };
    let mut stats = CleanupStats::default();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !uuid::Uuid::parse_str(name).is_ok_and(|id| id.to_string() == name) { continue; }
        let dir = entry.path();
        if crate::release_trust::ready_in(&dir) { continue; }
        clean_matching(&dir, age, now, &mut stats, |name| {
            matches!(name, "SignumSetup.exe" | "SignumUpdate.dmg" | "SignumUpdate.deb" | "SignumUpdate.AppImage")
        });
    }
    publish(stats);
}

fn clean_matching(dir: &Path, age: Duration, now: SystemTime, stats: &mut CleanupStats, allowed: fn(&str) -> bool) -> bool {
    let stale = |m: &fs::Metadata| m.modified().ok().and_then(|t| now.duration_since(t).ok()).is_some_and(|d| d >= age);
    if !fs::symlink_metadata(dir).is_ok_and(|m| ordinary(&m) && m.is_dir() && stale(&m)) { return false; }
    let Ok(entries) = fs::read_dir(dir) else { return false };
    let mut paths = Vec::new();
    for entry in entries {
        let Ok(entry) = entry else { return false };
        if !entry.file_name().to_str().is_some_and(allowed) ||
            !fs::symlink_metadata(entry.path()).is_ok_and(|m| ordinary(&m) && m.is_file() && stale(&m)) {
            return false;
        }
        paths.push(entry.path());
    }
    if paths.is_empty() { return false; }
    for path in paths {
        let mut bytes = 0;
        if crate::diag_log::remove_checked_file(dir, &path, |file| {
            if !file.metadata().is_ok_and(|m| stale(&m)) { return false; }
            let Some(size) = allocated(file) else { return false };
            bytes = size;
            true
        }) && matches!(path.try_exists(), Ok(false)) {
            stats.files += 1;
            stats.bytes = stats.bytes.saturating_add(bytes);
        }
    }
    plain_directory(dir) && fs::remove_dir(dir).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_cleanup_requires_a_stale_private_directory_with_only_known_packages() {
        let root = std::env::temp_dir().join(format!("ota-cleanup-{}", uuid::Uuid::new_v4()));
        let dir = root.join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).unwrap();
        let package = dir.join("SignumUpdate.dmg");
        fs::write(&package, b"sample").unwrap();
        let now = SystemTime::now();
        let age = Duration::from_secs(3600);
        clean_updates(&root, age, now);
        assert!(package.exists());
        let other = dir.join("notes.txt");
        fs::write(&other, b"keep").unwrap();
        clean_updates(&root, age, now + age * 2);
        assert!(package.exists() && other.exists());
        fs::remove_file(other).unwrap();
        clean_updates(&root, age, now + age * 2);
        assert!(!dir.exists());
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn active_and_retryable_jobs_keep_even_old_scratch() {
        use crate::{sweep_stale_download_dirs, DownloadDirUse};
        let root = std::env::temp_dir().join(format!("cleanup-test-{}", uuid::Uuid::new_v4()));
        let id = uuid::Uuid::new_v4().to_string();
        let dir = root.join(format!("signum-{id}"));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("download.ipa.pack");
        fs::write(&file, b"active").unwrap();
        for state in [DownloadDirUse::Active, DownloadDirUse::Retryable] {
            let jobs = std::collections::HashMap::from([(id.clone(), state)]);
            let removed = sweep_stale_download_dirs(std::slice::from_ref(&root), &jobs,
                Duration::ZERO, SystemTime::now() + Duration::from_secs(3600));
            assert_eq!(removed, 0);
            assert!(file.exists());
        }
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn only_old_exclusive_engine_files_count() {
        let dir = std::env::temp_dir().join(format!("cleanup-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("download.ipa.tmp.dl-4242-00ff00ff00ff00ff");
        fs::write(&file, [1u8; 8192]).unwrap();
        let age = Duration::from_secs(604800);
        let later = SystemTime::now() + age + Duration::from_secs(3600);
        let mut stats = CleanupStats::default();
        assert!(!clean(&dir, age, SystemTime::now(), &mut stats));
        for name in ["download.ipa.tmp", "download.ipa.tmp.resume", "mine.txt", "download.ipa", "download.ipa.tmp.dl-1-notes"] {
            let other = dir.join(name);
            fs::write(&other, b"keep").unwrap();
            assert!(!clean(&dir, age, later, &mut stats));
            assert!(other.exists() && file.exists());
            fs::remove_file(other).unwrap();
        }
        #[cfg(unix)]
        {
            let link = dir.join("download.ipa.pack");
            std::os::unix::fs::symlink(&file, &link).unwrap();
            assert!(!clean(&dir, age, later, &mut stats));
            fs::remove_file(link).unwrap();
        }
        assert_eq!((stats.files, stats.bytes), (0, 0));
        let bytes = allocated(&fs::File::open(&file).unwrap()).unwrap();
        assert!(clean(&dir, age, later, &mut stats));
        assert_eq!((stats.files, stats.bytes), (1, bytes));
    }
}
