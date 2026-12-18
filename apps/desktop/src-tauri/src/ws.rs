use futures_util::StreamExt;
use reqwest::Url;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::Message;

pub struct WsManager {
    active_task: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl Default for WsManager {
    fn default() -> Self {
        Self {
            active_task: Arc::new(Mutex::new(None)),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsStatusPayload {
    pub state: String,
    pub detail: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsMessagePayload {
    pub raw: String,
}

pub fn validate_allowed_ws_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("Invalid WebSocket URL: {e}"))?;
    if parsed.scheme() != "wss" {
        return Err("Chặn WebSocket không mã hóa (chỉ cho phép wss://).".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URL WebSocket không hợp lệ.".to_string());
    }
    if !matches!(parsed.port(), None | Some(443)) {
        return Err("Chặn cổng WebSocket không hợp lệ.".to_string());
    }
    let host_ok = parsed
        .host_str()
        .map(|h| h.eq_ignore_ascii_case("api.locketcamera.com"))
        .unwrap_or(false);
    let path_ok = parsed.path() == "/wss_v2/chat" || parsed.path().starts_with("/wss_v2/chat/");
    if !host_ok || !path_ok {
        return Err("Chặn kết nối WebSocket tới địa chỉ ngoài máy chủ chat Locket.".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
pub async fn chat_ws_connect(
    app: AppHandle,
    manager: State<'_, WsManager>,
    url: String,
    headers: HashMap<String, String>,
) -> Result<(), String> {
    let validated_url = validate_allowed_ws_url(&url)?;

    {
        let mut guard = manager.active_task.lock().await;
        if let Some(handle) = guard.take() {
            handle.abort();
        }
    }

    let mut request = validated_url
        .as_str()
        .into_client_request()
        .map_err(|e| format!("Invalid WebSocket URL: {e}"))?;

    for (k, v) in headers {
        if k.eq_ignore_ascii_case("host") {
            continue;
        }
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(&v),
        ) {
            request.headers_mut().insert(name, val);
        }
    }

    let handle = tokio::spawn(async move {
        let _ = app.emit(
            "chat:ws-status",
            WsStatusPayload {
                state: "connecting".into(),
                detail: None,
            },
        );

        match connect_async(request).await {
            Ok((ws_stream, _)) => {
                let _ = app.emit(
                    "chat:ws-status",
                    WsStatusPayload {
                        state: "connected".into(),
                        detail: None,
                    },
                );
                let (_write, mut read) = ws_stream.split();
                while let Some(msg) = read.next().await {
                    match msg {
                        Ok(Message::Text(txt)) => {
                            let _ = app.emit(
                                "chat:ws-message",
                                WsMessagePayload {
                                    raw: txt.to_string(),
                                },
                            );
                        }
                        Ok(Message::Binary(bin)) => {
                            if let Ok(txt) = String::from_utf8(bin.to_vec()) {
                                let _ = app.emit("chat:ws-message", WsMessagePayload { raw: txt });
                            }
                        }
                        Ok(Message::Close(_)) => break,
                        Err(err) => {
                            let _ = app.emit(
                                "chat:ws-status",
                                WsStatusPayload {
                                    state: "error".into(),
                                    detail: Some(err.to_string()),
                                },
                            );
                            break;
                        }
                        _ => {}
                    }
                }
                let _ = app.emit(
                    "chat:ws-status",
                    WsStatusPayload {
                        state: "disconnected".into(),
                        detail: None,
                    },
                );
            }
            Err(err) => {
                let _ = app.emit(
                    "chat:ws-status",
                    WsStatusPayload {
                        state: "error".into(),
                        detail: Some(err.to_string()),
                    },
                );
            }
        }
    });

    let mut guard = manager.active_task.lock().await;
    *guard = Some(handle);
    Ok(())
}

#[tauri::command]
pub async fn chat_ws_disconnect(
    app: AppHandle,
    manager: State<'_, WsManager>,
) -> Result<(), String> {
    let mut guard = manager.active_task.lock().await;
    if let Some(handle) = guard.take() {
        handle.abort();
    }
    let _ = app.emit(
        "chat:ws-status",
        WsStatusPayload {
            state: "disconnected".into(),
            detail: None,
        },
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_allowed_ws_url;

    #[test]
    fn allows_only_official_locket_chat_wss_endpoint() {
        assert!(validate_allowed_ws_url(
            "wss://api.locketcamera.com/wss_v2/chat?otherUserId=b&userId=a"
        )
        .is_ok());

        let blocked = [
            "ws://api.locketcamera.com/wss_v2/chat",
            "ws://127.0.0.1:9222/devtools/browser",
            "wss://evil.example/wss_v2/chat",
            "wss://api.locketcamera.com/other_path",
            "wss://api.locketcamera.com:8443/wss_v2/chat",
            "wss://user@api.locketcamera.com/wss_v2/chat",
        ];
        for u in blocked {
            assert!(
                validate_allowed_ws_url(u).is_err(),
                "Expected WebSocket URL to be blocked: {u}"
            );
        }
    }
}
