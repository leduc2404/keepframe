import {
  type ChatMessage,
  type ConversationSummary,
  DEFAULT_QUICK_REACTIONS,
} from "@keepframe/core";
import { ArrowDown, EyeOff, Radio, Search, Send, Trash2, X } from "lucide-react";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { loadCachedConversations, saveCachedConversations } from "../lib/cache-db.ts";
import { useLocket } from "../lib/client-context.tsx";
import { formatRelativeTimeVi, sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";
import {
  connectChatWs,
  disconnectChatWs,
  isTauriRuntime,
  subscribeAppEvent,
} from "../lib/runtime.ts";

type MessageLoadMode = "initial" | "poll" | "send" | "mutate";

function computeMessagesFingerprint(list: ChatMessage[]): string {
  const lastId = list[list.length - 1]?.messageId ?? "";
  let rxCount = 0;
  let rxSig = "";
  for (const m of list) {
    rxCount += m.reactions.length;
    if (m.reactions.length > 0) {
      rxSig += `${m.messageId}:${m.reactions.map((r) => `${r.senderUid}:${r.emoji}`).join(",")};`;
    }
  }
  return `${list.length}:${lastId}:${rxCount}:${rxSig}`;
}

export function ChatView({ initialPeerUid = null }: { initialPeerUid?: string | null }) {
  const { client, uid, friends, settings, updateSettings } = useLocket();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activePeerUid, setActivePeerUid] = useState<string | null>(initialPeerUid);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftText, setDraftText] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [wsState, setWsState] = useState<"idle" | "connecting" | "connected" | "polling">("idle");
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [newBelowCount, setNewBelowCount] = useState(0);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const pendingScrollModeRef = useRef<"instant" | "smooth" | null>(null);
  const lastFingerprintRef = useRef("");
  const lastSeenMsgIdRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const activeConvIdRef = useRef<string | null>(activeConvId);
  const activePeerUidRef = useRef<string | null>(activePeerUid);
  activeConvIdRef.current = activeConvId;
  activePeerUidRef.current = activePeerUid;

  const loadConversations = useCallback(async () => {
    if (!client || !uid) return;
    const cached = await loadCachedConversations(uid);
    if (cached.length > 0) setConversations(cached);

    const live = await client.chat.listConversations(true);
    setConversations(live);
    void saveCachedConversations(uid, live);

    if (initialPeerUid) {
      const match = live.find((c) => c.peerUid === initialPeerUid);
      setActivePeerUid(initialPeerUid);
      setActiveConvId(match?.conversationId ?? null);
    } else if (!activeConvIdRef.current && !activePeerUidRef.current && live[0]) {
      setActiveConvId(live[0].conversationId);
      setActivePeerUid(live[0].peerUid);
    }
  }, [client, uid, initialPeerUid]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    const onManualSync = () => {
      void loadConversations();
    };
    const onPeerPurged = (ev: Event) => {
      const peerUid = (ev as CustomEvent<{ peerUid?: string }>).detail?.peerUid;
      if (!peerUid) return;
      setConversations((prev) =>
        prev.filter((c) => c.peerUid !== peerUid && !c.members.includes(peerUid)),
      );
      if (activePeerUidRef.current === peerUid) {
        setActivePeerUid(null);
        setActiveConvId(null);
        setMessages([]);
        setPreviewImageUrl(null);
      }
    };
    window.addEventListener("locket:manual-sync", onManualSync);
    window.addEventListener("locket:peer-purged", onPeerPurged);
    return () => {
      window.removeEventListener("locket:manual-sync", onManualSync);
      window.removeEventListener("locket:peer-purged", onPeerPurged);
    };
  }, [loadConversations]);

  const loadMessages = useCallback(
    async (convId: string, mode: MessageLoadMode = "poll") => {
      if (!client) return;
      const seq = ++requestSeqRef.current;

      if (mode === "initial") {
        setLoadingMsgs(true);
        lastFingerprintRef.current = "";
        lastSeenMsgIdRef.current = null;
        isNearBottomRef.current = true;
        setNewBelowCount(0);
        setShowJumpToBottom(false);
      }

      try {
        const list = await client.chat.getMessages(convId);
        if (seq !== requestSeqRef.current || activeConvIdRef.current !== convId) {
          return;
        }

        const fp = computeMessagesFingerprint(list);
        if (mode === "poll" && fp === lastFingerprintRef.current) {
          return;
        }

        const prevLastId = lastSeenMsgIdRef.current;
        const nextLastId = list[list.length - 1]?.messageId ?? null;
        const hasNewTail = Boolean(prevLastId && nextLastId && nextLastId !== prevLastId);

        if (mode === "initial") {
          pendingScrollModeRef.current = "instant";
        } else if (mode === "send") {
          pendingScrollModeRef.current = "smooth";
          isNearBottomRef.current = true;
          setShowJumpToBottom(false);
          setNewBelowCount(0);
        } else if (mode === "poll") {
          if (hasNewTail && isNearBottomRef.current) {
            pendingScrollModeRef.current = "smooth";
          } else if (hasNewTail && !isNearBottomRef.current) {
            pendingScrollModeRef.current = null;
            const prevIdx = list.findIndex((m) => m.messageId === prevLastId);
            const added = prevIdx >= 0 ? list.length - 1 - prevIdx : 1;
            setNewBelowCount((c) => c + Math.max(1, added));
          } else {
            pendingScrollModeRef.current = null;
          }
        } else {
          pendingScrollModeRef.current = null;
        }

        lastFingerprintRef.current = fp;
        lastSeenMsgIdRef.current = nextLastId;
        setMessages(list);

        if (mode === "initial" || (mode === "poll" && hasNewTail && isNearBottomRef.current)) {
          await client.chat
            .markAsRead({
              conversationUid: convId,
              sendReadReceipt: !settings.ghostMode,
            })
            .catch(() => undefined);
        }
      } finally {
        if (mode === "initial") {
          setLoadingMsgs(false);
        }
      }
    },
    [client, settings.ghostMode],
  );

  const loadMessagesRef = useRef(loadMessages);
  loadMessagesRef.current = loadMessages;

  useLayoutEffect(() => {
    const mode = pendingScrollModeRef.current;
    const el = messagesContainerRef.current;
    if (!mode || !el || messages.length === 0) return;
    pendingScrollModeRef.current = null;
    if (mode === "instant") {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [messages]);

  useEffect(() => {
    if (activeConvId) {
      setMessages([]);
      void loadMessages(activeConvId, "initial");
    } else {
      requestSeqRef.current += 1;
      lastFingerprintRef.current = "";
      lastSeenMsgIdRef.current = null;
      setMessages([]);
      setNewBelowCount(0);
      setShowJumpToBottom(false);
    }
  }, [activeConvId, loadMessages]);

  useEffect(() => {
    if (!previewImageUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewImageUrl(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewImageUrl]);

  // Real-time WebSocket (native Tauri) or clean 6s polling fallback in Vite preview
  useEffect(() => {
    if (!client || !activePeerUid) return;
    let active = true;
    let unsubStatus: (() => void) | undefined;
    let unsubMsg: (() => void) | undefined;

    if (isTauriRuntime()) {
      void subscribeAppEvent<{ state: string }>("chat:ws-status", (payload) => {
        if (!active) return;
        if (payload.state === "connected") setWsState("connected");
        else if (payload.state === "connecting") setWsState("connecting");
        else setWsState("polling");
      }).then((fn) => {
        if (!active) {
          fn();
        } else {
          unsubStatus = fn;
        }
      });

      void subscribeAppEvent<{ raw: string }>("chat:ws-message", () => {
        if (active && activeConvId) {
          void loadMessagesRef.current(activeConvId, "poll");
        }
      }).then((fn) => {
        if (!active) {
          fn();
        } else {
          unsubMsg = fn;
        }
      });

      void client.chat.buildWebSocketConfig(activePeerUid).then((cfg) => {
        if (active) {
          void connectChatWs(cfg.url, cfg.headers);
        }
      });

      return () => {
        active = false;
        unsubStatus?.();
        unsubMsg?.();
        void disconnectChatWs();
      };
    }

    setWsState("polling");
    const timer = window.setInterval(() => {
      if (activeConvId) {
        void loadMessagesRef.current(activeConvId, "poll");
      }
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [client, activePeerUid, activeConvId]);

  function handleMessagesScroll() {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 100;
    isNearBottomRef.current = nearBottom;
    setShowJumpToBottom(!nearBottom);
    if (nearBottom && newBelowCount > 0) {
      setNewBelowCount(0);
    }
  }

  function scrollToBottomSmooth() {
    const el = messagesContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    setNewBelowCount(0);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!client || !activePeerUid || !draftText.trim()) return;
    const text = draftText.trim();
    setDraftText("");
    const res = await client.chat.sendMessage({
      receiverUid: activePeerUid,
      text,
    });
    const convId = res.conversationUid ?? activeConvId;
    if (convId) {
      if (convId !== activeConvId) {
        setActiveConvId(convId);
      } else {
        await loadMessages(convId, "send");
      }
      await loadConversations();
    }
  }

  async function handleRecall(messageId: string) {
    if (!client || !activeConvId) return;
    await client.chat.deleteMessage(activeConvId, messageId);
    await loadMessages(activeConvId, "mutate");
  }

  async function handleReactMessage(msg: ChatMessage, emoji: string) {
    if (!client || !activeConvId) return;
    const alreadyReactedSame = Boolean(
      uid && msg.reactions.some((r) => r.senderUid === uid && r.emoji === emoji),
    );
    if (alreadyReactedSame) {
      await client.chat.removeMessageReaction(activeConvId, msg.messageId);
    } else {
      await client.chat.reactToMessage(activeConvId, msg.messageId, emoji);
    }
    await loadMessages(activeConvId, "mutate");
  }

  async function handleRemoveOwnReaction(msg: ChatMessage) {
    if (!client || !activeConvId || !uid) return;
    const hasOwn = msg.reactions.some((r) => r.senderUid === uid);
    if (!hasOwn) return;
    await client.chat.removeMessageReaction(activeConvId, msg.messageId);
    await loadMessages(activeConvId, "mutate");
  }

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const name = c.peerProfile?.displayName.toLowerCase() ?? "";
      const username = c.peerProfile?.username?.toLowerCase() ?? "";
      const peerId = c.peerUid?.toLowerCase() ?? "";
      return name.includes(q) || username.includes(q) || peerId.includes(q);
    });
  }, [conversations, searchQuery]);

  const friendsWithoutConversation = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const existingPeers = new Set(conversations.map((c) => c.peerUid).filter(Boolean));
    return friends.filter((f) => {
      if (existingPeers.has(f.uid)) return false;
      if (!q) return true;
      const name = f.profile?.displayName.toLowerCase() ?? "";
      const username = f.profile?.username?.toLowerCase() ?? "";
      return name.includes(q) || username.includes(q) || f.uid.toLowerCase().includes(q);
    });
  }, [conversations, friends, searchQuery]);

  const peerFriend = friends.find((f) => f.uid === activePeerUid)?.profile;
  const activeConv = conversations.find((c) => c.conversationId === activeConvId);
  const peerDisplayName =
    activeConv?.peerProfile?.displayName ??
    peerFriend?.displayName ??
    activePeerUid ??
    "Chọn hội thoại";

  return (
    <div className="grid h-full min-h-0 overflow-hidden grid-cols-1 md:grid-cols-[300px_1fr]">
      {/* Left Conversation List */}
      <aside className="flex min-h-0 max-h-56 flex-col overflow-hidden border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] md:max-h-none md:border-b-0 md:border-r">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <span className="font-display text-sm font-semibold">
            Hội thoại ({conversations.length})
          </span>
          <button
            type="button"
            onClick={() => updateSettings({ ghostMode: !settings.ghostMode })}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
              settings.ghostMode
                ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            }`}
            title="Bật để xem tin nhắn và moment mà không gửi thông báo Đã xem"
          >
            <EyeOff className="h-3 w-3" />
            <span>Ghost {settings.ghostMode ? "ON" : "OFF"}</span>
          </button>
        </div>

        <div className="border-b border-[var(--border-hairline)] px-3 py-2">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm bạn bè hoặc hội thoại..."
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1">
          {filteredConversations.map((conv) => {
            const active = conv.conversationId === activeConvId;
            return (
              <button
                key={conv.conversationId}
                type="button"
                onClick={() => {
                  setActiveConvId(conv.conversationId);
                  setActivePeerUid(conv.peerUid);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                  active
                    ? "bg-[var(--accent-amber-soft)] border border-[var(--border-amber)]"
                    : "hover:bg-[var(--bg-elevated)] border border-transparent"
                }`}
              >
                {sanitizeTrustedMediaUrl(conv.peerProfile?.profilePictureUrl) ? (
                  <img
                    src={sanitizeTrustedMediaUrl(conv.peerProfile?.profilePictureUrl) ?? ""}
                    alt={conv.peerProfile?.displayName ?? ""}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 shrink-0 rounded-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-xs font-bold text-[var(--accent-amber)]">
                    {(conv.peerProfile?.displayName ?? "?").slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">
                      {conv.peerProfile?.displayName ?? conv.peerUid?.slice(0, 8)}
                    </span>
                    <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                      {formatRelativeTimeVi(conv.latestMessage.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-[var(--text-secondary)]">
                      {conv.latestMessage.text || "Đã gửi một Locket"}
                    </span>
                    {!conv.isRead && conv.unreadCount > 0 ? (
                      <span className="rounded-full bg-[var(--accent-amber)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-ink)]">
                        {conv.unreadCount}
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}

          {friendsWithoutConversation.length > 0 ? (
            <div className="pt-2">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Nhắn tin mới
              </div>
              {friendsWithoutConversation.map((friend) => {
                const selected = activeConvId === null && activePeerUid === friend.uid;
                const name = friend.profile?.displayName ?? friend.uid.slice(0, 8);
                return (
                  <button
                    key={friend.uid}
                    type="button"
                    onClick={() => {
                      setActiveConvId(null);
                      setActivePeerUid(friend.uid);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                      selected
                        ? "bg-[var(--accent-amber-soft)] border border-[var(--border-amber)]"
                        : "hover:bg-[var(--bg-elevated)] border border-transparent"
                    }`}
                  >
                    {sanitizeTrustedMediaUrl(friend.profile?.profilePictureUrl) ? (
                      <img
                        src={sanitizeTrustedMediaUrl(friend.profile?.profilePictureUrl) ?? ""}
                        alt={name}
                        referrerPolicy="no-referrer"
                        className="h-8 w-8 shrink-0 rounded-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-xs font-bold text-[var(--accent-amber)]">
                        {name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold">{name}</div>
                      <div className="truncate text-[11px] text-[var(--text-muted)]">
                        {friend.profile?.username
                          ? `@${friend.profile.username}`
                          : "Bắt đầu trò chuyện"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </aside>

      {/* Right Chat Stream */}
      <div className="relative flex min-h-0 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 px-5 py-3">
          <div className="font-display text-sm font-bold">{peerDisplayName}</div>
          <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <Radio
              className={`h-3.5 w-3.5 ${
                wsState === "connected" ? "text-[var(--success)]" : "text-[var(--accent-amber)]"
              }`}
            />
            <span>
              {wsState === "connected"
                ? "WebSocket Live"
                : wsState === "connecting"
                  ? "Đang kết nối..."
                  : "Sync tự động"}
            </span>
          </div>
        </div>

        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
        >
          {loadingMsgs && messages.length === 0 ? (
            <div className="text-center text-xs text-[var(--text-muted)]">Đang tải tin nhắn...</div>
          ) : messages.length === 0 ? (
            <div className="text-center text-xs text-[var(--text-muted)]">
              Chọn một người bạn để xem lịch sử hoặc nhắn tin ngay.
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.messageId}
                className={`group flex flex-col ${msg.isMe ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-sm ${
                    msg.isMe
                      ? "bg-[var(--accent-amber)] text-[var(--accent-ink)] font-medium"
                      : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                  }`}
                >
                  {sanitizeTrustedMediaUrl(msg.thumbnailUrl) ? (
                    <button
                      type="button"
                      onClick={() => setPreviewImageUrl(sanitizeTrustedMediaUrl(msg.thumbnailUrl))}
                      aria-label="Phóng to ảnh Locket"
                      className="mb-2 block overflow-hidden rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--accent-amber)]"
                    >
                      <img
                        src={sanitizeTrustedMediaUrl(msg.thumbnailUrl) ?? ""}
                        alt="Moment đính kèm"
                        referrerPolicy="no-referrer"
                        className="h-40 w-40 object-cover transition hover:scale-105"
                        loading="lazy"
                        decoding="async"
                      />
                    </button>
                  ) : null}
                  {msg.text ? (
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                  ) : null}
                  {!msg.text && msg.replyMomentUid ? (
                    <div className="text-xs opacity-75">Đã chia sẻ một Locket</div>
                  ) : null}
                </div>

                <div className="mt-1 flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                  <span>{formatRelativeTimeVi(msg.createdAt)}</span>
                  {msg.reactions.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleRemoveOwnReaction(msg)}
                      title={
                        uid && msg.reactions.some((r) => r.senderUid === uid)
                          ? "Nhấn để gỡ cảm xúc của bạn"
                          : undefined
                      }
                      className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs hover:border-[var(--border-amber)]"
                    >
                      {msg.reactions.map((r) => r.emoji).join(" ")}
                    </button>
                  ) : null}
                  {msg.isMe ? (
                    <button
                      type="button"
                      onClick={() => void handleRecall(msg.messageId)}
                      aria-label="Thu hồi tin nhắn"
                      className="opacity-0 transition group-hover:opacity-100 hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ) : (
                    <span className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                      {DEFAULT_QUICK_REACTIONS.map((e) => (
                        <button
                          key={e}
                          type="button"
                          onClick={() => void handleReactMessage(msg, e)}
                          className="hover:scale-125"
                        >
                          {e}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {showJumpToBottom || newBelowCount > 0 ? (
          <button
            type="button"
            onClick={scrollToBottomSmooth}
            aria-label="Cuộn xuống tin nhắn mới nhất"
            className="absolute bottom-16 right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-amber)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-xs font-semibold text-[var(--accent-amber)] shadow-lg backdrop-blur-md transition hover:bg-[var(--accent-amber)] hover:text-[var(--accent-ink)]"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>{newBelowCount > 0 ? `${newBelowCount} tin nhắn mới` : "Về mới nhất"}</span>
          </button>
        ) : null}

        <form
          onSubmit={(e) => void handleSend(e)}
          className="flex shrink-0 gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
        >
          <input
            type="text"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            disabled={!activePeerUid}
            placeholder={activePeerUid ? `Nhắn cho ${peerDisplayName}...` : "Chọn hội thoại..."}
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-amber)] focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Gửi tin nhắn"
            disabled={!activePeerUid || !draftText.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-amber)] px-4 py-2 text-xs font-bold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)] disabled:cursor-not-allowed disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)]"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Gửi</span>
          </button>
        </form>
      </div>

      {/* Lightbox Preview for Attached Moment Thumbnail */}
      {previewImageUrl ? (
        <dialog
          open
          aria-label="Xem ảnh Locket phóng to"
          className="fixed inset-0 z-50 m-0 flex h-full w-full max-h-none max-w-none items-center justify-center border-0 bg-transparent p-6"
        >
          <button
            type="button"
            aria-label="Đóng nền xem ảnh"
            onClick={() => setPreviewImageUrl(null)}
            className="fixed inset-0 bg-black/85 backdrop-blur-sm"
          />
          <div className="relative z-10 max-h-[85vh] max-w-[85vw]">
            <button
              type="button"
              onClick={() => setPreviewImageUrl(null)}
              aria-label="Đóng ảnh"
              className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-[var(--bg-surface)] text-white shadow-lg hover:border-[var(--accent-amber)]"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={sanitizeTrustedMediaUrl(previewImageUrl) ?? ""}
              alt="Moment phóng to"
              referrerPolicy="no-referrer"
              className="max-h-[85vh] max-w-[85vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
              loading="lazy"
              decoding="async"
            />
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
