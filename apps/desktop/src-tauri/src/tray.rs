use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::windows;

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_main = MenuItem::with_id(app, "open_main", "Mở Keepframe", true, None::<&str>)?;
    let toggle_widget =
        MenuItem::with_id(app, "toggle_widget", "Hiện / Ẩn Keepframe Widget", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Thoát hoàn toàn", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&open_main, &toggle_widget, &sep, &quit])?;

    let mut builder = TrayIconBuilder::with_id("keepframe-tray")
        .menu(&menu)
        .tooltip("Keepframe — Đang chạy nền")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_main" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "toggle_widget" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let visible = win.is_visible().unwrap_or(false);
                    if visible {
                        let _ = win.hide();
                    } else {
                        windows::restore_widget_position(app, &win);
                        let _ = win.show();
                        let state = app.state::<windows::WidgetState>();
                        windows::apply_widget_mode_for_window(&win, &state.current_mode());
                    }
                }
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
                }
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}
