use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Size, State,
    WebviewWindow,
};

#[derive(Clone, Serialize, Deserialize)]
pub struct WidgetPosition {
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub size_preset: Option<String>,
}

pub fn widget_dimensions_for_preset(preset: &str) -> (&'static str, f64, f64) {
    match preset {
        "sm" | "compact" => ("sm", 280.0, 304.0),
        "lg" | "large" => ("lg", 432.0, 464.0),
        _ => ("md", 356.0, 384.0),
    }
}

pub fn normalize_widget_mode(raw: &str) -> &'static str {
    match raw {
        "floating" => "floating",
        "wallpaper" => "wallpaper",
        _ => "desktop",
    }
}

pub fn normalize_widget_corner(raw: &str) -> &'static str {
    match raw {
        "top-left" => "top-left",
        "bottom-left" => "bottom-left",
        "bottom-right" => "bottom-right",
        "center" => "center",
        _ => "top-right",
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: String,
    pub display_server: String,
    pub desktop_environment: Option<String>,
    pub supports_desktop_pin: bool,
    pub supports_wallpaper_layer: bool,
    pub supports_widget_position: bool,
    pub is_app_image: bool,
}

pub struct WidgetRuntimeConfig {
    pub mode: String,
    pub locked: bool,
    pub edit_mode: bool,
    pub size_preset: String,
}

impl Default for WidgetRuntimeConfig {
    fn default() -> Self {
        Self {
            mode: "desktop".to_string(),
            locked: false,
            edit_mode: false,
            size_preset: "md".to_string(),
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

    pub fn is_edit_mode(&self) -> bool {
        self.config.lock().map(|g| g.edit_mode).unwrap_or(false)
    }

    pub fn current_mode(&self) -> String {
        self.config
            .lock()
            .map(|g| g.mode.clone())
            .unwrap_or_else(|_| "desktop".to_string())
    }

    #[allow(dead_code)]
    pub fn current_size_preset(&self) -> String {
        self.config
            .lock()
            .map(|g| g.size_preset.clone())
            .unwrap_or_else(|_| "md".to_string())
    }

    pub fn set_mode(&self, mode: &str) -> String {
        let normalized = effective_widget_mode_for_platform(mode).to_string();
        if let Ok(mut guard) = self.config.lock() {
            guard.mode = normalized.clone();
        }
        normalized
    }

    pub fn set_edit_mode(&self, enabled: bool) -> bool {
        if let Ok(mut guard) = self.config.lock() {
            guard.edit_mode = enabled;
            return guard.edit_mode;
        }
        false
    }

    pub fn toggle_edit_mode(&self) -> bool {
        if let Ok(mut guard) = self.config.lock() {
            guard.edit_mode = !guard.edit_mode;
            return guard.edit_mode;
        }
        false
    }

    pub fn toggle_locked(&self) -> bool {
        if let Ok(mut guard) = self.config.lock() {
            guard.locked = !guard.locked;
            return guard.locked;
        }
        false
    }
}

fn effective_widget_mode_for_platform(raw: &str) -> &'static str {
    let norm = normalize_widget_mode(raw);
    #[cfg(not(target_os = "macos"))]
    {
        if norm == "wallpaper" {
            return "desktop";
        }
    }
    norm
}

static LAST_POS_WRITE: Mutex<Option<(i32, i32, Instant)>> = Mutex::new(None);

/// Pure classifier for Linux display server capabilities (Wayland vs XWayland vs X11).
/// Compiled on all targets so unit tests validate every Ubuntu session matrix on CI.
#[allow(dead_code)]
fn classify_linux_platform_info(
    xdg_session_type: Option<&str>,
    wayland_display: Option<&str>,
    gdk_backend: Option<&str>,
    xdg_current_desktop: Option<&str>,
    is_app_image: bool,
) -> PlatformInfo {
    let session = xdg_session_type
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let has_wayland = wayland_display.map(|s| !s.trim().is_empty()).unwrap_or(false);
    let backend = gdk_backend
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let desktop = xdg_current_desktop
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let forced_x11 = backend
        .split(',')
        .next()
        .map(|first| first.trim() == "x11")
        .unwrap_or(false);

    let (display_server, supports_desktop_pin, supports_widget_position) = if forced_x11 {
        if session == "wayland" || has_wayland {
            ("xwayland".to_string(), true, true)
        } else {
            ("x11".to_string(), true, true)
        }
    } else if session == "wayland" || (has_wayland && session != "x11") {
        // Under native Wayland (default on Ubuntu 22.04/24.04+ GNOME Mutter),
        // client apps cannot set global screen coordinates or pin to the desktop layer.
        ("wayland".to_string(), false, false)
    } else {
        ("x11".to_string(), true, true)
    };

    PlatformInfo {
        os: "linux".to_string(),
        display_server,
        desktop_environment: desktop,
        supports_desktop_pin,
        supports_wallpaper_layer: false,
        supports_widget_position,
        is_app_image,
    }
}

/// Escapes an executable path per the FreeDesktop Desktop Entry `Exec` specification
/// and appends `--background`.
#[allow(dead_code)]
fn format_xdg_exec_line(exec_path: &str) -> String {
    let mut escaped = String::with_capacity(exec_path.len() + 8);
    for ch in exec_path.chars() {
        match ch {
            '\\' | '"' | '$' | '`' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            '%' => escaped.push_str("%%"),
            _ => escaped.push(ch),
        }
    }
    format!("\"{escaped}\" --background")
}

/// Generates a FreeDesktop XDG autostart `.desktop` entry for Ubuntu/Linux.
#[allow(dead_code)]
fn render_xdg_autostart_entry(exec_path: &str) -> String {
    let exec_line = format_xdg_exec_line(exec_path);
    format!(
        "[Desktop Entry]\n\
Type=Application\n\
Version=1.0\n\
Name=Keepframe\n\
GenericName=Locket Desktop Client\n\
Comment=Keepframe Desktop Client & Widget (background mode)\n\
Exec={exec_line}\n\
Icon=keepframe-desktop\n\
Terminal=false\n\
Categories=Network;InstantMessaging;\n\
StartupNotify=false\n\
X-GNOME-Autostart-enabled=true\n"
    )
}

#[allow(dead_code)]
fn is_xdg_autostart_active(content: &str) -> bool {
    let mut hidden = false;
    let mut gnome_enabled = true;
    let mut has_exec = false;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("Hidden=") {
            hidden = val.trim().eq_ignore_ascii_case("true");
        } else if let Some(val) = trimmed.strip_prefix("X-GNOME-Autostart-enabled=") {
            gnome_enabled = !val.trim().eq_ignore_ascii_case("false");
        } else if let Some(val) = trimmed.strip_prefix("Exec=") {
            has_exec = !val.trim().is_empty();
        }
    }
    has_exec && !hidden && gnome_enabled
}

fn clamp_widget_to_work_area(
    x: i32,
    y: i32,
    wa_x: i32,
    wa_y: i32,
    wa_w: i32,
    wa_h: i32,
    widget_w: i32,
    widget_h: i32,
) -> (i32, i32) {
    let max_x = wa_x + wa_w.saturating_sub(widget_w).max(0);
    let max_y = wa_y + wa_h.saturating_sub(widget_h).max(0);
    (x.clamp(wa_x, max_x), y.clamp(wa_y, max_y))
}

#[allow(clippy::too_many_arguments)]
fn compute_widget_corner_position(
    corner: &str,
    wa_x: i32,
    wa_y: i32,
    wa_w: i32,
    wa_h: i32,
    widget_w: i32,
    widget_h: i32,
    margin: i32,
) -> (i32, i32) {
    let (raw_x, raw_y) = match normalize_widget_corner(corner) {
        "top-left" => (wa_x + margin, wa_y + margin),
        "bottom-left" => (
            wa_x + margin,
            wa_y + wa_h.saturating_sub(widget_h + margin).max(0),
        ),
        "bottom-right" => (
            wa_x + wa_w.saturating_sub(widget_w + margin).max(0),
            wa_y + wa_h.saturating_sub(widget_h + margin).max(0),
        ),
        "center" => (
            wa_x + wa_w.saturating_sub(widget_w).max(0) / 2,
            wa_y + wa_h.saturating_sub(widget_h).max(0) / 2,
        ),
        _ => (
            wa_x + wa_w.saturating_sub(widget_w + margin).max(0),
            wa_y + margin,
        ),
    };
    clamp_widget_to_work_area(raw_x, raw_y, wa_x, wa_y, wa_w, wa_h, widget_w, widget_h)
}

#[allow(dead_code)]
fn compute_widget_default_corner(
    wa_x: i32,
    wa_y: i32,
    wa_w: i32,
    wa_h: i32,
    widget_w: i32,
    margin: i32,
) -> (i32, i32) {
    compute_widget_corner_position("top-right", wa_x, wa_y, wa_w, wa_h, widget_w, 0, margin)
}

#[allow(dead_code)]
fn xml_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

#[allow(dead_code)]
fn is_running_from_dmg_volume(exec_path: &str) -> bool {
    exec_path.starts_with("/Volumes/")
}

#[allow(dead_code)]
fn render_macos_launch_agent_plist(exec_path: &str) -> String {
    let escaped = xml_escape(exec_path);
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n\
<dict>\n\
  <key>Label</key>\n\
  <string>com.keepframe.desktop</string>\n\
  <key>ProgramArguments</key>\n\
  <array>\n\
    <string>{escaped}</string>\n\
    <string>--background</string>\n\
  </array>\n\
  <key>RunAtLoad</key>\n\
  <true/>\n\
  <key>KeepAlive</key>\n\
  <false/>\n\
  <key>ProcessType</key>\n\
  <string>Interactive</string>\n\
</dict>\n\
</plist>\n"
    )
}

#[allow(dead_code)]
fn is_macos_launch_agent_active(content: &str) -> bool {
    let has_bg = content.contains("<string>--background</string>");
    let has_run_at_load = content
        .find("<key>RunAtLoad</key>")
        .map(|idx| {
            let tail = content[idx + "<key>RunAtLoad</key>".len()..].trim_start();
            tail.starts_with("<true/>")
        })
        .unwrap_or(false);
    let disabled = content
        .find("<key>Disabled</key>")
        .map(|idx| {
            let tail = content[idx + "<key>Disabled</key>".len()..].trim_start();
            tail.starts_with("<true/>")
        })
        .unwrap_or(false);
    has_bg && has_run_at_load && !disabled
}

pub fn detect_platform_info() -> PlatformInfo {
    #[cfg(target_os = "windows")]
    {
        PlatformInfo {
            os: "windows".to_string(),
            display_server: "win32".to_string(),
            desktop_environment: Some("Windows".to_string()),
            supports_desktop_pin: true,
            supports_wallpaper_layer: false,
            supports_widget_position: true,
            is_app_image: false,
        }
    }
    #[cfg(target_os = "linux")]
    {
        let session = std::env::var("XDG_SESSION_TYPE").ok();
        let wayland = std::env::var("WAYLAND_DISPLAY").ok();
        let gdk_backend = std::env::var("GDK_BACKEND").ok();
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").ok();
        let is_app_image = std::env::var_os("APPIMAGE")
            .map(|v| !v.is_empty())
            .unwrap_or(false);
        classify_linux_platform_info(
            session.as_deref(),
            wayland.as_deref(),
            gdk_backend.as_deref(),
            desktop.as_deref(),
            is_app_image,
        )
    }
    #[cfg(target_os = "macos")]
    {
        PlatformInfo {
            os: "macos".to_string(),
            display_server: "cocoa".to_string(),
            desktop_environment: Some("macOS".to_string()),
            supports_desktop_pin: true,
            supports_wallpaper_layer: true,
            supports_widget_position: true,
            is_app_image: false,
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        PlatformInfo {
            os: std::env::consts::OS.to_string(),
            display_server: "unknown".to_string(),
            desktop_environment: None,
            supports_desktop_pin: false,
            supports_wallpaper_layer: false,
            supports_widget_position: false,
            is_app_image: false,
        }
    }
}

fn widget_pos_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed resolving app_data_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating app_data_dir: {e}"))?;
    Ok(dir.join("widget-pos.json"))
}

fn write_widget_pos_record(app: &AppHandle, x: i32, y: i32, size_preset: Option<String>) {
    if let Ok(path) = widget_pos_path(app) {
        let resolved_preset = size_preset.or_else(|| {
            std::fs::read_to_string(&path)
                .ok()
                .and_then(|r| serde_json::from_str::<WidgetPosition>(&r).ok())
                .and_then(|p| p.size_preset)
        });
        if let Ok(json) = serde_json::to_string(&WidgetPosition {
            x,
            y,
            size_preset: resolved_preset,
        }) {
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

pub fn save_widget_position(app: &AppHandle, x: i32, y: i32) {
    if !detect_platform_info().supports_widget_position {
        return;
    }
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
    write_widget_pos_record(app, x, y, None);
}

pub fn flush_widget_position(app: &AppHandle, win: &WebviewWindow) {
    if !detect_platform_info().supports_widget_position {
        return;
    }
    if let Ok(pos) = win.outer_position() {
        if pos.x <= -10000 || pos.y <= -10000 {
            return;
        }
        if let Ok(mut guard) = LAST_POS_WRITE.lock() {
            *guard = Some((pos.x, pos.y, Instant::now()));
        }
        write_widget_pos_record(app, pos.x, pos.y, None);
    }
}

fn resolve_target_monitor(win: &WebviewWindow) -> Option<tauri::Monitor> {
    win.current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
}

fn place_widget_default_corner(win: &WebviewWindow) {
    if let Some(target) = resolve_target_monitor(win) {
        let scale = target.scale_factor();
        let wa = target.work_area();
        let margin = (20.0 * scale).round() as i32;
        let (widget_w, widget_h) = win
            .outer_size()
            .ok()
            .map(|s| (s.width as i32, s.height as i32))
            .filter(|&(w, h)| w > 0 && h > 0)
            .unwrap_or_else(|| ((356.0 * scale).round() as i32, (384.0 * scale).round() as i32));
        let (fallback_x, fallback_y) = compute_widget_corner_position(
            "top-right",
            wa.position.x,
            wa.position.y,
            wa.size.width as i32,
            wa.size.height as i32,
            widget_w,
            widget_h,
            margin,
        );
        let _ = win.set_position(Position::Physical(PhysicalPosition {
            x: fallback_x,
            y: fallback_y,
        }));
    }
}

pub fn apply_widget_corner(app: &AppHandle, win: &WebviewWindow, corner: &str) -> Result<(), String> {
    if !detect_platform_info().supports_widget_position {
        return Err("Nền tảng hiện tại không cho phép ứng dụng đặt tọa độ Widget trực tiếp.".to_string());
    }
    let target = resolve_target_monitor(win)
        .ok_or_else(|| "Không xác định được màn hình hiển thị.".to_string())?;
    let scale = target.scale_factor();
    let wa = target.work_area();
    let margin = (20.0 * scale).round() as i32;
    let (widget_w, widget_h) = win
        .outer_size()
        .ok()
        .map(|s| (s.width as i32, s.height as i32))
        .filter(|&(w, h)| w > 0 && h > 0)
        .unwrap_or_else(|| ((356.0 * scale).round() as i32, (384.0 * scale).round() as i32));
    let (x, y) = compute_widget_corner_position(
        corner,
        wa.position.x,
        wa.position.y,
        wa.size.width as i32,
        wa.size.height as i32,
        widget_w,
        widget_h,
        margin,
    );
    win.set_position(Position::Physical(PhysicalPosition { x, y }))
        .map_err(|e| format!("Không thể di chuyển Widget: {e}"))?;
    if let Ok(mut guard) = LAST_POS_WRITE.lock() {
        *guard = Some((x, y, Instant::now()));
    }
    write_widget_pos_record(app, x, y, None);
    Ok(())
}

pub fn restore_widget_position(app: &AppHandle, win: &WebviewWindow) {
    if !detect_platform_info().supports_widget_position {
        return;
    }
    let Ok(path) = widget_pos_path(app) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        place_widget_default_corner(win);
        return;
    };
    let Ok(pos) = serde_json::from_str::<WidgetPosition>(&raw) else {
        place_widget_default_corner(win);
        return;
    };

    if let Ok(monitors) = win.available_monitors() {
        let mut inside_any = false;
        for m in &monitors {
            let mpos = m.position();
            let msize = m.size();
            let right = mpos.x + (msize.width as i32);
            let bottom = mpos.y + (msize.height as i32);
            if pos.x >= mpos.x - 100
                && pos.x <= right - 60
                && pos.y >= mpos.y - 40
                && pos.y <= bottom - 60
            {
                inside_any = true;
                break;
            }
        }
        if !inside_any {
            place_widget_default_corner(win);
            return;
        }
    }

    let _ = win.set_position(Position::Physical(PhysicalPosition { x: pos.x, y: pos.y }));
}

#[cfg(target_os = "windows")]
mod win32_desktop {
    use super::*;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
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

    static DESKTOP_PIN_ACTIVE: AtomicBool = AtomicBool::new(true);
    static SUBCLASS_INSTALLED: AtomicBool = AtomicBool::new(false);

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
        let child = FindWindowExW(
            hwnd,
            std::ptr::null_mut(),
            defview_cls.as_ptr(),
            std::ptr::null(),
        );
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
                let direct = FindWindowExW(
                    progman,
                    std::ptr::null_mut(),
                    defview_cls.as_ptr(),
                    std::ptr::null(),
                );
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
        if msg == WM_WINDOWPOSCHANGING && DESKTOP_PIN_ACTIVE.load(Ordering::Relaxed) && lparam != 0
        {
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

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod unix_single_instance {
    use super::*;
    use std::io::{Read, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};

    static INSTANCE_LISTENER: Mutex<Option<UnixListener>> = Mutex::new(None);

    fn single_instance_socket_path() -> PathBuf {
        #[cfg(target_os = "macos")]
        let base_dir = std::env::var("HOME")
            .ok()
            .map(|h| h.trim().to_string())
            .filter(|h| !h.is_empty())
            .map(|h| {
                PathBuf::from(h)
                    .join("Library")
                    .join("Application Support")
                    .join("com.keepframe.desktop")
            })
            .unwrap_or_else(fallback_runtime_dir);

        #[cfg(target_os = "linux")]
        let base_dir = if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
            let trimmed = runtime_dir.trim();
            if !trimmed.is_empty() {
                PathBuf::from(trimmed).join("com.keepframe.desktop")
            } else {
                fallback_runtime_dir()
            }
        } else {
            fallback_runtime_dir()
        };

        let _ = std::fs::create_dir_all(&base_dir);
        let _ = std::fs::set_permissions(&base_dir, std::fs::Permissions::from_mode(0o700));
        base_dir.join("instance.sock")
    }

    fn fallback_runtime_dir() -> PathBuf {
        let user: String = std::env::var("USER")
            .or_else(|_| std::env::var("LOGNAME"))
            .unwrap_or_else(|_| "user".to_string())
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        let safe_user = if user.is_empty() { "user" } else { &user };
        std::env::temp_dir().join(format!("com.keepframe.desktop-{safe_user}"))
    }

    fn notify_running_instance(sock_path: &PathBuf, focus_existing: bool) -> bool {
        let Ok(mut stream) = UnixStream::connect(sock_path) else {
            return false;
        };
        let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
        let cmd = if focus_existing {
            b"FOCUS\n".as_slice()
        } else {
            b"PING\n".as_slice()
        };
        let _ = stream.write_all(cmd);
        let _ = stream.flush();
        true
    }

    /// Per-user Unix domain socket lock (mode 0700/0600) ensuring only one Keepframe
    /// process runs per desktop session on Ubuntu/Linux and macOS.
    pub fn acquire_single_instance_or_focus(focus_existing: bool) -> bool {
        let sock_path = single_instance_socket_path();

        if notify_running_instance(&sock_path, focus_existing) {
            return false;
        }

        if sock_path.exists() {
            let _ = std::fs::remove_file(&sock_path);
        }

        match UnixListener::bind(&sock_path) {
            Ok(listener) => {
                let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));
                if let Ok(mut guard) = INSTANCE_LISTENER.lock() {
                    *guard = Some(listener);
                }
                true
            }
            Err(err) if err.kind() == std::io::ErrorKind::AddrInUse => {
                let _ = notify_running_instance(&sock_path, focus_existing);
                false
            }
            Err(_) => true,
        }
    }

    pub fn start_single_instance_listener(app: AppHandle) {
        let listener = INSTANCE_LISTENER.lock().ok().and_then(|mut g| g.take());
        let Some(listener) = listener else {
            return;
        };
        std::thread::spawn(move || {
            for incoming in listener.incoming() {
                let Ok(mut stream) = incoming else {
                    continue;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                let mut buf = [0u8; 32];
                if let Ok(n) = stream.read(&mut buf) {
                    let msg = String::from_utf8_lossy(&buf[..n]);
                    if msg.trim() == "FOCUS" {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                            let _ = app.emit_to("main", "app:main-visibility", true);
                        }
                    }
                }
            }
        });
    }
}

#[cfg(target_os = "linux")]
mod linux_desktop {
    use super::*;

    pub fn apply_widget_mode_internal(win: &WebviewWindow, mode: &str) {
        let _ = win.set_decorations(false);
        let _ = win.set_skip_taskbar(true);
        let _ = win.set_visible_on_all_workspaces(true);

        if mode == "floating" {
            let _ = win.set_always_on_bottom(false);
            let _ = win.set_always_on_top(true);
        } else {
            // Under X11 / XWayland / KDE / XFCE, Tauri dispatches `gtk_window_set_keep_below(true)`
            // and `gtk_window_stick()` cleanly on the GTK main thread.
            let _ = win.set_always_on_top(false);
            let _ = win.set_always_on_bottom(true);
        }
    }

    fn xdg_autostart_path() -> Result<PathBuf, String> {
        let config_dir = if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            let trimmed = xdg.trim();
            if !trimmed.is_empty() {
                PathBuf::from(trimmed)
            } else {
                home_config_dir()?
            }
        } else {
            home_config_dir()?
        };
        Ok(config_dir.join("autostart").join("keepframe.desktop"))
    }

    fn home_config_dir() -> Result<PathBuf, String> {
        let home = std::env::var("HOME")
            .map_err(|_| "Không tìm thấy biến môi trường HOME trên hệ thống Linux.".to_string())?;
        Ok(PathBuf::from(home).join(".config"))
    }

    fn resolve_linux_exec_path() -> Result<String, String> {
        // Inside an AppImage, `current_exe()` points to a temporary `/tmp/.mount_...` path
        // that disappears after reboot. Always prefer the persistent `$APPIMAGE` path.
        if let Ok(appimage) = std::env::var("APPIMAGE") {
            let trimmed = appimage.trim();
            if !trimmed.is_empty() {
                return Ok(trimmed.to_string());
            }
        }
        let exe = std::env::current_exe()
            .map_err(|e| format!("Không thể xác định đường dẫn ứng dụng: {e}"))?;
        Ok(exe.to_string_lossy().to_string())
    }

    pub fn get_autostart_enabled() -> Result<bool, String> {
        let path = xdg_autostart_path()?;
        if !path.exists() {
            return Ok(false);
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return Ok(false);
        };
        Ok(is_xdg_autostart_active(&raw))
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
        let path = xdg_autostart_path()?;
        if enabled {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Không thể tạo thư mục ~/.config/autostart: {e}"))?;
            }
            let exec_path = resolve_linux_exec_path()?;
            let entry = render_xdg_autostart_entry(&exec_path);
            let tmp = path.with_extension("desktop.tmp");
            std::fs::write(&tmp, entry)
                .map_err(|e| format!("Không thể ghi file autostart .desktop: {e}"))?;
            std::fs::rename(&tmp, &path)
                .map_err(|e| format!("Không thể lưu file autostart .desktop: {e}"))?;
        } else if path.exists() {
            std::fs::remove_file(&path)
                .map_err(|e| format!("Không thể xóa file autostart .desktop: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod macos_desktop {
    use super::*;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::CString;
    use std::os::unix::fs::PermissionsExt;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGWindowLevelForKey(key: i32) -> i32;
    }

    // CoreGraphics CGWindowLevel.h: kCGDesktopIconWindowLevelKey = 18.
    // Querying dynamically preserves compatibility across macOS 13–26+.
    const K_CG_DESKTOP_ICON_WINDOW_LEVEL_KEY: i32 = 18;
    const NS_NORMAL_WINDOW_LEVEL: isize = 0;
    const NS_FLOATING_WINDOW_LEVEL: isize = 3;
    const NS_COLLECTION_CAN_JOIN_ALL_SPACES: usize = 1 << 0;
    const NS_COLLECTION_STATIONARY: usize = 1 << 4;
    const NS_COLLECTION_IGNORES_CYCLE: usize = 1 << 6;
    const NS_COLLECTION_FULL_SCREEN_AUXILIARY: usize = 1 << 8;

    pub fn apply_dark_appearance(app: &AppHandle) {
        let _ = app.run_on_main_thread(move || {
            autoreleasepool(|_| unsafe {
                let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
                if ns_app.is_null() {
                    return;
                }
                let Ok(name_c) = CString::new("NSAppearanceNameDarkAqua") else {
                    return;
                };
                let ns_name: *mut AnyObject =
                    msg_send![class!(NSString), stringWithUTF8String: name_c.as_ptr()];
                if ns_name.is_null() {
                    return;
                }
                let appearance: *mut AnyObject =
                    msg_send![class!(NSAppearance), appearanceNamed: ns_name];
                if !appearance.is_null() {
                    let _: () = msg_send![ns_app, setAppearance: appearance];
                }
            });
        });
    }

    pub fn apply_widget_state_internal(
        win: &WebviewWindow,
        mode: &str,
        locked: bool,
        edit_mode: bool,
    ) {
        let effective_floating = edit_mode || mode == "floating";
        let effective_wallpaper = !edit_mode && mode == "wallpaper";
        let win_clone = win.clone();
        let _ = win.app_handle().run_on_main_thread(move || {
            let _ = win_clone.set_decorations(false);
            let _ = win_clone.set_always_on_top(effective_floating);

            let Ok(raw_ns_win) = win_clone.ns_window() else {
                return;
            };
            let ns_win = raw_ns_win as *mut AnyObject;
            if ns_win.is_null() {
                return;
            }

            let level: isize = if effective_floating {
                NS_FLOATING_WINDOW_LEVEL
            } else if effective_wallpaper {
                // Strictly below Finder desktop icons & folders (kCGDesktopIconWindowLevel - 1).
                let icon_level = unsafe { CGWindowLevelForKey(K_CG_DESKTOP_ICON_WINDOW_LEVEL_KEY) };
                (icon_level.saturating_sub(1)) as isize
            } else {
                // kCGNormalWindowLevel - 1 keeps the widget behind normal app windows while
                // preserving full hover/video/react/reply/drag interaction directly on Desktop.
                NS_NORMAL_WINDOW_LEVEL - 1
            };

            let behavior: usize = if effective_floating {
                NS_COLLECTION_CAN_JOIN_ALL_SPACES
                    | NS_COLLECTION_FULL_SCREEN_AUXILIARY
                    | NS_COLLECTION_IGNORES_CYCLE
            } else {
                // Stationary prevents Show Desktop (F11) & wallpaper click from hiding the widget.
                NS_COLLECTION_CAN_JOIN_ALL_SPACES
                    | NS_COLLECTION_STATIONARY
                    | NS_COLLECTION_IGNORES_CYCLE
            };

            let ignores_mouse = effective_wallpaper;
            let movable = edit_mode || (!locked && !effective_wallpaper);

            autoreleasepool(|_| unsafe {
                let _: () = msg_send![ns_win, setOpaque: false];
                let _: () = msg_send![ns_win, setHasShadow: false];
                let _: () = msg_send![ns_win, setHidesOnDeactivate: false];
                let _: () = msg_send![ns_win, setIgnoresMouseEvents: ignores_mouse];
                let _: () = msg_send![ns_win, setAcceptsMouseMovedEvents: !ignores_mouse];
                let _: () = msg_send![ns_win, setMovable: movable];
                let clear: *mut AnyObject = msg_send![class!(NSColor), clearColor];
                if !clear.is_null() {
                    let _: () = msg_send![ns_win, setBackgroundColor: clear];
                }
                let _: () = msg_send![ns_win, setLevel: level];
                let _: () = msg_send![ns_win, setCollectionBehavior: behavior];
                if edit_mode {
                    let _: () = msg_send![ns_win, orderFrontRegardless];
                }
            });
        });
    }

    fn launch_agent_path() -> Result<PathBuf, String> {
        let home = std::env::var("HOME")
            .map_err(|_| "Không tìm thấy biến môi trường HOME trên macOS.".to_string())?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join("com.keepframe.desktop.plist"))
    }

    fn launchctl_domain() -> String {
        let uid = unsafe { libc::geteuid() };
        format!("gui/{uid}")
    }

    pub fn get_autostart_enabled() -> Result<bool, String> {
        let path = launch_agent_path()?;
        if !path.exists() {
            return Ok(false);
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return Ok(false);
        };
        Ok(is_macos_launch_agent_active(&raw))
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
        let path = launch_agent_path()?;
        let domain = launchctl_domain();
        let path_str = path.to_string_lossy().to_string();

        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Không thể xác định đường dẫn ứng dụng: {e}"))?;
            let exec_str = exe.to_string_lossy().to_string();
            if is_running_from_dmg_volume(&exec_str) {
                return Err(
                    "Vui lòng kéo Keepframe.app vào thư mục Applications trước khi bật tự khởi động cùng macOS."
                        .to_string(),
                );
            }
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Không thể tạo ~/Library/LaunchAgents: {e}"))?;
            }
            let plist = render_macos_launch_agent_plist(&exec_str);
            let tmp = path.with_extension("plist.tmp");
            std::fs::write(&tmp, plist)
                .map_err(|e| format!("Không thể ghi file LaunchAgent plist: {e}"))?;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o644));
            std::fs::rename(&tmp, &path)
                .map_err(|e| format!("Không thể lưu file LaunchAgent plist: {e}"))?;
            let _ = std::process::Command::new("launchctl")
                .args(["bootout", &domain, &path_str])
                .output();
            let _ = std::process::Command::new("launchctl")
                .args(["bootstrap", &domain, &path_str])
                .output();
        } else {
            let _ = std::process::Command::new("launchctl")
                .args(["bootout", &domain, &path_str])
                .output();
            if path.exists() {
                std::fs::remove_file(&path)
                    .map_err(|e| format!("Không thể xóa file LaunchAgent plist: {e}"))?;
            }
        }
        Ok(())
    }
}

pub fn ensure_single_instance(focus_existing: bool) -> bool {
    #[cfg(target_os = "windows")]
    {
        win32_desktop::acquire_single_instance_or_focus(focus_existing)
    }
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        unix_single_instance::acquire_single_instance_or_focus(focus_existing)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = focus_existing;
        true
    }
}

pub fn start_single_instance_listener(app: AppHandle) {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        unix_single_instance::start_single_instance_listener(app);
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = app;
    }
}

#[cfg(target_os = "macos")]
pub fn apply_macos_dark_appearance(app: &AppHandle) {
    macos_desktop::apply_dark_appearance(app);
}

pub fn apply_widget_state_for_window(
    win: &WebviewWindow,
    mode: &str,
    locked: bool,
    edit_mode: bool,
) {
    let effective_mode = if edit_mode {
        "floating"
    } else {
        effective_widget_mode_for_platform(mode)
    };
    #[cfg(target_os = "windows")]
    {
        let _ = locked;
        win32_desktop::apply_widget_mode_internal(win, effective_mode);
    }
    #[cfg(target_os = "linux")]
    {
        let _ = locked;
        linux_desktop::apply_widget_mode_internal(win, effective_mode);
    }
    #[cfg(target_os = "macos")]
    {
        macos_desktop::apply_widget_state_internal(win, mode, locked, edit_mode);
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = locked;
        let _ = win.set_always_on_top(effective_mode == "floating");
    }
}

pub fn apply_widget_size_for_window(
    app: &AppHandle,
    state: &WidgetState,
    win: &WebviewWindow,
    preset: &str,
) -> Result<String, String> {
    let (norm, width, height) = widget_dimensions_for_preset(preset);
    if let Ok(mut guard) = state.config.lock() {
        guard.size_preset = norm.to_string();
    }
    win.set_size(Size::Logical(LogicalSize { width, height }))
        .map_err(|e| format!("Không thể thay đổi kích thước Widget: {e}"))?;

    if detect_platform_info().supports_widget_position {
        let pos_opt = win.outer_position().ok().filter(|p| p.x > -10000 && p.y > -10000);
        if let Some(pos) = pos_opt {
            let (mut target_x, mut target_y) = (pos.x, pos.y);
            if let Some(monitor) = resolve_target_monitor(win) {
                let scale = monitor.scale_factor();
                let wa = monitor.work_area();
                let phys_w = (width * scale).round() as i32;
                let phys_h = (height * scale).round() as i32;
                let clamped = clamp_widget_to_work_area(
                    target_x,
                    target_y,
                    wa.position.x,
                    wa.position.y,
                    wa.size.width as i32,
                    wa.size.height as i32,
                    phys_w,
                    phys_h,
                );
                target_x = clamped.0;
                target_y = clamped.1;
                if target_x != pos.x || target_y != pos.y {
                    let _ = win.set_position(Position::Physical(PhysicalPosition {
                        x: target_x,
                        y: target_y,
                    }));
                }
            }
            if let Ok(mut guard) = LAST_POS_WRITE.lock() {
                *guard = Some((target_x, target_y, Instant::now()));
            }
            write_widget_pos_record(app, target_x, target_y, Some(norm.to_string()));
        } else {
            write_widget_pos_record(app, 0, 0, Some(norm.to_string()));
        }
    } else {
        write_widget_pos_record(app, 0, 0, Some(norm.to_string()));
    }

    apply_widget_state_for_window(win, &state.current_mode(), state.is_locked(), state.is_edit_mode());
    Ok(norm.to_string())
}

pub fn init_widget_window(app: &AppHandle, state: &WidgetState) {
    if let Some(win) = app.get_webview_window("widget") {
        if let Ok(path) = widget_pos_path(app) {
            if let Ok(raw) = std::fs::read_to_string(&path) {
                if let Ok(saved) = serde_json::from_str::<WidgetPosition>(&raw) {
                    if let Some(preset) = saved.size_preset {
                        let (norm, w, h) = widget_dimensions_for_preset(&preset);
                        if let Ok(mut guard) = state.config.lock() {
                            guard.size_preset = norm.to_string();
                        }
                        let _ = win.set_size(Size::Logical(LogicalSize {
                            width: w,
                            height: h,
                        }));
                    }
                }
            }
        }
        restore_widget_position(app, &win);
        apply_widget_state_for_window(&win, &state.current_mode(), state.is_locked(), state.is_edit_mode());
    }
}

#[tauri::command]
pub fn get_platform_info() -> PlatformInfo {
    detect_platform_info()
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.show().map_err(|e| e.to_string())?;
        win.unminimize().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
        let _ = app.emit_to("main", "app:main-visibility", true);
    }
    Ok(())
}

#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.hide().map_err(|e| e.to_string())?;
        let _ = app.emit_to("main", "app:main-visibility", false);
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
        apply_widget_state_for_window(
            &win,
            &state.current_mode(),
            state.is_locked(),
            state.is_edit_mode(),
        );
    } else {
        if state.is_edit_mode() {
            state.set_edit_mode(false);
            let _ = app.emit("locket:widget-edit-mode-changed", false);
        }
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(target)
}

#[tauri::command]
pub fn set_widget_mode(
    app: AppHandle,
    state: State<'_, WidgetState>,
    mode: String,
) -> Result<String, String> {
    let normalized = state.set_mode(&mode);
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;

    apply_widget_state_for_window(&win, &normalized, state.is_locked(), state.is_edit_mode());
    Ok(normalized)
}

#[tauri::command]
pub fn get_widget_edit_mode(state: State<'_, WidgetState>) -> bool {
    state.is_edit_mode()
}

#[tauri::command]
pub fn set_widget_edit_mode(
    app: AppHandle,
    state: State<'_, WidgetState>,
    enabled: bool,
) -> Result<bool, String> {
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;

    if !enabled {
        flush_widget_position(&app, &win);
    }
    let next = state.set_edit_mode(enabled);
    if next && !win.is_visible().unwrap_or(false) {
        restore_widget_position(&app, &win);
        win.show().map_err(|e| e.to_string())?;
    }
    apply_widget_state_for_window(&win, &state.current_mode(), state.is_locked(), next);
    let _ = app.emit("locket:widget-edit-mode-changed", next);
    Ok(next)
}

#[tauri::command]
pub fn set_widget_corner(
    app: AppHandle,
    state: State<'_, WidgetState>,
    corner: String,
) -> Result<String, String> {
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;
    let normalized = normalize_widget_corner(&corner).to_string();
    if !win.is_visible().unwrap_or(false) {
        win.show().map_err(|e| e.to_string())?;
    }
    apply_widget_corner(&app, &win, &normalized)?;
    apply_widget_state_for_window(
        &win,
        &state.current_mode(),
        state.is_locked(),
        state.is_edit_mode(),
    );
    Ok(normalized)
}

#[tauri::command]
pub fn set_widget_locked(
    app: AppHandle,
    state: State<'_, WidgetState>,
    locked: bool,
) -> Result<(), String> {
    if let Ok(mut guard) = state.config.lock() {
        guard.locked = locked;
    }
    if let Some(win) = app.get_webview_window("widget") {
        apply_widget_state_for_window(&win, &state.current_mode(), locked, state.is_edit_mode());
    }
    Ok(())
}

#[tauri::command]
pub fn set_widget_size(
    app: AppHandle,
    state: State<'_, WidgetState>,
    preset: String,
) -> Result<String, String> {
    let win = app
        .get_webview_window("widget")
        .ok_or_else(|| "Widget window is not registered".to_string())?;
    apply_widget_size_for_window(&app, &state, &win, &preset)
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
    let _ = set_widget_mode(app, state, mode)?;
    Ok(())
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
    #[cfg(target_os = "linux")]
    {
        linux_desktop::get_autostart_enabled()
    }
    #[cfg(target_os = "macos")]
    {
        macos_desktop::get_autostart_enabled()
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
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
    #[cfg(target_os = "linux")]
    {
        linux_desktop::set_autostart_enabled(enabled)
    }
    #[cfg(target_os = "macos")]
    {
        macos_desktop::set_autostart_enabled(enabled)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = enabled;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_ubuntu_gnome_wayland_as_restricted_widget_session() {
        let info = classify_linux_platform_info(
            Some("wayland"),
            Some("wayland-0"),
            None,
            Some("ubuntu:GNOME"),
            false,
        );
        assert_eq!(info.os, "linux");
        assert_eq!(info.display_server, "wayland");
        assert_eq!(info.desktop_environment.as_deref(), Some("ubuntu:GNOME"));
        assert!(!info.supports_desktop_pin);
        assert!(!info.supports_widget_position);
        assert!(!info.is_app_image);
    }

    #[test]
    fn classifies_ubuntu_x11_and_xwayland_as_full_widget_sessions() {
        let x11 = classify_linux_platform_info(Some("x11"), None, None, Some("XFCE"), false);
        assert_eq!(x11.display_server, "x11");
        assert!(x11.supports_desktop_pin);
        assert!(x11.supports_widget_position);

        let xwayland = classify_linux_platform_info(
            Some("wayland"),
            Some("wayland-0"),
            Some("x11"),
            Some("ubuntu:GNOME"),
            true,
        );
        assert_eq!(xwayland.display_server, "xwayland");
        assert!(xwayland.supports_desktop_pin);
        assert!(xwayland.supports_widget_position);
        assert!(xwayland.is_app_image);
    }

    #[test]
    fn renders_and_validates_xdg_autostart_desktop_entry() {
        let entry = render_xdg_autostart_entry("/home/alice/Apps/Keepframe 1.0%20.AppImage");
        assert!(entry.contains("[Desktop Entry]"));
        assert!(entry.contains("Exec=\"/home/alice/Apps/Keepframe 1.0%%20.AppImage\" --background"));
        assert!(entry.contains("X-GNOME-Autostart-enabled=true"));
        assert!(is_xdg_autostart_active(&entry));

        let disabled = format!("{entry}Hidden=true\n");
        assert!(!is_xdg_autostart_active(&disabled));
    }

    #[test]
    fn maps_widget_size_presets_with_safe_fallback() {
        assert_eq!(widget_dimensions_for_preset("sm"), ("sm", 280.0, 304.0));
        assert_eq!(widget_dimensions_for_preset("md"), ("md", 356.0, 384.0));
        assert_eq!(widget_dimensions_for_preset("lg"), ("lg", 432.0, 464.0));
        assert_eq!(widget_dimensions_for_preset("unknown"), ("md", 356.0, 384.0));
    }

    #[test]
    fn computes_retina_work_area_widget_corner_safely() {
        // Simulated 2x Retina MacBook Pro work_area (menu bar 76px physical already excluded)
        let (x, y) = compute_widget_default_corner(0, 76, 3024, 1800, 712, 40);
        assert_eq!(x, 3024 - 712 - 40);
        assert_eq!(y, 76 + 40);

        assert_eq!(
            compute_widget_corner_position("top-left", 0, 76, 3024, 1800, 712, 768, 40),
            (40, 116)
        );
        assert_eq!(
            compute_widget_corner_position("bottom-left", 0, 76, 3024, 1800, 712, 768, 40),
            (40, 76 + 1800 - 768 - 40)
        );
        assert_eq!(
            compute_widget_corner_position("bottom-right", 0, 76, 3024, 1800, 712, 768, 40),
            (3024 - 712 - 40, 76 + 1800 - 768 - 40)
        );
        assert_eq!(
            compute_widget_corner_position("center", 0, 76, 3024, 1800, 712, 768, 40),
            ((3024 - 712) / 2, 76 + (1800 - 768) / 2)
        );
    }

    #[test]
    fn clamps_resized_widget_inside_work_area_and_normalizes_modes() {
        assert_eq!(
            clamp_widget_to_work_area(2900, 1700, 0, 76, 3024, 1800, 864, 928),
            (3024 - 864, 76 + 1800 - 928)
        );
        assert_eq!(
            clamp_widget_to_work_area(-50, 10, 0, 76, 3024, 1800, 712, 768),
            (0, 76)
        );
        assert_eq!(normalize_widget_mode("wallpaper"), "wallpaper");
        assert_eq!(normalize_widget_mode("floating"), "floating");
        assert_eq!(normalize_widget_mode("desktop"), "desktop");
        assert_eq!(normalize_widget_mode("unknown"), "desktop");
        assert_eq!(normalize_widget_corner("bottom-left"), "bottom-left");
        assert_eq!(normalize_widget_corner("invalid"), "top-right");
    }

    #[test]
    fn renders_and_validates_macos_launch_agent_plist() {
        let plist = render_macos_launch_agent_plist(
            "/Applications/Keepframe & Friends.app/Contents/MacOS/Keepframe",
        );
        assert!(plist.contains("com.keepframe.desktop"));
        assert!(plist.contains("Keepframe &amp; Friends.app"));
        assert!(plist.contains("<string>--background</string>"));
        assert!(is_macos_launch_agent_active(&plist));
        let disabled = plist.replace("</dict>", "  <key>Disabled</key>\n  <true/>\n</dict>");
        assert!(!is_macos_launch_agent_active(&disabled));
        assert!(is_running_from_dmg_volume("/Volumes/Keepframe/Keepframe.app/Contents/MacOS/Keepframe"));
        assert!(!is_running_from_dmg_volume("/Applications/Keepframe.app/Contents/MacOS/Keepframe"));
    }
}
