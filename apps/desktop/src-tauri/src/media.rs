use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

use crate::http::HttpState;

const TARGET_VIDEO_BYTES: f64 = 5_650_000.0;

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
    let win_default = Path::new(r"C:\ffmpeg\bin\ffmpeg.exe");
    if win_default.exists() {
        return win_default.to_string_lossy().to_string();
    }
    "ffmpeg".to_string()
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

async fn has_hevc_encoder(ffmpeg_bin: &str) -> bool {
    let out = Command::new(ffmpeg_bin)
        .arg("-encoders")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .await;
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout).contains("libx265"),
        Err(_) => false,
    }
}

#[tauri::command]
pub async fn compress_video_for_locket(
    app: AppHandle,
    input_path: String,
    priority: Option<String>,
) -> Result<CompressedVideoResult, String> {
    let ffmpeg = resolve_ffmpeg_bin();
    let in_path = PathBuf::from(&input_path);
    if !in_path.exists() {
        return Err(format!("Input video not found: {input_path}"));
    }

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
        .map_err(|e| format!("Không thể chạy FFmpeg ({ffmpeg}): {e}"))?;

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

    let use_hevc = has_hevc_encoder(&ffmpeg).await;
    let codec_name = if use_hevc { "hevc" } else { "h264" };
    let preset = if duration > 180.0 { "veryfast" } else { "fast" };

    let mut args: Vec<String> = vec!["-y".into(), "-i".into(), input_path.clone()];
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
            format!("{}k", (video_kbps as f64 * 1.15) as u32),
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
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), format!("{audio_kbps}k")]);
    } else {
        args.push("-an".into());
    }

    args.push(out_video.to_string_lossy().to_string());

    let mut child = Command::new(&ffmpeg)
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Không thể khởi chạy FFmpeg: {e}"))?;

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

    // Extract square WebP thumbnail frame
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

    let video_bytes = tokio::fs::read(&out_video)
        .await
        .map_err(|e| format!("Không thể đọc file video sau nén: {e}"))?;
    let thumb_bytes = tokio::fs::read(&out_thumb).await.unwrap_or_default();

    let _ = tokio::fs::remove_file(&out_video).await;
    let _ = tokio::fs::remove_file(&out_thumb).await;

    let _ = app.emit(
        "media:compress-progress",
        CompressProgressPayload {
            percent: 100,
            label: "Nén video hoàn tất!".into(),
        },
    );

    Ok(CompressedVideoResult {
        size_bytes: video_bytes.len(),
        video_base64: BASE64.encode(&video_bytes),
        thumbnail_base64: BASE64.encode(&thumb_bytes),
        duration_sec: duration,
        codec: codec_name.into(),
    })
}

#[tauri::command]
pub async fn save_remote_media(
    state: State<'_, HttpState>,
    url: String,
    dest_path: String,
) -> Result<(), String> {
    let resp = state
        .client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Tải media thất bại: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} khi tải media", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Đọc dữ liệu media thất bại: {e}"))?;

    tokio::fs::write(&dest_path, &bytes)
        .await
        .map_err(|e| format!("Không thể ghi file: {e}"))?;
    Ok(())
}
