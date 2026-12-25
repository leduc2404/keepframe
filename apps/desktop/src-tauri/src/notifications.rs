use futures_util::StreamExt;
use image::imageops::FilterType;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use serde::Serialize;
use serde::Deserialize;
use sha1::{Digest, Sha1};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
#[cfg(any(target_os = "windows", target_os = "macos"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State};

use crate::http::{validate_allowed_media_url, HttpState};

const MAX_NOTIF_IMAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_CACHED_THUMBS: usize = 12;
const NOTIF_IMAGE_TIMEOUT_MS: u64 = 2_500;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RichNotificationPayload {
    pub title: String,
    pub body: String,
    pub thumbnail_url: Option<String>,
    pub avatar_url: Option<String>,
    pub target_tab: Option<String>,
    pub peer_uid: Option<String>,
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NavigateTabEvent {
    tab: String,
    peer_uid: Option<String>,
}

fn notif_thumbs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Failed resolving app_cache_dir: {e}"))?;
    let dir = base.join("notif-thumbs");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating notif-thumbs dir: {e}"))?;
    Ok(dir)
}

fn prune_thumb_cache(dir: &Path, max_keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, SystemTime)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let path = e.path();
            let meta = e.metadata().ok()?;
            if !meta.is_file() {
                return None;
            }
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            Some((path, modified))
        })
        .collect();
    if files.len() <= max_keep {
        return;
    }
    files.sort_by_key(|a| std::cmp::Reverse(a.1));
    for (stale, _) in files.into_iter().skip(max_keep) {
        let _ = std::fs::remove_file(stale);
    }
}

fn hash_url_key(url: &str, prefix: &str) -> String {
    let digest = Sha1::digest(url.as_bytes());
    let mut hex = String::with_capacity(16);
    for b in &digest[..8] {
        hex.push_str(&format!("{b:02x}"));
    }
    format!("{prefix}_{hex}.png")
}

/// Strips Windows `\\?\` extended-length UNC prefix which Windows Toast XML rejects.
#[allow(dead_code)]
fn normalize_toast_path(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

/// Downloads a trusted CDN image (bounded to 2 MB and 2.5s) and saves a clean resized PNG
/// suitable for both Windows Toast XML (`hero`/`appLogoOverride`) and Linux `notify-rust`.
async fn fetch_cached_notification_png(
    app: &AppHandle,
    http: &HttpState,
    raw_url: &str,
    prefix: &str,
    target_size: u32,
) -> Option<PathBuf> {
    let validated = validate_allowed_media_url(raw_url).ok()?;
    let dir = notif_thumbs_dir(app).ok()?;
    let dest = dir.join(hash_url_key(validated.as_str(), prefix));
    if dest.exists() {
        return Some(dest);
    }

    let resp = tokio::time::timeout(
        Duration::from_millis(NOTIF_IMAGE_TIMEOUT_MS),
        http.media_client.get(validated).send(),
    )
    .await
    .ok()?
    .ok()?;

    if !resp.status().is_success() {
        return None;
    }

    let mut raw_bytes = Vec::new();
    let mut stream = resp.bytes_stream();
    let read_result = tokio::time::timeout(Duration::from_millis(NOTIF_IMAGE_TIMEOUT_MS), async {
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.ok()?;
            if raw_bytes.len().saturating_add(chunk.len()) > MAX_NOTIF_IMAGE_BYTES {
                return None;
            }
            raw_bytes.extend_from_slice(&chunk);
        }
        Some(())
    })
    .await;

    if !matches!(read_result, Ok(Some(()))) || raw_bytes.is_empty() {
        return None;
    }

    let dest_clone = dest.clone();
    let dir_clone = dir.clone();
    let encoded_ok = tokio::task::spawn_blocking(move || {
        let img = image::load_from_memory(&raw_bytes).ok()?;
        let resized = img.resize_to_fill(target_size, target_size, FilterType::Triangle);
        let tmp = dest_clone.with_extension("png.tmp");
        resized.save_with_format(&tmp, image::ImageFormat::Png).ok()?;
        std::fs::rename(&tmp, &dest_clone).ok()?;
        prune_thumb_cache(&dir_clone, MAX_CACHED_THUMBS);
        Some(dest_clone)
    })
    .await
    .ok()
    .flatten();

    encoded_ok
}

#[cfg(target_os = "macos")]
mod macos_notifications {
    use super::*;
    use block2::{DynBlock, RcBlock};
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyObject, Bool, NSObject};
    use objc2::{class, define_class, msg_send, AnyThread};
    use std::ffi::{CStr, CString};
    use std::os::raw::c_char;
    use std::sync::OnceLock;

    #[link(name = "Foundation", kind = "framework")]
    extern "C" {}
    #[link(name = "UserNotifications", kind = "framework")]
    extern "C" {}

    const UN_AUTH_BADGE: usize = 1 << 0;
    const UN_AUTH_SOUND: usize = 1 << 1;
    const UN_AUTH_ALERT: usize = 1 << 2;
    const UN_PRESENT_SOUND: usize = 1 << 1;
    const UN_PRESENT_LIST: usize = 1 << 3;
    const UN_PRESENT_BANNER: usize = 1 << 4;

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static DELEGATE_PTR: OnceLock<usize> = OnceLock::new();
    static AUTH_REQUESTED: OnceLock<()> = OnceLock::new();

    fn ns_string(text: &str) -> *mut AnyObject {
        let sanitized = text.replace('\0', "");
        let Ok(cstr) = CString::new(sanitized) else {
            return std::ptr::null_mut();
        };
        unsafe { msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()] }
    }

    unsafe fn ns_string_to_rust(obj: *mut AnyObject) -> Option<String> {
        if obj.is_null() {
            return None;
        }
        let is_str: bool = msg_send![obj, isKindOfClass: class!(NSString)];
        if !is_str {
            return None;
        }
        let ptr: *const c_char = msg_send![obj, UTF8String];
        if ptr.is_null() {
            return None;
        }
        Some(CStr::from_ptr(ptr).to_string_lossy().into_owned())
    }

    pub fn has_valid_app_bundle() -> bool {
        autoreleasepool(|_| unsafe {
            let bundle: *mut AnyObject = msg_send![class!(NSBundle), mainBundle];
            if bundle.is_null() {
                return false;
            }
            let bundle_id: *mut AnyObject = msg_send![bundle, bundleIdentifier];
            !bundle_id.is_null()
        })
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "KeepframeNotificationDelegate"]
        struct KeepframeNotificationDelegate;

        impl KeepframeNotificationDelegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: *mut AnyObject,
                _notification: *mut AnyObject,
                completion: &DynBlock<dyn Fn(usize)>,
            ) {
                completion.call((UN_PRESENT_BANNER | UN_PRESENT_LIST | UN_PRESENT_SOUND,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive_response(
                &self,
                _center: *mut AnyObject,
                response: *mut AnyObject,
                completion: &DynBlock<dyn Fn()>,
            ) {
                if !response.is_null() {
                    if let Some(app_handle) = APP_HANDLE.get() {
                        let (tab, peer_uid) = unsafe {
                            let notification: *mut AnyObject = msg_send![response, notification];
                            let request: *mut AnyObject = if notification.is_null() {
                                std::ptr::null_mut()
                            } else {
                                msg_send![notification, request]
                            };
                            let content: *mut AnyObject = if request.is_null() {
                                std::ptr::null_mut()
                            } else {
                                msg_send![request, content]
                            };
                            let user_info: *mut AnyObject = if content.is_null() {
                                std::ptr::null_mut()
                            } else {
                                msg_send![content, userInfo]
                            };
                            if user_info.is_null() {
                                ("feed".to_string(), None)
                            } else {
                                let tab_key = ns_string("targetTab");
                                let peer_key = ns_string("peerUid");
                                let tab_val: *mut AnyObject =
                                    msg_send![user_info, objectForKey: tab_key];
                                let peer_val: *mut AnyObject =
                                    msg_send![user_info, objectForKey: peer_key];
                                let tab = ns_string_to_rust(tab_val)
                                    .unwrap_or_else(|| "feed".to_string());
                                let peer = ns_string_to_rust(peer_val)
                                    .filter(|s| !s.trim().is_empty());
                                (tab, peer)
                            }
                        };

                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                            let _ = app_handle.emit_to("main", "app:main-visibility", true);
                        }
                        let _ = app_handle.emit(
                            "locket:navigate-tab",
                            NavigateTabEvent { tab, peer_uid },
                        );
                    }
                }
                completion.call(());
            }
        }
    );

    pub fn init_delegate(app: AppHandle) {
        let _ = APP_HANDLE.set(app.clone());
        if !has_valid_app_bundle() {
            return;
        }
        let _ = app.run_on_main_thread(move || {
            autoreleasepool(|_| unsafe {
                let center: *mut AnyObject =
                    msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
                if center.is_null() {
                    return;
                }
                let ptr = *DELEGATE_PTR.get_or_init(|| {
                    let obj: Retained<KeepframeNotificationDelegate> =
                        msg_send![KeepframeNotificationDelegate::alloc(), init];
                    Retained::into_raw(obj) as usize
                });
                let delegate = ptr as *mut AnyObject;
                let _: () = msg_send![center, setDelegate: delegate];
            });
        });
    }

    fn ensure_authorization_requested(center: *mut AnyObject) {
        if AUTH_REQUESTED.set(()).is_err() {
            return;
        }
        let block = RcBlock::new(|_granted: Bool, _err: *mut AnyObject| {});
        let opts: usize = UN_AUTH_ALERT | UN_AUTH_SOUND | UN_AUTH_BADGE;
        unsafe {
            let _: () = msg_send![
                center,
                requestAuthorizationWithOptions: opts,
                completionHandler: &*block
            ];
        }
    }

    pub fn show_rich(
        title: &str,
        body: &str,
        image_path: Option<&Path>,
        target_tab: &str,
        peer_uid: Option<&str>,
    ) -> Result<(), String> {
        if !has_valid_app_bundle() {
            return Err("Not running inside a macOS .app bundle".to_string());
        }

        let title_s = title.to_string();
        let body_s = body.to_string();
        let tab_s = target_tab.to_string();
        let peer_s = peer_uid.map(str::to_string);
        let temp_attach = image_path.and_then(|src| {
            let stamp = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let dst = std::env::temp_dir().join(format!("keepframe_notif_{stamp}.png"));
            std::fs::copy(src, &dst).ok().map(|_| dst)
        });

        autoreleasepool(|_| unsafe {
            let center: *mut AnyObject =
                msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
            if center.is_null() {
                return Err("UNUserNotificationCenter unavailable".to_string());
            }
            ensure_authorization_requested(center);

            let content: Retained<AnyObject> =
                msg_send![class!(UNMutableNotificationContent), new];
            let ns_title = ns_string(&title_s);
            let ns_body = ns_string(&body_s);
            let _: () = msg_send![&content, setTitle: ns_title];
            let _: () = msg_send![&content, setBody: ns_body];
            let sound: *mut AnyObject = msg_send![class!(UNNotificationSound), defaultSound];
            if !sound.is_null() {
                let _: () = msg_send![&content, setSound: sound];
            }

            let dict: Retained<AnyObject> = msg_send![class!(NSMutableDictionary), new];
            let tab_key = ns_string("targetTab");
            let tab_val = ns_string(&tab_s);
            if !tab_key.is_null() && !tab_val.is_null() {
                let _: () = msg_send![&dict, setObject: tab_val, forKey: tab_key];
            }
            if let Some(peer) = peer_s.as_deref() {
                let peer_key = ns_string("peerUid");
                let peer_val = ns_string(peer);
                if !peer_key.is_null() && !peer_val.is_null() {
                    let _: () = msg_send![&dict, setObject: peer_val, forKey: peer_key];
                }
            }
            let _: () = msg_send![&content, setUserInfo: &*dict];

            if let Some(attach_path) = temp_attach {
                let path_ns = ns_string(&attach_path.to_string_lossy());
                let file_url: *mut AnyObject = msg_send![class!(NSURL), fileURLWithPath: path_ns];
                if !file_url.is_null() {
                    let attach_id = ns_string("preview");
                    let mut err: *mut AnyObject = std::ptr::null_mut();
                    let attachment: *mut AnyObject = msg_send![
                        class!(UNNotificationAttachment),
                        attachmentWithIdentifier: attach_id,
                        URL: file_url,
                        options: std::ptr::null::<AnyObject>(),
                        error: &mut err
                    ];
                    if !attachment.is_null() {
                        let arr: *mut AnyObject =
                            msg_send![class!(NSArray), arrayWithObject: attachment];
                        if !arr.is_null() {
                            let _: () = msg_send![&content, setAttachments: arr];
                        }
                    } else {
                        let _ = std::fs::remove_file(&attach_path);
                    }
                } else {
                    let _ = std::fs::remove_file(&attach_path);
                }
            }

            let stamp = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let req_id = ns_string(&format!("kf-{stamp}"));
            let request: *mut AnyObject = msg_send![
                class!(UNNotificationRequest),
                requestWithIdentifier: req_id,
                content: &*content,
                trigger: std::ptr::null::<AnyObject>()
            ];
            if request.is_null() {
                return Err("Failed creating UNNotificationRequest".to_string());
            }
            let block = RcBlock::new(|_err: *mut AnyObject| {});
            let _: () = msg_send![
                center,
                addNotificationRequest: request,
                withCompletionHandler: &*block
            ];
            Ok(())
        })
    }
}

#[cfg(target_os = "macos")]
pub fn init_macos_notification_delegate(app: AppHandle) {
    macos_notifications::init_delegate(app);
}

#[tauri::command]
pub async fn send_rich_notification(
    app: AppHandle,
    http: State<'_, HttpState>,
    payload: RichNotificationPayload,
) -> Result<(), String> {
    let title = payload.title.trim().to_string();
    let body = payload.body.trim().to_string();
    if title.is_empty() && body.is_empty() {
        return Ok(());
    }

    let (hero_path, avatar_path) = tokio::join!(
        async {
            match payload.thumbnail_url.as_deref() {
                Some(u) if !u.trim().is_empty() => {
                    fetch_cached_notification_png(&app, &http, u, "hero", 360).await
                }
                _ => None,
            }
        },
        async {
            match payload.avatar_url.as_deref() {
                Some(u) if !u.trim().is_empty() => {
                    fetch_cached_notification_png(&app, &http, u, "avatar", 128).await
                }
                _ => None,
            }
        }
    );

    #[cfg(target_os = "windows")]
    {
        use tauri_winrt_notification::{IconCrop, Toast};

        let app_id = if cfg!(debug_assertions) {
            Toast::POWERSHELL_APP_ID.to_string()
        } else {
            app.config().identifier.clone()
        };
        let app_handle = app.clone();
        let target_tab = payload.target_tab.clone().unwrap_or_else(|| "feed".into());
        let peer_uid = payload.peer_uid.clone();
        let title_clone = title.clone();
        let body_clone = body.clone();
        let hero_clone = hero_path.clone();
        let avatar_clone = avatar_path.clone();

        let show_res = tokio::task::spawn_blocking(move || {
            let mut toast = Toast::new(&app_id).title(&title_clone).text1(&body_clone);
            if let Some(hero) = hero_clone.as_deref() {
                let clean = normalize_toast_path(hero);
                toast = toast.hero(&clean, "Locket preview");
            }
            if let Some(avatar) = avatar_clone.as_deref() {
                let clean = normalize_toast_path(avatar);
                toast = toast.icon(&clean, IconCrop::Circular, "Avatar");
            }
            toast = toast.on_activated(move |_| {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                    let _ = app_handle.emit_to("main", "app:main-visibility", true);
                }
                let _ = app_handle.emit(
                    "locket:navigate-tab",
                    NavigateTabEvent {
                        tab: target_tab.clone(),
                        peer_uid: peer_uid.clone(),
                    },
                );
                Ok(())
            });
            toast.show()
        })
        .await
        .map_err(|e| format!("Notification task failed: {e}"))?;

        if show_res.is_err() {
            use tauri_plugin_notification::NotificationExt;
            let _ = app.notification().builder().title(&title).body(&body).show();
        }
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        use notify_rust::{Hint, Notification};

        let _ = (&payload.target_tab, &payload.peer_uid);
        let hero_clone = hero_path.clone();
        let avatar_clone = avatar_path.clone();
        let title_clone = title.clone();
        let body_clone = body.clone();

        let show_res = tokio::task::spawn_blocking(move || {
            let mut n = Notification::new();
            n.appname("Keepframe")
                .summary(&title_clone)
                .body(&body_clone)
                .hint(Hint::Category("im.received".to_string()));
            if let Some(avatar) = avatar_clone {
                n.icon(&avatar.to_string_lossy());
            } else {
                n.icon("keepframe-desktop");
            }
            if let Some(hero) = hero_clone {
                n.hint(Hint::ImagePath(hero.to_string_lossy().to_string()));
            }
            n.show()
        })
        .await;

        if !matches!(show_res, Ok(Ok(_))) {
            use tauri_plugin_notification::NotificationExt;
            let _ = app.notification().builder().title(&title).body(&body).show();
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let target_tab = payload.target_tab.as_deref().unwrap_or("feed");
        let preview = hero_path.as_deref().or(avatar_path.as_deref());
        let res = macos_notifications::show_rich(
            &title,
            &body,
            preview,
            target_tab,
            payload.peer_uid.as_deref(),
        );
        if res.is_err() {
            use tauri_plugin_notification::NotificationExt;
            let _ = app.notification().builder().title(&title).body(&body).show();
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = (hero_path, avatar_path);
        let _ = app.notification().builder().title(&title).body(&body).show();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_windows_unc_prefix_for_toast_xml() {
        let p = Path::new(r"\\?\C:\Users\alice\AppData\Local\keepframe\hero_123.png");
        assert_eq!(
            normalize_toast_path(p),
            PathBuf::from(r"C:\Users\alice\AppData\Local\keepframe\hero_123.png")
        );
    }

    #[test]
    fn prunes_stale_notification_thumbnails_to_cap() {
        let tmp = std::env::temp_dir().join(format!(
            "keepframe_notif_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();

        for i in 0..6 {
            let f = tmp.join(format!("thumb_{i}.png"));
            std::fs::write(&f, b"png").unwrap();
        }
        prune_thumb_cache(&tmp, 3);
        let remaining = std::fs::read_dir(&tmp).unwrap().count();
        assert_eq!(remaining, 3);

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
