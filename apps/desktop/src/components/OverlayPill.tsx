import type { MomentOverlay } from "@keepframe/core";
import {
  Clock,
  Cloud,
  CloudRain,
  Flame,
  Heart,
  MapPin,
  Moon,
  Music2,
  Sparkles,
  Star,
  Sun,
  Thermometer,
  Wind,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { sanitizeSafeCssColor, sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";

interface OverlayPillProps {
  overlays?: MomentOverlay[];
  caption?: string;
  compact?: boolean;
}

interface RawOverlayIcon {
  type?: string;
  data?: string;
}

interface RawOverlayPayload {
  song_title?: string;
  artist?: string;
  rating?: number;
  temperature?: number | string;
}

interface RawOverlayData {
  text?: string;
  text_color?: string;
  icon?: RawOverlayIcon;
  background?: { colors?: string[] };
  payload?: RawOverlayPayload;
}

const SF_SYMBOL_RE = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/i;

function resolveSfSymbolIcon(symbolRaw: string, compact: boolean): ReactNode {
  const s = symbolRaw.toLowerCase();
  const cls = compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0";

  if (s.includes("clock") || s.includes("timer") || s.includes("alarm")) {
    return <Clock className={cls} aria-hidden="true" />;
  }
  if (s.includes("location") || s.includes("mappin") || s.includes("map")) {
    return <MapPin className={cls} aria-hidden="true" />;
  }
  if (s.includes("cloud.rain") || s.includes("cloud.drizzle") || s.includes("rain")) {
    return <CloudRain className={cls} aria-hidden="true" />;
  }
  if (s.includes("cloud")) {
    return <Cloud className={cls} aria-hidden="true" />;
  }
  if (s.includes("sun")) {
    return <Sun className={cls} aria-hidden="true" />;
  }
  if (s.includes("moon")) {
    return <Moon className={cls} aria-hidden="true" />;
  }
  if (s.includes("music") || s.includes("headphones") || s.includes("waveform")) {
    return <Music2 className={cls} aria-hidden="true" />;
  }
  if (s.includes("flame")) {
    return <Flame className={cls} aria-hidden="true" />;
  }
  if (s.includes("star")) {
    return <Star className={cls} aria-hidden="true" />;
  }
  if (s.includes("heart")) {
    return <Heart className={cls} aria-hidden="true" />;
  }
  if (s.includes("sparkle")) {
    return <Sparkles className={cls} aria-hidden="true" />;
  }
  if (s.includes("bolt")) {
    return <Zap className={cls} aria-hidden="true" />;
  }
  if (s.includes("thermometer")) {
    return <Thermometer className={cls} aria-hidden="true" />;
  }
  if (s.includes("wind")) {
    return <Wind className={cls} aria-hidden="true" />;
  }
  return null;
}

function stripLeadingSymbolFromText(input: string): string {
  return input.replace(/^[a-z0-9_]+(?:\.[a-z0-9_]+)+\s+/i, "").trim();
}

function renderOverlayLeadingIcon(icon: RawOverlayIcon | undefined, compact: boolean): ReactNode {
  const data = icon?.data?.trim();
  if (!data) return null;

  const kind = (icon?.type ?? "").toLowerCase();
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(data);
  if (kind === "image" || looksLikeUrl) {
    const safeUrl = sanitizeTrustedMediaUrl(data);
    if (!safeUrl) return null;
    return (
      <img
        src={safeUrl}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className={`${compact ? "h-3.5 w-3.5" : "h-4 w-4"} shrink-0 rounded-full object-cover`}
      />
    );
  }

  if (kind === "sf_symbol" || SF_SYMBOL_RE.test(data)) {
    return resolveSfSymbolIcon(data, compact);
  }

  return (
    <span className="shrink-0 leading-none" aria-hidden="true">
      {data}
    </span>
  );
}

export function OverlayPill({ overlays, caption, compact = false }: OverlayPillProps) {
  const first = overlays?.[0];
  const rawData = (first?.raw?.data ?? {}) as RawOverlayData;

  const payload = rawData.payload;
  const musicText =
    first?.overlayId === "caption:music" && payload?.song_title
      ? payload.artist
        ? `${payload.song_title} — ${payload.artist}`
        : payload.song_title
      : "";
  const reviewPrefix =
    first?.overlayId === "caption:review" &&
    typeof payload?.rating === "number" &&
    payload.rating > 0
      ? `${"★".repeat(Math.min(5, Math.max(1, Math.round(payload.rating))))} `
      : "";

  const candidateText =
    rawData.text ||
    first?.text ||
    musicText ||
    (first?.altText ? stripLeadingSymbolFromText(first.altText) : "") ||
    (caption ? stripLeadingSymbolFromText(caption) : "");

  const displayText = `${reviewPrefix}${candidateText}`.trim();
  if (!displayText) return null;

  const safeColors = Array.isArray(rawData.background?.colors)
    ? rawData.background.colors
        .map((c) => sanitizeSafeCssColor(c))
        .filter((c): c is string => c !== null)
    : [];
  const textColor = sanitizeSafeCssColor(rawData.text_color) ?? "#FAF9F6";

  const background =
    safeColors.length >= 2
      ? `linear-gradient(135deg, ${safeColors[0]}, ${safeColors[1]})`
      : safeColors.length === 1
        ? safeColors[0]
        : "rgba(12, 12, 16, 0.78)";

  const iconNode =
    renderOverlayLeadingIcon(rawData.icon, compact) ??
    (first?.overlayId === "caption:time" ? (
      <Clock className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} aria-hidden="true" />
    ) : first?.overlayId === "caption:location" ? (
      <MapPin
        className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"}
        aria-hidden="true"
      />
    ) : first?.overlayId === "caption:music" ? (
      <Music2
        className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"}
        aria-hidden="true"
      />
    ) : null);

  return (
    <div
      className={`inline-flex max-w-[88%] items-center gap-1.5 rounded-full border border-white/20 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.48)] ${
        compact ? "px-3 py-1 text-xs" : "px-4 py-1.5 text-sm"
      } font-medium leading-snug`}
      style={{
        background,
        color: textColor,
        textShadow: "0 1px 2px rgba(0, 0, 0, 0.35)",
      }}
    >
      {iconNode}
      <span className="truncate">{displayText}</span>
    </div>
  );
}
