//! Paint the first frame without waiting for WebView2 or the JavaScript bundle.
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

static DONE: AtomicBool = AtomicBool::new(false);
const ICON: &[u8] = include_bytes!("../icons/128x128@2x.png");

pub fn start() {
    // The single-instance plugin will forward this launch to the existing UI.
    if !unsafe { FindWindowW(w!("pw.appbank.signum-sic"), w!("pw.appbank.signum-siw")) }.is_null() {
        return;
    }
    show_first_frame();
}

pub(super) fn show_first_frame() {
    let _ = std::thread::Builder::new()
        .name("signum-intro".into())
        .spawn(|| unsafe {
            // All HWND and GDI resources live on this thread. Tauri can initialise
            // its own event loop, settings and tray while the logo stays responsive.
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let instance = GetModuleHandleW(null());
            let class = WNDCLASSW {
                lpfnWndProc: Some(paint),
                hInstance: instance,
                lpszClassName: w!("SignumLaunchFrame"),
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                return;
            }
            let mut area = RECT::default();
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, (&mut area as *mut RECT).cast(), 0) == 0 {
                return;
            }
            let dpi = GetDpiForSystem() as i32;
            let width = (1180 * dpi / 96).min(area.right - area.left);
            let height = (760 * dpi / 96).min(area.bottom - area.top);
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class.lpszClassName,
                w!("Signum"),
                WS_POPUP,
                (area.left + area.right - width) / 2,
                (area.top + area.bottom - height) / 2,
                width,
                height,
                null_mut(),
                null_mut(),
                instance,
                null(),
            );
            if hwnd.is_null() {
                return;
            }
            if DONE.load(Ordering::Acquire) || SetTimer(hwnd, 1, 32, None) == 0 {
                DestroyWindow(hwnd);
                return;
            }
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            UpdateWindow(hwnd);
            let mut message = MSG::default();
            while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
                DispatchMessageW(&message);
            }
            UnregisterClassW(class.lpszClassName, instance);
        });
}

pub fn finish() {
    DONE.store(true, Ordering::Release);
}

unsafe extern "system" fn paint(hwnd: HWND, message: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match message {
        WM_PAINT | WM_PRINTCLIENT => {
            let mut ps = PAINTSTRUCT::default();
            let dc = if message == WM_PAINT {
                BeginPaint(hwnd, &mut ps)
            } else {
                wp as HDC
            };
            let mut area = RECT::default();
            GetClientRect(hwnd, &mut area);
            let brush = CreateSolidBrush(0x00170d09);
            FillRect(dc, &area, brush);
            DeleteObject(brush);
            let size = 112 * GetDpiForWindow(hwnd) as i32 / 96;
            let icon = CreateIconFromResourceEx(
                ICON.as_ptr(),
                ICON.len() as u32,
                1,
                0x30000,
                size,
                size,
                LR_DEFAULTCOLOR,
            );
            if !icon.is_null() {
                DrawIconEx(
                    dc,
                    (area.right - size) / 2,
                    (area.bottom - size) / 2,
                    icon,
                    size,
                    size,
                    0,
                    null_mut(),
                    DI_NORMAL,
                );
                DestroyIcon(icon);
            }
            if message == WM_PAINT {
                EndPaint(hwnd, &ps);
            }
            0
        }
        WM_TIMER if DONE.load(Ordering::Acquire) => {
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, message, wp, lp),
    }
}
