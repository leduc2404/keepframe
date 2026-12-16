use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, Position, State, WebviewWindow};

#[derive(Clone, Serialize, Deserialize)]
pub struct WidgetPosition {
    pub x: i32,
    pub y: i32,
}

pub struct WidgetRuntimeConfig {
    pub mode: String,
    pub locked: bool,
}

impl Default for WidgetRuntimeConfig {
    fn default() -> Self {
        Self {
            mode: "desktop".to_string(),
            locked: false,
        }
    }
}

pub struct WidgetState {
    pub config: Mutex<WidgetRuntimeConfig>,
}

impl Default for WidgetState {
    fn default() -> Self {
        Self {
            config: Mutex::new(WidgetRuntimeConfig::default()),
        }
    }
}

impl WidgetState {
    pub fn is_locked(&self) -> bool {
        self.config.lock().map(|g| g.locked).unwrap_or(false)
    }

    pub fn current_mode(&self) -> String {
        self.config
            .lock()
            .map(|g| g.mode.clone())
            .unwrap_or_else(|_| "desktop".to_string())
    }
}

static DESKTOP_PIN_ACTIVE: AtomicBool = AtomicBool::new(true);
static SUBCLASS_INSTALLED: AtomicBool = AtomicBool::new(false);
static LAST_POS_WRITE: Mutex<Option<(i32, i32, Instant)>> = Mutex::new(None);

fn widget_pos_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed resolving app_data_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating app_data_dir: {e}"))?;
    Ok(dir.join("widget-pos.json"))
}

pub fn save_widget_position(app: &AppHandle, x: i32, y: i32) {
    // Ignore Windows minimized / off-screen sentinel coordinates
    if x <= -10000 || y <= -10000 {
        return;
    }
    // Throttle synchronous disk writes while dragging to prevent UI jank
    if let Ok(mut guard) = LAST_POS_WRITE.lock() {
        let now = Instant::now();
        if let Some((lx, ly, last_at)) = *guard {
            if (lx == x && ly == y) || now.duration_since(last_at) < Duration::from_millis(220) {
                return;
            }
        }
        *guard = Some((x, y, now));
    }
    if let Ok(path) = widget_pos_path(app) {
        if let Ok(json) = serde_json::to_string(&WidgetPosition { x, y }) {
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

pub fn flush_widget_position(app: &AppHandle, win: &WebviewWindow) {
    if let Ok(pos) = win.outer_position() {
        if pos.x <= -10000 || pos.y <= -10000 {
            return;
        }
        if let Ok(mut guard) = LAST_POS_WRITE.lock() {
            *guard = Some((pos.x, pos.y, Instant::now()));
        }
        if let Ok(path) = widget_pos_path(app) {
            if let Ok(json) = serde_json::to_string(&WidgetPosition { x: pos.x, y: pos.y }) {
                let tmp = path.with_extension("json.tmp");
                if std::fs::write(&tmp, json).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
            }
        }
    }
}

pub fn restore_widget_position(app: &AppHandle, win: &WebviewWindow) {
    let Ok(path) = widget_pos_path(app) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(pos) = serde_json::from_str::<WidgetPosition>(&raw) else {
        return;
    };

    if let Ok(monitors) = win.available_monitors() {
        let mut inside_any = false;
        for m in &monitors {
            let mpos = m.position();
            let msize = m.size();
            let right = mpos.x + (msize.width as i32);
            let bottom = mpos.y + (msize.height as i32);
            if pos.x >= mpos.x - 100 && pos.x <= right - 60 && pos.y >= mpos.y - 40 && pos.y <= bottom - 60 {
                inside_any = true;
                break;
            }
        }
        if !inside_any {
            if let Ok(Some(primary)) = win.primary_monitor() {
                let ppos = primary.position();
                let psize = primary.size();
                let fallback_x = ppos.x + (psize.width as i32).saturating_sub(400);
                let fallback_y = ppos.y + 44;
                let _ = win.set_position(Position::Physical(PhysicalPosition {
                    x: fallback_x,
                    y: fallback_y,
                }));
                return;
            }
        }
    }

    let _ = win.set_position(Position::Physical(PhysicalPosition { x: pos.x, y: pos.y }));
}

#[cfg(target_os = "windows")]
mod win32_desktop {
    use super::*;
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{
        GetLastError, BOOL, ERROR_ALREADY_EXISTS, HWND, LPARAM, LRESULT, WPARAM,
    };
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE,
    };
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, SetForegroundWindow,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, GWLP_HWNDPARENT, GWL_EXSTYLE, HWND_BOTTOM,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_RESTORE, SW_SHOW, WINDOWPOS,
        WM_WINDOWPOSCHANGING, WS_EX_TOOLWINDOW,
    };

    const DWMWCP_DONOTROUND_VAL: u32 = 1;
    const DWMWA_COLOR_NONE_VAL: u32 = 0xFFFFFFFE;

    fn wide_str(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Acquires a per-user named mutex so double-clicking Keepframe while it is
    /// minimized in the System Tray focuses the existing window instead of spawning
    /// duplicate WebView2 processes. Returns `true` if this is the primary instance.
    pub fn acquire_single_instance_or_focus(focus_existing: bool) -> bool {
        unsafe {
            let mutex_name = wide_str("Local\\Keepframe_SingleInstance_v1");
            let handle = CreateMutexW(std::ptr::null(), 0, mutex_name.as_ptr());
            if !handle.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
                if focus_existing {
                    let title = wide_str("Keepframe");
                    let existing = FindWindowW(std::ptr::null(), title.as_ptr());
                    if !existing.is_null() {
                        ShowWindow(existing, SW_SHOW);
                        ShowWindow(existing, SW_RESTORE);
                        let _ = SetForegroundWindow(existing);
                    }
                }
                return false;
            }
            // Keep mutex handle open for process lifetime so OS releases it cleanly on exit
            let _ = handle;
            true
        }
    }

    unsafe extern "system" fn enum_worker_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let defview_cls = wide_str("SHELLDLL_DefView");
        let child = FindWindowExW(hwnd, std::ptr::null_mut(), defview_cls.as_ptr(), std::ptr::null());
        if !child.is_null() {
            let out_ptr = lparam as *mut HWND;
            if !out_ptr.is_null() {
                *out_ptr = hwnd;
            }
            return 0;
        }
        1
    }

    fn find_desktop_owner_hwnd() -> HWND {
        unsafe {
            let progman_cls = wide_str("Progman");
            let progman = FindWindowW(progman_cls.as_ptr(), std::ptr::null());
            if !progman.is_null() {
                let defview_cls = wide_str("SHELLDLL_DefView");
                let direct =
                    FindWindowExW(progman, std::ptr::null_mut(), defview_cls.as_ptr(), std::ptr::null());
                if !direct.is_null() {
                    return progman;
                }
            }

            let mut host: HWND = std::ptr::null_mut();
            let host_ptr: *mut HWND = &mut host;
            EnumWindows(Some(enum_worker_proc), host_ptr as LPARAM);
            if !host.is_null() {
                return host;
            }
            progman
        }
    }

    unsafe extern "system" fn widget_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid_subclass: usize,
        _dw_ref_data: usize,
    ) -> LRESULT {
        if msg == WM_WINDOWPOSCHANGING && DESKTOP_PIN_ACTIVE.load(Ordering::Relaxed) && lparam != 0 {
            let wp = &mut *(lparam as *mut WINDOWPOS);
            wp.hwndInsertAfter = HWND_BOTTOM;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn apply_clean_transparent_frame(win: &WebviewWindow) {
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd = raw_hwnd.0 as HWND;
        unsafe {
            let corner_pref = DWMWCP_DONOTROUND_VAL;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                (&corner_pref as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            );

            let border_none = DWMWA_COLOR_NONE_VAL;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR as u32,
                (&border_none as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            );

            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style | (WS_EX_TOOLWINDOW as isize));
        }
    }

    pub fn apply_widget_mode_internal(win: &WebviewWindow, mode: &str) {
        apply_clean_transparent_frame(win);
        let Ok(raw_hwnd) = win.hwnd() else {
            return;
        };
        let hwnd = raw_hwnd.0 as HWND;

        if mode == "desktop" {
            let _ = win.set_always_on_top(false);
            let owner = find_desktop_owner_hwnd();
            unsafe {
                if !owner.is_null() {
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner as isize);
                }
                DESKTOP_PIN_ACTIVE.store(true, Ordering::Relaxed);
                if !SUBCLASS_INSTALLED.swap(true, Ordering::SeqCst) {
                    let _ = SetWindowSubclass(hwnd, Some(widget_subclass_proc), 1, 0);
                }
                let _ = SetWindowPos(
                    hwnd,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        } else {
            DESKTOP_PIN_ACTIVE.store(false, Ordering::Relaxed);
            unsafe {
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
            }
            let _ = win.set_always_on_top(true);
        }
    }
}

pub fn ensure_single_instance(focus_existing: bool) -> bool {
    #[cfg(target_os = "windows")]
    {
        win32_desktop::acquire_single_instance_or_focus(focus_existing)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = focus_existing;
        true
    }
}

pub fn init_widget_window(app: &AppHandle, state: &WidgetState) {
    if let Some(win) = app.get_webview_window("widget") {
        restore_widget_position(app, &win);
        let mode = state.current_mode();
        #[cfg(target_os = "windows")]
        win32_desktop::apply_widget_mode_internal(&win, &mode);
        #[cfg(not(target_os = "windows"))]
        {
            let _ = win.set_always_on_top(mode == "floating");
        }
    }
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.show().map_err(|e| e.to_string())?;
        win.unminimize().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn toggle_widget_window(
    app: AppHandle,
    state: State<'_, WidgetState>,
    visible: Option<bool>,
) -> Result<bool, String> {
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;

    let target = match visible {
        Some(v) => v,
        None => !win.is_visible().unwrap_or(false),
    };

    if target {
        restore_widget_position(&app, &win);
        win.show().map_err(|e| e.to_string())?;
        let mode = state.current_mode();
        #[cfg(target_os = "windows")]
        win32_desktop::apply_widget_mode_internal(&win, &mode);
        #[cfg(not(target_os = "windows"))]
        {
            let _ = win.set_always_on_top(mode == "floating");
        }
    } else {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(target)
}

#[tauri::command]
pub fn set_widget_mode(
    app: AppHandle,
    state: State<'_, WidgetState>,
    mode: String,
) -> Result<(), String> {
    let normalized = if mode == "floating" {
        "floating".to_string()
    } else {
        "desktop".to_string()
    };
    if let Ok(mut guard) = state.config.lock() {
        guard.mode = normalized.clone();
    }
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;

    #[cfg(target_os = "windows")]
    win32_desktop::apply_widget_mode_internal(&win, &normalized);
    #[cfg(not(target_os = "windows"))]
    {
        win.set_always_on_top(normalized == "floating")
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_widget_locked(state: State<'_, WidgetState>, locked: bool) -> Result<(), String> {
    if let Ok(mut guard) = state.config.lock() {
        guard.locked = locked;
    }
    Ok(())
}

#[tauri::command]
pub fn set_widget_always_on_top(
    app: AppHandle,
    state: State<'_, WidgetState>,
    always_on_top: bool,
) -> Result<(), String> {
    let mode = if always_on_top {
        "floating".to_string()
    } else {
        "desktop".to_string()
    };
    set_widget_mode(app, state, mode)
}

#[tauri::command]
pub fn get_autostart_enabled() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(key) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") else {
            return Ok(false);
        };
        let val: Result<String, _> = key.get_value("Keepframe");
        return Ok(val.is_ok());
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[tauri::command]
pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_WRITE};
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey_with_flags(
                r"Software\Microsoft\Windows\CurrentVersion\Run",
                KEY_WRITE,
            )
            .map_err(|e| format!("Không thể mở Windows Run registry: {e}"))?;

        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Không thể lấy đường dẫn exe: {e}"))?;
            let cmd = format!("\"{}\" --background", exe.to_string_lossy());
            key.set_value("Keepframe", &cmd)
                .map_err(|e| format!("Không thể lưu autostart: {e}"))?;
        } else {
            let _ = key.delete_value("Keepframe");
        }
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(())
    }
}
