/**
 * RMS energy analyzer & equal-power crossfade loop generator for sustained instrument samples.
 * Supports explicit meta.json loop coordinates (e.g. Cello) or automatic RMS sustain detection.
 */

const loopSampleCache = new WeakMap();

/**
 * Create and cache a click-free, equal-power crossfaded loopable buffer for sustained samples.
 * @param {AudioBuffer} rawBuffer
 * @param {BaseAudioContext} targetCtx
 * @param {{ start: number, end: number, crossfade?: number } | null} [loopHint]
 * @param {boolean} [allowSyncBuild=true] When false, returns non-looping rawBuffer on cache miss instead of stalling audio scheduling.
 * @returns {{ buffer: AudioBuffer, loopStart: number, loopEnd: number, canLoop: boolean }}
 */
export function getLoopableSample(rawBuffer, targetCtx, loopHint = null, allowSyncBuild = true) {
  const hintKey = loopHint && Number.isFinite(loopHint.start) && Number.isFinite(loopHint.end)
    ? `${loopHint.start}:${loopHint.end}:${loopHint.crossfade || 0.05}`
    : 'auto';

  let perBufMap = loopSampleCache.get(rawBuffer);
  if (perBufMap && perBufMap.has(hintKey)) {
    return perBufMap.get(hintKey);
  }
  if (!allowSyncBuild) {
    return {
      buffer: rawBuffer,
      loopStart: 0,
      loopEnd: 0,
      canLoop: false
    };
  }
  if (!perBufMap) {
    perBufMap = new Map();
    loopSampleCache.set(rawBuffer, perBufMap);
  }

  const sr = rawBuffer.sampleRate;
  const totalLen = rawBuffer.length;
  const numCh = rawBuffer.numberOfChannels;

  let loopStartSample = 0;
  let loopEndSample = 0;
  let xfadeSamples = Math.floor(sr * 0.05);

  if (
    loopHint &&
    Number.isFinite(loopHint.start) &&
    loopHint.start >= 0 &&
    Number.isFinite(loopHint.end) &&
    loopHint.end > loopHint.start
  ) {
    xfadeSamples = Math.floor(sr * (loopHint.crossfade || 0.05));
    loopStartSample = Math.max(0, Math.min(totalLen - 65, Math.floor(loopHint.start * sr)));
    loopEndSample = Math.min(totalLen - 1, Math.max(loopStartSample + 64, Math.floor(loopHint.end * sr)));
  } else {
    const ch0 = rawBuffer.getChannelData(0);

    // Analyze RMS energy in 10ms frames to locate stable sustain body
    const frameSize = Math.max(128, Math.floor(sr * 0.01));
    const numFrames = Math.floor(totalLen / frameSize);
    let peakRms = 0;
    const rmsArr = new Float32Array(numFrames);

    for (let f = 0; f < numFrames; f++) {
      let sum = 0;
      const offset = f * frameSize;
      for (let i = 0; i < frameSize; i++) {
        const s = ch0[offset + i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / frameSize);
      rmsArr[f] = rms;
      if (rms > peakRms) peakRms = rms;
    }

    let peakFrame = 0;
    for (let f = 0; f < numFrames; f++) {
      if (rmsArr[f] >= peakRms * 0.92) {
        peakFrame = f;
        break;
      }
    }
    let endFrame = numFrames - 1;
    for (let f = numFrames - 1; f > peakFrame; f--) {
      if (rmsArr[f] >= peakRms * 0.22) {
        endFrame = f;
        break;
      }
    }

    const minLoopSamples = Math.floor(sr * 0.14);
    loopStartSample = Math.min(
      totalLen - minLoopSamples - xfadeSamples,
      Math.max(Math.floor(sr * 0.12), (peakFrame + 8) * frameSize)
    );
    loopEndSample = Math.min(
      totalLen - 1,
      Math.max(
        loopStartSample + minLoopSamples,
        Math.floor((peakFrame + (endFrame - peakFrame) * 0.72) * frameSize)
      )
    );

    if (
      loopStartSample < xfadeSamples ||
      loopEndSample - loopStartSample < minLoopSamples ||
      loopEndSample >= totalLen
    ) {
      loopStartSample = Math.floor(totalLen * 0.25);
      loopEndSample = Math.floor(totalLen * 0.78);
    }
  }

  const effectiveXfade = Math.min(
    xfadeSamples,
    Math.floor((loopEndSample - loopStartSample) * 0.35),
    loopStartSample
  );

  if (effectiveXfade < 32 || loopEndSample <= loopStartSample + 64) {
    const fallback = {
      buffer: rawBuffer,
      loopStart: loopStartSample / sr,
      loopEnd: Math.max((loopStartSample + 64) / sr, loopEndSample / sr),
      canLoop: true
    };
    perBufMap.set(hintKey, fallback);
    return fallback;
  }

  // Trim unreachable samples beyond loopEndSample (saves ~35-45% PCM RAM per looped sustained note)
  const outLen = Math.min(totalLen, Math.max(loopEndSample + 2, 64));
  const outBuf = targetCtx.createBuffer(numCh, outLen, sr);
  for (let ch = 0; ch < numCh; ch++) {
    const srcData = rawBuffer.getChannelData(ch);
    const dstData = outBuf.getChannelData(ch);
    dstData.set(srcData.subarray(0, outLen));

    const fadeRegionStart = loopEndSample - effectiveXfade;
    const preLoopStart = loopStartSample - effectiveXfade;
    for (let i = 0; i < effectiveXfade; i++) {
      const t = i / effectiveXfade;
      const fadeOut = Math.cos(t * Math.PI * 0.5);
      const fadeIn = Math.sin(t * Math.PI * 0.5);
      dstData[fadeRegionStart + i] =
        srcData[fadeRegionStart + i] * fadeOut + srcData[preLoopStart + i] * fadeIn;
    }
  }

  const result = {
    buffer: outBuf,
    loopStart: loopStartSample / sr,
    loopEnd: loopEndSample / sr,
    canLoop: true
  };
  perBufMap.set(hintKey, result);
  return result;
}

/**
 * Incrementally pre-build equal-power loop buffers for a sustainable instrument
 * right after sample decoding so real-time note scheduling hits O(1) cache.
 * @param {Array<{ buffer: AudioBuffer, loopHint?: { start: number, end: number, crossfade?: number } | null }>} entries
 * @param {BaseAudioContext} targetCtx
 * @param {(() => Promise<void>) | null} [yieldFn]
 */
export async function prewarmLoopableSamples(entries, targetCtx, yieldFn = null) {
  if (!Array.isArray(entries) || entries.length === 0 || !targetCtx) return;
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    if (item && item.buffer) {
      try {
        getLoopableSample(item.buffer, targetCtx, item.loopHint || null, true);
      } catch (_) {}
    }
    if (yieldFn && ((i + 1) % 3 === 0)) {
      await yieldFn();
    }
  }
}
