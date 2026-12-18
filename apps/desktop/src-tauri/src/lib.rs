mod http;
mod media;
mod storage;
mod tray;
mod windows;
mod ws;

use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let background_launch = std::env::args().any(|a| a == "--background");
    if !windows::ensure_single_instance(!background_launch) {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(http::HttpState::default())
        .manage(ws::WsManager::default())
        .manage(windows::WidgetState::default())
        .setup(|app| {
            windows::start_single_instance_listener(app.handle().clone());
            tray::setup_tray(app.handle())?;
            let widget_state = app.state::<windows::WidgetState>();
            windows::init_widget_window(app.handle(), &widget_state);

            if std::env::args().any(|a| a == "--background") {
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.hide();
                }
                if let Some(widget_win) = app.get_webview_window("widget") {
                    let _ = widget_win.show();
                    windows::init_widget_window(app.handle(), &widget_state);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                } else if window.label() == "widget" {
                    api.prevent_close();
                    let state = window.app_handle().state::<windows::WidgetState>();
                    if !state.is_locked() {
                        let _ = window.hide();
                    }
                }
            }
            WindowEvent::Moved(pos) => {
                if window.label() == "widget" && window.is_visible().unwrap_or(false) {
                    windows::save_widget_position(window.app_handle(), pos.x, pos.y);
                }
            }
            WindowEvent::Focused(false) => {
                if window.label() == "widget" && window.is_visible().unwrap_or(false) {
                    if let Some(w) = window.app_handle().get_webview_window("widget") {
                        windows::flush_widget_position(window.app_handle(), &w);
                    }
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            http::locket_http_request,
            ws::chat_ws_connect,
            ws::chat_ws_disconnect,
            media::pick_and_compress_video_for_locket,
            media::encode_image_to_webp,
            media::pick_and_save_remote_media,
            storage::load_session_json,
            storage::save_session_json,
            storage::clear_session_json,
            storage::get_firebase_key_config,
            storage::save_firebase_api_key,
            storage::pick_and_extract_firebase_key,
            windows::get_platform_info,
            windows::show_main_window,
            windows::hide_main_window,
            windows::toggle_widget_window,
            windows::set_widget_mode,
            windows::set_widget_locked,
            windows::set_widget_always_on_top,
            windows::get_autostart_enabled,
            windows::set_autostart_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Keepframe");
}
