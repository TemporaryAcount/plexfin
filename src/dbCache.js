const DB_NAME = 'plexfin_db';
const DB_VERSION = 1;
const STORE_LIBRARY = 'library';
const STORE_METADATA = 'metadata';
const STORE_ARTWORK = 'artwork';

let dbPromise = null;

const openDb = () => {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_LIBRARY)) {
          db.createObjectStore(STORE_LIBRARY);
        }
        if (!db.objectStoreNames.contains(STORE_METADATA)) {
          db.createObjectStore(STORE_METADATA);
        }
        if (!db.objectStoreNames.contains(STORE_ARTWORK)) {
          db.createObjectStore(STORE_ARTWORK);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
};

const idbGet = async (storeName, key) => {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const idbSet = async (storeName, key, value) => {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};

// Strip transient blob: URLs before persisting library items to IndexedDB
const stripBlobUrls = (items = []) =>
  items.map((item) => ({
    ...item,
    PosterUrl: item.PosterUrl?.startsWith('blob:') ? item._fallbackPoster || '' : item.PosterUrl,
    BackdropUrl: item.BackdropUrl?.startsWith('blob:')
      ? item._fallbackBackdrop || ''
      : item.BackdropUrl
  }));

export const loadLibraryFromDb = async () => {
  const cached = await idbGet(STORE_LIBRARY, 'items');
  return Array.isArray(cached) ? cached : [];
};

export const saveLibraryToDb = async (items) => {
  await idbSet(STORE_LIBRARY, 'items', stripBlobUrls(items));
};

export const getMetadataFromDb = async (cacheKey) => {
  return await idbGet(STORE_METADATA, cacheKey);
};

export const saveMetadataToDb = async (cacheKey, meta) => {
  await idbSet(STORE_METADATA, cacheKey, meta);
};

export const getManualMatchFromDb = async (itemId) => {
  if (!itemId) return null;
  return await idbGet(STORE_METADATA, `manual:${itemId}`);
};

export const saveManualMatchToDb = async (itemId, meta) => {
  if (!itemId || !meta) return;
  await idbSet(STORE_METADATA, `manual:${itemId}`, { ...meta, manualMatch: true });
};

export const getJellyfinItemIdFromDb = async (mediaId) => {
  if (!mediaId) return '';
  const val = await idbGet(STORE_METADATA, `jf_id:${mediaId}`);
  return typeof val === 'string' ? val : '';
};

export const saveJellyfinItemIdToDb = async (mediaId, jellyfinItemId) => {
  if (!mediaId || !jellyfinItemId) return;
  await idbSet(STORE_METADATA, `jf_id:${mediaId}`, jellyfinItemId);
};

export const purgeStaleLibraryRecords = async (activeIds = []) => {
  const db = await openDb();
  if (!db) return;
  const validSet = new Set(activeIds);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_METADATA, 'readwrite');
      const store = tx.objectStore(STORE_METADATA);
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) return;
        const key = String(cursor.key || '');
        if (key.startsWith('manual:')) {
          const itemId = key.slice('manual:'.length);
          if (!validSet.has(itemId)) {
            cursor.delete();
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};

// In-memory map so we don't recreate objectURLs repeatedly for the same key
const activeBlobUrls = new Map();

export const getArtworkBlobUrlFromDb = async (artworkKey) => {
  if (!artworkKey) return '';
  if (activeBlobUrls.has(artworkKey)) return activeBlobUrls.get(artworkKey);
  const blob = await idbGet(STORE_ARTWORK, artworkKey);
  if (blob instanceof Blob) {
    const objUrl = URL.createObjectURL(blob);
    activeBlobUrls.set(artworkKey, objUrl);
    return objUrl;
  }
  return '';
};

export const saveArtworkBlobToDb = async (artworkKey, blob) => {
  if (!artworkKey || !(blob instanceof Blob)) return '';
  await idbSet(STORE_ARTWORK, artworkKey, blob);
  const prev = activeBlobUrls.get(artworkKey);
  if (prev) {
    try {
      URL.revokeObjectURL(prev);
    } catch {}
  }
  const objUrl = URL.createObjectURL(blob);
  activeBlobUrls.set(artworkKey, objUrl);
  return objUrl;
};

export const dataUrlToBlob = (dataUrl) => {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
};

export const saveArtworkDataUrlToDb = async (artworkKey, dataUrl) => {
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return '';
  return await saveArtworkBlobToDb(artworkKey, blob);
};

export const rehydrateLibraryArtworkFromDb = async (items = []) => {
  if (!Array.isArray(items) || items.length === 0) return items;
  return await Promise.all(
    items.map(async (item) => {
      if (!item?.Id) return item;
      const [posterUrl, backdropUrl] = await Promise.all([
        getArtworkBlobUrlFromDb(`ai:poster:${item.Id}`),
        getArtworkBlobUrlFromDb(`ai:backdrop:${item.Id}`)
      ]);
      if (!posterUrl && !backdropUrl) return item;
      return {
        ...item,
        ...(posterUrl ? { PosterUrl: posterUrl, _aiPosterApplied: true } : {}),
        ...(backdropUrl ? { BackdropUrl: backdropUrl, _aiBackdropApplied: true } : {})
      };
    })
  );
};

export const clearLibraryAndMetadataCache = async () => {
  for (const url of activeBlobUrls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  activeBlobUrls.clear();

  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_LIBRARY, STORE_METADATA, STORE_ARTWORK], 'readwrite');
      tx.objectStore(STORE_LIBRARY).clear();
      tx.objectStore(STORE_METADATA).clear();
      tx.objectStore(STORE_ARTWORK).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};
