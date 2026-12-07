/**
 * Persist user preferences in localStorage, custom audio samples in IndexedDB,
 * and song library/playlist entries in a separate IndexedDB store.
 */

const SETTINGS_KEY = 'sky_nightly_visualizer_v2_settings';
const IDB_AUDIO_NAME = 'sky-nightly-audio-cache';
const IDB_AUDIO_VERSION = 1;
const IDB_AUDIO_STORE = 'samples';

const IDB_LIB_NAME = 'sky-nightly-song-library';
const IDB_LIB_VERSION = 1;
const IDB_LIB_STORE = 'songs';
const MAX_LIBRARY_SONGS = 25;

const IDB_UI_NAME = 'sky-nightly-ui-assets';
const IDB_UI_VERSION = 1;
const IDB_UI_STORE = 'kv';
const WALLPAPER_KEY = 'wallpaper';

const DEFAULT_SETTINGS = {
  viewMode: 'multi',
  showApproach: true,
  globalSustainEnabled: true,
  speakerSafeMode: true,
  reverbEnabled: true,
  reverbPreset: 'forest',
  reverbWet: 30,
  stereoAutoStage: true,
  transposeSemitones: 0,
  masterVolume: 1.0,
  playbackRate: 1.0,
  themeId: 'night',
  bgSourceMode: 'random', // 'preset' | 'random' | 'slideshow' | 'custom' | 'none'
  bgBuiltinId: '',
  bgSlideshowSec: 30,
  bgUserCustomized: false,
  bgEffectUserCustomized: false,
  bgEffect: 'stars',
  bgEffectDensity: 100,
  bgEffectSpeed: 100,
  bgAudioReactive: true,
  bgCustomTop: '#132044',
  bgCustomBottom: '#050814',
  bgDim: 0,
  bgBlur: 0,
  uiAccentColor: '#7dd3fc',
  uiCardOpacity: 55,
  uiCardBlur: 0,
  uiCardRadius: 26,
  appearancePresetVersion: 3,
  particlesEnabled: true,
  spectrumEnabled: true,
  adaptBoardShape: true,
  keyboardLayout: 'yuiop',
  qwertyEnabled: false,
  showKeyLabels: false,
  practiceWaitMode: false,
  practiceShowHints: true,
  sidebarCollapsed: false,
  loopSpeedStep: 0,
  playlistAutoNext: true,
  phoneRatio: '9-16',
  phoneCols: 'auto',
  phoneShowTitle: true,
  phoneShowProgress: true,
  phoneHideMuted: true,
  phoneShowBorder: true,
  phoneSafeZone: false,
  phoneFontScale: 100,
  phoneBoardScale: 100,
  phoneCustomSubtitle: '',
  videoResolution: '1080p',
  videoFps: 30,
  fpsLimit: 60,
  perfMode: 'auto',
  mobileLiteDefaultsApplied: false,
  language: 'auto',
  countdownSec: 3
};

export function loadSettings() {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    // One-time migrations for curated default appearance sliders
    const presetVer = Number(parsed.appearancePresetVersion) || 0;
    if (presetVer < 3) {
      if (presetVer < 2) {
        if (parsed.bgDim === 35) parsed.bgDim = 0;
        if (parsed.uiCardOpacity === 48) parsed.uiCardOpacity = 55;
        if (parsed.uiCardBlur === 12) parsed.uiCardBlur = 0;
        if (parsed.uiCardRadius === 14) parsed.uiCardRadius = 26;
      }
      if (parsed.uiCardOpacity === 25) parsed.uiCardOpacity = 55;
      parsed.appearancePresetVersion = 3;
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, ...parsed }));
      } catch (_) { }
    }
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial) {
  if (typeof localStorage === 'undefined') return;
  try {
    const merged = { ...loadSettings(), ...partial };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  } catch (_) { }
}

function openAudioCacheDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng'));
      return;
    }
    const req = indexedDB.open(IDB_AUDIO_NAME, IDB_AUDIO_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_AUDIO_STORE)) {
        const os = db.createObjectStore(IDB_AUDIO_STORE, { keyPath: 'id' });
        os.createIndex('instLower', 'instLower', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở IndexedDB'));
  });
}

export async function saveSamplesToCache(entries) {
  if (!entries || entries.length === 0 || typeof indexedDB === 'undefined') return 0;
  try {
    const db = await openAudioCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_AUDIO_STORE, 'readwrite');
      const os = tx.objectStore(IDB_AUDIO_STORE);
      for (const entry of entries) {
        os.put({
          id: entry.id,
          instLower: entry.instLower,
          instName: entry.instName,
          keyIdx: entry.keyIdx,
          arrayBuffer: entry.arrayBuffer,
          mimeType: entry.mimeType || 'audio/mpeg',
          savedAt: Date.now()
        });
      }
      tx.oncomplete = () => {
        db.close();
        resolve(entries.length);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return 0;
  }
}

export async function loadSamplesFromCache() {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openAudioCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_AUDIO_STORE, 'readonly');
      const os = tx.objectStore(IDB_AUDIO_STORE);
      const req = os.getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch (_) {
    return [];
  }
}

export async function clearSamplesCache() {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openAudioCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_AUDIO_STORE, 'readwrite');
      const os = tx.objectStore(IDB_AUDIO_STORE);
      os.clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return false;
  }
}

export async function getCachedSampleStats() {
  const records = await loadSamplesFromCache();
  const insts = new Set();
  for (const r of records) {
    if (r && r.instLower) insts.add(r.instLower);
  }
  return {
    fileCount: records.length,
    instrumentCount: insts.size
  };
}

// ============================================================================
// Song Library & Playlist Persistence (separate IndexedDB database)
// ============================================================================

function openLibraryDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng'));
      return;
    }
    const req = indexedDB.open(IDB_LIB_NAME, IDB_LIB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_LIB_STORE)) {
        const os = db.createObjectStore(IDB_LIB_STORE, { keyPath: 'id' });
        os.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở Library IndexedDB'));
  });
}

export async function loadSongLibrary() {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openLibraryDb();
    const list = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_LIB_STORE, 'readonly');
      const os = tx.objectStore(IDB_LIB_STORE);
      const req = os.getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (_) {
    return [];
  }
}

export async function saveSongToLibrary(entry) {
  if (!entry || !entry.id || typeof indexedDB === 'undefined') return false;
  try {
    const existing = await loadSongLibrary();
    const db = await openLibraryDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_LIB_STORE, 'readwrite');
      const os = tx.objectStore(IDB_LIB_STORE);
      os.put({
        id: entry.id,
        name: entry.name || 'Untitled',
        fileName: entry.fileName || '',
        rawJson: entry.rawJson,
        lyrics: Array.isArray(entry.lyrics) ? entry.lyrics : [],
        midiVariants: entry.midiVariants && typeof entry.midiVariants === 'object' ? entry.midiVariants : null,
        activeMidiStyle: entry.activeMidiStyle === 'classic' ? 'classic' : 'enhanced',
        updatedAt: entry.updatedAt || Date.now()
      });

      // Prune oldest items beyond MAX_LIBRARY_SONGS
      const filtered = existing.filter((x) => x.id !== entry.id);
      if (filtered.length >= MAX_LIBRARY_SONGS) {
        for (const old of filtered.slice(MAX_LIBRARY_SONGS - 1)) {
          os.delete(old.id);
        }
      }

      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    return true;
  } catch (_) {
    return false;
  }
}

export async function deleteSongFromLibrary(id) {
  if (!id || typeof indexedDB === 'undefined') return false;
  try {
    const db = await openLibraryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_LIB_STORE, 'readwrite');
      tx.objectStore(IDB_LIB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return false;
  }
}

export async function clearSongLibrary() {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openLibraryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_LIB_STORE, 'readwrite');
      tx.objectStore(IDB_LIB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return false;
  }
}

// ============================================================================
// Custom Wallpaper Asset Persistence (IndexedDB — handles large images & GIFs)
// ============================================================================

function openUiAssetsDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng'));
      return;
    }
    const req = indexedDB.open(IDB_UI_NAME, IDB_UI_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_UI_STORE)) {
        db.createObjectStore(IDB_UI_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở UI Assets IndexedDB'));
  });
}

export async function saveCustomWallpaper(data) {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readwrite');
      tx.objectStore(IDB_UI_STORE).put(data, WALLPAPER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return false;
  }
}

export async function loadCustomWallpaper() {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readonly');
      const req = tx.objectStore(IDB_UI_STORE).get(WALLPAPER_KEY);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch (_) {
    return null;
  }
}

export async function clearCustomWallpaper() {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readwrite');
      tx.objectStore(IDB_UI_STORE).delete(WALLPAPER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch (_) {
    return false;
  }
}
