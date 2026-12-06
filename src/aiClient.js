import {
  getArtworkBlobUrlFromDb,
  saveArtworkDataUrlToDb
} from './dbCache';
import { hasMessyMediaFilename } from './nasClient';

export const AI_WORKER_URL = 'https://plexfin.rashidirogers.workers.dev';
const AI_META_STORAGE_PREFIX = 'plexfin_ai_meta_';
const MAX_CONCURRENT_AI_REQUESTS = 2;

let activeRequests = 0;
const pendingTasks = [];
const queuedMetadataIds = new Set();
const queuedArtworkKeys = new Set();

const drainQueue = () => {
  while (activeRequests < MAX_CONCURRENT_AI_REQUESTS && pendingTasks.length > 0) {
    const task = pendingTasks.shift();
    activeRequests += 1;
    Promise.resolve()
      .then(task)
      .catch(() => {})
      .finally(() => {
        activeRequests = Math.max(0, activeRequests - 1);
        drainQueue();
      });
  }
};

const enqueueThrottledAiTask = (task) => {
  pendingTasks.push(task);
  drainQueue();
};

export const isMissingArtworkUrl = (url) =>
  !url || typeof url !== 'string' || url.startsWith('data:image/svg+xml');

export const needsAiMetadataFix = (item) => {
  if (!item || item._aiMetaApplied) return false;
  const hasMessyName =
    hasMessyMediaFilename(item.Name) || hasMessyMediaFilename(item.FileName || '');
  const missingOverview = !item.Overview || !String(item.Overview).trim();
  return hasMessyName || missingOverview;
};

export const getCachedAiMetadata = (itemId) => {
  if (!itemId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${AI_META_STORAGE_PREFIX}${itemId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const saveCachedAiMetadata = (itemId, data) => {
  if (!itemId || !data || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${AI_META_STORAGE_PREFIX}${itemId}`, JSON.stringify(data));
  } catch {
    // Ignore quota errors on metadata cache
  }
};

export const applyAiMetadataToItem = (item, data) => {
  if (!item || !data) return item;
  return {
    ...item,
    Name: data.cleanTitle || item.Name,
    ProductionYear: data.year || item.ProductionYear,
    Genres: Array.isArray(data.genres) && data.genres.length > 0 ? data.genres : item.Genres,
    Overview: data.synopsis || item.Overview,
    _aiMetaApplied: true
  };
};

export const hydrateItemsWithCachedAiMetadata = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) return items;
  return items.map((item) => {
    const cached = getCachedAiMetadata(item?.Id);
    return cached ? applyAiMetadataToItem(item, cached) : item;
  });
};

export const fetchAiCleanMetadata = async (item) => {
  const res = await fetch(`${AI_WORKER_URL}/api/ai/metadata`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: item.Name,
      fileName: item.FileName || item.RelativePath || item.Name,
      mediaType: item.Type || 'Movie',
      overview: item.Overview || ''
    })
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Metadata AI failed (HTTP ${res.status})`);
  }
  saveCachedAiMetadata(item.Id, data);
  return data;
};

export const fetchAndStoreAiArtwork = async (item, aspect = 'poster') => {
  const cleanAspect = aspect === 'poster' ? 'poster' : 'backdrop';
  const res = await fetch(`${AI_WORKER_URL}/api/ai/artwork`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: item.Name,
      mediaType: item.Type || 'Movie',
      genres: item.Genres || [],
      synopsis: item.Overview || '',
      aspect: cleanAspect
    })
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Artwork AI failed (HTTP ${res.status})`);
  }
  if (!data.imageDataUrl) {
    throw new Error('No imageDataUrl returned from Workers AI.');
  }
  const blobUrl = await saveArtworkDataUrlToDb(`ai:${cleanAspect}:${item.Id}`, data.imageDataUrl);
  return blobUrl || data.imageDataUrl;
};

export const enqueueAutoAiMetadata = (item, onResolved) => {
  if (!item?.Id || !needsAiMetadataFix(item)) return;

  const cached = getCachedAiMetadata(item.Id);
  if (cached) {
    onResolved?.(item.Id, cached);
    return;
  }

  if (queuedMetadataIds.has(item.Id)) return;
  queuedMetadataIds.add(item.Id);

  enqueueThrottledAiTask(async () => {
    try {
      const data = await fetchAiCleanMetadata(item);
      onResolved?.(item.Id, data);
    } catch {
      // Allow retry later if needed, or keep silent in background
    }
  });
};

export const enqueueAutoAiArtwork = (item, aspect = 'poster', onResolved, force = false) => {
  if (!item?.Id) return;
  const cleanAspect = aspect === 'poster' ? 'poster' : 'backdrop';
  const taskKey = `${item.Id}:${cleanAspect}`;
  if (!force && queuedArtworkKeys.has(taskKey)) return;
  queuedArtworkKeys.add(taskKey);

  enqueueThrottledAiTask(async () => {
    try {
      if (!force) {
        const existing = await getArtworkBlobUrlFromDb(`ai:${cleanAspect}:${item.Id}`);
        if (existing) {
          onResolved?.(item.Id, cleanAspect, existing);
          return;
        }
      }
      const artUrl = await fetchAndStoreAiArtwork(item, cleanAspect);
      if (artUrl) {
        onResolved?.(item.Id, cleanAspect, artUrl);
      }
    } catch {
      // Silent background fallback
    }
  });
};
