use futures_util::StreamExt;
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

#[tauri::command]
pub async fn chat_ws_connect(
    app: AppHandle,
    manager: State<'_, WsManager>,
    url: String,
    headers: HashMap<String, String>,
) -> Result<(), String> {
    {
        let mut guard = manager.active_task.lock().await;
        if let Some(handle) = guard.take() {
            handle.abort();
        }
    }

    let mut request = url
        .into_client_request()
        .map_err(|e| format!("Invalid WebSocket URL: {e}"))?;

    for (k, v) in headers {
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
