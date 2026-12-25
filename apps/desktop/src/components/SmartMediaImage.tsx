import { type ReactNode, memo, useEffect, useState } from "react";
import {
  ensureMediaCached,
  isAvatarDecodedWarm,
  isMediaAlreadyWarm,
  markMediaDecoded,
  resolveCachedMediaSrcSync,
  warmAvatarCache,
} from "../lib/media-cache.ts";
import { sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";

export interface SmartMediaImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  loading?: "lazy" | "eager";
  priority?: boolean;
  showShimmer?: boolean;
  onImageError?: () => void;
}

/**
 * Local-first image component wired into Keepframe Smart Media Cache 2.0.
 * - Immediately serves cached disk images (`kfmedia://`) without shimmer flicker.
 * - Smoothly reveals uncached remote images with an Obsidian shimmer placeholder.
 * - Triggers single-flight background disk caching for future 0ms reopens.
 */
export const SmartMediaImage = memo(function SmartMediaImage({
  src,
  alt,
  className = "",
  wrapperClassName = "",
  loading = "lazy",
  priority = false,
  showShimmer = true,
  onImageError,
}: SmartMediaImageProps) {
  const safeRemote = sanitizeTrustedMediaUrl(src);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    resolveCachedMediaSrcSync(safeRemote),
  );
  const [loaded, setLoaded] = useState<boolean>(() => isMediaAlreadyWarm(safeRemote));
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
    const immediate = resolveCachedMediaSrcSync(safeRemote);
    setResolvedSrc(immediate);
    setLoaded(isMediaAlreadyWarm(safeRemote));

    if (!safeRemote) return;
    let active = true;
    void ensureMediaCached(safeRemote).then((cachedUrl) => {
      if (active && cachedUrl && cachedUrl !== immediate) {
        setResolvedSrc(cachedUrl);
      }
    });
    return () => {
      active = false;
    };
  }, [safeRemote]);

  if (!safeRemote || !resolvedSrc || errored) {
    return null;
  }

  return (
    <span className={`relative block h-full w-full overflow-hidden ${wrapperClassName}`}>
      {showShimmer && !loaded ? (
        <span aria-hidden="true" className="kf-shimmer absolute inset-0 block" />
      ) : null}
      <img
        src={resolvedSrc}
        alt={alt}
        loading={priority ? "eager" : loading}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => {
          markMediaDecoded(safeRemote);
          setLoaded(true);
        }}
        onError={() => {
          // If local kfmedia:// file was evicted mid-render, fall back cleanly to remote HTTPS URL once.
          if (resolvedSrc !== safeRemote) {
            setResolvedSrc(safeRemote);
          } else {
            setErrored(true);
            onImageError?.();
          }
        }}
        className={`${className} transition-opacity duration-200 ease-out ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </span>
  );
});

export interface SmartAvatarProps {
  src: string | null | undefined;
  alt: string;
  fallbackText?: string | undefined;
  fallbackNode?: ReactNode | undefined;
  wrapperClassName?: string | undefined;
  className?: string | undefined;
  fallbackClassName?: string | undefined;
  eager?: boolean | undefined;
}

/**
 * Instant-swap avatar component backed by `kfmedia://` disk cache + bounded pre-decode LRU.
 * Never shows the previous person's avatar pixels while the next person's avatar loads:
 * - If pre-decoded/warm: paints on Frame 0 at full opacity (exact same frame as the photo).
 * - If cold: immediately replaces with the new person's crisp fallback badge until loaded.
 */
export const SmartAvatar = memo(function SmartAvatar({
  src,
  alt,
  fallbackText = "?",
  fallbackNode,
  wrapperClassName = "",
  className = "",
  fallbackClassName = "",
  eager = true,
}: SmartAvatarProps) {
  const safeRemote = sanitizeTrustedMediaUrl(src);
  const syncSrc = resolveCachedMediaSrcSync(safeRemote);
  const warmNow = isAvatarDecodedWarm(safeRemote);

  const [state, setState] = useState<{
    remote: string | null;
    resolvedSrc: string | null;
    loaded: boolean;
    errored: boolean;
  }>(() => ({
    remote: safeRemote,
    resolvedSrc: syncSrc,
    loaded: warmNow,
    errored: false,
  }));

  const isCurrent = state.remote === safeRemote;
  const effectiveSrc = isCurrent ? state.resolvedSrc : syncSrc;
  const effectiveLoaded = isCurrent ? state.loaded || warmNow : warmNow;
  const effectiveErrored = isCurrent ? state.errored : false;

  useEffect(() => {
    const nextSrc = resolveCachedMediaSrcSync(safeRemote);
    const nextWarm = isAvatarDecodedWarm(safeRemote);
    setState({
      remote: safeRemote,
      resolvedSrc: nextSrc,
      loaded: nextWarm,
      errored: false,
    });

    if (!safeRemote) return;
    let active = true;
    void ensureMediaCached(safeRemote).then((cachedUrl) => {
      if (!active || !cachedUrl) return;
      if (!isAvatarDecodedWarm(safeRemote)) {
        void warmAvatarCache([safeRemote], 1);
      }
      // Only switch active `<img>` src if it has not already painted, avoiding unnecessary remount flicker.
      setState((prev) => {
        if (prev.remote !== safeRemote || prev.loaded || prev.resolvedSrc === cachedUrl) {
          return prev;
        }
        return { ...prev, resolvedSrc: cachedUrl, errored: false };
      });
    });
    return () => {
      active = false;
    };
  }, [safeRemote]);

  return (
    <span className={`relative block overflow-hidden rounded-full ${wrapperClassName}`}>
      {(!safeRemote || !effectiveLoaded || effectiveErrored) && (
        <span
          aria-hidden={Boolean(safeRemote && !effectiveErrored)}
          className={`flex h-full w-full items-center justify-center ${fallbackClassName}`}
        >
          {fallbackNode ?? fallbackText}
        </span>
      )}
      {safeRemote && effectiveSrc && !effectiveErrored ? (
        <img
          key={effectiveSrc}
          src={effectiveSrc}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="sync"
          referrerPolicy="no-referrer"
          onLoad={() => {
            markMediaDecoded(safeRemote);
            setState((prev) =>
              prev.remote === safeRemote ? { ...prev, loaded: true, errored: false } : prev,
            );
          }}
          onError={() => {
            if (effectiveSrc !== safeRemote) {
              setState({
                remote: safeRemote,
                resolvedSrc: safeRemote,
                loaded: false,
                errored: false,
              });
            } else {
              setState({
                remote: safeRemote,
                resolvedSrc: safeRemote,
                loaded: false,
                errored: true,
              });
            }
          }}
          className={`absolute inset-0 h-full w-full object-cover ${className} ${
            effectiveLoaded ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}
    </span>
  );
});
