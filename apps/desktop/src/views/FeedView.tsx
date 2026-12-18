import {
  type FriendRecord,
  type MomentItem,
  type MomentViewsResult,
  OFFICIAL_REACTION_EMOJIS,
  type UserProfile,
  stripLeadingSfSymbol,
} from "@keepframe/core";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Maximize2,
  Play,
  Send,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OverlayPill } from "../components/OverlayPill.tsx";
import { type FeedLayoutMode, useLocket } from "../lib/client-context.tsx";
import {
  formatDateTimeFull,
  formatRelativeTimeVi,
  sanitizeTrustedMediaUrl,
  toValidDate,
} from "../lib/media-utils.ts";
import { saveMediaToDisk } from "../lib/runtime.ts";

interface FeedViewProps {
  initialFriendUid?: string | null;
}

const SKELETON_KEYS = ["sk1", "sk2", "sk3", "sk4", "sk5", "sk6"];

function getDateBucketLabel(dateInput: Date | string | number | null | undefined): string {
  const date = toValidDate(dateInput);
  if (!date) return "Gần đây";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays <= 0) return "Hôm nay";
  if (diffDays === 1) return "Hôm qua";
  if (diffDays < 7) return "Tuần này";
  return `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}/${date.getFullYear()}`;
}

function getDisplayCaption(m: MomentItem): string {
  const raw = m.caption || m.overlays[0]?.text || m.overlays[0]?.altText || "";
  return stripLeadingSfSymbol(raw);
}

interface MomentGridCardProps {
  moment: MomentItem;
  index: number;
  active: boolean;
  onSelect: (idx: number) => void;
}

const MomentGridCard = memo(function MomentGridCard({
  moment: m,
  index: idx,
  active,
  onSelect,
}: MomentGridCardProps) {
  const cardCaption = getDisplayCaption(m);
  const relative = formatRelativeTimeVi(m.createdAt);
  const safeThumbUrl = sanitizeTrustedMediaUrl(m.thumbnailUrl);

  return (
    <button
      type="button"
      onClick={() => onSelect(idx)}
      className={`group relative aspect-square w-full overflow-hidden rounded-2xl border bg-[var(--bg-surface)] text-left transition duration-200 ${
        active
          ? "border-[var(--accent-amber)] ring-2 ring-[var(--accent-amber)]/45 shadow-[0_10px_28px_rgba(255,184,0,0.16)]"
          : "border-[var(--border-hairline)] hover:-translate-y-0.5 hover:border-[var(--border-strong)]"
      }`}
    >
      {safeThumbUrl ? (
        <img
          src={safeThumbUrl}
          alt={cardCaption || "Locket thumbnail"}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        />
      ) : null}

      <span className="absolute left-2 top-2 rounded-full border border-white/10 bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-md tabular-nums">
        {relative}
      </span>

      {m.videoUrl ? (
        <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md">
          <Play className="h-3 w-3 fill-current" />
        </span>
      ) : null}

      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-2.5 pt-7">
        <div className="truncate text-xs font-semibold text-white">
          {m.author?.displayName ?? m.userUid.slice(0, 8)}
        </div>
        {cardCaption ? <div className="truncate text-xs text-white/85">{cardCaption}</div> : null}
      </div>
    </button>
  );
});

interface MomentMediaFrameProps {
  moment: MomentItem;
  muted: boolean;
  onToggleMute: () => void;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onOpenLightbox?: () => void;
  maxWidthClass?: string;
  positionLabel?: string;
  showAmbientBackdrop?: boolean;
}

function MomentMediaFrame({
  moment,
  muted,
  onToggleMute,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onOpenLightbox,
  maxWidthClass = "max-w-[340px]",
  positionLabel,
  showAmbientBackdrop = false,
}: MomentMediaFrameProps) {
  const safeVideoUrl = sanitizeTrustedMediaUrl(moment.videoUrl);
  const safeThumbUrl = sanitizeTrustedMediaUrl(moment.thumbnailUrl);
  const safeImageUrl = sanitizeTrustedMediaUrl(moment.imageUrl ?? moment.thumbnailUrl);
  const safeAuthorAvatar = sanitizeTrustedMediaUrl(moment.author?.profilePictureUrl);
  const backdropUrl = safeThumbUrl ?? safeImageUrl;

  const frame = (
    <div
      className={`relative z-10 mx-auto aspect-square w-full ${maxWidthClass} overflow-hidden rounded-[var(--radius-frame)] bg-black ring-1 ring-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.65)]`}
    >
      {safeVideoUrl ? (
        <video
          key={moment.momentUid}
          src={safeVideoUrl}
          poster={safeThumbUrl ?? undefined}
          autoPlay
          loop
          muted={muted}
          playsInline
          onDoubleClick={onOpenLightbox}
          className="h-full w-full object-cover"
        />
      ) : safeImageUrl ? (
        <img
          src={safeImageUrl}
          alt={getDisplayCaption(moment) || "Locket moment"}
          onDoubleClick={onOpenLightbox}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs text-[var(--text-muted)]">
          Không có media
        </div>
      )}

      {/* Top author & control bar */}
      <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
        <div className="inline-flex min-w-0 items-center gap-2 rounded-full border border-white/15 bg-black/65 px-2.5 py-1 backdrop-blur-md">
          {safeAuthorAvatar ? (
            <img
              src={safeAuthorAvatar}
              alt={moment.author?.displayName ?? moment.userUid}
              className="h-5 w-5 shrink-0 rounded-full object-cover"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="truncate text-xs font-semibold text-white">
            {moment.author?.displayName ?? moment.userUid}
          </span>
          <span className="shrink-0 text-xs text-white/80 tabular-nums">
            · {formatRelativeTimeVi(moment.createdAt)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {positionLabel ? (
            <span className="rounded-full border border-white/15 bg-black/65 px-2 py-0.5 font-mono-code text-[11px] font-medium text-white/90 backdrop-blur-md tabular-nums">
              {positionLabel}
            </span>
          ) : null}

          {safeVideoUrl ? (
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? "Bật âm thanh" : "Tắt âm thanh"}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          ) : null}

          {onOpenLightbox ? (
            <button
              type="button"
              onClick={onOpenLightbox}
              aria-label="Phóng to ảnh hoặc video"
              title="Phóng to toàn màn hình"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white backdrop-blur-md transition hover:border-[var(--accent-amber)] hover:text-[var(--accent-amber)]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Bottom Caption / Overlay Pill */}
      <div className="pointer-events-none absolute inset-x-3 bottom-4 flex justify-center">
        <OverlayPill overlays={moment.overlays} caption={moment.caption} />
      </div>

      {/* Prev / Next Navigation Buttons */}
      <button
        type="button"
        aria-label="Ảnh mới hơn"
        disabled={!canPrev}
        onClick={onPrev}
        className="absolute left-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white backdrop-blur-md transition hover:scale-105 hover:bg-black/85 disabled:cursor-not-allowed disabled:opacity-25"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="Ảnh tiếp theo"
        disabled={!canNext}
        onClick={onNext}
        className="absolute right-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white backdrop-blur-md transition hover:scale-105 hover:bg-black/85 disabled:cursor-not-allowed disabled:opacity-25"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );

  if (!showAmbientBackdrop) {
    return frame;
  }

  return (
    <div className="relative flex w-full items-center justify-center overflow-hidden rounded-2xl bg-[#070709] p-4 sm:p-5 lg:h-full">
      {backdropUrl ? (
        <img
          src={backdropUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl saturate-150"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_35%,rgba(7,7,9,0.72)_100%)]"
      />
      {frame}
    </div>
  );
}

interface MomentDetailPanelProps {
  moment: MomentItem;
  isOwnMoment: boolean;
  friends: FriendRecord[];
  friendMap: Map<string, UserProfile | null>;
  viewsPanel: MomentViewsResult | null;
  viewsLoading: boolean;
  replyText: string;
  sendingReply: boolean;
  lastReactedEmoji: string | null;
  onReplyTextChange: (val: string) => void;
  onSubmitReply: (e: FormEvent) => void;
  onReact: (emoji: string) => void;
  onSaveMedia: () => void;
  onLoadViews: () => void;
  onDeleteMoment: () => void;
  confirmDelete: boolean;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  shareOpen: boolean;
  onToggleShare: () => void;
  onShareToFriend: (friendUid: string, friendName: string) => void;
  onCloseModal?: () => void;
  toast: string | null;
  compact?: boolean;
}

function MomentDetailPanel({
  moment,
  isOwnMoment,
  friends,
  friendMap,
  viewsPanel,
  viewsLoading,
  replyText,
  sendingReply,
  lastReactedEmoji,
  onReplyTextChange,
  onSubmitReply,
  onReact,
  onSaveMedia,
  onLoadViews,
  onDeleteMoment,
  confirmDelete,
  onRequestDelete,
  onCancelDelete,
  shareOpen,
  onToggleShare,
  onShareToFriend,
  onCloseModal,
  toast,
  compact = false,
}: MomentDetailPanelProps) {
  const authorName = moment.author?.displayName ?? moment.userUid;
  const safeAuthorAvatar = sanitizeTrustedMediaUrl(moment.author?.profilePictureUrl);
  const displayCaption = getDisplayCaption(moment);
  const canSubmitReply = Boolean(replyText.trim()) && !sendingReply;

  return (
    <div className="flex min-w-0 flex-1 flex-col justify-between gap-4">
      {/* Top Header: Author Avatar + Meta + Close */}
      <div className="space-y-3 border-b border-[var(--border-hairline)] pb-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {safeAuthorAvatar ? (
              <img
                src={safeAuthorAvatar}
                alt={authorName}
                className="h-11 w-11 shrink-0 rounded-full border border-[var(--border-strong)] object-cover shadow-sm"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-sm font-bold text-[var(--accent-amber)]">
                {authorName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate font-display text-base font-bold text-[var(--text-primary)]">
                {authorName}
              </div>
              <div className="truncate text-xs text-[var(--text-secondary)] tabular-nums">
                {moment.author?.username ? `@${moment.author.username} · ` : ""}
                {formatDateTimeFull(moment.createdAt)}
              </div>
            </div>
          </div>

          {onCloseModal ? (
            <button
              type="button"
              onClick={onCloseModal}
              aria-label="Đóng cửa sổ xem ảnh"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition hover:border-[var(--border-amber)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleShare}
            aria-label="Chia sẻ Locket vào Tin nhắn"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              shareOpen
                ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-amber)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Chia sẻ</span>
          </button>

          <button
            type="button"
            onClick={onSaveMedia}
            aria-label="Lưu ảnh hoặc video về máy"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:bg-[var(--bg-hover)]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Lưu về máy</span>
          </button>

          {isOwnMoment ? (
            <>
              <button
                type="button"
                onClick={onLoadViews}
                disabled={viewsLoading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:text-[var(--text-muted)]"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{viewsLoading ? "Đang tải..." : "Lượt xem"}</span>
              </button>
              {confirmDelete ? (
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/45 bg-[var(--danger-soft)] px-2 py-1">
                  <button
                    type="button"
                    onClick={onDeleteMoment}
                    className="rounded-lg bg-red-500 px-2 py-0.5 text-xs font-bold text-white transition hover:bg-red-600"
                  >
                    Xác nhận xóa
                  </button>
                  <button
                    type="button"
                    onClick={onCancelDelete}
                    className="rounded-lg px-1.5 py-0.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onRequestDelete}
                  aria-label="Xóa khoảnh khắc"
                  className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 bg-[var(--danger-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--danger)] transition hover:bg-red-500/25"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa</span>
                </button>
              )}
            </>
          ) : null}
        </div>
      </div>

      {/* Middle Body: Caption + Optional Drawers + Tactile Reaction Dock */}
      <div className="flex flex-1 flex-col justify-center gap-3.5">
        {displayCaption ? (
          <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/75 px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)]">
            {displayCaption}
          </div>
        ) : null}

        {/* Quick Share-to-Friend Chat Picker */}
        {shareOpen ? (
          <div className="space-y-2 rounded-2xl border border-[var(--border-amber)] bg-[var(--bg-canvas)] p-3 text-xs">
            <div className="font-semibold text-[var(--accent-amber)]">
              Chia sẻ khoảnh khắc này vào Tin nhắn
            </div>
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {friends.length === 0 ? (
                <span className="text-[var(--text-muted)]">Chưa có danh sách bạn bè.</span>
              ) : (
                friends.map((f) => {
                  const name = f.profile?.displayName ?? f.uid.slice(0, 8);
                  const safeFriendAvatar = sanitizeTrustedMediaUrl(f.profile?.profilePictureUrl);
                  return (
                    <button
                      key={f.uid}
                      type="button"
                      onClick={() => onShareToFriend(f.uid, name)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:text-[var(--accent-amber)]"
                    >
                      {safeFriendAvatar ? (
                        <img
                          src={safeFriendAvatar}
                          alt={name}
                          className="h-4 w-4 rounded-full object-cover"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                        />
                      ) : null}
                      <span>{name}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {/* Own Moment Viewers / Reactions Drawer */}
        {viewsPanel ? (
          <div className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs">
            <div className="font-semibold text-[var(--accent-amber)] tabular-nums">
              Lượt xem: {viewsPanel.count} · Cảm xúc: {viewsPanel.reactions.length}
            </div>

            {viewsPanel.reactions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {viewsPanel.reactions.map((r, i) => {
                  const fp = friendMap.get(r.userUid);
                  const safeReactionAvatar = sanitizeTrustedMediaUrl(fp?.profilePictureUrl);
                  return (
                    <span
                      key={`${r.userUid}-${i}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1"
                    >
                      <span>{r.emoji}</span>
                      {safeReactionAvatar ? (
                        <img
                          src={safeReactionAvatar}
                          alt={fp?.displayName ?? r.userUid.slice(0, 8)}
                          className="h-4 w-4 rounded-full object-cover"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                        />
                      ) : null}
                      <span className="font-medium text-[var(--text-primary)]">
                        {fp?.displayName ?? r.userUid.slice(0, 8)}
                      </span>
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="text-[var(--text-muted)]">Chưa có cảm xúc nào.</div>
            )}

            {viewsPanel.viewers.length > 0 ? (
              <div className="max-h-32 space-y-1.5 overflow-y-auto border-t border-[var(--border-hairline)] pt-2">
                {viewsPanel.viewers.map((v, i) => {
                  const fp = friendMap.get(v.userUid);
                  const name = fp?.displayName ?? v.userUid.slice(0, 8);
                  const safeViewerAvatar = sanitizeTrustedMediaUrl(fp?.profilePictureUrl);
                  return (
                    <div
                      key={`${v.userUid}-${i}`}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {safeViewerAvatar ? (
                          <img
                            src={safeViewerAvatar}
                            alt={name}
                            className="h-5 w-5 shrink-0 rounded-full object-cover"
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-xs font-bold text-[var(--accent-amber)]">
                            {name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <span className="truncate text-[var(--text-primary)]">{name}</span>
                      </div>
                      <span className="shrink-0 text-[var(--text-muted)] tabular-nums">
                        {formatRelativeTimeVi(v.viewedAt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Tactile 5x2 Reaction Dock */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Thả cảm xúc nhanh</span>
            {lastReactedEmoji ? (
              <span className="text-[var(--accent-amber)]">Đã thả {lastReactedEmoji}</span>
            ) : null}
          </div>
          <div className="grid grid-cols-5 gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/75 p-2.5">
            {OFFICIAL_REACTION_EMOJIS.map((emoji) => {
              const selected = lastReactedEmoji === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onReact(emoji)}
                  aria-label={`Thả cảm xúc ${emoji}`}
                  className={`flex ${compact ? "h-9 text-base" : "h-10 text-lg"} items-center justify-center rounded-xl border transition active:scale-95 ${
                    selected
                      ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] shadow-[0_0_0_1px_rgba(255,184,0,0.35)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        </div>

        {toast ? (
          <div className="rounded-xl border border-[var(--border-amber)] bg-[var(--accent-amber-soft)] px-3 py-2 text-xs font-medium text-[var(--accent-amber)]">
            {toast}
          </div>
        ) : null}
      </div>

      {/* Bottom Reply Composer */}
      {!isOwnMoment ? (
        <form
          onSubmit={onSubmitReply}
          className="flex items-center gap-2 border-t border-[var(--border-hairline)] pt-3.5"
        >
          <input
            type="text"
            value={replyText}
            onChange={(e) => onReplyTextChange(e.target.value)}
            placeholder={`Nhắn cho ${authorName}...`}
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-amber)] focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            aria-label="Gửi tin nhắn trả lời"
            disabled={!canSubmitReply}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
              canSubmitReply
                ? "bg-[var(--accent-amber)] text-[var(--accent-ink)] shadow-[0_6px_18px_rgba(255,184,0,0.25)] hover:bg-[var(--accent-amber-hover)]"
                : "cursor-not-allowed border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
            }`}
          >
            <Send className="h-3.5 w-3.5" />
            <span>{sendingReply ? "Đang gửi..." : "Gửi"}</span>
          </button>
        </form>
      ) : (
        <div className="space-y-1 border-t border-[var(--border-hairline)] pt-3 text-xs text-[var(--text-muted)]">
          <div>
            Khoảnh khắc của bạn · Locket không hỗ trợ sửa ảnh/chú thích sau khi đăng (có thể xem
            lượt xem hoặc xóa ở phía trên).
          </div>
          <div>
            Phím <span className="font-mono-code text-[var(--text-secondary)]">←</span> /{" "}
            <span className="font-mono-code text-[var(--text-secondary)]">→</span> chuyển tin
            {onCloseModal ? " · Esc để đóng" : " · Đúp chuột vào ảnh để phóng to"}
          </div>
        </div>
      )}
    </div>
  );
}

export function FeedView({ initialFriendUid = null }: FeedViewProps) {
  const {
    client,
    uid,
    profile,
    friends,
    moments,
    feedLoading,
    feedLoadingMore,
    feedError,
    isFeedExhausted,
    settings,
    refreshFeed,
    loadMoreFeed,
    removeMomentLocally,
  } = useLocket();

  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(initialFriendUid);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [viewsPanel, setViewsPanel] = useState<MomentViewsResult | null>(null);
  const [viewsLoading, setViewsLoading] = useState(false);
  const [reactedByMoment, setReactedByMoment] = useState<Record<string, string>>({});

  const viewedUidsRef = useRef<Set<string>>(new Set());
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const layoutMode: FeedLayoutMode = settings.feedLayout;
  const currentExhausted = isFeedExhausted(selectedFriendUid ?? undefined);
  const friendMap = useMemo(() => new Map(friends.map((f) => [f.uid, f.profile])), [friends]);

  useEffect(() => {
    setSelectedFriendUid(initialFriendUid);
    setSelectedIndex(0);
    setLightboxOpen(false);
  }, [initialFriendUid]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const filteredMoments = useMemo<MomentItem[]>(() => {
    if (!selectedFriendUid) return moments;
    return moments.filter((m) => m.userUid === selectedFriendUid);
  }, [moments, selectedFriendUid]);

  const indexByUid = useMemo(() => {
    const map = new Map<string, number>();
    filteredMoments.forEach((m, idx) => map.set(m.momentUid, idx));
    return map;
  }, [filteredMoments]);

  const groupedSections = useMemo(() => {
    const groups: Array<{ label: string; items: MomentItem[] }> = [];
    const byLabel = new Map<string, MomentItem[]>();
    for (const item of filteredMoments) {
      const label = getDateBucketLabel(item.createdAt);
      let arr = byLabel.get(label);
      if (!arr) {
        arr = [];
        byLabel.set(label, arr);
        groups.push({ label, items: arr });
      }
      arr.push(item);
    }
    return groups;
  }, [filteredMoments]);

  const activeMoment = filteredMoments[selectedIndex] ?? filteredMoments[0] ?? null;
  const activeMomentUid = activeMoment?.momentUid ?? null;
  const isOwnMoment = Boolean(activeMoment && uid && activeMoment.userUid === uid);

  useEffect(() => {
    if (selectedIndex >= filteredMoments.length && filteredMoments.length > 0) {
      setSelectedIndex(0);
    }
  }, [selectedIndex, filteredMoments.length]);

  useEffect(() => {
    if (activeMomentUid !== undefined) {
      setViewsPanel(null);
      setShareOpen(false);
      setConfirmDelete(false);
    }
  }, [activeMomentUid]);

  useEffect(() => {
    if (!client || !activeMomentUid || isOwnMoment || settings.ghostMode) return;
    if (viewedUidsRef.current.has(activeMomentUid)) return;
    viewedUidsRef.current.add(activeMomentUid);
    void client.moments.markAsViewed(activeMomentUid).catch(() => undefined);
  }, [client, activeMomentUid, isOwnMoment, settings.ghostMode]);

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;
    const isDesktopScroll = window.matchMedia("(min-width: 768px)").matches;
    const rootEl = layoutMode && isDesktopScroll ? gridScrollRef.current : null;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (
          entry?.isIntersecting &&
          !feedLoading &&
          !feedLoadingMore &&
          !feedError &&
          !currentExhausted &&
          filteredMoments.length > 0
        ) {
          void loadMoreFeed(selectedFriendUid ?? undefined);
        }
      },
      { root: rootEl, rootMargin: "360px 0px", threshold: 0.01 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    layoutMode,
    feedLoading,
    feedLoadingMore,
    feedError,
    currentExhausted,
    filteredMoments.length,
    loadMoreFeed,
    selectedFriendUid,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && lightboxOpen) {
        setLightboxOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowRight") {
        setSelectedIndex((i) => Math.min(filteredMoments.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        setSelectedIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filteredMoments.length, lightboxOpen]);

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }

  async function handleFilterFriend(friendUid: string | null) {
    setSelectedFriendUid(friendUid);
    setSelectedIndex(0);
    setLightboxOpen(false);
    if (friendUid) {
      await refreshFeed(friendUid);
    }
  }

  const handleSelectTile = useCallback(
    (idx: number) => {
      setSelectedIndex(idx);
      const hasPinnedDesktopInspector =
        layoutMode === "split" && window.matchMedia("(min-width: 1024px)").matches;
      if (!hasPinnedDesktopInspector) {
        setLightboxOpen(true);
      }
    },
    [layoutMode],
  );

  async function handleReact(emoji: string) {
    if (!client || !activeMoment) return;
    setReactedByMoment((prev) => ({ ...prev, [activeMoment.momentUid]: emoji }));
    try {
      await client.moments.reactToMoment(activeMoment.momentUid, emoji);
      showToast(`Đã thả ${emoji}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Thả cảm xúc thất bại");
    }
  }

  async function handleQuickReply(e: FormEvent) {
    e.preventDefault();
    if (!client || !activeMoment || !replyText.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      await client.chat.sendMessage({
        receiverUid: activeMoment.userUid,
        momentUid: activeMoment.momentUid,
        text: replyText.trim(),
      });
      setReplyText("");
      showToast("Đã gửi tin nhắn trả lời!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Gửi tin nhắn thất bại");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleShareToFriend(friendUid: string, friendName: string) {
    if (!client || !activeMoment) return;
    try {
      await client.chat.sendMessage({
        receiverUid: friendUid,
        momentUid: activeMoment.momentUid,
      });
      setShareOpen(false);
      showToast(`Đã chia sẻ Locket tới ${friendName}!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Chia sẻ thất bại");
    }
  }

  async function handleLoadViews() {
    if (!client || !activeMoment) return;
    setViewsLoading(true);
    try {
      const data = await client.moments.getMomentViews(activeMoment.momentUid);
      setViewsPanel(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể tải lượt xem");
    } finally {
      setViewsLoading(false);
    }
  }

  async function handleSaveMedia() {
    if (!activeMoment) return;
    const rawUrl = activeMoment.videoUrl ?? activeMoment.imageUrl ?? activeMoment.thumbnailUrl;
    const url = sanitizeTrustedMediaUrl(rawUrl);
    if (!url) {
      showToast("Nguồn media không hợp lệ hoặc ngoài danh sách tin cậy.");
      return;
    }
    const ext = activeMoment.videoUrl ? "mp4" : "webp";
    try {
      const ok = await saveMediaToDisk(url, `locket_${activeMoment.momentUid}.${ext}`);
      if (ok) showToast("Đã lưu media về máy!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lưu media thất bại");
    }
  }

  async function handleDeleteMoment() {
    if (!client || !activeMoment || !isOwnMoment) return;
    try {
      await client.moments.deleteMoment(activeMoment.momentUid, activeMoment.userUid);
      await removeMomentLocally(activeMoment.momentUid);
      setConfirmDelete(false);
      setLightboxOpen(false);
      showToast("Đã xóa khoảnh khắc.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Xóa thất bại");
    }
  }

  const sentinelFooter = (
    <div
      ref={loadMoreSentinelRef}
      className="flex flex-col items-center justify-center gap-2 py-5 text-xs"
    >
      {feedLoadingMore ? (
        <span className="text-[var(--text-secondary)]">Đang tải thêm 30 khoảnh khắc...</span>
      ) : feedError ? (
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-red-500/35 bg-[var(--danger-soft)] px-3.5 py-2 text-[var(--danger)]">
          <span>{feedError}</span>
          <button
            type="button"
            onClick={() =>
              filteredMoments.length === 0
                ? void refreshFeed(selectedFriendUid ?? undefined)
                : void loadMoreFeed(selectedFriendUid ?? undefined)
            }
            className="rounded-lg border border-[var(--border-amber)] bg-[var(--bg-surface)] px-2.5 py-1 font-semibold text-[var(--accent-amber)] hover:bg-[var(--bg-elevated)]"
          >
            Thử lại
          </button>
        </div>
      ) : !currentExhausted && filteredMoments.length > 0 ? (
        <button
          type="button"
          onClick={() => void loadMoreFeed(selectedFriendUid ?? undefined)}
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:bg-[var(--bg-elevated)]"
        >
          Tải thêm 30 tin
        </button>
      ) : filteredMoments.length > 0 ? (
        <span className="text-[var(--text-muted)]">
          Đã hiển thị toàn bộ {filteredMoments.length} khoảnh khắc
        </span>
      ) : null}
    </div>
  );

  const positionLabel =
    filteredMoments.length > 0
      ? `${Math.min(selectedIndex + 1, filteredMoments.length)} / ${filteredMoments.length}`
      : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 p-4 md:h-full md:min-h-0 md:p-5">
      {/* Top Toolbar: Friend Filter Strip Only (Layout Switching Lives in Settings) */}
      <div className="flex shrink-0 items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => void handleFilterFriend(null)}
            className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition tabular-nums ${
              selectedFriendUid === null
                ? "border-[var(--border-amber)] bg-[var(--accent-amber)] text-[var(--accent-ink)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            Tất cả ({friends.length})
          </button>

          {uid
            ? (() => {
                const safeSelfAvatar = sanitizeTrustedMediaUrl(profile?.profilePictureUrl);
                return (
                  <button
                    type="button"
                    onClick={() => void handleFilterFriend(uid)}
                    className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      selectedFriendUid === uid
                        ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {safeSelfAvatar ? (
                      <img
                        src={safeSelfAvatar}
                        alt={profile?.displayName ?? "Của tôi"}
                        className="h-5 w-5 rounded-full object-cover"
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-amber-soft)] text-xs font-bold text-[var(--accent-amber)]">
                        {(profile?.displayName ?? "T").slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span>Của tôi</span>
                  </button>
                );
              })()
            : null}

          {friends.map((f) => {
            const active = selectedFriendUid === f.uid;
            const safeFriendAvatar = sanitizeTrustedMediaUrl(f.profile?.profilePictureUrl);
            return (
              <button
                key={f.uid}
                type="button"
                onClick={() => void handleFilterFriend(f.uid)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {safeFriendAvatar ? (
                  <img
                    src={safeFriendAvatar}
                    alt={f.profile?.displayName ?? f.uid.slice(0, 6)}
                    className="h-5 w-5 rounded-full object-cover"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-xs font-bold">
                    {(f.profile?.displayName ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span>{f.profile?.displayName ?? f.uid.slice(0, 6)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty / Loading State */}
      {filteredMoments.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-12 text-center text-sm text-[var(--text-secondary)]">
          {feedLoading ? "Đang tải khoảnh khắc..." : "Chưa có khoảnh khắc nào trong bộ lọc này."}
        </div>
      ) : layoutMode === "split" ? (
        /* Split layout: infinite grid + pinned detail panel */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_420px]">
          <div ref={gridScrollRef} className="min-w-0 pr-1 md:min-h-0 md:overflow-y-auto">
            <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-semibold tabular-nums">
                Lịch sử khoảnh khắc ({filteredMoments.length})
              </span>
              {!currentExhausted ? (
                <button
                  type="button"
                  onClick={() => void loadMoreFeed(selectedFriendUid ?? undefined)}
                  disabled={feedLoadingMore}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] disabled:cursor-not-allowed disabled:text-[var(--text-muted)]"
                >
                  {feedLoadingMore ? "Đang tải..." : "Tải thêm 30 tin"}
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {filteredMoments.map((m, idx) => (
                <MomentGridCard
                  key={m.momentUid}
                  moment={m}
                  index={idx}
                  active={idx === selectedIndex}
                  onSelect={handleSelectTile}
                />
              ))}
              {feedLoadingMore
                ? SKELETON_KEYS.map((skKey) => (
                    <div
                      key={skKey}
                      aria-hidden="true"
                      className="aspect-square animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                    />
                  ))
                : null}
            </div>
            {sentinelFooter}
          </div>

          {/* Right Pinned Inspector */}
          {activeMoment ? (
            <aside className="hidden min-h-0 min-w-0 flex-col overflow-y-auto rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-4 shadow-xl lg:flex">
              <div className="flex flex-1 flex-col gap-4">
                <MomentMediaFrame
                  moment={activeMoment}
                  muted={muted}
                  onToggleMute={() => setMuted((m) => !m)}
                  canPrev={selectedIndex > 0}
                  canNext={selectedIndex < filteredMoments.length - 1}
                  onPrev={() => setSelectedIndex((i) => Math.max(0, i - 1))}
                  onNext={() =>
                    setSelectedIndex((i) => Math.min(filteredMoments.length - 1, i + 1))
                  }
                  onOpenLightbox={() => setLightboxOpen(true)}
                  maxWidthClass="max-w-[330px]"
                  {...(positionLabel ? { positionLabel } : {})}
                />

                <MomentDetailPanel
                  moment={activeMoment}
                  isOwnMoment={isOwnMoment}
                  friends={friends}
                  friendMap={friendMap}
                  viewsPanel={viewsPanel}
                  viewsLoading={viewsLoading}
                  replyText={replyText}
                  sendingReply={sendingReply}
                  lastReactedEmoji={reactedByMoment[activeMoment.momentUid] ?? null}
                  onReplyTextChange={setReplyText}
                  onSubmitReply={(e) => void handleQuickReply(e)}
                  onReact={(emoji) => void handleReact(emoji)}
                  onSaveMedia={() => void handleSaveMedia()}
                  onLoadViews={() => void handleLoadViews()}
                  onDeleteMoment={() => void handleDeleteMoment()}
                  confirmDelete={confirmDelete}
                  onRequestDelete={() => setConfirmDelete(true)}
                  onCancelDelete={() => setConfirmDelete(false)}
                  shareOpen={shareOpen}
                  onToggleShare={() => setShareOpen((s) => !s)}
                  onShareToFriend={(fUid, fName) => void handleShareToFriend(fUid, fName)}
                  toast={toast}
                  compact
                />
              </div>
            </aside>
          ) : null}
        </div>
      ) : (
        /* Full-width date-grouped gallery + lightbox viewer */
        <div
          ref={gridScrollRef}
          className="min-w-0 flex-1 space-y-5 pr-1 md:min-h-0 md:overflow-y-auto"
        >
          {groupedSections.map((section) => (
            <section key={section.label} className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[var(--accent-amber)] tabular-nums">
                  {section.label} ({section.items.length})
                </h2>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
                {section.items.map((m) => {
                  const idx = indexByUid.get(m.momentUid) ?? 0;
                  return (
                    <MomentGridCard
                      key={m.momentUid}
                      moment={m}
                      index={idx}
                      active={idx === selectedIndex}
                      onSelect={handleSelectTile}
                    />
                  );
                })}
              </div>
            </section>
          ))}

          {feedLoadingMore ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
              {SKELETON_KEYS.map((skKey) => (
                <div
                  key={skKey}
                  aria-hidden="true"
                  className="aspect-square animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                />
              ))}
            </div>
          ) : null}

          {sentinelFooter}
        </div>
      )}

      {/* Commercial Frosted Lightbox Modal */}
      {lightboxOpen && activeMoment ? (
        <dialog
          open
          aria-label="Xem chi tiết Locket"
          className="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-transparent p-3 sm:p-6"
        >
          <button
            type="button"
            aria-label="Đóng nền cửa sổ xem ảnh"
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 bg-black/82 backdrop-blur-md"
          />

          <div className="locket-modal-in relative z-10 grid max-h-[92vh] w-full max-w-[920px] grid-cols-1 overflow-y-auto rounded-3xl border border-white/15 bg-[var(--bg-panel)] shadow-[0_32px_90px_rgba(0,0,0,0.78)] lg:grid-cols-[440px_minmax(0,1fr)] lg:overflow-hidden">
            <div className="flex min-w-0 items-center justify-center border-b border-[var(--border-hairline)] lg:border-b-0 lg:border-r">
              <MomentMediaFrame
                moment={activeMoment}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                canPrev={selectedIndex > 0}
                canNext={selectedIndex < filteredMoments.length - 1}
                onPrev={() => setSelectedIndex((i) => Math.max(0, i - 1))}
                onNext={() => setSelectedIndex((i) => Math.min(filteredMoments.length - 1, i + 1))}
                maxWidthClass="max-w-[392px]"
                showAmbientBackdrop
                {...(positionLabel ? { positionLabel } : {})}
              />
            </div>

            <div className="flex min-w-0 flex-col overflow-y-auto p-5 lg:p-6">
              <MomentDetailPanel
                moment={activeMoment}
                isOwnMoment={isOwnMoment}
                friends={friends}
                friendMap={friendMap}
                viewsPanel={viewsPanel}
                viewsLoading={viewsLoading}
                replyText={replyText}
                sendingReply={sendingReply}
                lastReactedEmoji={reactedByMoment[activeMoment.momentUid] ?? null}
                onReplyTextChange={setReplyText}
                onSubmitReply={(e) => void handleQuickReply(e)}
                onReact={(emoji) => void handleReact(emoji)}
                onSaveMedia={() => void handleSaveMedia()}
                onLoadViews={() => void handleLoadViews()}
                onDeleteMoment={() => void handleDeleteMoment()}
                confirmDelete={confirmDelete}
                onRequestDelete={() => setConfirmDelete(true)}
                onCancelDelete={() => setConfirmDelete(false)}
                shareOpen={shareOpen}
                onToggleShare={() => setShareOpen((s) => !s)}
                onShareToFriend={(fUid, fName) => void handleShareToFriend(fUid, fName)}
                onCloseModal={() => setLightboxOpen(false)}
                toast={toast}
              />
            </div>
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
