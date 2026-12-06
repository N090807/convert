/**
 * Multi-Format Audio Encoders (Worker & Node safe, zero DOM dependencies):
 * 1. MP3 (192 kbps Stereo CBR via lazy-loaded @breezystack/lamejs ESM)
 * 2. FLAC (16-bit Stereo RFC 9639 Lossless — pure JS with CONSTANT / FIXED LPC 0..4 + Rice + Left-Side stereo)
 */

function floatToInt16Sample(v) {
  const s = v > 1 ? 1 : (v < -1 ? -1 : v);
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

/**
 * Encode 1 or 2 Float32Array PCM channels to MP3 (CBR, default 192 kbps) using lazy-loaded lamejs.
 * Uses fixed 36,864-sample Int16 scratch buffers for minimal peak memory overhead.
 * @param {Float32Array[]} channelsData
 * @param {number} sampleRate
 * @param {{ kbps?: number, onProgress?: (pct: number) => void }} opts
 * @returns {Promise<ArrayBuffer>}
 */
export async function encodeMp3Channels(channelsData, sampleRate, opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const kbps = Number(opts.kbps) > 0 ? Math.round(Number(opts.kbps)) : 192;
  const numChannels = Math.max(1, Math.min(2, channelsData.length));
  const numFrames = channelsData[0]?.length || 0;

  if (onProgress) onProgress(0);
  const lameMod = await import('@breezystack/lamejs');
  const Mp3Encoder = lameMod.Mp3Encoder || lameMod.default?.Mp3Encoder || lameMod.default;
  if (typeof Mp3Encoder !== 'function') {
    throw new Error('Không thể khởi tạo bộ mã hóa MP3 (lamejs).');
  }

  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);
  const chunkSize = 1152 * 32; // 36,864 samples per chunk (~0.8s @ 44.1kHz)
  const leftBuf = new Int16Array(chunkSize);
  const rightBuf = numChannels === 2 ? new Int16Array(chunkSize) : null;
  const ch0 = channelsData[0];
  const ch1 = numChannels === 2 ? channelsData[1] : null;

  const mp3Parts = [];
  let totalBytes = 0;
  let lastPct = 0;

  for (let offset = 0; offset < numFrames; offset += chunkSize) {
    const count = Math.min(chunkSize, numFrames - offset);
    for (let i = 0; i < count; i++) {
      leftBuf[i] = floatToInt16Sample(ch0[offset + i]);
    }
    let encoded;
    if (numChannels === 2) {
      for (let i = 0; i < count; i++) {
        rightBuf[i] = floatToInt16Sample(ch1[offset + i]);
      }
      encoded = encoder.encodeBuffer(leftBuf.subarray(0, count), rightBuf.subarray(0, count));
    } else {
      encoded = encoder.encodeBuffer(leftBuf.subarray(0, count));
    }

    if (encoded && encoded.length > 0) {
      const copy = new Uint8Array(encoded.length);
      copy.set(encoded);
      mp3Parts.push(copy);
      totalBytes += copy.length;
    }

    if (onProgress) {
      const pct = Math.min(98, Math.round(((offset + count) / Math.max(1, numFrames)) * 98));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct);
      }
    }
  }

  const tail = encoder.flush();
  if (tail && tail.length > 0) {
    const copy = new Uint8Array(tail.length);
    copy.set(tail);
    mp3Parts.push(copy);
    totalBytes += copy.length;
  }

  const merged = new Uint8Array(totalBytes);
  let pos = 0;
  for (let i = 0; i < mp3Parts.length; i++) {
    merged.set(mp3Parts[i], pos);
    pos += mp3Parts[i].length;
  }

  if (onProgress) onProgress(100);
  return merged.buffer;
}

// =========================================================================
// Pure-JS RFC 9639 Lossless FLAC Encoder (16-bit Mono / Stereo)
// =========================================================================

const FLAC_CRC8_TABLE = (() => {
  const tbl = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x80) ? (((crc << 1) ^ 0x07) & 0xff) : ((crc << 1) & 0xff);
    }
    tbl[i] = crc;
  }
  return tbl;
})();

const FLAC_CRC16_TABLE = (() => {
  const tbl = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? (((crc << 1) ^ 0x8005) & 0xffff) : ((crc << 1) & 0xffff);
    }
    tbl[i] = crc;
  }
  return tbl;
})();

export function computeFlacCrc8(bytes, start = 0, end = bytes.length) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc = FLAC_CRC8_TABLE[crc ^ bytes[i]];
  }
  return crc;
}

export function computeFlacCrc16(bytes, start = 0, end = bytes.length) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc = ((crc << 8) & 0xffff) ^ FLAC_CRC16_TABLE[((crc >>> 8) ^ bytes[i]) & 0xff];
  }
  return crc;
}

class FlacBitWriter {
  constructor(initialCapacity = 65536) {
    this.buf = new Uint8Array(initialCapacity);
    this.byteLen = 0;
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  ensureCapacity(extraBytes) {
    const needed = this.byteLen + extraBytes + 8;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length;
    while (nextCap < needed) nextCap *= 2;
    const grown = new Uint8Array(nextCap);
    grown.set(this.buf.subarray(0, this.byteLen), 0);
    this.buf = grown;
  }

  writeByte(b) {
    if (this.bitCount === 0) {
      this.ensureCapacity(1);
      this.buf[this.byteLen++] = b & 0xff;
    } else {
      this.writeBits(b, 8);
    }
  }

  writeBits(val, count) {
    if (count <= 0) return;
    // Split > 16 bits to guarantee bitBuf never reaches bit 31 (signed overflow safety)
    if (count > 16) {
      const hiCount = count - 16;
      this.writeBits(val >>> 16, hiCount);
      this.writeBits(val & 0xffff, 16);
      return;
    }
    const mask = (1 << count) - 1;
    this.bitBuf = (this.bitBuf << count) | (val & mask);
    this.bitCount += count;
    if (this.bitCount >= 8) {
      this.ensureCapacity(4);
      while (this.bitCount >= 8) {
        this.bitCount -= 8;
        this.buf[this.byteLen++] = (this.bitBuf >>> this.bitCount) & 0xff;
      }
      this.bitBuf &= (1 << this.bitCount) - 1;
    }
  }

  writeUnary(zeros) {
    let rem = zeros;
    while (rem >= 16) {
      this.writeBits(0, 16);
      rem -= 16;
    }
    if (rem > 0) this.writeBits(0, rem);
    this.writeBits(1, 1);
  }

  alignToByte() {
    if (this.bitCount > 0) {
      this.writeBits(0, 8 - this.bitCount);
    }
  }

  toArrayBuffer() {
    return this.buf.slice(0, this.byteLen).buffer;
  }
}

function getFlacBlockSizeCode(n) {
  if (n === 4096) return 12;
  if (n === 2048) return 11;
  if (n === 1024) return 10;
  if (n === 512) return 9;
  if (n === 256) return 8;
  return 7; // 16-bit (n - 1) stored at end of frame header
}

function getFlacSampleRateCode(sr) {
  switch (sr) {
    case 88200: return 1;
    case 176400: return 2;
    case 192000: return 3;
    case 8000: return 4;
    case 16000: return 5;
    case 22050: return 6;
    case 24000: return 7;
    case 32000: return 8;
    case 44100: return 9;
    case 48000: return 10;
    case 96000: return 11;
    default: return 13; // 16-bit Hz stored at end of frame header
  }
}

function writeFlacUtf8Number(bw, num) {
  const n = num >>> 0;
  if (n < 0x80) {
    bw.writeByte(n);
  } else if (n < 0x800) {
    bw.writeByte(0xc0 | (n >>> 6));
    bw.writeByte(0x80 | (n & 0x3f));
  } else if (n < 0x10000) {
    bw.writeByte(0xe0 | (n >>> 12));
    bw.writeByte(0x80 | ((n >>> 6) & 0x3f));
    bw.writeByte(0x80 | (n & 0x3f));
  } else if (n < 0x200000) {
    bw.writeByte(0xf0 | (n >>> 18));
    bw.writeByte(0x80 | ((n >>> 12) & 0x3f));
    bw.writeByte(0x80 | ((n >>> 6) & 0x3f));
    bw.writeByte(0x80 | (n & 0x3f));
  } else {
    bw.writeByte(0xf8 | (n >>> 24));
    bw.writeByte(0x80 | ((n >>> 18) & 0x3f));
    bw.writeByte(0x80 | ((n >>> 12) & 0x3f));
    bw.writeByte(0x80 | ((n >>> 6) & 0x3f));
    bw.writeByte(0x80 | (n & 0x3f));
  }
}

function analyzeSubframe(samples, n, bps, scratchResiduals) {
  // 1. Check CONSTANT subframe
  const first = samples[0];
  let isConst = true;
  for (let i = 1; i < n; i++) {
    if (samples[i] !== first) {
      isConst = false;
      break;
    }
  }
  if (isConst) {
    return { type: 'constant', bits: 8 + bps, order: 0, riceK: 0 };
  }

  const verbatimBits = 8 + n * bps;
  if (n <= 4) {
    return { type: 'verbatim', bits: verbatimBits, order: 0, riceK: 0 };
  }

  // 2. Evaluate FIXED linear prediction orders 0..4 by L1 residual norm
  let bestOrder = 0;
  let bestAbsSum = Infinity;
  const maxOrder = Math.min(4, n - 1);

  for (let order = 0; order <= maxOrder; order++) {
    let sum = 0;
    if (order === 0) {
      for (let i = 0; i < n; i++) sum += Math.abs(samples[i]);
    } else if (order === 1) {
      for (let i = 1; i < n; i++) sum += Math.abs(samples[i] - samples[i - 1]);
    } else if (order === 2) {
      for (let i = 2; i < n; i++) sum += Math.abs(samples[i] - 2 * samples[i - 1] + samples[i - 2]);
    } else if (order === 3) {
      for (let i = 3; i < n; i++) {
        sum += Math.abs(samples[i] - 3 * samples[i - 1] + 3 * samples[i - 2] - samples[i - 3]);
      }
    } else {
      for (let i = 4; i < n; i++) {
        sum += Math.abs(
          samples[i] - 4 * samples[i - 1] + 6 * samples[i - 2] - 4 * samples[i - 3] + samples[i - 4]
        );
      }
    }
    if (sum < bestAbsSum) {
      bestAbsSum = sum;
      bestOrder = order;
    }
  }

  // Compute exact folded unsigned residuals for bestOrder into scratchResiduals
  const resCount = n - bestOrder;
  let maxU = 0;
  let sumU = 0;
  for (let i = bestOrder; i < n; i++) {
    let r;
    if (bestOrder === 0) {
      r = samples[i];
    } else if (bestOrder === 1) {
      r = samples[i] - samples[i - 1];
    } else if (bestOrder === 2) {
      r = samples[i] - 2 * samples[i - 1] + samples[i - 2];
    } else if (bestOrder === 3) {
      r = samples[i] - 3 * samples[i - 1] + 3 * samples[i - 2] - samples[i - 3];
    } else {
      r = samples[i] - 4 * samples[i - 1] + 6 * samples[i - 2] - 4 * samples[i - 3] + samples[i - 4];
    }
    const u = r >= 0 ? r * 2 : (-r) * 2 - 1;
    scratchResiduals[i - bestOrder] = u;
    if (u > maxU) maxU = u;
    sumU += u;
  }

  // Pick optimal Rice parameter k in 0..14 (parameter 15 is escape in 4-bit RICE)
  const meanU = sumU / Math.max(1, resCount);
  const estK = Math.max(0, Math.min(14, Math.floor(Math.log2(meanU + 1))));
  const kLo = Math.max(0, estK - 2);
  const kHi = Math.min(14, estK + 2);

  let bestK = -1;
  let bestFixedBits = verbatimBits;
  const headerAndWarmupBits = 8 + bestOrder * bps + 2 + 4 + 4; // subframe hdr + warmups + method + porder + param

  for (let k = kLo; k <= kHi; k++) {
    const divisor = 1 << k;
    // Guard against extreme unary runs
    if (Math.floor(maxU / divisor) >= 2048) continue;
    let qSum = 0;
    for (let i = 0; i < resCount; i++) {
      qSum += Math.floor(scratchResiduals[i] / divisor);
    }
    const totalBits = headerAndWarmupBits + qSum + resCount * (1 + k);
    if (totalBits < bestFixedBits) {
      bestFixedBits = totalBits;
      bestK = k;
    }
  }

  if (bestK >= 0 && bestFixedBits < verbatimBits) {
    return { type: 'fixed', bits: bestFixedBits, order: bestOrder, riceK: bestK };
  }
  return { type: 'verbatim', bits: verbatimBits, order: 0, riceK: 0 };
}

function writeSubframe(bw, samples, n, bps, plan, scratchResiduals) {
  if (plan.type === 'constant') {
    bw.writeBits(0x00, 8); // 0 + 000000 (CONSTANT) + 0
    bw.writeBits(samples[0], bps);
    return;
  }

  if (plan.type === 'verbatim') {
    bw.writeBits(0x02, 8); // 0 + 000001 (VERBATIM) + 0
    for (let i = 0; i < n; i++) {
      bw.writeBits(samples[i], bps);
    }
    return;
  }

  // FIXED subframe: 0 + (001000 | order) + 0
  const order = plan.order;
  const k = plan.riceK;
  bw.writeBits((8 + order) << 1, 8);
  for (let i = 0; i < order; i++) {
    bw.writeBits(samples[i], bps);
  }

  // Residual block: method=00 (RICE), partitionOrder=0000 (1 partition), riceParam=k (4 bits)
  bw.writeBits(0, 2);
  bw.writeBits(0, 4);
  bw.writeBits(k, 4);

  const divisor = 1 << k;
  const remMask = divisor - 1;
  const resCount = n - order;
  for (let i = 0; i < resCount; i++) {
    const u = scratchResiduals[i];
    const q = Math.floor(u / divisor);
    bw.writeUnary(q);
    if (k > 0) bw.writeBits(u & remMask, k);
  }
}

/**
 * Pure-JS RFC 9639 16-bit Lossless FLAC encoder (Mono or Stereo).
 * @param {Float32Array[]} channelsData 1 or 2 Float32Array buffers
 * @param {number} sampleRate
 * @param {(pct: number) => void | null} onProgress
 * @returns {ArrayBuffer}
 */
export function encodeFlacChannels16Bit(channelsData, sampleRate, onProgress = null) {
  const numChannels = Math.max(1, Math.min(2, channelsData.length));
  const numFrames = channelsData[0]?.length || 0;
  const sr = Math.max(8000, Math.min(192000, Math.round(Number(sampleRate) || 44100)));
  const blockSize = 4096;

  if (onProgress) onProgress(0);

  const estimatedBytes = Math.max(8192, Math.ceil(numFrames * numChannels * 1.4));
  const bw = new FlacBitWriter(estimatedBytes);

  // 1. Magic "fLaC"
  bw.writeByte(0x66);
  bw.writeByte(0x4c);
  bw.writeByte(0x61);
  bw.writeByte(0x43);

  // 2. Last metadata block header: type=0 (STREAMINFO), length=34
  bw.writeByte(0x80);
  bw.writeByte(0x00);
  bw.writeByte(0x00);
  bw.writeByte(0x22);

  // STREAMINFO body (34 bytes)
  const metaBlockSize = numFrames > 0 ? Math.min(blockSize, Math.max(16, numFrames)) : blockSize;
  bw.writeByte((metaBlockSize >>> 8) & 0xff);
  bw.writeByte(metaBlockSize & 0xff);
  bw.writeByte((metaBlockSize >>> 8) & 0xff);
  bw.writeByte(metaBlockSize & 0xff);
  // minFrameSize (24-bit = 0), maxFrameSize (24-bit = 0)
  for (let i = 0; i < 6; i++) bw.writeByte(0);

  // sampleRate (20b) | (channels-1) (3b) | (bps-1=15) (5b) | totalSamples (36b)
  const totalHi4 = Math.floor(numFrames / 0x100000000) & 0x0f;
  const totalLo32 = numFrames >>> 0;
  bw.writeByte((sr >>> 12) & 0xff);
  bw.writeByte((sr >>> 4) & 0xff);
  bw.writeByte(((sr & 0x0f) << 4) | (((numChannels - 1) & 0x07) << 1)); // bit 4 of (16-1=15) is 0
  bw.writeByte(0xf0 | totalHi4); // lower 4 bits of (16-1=15) = 0xF
  bw.writeByte((totalLo32 >>> 24) & 0xff);
  bw.writeByte((totalLo32 >>> 16) & 0xff);
  bw.writeByte((totalLo32 >>> 8) & 0xff);
  bw.writeByte(totalLo32 & 0xff);

  // MD5 signature: 16 zero bytes (unset, valid per RFC 9639 §8.2)
  for (let i = 0; i < 16; i++) bw.writeByte(0);

  // Reusable per-block scratch arrays (zero per-frame GC churn)
  const ch0 = channelsData[0];
  const ch1 = numChannels === 2 ? channelsData[1] : null;
  const leftInt = new Int32Array(blockSize);
  const rightInt = new Int32Array(blockSize);
  const sideInt = new Int32Array(blockSize);
  const resL = new Float64Array(blockSize);
  const resR = new Float64Array(blockSize);
  const resSide = new Float64Array(blockSize);

  const srCode = getFlacSampleRateCode(sr);
  let frameIdx = 0;
  let lastPct = 0;

  for (let offset = 0; offset < numFrames; offset += blockSize) {
    const n = Math.min(blockSize, numFrames - offset);
    for (let i = 0; i < n; i++) {
      leftInt[i] = floatToInt16Sample(ch0[offset + i]);
    }

    let chAssign = 0; // Mono
    let plan0 = analyzeSubframe(leftInt, n, 16, resL);
    let plan1 = null;
    let useLeftSide = false;

    if (numChannels === 2) {
      for (let i = 0; i < n; i++) {
        const rVal = floatToInt16Sample(ch1[offset + i]);
        rightInt[i] = rVal;
        sideInt[i] = leftInt[i] - rVal;
      }
      const planRight = analyzeSubframe(rightInt, n, 16, resR);
      const planSide = analyzeSubframe(sideInt, n, 17, resSide);
      if (planSide.bits < planRight.bits) {
        chAssign = 9; // Left (16-bit) + Side (17-bit)
        plan1 = planSide;
        useLeftSide = true;
      } else {
        chAssign = 1; // Independent Left (16-bit) + Right (16-bit)
        plan1 = planRight;
      }
    }

    // Write Frame Header
    const frameStartByte = bw.byteLen;
    const bsCode = getFlacBlockSizeCode(n);
    bw.writeByte(0xff);
    bw.writeByte(0xf8); // Sync + fixed blocksize
    bw.writeByte((bsCode << 4) | srCode);
    bw.writeByte((chAssign << 4) | (4 << 1)); // sampleSizeCode = 4 (16-bit), reserved = 0
    writeFlacUtf8Number(bw, frameIdx);

    if (bsCode === 7) {
      const bm1 = n - 1;
      bw.writeByte((bm1 >>> 8) & 0xff);
      bw.writeByte(bm1 & 0xff);
    }
    if (srCode === 13) {
      bw.writeByte((sr >>> 8) & 0xff);
      bw.writeByte(sr & 0xff);
    }

    const crc8 = computeFlacCrc8(bw.buf, frameStartByte, bw.byteLen);
    bw.writeByte(crc8);

    // Write Subframe(s)
    writeSubframe(bw, leftInt, n, 16, plan0, resL);
    if (numChannels === 2) {
      if (useLeftSide) {
        writeSubframe(bw, sideInt, n, 17, plan1, resSide);
      } else {
        writeSubframe(bw, rightInt, n, 16, plan1, resR);
      }
    }

    // Byte-align & append CRC-16 footer
    bw.alignToByte();
    const crc16 = computeFlacCrc16(bw.buf, frameStartByte, bw.byteLen);
    bw.writeByte((crc16 >>> 8) & 0xff);
    bw.writeByte(crc16 & 0xff);

    frameIdx++;
    if (onProgress) {
      const pct = Math.min(99, Math.round(((offset + n) / Math.max(1, numFrames)) * 100));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct);
      }
    }
  }

  if (onProgress) onProgress(100);
  return bw.toArrayBuffer();
}
