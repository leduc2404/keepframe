use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use crate::http::{validate_allowed_media_url, HttpState};

const TARGET_VIDEO_BYTES: f64 = 5_650_000.0;
const MAX_INPUT_IMAGE_BYTES: usize = 32 * 1024 * 1024;
const MAX_INPUT_VIDEO_BYTES: u64 = 512 * 1024 * 1024;
const MAX_REMOTE_MEDIA_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressProgressPayload {
    pub percent: u8,
    pub label: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressedVideoResult {
    pub video_base64: String,
    pub thumbnail_base64: String,
    pub size_bytes: usize,
    pub duration_sec: f64,
    pub codec: String,
}

fn resolve_ffmpeg_bin() -> String {
    if let Ok(custom) = std::env::var("KEEPFRAME_FFMPEG_PATH") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() && Path::new(trimmed).exists() {
            return trimmed.to_string();
        }
    }

    #[cfg(target_os = "windows")]
    let candidates: &[&str] = &[r"C:\ffmpeg\bin\ffmpeg.exe"];

    #[cfg(target_os = "linux")]
    let candidates: &[&str] = &["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/snap/bin/ffmpeg"];

    #[cfg(target_os = "macos")]
    let candidates: &[&str] = &[
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/usr/bin/ffmpeg",
    ];

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let candidates: &[&str] = &[];

    for candidate in candidates {
        if Path::new(candidate).exists() {
            return (*candidate).to_string();
        }
    }

    "ffmpeg".to_string()
}

fn format_ffmpeg_missing_error(ffmpeg_bin: &str, err: &std::io::Error) -> String {
    #[cfg(target_os = "linux")]
    {
        format!(
            "Không thể chạy FFmpeg ({ffmpeg_bin}): {err}. Trên Ubuntu/Debian, hãy cài đặt bằng lệnh: sudo apt install ffmpeg"
        )
    }
    #[cfg(target_os = "macos")]
    {
        format!(
            "Không thể chạy FFmpeg ({ffmpeg_bin}): {err}. Trên macOS, hãy cài đặt bằng lệnh: brew install ffmpeg"
        )
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        format!(
            "Không thể chạy FFmpeg ({ffmpeg_bin}): {err}. Hãy cài FFmpeg vào PATH hoặc đặt tại C:\\ffmpeg\\bin\\ffmpeg.exe."
        )
    }
}

/// Sanitizes a suggested filename before passing it to the OS Save Dialog so no path
/// separators (POSIX `/` or Windows `\`), traversal sequences, or control characters can
/// influence the default target on any OS.
fn sanitize_suggested_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("locket_media.webp");
    let cleaned: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    let trimmed = cleaned.trim_matches('.');
    if trimmed.is_empty() {
        "locket_media.webp".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn validate_video_input_path(path: &Path) -> Result<PathBuf, String> {
    let canonical =
        std::fs::canonicalize(path).map_err(|e| format!("Không tìm thấy file video hợp lệ: {e}"))?;
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("Không thể kiểm tra file video: {e}"))?;
    if !meta.is_file() {
        return Err("Đường dẫn đã chọn không phải tệp video hợp lệ.".to_string());
    }
    if meta.len() == 0 {
        return Err("File video rỗng.".to_string());
    }
    if meta.len() > MAX_INPUT_VIDEO_BYTES {
        return Err("File video vượt quá giới hạn tối đa 512 MB.".to_string());
    }
    Ok(canonical)
}

/// Decodes PNG/JPEG bytes and encodes them as real lossy WebP via libwebp.
/// Used automatically on WebKit (WebKitGTK on Ubuntu & WKWebView on macOS), where
/// `canvas.toBlob("image/webp")` silently falls back to uncompressed PNG.
fn transcode_image_bytes_to_webp(input_bytes: &[u8], quality: f32) -> Result<Vec<u8>, String> {
    if input_bytes.is_empty() {
        return Err("Dữ liệu ảnh đầu vào rỗng.".to_string());
    }
    if input_bytes.len() > MAX_INPUT_IMAGE_BYTES {
        return Err("Ảnh đầu vào vượt quá giới hạn 32 MB.".to_string());
    }

    let img = image::load_from_memory(input_bytes)
        .map_err(|e| format!("Không thể giải mã ảnh đầu vào: {e}"))?;
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return Err("Kích thước ảnh không hợp lệ.".to_string());
    }

    let clamped_quality = if quality.is_finite() {
        quality.clamp(10.0, 100.0)
    } else {
        88.0
    };
    let encoder = webp::Encoder::from_rgba(rgba.as_raw(), width, height);
    let encoded = encoder.encode(clamped_quality);
    if encoded.is_empty() {
        return Err("Bộ mã hóa WebP trả về dữ liệu rỗng.".to_string());
    }
    Ok(encoded.to_vec())
}

#[tauri::command]
pub async fn encode_image_to_webp(
    image_base64: String,
    quality: Option<f32>,
) -> Result<String, String> {
    let q = quality.unwrap_or(88.0);
    tokio::task::spawn_blocking(move || {
        let raw = BASE64
            .decode(image_base64.trim())
            .map_err(|e| format!("Không thể giải mã base64 ảnh: {e}"))?;
        let webp_bytes = transcode_image_bytes_to_webp(&raw, q)?;
        Ok(BASE64.encode(&webp_bytes))
    })
    .await
    .map_err(|e| format!("Lỗi luồng nén ảnh WebP: {e}"))?
}

fn parse_duration_seconds(stderr: &str) -> f64 {
    if let Some(pos) = stderr.find("Duration:") {
        let rest = &stderr[pos + 9..];
        let trimmed = rest.trim_start();
        let token = trimmed.split(',').next().unwrap_or("").trim();
        let parts: Vec<&str> = token.split(':').collect();
        if parts.len() == 3 {
            let h = parts[0].parse::<f64>().unwrap_or(0.0);
            let m = parts[1].parse::<f64>().unwrap_or(0.0);
            let s = parts[2].parse::<f64>().unwrap_or(0.0);
            return (h * 3600.0 + m * 60.0 + s).max(1.0);
        }
    }
    10.0
}

fn parse_progress_seconds(line: &str) -> Option<f64> {
    let idx = line.find("time=")?;
    let rest = &line[idx + 5..];
    let token = rest.split_whitespace().next()?;
    let parts: Vec<&str> = token.split(':').collect();
    if parts.len() == 3 {
        let h = parts[0].parse::<f64>().ok()?;
        let m = parts[1].parse::<f64>().ok()?;
        let s = parts[2].parse::<f64>().ok()?;
        return Some(h * 3600.0 + m * 60.0 + s);
    }
    None
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub available: bool,
    pub path: String,
    pub supports_hevc: bool,
}

async fn has_hevc_encoder(ffmpeg_bin: &str) -> bool {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.arg("-encoders")
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    match cmd.output().await {
        Ok(o) => String::from_utf8_lossy(&o.stdout).contains("libx265"),
        Err(_) => false,
    }
}

/// Checks whether FFmpeg is installed and reachable on this machine so Studio can adapt cleanly.
#[tauri::command]
pub async fn check_ffmpeg_status() -> FfmpegStatus {
    let bin = resolve_ffmpeg_bin();
    let mut cmd = Command::new(&bin);
    cmd.arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);

    let available = matches!(cmd.status().await, Ok(st) if st.success());
    let supports_hevc = if available {
        has_hevc_encoder(&bin).await
    } else {
        false
    };
    FfmpegStatus {
        available,
        path: bin,
        supports_hevc,
    }
}

/// Opens the native OS file picker inside Rust (preventing untrusted WebView code from
/// passing arbitrary paths/FFmpeg flags) and compresses the user-selected video < 6 MB.
#[tauri::command]
pub async fn pick_and_compress_video_for_locket(
    app: AppHandle,
    priority: Option<String>,
) -> Result<Option<CompressedVideoResult>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Chọn video cần nén (< 6 MB) cho Locket")
        .add_filter("Video", &["mp4", "mov", "mkv", "webm", "avi", "m4v"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });

    let Some(picked_file) = rx.await.map_err(|_| "Hộp thoại chọn video đã bị hủy.".to_string())?
    else {
        return Ok(None);
    };
    let raw_path = picked_file
        .into_path()
        .map_err(|e| format!("Không thể truy cập đường dẫn video đã chọn: {e}"))?;
    let canonical = validate_video_input_path(&raw_path)?;
    let input_path = canonical.to_string_lossy().to_string();

    let ffmpeg = resolve_ffmpeg_bin();

    let _ = app.emit(
        "media:compress-progress",
        CompressProgressPayload {
            percent: 2,
            label: "Đang phân tích video...".into(),
        },
    );

    let probe = Command::new(&ffmpeg)
        .args(["-i", &input_path])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| format_ffmpeg_missing_error(&ffmpeg, &e))?;

    let probe_err = String::from_utf8_lossy(&probe.stderr);
    let duration = parse_duration_seconds(&probe_err);
    let has_audio = probe_err.contains("Audio:");

    let total_kbps = (TARGET_VIDEO_BYTES * 8.0 / duration) / 1000.0;
    let norm_p = priority.unwrap_or_else(|| "balanced".into()).to_lowercase();

    let audio_kbps: u32 = if !has_audio {
        0
    } else if norm_p == "audio" || norm_p == "music" {
        if duration > 300.0 {
            64
        } else if duration > 120.0 {
            96
        } else if duration > 45.0 {
            128
        } else {
            160
        }
    } else if norm_p == "video" || norm_p == "resolution" {
        if duration > 300.0 {
            24
        } else if duration > 120.0 {
            32
        } else if duration > 45.0 {
            48
        } else {
            64
        }
    } else if duration > 300.0 {
        32
    } else if duration > 120.0 {
        64
    } else if duration > 45.0 {
        96
    } else {
        128
    };

    let (fps_target, mux_overhead): (Option<u32>, f64) = if duration > 300.0 {
        (Some(24), 0.88)
    } else if duration > 120.0 {
        (Some(30), 0.91)
    } else {
        (None, 0.94)
    };

    let gop = fps_target.unwrap_or(30) * 2;
    let net_kbps = total_kbps * mux_overhead;
    let video_kbps = ((net_kbps as i64) - (audio_kbps as i64)).clamp(35, 4000) as u32;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp_dir = std::env::temp_dir();
    let out_video = tmp_dir.join(format!("keepframe_out_{stamp}.mp4"));
    let out_thumb = tmp_dir.join(format!("keepframe_thumb_{stamp}.webp"));
    let out_thumb_png = tmp_dir.join(format!("keepframe_thumb_{stamp}.png"));

    let use_hevc = has_hevc_encoder(&ffmpeg).await;
    let codec_name = if use_hevc { "hevc" } else { "h264" };
    let preset = if duration > 180.0 { "veryfast" } else { "fast" };

    let mut args: Vec<String> = vec!["-y".into(), "-i".into(), input_path];
    if use_hevc {
        args.extend([
            "-c:v".into(),
            "libx265".into(),
            "-tag:v".into(),
            "hvc1".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-preset".into(),
            preset.into(),
            "-b:v".into(),
            format!("{video_kbps}k"),
            "-maxrate".into(),
            format!("{video_kbps}k"),
            "-bufsize".into(),
            format!("{}k", (video_kbps as f64 * 1.2) as u32),
            "-g".into(),
            gop.to_string(),
            "-keyint_min".into(),
            (gop / 2).to_string(),
            "-x265-params".into(),
            "no-open-gop=1:repeat-headers=1".into(),
            "-vf".into(),
            "scale=trunc(iw/2)*2:trunc(ih/2)*2".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    } else {
        args.extend([
            "-c:v".into(),
            "libx264".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-preset".into(),
            preset.into(),
            "-b:v".into(),
            format!("{video_kbps}k"),
            "-maxrate".into(),
            format!("{video_kbps}k"),
            "-bufsize".into(),
            format!("{}k", (video_kbps as f64 * 1.8) as u32),
            "-g".into(),
            gop.to_string(),
            "-keyint_min".into(),
            (gop / 2).to_string(),
            "-vf".into(),
            "scale=trunc(iw/2)*2:trunc(ih/2)*2".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    }

    if let Some(fps) = fps_target {
        args.extend(["-r".into(), fps.to_string()]);
    }

    if has_audio {
        args.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            format!("{audio_kbps}k"),
        ]);
    } else {
        args.push("-an".into());
    }

    args.push(out_video.to_string_lossy().to_string());

    let mut child = Command::new(&ffmpeg)
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format_ffmpeg_missing_error(&ffmpeg, &e))?;

    if let Some(stderr) = child.stderr.take() {
        let mut reader = BufReader::new(stderr).lines();
        let mut last_pct: u8 = 0;
        while let Ok(Some(line)) = reader.next_line().await {
            if let Some(sec) = parse_progress_seconds(&line) {
                let pct = ((sec / duration) * 100.0).clamp(1.0, 99.0) as u8;
                if pct != last_pct {
                    last_pct = pct;
                    let _ = app.emit(
                        "media:compress-progress",
                        CompressProgressPayload {
                            percent: pct,
                            label: format!("Đang nén video {codec_name} ({pct}%)..."),
                        },
                    );
                }
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Lỗi chờ FFmpeg: {e}"))?;
    if !status.success() {
        let _ = tokio::fs::remove_file(&out_video).await;
        return Err("FFmpeg nén video thất bại.".into());
    }

    // Extract square WebP thumbnail frame (with PNG -> Rust libwebp fallback if FFmpeg lacks libwebp)
    let thumb_ss = if duration > 1.5 { "1.0" } else { "0.0" };
    let _ = Command::new(&ffmpeg)
        .args([
            "-y",
            "-ss",
            thumb_ss,
            "-i",
            &out_video.to_string_lossy(),
            "-vframes",
            "1",
            "-vf",
            "crop='min(iw,ih)':'min(iw,ih)',scale=720:720",
            "-q:v",
            "82",
            &out_thumb.to_string_lossy(),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await;

    let mut thumb_bytes = tokio::fs::read(&out_thumb).await.unwrap_or_default();
    if thumb_bytes.is_empty() {
        let _ = Command::new(&ffmpeg)
            .args([
                "-y",
                "-ss",
                thumb_ss,
                "-i",
                &out_video.to_string_lossy(),
                "-vframes",
                "1",
                "-vf",
                "crop='min(iw,ih)':'min(iw,ih)',scale=720:720",
                &out_thumb_png.to_string_lossy(),
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
        if let Ok(png_bytes) = tokio::fs::read(&out_thumb_png).await {
            if let Ok(encoded) = tokio::task::spawn_blocking(move || {
                transcode_image_bytes_to_webp(&png_bytes, 84.0)
            })
            .await
            .unwrap_or_else(|_| Err(String::new()))
            {
                thumb_bytes = encoded;
            }
        }
    }

    let video_bytes = tokio::fs::read(&out_video)
        .await
        .map_err(|e| format!("Không thể đọc file video sau nén: {e}"))?;

    let _ = tokio::fs::remove_file(&out_video).await;
    let _ = tokio::fs::remove_file(&out_thumb).await;
    let _ = tokio::fs::remove_file(&out_thumb_png).await;

    let _ = app.emit(
        "media:compress-progress",
        CompressProgressPayload {
            percent: 100,
            label: "Nén video hoàn tất!".into(),
        },
    );

    Ok(Some(CompressedVideoResult {
        size_bytes: video_bytes.len(),
        video_base64: BASE64.encode(&video_bytes),
        thumbnail_base64: BASE64.encode(&thumb_bytes),
        duration_sec: duration,
        codec: codec_name.into(),
    }))
}

/// Validates that `url` points to a trusted Locket/Firebase media CDN, asks the user
/// for the destination path via the native OS Save Dialog (blocking arbitrary file writes),
/// and streams the download with a hard 64 MB cap.
#[tauri::command]
pub async fn pick_and_save_remote_media(
    app: AppHandle,
    state: State<'_, HttpState>,
    url: String,
    suggested_filename: String,
) -> Result<bool, String> {
    let validated_url = validate_allowed_media_url(&url)?;
    let safe_name = sanitize_suggested_filename(&suggested_filename);

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Lưu ảnh / video Locket")
        .set_file_name(&safe_name)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });

    let Some(picked_dest) = rx.await.map_err(|_| "Hộp thoại lưu file đã bị hủy.".to_string())?
    else {
        return Ok(false);
    };
    let dest_path = picked_dest
        .into_path()
        .map_err(|e| format!("Không thể truy cập đường dẫn lưu file: {e}"))?;

    let resp = state
        .media_client
        .get(validated_url)
        .send()
        .await
        .map_err(|e| format!("Tải media thất bại: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} khi tải media", resp.status()));
    }

    if let Some(len) = resp.content_length() {
        if len > MAX_REMOTE_MEDIA_BYTES {
            return Err("File media vượt quá giới hạn an toàn 64 MB.".to_string());
        }
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut tmp_os = dest_path.as_os_str().to_os_string();
    tmp_os.push(format!(".keepframe.{}.{stamp}.tmp", std::process::id()));
    let tmp_path = PathBuf::from(tmp_os);
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| format!("Không thể tạo file tạm: {e}"))?;

    let mut written: u64 = 0;
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(format!("Đọc dữ liệu media thất bại: {e}"));
            }
        };
        written = written.saturating_add(chunk.len() as u64);
        if written > MAX_REMOTE_MEDIA_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err("File media vượt quá giới hạn an toàn 64 MB.".to_string());
        }
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(format!("Không thể ghi file: {e}"));
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(format!("Không thể đồng bộ dữ liệu file: {e}"));
    }
    drop(file);

    if let Err(e) = tokio::fs::rename(&tmp_path, &dest_path).await {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(format!("Không thể lưu file tới vị trí đã chọn: {e}"));
    }

    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn transcodes_png_to_valid_lossy_webp() {
        let mut rgba = image::RgbaImage::new(64, 64);
        for (x, y, px) in rgba.enumerate_pixels_mut() {
            *px = image::Rgba([(x * 4) as u8, (y * 4) as u8, 180, 255]);
        }
        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(rgba)
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .expect("encode sample PNG");

        let webp_bytes = transcode_image_bytes_to_webp(&png_bytes, 88.0).expect("encode WebP");
        assert!(webp_bytes.len() > 16);
        assert_eq!(&webp_bytes[0..4], b"RIFF");
        assert_eq!(&webp_bytes[8..12], b"WEBP");
    }

    #[test]
    fn rejects_empty_and_invalid_image_buffers() {
        assert!(transcode_image_bytes_to_webp(&[], 85.0).is_err());
        assert!(transcode_image_bytes_to_webp(b"not-an-image", 85.0).is_err());
    }

    #[test]
    fn sanitizes_suggested_filenames_against_traversal() {
        assert_eq!(
            sanitize_suggested_filename("../../.bashrc"),
            "bashrc"
        );
        assert_eq!(
            sanitize_suggested_filename("C:\\Users\\evil\\..\\startup.bat"),
            "startup.bat"
        );
        assert_eq!(
            sanitize_suggested_filename("locket_abc123.mp4"),
            "locket_abc123.mp4"
        );
        assert_eq!(sanitize_suggested_filename("..."), "locket_media.webp");
    }

    #[test]
    fn rejects_missing_or_directory_video_inputs() {
        assert!(validate_video_input_path(Path::new("/nonexistent/video.mp4")).is_err());
        assert!(validate_video_input_path(&std::env::temp_dir()).is_err());
    }
}
