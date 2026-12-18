import {
  type FriendRecord,
  type FriendRequestsResult,
  LocketClient,
  type MomentItem,
  type UserProfile,
} from "@keepframe/core";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  clearAllOfflineCache,
  clearUserOfflineCache,
  deleteCachedMoment,
  hydrateMomentDates,
  loadCachedFriends,
  loadCachedMoments,
  loadCachedProfile,
  purgePeerOfflineCache,
  saveCachedFriends,
  saveCachedMoments,
  saveCachedProfile,
} from "./cache-db.ts";
import { toValidDate } from "./media-utils.ts";
import {
  type DesktopFirebaseKeyConfig,
  DesktopHttpTransport,
  DesktopSessionStore,
  broadcastAppEvent,
  isTauriRuntime,
  maskApiKey,
  resolveDesktopFirebaseKeyConfig,
  saveDesktopFirebaseApiKey,
  sendDesktopNotification,
  subscribeAppEvent,
} from "./runtime.ts";

export type AuthStatus = "booting" | "authenticated" | "unauthenticated";

export type FeedLayoutMode = "split" | "gallery";
export type WidgetPinMode = "desktop" | "floating";

export interface AppSettings {
  pollIntervalSec: number;
  notificationsEnabled: boolean;
  widgetAlwaysOnTop: boolean;
  widgetMode: WidgetPinMode;
  widgetLocked: boolean;
  ghostMode: boolean;
  openWidgetOnStart: boolean;
  feedLayout: FeedLayoutMode;
}

const WINDOW_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `win_${Math.random().toString(36).slice(2)}_${Date.now()}`;

interface MomentsUpdatedEvent {
  senderId?: string;
  moments: MomentItem[];
}

type SettingsUpdatedEvent =
  | {
      senderId?: string;
      settings: AppSettings;
    }
  | AppSettings;

const SETTINGS_STORAGE_KEY = "keepframe_settings_v1";
/** Cap moments sent over Tauri IPC to the floating widget (keeps JSON sync payloads tiny). */
const WIDGET_IPC_MOMENT_LIMIT = 20;

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      const mode: WidgetPinMode =
        parsed.widgetMode === "floating" ||
        (parsed.widgetMode === undefined && parsed.widgetAlwaysOnTop === true)
          ? "floating"
          : "desktop";
      const feedLayout: FeedLayoutMode = parsed.feedLayout === "gallery" ? "gallery" : "split";
      return {
        pollIntervalSec: typeof parsed.pollIntervalSec === "number" ? parsed.pollIntervalSec : 45,
        notificationsEnabled: parsed.notificationsEnabled ?? true,
        widgetAlwaysOnTop: mode === "floating",
        widgetMode: mode,
        widgetLocked: parsed.widgetLocked ?? false,
        ghostMode: parsed.ghostMode ?? false,
        openWidgetOnStart: parsed.openWidgetOnStart ?? false,
        feedLayout,
      };
    }
  } catch {
    // ignore
  }
  return {
    pollIntervalSec: 45,
    notificationsEnabled: true,
    widgetAlwaysOnTop: false,
    widgetMode: "desktop",
    widgetLocked: false,
    ghostMode: false,
    openWidgetOnStart: false,
    feedLayout: "split",
  };
}

interface LocketContextValue {
  client: LocketClient | null;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  configureApiKey: (
    input: string | DesktopFirebaseKeyConfig,
    alreadyPersisted?: boolean,
  ) => Promise<void>;
  authStatus: AuthStatus;
  uid: string | null;
  profile: UserProfile | null;
  friends: FriendRecord[];
  friendRequests: FriendRequestsResult;
  moments: MomentItem[];
  feedLoading: boolean;
  feedLoadingMore: boolean;
  feedExhausted: boolean;
  feedError: string | null;
  isFeedExhausted: (friendUid?: string) => boolean;
  lastSyncAt: Date | null;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  refreshSessionAndBootstrap: (broadcastAuth?: boolean) => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshFeed: (friendUid?: string) => Promise<void>;
  loadMoreFeed: (friendUid?: string) => Promise<void>;
  refreshFriends: () => Promise<void>;
  syncAll: () => Promise<void>;
  prependPostedMoment: (moment: MomentItem) => Promise<void>;
  removeMomentLocally: (momentUid: string) => Promise<void>;
  purgePeerDataLocally: (targetUserUid: string) => Promise<void>;
  logout: () => Promise<void>;
  clearCache: () => Promise<void>;
}

const LocketContext = createContext<LocketContextValue | null>(null);

export function LocketProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<LocketClient | null>(null);
  const [apiKeyMasked, setApiKeyMasked] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("booting");
  const [uid, setUid] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestsResult>({
    incoming: [],
    outgoing: [],
  });
  const [moments, setMoments] = useState<MomentItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [exhaustedByKey, setExhaustedByKey] = useState<Record<string, boolean>>({});
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);

  const clientRef = useRef<LocketClient | null>(null);
  const cursorsByKeyRef = useRef<Map<string, string | null>>(new Map());
  const exhaustedByKeyRef = useRef<Map<string, boolean>>(new Map());
  const deletedMomentIdsRef = useRef<Set<string> | null>(null);
  const feedLoadingMoreRef = useRef(false);
  const refreshGenByKeyRef = useRef<Map<string, number>>(new Map());
  const isMountedRef = useRef(true);
  const momentsRef = useRef<MomentItem[]>([]);
  const newestUidRef = useRef<string | null>(null);
  const knownUidsRef = useRef<Set<string>>(new Set());
  const uidRef = useRef<string | null>(null);
  const pollInFlightRef = useRef(false);

  momentsRef.current = moments;
  const feedExhausted = Boolean(exhaustedByKey.__all__);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    knownUidsRef.current = new Set(moments.map((m) => m.momentUid));
  }, [moments]);

  const setKeyExhausted = useCallback((key: string, value: boolean) => {
    exhaustedByKeyRef.current.set(key, value);
    setExhaustedByKey((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  const isFeedExhausted = useCallback(
    (friendUid?: string) => Boolean(exhaustedByKey[friendUid ?? "__all__"]),
    [exhaustedByKey],
  );

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const merged = { ...prev, ...patch };
      if (patch.widgetMode !== undefined) {
        merged.widgetAlwaysOnTop = patch.widgetMode === "floating";
      } else if (patch.widgetAlwaysOnTop !== undefined) {
        merged.widgetMode = patch.widgetAlwaysOnTop ? "floating" : "desktop";
      }
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
      void broadcastAppEvent<SettingsUpdatedEvent>("locket:settings-updated", {
        senderId: WINDOW_ID,
        settings: merged,
      });
      return merged;
    });
  }, []);

  const hydrateAndSyncUser = useCallback(
    async (sdk: LocketClient, activeUid: string) => {
      const isWidgetContext = window.location.hash.startsWith("#/widget");

      // 1. Instant local-first hydration from Dexie IndexedDB
      const [cachedProf, cachedFriends, cachedMoments] = await Promise.all([
        loadCachedProfile(activeUid),
        isWidgetContext ? Promise.resolve<FriendRecord[]>([]) : loadCachedFriends(activeUid),
        loadCachedMoments(activeUid, 30),
      ]);
      if (!isMountedRef.current) return;

      if (cachedProf) setProfile(cachedProf);
      if (cachedFriends.length > 0) setFriends(cachedFriends);
      if (cachedMoments.length > 0) {
        setMoments(cachedMoments);
        newestUidRef.current = cachedMoments[0]?.momentUid ?? null;
      }

      // 2. Network sync in parallel (widget skips friends/requests to stay lightweight)
      setFeedLoading(true);
      setFeedError(null);
      try {
        const deletedIds = deletedMomentIdsRef.current ?? (await sdk.moments.getDeletedMomentIds());
        deletedMomentIdsRef.current = deletedIds;

        const [liveProfile, liveFriends, liveRequests, liveFeed] = await Promise.all([
          isWidgetContext
            ? Promise.resolve(cachedProf)
            : sdk.user.getProfile(activeUid).catch(() => cachedProf),
          isWidgetContext
            ? Promise.resolve(cachedFriends)
            : sdk.friends.listFriends().catch(() => cachedFriends),
          isWidgetContext
            ? Promise.resolve<FriendRequestsResult>({ incoming: [], outgoing: [] })
            : sdk.friends.listFriendRequests().catch(() => ({ incoming: [], outgoing: [] })),
          sdk.moments.getFeed({
            source: "auto",
            limit: isWidgetContext ? 15 : 30,
            maxPages: isWidgetContext ? 1 : 2,
            deletedMomentIds: deletedIds,
          }),
        ]);
        if (!isMountedRef.current) return;

        if (liveProfile) {
          setProfile(liveProfile);
          void saveCachedProfile(activeUid, liveProfile);
        }
        if (!isWidgetContext && liveFriends) {
          setFriends(liveFriends);
          void saveCachedFriends(activeUid, liveFriends);
        }
        if (!isWidgetContext) {
          setFriendRequests(liveRequests);
        }

        cursorsByKeyRef.current.set("__all__", liveFeed.nextSyncToken);
        setKeyExhausted("__all__", liveFeed.exhausted);
        if (liveFeed.items.length > 0) {
          setMoments(liveFeed.items);
          newestUidRef.current = liveFeed.items[0]?.momentUid ?? null;
          void saveCachedMoments(activeUid, liveFeed.items);
        }
        setLastSyncAt(new Date());
      } catch (err) {
        if (isMountedRef.current) {
          setFeedError(err instanceof Error ? err.message : "Không thể đồng bộ bảng tin.");
        }
      } finally {
        if (isMountedRef.current) {
          setFeedLoading(false);
        }
      }
    },
    [setKeyExhausted],
  );

  const configureApiKey = useCallback(
    async (input: string | DesktopFirebaseKeyConfig, alreadyPersisted = false) => {
      const cfg: DesktopFirebaseKeyConfig =
        typeof input === "string"
          ? alreadyPersisted
            ? { apiKey: input.trim(), platform: "ios" }
            : await saveDesktopFirebaseApiKey(input)
          : input;

      const sdk = new LocketClient({
        firebaseApiKey: cfg.apiKey,
        firebaseAuthConfig: {
          platform: cfg.platform,
          ...(cfg.androidCertSha1 ? { androidCertSha1: cfg.androidCertSha1 } : {}),
        },
        transport: new DesktopHttpTransport(),
        sessionStore: new DesktopSessionStore(),
      });
      clientRef.current = sdk;
      setClient(sdk);
      setApiKeyMasked(maskApiKey(cfg.apiKey));
    },
    [],
  );

  const refreshSessionAndBootstrap = useCallback(
    async (broadcastAuth = false) => {
      let sdk = clientRef.current;
      if (!sdk) {
        const keyCfg = await resolveDesktopFirebaseKeyConfig();
        setApiKeyMasked(keyCfg?.apiKey ? maskApiKey(keyCfg.apiKey) : null);
        sdk = new LocketClient({
          ...(keyCfg?.apiKey ? { firebaseApiKey: keyCfg.apiKey } : {}),
          ...(keyCfg
            ? {
                firebaseAuthConfig: {
                  platform: keyCfg.platform,
                  ...(keyCfg.androidCertSha1 ? { androidCertSha1: keyCfg.androidCertSha1 } : {}),
                },
              }
            : {}),
          transport: new DesktopHttpTransport(),
          sessionStore: new DesktopSessionStore(),
        });
        clientRef.current = sdk;
        setClient(sdk);
      }

      const session = await sdk.session.getSession();
      if (!session?.uid) {
        uidRef.current = null;
        newestUidRef.current = null;
        setAuthStatus("unauthenticated");
        setUid(null);
        setProfile(null);
        setFriends([]);
        setMoments([]);
        return;
      }

      uidRef.current = session.uid;
      setAuthStatus("authenticated");
      setUid(session.uid);
      await hydrateAndSyncUser(sdk, session.uid);
      if (broadcastAuth) {
        await broadcastAppEvent("locket:auth-changed", { uid: session.uid });
      }
    },
    [hydrateAndSyncUser],
  );

  useEffect(() => {
    void refreshSessionAndBootstrap(false);
  }, [refreshSessionAndBootstrap]);

  // Listen to cross-window updates (e.g. main window <-> floating widget)
  useEffect(() => {
    let disposed = false;
    let unsubAuth: (() => void) | undefined;
    let unsubMoments: (() => void) | undefined;
    let unsubSettings: (() => void) | undefined;

    void subscribeAppEvent<{ uid: string | null }>("locket:auth-changed", (payload) => {
      if (payload.uid !== uidRef.current) {
        void refreshSessionAndBootstrap(false);
      }
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unsubAuth = fn;
      }
    });

    void subscribeAppEvent<MomentsUpdatedEvent>("locket:moments-updated", (payload) => {
      if (payload?.senderId && payload.senderId === WINDOW_ID) {
        return;
      }
      if (Array.isArray(payload?.moments)) {
        const hydrated = payload.moments.map(hydrateMomentDates);
        setMoments(hydrated);
        newestUidRef.current = hydrated[0]?.momentUid ?? null;
      }
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unsubMoments = fn;
      }
    });

    void subscribeAppEvent<SettingsUpdatedEvent>("locket:settings-updated", (payload) => {
      if (!payload || typeof payload !== "object") return;
      if ("settings" in payload) {
        if (payload.senderId && payload.senderId === WINDOW_ID) return;
        setSettings((prev) => ({ ...prev, ...payload.settings }));
      } else {
        setSettings((prev) => ({ ...prev, ...payload }));
      }
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unsubSettings = fn;
      }
    });

    return () => {
      disposed = true;
      unsubAuth?.();
      unsubMoments?.();
      unsubSettings?.();
    };
  }, [refreshSessionAndBootstrap]);

  const refreshProfile = useCallback(async () => {
    if (!client || !uid) return;
    const liveProfile = await client.user.getProfile(uid);
    setProfile(liveProfile);
    void saveCachedProfile(uid, liveProfile);
  }, [client, uid]);

  const refreshFeed = useCallback(
    async (friendUid?: string) => {
      if (!client || !uid) return;
      const key = friendUid ?? "__all__";
      const nextGen = (refreshGenByKeyRef.current.get(key) ?? 0) + 1;
      refreshGenByKeyRef.current.set(key, nextGen);

      setFeedLoading(true);
      setFeedError(null);
      try {
        const deletedIds =
          deletedMomentIdsRef.current ?? (await client.moments.getDeletedMomentIds());
        deletedMomentIdsRef.current = deletedIds;

        const res = await client.moments.getFeed({
          source: "auto",
          limit: 30,
          maxPages: 3,
          deletedMomentIds: deletedIds,
          ...(friendUid ? { friendUid } : {}),
        });
        if (!isMountedRef.current || refreshGenByKeyRef.current.get(key) !== nextGen) {
          return;
        }
        cursorsByKeyRef.current.set(key, res.nextSyncToken);
        setKeyExhausted(key, res.exhausted);
        if (!friendUid) {
          setMoments((prev) => {
            const byId = new Map<string, MomentItem>();
            for (const m of res.items) byId.set(m.momentUid, m);
            for (const m of prev) {
              if (!deletedIds.has(m.momentUid) && !byId.has(m.momentUid)) {
                byId.set(m.momentUid, m);
              }
            }
            const merged = Array.from(byId.values()).sort(
              (a, b) =>
                (toValidDate(b.createdAt)?.getTime() ?? 0) -
                (toValidDate(a.createdAt)?.getTime() ?? 0),
            );
            newestUidRef.current = merged[0]?.momentUid ?? null;
            return merged;
          });
          void saveCachedMoments(uid, res.items);
          void broadcastAppEvent<MomentsUpdatedEvent>("locket:moments-updated", {
            senderId: WINDOW_ID,
            moments: res.items.slice(0, WIDGET_IPC_MOMENT_LIMIT),
          });
        } else {
          // Merge friend moments into cache without erasing global timeline
          setMoments((prev) => {
            const byId = new Map<string, MomentItem>();
            for (const m of res.items) byId.set(m.momentUid, m);
            for (const m of prev) {
              if (!byId.has(m.momentUid)) byId.set(m.momentUid, m);
            }
            return Array.from(byId.values()).sort(
              (a, b) =>
                (toValidDate(b.createdAt)?.getTime() ?? 0) -
                (toValidDate(a.createdAt)?.getTime() ?? 0),
            );
          });
          void saveCachedMoments(uid, res.items);
        }
        setLastSyncAt(new Date());
      } catch (err) {
        if (isMountedRef.current && refreshGenByKeyRef.current.get(key) === nextGen) {
          setFeedError(err instanceof Error ? err.message : "Không thể làm mới bảng tin.");
        }
      } finally {
        if (isMountedRef.current && refreshGenByKeyRef.current.get(key) === nextGen) {
          setFeedLoading(false);
        }
      }
    },
    [client, uid, setKeyExhausted],
  );

  const loadMoreFeed = useCallback(
    async (friendUid?: string) => {
      const key = friendUid ?? "__all__";
      if (!client || !uid || feedLoadingMoreRef.current || exhaustedByKeyRef.current.get(key)) {
        return;
      }

      let cursor = cursorsByKeyRef.current.get(key) ?? null;
      if (!cursor) {
        const scoped = friendUid
          ? momentsRef.current.filter((m) => m.userUid === friendUid)
          : momentsRef.current;
        const oldest = scoped[scoped.length - 1];
        cursor = oldest?.createdAtIso ?? null;
      }
      if (!cursor) return;

      feedLoadingMoreRef.current = true;
      setFeedLoadingMore(true);
      setFeedError(null);
      try {
        const res = await client.moments.getFeed({
          source: "firestore",
          limit: 30,
          maxPages: 3,
          syncToken: cursor,
          ...(deletedMomentIdsRef.current ? { deletedMomentIds: deletedMomentIdsRef.current } : {}),
          ...(friendUid ? { friendUid } : {}),
        });
        cursorsByKeyRef.current.set(key, res.nextSyncToken);
        setKeyExhausted(key, res.exhausted || res.items.length === 0);
        if (res.items.length > 0) {
          setMoments((prev) => {
            const byId = new Map<string, MomentItem>();
            for (const m of prev) byId.set(m.momentUid, m);
            for (const m of res.items) byId.set(m.momentUid, m);
            return Array.from(byId.values()).sort(
              (a, b) =>
                (toValidDate(b.createdAt)?.getTime() ?? 0) -
                (toValidDate(a.createdAt)?.getTime() ?? 0),
            );
          });
          void saveCachedMoments(uid, res.items);
        }
      } catch (err) {
        setFeedError(err instanceof Error ? err.message : "Không thể tải thêm bảng tin.");
      } finally {
        feedLoadingMoreRef.current = false;
        setFeedLoadingMore(false);
      }
    },
    [client, uid, setKeyExhausted],
  );

  const refreshFriends = useCallback(async () => {
    if (!client || !uid) return;
    const [liveFriends, liveRequests] = await Promise.all([
      client.friends.listFriends(),
      client.friends.listFriendRequests(),
    ]);
    setFriends(liveFriends);
    setFriendRequests(liveRequests);
    void saveCachedFriends(uid, liveFriends);
  }, [client, uid]);

  const syncAll = useCallback(async () => {
    window.dispatchEvent(new CustomEvent("locket:manual-sync"));
    await Promise.all([refreshFeed(), refreshFriends().catch(() => undefined)]);
  }, [refreshFeed, refreshFriends]);

  const prependPostedMoment = useCallback(
    async (moment: MomentItem) => {
      if (!uid) return;
      const hydrated: MomentItem =
        moment.author || !profile ? moment : { ...moment, author: profile };
      setMoments((prev) => {
        const next = [hydrated, ...prev.filter((m) => m.momentUid !== hydrated.momentUid)];
        newestUidRef.current = next[0]?.momentUid ?? null;
        void saveCachedMoments(uid, [hydrated]);
        void broadcastAppEvent<MomentsUpdatedEvent>("locket:moments-updated", {
          senderId: WINDOW_ID,
          moments: next.slice(0, WIDGET_IPC_MOMENT_LIMIT),
        });
        return next;
      });
    },
    [uid, profile],
  );

  const removeMomentLocally = useCallback(
    async (momentUid: string) => {
      setMoments((prev) => prev.filter((m) => m.momentUid !== momentUid));
      if (uid) {
        await deleteCachedMoment(uid, momentUid);
      }
    },
    [uid],
  );

  const purgePeerDataLocally = useCallback(
    async (targetUserUid: string) => {
      if (!targetUserUid) return;
      cursorsByKeyRef.current.delete(targetUserUid);
      exhaustedByKeyRef.current.delete(targetUserUid);
      setFriends((prev) => prev.filter((f) => f.uid !== targetUserUid));
      setMoments((prev) => {
        const next = prev.filter((m) => m.userUid !== targetUserUid);
        newestUidRef.current = next[0]?.momentUid ?? null;
        void broadcastAppEvent<MomentsUpdatedEvent>("locket:moments-updated", {
          senderId: WINDOW_ID,
          moments: next.slice(0, WIDGET_IPC_MOMENT_LIMIT),
        });
        return next;
      });
      if (uid) {
        await purgePeerOfflineCache(uid, targetUserUid).catch(() => undefined);
      }
      window.dispatchEvent(
        new CustomEvent("locket:peer-purged", { detail: { peerUid: targetUserUid } }),
      );
    },
    [uid],
  );

  const logout = useCallback(async () => {
    const prevUid = uidRef.current;
    uidRef.current = null;
    if (client) {
      await client.auth.logout();
    }
    if (prevUid) {
      await clearUserOfflineCache(prevUid).catch(() => undefined);
    }
    setAuthStatus("unauthenticated");
    setUid(null);
    setProfile(null);
    setFriends([]);
    setMoments([]);
    setFeedError(null);
    cursorsByKeyRef.current.clear();
    exhaustedByKeyRef.current.clear();
    setExhaustedByKey({});
    deletedMomentIdsRef.current = null;
    newestUidRef.current = null;
    await broadcastAppEvent("locket:auth-changed", { uid: null });
  }, [client]);

  const clearCache = useCallback(async () => {
    await clearAllOfflineCache();
    setMoments([]);
    setFriends([]);
  }, []);

  // Lightweight background polling using fast `getLatestMomentV2` (~675ms).
  // In native Tauri, only the main window polls (stays resident in System Tray) and broadcasts to Widget,
  // avoiding duplicate network requests & IndexedDB contention.
  useEffect(() => {
    const isWidgetInTauri = isTauriRuntime() && window.location.hash.startsWith("#/widget");
    if (
      isWidgetInTauri ||
      authStatus !== "authenticated" ||
      !client ||
      !uid ||
      settings.pollIntervalSec <= 0
    ) {
      return;
    }
    const intervalMs = settings.pollIntervalSec * 1000;
    const timer = window.setInterval(async () => {
      if (pollInFlightRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) {
        return;
      }
      pollInFlightRef.current = true;
      try {
        const latest = await client.moments.getFeed({
          source: "api",
          limit: 5,
          maxPages: 1,
          hydrateAuthors: true,
        });
        const top = latest.items[0];
        if (!top) return;

        setLastSyncAt(new Date());
        if (newestUidRef.current && top.momentUid !== newestUidRef.current) {
          const isNew = !knownUidsRef.current.has(top.momentUid);
          if (isNew) {
            newestUidRef.current = top.momentUid;
            setMoments((prev) => {
              const merged = [top, ...prev.filter((m) => m.momentUid !== top.momentUid)];
              void broadcastAppEvent<MomentsUpdatedEvent>("locket:moments-updated", {
                senderId: WINDOW_ID,
                moments: merged.slice(0, WIDGET_IPC_MOMENT_LIMIT),
              });
              return merged;
            });
            void saveCachedMoments(uid, latest.items);

            if (settings.notificationsEnabled && top.userUid !== uid) {
              const who = top.author?.displayName ?? "Bạn bè";
              const body = top.caption ? top.caption : "Vừa gửi một Locket mới!";
              void sendDesktopNotification(`${who} trên Locket`, body);
            }
          }
        }
      } catch {
        // Silent background poll retry on next interval
      } finally {
        pollInFlightRef.current = false;
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [authStatus, client, uid, settings.pollIntervalSec, settings.notificationsEnabled]);

  const value = useMemo<LocketContextValue>(
    () => ({
      client,
      hasApiKey: Boolean(apiKeyMasked),
      apiKeyMasked,
      configureApiKey,
      authStatus,
      uid,
      profile,
      friends,
      friendRequests,
      moments,
      feedLoading,
      feedLoadingMore,
      feedExhausted,
      feedError,
      isFeedExhausted,
      lastSyncAt,
      settings,
      updateSettings,
      refreshSessionAndBootstrap,
      refreshProfile,
      refreshFeed,
      loadMoreFeed,
      refreshFriends,
      syncAll,
      prependPostedMoment,
      removeMomentLocally,
      purgePeerDataLocally,
      logout,
      clearCache,
    }),
    [
      client,
      apiKeyMasked,
      configureApiKey,
      authStatus,
      uid,
      profile,
      friends,
      friendRequests,
      moments,
      feedLoading,
      feedLoadingMore,
      feedExhausted,
      feedError,
      isFeedExhausted,
      lastSyncAt,
      settings,
      updateSettings,
      refreshSessionAndBootstrap,
      refreshProfile,
      refreshFeed,
      loadMoreFeed,
      refreshFriends,
      syncAll,
      prependPostedMoment,
      removeMomentLocally,
      purgePeerDataLocally,
      logout,
      clearCache,
    ],
  );

  return <LocketContext.Provider value={value}>{children}</LocketContext.Provider>;
}

export function useLocket(): LocketContextValue {
  const ctx = useContext(LocketContext);
  if (!ctx) {
    throw new Error("useLocket must be used inside LocketProvider");
  }
  return ctx;
}
