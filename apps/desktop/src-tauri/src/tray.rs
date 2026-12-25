use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::windows;

fn apply_mode_from_tray(app: &AppHandle, mode: &str) {
    let state = app.state::<windows::WidgetState>();
    let normalized = state.set_mode(mode);
    if let Some(win) = app.get_webview_window("widget") {
        windows::apply_widget_state_for_window(
            &win,
            &normalized,
            state.is_locked(),
            state.is_edit_mode(),
        );
    }
    let _ = app.emit("locket:widget-mode-changed", normalized);
}

fn apply_corner_from_tray(app: &AppHandle, corner: &str) {
    if let Some(win) = app.get_webview_window("widget") {
        if !win.is_visible().unwrap_or(false) {
            let _ = win.show();
        }
        let _ = windows::apply_widget_corner(app, &win, corner);
        let state = app.state::<windows::WidgetState>();
        windows::apply_widget_state_for_window(
            &win,
            &state.current_mode(),
            state.is_locked(),
            state.is_edit_mode(),
        );
    }
}

fn apply_size_from_tray(app: &AppHandle, preset: &str) {
    if let Some(win) = app.get_webview_window("widget") {
        let state = app.state::<windows::WidgetState>();
        if let Ok(norm) = windows::apply_widget_size_for_window(app, &state, &win, preset) {
            let _ = app.emit("locket:widget-size-changed", norm);
        }
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_main = MenuItem::with_id(app, "open_main", "Mở Keepframe", true, None::<&str>)?;
    let toggle_widget = MenuItem::with_id(
        app,
        "toggle_widget",
        "Hiện / Ẩn Keepframe Widget",
        true,
        None::<&str>,
    )?;
    let toggle_edit_mode = MenuItem::with_id(
        app,
        "toggle_widget_edit_mode",
        "Chỉnh vị trí / Tương tác Widget",
        true,
        None::<&str>,
    )?;

    #[cfg(target_os = "macos")]
    let mode_wallpaper = MenuItem::with_id(
        app,
        "widget_mode_wallpaper",
        "Dưới icon Desktop (Sâu nhất)",
        true,
        None::<&str>,
    )?;
    let mode_desktop = MenuItem::with_id(
        app,
        "widget_mode_desktop",
        "Trên icon / Dưới cửa sổ",
        true,
        None::<&str>,
    )?;
    let mode_floating = MenuItem::with_id(
        app,
        "widget_mode_floating",
        "Luôn nổi trên cùng",
        true,
        None::<&str>,
    )?;
    #[cfg(target_os = "macos")]
    let layer_menu = Submenu::with_items(
        app,
        "Tầng ghim Widget",
        true,
        &[&mode_wallpaper, &mode_desktop, &mode_floating],
    )?;
    #[cfg(not(target_os = "macos"))]
    let layer_menu =
        Submenu::with_items(app, "Tầng ghim Widget", true, &[&mode_desktop, &mode_floating])?;

    let corner_tl = MenuItem::with_id(
        app,
        "widget_corner_tl",
        "Góc trên bên trái",
        true,
        None::<&str>,
    )?;
    let corner_tr = MenuItem::with_id(
        app,
        "widget_corner_tr",
        "Góc trên bên phải",
        true,
        None::<&str>,
    )?;
    let corner_center = MenuItem::with_id(
        app,
        "widget_corner_center",
        "Giữa màn hình",
        true,
        None::<&str>,
    )?;
    let corner_bl = MenuItem::with_id(
        app,
        "widget_corner_bl",
        "Góc dưới bên trái",
        true,
        None::<&str>,
    )?;
    let corner_br = MenuItem::with_id(
        app,
        "widget_corner_br",
        "Góc dưới bên phải",
        true,
        None::<&str>,
    )?;
    let corner_menu = Submenu::with_items(
        app,
        "Vị trí nhanh Widget",
        true,
        &[&corner_tl, &corner_tr, &corner_center, &corner_bl, &corner_br],
    )?;

    let size_sm = MenuItem::with_id(app, "widget_size_sm", "Nhỏ (280px)", true, None::<&str>)?;
    let size_md = MenuItem::with_id(app, "widget_size_md", "Vừa (356px)", true, None::<&str>)?;
    let size_lg = MenuItem::with_id(app, "widget_size_lg", "Lớn (432px)", true, None::<&str>)?;
    let size_menu =
        Submenu::with_items(app, "Kích thước Widget", true, &[&size_sm, &size_md, &size_lg])?;

    let toggle_lock = MenuItem::with_id(
        app,
        "toggle_widget_lock",
        "Khóa / Mở khóa vị trí Widget",
        true,
        None::<&str>,
    )?;
    let check_updates = MenuItem::with_id(
        app,
        "check_updates",
        "Kiểm tra cập nhật...",
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Thoát hoàn toàn", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_main,
            &sep1,
            &toggle_widget,
            &toggle_edit_mode,
            &layer_menu,
            &corner_menu,
            &size_menu,
            &toggle_lock,
            &sep2,
            &check_updates,
            &sep3,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("keepframe-tray")
        .menu(&menu)
        .tooltip("Keepframe — Đang chạy nền")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_main" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                    let _ = app.emit_to("main", "app:main-visibility", true);
                }
            }
            "toggle_widget" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let visible = win.is_visible().unwrap_or(false);
                    let state = app.state::<windows::WidgetState>();
                    if visible {
                        if state.is_edit_mode() {
                            state.set_edit_mode(false);
                            let _ = app.emit("locket:widget-edit-mode-changed", false);
                        }
                        let _ = win.hide();
                    } else {
                        windows::restore_widget_position(app, &win);
                        let _ = win.show();
                        windows::apply_widget_state_for_window(
                            &win,
                            &state.current_mode(),
                            state.is_locked(),
                            state.is_edit_mode(),
                        );
                    }
                }
            }
            "toggle_widget_edit_mode" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let state = app.state::<windows::WidgetState>();
                    let currently_editing = state.is_edit_mode();
                    if currently_editing {
                        windows::flush_widget_position(app, &win);
                    }
                    let next = state.toggle_edit_mode();
                    if next && !win.is_visible().unwrap_or(false) {
                        windows::restore_widget_position(app, &win);
                        let _ = win.show();
                    }
                    windows::apply_widget_state_for_window(
                        &win,
                        &state.current_mode(),
                        state.is_locked(),
                        next,
                    );
                    let _ = app.emit("locket:widget-edit-mode-changed", next);
                }
            }
            "widget_mode_wallpaper" => apply_mode_from_tray(app, "wallpaper"),
            "widget_mode_desktop" => apply_mode_from_tray(app, "desktop"),
            "widget_mode_floating" => apply_mode_from_tray(app, "floating"),
            "widget_corner_tl" => apply_corner_from_tray(app, "top-left"),
            "widget_corner_tr" => apply_corner_from_tray(app, "top-right"),
            "widget_corner_center" => apply_corner_from_tray(app, "center"),
            "widget_corner_bl" => apply_corner_from_tray(app, "bottom-left"),
            "widget_corner_br" => apply_corner_from_tray(app, "bottom-right"),
            "widget_size_sm" => apply_size_from_tray(app, "sm"),
            "widget_size_md" => apply_size_from_tray(app, "md"),
            "widget_size_lg" => apply_size_from_tray(app, "lg"),
            "toggle_widget_lock" => {
                let state = app.state::<windows::WidgetState>();
                let locked = state.toggle_locked();
                if let Some(win) = app.get_webview_window("widget") {
                    windows::apply_widget_state_for_window(
                        &win,
                        &state.current_mode(),
                        locked,
                        state.is_edit_mode(),
                    );
                }
                let _ = app.emit("locket:widget-lock-toggled", locked);
            }
            "check_updates" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                    let _ = app.emit_to("main", "app:main-visibility", true);
                }
                let _ = app.emit("app:check-updates", true);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // On Linux AppIndicator (Ubuntu GNOME), left-clicking the tray opens the menu directly;
            // on Windows/macOS, left-click restores the main Keepframe window immediately.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                    let _ = app.emit_to("main", "app:main-visibility", true);
                }
            }
        });

    #[cfg(target_os = "macos")]
    {
        if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!(
            "../icons/tray-template@2x.png"
        )) {
            builder = builder
                .icon(icon)
                .icon_as_template(true)
                .show_menu_on_left_click(true);
        } else if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone()).show_menu_on_left_click(true);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
    }

    builder.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn update_tray_account_tooltip(app: AppHandle, label: Option<String>) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("keepframe-tray") {
        let tip = match label.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(account) => format!("Keepframe — {account}"),
            None => "Keepframe — Đang chạy nền".to_string(),
        };
        let _ = tray.set_tooltip(Some(tip));
    }
    Ok(())
}
