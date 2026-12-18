use crate::{settings_transfer::write_atomic, AppCache, AppHandle};
use std::{
    collections::BTreeMap,
    fs, io,
    os::windows::{ffi::OsStrExt, fs::MetadataExt},
    path::{Component, Path, PathBuf},
    sync::OnceLock,
};
use tauri::Manager;
use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, FILE_ATTRIBUTE_REPARSE_POINT};

static MIGRATION: OnceLock<Migration> = OnceLock::new();

struct Migration {
    old: PathBuf,
    new: PathBuf,
    conflicts: BTreeMap<PathBuf, PathBuf>,
}

pub(super) fn default_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .data_dir()
        .map_err(|e| e.to_string())?
        .join("Signum")
        .join("downloads"))
}

fn legacy_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("downloads"))
}

fn relative(path: &Path, root: &Path) -> Option<PathBuf> {
    let mut parts = path.components();
    for expected in root.components() {
        if !parts
            .next()?
            .as_os_str()
            .eq_ignore_ascii_case(expected.as_os_str())
        {
            return None;
        }
    }
    parts
        .clone()
        .all(|c| matches!(c, Component::Normal(_)))
        .then(|| parts.collect())
}

fn is_default(value: &str, old: &Path) -> bool {
    value.trim().is_empty()
        || relative(Path::new(value), old).is_some_and(|p| p.as_os_str().is_empty())
}

pub(super) fn normalize(app: &AppHandle, value: &mut String) -> Result<bool, String> {
    if !is_default(value, &legacy_dir(app)?) {
        return Ok(false);
    }
    let dir = default_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    *value = dir.to_string_lossy().into_owned();
    Ok(true)
}

pub(super) fn run(app: &AppHandle) {
    let result = (|| -> Result<(), String> {
        let configured = crate::load_settings(app)?.downloads_dir;
        let mut migration = Migration::open(legacy_dir(app)?, default_dir(app)?)?;
        let result = migration
            .merge(Path::new(&configured))
            .map_err(|e| e.to_string());
        let _ = MIGRATION.set(migration);
        result
    })();
    if let Err(error) = result {
        crate::ipatool_debug_log(&format!("downloads migration: {error}"));
    }
}

pub(super) fn repair_cache(cache: &mut AppCache) {
    if let Some(migration) = MIGRATION.get() {
        migration.repair(cache);
    }
}

fn metadata(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 => Err(
            io::Error::other(format!("reparse point: {}", path.display())),
        ),
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn move_new(from: &Path, to: &Path) -> io::Result<()> {
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (from, to) = (wide(from), wide(to));
    // Unlike fs::rename, zero flags forbid replacing even a concurrently created file.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

impl Migration {
    fn journal(old: &Path) -> PathBuf {
        old.with_file_name("downloads-conflicts.json")
    }

    fn open(old: PathBuf, new: PathBuf) -> Result<Self, String> {
        let conflicts: BTreeMap<PathBuf, PathBuf> = match fs::read(Self::journal(&old)) {
            Ok(data) => serde_json::from_slice(&data).map_err(|e| e.to_string())?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e.to_string()),
        };
        for path in conflicts.keys().chain(conflicts.values()) {
            if path.as_os_str().is_empty()
                || !path.components().all(|c| matches!(c, Component::Normal(_)))
            {
                return Err("Invalid downloads migration path".into());
            }
        }
        Ok(Self {
            old,
            new,
            conflicts,
        })
    }

    fn destination(&self, path: &Path) -> PathBuf {
        let mut result = self.new.join(path);
        let mut depth = 0;
        for (src, dst) in &self.conflicts {
            if let Some(tail) = relative(path, src) {
                if src.components().count() > depth {
                    depth = src.components().count();
                    result = self.new.join(dst);
                    result.extend(tail.components());
                }
            }
        }
        result
    }

    fn merge(&mut self, configured: &Path) -> io::Result<()> {
        if relative(&self.new, &self.old).is_some() || relative(&self.old, &self.new).is_some() {
            return Err(io::Error::other("Overlapping downloads directories"));
        }
        let Some(root) = metadata(&self.old)? else {
            return Ok(());
        };
        if !root.is_dir() {
            return Err(io::Error::other("Invalid legacy downloads directory"));
        }
        metadata(self.new.parent().unwrap())?;
        metadata(&self.new)?;
        fs::create_dir_all(&self.new)?;
        let protected = relative(configured, &self.old);
        self.merge_dir(&self.old.clone(), &self.new.clone(), protected.as_deref())
    }

    fn merge_dir(&mut self, from: &Path, to: &Path, protected: Option<&Path>) -> io::Result<()> {
        let mut failure = None;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            let src = entry.path();
            let rel = src.strip_prefix(&self.old).unwrap();
            if protected.is_some_and(|p| relative(p, rel).is_some_and(|r| r.as_os_str().is_empty()))
            {
                continue;
            }
            if let Err(e) = self.move_entry(&src, &to.join(entry.file_name()), protected) {
                failure = Some(e);
            }
        }
        if let Some(e) = failure {
            return Err(e);
        }
        if fs::read_dir(from)?.next().is_none() {
            fs::remove_dir(from)?;
        }
        Ok(())
    }

    fn move_entry(&mut self, src: &Path, dst: &Path, protected: Option<&Path>) -> io::Result<()> {
        let Some(meta) = metadata(src)? else {
            return Ok(());
        };
        let rel = src.strip_prefix(&self.old).unwrap();
        let mut target = match self.conflicts.get(rel) {
            Some(p) if self.new.join(p).parent() == dst.parent() => self.new.join(p),
            Some(_) => return Err(io::Error::other("Invalid downloads conflict parent")),
            None => dst.to_owned(),
        };
        let existing = metadata(&target)?;
        if existing.is_some_and(|other| !meta.is_dir() || !other.is_dir()) {
            let mut name = dst.file_stem().unwrap_or_default().to_owned();
            if name.encode_wide().count() > 190 {
                name = "Signum".into();
            }
            name.push(format!(
                " (перенесено-{})",
                &uuid::Uuid::new_v4().simple().to_string()[..8]
            ));
            if let Some(ext) = dst.extension() {
                name.push(".");
                name.push(ext);
            }
            target = dst.with_file_name(name);
            // Commit the exception before moving so a crash cannot redirect a job to the other IPA.
            self.conflicts.insert(
                rel.to_owned(),
                target.strip_prefix(&self.new).unwrap().to_owned(),
            );
            let bytes = serde_json::to_vec(&self.conflicts).map_err(io::Error::other)?;
            write_atomic(&Self::journal(&self.old), &bytes).map_err(io::Error::other)?;
        }
        if meta.is_dir() {
            fs::create_dir_all(&target)?;
            self.merge_dir(src, &target, protected)
        } else {
            move_new(src, &target)
        }
    }

    fn repair(&self, cache: &mut AppCache) {
        let fix = |value: &mut String| {
            let path = Path::new(value);
            let Some(rel) = relative(path, &self.old) else {
                return;
            };
            if !matches!(metadata(path), Ok(None)) {
                return;
            }
            let target = self.destination(&rel);
            if target.exists() {
                *value = target.to_string_lossy().into_owned();
            }
        };
        for app in &mut cache.signed_apps {
            fix(&mut app.ipa_path);
            app.source_ipa.iter_mut().for_each(fix);
            app.custom_p12_path.iter_mut().for_each(fix);
            app.custom_prov_path.iter_mut().for_each(fix);
        }
        for job in &mut cache.pending_jobs {
            job.local_path.iter_mut().for_each(fix);
            if let Some(input) = &mut job.sign_input {
                fix(&mut input.ipa_path);
                input.custom_p12_path.iter_mut().for_each(fix);
                input.custom_prov_path.iter_mut().for_each(fix);
                input.output_dir.iter_mut().for_each(fix);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Sandbox(PathBuf);

    impl Sandbox {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("signum-migrate-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn open(&self) -> Migration {
            Migration::open(
                self.0.join("pw.appbank.signum/downloads"),
                self.0.join("Signum/downloads"),
            )
            .unwrap()
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn only_exact_old_default_is_normalized() {
        let old = Path::new(r"C:\Profile\pw.appbank.signum\downloads");
        assert!(is_default("c:/profile/pw.appbank.signum/DOWNLOADS/", old));
        assert!(is_default("", old));
        assert!(!is_default(
            r"C:\Profile\pw.appbank.signum\downloads-other",
            old
        ));
        assert!(!is_default(
            r"C:\Profile\pw.appbank.signum\downloads\manual",
            old
        ));
        assert!(!is_default(r"D:\other\downloads", old));
        assert!(relative(&old.join("../other"), old).is_none());
    }

    #[test]
    fn merges_tree_and_recovers_conflicting_cache_paths_after_restart() {
        let root = Sandbox::new();
        let mut m = root.open();
        let src = m.old.join("nested/test.ipa");
        let dst = m.new.join("nested/test.ipa");
        let external = root.0.join("downloads-other/test.ipa");
        fs::create_dir_all(m.old.join("nested/empty")).unwrap();
        fs::create_dir_all(m.new.join("nested")).unwrap();
        fs::write(&src, b"old").unwrap();
        fs::write(&dst, b"new").unwrap();
        fs::write(m.old.join("nested/data.bin"), b"data").unwrap();
        let mut cache: AppCache = serde_json::from_value(serde_json::json!({
            "signed_apps": [{"bundle_id":"a", "title":"app", "signed_at":1,
                "ipa_path":src, "source_ipa":external}],
            "pending_jobs": [{"id":"a", "kind":"install", "title":"app", "subtitle":"",
                "created_at":1, "local_path":src, "sign_input":{"ipa_path":src,
                "custom_p12_path":m.old.join("nested/data.bin")}}]
        }))
        .unwrap();
        m.merge(&external).unwrap();
        assert!(!m.old.exists());
        assert!(m.new.join("nested/empty").is_dir());
        assert_eq!(fs::read(&dst).unwrap(), b"new");
        let mut restarted = root.open();
        restarted.merge(&external).unwrap();
        restarted.repair(&mut cache);
        let app = &cache.signed_apps[0];
        assert_eq!(app.source_ipa.as_deref(), external.to_str());
        assert_eq!(fs::read(&app.ipa_path).unwrap(), b"old");
        assert!(Path::new(&app.ipa_path)
            .file_stem()
            .unwrap()
            .to_string_lossy()
            .starts_with("test (перенесено-"));
        assert_eq!(Path::new(&app.ipa_path).extension().unwrap(), "ipa");
        let job = &cache.pending_jobs[0];
        assert_eq!(job.local_path.as_ref(), Some(&app.ipa_path));
        let input = job.sign_input.as_ref().unwrap();
        assert_eq!(input.ipa_path, app.ipa_path);
        assert_eq!(
            fs::read(input.custom_p12_path.as_ref().unwrap()).unwrap(),
            b"data"
        );
        assert_eq!(fs::read_dir(m.new.join("nested")).unwrap().count(), 4);
    }

    #[test]
    fn no_replace_survives_a_destination_created_after_lookup() {
        let root = Sandbox::new();
        let src = root.0.join("source");
        let dst = root.0.join("destination");
        fs::write(&src, b"old").unwrap();
        fs::write(&dst, b"new").unwrap();
        assert!(move_new(&src, &dst).is_err());
        assert_eq!(fs::read(&src).unwrap(), b"old");
        assert_eq!(fs::read(&dst).unwrap(), b"new");
    }

    #[test]
    fn preserves_custom_subtree_and_retries_locked_file_without_duplicates() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = Sandbox::new();
        let mut m = root.open();
        let custom = m.old.join("manual");
        fs::create_dir_all(&custom).unwrap();
        fs::write(custom.join("keep.ipa"), b"custom").unwrap();
        let src = m.old.join("locked.ipa");
        fs::write(&src, b"locked").unwrap();
        fs::write(m.old.join("other"), b"other").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&src)
            .unwrap();
        assert!(m.merge(&custom).is_err());
        assert!(m.new.join("other").exists());
        drop(lock);
        root.open().merge(&custom).unwrap();
        assert_eq!(fs::read(custom.join("keep.ipa")).unwrap(), b"custom");
        assert_eq!(fs::read(m.new.join("locked.ipa")).unwrap(), b"locked");
        assert_eq!(fs::read_dir(&m.new).unwrap().count(), 2);
    }
}
