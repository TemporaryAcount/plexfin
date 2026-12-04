import { Capacitor } from '@capacitor/core';
import {
  buildBasicAuthHeader,
  cleanMediaTitle,
  cleanSeriesTitle,
  getSeriesGroupKey
} from './nasClient';
import {
  getArtworkBlobUrlFromDb,
  getManualMatchFromDb,
  getMetadataFromDb,
  saveArtworkBlobToDb,
  saveManualMatchToDb,
  saveMetadataToDb
} from './dbCache';

export const DEFAULT_TMDB_KEY = '';

const stripHtml = (html = '') =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const naturalCompare = (a = '', b = '') =>
  String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

const sanitizeOverview = (text = '') => {
  const s = String(text || '').trim();
  if (/^Streamed (?:directly )?via (?:WebDAV|SMB)\b/i.test(s)) return '';
  return s;
};

const fetchJsonWithTimeout = async (url, options = {}, timeoutMs = 8000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (res.status === 429) {
      return { __rateLimited: true, status: 429 };
    }
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

// ============================================================================
// JIKAN v4 RATE-LIMITED QUEUE (Max 3 requests/sec + 429 exponential backoff)
// ============================================================================
let jikanQueue = Promise.resolve();
let lastJikanCallMs = 0;
const JIKAN_MIN_INTERVAL_MS = 380; // ~2.6 req/s, safely under 3 req/s

const scheduleJikanRequest = (url) => {
  const run = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, JIKAN_MIN_INTERVAL_MS - (now - lastJikanCallMs));
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }

    let backoffMs = 800;
    for (let attempt = 0; attempt < 3; attempt++) {
      lastJikanCallMs = Date.now();
      const data = await fetchJsonWithTimeout(url, {}, 8000);
      if (data && data.__rateLimited) {
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs *= 2;
        continue;
      }
      return data;
    }
    return null;
  };

  const next = jikanQueue.then(run, run);
  jikanQueue = next.catch(() => {});
  return next;
};

// ============================================================================
// HIERARCHICAL TV SHOW & ANIME ORGANIZER + MULTI-VERSION MERGING
// ============================================================================
const getResolutionRank = (fileName = '', codecStr = '') => {
  const combined = `${fileName} ${codecStr}`.toLowerCase();
  if (/2160p|4k|uhd/.test(combined)) return 4;
  if (/1080p/.test(combined)) return 3;
  if (/720p/.test(combined)) return 2;
  if (/480p|360p/.test(combined)) return 1;
  return 2;
};

const getResolutionLabel = (fileName = '', codecStr = '') => {
  const combined = `${fileName} ${codecStr}`.toLowerCase();
  if (/2160p|4k|uhd/.test(combined)) return '4K';
  if (/1080p/.test(combined)) return '1080p';
  if (/720p/.test(combined)) return '720p';
  if (/480p/.test(combined)) return '480p';
  return 'HD';
};

const buildVersionEntry = (item) => ({
  id: item.Id,
  fileName: item.FileName || item.Name || '',
  relativePath: item.RelativePath || '',
  normalizedPath: item.NormalizedPath || '',
  streamUrl: item.StreamUrl || '',
  videoCodec: item.VideoCodec || 'Direct',
  audioCodec: item.AudioCodec || 'Direct Audio',
  playMethod: item.PlayMethod || 'WebDAV Direct',
  sizeBytes: Number(item.FileSize || 0),
  resolution: getResolutionLabel(item.FileName, item.VideoCodec)
});

const sortVersionsBestFirst = (versions = []) =>
  [...versions].sort((a, b) => {
    const rankDiff = getResolutionRank(b.fileName, b.videoCodec) - getResolutionRank(a.fileName, a.videoCodec);
    if (rankDiff !== 0) return rankDiff;
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  });

export const organizeMediaItems = (rawItems = []) => {
  const movieMap = new Map();
  const seriesMap = new Map();

  for (const item of rawItems) {
    if (item.Type === 'Movie') {
      const cleanTitle = cleanMediaTitle(item.Name) || item.Name || 'Unknown Movie';
      const movieKey = `${cleanTitle.toLowerCase()}|${item.ProductionYear || ''}`;
      const incomingVersions =
        Array.isArray(item.Versions) && item.Versions.length > 0
          ? item.Versions
          : [buildVersionEntry(item)];

      if (!movieMap.has(movieKey)) {
        movieMap.set(movieKey, {
          ...item,
          Name: item.manualMatch ? item.Name : cleanTitle,
          Versions: incomingVersions,
          VersionCount: incomingVersions.length
        });
      } else {
        const existing = movieMap.get(movieKey);
        const existingPaths = new Set(existing.Versions.map((v) => v.normalizedPath || v.streamUrl));
        for (const v of incomingVersions) {
          const vKey = v.normalizedPath || v.streamUrl;
          if (!existingPaths.has(vKey)) {
            existing.Versions.push(v);
            existingPaths.add(vKey);
          }
        }
        existing.Versions = sortVersionsBestFirst(existing.Versions);
        existing.VersionCount = existing.Versions.length;
        const primary = existing.Versions[0];
        if (primary) {
          existing.StreamUrl = primary.streamUrl;
          existing.RelativePath = primary.relativePath;
          existing.VideoCodec = primary.videoCodec;
          existing.FileName = primary.fileName;
        }
        if (!existing.LocalPosterWebDavUrl && item.LocalPosterWebDavUrl) {
          existing.LocalPosterWebDavUrl = item.LocalPosterWebDavUrl;
        }
      }
      continue;
    }

    // Already grouped series (e.g., from Jellyfin or cache): still merge under normalized parent key
    if (Array.isArray(item.Episodes) && item.Episodes.length > 0 && Array.isArray(item.Seasons)) {
      const rawSeriesTitle = item.SeriesName || item.Name || 'Unknown Series';
      const seriesTitle = cleanSeriesTitle(rawSeriesTitle) || cleanMediaTitle(rawSeriesTitle) || rawSeriesTitle.trim();
      const seriesKey = getSeriesGroupKey(rawSeriesTitle) || item.Id;
      const cleanedEpisodes = item.Episodes.map((ep) => ({
        ...ep,
        Overview: sanitizeOverview(ep.Overview)
      }));
      if (!seriesMap.has(seriesKey)) {
        seriesMap.set(seriesKey, {
          ...item,
          Name: item.manualMatch ? item.Name : seriesTitle,
          SeriesName: item.manualMatch ? (item.SeriesName || item.Name) : seriesTitle,
          Overview: sanitizeOverview(item.Overview),
          Episodes: cleanedEpisodes
        });
      } else {
        const existing = seriesMap.get(seriesKey);
        existing.Episodes.push(...cleanedEpisodes);
        if (!existing.LocalPosterWebDavUrl && item.LocalPosterWebDavUrl) {
          existing.LocalPosterWebDavUrl = item.LocalPosterWebDavUrl;
        }
        if (!existing.FolderUrl && item.FolderUrl) {
          existing.FolderUrl = item.FolderUrl;
        }
        if (item.IsAnime) existing.IsAnime = true;
        if (item.manualMatch && !existing.manualMatch) {
          existing.manualMatch = true;
          existing.Name = item.Name;
          existing.PosterUrl = item.PosterUrl || existing.PosterUrl;
          existing.BackdropUrl = item.BackdropUrl || existing.BackdropUrl;
        }
      }
      continue;
    }

    const rawSeriesTitle = item.SeriesName || item.Name || 'Unknown Series';
    const seriesTitle = cleanSeriesTitle(rawSeriesTitle) || cleanMediaTitle(rawSeriesTitle) || rawSeriesTitle.trim();
    const seriesKey = getSeriesGroupKey(rawSeriesTitle) || seriesTitle.toLowerCase();

    const seasonNum = Number.isFinite(item.SeasonNumber) ? item.SeasonNumber : 1;
    const episodeNum = Number.isFinite(item.EpisodeNumber) ? item.EpisodeNumber : 1;
    const episodeCode =
      item.EpisodeCode ||
      `S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}`;

    const epVersion = buildVersionEntry(item);
    const episodeEntry = {
      Id: item.Id,
      Name: item.EpisodeTitle || item.Name,
      SeasonNumber: seasonNum,
      EpisodeNumber: episodeNum,
      EpisodeCode: episodeCode,
      FileName: item.FileName,
      FileSize: item.FileSize || 0,
      RelativePath: item.RelativePath || '',
      NormalizedPath: item.NormalizedPath || '',
      Overview: sanitizeOverview(item.Overview),
      VideoCodec: item.VideoCodec,
      AudioCodec: item.AudioCodec,
      PlayMethod: item.PlayMethod,
      StreamUrl: item.StreamUrl,
      Versions: [epVersion],
      VersionCount: 1,
      ProgressPercent: item.ProgressPercent || 0,
      Watched: Boolean(item.Watched),
      LastPositionSec: item.LastPositionSec || 0
    };

    if (!seriesMap.has(seriesKey)) {
      seriesMap.set(seriesKey, {
        ...item,
        Id: `series_${btoa(unescape(encodeURIComponent(seriesKey))).replace(/=+$/, '')}`,
        Name: seriesTitle,
        SeriesName: seriesTitle,
        Type: 'Series',
        FolderType: 'shows',
        Episodes: [episodeEntry]
      });
    } else {
      const existing = seriesMap.get(seriesKey);
      existing.Episodes.push(episodeEntry);
      if (!existing.LocalPosterWebDavUrl && item.LocalPosterWebDavUrl) {
        existing.LocalPosterWebDavUrl = item.LocalPosterWebDavUrl;
      }
      if (!existing.FolderUrl && item.FolderUrl) {
        existing.FolderUrl = item.FolderUrl;
      }
      if (item.IsAnime) {
        existing.IsAnime = true;
      }
    }
  }

  const organizedShows = Array.from(seriesMap.values()).map((show) => {
    // Merge multiple versions of the same (SeasonNumber, EpisodeNumber)
    const epByNumKey = new Map();
    for (const ep of show.Episodes || []) {
      const epKey = `${ep.SeasonNumber}|${ep.EpisodeNumber}`;
      const incomingVersions =
        Array.isArray(ep.Versions) && ep.Versions.length > 0 ? ep.Versions : [buildVersionEntry(ep)];
      if (!epByNumKey.has(epKey)) {
        epByNumKey.set(epKey, {
          ...ep,
          Versions: incomingVersions,
          VersionCount: incomingVersions.length
        });
      } else {
        const existingEp = epByNumKey.get(epKey);
        const seenV = new Set(existingEp.Versions.map((v) => v.normalizedPath || v.streamUrl));
        for (const v of incomingVersions) {
          const vKey = v.normalizedPath || v.streamUrl;
          if (!seenV.has(vKey)) {
            existingEp.Versions.push(v);
            seenV.add(vKey);
          }
        }
        existingEp.Versions = sortVersionsBestFirst(existingEp.Versions);
        existingEp.VersionCount = existingEp.Versions.length;
        const primary = existingEp.Versions[0];
        if (primary) {
          existingEp.StreamUrl = primary.streamUrl;
          existingEp.RelativePath = primary.relativePath;
          existingEp.VideoCodec = primary.videoCodec;
          existingEp.FileName = primary.fileName;
        }
        existingEp.Watched = existingEp.Watched || ep.Watched;
        existingEp.ProgressPercent = Math.max(existingEp.ProgressPercent || 0, ep.ProgressPercent || 0);
      }
    }

    const sorted = Array.from(epByNumKey.values()).sort((a, b) => {
      if (a.SeasonNumber !== b.SeasonNumber) {
        // Put Season 0 (Specials) after regular seasons
        if (a.SeasonNumber === 0) return 1;
        if (b.SeasonNumber === 0) return -1;
        return a.SeasonNumber - b.SeasonNumber;
      }
      if (a.EpisodeNumber !== b.EpisodeNumber) return a.EpisodeNumber - b.EpisodeNumber;
      return naturalCompare(a.FileName || a.Name, b.FileName || b.Name);
    });

    // Build Season -> Episode List hierarchy
    const seasonsMap = new Map();
    for (const ep of sorted) {
      const sNum = ep.SeasonNumber;
      if (!seasonsMap.has(sNum)) {
        seasonsMap.set(sNum, {
          seasonNumber: sNum,
          label: sNum === 0 ? 'Specials' : `Season ${sNum}`,
          episodes: []
        });
      }
      seasonsMap.get(sNum).episodes.push(ep);
    }

    const seasons = Array.from(seasonsMap.values()).sort((a, b) => {
      if (a.seasonNumber === 0) return 1;
      if (b.seasonNumber === 0) return -1;
      return a.seasonNumber - b.seasonNumber;
    });

    const activeEp =
      sorted.find((ep) => ep.ProgressPercent > 0 && ep.ProgressPercent < 95) ||
      sorted.find((ep) => !ep.Watched) ||
      sorted[0];

    const watchedCount = sorted.filter((ep) => ep.Watched).length;
    const avgProgress =
      sorted.length > 0
        ? Math.round(sorted.reduce((sum, ep) => sum + (ep.ProgressPercent || 0), 0) / sorted.length)
        : 0;

    return {
      ...show,
      Episodes: sorted,
      Seasons: seasons,
      SeasonsCount: seasons.length,
      EpisodeCount: sorted.length,
      ChildCount: sorted.length,
      StreamUrl: activeEp?.StreamUrl || show.StreamUrl,
      ActiveEpisode: activeEp || null,
      Watched: sorted.length > 0 && watchedCount === sorted.length,
      ProgressPercent: activeEp?.ProgressPercent || avgProgress
    };
  });

  const combined = [...Array.from(movieMap.values()), ...organizedShows];
  return combined.map((item, idx) => ({
    ...item,
    Featured: idx === 0
  }));
};

// ============================================================================
// LOCAL NAS ARTWORK FETCHER (poster.jpg / folder.jpg with Basic Auth -> blob:)
// ============================================================================
const base64ToBlob = (base64, contentType = 'image/jpeg') => {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  return new Blob([new Uint8Array(byteNumbers)], { type: contentType });
};

export const fetchLocalNasArtwork = async (item, nasConfig) => {
  if (!nasConfig || nasConfig.mode !== 'webdav') return '';
  const authHeader = buildBasicAuthHeader(nasConfig.username, nasConfig.password);
  const candidates = [];

  if (item.LocalPosterWebDavUrl) {
    candidates.push(item.LocalPosterWebDavUrl);
  } else if (item.FolderUrl) {
    const cleanDir = item.FolderUrl.endsWith('/') ? item.FolderUrl : `${item.FolderUrl}/`;
    candidates.push(`${cleanDir}poster.jpg`, `${cleanDir}folder.jpg`);
  }

  if (candidates.length === 0) return '';

  // Check IndexedDB blob cache first
  for (const url of candidates) {
    const cachedBlobUrl = await getArtworkBlobUrlFromDb(url);
    if (cachedBlobUrl) return cachedBlobUrl;
  }

  for (const url of candidates) {
    // 1. Try fetch() with Authorization: Basic header -> Blob -> ObjectURL
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, {
        headers: authHeader ? { Authorization: authHeader } : {},
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const blob = await res.blob();
        if (blob && blob.size > 0) {
          return await saveArtworkBlobToDb(url, blob);
        }
      }
    } catch {
      // Fallback to native WebDAV binary fetch if WebView CORS blocks fetch()
    }

    // 2. Native Android fallback via NativeWebDav.getBase64
    if (Capacitor.isNativePlatform() && Capacitor.Plugins?.NativeWebDav?.getBase64) {
      try {
        const res = await Capacitor.Plugins.NativeWebDav.getBase64({
          url,
          headers: authHeader ? { Authorization: authHeader } : {},
          timeoutMs: 6000
        });
        if (res?.status >= 200 && res?.status < 300 && res?.base64) {
          const contentType = res.headers?.['content-type'] || 'image/jpeg';
          const blob = base64ToBlob(res.base64, contentType);
          return await saveArtworkBlobToDb(url, blob);
        }
      } catch {
        // Ignore and try next candidate
      }
    }
  }

  return '';
};

// ============================================================================
// EXTERNAL METADATA PROVIDERS (TMDB /search/multi, TVMaze, Jikan v4, iTunes)
// ============================================================================
const fetchTmdbMultiMetadata = async (title, year, type, tmdbToken, seasonNumbers = []) => {
  if (!tmdbToken) return null;
  const trimmed = tmdbToken.trim();
  if (!trimmed) return null;

  const isBearer = trimmed.length > 40 || trimmed.startsWith('eyJ');
  const url = isBearer
    ? `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(title)}&include_adult=false`
    : `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(trimmed)}&query=${encodeURIComponent(title)}&include_adult=false`;

  const headers = isBearer ? { Authorization: `Bearer ${trimmed}`, accept: 'application/json' } : {};
  const data = await fetchJsonWithTimeout(url, { headers });
  const results = (data?.results || []).filter(
    (r) => r.media_type === 'movie' || r.media_type === 'tv'
  );
  if (results.length === 0) return null;

  const desiredMediaType = type === 'Series' ? 'tv' : 'movie';
  const match =
    results.find(
      (r) =>
        r.media_type === desiredMediaType &&
        year &&
        String(r.release_date || r.first_air_date || '').startsWith(String(year))
    ) ||
    results.find((r) => r.media_type === desiredMediaType) ||
    results[0];

  let genres = [];
  const episodesByCode = {};
  const episodesByNumber = {};

  if (match.media_type === 'tv' && match.id) {
    const authParam = isBearer ? '' : `?api_key=${encodeURIComponent(trimmed)}`;
    const showDetail = await fetchJsonWithTimeout(
      `https://api.themoviedb.org/3/tv/${match.id}${authParam}`,
      { headers }
    );
    if (Array.isArray(showDetail?.genres) && showDetail.genres.length > 0) {
      genres = showDetail.genres.map((g) => g.name).slice(0, 3);
    }
    const availableSeasonNums = Array.isArray(showDetail?.seasons)
      ? showDetail.seasons.map((s) => s.season_number).filter((n) => Number.isFinite(n))
      : [];
    const targetSeasons =
      seasonNumbers.length > 0
        ? seasonNumbers.filter((n) => availableSeasonNums.length === 0 || availableSeasonNums.includes(n))
        : availableSeasonNums.filter((n) => n > 0).slice(0, 10);

    await Promise.all(
      targetSeasons.slice(0, 12).map(async (sNum) => {
        const sData = await fetchJsonWithTimeout(
          `https://api.themoviedb.org/3/tv/${match.id}/season/${sNum}${authParam}`,
          { headers }
        );
        for (const ep of sData?.episodes || []) {
          const code = `S${String(sNum).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
          const entry = {
            name: ep.name || code,
            overview: ep.overview || '',
            image: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : '',
            airDate: ep.air_date || ''
          };
          episodesByCode[code] = entry;
          if (ep.episode_number && !episodesByNumber[ep.episode_number]) {
            episodesByNumber[ep.episode_number] = entry;
          }
        }
      })
    );
  }

  return {
    name: match.title || match.name || title,
    year: Number((match.release_date || match.first_air_date || '').slice(0, 4)) || year || '',
    overview: match.overview || '',
    rating: match.vote_average ? Number(match.vote_average.toFixed(1)) : 0,
    posterUrl: match.poster_path ? `https://image.tmdb.org/t/p/w500${match.poster_path}` : '',
    backdropUrl: match.backdrop_path ? `https://image.tmdb.org/t/p/w1280${match.backdrop_path}` : '',
    genres,
    episodesByCode,
    episodesByNumber
  };
};

const fetchTvMazeMetadata = async (seriesName) => {
  const data = await fetchJsonWithTimeout(
    `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(seriesName)}&embed=episodes`
  );
  if (!data || !data.name) return null;

  const episodesByCode = {};
  const episodesByNumber = {};
  for (const ep of data._embedded?.episodes || []) {
    const code = `S${String(ep.season).padStart(2, '0')}E${String(ep.number).padStart(2, '0')}`;
    const entry = {
      name: ep.name || code,
      overview: stripHtml(ep.summary || ''),
      image: ep.image?.medium || ep.image?.original || '',
      airDate: ep.airdate || ''
    };
    episodesByCode[code] = entry;
    if (ep.number && !episodesByNumber[ep.number]) {
      episodesByNumber[ep.number] = entry;
    }
  }

  return {
    name: data.name,
    year: data.premiered ? Number(data.premiered.slice(0, 4)) : '',
    overview: stripHtml(data.summary || ''),
    rating: data.rating?.average ? Number(data.rating.average.toFixed(1)) : 0,
    genres: Array.isArray(data.genres) && data.genres.length > 0 ? data.genres : ['TV Series'],
    posterUrl: data.image?.original || data.image?.medium || '',
    backdropUrl: data.image?.original || data.image?.medium || '',
    episodesByCode,
    episodesByNumber
  };
};

const fetchKitsuAnimeMetadata = async (animeName) => {
  const headers = { Accept: 'application/vnd.api+json' };
  const searchData = await fetchJsonWithTimeout(
    `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(animeName)}&page[limit]=1`,
    { headers }
  );
  const match = searchData?.data?.[0];
  if (!match) return null;

  const attrs = match.attributes || {};
  const episodesByNumber = {};
  const episodesByCode = {};

  // Fetch up to 3 pages (60 episodes) from Kitsu for thumbnails & synopses
  let nextUrl = `https://kitsu.io/api/edge/anime/${match.id}/episodes?page[limit]=20&sort=number`;
  for (let page = 0; page < 3 && nextUrl; page++) {
    const epData = await fetchJsonWithTimeout(nextUrl, { headers });
    for (const ep of epData?.data || []) {
      const ea = ep.attributes || {};
      const num = Number(ea.number);
      if (!num) continue;
      const entry = {
        name: ea.canonicalTitle || ea.titles?.en_us || ea.titles?.en || `Episode ${num}`,
        overview: ea.synopsis || ea.description || '',
        image: ea.thumbnail?.original || ea.thumbnail?.medium || ea.thumbnail?.small || '',
        airDate: ea.airdate || ''
      };
      episodesByNumber[num] = entry;
      const code = `S01E${String(num).padStart(2, '0')}`;
      episodesByCode[code] = entry;
    }
    nextUrl = epData?.links?.next || null;
  }

  return {
    name: attrs.canonicalTitle || attrs.titles?.en || attrs.titles?.en_jp || animeName,
    year: attrs.startDate ? Number(attrs.startDate.slice(0, 4)) : '',
    overview: attrs.synopsis || attrs.description || '',
    rating: attrs.averageRating ? Number((Number(attrs.averageRating) / 10).toFixed(1)) : 0,
    genres: ['Anime'],
    posterUrl: attrs.posterImage?.large || attrs.posterImage?.medium || '',
    backdropUrl: attrs.coverImage?.large || attrs.coverImage?.original || attrs.posterImage?.large || '',
    episodesByCode,
    episodesByNumber
  };
};

const fetchJikanAnimeMetadata = async (animeName) => {
  const data = await scheduleJikanRequest(
    `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(animeName)}&limit=1`
  );
  const match = data?.data?.[0];
  if (!match) {
    return await fetchKitsuAnimeMetadata(animeName);
  }

  const poster =
    match.images?.jpg?.large_image_url ||
    match.images?.jpg?.image_url ||
    match.images?.webp?.large_image_url ||
    '';
  const genres = Array.isArray(match.genres) && match.genres.length > 0
    ? match.genres.map((g) => g.name).slice(0, 3)
    : ['Anime'];

  const episodesByNumber = {};
  const episodesByCode = {};

  // Fetch Jikan episode list (page 1)
  if (match.mal_id) {
    const epData = await scheduleJikanRequest(
      `https://api.jikan.moe/v4/anime/${match.mal_id}/episodes?page=1`
    );
    for (const ep of epData?.data || []) {
      const num = Number(ep.mal_id);
      if (!num) continue;
      const airDate = ep.aired ? String(ep.aired).slice(0, 10) : '';
      const entry = {
        name: ep.title || ep.title_romanji || `Episode ${num}`,
        overview: ep.synopsis || '',
        image: '',
        airDate
      };
      episodesByNumber[num] = entry;
      episodesByCode[`S01E${String(num).padStart(2, '0')}`] = entry;
    }
  }

  // Enrich with Kitsu episode thumbnails & synopses (Jikan /episodes omits thumbnails/synopses)
  const kitsu = await fetchKitsuAnimeMetadata(match.title_english || match.title || animeName);
  if (kitsu?.episodesByNumber) {
    for (const [numKey, kEp] of Object.entries(kitsu.episodesByNumber)) {
      const existing = episodesByNumber[numKey];
      const merged = {
        name: existing?.name || kEp.name,
        overview: existing?.overview || kEp.overview,
        image: kEp.image || existing?.image || '',
        airDate: existing?.airDate || kEp.airDate || ''
      };
      episodesByNumber[numKey] = merged;
      episodesByCode[`S01E${String(numKey).padStart(2, '0')}`] = merged;
    }
  }

  return {
    name: match.title_english || match.title || animeName,
    year: match.aired?.prop?.from?.year || match.year || '',
    overview: match.synopsis || kitsu?.overview || '',
    rating: match.score ? Number(match.score.toFixed(1)) : (kitsu?.rating || 0),
    genres,
    posterUrl: poster || kitsu?.posterUrl || '',
    backdropUrl: match.trailer?.images?.maximum_image_url || kitsu?.backdropUrl || poster,
    episodesByCode,
    episodesByNumber
  };
};

const fetchItunesMovieMetadata = async (title, year) => {
  const data = await fetchJsonWithTimeout(
    `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=movie&entity=movie&limit=5`
  );
  const results = data?.results || [];
  if (results.length === 0) return null;

  const best =
    (year && results.find((r) => String(r.releaseDate || '').startsWith(String(year)))) ||
    results[0];

  const hiResPoster = best.artworkUrl100
    ? best.artworkUrl100.replace('100x100bb', '600x900bb')
    : '';
  const hiResBackdrop = best.artworkUrl100
    ? best.artworkUrl100.replace('100x100bb', '1200x1200bb')
    : '';

  return {
    name: best.trackName || title,
    year: best.releaseDate ? Number(best.releaseDate.slice(0, 4)) : year || '',
    overview: best.longDescription || best.shortDescription || '',
    rating: 0,
    officialRating: best.contentAdvisoryRating || '',
    genres: best.primaryGenreName ? [best.primaryGenreName] : ['Movie'],
    posterUrl: hiResPoster,
    backdropUrl: hiResBackdrop,
    episodesByCode: {}
  };
};

export const fetchMetadataForItem = async (item, { tmdbToken = '', nasConfig = null } = {}) => {
  const manualMeta = await getManualMatchFromDb(item.Id);
  if (manualMeta) {
    return manualMeta;
  }

  const effectiveTmdbToken = (tmdbToken || DEFAULT_TMDB_KEY).trim();
  const cleanTitle =
    (item.Type === 'Series'
      ? cleanSeriesTitle(item.SeriesName || item.Name)
      : cleanMediaTitle(item.Name)) || item.Name;
  const cacheKey = `${item.Type}:${cleanTitle.toLowerCase()}:${item.ProductionYear || ''}`;
  const seasonNumbers = Array.isArray(item.Seasons)
    ? item.Seasons.map((s) => s.seasonNumber).filter((n) => Number.isFinite(n))
    : [];

  // 1. Local NAS Artwork first (poster.jpg / folder.jpg -> blob: URL)
  const localPosterUrl = await fetchLocalNasArtwork(item, nasConfig);

  // 2. Check IndexedDB metadata cache (skip if cached entry has no posterUrl or series lacks episodes)
  let meta = await getMetadataFromDb(cacheKey);
  if (meta && !meta.posterUrl) {
    meta = null;
  }
  if (
    meta &&
    item.Type === 'Series' &&
    (!meta.episodesByCode || Object.keys(meta.episodesByCode).length === 0)
  ) {
    meta = null;
  }
  if (!meta) {
    // 3. TMDB /search/multi if token is provided
    if (effectiveTmdbToken) {
      meta = await fetchTmdbMultiMetadata(
        cleanTitle,
        item.ProductionYear,
        item.Type,
        effectiveTmdbToken,
        seasonNumbers
      );
    }

    // 4. Free no-key endpoints: TVMaze + Jikan v4 (for TV/Anime) or iTunes (for Movies)
    if (!meta) {
      if (item.Type === 'Series') {
        if (item.IsAnime) {
          meta = (await fetchJikanAnimeMetadata(cleanTitle)) || (await fetchTvMazeMetadata(cleanTitle));
        } else {
          meta = (await fetchTvMazeMetadata(cleanTitle)) || (await fetchJikanAnimeMetadata(cleanTitle));
        }
      } else {
        meta = await fetchItunesMovieMetadata(cleanTitle, item.ProductionYear);
      }
    }

    // Never permanently cache failed (empty posterUrl) lookups so missing covers retry automatically
    if (meta && meta.posterUrl) {
      await saveMetadataToDb(cacheKey, meta);
    }
  }

  if (!meta && !localPosterUrl) return null;

  return {
    ...(meta || {}),
    posterUrl: localPosterUrl || meta?.posterUrl || '',
    backdropUrl: meta?.backdropUrl || localPosterUrl || meta?.posterUrl || ''
  };
};

export const applyMetadataToItem = (cur, meta) => {
  if (!meta) return cur;
  const resolveEpMeta = (ep) =>
    meta.episodesByCode?.[ep.EpisodeCode] || meta.episodesByNumber?.[ep.EpisodeNumber] || null;

  const mapEpisode = (ep) => {
    const epMeta = resolveEpMeta(ep);
    const cleanedOverview = sanitizeOverview(ep.Overview);
    if (!epMeta) {
      return cleanedOverview !== ep.Overview ? { ...ep, Overview: cleanedOverview } : ep;
    }
    return {
      ...ep,
      Name: epMeta.name || ep.Name,
      Overview: epMeta.overview || cleanedOverview,
      ThumbnailUrl: epMeta.image || ep.ThumbnailUrl || '',
      AirDate: epMeta.airDate || ep.AirDate || ''
    };
  };

  const enrichedEpisodes = Array.isArray(cur.Episodes)
    ? cur.Episodes.map(mapEpisode)
    : cur.Episodes;

  const enrichedSeasons = Array.isArray(cur.Seasons)
    ? cur.Seasons.map((season) => ({
        ...season,
        episodes: season.episodes.map(mapEpisode)
      }))
    : cur.Seasons;

  return {
    ...cur,
    Name: meta.name || cur.Name,
    ProductionYear: meta.year || cur.ProductionYear,
    Overview: meta.overview || cur.Overview,
    CommunityRating: meta.rating || cur.CommunityRating,
    OfficialRating: meta.officialRating || cur.OfficialRating,
    Genres: meta.genres?.length ? meta.genres : cur.Genres,
    PosterUrl: meta.posterUrl || cur.PosterUrl,
    BackdropUrl: meta.backdropUrl || meta.posterUrl || cur.BackdropUrl,
    Episodes: enrichedEpisodes,
    Seasons: enrichedSeasons,
    manualMatch: Boolean(meta.manualMatch || cur.manualMatch),
    _metaResolved: true
  };
};

// ============================================================================
// LAZY VIEWPORT-DRIVEN METADATA QUEUE (Throttled concurrency = 2)
// ============================================================================
const pendingQueue = [];
const inFlightIds = new Set();
const resolvedIds = new Set();
let activeWorkers = 0;
const MAX_CONCURRENT_META = 2;

const drainMetadataQueue = () => {
  while (activeWorkers < MAX_CONCURRENT_META && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    activeWorkers++;
    fetchMetadataForItem(task.item, {
      tmdbToken: task.tmdbToken,
      nasConfig: task.nasConfig
    })
      .then((meta) => {
        resolvedIds.add(task.item.Id);
        if (meta && task.onResolved) {
          task.onResolved(task.item.Id, meta);
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightIds.delete(task.item.Id);
        activeWorkers--;
        drainMetadataQueue();
      });
  }
};

export const enqueueLazyMetadata = (item, { tmdbToken = '', nasConfig = null, onResolved }) => {
  if (!item || !item.Id) return;
  if (item.manualMatch) return;
  if (inFlightIds.has(item.Id) || resolvedIds.has(item.Id)) return;
  // Skip if already has a non-SVG, non-empty poster AND isn't a blob needing re-hydration
  const hasRealPoster =
    item.PosterUrl &&
    !item.PosterUrl.startsWith('data:image/svg+xml') &&
    !item.PosterUrl.startsWith('blob:');
  if (hasRealPoster && item._metaResolved) return;

  inFlightIds.add(item.Id);
  pendingQueue.push({ item, tmdbToken, nasConfig, onResolved });
  drainMetadataQueue();
};

export const resetMetadataQueueState = () => {
  resolvedIds.clear();
};

// ============================================================================
// MANUAL "FIX MATCH / IDENTIFY" MULTI-RESULT SEARCH & EPISODE RESOLVER
// ============================================================================
const buildTmdbAuth = (tmdbToken) => {
  const trimmed = (tmdbToken || DEFAULT_TMDB_KEY).trim();
  const isBearer = trimmed.length > 40 || trimmed.startsWith('eyJ');
  return { trimmed, isBearer };
};

const searchTmdbCandidates = async (query, year, tmdbToken) => {
  const { trimmed, isBearer } = buildTmdbAuth(tmdbToken);
  if (!trimmed) return [];
  const url = isBearer
    ? `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(query)}&include_adult=false`
    : `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(trimmed)}&query=${encodeURIComponent(query)}&include_adult=false`;
  const headers = isBearer ? { Authorization: `Bearer ${trimmed}`, accept: 'application/json' } : {};
  const data = await fetchJsonWithTimeout(url, { headers });
  const results = (data?.results || []).filter(
    (r) => r.media_type === 'movie' || r.media_type === 'tv'
  );

  const mapped = results.map((r) => ({
    id: `tmdb:${r.media_type}:${r.id}`,
    source: 'tmdb',
    sourceLabel: 'TMDB',
    mediaType: r.media_type === 'tv' ? 'TV' : 'Movie',
    tmdbType: r.media_type,
    tmdbId: r.id,
    name: r.title || r.name || query,
    year: Number((r.release_date || r.first_air_date || '').slice(0, 4)) || '',
    overview: r.overview || '',
    rating: r.vote_average ? Number(r.vote_average.toFixed(1)) : 0,
    posterUrl: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : '',
    backdropUrl: r.backdrop_path ? `https://image.tmdb.org/t/p/w1280${r.backdrop_path}` : ''
  }));

  if (year) {
    const targetYear = String(year).trim();
    mapped.sort((a, b) => (String(b.year) === targetYear ? 1 : 0) - (String(a.year) === targetYear ? 1 : 0));
  }
  return mapped.slice(0, 10);
};

const searchTvMazeCandidates = async (query, year) => {
  const data = await fetchJsonWithTimeout(
    `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`
  );
  if (!Array.isArray(data)) return [];
  const mapped = data.map((entry) => {
    const s = entry.show || {};
    return {
      id: `tvmaze:${s.id}`,
      source: 'tvmaze',
      sourceLabel: 'TVMaze',
      mediaType: 'TV',
      tvMazeId: s.id,
      name: s.name || query,
      year: s.premiered ? Number(s.premiered.slice(0, 4)) : '',
      overview: stripHtml(s.summary || ''),
      rating: s.rating?.average ? Number(s.rating.average.toFixed(1)) : 0,
      genres: Array.isArray(s.genres) && s.genres.length > 0 ? s.genres : ['TV Series'],
      posterUrl: s.image?.medium || s.image?.original || '',
      backdropUrl: s.image?.original || s.image?.medium || ''
    };
  });
  if (year) {
    const targetYear = String(year).trim();
    mapped.sort((a, b) => (String(b.year) === targetYear ? 1 : 0) - (String(a.year) === targetYear ? 1 : 0));
  }
  return mapped.slice(0, 10);
};

const searchJikanCandidates = async (query, year) => {
  const data = await scheduleJikanRequest(
    `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=10`
  );
  const list = data?.data || [];
  const mapped = list.map((m) => {
    const poster =
      m.images?.jpg?.large_image_url ||
      m.images?.jpg?.image_url ||
      m.images?.webp?.large_image_url ||
      '';
    return {
      id: `jikan:${m.mal_id}`,
      source: 'jikan',
      sourceLabel: 'Jikan',
      mediaType: 'Anime',
      malId: m.mal_id,
      name: m.title_english || m.title || query,
      year: m.aired?.prop?.from?.year || m.year || '',
      overview: m.synopsis || '',
      rating: m.score ? Number(m.score.toFixed(1)) : 0,
      genres: Array.isArray(m.genres) && m.genres.length > 0
        ? m.genres.map((g) => g.name).slice(0, 3)
        : ['Anime'],
      posterUrl: poster,
      backdropUrl: m.trailer?.images?.maximum_image_url || poster
    };
  });
  if (year) {
    const targetYear = String(year).trim();
    mapped.sort((a, b) => (String(b.year) === targetYear ? 1 : 0) - (String(a.year) === targetYear ? 1 : 0));
  }
  return mapped.slice(0, 10);
};

export const searchMetadataCandidates = async (
  query,
  year = '',
  source = 'auto',
  tmdbToken = DEFAULT_TMDB_KEY
) => {
  const cleanQuery = cleanMediaTitle(query) || (query || '').trim();
  if (!cleanQuery) return [];

  if (source === 'tmdb') {
    return await searchTmdbCandidates(cleanQuery, year, tmdbToken);
  }
  if (source === 'tvmaze') {
    return await searchTvMazeCandidates(cleanQuery, year);
  }
  if (source === 'jikan') {
    return await searchJikanCandidates(cleanQuery, year);
  }

  // Auto: query TMDB, TVMaze, and Jikan in parallel and combine top 10
  const [tmdbRes, tvMazeRes, jikanRes] = await Promise.all([
    searchTmdbCandidates(cleanQuery, year, tmdbToken),
    searchTvMazeCandidates(cleanQuery, year),
    searchJikanCandidates(cleanQuery, year)
  ]);

  const combined = [];
  const maxLen = Math.max(tmdbRes.length, tvMazeRes.length, jikanRes.length);
  for (let i = 0; i < maxLen && combined.length < 10; i++) {
    if (tmdbRes[i] && combined.length < 10) combined.push(tmdbRes[i]);
    if (tvMazeRes[i] && combined.length < 10) combined.push(tvMazeRes[i]);
    if (jikanRes[i] && combined.length < 10) combined.push(jikanRes[i]);
  }
  return combined.slice(0, 10);
};

export const resolveCandidateWithEpisodes = async (
  candidate,
  item,
  tmdbToken = DEFAULT_TMDB_KEY
) => {
  if (!candidate || !item) return null;

  const episodesByCode = {};
  const episodesByNumber = {};
  let genres = candidate.genres || [];

  if (candidate.source === 'jikan' && candidate.malId) {
    const epData = await scheduleJikanRequest(
      `https://api.jikan.moe/v4/anime/${candidate.malId}/episodes?page=1`
    );
    for (const ep of epData?.data || []) {
      const num = Number(ep.mal_id);
      if (!num) continue;
      const entry = {
        name: ep.title || ep.title_romanji || `Episode ${num}`,
        overview: ep.synopsis || '',
        image: '',
        airDate: ep.aired ? String(ep.aired).slice(0, 10) : ''
      };
      episodesByNumber[num] = entry;
      episodesByCode[`S01E${String(num).padStart(2, '0')}`] = entry;
    }

    // Enrich with Kitsu episode thumbnails & synopses
    const kitsu = await fetchKitsuAnimeMetadata(candidate.name);
    if (kitsu?.episodesByNumber) {
      for (const [numKey, kEp] of Object.entries(kitsu.episodesByNumber)) {
        const existing = episodesByNumber[numKey];
        const merged = {
          name: existing?.name || kEp.name,
          overview: existing?.overview || kEp.overview,
          image: kEp.image || existing?.image || '',
          airDate: existing?.airDate || kEp.airDate || ''
        };
        episodesByNumber[numKey] = merged;
        episodesByCode[`S01E${String(numKey).padStart(2, '0')}`] = merged;
      }
    }
  } else if (candidate.source === 'tvmaze' && candidate.tvMazeId) {
    const eps = await fetchJsonWithTimeout(
      `https://api.tvmaze.com/shows/${candidate.tvMazeId}/episodes`
    );
    if (Array.isArray(eps)) {
      for (const ep of eps) {
        const code = `S${String(ep.season).padStart(2, '0')}E${String(ep.number).padStart(2, '0')}`;
        const entry = {
          name: ep.name || code,
          overview: stripHtml(ep.summary || ''),
          image: ep.image?.medium || ep.image?.original || '',
          airDate: ep.airdate || ''
        };
        episodesByCode[code] = entry;
        if (ep.number && !episodesByNumber[ep.number]) {
          episodesByNumber[ep.number] = entry;
        }
      }
    }
  } else if (candidate.source === 'tmdb' && candidate.tmdbId) {
    const { trimmed, isBearer } = buildTmdbAuth(tmdbToken);
    const headers = isBearer ? { Authorization: `Bearer ${trimmed}`, accept: 'application/json' } : {};
    const authParam = isBearer ? '' : `?api_key=${encodeURIComponent(trimmed)}`;

    if (candidate.tmdbType === 'tv') {
      const showDetail = await fetchJsonWithTimeout(
        `https://api.themoviedb.org/3/tv/${candidate.tmdbId}${authParam}`,
        { headers }
      );
      if (Array.isArray(showDetail?.genres) && showDetail.genres.length > 0) {
        genres = showDetail.genres.map((g) => g.name).slice(0, 3);
      }
      const seasonNums = Array.isArray(item.Seasons) && item.Seasons.length > 0
        ? item.Seasons.map((s) => s.seasonNumber).slice(0, 15)
        : [1];

      await Promise.all(
        seasonNums.map(async (sNum) => {
          const sData = await fetchJsonWithTimeout(
            `https://api.themoviedb.org/3/tv/${candidate.tmdbId}/season/${sNum}${authParam}`,
            { headers }
          );
          for (const ep of sData?.episodes || []) {
            const code = `S${String(sNum).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
            const entry = {
              name: ep.name || code,
              overview: ep.overview || '',
              image: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : '',
              airDate: ep.air_date || ''
            };
            episodesByCode[code] = entry;
            if (ep.episode_number && !episodesByNumber[ep.episode_number]) {
              episodesByNumber[ep.episode_number] = entry;
            }
          }
        })
      );
    } else {
      const movieDetail = await fetchJsonWithTimeout(
        `https://api.themoviedb.org/3/movie/${candidate.tmdbId}${authParam}`,
        { headers }
      );
      if (Array.isArray(movieDetail?.genres) && movieDetail.genres.length > 0) {
        genres = movieDetail.genres.map((g) => g.name).slice(0, 3);
      }
    }
  }

  const resolvedMeta = {
    name: candidate.name,
    year: candidate.year || item.ProductionYear || '',
    overview: candidate.overview || '',
    rating: candidate.rating || 0,
    genres: genres.length > 0 ? genres : item.Genres,
    posterUrl: candidate.posterUrl || item.PosterUrl,
    backdropUrl: candidate.backdropUrl || candidate.posterUrl || item.BackdropUrl,
    episodesByCode,
    episodesByNumber,
    manualMatch: true
  };

  await saveManualMatchToDb(item.Id, resolvedMeta);
  return resolvedMeta;
};
