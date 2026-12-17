import {
  type CaptionPreset,
  LOCKET_MAX_VIDEO_BYTES,
  buildCaptionOverlay,
  getCaptionPresets,
  getCaptionSections,
} from "@keepframe/core";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Camera,
  Check,
  ClipboardPaste,
  FlipHorizontal,
  ImagePlus,
  Send,
  Sparkles,
  Square,
  Upload,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OverlayPill } from "../components/OverlayPill.tsx";
import { useLocket } from "../lib/client-context.tsx";
import { convertImageBlobToSquareWebp, extractVideoThumbnailWebp } from "../lib/media-utils.ts";
import { compressVideoWithSidecar, isTauriRuntime, subscribeAppEvent } from "../lib/runtime.ts";

type MediaDraft =
  | { kind: "image"; previewUrl: string; webpBytes: Uint8Array }
  | {
      kind: "video";
      previewUrl: string;
      videoBytes: Uint8Array;
      thumbnailBytes: Uint8Array;
      codec: string;
    };

export function StudioView({ onPosted }: { onPosted: () => void }) {
  const { client, friends, prependPostedMoment } = useLocket();

  const [draft, setDraft] = useState<MediaDraft | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [mirrorCamera, setMirrorCamera] = useState(true);

  const [captionText, setCaptionText] = useState("");
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("standard");
  const [customColorA, setCustomColorA] = useState("#FF5F6D");
  const [customColorB, setCustomColorB] = useState("#FFC371");
  const [useCustomGradient, setUseCustomGradient] = useState(false);
  const [customIcon, setCustomIcon] = useState("");
  const [presetSearch, setPresetSearch] = useState("");
  const [activeSection, setActiveSection] = useState<string>("ALL");

  const [audienceMode, setAudienceMode] = useState<"all" | "selected" | "self">("all");
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [videoPriority, setVideoPriority] = useState<"balanced" | "video" | "audio">("balanced");

  const [compressState, setCompressState] = useState<{ percent: number; label: string } | null>(
    null,
  );
  const [posting, setPosting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allPresets = useMemo(() => getCaptionPresets(), []);
  const sections = useMemo(() => ["ALL", ...getCaptionSections()], []);

  const filteredPresets = useMemo<CaptionPreset[]>(() => {
    const q = presetSearch.trim().toLowerCase();
    return allPresets.filter((p) => {
      if (activeSection !== "ALL" && p.section !== activeSection) return false;
      if (!q) return true;
      return (
        p.text.toLowerCase().includes(q) ||
        p.key.toLowerCase().includes(q) ||
        (p.icon ?? "").includes(q)
      );
    });
  }, [allPresets, activeSection, presetSearch]);

  const stopWebcam = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setWebcamActive(false);
    setRecording(false);
  }, []);

  useEffect(() => {
    return () => {
      stopWebcam();
    };
  }, [stopWebcam]);

  useEffect(() => {
    const url = draft?.previewUrl;
    return () => {
      if (url?.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
    };
  }, [draft?.previewUrl]);

  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | undefined;
    void subscribeAppEvent<{ percent: number; label: string }>(
      "media:compress-progress",
      (payload) => {
        setCompressState(payload);
      },
    ).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unsub = fn;
      }
    });
    return () => {
      disposed = true;
      unsub?.();
    };
  }, []);

  const processImageBlob = useCallback(
    async (blob: Blob) => {
      setErrorMsg(null);
      setStatusMsg("Đang chuyển ảnh sang WebP 1:1...");
      const webpBytes = await convertImageBlobToSquareWebp(blob);
      const previewUrl = URL.createObjectURL(
        new Blob([new Uint8Array(webpBytes)], { type: "image/webp" }),
      );
      stopWebcam();
      setDraft({ kind: "image", previewUrl, webpBytes });
      setStatusMsg(`Sẵn sàng (${(webpBytes.byteLength / 1024).toFixed(0)} KB WebP)`);
    },
    [stopWebcam],
  );

  // Global Ctrl+V clipboard image paste
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processImageBlob(file);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [processImageBlob]);

  async function startWebcam() {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1080 }, height: { ideal: 1080 }, facingMode: "user" },
        audio: true,
      });
      streamRef.current = stream;
      setWebcamActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 30);
    } catch (err) {
      setErrorMsg(`Không thể mở Webcam/Micro: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function captureWebcamPhoto() {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const side = Math.min(videoEl.videoWidth || 720, videoEl.videoHeight || 720);
    const sx = Math.floor(((videoEl.videoWidth || side) - side) / 2);
    const sy = Math.floor(((videoEl.videoHeight || side) - side) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (mirrorCamera) {
      ctx.translate(side, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, sx, sy, side, side, 0, 0, side, side);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (blob) {
      await processImageBlob(blob);
    }
  }

  function toggleWebcamRecording() {
    if (!streamRef.current) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (typeof MediaRecorder === "undefined") {
      setErrorMsg(
        "WebView trên hệ thống hiện tại chưa hỗ trợ quay video trực tiếp. Bạn vẫn có thể chụp ảnh webcam hoặc chọn file video để nén bằng FFmpeg.",
      );
      return;
    }

    const chunks: Blob[] = [];
    const candidates = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm",
    ];
    const supportedType = candidates.find((t) => MediaRecorder.isTypeSupported(t));
    const codecLabel = supportedType?.includes("mp4") ? "mp4" : "webm";
    let recorder: MediaRecorder;
    try {
      recorder = supportedType
        ? new MediaRecorder(streamRef.current, { mimeType: supportedType })
        : new MediaRecorder(streamRef.current);
    } catch (err) {
      setErrorMsg(
        `Không thể khởi chạy bộ quay video: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    const effectiveMime = recorder.mimeType || supportedType || "video/webm";
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = async () => {
      const blob = new Blob(chunks, { type: effectiveMime });
      const rawBytes = new Uint8Array(await blob.arrayBuffer());
      if (rawBytes.byteLength > LOCKET_MAX_VIDEO_BYTES) {
        setErrorMsg(
          "Video quay trực tiếp vượt quá 6 MB. Hãy quay ngắn hơn hoặc chọn file video để FFmpeg nén.",
        );
        return;
      }
      const thumbBytes = await extractVideoThumbnailWebp(blob);
      const previewUrl = URL.createObjectURL(blob);
      stopWebcam();
      setDraft({
        kind: "video",
        previewUrl,
        videoBytes: rawBytes,
        thumbnailBytes: thumbBytes,
        codec: codecLabel,
      });
      setStatusMsg(`Đã quay xong (${(rawBytes.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
    };

    recorderRef.current = recorder;
    recorder.start();
    setRecording(true);
  }

  async function processFile(file: File) {
    setErrorMsg(null);
    if (file.type.startsWith("image/")) {
      await processImageBlob(file);
      return;
    }
    if (file.type.startsWith("video/")) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > LOCKET_MAX_VIDEO_BYTES) {
        setErrorMsg(
          `Video "${file.name}" (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB) > 6 MB. Dùng nút "Chọn & Nén Video (FFmpeg)" ở bên trên để tự nén giữ độ phân giải gốc!`,
        );
        return;
      }
      const thumbBytes = await extractVideoThumbnailWebp(file);
      const previewUrl = URL.createObjectURL(file);
      stopWebcam();
      setDraft({
        kind: "video",
        previewUrl,
        videoBytes: bytes,
        thumbnailBytes: thumbBytes,
        codec: "mp4",
      });
      setStatusMsg(`Sẵn sàng (${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }

  async function handleTauriPickAndCompressVideo() {
    setErrorMsg(null);
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    const selected = await openFileDialog({
      multiple: false,
      filters: [{ name: "Video", extensions: ["mp4", "mov", "mkv", "webm", "avi"] }],
    });
    if (!selected || Array.isArray(selected)) return;

    try {
      setCompressState({ percent: 1, label: "Đang khởi chạy FFmpeg..." });
      const result = await compressVideoWithSidecar(selected, videoPriority);
      const previewUrl = URL.createObjectURL(
        new Blob([new Uint8Array(result.videoBytes)], { type: "video/mp4" }),
      );
      stopWebcam();
      setDraft({
        kind: "video",
        previewUrl,
        videoBytes: result.videoBytes,
        thumbnailBytes: result.thumbnailBytes,
        codec: result.codec,
      });
      setStatusMsg(
        `Nén ${result.codec.toUpperCase()} xong: ${(result.videoBytes.byteLength / (1024 * 1024)).toFixed(2)} MB (${result.durationSec.toFixed(1)}s)`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCompressState(null);
    }
  }

  const liveOverlayPayload = useMemo(() => {
    if (
      !captionText.trim() &&
      selectedPresetKey === "standard" &&
      !useCustomGradient &&
      !customIcon.trim()
    ) {
      return null;
    }
    return buildCaptionOverlay({
      text: captionText,
      noteType: selectedPresetKey,
      ...(customIcon.trim() ? { icon: customIcon.trim() } : {}),
      ...(useCustomGradient ? { colors: [customColorA, customColorB], textColor: "#FFFFFF" } : {}),
    });
  }, [captionText, selectedPresetKey, useCustomGradient, customColorA, customColorB, customIcon]);

  async function handlePublish() {
    if (!client || !draft) return;
    setErrorMsg(null);
    setPosting(true);
    try {
      setStatusMsg("Đang tải media lên Locket Storage...");
      let thumbnailUrl = "";
      let videoUrl: string | undefined;

      if (draft.kind === "image") {
        thumbnailUrl = await client.storage.uploadMomentImage(draft.webpBytes, "image/webp");
      } else {
        const [thumb, vid] = await Promise.all([
          client.storage.uploadMomentImage(draft.thumbnailBytes, "image/webp"),
          client.storage.uploadMomentVideo(draft.videoBytes, "video/mp4"),
        ]);
        thumbnailUrl = thumb;
        videoUrl = vid;
      }

      setStatusMsg("Đang đăng Locket...");
      const posted = await client.moments.postMoment({
        thumbnailUrl,
        ...(videoUrl ? { videoUrl } : {}),
        ...(captionText.trim() ? { caption: captionText.trim() } : {}),
        ...(liveOverlayPayload ? { overlays: [liveOverlayPayload] } : {}),
        isPrivate: audienceMode === "self",
        recipients: audienceMode === "selected" ? selectedRecipients : [],
      });

      await prependPostedMoment(posted);
      setDraft(null);
      setCaptionText("");
      setStatusMsg("Đã đăng Locket thành công!");
      onPosted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-6 p-4 md:p-6 lg:grid-cols-[440px_1fr]">
      {/* Left: Square 1:1 Studio Preview & Capture */}
      <div className="min-w-0 space-y-4">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) void processFile(f);
          }}
          className="relative mx-auto aspect-square w-full max-w-[440px] overflow-hidden rounded-[var(--radius-frame)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]"
        >
          {webcamActive ? (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`h-full w-full object-cover ${mirrorCamera ? "-scale-x-100" : ""}`}
            />
          ) : draft ? (
            draft.kind === "image" ? (
              <img
                src={draft.previewUrl}
                alt="Xem trước Locket"
                className="h-full w-full object-cover"
              />
            ) : (
              <video
                src={draft.previewUrl}
                autoPlay
                loop
                muted
                playsInline
                className="h-full w-full object-cover"
              />
            )
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]">
                <ImagePlus className="h-7 w-7" />
              </div>
              <div className="font-display text-base font-semibold">
                Kéo thả ảnh hoặc video vào đây
              </div>
              <p className="max-w-xs text-xs text-[var(--text-secondary)]">
                Hoặc nhấn <span className="font-mono-code text-[var(--accent-amber)]">Ctrl+V</span>{" "}
                để dán ảnh từ Clipboard, hoặc bật Webcam bên dưới.
              </p>
            </div>
          )}

          {/* Live Caption Overlay Preview */}
          {liveOverlayPayload && (draft || webcamActive) ? (
            <div className="pointer-events-none absolute inset-x-3 bottom-4 flex justify-center">
              <OverlayPill
                overlays={[
                  {
                    overlayType: "caption",
                    overlayId: liveOverlayPayload.overlay_id,
                    altText: liveOverlayPayload.alt_text,
                    text: liveOverlayPayload.data.text,
                    raw: liveOverlayPayload as unknown as Record<string, unknown>,
                  },
                ]}
              />
            </div>
          ) : null}
        </div>

        {/* Capture Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void processFile(f);
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold transition hover:border-[var(--border-amber)]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Chọn Ảnh / Video</span>
          </button>

          <button
            type="button"
            onClick={() => void handleTauriPickAndCompressVideo()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold transition hover:border-[var(--border-amber)]"
          >
            <Video className="h-3.5 w-3.5 text-[var(--accent-amber)]" />
            <span>Nén Video FFmpeg &lt;6MB</span>
          </button>

          {!webcamActive ? (
            <button
              type="button"
              onClick={() => void startWebcam()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--accent-amber)] border border-[var(--border-amber)]"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Mở Webcam</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void captureWebcamPhoto()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-amber)] px-3 py-2 text-xs font-bold text-[var(--accent-ink)]"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Chụp ảnh</span>
              </button>
              <button
                type="button"
                onClick={toggleWebcamRecording}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold ${
                  recording
                    ? "bg-red-500 text-white"
                    : "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-white"
                }`}
              >
                <Square className="h-3.5 w-3.5" />
                <span>{recording ? "Dừng quay" : "Quay Video"}</span>
              </button>
              <button
                type="button"
                aria-label="Lật gương camera"
                onClick={() => setMirrorCamera((m) => !m)}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-[var(--text-secondary)]"
              >
                <FlipHorizontal className="h-4 w-4" />
              </button>
            </>
          )}
        </div>

        {/* Compression Priority & Progress */}
        <div className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs">
          <span className="flex items-center gap-2 text-[var(--text-secondary)]">
            <ClipboardPaste className="h-3.5 w-3.5 text-[var(--accent-amber)]" />
            <span>Ưu tiên nén FFmpeg:</span>
          </span>
          <div className="flex gap-1">
            {(["balanced", "video", "audio"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setVideoPriority(p)}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                  videoPriority === p
                    ? "bg-[var(--accent-amber)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                }`}
              >
                {p === "balanced" ? "Cân bằng" : p === "video" ? "Nét hình" : "Âm thanh"}
              </button>
            ))}
          </div>
        </div>

        {compressState ? (
          <div className="space-y-1.5 rounded-xl border border-[var(--border-amber)] bg-[var(--accent-amber-soft)] p-3 text-xs">
            <div className="flex justify-between font-medium text-[var(--accent-amber)]">
              <span>{compressState.label}</span>
              <span className="font-mono-code">{compressState.percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full bg-[var(--accent-amber)] transition-all"
                style={{ width: `${compressState.percent}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Right: Caption Presets (158+), Custom Gradient & Audience */}
      <div className="flex min-w-0 flex-col justify-between gap-5 rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="space-y-5">
          <div>
            <label
              htmlFor="studio-caption"
              className="mb-1.5 block text-xs font-semibold text-[var(--text-secondary)]"
            >
              Chú thích / Caption
            </label>
            <input
              id="studio-caption"
              type="text"
              value={captionText}
              onChange={(e) => setCaptionText(e.target.value)}
              placeholder="Nhập chú thích tùy ý (hoặc chọn preset bên dưới)..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-amber)] focus:outline-none"
            />
          </div>

          {/* Custom Gradient Toggle */}
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={useCustomGradient}
                  onChange={(e) => setUseCustomGradient(e.target.checked)}
                  className="accent-[var(--accent-amber)]"
                />
                <span>Tùy chỉnh màu nền Gradient & Emoji</span>
              </label>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customIcon}
                  onChange={(e) => setCustomIcon(e.target.value)}
                  placeholder="Emoji (vd 🔥)"
                  aria-label="Emoji tùy chọn"
                  className="w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                />
                <input
                  type="color"
                  value={customColorA}
                  onChange={(e) => setCustomColorA(e.target.value)}
                  aria-label="Màu gradient 1"
                  className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                />
                <input
                  type="color"
                  value={customColorB}
                  onChange={(e) => setCustomColorB(e.target.value)}
                  aria-label="Màu gradient 2"
                  className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                />
              </div>
            </div>
          </div>

          {/* 158+ Caption Presets Library */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-amber)]" />
                <span>Thư viện Preset ({allPresets.length} mẫu)</span>
              </span>
              <input
                type="search"
                value={presetSearch}
                onChange={(e) => setPresetSearch(e.target.value)}
                placeholder="Tìm preset..."
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs focus:border-[var(--accent-amber)] focus:outline-none"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {sections.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setActiveSection(sec)}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    activeSection === sec
                      ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                  }`}
                >
                  {sec === "ALL" ? "Tất cả" : sec}
                </button>
              ))}
            </div>

            <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5">
              {filteredPresets.map((preset) => {
                const active = selectedPresetKey === preset.key && !useCustomGradient;
                const bg =
                  preset.colors.length >= 2
                    ? `linear-gradient(135deg, ${preset.colors[0]}, ${preset.colors[1]})`
                    : "#1b1b22";
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => {
                      setSelectedPresetKey(preset.key);
                      setUseCustomGradient(false);
                      if (preset.text && !captionText.trim()) {
                        setCaptionText(preset.text);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                      active ? "ring-2 ring-[var(--accent-amber)]" : "opacity-90 hover:opacity-100"
                    }`}
                    style={{
                      background: bg,
                      color: preset.text_color || "#FFFFFF",
                    }}
                  >
                    {preset.icon ? <span>{preset.icon}</span> : null}
                    <span>{preset.text || preset.key}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Audience Picker */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">Người nhận</div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: "all", label: "Tất cả bạn bè" },
                  { id: "selected", label: `Chọn riêng (${selectedRecipients.length})` },
                  { id: "self", label: "Chỉ mình tôi" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAudienceMode(opt.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    audienceMode === opt.id
                      ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {audienceMode === "selected" ? (
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2">
                {friends.map((f) => {
                  const chosen = selectedRecipients.includes(f.uid);
                  return (
                    <button
                      key={f.uid}
                      type="button"
                      onClick={() =>
                        setSelectedRecipients((prev) =>
                          chosen ? prev.filter((x) => x !== f.uid) : [...prev, f.uid],
                        )
                      }
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                        chosen
                          ? "border-[var(--border-amber)] bg-[var(--accent-amber)] text-[var(--accent-ink)] font-semibold"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {chosen ? <Check className="h-3 w-3" /> : null}
                      <span>{f.profile?.displayName ?? f.uid.slice(0, 6)}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>

        {/* Status & Publish CTA */}
        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          {statusMsg ? <div className="text-xs text-[var(--accent-amber)]">{statusMsg}</div> : null}
          {errorMsg ? (
            <div className="rounded-xl border border-red-500/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
              {errorMsg}
            </div>
          ) : null}

          <button
            type="button"
            disabled={!draft || posting}
            onClick={() => void handlePublish()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent-amber)] py-3 text-sm font-bold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)] disabled:cursor-not-allowed disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)]"
          >
            <Send className="h-4 w-4" />
            <span>{posting ? "Đang gửi Locket..." : "Đăng lên Locket"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
