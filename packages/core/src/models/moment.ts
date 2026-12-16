import { parseLocketTimestamp } from "../protocol/protobuf.ts";
import type { UserProfile } from "./user.ts";

export interface MomentOverlay {
  overlayType: string | null;
  overlayId: string | null;
  altText: string | null;
  text: string | null;
  raw: Record<string, unknown>;
}

export type MomentSource = "firestore" | "api";

export interface MomentItem {
  momentUid: string;
  userUid: string;
  author?: UserProfile;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  videoUrl: string | null;
  caption: string;
  overlays: MomentOverlay[];
  createdAt: Date | null;
  createdAtIso: string | null;
  md5: string | null;
  groupId: string | null;
  sentToAll: boolean;
  sentToSelfOnly: boolean;
  source: MomentSource;
  raw: Record<string, unknown>;
}

export interface FeedPageResult {
  items: MomentItem[];
  nextSyncToken: string | null;
  pagesFetched: number;
  exhausted: boolean;
  source: MomentSource;
  fallbackReason?: string;
}

export interface FeedFetchOptions {
  source?: "auto" | MomentSource;
  friendUid?: string;
  friendUsername?: string;
  limit?: number;
  maxPages?: number;
  pageSize?: number;
  syncToken?: string;
  hydrateAuthors?: boolean;
  deletedMomentIds?: Set<string>;
}

const SF_SYMBOL_PREFIX_RE = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+\s+/i;

/**
 * Removes raw Apple SF Symbol identifiers prepended to iOS `alt_text` captions
 * (for example `"clock.fill 8:31 CH"` -> `"8:31 CH"`).
 */
export function stripLeadingSfSymbol(text: string): string {
  return text.replace(SF_SYMBOL_PREFIX_RE, "").trim();
}

export function extractOverlayCaption(overlays: MomentOverlay[]): string {
  for (const ov of overlays) {
    if (ov.text && ov.text.trim().length > 0) return ov.text.trim();
    if (ov.altText && ov.altText.trim().length > 0) {
      const cleaned = stripLeadingSfSymbol(ov.altText.trim());
      if (cleaned.length > 0) return cleaned;
    }
  }
  return "";
}

export function normalizeOverlay(rawInput: unknown): MomentOverlay {
  const rec =
    typeof rawInput === "object" && rawInput !== null ? (rawInput as Record<string, unknown>) : {};
  const data =
    typeof rec.data === "object" && rec.data !== null ? (rec.data as Record<string, unknown>) : {};

  return {
    overlayType: typeof rec.overlay_type === "string" ? rec.overlay_type : null,
    overlayId: typeof rec.overlay_id === "string" ? rec.overlay_id : null,
    altText: typeof rec.alt_text === "string" ? rec.alt_text : null,
    text: typeof data.text === "string" ? data.text : null,
    raw: rec,
  };
}

export function normalizeMoment(
  rawInput: Record<string, unknown>,
  source: MomentSource,
  fallbackId = "",
): MomentItem {
  const momentUid =
    readNonEmptyString(rawInput.canonical_uid) ??
    readNonEmptyString(rawInput.moment_uid) ??
    readNonEmptyString(rawInput.id) ??
    fallbackId;

  const userUid = readNonEmptyString(rawInput.user) ?? "";
  const thumbnailUrl = readNonEmptyString(rawInput.thumbnail_url);
  const imageUrl = readNonEmptyString(rawInput.image_url) ?? thumbnailUrl;
  const videoUrl = readNonEmptyString(rawInput.video_url);

  const overlaysRaw = Array.isArray(rawInput.overlays) ? rawInput.overlays : [];
  const overlays = overlaysRaw.map(normalizeOverlay);

  const rawCaption = readNonEmptyString(rawInput.caption) ?? "";
  const caption = rawCaption || extractOverlayCaption(overlays);

  const createdAt = parseLocketTimestamp(rawInput.date);
  const createdAtIso = createdAt ? createdAt.toISOString() : null;

  return {
    momentUid,
    userUid,
    thumbnailUrl,
    imageUrl,
    videoUrl,
    caption,
    overlays,
    createdAt,
    createdAtIso,
    md5: readNonEmptyString(rawInput.md5),
    groupId: readNonEmptyString(rawInput.group_id),
    sentToAll: Boolean(rawInput.sent_to_all),
    sentToSelfOnly: Boolean(rawInput.sent_to_self_only),
    source,
    raw: rawInput,
  };
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
