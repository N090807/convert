/**
 * Sample loader:
 * - Auto-loads the 44 built-in instruments from ./instruments/<Folder>/<File>
 * - Deduplicates shared URL fetches/decodes (e.g., Aurora Ah/Eh/Oo/Dynamic)
 * - Supports Aurora Dynamic non-repeating random take selection
 * - Supports custom user directory picker (0..20) persisted in IndexedDB
 */

import {
  BUILTIN_INSTRUMENTS,
  LEGACY_SYNTH_INSTRUMENTS,
  isInstrumentSustainable,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import {
  saveSamplesToCache,
  loadSamplesFromCache,
  clearSamplesCache
} from '../state/persistence.js';
import { yieldToMain } from '../utils/asyncYield.js';
import { fetchWithTimeout } from '../utils/safeFetch.js';
import { detectDevicePerfProfile } from '../utils/mobileLoadGovernor.js';
import { prewarmLoopableSamples } from './sampleLooper.js';

const AUDIO_FILE_RE = /^(\d{1,2})\.(mp3|wav|ogg|m4a|flac)$/i;
const AURORA_VARIANT_KEYS = ['aurora', 'aurora_eh', 'aurora_oo'];

function isDecodeConstrainedDevice() {
  const profile = detectDevicePerfProfile();
  return Boolean(profile.isMobile || profile.tier === 'low');
}

async function runBoundedPool(items, concurrency, worker) {
  if (!Array.isArray(items) || items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

export class SampleLoader {
  constructor() {
    this.sampleMap = new Map(); // "instrumentLower/keyIndex" -> AudioBuffer
    this.urlBufferCache = new Map(); // url -> Promise<AudioBuffer | null>
    this.loadedInstruments = new Set();
    this.loadedInstrumentNames = new Map();
    this.customInstruments = new Set();
    this.customInstrumentNames = new Map();
    this.pendingFetches = new Map();
    this.lastAuroraVariant = new Map(); // mappedKey -> last variant key
    this.builtinLru = []; // least-recently-used builtin keys for bounded RAM on low-end mobile
    this.cacheRestored = false;
  }

  touchBuiltinLru(targetKey) {
    const idx = this.builtinLru.indexOf(targetKey);
    if (idx >= 0) this.builtinLru.splice(idx, 1);
    this.builtinLru.push(targetKey);
  }

  pruneUnusedBuiltins(keepNames = [], maxBuiltins = 20) {
    if (this.builtinLru.length <= maxBuiltins) return;
    const protectedKeys = new Set(['grandpiano', 'piano', 'harp', 'flute']);
    for (const name of keepNames) {
      if (!name) continue;
      const b = resolveBuiltinInstrument(name);
      if (!b) continue;
      protectedKeys.add(b.id.toLowerCase());
      if (b.isDynamicAurora) {
        for (const vk of AURORA_VARIANT_KEYS) protectedKeys.add(vk);
      }
    }
    let i = 0;
    while (this.builtinLru.length > maxBuiltins && i < this.builtinLru.length) {
      const candidate = this.builtinLru[i];
      if (protectedKeys.has(candidate) || this.customInstruments.has(candidate) || this.pendingFetches.has(candidate)) {
        i++;
        continue;
      }
      this.builtinLru.splice(i, 1);
      this.loadedInstruments.delete(candidate);
      this.loadedInstrumentNames.delete(candidate);
      const b = resolveBuiltinInstrument(candidate);
      if (b && b.folder) {
        const folderPrefix = `./instruments/${encodeURIComponent(b.folder)}/`;
        for (const url of [...this.urlBufferCache.keys()]) {
          if (url.startsWith(folderPrefix)) this.urlBufferCache.delete(url);
        }
      }
      for (const k of [...this.sampleMap.keys()]) {
        if (k.startsWith(`${candidate}/`)) this.sampleMap.delete(k);
      }
    }
  }

  getBuffer(instKey, keyIndex) {
    return this.sampleMap.get(`${instKey}/${keyIndex}`) || null;
  }

  hasInstrument(instName) {
    if (!instName) return false;
    const lower = String(instName).trim().toLowerCase();
    if (this.customInstruments.has(lower) || this.loadedInstruments.has(lower)) {
      return true;
    }
    const builtin = resolveBuiltinInstrument(instName);
    return Boolean(builtin && this.loadedInstruments.has(builtin.id.toLowerCase()));
  }

  pickDynamicAuroraBuffer(mappedKey) {
    const prev = this.lastAuroraVariant.get(mappedKey);
    const available = [];
    for (const vk of AURORA_VARIANT_KEYS) {
      const buf = this.sampleMap.get(`${vk}/${mappedKey}`);
      if (buf) available.push({ vk, buf });
    }
    if (available.length === 0) return null;
    const candidates = available.length > 1
      ? available.filter((c) => c.vk !== prev)
      : available;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    this.lastAuroraVariant.set(mappedKey, chosen.vk);
    return chosen.buf;
  }

  resolveSampleForPlayback(instName, keyIndex) {
    const lower = String(instName || '').trim().toLowerCase();
    const builtin = resolveBuiltinInstrument(instName);

    if (this.customInstruments.has(lower)) {
      const customBuf = this.sampleMap.get(`${lower}/${keyIndex}`) || null;
      if (customBuf) {
        return {
          buffer: customBuf,
          builtin,
          mappedKey: keyIndex,
          extraSemitone: 0,
          pitched: builtin ? builtin.pitched : true
        };
      }
    }

    if (builtin) {
      const bKey = builtin.id.toLowerCase();
      let mappedKey = keyIndex;
      let extraSemitone = 0;

      if (keyIndex >= builtin.keyCount) {
        if (!builtin.pitched) {
          mappedKey = keyIndex % builtin.keyCount;
        } else if (builtin.keyCount === 8) {
          mappedKey = Math.max(0, Math.min(7, keyIndex - 7));
          extraSemitone = 12;
        } else {
          mappedKey = keyIndex % builtin.keyCount;
        }
      }

      const buffer = builtin.isDynamicAurora
        ? (this.pickDynamicAuroraBuffer(mappedKey) || this.sampleMap.get(`${bKey}/${mappedKey}`) || null)
        : (this.sampleMap.get(`${bKey}/${mappedKey}`) || null);

      return {
        buffer,
        builtin,
        mappedKey,
        extraSemitone,
        pitched: builtin.pitched
      };
    }

    return {
      buffer: this.sampleMap.get(`${lower}/${keyIndex}`) || null,
      builtin: null,
      mappedKey: keyIndex,
      extraSemitone: 0,
      pitched: true
    };
  }

  fetchAndDecodeUrl(ctx, url) {
    if (this.urlBufferCache.has(url)) {
      return this.urlBufferCache.get(url);
    }
    const promise = (async () => {
      try {
        const res = await fetchWithTimeout(url, { timeoutMs: 15000, retries: 1 });
        if (!res.ok) {
          this.urlBufferCache.delete(url);
          return null;
        }
        const arr = await res.arrayBuffer();
        return await ctx.decodeAudioData(arr);
      } catch (_) {
        this.urlBufferCache.delete(url);
        return null;
      }
    })();
    this.urlBufferCache.set(url, promise);
    return promise;
  }

  async fetchSingleBuiltin(ctx, builtin, onFileDone = null) {
    const targetKey = builtin.id.toLowerCase();
    if (this.loadedInstruments.has(targetKey)) return true;
    if (this.pendingFetches.has(targetKey)) {
      const ok = await this.pendingFetches.get(targetKey);
      if (onFileDone) {
        const count = builtin.isDynamicAurora
          ? AURORA_VARIANT_KEYS.reduce((s, vk) => s + (resolveBuiltinInstrument(vk)?.files?.length || 0), 0)
          : (builtin.files?.length || 0);
        for (let i = 0; i < count; i++) onFileDone(builtin.displayName || builtin.id);
      }
      return ok;
    }

    const job = (async () => {
      if (builtin.isDynamicAurora) {
        const variantDefs = AURORA_VARIANT_KEYS
          .map((vk) => resolveBuiltinInstrument(vk))
          .filter(Boolean);
        const results = await Promise.all(variantDefs.map((v) => this.fetchSingleBuiltin(ctx, v, onFileDone)));
        if (results.some(Boolean)) {
          this.loadedInstruments.add(targetKey);
          this.loadedInstrumentNames.set(targetKey, builtin.id);
          return true;
        }
        return false;
      }

      let okCount = 0;
      const constrained = isDecodeConstrainedDevice();
      const fileConcurrency = constrained ? 3 : 8;
      const sustainCfg = builtin.sustain || null;
      const shouldPrewarm = Boolean(sustainCfg && sustainCfg.loopMode !== 'none');
      const prewarmEntries = [];

      await runBoundedPool(builtin.files, fileConcurrency, async (fileName, k) => {
        const url = `./instruments/${encodeURIComponent(builtin.folder)}/${encodeURIComponent(fileName)}`;
        const decoded = await this.fetchAndDecodeUrl(ctx, url);
        if (decoded) {
          this.sampleMap.set(`${targetKey}/${k}`, decoded);
          okCount++;
          if (shouldPrewarm) {
            const noteLoop = sustainCfg?.noteLoops?.[k] || null;
            const loopHint = noteLoop
              ? { start: noteLoop.start, end: noteLoop.end, crossfade: sustainCfg.loopCrossfade || 0.08 }
              : null;
            prewarmEntries.push({ buffer: decoded, loopHint });
          }
        }
        if (onFileDone) onFileDone(builtin.displayName || builtin.id);
        if (constrained) await yieldToMain();
      });

      if (okCount > 0) {
        this.loadedInstruments.add(targetKey);
        this.loadedInstrumentNames.set(targetKey, builtin.id);
        this.touchBuiltinLru(targetKey);
        if (shouldPrewarm && prewarmEntries.length > 0) {
          prewarmLoopableSamples(prewarmEntries, ctx, yieldToMain).catch(() => {});
        }
        return true;
      }
      return false;
    })();

    this.pendingFetches.set(targetKey, job);
    try {
      return await job;
    } finally {
      this.pendingFetches.delete(targetKey);
    }
  }

  countUncachedBuiltinFiles(instrumentNames) {
    const unique = [...new Set((instrumentNames || []).filter(Boolean))];
    const seen = new Set();
    let total = 0;
    for (const instName of unique) {
      const builtin = resolveBuiltinInstrument(instName);
      if (!builtin) continue;
      if (builtin.isDynamicAurora) {
        for (const vk of AURORA_VARIANT_KEYS) {
          const vd = resolveBuiltinInstrument(vk);
          if (vd && !seen.has(vd.id) && !this.loadedInstruments.has(vd.id.toLowerCase())) {
            seen.add(vd.id);
            total += vd.files.length;
          }
        }
      } else if (!seen.has(builtin.id) && !this.loadedInstruments.has(builtin.id.toLowerCase())) {
        seen.add(builtin.id);
        total += builtin.files.length;
      }
    }
    return total;
  }

  async autoFetchSamples(ctx, instrumentNames, opts = {}) {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return 0;
    if (!ctx) return 0;

    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const unique = [...new Set((instrumentNames || []).filter(Boolean))];
    const totalFiles = onProgress ? this.countUncachedBuiltinFiles(unique) : 0;
    let doneFiles = 0;
    const notifyFile = (instName) => {
      if (!onProgress || totalFiles <= 0) return;
      doneFiles = Math.min(totalFiles, doneFiles + 1);
      const pct = Math.min(100, Math.round((doneFiles / totalFiles) * 100));
      onProgress({ done: doneFiles, total: totalFiles, pct, instName });
    };

    let loadedCount = 0;
    const instConcurrency = isDecodeConstrainedDevice() ? 2 : 4;

    await runBoundedPool(unique, instConcurrency, async (instName) => {
      const builtin = resolveBuiltinInstrument(instName);
      if (builtin) {
        this.touchBuiltinLru(builtin.id.toLowerCase());
        const ok = await this.fetchSingleBuiltin(ctx, builtin, notifyFile);
        if (ok) loadedCount++;
        return;
      }

      const keyPrefix = instName.toLowerCase();
      if (this.loadedInstruments.has(keyPrefix)) {
        loadedCount++;
        return;
      }

      let okForInst = 0;
      const keyIndices = Array.from({ length: 15 }, (_, k) => k);
      const fileConcurrency = isDecodeConstrainedDevice() ? 3 : 8;
      await runBoundedPool(keyIndices, fileConcurrency, async (k) => {
        const urls = [
          `./instruments/${instName}/${k}.mp3`,
          `./assets/audio/${instName}/${k}.mp3`,
          `./audio/${instName}/${k}.mp3`,
          `./assets/audio/${instName}/${k}.ogg`,
          `./audio/${instName}/${k}.ogg`,
          `./assets/audio/${instName}/${k}.wav`,
          `./audio/${instName}/${k}.wav`
        ];
        for (const url of urls) {
          const decoded = await this.fetchAndDecodeUrl(ctx, url);
          if (decoded) {
            this.sampleMap.set(`${keyPrefix}/${k}`, decoded);
            okForInst++;
            break;
          }
        }
      });

      if (okForInst > 0) {
        this.loadedInstruments.add(keyPrefix);
        this.loadedInstrumentNames.set(keyPrefix, instName);
        loadedCount++;
      }
    });

    this.pruneUnusedBuiltins(unique, 20);
    return loadedCount;
  }

  async loadSamplesFromFileList(ctx, fileList, opts = {}) {
    if (!ctx) return { decodedCount: 0, instrumentsFound: [] };
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const files = Array.from(fileList || []);
    let decodedCount = 0;
    const instrumentsFound = new Set();
    const cacheEntries = [];
    const jobs = [];

    for (const file of files) {
      const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
      const parts = rel.split('/').filter(Boolean);
      const filename = parts[parts.length - 1];
      const m = AUDIO_FILE_RE.exec(filename);
      if (!m) continue;
      const keyIdx = parseInt(m[1], 10);
      if (keyIdx < 0 || keyIdx > 20) continue;
      const folderName = parts.length >= 2 ? parts[parts.length - 2] : '';
      if (!folderName) continue;
      const instKey = folderName.toLowerCase();
      jobs.push({ file, keyIdx, folderName, instKey });
    }

    const BATCH_SIZE = 8;
    let processed = 0;
    if (onProgress && jobs.length > 0) {
      onProgress({ done: 0, total: jobs.length, pct: 4, stage: 'Đang giải mã mẫu âm thanh' });
    }
    for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
      const batch = jobs.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async ({ file, keyIdx, folderName, instKey }) => {
        try {
          const arr = await file.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr.slice(0));
          const id = `${instKey}/${keyIdx}`;
          this.sampleMap.set(id, buf);
          instrumentsFound.add(instKey);
          this.customInstruments.add(instKey);
          this.customInstrumentNames.set(instKey, folderName);
          this.loadedInstrumentNames.set(instKey, folderName);
          cacheEntries.push({
            id,
            instLower: instKey,
            instName: folderName,
            keyIdx,
            arrayBuffer: arr,
            mimeType: file.type || 'audio/mpeg'
          });
          decodedCount++;
        } catch (_) {}
        processed++;
      }));
      if (onProgress && jobs.length > 0) {
        const pct = Math.min(90, Math.round((processed / jobs.length) * 90));
        onProgress({ done: processed, total: jobs.length, pct, stage: 'Đang giải mã mẫu âm thanh' });
      }
      await yieldToMain();
    }

    for (const inst of instrumentsFound) {
      this.loadedInstruments.add(inst);
    }

    if (cacheEntries.length > 0) {
      if (onProgress) onProgress({ done: jobs.length, total: jobs.length, pct: 95, stage: 'Đang lưu bộ nhớ đệm' });
      await saveSamplesToCache(cacheEntries);
    }
    if (onProgress) onProgress({ done: jobs.length, total: jobs.length, pct: 100, stage: 'Hoàn tất' });

    return { decodedCount, instrumentsFound: [...instrumentsFound] };
  }

  async restoreCachedSamples(ctx, opts = {}) {
    if (!ctx || this.cacheRestored) return { decodedCount: 0, instrumentsFound: [] };
    this.cacheRestored = true;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const records = await loadSamplesFromCache();
    if (!records.length) return { decodedCount: 0, instrumentsFound: [] };

    let decodedCount = 0;
    let processed = 0;
    const instrumentsFound = new Set();
    const constrained = isDecodeConstrainedDevice();
    const BATCH_SIZE = constrained ? 3 : 8;
    const prewarmEntries = [];

    for (let i = 0; i < records.length; i += BATCH_SIZE) {
      const batch = records.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async (rec) => {
        processed++;
        if (!rec || !rec.arrayBuffer || !rec.id) return;
        if (this.sampleMap.has(rec.id)) return;
        try {
          const buf = await ctx.decodeAudioData(rec.arrayBuffer.slice(0));
          this.sampleMap.set(rec.id, buf);
          instrumentsFound.add(rec.instLower);
          this.customInstruments.add(rec.instLower);
          this.loadedInstruments.add(rec.instLower);
          if (rec.instName) {
            this.customInstrumentNames.set(rec.instLower, rec.instName);
            if (!this.loadedInstrumentNames.has(rec.instLower)) {
              this.loadedInstrumentNames.set(rec.instLower, rec.instName);
            }
          }
          if (isInstrumentSustainable(rec.instName || rec.instLower)) {
            prewarmEntries.push({ buffer: buf, loopHint: null });
          }
          decodedCount++;
        } catch (_) {}
      }));
      if (onProgress) {
        const pct = Math.min(100, Math.round((processed / Math.max(1, records.length)) * 100));
        onProgress({ done: processed, total: records.length, pct });
      }
      await yieldToMain();
    }

    if (prewarmEntries.length > 0) {
      prewarmLoopableSamples(prewarmEntries, ctx, yieldToMain).catch(() => {});
    }

    return { decodedCount, instrumentsFound: [...instrumentsFound] };
  }

  async clearCache() {
    for (const instLower of this.customInstruments) {
      for (const key of [...this.sampleMap.keys()]) {
        if (key.startsWith(`${instLower}/`)) this.sampleMap.delete(key);
      }
      const builtin = resolveBuiltinInstrument(instLower);
      if (!builtin || builtin.id.toLowerCase() !== instLower) {
        this.loadedInstruments.delete(instLower);
        this.loadedInstrumentNames.delete(instLower);
      }
    }
    this.customInstruments.clear();
    this.customInstrumentNames.clear();
    this.cacheRestored = false;
    return clearSamplesCache();
  }

  getInstrumentCatalog(songLayers = []) {
    const builtinSeen = new Set();
    const builtin = BUILTIN_INSTRUMENTS.map((b) => {
      const k = b.id.toLowerCase();
      builtinSeen.add(k);
      return {
        id: b.id,
        label: b.displayName,
        isLoaded: this.loadedInstruments.has(k),
        isSustainable: Boolean(b.sustain)
      };
    });

    const custom = [];
    for (const [k, origName] of this.customInstrumentNames.entries()) {
      custom.push({
        id: origName,
        label: origName,
        isLoaded: true,
        isSustainable: isInstrumentSustainable(origName),
        isBuiltinOverride: builtinSeen.has(k)
      });
    }
    custom.sort((a, b) => a.label.localeCompare(b.label));

    const synthMap = new Map();
    for (const inst of LEGACY_SYNTH_INSTRUMENTS) {
      synthMap.set(inst.toLowerCase(), inst);
    }
    for (const l of songLayers) {
      for (const cand of [l.name, l.defaultName]) {
        if (!cand) continue;
        const k = cand.toLowerCase();
        if (!builtinSeen.has(k) && !this.customInstruments.has(k) && !resolveBuiltinInstrument(cand)) {
          if (!synthMap.has(k)) synthMap.set(k, cand);
        }
      }
    }
    const synth = [...synthMap.values()]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        id: name,
        label: name,
        isLoaded: false,
        isSustainable: isInstrumentSustainable(name)
      }));

    return { builtin, custom, synth };
  }
}
