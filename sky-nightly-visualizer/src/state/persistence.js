/**
 * Persist user preferences in localStorage, custom audio samples in IndexedDB,
 * and song library/playlist entries in a separate IndexedDB store.
 */

const SETTINGS_KEY = 'sky_nightly_visualizer_v2_settings';
const IDB_AUDIO_NAME = 'sky-nightly-audio-cache';
const IDB_AUDIO_VERSION = 1;
const IDB_AUDIO_STORE = 'samples';

const IDB_LIB_NAME = 'sky-nightly-song-library';
const IDB_LIB_VERSION = 2;
const IDB_LIB_STORE = 'songs';
const IDB_LIB_PAYLOAD_STORE = 'song_payloads';

const LIB_PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const IDB_UI_NAME = 'sky-nightly-ui-assets';
const IDB_UI_VERSION = 1;
const IDB_UI_STORE = 'kv';
const WALLPAPER_KEY = 'wallpaper';
const INTRO_IMAGE_KEY = 'intro_wallpaper';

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
  playlistShuffle: false,
  playlistSort: 'recent',
  playlistCategory: 'all',
  layerGridMode: 'all',
  layerGridCols: 'auto',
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
  videoFormat: 'mp4',
  videoIntroSec: 2,
  videoIntroStyle: 'slide',
  videoOutroEnabled: true,
  fpsLimit: 60,
  perfMode: 'auto',
  experimentalMode: false,
  experimentalSavedSnapshot: null,
  expHdrBloom: false,
  expStageSpectrum: false,
  expBgUltra: false,
  expAudioMaster: false,
  expHumanizer: false,
  expTelemetryHud: false,
  expConstellation: false,
  expAmbientGlow: false,
  expBodyResonance: false,
  concertTuningHz: 440,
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
// Song Library & Playlist Persistence (separate IndexedDB database, unlimited)
// ============================================================================

function unwrapSongJsonObj(rawJson) {
  if (!rawJson) return null;
  if (Array.isArray(rawJson)) {
    return rawJson[0] && typeof rawJson[0] === 'object' ? rawJson[0] : null;
  }
  return typeof rawJson === 'object' ? rawJson : null;
}

function parsePitchValue(songObj) {
  if (!songObj || typeof songObj !== 'object') return 'C';
  if (typeof songObj.pitch === 'string' && LIB_PITCH_NAMES.includes(songObj.pitch.trim())) {
    return songObj.pitch.trim();
  }
  const lvl = Number(songObj.pitchLevel);
  if (Number.isFinite(lvl) && lvl >= 0) {
    return LIB_PITCH_NAMES[((Math.round(lvl) % 12) + 12) % 12];
  }
  if (Array.isArray(songObj.tracks) && songObj.tracks.length > 0) {
    const t0 = songObj.tracks[0];
    if (t0 && typeof t0.pitch === 'string' && LIB_PITCH_NAMES.includes(t0.pitch.trim())) {
      return t0.pitch.trim();
    }
  }
  return 'C';
}

function estimateColumnsDurationMs(columns, bpm) {
  if (!Array.isArray(columns) || columns.length === 0) return 0;
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const beatMs = 60000 / safeBpm;
  let totalMs = 0;
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    if (!Array.isArray(col)) continue;
    const tempoIdx = Number(col[0]) || 0;
    const div = tempoIdx === 1 ? 2 : tempoIdx === 2 ? 4 : tempoIdx === 3 ? 8 : 1;
    totalMs += beatMs / div;
  }
  return Math.round(totalMs);
}

/**
 * Extract lightweight searchable/sortable metadata from a song entry or raw Skysheet JSON.
 */
export function extractSongLibraryMeta(entry) {
  const src = entry && typeof entry === 'object' ? entry : {};
  const activeStyle = src.activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
  const rawCandidate = src.rawJson || (src.midiVariants && (src.midiVariants[activeStyle] || src.midiVariants.enhanced || src.midiVariants.classic)) || null;
  const songObj = unwrapSongJsonObj(rawCandidate);

  const hasMidiVariants = Boolean((src.midiVariants && typeof src.midiVariants === 'object') || src.hasMidiVariants);
  const hasLyrics = Boolean((Array.isArray(src.lyrics) && src.lyrics.length > 0) || src.hasLyrics);
  const isMidiFile = /\.(mid|midi)$/i.test(String(src.fileName || '')) || String(src.id || '').startsWith('midi::');
  const sourceType = src.sourceType === 'midi' || hasMidiVariants || isMidiFile ? 'midi' : 'sheet';

  let bpm = Number.isFinite(Number(src.bpm)) && Number(src.bpm) > 0 ? Math.round(Number(src.bpm)) : 0;
  let pitch = typeof src.pitch === 'string' && LIB_PITCH_NAMES.includes(src.pitch) ? src.pitch : '';
  let layerCount = Number.isFinite(Number(src.layerCount)) && Number(src.layerCount) > 0 ? Math.round(Number(src.layerCount)) : 0;
  let noteCount = Number.isFinite(Number(src.noteCount)) && Number(src.noteCount) >= 0 ? Math.round(Number(src.noteCount)) : -1;
  let durationMs = Number.isFinite(Number(src.durationMs)) && Number(src.durationMs) >= 0 ? Math.round(Number(src.durationMs)) : -1;

  if (songObj) {
    if (!bpm) {
      const parsedBpm = Number(songObj.bpm);
      if (Number.isFinite(parsedBpm) && parsedBpm > 0) bpm = Math.round(parsedBpm);
    }
    if (!pitch) {
      pitch = parsePitchValue(songObj);
    }

    if (Array.isArray(songObj.tracks) && songObj.tracks.length > 0) {
      if (!layerCount) layerCount = songObj.tracks.length;
      if (noteCount < 0 || durationMs < 0) {
        let totalNotes = 0;
        let maxTime = 0;
        for (let i = 0; i < songObj.tracks.length; i++) {
          const tr = songObj.tracks[i];
          if (Array.isArray(tr?.notes)) {
            totalNotes += tr.notes.length;
            for (let j = 0; j < tr.notes.length; j++) {
              const n = tr.notes[j];
              const tVal = Number(n?.time ?? n?.[0]);
              if (Number.isFinite(tVal) && tVal > maxTime) maxTime = tVal;
            }
          }
        }
        if (noteCount < 0) {
          if (totalNotes > 0) {
            noteCount = totalNotes;
          } else if (Array.isArray(songObj.columns)) {
            let colNotes = 0;
            for (let c = 0; c < songObj.columns.length; c++) {
              const notesArr = songObj.columns[c]?.[1];
              if (Array.isArray(notesArr)) colNotes += notesArr.length;
            }
            noteCount = colNotes;
          } else {
            noteCount = 0;
          }
        }
        if (durationMs < 0) {
          if (maxTime > 0) {
            durationMs = Math.round(maxTime);
          } else if (Array.isArray(songObj.columns) && songObj.columns.length > 0) {
            durationMs = estimateColumnsDurationMs(songObj.columns, bpm || Number(songObj.bpm));
          } else if (Array.isArray(songObj.songNotes) && songObj.songNotes.length > 0) {
            let snMax = 0;
            for (let j = 0; j < songObj.songNotes.length; j++) {
              const tv = Number(songObj.songNotes[j]?.time);
              if (Number.isFinite(tv) && tv > snMax) snMax = tv;
            }
            durationMs = Math.round(snMax);
          } else {
            durationMs = 0;
          }
        }
      }
    } else if (Array.isArray(songObj.columns) && songObj.columns.length > 0) {
      if (!layerCount) {
        layerCount = Array.isArray(songObj.instruments) && songObj.instruments.length > 0
          ? songObj.instruments.length
          : 1;
      }
      if (noteCount < 0) {
        let colNotes = 0;
        for (let c = 0; c < songObj.columns.length; c++) {
          const notesArr = songObj.columns[c]?.[1];
          if (Array.isArray(notesArr)) colNotes += notesArr.length;
        }
        noteCount = colNotes;
      }
      if (durationMs < 0) {
        durationMs = estimateColumnsDurationMs(songObj.columns, bpm || Number(songObj.bpm));
      }
    } else if (Array.isArray(songObj.songNotes)) {
      if (noteCount < 0) noteCount = songObj.songNotes.length;
      if (!layerCount) {
        if (Array.isArray(songObj.songInstruments) && songObj.songInstruments.length > 0) {
          layerCount = songObj.songInstruments.length;
        } else {
          const layerSet = new Set();
          for (let j = 0; j < songObj.songNotes.length; j++) {
            const k = String(songObj.songNotes[j]?.key || '');
            const m = k.match(/^(\d*)Key/);
            layerSet.add(m && m[1] ? Number(m[1]) : 1);
          }
          layerCount = Math.max(1, layerSet.size);
        }
      }
      if (durationMs < 0) {
        let maxTime = 0;
        for (let j = 0; j < songObj.songNotes.length; j++) {
          const tv = Number(songObj.songNotes[j]?.time);
          if (Number.isFinite(tv) && tv > maxTime) maxTime = tv;
        }
        durationMs = Math.round(maxTime);
      }
    }
  }

  return {
    bpm: bpm > 0 ? bpm : 0,
    pitch: pitch || 'C',
    layerCount: Math.max(1, layerCount || 1),
    noteCount: Math.max(0, noteCount >= 0 ? noteCount : 0),
    durationMs: Math.max(0, durationMs >= 0 ? durationMs : 0),
    sourceType,
    hasMidiVariants,
    hasLyrics
  };
}

/**
 * Strip heavy payloads (rawJson / midiVariants / lyrics) from a song library record
 * so thousands of songs stay lightweight in RAM.
 */
export function normalizeLibraryMetaRecord(record) {
  const src = record && typeof record === 'object' ? record : {};
  const meta = extractSongLibraryMeta(src);
  const now = Date.now();
  const updatedAt = Number(src.updatedAt) || now;
  const addedAt = Number(src.addedAt) || updatedAt;
  return {
    id: String(src.id || ''),
    name: String(src.name || 'Untitled'),
    fileName: String(src.fileName || ''),
    activeMidiStyle: src.activeMidiStyle === 'classic' ? 'classic' : 'enhanced',
    favorite: Boolean(src.favorite),
    bpm: meta.bpm,
    pitch: meta.pitch,
    layerCount: meta.layerCount,
    noteCount: meta.noteCount,
    durationMs: meta.durationMs,
    sourceType: meta.sourceType,
    hasMidiVariants: meta.hasMidiVariants,
    hasLyrics: meta.hasLyrics,
    addedAt,
    updatedAt
  };
}

/**
 * Pure filter + sort pipeline for the unlimited song library.
 */
export function filterAndSortPlaylist(items, { query = '', category = 'all', sortBy = 'recent' } = {}) {
  const source = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  const cat = String(category || 'all');

  const filtered = source.filter((item) => {
    if (!item) return false;
    if (cat === 'fav' && !item.favorite) return false;
    else if (cat === 'solo' && (Number(item.layerCount) || 1) > 1) return false;
    else if (cat === 'ensemble' && (Number(item.layerCount) || 1) < 2) return false;
    else if (cat === 'midi' && item.sourceType !== 'midi') return false;
    else if (cat === 'sheet' && item.sourceType === 'midi') return false;

    if (q) {
      const hay = `${item.name || ''} ${item.fileName || ''} ${item.pitch || ''} ${item.sourceType || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const cmpName = (a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'nameAsc':
        return cmpName(a, b);
      case 'nameDesc':
        return cmpName(b, a);
      case 'layersAsc':
        return ((Number(a.layerCount) || 1) - (Number(b.layerCount) || 1)) || cmpName(a, b);
      case 'layersDesc':
        return ((Number(b.layerCount) || 1) - (Number(a.layerCount) || 1)) || cmpName(a, b);
      case 'bpmAsc': {
        const ba = Number(a.bpm) > 0 ? Number(a.bpm) : 9999;
        const bb = Number(b.bpm) > 0 ? Number(b.bpm) : 9999;
        return (ba - bb) || cmpName(a, b);
      }
      case 'bpmDesc':
        return ((Number(b.bpm) || 0) - (Number(a.bpm) || 0)) || cmpName(a, b);
      case 'durationDesc':
        return ((Number(b.durationMs) || 0) - (Number(a.durationMs) || 0)) || cmpName(a, b);
      case 'recent':
      default:
        return ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)) || cmpName(a, b);
    }
  });
  return sorted;
}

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
      if (!db.objectStoreNames.contains(IDB_LIB_PAYLOAD_STORE)) {
        db.createObjectStore(IDB_LIB_PAYLOAD_STORE, { keyPath: 'id' });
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
    return list
      .filter((r) => r && r.id)
      .map((r) => normalizeLibraryMetaRecord(r))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (_) {
    return [];
  }
}

export async function loadSongPayloadFromLibrary(id) {
  if (!id || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openLibraryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readonly');
      const payloadStore = tx.objectStore(IDB_LIB_PAYLOAD_STORE);
      const metaStore = tx.objectStore(IDB_LIB_STORE);
      const pReq = payloadStore.get(id);
      pReq.onsuccess = () => {
        const payload = pReq.result;
        if (payload && (payload.rawJson || payload.midiVariants)) {
          db.close();
          resolve({
            rawJson: payload.rawJson || null,
            midiVariants: payload.midiVariants || null,
            lyrics: Array.isArray(payload.lyrics) ? payload.lyrics : []
          });
          return;
        }
        // Seamless fallback for legacy v1 records still carrying inline payloads in IDB_LIB_STORE
        const mReq = metaStore.get(id);
        mReq.onsuccess = () => {
          const legacy = mReq.result;
          db.close();
          if (legacy && (legacy.rawJson || legacy.midiVariants)) {
            resolve({
              rawJson: legacy.rawJson || null,
              midiVariants: legacy.midiVariants || null,
              lyrics: Array.isArray(legacy.lyrics) ? legacy.lyrics : []
            });
          } else {
            resolve(null);
          }
        };
        mReq.onerror = () => {
          db.close();
          reject(mReq.error);
        };
      };
      pReq.onerror = () => {
        db.close();
        reject(pReq.error);
      };
    });
  } catch (_) {
    return null;
  }
}

function writeSingleEntryInTx(metaStore, payloadStore, entry, onDone) {
  const getReq = metaStore.get(entry.id);
  getReq.onsuccess = () => {
    const prev = getReq.result || null;
    const now = Date.now();
    const mergedRaw = {
      ...prev,
      ...entry,
      favorite: entry.favorite !== undefined ? Boolean(entry.favorite) : Boolean(prev?.favorite),
      addedAt: Number(prev?.addedAt) || Number(entry.addedAt) || Number(entry.updatedAt) || now,
      updatedAt: Number(entry.updatedAt) || now
    };
    const normalizedMeta = normalizeLibraryMetaRecord(mergedRaw);

    const hasIncomingPayload =
      entry.rawJson !== undefined ||
      entry.midiVariants !== undefined ||
      entry.lyrics !== undefined;

    const finalizePut = (existingPayload) => {
      const legacyPayload = prev && (prev.rawJson || prev.midiVariants || Array.isArray(prev.lyrics))
        ? {
            rawJson: prev.rawJson || null,
            midiVariants: prev.midiVariants || null,
            lyrics: Array.isArray(prev.lyrics) ? prev.lyrics : []
          }
        : null;

      if (hasIncomingPayload || legacyPayload) {
        const basePayload = existingPayload || legacyPayload || { rawJson: null, midiVariants: null, lyrics: [] };
        const nextPayload = {
          id: entry.id,
          rawJson: entry.rawJson !== undefined ? entry.rawJson : basePayload.rawJson,
          midiVariants: entry.midiVariants !== undefined
            ? (entry.midiVariants && typeof entry.midiVariants === 'object' ? entry.midiVariants : null)
            : basePayload.midiVariants,
          lyrics: entry.lyrics !== undefined
            ? (Array.isArray(entry.lyrics) ? entry.lyrics : [])
            : (Array.isArray(basePayload.lyrics) ? basePayload.lyrics : [])
        };
        payloadStore.put(nextPayload);
        normalizedMeta.hasMidiVariants = Boolean(nextPayload.midiVariants);
        normalizedMeta.hasLyrics = nextPayload.lyrics.length > 0;
        if (nextPayload.midiVariants) normalizedMeta.sourceType = 'midi';
      }

      metaStore.put(normalizedMeta);
      onDone?.(normalizedMeta);
    };

    if (hasIncomingPayload || (prev && (prev.rawJson || prev.midiVariants))) {
      const pGet = payloadStore.get(entry.id);
      pGet.onsuccess = () => finalizePut(pGet.result || null);
      pGet.onerror = () => finalizePut(null);
    } else {
      finalizePut(null);
    }
  };
  getReq.onerror = () => {
    const normalizedMeta = normalizeLibraryMetaRecord(entry);
    metaStore.put(normalizedMeta);
    if (entry.rawJson !== undefined || entry.midiVariants !== undefined || entry.lyrics !== undefined) {
      payloadStore.put({
        id: entry.id,
        rawJson: entry.rawJson || null,
        midiVariants: entry.midiVariants && typeof entry.midiVariants === 'object' ? entry.midiVariants : null,
        lyrics: Array.isArray(entry.lyrics) ? entry.lyrics : []
      });
    }
    onDone?.(normalizedMeta);
  };
}

export async function saveSongToLibrary(entry) {
  if (!entry || !entry.id) return null;
  if (typeof indexedDB === 'undefined') {
    return normalizeLibraryMetaRecord(entry);
  }
  try {
    const db = await openLibraryDb();
    let savedMeta = null;
    await new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readwrite');
      const metaStore = tx.objectStore(IDB_LIB_STORE);
      const payloadStore = tx.objectStore(IDB_LIB_PAYLOAD_STORE);
      writeSingleEntryInTx(metaStore, payloadStore, entry, (meta) => {
        savedMeta = meta;
      });
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    return savedMeta || normalizeLibraryMetaRecord(entry);
  } catch (_) {
    return normalizeLibraryMetaRecord(entry);
  }
}

export async function saveSongsBatchToLibrary(entries) {
  const validEntries = Array.isArray(entries) ? entries.filter((e) => e && e.id) : [];
  if (validEntries.length === 0) return [];
  if (typeof indexedDB === 'undefined') {
    return validEntries.map((e) => normalizeLibraryMetaRecord(e));
  }
  try {
    const db = await openLibraryDb();
    const results = new Array(validEntries.length);
    await new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readwrite');
      const metaStore = tx.objectStore(IDB_LIB_STORE);
      const payloadStore = tx.objectStore(IDB_LIB_PAYLOAD_STORE);
      validEntries.forEach((entry, idx) => {
        writeSingleEntryInTx(metaStore, payloadStore, entry, (meta) => {
          results[idx] = meta;
        });
      });
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    return results.filter(Boolean);
  } catch (_) {
    return validEntries.map((e) => normalizeLibraryMetaRecord(e));
  }
}

export async function updateSongMetaInLibrary(id, patch = {}) {
  if (!id || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openLibraryDb();
    let updatedMeta = null;
    await new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readwrite');
      const metaStore = tx.objectStore(IDB_LIB_STORE);
      const payloadStore = tx.objectStore(IDB_LIB_PAYLOAD_STORE);
      const req = metaStore.get(id);
      req.onsuccess = () => {
        const prev = req.result;
        if (!prev) return;
        const { keepUpdatedAt, ...restPatch } = patch;
        // Preserve any legacy v1 payload before saving lean metadata
        if (prev.rawJson || prev.midiVariants || Array.isArray(prev.lyrics)) {
          const pGet = payloadStore.get(id);
          pGet.onsuccess = () => {
            if (!pGet.result) {
              payloadStore.put({
                id,
                rawJson: prev.rawJson || null,
                midiVariants: prev.midiVariants || null,
                lyrics: Array.isArray(prev.lyrics) ? prev.lyrics : []
              });
            }
          };
        }
        const merged = {
          ...prev,
          ...restPatch,
          updatedAt: keepUpdatedAt
            ? (Number(prev.updatedAt) || Date.now())
            : (Number(restPatch.updatedAt) || Date.now())
        };
        updatedMeta = normalizeLibraryMetaRecord(merged);
        metaStore.put(updatedMeta);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
    return updatedMeta;
  } catch (_) {
    return null;
  }
}

export async function deleteSongFromLibrary(id) {
  if (!id || typeof indexedDB === 'undefined') return false;
  try {
    const db = await openLibraryDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readwrite');
      tx.objectStore(IDB_LIB_STORE).delete(id);
      tx.objectStore(IDB_LIB_PAYLOAD_STORE).delete(id);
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
      const tx = db.transaction([IDB_LIB_STORE, IDB_LIB_PAYLOAD_STORE], 'readwrite');
      tx.objectStore(IDB_LIB_STORE).clear();
      tx.objectStore(IDB_LIB_PAYLOAD_STORE).clear();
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

export async function saveCustomIntroImage(data) {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readwrite');
      tx.objectStore(IDB_UI_STORE).put(data, INTRO_IMAGE_KEY);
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

export async function loadCustomIntroImage() {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readonly');
      const req = tx.objectStore(IDB_UI_STORE).get(INTRO_IMAGE_KEY);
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

export async function clearCustomIntroImage() {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openUiAssetsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_UI_STORE, 'readwrite');
      tx.objectStore(IDB_UI_STORE).delete(INTRO_IMAGE_KEY);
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
