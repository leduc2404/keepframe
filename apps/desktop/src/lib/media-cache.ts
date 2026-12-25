import type { MomentItem } from "@keepframe/core";
import { sanitizeTrustedMediaUrl } from "./media-utils.ts";
import {
  buildKfMediaUrl,
  cacheRemoteMedia,
  clearMediaCache as clearNativeMediaCache,
  isTauriRuntime,
  lookupCachedMediaKeys,
} from "./runtime.ts";

/** Cap in-memory URL caches so multi-day tray sessions never leak unbounded heap entries. */
const MAX_MEMORY_CACHE_ENTRIES = 1200;
/** Cap pinned decoded avatar elements so Widget switches paint in 0ms with strictly bounded RAM. */
const MAX_PREDECODED_AVATARS = 64;

/** Fast synchronous lookup of already-resolved local `kfmedia://` URLs (0ms reopen/remount). */
const resolvedUrlMap = new Map<string, string>();
/** Set of URLs decoded in browser memory during this session to suppress shimmer on remount. */
const decodedUrls = new Set<string>();
/** Single-flight in-progress cache downloads. */
const inflightMap = new Map<string, Promise<string | null>>();
/** Bounded LRU of tiny decoded avatar images so Chromium/WebKit never evict active friend faces. */
const predecodedAvatarImages = new Map<string, HTMLImageElement>();
/** Single-flight in-progress avatar decodes. */
const inflightAvatarDecodes = new Map<string, Promise<void>>();

function setBoundedResolvedUrl(remoteUrl: string, localUrl: string): void {
  if (!resolvedUrlMap.has(remoteUrl) && resolvedUrlMap.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldest = resolvedUrlMap.keys().next().value;
    if (oldest !== undefined) resolvedUrlMap.delete(oldest);
  }
  resolvedUrlMap.set(remoteUrl, localUrl);
}

function addBoundedDecodedUrl(remoteUrl: string): void {
  if (!decodedUrls.has(remoteUrl) && decodedUrls.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldest = decodedUrls.values().next().value;
    if (oldest !== undefined) decodedUrls.delete(oldest);
  }
  decodedUrls.add(remoteUrl);
}

const MAX_CONCURRENT_CACHE_JOBS = 4;
let activeJobs = 0;
const pendingQueue: Array<() => void> = [];

function runWithConcurrency<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeJobs += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeJobs -= 1;
          const next = pendingQueue.shift();
          if (next) next();
        });
    };
    if (activeJobs < MAX_CONCURRENT_CACHE_JOBS) {
      start();
    } else {
      pendingQueue.push(start);
    }
  });
}

function scheduleIdle(cb: () => void): void {
  if (typeof window !== "undefined" && "requestIdleCallback" in window) {
    window.requestIdleCallback(() => cb(), { timeout: 1200 });
  } else {
    setTimeout(cb, 60);
  }
}

export function resolveCachedMediaSrcSync(remoteUrl: string | null | undefined): string | null {
  const safe = sanitizeTrustedMediaUrl(remoteUrl);
  if (!safe) return null;
  return resolvedUrlMap.get(safe) ?? safe;
}

export function isMediaAlreadyWarm(remoteUrl: string | null | undefined): boolean {
  const safe = sanitizeTrustedMediaUrl(remoteUrl);
  if (!safe) return false;
  return resolvedUrlMap.has(safe) || decodedUrls.has(safe);
}

export function markMediaDecoded(remoteUrl: string | null | undefined): void {
  const safe = sanitizeTrustedMediaUrl(remoteUrl);
  if (safe) {
    addBoundedDecodedUrl(safe);
  }
}

export function isAvatarDecodedWarm(remoteUrl: string | null | undefined): boolean {
  const safe = sanitizeTrustedMediaUrl(remoteUrl);
  if (!safe) return false;
  return predecodedAvatarImages.has(safe) || decodedUrls.has(safe);
}

function pinPredecodedAvatar(safeRemote: string, img: HTMLImageElement): void {
  if (predecodedAvatarImages.has(safeRemote)) {
    predecodedAvatarImages.delete(safeRemote);
  } else if (predecodedAvatarImages.size >= MAX_PREDECODED_AVATARS) {
    const oldest = predecodedAvatarImages.keys().next().value;
    if (oldest !== undefined) predecodedAvatarImages.delete(oldest);
  }
  predecodedAvatarImages.set(safeRemote, img);
  addBoundedDecodedUrl(safeRemote);
}

function predecodeAvatarUrl(safeRemote: string, srcToDecode: string): Promise<void> {
  if (typeof Image === "undefined") return Promise.resolve();
  const existing = predecodedAvatarImages.get(safeRemote);
  if (existing && existing.getAttribute("src") === srcToDecode) {
    pinPredecodedAvatar(safeRemote, existing);
    return Promise.resolve();
  }

  const inflightKey = `${safeRemote}\0${srcToDecode}`;
  const pending = inflightAvatarDecodes.get(inflightKey);
  if (pending) return pending;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.decoding = "sync";
    img.src = srcToDecode;

    if (typeof img.decode === "function") {
      img.decode().then(
        () => {
          pinPredecodedAvatar(safeRemote, img);
          resolve();
        },
        () => {
          // If local kfmedia:// failed (e.g. LRU-evicted), do not pin broken image.
          resolve();
        },
      );
      return;
    }

    img.onload = () => {
      pinPredecodedAvatar(safeRemote, img);
      resolve();
    };
    img.onerror = () => resolve();
  }).finally(() => {
    inflightAvatarDecodes.delete(inflightKey);
  });

  inflightAvatarDecodes.set(inflightKey, job);
  return job;
}

export function ensureMediaCached(remoteUrl: string | null | undefined): Promise<string | null> {
  const safe = sanitizeTrustedMediaUrl(remoteUrl);
  if (!safe) return Promise.resolve(null);

  const existing = resolvedUrlMap.get(safe);
  if (existing) return Promise.resolve(existing);

  const pending = inflightMap.get(safe);
  if (pending) return pending;

  const job = runWithConcurrency(async () => {
    if (isTauriRuntime()) {
      const key = await cacheRemoteMedia(safe);
      if (key) {
        const localUrl = buildKfMediaUrl(key);
        setBoundedResolvedUrl(safe, localUrl);
        return localUrl;
      }
      return safe;
    }

    // Browser dev preview: warm browser image decoder + HTTP cache silently
    if (typeof Image !== "undefined" && !decodedUrls.has(safe)) {
      await new Promise<void>((done) => {
        const img = new Image();
        img.referrerPolicy = "no-referrer";
        img.onload = () => {
          addBoundedDecodedUrl(safe);
          done();
        };
        img.onerror = () => done();
        img.src = safe;
      });
    }
    return safe;
  }).finally(() => {
    inflightMap.delete(safe);
  });

  inflightMap.set(safe, job);
  return job;
}

/**
 * Batch-hydrates local disk cache mappings for the provided URLs in a single Rust IPC call,
 * then warms any uncached thumbnails during browser idle periods.
 */
export async function warmMediaCacheForUrls(
  urls: readonly (string | null | undefined)[],
  backgroundWarmLimit = 18,
): Promise<void> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const safe = sanitizeTrustedMediaUrl(raw);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      unique.push(safe);
    }
  }
  if (unique.length === 0) return;

  const uncached: string[] = [];
  if (isTauriRuntime()) {
    const unknown = unique.filter((u) => !resolvedUrlMap.has(u)).slice(0, 120);
    if (unknown.length > 0) {
      const keys = await lookupCachedMediaKeys(unknown);
      for (let i = 0; i < unknown.length; i += 1) {
        const url = unknown[i];
        const key = keys[i];
        if (url && key) {
          setBoundedResolvedUrl(url, buildKfMediaUrl(key));
        } else if (url) {
          uncached.push(url);
        }
      }
    }
  } else {
    for (const u of unique) {
      if (!decodedUrls.has(u)) uncached.push(u);
    }
  }

  const toWarm = uncached.slice(0, backgroundWarmLimit);
  if (toWarm.length === 0) return;

  scheduleIdle(() => {
    for (const u of toWarm) {
      void ensureMediaCached(u);
    }
  });
}

/**
 * Prioritized avatar warmer: resolves existing `kfmedia://` disk entries in one IPC batch,
 * caches missing avatars FIRST (never truncated by large feed photo batches), and pre-decodes
 * them into a bounded LRU so switching authors in the Widget paints avatar + photo together.
 */
export async function warmAvatarCache(
  urls: readonly (string | null | undefined)[],
  limit = MAX_PREDECODED_AVATARS,
): Promise<void> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const safe = sanitizeTrustedMediaUrl(raw);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      unique.push(safe);
      if (unique.length >= limit) break;
    }
  }
  if (unique.length === 0) return;

  if (isTauriRuntime()) {
    const unknown = unique.filter((u) => !resolvedUrlMap.has(u));
    if (unknown.length > 0) {
      const keys = await lookupCachedMediaKeys(unknown.slice(0, 120));
      for (let i = 0; i < unknown.length && i < keys.length; i += 1) {
        const url = unknown[i];
        const key = keys[i];
        if (url && key) {
          setBoundedResolvedUrl(url, buildKfMediaUrl(key));
        }
      }
    }

    const hits: Array<[string, string]> = [];
    const misses: string[] = [];
    for (const url of unique) {
      const local = resolvedUrlMap.get(url);
      if (local) {
        hits.push([url, local]);
      } else {
        misses.push(url);
      }
    }

    for (const [remote, local] of hits) {
      void predecodeAvatarUrl(remote, local);
    }

    if (misses.length > 0) {
      scheduleIdle(() => {
        for (const remote of misses) {
          void ensureMediaCached(remote).then((resolved) => {
            if (resolved) {
              void predecodeAvatarUrl(remote, resolved);
            }
          });
        }
      });
    }
    return;
  }

  // Browser dev preview: decode directly into browser image cache & bounded LRU
  for (const remote of unique) {
    void predecodeAvatarUrl(remote, remote);
  }
}

/**
 * Predictive adjacent-frame prefetcher: when viewing moment `activeIndex`, quietly
 * warms high-res images for `i+1`, `i+2`, and `i-1`, plus author avatars across a wider
 * window so switching authors feels 0ms instant on both photo and avatar.
 */
export function prefetchAdjacentMoments(
  moments: readonly MomentItem[],
  activeIndex: number,
  fallbackAvatarByUid?: ReadonlyMap<string, string>,
): void {
  if (moments.length === 0) return;
  const photoIndices = [activeIndex + 1, activeIndex + 2, activeIndex - 1];
  const targets: string[] = [];
  for (const idx of photoIndices) {
    const item = moments[idx];
    if (!item) continue;
    const full = sanitizeTrustedMediaUrl(item.imageUrl ?? item.thumbnailUrl);
    if (full) targets.push(full);
  }

  const avatarIndices = [
    activeIndex,
    activeIndex + 1,
    activeIndex + 2,
    activeIndex + 3,
    activeIndex - 1,
    activeIndex - 2,
  ];
  const avatarTargets: string[] = [];
  for (const idx of avatarIndices) {
    const item = moments[idx];
    if (!item) continue;
    const avatar = item.author?.profilePictureUrl ?? fallbackAvatarByUid?.get(item.userUid) ?? null;
    if (avatar) avatarTargets.push(avatar);
  }

  if (avatarTargets.length > 0) {
    void warmAvatarCache(avatarTargets, 12);
  }
  if (targets.length === 0) return;

  scheduleIdle(() => {
    for (const url of targets) {
      void ensureMediaCached(url);
    }
  });
}

export async function clearSmartMediaCache(): Promise<void> {
  resolvedUrlMap.clear();
  decodedUrls.clear();
  predecodedAvatarImages.clear();
  inflightAvatarDecodes.clear();
  await clearNativeMediaCache();
}
