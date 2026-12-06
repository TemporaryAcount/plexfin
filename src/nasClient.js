import { Capacitor } from '@capacitor/core';

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.webm',
  '.mov',
  '.m4v',
  '.avi',
  '.ts',
  '.m2ts'
]);

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8" ?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:displayname />
    <D:getcontentlength />
    <D:getlastmodified />
    <D:resourcetype />
  </D:prop>
</D:propfind>`;

export const normalizeServerUrl = (rawUrl) => {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^(https?|smb):\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('\\\\')) {
    return `smb://${trimmed.slice(2).replace(/\\/g, '/')}`;
  }
  return `http://${trimmed}`;
};

export const parseSmbTarget = (rawUrl, moviesFolder = '', showsFolder = '') => {
  let cleaned = (rawUrl || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  cleaned = cleaned.replace(/^(smb|https?):\/\//i, '');
  const [hostPort, ...pathParts] = cleaned.split('/').filter(Boolean);
  const [host, portStr] = (hostPort || '').split(':');
  const port = portStr ? Number(portStr) || 445 : 445;
  const baseShare = pathParts[0] || '';
  const baseSubPath = pathParts.slice(1).join('/');

  const resolveShareAndPath = (folder) => {
    const segs = (folder || '').trim().replace(/\\/g, '/').split('/').filter(Boolean);
    if (baseShare) {
      return {
        share: baseShare,
        path: [baseSubPath, ...segs].filter(Boolean).join('/')
      };
    }
    return {
      share: segs[0] || '',
      path: segs.slice(1).join('/')
    };
  };

  return {
    host: host || '',
    port,
    baseShare,
    moviesTarget: resolveShareAndPath(moviesFolder),
    showsTarget: resolveShareAndPath(showsFolder)
  };
};

export const getEmbyAuthHeader = (token = '', appVersion = '1.0.0') => {
  const base = `MediaBrowser Client="Plexfin Android", Device="Android Phone", DeviceId="plexfin-mobile-001", Version="${appVersion}"`;
  return token ? `${base}, Token="${token}"` : base;
};

export const buildBasicAuthHeader = (username = '', password = '') => {
  if (!username && !password) return '';
  const raw = `${username}:${password}`;
  const encoded = btoa(unescape(encodeURIComponent(raw)));
  return `Basic ${encoded}`;
};

const ACTIVE_BASE_CACHE_TTL_MS = 30000;
let cachedWebDavResolution = { key: '', value: null, expiresAt: 0 };
let cachedJellyfinResolution = { key: '', value: null, expiresAt: 0 };

export const clearEndpointResolutionCache = () => {
  cachedWebDavResolution = { key: '', value: null, expiresAt: 0 };
  cachedJellyfinResolution = { key: '', value: null, expiresAt: 0 };
};

export const resolveActiveBaseUrlWithInfo = async (cfg, networkType = '') => {
  const localBase = normalizeServerUrl(cfg?.url);
  const remoteBase = normalizeServerUrl(cfg?.remoteUrl);
  const isCellular = networkType === 'cellular';
  if (isCellular) {
    if (remoteBase) return { baseUrl: remoteBase, isRemote: true };
    return { baseUrl: localBase, isRemote: true };
  }
  if (!remoteBase || remoteBase === localBase) return { baseUrl: localBase, isRemote: false };
  if (!localBase) return { baseUrl: remoteBase, isRemote: true };

  const cacheKey = `${localBase}|${remoteBase}|${networkType}`;
  if (
    cachedWebDavResolution.key === cacheKey &&
    cachedWebDavResolution.value &&
    Date.now() < cachedWebDavResolution.expiresAt
  ) {
    return cachedWebDavResolution.value;
  }

  const authHeader = buildBasicAuthHeader(cfg?.username, cfg?.password);
  const headers = authHeader ? { Authorization: authHeader } : {};

  // Probe Local LAN (1s AbortController timeout) and Remote/Meshnet in parallel
  const probeLocal = async () => {
    const res = await webdavRequest(`${localBase}/`, {
      method: 'HEAD',
      headers,
      timeoutMs: 1000
    });
    return res && res.status > 0 ? localBase : '';
  };
  const probeRemote = async () => {
    const res = await webdavRequest(`${remoteBase}/`, {
      method: 'HEAD',
      headers,
      timeoutMs: 2500
    });
    return res && res.status > 0 ? remoteBase : '';
  };

  const localPromise = probeLocal().catch(() => '');
  const remotePromise = probeRemote().catch(() => '');

  const localResult = await localPromise;
  const resolved = localResult
    ? { baseUrl: localResult, isRemote: false }
    : { baseUrl: (await remotePromise) || remoteBase, isRemote: true };

  cachedWebDavResolution = {
    key: cacheKey,
    value: resolved,
    expiresAt: Date.now() + ACTIVE_BASE_CACHE_TTL_MS
  };
  return resolved;
};

export const resolveActiveBaseUrl = async (cfg) => {
  const { baseUrl } = await resolveActiveBaseUrlWithInfo(cfg);
  return baseUrl;
};

export const buildResolvedStreamUrl = (itemOrEp, activeBaseUrl) => {
  const fallback = itemOrEp?.StreamUrl || '';
  if (!activeBaseUrl) return fallback;
  const cleanBase = activeBaseUrl.replace(/\/+$/, '');
  let relPath = itemOrEp?.RelativePath || '';
  if (!relPath && fallback) {
    try {
      relPath = new URL(fallback).pathname;
    } catch {
      return fallback;
    }
  }
  if (!relPath) return fallback;
  return `${cleanBase}${relPath.startsWith('/') ? '' : '/'}${relPath}`;
};

export const buildAuthedStreamUrl = (fileUrl, username = '', password = '') => {
  if (!username) return fileUrl;
  try {
    const parsed = new URL(fileUrl);
    if (!parsed.username) {
      parsed.username = username;
      parsed.password = password || '';
    }
    return parsed.toString();
  } catch {
    return fileUrl;
  }
};

const fetchWithTimeout = async (url, options = {}, timeoutMs = 10000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

export const webdavRequest = async (url, { method = 'PROPFIND', headers = {}, body = '', timeoutMs = 12000 } = {}) => {
  if (Capacitor.isNativePlatform() && Capacitor.Plugins?.NativeWebDav) {
    return await Capacitor.Plugins.NativeWebDav.request({
      url,
      method,
      headers,
      body,
      timeoutMs
    });
  }

  const res = await fetchWithTimeout(
    url,
    {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : body
    },
    timeoutMs
  );
  const text = await res.text();
  const respHeaders = {};
  res.headers.forEach((v, k) => {
    respHeaders[k.toLowerCase()] = v;
  });
  return {
    status: res.status,
    headers: respHeaders,
    body: text
  };
};

const probeJellyfin = async (cleanUrl) => {
  try {
    const res = await fetchWithTimeout(`${cleanUrl}/System/Info/Public`, { method: 'GET' }, 4000);
    if (!res.ok) return { ok: false };
    const info = await res.json();
    if (info && (info.ServerName || info.Id || info.Version)) {
      return { ok: true, info };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
};

const resolveFolderUrl = (baseUrl, folderPath) => {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanFolder = (folderPath || '').trim();
  if (!cleanFolder || cleanFolder === '/') return `${cleanBase}/`;
  if (/^https?:\/\//i.test(cleanFolder)) {
    return cleanFolder.endsWith('/') ? cleanFolder : `${cleanFolder}/`;
  }
  const normalized = cleanFolder.replace(/^\/+/, '');
  const encodedSegments = normalized
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)));
  return `${cleanBase}/${encodedSegments.join('/')}/`;
};

const parseWebDavXml = (xmlText, baseUrl) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return [];

  const responses = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'response'
  );

  const baseParsed = new URL(baseUrl);
  const basePathNorm = baseParsed.pathname.replace(/\/+$/, '') || '/';

  const entries = [];
  for (const resp of responses) {
    const hrefEl = Array.from(resp.getElementsByTagName('*')).find((el) => el.localName === 'href');
    if (!hrefEl || !hrefEl.textContent) continue;

    let resolvedUrl;
    try {
      resolvedUrl = new URL(hrefEl.textContent.trim(), baseUrl);
    } catch {
      continue;
    }

    const entryPathNorm = resolvedUrl.pathname.replace(/\/+$/, '') || '/';
    if (entryPathNorm === basePathNorm) continue; // skip self

    const isCollection = Array.from(resp.getElementsByTagName('*')).some(
      (el) => el.localName === 'collection'
    );
    const displayNameEl = Array.from(resp.getElementsByTagName('*')).find(
      (el) => el.localName === 'displayname'
    );
    const lengthEl = Array.from(resp.getElementsByTagName('*')).find(
      (el) => el.localName === 'getcontentlength'
    );

    const rawSegment = entryPathNorm.split('/').filter(Boolean).pop() || '';
    const name = (displayNameEl?.textContent || '').trim() || decodeURIComponent(rawSegment);
    const rawLen = lengthEl?.textContent?.trim();

    entries.push({
      name,
      url: resolvedUrl.toString(),
      isDir: isCollection || hrefEl.textContent.trim().endsWith('/'),
      size: rawLen !== undefined && rawLen !== '' ? Number(rawLen) : null
    });
  }
  return entries;
};

const parseHtmlDirectory = (htmlText, baseUrl) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const links = Array.from(doc.querySelectorAll('a[href]'));
  const baseParsed = new URL(baseUrl);
  const basePathNorm = baseParsed.pathname.replace(/\/+$/, '') || '/';

  const entries = [];
  const seen = new Set();

  for (const a of links) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href || href === '../' || href === './' || href.startsWith('?') || href.startsWith('#')) {
      continue;
    }
    let resolvedUrl;
    try {
      resolvedUrl = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolvedUrl.origin !== baseParsed.origin) continue;
    const entryPathNorm = resolvedUrl.pathname.replace(/\/+$/, '') || '/';
    if (entryPathNorm === basePathNorm || entryPathNorm.length < basePathNorm.length) continue;
    if (seen.has(resolvedUrl.toString())) continue;
    seen.add(resolvedUrl.toString());

    const rawSegment = entryPathNorm.split('/').filter(Boolean).pop() || '';
    const name = decodeURIComponent(rawSegment);
    entries.push({
      name,
      url: resolvedUrl.toString(),
      isDir: href.endsWith('/'),
      size: null
    });
  }
  return entries;
};

const listWebDavDirectory = async (dirUrl, authHeader) => {
  const headers = {
    Depth: '1',
    'Content-Type': 'application/xml; charset=utf-8'
  };
  if (authHeader) headers.Authorization = authHeader;

  const res = await webdavRequest(dirUrl, {
    method: 'PROPFIND',
    headers,
    body: PROPFIND_BODY,
    timeoutMs: 12000
  });

  if (res.status === 401) {
    throw new Error('Invalid WebDAV username or password (HTTP 401).');
  }
  if (res.status === 403) {
    throw new Error('Access denied by WebDAV server (HTTP 403).');
  }

  if (res.status === 207 || (res.status >= 200 && res.status < 300 && res.body.includes('multistatus'))) {
    return parseWebDavXml(res.body, dirUrl);
  }

  // Fallback to GET directory listing (e.g., Nginx/Apache/Caddy autoindex)
  if (res.status === 405 || res.status === 501 || res.status === 200) {
    const getHeaders = {};
    if (authHeader) getHeaders.Authorization = authHeader;
    const getRes = await webdavRequest(dirUrl, {
      method: 'GET',
      headers: getHeaders,
      timeoutMs: 12000
    });
    if (getRes.status === 401) {
      throw new Error('Invalid WebDAV username or password (HTTP 401).');
    }
    if (getRes.status >= 200 && getRes.status < 300) {
      return parseHtmlDirectory(getRes.body, dirUrl);
    }
  }

  if (res.status === 404) {
    return null; // Folder does not exist
  }

  throw new Error(`WebDAV server responded with HTTP ${res.status}`);
};

const MIN_VIDEO_BYTES = 15728640; // 15 MB for episodes
const MIN_MOVIE_BYTES = 52428800; // 50 MB for movies
const JUNK_MEDIA_REGEX = /\b(sample|trailer|featurette|deleted.?scenes|extras)\b/i;

export const DEFAULT_JELLYFIN_API_KEY = '';

export const QUALITY_PRESETS = {
  original: { key: 'original', label: 'Original', bitrate: 0, width: 0 },
  '1080p': { key: '1080p', label: '1080p', bitrate: 8000000, width: 1920 },
  '720p': { key: '720p', label: '720p', bitrate: 2500000, width: 1280 },
  '480p': { key: '480p', label: '480p', bitrate: 1500000, width: 854 }
};

export const resolveActiveJellyfinUrl = async (cfg, networkType = '') => {
  const localBase = normalizeServerUrl(cfg?.jellyfinLocalUrl || '');
  const remoteBase = normalizeServerUrl(cfg?.jellyfinRemoteUrl || '');
  const isCellular = networkType === 'cellular';
  if (isCellular) {
    if (remoteBase) return { baseUrl: remoteBase, isRemote: true };
    return { baseUrl: localBase, isRemote: Boolean(localBase) };
  }
  if (!localBase && !remoteBase) return { baseUrl: '', isRemote: false };
  if (!remoteBase || remoteBase === localBase) return { baseUrl: localBase, isRemote: false };
  if (!localBase) return { baseUrl: remoteBase, isRemote: true };

  const cacheKey = `${localBase}|${remoteBase}|${networkType}`;
  if (
    cachedJellyfinResolution.key === cacheKey &&
    cachedJellyfinResolution.value &&
    Date.now() < cachedJellyfinResolution.expiresAt
  ) {
    return cachedJellyfinResolution.value;
  }

  // Probe Local LAN (1s AbortController timeout) and Remote/Meshnet in parallel
  const probeLocal = async () => {
    const res = await fetchWithTimeout(`${localBase}/System/Info/Public`, { method: 'GET' }, 1000);
    return res && (res.ok || res.status === 401) ? localBase : '';
  };
  const probeRemote = async () => {
    const res = await fetchWithTimeout(`${remoteBase}/System/Info/Public`, { method: 'GET' }, 2500);
    return res && (res.ok || res.status === 401) ? remoteBase : '';
  };

  const localPromise = probeLocal().catch(() => '');
  const remotePromise = probeRemote().catch(() => '');

  const localResult = await localPromise;
  const resolved = localResult
    ? { baseUrl: localResult, isRemote: false }
    : { baseUrl: (await remotePromise) || remoteBase, isRemote: true };

  cachedJellyfinResolution = {
    key: cacheKey,
    value: resolved,
    expiresAt: Date.now() + ACTIVE_BASE_CACHE_TTL_MS
  };
  return resolved;
};

export const lookupJellyfinItemId = async (jellyfinBaseUrl, apiKey, itemOrEp) => {
  if (!jellyfinBaseUrl || !apiKey || !itemOrEp) return '';
  const cleanBase = jellyfinBaseUrl.replace(/\/+$/, '');
  const rawFile = itemOrEp.FileName || itemOrEp.Name || '';
  const cleanFileName = rawFile.replace(/\.[^.]+$/, '');
  if (!cleanFileName) return '';

  const normalizeFilename = (p = '') => {
    const seg = String(p).replace(/\\/g, '/').split('/').pop() || '';
    try {
      return decodeURIComponent(seg).trim().toLowerCase();
    } catch {
      return seg.trim().toLowerCase();
    }
  };

  const targetFileNorm = normalizeFilename(rawFile);
  const searchTerms = [
    cleanFileName,
    cleanMediaTitle(cleanFileName)
  ].filter(Boolean);

  const results = await Promise.all(
    searchTerms.map(async (term) => {
      const url = `${cleanBase}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&SearchTerm=${encodeURIComponent(term)}&Fields=Path&Limit=20&api_key=${encodeURIComponent(apiKey)}`;
      try {
        const res = await fetchWithTimeout(
          url,
          { headers: { 'X-Emby-Token': apiKey } },
          2500
        );
        if (!res || !res.ok) return '';
        const data = await res.json();
        const items = data?.Items || [];
        if (items.length === 0) return '';
        const exactMatch =
          items.find((jf) => jf.Path && normalizeFilename(jf.Path) === targetFileNorm) ||
          items.find((jf) => jf.Path && normalizeFilename(jf.Path).includes(targetFileNorm)) ||
          items[0];
        return exactMatch?.Id || '';
      } catch {
        return '';
      }
    })
  );
  return results.find(Boolean) || '';
};

export const fetchJellyfinPlaybackInfo = async (jellyfinBaseUrl, jellyfinItemId, apiKey) => {
  if (!jellyfinBaseUrl || !jellyfinItemId || !apiKey) return null;
  const cleanBase = jellyfinBaseUrl.replace(/\/+$/, '');
  const url = `${cleanBase}/Items/${encodeURIComponent(jellyfinItemId)}/PlaybackInfo?api_key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Emby-Token': apiKey
        },
        body: JSON.stringify({
          DeviceProfile: {
            MaxStreamingBitrate: 120000000
          }
        })
      },
      7000
    );
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error('[Jellyfin] PlaybackInfo HTTP error:', res.status, url, errBody);
      return null;
    }
    const data = await res.json();
    const mediaSourceId = data?.MediaSources?.[0]?.Id || jellyfinItemId;
    const playSessionId = data?.PlaySessionId || '';
    return { mediaSourceId, playSessionId };
  } catch (err) {
    console.error('[Jellyfin] PlaybackInfo network error:', url, err);
    return null;
  }
};

export const buildJellyfinPlaybackUrl = (
  jellyfinBaseUrl,
  jellyfinItemId,
  apiKey,
  qualityKey = 'original',
  isRemote = false,
  playbackInfo = null
) => {
  if (!jellyfinBaseUrl || !jellyfinItemId || !apiKey) return '';
  const cleanBase = jellyfinBaseUrl.replace(/\/+$/, '');
  const preset = QUALITY_PRESETS[qualityKey] || QUALITY_PRESETS.original;
  const mediaSourceId = playbackInfo?.mediaSourceId || jellyfinItemId;
  const playSessionId = playbackInfo?.playSessionId || '';

  // Direct stream on local home Wi-Fi when Original is selected
  if (!isRemote && preset.key === 'original') {
    const params = new URLSearchParams({
      Static: 'true',
      MediaSourceId: mediaSourceId,
      DeviceId: 'plexfin-android',
      api_key: apiKey
    });
    return `${cleanBase}/Videos/${encodeURIComponent(jellyfinItemId)}/stream?${params.toString()}`;
  }

  // Adaptive HLS transcode on cellular/Meshnet (AllowVideoStreamCopy=false so heavy 1080p/4K files transcode cleanly)
  // or stream-copy on Wi-Fi when bitrate is lowered
  const params = new URLSearchParams({
    MediaSourceId: mediaSourceId,
    DeviceId: 'plexfin-android',
    VideoCodec: isRemote ? 'h264' : 'h264,hevc',
    AudioCodec: 'aac,mp3',
    AllowVideoStreamCopy: isRemote ? 'false' : 'true',
    AllowAudioStreamCopy: 'true',
    EnableAutoStreamCopy: isRemote ? 'false' : 'true',
    TranscodingMaxAudioChannels: '2',
    SegmentContainer: 'ts',
    SegmentLength: '4',
    MinSegments: '1',
    BreakOnNonKeyFrames: 'True',
    api_key: apiKey
  });
  if (playSessionId) {
    params.set('PlaySessionId', playSessionId);
  }
  const effectiveBitrate =
    Number.isFinite(preset.bitrate) && preset.bitrate > 0
      ? preset.bitrate
      : isRemote
      ? 2500000
      : 0;
  if (effectiveBitrate > 0) {
    params.set('VideoBitrate', String(effectiveBitrate));
    params.set('MaxStreamingBitrate', String(effectiveBitrate));
  }
  if (Number.isFinite(preset.width) && preset.width > 0) {
    params.set('MaxWidth', String(preset.width));
  }
  return `${cleanBase}/Videos/${encodeURIComponent(jellyfinItemId)}/master.m3u8?${params.toString()}`;
};

export const normalizeWebDavPath = (rawPath = '') => {
  try {
    return decodeURIComponent(String(rawPath)).replace(/\/+$/, '').toLowerCase();
  } catch {
    return String(rawPath).replace(/\/+$/, '').toLowerCase();
  }
};

const isJunkOrHiddenEntry = (name = '') => {
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('.') || /^@eaDir$/i.test(trimmed) || trimmed.startsWith('@')) {
    return true;
  }
  return JUNK_MEDIA_REGEX.test(trimmed);
};

const isVideoFile = (filename) => {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return false;
  return VIDEO_EXTENSIONS.has(filename.slice(dot).toLowerCase());
};

const POSTER_FILENAMES = ['poster.jpg', 'folder.jpg', 'cover.jpg', 'poster.png', 'folder.png'];

const stripReleaseTags = (raw = '') => {
  let s = String(raw || '').trim();
  // Strip leading release-site domain prefixes like "www.UIndex.org - ", "UIndex.org - ", "TGx - "
  for (let i = 0; i < 3; i++) {
    const next = s
      .replace(/^(?:www\.)?[a-z0-9-]+(?:\.[a-z]{2,6})+\s*[-–—_.]+\s*/i, '')
      .replace(/^(?:\[\s*[^\]]+\s*\]|\(\s*(?:www\.|https?:\/\/)[^)]+\s*\)|\{\s*[^}]+\s*\})\s*[-–—_.]*\s*/i, '')
      .trim();
    if (next === s) break;
    s = next;
  }
  return s;
};

export const cleanMediaTitle = (raw = '') => {
  return stripReleaseTags(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\b(?:2160p|1080p|720p|480p|360p|4K|UHD|HDR10\+?|HDR|DoVi|DV|HEVC|x265|x264|H\.?265|H\.?264|AV1|10bit|8bit|WEB-DL|WEBRip|BluRay|BDRip|BRRip|HDRip|DVDRip|REMUX|AAC|AC3|EAC3|DTS(?:-HD)?|TrueHD|Atmos|DDP?\d\.\d|FLAC|NF|AMZN|DSNP|HULU|CR|PROPER|REPACK|EXTENDED|UNRATED|COMPLETE(?:\s+SERIES)?)\b/gi, ' ')
    .replace(/-(?:YIFY|RARBG|SPARKS|NTb|SubsPlease|EMBER|Judas|Erai-raws|HorribleSubs|FGT|EVO|CMRG|NTG|FLUX|UIndex|PSA|QxR|TGx|GalaxyRG|RMTeam|MeGusta|ION10|FENiX|BONE|EXTREME)\b/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/^[\s\-–—]+/, '')
    .replace(/[\s\-–—]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
};

export const cleanSeriesTitle = (raw = '') => {
  return cleanMediaTitle(raw)
    .replace(/\s*[-–—:]?\s*\b(?:season|series|staffel|book|part|vol(?:ume)?)\s*0*\d{1,2}(?:\s*[-–—:]\s*.*)?$/i, '')
    .replace(/\s*[-–—:]?\s*\bS\d{1,2}(?:\s*[-–—to]+\s*S?\d{1,2})?\b(?:\s*[-–—:]\s*.*)?$/i, '')
    .replace(/\s*[-–—:]?\s*\b(?:complete(?:\s+series)?|full\s+series)\b.*$/i, '')
    .replace(/\s+(?:19|20)\d{2}$/, '')
    .replace(/[\s\-–—:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
};

export const getSeriesGroupKey = (raw = '') => {
  const cleaned = cleanSeriesTitle(raw) || cleanMediaTitle(raw) || String(raw || '');
  return cleaned
    .toLowerCase()
    .replace(/[:\-–—_.,'’!&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const parseSeasonFromFolderName = (folderName = '') => {
  const trimmed = stripReleaseTags(folderName);
  if (!trimmed) return null;
  if (/^(?:specials?|ova|ovas|extras?)$/i.test(trimmed)) return 0;
  const match = trimmed.match(/(?:^|[\s._-])(?:season|series|staffel|book|s)\s*0*(\d{1,2})(?=$|[\s._\-:])/i);
  return match ? Number(match[1]) : null;
};

const parseEpisodeFromFilename = (filename = '', folderSeason = null) => {
  const withoutExt = stripReleaseTags(filename.replace(/\.[^.]+$/, ''));
  const strippedBrackets = withoutExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(?:DDP?\d\.\d|\d\.\d|10bit|8bit|x264|x265|h\.?264|h\.?265)\b/gi, ' ');

  // 1. Standard S01E05 or S1E5
  const sxe = strippedBrackets.match(/[Ss](\d{1,2})[Ee](\d{1,4})/);
  if (sxe) {
    return {
      seasonNumber: Number(sxe[1]),
      episodeNumber: Number(sxe[2]),
      matchIndex: sxe.index
    };
  }

  // 2. 1x05
  const nxn = strippedBrackets.match(/\b(\d{1,2})x(\d{1,4})\b/i);
  if (nxn) {
    return {
      seasonNumber: Number(nxn[1]),
      episodeNumber: Number(nxn[2]),
      matchIndex: nxn.index
    };
  }

  // 3. E05, Ep05, Episode 05
  const epTag = strippedBrackets.match(/\b(?:E|Ep\.?|Episode)\s*0*(\d{1,4})\b/i);
  if (epTag) {
    return {
      seasonNumber: folderSeason !== null ? folderSeason : 1,
      episodeNumber: Number(epTag[1]),
      matchIndex: epTag.index
    };
  }

  // 4. Anime / numbered: "Title - 05 (1080p)", "05 - Title", "05"
  const numMatches = [...strippedBrackets.matchAll(/(?:^|[\s._-])0*(\d{1,4})(?:v\d)?(?=$|[\s._-])/g)];
  for (const m of numMatches) {
    const num = Number(m[1]);
    // Skip common resolutions, codecs, and years
    if ([264, 265, 360, 480, 720, 1080, 2160].includes(num)) continue;
    if (num >= 1950 && num <= 2035) continue;
    return {
      seasonNumber: folderSeason !== null ? folderSeason : 1,
      episodeNumber: num,
      matchIndex: m.index
    };
  }

  return {
    seasonNumber: folderSeason !== null ? folderSeason : 1,
    episodeNumber: 1,
    matchIndex: -1
  };
};

const parseMediaMetadata = (filename, folderType, relDirSegments = [], fullPathHint = '') => {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  const yearMatch = withoutExt.match(/\((\d{4})\)|[.\s_-]((?:19|20)\d{2})(?:[.\s_-]|$)/);
  const year = yearMatch ? Number(yearMatch[1] || yearMatch[2]) : '';

  let folderSeason = null;
  for (let i = relDirSegments.length - 1; i >= 0; i--) {
    const parsed = parseSeasonFromFolderName(relDirSegments[i]);
    if (parsed !== null) {
      folderSeason = parsed;
      break;
    }
  }
  const epInfo = parseEpisodeFromFilename(filename, folderSeason);

  const isShow =
    folderType === 'shows' ||
    folderSeason !== null ||
    /[Ss]\d{1,2}[Ee]\d{1,4}|\b\d{1,2}x\d{1,4}\b/.test(withoutExt);

  const seasonNumber = epInfo.seasonNumber;
  const episodeNumber = epInfo.episodeNumber;
  const episodeCode = `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`;

  // Anchor TV/anime series to the clean parent show name (stripping Season/Book/Release tags)
  let seriesName = null;
  let seriesRelDepth = 0;
  if (isShow && relDirSegments.length > 0) {
    seriesName = cleanSeriesTitle(relDirSegments[0]) || cleanMediaTitle(relDirSegments[0]) || relDirSegments[0].trim();
    seriesRelDepth = 1;
  }

  let cleanName = cleanMediaTitle(withoutExt);
  if (year && cleanName.endsWith(String(year))) {
    cleanName = cleanName.slice(0, -String(year).length).trim();
  }

  if (isShow && !seriesName) {
    if (epInfo.matchIndex > 0) {
      const beforeEp = cleanMediaTitle(withoutExt.slice(0, epInfo.matchIndex));
      if (beforeEp) seriesName = beforeEp;
    }
    if (!seriesName) seriesName = cleanName || withoutExt;
  }

  // For movies inside a subfolder (e.g. Movies/Inception (2010)/Inception.mkv), prefer clean folder or file title
  if (!isShow && !cleanName && relDirSegments.length > 0) {
    cleanName = cleanMediaTitle(relDirSegments[relDirSegments.length - 1]);
  }
  if (!cleanName) cleanName = withoutExt;

  const is4k = /2160p|4k/i.test(filename);
  const codecMatch = filename.match(/\b(x265|hevc|h\.?265|x264|h\.?264|av1)\b/i);
  const isAnime =
    /anime/i.test(fullPathHint) ||
    /\[(?:SubsPlease|EMBER|HorribleSubs|Erai-raws|Judas|ASW|DKB)\]/i.test(filename);

  return {
    name: cleanName,
    episodeTitle: isShow ? cleanName : null,
    seriesName,
    seriesRelDepth,
    seasonNumber,
    episodeNumber,
    episodeCode,
    type: isShow ? 'Series' : 'Movie',
    year,
    isAnime,
    videoCodec: `${is4k ? '4K' : '1080p'} ${(codecMatch ? codecMatch[1] : 'DIRECT').replace('.', '').toUpperCase()}`
  };
};

export const connectToNas = async ({
  url,
  username,
  password,
  protocol = 'auto',
  existingToken = '',
  existingUserId = '',
  moviesFolder = '/volume1/media/Movies',
  showsFolder = '/volume1/media/TV Shows',
  appVersion = '1.0.0'
}) => {
  const cleanUrl = normalizeServerUrl(url);
  if (!cleanUrl) {
    throw new Error('Please enter your NAS server URL.');
  }

  const cleanUser = (username || '').trim();
  const cleanPass = password ?? '';
  const serverLabel = cleanUrl.includes('100.') ? 'UGREEN NAS (Tailscale)' : 'UGREEN NAS (LAN)';

  const isSmb = protocol === 'smb' || (protocol === 'auto' && /^smb:\/\//i.test(cleanUrl));
  if (isSmb) {
    if (!Capacitor.isNativePlatform() || !Capacitor.Plugins?.NativeSmb) {
      throw new Error('SMB requires the Android app (NativeSmb plugin is not available in browser).');
    }
    const smbTarget = parseSmbTarget(cleanUrl, moviesFolder, showsFolder);
    if (!smbTarget.host) {
      throw new Error('Please enter a valid SMB server IP or hostname (e.g. smb://192.168.1.50/media).');
    }
    const testShare = smbTarget.baseShare || smbTarget.moviesTarget.share || smbTarget.showsTarget.share;
    await Capacitor.Plugins.NativeSmb.connect({
      host: smbTarget.host,
      port: smbTarget.port,
      username: cleanUser,
      password: cleanPass,
      domain: '',
      share: testShare
    });

    return {
      mode: 'smb',
      protocol: 'smb',
      serverName: `${serverLabel} • SMB`,
      url: `smb://${smbTarget.host}${smbTarget.port !== 445 ? `:${smbTarget.port}` : ''}${smbTarget.baseShare ? `/${smbTarget.baseShare}` : ''}`,
      host: smbTarget.host,
      port: smbTarget.port,
      share: testShare,
      username: cleanUser,
      password: cleanPass,
      token: '',
      userId: '',
      moviesFolder,
      showsFolder,
      lastConnectedAt: new Date().toISOString()
    };
  }

  let useJellyfin = protocol === 'jellyfin';
  let jellyfinInfo = null;

  if (protocol === 'auto') {
    const probe = await probeJellyfin(cleanUrl);
    if (probe.ok) {
      useJellyfin = true;
      jellyfinInfo = probe.info;
    }
  }

  if (useJellyfin) {
    // If we have an existing token and no new password was typed, validate the token first
    if (!cleanPass && existingToken && existingUserId) {
      const checkRes = await fetchWithTimeout(
        `${cleanUrl}/Users/${existingUserId}`,
        {
          headers: {
            'X-Emby-Authorization': getEmbyAuthHeader(existingToken, appVersion)
          }
        },
        6000
      );
      if (checkRes.ok) {
        return {
          mode: 'jellyfin',
          protocol: 'jellyfin',
          serverName: jellyfinInfo?.ServerName || serverLabel,
          url: cleanUrl,
          username: cleanUser,
          password: cleanPass,
          token: existingToken,
          userId: existingUserId,
          moviesFolder,
          showsFolder,
          lastConnectedAt: new Date().toISOString()
        };
      }
    }

    const authRes = await fetchWithTimeout(
      `${cleanUrl}/Users/AuthenticateByName`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Emby-Authorization': getEmbyAuthHeader('', appVersion)
        },
        body: JSON.stringify({
          Username: cleanUser,
          Pw: cleanPass
        })
      },
      10000
    );

    if (!authRes.ok) {
      throw new Error(
        authRes.status === 401
          ? 'Invalid Jellyfin username or password.'
          : `Jellyfin server responded with HTTP ${authRes.status}`
      );
    }

    let authData;
    try {
      authData = await authRes.json();
    } catch {
      throw new Error('Server returned an invalid response (not JSON). Check your URL and port.');
    }

    return {
      mode: 'jellyfin',
      protocol: 'jellyfin',
      serverName: jellyfinInfo?.ServerName || authData.ServerId ? serverLabel : 'Jellyfin NAS',
      url: cleanUrl,
      username: cleanUser,
      password: cleanPass,
      token: authData.AccessToken,
      userId: authData.User?.Id || '',
      moviesFolder,
      showsFolder,
      lastConnectedAt: new Date().toISOString()
    };
  }

  // WebDAV connection test
  const authHeader = buildBasicAuthHeader(cleanUser, cleanPass);
  const rootEntries = await listWebDavDirectory(`${cleanUrl}/`, authHeader);
  if (rootEntries === null) {
    throw new Error(`WebDAV endpoint not found at ${cleanUrl}/ (HTTP 404).`);
  }

  return {
    mode: 'webdav',
    protocol: 'webdav',
    serverName: `${serverLabel} • WebDAV`,
    url: cleanUrl,
    username: cleanUser,
    password: cleanPass,
    token: '',
    userId: '',
    moviesFolder,
    showsFolder,
    lastConnectedAt: new Date().toISOString()
  };
};

export const fetchSmbLibraryItems = async (
  cfg,
  { createFallbackPoster, createFallbackBackdrop }
) => {
  if (!Capacitor.isNativePlatform() || !Capacitor.Plugins?.NativeSmb) {
    throw new Error('SMB requires the Android app.');
  }

  const smbTarget = parseSmbTarget(cfg.url, cfg.moviesFolder, cfg.showsFolder);
  const collected = [];
  const seenKeys = new Set();

  const scanTarget = async (target, folderType) => {
    if (!target.share) return;
    const res = await Capacitor.Plugins.NativeSmb.listFiles({
      host: cfg.host || smbTarget.host,
      port: cfg.port || smbTarget.port,
      username: cfg.username || '',
      password: cfg.password || '',
      domain: '',
      share: target.share,
      path: target.path,
      maxDepth: 2
    });

    for (const entry of res?.files || []) {
      const key = `${entry.share}/${entry.path}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const relSegments = (entry.path || '').split('/').filter(Boolean);
      const relDirSegments = relSegments.slice(0, -1);
      const meta = parseMediaMetadata(entry.name, folderType, relDirSegments, entry.path || '');
      collected.push({
        Id: btoa(unescape(encodeURIComponent(key))).replace(/=+$/, ''),
        Name: meta.name,
        EpisodeTitle: meta.episodeTitle,
        SeriesName: meta.seriesName,
        SeasonNumber: meta.seasonNumber,
        EpisodeNumber: meta.episodeNumber,
        EpisodeCode: meta.episodeCode,
        Type: meta.type,
        IsAnime: meta.isAnime,
        ProductionYear: meta.year,
        CommunityRating: 0,
        OfficialRating: '',
        RunTimeTicks: 0,
        ChildCount: 0,
        FileName: entry.name,
        FolderType: meta.type === 'Movie' ? 'movies' : 'shows',
        Overview: '',
        Genres: [meta.type === 'Movie' ? 'Movie' : 'TV Series'],
        VideoCodec: meta.videoCodec,
        AudioCodec: 'Direct Audio',
        PlayMethod: 'SMB Direct',
        PosterUrl: createFallbackPoster(meta.name, meta.year),
        BackdropUrl: createFallbackBackdrop(meta.name),
        ProgressPercent: 0,
        Watched: false,
        Featured: collected.length === 0,
        IsNew: false,
        StreamUrl: entry.streamUrl,
        Cast: []
      });
    }
  };

  await scanTarget(smbTarget.moviesTarget, 'movies');
  if (
    smbTarget.showsTarget.share &&
    (smbTarget.showsTarget.share !== smbTarget.moviesTarget.share ||
      smbTarget.showsTarget.path !== smbTarget.moviesTarget.path)
  ) {
    await scanTarget(smbTarget.showsTarget, 'shows');
  }

  return collected;
};

export const fetchWebDavLibraryItems = async (
  cfg,
  { createFallbackPoster, createFallbackBackdrop }
) => {
  const cleanUrl = await resolveActiveBaseUrl(cfg);
  const authHeader = buildBasicAuthHeader(cfg.username, cfg.password);
  const collected = [];
  const seenNormalizedPaths = new Set();
  const localPosterByDir = new Map();

  const scanFolder = async (folderUrl, folderType, depth = 0, dirTrail = []) => {
    const entries = await listWebDavDirectory(folderUrl, authHeader);
    if (!entries) return false;

    // First pass: detect local poster.jpg / folder.jpg in this folder
    for (const entry of entries) {
      if (!entry.isDir) {
        const lower = entry.name.toLowerCase();
        if (POSTER_FILENAMES.includes(lower)) {
          const existing = localPosterByDir.get(folderUrl);
          if (!existing || lower === 'poster.jpg') {
            localPosterByDir.set(folderUrl, entry.url);
          }
        }
      }
    }

    for (const entry of entries) {
      if (isJunkOrHiddenEntry(entry.name)) continue;

      if (entry.isDir) {
        if (depth < 4) {
          const subUrl = entry.url.endsWith('/') ? entry.url : `${entry.url}/`;
          await scanFolder(subUrl, folderType, depth + 1, [
            ...dirTrail,
            { name: entry.name, url: subUrl }
          ]);
        }
      } else if (isVideoFile(entry.name)) {
        const minBytes = folderType === 'movies' ? MIN_MOVIE_BYTES : MIN_VIDEO_BYTES;
        if (entry.size !== null && Number.isFinite(entry.size) && entry.size < minBytes) {
          continue;
        }

        let rawPath = entry.url;
        try {
          rawPath = new URL(entry.url).pathname;
        } catch {}
        const normPath = normalizeWebDavPath(rawPath);
        if (seenNormalizedPaths.has(normPath)) continue;
        seenNormalizedPaths.add(normPath);

        const relDirSegments = dirTrail.map((d) => d.name);
        const meta = parseMediaMetadata(entry.name, folderType, relDirSegments, entry.url);
        const seriesDirEntry =
          meta.seriesRelDepth > 0 && dirTrail[meta.seriesRelDepth - 1]
            ? dirTrail[meta.seriesRelDepth - 1]
            : null;
        const targetFolderUrl = seriesDirEntry ? seriesDirEntry.url : folderUrl;
        const localPosterWebDavUrl =
          (seriesDirEntry && localPosterByDir.get(seriesDirEntry.url)) ||
          localPosterByDir.get(folderUrl) ||
          '';

        collected.push({
          Id: btoa(unescape(encodeURIComponent(normPath))).replace(/=+$/, ''),
          Name: meta.name,
          EpisodeTitle: meta.episodeTitle,
          SeriesName: meta.seriesName,
          SeasonNumber: meta.seasonNumber,
          EpisodeNumber: meta.episodeNumber,
          EpisodeCode: meta.episodeCode,
          Type: meta.type,
          IsAnime: meta.isAnime,
          ProductionYear: meta.year,
          CommunityRating: 0,
          OfficialRating: '',
          RunTimeTicks: 0,
          ChildCount: 0,
          FileName: entry.name,
          FileSize: entry.size || 0,
          RelativePath: rawPath,
          NormalizedPath: normPath,
          FolderType: meta.type === 'Movie' ? 'movies' : 'shows',
          FolderUrl: targetFolderUrl,
          LocalPosterWebDavUrl: localPosterWebDavUrl,
          Overview: '',
          Genres: [meta.isAnime ? 'Anime' : meta.type === 'Movie' ? 'Movie' : 'TV Series'],
          VideoCodec: meta.videoCodec,
          AudioCodec: 'Direct Audio',
          PlayMethod: 'WebDAV Direct',
          PosterUrl: createFallbackPoster(meta.seriesName || meta.name, meta.year),
          BackdropUrl: createFallbackBackdrop(meta.seriesName || meta.name),
          ProgressPercent: 0,
          Watched: false,
          Featured: collected.length === 0,
          IsNew: false,
          StreamUrl: entry.url,
          Cast: []
        });
      }
    }
    return true;
  };

  const moviesUrl = resolveFolderUrl(cleanUrl, cfg.moviesFolder);
  const showsUrl = resolveFolderUrl(cleanUrl, cfg.showsFolder);

  const moviesFound = await scanFolder(moviesUrl, 'movies', 0, []);
  const showsFound =
    showsUrl !== moviesUrl ? await scanFolder(showsUrl, 'shows', 0, []) : false;

  // If configured subfolders didn't exist on the WebDAV share, scan root URL directly
  if ((!moviesFound && !showsFound) || collected.length === 0) {
    await scanFolder(`${cleanUrl}/`, 'movies', 0, []);
  }

  // Treat each immediate subfolder inside movies root as one single movie (picking largest file)
  const movieBySubfolder = new Map();
  const finalItems = [];
  for (const item of collected) {
    if (item.FolderType === 'movies' && item.FolderUrl && item.FolderUrl !== moviesUrl) {
      const folderKey = normalizeWebDavPath(item.FolderUrl);
      const existing = movieBySubfolder.get(folderKey);
      if (!existing || (item.FileSize || 0) > (existing.FileSize || 0)) {
        movieBySubfolder.set(folderKey, item);
      }
    } else {
      finalItems.push(item);
    }
  }
  for (const movieItem of movieBySubfolder.values()) {
    finalItems.push(movieItem);
  }

  return finalItems;
};

export const fetchJellyfinLibraryItems = async (
  cfg,
  { appVersion = '1.0.0', createFallbackPoster, createFallbackBackdrop }
) => {
  let cleanUrl = normalizeServerUrl(cfg.url);
  if (cfg.jellyfinLocalUrl || cfg.jellyfinRemoteUrl) {
    const { baseUrl } = await resolveActiveJellyfinUrl(cfg);
    if (baseUrl) cleanUrl = baseUrl;
  }
  if (!cleanUrl) {
    throw new Error('Jellyfin server URL is not configured.');
  }

  const apiKey = (cfg.jellyfinApiKey || '').trim();
  const tokenOrKey = cfg.token || apiKey;
  if (!tokenOrKey) {
    throw new Error('Jellyfin API key or session token is required.');
  }

  const headers = cfg.token
    ? {
        'X-Emby-Authorization': getEmbyAuthHeader(cfg.token, appVersion),
        'Content-Type': 'application/json'
      }
    : {
        'X-Emby-Token': apiKey,
        'Content-Type': 'application/json'
      };

  const itemsBase = cfg.userId ? `${cleanUrl}/Users/${cfg.userId}/Items` : `${cleanUrl}/Items`;
  const [latestRes, resumeRes] = await Promise.all([
    fetchWithTimeout(
      `${itemsBase}?IncludeItemTypes=Movie,Series&Recursive=true&SortBy=DateCreated,SortName&SortOrder=Descending&Fields=Overview,Genres,CommunityRating,OfficialRating,RunTimeTicks,MediaStreams,Path,ImageTags,BackdropImageTags&Limit=250`,
      { headers },
      12000
    ),
    cfg.userId
      ? fetchWithTimeout(
          `${cleanUrl}/Users/${cfg.userId}/Items/Resume?Recursive=true&Fields=Overview,Genres,CommunityRating,RunTimeTicks&Limit=12`,
          { headers },
          12000
        )
      : Promise.resolve(null)
  ]);

  if (!latestRes || !latestRes.ok) {
    if (latestRes?.status === 401) {
      throw new Error('Jellyfin session expired or invalid API key (HTTP 401).');
    }
    throw new Error(`Unable to read NAS library from Jellyfin (HTTP ${latestRes?.status || 'Network'}).`);
  }

  const latestData = await latestRes.json();
  const resumeData = resumeRes && resumeRes.ok ? await resumeRes.json() : { Items: [] };

  const resumeMap = new Map();
  (resumeData.Items || []).forEach((r) => {
    resumeMap.set(r.Id, Math.round(r.UserData?.PlayedPercentage || 25));
  });

  const rawItems = latestData.Items || [];
  const seriesItems = rawItems.filter((item) => item.Type === 'Series');

  // Pull show/season/episode hierarchies directly from Jellyfin /Shows/{id}/Episodes
  const episodesBySeriesId = new Map();
  const CONCURRENCY = 4;
  for (let i = 0; i < seriesItems.length; i += CONCURRENCY) {
    const batch = seriesItems.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (series) => {
        try {
          const userParam = cfg.userId ? `userId=${encodeURIComponent(cfg.userId)}&` : '';
          const epRes = await fetchWithTimeout(
            `${cleanUrl}/Shows/${encodeURIComponent(series.Id)}/Episodes?${userParam}Fields=Overview,MediaStreams,Path,PremiereDate,RunTimeTicks,ImageTags`,
            { headers },
            10000
          );
          if (epRes && epRes.ok) {
            const epData = await epRes.json();
            episodesBySeriesId.set(series.Id, epData.Items || []);
          }
        } catch {
          // Ignore individual show episode fetch failure
        }
      })
    );
  }

  const authQuery = cfg.token ? `api_key=${encodeURIComponent(cfg.token)}` : `api_key=${encodeURIComponent(apiKey)}`;

  return rawItems.map((item, idx) => {
    const primaryTag = item.ImageTags?.Primary;
    const backdropTag = item.BackdropImageTags?.[0];
    const videoStream = item.MediaStreams?.find((s) => s.Type === 'Video');
    const audioStream = item.MediaStreams?.find((s) => s.Type === 'Audio');

    const mapped = {
      Id: item.Id,
      Name: item.Name,
      SeriesName: item.SeriesName || (item.Type === 'Series' ? item.Name : null),
      Type: item.Type,
      ProductionYear: item.ProductionYear || '',
      CommunityRating: item.CommunityRating ? Number(item.CommunityRating.toFixed(1)) : 0,
      OfficialRating: item.OfficialRating || '',
      RunTimeTicks: item.RunTimeTicks || 0,
      ChildCount: item.ChildCount || 0,
      FileName: item.Path || item.Name,
      FolderType: item.Type === 'Movie' ? 'movies' : 'shows',
      Overview: item.Overview || '',
      Genres: item.Genres?.length ? item.Genres : [],
      VideoCodec: videoStream
        ? `${videoStream.Width >= 3800 ? '4K' : '1080p'} ${(videoStream.Codec || 'HEVC').toUpperCase()}`
        : 'Direct',
      AudioCodec: audioStream
        ? `${(audioStream.Codec || 'AAC').toUpperCase()} ${audioStream.Channels || 2}.0`
        : 'Audio',
      PlayMethod: 'Direct Play',
      PosterUrl: primaryTag
        ? `${cleanUrl}/Items/${item.Id}/Images/Primary?tag=${primaryTag}&maxWidth=600&quality=90&${authQuery}`
        : createFallbackPoster(item.Name, item.ProductionYear),
      BackdropUrl: backdropTag
        ? `${cleanUrl}/Items/${item.Id}/Images/Backdrop/0?tag=${backdropTag}&maxWidth=1600&quality=85&${authQuery}`
        : primaryTag
        ? `${cleanUrl}/Items/${item.Id}/Images/Primary?tag=${primaryTag}&maxWidth=1200&quality=85&${authQuery}`
        : createFallbackBackdrop(item.Name),
      ProgressPercent: resumeMap.get(item.Id) || Math.round(item.UserData?.PlayedPercentage || 0),
      Watched: Boolean(item.UserData?.Played),
      Featured: idx === 0,
      IsNew: false,
      StreamUrl: `${cleanUrl}/Videos/${item.Id}/stream?static=true&${authQuery}`,
      _metaResolved: true,
      Cast: []
    };

    if (item.Type === 'Series') {
      const jfEpisodes = episodesBySeriesId.get(item.Id) || [];
      if (jfEpisodes.length > 0) {
        const mappedEpisodes = jfEpisodes.map((ep) => {
          const sNum = Number.isFinite(ep.ParentIndexNumber) ? ep.ParentIndexNumber : 1;
          const eNum = Number.isFinite(ep.IndexNumber) ? ep.IndexNumber : 1;
          const epCode = `S${String(sNum).padStart(2, '0')}E${String(eNum).padStart(2, '0')}`;
          const epPrimaryTag = ep.ImageTags?.Primary || ep.ImageTags?.Thumb;
          const epImageType = ep.ImageTags?.Primary ? 'Primary' : 'Thumb';
          const epThumbUrl = epPrimaryTag
            ? `${cleanUrl}/Items/${ep.Id}/Images/${epImageType}?tag=${epPrimaryTag}&maxWidth=500&quality=85&${authQuery}`
            : '';
          const epVideo = ep.MediaStreams?.find((s) => s.Type === 'Video');
          return {
            Id: ep.Id,
            Name: ep.Name || epCode,
            SeasonNumber: sNum,
            EpisodeNumber: eNum,
            EpisodeCode: epCode,
            FileName: ep.Path ? ep.Path.split(/[\\/]/).pop() : ep.Name,
            FileSize: 0,
            RelativePath: ep.Path || '',
            NormalizedPath: ep.Path || ep.Id,
            Overview: ep.Overview || '',
            ThumbnailUrl: epThumbUrl,
            AirDate: ep.PremiereDate ? ep.PremiereDate.slice(0, 10) : '',
            VideoCodec: epVideo
              ? `${epVideo.Width >= 3800 ? '4K' : '1080p'} ${(epVideo.Codec || 'HEVC').toUpperCase()}`
              : 'Direct',
            AudioCodec: 'Direct Audio',
            PlayMethod: 'Jellyfin Direct',
            StreamUrl: `${cleanUrl}/Videos/${ep.Id}/stream?static=true&${authQuery}`,
            ProgressPercent: Math.round(ep.UserData?.PlayedPercentage || 0),
            Watched: Boolean(ep.UserData?.Played),
            LastPositionSec: 0
          };
        });

        const seasonsMap = new Map();
        for (const ep of mappedEpisodes) {
          if (!seasonsMap.has(ep.SeasonNumber)) {
            seasonsMap.set(ep.SeasonNumber, {
              seasonNumber: ep.SeasonNumber,
              label: ep.SeasonNumber === 0 ? 'Specials' : `Season ${ep.SeasonNumber}`,
              episodes: []
            });
          }
          seasonsMap.get(ep.SeasonNumber).episodes.push(ep);
        }
        mapped.Episodes = mappedEpisodes;
        mapped.Seasons = Array.from(seasonsMap.values()).sort((a, b) => a.seasonNumber - b.seasonNumber);
        mapped.SeasonsCount = mapped.Seasons.length;
        mapped.EpisodeCount = mappedEpisodes.length;
      }
    }

    return mapped;
  });
};

export const syncJellyfinWatched = async (cfg, itemId, watched, appVersion = '1.0.0') => {
  if (cfg.mode !== 'jellyfin' || !cfg.token || !cfg.userId) return;
  const cleanUrl = normalizeServerUrl(cfg.url);
  try {
    await fetchWithTimeout(
      `${cleanUrl}/Users/${cfg.userId}/PlayedItems/${itemId}`,
      {
        method: watched ? 'POST' : 'DELETE',
        headers: {
          'X-Emby-Authorization': getEmbyAuthHeader(cfg.token, appVersion)
        }
      },
      6000
    );
  } catch {
    // Best-effort remote sync; local state is already persisted
  }
};

export const hasMessyMediaFilename = (raw = '') => {
  if (!raw || typeof raw !== 'string') return false;
  return /(\.1080p\.|\.720p\.|\.2160p\.|\.web\b|\.bluray\b|\.x264\b|\.x265\b|_)/i.test(raw);
};

export const searchJellyfinRemoteMatch = async (
  cfg,
  item,
  query,
  year = null,
  networkType = ''
) => {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return [];

  const activeUrl = await resolveActiveJellyfinUrl(cfg, networkType).catch(() =>
    normalizeServerUrl(cfg?.jellyfinLocalUrl || cfg?.url || '')
  );
  const apiKey = String(cfg?.jellyfinApiKey || cfg?.token || '').trim();
  if (!activeUrl || !apiKey) return [];

  const isSeries = item?.Type === 'Series';
  const endpoint = isSeries ? '/Items/RemoteSearch/Series' : '/Items/RemoteSearch/Movie';
  const searchInfo = { Name: cleanQuery };
  const parsedYear = Number(year);
  if (Number.isFinite(parsedYear) && parsedYear > 1900) {
    searchInfo.Year = parsedYear;
  }

  const res = await fetchWithTimeout(
    `${activeUrl}${endpoint}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Emby-Authorization': getEmbyAuthHeader(apiKey)
      },
      body: JSON.stringify({ SearchInfo: searchInfo })
    },
    10000
  );

  if (!res.ok) {
    throw new Error(`Jellyfin RemoteSearch failed (HTTP ${res.status}).`);
  }

  const results = await res.json();
  if (!Array.isArray(results)) return [];

  return results.slice(0, 12).map((entry, idx) => ({
    id: `jf-${entry.ProviderIds?.Tmdb || entry.ProviderIds?.Imdb || idx}`,
    name: entry.Name || cleanQuery,
    year: entry.ProductionYear || null,
    overview: entry.Overview || '',
    posterUrl: entry.ImageUrl || '',
    backdropUrl: entry.ImageUrl || '',
    providerIds: entry.ProviderIds || {},
    searchProviderName: entry.SearchProviderName || 'Jellyfin',
    rawResult: entry
  }));
};

const getJellyfinAuthContext = async (cfg, networkType = '') => {
  const activeUrl = await resolveActiveJellyfinUrl(cfg, networkType).catch(() =>
    normalizeServerUrl(cfg?.jellyfinLocalUrl || cfg?.url || '')
  );
  const apiKey = String(cfg?.jellyfinApiKey || cfg?.token || '').trim();
  if (!activeUrl || !apiKey) return null;
  return {
    activeUrl,
    apiKey,
    headers: {
      'X-Emby-Token': apiKey,
      'X-Emby-Authorization': getEmbyAuthHeader(apiKey)
    }
  };
};

export const applyJellyfinRemoteMatch = async (
  cfg,
  jellyfinItemId,
  candidate,
  networkType = '',
  replaceAllImages = true
) => {
  if (!jellyfinItemId || !candidate) return false;
  const ctx = await getJellyfinAuthContext(cfg, networkType);
  if (!ctx) return false;

  const payload = candidate.rawResult || {
    Name: candidate.name,
    ProductionYear: candidate.year || undefined,
    ProviderIds: candidate.providerIds || {},
    SearchProviderName: candidate.searchProviderName || 'TheMovieDb'
  };

  const applyRes = await fetchWithTimeout(
    `${ctx.activeUrl}/Items/RemoteSearch/Apply/${encodeURIComponent(jellyfinItemId)}?ReplaceAllImages=${replaceAllImages ? 'true' : 'false'}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...ctx.headers
      },
      body: JSON.stringify(payload)
    },
    10000
  );

  if (!applyRes.ok) return false;

  await fetchWithTimeout(
    `${ctx.activeUrl}/Items/${encodeURIComponent(jellyfinItemId)}/Refresh?MetadataRefreshMode=FullRefresh&ImageRefreshMode=FullRefresh&ReplaceAllMetadata=true&ReplaceAllImages=true`,
    {
      method: 'POST',
      headers: ctx.headers
    },
    10000
  ).catch(() => {});

  return true;
};

export const fetchJellyfinSingleItem = async (cfg, jellyfinItemId, networkType = '') => {
  if (!jellyfinItemId) return null;
  const ctx = await getJellyfinAuthContext(cfg, networkType);
  if (!ctx) return null;

  let userId = String(cfg?.userId || '').trim();
  if (!userId) {
    try {
      const usersRes = await fetchWithTimeout(`${ctx.activeUrl}/Users`, { headers: ctx.headers }, 6000);
      if (usersRes.ok) {
        const users = await usersRes.json();
        if (Array.isArray(users) && users[0]?.Id) {
          userId = users[0].Id;
        }
      }
    } catch {}
  }

  const endpoint = userId
    ? `${ctx.activeUrl}/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(jellyfinItemId)}?Fields=Overview,Genres,People,ImageTags,BackdropImageTags,ProductionYear,CommunityRating,OfficialRating`
    : `${ctx.activeUrl}/Items/${encodeURIComponent(jellyfinItemId)}?Fields=Overview,Genres,People,ImageTags,BackdropImageTags,ProductionYear,CommunityRating,OfficialRating`;

  const res = await fetchWithTimeout(endpoint, { headers: ctx.headers }, 8000);
  if (!res.ok) return null;
  const item = await res.json();
  if (!item?.Id) return null;

  const cacheBust = Date.now();
  const authQuery = `api_key=${encodeURIComponent(ctx.apiKey)}`;
  const primaryTag = item.ImageTags?.Primary;
  const backdropTag = item.BackdropImageTags?.[0];

  return {
    Name: item.Name || '',
    ProductionYear: item.ProductionYear || '',
    Overview: item.Overview || '',
    Genres: Array.isArray(item.Genres) ? item.Genres : [],
    CommunityRating: item.CommunityRating ? Number(item.CommunityRating.toFixed(1)) : 0,
    OfficialRating: item.OfficialRating || '',
    Cast: Array.isArray(item.People)
      ? item.People.filter((p) => p.Type === 'Actor').slice(0, 10).map((p) => p.Name)
      : [],
    PosterUrl: primaryTag
      ? `${ctx.activeUrl}/Items/${item.Id}/Images/Primary?tag=${primaryTag}&maxWidth=600&quality=90&${authQuery}&t=${cacheBust}`
      : '',
    BackdropUrl: backdropTag
      ? `${ctx.activeUrl}/Items/${item.Id}/Images/Backdrop/0?tag=${backdropTag}&maxWidth=1600&quality=85&${authQuery}&t=${cacheBust}`
      : ''
  };
};

export const refreshJellyfinAllLibraries = async (cfg, networkType = '') => {
  const ctx = await getJellyfinAuthContext(cfg, networkType);
  if (!ctx) return { ok: false, skipped: true };

  const res = await fetchWithTimeout(
    `${ctx.activeUrl}/Library/Refresh`,
    {
      method: 'POST',
      headers: ctx.headers
    },
    10000
  );
  if (!res.ok) {
    throw new Error(`Jellyfin /Library/Refresh failed (HTTP ${res.status}).`);
  }
  return { ok: true };
};

export const refreshJellyfinCategoryLibrary = async (
  cfg,
  collectionType = 'movies',
  networkType = ''
) => {
  const ctx = await getJellyfinAuthContext(cfg, networkType);
  if (!ctx) return { ok: false, skipped: true };

  const foldersRes = await fetchWithTimeout(
    `${ctx.activeUrl}/Library/MediaFolders`,
    {
      method: 'GET',
      headers: ctx.headers
    },
    8000
  );
  if (!foldersRes.ok) {
    throw new Error(`Jellyfin /Library/MediaFolders failed (HTTP ${foldersRes.status}).`);
  }
  const foldersJson = await foldersRes.json();
  const folders = Array.isArray(foldersJson?.Items)
    ? foldersJson.Items
    : Array.isArray(foldersJson)
      ? foldersJson
      : [];

  const targetFolder = folders.find(
    (f) => String(f?.CollectionType || '').toLowerCase() === String(collectionType).toLowerCase()
  );

  if (!targetFolder?.Id) {
    return await refreshJellyfinAllLibraries(cfg, networkType);
  }

  const refreshRes = await fetchWithTimeout(
    `${ctx.activeUrl}/Items/${encodeURIComponent(targetFolder.Id)}/Refresh?Recursive=true&MetadataRefreshMode=Default&ImageRefreshMode=Default`,
    {
      method: 'POST',
      headers: ctx.headers
    },
    10000
  );
  if (!refreshRes.ok) {
    throw new Error(`Jellyfin library refresh failed (HTTP ${refreshRes.status}).`);
  }
  return { ok: true, libraryId: targetFolder.Id, libraryName: targetFolder.Name || collectionType };
};
