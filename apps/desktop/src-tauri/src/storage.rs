use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::fs::File;
use std::io::{Cursor, Read, Seek};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use zip::ZipArchive;

use crate::http::HttpState;

const LOCKET_BUNDLE_ID: &str = "com.locket.Locket";
const LOCKET_FIREBASE_PROJECT_ID: &str = "locket-4252a";
const FIREBASE_PROJECT_CONFIG_URL: &str =
    "https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirebaseKeyConfig {
    pub api_key: String,
    pub platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub android_cert_sha1: Option<String>,
}

#[derive(Debug, Default)]
struct ScanResult {
    keys: Vec<String>,
    seen_keys: HashSet<String>,
    cert_sha1s: Vec<String>,
    seen_certs: HashSet<String>,
}

impl ScanResult {
    fn push_key(&mut self, key: String) {
        if self.seen_keys.insert(key.clone()) {
            self.keys.push(key);
        }
    }

    fn push_cert(&mut self, sha1_upper: String) {
        if self.seen_certs.insert(sha1_upper.clone()) {
            self.cert_sha1s.push(sha1_upper);
        }
    }
}

fn app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating app data dir: {e}"))?;
    Ok(dir)
}

fn app_session_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("session.json"))
}

fn app_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("config.json"))
}

fn app_logged_out_marker(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("logged-out.flag"))
}

fn workspace_candidate(filename: &str) -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok()?;
    let candidates = [
        cwd.join(filename),
        cwd.join("..").join(filename),
        cwd.join("../..").join(filename),
    ];
    candidates.into_iter().find(|p| p.exists())
}

fn is_valid_api_key_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

fn validate_firebase_api_key(key: &str) -> Result<String, String> {
    let trimmed = key.trim();
    if trimmed.len() < 30 || trimmed.len() > 64 {
        return Err(
            "Độ dài Firebase API key không hợp lệ (thường gồm 39 ký tự bắt đầu bằng AIza).".into(),
        );
    }
    if !trimmed.starts_with("AIza") || !trimmed.bytes().all(is_valid_api_key_char) {
        return Err(
            "Firebase API key không đúng định dạng (phải bắt đầu bằng 'AIza' và chỉ gồm chữ, số, '-', '_')."
                .into(),
        );
    }
    Ok(trimmed.to_string())
}

fn restrict_sensitive_file_permissions(path: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

fn persist_firebase_key_config(app: &AppHandle, cfg: &FirebaseKeyConfig) -> Result<(), String> {
    let path = app_config_path(app)?;
    let mut obj = if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    } else {
        serde_json::Map::new()
    };

    obj.insert(
        "firebaseApiKey".to_string(),
        serde_json::Value::String(cfg.api_key.clone()),
    );
    obj.insert(
        "firebaseKeyPlatform".to_string(),
        serde_json::Value::String(cfg.platform.clone()),
    );
    match &cfg.android_cert_sha1 {
        Some(sha1) => {
            obj.insert(
                "firebaseAndroidCertSha1".to_string(),
                serde_json::Value::String(sha1.clone()),
            );
        }
        None => {
            obj.remove("firebaseAndroidCertSha1");
        }
    }

    let serialized = serde_json::to_string_pretty(&serde_json::Value::Object(obj))
        .map_err(|e| format!("Failed serializing config.json: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serialized).map_err(|e| format!("Failed writing config.json: {e}"))?;
    restrict_sensitive_file_permissions(&tmp);
    std::fs::rename(&tmp, &path).map_err(|e| format!("Failed saving config.json: {e}"))?;
    restrict_sensitive_file_permissions(&path);
    Ok(())
}

/// Collects all unique 39-char Google Firebase API keys (`AIza` + 35 `[A-Za-z0-9_-]`)
/// with non-identifier boundaries in UTF-8/ASCII and UTF-16LE buffers.
fn collect_firebase_keys_in_bytes(buf: &[u8], out: &mut ScanResult) {
    const PREFIX: &[u8; 4] = b"AIza";
    const KEY_LEN: usize = 39;

    if buf.len() >= KEY_LEN {
        let mut i = 0;
        while i + KEY_LEN <= buf.len() {
            if &buf[i..i + 4] == PREFIX {
                let before_ok = i == 0 || !is_valid_api_key_char(buf[i - 1]);
                let after_ok = i + KEY_LEN == buf.len() || !is_valid_api_key_char(buf[i + KEY_LEN]);
                if before_ok
                    && after_ok
                    && buf[i + 4..i + KEY_LEN]
                        .iter()
                        .all(|&b| is_valid_api_key_char(b))
                {
                    if let Ok(s) = std::str::from_utf8(&buf[i..i + KEY_LEN]) {
                        out.push_key(s.to_string());
                    }
                    i += KEY_LEN;
                    continue;
                }
            }
            i += 1;
        }
    }

    // UTF-16LE scan (e.g. Android binary XML / resources.arsc string pools)
    const PREFIX_U16: &[u8; 8] = b"A\x00I\x00z\x00a\x00";
    const KEY_U16_LEN: usize = KEY_LEN * 2;
    if buf.len() >= KEY_U16_LEN {
        let mut i = 0;
        while i + KEY_U16_LEN <= buf.len() {
            if &buf[i..i + 8] == PREFIX_U16 {
                let before_ok = i < 2
                    || buf[i - 1] != 0
                    || !is_valid_api_key_char(buf[i - 2]);
                let after_ok = i + KEY_U16_LEN + 1 >= buf.len()
                    || buf[i + KEY_U16_LEN + 1] != 0
                    || !is_valid_api_key_char(buf[i + KEY_U16_LEN]);
                if before_ok && after_ok {
                    let mut chars = Vec::with_capacity(KEY_LEN);
                    let mut valid = true;
                    for k in 0..KEY_LEN {
                        let lo = buf[i + k * 2];
                        let hi = buf[i + k * 2 + 1];
                        if hi != 0 || !is_valid_api_key_char(lo) {
                            valid = false;
                            break;
                        }
                        chars.push(lo);
                    }
                    if valid {
                        if let Ok(s) = String::from_utf8(chars) {
                            out.push_key(s);
                        }
                        i += KEY_U16_LEN;
                        continue;
                    }
                }
            }
            i += 1;
        }
    }
}

fn sha1_upper_hex(bytes: &[u8]) -> String {
    let digest = Sha1::digest(bytes);
    let mut out = String::with_capacity(40);
    for b in digest {
        out.push_str(&format!("{b:02X}"));
    }
    out
}

/// Parses one ASN.1 DER TLV header starting at `offset`, returning `(tag, content_start, content_end)`.
fn parse_der_tlv(data: &[u8], offset: usize) -> Option<(u8, usize, usize)> {
    if offset + 2 > data.len() {
        return None;
    }
    let tag = data[offset];
    let len_byte = data[offset + 1];
    let (len, content_start) = if len_byte < 0x80 {
        (len_byte as usize, offset + 2)
    } else {
        let num_bytes = (len_byte & 0x7F) as usize;
        if num_bytes == 0 || num_bytes > 4 || offset + 2 + num_bytes > data.len() {
            return None;
        }
        let mut len: usize = 0;
        for b in &data[offset + 2..offset + 2 + num_bytes] {
            len = (len << 8) | (*b as usize);
        }
        (len, offset + 2 + num_bytes)
    };
    let content_end = content_start.checked_add(len)?;
    if content_end > data.len() {
        return None;
    }
    Some((tag, content_start, content_end))
}

/// Checks whether a DER slice matches RFC 5280 `Certificate ::= SEQUENCE { tbsCertificate SEQUENCE, signatureAlgorithm SEQUENCE, signatureValue BIT STRING }`.
fn is_der_x509_certificate(data: &[u8], start: usize, end: usize) -> bool {
    let Some((tag, c_start, c_end)) = parse_der_tlv(data, start) else {
        return false;
    };
    if tag != 0x30 || c_end != end {
        return false;
    }
    // Child 1: tbsCertificate (SEQUENCE, at least 64 bytes)
    let Some((t1, s1, e1)) = parse_der_tlv(data, c_start) else {
        return false;
    };
    if t1 != 0x30 || e1.saturating_sub(s1) < 64 {
        return false;
    }
    // Child 2: signatureAlgorithm (SEQUENCE)
    let Some((t2, _, e2)) = parse_der_tlv(data, e1) else {
        return false;
    };
    if t2 != 0x30 {
        return false;
    }
    // Child 3: signatureValue (BIT STRING) ending cleanly at certificate end
    let Some((t3, _, e3)) = parse_der_tlv(data, e2) else {
        return false;
    };
    t3 == 0x03 && e3 == c_end
}

/// Walks a DER PKCS#7 / CMS SignedData blob (`META-INF/*.RSA`, `*.DSA`, `*.EC`)
/// and extracts the SHA-1 fingerprint of every embedded X.509 certificate.
fn extract_x509_sha1s_from_pkcs7(data: &[u8], out: &mut ScanResult) {
    fn walk(data: &[u8], start: usize, end: usize, depth: u8, out: &mut ScanResult) {
        if depth > 10 || start >= end {
            return;
        }
        let mut cursor = start;
        while cursor < end {
            let Some((tag, c_start, c_end)) = parse_der_tlv(data, cursor) else {
                break;
            };
            if c_end > end {
                break;
            }
            if tag == 0x30 && is_der_x509_certificate(data, cursor, c_end) {
                out.push_cert(sha1_upper_hex(&data[cursor..c_end]));
            } else if (tag & 0x20) != 0 {
                // Constructed tag (SEQUENCE, SET, context-specific constructed [0]..[n])
                walk(data, c_start, c_end, depth + 1, out);
            }
            cursor = c_end;
        }
    }
    walk(data, 0, data.len(), 0, out);
}

fn read_u32_le(data: &[u8], off: usize) -> Option<u32> {
    let slice: [u8; 4] = data.get(off..off + 4)?.try_into().ok()?;
    Some(u32::from_le_bytes(slice))
}

fn read_u64_le(data: &[u8], off: usize) -> Option<u64> {
    let slice: [u8; 8] = data.get(off..off + 8)?.try_into().ok()?;
    Some(u64::from_le_bytes(slice))
}

/// Extracts X.509 signing certificate SHA-1s from APK Signature Scheme v2/v3 (`APK Sig Block 42`).
fn extract_x509_sha1s_from_apk_sig_block<R: Read + Seek>(reader: &mut R, out: &mut ScanResult) {
    let Ok(file_len) = reader.seek(std::io::SeekFrom::End(0)) else {
        return;
    };
    if file_len < 64 {
        return;
    }

    // Read tail (up to 65558 bytes) to locate ZIP End of Central Directory (EOCD)
    let tail_len = file_len.min(65558) as usize;
    let tail_start = file_len - tail_len as u64;
    if reader.seek(std::io::SeekFrom::Start(tail_start)).is_err() {
        return;
    }
    let mut tail = vec![0u8; tail_len];
    if reader.read_exact(&mut tail).is_err() {
        return;
    }

    let mut cd_offset: Option<u64> = None;
    for i in (0..=tail.len().saturating_sub(22)).rev() {
        if tail[i..i + 4] == [0x50, 0x4b, 0x05, 0x06] {
            if let Some(off) = read_u32_le(&tail, i + 16) {
                cd_offset = Some(off as u64);
                break;
            }
        }
    }
    let Some(cd_off) = cd_offset else {
        return;
    };
    if cd_off < 32 || cd_off > file_len {
        return;
    }

    // Check 24-byte footer right before Central Directory: [u64 size][16-byte "APK Sig Block 42"]
    if reader.seek(std::io::SeekFrom::Start(cd_off - 24)).is_err() {
        return;
    }
    let mut footer = [0u8; 24];
    if reader.read_exact(&mut footer).is_err() {
        return;
    }
    if &footer[8..24] != b"APK Sig Block 42" {
        return;
    }
    let Some(block_size) = read_u64_le(&footer, 0) else {
        return;
    };
    if block_size < 24 || block_size > 16 * 1024 * 1024 || block_size + 8 > cd_off {
        return;
    }

    let pairs_start = cd_off - block_size;
    let pairs_len = (block_size - 24) as usize;
    if reader.seek(std::io::SeekFrom::Start(pairs_start)).is_err() {
        return;
    }
    let mut pairs = vec![0u8; pairs_len];
    if reader.read_exact(&mut pairs).is_err() {
        return;
    }

    let mut pos = 0usize;
    while pos + 12 <= pairs.len() {
        let Some(entry_len) = read_u64_le(&pairs, pos) else {
            break;
        };
        let entry_len = entry_len as usize;
        if entry_len < 4 || pos + 8 + entry_len > pairs.len() {
            break;
        }
        let Some(id) = read_u32_le(&pairs, pos + 8) else {
            break;
        };
        let value = &pairs[pos + 12..pos + 8 + entry_len];
        // APK Signature Scheme v2 (0x7109871a) or v3 (0xf05368c0)
        if id == 0x7109_871a || id == 0xf053_68c0 {
            parse_v2_v3_signers(value, out);
        }
        pos += 8 + entry_len;
    }
}

fn parse_v2_v3_signers(block: &[u8], out: &mut ScanResult) {
    let Some(signers_len) = read_u32_le(block, 0).map(|v| v as usize) else {
        return;
    };
    let Some(signers_slice) = block.get(4..4 + signers_len) else {
        return;
    };
    let mut s_pos = 0usize;
    while s_pos + 4 <= signers_slice.len() {
        let Some(signer_len) = read_u32_le(signers_slice, s_pos).map(|v| v as usize) else {
            break;
        };
        let Some(signer) = signers_slice.get(s_pos + 4..s_pos + 4 + signer_len) else {
            break;
        };
        s_pos += 4 + signer_len;

        // signer = [signed_data][...]
        let Some(signed_data_len) = read_u32_le(signer, 0).map(|v| v as usize) else {
            continue;
        };
        let Some(signed_data) = signer.get(4..4 + signed_data_len) else {
            continue;
        };
        // signed_data = [digests][certificates][...]
        let Some(digests_len) = read_u32_le(signed_data, 0).map(|v| v as usize) else {
            continue;
        };
        let certs_off = 4 + digests_len;
        let Some(certs_len) = read_u32_le(signed_data, certs_off).map(|v| v as usize) else {
            continue;
        };
        let Some(certs_slice) = signed_data.get(certs_off + 4..certs_off + 4 + certs_len) else {
            continue;
        };
        let mut c_pos = 0usize;
        while c_pos + 4 <= certs_slice.len() {
            let Some(cert_len) = read_u32_le(certs_slice, c_pos).map(|v| v as usize) else {
                break;
            };
            let Some(cert_der) = certs_slice.get(c_pos + 4..c_pos + 4 + cert_len) else {
                break;
            };
            if is_der_x509_certificate(cert_der, 0, cert_der.len()) {
                out.push_cert(sha1_upper_hex(cert_der));
            }
            c_pos += 4 + cert_len;
        }
    }
}

fn scan_zip_archive<R: Read + Seek>(reader: &mut R, depth: u8, out: &mut ScanResult) -> Result<(), String> {
    if depth > 2 {
        return Ok(());
    }

    // Attempt APK Signature Scheme v2/v3 extraction before borrowing reader for ZipArchive
    extract_x509_sha1s_from_apk_sig_block(reader, out);
    let _ = reader.seek(std::io::SeekFrom::Start(0));

    let mut archive = ZipArchive::new(reader)
        .map_err(|_| "File không phải gói nén .apk / .xapk / .apkm / .ipa hợp lệ.".to_string())?;

    let names: Vec<String> = (0..archive.len())
        .filter_map(|idx| archive.by_index(idx).ok().map(|f| f.name().to_string()))
        .collect();

    let mut priority_entries: Vec<String> = Vec::new();
    let mut dex_entries: Vec<String> = Vec::new();
    let mut cert_entries: Vec<String> = Vec::new();
    let mut nested_apks: Vec<String> = Vec::new();

    for name in names {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with("googleservice-info.plist")
            || lower.ends_with("google-services.json")
            || lower == "resources.arsc"
            || lower == "androidmanifest.xml"
            || (lower.starts_with("assets/") && lower.ends_with(".json"))
            || (lower.starts_with("payload/") && (lower.ends_with(".plist") || lower.ends_with(".json")))
        {
            priority_entries.push(name);
        } else if lower.starts_with("classes") && lower.ends_with(".dex") {
            dex_entries.push(name);
        } else if lower.starts_with("meta-inf/")
            && (lower.ends_with(".rsa") || lower.ends_with(".dsa") || lower.ends_with(".ec"))
        {
            cert_entries.push(name);
        } else if lower.ends_with(".apk") {
            nested_apks.push(name);
        }
    }

    // Prefer GoogleService-Info.plist and base.apk first
    priority_entries.sort_by_key(|n| {
        let lower = n.to_ascii_lowercase();
        if lower.ends_with("googleservice-info.plist") {
            0
        } else if lower.ends_with("google-services.json") {
            1
        } else {
            2
        }
    });
    nested_apks.sort_by_key(|n| {
        if n.to_ascii_lowercase().ends_with("base.apk") {
            0
        } else {
            1
        }
    });

    for cert_name in cert_entries {
        if let Ok(mut entry) = archive.by_name(&cert_name) {
            if entry.size() <= 512 * 1024 {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                if entry.read_to_end(&mut buf).is_ok() {
                    extract_x509_sha1s_from_pkcs7(&buf, out);
                }
            }
        }
    }

    for entry_name in priority_entries.iter().chain(dex_entries.iter()) {
        if let Ok(mut entry) = archive.by_name(entry_name) {
            if entry.size() > 40 * 1024 * 1024 {
                continue;
            }
            let mut buf = Vec::with_capacity(entry.size() as usize);
            if entry.read_to_end(&mut buf).is_ok() {
                collect_firebase_keys_in_bytes(&buf, out);
            }
        }
    }

    for apk_name in nested_apks {
        if let Ok(mut entry) = archive.by_name(&apk_name) {
            if entry.size() > 140 * 1024 * 1024 {
                continue;
            }
            let mut nested_bytes = Vec::with_capacity(entry.size() as usize);
            if entry.read_to_end(&mut nested_bytes).is_ok() {
                let mut cursor = Cursor::new(nested_bytes);
                let _ = scan_zip_archive(&mut cursor, depth + 1, out);
            }
        }
    }

    Ok(())
}

enum ProbeOutcome {
    Matched,
    Rejected,
    NetworkError(String),
}

async fn probe_project_config(
    client: &reqwest::Client,
    api_key: &str,
    headers: &[(&str, &str)],
) -> ProbeOutcome {
    let url = format!("{FIREBASE_PROJECT_CONFIG_URL}?key={api_key}");
    let mut req = client.get(&url);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() && body.contains(LOCKET_FIREBASE_PROJECT_ID) {
                ProbeOutcome::Matched
            } else {
                ProbeOutcome::Rejected
            }
        }
        Err(e) => ProbeOutcome::NetworkError(e.to_string()),
    }
}

async fn verify_key_candidate(
    client: &reqwest::Client,
    api_key: &str,
    android_certs: &[String],
) -> Result<Option<FirebaseKeyConfig>, String> {
    // 1. iOS Bundle ID restriction (most common for GoogleService-Info.plist / .ipa)
    match probe_project_config(
        client,
        api_key,
        &[("X-Ios-Bundle-Identifier", LOCKET_BUNDLE_ID)],
    )
    .await
    {
        ProbeOutcome::Matched => {
            return Ok(Some(FirebaseKeyConfig {
                api_key: api_key.to_string(),
                platform: "ios".to_string(),
                android_cert_sha1: None,
            }));
        }
        ProbeOutcome::NetworkError(e) => {
            return Err(format!(
                "Không thể kết nối tới Google Firebase để xác thực khóa ({e}). Vui lòng kiểm tra mạng."
            ));
        }
        ProbeOutcome::Rejected => {}
    }

    // 2. Android Package + SHA-1 signing certificate restriction (official Play Store APK/XAPK)
    for sha1 in android_certs {
        match probe_project_config(
            client,
            api_key,
            &[
                ("X-Android-Package", LOCKET_BUNDLE_ID),
                ("X-Android-Cert", sha1.as_str()),
            ],
        )
        .await
        {
            ProbeOutcome::Matched => {
                return Ok(Some(FirebaseKeyConfig {
                    api_key: api_key.to_string(),
                    platform: "android".to_string(),
                    android_cert_sha1: Some(sha1.clone()),
                }));
            }
            ProbeOutcome::NetworkError(e) => {
                return Err(format!(
                    "Không thể kết nối tới Google Firebase để xác thực khóa ({e}). Vui lòng kiểm tra mạng."
                ));
            }
            ProbeOutcome::Rejected => {}
        }
    }

    // 3. Unrestricted key fallback (still requires matching project locket-4252a)
    match probe_project_config(client, api_key, &[]).await {
        ProbeOutcome::Matched => Ok(Some(FirebaseKeyConfig {
            api_key: api_key.to_string(),
            platform: "ios".to_string(),
            android_cert_sha1: None,
        })),
        ProbeOutcome::NetworkError(e) => Err(format!(
            "Không thể kết nối tới Google Firebase để xác thực khóa ({e}). Vui lòng kiểm tra mạng."
        )),
        ProbeOutcome::Rejected => Ok(None),
    }
}

#[tauri::command]
pub fn load_session_json(app: AppHandle) -> Result<Option<String>, String> {
    let path = app_session_path(&app)?;
    if path.exists() {
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| format!("Failed reading session file: {e}"))?;
        return Ok(Some(raw));
    }

    if app_logged_out_marker(&app)?.exists() {
        return Ok(None);
    }

    if let Some(cli_session) = workspace_candidate(".keepframe-session.json") {
        let raw = std::fs::read_to_string(&cli_session)
            .map_err(|e| format!("Failed reading workspace session file: {e}"))?;
        return Ok(Some(raw));
    }

    Ok(None)
}

#[tauri::command]
pub fn save_session_json(app: AppHandle, json: String) -> Result<(), String> {
    let marker = app_logged_out_marker(&app)?;
    if marker.exists() {
        let _ = std::fs::remove_file(&marker);
    }
    let path = app_session_path(&app)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &json).map_err(|e| format!("Failed writing temp session: {e}"))?;
    restrict_sensitive_file_permissions(&tmp);
    std::fs::rename(&tmp, &path).map_err(|e| format!("Failed saving session: {e}"))?;
    restrict_sensitive_file_permissions(&path);
    Ok(())
}

#[tauri::command]
pub fn clear_session_json(app: AppHandle) -> Result<(), String> {
    let path = app_session_path(&app)?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Failed clearing session: {e}"))?;
    }
    let marker = app_logged_out_marker(&app)?;
    std::fs::write(&marker, "1").map_err(|e| format!("Failed writing logout marker: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn get_firebase_key_config(app: AppHandle) -> Result<Option<FirebaseKeyConfig>, String> {
    for env_name in ["KEEPFRAME_FIREBASE_API_KEY", "LOCKET_FIREBASE_API_KEY"] {
        if let Ok(val) = std::env::var(env_name) {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Ok(Some(FirebaseKeyConfig {
                    api_key: trimmed,
                    platform: "ios".to_string(),
                    android_cert_sha1: None,
                }));
            }
        }
    }

    if let Ok(cfg_path) = app_config_path(&app) {
        if cfg_path.exists() {
            if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(key) = parsed.get("firebaseApiKey").and_then(|v| v.as_str()) {
                        let trimmed = key.trim().to_string();
                        if !trimmed.is_empty() {
                            let platform = parsed
                                .get("firebaseKeyPlatform")
                                .and_then(|v| v.as_str())
                                .unwrap_or("ios")
                                .to_string();
                            let android_cert_sha1 = parsed
                                .get("firebaseAndroidCertSha1")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty());
                            return Ok(Some(FirebaseKeyConfig {
                                api_key: trimmed,
                                platform,
                                android_cert_sha1,
                            }));
                        }
                    }
                }
            }
        }
    }

    if let Some(env_path) = workspace_candidate(".env") {
        if let Ok(content) = std::fs::read_to_string(env_path) {
            for line in content.lines() {
                let trimmed = line.trim();
                for prefix in ["KEEPFRAME_FIREBASE_API_KEY=", "LOCKET_FIREBASE_API_KEY="] {
                    if let Some(rest) = trimmed.strip_prefix(prefix) {
                        let key = rest.trim().trim_matches('"').trim_matches('\'').to_string();
                        if !key.is_empty() {
                            return Ok(Some(FirebaseKeyConfig {
                                api_key: key,
                                platform: "ios".to_string(),
                                android_cert_sha1: None,
                            }));
                        }
                    }
                }
            }
        }
    }

    Ok(None)
}

#[tauri::command]
pub async fn save_firebase_api_key(
    app: AppHandle,
    http: State<'_, HttpState>,
    api_key: String,
) -> Result<FirebaseKeyConfig, String> {
    let valid = validate_firebase_api_key(&api_key)?;

    let verified = verify_key_candidate(&http.client, &valid, &[]).await?.ok_or_else(|| {
        "Khóa API này không được cấp quyền Firebase Auth cho Locket (locket-4252a). Nếu là khóa Android bị giới hạn chữ ký, hãy trích xuất trực tiếp từ file APK gốc.".to_string()
    })?;

    persist_firebase_key_config(&app, &verified)?;
    Ok(verified)
}

/// Locally scans an official Locket package (`.apk`, `.xapk`, `.apkm`, `.ipa`) or config file
/// (`GoogleService-Info.plist`, `google-services.json`), collects ALL `AIza...` candidates and
/// signing cert SHA-1 fingerprints, live-verifies each candidate against Locket's Firebase Auth
/// (`locket-4252a`), and persists only a verified working configuration.
#[tauri::command]
pub async fn extract_firebase_key_from_apk(
    app: AppHandle,
    http: State<'_, HttpState>,
    apk_path: String,
) -> Result<FirebaseKeyConfig, String> {
    let path_clone = apk_path.clone();
    let scan = tokio::task::spawn_blocking(move || -> Result<ScanResult, String> {
        let mut out = ScanResult::default();
        let lower = path_clone.to_ascii_lowercase();
        let is_plain_config = lower.ends_with(".plist")
            || lower.ends_with(".json")
            || lower.ends_with(".env")
            || lower.ends_with(".txt");

        if is_plain_config {
            let bytes = std::fs::read(&path_clone)
                .map_err(|e| format!("Không thể đọc file cấu hình đã chọn: {e}"))?;
            if bytes.len() > 20 * 1024 * 1024 {
                return Err("File cấu hình vượt quá dung lượng cho phép (20 MB).".to_string());
            }
            collect_firebase_keys_in_bytes(&bytes, &mut out);
            return Ok(out);
        }

        let mut file = File::open(&path_clone)
            .map_err(|e| format!("Không thể mở file đã chọn: {e}"))?;
        scan_zip_archive(&mut file, 0, &mut out)?;
        Ok(out)
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ đọc file: {e}"))??;

    if scan.keys.is_empty() {
        return Err(
            "Không tìm thấy Firebase API Key trong file đã chọn. Hãy chọn gói cài đặt Locket gốc (.apk, .xapk, .apkm, .ipa) hoặc GoogleService-Info.plist.".to_string(),
        );
    }

    for candidate in &scan.keys {
        if let Ok(valid_key) = validate_firebase_api_key(candidate) {
            if let Some(verified) =
                verify_key_candidate(&http.client, &valid_key, &scan.cert_sha1s).await?
            {
                persist_firebase_key_config(&app, &verified)?;
                return Ok(verified);
            }
        }
    }

    Err(format!(
        "Tìm thấy {} khóa nhưng không khóa nào xác thực được với Firebase Auth của Locket. Lưu ý: file APK mod đã ký lại chữ ký khác sẽ bị Google chặn (403) — hãy dùng APK gốc (APKMirror/APKPure), file .ipa / GoogleService-Info.plist, hoặc dán khóa hợp lệ.",
        scan.keys.len()
    ))
}

#[cfg(test)]
mod tests {
    use super::{
        collect_firebase_keys_in_bytes, extract_x509_sha1s_from_pkcs7, sha1_upper_hex,
        validate_firebase_api_key, ScanResult,
    };

    fn synthetic_test_key(suffix: &str) -> String {
        format!("{}{}{}", "AIza", "Sy_TestFixture_0123456789abcde", suffix)
    }

    #[test]
    fn validates_well_formed_key_and_rejects_invalid() {
        let key = synthetic_test_key("12345");
        assert_eq!(key.len(), 39);
        assert_eq!(validate_firebase_api_key(&format!("  {key}  ")).unwrap(), key);
        assert!(validate_firebase_api_key("short").is_err());
        assert!(validate_firebase_api_key("NOT_A_FIREBASE_KEY_01234567890123456789").is_err());
        assert!(validate_firebase_api_key("AIzaSyInvalid Space 0123456789abcdefghi").is_err());
    }

    #[test]
    fn collects_multiple_unique_keys_in_order_and_ignores_overlong() {
        let key1 = synthetic_test_key("11111");
        let key2 = synthetic_test_key("22222");
        let overlong = format!("{}EXTRA", synthetic_test_key("99999"));
        let mut payload = Vec::new();
        payload.extend_from_slice(b"\x00header\x00");
        payload.extend_from_slice(key1.as_bytes());
        payload.extend_from_slice(b"\x00dup\x00");
        payload.extend_from_slice(key1.as_bytes());
        payload.extend_from_slice(b"\x00bad\x00");
        payload.extend_from_slice(overlong.as_bytes());
        payload.extend_from_slice(b"\x00second\x00");
        payload.extend_from_slice(key2.as_bytes());
        payload.extend_from_slice(b"\x00");

        let mut scan = ScanResult::default();
        collect_firebase_keys_in_bytes(&payload, &mut scan);
        assert_eq!(scan.keys, vec![key1, key2]);
    }

    #[test]
    fn collects_utf16le_keys() {
        let key = synthetic_test_key("abcde");
        let mut payload = vec![0x00, 0x00];
        for b in key.bytes() {
            payload.push(b);
            payload.push(0x00);
        }
        payload.extend_from_slice(&[0x00, 0x00]);

        let mut scan = ScanResult::default();
        collect_firebase_keys_in_bytes(&payload, &mut scan);
        assert_eq!(scan.keys, vec![key]);
    }

    #[test]
    fn extracts_x509_sha1_from_der_pkcs7_wrapper() {
        fn der_tlv(tag: u8, content: &[u8]) -> Vec<u8> {
            let mut out = vec![tag];
            if content.len() < 128 {
                out.push(content.len() as u8);
            } else {
                let len = content.len();
                out.push(0x82);
                out.push((len >> 8) as u8);
                out.push((len & 0xFF) as u8);
            }
            out.extend_from_slice(content);
            out
        }

        let tbs = der_tlv(0x30, &[0x42u8; 70]);
        let alg = der_tlv(0x30, &[0x06, 0x03, 0x55, 0x04, 0x03]);
        let sig = der_tlv(0x03, &[0x00, 0xde, 0xad, 0xbe, 0xef]);
        let mut cert_inner = Vec::new();
        cert_inner.extend_from_slice(&tbs);
        cert_inner.extend_from_slice(&alg);
        cert_inner.extend_from_slice(&sig);
        let cert_der = der_tlv(0x30, &cert_inner);
        let expected_sha1 = sha1_upper_hex(&cert_der);

        // Wrap inside a mock PKCS#7 [0] context-specific constructed container inside a SEQUENCE
        let certs_ctx = der_tlv(0xA0, &cert_der);
        let pkcs7 = der_tlv(0x30, &certs_ctx);

        let mut scan = ScanResult::default();
        extract_x509_sha1s_from_pkcs7(&pkcs7, &mut scan);
        assert_eq!(scan.cert_sha1s, vec![expected_sha1]);
    }
}
