import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { StatusBar, Style } from '@capacitor/status-bar';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import {
  Play,
  Info,
  Search,
  Home,
  Film,
  Tv,
  Settings,
  Check,
  X,
  ChevronDown,
  Volume2,
  Star,
  Wifi,
  Copy,
  CheckCircle2,
  Subtitles,
  Sparkles,
  RefreshCw,
  AlertCircle,
  FolderOpen,
  Palette,
  Bell,
  Sliders,
  Clock,
  Download,
  ArrowUpCircle
} from 'lucide-react';
import {
  applyJellyfinRemoteMatch,
  clearEndpointResolutionCache,
  connectToNas,
  DEFAULT_JELLYFIN_API_KEY,
  fetchSmbLibraryItems,
  fetchWebDavLibraryItems,
  fetchJellyfinLibraryItems,
  fetchJellyfinSingleItem,
  lookupJellyfinItemId,
  normalizeServerUrl,
  QUALITY_PRESETS,
  refreshJellyfinAllLibraries,
  refreshJellyfinCategoryLibrary,
  resolveActiveBaseUrlWithInfo,
  resolveActiveJellyfinUrl,
  searchJellyfinRemoteMatch,
  syncJellyfinWatched
} from './nasClient';
import {
  applyMetadataToItem,
  DEFAULT_TMDB_KEY,
  enqueueLazyMetadata,
  organizeMediaItems,
  resetMetadataQueueState
} from './metadataClient';
import {
  clearLibraryAndMetadataCache,
  loadLibraryFromDb,
  purgeStaleLibraryRecords,
  rehydrateLibraryArtworkFromDb,
  saveLibraryToDb
} from './dbCache';
import {
  AI_WORKER_URL,
  applyAiMetadataToItem,
  enqueueAutoAiArtwork,
  enqueueAutoAiMetadata,
  fetchAiCleanMetadata,
  fetchAndStoreAiArtwork,
  hydrateItemsWithCachedAiMetadata,
  isMissingArtworkUrl,
  needsAiMetadataFix
} from './aiClient';
import {
  DetailModal,
  EmptyLibraryState,
  PaginatedGrid,
  PaginatedRow
} from './components/LibraryViews';
import VideoPlayerModal from './VideoPlayerModal';

// ============================================================================
// APP VERSION (Bump this when releasing a new APK / OTA update)
// ============================================================================
const CURRENT_APP_VERSION = '1.3.17';

// ============================================================================
// 8 CONTRAST-VERIFIED THEMES (Dark & Light modes with guaranteed readability)
// ============================================================================
const THEMES = {
  plexAmber: {
    id: 'plexAmber',
    name: 'Plex Amber',
    tag: 'Signature Dark',
    isLight: false,
    bg: '#121417',
    surface: '#1b1f24',
    surfaceHover: '#252a31',
    inputBg: '#101215',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    textMuted: '#94a3b8',
    accent: '#e5a00d',
    accentHover: '#f5b324',
    accentText: '#0b0d0f',
    accentSoft: 'rgba(229, 160, 13, 0.16)',
    border: 'rgba(255, 255, 255, 0.10)',
    swatch: ['#121417', '#e5a00d']
  },
  jellyfinViolet: {
    id: 'jellyfinViolet',
    name: 'Jellyfin Violet',
    tag: 'Royal Dark',
    isLight: false,
    bg: '#100e1c',
    surface: '#1a172e',
    surfaceHover: '#24203d',
    inputBg: '#0c0a14',
    textPrimary: '#f8fafc',
    textSecondary: '#d8b4fe',
    textMuted: '#a78bfa',
    accent: '#a855f7',
    accentHover: '#c084fc',
    accentText: '#ffffff',
    accentSoft: 'rgba(168, 85, 247, 0.18)',
    border: 'rgba(216, 180, 254, 0.14)',
    swatch: ['#100e1c', '#a855f7']
  },
  midnightOled: {
    id: 'midnightOled',
    name: 'Midnight OLED',
    tag: 'Pure Black',
    isLight: false,
    bg: '#000000',
    surface: '#121214',
    surfaceHover: '#1c1c20',
    inputBg: '#080809',
    textPrimary: '#ffffff',
    textSecondary: '#d4d4d8',
    textMuted: '#a1a1aa',
    accent: '#38bdf8',
    accentHover: '#7dd3fc',
    accentText: '#04131c',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    border: 'rgba(255, 255, 255, 0.12)',
    swatch: ['#000000', '#38bdf8']
  },
  cinemaCrimson: {
    id: 'cinemaCrimson',
    name: 'Cinema Crimson',
    tag: 'Theater Dark',
    isLight: false,
    bg: '#140c0e',
    surface: '#211417',
    surfaceHover: '#2d1b20',
    inputBg: '#0d0709',
    textPrimary: '#fff1f2',
    textSecondary: '#fecdd3',
    textMuted: '#fda4af',
    accent: '#f43f5e',
    accentHover: '#fb7185',
    accentText: '#ffffff',
    accentSoft: 'rgba(244, 63, 94, 0.18)',
    border: 'rgba(254, 205, 211, 0.14)',
    swatch: ['#140c0e', '#f43f5e']
  },
  emeraldForest: {
    id: 'emeraldForest',
    name: 'Emerald Forest',
    tag: 'Deep Jade',
    isLight: false,
    bg: '#0b1411',
    surface: '#13221d',
    surfaceHover: '#1a2f28',
    inputBg: '#070e0c',
    textPrimary: '#ecfdf5',
    textSecondary: '#a7f3d0',
    textMuted: '#6ee7b7',
    accent: '#10b981',
    accentHover: '#34d399',
    accentText: '#041f16',
    accentSoft: 'rgba(16, 185, 129, 0.18)',
    border: 'rgba(167, 243, 208, 0.14)',
    swatch: ['#0b1411', '#10b981']
  },
  nordicFrost: {
    id: 'nordicFrost',
    name: 'Nordic Frost',
    tag: 'Arctic Slate',
    isLight: false,
    bg: '#181d27',
    surface: '#222937',
    surfaceHover: '#2c3547',
    inputBg: '#12161e',
    textPrimary: '#eceff4',
    textSecondary: '#d8dee9',
    textMuted: '#9aa7bd',
    accent: '#88c0d0',
    accentHover: '#9fd0de',
    accentText: '#11161d',
    accentSoft: 'rgba(136, 192, 208, 0.18)',
    border: 'rgba(216, 222, 233, 0.14)',
    swatch: ['#181d27', '#88c0d0']
  },
  sunsetCopper: {
    id: 'sunsetCopper',
    name: 'Sunset Copper',
    tag: 'Warm Espresso',
    isLight: false,
    bg: '#17110d',
    surface: '#241b15',
    surfaceHover: '#30241c',
    inputBg: '#100b08',
    textPrimary: '#fff7ed',
    textSecondary: '#fed7aa',
    textMuted: '#fdba74',
    accent: '#f97316',
    accentHover: '#fb923c',
    accentText: '#140802',
    accentSoft: 'rgba(249, 115, 22, 0.18)',
    border: 'rgba(254, 215, 170, 0.14)',
    swatch: ['#17110d', '#f97316']
  },
  daylightStudio: {
    id: 'daylightStudio',
    name: 'Daylight Studio',
    tag: 'Crisp Light',
    isLight: true,
    bg: '#f1f5f9',
    surface: '#ffffff',
    surfaceHover: '#e2e8f0',
    inputBg: '#f8fafc',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    accent: '#d97706',
    accentHover: '#b45309',
    accentText: '#ffffff',
    accentSoft: 'rgba(217, 119, 6, 0.12)',
    border: 'rgba(15, 23, 42, 0.12)',
    swatch: ['#f1f5f9', '#d97706']
  }
};

// ============================================================================
// FALLBACK ARTWORK (ONLY USED IF A NAS ITEM HAS NO POSTER/BACKDROP IMAGE)
// ============================================================================
const escapeSvg = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const createFallbackPoster = (title, year) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600">
    <rect width="400" height="600" fill="#1b1f24"/>
    <text x="28" y="490" fill="#ffffff" font-family="system-ui, sans-serif" font-size="26" font-weight="900">${escapeSvg(
      title.slice(0, 22).toUpperCase()
    )}</text>
    <text x="28" y="530" fill="#e5a00d" font-family="monospace" font-size="14" font-weight="700">${year || ''} • NAS</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const createFallbackBackdrop = (title) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
    <rect width="1280" height="720" fill="#121417"/>
    <text x="1220" y="680" text-anchor="end" fill="#ffffff" fill-opacity="0.12" font-family="system-ui, sans-serif" font-size="64" font-weight="900">${escapeSvg(
      title.toUpperCase()
    )}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

// ============================================================================
// UTILITY FUNCTIONS & STORAGE HELPERS
// ============================================================================
const formatRuntime = (ticks) => {
  if (!ticks) return '';
  const totalMinutes = Math.round(ticks / 600000000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
};

const DEFAULT_NAS_CONFIG = {
  mode: 'disconnected',
  protocol: 'webdav',
  serverName: 'UGREEN NAS',
  url: 'http://100.79.147.207:5005',
  remoteUrl: '',
  username: '',
  password: '',
  token: '',
  userId: '',
  moviesFolder: 'arr-stack-data/Data/Media/movies',
  showsFolder: 'arr-stack-data/Data/Media/tv',
  tmdbApiKey: DEFAULT_TMDB_KEY,
  jellyfinLocalUrl: 'http://192.168.68.71:8096',
  jellyfinRemoteUrl: 'http://100.79.147.207:8096',
  jellyfinApiKey: DEFAULT_JELLYFIN_API_KEY,
  remoteQuality: '720p',
  rememberLogin: true,
  lastConnectedAt: ''
};

const loadStoredJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      fallback &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback)
    ) {
      return { ...fallback, ...parsed };
    }
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

// ============================================================================
// MAIN APPLICATION COMPONENT
// ============================================================================
export default function App() {
  // Active Navigation Tab ('home' | 'movies' | 'shows' | 'settings')
  const [activeTab, setActiveTab] = useState('home');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [selectedItem, setSelectedItem] = useState(null);
  const [playingItem, setPlayingItem] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [networkType, setNetworkType] = useState(() => {
    const conn = typeof navigator !== 'undefined' ? navigator.connection : null;
    if (conn?.type === 'cellular') return 'cellular';
    return 'wifi';
  });

  // Active Theme State (Persisted)
  const [themeId, setThemeId] = useState(() => loadStoredJson('plexfin_theme', 'plexAmber'));
  const theme = THEMES[themeId] || THEMES.plexAmber;
  useEffect(() => {
    try {
      localStorage.setItem('plexfin_theme', JSON.stringify(themeId));
    } catch {}
  }, [themeId]);

  // UGREEN NAS Connection & Folder Paths (Persisted - saved localStorage always wins)
  const [nasConfig, setNasConfig] = useState(() =>
    loadStoredJson('plexfin_nas', DEFAULT_NAS_CONFIG)
  );

  useEffect(() => {
    try {
      const toPersist = nasConfig.rememberLogin
        ? nasConfig
        : { ...nasConfig, password: '', token: '' };
      localStorage.setItem('plexfin_nas', JSON.stringify(toPersist));
    } catch {}
  }, [nasConfig]);

  // Form inputs in Settings
  const [formProtocol, setFormProtocol] = useState(nasConfig.protocol || 'auto');
  const [formUrl, setFormUrl] = useState(nasConfig.url);
  const [formRemoteUrl, setFormRemoteUrl] = useState(nasConfig.remoteUrl || '');
  const [formUser, setFormUser] = useState(nasConfig.username);
  const [formPass, setFormPass] = useState(nasConfig.password || '');
  const [formMoviesDir, setFormMoviesDir] = useState(nasConfig.moviesFolder);
  const [formShowsDir, setFormShowsDir] = useState(nasConfig.showsFolder);
  const [formTmdbKey, setFormTmdbKey] = useState(nasConfig.tmdbApiKey || DEFAULT_TMDB_KEY);
  const [rememberLogin, setRememberLogin] = useState(nasConfig.rememberLogin !== false);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState('');

  // Persisted Watch State (ProgressPercent, Watched, lastPositionSec)
  const [watchState, setWatchState] = useState(() => loadStoredJson('plexfin_watch_state', {}));
  useEffect(() => {
    try {
      localStorage.setItem('plexfin_watch_state', JSON.stringify(watchState));
    } catch {}
  }, [watchState]);

  // Auto-Watcher & Library Sync States (disabled by default to avoid background lag)
  const [autoWatchEnabled, setAutoWatchEnabled] = useState(false);
  const [watchIntervalSec, setWatchIntervalSec] = useState(300);
  const [scanningFolders, setScanningFolders] = useState(false);
  const [lastCheckedTime, setLastCheckedTime] = useState('Cached');
  const [newArrivalBanner, setNewArrivalBanner] = useState(null);

  // Playback Preferences (Persisted)
  const [playbackPrefs, setPlaybackPrefs] = useState(() =>
    loadStoredJson('plexfin_playback', {
      directPlay: true,
      autoNextEpisode: true,
      defaultAudio: 'Original Track',
      defaultSubtitles: 'English [SRT]'
    })
  );
  useEffect(() => {
    try {
      localStorage.setItem('plexfin_playback', JSON.stringify(playbackPrefs));
    } catch {}
  }, [playbackPrefs]);

  // Auto-Fix Missing Metadata & Art (AI) Toggle (Enabled by default)
  const [autoAiFixEnabled, setAutoAiFixEnabled] = useState(() => {
    try {
      const saved = localStorage.getItem('plexfin_auto_ai_fix');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('plexfin_auto_ai_fix', String(autoAiFixEnabled));
    } catch {}
  }, [autoAiFixEnabled]);

  // Cached Media Library State (Hydrated instantly from IndexedDB with zero network blocking)
  const [items, setItems] = useState([]);
  const [libraryHydrated, setLibraryHydrated] = useState(false);

  useEffect(() => {
    let mounted = true;
    loadLibraryFromDb().then(async (cached) => {
      if (!mounted) return;
      if (cached && cached.length > 0) {
        const withAiMeta = hydrateItemsWithCachedAiMetadata(cached);
        const withAiArt = await rehydrateLibraryArtworkFromDb(withAiMeta);
        if (!mounted) return;
        setItems(organizeMediaItems(withAiArt));
      }
      setLibraryHydrated(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!libraryHydrated) return undefined;
    const timer = setTimeout(() => {
      saveLibraryToDb(items);
    }, 450);
    return () => clearTimeout(timer);
  }, [items, libraryHydrated]);

  // ==========================================================================
  // OTA UPDATE SYSTEM (REAL MANIFEST CHECK + RELEASE NOTES POP-UP)
  // ==========================================================================
  const OTA_MANIFEST_URL = 'https://plexfin.rashidirogers.workers.dev/plexfin-ota.json';
  const [otaConfig, setOtaConfig] = useState(() => {
    const saved = loadStoredJson('plexfin_ota_config', null);
    if (!saved || typeof saved !== 'object') {
      return { channel: 'Stable', autoCheck: true };
    }
    return {
      channel: saved.channel || 'Stable',
      autoCheck: typeof saved.autoCheck === 'boolean' ? saved.autoCheck : true
    };
  });
  useEffect(() => {
    try {
      localStorage.setItem('plexfin_ota_config', JSON.stringify(otaConfig));
    } catch {}
  }, [otaConfig]);

  const [pendingOtaUpdate, setPendingOtaUpdate] = useState(null);
  const [otaModalOpen, setOtaModalOpen] = useState(false);
  const [otaStatusMessage, setOtaStatusMessage] = useState('');
  const [otaStatusIsError, setOtaStatusIsError] = useState(false);
  const [checkingOta, setCheckingOta] = useState(false);
  const [lastOtaCheck, setLastOtaCheck] = useState('Never');
  const [otaUpdating, setOtaUpdating] = useState(false);
  const [otaDownloadProgress, setOtaDownloadProgress] = useState(0);
  const [otaDownloadStatus, setOtaDownloadStatus] = useState('');
  const [otaDownloadError, setOtaDownloadError] = useState('');

  // Manifest Generator (to publish updates from your PC to the phone app)
  const [showManifestBuilder, setShowManifestBuilder] = useState(false);
  const [manifestDraft, setManifestDraft] = useState({
    version: '1.3.0',
    channel: 'Stable',
    bundleUrl: 'https://plexfin.rashidirogers.workers.dev/plexfin-bundle.zip',
    notes: '• Added new features and bug fixes',
    mandatory: false
  });
  const [copiedManifest, setCopiedManifest] = useState(false);

  const generatedManifestJson = useMemo(
    () =>
      JSON.stringify(
        {
          version: manifestDraft.version.trim().replace(/^v/i, '') || '1.3.0',
          channel: manifestDraft.channel,
          mandatory: manifestDraft.mandatory,
          bundleUrl: manifestDraft.bundleUrl.trim(),
          notes: manifestDraft.notes.trim()
        },
        null,
        2
      ),
    [manifestDraft]
  );

  // Check remote OTA manifest URL
  const handleCheckOtaUpdate = useCallback(
    async (silent = false) => {
      const url = OTA_MANIFEST_URL;

      if (!silent) setCheckingOta(true);
      setOtaStatusMessage('');
      setOtaStatusIsError(false);

      try {
        const cacheBuster = url.includes('?') ? `&t=${Date.now()}` : `?t=${Date.now()}`;
        const res = await fetch(`${url}${cacheBuster}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);

        let manifest;
        try {
          manifest = await res.json();
        } catch {
          throw new Error('Response is not valid JSON. Make sure the URL points to a raw plexfin-ota.json file.');
        }

        const remoteVersion = String(manifest.version || '').replace(/^v/i, '');
        if (!remoteVersion) {
          throw new Error('Invalid OTA manifest: missing "version" field.');
        }

        setLastOtaCheck(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        );

        if (remoteVersion !== CURRENT_APP_VERSION) {
          setPendingOtaUpdate({
            version: remoteVersion,
            channel: manifest.channel || otaConfig.channel,
            notes: manifest.notes || 'New version available.',
            apkUrl: manifest.apkUrl || '',
            bundleUrl: manifest.bundleUrl || '',
            checksum: manifest.checksum || '',
            mandatory: Boolean(manifest.mandatory)
          });
          setOtaModalOpen(true);
        } else if (!silent) {
          setOtaStatusIsError(false);
          setOtaStatusMessage(`Plexfin v${CURRENT_APP_VERSION} is up to date.`);
        }
      } catch (err) {
        if (!silent) {
          setOtaStatusIsError(true);
          setOtaStatusMessage(
            `Update check failed: ${err.message || 'Network error'}. Verify the URL is reachable.`
          );
        }
      } finally {
        if (!silent) setCheckingOta(false);
      }
    },
    [otaConfig.channel]
  );

  // Track Wi-Fi vs. Cellular network status via @capacitor/network
  useEffect(() => {
    let listenerHandle = null;
    const updateFromStatus = (status) => {
      if (!status) return;
      const next =
        status.connectionType === 'cellular'
          ? 'cellular'
          : status.connectionType === 'wifi'
          ? 'wifi'
          : status.connected
          ? 'wifi'
          : 'none';
      setNetworkType((prev) => {
        if (prev !== next) clearEndpointResolutionCache();
        return next;
      });
    };

    (async () => {
      try {
        const status = await Network.getStatus();
        updateFromStatus(status);
        listenerHandle = await Network.addListener('networkStatusChange', updateFromStatus);
      } catch {
        // Fallback for desktop browser
      }
    })();

    return () => {
      if (listenerHandle?.remove) {
        try {
          listenerHandle.remove();
        } catch {}
      }
    };
  }, []);

  // Pre-warm active WebDAV & Jellyfin endpoints in background so Play starts with 0ms probe delay
  useEffect(() => {
    if (nasConfig.mode === 'webdav' && nasConfig.remoteUrl) {
      resolveActiveBaseUrlWithInfo(nasConfig, networkType).catch(() => {});
    }
    if ((nasConfig.jellyfinLocalUrl || nasConfig.jellyfinRemoteUrl) && nasConfig.jellyfinApiKey) {
      resolveActiveJellyfinUrl(nasConfig, networkType).catch(() => {});
    }
  }, [nasConfig.mode, nasConfig.url, nasConfig.remoteUrl, nasConfig.jellyfinLocalUrl, nasConfig.jellyfinRemoteUrl, nasConfig.jellyfinApiKey, networkType, selectedItem?.Id]);

  // Configure edge-to-edge StatusBar, notify CapacitorUpdater on boot + auto-check OTA manifest
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      (async () => {
        try {
          await StatusBar.setOverlaysWebView({ overlay: true });
          await StatusBar.setStyle({ style: Style.Dark });
          await StatusBar.setBackgroundColor({ color: '#070B14' });
        } catch {}
      })();
      CapacitorUpdater.notifyAppReady().catch(() => {});
    }
    if (otaConfig.autoCheck) {
      handleCheckOtaUpdate(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Triggered when user taps "Install Update" in the Release Notes pop-up
  const handleApplyOtaUpdate = async () => {
    if (!pendingOtaUpdate || otaUpdating) return;
    const bundleUrl = (pendingOtaUpdate.bundleUrl || '').trim();
    if (!bundleUrl) {
      setOtaDownloadError('Update manifest is missing a bundleUrl.');
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      setOtaDownloadError('In-app OTA bundle updates can only be installed inside the Android app.');
      return;
    }

    setOtaUpdating(true);
    setOtaDownloadError('');
    setOtaDownloadProgress(0);
    setOtaDownloadStatus('Downloading update... 0%');

    let listenerHandle = null;
    try {
      listenerHandle = await CapacitorUpdater.addListener('download', (event) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(event?.percent || 0))));
        setOtaDownloadProgress(pct);
        setOtaDownloadStatus(pct >= 100 ? 'Applying update...' : `Downloading update... ${pct}%`);
      });

      const downloadOpts = {
        url: bundleUrl,
        version: pendingOtaUpdate.version
      };
      if (pendingOtaUpdate.checksum) {
        downloadOpts.checksum = pendingOtaUpdate.checksum;
      }
      const downloadedBundle = await CapacitorUpdater.download(downloadOpts);

      setOtaDownloadProgress(100);
      setOtaDownloadStatus('Applying update...');
      await CapacitorUpdater.set(downloadedBundle);
    } catch (err) {
      const detail =
        [err?.message, err?.errorMessage, err?.code].filter(Boolean).join('\n') ||
        (typeof err === 'string' ? err : JSON.stringify(err));
      setOtaDownloadError(detail);
      setOtaDownloadStatus('');
      setOtaUpdating(false);
    } finally {
      if (listenerHandle?.remove) {
        try {
          await listenerHandle.remove();
        } catch {}
      }
    }
  };

  const copyManifestJson = () => {
    navigator.clipboard?.writeText(generatedManifestJson);
    setCopiedManifest(true);
    setTimeout(() => setCopiedManifest(false), 2500);
  };

  // Collapsible Settings sections (always start collapsed on page load)
  const [nasSectionOpen, setNasSectionOpen] = useState(false);
  const [jellyfinSectionOpen, setJellyfinSectionOpen] = useState(false);

  // Navigation history for Android hardware back button
  const tabHistoryRef = useRef([]);

  // Reset genre filter when switching tabs
  const handleSwitchTab = useCallback((tabId) => {
    setActiveTab((prev) => {
      if (prev !== tabId) {
        tabHistoryRef.current.push(prev);
        if (tabHistoryRef.current.length > 20) {
          tabHistoryRef.current.shift();
        }
      }
      return tabId;
    });
    setSelectedGenre('All');
  }, []);

  useEffect(() => {
    window.__plexfinHandleBack = () => {
      if (otaModalOpen) {
        setOtaModalOpen(false);
        return true;
      }
      if (playingItem) {
        setPlayingItem(null);
        return true;
      }
      if (selectedItem) {
        setSelectedItem(null);
        return true;
      }
      if (searchQuery.trim() !== '') {
        setSearchQuery('');
        return true;
      }
      if (tabHistoryRef.current.length > 0) {
        const prevTab = tabHistoryRef.current.pop();
        if (prevTab) {
          setActiveTab(prevTab);
          setSelectedGenre('All');
          return true;
        }
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        setSelectedGenre('All');
        return true;
      }
      return false;
    };
    return () => {
      delete window.__plexfinHandleBack;
    };
  }, [otaModalOpen, playingItem, selectedItem, searchQuery, activeTab]);

  // Helper to resolve full NAS file path for any item
  const getResolvedNasPath = useCallback(
    (item) => {
      const baseFolder =
        item.FolderType === 'movies' ? nasConfig.moviesFolder : nasConfig.showsFolder;
      const cleanBase = baseFolder.replace(/\/$/, '');
      return `${cleanBase}/${item.FileName || item.Name}`;
    },
    [nasConfig.moviesFolder, nasConfig.showsFolder]
  );

  // ==========================================================================
  // UNIFIED NAS LIBRARY FETCH & FOLDER WATCHER (WEBDAV + JELLYFIN)
  // ==========================================================================
  const applyWatchState = useCallback(
    (mapped) =>
      mapped.map((m) => {
        const saved = watchState[m.Id];
        if (!saved) return m;
        return {
          ...m,
          ProgressPercent: saved.ProgressPercent ?? m.ProgressPercent,
          Watched: saved.Watched ?? m.Watched,
          LastPositionSec: saved.lastPositionSec ?? 0
        };
      }),
    [watchState]
  );

  const syncNasLibrary = useCallback(
    async (cfg, isAutoPoll = false) => {
      if (cfg.mode !== 'smb' && cfg.mode !== 'jellyfin' && cfg.mode !== 'webdav') return;
      if (cfg.mode === 'jellyfin' && (!cfg.token || !cfg.userId)) return;

      if (!isAutoPoll) setScanningFolders(true);
      try {
        let rawMapped = null;
        const hasJellyfinApi =
          Boolean((cfg.jellyfinApiKey || '').trim() || (cfg.token && cfg.userId)) &&
          Boolean((cfg.jellyfinLocalUrl || '').trim() || (cfg.jellyfinRemoteUrl || '').trim() || cfg.mode === 'jellyfin');

        if (hasJellyfinApi) {
          try {
            rawMapped = await fetchJellyfinLibraryItems(cfg, {
              appVersion: CURRENT_APP_VERSION,
              createFallbackPoster,
              createFallbackBackdrop
            });
          } catch {
            // Fall back to WebDAV / SMB filename scraping if Jellyfin is unreachable
            rawMapped = null;
          }
        }

        if (!rawMapped || rawMapped.length === 0) {
          if (cfg.mode === 'smb') {
            rawMapped = await fetchSmbLibraryItems(cfg, {
              createFallbackPoster,
              createFallbackBackdrop
            });
          } else if (cfg.mode === 'webdav') {
            rawMapped = await fetchWebDavLibraryItems(cfg, {
              createFallbackPoster,
              createFallbackBackdrop
            });
          } else {
            rawMapped = rawMapped || [];
          }
        }

        const mapped = organizeMediaItems(applyWatchState(rawMapped));
        resetMetadataQueueState();

        setItems((prev) => {
          const prevById = new Map(prev.map((p) => [p.Id, p]));
          const prevIds = new Set(prev.map((p) => p.Id));
          const newlyFound = mapped.filter((m) => !prevIds.has(m.Id));
          const merged = mapped.map((m) => {
            const old = prevById.get(m.Id);
            const isNew = newlyFound.some((n) => n.Id === m.Id) && prev.length > 0;
            // Preserve manualMatch or previously fetched remote metadata
            if (old && old.manualMatch) {
              return {
                ...m,
                Name: old.Name || m.Name,
                ProductionYear: old.ProductionYear || m.ProductionYear,
                Overview: old.Overview || m.Overview,
                CommunityRating: old.CommunityRating || m.CommunityRating,
                OfficialRating: old.OfficialRating || m.OfficialRating,
                Genres: old.Genres?.length ? old.Genres : m.Genres,
                PosterUrl: old.PosterUrl || m.PosterUrl,
                BackdropUrl: old.BackdropUrl || m.BackdropUrl,
                Episodes: old.Episodes || m.Episodes,
                Seasons: old.Seasons || m.Seasons,
                manualMatch: true,
                _metaResolved: true,
                IsNew: isNew
              };
            }
            if (old && old.PosterUrl && !old.PosterUrl.startsWith('data:image/svg+xml') && !old.PosterUrl.startsWith('blob:')) {
              return {
                ...m,
                Name: old.Name || m.Name,
                ProductionYear: old.ProductionYear || m.ProductionYear,
                Overview: old.Overview || m.Overview,
                CommunityRating: old.CommunityRating || m.CommunityRating,
                OfficialRating: old.OfficialRating || m.OfficialRating,
                Genres: old.Genres?.length ? old.Genres : m.Genres,
                PosterUrl: old.PosterUrl,
                BackdropUrl: old.BackdropUrl || m.BackdropUrl,
                _metaResolved: old._metaResolved,
                IsNew: isNew
              };
            }
            return isNew ? { ...m, IsNew: true } : m;
          });
          if (newlyFound.length > 0 && prev.length > 0) {
            setNewArrivalBanner(`Added "${newlyFound[0].Name}" from NAS`);
          }
          const hydratedMerged = hydrateItemsWithCachedAiMetadata(merged);
          // Persist latest scan & purge any stale records no longer on NAS
          saveLibraryToDb(hydratedMerged);
          purgeStaleLibraryRecords(hydratedMerged.map((x) => x.Id));
          rehydrateLibraryArtworkFromDb(hydratedMerged).then((withArt) => {
            setItems((curr) =>
              curr.map((x) => {
                const match = withArt.find((w) => w.Id === x.Id);
                if (!match) return x;
                return {
                  ...x,
                  ...(match._aiPosterApplied ? { PosterUrl: match.PosterUrl, _aiPosterApplied: true } : {}),
                  ...(match._aiBackdropApplied ? { BackdropUrl: match.BackdropUrl, _aiBackdropApplied: true } : {})
                };
              })
            );
          });
          return hydratedMerged;
        });

        setLastCheckedTime(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );

        return mapped.length;
      } catch (err) {
        if (!isAutoPoll) {
          setConnectionError(err.message || 'Failed to sync NAS folders.');
        }
        return null;
      } finally {
        setScanningFolders(false);
      }
    },
    [applyWatchState]
  );

  const applyAiMetaFixCallback = useCallback((itemId, aiMeta) => {
    setItems((prev) => prev.map((x) => (x.Id === itemId ? applyAiMetadataToItem(x, aiMeta) : x)));
    setSelectedItem((prev) =>
      prev && prev.Id === itemId ? applyAiMetadataToItem(prev, aiMeta) : prev
    );
  }, []);

  const applyAiArtFixCallback = useCallback((itemId, aspect, artUrl) => {
    const patch =
      aspect === 'poster'
        ? { PosterUrl: artUrl, _aiPosterApplied: true }
        : { BackdropUrl: artUrl, _aiBackdropApplied: true };
    setItems((prev) => prev.map((x) => (x.Id === itemId ? { ...x, ...patch } : x)));
    setSelectedItem((prev) => (prev && prev.Id === itemId ? { ...prev, ...patch } : prev));
  }, []);

  const triggerAutoAiForItem = useCallback(
    (targetItem, includeBackdrop = false) => {
      if (!autoAiFixEnabled || !targetItem?.Id) return;
      if (needsAiMetadataFix(targetItem)) {
        enqueueAutoAiMetadata(targetItem, applyAiMetaFixCallback);
      }
      if (isMissingArtworkUrl(targetItem.PosterUrl)) {
        enqueueAutoAiArtwork(targetItem, 'poster', applyAiArtFixCallback);
      }
      if (includeBackdrop && isMissingArtworkUrl(targetItem.BackdropUrl)) {
        enqueueAutoAiArtwork(targetItem, 'backdrop', applyAiArtFixCallback);
      }
    },
    [autoAiFixEnabled, applyAiMetaFixCallback, applyAiArtFixCallback]
  );

  // Lazy viewport-driven metadata & local NAS artwork handler
  const handleRequestMetadata = useCallback(
    (targetItem) => {
      enqueueLazyMetadata(targetItem, {
        tmdbToken: nasConfig.tmdbApiKey || DEFAULT_TMDB_KEY,
        nasConfig,
        onResolved: (itemId, meta) => {
          setItems((prev) =>
            prev.map((x) => (x.Id === itemId ? applyMetadataToItem(x, meta) : x))
          );
          setSelectedItem((prev) =>
            prev && prev.Id === itemId ? applyMetadataToItem(prev, meta) : prev
          );
        }
      });
      triggerAutoAiForItem(targetItem, false);
    },
    [nasConfig, triggerAutoAiForItem]
  );

  const handleArtworkImageError = useCallback(
    (targetItem, aspect = 'poster') => {
      if (!autoAiFixEnabled || !targetItem?.Id) return;
      enqueueAutoAiArtwork(targetItem, aspect, applyAiArtFixCallback);
    },
    [autoAiFixEnabled, applyAiArtFixCallback]
  );

  const handleSelectItem = useCallback(
    (item) => {
      if (item.IsNew) {
        setItems((prev) =>
          prev.map((x) => (x.Id === item.Id ? { ...x, IsNew: false } : x))
        );
      }
      const nextItem = { ...item, IsNew: false };
      setSelectedItem(nextItem);
      triggerAutoAiForItem(nextItem, true);
    },
    [triggerAutoAiForItem]
  );

  // Trigger manual NAS folder scan
  const [refreshingScope, setRefreshingScope] = useState('');

  const handleManualFolderScan = async () => {
    if (
      nasConfig.mode === 'smb' ||
      nasConfig.mode === 'webdav' ||
      (nasConfig.mode === 'jellyfin' && nasConfig.token)
    ) {
      await syncNasLibrary(nasConfig, false);
    } else {
      setActiveTab('settings');
      setNewArrivalBanner('Connect your UGREEN NAS in Settings to load your shows and movies.');
    }
  };

  const handleRefreshAllLibraries = async () => {
    if (refreshingScope) return;
    setRefreshingScope('all');
    try {
      await refreshJellyfinAllLibraries(nasConfig, networkType).catch(() => {});
      await syncNasLibrary(nasConfig, false);
      setNewArrivalBanner('All libraries refreshed!');
    } catch (err) {
      setNewArrivalBanner(err?.message || 'Failed to refresh all libraries.');
    } finally {
      setRefreshingScope('');
    }
  };

  const handleRefreshCategoryLibrary = async (tabType) => {
    if (refreshingScope) return;
    const scope = tabType === 'movies' ? 'movies' : 'shows';
    setRefreshingScope(scope);
    try {
      await refreshJellyfinCategoryLibrary(
        nasConfig,
        scope === 'movies' ? 'movies' : 'tvshows',
        networkType
      ).catch(() => {});
      await syncNasLibrary(nasConfig, false);
      setNewArrivalBanner(
        scope === 'movies' ? 'Movies library refreshed!' : 'TV Shows library refreshed!'
      );
    } catch (err) {
      setNewArrivalBanner(err?.message || `Failed to refresh ${scope} library.`);
    } finally {
      setRefreshingScope('');
    }
  };

  // Automatic Background Folder Watcher Interval
  useEffect(() => {
    if (!autoWatchEnabled) return;
    if (
      nasConfig.mode !== 'smb' &&
      nasConfig.mode !== 'webdav' &&
      (nasConfig.mode !== 'jellyfin' || !nasConfig.token)
    ) {
      return;
    }

    const timer = setInterval(() => {
      syncNasLibrary(nasConfig, true);
    }, watchIntervalSec * 1000);

    return () => clearInterval(timer);
  }, [autoWatchEnabled, watchIntervalSec, nasConfig, syncNasLibrary]);

  // Connect / Save UGREEN NAS Settings (WebDAV or Jellyfin, with Auto-Detect)
  const handleConnectNas = async (e) => {
    e.preventDefault();
    setConnecting(true);
    setConnectionError('');

    const updatedFolders = {
      moviesFolder: formMoviesDir.trim() || '/Movies',
      showsFolder: formShowsDir.trim() || '/TV Shows'
    };

    try {
      const effectivePassword = formPass || nasConfig.password || '';
      const connectedCfg = await connectToNas({
        url: formUrl,
        username: formUser,
        password: effectivePassword,
        protocol: formProtocol,
        existingToken: nasConfig.url === formUrl.trim().replace(/\/+$/, '') ? nasConfig.token : '',
        existingUserId: nasConfig.url === formUrl.trim().replace(/\/+$/, '') ? nasConfig.userId : '',
        ...updatedFolders,
        appVersion: CURRENT_APP_VERSION
      });

      const finalCfg = {
        ...connectedCfg,
        remoteUrl: normalizeServerUrl(formRemoteUrl),
        tmdbApiKey: formTmdbKey.trim(),
        rememberLogin
      };

      setNasConfig(finalCfg);
      setFormUrl(finalCfg.url);
      setFormRemoteUrl(finalCfg.remoteUrl || '');
      setFormProtocol(finalCfg.protocol);
      const count = await syncNasLibrary(finalCfg, false);
      const modeLabel =
        finalCfg.mode === 'smb' ? 'SMB' : finalCfg.mode === 'webdav' ? 'WebDAV' : 'Jellyfin';
      setNewArrivalBanner(
        count !== null
          ? `Connected via ${modeLabel} • Loaded ${count} media items`
          : `Connected to ${finalCfg.serverName} (${modeLabel})`
      );
      setActiveTab('home');
    } catch (err) {
      const msg = err.message || 'Failed to connect to NAS.';
      setConnectionError(
        msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Aborted')
          ? `Could not reach ${formUrl.trim()}. Check that your device is on the same Wi-Fi/Tailscale network and the server port is open.`
          : msg
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectNas = () => {
    setNasConfig((prev) => ({
      ...prev,
      mode: 'disconnected',
      token: '',
      userId: '',
      password: prev.rememberLogin ? prev.password : ''
    }));
    setConnectionError('');
    setNewArrivalBanner('Disconnected from NAS.');
  };

  const handleClearCacheAndRescan = async () => {
    await clearLibraryAndMetadataCache();
    resetMetadataQueueState();
    setItems([]);
    setSelectedItem(null);
    setNewArrivalBanner('Cache cleared — rebuilding library...');

    if (
      nasConfig.mode === 'smb' ||
      nasConfig.mode === 'webdav' ||
      (nasConfig.mode === 'jellyfin' && nasConfig.token)
    ) {
      await syncNasLibrary(nasConfig, false);
    }
  };

  // Filtered Lists & Genres
  const featuredItem = useMemo(() => items.find((i) => i.Featured) || items[0], [items]);
  const continueWatching = useMemo(
    () => items.filter((i) => i.ProgressPercent > 0 && i.ProgressPercent < 95),
    [items]
  );
  const moviesList = useMemo(() => items.filter((i) => i.Type === 'Movie'), [items]);
  const showsList = useMemo(
    () => items.filter((i) => i.Type === 'Series' || i.Type === 'Episode'),
    [items]
  );

  const activeCategoryItems = activeTab === 'movies' ? moviesList : showsList;
  const availableGenres = useMemo(() => {
    const set = new Set(['All']);
    activeCategoryItems.forEach((item) => {
      item.Genres?.forEach((g) => set.add(g));
    });
    return Array.from(set);
  }, [activeCategoryItems]);

  const filteredGridItems = useMemo(() => {
    if (selectedGenre === 'All') return activeCategoryItems;
    return activeCategoryItems.filter((item) => item.Genres?.includes(selectedGenre));
  }, [activeCategoryItems, selectedGenre]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (i) =>
        i.Name.toLowerCase().includes(q) ||
        i.Genres?.some((g) => g.toLowerCase().includes(q)) ||
        i.Overview?.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  useEffect(() => {
    if (featuredItem && (!featuredItem.PosterUrl || featuredItem.PosterUrl.startsWith('data:image/svg+xml') || !featuredItem._metaResolved)) {
      handleRequestMetadata(featuredItem);
    }
  }, [featuredItem, handleRequestMetadata]);

  const handleToggleWatched = useCallback(
    (item) => {
      const nextWatched = !item.Watched;
      setItems((prev) =>
        prev.map((x) => (x.Id === item.Id ? { ...x, Watched: nextWatched } : x))
      );
      setSelectedItem((prev) => (prev ? { ...prev, Watched: nextWatched } : prev));
      setWatchState((prev) => ({
        ...prev,
        [item.Id]: {
          ...(prev[item.Id] || {}),
          Watched: nextWatched,
          ProgressPercent: nextWatched ? 100 : item.ProgressPercent || 0,
          updatedAt: new Date().toISOString()
        }
      }));
      syncJellyfinWatched(nasConfig, item.Id, nextWatched, CURRENT_APP_VERSION);
    },
    [nasConfig]
  );

  // ==========================================================================
  // COMPONENT: IN-APP OTA RELEASE NOTES & UPDATE POP-UP MODAL
  // ==========================================================================
  const OtaUpdateModal = () => {
    if (!otaModalOpen || !pendingOtaUpdate) return null;

    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-md p-0 sm:p-4">
        <div
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.textPrimary
          }}
          className="relative w-full max-w-lg rounded-t-3xl sm:rounded-2xl border p-6 shadow-2xl"
        >
          {!pendingOtaUpdate.mandatory && !otaUpdating && (
            <button
              onClick={() => setOtaModalOpen(false)}
              style={{ color: theme.textMuted }}
              className="absolute top-4 right-4 p-1.5 rounded-full hover:opacity-80"
              aria-label="Close update notes"
            >
              <X className="h-5 w-5" />
            </button>
          )}

          <div className="flex items-center gap-3">
            <div
              style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
              className="flex h-12 w-12 items-center justify-center rounded-2xl flex-shrink-0"
            >
              <ArrowUpCircle className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span
                  style={{ backgroundColor: theme.accent, color: theme.accentText }}
                  className="rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
                >
                  Update Available
                </span>
                <span style={{ color: theme.textMuted }} className="text-xs font-bold">
                  {pendingOtaUpdate.channel}
                </span>
              </div>
              <h2 className="mt-1 text-xl font-black tracking-tight">
                Plexfin v{pendingOtaUpdate.version}
              </h2>
            </div>
          </div>

          <div
            style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
            className="mt-4 flex items-center justify-between rounded-xl border px-3.5 py-2 text-xs font-mono"
          >
            <span style={{ color: theme.textMuted }}>
              Installed: <strong>v{CURRENT_APP_VERSION}</strong>
            </span>
            <span style={{ color: theme.accent }} className="font-bold">
              New: v{pendingOtaUpdate.version}
            </span>
          </div>

          <div className="mt-4">
            <p
              style={{ color: theme.textSecondary }}
              className="text-xs font-extrabold uppercase tracking-wider mb-2"
            >
              Release Notes
            </p>
            <div
              style={{
                backgroundColor: theme.inputBg,
                borderColor: theme.border,
                color: theme.textSecondary
              }}
              className="max-h-48 overflow-y-auto rounded-xl border p-3.5 text-xs leading-relaxed whitespace-pre-line"
            >
              {pendingOtaUpdate.notes}
            </div>
          </div>

          {(otaUpdating || otaDownloadStatus || otaDownloadError) && (
            <div
              style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
              className="mt-4 rounded-xl border p-3.5 space-y-2"
            >
              {otaDownloadError ? (
                <div className="flex items-start gap-2 text-xs text-red-400 font-medium min-w-0">
                  <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                  <span className="break-all whitespace-pre-wrap min-w-0">{otaDownloadError}</span>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span style={{ color: theme.textPrimary }}>
                      {otaDownloadStatus || `Downloading update... ${otaDownloadProgress}%`}
                    </span>
                    <span style={{ color: theme.accent }} className="font-mono">
                      {otaDownloadProgress}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      style={{
                        width: `${otaDownloadProgress}%`,
                        backgroundColor: theme.accent
                      }}
                      className="h-full rounded-full transition-all duration-200"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <div className="mt-6 flex items-center gap-3">
            {!pendingOtaUpdate.mandatory && (
              <button
                onClick={() => setOtaModalOpen(false)}
                disabled={otaUpdating}
                style={{
                  backgroundColor: theme.inputBg,
                  color: theme.textPrimary,
                  borderColor: theme.border
                }}
                className="flex-1 rounded-xl px-4 py-3 text-xs font-extrabold border disabled:opacity-50"
              >
                Later
              </button>
            )}
            <button
              onClick={handleApplyOtaUpdate}
              disabled={otaUpdating}
              style={{ backgroundColor: theme.accent, color: theme.accentText }}
              className="flex-[2] flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black shadow-lg active:scale-95 transition-all disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {otaUpdating ? otaDownloadStatus || 'Downloading...' : 'Install Update'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // ==========================================================================
  // MAIN APPLICATION LAYOUT
  // ==========================================================================
  return (
    <div
      style={{ backgroundColor: theme.bg, color: theme.textPrimary }}
      className="min-h-dvh pb-[calc(6rem+env(safe-area-inset-bottom))] sm:pb-8 flex flex-col transition-colors duration-300"
    >
      {/* TOP HEADER */}
      <header
        style={{
          backgroundColor: theme.isLight ? 'rgba(255, 255, 255, 0.92)' : '#070B14',
          borderColor: theme.border,
          paddingTop: 'max(env(safe-area-inset-top), 28px)'
        }}
        className="sticky top-0 z-30 flex items-center justify-between backdrop-blur-xl border-b px-4 sm:px-8 pb-3.5"
      >
        <div className="flex items-center gap-3">
          <div
            style={{ backgroundColor: theme.accent, color: theme.accentText }}
            className="flex h-9 w-9 items-center justify-center rounded-xl font-black text-lg shadow-md"
          >
            &gt;
          </div>
          <div>
            <span style={{ color: theme.textPrimary }} className="text-lg font-black tracking-tight">
              Plex<span style={{ color: theme.accent }}>fin</span>
            </span>
            <p
              style={{ color: theme.textMuted }}
              className="text-[10px] uppercase tracking-widest leading-none font-bold flex items-center gap-1.5"
            >
              <span>v{CURRENT_APP_VERSION} • {items.length} Titles</span>
              <span
                style={{
                  backgroundColor: networkType === 'cellular' ? 'rgba(245, 158, 11, 0.16)' : theme.accentSoft,
                  color: networkType === 'cellular' ? '#fbbf24' : theme.accent
                }}
                className="rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-normal normal-case"
              >
                {networkType === 'cellular'
                  ? `Mobile Data • ${QUALITY_PRESETS[nasConfig.remoteQuality || '720p']?.label || '720p'}`
                  : networkType === 'none'
                  ? 'Offline'
                  : 'Wi-Fi • Direct'}
              </span>
            </p>
          </div>
        </div>

        {/* Desktop Nav */}
        <nav
          style={{ backgroundColor: theme.surface, borderColor: theme.border }}
          className="hidden md:flex items-center gap-1 p-1 rounded-xl border"
        >
          {[
            { id: 'home', label: 'Home', icon: Home },
            { id: 'movies', label: `Movies (${moviesList.length})`, icon: Film },
            { id: 'shows', label: `TV Shows (${showsList.length})`, icon: Tv },
            { id: 'settings', label: 'Settings', icon: Settings }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleSwitchTab(tab.id)}
                style={
                  active
                    ? { backgroundColor: theme.accent, color: theme.accentText }
                    : { color: theme.textSecondary }
                }
                className="flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition-all"
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Right Header Actions */}
        <div className="flex items-center gap-2">
          {pendingOtaUpdate && !otaModalOpen && (
            <button
              onClick={() => setOtaModalOpen(true)}
              style={{ backgroundColor: theme.accent, color: theme.accentText }}
              className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black shadow-md animate-pulse"
            >
              <ArrowUpCircle className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Update</span> v{pendingOtaUpdate.version}
            </button>
          )}

          <button
            onClick={() => setSearchOpen(!searchOpen)}
            style={{
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.textPrimary
            }}
            aria-label="Search library"
            className="flex h-9 w-9 items-center justify-center rounded-xl border"
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            onClick={handleManualFolderScan}
            style={{
              backgroundColor: theme.surface,
              borderColor: theme.border,
              color: theme.textPrimary
            }}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold border"
          >
            <RefreshCw
              style={{ color: theme.accent }}
              className={`h-3.5 w-3.5 ${scanningFolders ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">{nasConfig.serverName}</span>
          </button>
        </div>
      </header>

      {/* EXPANDABLE SEARCH BAR */}
      {searchOpen && (
        <div
          style={{ backgroundColor: theme.surface, borderColor: theme.border }}
          className="border-b px-4 sm:px-8 py-3"
        >
          <div className="relative max-w-2xl mx-auto">
            <Search
              style={{ color: theme.textMuted }}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search movies, TV shows, anime, or genres on your NAS..."
              autoFocus
              style={{
                backgroundColor: theme.inputBg,
                color: theme.textPrimary,
                borderColor: theme.border
              }}
              className="w-full rounded-xl pl-10 pr-9 py-2.5 text-sm border focus:outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                style={{ color: theme.textMuted }}
                className="absolute right-3 top-1/2 -translate-y-1/2"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* TOAST BANNER */}
      {newArrivalBanner && (
        <div
          style={{
            backgroundColor: theme.accent,
            color: theme.accentText
          }}
          className="px-4 sm:px-8 py-2.5 flex items-center justify-between text-xs font-extrabold shadow-md"
        >
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 flex-shrink-0" />
            <span>{newArrivalBanner}</span>
          </div>
          <button onClick={() => setNewArrivalBanner(null)} className="p-1">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* SEARCH RESULTS */}
      {searchQuery.trim() !== '' ? (
        <main className="flex-1 px-4 sm:px-8 pt-6">
          <div className="flex items-center justify-between mb-4">
            <h2 style={{ color: theme.textPrimary }} className="text-lg font-extrabold">
              Search Results ({searchResults.length})
            </h2>
            <button
              onClick={() => setSearchQuery('')}
              style={{ color: theme.accent }}
              className="text-xs font-bold"
            >
              Clear Search
            </button>
          </div>
          <PaginatedGrid
            items={searchResults}
            theme={theme}
            resetKey={`search:${searchQuery}`}
            onSelect={handleSelectItem}
            onRequestMetadata={handleRequestMetadata}
            onImageError={handleArtworkImageError}
          />
        </main>
      ) : (
        <>
          {/* ================================================================ */}
          {/* TAB 1: HOME                                                      */}
          {/* ================================================================ */}
          {activeTab === 'home' && (
            <main className="flex-1">
              {items.length === 0 ? (
                <EmptyLibraryState
                  title="Your Library is Clean & Ready"
                  subtitle="Connect your UGREEN NAS in Settings or tap Refresh to load your movies, TV shows, and anime."
                  theme={theme}
                  onOpenSettings={() => handleSwitchTab('settings')}
                />
              ) : (
                <>
                  {featuredItem && (
                    <section
                      style={{ backgroundColor: theme.surface }}
                      className="relative w-full aspect-video min-h-[260px] max-h-[540px] overflow-hidden flex items-center justify-center bg-black"
                    >
                      {featuredItem.BackdropUrl && (
                        <img
                          src={featuredItem.BackdropUrl}
                          alt=""
                          aria-hidden="true"
                          className="absolute inset-0 h-full w-full object-cover opacity-25 blur-xl scale-110"
                        />
                      )}
                      <img
                        src={featuredItem.BackdropUrl}
                        alt={featuredItem.Name}
                        className="relative z-10 h-full w-full object-contain object-center"
                      />
                      <div className="absolute inset-0 z-10 bg-gradient-to-t from-black/95 via-black/45 to-black/20 pointer-events-none" />
                      <div className="absolute inset-0 z-10 bg-gradient-to-r from-black/85 via-black/35 to-transparent pointer-events-none" />

                      <div className="absolute z-20 bottom-6 left-4 right-4 sm:bottom-10 sm:left-8 sm:max-w-xl text-white">
                        <div
                          style={{
                            backgroundColor: 'rgba(0,0,0,0.65)',
                            borderColor: theme.accent,
                            color: theme.accent
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full backdrop-blur-md border px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider mb-3"
                        >
                          <Sparkles className="h-3 w-3" /> {nasConfig.serverName} Spotlight
                        </div>

                        <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight leading-tight drop-shadow">
                          {featuredItem.Name}
                        </h1>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-gray-200 font-semibold">
                          {featuredItem.CommunityRating > 0 && (
                            <>
                              <span style={{ color: theme.accent }} className="flex items-center gap-1 font-black">
                                <Star className="h-4 w-4 fill-current" />
                                {featuredItem.CommunityRating}
                              </span>
                              <span>•</span>
                            </>
                          )}
                          {featuredItem.ProductionYear && <span>{featuredItem.ProductionYear}</span>}
                          <span>•</span>
                          <span>{formatRuntime(featuredItem.RunTimeTicks) || 'Series'}</span>
                          <span className="rounded bg-white/20 px-2 py-0.5 text-[11px] font-mono text-white">
                            {featuredItem.VideoCodec}
                          </span>
                        </div>

                        {featuredItem.Overview && (
                          <p className="mt-3 line-clamp-2 sm:line-clamp-3 text-xs sm:text-sm text-gray-200 leading-relaxed">
                            {featuredItem.Overview}
                          </p>
                        )}

                        <div className="mt-5 flex items-center gap-3">
                          <button
                            onClick={() => setPlayingItem(featuredItem)}
                            style={{ backgroundColor: theme.accent, color: theme.accentText }}
                            className="flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-black shadow-lg active:scale-95 transition-all"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            Play
                          </button>
                          <button
                            onClick={() => setSelectedItem(featuredItem)}
                            className="flex items-center gap-2 rounded-xl bg-white/20 backdrop-blur-md px-5 py-3 text-sm font-bold text-white border border-white/25 hover:bg-white/30 active:scale-95 transition-all"
                          >
                            <Info className="h-4 w-4" />
                            Details
                          </button>
                        </div>
                      </div>
                    </section>
                  )}

                  <div className="space-y-8 px-4 sm:px-8 mt-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 style={{ color: theme.textPrimary }} className="text-lg font-black">
                          Library Dashboard
                        </h2>
                        <p style={{ color: theme.textMuted }} className="text-xs">
                          {items.length} titles • Last checked {lastCheckedTime}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(refreshingScope)}
                        onClick={handleRefreshAllLibraries}
                        style={{
                          backgroundColor: theme.surface,
                          color: theme.accent,
                          borderColor: theme.border
                        }}
                        className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold border shadow-sm disabled:opacity-60 active:scale-95 transition-all"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${refreshingScope === 'all' ? 'animate-spin' : ''}`}
                        />
                        {refreshingScope === 'all' ? 'Refreshing...' : 'Refresh All Libraries'}
                      </button>
                    </div>

                    {continueWatching.length > 0 && (
                      <section>
                        <div className="flex items-center justify-between mb-3">
                          <h2 style={{ color: theme.textPrimary }} className="text-base sm:text-lg font-extrabold">
                            Continue Watching
                          </h2>
                          <span style={{ color: theme.textMuted }} className="text-xs font-semibold">
                            Synced with NAS
                          </span>
                        </div>
                        <PaginatedRow
                          items={continueWatching}
                          theme={theme}
                          wide
                          onSelect={handleSelectItem}
                          onRequestMetadata={handleRequestMetadata}
                    onImageError={handleArtworkImageError}
                        />
                      </section>
                    )}

                    {moviesList.length > 0 && (
                      <section>
                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <h2 style={{ color: theme.textPrimary }} className="text-base sm:text-lg font-extrabold">
                              Movies ({moviesList.length})
                            </h2>
                            <p style={{ color: theme.textMuted }} className="text-[11px] font-mono">
                              {nasConfig.moviesFolder}
                            </p>
                          </div>
                          <button
                            onClick={() => handleSwitchTab('movies')}
                            style={{ color: theme.accent }}
                            className="text-xs font-extrabold hover:underline"
                          >
                            See All ({moviesList.length})
                          </button>
                        </div>
                        <PaginatedRow
                          items={moviesList}
                          theme={theme}
                          onSelect={handleSelectItem}
                          onRequestMetadata={handleRequestMetadata}
                    onImageError={handleArtworkImageError}
                        />
                      </section>
                    )}

                    {showsList.length > 0 && (
                      <section>
                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <h2 style={{ color: theme.textPrimary }} className="text-base sm:text-lg font-extrabold">
                              TV Shows & Anime ({showsList.length})
                            </h2>
                            <p style={{ color: theme.textMuted }} className="text-[11px] font-mono">
                              {nasConfig.showsFolder}
                            </p>
                          </div>
                          <button
                            onClick={() => handleSwitchTab('shows')}
                            style={{ color: theme.accent }}
                            className="text-xs font-extrabold hover:underline"
                          >
                            See All ({showsList.length})
                          </button>
                        </div>
                        <PaginatedRow
                          items={showsList}
                          theme={theme}
                          onSelect={handleSelectItem}
                          onRequestMetadata={handleRequestMetadata}
                    onImageError={handleArtworkImageError}
                        />
                      </section>
                    )}
                  </div>
                </>
              )}
            </main>
          )}

          {/* ================================================================ */}
          {/* TAB 2 & 3: MOVIES / TV SHOWS FULL LIBRARY GRID + GENRE FILTERS   */}
          {/* ================================================================ */}
          {(activeTab === 'movies' || activeTab === 'shows') && (
            <main className="flex-1 px-4 sm:px-8 pt-6">
              {activeCategoryItems.length === 0 ? (
                <EmptyLibraryState
                  title={activeTab === 'movies' ? 'No Movies Loaded Yet' : 'No TV Shows Loaded Yet'}
                  subtitle="Connect your UGREEN NAS in Settings and tap Sync to load your media library."
                  theme={theme}
                  onOpenSettings={() => handleSwitchTab('settings')}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <h1 style={{ color: theme.textPrimary }} className="text-2xl font-black">
                        {activeTab === 'movies' ? 'Movies Folder' : 'TV Shows & Anime Folder'}
                      </h1>
                      <p style={{ color: theme.textMuted }} className="text-xs font-mono mt-0.5">
                        {activeTab === 'movies' ? nasConfig.moviesFolder : nasConfig.showsFolder} •{' '}
                        {filteredGridItems.length} of {activeCategoryItems.length} items
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(refreshingScope)}
                      onClick={() => handleRefreshCategoryLibrary(activeTab)}
                      style={{
                        backgroundColor: theme.surface,
                        color: theme.accent,
                        borderColor: theme.border
                      }}
                      className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold border shadow-sm disabled:opacity-60 active:scale-95 transition-all"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          refreshingScope === activeTab || scanningFolders ? 'animate-spin' : ''
                        }`}
                      />
                      {refreshingScope === activeTab
                        ? 'Refreshing...'
                        : activeTab === 'movies'
                          ? 'Refresh Movies'
                          : 'Refresh Shows'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 overflow-x-auto pb-4 mb-2">
                    {availableGenres.map((genre) => {
                      const active = selectedGenre === genre;
                      return (
                        <button
                          key={genre}
                          onClick={() => setSelectedGenre(genre)}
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
                          className="flex-shrink-0 rounded-full px-3.5 py-1.5 text-xs font-extrabold border transition-all"
                        >
                          {genre}
                        </button>
                      );
                    })}
                  </div>

                  <PaginatedGrid
                    items={filteredGridItems}
                    theme={theme}
                    resetKey={`${activeTab}:${selectedGenre}`}
                    onSelect={handleSelectItem}
                    onRequestMetadata={handleRequestMetadata}
                    onImageError={handleArtworkImageError}
                  />
                </>
              )}
            </main>
          )}

          {/* ================================================================ */}
          {/* TAB 4: SETTINGS                                                  */}
          {/* ================================================================ */}
          {activeTab === 'settings' && (
            <main className="flex-1 px-4 sm:px-8 pt-6 max-w-3xl mx-auto w-full space-y-6">
              <div>
                <h1 style={{ color: theme.textPrimary }} className="text-2xl font-black">
                  Settings
                </h1>
                <p style={{ color: theme.textMuted }} className="text-xs font-medium mt-0.5">
                  Configure your UGREEN NAS, auto-sync, 8 themes, playback, and OTA updates
                </p>
              </div>

              {/* SECTION 1: 8 APPEARANCE THEMES */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm"
              >
                <div className="flex items-center gap-3 mb-4">
                  <div
                    style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                    className="flex h-10 w-10 items-center justify-center rounded-xl"
                  >
                    <Palette className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                      Appearance & 8 Contrast Themes
                    </h2>
                    <p style={{ color: theme.textMuted }} className="text-xs">
                      Active theme: <strong style={{ color: theme.accent }}>{theme.name}</strong>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {Object.values(THEMES).map((t) => {
                    const isSelected = t.id === themeId;
                    return (
                      <button
                        key={t.id}
                        onClick={() => setThemeId(t.id)}
                        style={{
                          backgroundColor: t.surface,
                          color: t.textPrimary,
                          borderColor: isSelected ? t.accent : t.border
                        }}
                        className={`relative flex flex-col items-start rounded-xl p-3 border-2 text-left transition-all ${
                          isSelected ? 'scale-[1.02] shadow-md' : 'opacity-90 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full mb-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              style={{ backgroundColor: t.swatch[0] }}
                              className="h-4 w-4 rounded-full border border-gray-400/40"
                            />
                            <span
                              style={{ backgroundColor: t.swatch[1] }}
                              className="h-4 w-4 rounded-full"
                            />
                          </div>
                          {isSelected && (
                            <Check style={{ color: t.accent }} className="h-4 w-4 stroke-[3]" />
                          )}
                        </div>
                        <span className="text-xs font-extrabold leading-tight">{t.name}</span>
                        <span style={{ color: t.textMuted }} className="text-[10px] font-semibold mt-0.5">
                          {t.tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* SECTION 2: UGREEN NAS CONNECTION & MOVIES / TV SHOWS FOLDERS */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setNasSectionOpen((o) => !o)}
                  aria-expanded={nasSectionOpen}
                  className="w-full flex items-center justify-between gap-3 flex-wrap text-left"
                >
                  <div className="flex items-center gap-3">
                    <div
                      style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                      className="flex h-10 w-10 items-center justify-center rounded-xl flex-shrink-0"
                    >
                      <FolderOpen className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                        UGREEN NAS & Media Folders
                      </h2>
                      <p style={{ color: theme.textMuted }} className="text-xs">
                        Connect via WebDAV (NAS shares) or Jellyfin to stream and save your library
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {nasConfig.mode !== 'disconnected' && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-[11px] font-bold text-emerald-500">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        Connected ({nasConfig.mode === 'smb' ? 'SMB' : nasConfig.mode === 'webdav' ? 'WebDAV' : 'Jellyfin'})
                      </span>
                    )}
                    <ChevronDown
                      style={{ color: theme.textMuted }}
                      className={`h-5 w-5 transition-transform duration-200 ${nasSectionOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>

                {nasSectionOpen && (
                <div className="mt-4">
                {connectionError && (
                  <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 p-3.5 text-xs text-amber-500 font-medium">
                    <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    <span>{connectionError}</span>
                  </div>
                )}

                <form onSubmit={handleConnectNas} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        Protocol
                      </label>
                      <select
                        value={formProtocol}
                        onChange={(e) => setFormProtocol(e.target.value)}
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-3 py-2.5 text-sm border focus:outline-none"
                      >
                        <option value="smb">SMB (NAS / Windows Share)</option>
                        <option value="auto">Auto-Detect</option>
                        <option value="webdav">WebDAV (NAS HTTP/HTTPS)</option>
                        <option value="jellyfin">Jellyfin Server</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        Local NAS Server URL (Home Wi-Fi)
                      </label>
                      <input
                        type="text"
                        value={formUrl}
                        onChange={(e) => setFormUrl(e.target.value)}
                        placeholder="http://192.168.68.71:5005"
                        required
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-4 py-2.5 text-sm border font-mono focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      Remote / Meshnet Server URL (Optional — Auto-fallback when away from home)
                    </label>
                    <input
                      type="text"
                      value={formRemoteUrl}
                      onChange={(e) => setFormRemoteUrl(e.target.value)}
                      placeholder="http://100.x.x.x:5005"
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-sm border font-mono focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        Movies Folder Path
                      </label>
                      <input
                        type="text"
                        value={formMoviesDir}
                        onChange={(e) => setFormMoviesDir(e.target.value)}
                        placeholder="/volume1/media/Movies"
                        required
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        TV Shows Folder Path
                      </label>
                      <input
                        type="text"
                        value={formShowsDir}
                        onChange={(e) => setFormShowsDir(e.target.value)}
                        placeholder="/volume1/media/TV Shows"
                        required
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        NAS / Jellyfin Username
                      </label>
                      <input
                        type="text"
                        value={formUser}
                        onChange={(e) => setFormUser(e.target.value)}
                        placeholder="rashidi"
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-4 py-2.5 text-sm border focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        style={{ color: theme.textSecondary }}
                        className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                      >
                        Password
                      </label>
                      <input
                        type="password"
                        value={formPass}
                        onChange={(e) => setFormPass(e.target.value)}
                        placeholder="••••••••"
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="w-full rounded-xl px-4 py-2.5 text-sm border focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      TMDB API Read Access Token (Optional — TVMaze, Jikan &amp; iTunes work without a key)
                    </label>
                    <input
                      type="text"
                      value={formTmdbKey}
                      onChange={(e) => setFormTmdbKey(e.target.value)}
                      placeholder="Optional TMDB API Read Access Token (or v3 API key)"
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberLogin}
                      onChange={(e) => setRememberLogin(e.target.checked)}
                      className="h-4 w-4 rounded accent-amber-500"
                    />
                    <span style={{ color: theme.textSecondary }} className="text-xs font-medium">
                      Save login details &amp; library data on this device
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      disabled={connecting}
                      style={{ backgroundColor: theme.accent, color: theme.accentText }}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-black shadow-md transition-opacity disabled:opacity-50"
                    >
                      <Wifi className="h-4 w-4" />
                      {connecting ? 'Connecting to NAS...' : 'Save & Connect NAS'}
                    </button>

                    {nasConfig.mode !== 'disconnected' && (
                      <button
                        type="button"
                        onClick={handleDisconnectNas}
                        style={{
                          backgroundColor: theme.inputBg,
                          color: theme.textSecondary,
                          borderColor: theme.border
                        }}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold border hover:opacity-80"
                      >
                        Disconnect
                      </button>
                    )}
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={handleClearCacheAndRescan}
                      disabled={scanningFolders}
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.accent,
                        borderColor: theme.border
                      }}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-extrabold border hover:opacity-85 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${scanningFolders ? 'animate-spin' : ''}`} />
                      {scanningFolders ? 'Re-Scanning Library...' : 'Clear Cache & Re-Scan'}
                    </button>
                  </div>
                </form>
                </div>
                )}
              </section>

              {/* SECTION 2B: JELLYFIN STREAMING & TRANSCODING */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setJellyfinSectionOpen((o) => !o)}
                  aria-expanded={jellyfinSectionOpen}
                  className="w-full flex items-center justify-between gap-3 flex-wrap text-left"
                >
                  <div className="flex items-center gap-3">
                    <div
                      style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                      className="flex h-10 w-10 items-center justify-center rounded-xl flex-shrink-0"
                    >
                      <Play className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                        Jellyfin Streaming &amp; Transcoding
                      </h2>
                      <p style={{ color: theme.textMuted }} className="text-xs">
                        Adaptive HLS transcoding (port 8096) for smooth Wi-Fi &amp; NordVPN Meshnet playback
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {(nasConfig.jellyfinApiKey || DEFAULT_JELLYFIN_API_KEY) && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-[11px] font-bold text-emerald-500">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        Transcoding Ready
                      </span>
                    )}
                    <ChevronDown
                      style={{ color: theme.textMuted }}
                      className={`h-5 w-5 transition-transform duration-200 ${jellyfinSectionOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>

                {jellyfinSectionOpen && (
                <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      Local Jellyfin URL
                    </label>
                    <input
                      type="text"
                      value={nasConfig.jellyfinLocalUrl || ''}
                      onChange={(e) =>
                        setNasConfig((prev) => ({ ...prev, jellyfinLocalUrl: e.target.value }))
                      }
                      placeholder="http://192.168.68.71:8096"
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      Remote / Meshnet Jellyfin URL
                    </label>
                    <input
                      type="text"
                      value={nasConfig.jellyfinRemoteUrl || ''}
                      onChange={(e) =>
                        setNasConfig((prev) => ({ ...prev, jellyfinRemoteUrl: e.target.value }))
                      }
                      placeholder="http://100.x.x.x:8096"
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      Jellyfin API Key
                    </label>
                    <input
                      type="text"
                      value={nasConfig.jellyfinApiKey ?? DEFAULT_JELLYFIN_API_KEY}
                      onChange={(e) =>
                        setNasConfig((prev) => ({ ...prev, jellyfinApiKey: e.target.value.trim() }))
                      }
                      placeholder="Paste Jellyfin Dashboard → API Key"
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-xs border font-mono focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="block text-xs font-bold uppercase tracking-wider mb-1.5"
                    >
                      Remote Quality / Max Bitrate
                    </label>
                    <select
                      value={nasConfig.remoteQuality || '720p'}
                      onChange={(e) =>
                        setNasConfig((prev) => ({ ...prev, remoteQuality: e.target.value }))
                      }
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-3.5 py-2.5 text-xs font-bold border focus:outline-none"
                    >
                      <option value="original">Original (Direct Play)</option>
                      <option value="1080p">1080p (8 Mbps)</option>
                      <option value="720p">720p (4 Mbps - Recommended for Mobile)</option>
                      <option value="480p">480p (1.5 Mbps)</option>
                    </select>
                  </div>
                </div>
                </div>
                )}
              </section>

              {/* SECTION 3: AUTOMATIC NEW SHOW / MOVIE FOLDER WATCHER */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div
                      style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                      className="flex h-10 w-10 items-center justify-center rounded-xl"
                    >
                      <RefreshCw
                        className={`h-5 w-5 ${autoWatchEnabled ? 'animate-spin' : ''}`}
                        style={{ animationDuration: '8s' }}
                      />
                    </div>
                    <div>
                      <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                        Auto-Detect New Shows & Movies
                      </h2>
                      <p style={{ color: theme.textMuted }} className="text-xs">
                        Automatically checks your NAS for newly added files
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setAutoWatchEnabled(!autoWatchEnabled)}
                    style={{
                      backgroundColor: autoWatchEnabled ? theme.accent : theme.inputBg,
                      color: autoWatchEnabled ? theme.accentText : theme.textSecondary,
                      borderColor: theme.border
                    }}
                    className="rounded-full px-4 py-1.5 text-xs font-black border transition-colors"
                  >
                    {autoWatchEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div
                  style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5 border text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Clock style={{ color: theme.accent }} className="h-4 w-4" />
                    <span style={{ color: theme.textSecondary }}>
                      Last folder check: <strong>{lastCheckedTime}</strong>
                    </span>
                  </div>

                  <select
                    value={watchIntervalSec}
                    onChange={(e) => setWatchIntervalSec(Number(e.target.value))}
                    style={{
                      backgroundColor: theme.surface,
                      color: theme.textPrimary,
                      borderColor: theme.border
                    }}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold border focus:outline-none"
                  >
                    <option value={30}>Check every 30 seconds</option>
                    <option value={300}>Check every 5 minutes</option>
                    <option value={900}>Check every 15 minutes</option>
                    <option value={3600}>Check every 1 hour</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleManualFolderScan}
                  style={{
                    backgroundColor: theme.inputBg,
                    color: theme.textPrimary,
                    borderColor: theme.border
                  }}
                  className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold border"
                >
                  <RefreshCw
                    style={{ color: theme.accent }}
                    className={`h-3.5 w-3.5 ${scanningFolders ? 'animate-spin' : ''}`}
                  />
                  Scan NAS Folders Now
                </button>
              </section>

              {/* SECTION 4: PLAYBACK & STREAMING SETTINGS */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm space-y-4"
              >
                <div className="flex items-center gap-3">
                  <div
                    style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                    className="flex h-10 w-10 items-center justify-center rounded-xl"
                  >
                    <Sliders className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                      Playback & Direct Stream
                    </h2>
                    <p style={{ color: theme.textMuted }} className="text-xs">
                      Hardware decoding, audio tracks, and subtitle defaults
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="flex items-center gap-1.5 text-xs font-bold mb-1.5"
                    >
                      <Volume2 style={{ color: theme.accent }} className="h-3.5 w-3.5" />
                      Preferred Audio Track
                    </label>
                    <select
                      value={playbackPrefs.defaultAudio}
                      onChange={(e) =>
                        setPlaybackPrefs((p) => ({ ...p, defaultAudio: e.target.value }))
                      }
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-3.5 py-2.5 text-xs font-bold border focus:outline-none"
                    >
                      <option>Original Track</option>
                      <option>English (AAC / TrueHD)</option>
                      <option>Japanese (Anime Original)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      style={{ color: theme.textSecondary }}
                      className="flex items-center gap-1.5 text-xs font-bold mb-1.5"
                    >
                      <Subtitles style={{ color: theme.accent }} className="h-3.5 w-3.5" />
                      Default Subtitles
                    </label>
                    <select
                      value={playbackPrefs.defaultSubtitles}
                      onChange={(e) =>
                        setPlaybackPrefs((p) => ({ ...p, defaultSubtitles: e.target.value }))
                      }
                      style={{
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-3.5 py-2.5 text-xs font-bold border focus:outline-none"
                    >
                      <option>English [SRT]</option>
                      <option>English [ASS Anime Styled]</option>
                      <option>Off</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={playbackPrefs.directPlay}
                      onChange={(e) =>
                        setPlaybackPrefs((p) => ({ ...p, directPlay: e.target.checked }))
                      }
                      className="h-4 w-4 rounded"
                    />
                    <span style={{ color: theme.textPrimary }}>
                      Force Direct Play (No NAS Transcoding)
                    </span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={playbackPrefs.autoNextEpisode}
                      onChange={(e) =>
                        setPlaybackPrefs((p) => ({ ...p, autoNextEpisode: e.target.checked }))
                      }
                      className="h-4 w-4 rounded"
                    />
                    <span style={{ color: theme.textPrimary }}>Auto-Play Next Episode</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoAiFixEnabled}
                      onChange={(e) => setAutoAiFixEnabled(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span style={{ color: theme.textPrimary }}>
                      Auto-Fix Missing Metadata &amp; Art (AI)
                    </span>
                  </label>
                </div>
              </section>

              {/* SECTION 5: OTA APP UPDATES (REMOTE MANIFEST + RELEASE NOTES POP-UP) */}
              <section
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                className="rounded-2xl p-5 sm:p-6 border shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                      className="flex h-10 w-10 items-center justify-center rounded-xl"
                    >
                      <ArrowUpCircle className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 style={{ color: theme.textPrimary }} className="text-base font-extrabold">
                        OTA App Updates
                      </h2>
                      <p style={{ color: theme.textMuted }} className="text-xs">
                        Installed: <strong style={{ color: theme.accent }}>v{CURRENT_APP_VERSION}</strong> • Last checked: {lastOtaCheck}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCheckOtaUpdate(false)}
                    disabled={checkingOta}
                    style={{ backgroundColor: theme.accent, color: theme.accentText }}
                    className="flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black shadow-md active:scale-95 transition-all disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingOta ? 'animate-spin' : ''}`} />
                    {checkingOta ? 'Checking...' : 'Check for Updates'}
                  </button>
                </div>

                {otaStatusMessage && (
                  <div
                    style={
                      otaStatusIsError
                        ? undefined
                        : {
                            backgroundColor: theme.inputBg,
                            borderColor: theme.border,
                            color: theme.textSecondary
                          }
                    }
                    className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-start gap-2 ${
                      otaStatusIsError
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                        : ''
                    }`}
                  >
                    {otaStatusIsError && <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />}
                    <span>{otaStatusMessage}</span>
                  </div>
                )}

                <div
                  style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                  className="rounded-xl p-4 border text-xs"
                >
                  <label className="flex items-center gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={otaConfig.autoCheck}
                      onChange={(e) =>
                        setOtaConfig((c) => ({ ...c, autoCheck: e.target.checked }))
                      }
                      className="h-4 w-4 rounded"
                    />
                    <span style={{ color: theme.textPrimary }}>
                      Auto-check for updates when app opens
                    </span>
                  </label>
                </div>

                {/* Manifest Builder so you can publish updates from your PC */}
                {showManifestBuilder && (
                  <div
                    style={{ backgroundColor: theme.inputBg, borderColor: theme.border }}
                    className="rounded-xl p-4 border space-y-3"
                  >
                    <p style={{ color: theme.textMuted }} className="text-xs leading-relaxed">
                      When you rebuild the app on your PC, save this JSON as{' '}
                      <code className="font-mono">plexfin-ota.json</code> alongside your new{' '}
                      <code className="font-mono">Plexfin.apk</code> at your manifest URL. Your phone
                      will pop up the release notes automatically.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={manifestDraft.version}
                        onChange={(e) =>
                          setManifestDraft((d) => ({ ...d, version: e.target.value }))
                        }
                        placeholder="New version (e.g. 1.3.0)"
                        style={{
                          backgroundColor: theme.surface,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="rounded-xl px-3 py-2 text-xs font-mono border focus:outline-none"
                      />
                      <input
                        type="text"
                        value={manifestDraft.bundleUrl}
                        onChange={(e) =>
                          setManifestDraft((d) => ({ ...d, bundleUrl: e.target.value }))
                        }
                        placeholder="Bundle zip URL (plexfin-bundle.zip)"
                        style={{
                          backgroundColor: theme.surface,
                          color: theme.textPrimary,
                          borderColor: theme.border
                        }}
                        className="rounded-xl px-3 py-2 text-xs font-mono border focus:outline-none"
                      />
                    </div>

                    <textarea
                      rows={3}
                      value={manifestDraft.notes}
                      onChange={(e) =>
                        setManifestDraft((d) => ({ ...d, notes: e.target.value }))
                      }
                      placeholder="Release notes shown to users..."
                      style={{
                        backgroundColor: theme.surface,
                        color: theme.textPrimary,
                        borderColor: theme.border
                      }}
                      className="w-full rounded-xl px-3 py-2 text-xs border focus:outline-none"
                    />

                    <div className="relative rounded-xl bg-neutral-950 p-3 border border-white/10 font-mono text-[11px] text-emerald-400 overflow-x-auto">
                      <pre>{generatedManifestJson}</pre>
                      <button
                        type="button"
                        onClick={copyManifestJson}
                        className="absolute top-2 right-2 flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] text-white"
                      >
                        {copiedManifest ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" /> Copy JSON
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>

            </main>
          )}
        </>
      )}

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav
        style={{
          backgroundColor: theme.isLight ? 'rgba(255, 255, 255, 0.95)' : 'rgba(18, 20, 23, 0.95)',
          borderColor: theme.border,
          paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))'
        }}
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around backdrop-blur-xl border-t pt-2 px-1"
      >
        {[
          { id: 'home', label: 'Home', icon: Home },
          { id: 'movies', label: 'Movies', icon: Film },
          { id: 'shows', label: 'TV Shows', icon: Tv },
          { id: 'settings', label: 'Settings', icon: Settings }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => handleSwitchTab(tab.id)}
              style={{ color: active ? theme.accent : theme.textMuted }}
              className="flex flex-col items-center justify-center py-1 px-3 rounded-xl transition-colors"
            >
              <Icon className={`h-5 w-5 ${active ? 'stroke-[2.5]' : ''}`} />
              <span className="mt-1 text-[10px] font-extrabold">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* OVERLAYS */}
      <DetailModal
        item={selectedItem}
        theme={theme}
        tmdbToken={nasConfig.tmdbApiKey || DEFAULT_TMDB_KEY}
        aiWorkerUrl={AI_WORKER_URL}
        resolvedNasPath={selectedItem ? getResolvedNasPath(selectedItem) : ''}
        onPlay={(itemToPlay) => {
          setPlayingItem(itemToPlay);
          setSelectedItem(null);
        }}
        onPlayEpisode={(seriesItem, ep) => {
          setPlayingItem({ ...seriesItem, ActiveEpisode: ep });
          setSelectedItem(null);
        }}
        onToggleWatched={handleToggleWatched}
        onApplyManualMatch={(itemId, meta) => {
          setItems((prev) =>
            prev.map((x) => (x.Id === itemId ? applyMetadataToItem(x, meta) : x))
          );
          setSelectedItem((prev) =>
            prev && prev.Id === itemId ? applyMetadataToItem(prev, meta) : prev
          );
          setNewArrivalBanner(`Updated match for "${meta.name}"`);
        }}
        onApplyAiUpdate={(itemId, patch, bannerMessage) => {
          setItems((prev) => {
            const next = prev.map((x) => (x.Id === itemId ? { ...x, ...patch } : x));
            saveLibraryToDb(next);
            return next;
          });
          setSelectedItem((prev) =>
            prev && prev.Id === itemId ? { ...prev, ...patch } : prev
          );
          if (bannerMessage) {
            setNewArrivalBanner(bannerMessage);
          }
        }}
        onImageError={handleArtworkImageError}
        onSearchJellyfinRemote={async (targetItem, query, year) =>
          await searchJellyfinRemoteMatch(nasConfig, targetItem, query, year, networkType)
        }
        onDeepAiFix={async (targetItem, setStatus) => {
          const applyPatch = (patch) => {
            setItems((prev) => {
              const next = prev.map((x) => (x.Id === targetItem.Id ? { ...x, ...patch } : x));
              saveLibraryToDb(next);
              return next;
            });
            setSelectedItem((prev) =>
              prev && prev.Id === targetItem.Id ? { ...prev, ...patch } : prev
            );
          };

          // Step 1: AI Title, Year & Synopsis Extraction
          setStatus?.('Identifying title...');
          const aiMeta = await fetchAiCleanMetadata(targetItem);
          let workingItem = applyAiMetadataToItem(targetItem, aiMeta);
          applyPatch({
            Name: workingItem.Name,
            ProductionYear: workingItem.ProductionYear,
            Genres: workingItem.Genres,
            Overview: workingItem.Overview,
            _aiMetaApplied: true
          });

          const hasJellyfin =
            Boolean(nasConfig.jellyfinLocalUrl || nasConfig.jellyfinRemoteUrl || nasConfig.url) &&
            Boolean(nasConfig.jellyfinApiKey || nasConfig.token);

          if (hasJellyfin) {
            // Step 2: Automatic Jellyfin Remote Search & Apply
            setStatus?.('Searching official metadata...');
            try {
              const matches = await searchJellyfinRemoteMatch(
                nasConfig,
                workingItem,
                aiMeta.cleanTitle || workingItem.Name,
                aiMeta.year,
                networkType
              );
              const best = matches[0];
              if (best) {
                const activeJfUrl = await resolveActiveJellyfinUrl(nasConfig, networkType).catch(
                  () => normalizeServerUrl(nasConfig.jellyfinLocalUrl || nasConfig.url || '')
                );
                const apiKey = String(nasConfig.jellyfinApiKey || nasConfig.token || '').trim();
                const isDirectJellyfinId =
                  workingItem.Id &&
                  !String(workingItem.Id).startsWith('webdav-') &&
                  !String(workingItem.Id).startsWith('smb-');
                const jfId =
                  workingItem.JellyfinItemId ||
                  (isDirectJellyfinId ? workingItem.Id : '') ||
                  (activeJfUrl && apiKey
                    ? await lookupJellyfinItemId(activeJfUrl, apiKey, workingItem).catch(() => '')
                    : '');

                let refreshed = null;
                if (jfId) {
                  await applyJellyfinRemoteMatch(nasConfig, jfId, best, networkType, true).catch(
                    () => false
                  );
                  // Step 3: Re-Fetch Updated Item & Bust Image Cache
                  setStatus?.('Refreshing official art...');
                  await new Promise((r) => setTimeout(r, 1500));
                  refreshed = await fetchJellyfinSingleItem(nasConfig, jfId, networkType).catch(
                    () => null
                  );
                }

                const officialPatch = {
                  Name: refreshed?.Name || best.name || workingItem.Name,
                  ProductionYear: refreshed?.ProductionYear || best.year || workingItem.ProductionYear,
                  Overview: refreshed?.Overview || best.overview || workingItem.Overview,
                  Genres: refreshed?.Genres?.length ? refreshed.Genres : workingItem.Genres,
                  CommunityRating: refreshed?.CommunityRating || workingItem.CommunityRating || 0,
                  OfficialRating: refreshed?.OfficialRating || workingItem.OfficialRating || '',
                  ...(refreshed?.Cast?.length ? { Cast: refreshed.Cast } : {}),
                  manualMatch: true,
                  _metaResolved: true,
                  ...(refreshed?.PosterUrl
                    ? { PosterUrl: refreshed.PosterUrl }
                    : best.posterUrl
                      ? { PosterUrl: best.posterUrl }
                      : {}),
                  ...(refreshed?.BackdropUrl
                    ? { BackdropUrl: refreshed.BackdropUrl }
                    : best.backdropUrl
                      ? { BackdropUrl: best.backdropUrl }
                      : {})
                };
                workingItem = { ...workingItem, ...officialPatch };
                applyPatch(officialPatch);
              }
            } catch {
              // Continue to Workers AI fallback if Jellyfin remote search is unreachable
            }
          }

          // Step 4: Automatic Workers AI Fallback for Anything Still Missing
          if (!workingItem.Overview && aiMeta.synopsis) {
            workingItem = { ...workingItem, Overview: aiMeta.synopsis };
            applyPatch({ Overview: aiMeta.synopsis });
          }

          const missingPoster = isMissingArtworkUrl(workingItem.PosterUrl);
          const missingBackdrop = isMissingArtworkUrl(workingItem.BackdropUrl);
          if (missingPoster || missingBackdrop) {
            setStatus?.('Fixing missing artwork...');
            const [posterUrl, backdropUrl] = await Promise.all([
              missingPoster
                ? fetchAndStoreAiArtwork(workingItem, 'poster').catch(() => '')
                : Promise.resolve(''),
              missingBackdrop
                ? fetchAndStoreAiArtwork(workingItem, 'backdrop').catch(() => '')
                : Promise.resolve('')
            ]);
            const artPatch = {
              ...(posterUrl ? { PosterUrl: posterUrl, _aiPosterApplied: true } : {}),
              ...(backdropUrl ? { BackdropUrl: backdropUrl, _aiBackdropApplied: true } : {})
            };
            if (Object.keys(artPatch).length > 0) {
              workingItem = { ...workingItem, ...artPatch };
              applyPatch(artPatch);
            }
          }

          setNewArrivalBanner(`Deep AI Search & Fix completed for "${workingItem.Name}"`);
        }}
        onClose={() => setSelectedItem(null)}
      />
      <VideoPlayerModal
        item={playingItem}
        nasConfig={nasConfig}
        networkType={networkType}
        theme={theme}
        playbackPrefs={playbackPrefs}
        onSaveProgress={(episodeOrItemId, parentId, pct, sec) => {
          const watched = pct >= 90;
          setWatchState((prev) => ({
            ...prev,
            [episodeOrItemId]: {
              ProgressPercent: pct,
              Watched: watched,
              lastPositionSec: sec,
              updatedAt: new Date().toISOString()
            }
          }));
          setItems((prev) =>
            prev.map((x) => {
              if (x.Id === episodeOrItemId) {
                return { ...x, ProgressPercent: pct, Watched: watched, LastPositionSec: sec };
              }
              if (x.Id === parentId && Array.isArray(x.Episodes)) {
                const updatedEps = x.Episodes.map((ep) =>
                  ep.Id === episodeOrItemId
                    ? { ...ep, ProgressPercent: pct, Watched: watched, LastPositionSec: sec }
                    : ep
                );
                return { ...x, Episodes: updatedEps, ProgressPercent: pct };
              }
              return x;
            })
          );
        }}
        onSelectEpisode={(ep) => {
          setPlayingItem((prev) => (prev ? { ...prev, ActiveEpisode: ep } : prev));
        }}
        onClose={() => setPlayingItem(null)}
      />
      <OtaUpdateModal />
    </div>
  );
}
