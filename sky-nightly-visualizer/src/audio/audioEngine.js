/**
 * Web Audio Engine:
 * - Lookahead scheduler, playback rate, seek, mid-sustain resume, A-B Loop
 * - Per-layer Gain + StereoPannerNode (Auto-Stage & manual Pan)
 * - Sky Realm Reverb presets, wet mix, and live pitch transpose (±12)
 * - AnalyserNode FFT tap, MediaStream recording tap, and Practice wait gate
 */

import { DEFAULT_LIVE_HOLD_MS, REVERB_PRESETS } from '../config/skyConstants.js';
import { getLoopableSample } from './sampleLooper.js';
import { buildSustainedSynthNodes, schedulePluckedSynth } from './synthVoice.js';
import { SampleLoader } from './sampleLoader.js';

const CORE_DEFAULT_INSTRUMENTS = ['GrandPiano'];
const impulseResponseCache = new WeakMap();
const softClipCurveCache = new Map();

/**
 * Detect mobile / touch-viewport runtime where OS efficiency-core scheduling
 * and micro-speaker resonance require larger AudioContext ring buffers,
 * shorter convolver IR, tighter voice caps, and higher high-pass protection.
 */
export function isMobileAudioDevice() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      return window.innerWidth <= 900 || (typeof navigator !== 'undefined' && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || ''));
    }
  } catch (_) {}
  const touchPts = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0;
  return touchPts > 0 && window.innerWidth <= 900;
}

/**
 * Compute ensemble gain headroom scale so multi-layer arrangements (6–16 layers)
 * do not saturate the compressor/limiter or distort weak laptop/phone speakers.
 */
export function computeEnsembleGainScale(audibleCount) {
  const n = Math.max(1, Number(audibleCount) || 1);
  if (n <= 2) return 1.0;
  return Math.max(0.50, 1.0 / Math.pow(n * 0.5, 0.36));
}

/**
 * Symmetric soft-clipper curve for WaveShaperNode.
 * Linear (unity gain, zero distortion) in [-0.80, +0.80], then C1 smooth tanh knee
 * saturating asymptotically to ±0.985 so DAC output never hits hard clipping ±1.0.
 * @param {number} samples Odd sample count (default 2049 for exact 0-crossing)
 * @param {number} inputScale Effective input span represented by [-1, +1] (use 2.0 with 0.5x pre-gain)
 * @returns {Float32Array}
 */
export function createSoftClipCurve(samples = 2049, inputScale = 1.0) {
  const n = Math.max(257, Math.round(samples) | 1);
  const scale = Number.isFinite(inputScale) && inputScale > 0 ? inputScale : 1.0;
  const key = `${n}:${scale}`;
  if (softClipCurveCache.has(key)) return softClipCurveCache.get(key);
  const curve = new Float32Array(n);
  const knee = 0.80;
  const headroom = 0.185; // 0.80 + 0.185 = 0.985 hard ceiling
  for (let i = 0; i < n; i++) {
    const x = ((i * 2) / (n - 1) - 1) * scale;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      curve[i] = Math.sign(x) * (knee + headroom * Math.tanh((ax - knee) / headroom));
    }
  }
  softClipCurveCache.set(key, curve);
  return curve;
}

export function createImpulseResponse(durationSec, decay, targetCtx, damp = 0.62) {
  const rate = targetCtx.sampleRate;
  const cacheKey = `${rate}:${durationSec}:${decay}:${damp}`;
  let perCtx = impulseResponseCache.get(targetCtx);
  if (perCtx && perCtx.has(cacheKey)) {
    return perCtx.get(cacheKey);
  }
  const length = Math.max(rate * 0.2, Math.floor(rate * durationSec));
  const impulse = targetCtx.createBuffer(2, length, rate);
  const dryFactor = 1 - damp;
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;
      lp = lp * damp + white * dryFactor;
      data[i] = lp * env * 0.55;
    }
  }
  if (!perCtx) {
    perCtx = new Map();
    impulseResponseCache.set(targetCtx, perCtx);
  }
  perCtx.set(cacheKey, impulse);
  return impulse;
}

export class SkyAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.speakerHpFilter = null;
    this.speakerMudFilter = null;
    this.reverbHpFilter = null;
    this.softClipPreGain = null;
    this.softClipper = null;
    this.dryBus = null;
    this.reverbSend = null;
    this.convolver = null;
    this.analyser = null;
    this.recordingDest = null;
    this.layerGains = [];
    this.layerPanners = [];

    // Built-in MIDI -> Reference WAV A/B Comparison
    this.referencePcm = null;
    this.referenceBuffer = null;
    this.compareWavEnabled = false;
    this.refGain = null;
    this.refSource = null;

    this.sampleLoader = new SampleLoader();
    this.activeSources = new Set();
    this.activeKeyVoices = new Map();
    this.corePreloaded = false;

    this.masterVolume = 1.0;
    this.reverbEnabled = true;
    this.reverbPreset = 'forest';
    this.reverbWet = 30;
    this.stereoAutoStage = true;
    this.transposeSemitones = 0;
    this.globalSustainEnabled = true;
    this.speakerSafeMode = true;

    // A-B Loop state
    this.loopEnabled = false;
    this.loopA = null;
    this.loopB = null;

    // Practice Wait-for-Note state
    this.practiceWaitMode = false;
    this.practiceLayerIndex = -1;
    this.autoPlayMutedLayer = -1;
    this.waitingKeys = new Set();
    this.waitingTimeMs = null;
    this.pendingAccompanimentNotes = [];
    this.lastPracticeClearedMs = -1;

    // Scheduler state
    this.song = null;
    this.isPlaying = false;
    this.playbackRate = 1.0;
    this.seekOffsetMs = 0;
    this.playStartAudioTime = 0;
    this.nextNoteIdx = 0;
    this.schedulerTimer = null;
    this.lookaheadMs = 155;

    this.onEnded = null;
    this.onPlayStateChange = null;
    this.onLoopWrapped = null;
    this.onPracticeWaitChange = null;
    this.onLiveNote = null;
    this._liveTokenSeq = 0;
    this.onLiveNoteStart = null;
    this.onLiveNoteEnd = null;
  }

  get loadedInstruments() {
    return this.sampleLoader.loadedInstruments;
  }

  get loadedInstrumentNames() {
    return this.sampleLoader.loadedInstrumentNames;
  }

  get sampleMap() {
    return this.sampleLoader.sampleMap;
  }

  hasSampleForInstrument(instName) {
    return this.sampleLoader.hasInstrument(instName);
  }

  getEffectiveReverbSendGain() {
    if (!this.reverbEnabled || this.reverbPreset === 'off') return 0;
    return Math.max(0, Math.min(1, this.reverbWet / 100));
  }

  initContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const isMobile = isMobileAudioDevice();
    this.isMobileProfile = isMobile;
    if (isMobile) {
      this.lookaheadMs = 210;
      try {
        this.ctx = new AudioCtx({ latencyHint: 'playback', sampleRate: 44100 });
      } catch (_) {
        try {
          this.ctx = new AudioCtx({ latencyHint: 'playback' });
        } catch (__) {
          this.ctx = new AudioCtx();
        }
      }
    } else {
      try {
        this.ctx = new AudioCtx({ latencyHint: 0.036 });
      } catch (_) {
        this.ctx = new AudioCtx();
      }
    }
    const now = this.ctx.currentTime;

    this.reverbHpFilter = this.ctx.createBiquadFilter();
    this.reverbHpFilter.type = 'highpass';
    this.reverbHpFilter.frequency.setValueAtTime(isMobile ? 210 : 170, now);
    this.reverbHpFilter.Q.setValueAtTime(0.707, now);

    const hpFreq = this.speakerSafeMode ? (isMobile ? 135 : 92) : 36;
    const mudFreq = isMobile ? 205 : 185;
    const mudGain = this.speakerSafeMode ? (isMobile ? -3.6 : -3.2) : 0;

    this.speakerHpFilter = this.ctx.createBiquadFilter();
    this.speakerHpFilter.type = 'highpass';
    this.speakerHpFilter.frequency.setValueAtTime(hpFreq, now);
    this.speakerHpFilter.Q.setValueAtTime(0.707, now);

    this.speakerMudFilter = this.ctx.createBiquadFilter();
    this.speakerMudFilter.type = 'peaking';
    this.speakerMudFilter.frequency.setValueAtTime(mudFreq, now);
    this.speakerMudFilter.Q.setValueAtTime(1.1, now);
    this.speakerMudFilter.gain.setValueAtTime(mudGain, now);

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-11, now);
    this.compressor.knee.setValueAtTime(18, now);
    this.compressor.ratio.setValueAtTime(4.2, now);
    this.compressor.attack.setValueAtTime(0.003, now);
    this.compressor.release.setValueAtTime(0.18, now);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.masterVolume, now);

    this.softClipPreGain = this.ctx.createGain();
    this.softClipPreGain.gain.setValueAtTime(0.5, now);

    this.softClipper = this.ctx.createWaveShaper();
    this.softClipper.curve = createSoftClipCurve(2049, 2.0);
    this.softClipper.oversample = 'none';

    this.dryBus = this.ctx.createGain();
    this.dryBus.gain.setValueAtTime(this.compareWavEnabled ? 0.0 : 0.92, now);

    this.reverbSend = this.ctx.createGain();
    this.reverbSend.gain.setValueAtTime(
      this.compareWavEnabled ? 0.0 : this.getEffectiveReverbSendGain(),
      now
    );

    this.refGain = this.ctx.createGain();
    this.refGain.gain.setValueAtTime(this.compareWavEnabled ? 1.0 : 0.0, now);

    const preset = REVERB_PRESETS[this.reverbPreset] || REVERB_PRESETS.forest;
    const maxIrDur = isMobile ? 1.1 : 2.0;
    const irDur = this.speakerSafeMode ? Math.min(preset.duration, maxIrDur) : (isMobile ? Math.min(preset.duration, 1.8) : preset.duration);
    const irDecay = (this.speakerSafeMode && isMobile) ? preset.decay + 0.55 : preset.decay;
    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = createImpulseResponse(irDur, irDecay, this.ctx, preset.damp);

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.78;

    this.dryBus.connect(this.speakerHpFilter);
    this.reverbSend.connect(this.reverbHpFilter);
    this.reverbHpFilter.connect(this.convolver);
    this.convolver.connect(this.speakerHpFilter);
    this.speakerHpFilter.connect(this.speakerMudFilter);
    this.speakerMudFilter.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.refGain.connect(this.masterGain);
    this.masterGain.connect(this.softClipPreGain);
    this.softClipPreGain.connect(this.softClipper);
    this.softClipper.connect(this.ctx.destination);
    this.softClipper.connect(this.analyser);

    if (this.recordingDest) {
      this.softClipper.connect(this.recordingDest);
    }

    if (this.song) this.rebuildLayerMixer(this.song.layers);
  }

  isActivelyProducingSound() {
    return Boolean(this.isPlaying || this.activeSources.size > 0 || this.refSource);
  }

  getFrequencyData(outUint8Array) {
    if (!this.analyser || !outUint8Array) return false;
    this.analyser.getByteFrequencyData(outUint8Array);
    return true;
  }

  async preloadCoreDefaults() {
    if (this.corePreloaded) return 0;
    if (typeof location !== 'undefined' && location.protocol === 'file:') return 0;
    // Skip idle preloading if a real song is already loaded and doesn't need GrandPiano
    if (this.song && !this.song.isFreePlay) {
      const usesCore = this.song.layers.some((l) => l.name === 'GrandPiano');
      if (!usesCore) return 0;
    }
    this.corePreloaded = true;
    return this.autoFetchSamples(CORE_DEFAULT_INSTRUMENTS);
  }

  getRecordingAudioStream() {
    this.initContext();
    if (!this.recordingDest && typeof this.ctx.createMediaStreamDestination === 'function') {
      this.recordingDest = this.ctx.createMediaStreamDestination();
      (this.softClipper || this.masterGain).connect(this.recordingDest);
    }
    return this.recordingDest ? this.recordingDest.stream : null;
  }

  rebuildLayerMixer(layers) {
    if (!this.ctx) return;
    for (const g of this.layerGains) {
      try { g.disconnect(); } catch (_) {}
    }
    for (const p of this.layerPanners) {
      try { p.disconnect(); } catch (_) {}
    }

    const supportsPanner = typeof this.ctx.createStereoPanner === 'function';
    this.layerGains = [];
    this.layerPanners = [];

    for (let i = 0; i < layers.length; i++) {
      const g = this.ctx.createGain();
      if (supportsPanner) {
        const panner = this.ctx.createStereoPanner();
        g.connect(panner);
        panner.connect(this.dryBus);
        panner.connect(this.reverbSend);
        this.layerPanners.push(panner);
      } else {
        g.connect(this.dryBus);
        g.connect(this.reverbSend);
      }
      this.layerGains.push(g);
    }
    this.updateLayerGains();
  }

  isLayerAudible(layerIndex) {
    if (!this.song) return false;
    const layers = this.song.layers;
    const layer = layers[layerIndex];
    if (!layer) return false;
    const anySolo = layers.some((l) => l.solo);
    return anySolo ? layer.solo : !layer.muted;
  }

  isLayerSustained(layerIndex) {
    if (!this.globalSustainEnabled || !this.song) return false;
    const layer = this.song.layers[layerIndex];
    return Boolean(layer && layer.sustainEnabled);
  }

  updateLayerGains() {
    if (!this.ctx || !this.song) return;
    const now = this.ctx.currentTime;
    let audibleCount = 0;
    for (let i = 0; i < this.song.layers.length; i++) {
      if (this.isLayerAudible(i)) audibleCount++;
    }
    const polyScale = computeEnsembleGainScale(audibleCount);
    this.song.layers.forEach((layer, idx) => {
      const node = this.layerGains[idx];
      if (node) {
        const audible = this.isLayerAudible(idx);
        const target = audible ? Math.max(0, (layer.volume / 100) * 0.42 * polyScale) : 0;
        node.gain.setTargetAtTime(target, now, 0.014);
      }
      const panner = this.layerPanners[idx];
      if (panner) {
        const panVal = this.stereoAutoStage
          ? Math.max(-1, Math.min(1, (layer.pan ?? 0) / 100))
          : 0;
        panner.pan.setTargetAtTime(panVal, now, 0.02);
      }
    });
  }

  setSpeakerSafeMode(enabled) {
    const next = Boolean(enabled);
    if (this.speakerSafeMode === next) return;
    this.speakerSafeMode = next;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const isMobile = Boolean(this.isMobileProfile || isMobileAudioDevice());
    if (this.speakerHpFilter) {
      this.speakerHpFilter.frequency.setTargetAtTime(next ? (isMobile ? 135 : 92) : 36, now, 0.025);
    }
    if (this.speakerMudFilter) {
      this.speakerMudFilter.frequency.setTargetAtTime(isMobile ? 205 : 185, now, 0.025);
      this.speakerMudFilter.gain.setTargetAtTime(next ? (isMobile ? -3.6 : -3.2) : 0, now, 0.025);
    }
    if (this.convolver) {
      const preset = REVERB_PRESETS[this.reverbPreset] || REVERB_PRESETS.forest;
      const maxIr = isMobile ? 1.1 : 2.0;
      const irDur = next ? Math.min(preset.duration, maxIr) : (isMobile ? Math.min(preset.duration, 1.8) : preset.duration);
      const irDecay = (next && isMobile) ? preset.decay + 0.55 : preset.decay;
      this.convolver.buffer = createImpulseResponse(irDur, irDecay, this.ctx, preset.damp);
    }
  }

  setMasterVolume(vol) {
    this.masterVolume = vol;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.015);
    }
  }

  setReverb(enabled) {
    this.reverbEnabled = Boolean(enabled);
    if (this.ctx && this.reverbSend && !this.compareWavEnabled) {
      this.reverbSend.gain.setTargetAtTime(this.getEffectiveReverbSendGain(), this.ctx.currentTime, 0.03);
    }
  }

  setReverbPreset(presetId, wetPct = null) {
    const preset = REVERB_PRESETS[presetId] || REVERB_PRESETS.forest;
    const prevPreset = this.reverbPreset;
    this.reverbPreset = preset.id;
    if (wetPct !== null && Number.isFinite(wetPct)) {
      this.reverbWet = Math.max(0, Math.min(100, Math.round(wetPct)));
    } else if (prevPreset !== preset.id) {
      this.reverbWet = preset.defaultWet;
    }

    if (this.ctx && this.convolver && prevPreset !== preset.id) {
      const isMobile = Boolean(this.isMobileProfile || isMobileAudioDevice());
      const maxIr = isMobile ? 1.1 : 2.0;
      const irDur = this.speakerSafeMode ? Math.min(preset.duration, maxIr) : (isMobile ? Math.min(preset.duration, 1.8) : preset.duration);
      const irDecay = (this.speakerSafeMode && isMobile) ? preset.decay + 0.55 : preset.decay;
      this.convolver.buffer = createImpulseResponse(irDur, irDecay, this.ctx, preset.damp);
    }
    if (this.ctx && this.reverbSend && !this.compareWavEnabled) {
      this.reverbSend.gain.setTargetAtTime(this.getEffectiveReverbSendGain(), this.ctx.currentTime, 0.03);
    }
  }

  hasReferenceWav() {
    return Boolean(this.referencePcm && this.referencePcm.mono && this.referencePcm.mono.length > 0);
  }

  setReferenceWavPcm(pcmObj) {
    this.stopReferenceSource();
    this.referencePcm = (pcmObj && pcmObj.mono && pcmObj.mono.length > 0)
      ? { mono: pcmObj.mono, sampleRate: pcmObj.sampleRate || 24000 }
      : null;
    this.referenceBuffer = null;
    this.compareWavEnabled = false;
    this.applyCompareBusGains();
  }

  stopReferenceSource() {
    if (this.refSource) {
      try {
        this.refSource.onended = null;
        this.refSource.stop();
        this.refSource.disconnect();
      } catch (_) {}
      this.refSource = null;
    }
  }

  ensureReferenceBuffer() {
    if (!this.ctx || !this.hasReferenceWav()) return null;
    if (!this.referenceBuffer) {
      const { mono, sampleRate } = this.referencePcm;
      const buf = this.ctx.createBuffer(1, mono.length, sampleRate);
      buf.copyToChannel(mono, 0);
      this.referenceBuffer = buf;
    }
    return this.referenceBuffer;
  }

  startReferenceSourceAt(songTimeMs) {
    this.stopReferenceSource();
    if (!this.compareWavEnabled || !this.isPlaying || !this.ctx || !this.refGain) return;
    const buf = this.ensureReferenceBuffer();
    if (!buf) return;
    const offsetSec = Math.max(0, songTimeMs / 1000);
    if (offsetSec >= buf.duration - 0.02) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(this.playbackRate, this.ctx.currentTime);
    src.connect(this.refGain);
    src.onended = () => {
      if (this.refSource === src) this.refSource = null;
    };
    src.start(this.ctx.currentTime + 0.004, offsetSec);
    this.refSource = src;
  }

  applyCompareBusGains() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const wavOn = Boolean(this.compareWavEnabled);
    if (this.dryBus) {
      this.dryBus.gain.setTargetAtTime(wavOn ? 0.0 : 0.92, now, 0.018);
    }
    if (this.reverbSend) {
      this.reverbSend.gain.setTargetAtTime(wavOn ? 0.0 : this.getEffectiveReverbSendGain(), now, 0.018);
    }
    if (this.refGain) {
      this.refGain.gain.setTargetAtTime(wavOn ? 1.0 : 0.0, now, 0.018);
    }
  }

  setCompareWavEnabled(enabled) {
    const next = Boolean(enabled) && this.hasReferenceWav();
    if (next) this.initContext();
    this.compareWavEnabled = next;
    this.applyCompareBusGains();
    if (this.isPlaying) {
      const curMs = this.getCurrentTimeMs();
      if (next) {
        this.startReferenceSourceAt(curMs);
      } else {
        this.stopReferenceSource();
        this.triggerMidSustainNotes(curMs);
      }
    } else if (!next) {
      this.stopReferenceSource();
    }
    return this.compareWavEnabled;
  }

  setStereoAutoStage(enabled) {
    this.stereoAutoStage = Boolean(enabled);
    this.updateLayerGains();
  }

  setTranspose(semitones) {
    this.transposeSemitones = Math.max(-12, Math.min(12, Math.round(semitones)));
  }

  setGlobalSustain(enabled) {
    this.globalSustainEnabled = Boolean(enabled);
  }

  setLoopConfig({ enabled, loopA, loopB }) {
    if (enabled !== undefined) this.loopEnabled = Boolean(enabled);
    if (loopA !== undefined) this.loopA = loopA;
    if (loopB !== undefined) this.loopB = loopB;
  }

  setPracticeWaitMode(enabled, targetLayerIdx = -1) {
    this.practiceWaitMode = Boolean(enabled);
    this.practiceLayerIndex = targetLayerIdx;
    this.clearPracticeWait();
  }

  setAutoPlayMutedLayer(idx) {
    this.autoPlayMutedLayer = Number.isInteger(idx) ? idx : -1;
  }

  resolvePracticeLayerIndex() {
    if (!this.song || this.song.layers.length === 0) return -1;
    if (this.practiceLayerIndex >= 0 && this.practiceLayerIndex < this.song.layers.length) {
      return this.practiceLayerIndex;
    }
    const firstAudible = this.song.layers.findIndex((_, idx) => this.isLayerAudible(idx));
    return firstAudible >= 0 ? firstAudible : 0;
  }

  clearPracticeWait() {
    this.pendingAccompanimentNotes = [];
    if (this.waitingKeys.size > 0 || this.waitingTimeMs !== null) {
      this.waitingKeys.clear();
      this.waitingTimeMs = null;
      if (this.onPracticeWaitChange) this.onPracticeWaitChange([]);
    }
    this.lastPracticeClearedMs = -1;
  }

  satisfyPracticeKey(keyIdx) {
    if (!this.practiceWaitMode || this.waitingKeys.size === 0) return;
    if (!this.waitingKeys.has(keyIdx)) return;
    this.waitingKeys.delete(keyIdx);
    if (this.waitingKeys.size === 0 && this.waitingTimeMs !== null) {
      const resumeMs = this.waitingTimeMs;
      const pending = this.pendingAccompanimentNotes;
      this.pendingAccompanimentNotes = [];
      this.lastPracticeClearedMs = resumeMs + 22;
      this.waitingTimeMs = null;
      if (this.ctx) {
        const nowAudio = this.ctx.currentTime + 0.004;
        for (let i = 0; i < pending.length; i++) {
          const n2 = pending[i];
          const hSec = n2.durationMs > 0 ? (n2.durationMs / (1000 * this.playbackRate)) : 0;
          this.scheduleNote(n2.layer, n2.key, nowAudio, false, hSec, false);
        }
        this.seekOffsetMs = resumeMs;
        this.playStartAudioTime = this.ctx.currentTime;
      }
      if (this.onPracticeWaitChange) this.onPracticeWaitChange([]);
      if (this.isPlaying) this.schedulerTick();
    } else if (this.onPracticeWaitChange) {
      this.onPracticeWaitChange([...this.waitingKeys]);
    }
  }

  /**
   * Look up expected real-time sustain duration (ms) for a live-played key on layerIndex
   * near the current playhead, falling back to DEFAULT_LIVE_HOLD_MS.
   */
  resolveExpectedHoldDurationMs(layerIndex, keyIndex) {
    if (!this.song || !Array.isArray(this.song.notes) || this.song.notes.length === 0) {
      return DEFAULT_LIVE_HOLD_MS;
    }
    const nowMs = this.getCurrentTimeMs();
    const minT = Math.max(0, nowMs - 220);
    const maxT = nowMs + 220;
    let idx = this.findNoteIndex(minT);
    const notes = this.song.notes;
    let bestDur = 0;
    let bestAbsDt = Infinity;

    while (idx < notes.length && notes[idx].time <= maxT) {
      const n = notes[idx++];
      if (n.layer !== layerIndex || n.key !== keyIndex) continue;
      if (!n.durationMs || n.durationMs < 150) continue;
      const absDt = Math.abs(n.time - nowMs);
      if (absDt < bestAbsDt) {
        bestAbsDt = absDt;
        bestDur = n.durationMs;
      }
    }

    if (bestDur >= 150) {
      return Math.max(150, Math.round(bestDur / Math.max(0.25, this.playbackRate)));
    }
    return DEFAULT_LIVE_HOLD_MS;
  }

  loadSong(song) {
    this.stop();
    this.song = song;
    this.seekOffsetMs = 0;
    this.nextNoteIdx = 0;
    this.autoPlayMutedLayer = -1;
    this.clearPracticeWait();
    this.setReverb(song.reverb);
    if (this.ctx) this.rebuildLayerMixer(song.layers);
  }

  getCurrentTimeMs() {
    if (!this.song) return 0;
    if (this.practiceWaitMode && this.waitingKeys.size > 0 && this.waitingTimeMs !== null) {
      return this.waitingTimeMs;
    }
    if (!this.isPlaying || !this.ctx) return this.seekOffsetMs;
    const elapsed = (this.ctx.currentTime - this.playStartAudioTime) * 1000 * this.playbackRate;
    return Math.min(this.song.durationMs, Math.max(0, this.seekOffsetMs + elapsed));
  }

  findNoteIndex(timeMs) {
    const notes = this.song ? this.song.notes : [];
    let lo = 0;
    let hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid].time < timeMs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  triggerMidSustainNotes(seekTimeMs) {
    if (!this.song || !this.ctx || !this.globalSustainEnabled) return;
    const lookbackMs = Math.max(0, this.song.maxNoteDurationMs || 0);
    if (lookbackMs < 80) return;

    const notes = this.song.notes;
    let idx = this.findNoteIndex(Math.max(0, seekTimeMs - lookbackMs));
    const nowAudio = this.ctx.currentTime + 0.008;
    const cutoffMs = seekTimeMs - (this.practiceWaitMode ? 22 : 0);

    while (idx < notes.length && notes[idx].time < cutoffMs) {
      const n = notes[idx++];
      if (!n.durationMs || n.durationMs < 150) continue;
      if (!this.isLayerSustained(n.layer) || !this.isLayerAudible(n.layer)) continue;
      if (n.layer === this.autoPlayMutedLayer) continue;
      if (this.practiceWaitMode && n.layer === this.resolvePracticeLayerIndex()) continue;
      const remainingMs = (n.time + n.durationMs) - seekTimeMs;
      if (remainingMs > 80) {
        const remainSec = remainingMs / (1000 * this.playbackRate);
        this.scheduleNote(n.layer, n.key, nowAudio, false, remainSec, true);
      }
    }
  }

  play() {
    if (!this.song) return;
    this.initContext();
    if (this.isPlaying) return;
    if (this.seekOffsetMs >= this.song.durationMs - 40) {
      this.seekOffsetMs = 0;
      this.clearPracticeWait();
    }
    this.isPlaying = true;
    this.playStartAudioTime = this.ctx.currentTime;
    this.nextNoteIdx = this.findNoteIndex(this.seekOffsetMs);
    this.triggerMidSustainNotes(this.seekOffsetMs);
    if (this.compareWavEnabled) {
      this.startReferenceSourceAt(this.seekOffsetMs);
    }
    this.schedulerTick();
    const tickIntervalMs = this.isMobileProfile ? 32 : 22;
    this.schedulerTimer = setInterval(() => this.schedulerTick(), tickIntervalMs);
    if (this.onPlayStateChange) this.onPlayStateChange(true);
  }

  pause() {
    if (!this.isPlaying) return;
    this.seekOffsetMs = this.getCurrentTimeMs();
    this.isPlaying = false;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.stopReferenceSource();
    this.stopAllActiveSources();
    if (this.onPlayStateChange) this.onPlayStateChange(false);
  }

  stop() {
    this.pause();
    this.seekOffsetMs = 0;
    this.nextNoteIdx = 0;
    this.clearPracticeWait();
  }

  seek(timeMs) {
    if (!this.song) return;
    const clamped = Math.max(0, Math.min(this.song.durationMs, timeMs));
    this.clearPracticeWait();
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.stopReferenceSource();
      this.stopAllActiveSources();
      this.seekOffsetMs = clamped;
      this.playStartAudioTime = this.ctx.currentTime;
      this.nextNoteIdx = this.findNoteIndex(clamped);
      this.triggerMidSustainNotes(clamped);
      if (this.compareWavEnabled) {
        this.startReferenceSourceAt(clamped);
      }
      this.schedulerTick();
    } else {
      this.seekOffsetMs = clamped;
      this.nextNoteIdx = this.findNoteIndex(clamped);
    }
  }

  setPlaybackRate(rate) {
    const safeRate = Number.isFinite(Number(rate))
      ? Math.max(0.25, Math.min(3.0, Math.round(Number(rate) * 100) / 100))
      : 1.0;
    if (safeRate === this.playbackRate) return;
    if (this.isPlaying && this.ctx) {
      const cur = this.getCurrentTimeMs();
      this.stopReferenceSource();
      this.stopAllActiveSources();
      this.playbackRate = safeRate;
      this.seekOffsetMs = cur;
      this.playStartAudioTime = this.ctx.currentTime;
      this.nextNoteIdx = this.findNoteIndex(cur);
      this.triggerMidSustainNotes(cur);
      if (this.compareWavEnabled) {
        this.startReferenceSourceAt(cur);
      }
      this.schedulerTick();
    } else {
      this.playbackRate = safeRate;
    }
  }

  _cleanupVoiceNodes(tracker) {
    if (!tracker || tracker._cleaned) return;
    tracker._cleaned = true;
    if (tracker.cleanupTimer) {
      clearTimeout(tracker.cleanupTimer);
      tracker.cleanupTimer = 0;
    }
    if (tracker.cleanupNodes) {
      for (let i = 0; i < tracker.cleanupNodes.length; i++) {
        try { tracker.cleanupNodes[i].disconnect(); } catch (_) {}
      }
    }
    if (tracker.nodes) {
      for (let i = 0; i < tracker.nodes.length; i++) {
        try {
          tracker.nodes[i].onended = null;
          tracker.nodes[i].disconnect();
        } catch (_) {}
      }
    } else if (tracker.node) {
      try {
        tracker.node.onended = null;
        tracker.node.disconnect();
      } catch (_) {}
    }
    if (tracker.gain) {
      try { tracker.gain.disconnect(); } catch (_) {}
    }
  }

  _fadeOutAndStopTracker(item, atTime, fadeSec = 0.032) {
    if (!item || item.stopping) return;
    item.stopping = true;
    const now = this.ctx ? this.ctx.currentTime : 0;
    const t = Math.max(now, Number.isFinite(atTime) ? atTime : now);
    try {
      if (item.gain) {
        const curVal = Math.max(0.0001, Math.min(1.5, item.gain.gain.value || 1.0));
        item.gain.gain.cancelScheduledValues(t);
        item.gain.gain.setValueAtTime(curVal, t);
        item.gain.gain.linearRampToValueAtTime(0.0001, t + fadeSec);
      }
      if (item.nodes) {
        for (const nd of item.nodes) {
          try { nd.stop(t + fadeSec + 0.008); } catch (_) {}
        }
      } else if (item.node) {
        try { item.node.stop(t + fadeSec + 0.008); } catch (_) {}
      }
    } catch (_) {}
    this.activeSources.delete(item);
    if (item.voiceKey && this.activeKeyVoices.get(item.voiceKey) === item) {
      this.activeKeyVoices.delete(item.voiceKey);
    }
    if (!item._cleaned && !item.cleanupTimer) {
      const delayMs = Math.max(40, Math.ceil(((t - now) + fadeSec + 0.06) * 1000));
      item.cleanupTimer = setTimeout(() => {
        item.cleanupTimer = 0;
        this._cleanupVoiceNodes(item);
      }, delayMs);
    }
  }

  _registerVoice(tracker, voiceKey = null, startTime = 0, { isLive = false, isSustained = false } = {}) {
    if (!tracker) return;
    tracker.voiceKey = voiceKey;
    tracker.startTime = startTime;
    tracker.isLive = isLive;
    tracker.isSustained = isSustained;
    tracker.stopping = false;

    const now = this.ctx ? this.ctx.currentTime : 0;
    if (voiceKey) {
      const prev = this.activeKeyVoices.get(voiceKey);
      if (prev && prev !== tracker && !prev.stopping) {
        this._fadeOutAndStopTracker(prev, Math.max(now, startTime), 0.032);
      }
      this.activeKeyVoices.set(voiceKey, tracker);
    }

    const isMobile = Boolean(this.isMobileProfile);
    const maxVoices = this.speakerSafeMode ? (isMobile ? 22 : 36) : (isMobile ? 42 : 64);
    while (this.activeSources.size >= maxVoices) {
      let victim = null;
      let fallbackVictim = null;
      for (const item of this.activeSources) {
        if (item.isLive || item.stopping) continue;
        if (!item.isSustained) {
          victim = item;
          break;
        }
        if (!fallbackVictim) fallbackVictim = item;
      }
      const toSteal = victim || fallbackVictim;
      if (!toSteal) break;
      this._fadeOutAndStopTracker(toSteal, now, 0.03);
    }

    this.activeSources.add(tracker);
  }

  _unregisterVoice(tracker) {
    if (!tracker) return;
    this.activeSources.delete(tracker);
    if (tracker.voiceKey && this.activeKeyVoices.get(tracker.voiceKey) === tracker) {
      this.activeKeyVoices.delete(tracker.voiceKey);
    }
    this._cleanupVoiceNodes(tracker);
  }

  stopAllActiveSources() {
    const now = this.ctx ? this.ctx.currentTime : 0;
    for (const item of [...this.activeSources]) {
      this._fadeOutAndStopTracker(item, now, 0.04);
    }
    this.activeSources.clear();
    this.activeKeyVoices.clear();
  }

  schedulerTick() {
    if (!this.isPlaying || !this.song || !this.ctx) return;

    if (this.practiceWaitMode && this.waitingKeys.size > 0) {
      this.seekOffsetMs = this.waitingTimeMs ?? this.seekOffsetMs;
      this.playStartAudioTime = this.ctx.currentTime;
      return;
    }

    const nowSongMs = this.getCurrentTimeMs();

    if (
      this.loopEnabled &&
      this.loopA !== null &&
      this.loopB !== null &&
      this.loopB - this.loopA >= 200 &&
      nowSongMs >= this.loopB
    ) {
      if (this.onLoopWrapped) this.onLoopWrapped();
      this.seek(this.loopA);
      return;
    }

    if (nowSongMs >= this.song.durationMs) {
      this.pause();
      this.seekOffsetMs = this.song.durationMs;
      if (this.onEnded) this.onEnded();
      return;
    }

    const notes = this.song.notes;
    const practiceLayer = this.practiceWaitMode ? this.resolvePracticeLayerIndex() : -1;
    const horizonMs = nowSongMs + (this.practiceWaitMode ? 18 : this.lookaheadMs * this.playbackRate);
    const hasLoopBound = Boolean(
      this.loopEnabled &&
      this.loopA !== null &&
      this.loopB !== null &&
      this.loopB - this.loopA >= 200
    );

    // Practice Wait-for-Note: hold simultaneous accompaniment chords until the user plays their required note(s)
    if (this.practiceWaitMode && practiceLayer >= 0 && this.isLayerAudible(practiceLayer)) {
      let scanIdx = this.nextNoteIdx;
      let upcomingPracticeNote = null;
      while (scanIdx < notes.length && notes[scanIdx].time <= horizonMs + 22) {
        const cand = notes[scanIdx++];
        if (hasLoopBound && cand.time > this.loopB) break;
        if (cand.layer === practiceLayer && cand.time > this.lastPracticeClearedMs) {
          upcomingPracticeNote = cand;
          break;
        }
      }

      if (upcomingPracticeNote && upcomingPracticeNote.time - 22 <= horizonMs) {
        const waitAt = upcomingPracticeNote.time;
        const chordStart = waitAt - 22;
        const chordEnd = waitAt + 22;

        // Play any lead-in accompaniment strictly before the simultaneous chord window
        while (this.nextNoteIdx < notes.length && notes[this.nextNoteIdx].time < chordStart) {
          const leadNote = notes[this.nextNoteIdx];
          if (hasLoopBound && leadNote.time > this.loopB) break;
          this.nextNoteIdx++;
          const dSec = (leadNote.time - this.seekOffsetMs) / (1000 * this.playbackRate);
          const aTime = Math.max(this.ctx.currentTime + 0.002, this.playStartAudioTime + dSec);
          const hSec = leadNote.durationMs > 0 ? (leadNote.durationMs / (1000 * this.playbackRate)) : 0;
          this.scheduleNote(leadNote.layer, leadNote.key, aTime, false, hSec, false);
        }

        // Collect practice target keys AND defer simultaneous accompaniment notes to fire together upon key press
        this.waitingTimeMs = waitAt;
        this.waitingKeys.clear();
        this.pendingAccompanimentNotes = [];

        while (this.nextNoteIdx < notes.length && notes[this.nextNoteIdx].time <= chordEnd) {
          const n2 = notes[this.nextNoteIdx];
          if (hasLoopBound && n2.time > this.loopB) break;
          this.nextNoteIdx++;
          if (n2.layer === practiceLayer) {
            this.waitingKeys.add(n2.key);
          } else {
            this.pendingAccompanimentNotes.push(n2);
          }
        }

        this.seekOffsetMs = waitAt;
        this.playStartAudioTime = this.ctx.currentTime;
        if (this.onPracticeWaitChange) this.onPracticeWaitChange([...this.waitingKeys]);
        return;
      }
    }

    while (this.nextNoteIdx < notes.length && notes[this.nextNoteIdx].time <= horizonMs) {
      const note = notes[this.nextNoteIdx];
      if (hasLoopBound && note.time > this.loopB) {
        break;
      }

      this.nextNoteIdx++;
      const deltaSec = (note.time - this.seekOffsetMs) / (1000 * this.playbackRate);
      const targetAudioTime = this.playStartAudioTime + deltaSec;
      // Drop severely overdue notes after a main-thread stall instead of detonating them simultaneously
      if (targetAudioTime < this.ctx.currentTime - 0.09) {
        continue;
      }
      const audioTime = Math.max(this.ctx.currentTime + 0.004, targetAudioTime);
      const holdSec = note.durationMs > 0 ? (note.durationMs / (1000 * this.playbackRate)) : 0;
      this.scheduleNote(note.layer, note.key, audioTime, false, holdSec, false);
    }
  }

  getSustainMeta(builtin, mappedKey) {
    const sustainCfg = builtin && builtin.sustain ? builtin.sustain : null;
    const releaseSec = sustainCfg?.release ?? 0.24;
    const minHoldSec = sustainCfg?.minLength ?? 0.18;
    const loopMode = sustainCfg?.loopMode || 'auto';
    const noteLoop = sustainCfg?.noteLoops?.[mappedKey] || null;
    const loopHint = noteLoop
      ? { start: noteLoop.start, end: noteLoop.end, crossfade: sustainCfg.loopCrossfade || 0.08 }
      : null;
    return { releaseSec, minHoldSec, loopMode, loopHint };
  }

  startLiveNote(layerIndex, keyIndex) {
    if (!this.song) return null;
    if (this.onLiveNote) {
      try {
        this.onLiveNote(layerIndex, keyIndex, this.waitingKeys.size > 0 ? [...this.waitingKeys] : []);
      } catch (_) {}
    }
    this.initContext();
    const layer = this.song.layers[layerIndex];
    const dest = this.layerGains[layerIndex];
    if (!layer || !dest) return null;

    if (this.practiceWaitMode && layerIndex === this.resolvePracticeLayerIndex()) {
      this.satisfyPracticeKey(keyIndex);
    }

    const startTime = this.ctx.currentTime + 0.004;
    const noteToken = ++this._liveTokenSeq;
    const nowPerf = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (this.onLiveNoteStart) {
      try {
        this.onLiveNoteStart(layerIndex, keyIndex, noteToken, nowPerf);
      } catch (_) {}
    }

    const instKey = layer.name.toLowerCase();
    const sustain = this.isLayerSustained(layerIndex);
    const resolved = this.sampleLoader.resolveSampleForPlayback(layer.name, keyIndex);

    if (!sustain) {
      this.scheduleNote(layerIndex, keyIndex, startTime, true, 0, false);
      if (this.onLiveNoteEnd) {
        try {
          this.onLiveNoteEnd(layerIndex, keyIndex, noteToken, nowPerf + 90);
        } catch (_) {}
      }
      return null;
    }

    const pitchSemitone = resolved.pitched
      ? (layer.semitone + resolved.extraSemitone + this.transposeSemitones)
      : 0;

    if (resolved.buffer) {
      const { releaseSec, minHoldSec, loopMode, loopHint } = this.getSustainMeta(
        resolved.builtin,
        resolved.mappedKey
      );
      const src = this.ctx.createBufferSource();

      if (loopMode === 'none') {
        src.buffer = resolved.buffer;
        src.loop = false;
      } else {
        const loopInfo = getLoopableSample(resolved.buffer, this.ctx, loopHint);
        src.buffer = loopInfo.buffer;
        src.loop = true;
        src.loopStart = loopInfo.loopStart;
        src.loopEnd = loopInfo.loopEnd;
      }

      src.playbackRate.setValueAtTime(Math.pow(2, pitchSemitone / 12), startTime);

      const env = this.ctx.createGain();
      const attackEnd = startTime + 0.025;
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(1.0, attackEnd);

      src.connect(env);
      env.connect(dest);
      src.start(startTime);

      const tracker = {
        nodes: [src],
        gain: env,
        startTime,
        attackEnd,
        peakLevel: 1.0,
        minHoldSec,
        releaseSec,
        tapReleaseSec: Math.max(releaseSec, 0.30),
        released: false,
        _liveMeta: { layerIndex, keyIndex, noteToken }
      };
      this._registerVoice(tracker, `${layerIndex}:${keyIndex}`, startTime, { isLive: true, isSustained: true });
      src.onended = () => this._unregisterVoice(tracker);
      return tracker;
    }

    const handle = buildSustainedSynthNodes(
      instKey,
      keyIndex,
      layer.semitone + this.transposeSemitones,
      startTime,
      dest,
      this.ctx,
      0,
      false
    );
    handle._liveMeta = { layerIndex, keyIndex, noteToken };
    this._registerVoice(handle, `${layerIndex}:${keyIndex}`, startTime, { isLive: true, isSustained: true });
    if (handle.nodes[1]) {
      handle.nodes[1].onended = () => this._unregisterVoice(handle);
    }
    return handle;
  }

  releaseLiveNote(handle) {
    if (!handle || handle.released || !this.ctx) return;
    if (handle._liveMeta && this.onLiveNoteEnd) {
      try {
        const endPerf = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        this.onLiveNoteEnd(handle._liveMeta.layerIndex, handle._liveMeta.keyIndex, handle._liveMeta.noteToken, endPerf);
      } catch (_) {}
    }
    handle.released = true;
    const now = this.ctx.currentTime;
    const startTime = handle.startTime ?? now;
    const attackEnd = handle.attackEnd ?? now;
    const minHoldEnd = startTime + (handle.minHoldSec ?? 0.18);
    const isQuickTap = (now - startTime) < 0.22;
    const rel = isQuickTap
      ? (handle.tapReleaseSec ?? 0.30)
      : (handle.releaseSec ?? 0.24);
    const releaseStart = Math.max(now, attackEnd, minHoldEnd);

    try {
      if (now < attackEnd) {
        handle.gain.gain.setValueAtTime(handle.peakLevel ?? 1.0, releaseStart);
        handle.gain.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);
      } else {
        const curVal = Math.max(0.0001, handle.gain.gain.value);
        handle.gain.gain.cancelScheduledValues(now);
        handle.gain.gain.setValueAtTime(curVal, now);
        if (releaseStart > now) {
          handle.gain.gain.setValueAtTime(curVal, releaseStart);
        }
        handle.gain.gain.exponentialRampToValueAtTime(0.0001, releaseStart + rel);
      }
      for (const nd of handle.nodes) {
        try { nd.stop(releaseStart + rel + 0.04); } catch (_) {}
      }
    } catch (_) {}
  }

  scheduleNote(layerIndex, keyIndex, audioTime, forcePlay = false, holdSec = 0, isMidFadeIn = false) {
    if (!this.ctx || !this.song) return;
    const layer = this.song.layers[layerIndex];
    const dest = this.layerGains[layerIndex];
    if (!layer || !dest) return;
    if (!forcePlay && !this.isLayerAudible(layerIndex)) return;
    if (!forcePlay && layerIndex === this.autoPlayMutedLayer) return;

    const instKey = layer.name.toLowerCase();
    const sustain = this.isLayerSustained(layerIndex);
    const resolved = this.sampleLoader.resolveSampleForPlayback(layer.name, keyIndex);
    const voiceKey = `${layerIndex}:${keyIndex}`;

    if (resolved.buffer) {
      const pitchSemitone = resolved.pitched
        ? (layer.semitone + resolved.extraSemitone + this.transposeSemitones)
        : 0;
      this.scheduleSampleNote(
        resolved.buffer,
        pitchSemitone,
        audioTime,
        dest,
        sustain,
        holdSec,
        isMidFadeIn,
        this.ctx,
        true,
        resolved.builtin,
        resolved.mappedKey,
        voiceKey
      );
    } else {
      const synthSemi = resolved.pitched ? (layer.semitone + this.transposeSemitones) : layer.semitone;
      this.scheduleFallbackSynth(instKey, keyIndex, synthSemi, audioTime, dest, sustain, holdSec, isMidFadeIn, this.ctx, true, voiceKey);
    }
  }

  scheduleSampleNote(
    buffer,
    semitone,
    startTime,
    dest,
    sustain,
    holdSec,
    isMidFadeIn,
    targetCtx,
    trackActive,
    builtin = null,
    mappedKey = 0,
    voiceKey = null
  ) {
    const rate = Math.pow(2, semitone / 12);

    if (sustain) {
      const { releaseSec, minHoldSec, loopMode, loopHint } = this.getSustainMeta(builtin, mappedKey);
      const naturalDur = buffer.duration / rate;
      const isShortTap = !isMidFadeIn && (holdSec <= 0 || holdSec < 0.22);
      const effHold = isMidFadeIn
        ? Math.max(0.05, holdSec)
        : (holdSec > 0 ? Math.max(holdSec, minHoldSec) : Math.min(0.24, naturalDur));

      const needLoop = loopMode !== 'none' && effHold > naturalDur * 0.82;
      const src = targetCtx.createBufferSource();

      if (needLoop) {
        const loopInfo = getLoopableSample(buffer, targetCtx, loopHint);
        src.buffer = loopInfo.buffer;
        src.loop = true;
        src.loopStart = loopInfo.loopStart;
        src.loopEnd = loopInfo.loopEnd;
      } else {
        src.buffer = buffer;
        src.loop = false;
      }
      src.playbackRate.setValueAtTime(rate, startTime);

      const env = targetCtx.createGain();
      const attack = isMidFadeIn ? Math.min(0.08, effHold * 0.35) : 0.016;
      const release = isShortTap ? Math.max(releaseSec, 0.30) : releaseSec;

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(1.0, startTime + attack);
      const releaseStart = Math.max(startTime + attack + 0.005, startTime + effHold);
      env.gain.setValueAtTime(1.0, releaseStart);
      env.gain.exponentialRampToValueAtTime(0.0001, releaseStart + release);

      src.connect(env);
      env.connect(dest);

      if (trackActive) {
        const tracker = { nodes: [src], gain: env };
        this._registerVoice(tracker, voiceKey, startTime, { isLive: false, isSustained: true });
        src.onended = () => this._unregisterVoice(tracker);
      }

      src.start(startTime);
      src.stop(releaseStart + release + 0.03);
    } else {
      const src = targetCtx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.setValueAtTime(rate, startTime);
      const env = targetCtx.createGain();
      env.gain.setValueAtTime(1.0, startTime);
      src.connect(env);
      env.connect(dest);

      const naturalDur = buffer.duration / rate;
      let stopAt = null;
      if (trackActive) {
        const isMobile = Boolean(this.isMobileProfile);
        const maxOneShotSec = this.speakerSafeMode ? (isMobile ? 1.65 : 2.2) : (isMobile ? 2.6 : 3.6);
        if (naturalDur > maxOneShotSec) {
          const fadeTail = 0.22;
          env.gain.setValueAtTime(1.0, startTime + Math.max(0.05, maxOneShotSec - fadeTail));
          env.gain.linearRampToValueAtTime(0.0001, startTime + maxOneShotSec);
          stopAt = startTime + maxOneShotSec + 0.015;
        }
        const tracker = { nodes: [src], gain: env };
        this._registerVoice(tracker, voiceKey, startTime, { isLive: false, isSustained: false });
        src.onended = () => this._unregisterVoice(tracker);
      }
      src.start(startTime);
      if (stopAt !== null) {
        src.stop(stopAt);
      }
    }
  }

  scheduleFallbackSynth(
    instKey,
    keyIndex,
    semitone,
    startTime,
    dest,
    sustain,
    holdSec,
    isMidFadeIn,
    targetCtx = this.ctx,
    trackActive = true,
    voiceKey = null
  ) {
    if (sustain) {
      const effHold = holdSec > 0 ? holdSec : 0.42;
      const handle = buildSustainedSynthNodes(
        instKey,
        keyIndex,
        semitone,
        startTime,
        dest,
        targetCtx,
        effHold,
        isMidFadeIn
      );
      if (trackActive) {
        this._registerVoice(handle, voiceKey, startTime, { isLive: false, isSustained: true });
        if (handle.nodes[1]) {
          handle.nodes[1].onended = () => this._unregisterVoice(handle);
        }
      }
      return;
    }

    const tracker = schedulePluckedSynth(instKey, keyIndex, semitone, startTime, dest, targetCtx);
    if (trackActive && tracker.nodes[0]) {
      this._registerVoice(tracker, voiceKey, startTime, { isLive: false, isSustained: false });
      tracker.nodes[0].onended = () => this._unregisterVoice(tracker);
    }
  }

  countUncachedBuiltinFiles(instrumentNames) {
    return this.sampleLoader.countUncachedBuiltinFiles(instrumentNames);
  }

  async autoFetchSamples(instrumentNames, opts = {}) {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return 0;
    this.initContext();
    return this.sampleLoader.autoFetchSamples(this.ctx, instrumentNames, opts);
  }

  async loadSamplesFromFileList(fileList, opts = {}) {
    this.initContext();
    return this.sampleLoader.loadSamplesFromFileList(this.ctx, fileList, opts);
  }

  async restoreCachedSamples(opts = {}) {
    this.initContext();
    return this.sampleLoader.restoreCachedSamples(this.ctx, opts);
  }

  async clearSampleCache() {
    return this.sampleLoader.clearCache();
  }

  getInstrumentCatalog() {
    return this.sampleLoader.getInstrumentCatalog(this.song ? this.song.layers : []);
  }
}
