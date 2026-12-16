use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;
use tauri::State;

pub struct HttpState {
    pub client: reqwest::Client,
}

impl Default for HttpState {
    fn default() -> Self {
        let client = reqwest::Client::builder()
            .use_rustls_tls()
            .connect_timeout(Duration::from_secs(15))
            .pool_idle_timeout(Duration::from_secs(45))
            .pool_max_idle_per_host(6)
            .timeout(Duration::from_secs(60))
            .build()
            .expect("failed to build reqwest client");
        Self { client }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Option<HashMap<String, String>>,
    pub body_text: Option<String>,
    pub body_base64: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub text: String,
}

#[tauri::command]
pub async fn locket_http_request(
    state: State<'_, HttpState>,
    req: NativeHttpRequest,
) -> Result<NativeHttpResponse, String> {
    let method = Method::from_bytes(req.method.to_uppercase().as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {e}"))?;

    let mut builder = state.client.request(method, &req.url);

    if let Some(timeout_ms) = req.timeout_ms {
        builder = builder.timeout(Duration::from_millis(timeout_ms));
    }

    if let Some(headers) = req.headers {
        let mut map = HeaderMap::new();
        for (k, v) in headers {
            let name = HeaderName::from_bytes(k.as_bytes())
                .map_err(|e| format!("Invalid header name '{k}': {e}"))?;
            let val = HeaderValue::from_str(&v)
                .map_err(|e| format!("Invalid header value for '{k}': {e}"))?;
            map.insert(name, val);
        }
        builder = builder.headers(map);
    }

    if let Some(b64) = req.body_base64 {
        let bytes = BASE64
            .decode(b64)
            .map_err(|e| format!("Failed to decode base64 body: {e}"))?;
        builder = builder.body(bytes);
    } else if let Some(text) = req.body_text {
        builder = builder.body(text);
    }

    let response = builder
        .send()
        .await
        .map_err(|e| format!("HTTP request failed: {e}"))?;

    let status = response.status().as_u16();
    let mut res_headers = HashMap::new();
    for (name, value) in response.headers() {
        if let Ok(s) = value.to_str() {
            res_headers.insert(name.as_str().to_lowercase(), s.to_string());
        }
    }
    let text = response
        .text()
        .await
        .map_err(|e| format!("Failed reading HTTP body: {e}"))?;

    Ok(NativeHttpResponse {
        status,
        headers: res_headers,
        text,
    })
}
