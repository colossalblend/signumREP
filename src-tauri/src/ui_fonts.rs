//! Names only: the webview never needs a path to the Windows font directory.

fn valid_family(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && name.trim() == name && !name.starts_with('@')
        && !name.chars().any(|c| c.is_control() || matches!(c, '"' | '\\' | '/' | ':' | ';' | '{' | '}'))
}

pub(super) fn normalize(value: &str) -> String {
    if value.strip_prefix("system:").is_some_and(valid_family)
        || value.strip_prefix("file:").is_some_and(|id| {
            id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
        })
    {
        value.to_owned()
    } else {
        String::new()
    }
}

#[cfg(windows)]
fn installed_families() -> Result<Vec<String>, String> {
    use std::{collections::BTreeSet, ptr::null_mut};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, RASTER_FONTTYPE,
        SYMBOL_CHARSET, TEXTMETRICW,
    };

    // EnumFontFamiliesExW calls this synchronously, sometimes once per script.
    unsafe extern "system" fn collect(
        font: *const LOGFONTW, _: *const TEXTMETRICW, kind: u32, context: isize,
    ) -> i32 {
        let Some(font) = (unsafe { font.as_ref() }) else { return 1 };
        if kind & RASTER_FONTTYPE != 0 || font.lfCharSet == SYMBOL_CHARSET {
            return 1;
        }
        let buf = &font.lfFaceName;
        let len = buf.iter().position(|&x| x == 0).unwrap_or(buf.len());
        if let Ok(name) = String::from_utf16(&buf[..len]) {
            if valid_family(&name) {
                let names = unsafe { &mut *(context as *mut BTreeSet<String>) };
                names.insert(name);
            }
        }
        1
    }

    let mut names = BTreeSet::<String>::new();
    let query = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    // The device context and the callback's data remain on this worker thread.
    unsafe {
        let dc = GetDC(null_mut());
        if dc.is_null() {
            return Err("Не удалось получить список шрифтов Windows".into());
        }
        EnumFontFamiliesExW(dc, &query, Some(collect), &mut names as *mut _ as isize, 0);
        ReleaseDC(null_mut(), dc);
    }
    Ok(names.into_iter().collect())
}

#[tauri::command]
pub(crate) async fn list_ui_fonts() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    return tokio::task::spawn_blocking(installed_families)
        .await.map_err(|_| "Не удалось прочитать шрифты Windows".to_string())?;
    #[cfg(not(windows))]
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ui_font_accepts_only_family_names_and_local_keys() {
        for value in ["system:Segoe UI", "system:ПТ Санс", "file:0123456789abcdef0123456789abcdef"] {
            assert_eq!(normalize(value), value);
        }
        for value in ["", "system:", "system:@Vertical", "system:x\";color:red", "system:a\nb",
                      "file:../name.ttf", "file:abc", "https://example.org/font.woff2"] {
            assert!(normalize(value).is_empty());
        }
    }
}
