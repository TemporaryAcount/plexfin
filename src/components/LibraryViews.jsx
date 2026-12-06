import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Eye,
  HardDrive,
  ImagePlus,
  Play,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Star,
  Wifi,
  X
} from 'lucide-react';
import { cleanMediaTitle } from '../nasClient';
import { saveArtworkDataUrlToDb } from '../dbCache';
import { saveCachedAiMetadata } from '../aiClient';
import {
  resolveCandidateWithEpisodes,
  searchMetadataCandidates
} from '../metadataClient';

const BATCH_SIZE = 24;

const formatRuntime = (ticks) => {
  if (!ticks) return '';
  const totalMinutes = Math.round(ticks / 600000000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
};

const formatFileSize = (bytes) => {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
};

const prepareImageDataUrlForVision = async (url) => {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const bitmapUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = bitmapUrl;
      });
      const maxDim = 768;
      const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round((img.width || maxDim) * scale));
      canvas.height = Math.max(1, Math.round((img.height || maxDim) * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.82);
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  } catch {
    return null;
  }
};

// ============================================================================
// EMPTY STATE
// ============================================================================
export const EmptyLibraryState = memo(function EmptyLibraryState({
  title,
  subtitle,
  theme,
  onOpenSettings
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-20 max-w-md mx-auto">
      <div
        style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
        className="flex h-16 w-16 items-center justify-center rounded-2xl mb-4"
      >
        <Server className="h-8 w-8" />
      </div>
      <h2 style={{ color: theme.textPrimary }} className="text-xl font-black">
        {title}
      </h2>
      <p style={{ color: theme.textMuted }} className="mt-2 text-sm leading-relaxed">
        {subtitle}
      </p>
      <button
        onClick={onOpenSettings}
        style={{ backgroundColor: theme.accent, color: theme.accentText }}
        className="mt-6 flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-black shadow-lg active:scale-95 transition-all"
      >
        <Wifi className="h-4 w-4" />
        Connect UGREEN NAS
      </button>
    </div>
  );
});

// ============================================================================
// MEMOIZED POSTER CARD WITH VIEWPORT LAZY METADATA TRIGGER
// ============================================================================
export const PosterCard = memo(function PosterCard({
  item,
  theme,
  wide = false,
  onSelect,
  onRequestMetadata,
  onImageError
}) {
  const cardRef = useRef(null);

  useEffect(() => {
    if (!onRequestMetadata || !cardRef.current) return undefined;
    const needsMeta =
      !item.PosterUrl ||
      item.PosterUrl.startsWith('data:image/svg+xml') ||
      !item._metaResolved;
    if (!needsMeta) return undefined;

    const el = cardRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            onRequestMetadata(item);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [item, onRequestMetadata]);

  return (
    <button
      ref={cardRef}
      onClick={() => onSelect(item)}
      className={`group relative flex-shrink-0 text-left focus:outline-none active:scale-95 ${
        wide ? 'w-64 sm:w-72' : 'w-36 sm:w-44'
      }`}
    >
      <div
        style={{
          backgroundColor: theme.surface,
          borderColor: theme.border
        }}
        className={`relative overflow-hidden rounded-xl border shadow-md ${
          wide ? 'aspect-video' : 'aspect-[2/3]'
        }`}
      >
        <img
          src={wide ? item.BackdropUrl : item.PosterUrl}
          alt={item.Name}
          loading="lazy"
          decoding="async"
          onError={() => onImageError?.(item, wide ? 'backdrop' : 'poster')}
          className="h-full w-full object-cover"
        />

        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />

        {item.IsNew && (
          <div
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="absolute top-2 left-2 rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider shadow-md"
          >
            NEW
          </div>
        )}

        {item.Watched && (
          <div
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full shadow-md"
          >
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          </div>
        )}
        {!item.Watched && item.Type === 'Series' && item.EpisodeCount > 0 && (
          <div
            style={{ color: theme.accent }}
            className="absolute top-2 right-2 rounded-md bg-black/85 px-2 py-0.5 text-[11px] font-bold border border-white/15"
          >
            {item.SeasonsCount > 1 ? `${item.SeasonsCount}S • ` : ''}
            {item.EpisodeCount}E
          </div>
        )}
        {!item.Watched && item.Type === 'Movie' && item.VersionCount > 1 && (
          <div
            style={{ color: theme.accent }}
            className="absolute top-2 right-2 rounded-md bg-black/85 px-2 py-0.5 text-[11px] font-bold border border-white/15"
          >
            {item.VersionCount} Versions
          </div>
        )}

        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <div
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="flex h-12 w-12 items-center justify-center rounded-full shadow-xl"
          >
            <Play className="h-5 w-5 fill-current ml-0.5" />
          </div>
        </div>

        {wide && (
          <div className="absolute bottom-3 left-3 right-3">
            <p className="truncate text-sm font-bold text-white drop-shadow">{item.Name}</p>
            <div className="flex items-center justify-between text-xs text-gray-200 mt-0.5">
              <span>{item.ActiveEpisode?.EpisodeCode || item.ProductionYear}</span>
              <span style={{ color: theme.accent }} className="font-bold">
                {item.ProgressPercent > 0 ? `${item.ProgressPercent}%` : 'Resume'}
              </span>
            </div>
          </div>
        )}

        {item.ProgressPercent > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/25">
            <div
              style={{ width: `${item.ProgressPercent}%`, backgroundColor: theme.accent }}
              className="h-full rounded-r-full"
            />
          </div>
        )}
      </div>

      {!wide && (
        <div className="mt-2 px-0.5">
          <h3 style={{ color: theme.textPrimary }} className="truncate text-sm font-bold">
            {item.Name}
          </h3>
          <div
            style={{ color: theme.textMuted }}
            className="flex items-center gap-2 text-xs mt-0.5 font-medium"
          >
            {item.ProductionYear && <span>{item.ProductionYear}</span>}
            {item.CommunityRating > 0 && (
              <>
                {item.ProductionYear && <span>•</span>}
                <span style={{ color: theme.accent }} className="flex items-center gap-0.5 font-bold">
                  <Star className="h-3 w-3 fill-current" />
                  {item.CommunityRating}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </button>
  );
});

// ============================================================================
// PAGINATED HORIZONTAL ROW (BATCHES OF 24)
// ============================================================================
export const PaginatedRow = memo(function PaginatedRow({
  items,
  theme,
  wide = false,
  onSelect,
  onRequestMetadata,
  onImageError
}) {
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const visibleItems = useMemo(() => items.slice(0, visibleCount), [items, visibleCount]);
  const hasMore = visibleCount < items.length;

  return (
    <div className="flex gap-4 overflow-x-auto pb-2 items-start">
      {visibleItems.map((item) => (
        <PosterCard
          key={item.Id}
          item={item}
          theme={theme}
          wide={wide}
          onSelect={onSelect}
          onRequestMetadata={onRequestMetadata}
          onImageError={onImageError}
        />
      ))}
      {hasMore && (
        <button
          onClick={() => setVisibleCount((c) => c + BATCH_SIZE)}
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.accent
          }}
          className={`flex-shrink-0 flex flex-col items-center justify-center rounded-xl border text-xs font-extrabold hover:opacity-90 ${
            wide ? 'w-40 aspect-video' : 'w-32 aspect-[2/3]'
          }`}
        >
          <span>Load More</span>
          <span style={{ color: theme.textMuted }} className="text-[10px] mt-1 font-semibold">
            +{Math.min(BATCH_SIZE, items.length - visibleCount)} of {items.length - visibleCount}
          </span>
        </button>
      )}
    </div>
  );
});

// ============================================================================
// PAGINATED GRID (BATCHES OF 24 WITH INTERSECTION OBSERVER)
// ============================================================================
export const PaginatedGrid = memo(function PaginatedGrid({
  items,
  theme,
  resetKey = '',
  onSelect,
  onRequestMetadata,
  onImageError
}) {
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const sentinelRef = useRef(null);

  useEffect(() => {
    setVisibleCount(BATCH_SIZE);
  }, [resetKey]);

  useEffect(() => {
    if (visibleCount >= items.length || !sentinelRef.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((c) => Math.min(items.length, c + BATCH_SIZE));
        }
      },
      { rootMargin: '400px' }
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [visibleCount, items.length]);

  const visibleItems = useMemo(() => items.slice(0, visibleCount), [items, visibleCount]);
  const remaining = Math.max(0, items.length - visibleCount);

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
        {visibleItems.map((item) => (
          <div key={item.Id} className="flex justify-center">
            <PosterCard
              item={item}
              theme={theme}
              onSelect={onSelect}
              onRequestMetadata={onRequestMetadata}
              onImageError={onImageError}
            />
          </div>
        ))}
      </div>

      {remaining > 0 && (
        <div ref={sentinelRef} className="mt-8 mb-4 flex justify-center">
          <button
            onClick={() => setVisibleCount((c) => Math.min(items.length, c + BATCH_SIZE))}
            style={{
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.accent
            }}
            className="rounded-xl border px-6 py-3 text-xs font-extrabold shadow-sm"
          >
            Load Next {Math.min(BATCH_SIZE, remaining)} ({remaining} remaining)
          </button>
        </div>
      )}
    </>
  );
});

// ============================================================================
// SERIES / MOVIE DETAIL MODAL (WITH SEASON TABS & WATCHED PROGRESS)
// ============================================================================
export const DetailModal = memo(function DetailModal({
  item,
  theme,
  tmdbToken,
  aiWorkerUrl,
  resolvedNasPath,
  onPlay,
  onPlayEpisode,
  onToggleWatched,
  onApplyManualMatch,
  onApplyAiUpdate,
  onImageError,
  onSearchJellyfinRemote,
  onForceAiReplace,
  onClose
}) {
  const seasons = useMemo(() => {
    if (!item) return [];
    if (Array.isArray(item.Seasons) && item.Seasons.length > 0) return item.Seasons;
    if (Array.isArray(item.Episodes) && item.Episodes.length > 0) {
      return [{ seasonNumber: 1, label: 'Season 1', episodes: item.Episodes }];
    }
    return [];
  }, [item]);

  const defaultSeason = useMemo(() => {
    if (seasons.length === 0) return 1;
    const activeSeason = item?.ActiveEpisode?.SeasonNumber;
    if (activeSeason !== undefined && seasons.some((s) => s.seasonNumber === activeSeason)) {
      return activeSeason;
    }
    return seasons[0].seasonNumber;
  }, [seasons, item]);

  const [selectedSeason, setSelectedSeason] = useState(defaultSeason);
  const [selectedVersionIdx, setSelectedVersionIdx] = useState(0);

  // Fix Match / Identify inline modal state
  const [fixMatchOpen, setFixMatchOpen] = useState(false);
  const [matchQuery, setMatchQuery] = useState('');
  const [matchYear, setMatchYear] = useState('');
  const [matchSource, setMatchSource] = useState('auto');
  const [matchCandidates, setMatchCandidates] = useState([]);
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [applyingCandidateId, setApplyingCandidateId] = useState('');

  // Workers AI state
  const [aiBusyAction, setAiBusyAction] = useState('');
  const [aiError, setAiError] = useState('');
  const [visionResult, setVisionResult] = useState(null);

  // Fix Mismatch (AI + Jellyfin RemoteSearch) state
  const [fixMismatchOpen, setFixMismatchOpen] = useState(false);
  const [mismatchBusy, setMismatchBusy] = useState('');
  const [mismatchParsed, setMismatchParsed] = useState(null);
  const [mismatchResults, setMismatchResults] = useState([]);

  useEffect(() => {
    setSelectedSeason(defaultSeason);
    setSelectedVersionIdx(0);
    setFixMatchOpen(false);
    setMatchCandidates([]);
    setApplyingCandidateId('');
    setAiBusyAction('');
    setAiError('');
    setVisionResult(null);
    setFixMismatchOpen(false);
    setMismatchBusy('');
    setMismatchParsed(null);
    setMismatchResults([]);
  }, [defaultSeason, item?.Id]);

  const handleAiCleanMetadata = useCallback(async () => {
    if (!item || !aiWorkerUrl || aiBusyAction) return;
    setAiBusyAction('metadata');
    setAiError('');
    try {
      const res = await fetch(`${aiWorkerUrl}/api/ai/metadata`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.Name,
          fileName: item.FileName || item.RelativePath || item.Name,
          mediaType: item.Type,
          overview: item.Overview || ''
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      saveCachedAiMetadata(item.Id, data);
      const patch = { _aiMetaApplied: true };
      if (data.cleanTitle) patch.Name = data.cleanTitle;
      if (data.year) patch.ProductionYear = data.year;
      if (Array.isArray(data.genres) && data.genres.length > 0) patch.Genres = data.genres;
      if (data.synopsis) patch.Overview = data.synopsis;
      onApplyAiUpdate?.(item.Id, patch, `AI cleaned metadata for "${patch.Name || item.Name}"`);
    } catch (err) {
      setAiError(err?.message || 'Failed to clean metadata with AI.');
    } finally {
      setAiBusyAction('');
    }
  }, [item, aiWorkerUrl, aiBusyAction, onApplyAiUpdate]);

  const handleAiGenerateArt = useCallback(async () => {
    if (!item || !aiWorkerUrl || aiBusyAction) return;
    setAiBusyAction('artwork');
    setAiError('');
    try {
      const res = await fetch(`${aiWorkerUrl}/api/ai/artwork`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.Name,
          mediaType: item.Type,
          genres: item.Genres || [],
          synopsis: item.Overview || '',
          aspect: 'backdrop'
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      if (!data.imageDataUrl) throw new Error('No image returned from AI artwork endpoint.');
      const storedBackdrop =
        (await saveArtworkDataUrlToDb(`ai:backdrop:${item.Id}`, data.imageDataUrl)) ||
        data.imageDataUrl;
      const patch = { BackdropUrl: storedBackdrop, _aiBackdropApplied: true };
      if (!item.PosterUrl || item.PosterUrl.startsWith('data:image/svg+xml')) {
        const storedPoster =
          (await saveArtworkDataUrlToDb(`ai:poster:${item.Id}`, data.imageDataUrl)) ||
          data.imageDataUrl;
        patch.PosterUrl = storedPoster;
        patch._aiPosterApplied = true;
      }
      onApplyAiUpdate?.(item.Id, patch, `Generated AI artwork for "${item.Name}"`);
    } catch (err) {
      setAiError(err?.message || 'Failed to generate AI artwork.');
    } finally {
      setAiBusyAction('');
    }
  }, [item, aiWorkerUrl, aiBusyAction, onApplyAiUpdate]);

  const handleMismatchAiJellyfinSearch = useCallback(async () => {
    if (!item || !aiWorkerUrl || mismatchBusy) return;
    setMismatchBusy('search');
    setAiError('');
    setMismatchResults([]);
    try {
      const res = await fetch(`${aiWorkerUrl}/api/ai/metadata`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.Name,
          fileName: item.FileName || item.RelativePath || item.Name,
          mediaType: item.Type,
          overview: item.Overview || ''
        })
      });
      const parsed = await res.json();
      if (!res.ok) throw new Error(parsed?.error || `HTTP ${res.status}`);
      setMismatchParsed(parsed);
      saveCachedAiMetadata(item.Id, parsed);

      const results = onSearchJellyfinRemote
        ? await onSearchJellyfinRemote(item, parsed.cleanTitle || item.Name, parsed.year)
        : [];
      setMismatchResults(Array.isArray(results) ? results : []);
      if (!results || results.length === 0) {
        setAiError(
          `AI parsed "${parsed.cleanTitle || item.Name}"${parsed.year ? ` (${parsed.year})` : ''}, but Jellyfin RemoteSearch returned no matches.`
        );
      }
    } catch (err) {
      setAiError(err?.message || 'Failed to search Jellyfin RemoteSearch.');
    } finally {
      setMismatchBusy('');
    }
  }, [item, aiWorkerUrl, mismatchBusy, onSearchJellyfinRemote]);

  const handleMismatchForceAi = useCallback(async () => {
    if (!item || !onForceAiReplace || mismatchBusy) return;
    setMismatchBusy('force');
    setAiError('');
    try {
      await onForceAiReplace(item);
      setFixMismatchOpen(false);
    } catch (err) {
      setAiError(err?.message || 'Failed to force-replace with Workers AI.');
    } finally {
      setMismatchBusy('');
    }
  }, [item, onForceAiReplace, mismatchBusy]);

  const handleAiAnalyzeThumbnail = useCallback(async () => {
    if (!item || !aiWorkerUrl || aiBusyAction) return;
    const sourceUrl = item.BackdropUrl || item.PosterUrl;
    if (!sourceUrl) {
      setAiError('No thumbnail image available to analyze.');
      return;
    }
    setAiBusyAction('vision');
    setAiError('');
    try {
      const imageDataUrl = await prepareImageDataUrlForVision(sourceUrl);
      const payload = imageDataUrl
        ? { title: item.Name, imageDataUrl }
        : { title: item.Name, imageUrl: sourceUrl };
      const res = await fetch(`${aiWorkerUrl}/api/ai/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setVisionResult(data);
    } catch (err) {
      setAiError(err?.message || 'Failed to analyze thumbnail with AI.');
    } finally {
      setAiBusyAction('');
    }
  }, [item, aiWorkerUrl, aiBusyAction]);

  const runCandidateSearch = useCallback(
    async (q, y, src) => {
      if (!q || !q.trim()) return;
      setSearchingMatch(true);
      try {
        const results = await searchMetadataCandidates(q.trim(), y.trim(), src, tmdbToken);
        setMatchCandidates(results);
      } finally {
        setSearchingMatch(false);
      }
    },
    [tmdbToken]
  );

  const handleOpenFixMatch = () => {
    const initialTitle = cleanMediaTitle(item?.SeriesName || item?.Name || '') || item?.Name || '';
    const initialYear = item?.ProductionYear ? String(item.ProductionYear) : '';
    const initialSource = item?.IsAnime ? 'jikan' : 'auto';
    setMatchQuery(initialTitle);
    setMatchYear(initialYear);
    setMatchSource(initialSource);
    setFixMatchOpen(true);
    runCandidateSearch(initialTitle, initialYear, initialSource);
  };

  const handlePickCandidate = async (candidate) => {
    if (!item || applyingCandidateId) return;
    setApplyingCandidateId(candidate.id);
    try {
      const resolvedMeta = await resolveCandidateWithEpisodes(candidate, item, tmdbToken);
      if (resolvedMeta && onApplyManualMatch) {
        onApplyManualMatch(item.Id, resolvedMeta);
      }
      setFixMatchOpen(false);
    } finally {
      setApplyingCandidateId('');
    }
  };

  if (!item) return null;

  const activeSeasonObj =
    seasons.find((s) => s.seasonNumber === selectedSeason) || seasons[0] || null;
  const seasonEpisodes = activeSeasonObj?.episodes || [];
  const movieVersions = Array.isArray(item.Versions) ? item.Versions : [];
  const activeMovieVersion = movieVersions[selectedVersionIdx] || movieVersions[0] || null;

  return (
    <div
      style={{
        backgroundColor: theme.bg,
        color: theme.textPrimary
      }}
      className="fixed inset-0 z-50 w-full min-h-screen overflow-y-auto pb-[env(safe-area-inset-bottom)]"
    >
      <div className="relative w-full min-h-screen">
        {/* Sticky Top Header with Left Back Arrow Button */}
        <header
          style={{
            backgroundColor: theme.bg,
            borderColor: theme.border
          }}
          className="sticky top-0 z-30 flex items-center gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b"
        >
          <button
            onClick={onClose}
            aria-label="Go back"
            style={{
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.textPrimary
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full border hover:opacity-85 transition-opacity flex-shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <span
            style={{ color: theme.textPrimary }}
            className="text-sm font-extrabold truncate"
          >
            {item.Name}
          </span>
        </header>

        {/* Widescreen 16:9 Hero Banner (full image fit, no cropping) */}
        <div
          style={{ backgroundColor: theme.surface }}
          className="relative w-full aspect-video max-h-[520px] overflow-hidden flex items-center justify-center bg-black"
        >
          {item.BackdropUrl && (
            <img
              src={item.BackdropUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full object-cover opacity-25 blur-xl scale-110"
            />
          )}
          <img
            src={item.BackdropUrl}
            alt={item.Name}
            onError={() => onImageError?.(item, 'backdrop')}
            className="relative z-10 h-full w-full object-contain object-center"
          />
          <div
            style={{
              background: `linear-gradient(to top, ${theme.bg} 2%, transparent 45%)`
            }}
            className="absolute inset-0 z-10 pointer-events-none"
          />
        </div>

        <div className="relative z-20 mx-auto max-w-5xl px-4 pt-4 pb-12 sm:px-8">
          <div className="flex flex-col sm:flex-row gap-5">
            <img
              src={item.PosterUrl}
              alt={item.Name}
              onError={() => onImageError?.(item, 'poster')}
              style={{ borderColor: theme.border }}
              className="hidden sm:block w-36 aspect-[2/3] rounded-xl object-cover border shadow-2xl flex-shrink-0"
            />

            <div className="flex-1">
              <div
                style={{ color: theme.accent }}
                className="flex flex-wrap items-center gap-2 text-xs font-extrabold uppercase tracking-wider"
              >
                <span>{item.IsAnime ? 'Anime' : item.Type}</span>
                {item.Genres?.length > 0 && (
                  <>
                    <span>•</span>
                    <span>{item.Genres.join(' / ')}</span>
                  </>
                )}
              </div>

              <h2
                style={{ color: theme.textPrimary }}
                className="mt-1 text-2xl sm:text-3xl font-black tracking-tight"
              >
                {item.Name}
              </h2>

              <div
                style={{ color: theme.textSecondary }}
                className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-semibold"
              >
                {item.ProductionYear && <span>{item.ProductionYear}</span>}
                {item.RunTimeTicks > 0 && (
                  <>
                    <span>•</span>
                    <span>{formatRuntime(item.RunTimeTicks)}</span>
                  </>
                )}
                {item.OfficialRating && (
                  <span
                    style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                    className="rounded px-2 py-0.5 border"
                  >
                    {item.OfficialRating}
                  </span>
                )}
                {item.CommunityRating > 0 && (
                  <span
                    style={{
                      backgroundColor: theme.accentSoft,
                      color: theme.accent,
                      borderColor: theme.accent
                    }}
                    className="flex items-center gap-1 rounded px-2 py-0.5 font-extrabold border"
                  >
                    <Star className="h-3 w-3 fill-current" />
                    {item.CommunityRating}
                  </span>
                )}
              </div>

              <div
                style={{
                  backgroundColor: theme.inputBg,
                  borderColor: theme.border,
                  color: theme.textMuted
                }}
                className="mt-3 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-mono overflow-x-auto"
              >
                <HardDrive style={{ color: theme.accent }} className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="truncate">{resolvedNasPath}</span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 px-2 py-0.5 font-bold">
                  ⚡ {item.PlayMethod}
                </span>
                <span
                  style={{
                    backgroundColor: theme.inputBg,
                    color: theme.textSecondary,
                    borderColor: theme.border
                  }}
                  className="rounded-md border px-2 py-0.5"
                >
                  {item.VideoCodec}
                </span>
                <span
                  style={{
                    backgroundColor: theme.inputBg,
                    color: theme.textSecondary,
                    borderColor: theme.border
                  }}
                  className="rounded-md border px-2 py-0.5"
                >
                  {item.AudioCodec}
                </span>
              </div>

              {movieVersions.length > 1 && (
                <div className="mt-4">
                  <p style={{ color: theme.textMuted }} className="text-[11px] font-extrabold uppercase tracking-wider mb-1.5">
                    Version / Quality ({movieVersions.length} available)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {movieVersions.map((ver, vIdx) => {
                      const active = vIdx === selectedVersionIdx;
                      const sizeLabel = formatFileSize(ver.sizeBytes);
                      return (
                        <button
                          key={ver.id || vIdx}
                          type="button"
                          onClick={() => setSelectedVersionIdx(vIdx)}
                          style={
                            active
                              ? {
                                  backgroundColor: theme.accent,
                                  color: theme.accentText,
                                  borderColor: theme.accent
                                }
                              : {
                                  backgroundColor: theme.inputBg,
                                  color: theme.textSecondary,
                                  borderColor: theme.border
                                }
                          }
                          className="rounded-lg border px-3 py-1.5 text-[11px] font-extrabold transition-all"
                        >
                          {ver.resolution} • {ver.videoCodec}
                          {sizeLabel ? ` (${sizeLabel})` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  onClick={() =>
                    onPlay(
                      activeMovieVersion
                        ? {
                            ...item,
                            StreamUrl: activeMovieVersion.streamUrl,
                            RelativePath: activeMovieVersion.relativePath,
                            VideoCodec: activeMovieVersion.videoCodec,
                            FileName: activeMovieVersion.fileName
                          }
                        : item
                    )
                  }
                  style={{ backgroundColor: theme.accent, color: theme.accentText }}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-extrabold shadow-lg active:scale-95 transition-all"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {item.ProgressPercent > 0 ? 'Resume Playback' : 'Play Now'}
                </button>

                <button
                  onClick={() => onToggleWatched(item)}
                  style={{
                    backgroundColor: theme.inputBg,
                    color: theme.textPrimary,
                    borderColor: theme.border
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold border active:scale-95 transition-all"
                >
                  <Check style={{ color: theme.accent }} className="h-4 w-4" />
                  {item.Watched ? 'Watched' : 'Mark Played'}
                </button>

                <button
                  onClick={handleOpenFixMatch}
                  style={{
                    backgroundColor: theme.inputBg,
                    color: theme.textPrimary,
                    borderColor: theme.border
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold border active:scale-95 transition-all"
                >
                  <Search style={{ color: theme.accent }} className="h-4 w-4" />
                  Fix Match
                </button>

                {aiWorkerUrl && (
                  <button
                    type="button"
                    onClick={() => setFixMismatchOpen((v) => !v)}
                    style={{
                      backgroundColor: fixMismatchOpen ? theme.accentSoft : theme.inputBg,
                      color: fixMismatchOpen ? theme.accent : theme.textPrimary,
                      borderColor: fixMismatchOpen ? theme.accent : theme.border
                    }}
                    className="flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold border active:scale-95 transition-all"
                  >
                    <RefreshCw style={{ color: theme.accent }} className="h-4 w-4" />
                    Fix Mismatch
                  </button>
                )}
              </div>

              {fixMismatchOpen && (
                <div
                  style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                  className="mt-3 rounded-2xl border p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 style={{ color: theme.textPrimary }} className="text-xs font-extrabold">
                        Fix Mismatch (Workers AI + Jellyfin)
                      </h3>
                      <p style={{ color: theme.textMuted }} className="text-[11px]">
                        Re-parse filename with AI to search official Jellyfin posters, or force-replace with Workers AI.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFixMismatchOpen(false)}
                      style={{ color: theme.textMuted }}
                      className="p-1 rounded hover:opacity-80"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={Boolean(mismatchBusy)}
                      onClick={handleMismatchAiJellyfinSearch}
                      style={{ backgroundColor: theme.accent, color: theme.accentText }}
                      className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold disabled:opacity-50 active:scale-95 transition-all"
                    >
                      <Search className={`h-3.5 w-3.5 ${mismatchBusy === 'search' ? 'animate-spin' : ''}`} />
                      {mismatchBusy === 'search'
                        ? 'Parsing & Searching...'
                        : 'AI Parse + Search Jellyfin'}
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(mismatchBusy)}
                      onClick={handleMismatchForceAi}
                      style={{
                        backgroundColor: theme.surface,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border disabled:opacity-50 active:scale-95 transition-all"
                    >
                      <Sparkles style={{ color: theme.accent }} className={`h-3.5 w-3.5 ${mismatchBusy === 'force' ? 'animate-spin' : ''}`} />
                      {mismatchBusy === 'force'
                        ? 'Replacing with AI...'
                        : 'Force Replace with Workers AI'}
                    </button>
                  </div>

                  {mismatchParsed && (
                    <p style={{ color: theme.textSecondary }} className="text-[11px]">
                      AI parsed: <strong>{mismatchParsed.cleanTitle}</strong>
                      {mismatchParsed.year ? ` (${mismatchParsed.year})` : ''}
                    </p>
                  )}

                  {mismatchResults.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pt-1">
                      {mismatchResults.map((cand) => (
                        <div
                          key={cand.id}
                          style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                          className="flex items-center gap-3 rounded-xl border p-2.5"
                        >
                          {cand.posterUrl ? (
                            <img
                              src={cand.posterUrl}
                              alt={cand.name}
                              className="h-16 w-11 rounded-md object-cover flex-shrink-0"
                            />
                          ) : (
                            <div
                              style={{ backgroundColor: theme.inputBg }}
                              className="h-16 w-11 rounded-md flex items-center justify-center flex-shrink-0 text-[10px]"
                            >
                              No Art
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <p style={{ color: theme.textPrimary }} className="text-xs font-extrabold truncate">
                              {cand.name}
                            </p>
                            <p style={{ color: theme.textMuted }} className="text-[10px]">
                              {cand.year || 'Unknown year'} • {cand.searchProviderName}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                const patch = {
                                  Name: cand.name,
                                  ProductionYear: cand.year || item.ProductionYear,
                                  Overview: cand.overview || mismatchParsed?.synopsis || item.Overview,
                                  manualMatch: true,
                                  _metaResolved: true,
                                  ...(cand.posterUrl ? { PosterUrl: cand.posterUrl } : {}),
                                  ...(cand.backdropUrl ? { BackdropUrl: cand.backdropUrl } : {})
                                };
                                onApplyAiUpdate?.(
                                  item.Id,
                                  patch,
                                  `Applied official Jellyfin match for "${cand.name}"`
                                );
                                setFixMismatchOpen(false);
                              }}
                              style={{ backgroundColor: theme.accent, color: theme.accentText }}
                              className="mt-1.5 rounded-lg px-2.5 py-1 text-[10px] font-extrabold"
                            >
                              Apply Official Match
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {aiWorkerUrl && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(aiBusyAction)}
                    onClick={handleAiCleanMetadata}
                    style={{
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.border
                    }}
                    className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border disabled:opacity-50 active:scale-95 transition-all"
                  >
                    <Sparkles style={{ color: theme.accent }} className={`h-3.5 w-3.5 ${aiBusyAction === 'metadata' ? 'animate-spin' : ''}`} />
                    {aiBusyAction === 'metadata' ? 'Cleaning...' : 'Clean Metadata (AI)'}
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(aiBusyAction)}
                    onClick={handleAiGenerateArt}
                    style={{
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.border
                    }}
                    className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border disabled:opacity-50 active:scale-95 transition-all"
                  >
                    <ImagePlus style={{ color: theme.accent }} className={`h-3.5 w-3.5 ${aiBusyAction === 'artwork' ? 'animate-pulse' : ''}`} />
                    {aiBusyAction === 'artwork' ? 'Generating...' : 'Generate AI Art'}
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(aiBusyAction)}
                    onClick={handleAiAnalyzeThumbnail}
                    style={{
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.border
                    }}
                    className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border disabled:opacity-50 active:scale-95 transition-all"
                  >
                    <Eye style={{ color: theme.accent }} className={`h-3.5 w-3.5 ${aiBusyAction === 'vision' ? 'animate-pulse' : ''}`} />
                    {aiBusyAction === 'vision' ? 'Analyzing...' : 'Analyze Thumbnail (AI)'}
                  </button>
                </div>
              )}

              {aiError && (
                <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-400">
                  {aiError}
                </div>
              )}

              {visionResult && (
                <div
                  style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                  className="mt-3 rounded-xl border p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: theme.accent }} className="text-xs font-extrabold flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5" /> AI Thumbnail Analysis
                      {visionResult.mood ? ` • ${visionResult.mood}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setVisionResult(null)}
                      style={{ color: theme.textMuted }}
                      className="p-1 rounded hover:opacity-80"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {visionResult.sceneDescription && (
                    <p style={{ color: theme.textSecondary }} className="text-xs leading-relaxed">
                      {visionResult.sceneDescription}
                    </p>
                  )}
                  {Array.isArray(visionResult.sceneTags) && visionResult.sceneTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {visionResult.sceneTags.map((tag) => (
                        <span
                          key={tag}
                          style={{
                            backgroundColor: theme.accentSoft,
                            color: theme.accent,
                            borderColor: theme.accent
                          }}
                          className="rounded-md border px-2 py-0.5 text-[10px] font-bold"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {visionResult.suggestedSummary && (
                    <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p style={{ color: theme.textMuted }} className="text-[11px] italic">
                        Suggested summary: {visionResult.suggestedSummary}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onApplyAiUpdate?.(
                            item.Id,
                            { Overview: visionResult.suggestedSummary },
                            `Applied AI summary for "${item.Name}"`
                          )
                        }
                        style={{ backgroundColor: theme.accent, color: theme.accentText }}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap self-start sm:self-auto"
                      >
                        Use Summary
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* INLINE FIX MATCH / IDENTIFY MODAL */}
          {fixMatchOpen && (
            <div
              style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
              className="mt-5 rounded-2xl border p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 style={{ color: theme.textPrimary }} className="text-sm font-extrabold">
                    Fix Match / Identify
                  </h3>
                  <p style={{ color: theme.textMuted }} className="text-[11px]">
                    Search TMDB, TVMaze, or Jikan Anime and pick the exact match
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFixMatchOpen(false)}
                  style={{ color: theme.textMuted }}
                  className="p-1.5 rounded-lg hover:opacity-80"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runCandidateSearch(matchQuery, matchYear, matchSource);
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={matchQuery}
                  onChange={(e) => setMatchQuery(e.target.value)}
                  placeholder="Title (e.g. Frieren, Dune)..."
                  style={{
                    backgroundColor: theme.surface,
                    color: theme.textPrimary,
                    borderColor: theme.border
                  }}
                  className="flex-1 rounded-xl px-3.5 py-2 text-xs border focus:outline-none"
                />
                <input
                  type="text"
                  value={matchYear}
                  onChange={(e) => setMatchYear(e.target.value)}
                  placeholder="Year (opt)"
                  style={{
                    backgroundColor: theme.surface,
                    color: theme.textPrimary,
                    borderColor: theme.border
                  }}
                  className="w-full sm:w-24 rounded-xl px-3 py-2 text-xs border focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searchingMatch}
                  style={{ backgroundColor: theme.accent, color: theme.accentText }}
                  className="flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black disabled:opacity-60"
                >
                  <Search className="h-3.5 w-3.5" />
                  {searchingMatch ? 'Searching...' : 'Search'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'auto', label: 'Auto' },
                  { id: 'tmdb', label: 'TMDB' },
                  { id: 'tvmaze', label: 'TVMaze' },
                  { id: 'jikan', label: 'Jikan Anime' }
                ].map((src) => {
                  const active = matchSource === src.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => {
                        setMatchSource(src.id);
                        runCandidateSearch(matchQuery, matchYear, src.id);
                      }}
                      style={
                        active
                          ? {
                              backgroundColor: theme.accent,
                              color: theme.accentText,
                              borderColor: theme.accent
                            }
                          : {
                              backgroundColor: theme.surface,
                              color: theme.textSecondary,
                              borderColor: theme.border
                            }
                      }
                      className="rounded-full px-3 py-1 text-[11px] font-extrabold border transition-all"
                    >
                      {src.label}
                    </button>
                  );
                })}
              </div>

              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {searchingMatch ? (
                  <div className="flex items-center justify-center py-8 gap-2 text-xs" style={{ color: theme.textMuted }}>
                    <RefreshCw style={{ color: theme.accent }} className="h-4 w-4 animate-spin" />
                    Searching metadata providers...
                  </div>
                ) : matchCandidates.length === 0 ? (
                  <p style={{ color: theme.textMuted }} className="text-center py-6 text-xs">
                    No matching results found. Try a shorter title or switch sources.
                  </p>
                ) : (
                  matchCandidates.map((cand) => {
                    const isApplying = applyingCandidateId === cand.id;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        disabled={Boolean(applyingCandidateId)}
                        onClick={() => handlePickCandidate(cand)}
                        style={{
                          backgroundColor: theme.surface,
                          borderColor: theme.border
                        }}
                        className="w-full flex items-start gap-3 rounded-xl border p-2.5 text-left hover:opacity-90 transition-opacity disabled:opacity-60"
                      >
                        {cand.posterUrl ? (
                          <img
                            src={cand.posterUrl}
                            alt={cand.name}
                            className="w-12 h-18 rounded-lg object-cover flex-shrink-0 bg-black/40"
                          />
                        ) : (
                          <div className="w-12 h-18 rounded-lg flex-shrink-0 bg-black/40 flex items-center justify-center text-[10px] text-gray-400">
                            No Art
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span style={{ color: theme.textPrimary }} className="text-xs font-extrabold truncate">
                              {cand.name}
                            </span>
                            {cand.year && (
                              <span style={{ color: theme.textMuted }} className="text-[11px] font-semibold">
                                ({cand.year})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <span
                              style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                              className="rounded px-1.5 py-0.5 text-[10px] font-black uppercase"
                            >
                              {cand.mediaType}
                            </span>
                            <span
                              style={{
                                backgroundColor: theme.inputBg,
                                color: theme.textSecondary,
                                borderColor: theme.border
                              }}
                              className="rounded border px-1.5 py-0.5 text-[10px] font-bold"
                            >
                              {cand.sourceLabel}
                            </span>
                            {cand.rating > 0 && (
                              <span style={{ color: theme.accent }} className="flex items-center gap-0.5 text-[10px] font-bold">
                                <Star className="h-2.5 w-2.5 fill-current" />
                                {cand.rating}
                              </span>
                            )}
                          </div>
                          {cand.overview && (
                            <p style={{ color: theme.textMuted }} className="mt-1 text-[11px] line-clamp-2">
                              {cand.overview}
                            </p>
                          )}
                        </div>
                        {isApplying && (
                          <RefreshCw style={{ color: theme.accent }} className="h-4 w-4 animate-spin flex-shrink-0 mt-1" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {item.Overview && (
            <p style={{ color: theme.textSecondary }} className="mt-5 text-sm leading-relaxed">
              {item.Overview}
            </p>
          )}

          {seasons.length > 0 && (
            <div className="mt-6 pt-5 border-t" style={{ borderColor: theme.border }}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 style={{ color: theme.textPrimary }} className="text-sm font-extrabold">
                  Episodes ({seasonEpisodes.length} in {activeSeasonObj?.label})
                </h3>
                <span style={{ color: theme.textMuted }} className="text-xs font-semibold">
                  {seasons.length} {seasons.length === 1 ? 'Season' : 'Seasons'} • {item.EpisodeCount || item.Episodes?.length} Total
                </span>
              </div>

              {/* Season Selector Tabs */}
              <div className="flex items-center gap-2 overflow-x-auto pb-3 mb-2">
                {seasons.map((season) => {
                  const active = season.seasonNumber === selectedSeason;
                  return (
                    <button
                      key={season.seasonNumber}
                      onClick={() => setSelectedSeason(season.seasonNumber)}
                      style={
                        active
                          ? {
                              backgroundColor: theme.accent,
                              color: theme.accentText,
                              borderColor: theme.accent
                            }
                          : {
                              backgroundColor: theme.inputBg,
                              color: theme.textSecondary,
                              borderColor: theme.border
                            }
                      }
                      className="flex-shrink-0 rounded-lg px-3 py-1.5 text-xs font-extrabold border transition-all"
                    >
                      {season.label} ({season.episodes.length})
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2.5">
                {seasonEpisodes.map((ep) => {
                  const thumbSrc = ep.ThumbnailUrl || item.BackdropUrl || item.PosterUrl;
                  const cleanSummary =
                    ep.Overview && !/^Streamed (?:directly )?via (?:WebDAV|SMB)\b/i.test(ep.Overview)
                      ? ep.Overview
                      : `Season ${ep.SeasonNumber}, Episode ${ep.EpisodeNumber}`;
                  return (
                  <button
                    key={ep.Id}
                    onClick={() => onPlayEpisode(item, ep)}
                    style={{
                      backgroundColor: theme.surface,
                      borderColor: theme.border
                    }}
                    className="w-full flex flex-col gap-2 rounded-xl border p-3 text-left hover:opacity-90 transition-opacity"
                  >
                    <div className="flex items-start gap-3 w-full">
                      <div className="relative w-28 sm:w-36 aspect-video rounded-lg overflow-hidden flex-shrink-0 bg-black/40 border border-white/10">
                        {thumbSrc ? (
                          <img
                            src={thumbSrc}
                            alt={ep.Name}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="h-full w-full flex items-center justify-center bg-black/50" />
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                          <Play className="h-4 w-4 text-white fill-current drop-shadow" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                            className="rounded-md px-2 py-0.5 text-[11px] font-black font-mono"
                          >
                            {ep.EpisodeCode}
                          </span>
                          <span
                            style={{ color: theme.textPrimary }}
                            className="text-xs sm:text-sm font-bold truncate"
                          >
                            {ep.Name}
                          </span>
                          {ep.AirDate && (
                            <span style={{ color: theme.textMuted }} className="text-[10px] font-mono">
                              {ep.AirDate}
                            </span>
                          )}
                          {ep.Watched && (
                            <Check className="h-3.5 w-3.5 text-emerald-500 flex-shrink-0" />
                          )}
                        </div>
                        <p
                          style={{ color: theme.textMuted }}
                          className="mt-1 text-[11px] line-clamp-2 leading-relaxed"
                        >
                          {cleanSummary}
                        </p>
                        {Array.isArray(ep.Versions) && ep.Versions.length > 1 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {ep.Versions.map((ver, vIdx) => {
                              const sizeLabel = formatFileSize(ver.sizeBytes);
                              return (
                                <span
                                  key={ver.id || vIdx}
                                  role="button"
                                  tabIndex={0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onPlayEpisode(item, {
                                      ...ep,
                                      StreamUrl: ver.streamUrl,
                                      RelativePath: ver.relativePath,
                                      VideoCodec: ver.videoCodec,
                                      FileName: ver.fileName
                                    });
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      onPlayEpisode(item, {
                                        ...ep,
                                        StreamUrl: ver.streamUrl,
                                        RelativePath: ver.relativePath,
                                        VideoCodec: ver.videoCodec,
                                        FileName: ver.fileName
                                      });
                                    }
                                  }}
                                  style={{
                                    backgroundColor: theme.surface,
                                    color: theme.accent,
                                    borderColor: theme.border
                                  }}
                                  className="rounded-md border px-2 py-0.5 text-[10px] font-bold hover:opacity-80"
                                >
                                  ▶ {ver.resolution} {sizeLabel ? `(${sizeLabel})` : ''}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        {ep.ProgressPercent > 0 && !ep.Watched && (
                          <span style={{ color: theme.accent }} className="text-[11px] font-bold">
                            {ep.ProgressPercent}%
                          </span>
                        )}
                      </div>
                    </div>

                    {ep.ProgressPercent > 0 && (
                      <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                        <div
                          style={{
                            width: `${ep.Watched ? 100 : ep.ProgressPercent}%`,
                            backgroundColor: theme.accent
                          }}
                          className="h-full rounded-full"
                        />
                      </div>
                    )}
                  </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
