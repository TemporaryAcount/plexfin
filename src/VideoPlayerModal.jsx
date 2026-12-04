import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertCircle,
  ChevronLeft,
  ExternalLink,
  Maximize2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward
} from 'lucide-react';
import {
  buildBasicAuthHeader,
  buildJellyfinPlaybackUrl,
  buildResolvedStreamUrl,
  DEFAULT_JELLYFIN_API_KEY,
  lookupJellyfinItemId,
  QUALITY_PRESETS,
  resolveActiveBaseUrlWithInfo,
  resolveActiveJellyfinUrl
} from './nasClient';
import { getJellyfinItemIdFromDb, saveJellyfinItemIdToDb } from './dbCache';

export default function VideoPlayerModal({
  item,
  nasConfig,
  networkType = 'wifi',
  theme,
  playbackPrefs,
  onSaveProgress,
  onSelectEpisode,
  onClose
}) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isBuffering, setIsBuffering] = useState(true);
  const [playerError, setPlayerError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedQuality, setSelectedQuality] = useState(nasConfig?.remoteQuality || 'original');
  const [overrideStartSec, setOverrideStartSec] = useState(null);

  const isNativePlayerAvailable =
    Capacitor.isNativePlatform() && Boolean(Capacitor.Plugins?.NativePlayer);

  // Determine active episode & next episode if this is a TV Series
  const episodes = Array.isArray(item?.Episodes) ? item.Episodes : [];
  const activeEpisode =
    item?.ActiveEpisode ||
    (episodes.length > 0 ? episodes[0] : null);
  const activeStreamUrl = activeEpisode?.StreamUrl || item?.StreamUrl || '';
  const activeId = activeEpisode?.Id || item?.Id;
  const activeTitle = activeEpisode
    ? `${item.Name} • ${activeEpisode.EpisodeCode}${activeEpisode.Name && activeEpisode.Name !== item.Name ? ` — ${activeEpisode.Name}` : ''}`
    : item?.Name || '';
  const resumeSec = activeEpisode?.LastPositionSec ?? item?.LastPositionSec ?? 0;
  const resumePct = activeEpisode?.ProgressPercent ?? item?.ProgressPercent ?? 0;

  const activeEpIdx = activeEpisode
    ? episodes.findIndex((ep) => ep.Id === activeEpisode.Id)
    : -1;
  const nextEpisode =
    activeEpIdx >= 0 && activeEpIdx + 1 < episodes.length ? episodes[activeEpIdx + 1] : null;

  // Launch Native ExoPlayer (Media3) on Android
  useEffect(() => {
    if (!item || !isNativePlayerAvailable || !activeStreamUrl || playerError) return;

    let cancelled = false;
    const authHeader =
      nasConfig?.mode === 'webdav'
        ? buildBasicAuthHeader(nasConfig.username, nasConfig.password)
        : '';

    const launchNative = async () => {
      try {
        let resolvedUrl = activeStreamUrl;
        let activeAuthHeader = authHeader;
        let effectiveSubtitle = item.PlayMethod || 'Direct';

        const effectiveJfApiKey = (nasConfig?.jellyfinApiKey || DEFAULT_JELLYFIN_API_KEY).trim();
        const hasJellyfinConfigured = Boolean(
          effectiveJfApiKey && (nasConfig?.jellyfinLocalUrl || nasConfig?.jellyfinRemoteUrl)
        );

        // Probe WebDAV and Jellyfin endpoints in parallel (skipping LAN probe immediately on cellular)
        const [webdavInfo, jfInfo] = await Promise.all([
          nasConfig?.mode === 'webdav'
            ? resolveActiveBaseUrlWithInfo(nasConfig, networkType)
            : Promise.resolve({ baseUrl: '', isRemote: false }),
          hasJellyfinConfigured
            ? resolveActiveJellyfinUrl(nasConfig, networkType)
            : Promise.resolve({ baseUrl: '', isRemote: false })
        ]);

        const isCellular = networkType === 'cellular';
        const webdavIsRemote = Boolean(isCellular || webdavInfo?.isRemote);
        if (nasConfig?.mode === 'webdav' && webdavInfo?.baseUrl) {
          resolvedUrl = buildResolvedStreamUrl(activeEpisode || item, webdavInfo.baseUrl);
        }

        // Keep WebDAV Direct Play on local home Wi-Fi when quality is 'original';
        // automatically prefer Jellyfin HLS transcoding (720p) on Cellular / Meshnet or explicit quality selection.
        const shouldUseJellyfinHls =
          hasJellyfinConfigured &&
          (nasConfig?.mode !== 'webdav' || webdavIsRemote || selectedQuality !== 'original');

        if (shouldUseJellyfinHls && jfInfo?.baseUrl) {
          const baseUrl = jfInfo.baseUrl;
          const isRemote = Boolean(isCellular || jfInfo.isRemote || webdavIsRemote);
          const effectiveQuality =
            isRemote && selectedQuality === 'original'
              ? nasConfig?.remoteQuality || '720p'
              : selectedQuality;

          const targetObj = activeEpisode || item;
          const alreadyJellyfinId =
            (targetObj?.PlayMethod === 'Jellyfin Direct' ||
              targetObj?.PlayMethod === 'Direct Play') &&
            /^[a-f0-9]{32}$/i.test(activeId)
              ? activeId
              : '';

          let jfId = alreadyJellyfinId || (await getJellyfinItemIdFromDb(activeId));
          if (!jfId) {
            jfId = await lookupJellyfinItemId(baseUrl, effectiveJfApiKey, targetObj);
            if (jfId) {
              await saveJellyfinItemIdToDb(activeId, jfId);
            }
          }
          if (jfId) {
            const jfStreamUrl = buildJellyfinPlaybackUrl(
              baseUrl,
              jfId,
              effectiveJfApiKey,
              effectiveQuality,
              isRemote,
              {
                mediaSourceId: jfId,
                playSessionId: `plexfin-${Date.now()}`
              }
            );
            if (jfStreamUrl) {
              resolvedUrl = jfStreamUrl;
              activeAuthHeader = '';
              const qLabel = QUALITY_PRESETS[effectiveQuality]?.label || 'Original';
              effectiveSubtitle =
                !isRemote && effectiveQuality === 'original'
                  ? 'Jellyfin Direct'
                  : `Jellyfin HLS • ${qLabel}`;
            }
          }
        }
        if (cancelled) return;

        const startSec =
          overrideStartSec !== null
            ? overrideStartSec
            : resumeSec > 5 && resumePct < 95
            ? Math.floor(resumeSec)
            : 0;

        const res = await Capacitor.Plugins.NativePlayer.play({
          url: resolvedUrl,
          authHeader: activeAuthHeader,
          title: activeTitle,
          subtitle: effectiveSubtitle,
          codecBadge: item.VideoCodec || 'HEVC/H264',
          qualityLabel: QUALITY_PRESETS[selectedQuality]?.label || 'Original',
          startPositionSec: startSec,
          playbackRate,
          defaultAudio: playbackPrefs?.defaultAudio || 'Original Track',
          hasNextEpisode: Boolean(nextEpisode),
          autoNext: Boolean(playbackPrefs?.autoNextEpisode)
        });

        if (cancelled) return;

        const posSec = Number(res?.positionSec || 0);
        const durSec = Number(res?.durationSec || 0);
        const completed = Boolean(res?.completed);
        const pct =
          durSec > 0
            ? Math.min(100, Math.max(0, Math.round((posSec / durSec) * 100)))
            : completed
            ? 100
            : 0;

        if (activeId && (posSec > 0 || completed)) {
          onSaveProgress(activeId, item.Id, pct, Math.floor(posSec));
        }

        if (res?.action === 'quality' && res?.newQuality) {
          setOverrideStartSec(Math.floor(posSec));
          setSelectedQuality(res.newQuality);
          setReloadKey((k) => k + 1);
          return;
        }

        if (res?.action === 'error') {
          console.error('[NativePlayer] Playback error for URL:', resolvedUrl, res.errorMessage);
          setPlayerError(`${res.errorMessage || 'ExoPlayer failed to play this stream.'}\nURL: ${resolvedUrl}`);
          return;
        }

        if (res?.action === 'next' && nextEpisode && onSelectEpisode) {
          setOverrideStartSec(null);
          onSelectEpisode(nextEpisode);
          return;
        }

        setOverrideStartSec(null);
        onClose();
      } catch (err) {
        if (!cancelled) {
          setPlayerError(err?.message || 'Unable to launch native ExoPlayer.');
        }
      }
    };

    launchNative();
    return () => {
      cancelled = true;
    };
  }, [
    item,
    isNativePlayerAvailable,
    activeStreamUrl,
    activeId,
    activeTitle,
    reloadKey,
    playerError
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const flushProgress = () => {
    const el = videoRef.current;
    if (!el || !el.duration || !Number.isFinite(el.duration) || !activeId) return;
    const pct = Math.min(100, Math.max(0, Math.round((el.currentTime / el.duration) * 100)));
    onSaveProgress(activeId, item.Id, pct, Math.floor(el.currentTime));
  };

  useEffect(() => {
    if (!item || isNativePlayerAvailable) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        flushProgress();
        onClose();
      } else if (e.key === 'ArrowLeft' && videoRef.current) {
        videoRef.current.currentTime -= 15;
      } else if (e.key === 'ArrowRight' && videoRef.current) {
        videoRef.current.currentTime += 30;
      } else if (e.key === ' ' && videoRef.current) {
        e.preventDefault();
        if (videoRef.current.paused) videoRef.current.play().catch(() => {});
        else videoRef.current.pause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!item) return null;

  // On native Android while ExoPlayer is active (and no error), show minimal loading backdrop
  if (isNativePlayerAvailable && !playerError) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black text-white">
        <RefreshCw style={{ color: theme.accent }} className="h-8 w-8 animate-spin mb-3" />
        <p className="text-sm font-bold">Opening Native ExoPlayer...</p>
        <p className="text-xs text-gray-400 mt-1">{activeTitle}</p>
      </div>
    );
  }

  const handleClose = () => {
    flushProgress();
    onClose();
  };

  const skipSeconds = (secs) => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime + secs);
    }
  };

  const cycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const handleEnded = () => {
    flushProgress();
    if (nextEpisode && playbackPrefs?.autoNextEpisode && onSelectEpisode) {
      onSelectEpisode(nextEpisode);
    }
  };

  return (
    <div ref={containerRef} className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex items-center justify-between bg-gradient-to-b from-black/90 to-transparent px-4 py-4 z-10">
        <button
          onClick={handleClose}
          className="flex items-center gap-2 rounded-xl bg-white/15 px-3.5 py-2 text-sm font-bold hover:bg-white/25 transition-colors"
        >
          <ChevronLeft style={{ color: theme.accent }} className="h-5 w-5" />
          Back
        </button>

        <div className="text-center px-2 min-w-0">
          <h3 className="truncate max-w-[200px] sm:max-w-md text-sm sm:text-base font-bold">
            {activeTitle}
          </h3>
          <p className="text-[11px] text-emerald-400 font-mono">
            {item.PlayMethod} • {item.VideoCodec}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={cycleSpeed}
            style={{ color: theme.accent }}
            className="rounded-xl bg-white/15 px-3 py-2 text-xs font-black border border-white/15"
          >
            {playbackRate}x
          </button>
          <button
            onClick={toggleFullscreen}
            className="rounded-xl bg-white/15 p-2 text-white hover:bg-white/25 border border-white/15"
            title="Fullscreen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 flex items-center justify-center bg-black overflow-hidden">
        {isBuffering && !playerError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-10 bg-black/40">
            <RefreshCw style={{ color: theme.accent }} className="h-8 w-8 animate-spin mb-2" />
            <span className="text-xs font-semibold text-gray-200">Buffering stream...</span>
          </div>
        )}

        {playerError ? (
          <div className="max-w-md mx-auto p-6 rounded-2xl bg-neutral-900 border border-white/15 text-center space-y-4 z-20">
            <AlertCircle className="h-10 w-10 text-amber-400 mx-auto" />
            <div>
              <h4 className="text-sm font-bold text-white">Playback Issue</h4>
              <p className="text-xs text-gray-300 mt-1">{playerError}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => {
                  setPlayerError('');
                  setIsBuffering(true);
                  setReloadKey((k) => k + 1);
                }}
                style={{ backgroundColor: theme.accent, color: theme.accentText }}
                className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </button>
              {activeStreamUrl && (
                <a
                  href={activeStreamUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 rounded-xl bg-white/15 px-4 py-2 text-xs font-bold text-white hover:bg-white/25"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Open External Player
                </a>
              )}
            </div>
          </div>
        ) : (
          <video
            key={`${activeId}-${reloadKey}`}
            ref={videoRef}
            src={activeStreamUrl}
            controls
            autoPlay
            playsInline
            preload="auto"
            onLoadStart={() => setIsBuffering(true)}
            onWaiting={() => setIsBuffering(true)}
            onCanPlay={() => setIsBuffering(false)}
            onPlaying={() => setIsBuffering(false)}
            onLoadedMetadata={() => {
              if (videoRef.current) {
                videoRef.current.playbackRate = playbackRate;
                if (resumeSec > 5 && resumePct < 95) {
                  videoRef.current.currentTime = resumeSec;
                }
              }
            }}
            onPause={flushProgress}
            onEnded={handleEnded}
            onError={(e) => {
              setIsBuffering(false);
              const code = e.currentTarget?.error?.code;
              const msg =
                code === 4
                  ? 'This video format or audio codec (e.g. MKV/HEVC/AC3) is not supported by the browser WebView player.'
                  : code === 2
                  ? 'Network error while streaming from NAS. Check your connection and retry.'
                  : 'Unable to play this video stream.';
              setPlayerError(msg);
            }}
            className="max-h-full w-full object-contain"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 bg-neutral-950 py-3 px-4 border-t border-white/10">
        <button
          onClick={() => skipSeconds(-15)}
          className="flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-xs font-bold hover:bg-white/20"
        >
          <RotateCcw style={{ color: theme.accent }} className="h-4 w-4" /> -15s
        </button>

        <span className="text-xs text-gray-300 hidden sm:inline">
          Audio: <strong className="text-white">{playbackPrefs.defaultAudio}</strong>
        </span>

        <button
          onClick={() => skipSeconds(30)}
          className="flex items-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-xs font-bold hover:bg-white/20"
        >
          +30s <RotateCw style={{ color: theme.accent }} className="h-4 w-4" />
        </button>

        {nextEpisode && onSelectEpisode && (
          <button
            onClick={() => {
              flushProgress();
              onSelectEpisode(nextEpisode);
            }}
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-black"
          >
            Next ({nextEpisode.EpisodeCode}) <SkipForward className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
