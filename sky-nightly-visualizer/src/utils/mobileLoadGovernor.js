/**
 * Mobile Hardware Profiler & Real-Time Adaptive Load Governor.
 * Pure leaf module (Node & browser safe) controlling:
 *  - Device tier detection (low / mid / high)
 *  - Performance mode ('auto' | 'lite' | 'full')
 *  - Real-time main-thread work + frame-gap hysteresis shedding (levels 0..2)
 *  - Mobile polyphony budgeting & musical voice priority scoring
 */

export const PERF_MODES = ['auto', 'lite', 'full', 'ultra'];

export function normalizePerfMode(val) {
  const s = String(val || '').trim().toLowerCase();
  return PERF_MODES.includes(s) ? s : 'auto';
}

export function detectDevicePerfProfile(env = null) {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';

  const innerWidth = Number.isFinite(env?.innerWidth)
    ? env.innerWidth
    : (hasWindow ? (window.innerWidth || 1280) : 1280);
  const innerHeight = Number.isFinite(env?.innerHeight)
    ? env.innerHeight
    : (hasWindow ? (window.innerHeight || 800) : 800);
  const maxTouchPoints = Number.isFinite(env?.maxTouchPoints)
    ? env.maxTouchPoints
    : (hasNav ? (navigator.maxTouchPoints || 0) : 0);
  const cores = Number.isFinite(env?.hardwareConcurrency)
    ? env.hardwareConcurrency
    : (hasNav && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 0);
  const memoryGb = Number.isFinite(env?.deviceMemory)
    ? env.deviceMemory
    : (hasNav && Number.isFinite(navigator.deviceMemory) ? navigator.deviceMemory : 0);
  const userAgent = typeof env?.userAgent === 'string'
    ? env.userAgent
    : (hasNav ? (navigator.userAgent || '') : '');
  const coarsePointer = typeof env?.coarsePointer === 'boolean'
    ? env.coarsePointer
    : Boolean(hasWindow && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

  const minDim = Math.min(innerWidth || 1280, innerHeight || 800);
  const isMobile = Boolean(
    coarsePointer ||
    (maxTouchPoints > 0 && minDim <= 900) ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
  );

  let tier = 'high';
  if (isMobile) {
    const lowRam = memoryGb > 0 && memoryGb <= 4;
    const lowCores = cores > 0 && cores <= 4;
    const tinyScreen = minDim > 0 && minDim <= 380;
    tier = (lowRam || lowCores || tinyScreen) ? 'low' : 'mid';
  } else {
    const veryLowDesktop = (memoryGb > 0 && memoryGb <= 2) || (cores > 0 && cores <= 2);
    tier = veryLowDesktop ? 'low' : 'high';
  }

  return {
    isMobile,
    tier,
    cores,
    memoryGb
  };
}

export function isLiteProfileActive(perfMode, profile = null) {
  const mode = normalizePerfMode(perfMode);
  if (mode === 'lite') return true;
  if (mode === 'full' || mode === 'ultra') return false;
  const p = profile || detectDevicePerfProfile();
  return Boolean(p.isMobile || p.tier === 'low');
}

export function computeMobilePolyphonyBudget({
  liteActive = false,
  isMobile = false,
  tier = 'high',
  speakerSafeMode = true,
  shedLevel = 0,
  ultraAudio = false
} = {}) {
  if (ultraAudio) return 256;
  const shed = Math.max(0, Math.min(2, Number(shedLevel) || 0));
  if (!liteActive && !isMobile) {
    return speakerSafeMode ? 28 : 42;
  }
  if (!liteActive && isMobile) {
    return speakerSafeMode ? 20 : 24;
  }
  if (tier === 'low') {
    if (shed >= 2) return 9;
    if (shed === 1) return 10;
    return 12;
  }
  if (shed >= 2) return 10;
  if (shed === 1) return 12;
  return 14;
}

export function computeVoicePriority({
  isLive = false,
  isFocusedLayer = false,
  isSoloLayer = false,
  layerIndex = 0,
  keyIndex = 7
} = {}) {
  if (isLive) return 100;
  if (isFocusedLayer || isSoloLayer) return 90;
  if (layerIndex === 0) return 75;
  if (keyIndex <= 4) return 65;
  if (keyIndex <= 11) return 48;
  return 34;
}

export class MobilePerformanceGovernor {
  constructor(deviceProfile = detectDevicePerfProfile()) {
    this.deviceProfile = deviceProfile || detectDevicePerfProfile();
    this.perfMode = 'auto';
    this.reset();
  }

  setPerfMode(mode) {
    const next = normalizePerfMode(mode);
    this.perfMode = next;
    if (next === 'full' || next === 'ultra') {
      this.reset();
    }
    return next;
  }

  reset() {
    this.shedLevel = 0;
    this.emaWorkMs = 3.0;
    this.emaGapMs = 16.7;
    this.lastFramePerf = 0;
    this.lastFpsLimit = 60;
    this.overloadTicks = 0;
    this.recoverySincePerf = 0;
    this.idleSincePerf = 0;
  }

  isLiteActive(perfMode = this.perfMode) {
    return isLiteProfileActive(perfMode, this.deviceProfile);
  }

  recordRenderedFrame({
    perfNow,
    workMs = 0,
    fpsLimit = 60,
    isPlaying = false,
    isRecording = false
  }) {
    if (isRecording || this.perfMode === 'full' || this.perfMode === 'ultra') {
      if (this.shedLevel !== 0 || this.overloadTicks !== 0) {
        this.reset();
      }
      this.lastFramePerf = perfNow;
      return 0;
    }

    const safeFps = Math.max(15, Number(fpsLimit) || 60);
    const expectedGapMs = 1000 / safeFps;

    if (this.lastFpsLimit !== safeFps) {
      this.lastFpsLimit = safeFps;
      this.emaGapMs = expectedGapMs;
    }

    const gapMs = this.lastFramePerf > 0 ? (perfNow - this.lastFramePerf) : expectedGapMs;
    this.lastFramePerf = perfNow;

    // Ignore tab-switch or background pause spikes so returning to tab never triggers false lag
    if (!Number.isFinite(gapMs) || gapMs < 0 || gapMs > 160) {
      this.emaGapMs = expectedGapMs;
      return this.shedLevel;
    }

    const clampedWork = Math.max(0, Math.min(80, Number(workMs) || 0));
    const alpha = 0.15;
    this.emaWorkMs = this.emaWorkMs + alpha * (clampedWork - this.emaWorkMs);
    this.emaGapMs = this.emaGapMs + alpha * (gapMs - this.emaGapMs);

    if (!isPlaying) {
      this.overloadTicks = Math.max(0, this.overloadTicks - 2);
      this.recoverySincePerf = 0;
      if (this.shedLevel > 0) {
        if (!this.idleSincePerf) {
          this.idleSincePerf = perfNow;
        } else if (perfNow - this.idleSincePerf >= 1500) {
          this.shedLevel = Math.max(0, this.shedLevel - 1);
          this.idleSincePerf = perfNow;
        }
      } else {
        this.idleSincePerf = 0;
      }
      return this.shedLevel;
    }

    this.idleSincePerf = 0;
    const liteActive = this.isLiteActive();
    const workLimit = liteActive ? 10.5 : 13.5;
    const workOverloaded = this.emaWorkMs > workLimit;
    const gapOverloaded = this.emaGapMs > expectedGapMs * 1.38 && this.emaWorkMs > 5.5;

    if (workOverloaded || gapOverloaded) {
      this.recoverySincePerf = 0;
      this.overloadTicks += (this.emaWorkMs > 16 ? 2 : 1);
      if (this.shedLevel === 0 && this.overloadTicks >= 36) {
        this.shedLevel = 1;
        this.overloadTicks = 0;
      } else if (this.shedLevel === 1 && this.overloadTicks >= 48) {
        this.shedLevel = 2;
        this.overloadTicks = 0;
      }
    } else {
      this.overloadTicks = Math.max(0, this.overloadTicks - 1);
      if (this.shedLevel > 0 && this.emaWorkMs < 5.2 && this.emaGapMs <= expectedGapMs * 1.15) {
        if (!this.recoverySincePerf) {
          this.recoverySincePerf = perfNow;
        } else if (perfNow - this.recoverySincePerf >= 4000) {
          this.shedLevel = Math.max(0, this.shedLevel - 1);
          this.recoverySincePerf = perfNow;
        }
      } else {
        this.recoverySincePerf = 0;
      }
    }

    return this.shedLevel;
  }

  resolveDirectives(state = {}) {
    const mode = normalizePerfMode(state.perfMode || this.perfMode);
    const ultraActive = Boolean(mode === 'ultra' || state.experimentalMode);
    const liteActive = ultraActive ? false : isLiteProfileActive(mode, this.deviceProfile);
    const isRecording = Boolean(state.isRecording);
    const isPlaying = Boolean(state.isPlaying);
    const shedLevel = (isRecording || mode === 'full' || ultraActive) ? 0 : this.shedLevel;

    const baseBgEffect = state.bgEffect || 'none';
    const effectiveBgEffect = (shedLevel >= 1 && isPlaying) ? 'none' : baseBgEffect;
    const effectiveBgAudioReactive =
      (shedLevel >= 1 || effectiveBgEffect === 'none') ? false : Boolean(state.bgAudioReactive);
    const effectiveParticles = shedLevel >= 1 ? false : Boolean(state.particlesEnabled);
    const suppressSecondaryApproach = Boolean(
      shedLevel >= 2 && state.viewMode === 'multi' && (state.focusLayer ?? -1) < 0
    );

    const timelineMinIntervalMs = (isRecording || ultraActive)
      ? 0
      : (shedLevel >= 2 ? 110 : (shedLevel === 1 ? 80 : (liteActive ? 50 : 0)));
    const stripMinIntervalMs = (isRecording || ultraActive)
      ? 0
      : (shedLevel >= 2 ? 80 : (shedLevel === 1 ? 50 : 0));

    return {
      liteActive,
      ultraActive,
      shedLevel,
      dprCap: ultraActive ? 4.0 : (liteActive ? 1.0 : (this.deviceProfile.isMobile ? 1.25 : 2.0)),
      effectiveBgEffect,
      effectiveBgAudioReactive,
      effectiveParticles,
      suppressSecondaryApproach,
      timelineMinIntervalMs,
      stripMinIntervalMs
    };
  }
}
