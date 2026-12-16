import rawPresets from "../data/caption-presets.json" with { type: "json" };
import { type Int64Value, wrapInt64 } from "../protocol/protobuf.ts";

interface RawPresetEntry {
  overlay_id: string;
  type: string;
  text: string;
  icon: string | null;
  colors: string[];
  text_color: string;
  max_lines: number;
  section: string;
}

export interface CaptionPreset extends RawPresetEntry {
  key: string;
}

export interface BuildOverlayOptions {
  text?: string;
  noteType?: string;
  icon?: string | null;
  colors?: string[];
  textColor?: string;
}

export interface LocketOverlayPayload {
  overlay_type: "caption";
  overlay_id: string;
  alt_text: string;
  data: {
    text: string;
    type: string;
    text_color: string;
    max_lines: Int64Value;
    background: {
      material_blur: "ultra_thin" | "regular";
      colors: string[];
    };
    icon?: {
      data: string;
      type: "emoji";
    };
  };
}

const PRESET_MAP: Record<string, CaptionPreset> = {};
for (const [key, entry] of Object.entries(rawPresets as Record<string, RawPresetEntry>)) {
  PRESET_MAP[key] = { key, ...entry };
}

export function getCaptionPresets(): CaptionPreset[] {
  return Object.values(PRESET_MAP);
}

export function getCaptionPreset(key: string): CaptionPreset | undefined {
  const cleanKey = key.replace(/^caption:/, "");
  return PRESET_MAP[cleanKey];
}

export function getCaptionSections(): string[] {
  const seen = new Set<string>();
  for (const preset of Object.values(PRESET_MAP)) {
    if (preset.section) {
      seen.add(preset.section);
    }
  }
  return Array.from(seen);
}

/**
 * Constructs an authentic Locket caption/note overlay payload for `postMomentV2`.
 */
export function buildCaptionOverlay(options: BuildOverlayOptions = {}): LocketOverlayPayload {
  const noteType = options.noteType ?? "standard";
  const preset = getCaptionPreset(noteType);

  const finalText = options.text && options.text.length > 0 ? options.text : (preset?.text ?? "");
  const finalColors = options.colors !== undefined ? options.colors : (preset?.colors ?? []);
  const finalTextColor = options.textColor ?? preset?.text_color ?? "#FFFFFFE6";
  const finalIcon = options.icon !== undefined ? options.icon : (preset?.icon ?? null);

  let targetOverlayId: string;
  let dataType: string;

  if (noteType === "standard") {
    targetOverlayId = "caption:standard";
    dataType = "standard";
  } else if (preset?.overlay_id) {
    targetOverlayId = preset.overlay_id;
    dataType = preset.type || "static_content";
  } else if (noteType.startsWith("caption:")) {
    targetOverlayId = noteType;
    dataType = noteType.slice("caption:".length) || "static_content";
  } else {
    targetOverlayId = `caption:${noteType}`;
    dataType = noteType;
  }

  const isSingleLine =
    Boolean(preset) ||
    dataType === "static_content" ||
    dataType === "streak" ||
    dataType === "time" ||
    dataType === "review";

  const data: LocketOverlayPayload["data"] = {
    text: finalText,
    type: dataType,
    text_color: finalTextColor,
    max_lines: wrapInt64(isSingleLine ? 1 : 4),
    background: {
      material_blur: finalColors.length === 0 ? "ultra_thin" : "regular",
      colors: finalColors,
    },
  };

  if (finalIcon && finalIcon.trim().length > 0) {
    data.icon = {
      data: finalIcon,
      type: "emoji",
    };
  }

  return {
    overlay_type: "caption",
    overlay_id: targetOverlayId,
    alt_text: finalIcon ? `${finalIcon} ${finalText}`.trim() : finalText,
    data,
  };
}
