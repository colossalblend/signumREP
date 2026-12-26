use std::path::Path;

/// Fails the build when the version or build number in `main.rs` disagrees with
/// the manifests the update server and the installers read.
///
/// Signum 1.2.3 shipped `APP_BUILD = "40"` while the release manifest announced
/// build 43. Because the server treated "same version + older build" as an
/// update, every 1.2.3 client re-downloaded and reinstalled itself for ever.
/// A compile-time check is the cheapest way to make that impossible ever again.
fn main() {
    tauri_build::build();
    pin_bundled_tools();

    let src = std::fs::read_to_string("src/main.rs").expect("read src/main.rs");
    let app_version = const_str(&src, "APP_VERSION").expect("APP_VERSION in src/main.rs");
    let app_build = if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=tauri.macos.conf.json");
        let mac = std::fs::read_to_string("tauri.macos.conf.json").expect("read tauri.macos.conf.json");
        json_string(&mac, "bundleVersion").expect("bundleVersion in tauri.macos.conf.json")
    } else {
        "54".to_string()
    };

    assert_digits("APP_BUILD", &app_build);
    assert_digits("APP_VERSION", &app_version);

    let conf_path = Path::new("tauri.conf.json");
    let conf = std::fs::read_to_string(conf_path).expect("read tauri.conf.json");
    let conf_version = json_string(&conf, "version").expect("version in tauri.conf.json");
    if conf_version != app_version {
        panic!(
            "version mismatch: src/main.rs APP_VERSION is {app_version:?} but tauri.conf.json says {conf_version:?}. \
             Keep them equal or the updater, the installer and the UI will disagree."
        );
    }

    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=src/main.rs");
    println!("cargo:rustc-env=SIGNUM_APP_VERSION={app_version}");
    println!("cargo:rustc-env=SIGNUM_APP_BUILD={app_build}");
}

// Freeze the actual post-patch binaries and their libraries in the executable.
// SOURCE.json is informational and is never the runtime root of trust.
fn pin_bundled_tools() {
    use std::{env, fs, path::PathBuf};
    use sha2::{Digest, Sha256};

    fn collect(dir: &Path, root: &Path, entries: &mut Vec<(String, String)>) {
        for item in fs::read_dir(dir).expect("read bundled tools") {
            let path = item.unwrap().path();
            if path.is_dir() {
                assert!(!path.is_symlink(), "linked tool directory: {}", path.display());
                collect(&path, root, entries);
                continue;
            }
            let name = path.file_name().unwrap().to_str().expect("UTF-8 tool name");
            if name.starts_with('.') || name.ends_with(".md") || name.ends_with(".txt") || name == "SOURCE.json" { continue; }
            assert!(path.canonicalize().unwrap().starts_with(root.canonicalize().unwrap()), "external tool link");
            let mut file = fs::File::open(&path).unwrap();
            let mut hash = Sha256::new();
            std::io::copy(&mut file, &mut hash).expect("hash tool");
            let relative = path.strip_prefix(root).unwrap().to_str().unwrap().replace('\\', "/");
            entries.push((relative, format!("{:x}", hash.finalize())));
        }
    }

    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" { "arm64" } else { "x64" };
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    let (source, dest) = match os.as_str() {
        "linux" => (format!("../linux_{arch}"), format!("resources/linux-{arch}")),
        // A universal bundle can fall back to the other architecture.
        "macos" => ("../apple-tools".to_owned(), "resources/apple-tools".to_owned()),
        os => (format!("../apple-tools/{os}-{arch}"), format!("resources/apple-tools/{os}-{arch}")),
    };
    let root = Path::new(&source);
    println!("cargo:rerun-if-changed={source}");
    let mut entries = Vec::new();
    if os == "macos" {
        for arch in ["macos-arm64", "macos-x64"] {
            let dir = root.join(arch);
            if dir.is_dir() { collect(&dir, root, &mut entries); }
        }
    } else if root.is_dir() {
        collect(root, root, &mut entries);
    }
    if env::var("PROFILE").as_deref() == Ok("release") {
        let required: &[&str] = match (os.as_str(), arch) {
            ("windows", "x64") => &["v5/ipatool.exe", "support/ideviceinstaller.exe", "support/ideviceinfo.exe"],
            ("macos", _) => &[
                "macos-arm64/v5/ipatool", "macos-arm64/support/ideviceinstaller", "macos-arm64/support/ideviceinfo",
                "macos-x64/v5/ipatool", "macos-x64/support/ideviceinstaller", "macos-x64/support/ideviceinfo",
            ],
            ("linux", "x64") => &["ipatool-v5", "ideviceinstaller", "ideviceinfo"],
            _ => &[],
        };
        assert!(!entries.is_empty(), "No bundled tools in {source}; prepare the release resources first");
        for &tool in required {
            assert!(entries.iter().any(|(name, _)| name == tool), "Missing release component: {source}/{tool}");
        }
    }
    entries.sort_unstable();
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("bundled_tools.rs");
    fs::write(out, format!("const ROOT: &str = {dest:?};\nconst PINS: &[(&str, &str)] = &{entries:?};\n")).unwrap();
}

fn const_str(src: &str, name: &str) -> Option<String> {
    let at = src.find(&format!("const {name}: &str"))?;
    let rest = &src[at..];
    let start = rest.find('"')? + 1;
    let end = rest[start..].find('"')? + start;
    Some(rest[start..end].to_string())
}

fn assert_digits(name: &str, value: &str) {
    if !value.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
        || !value.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    {
        panic!("{name} must be a dotted numeric string, got {value:?}");
    }
}

/// Minimal `"key": number/string` reader; the manifest is tiny and hand-written,
/// so pulling in a JSON crate just for this would be overkill.
fn json_string(json: &str, key: &str) -> Option<String> {
    let at = json.find(&format!("\"{key}\""))?;
    let rest = &json[at..];
    let colon = rest.find(':')?;
    let value = rest[colon + 1..].trim_start();
    if let Some(stripped) = value.strip_prefix('"') {
        let end = stripped.find('"')?;
        return Some(stripped[..end].to_string());
    }
    let end = value.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(value.len());
    Some(value[..end].to_string())
}
