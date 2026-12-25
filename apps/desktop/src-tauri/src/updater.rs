use futures_util::StreamExt;
use reqwest::redirect::Policy;
use reqwest::Url;
use ring::digest::{Context, SHA256};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

use crate::windows::detect_platform_info;

const GITHUB_OWNER: &str = "leduc2404";
const GITHUB_REPO: &str = "keepframe";
const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/leduc2404/keepframe/releases/latest";
const MAX_INSTALLER_BYTES: u64 = 280 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES: usize = 256 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub install_channel: String,
    pub asset_name: Option<String>,
    pub asset_size_bytes: Option<u64>,
    pub can_auto_install: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateApplyResult {
    pub action: String,
    pub version: String,
    pub verified_sha256: String,
    pub downloaded_path: String,
    pub manual_command: Option<String>,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Clone, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
}

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(SemVer {
        major,
        minor,
        patch,
    })
}

fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

fn is_allowed_updater_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if !matches!(url.port(), None | Some(443)) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    let path = url.path();
    let repo_prefix = format!("/{GITHUB_OWNER}/{GITHUB_REPO}/");
    let api_prefix = format!("/repos/{GITHUB_OWNER}/{GITHUB_REPO}/");

    if lower == "api.github.com" {
        return path.starts_with(&api_prefix);
    }
    if lower == "github.com" {
        return path.starts_with(&repo_prefix);
    }
    lower == "objects.githubusercontent.com" || lower == "release-assets.githubusercontent.com"
}

fn build_updater_client() -> Result<reqwest::Client, String> {
    let policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many updater redirects");
        }
        if is_allowed_updater_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("Blocked updater redirect to untrusted host")
        }
    });

    reqwest::Client::builder()
        .use_rustls_tls()
        .redirect(policy)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .user_agent(format!(
            "Keepframe/{} (https://github.com/{}/{})",
            env!("CARGO_PKG_VERSION"),
            GITHUB_OWNER,
            GITHUB_REPO
        ))
        .build()
        .map_err(|e| format!("Không thể khởi tạo trình kiểm tra cập nhật: {e}"))
}

fn detect_install_channel() -> (&'static str, bool) {
    let info = detect_platform_info();
    match info.os.as_str() {
        "windows" => ("windows-nsis", true),
        "linux" if info.is_app_image => ("linux-appimage", true),
        "linux" => ("linux-deb", false),
        "macos" if std::env::consts::ARCH == "aarch64" => ("macos-aarch64", true),
        "macos" if std::env::consts::ARCH == "x86_64" => ("macos-x64", true),
        _ => ("other", false),
    }
}

#[allow(dead_code)]
fn resolve_enclosing_app_bundle(exe_path: &Path) -> Option<PathBuf> {
    let macos_dir = exe_path.parent()?;
    if macos_dir.file_name()?.to_str()? != "MacOS" {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name()?.to_str()? != "Contents" {
        return None;
    }
    let app_dir = contents_dir.parent()?;
    let ext = app_dir.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("app") {
        Some(app_dir.to_path_buf())
    } else {
        None
    }
}

fn select_asset_for_channel<'a>(
    assets: &'a [GitHubAsset],
    channel: &str,
) -> Option<&'a GitHubAsset> {
    match channel {
        "windows-nsis" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with("-setup.exe"))
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
            }),
        "linux-appimage" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".appimage")),
        "linux-deb" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".deb")),
        "macos-aarch64" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with("_aarch64.dmg"))
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with("_universal.dmg"))
            }),
        "macos-x64" => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with("_x64.dmg"))
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_ascii_lowercase().ends_with("_universal.dmg"))
            }),
        _ => None,
    }
}

fn parse_sha256_sums(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(raw_name) = parts.next() else {
            continue;
        };
        let clean_hash = hash.to_ascii_lowercase();
        let clean_name = raw_name.trim_start_matches('*');
        if clean_hash.len() == 64 && clean_hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            map.insert(clean_name.to_string(), clean_hash);
        }
    }
    map
}

fn encode_hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn sanitize_asset_filename(raw: &str) -> Result<String, String> {
    if raw.contains('/') || raw.contains('\\') {
        return Err("Tên tệp cập nhật không được chứa ký tự phân tách đường dẫn.".to_string());
    }
    if raw.is_empty()
        || raw == "."
        || raw == ".."
        || raw.contains("..")
        || !raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err("Tên tệp cập nhật không hợp lệ.".to_string());
    }
    Ok(raw.to_string())
}

fn updates_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Không thể xác định thư mục cache cập nhật: {e}"))?;
    let dir = base.join("updates");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Không thể tạo thư mục lưu bản cập nhật: {e}"))?;
    Ok(dir)
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    detail: impl Into<String>,
) {
    let percent = downloaded_bytes
        .saturating_mul(100)
        .checked_div(total_bytes)
        .unwrap_or(0)
        .min(100) as u8;
    let _ = app.emit(
        "updater:progress",
        UpdateProgressPayload {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            detail: detail.into(),
        },
    );
}

async fn fetch_latest_release(client: &reqwest::Client) -> Result<GitHubRelease, String> {
    let parsed = Url::parse(GITHUB_LATEST_RELEASE_API).map_err(|e| e.to_string())?;
    if !is_allowed_updater_url(&parsed) {
        return Err("URL kiểm tra cập nhật không hợp lệ.".to_string());
    }
    let resp = client
        .get(parsed)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Không thể kết nối GitHub Releases để kiểm tra cập nhật: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "GitHub Releases trả về mã HTTP {} khi kiểm tra cập nhật.",
            resp.status()
        ));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Không thể đọc thông tin bản phát hành mới: {e}"))?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("Phản hồi thông tin bản phát hành vượt giới hạn an toàn.".to_string());
    }
    serde_json::from_slice::<GitHubRelease>(&bytes)
        .map_err(|e| format!("Dữ liệu GitHub Release không hợp lệ: {e}"))
}

#[tauri::command]
pub async fn check_for_app_update() -> Result<UpdateCheckResult, String> {
    let client = build_updater_client()?;
    let release = fetch_latest_release(&client).await?;
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&current_version, &latest_version);
    let (channel, can_auto_install) = detect_install_channel();
    let matched_asset = select_asset_for_channel(&release.assets, channel);

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        has_update,
        release_url: release.html_url,
        release_notes: release.body.unwrap_or_default(),
        published_at: release.published_at,
        install_channel: channel.to_string(),
        asset_name: matched_asset.map(|a| a.name.clone()),
        asset_size_bytes: matched_asset.map(|a| a.size),
        can_auto_install: can_auto_install && matched_asset.is_some(),
    })
}

async fn download_sha256_sums(
    client: &reqwest::Client,
    release: &GitHubRelease,
) -> Result<HashMap<String, String>, String> {
    let sums_asset = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
        .ok_or_else(|| {
            "Bản phát hành không có tệp SHA256SUMS.txt nên hủy cập nhật để đảm bảo toàn vẹn."
                .to_string()
        })?;

    let sums_url = Url::parse(&sums_asset.browser_download_url)
        .map_err(|e| format!("URL SHA256SUMS.txt không hợp lệ: {e}"))?;
    if !is_allowed_updater_url(&sums_url) {
        return Err("Chặn tải SHA256SUMS.txt từ nguồn ngoài GitHub chính thức.".to_string());
    }

    let resp = client
        .get(sums_url)
        .send()
        .await
        .map_err(|e| format!("Không thể tải SHA256SUMS.txt: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} khi tải SHA256SUMS.txt.", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi đọc SHA256SUMS.txt: {e}"))?;
    if bytes.len() > MAX_CHECKSUMS_BYTES {
        return Err("Tệp SHA256SUMS.txt vượt giới hạn an toàn.".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);
    Ok(parse_sha256_sums(&text))
}

#[tauri::command]
pub async fn download_and_apply_update(app: AppHandle) -> Result<UpdateApplyResult, String> {
    let client = build_updater_client()?;
    emit_progress(
        &app,
        "checking",
        0,
        0,
        "Đang kiểm tra tệp phát hành và SHA-256...",
    );

    let release = fetch_latest_release(&client).await?;
    let current_version = env!("CARGO_PKG_VERSION");
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();

    if !is_newer_version(current_version, &latest_version) {
        return Err(format!(
            "Bạn đang dùng phiên bản mới nhất (v{current_version})."
        ));
    }

    let (channel, _) = detect_install_channel();
    let asset = select_asset_for_channel(&release.assets, channel).ok_or_else(|| {
        format!("Không tìm thấy gói cài đặt phù hợp cho kênh '{channel}' trong bản phát hành v{latest_version}.")
    })?;
    let safe_name = sanitize_asset_filename(&asset.name)?;
    let sums = download_sha256_sums(&client, &release).await?;
    let expected_sha256 = sums.get(&safe_name).cloned().ok_or_else(|| {
        format!("Không tìm thấy mã SHA-256 cho '{safe_name}' trong SHA256SUMS.txt.")
    })?;

    let download_url = Url::parse(&asset.browser_download_url)
        .map_err(|e| format!("URL tải bản cập nhật không hợp lệ: {e}"))?;
    if !is_allowed_updater_url(&download_url) {
        return Err("Chặn tải gói cập nhật từ nguồn ngoài GitHub chính thức.".to_string());
    }

    let resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Tải gói cập nhật thất bại: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} khi tải gói cập nhật.", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(asset.size);
    if total_bytes > MAX_INSTALLER_BYTES {
        return Err("Gói cập nhật vượt quá giới hạn dung lượng an toàn (280 MB).".to_string());
    }

    let cache_dir = updates_cache_dir(&app)?;
    let final_dest = cache_dir.join(&safe_name);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp_dest = cache_dir.join(format!("{safe_name}.{stamp}.part"));

    let mut file = tokio::fs::File::create(&tmp_dest)
        .await
        .map_err(|e| format!("Không thể tạo file tạm cập nhật: {e}"))?;

    let mut hasher = Context::new(&SHA256);
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 255;
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&tmp_dest).await;
                return Err(format!("Lỗi tải luồng dữ liệu cập nhật: {e}"));
            }
        };
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_INSTALLER_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_dest).await;
            return Err("Gói cập nhật vượt quá giới hạn dung lượng an toàn (280 MB).".to_string());
        }
        hasher.update(&chunk);
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_dest).await;
            return Err(format!("Không thể ghi file cập nhật: {e}"));
        }
        let pct = downloaded
            .saturating_mul(100)
            .checked_div(total_bytes)
            .unwrap_or(0)
            .min(100) as u8;
        if pct != last_pct {
            last_pct = pct;
            emit_progress(
                &app,
                "downloading",
                downloaded,
                total_bytes,
                format!("Đang tải {safe_name} ({pct}%)..."),
            );
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&tmp_dest).await;
        return Err(format!("Không thể đồng bộ dữ liệu file cập nhật: {e}"));
    }
    drop(file);

    emit_progress(
        &app,
        "verifying",
        downloaded,
        total_bytes.max(downloaded),
        "Đang đối chiếu chữ ký băm SHA-256...",
    );

    let actual_sha256 = encode_hex_lower(hasher.finish().as_ref());
    if actual_sha256 != expected_sha256 {
        let _ = tokio::fs::remove_file(&tmp_dest).await;
        return Err(
            "Xác thực SHA-256 thất bại! Gói tải về không khớp SHA256SUMS.txt và đã bị xóa an toàn."
                .to_string(),
        );
    }

    tokio::fs::rename(&tmp_dest, &final_dest)
        .await
        .map_err(|e| format!("Không thể hoàn tất tệp cập nhật: {e}"))?;

    emit_progress(
        &app,
        "applying",
        downloaded,
        total_bytes.max(downloaded),
        "SHA-256 hợp lệ — đang chuẩn bị áp dụng bản cập nhật...",
    );

    apply_verified_installer(&app, channel, &final_dest, &latest_version, &actual_sha256)
}

fn apply_verified_installer(
    app: &AppHandle,
    channel: &str,
    verified_file: &Path,
    version: &str,
    verified_sha256: &str,
) -> Result<UpdateApplyResult, String> {
    #[cfg(target_os = "windows")]
    {
        let _ = channel;
        let path_str = verified_file.to_string_lossy().to_string();
        let lower = path_str.to_ascii_lowercase();
        let spawn_res = if lower.ends_with(".msi") {
            std::process::Command::new("msiexec").args(["/i", &path_str]).spawn()
        } else {
            std::process::Command::new(verified_file).spawn()
        };
        spawn_res.map_err(|e| format!("Không thể khởi chạy trình cài đặt bản mới: {e}"))?;

        let app_clone = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(750));
            app_clone.exit(0);
        });

        Ok(UpdateApplyResult {
            action: "installer_launched".to_string(),
            version: version.to_string(),
            verified_sha256: verified_sha256.to_string(),
            downloaded_path: path_str,
            manual_command: None,
            message: format!(
                "Đã xác thực SHA-256 và mở trình cài đặt Keepframe v{version}. Ứng dụng sẽ tự đóng để hoàn tất nâng cấp."
            ),
        })
    }

    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        if channel == "linux-appimage" {
            if let Ok(target_raw) = std::env::var("APPIMAGE") {
                let target_trimmed = target_raw.trim();
                if !target_trimmed.is_empty() {
                    let target_path = PathBuf::from(target_trimmed);
                    if let Some(parent) = target_path.parent() {
                        let staged = parent.join(format!(".keepframe-update-{version}.AppImage"));
                        let backup = parent.join(format!(
                            "{}.bak",
                            target_path
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("Keepframe.AppImage")
                        ));
                        std::fs::copy(verified_file, &staged).map_err(|e| {
                            format!("Không thể sao chép AppImage sang thư mục đích: {e}")
                        })?;
                        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755))
                            .map_err(|e| format!("Không thể cấp quyền thực thi AppImage: {e}"))?;
                        let _ = std::fs::copy(&target_path, &backup);
                        if let Err(e) = std::fs::rename(&staged, &target_path) {
                            let _ = std::fs::remove_file(&staged);
                            let _ = std::fs::remove_file(&backup);
                            return Err(format!("Không thể thay thế file AppImage: {e}"));
                        }
                        let _ = std::fs::remove_file(&backup);

                        let _ = std::process::Command::new(&target_path).spawn();
                        let app_clone = app.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_millis(650));
                            app_clone.exit(0);
                        });

                        return Ok(UpdateApplyResult {
                            action: "appimage_restarted".to_string(),
                            version: version.to_string(),
                            verified_sha256: verified_sha256.to_string(),
                            downloaded_path: target_path.to_string_lossy().to_string(),
                            manual_command: None,
                            message: format!(
                                "Đã xác thực SHA-256, thay thế AppImage và khởi động lại Keepframe v{version}!"
                            ),
                        });
                    }
                }
            }
        }

        // Ubuntu .deb or fallback: present verified package + exact apt install command
        let path_str = verified_file.to_string_lossy().to_string();
        let cmd = format!("sudo apt install \"{}\"", path_str.replace('"', "\\\""));
        Ok(UpdateApplyResult {
            action: "manual_deb".to_string(),
            version: version.to_string(),
            verified_sha256: verified_sha256.to_string(),
            downloaded_path: path_str,
            manual_command: Some(cmd),
            message: format!(
                "Đã tải & xác thực SHA-256 gói Keepframe v{version} (.deb). Hãy chạy lệnh cài đặt bên dưới trong Terminal để hoàn tất."
            ),
        })
    }

    #[cfg(target_os = "macos")]
    {
        let _ = channel;
        let dmg_str = verified_file.to_string_lossy().to_string();

        // Try silent in-place .app swap when installed inside a writable folder (e.g. /Applications).
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(current_app) = resolve_enclosing_app_bundle(&exe_path) {
                let current_str = current_app.to_string_lossy();
                if !current_str.starts_with("/Volumes/") {
                    if let Some(parent) = current_app.parent() {
                        let stamp = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis())
                            .unwrap_or(0);
                        let probe = parent.join(format!(".keepframe-write-probe-{stamp}"));
                        let writable = std::fs::write(&probe, b"ok").is_ok();
                        let _ = std::fs::remove_file(&probe);

                        if writable {
                            let mount_dir =
                                std::env::temp_dir().join(format!("keepframe_dmg_{stamp}"));
                            if std::fs::create_dir_all(&mount_dir).is_ok() {
                                let attached = std::process::Command::new("/usr/bin/hdiutil")
                                    .args([
                                        "attach",
                                        "-nobrowse",
                                        "-readonly",
                                        "-mountpoint",
                                        &mount_dir.to_string_lossy(),
                                        &dmg_str,
                                    ])
                                    .output()
                                    .map(|o| o.status.success())
                                    .unwrap_or(false);

                                if attached {
                                    let mounted_app = std::fs::read_dir(&mount_dir)
                                        .ok()
                                        .and_then(|rd| {
                                            rd.flatten()
                                                .map(|e| e.path())
                                                .find(|p| {
                                                    p.extension()
                                                        .and_then(|s| s.to_str())
                                                        .map(|ext| ext.eq_ignore_ascii_case("app"))
                                                        .unwrap_or(false)
                                                })
                                        });

                                    if let Some(src_app) = mounted_app {
                                        let staged = parent
                                            .join(format!(".Keepframe-update-{version}.app"));
                                        let backup = parent
                                            .join(format!(".Keepframe-backup-{stamp}.app"));
                                        let _ = std::fs::remove_dir_all(&staged);
                                        let copied = std::process::Command::new("/usr/bin/ditto")
                                            .arg(&src_app)
                                            .arg(&staged)
                                            .status()
                                            .map(|s| s.success())
                                            .unwrap_or(false);

                                        let detach = std::process::Command::new("/usr/bin/hdiutil")
                                            .args(["detach", &mount_dir.to_string_lossy(), "-quiet"])
                                            .status();
                                        if !matches!(detach, Ok(s) if s.success()) {
                                            let _ = std::process::Command::new("/usr/bin/hdiutil")
                                                .args(["detach", &mount_dir.to_string_lossy(), "-force"])
                                                .status();
                                        }
                                        let _ = std::fs::remove_dir(&mount_dir);

                                        if copied {
                                            let _ = std::process::Command::new("/usr/bin/xattr")
                                                .args(["-dr", "com.apple.quarantine"])
                                                .arg(&staged)
                                                .status();
                                            let _ = std::fs::remove_dir_all(&backup);
                                            if std::fs::rename(&current_app, &backup).is_ok() {
                                                if std::fs::rename(&staged, &current_app).is_ok() {
                                                    let _ = std::fs::remove_dir_all(&backup);
                                                    let relaunch_target = current_app.clone();
                                                    let app_clone = app.clone();
                                                    std::thread::spawn(move || {
                                                        let _ = std::process::Command::new(
                                                            "/usr/bin/open",
                                                        )
                                                        .args(["-n"])
                                                        .arg(&relaunch_target)
                                                        .spawn();
                                                        std::thread::sleep(Duration::from_millis(650));
                                                        app_clone.exit(0);
                                                    });
                                                    return Ok(UpdateApplyResult {
                                                        action: "macos_restarted".to_string(),
                                                        version: version.to_string(),
                                                        verified_sha256: verified_sha256.to_string(),
                                                        downloaded_path: current_app
                                                            .to_string_lossy()
                                                            .to_string(),
                                                        manual_command: None,
                                                        message: format!(
                                                            "Đã xác thực SHA-256, thay thế Keepframe.app và khởi động lại v{version}!"
                                                        ),
                                                    });
                                                }
                                                let _ = std::fs::rename(&backup, &current_app);
                                            }
                                            let _ = std::fs::remove_dir_all(&staged);
                                        }
                                    } else {
                                        let _ = std::process::Command::new("/usr/bin/hdiutil")
                                            .args(["detach", &mount_dir.to_string_lossy(), "-force"])
                                            .status();
                                        let _ = std::fs::remove_dir(&mount_dir);
                                    }
                                } else {
                                    let _ = std::fs::remove_dir(&mount_dir);
                                }
                            }
                        }
                    }
                }
            }
        }

        // Safe fallback: open the verified DMG so user can drag Keepframe.app into Applications.
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(verified_file)
            .spawn();
        Ok(UpdateApplyResult {
            action: "dmg_opened".to_string(),
            version: version.to_string(),
            verified_sha256: verified_sha256.to_string(),
            downloaded_path: dmg_str,
            manual_command: None,
            message: format!(
                "Đã tải & xác thực SHA-256 gói Keepframe v{version} (.dmg). Hãy kéo Keepframe.app vào thư mục Applications để hoàn tất cập nhật."
            ),
        })
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = (app, channel);
        Ok(UpdateApplyResult {
            action: "downloaded".to_string(),
            version: version.to_string(),
            verified_sha256: verified_sha256.to_string(),
            downloaded_path: verified_file.to_string_lossy().to_string(),
            manual_command: None,
            message: format!("Đã tải và xác thực SHA-256 bản cập nhật v{version}."),
        })
    }
}

/// Safely opens the local updates cache directory in the OS file explorer (never arbitrary paths).
#[tauri::command]
pub fn open_updates_cache_folder(app: AppHandle) -> Result<(), String> {
    let dir = updates_cache_dir(&app)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Không thể mở thư mục cập nhật: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Không thể mở thư mục cập nhật: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Không thể mở thư mục cập nhật: {e}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = dir;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(is_newer_version("1.1.0", "2.0.0"));
        assert!(is_newer_version("v1.0.0", "v1.1.0"));
        assert!(is_newer_version("1.1.0", "1.1.1"));
        assert!(!is_newer_version("2.0.0", "2.0.0"));
        assert!(!is_newer_version("2.0.0", "1.9.9"));
        assert!(!is_newer_version("invalid", "2.0.0"));
    }

    #[test]
    fn updater_url_allowlist_blocks_untrusted_origins() {
        assert!(is_allowed_updater_url(
            &Url::parse("https://api.github.com/repos/leduc2404/keepframe/releases/latest")
                .unwrap()
        ));
        assert!(is_allowed_updater_url(
            &Url::parse("https://github.com/leduc2404/keepframe/releases/download/v2.0.0/SHA256SUMS.txt")
                .unwrap()
        ));
        assert!(is_allowed_updater_url(
            &Url::parse("https://objects.githubusercontent.com/github-production-release-asset/123")
                .unwrap()
        ));

        let blocked = [
            "http://github.com/leduc2404/keepframe/releases/latest",
            "https://github.com/other/repo/releases/download/v1/evil.exe",
            "https://api.github.com/repos/other/repo/releases/latest",
            "https://evil.example/Keepframe.exe",
            "https://127.0.0.1/latest.json",
        ];
        for raw in blocked {
            assert!(
                !is_allowed_updater_url(&Url::parse(raw).unwrap()),
                "Expected updater URL to be blocked: {raw}"
            );
        }
    }

    #[test]
    fn parses_sha256_sums_and_selects_platform_assets() {
        let sample = "\
053adcdd9fac86215a2a41e8ef0b287f4d789c6d70f88dbe6c5b6fee864731dd  Keepframe_2.0.0_x64-setup.exe\n\
207985fa8ed7cb8c140b7e3a8f86f0c899330347be9d1010d9b918dade54e6b5 *Keepframe_2.0.0_amd64.deb\n\
not-a-hash  ignored.bin\n";
        let map = parse_sha256_sums(sample);
        assert_eq!(map.len(), 2);
        assert_eq!(
            map.get("Keepframe_2.0.0_x64-setup.exe").map(String::as_str),
            Some("053adcdd9fac86215a2a41e8ef0b287f4d789c6d70f88dbe6c5b6fee864731dd")
        );
        assert_eq!(
            map.get("Keepframe_2.0.0_amd64.deb").map(String::as_str),
            Some("207985fa8ed7cb8c140b7e3a8f86f0c899330347be9d1010d9b918dade54e6b5")
        );

        let assets = vec![
            GitHubAsset {
                name: "Keepframe_2.0.0_x64-setup.exe".into(),
                browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.0.0/Keepframe_2.0.0_x64-setup.exe".into(),
                size: 5_000_000,
            },
            GitHubAsset {
                name: "Keepframe_2.0.0_amd64.deb".into(),
                browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.0.0/Keepframe_2.0.0_amd64.deb".into(),
                size: 9_000_000,
            },
            GitHubAsset {
                name: "Keepframe_2.0.0_amd64.AppImage".into(),
                browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.0.0/Keepframe_2.0.0_amd64.AppImage".into(),
                size: 150_000_000,
            },
        ];
        assert_eq!(
            select_asset_for_channel(&assets, "windows-nsis").map(|a| a.name.as_str()),
            Some("Keepframe_2.0.0_x64-setup.exe")
        );
        assert_eq!(
            select_asset_for_channel(&assets, "linux-deb").map(|a| a.name.as_str()),
            Some("Keepframe_2.0.0_amd64.deb")
        );
        assert_eq!(
            select_asset_for_channel(&assets, "linux-appimage").map(|a| a.name.as_str()),
            Some("Keepframe_2.0.0_amd64.AppImage")
        );
    }

    #[test]
    fn sanitizes_release_asset_names_strictly() {
        assert_eq!(
            sanitize_asset_filename("Keepframe_2.0.0_x64-setup.exe").unwrap(),
            "Keepframe_2.0.0_x64-setup.exe"
        );
        assert!(sanitize_asset_filename("../evil.exe").is_err());
        assert!(sanitize_asset_filename("bad file name.exe").is_err());
    }

    #[test]
    fn selects_macos_dmg_assets_and_resolves_app_bundle() {
        let assets = vec![
            GitHubAsset {
                name: "Keepframe_2.1.0_aarch64.dmg".into(),
                browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.1.0/Keepframe_2.1.0_aarch64.dmg".into(),
                size: 8_000_000,
            },
            GitHubAsset {
                name: "Keepframe_2.1.0_x64.dmg".into(),
                browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.1.0/Keepframe_2.1.0_x64.dmg".into(),
                size: 8_500_000,
            },
        ];
        assert_eq!(
            select_asset_for_channel(&assets, "macos-aarch64").map(|a| a.name.as_str()),
            Some("Keepframe_2.1.0_aarch64.dmg")
        );
        assert_eq!(
            select_asset_for_channel(&assets, "macos-x64").map(|a| a.name.as_str()),
            Some("Keepframe_2.1.0_x64.dmg")
        );

        let fallback = vec![GitHubAsset {
            name: "Keepframe_2.1.0_universal.dmg".into(),
            browser_download_url: "https://github.com/leduc2404/keepframe/releases/download/v2.1.0/Keepframe_2.1.0_universal.dmg".into(),
            size: 16_000_000,
        }];
        assert_eq!(
            select_asset_for_channel(&fallback, "macos-aarch64").map(|a| a.name.as_str()),
            Some("Keepframe_2.1.0_universal.dmg")
        );
        assert_eq!(
            resolve_enclosing_app_bundle(Path::new("/Applications/Keepframe.app/Contents/MacOS/Keepframe")),
            Some(PathBuf::from("/Applications/Keepframe.app"))
        );
        assert_eq!(
            resolve_enclosing_app_bundle(Path::new("/usr/local/bin/keepframe")),
            None
        );
    }
}
