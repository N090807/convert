/**
 * Pure-JS binary container duration patchers for WebM (EBML/Matroska) and MP4 (ISO-BMFF).
 * Fixes MediaRecorder outputs that leave Segment size infinite or duration headers at 0,
 * which causes OS explorers and video uploaders (YouTube, TikTok, Facebook, CapCut) to show
 * unknown duration (--:--) or reject the file.
 */

const EBML_HEADER_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const SEEK_HEAD_ID = 0x114d9b74;
const SEEK_ID = 0x4dbb;
const SEEK_POSITION_ID = 0x53ac;
const INFO_ID = 0x1549a966;
const TIMESTAMP_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;
const CLUSTER_ID = 0x1f43b675;
const CLUSTER_TIMESTAMP_ID = 0xe7;
const SIMPLE_BLOCK_ID = 0xa3;
const BLOCK_GROUP_ID = 0xa0;
const BLOCK_ID = 0xa1;

const SEGMENT_TOP_LEVEL_IDS = new Set([
  SEEK_HEAD_ID,
  INFO_ID,
  0x1654ae6b, // Tracks
  CLUSTER_ID,
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367  // Tags
]);

function readVintId(bytes, pos, limit = bytes.length) {
  if (pos >= limit) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || pos + len > limit) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + bytes[pos + i];
  }
  return { id, length: len };
}

function readVintSize(bytes, pos, limit = bytes.length) {
  if (pos >= limit) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || pos + len > limit) return null;

  const dataMask = mask - 1;
  const firstData = first & dataMask;
  let allOnes = firstData === dataMask;
  let value = firstData;
  for (let i = 1; i < len; i++) {
    const b = bytes[pos + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, length: len, unknown: allOnes };
}

function encodeVintSize(value, minLength = 1) {
  const safeVal = Math.max(0, Math.floor(Number(value) || 0));
  let len = Math.max(1, Math.min(8, Math.floor(minLength) || 1));
  while (len < 8) {
    // All-ones is reserved for unknown size, so max finite value is 2^(7*len) - 2
    const maxFinite = Math.pow(2, 7 * len) - 2;
    if (safeVal <= maxFinite) break;
    len++;
  }
  const out = new Uint8Array(len);
  let remaining = safeVal;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}

function encodeVintSize8(value) {
  const safeVal = Math.max(0, Math.floor(Number(value) || 0));
  const out = new Uint8Array(8);
  let remaining = safeVal;
  for (let i = 7; i >= 1; i--) {
    out[i] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  out[0] = 0x01;
  return out;
}

function readUintBE(bytes, pos, len) {
  let val = 0;
  for (let i = 0; i < len; i++) {
    val = val * 256 + bytes[pos + i];
  }
  return val;
}

function writeUintBE(bytes, pos, len, value) {
  let remaining = Math.max(0, Math.floor(value));
  for (let i = len - 1; i >= 0; i--) {
    bytes[pos + i] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
}

function readBlockRelativeTimecode(bytes, dataStart, dataEnd) {
  // Block / SimpleBlock starts with TrackNumber VINT, followed by int16 BE relative timecode
  const trackVint = readVintSize(bytes, dataStart, dataEnd);
  if (!trackVint) return 0;
  const tcPos = dataStart + trackVint.length;
  if (tcPos + 2 > dataEnd) return 0;
  const raw = (bytes[tcPos] << 8) | bytes[tcPos + 1];
  return raw >= 0x8000 ? raw - 0x10000 : raw;
}

function scanClusterRange(bytes, clusterStart, clusterEnd) {
  let pos = clusterStart;
  let clusterTs = null;
  let maxRelTc = 0;
  while (pos < clusterEnd) {
    const idInfo = readVintId(bytes, pos, clusterEnd);
    if (!idInfo) break;
    if (SEGMENT_TOP_LEVEL_IDS.has(idInfo.id)) break;
    const sizeInfo = readVintSize(bytes, pos + idInfo.length, clusterEnd);
    if (!sizeInfo) break;
    const dataStart = pos + idInfo.length + sizeInfo.length;
    const dataEnd = sizeInfo.unknown ? clusterEnd : Math.min(clusterEnd, dataStart + sizeInfo.value);

    if (idInfo.id === CLUSTER_TIMESTAMP_ID && !sizeInfo.unknown && sizeInfo.value >= 1 && sizeInfo.value <= 8) {
      clusterTs = readUintBE(bytes, dataStart, sizeInfo.value);
    } else if (idInfo.id === SIMPLE_BLOCK_ID && dataEnd > dataStart + 2) {
      const rel = readBlockRelativeTimecode(bytes, dataStart, dataEnd);
      if (rel > maxRelTc) maxRelTc = rel;
    } else if (idInfo.id === BLOCK_GROUP_ID && dataEnd > dataStart) {
      let bPos = dataStart;
      while (bPos < dataEnd) {
        const bId = readVintId(bytes, bPos, dataEnd);
        if (!bId) break;
        const bSize = readVintSize(bytes, bPos + bId.length, dataEnd);
        if (!bSize) break;
        const bDataStart = bPos + bId.length + bSize.length;
        const bDataEnd = bSize.unknown ? dataEnd : Math.min(dataEnd, bDataStart + bSize.value);
        if (bId.id === BLOCK_ID && bDataEnd > bDataStart + 2) {
          const rel = readBlockRelativeTimecode(bytes, bDataStart, bDataEnd);
          if (rel > maxRelTc) maxRelTc = rel;
        }
        if (bSize.unknown || bDataEnd <= bPos) break;
        bPos = bDataEnd;
      }
    }

    if (sizeInfo.unknown || dataEnd <= pos) break;
    pos = dataEnd;
  }
  return { clusterTs, maxRelTc };
}

function patchSeekHeadPositions(bytes, seekHeadDataStart, seekHeadDataEnd, thresholdRelOffset, shiftBytes) {
  if (!shiftBytes) return;
  let pos = seekHeadDataStart;
  while (pos < seekHeadDataEnd) {
    const idInfo = readVintId(bytes, pos, seekHeadDataEnd);
    if (!idInfo) break;
    const sizeInfo = readVintSize(bytes, pos + idInfo.length, seekHeadDataEnd);
    if (!sizeInfo || sizeInfo.unknown) break;
    const dataStart = pos + idInfo.length + sizeInfo.length;
    const dataEnd = Math.min(seekHeadDataEnd, dataStart + sizeInfo.value);
    if (idInfo.id === SEEK_ID) {
      let sPos = dataStart;
      while (sPos < dataEnd) {
        const sId = readVintId(bytes, sPos, dataEnd);
        if (!sId) break;
        const sSize = readVintSize(bytes, sPos + sId.length, dataEnd);
        if (!sSize || sSize.unknown) break;
        const sDataStart = sPos + sId.length + sSize.length;
        const sDataEnd = Math.min(dataEnd, sDataStart + sSize.value);
        if (sId.id === SEEK_POSITION_ID && sSize.value >= 1 && sSize.value <= 8) {
          const curVal = readUintBE(bytes, sDataStart, sSize.value);
          if (curVal >= thresholdRelOffset) {
            const nextVal = curVal + shiftBytes;
            const maxVal = Math.pow(2, 8 * sSize.value) - 1;
            if (nextVal <= maxVal) {
              writeUintBE(bytes, sDataStart, sSize.value, nextVal);
            }
          }
        }
        if (sDataEnd <= sPos) break;
        sPos = sDataEnd;
      }
    }
    if (dataEnd <= pos) break;
    pos = dataEnd;
  }
}

/**
 * Patch a WebM ArrayBuffer so Segment has a finite byte length and Info contains an accurate Duration.
 * Safe no-op (returns original buffer) if the input is not a valid WebM/EBML stream.
 * @param {ArrayBuffer} arrayBuffer
 * @param {number} durationMs
 * @returns {ArrayBuffer}
 */
export function fixWebmDuration(arrayBuffer, durationMs) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 24) {
    return arrayBuffer;
  }
  try {
    const src = new Uint8Array(arrayBuffer);
    const totalLen = src.byteLength;

    // 1. Validate EBML header
    const ebmlId = readVintId(src, 0, totalLen);
    if (!ebmlId || ebmlId.id !== EBML_HEADER_ID) return arrayBuffer;
    const ebmlSize = readVintSize(src, ebmlId.length, totalLen);
    if (!ebmlSize || ebmlSize.unknown) return arrayBuffer;
    const segStart = ebmlId.length + ebmlSize.length + ebmlSize.value;
    if (segStart >= totalLen) return arrayBuffer;

    // 2. Locate Segment element
    const segId = readVintId(src, segStart, totalLen);
    if (!segId || segId.id !== SEGMENT_ID) return arrayBuffer;
    const segSizePos = segStart + segId.length;
    const segSize = readVintSize(src, segSizePos, totalLen);
    if (!segSize) return arrayBuffer;
    const segDataStart = segSizePos + segSize.length;
    const segDataEnd = segSize.unknown ? totalLen : Math.min(totalLen, segDataStart + segSize.value);

    // 3. Walk Segment children to locate Info, SeekHead(s), and Cluster timestamps
    let infoElem = null;
    const seekHeads = [];
    let firstClusterTs = null;
    let clusterCount = 0;
    let lastClusterRanges = [];

    let pos = segDataStart;
    while (pos < segDataEnd) {
      const childId = readVintId(src, pos, segDataEnd);
      if (!childId) break;
      const childSizePos = pos + childId.length;
      const childSize = readVintSize(src, childSizePos, segDataEnd);
      if (!childSize) break;
      const childDataStart = childSizePos + childSize.length;
      const childDataEnd = childSize.unknown ? segDataEnd : Math.min(segDataEnd, childDataStart + childSize.value);

      if (childId.id === INFO_ID && !infoElem && !childSize.unknown) {
        infoElem = {
          start: pos,
          idLen: childId.length,
          sizePos: childSizePos,
          sizeLen: childSize.length,
          dataStart: childDataStart,
          dataEnd: childDataEnd,
          bodyLen: childSize.value
        };
      } else if (childId.id === SEEK_HEAD_ID && !childSize.unknown) {
        seekHeads.push({ dataStart: childDataStart, dataEnd: childDataEnd });
      } else if (childId.id === CLUSTER_ID) {
        // Record cluster boundaries; keep first and last two clusters for accurate timestamp inspection
        clusterCount++;
        if (firstClusterTs === null) {
          const firstScan = scanClusterRange(src, childDataStart, Math.min(childDataEnd, childDataStart + 64));
          if (firstScan.clusterTs !== null) firstClusterTs = firstScan.clusterTs;
        }
        lastClusterRanges.push({ start: childDataStart, end: childDataEnd });
        if (lastClusterRanges.length > 2) lastClusterRanges.shift();
      }

      if (childSize.unknown || childDataEnd <= pos) break;
      pos = childDataEnd;
    }

    if (!infoElem) return arrayBuffer;

    // 4. Inspect Info children for TimestampScale and existing Duration
    let timestampScale = 1_000_000; // Matroska default: 1ms per tick
    let existingDuration = null;
    let iPos = infoElem.dataStart;
    while (iPos < infoElem.dataEnd) {
      const idInfo = readVintId(src, iPos, infoElem.dataEnd);
      if (!idInfo) break;
      const sizeInfo = readVintSize(src, iPos + idInfo.length, infoElem.dataEnd);
      if (!sizeInfo || sizeInfo.unknown) break;
      const dataStart = iPos + idInfo.length + sizeInfo.length;
      const dataEnd = Math.min(infoElem.dataEnd, dataStart + sizeInfo.value);

      if (idInfo.id === TIMESTAMP_SCALE_ID && sizeInfo.value >= 1 && sizeInfo.value <= 8) {
        const parsedScale = readUintBE(src, dataStart, sizeInfo.value);
        if (parsedScale > 0) timestampScale = parsedScale;
      } else if (idInfo.id === DURATION_ID && (sizeInfo.value === 4 || sizeInfo.value === 8)) {
        existingDuration = { dataStart, size: sizeInfo.value };
      }

      if (dataEnd <= iPos) break;
      iPos = dataEnd;
    }

    // 5. Compute best effective duration in ms (combining provided durationMs & scanned clusters)
    let maxClusterEndTicks = 0;
    for (let i = 0; i < lastClusterRanges.length; i++) {
      const scan = scanClusterRange(src, lastClusterRanges[i].start, lastClusterRanges[i].end);
      if (scan.clusterTs !== null) {
        const endTicks = scan.clusterTs + Math.max(0, scan.maxRelTc);
        if (endTicks > maxClusterEndTicks) maxClusterEndTicks = endTicks;
      }
    }
    const tickToMs = timestampScale / 1_000_000;
    let clusterDurationMs = 0;
    if (maxClusterEndTicks > 0) {
      const firstMs = firstClusterTs !== null ? firstClusterTs * tickToMs : 0;
      const endMs = maxClusterEndTicks * tickToMs;
      clusterDurationMs = (clusterCount >= 2 && firstMs > 2000) ? Math.max(0, endMs - firstMs) : endMs;
    }
    const safeDurationMs = Math.max(100, Number(durationMs) || 0, clusterDurationMs);
    const durationTicks = (safeDurationMs * 1_000_000) / timestampScale;

    // 6. Fast path: existing Duration element in Info -> overwrite in place & ensure finite Segment size
    const wantSegSizeBytes = encodeVintSize8(totalLen - segDataStart);
    const needSegSizeResize = segSize.unknown && segSize.length !== 8;

    if (existingDuration && !needSegSizeResize) {
      const outBuf = arrayBuffer.slice(0);
      const outBytes = new Uint8Array(outBuf);
      const outView = new DataView(outBuf);
      if (existingDuration.size === 8) {
        outView.setFloat64(existingDuration.dataStart, durationTicks, false);
      } else {
        outView.setFloat32(existingDuration.dataStart, durationTicks, false);
      }
      if (segSize.unknown) {
        outBytes.set(wantSegSizeBytes, segSizePos);
      }
      return outBuf;
    }

    // 7. Splice path: inject 11-byte float64 Duration element into Info (or overwrite existing while resizing Segment)
    const durationElemBytes = new Uint8Array(11);
    durationElemBytes[0] = 0x44;
    durationElemBytes[1] = 0x89;
    durationElemBytes[2] = 0x88; // VINT size = 8
    new DataView(durationElemBytes.buffer).setFloat64(3, durationTicks, false);

    const injectBytes = existingDuration ? 0 : 11;
    const newInfoBodyLen = infoElem.bodyLen + injectBytes;
    const newInfoSizeBytes = encodeVintSize(newInfoBodyLen, infoElem.sizeLen);
    const infoHeaderDelta = newInfoSizeBytes.length - infoElem.sizeLen;
    const infoTotalShift = infoHeaderDelta + injectBytes;

    const newSegSizeLen = segSize.unknown ? 8 : segSize.length;
    const segHeaderDelta = newSegSizeLen - segSize.length;

    const newTotalLen = totalLen + segHeaderDelta + infoTotalShift;
    const newSegBodyLen = (segDataEnd - segDataStart) + infoTotalShift;
    const finalSegSizeBytes = segSize.unknown
      ? encodeVintSize8(newSegBodyLen)
      : encodeVintSize(newSegBodyLen, segSize.length);

    if (!segSize.unknown && finalSegSizeBytes.length !== segSize.length) {
      // Fallback: upgrade finite Segment size to 8 bytes if it crossed a VINT width boundary
      const segSize8 = encodeVintSize8(newSegBodyLen);
      const segDelta8 = 8 - segSize.length;
      const outBytes = new Uint8Array(totalLen + segDelta8 + infoTotalShift);
      let cursor = 0;
      outBytes.set(src.subarray(0, segSizePos), cursor);
      cursor += segSizePos;
      outBytes.set(segSize8, cursor);
      cursor += 8;
      outBytes.set(src.subarray(segDataStart, infoElem.sizePos), cursor);
      cursor += infoElem.sizePos - segDataStart;
      outBytes.set(newInfoSizeBytes, cursor);
      cursor += newInfoSizeBytes.length;
      outBytes.set(src.subarray(infoElem.dataStart, infoElem.dataEnd), cursor);
      const copiedInfoStart = cursor;
      cursor += infoElem.bodyLen;
      if (existingDuration) {
        const relDur = existingDuration.dataStart - infoElem.dataStart;
        const dv = new DataView(outBytes.buffer);
        if (existingDuration.size === 8) dv.setFloat64(copiedInfoStart + relDur, durationTicks, false);
        else dv.setFloat32(copiedInfoStart + relDur, durationTicks, false);
      } else {
        outBytes.set(durationElemBytes, cursor);
        cursor += 11;
      }
      outBytes.set(src.subarray(infoElem.dataEnd), cursor);
      const newSegDataStart = segSizePos + 8;
      const infoEndRel = infoElem.dataEnd - segDataStart;
      for (const sh of seekHeads) {
        const shShift = sh.dataStart > infoElem.dataEnd ? infoTotalShift : 0;
        const shStart = newSegDataStart + (sh.dataStart - segDataStart) + shShift;
        const shEnd = shStart + (sh.dataEnd - sh.dataStart);
        patchSeekHeadPositions(outBytes, shStart, shEnd, infoEndRel, infoTotalShift);
      }
      return outBytes.buffer;
    }

    const outBytes = new Uint8Array(newTotalLen);
    let cursor = 0;
    // Before Segment size
    outBytes.set(src.subarray(0, segSizePos), cursor);
    cursor += segSizePos;
    // Segment size
    outBytes.set(finalSegSizeBytes, cursor);
    cursor += finalSegSizeBytes.length;
    // Segment data up to Info size field
    outBytes.set(src.subarray(segDataStart, infoElem.sizePos), cursor);
    cursor += infoElem.sizePos - segDataStart;
    // Updated Info size field
    outBytes.set(newInfoSizeBytes, cursor);
    cursor += newInfoSizeBytes.length;
    // Existing Info payload
    const copiedInfoStart = cursor;
    outBytes.set(src.subarray(infoElem.dataStart, infoElem.dataEnd), cursor);
    cursor += infoElem.bodyLen;
    if (existingDuration) {
      const relDur = existingDuration.dataStart - infoElem.dataStart;
      const dv = new DataView(outBytes.buffer);
      if (existingDuration.size === 8) dv.setFloat64(copiedInfoStart + relDur, durationTicks, false);
      else dv.setFloat32(copiedInfoStart + relDur, durationTicks, false);
    } else {
      outBytes.set(durationElemBytes, cursor);
      cursor += 11;
    }
    // Remainder of file after Info
    outBytes.set(src.subarray(infoElem.dataEnd), cursor);

    // Update SeekHead offsets for elements after Info
    if (infoTotalShift > 0 && seekHeads.length > 0) {
      const newSegDataStart = segSizePos + finalSegSizeBytes.length;
      const infoEndRel = infoElem.dataEnd - segDataStart;
      for (const sh of seekHeads) {
        const shShift = sh.dataStart > infoElem.dataEnd ? infoTotalShift : 0;
        const shStart = newSegDataStart + (sh.dataStart - segDataStart) + shShift;
        const shEnd = shStart + (sh.dataEnd - sh.dataStart);
        patchSeekHeadPositions(outBytes, shStart, shEnd, infoEndRel, infoTotalShift);
      }
    }

    return outBytes.buffer;
  } catch (_) {
    return arrayBuffer;
  }
}

// ============================================================================
// ISO-BMFF / MP4 Duration Patcher (mvhd, mvex/mehd, trak/tkhd, trak/mdia/mdhd)
// ============================================================================

function readAscii4(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readUint64BE(view, offset) {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 4294967296 + lo;
}

function isUint64UnknownOrZero(view, offset) {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return (hi === 0 && lo === 0) || (hi === 0xffffffff && lo === 0xffffffff);
}

function writeUint64BE(view, offset, value) {
  const safe = Math.max(0, Math.floor(Number(value) || 0));
  const hi = Math.floor(safe / 4294967296);
  const lo = safe >>> 0;
  view.setUint32(offset, hi, false);
  view.setUint32(offset + 4, lo, false);
}

function iterateBoxes(view, start, end, callback) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readAscii4(view, pos + 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = readUint64BE(view, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    callback({
      type,
      start: pos,
      payloadStart: pos + headerSize,
      end: pos + size
    });
    pos += size;
  }
}

function patchFullBoxDuration(view, payloadStart, payloadEnd, versionOffset32, versionOffset64, ticks) {
  if (payloadStart + 4 > payloadEnd) return;
  const version = view.getUint8(payloadStart);
  if (version === 0) {
    const durOff = payloadStart + versionOffset32;
    if (durOff + 4 <= payloadEnd) {
      const cur = view.getUint32(durOff, false);
      if (cur === 0 || cur === 0xffffffff) {
        view.setUint32(durOff, Math.min(0xfffffffe, Math.max(1, Math.round(ticks))), false);
      }
    }
  } else if (version === 1) {
    const durOff = payloadStart + versionOffset64;
    if (durOff + 8 <= payloadEnd) {
      if (isUint64UnknownOrZero(view, durOff)) {
        writeUint64BE(view, durOff, Math.max(1, Math.round(ticks)));
      }
    }
  }
}

function patchMoovBox(view, moovStart, moovEnd, durationSec) {
  // Pass 1: locate mvhd to read movie timescale & patch mvhd duration
  let movieTimescale = 1000;
  iterateBoxes(view, moovStart, moovEnd, (box) => {
    if (box.type !== 'mvhd') return;
    if (box.payloadStart + 20 > box.end) return;
    const version = view.getUint8(box.payloadStart);
    if (version === 0 && box.payloadStart + 20 <= box.end) {
      const ts = view.getUint32(box.payloadStart + 12, false);
      if (ts > 0) movieTimescale = ts;
    } else if (version === 1 && box.payloadStart + 32 <= box.end) {
      const ts = view.getUint32(box.payloadStart + 20, false);
      if (ts > 0) movieTimescale = ts;
    }
    const movieTicks = Math.max(1, Math.round(durationSec * movieTimescale));
    patchFullBoxDuration(view, box.payloadStart, box.end, 16, 24, movieTicks);
  });

  const movieTicks = Math.max(1, Math.round(durationSec * movieTimescale));

  // Pass 2: patch mvex/mehd, trak/tkhd, and trak/mdia/mdhd
  iterateBoxes(view, moovStart, moovEnd, (box) => {
    if (box.type === 'mvex') {
      iterateBoxes(view, box.payloadStart, box.end, (child) => {
        if (child.type === 'mehd') {
          patchFullBoxDuration(view, child.payloadStart, child.end, 4, 4, movieTicks);
        }
      });
    } else if (box.type === 'trak') {
      iterateBoxes(view, box.payloadStart, box.end, (child) => {
        if (child.type === 'tkhd') {
          patchFullBoxDuration(view, child.payloadStart, child.end, 20, 28, movieTicks);
        } else if (child.type === 'mdia') {
          iterateBoxes(view, child.payloadStart, child.end, (mChild) => {
            if (mChild.type !== 'mdhd') return;
            if (mChild.payloadStart + 20 > mChild.end) return;
            const version = view.getUint8(mChild.payloadStart);
            let trackTimescale = movieTimescale;
            if (version === 0 && mChild.payloadStart + 20 <= mChild.end) {
              const ts = view.getUint32(mChild.payloadStart + 12, false);
              if (ts > 0) trackTimescale = ts;
            } else if (version === 1 && mChild.payloadStart + 32 <= mChild.end) {
              const ts = view.getUint32(mChild.payloadStart + 20, false);
              if (ts > 0) trackTimescale = ts;
            }
            const trackTicks = Math.max(1, Math.round(durationSec * trackTimescale));
            patchFullBoxDuration(view, mChild.payloadStart, mChild.end, 16, 24, trackTicks);
          });
        }
      });
    }
  });
}

/**
 * Patch an MP4 / fMP4 ArrayBuffer so mvhd, mehd, tkhd, and mdhd report the real duration
 * instead of 0 / unknown.
 * @param {ArrayBuffer} arrayBuffer
 * @param {number} durationMs
 * @returns {ArrayBuffer}
 */
export function fixMp4Duration(arrayBuffer, durationMs) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 16) {
    return arrayBuffer;
  }
  const safeDurationSec = Math.max(0.1, (Number(durationMs) || 0) / 1000);
  try {
    const outBuf = arrayBuffer.slice(0);
    const view = new DataView(outBuf);
    iterateBoxes(view, 0, outBuf.byteLength, (box) => {
      if (box.type === 'moov') {
        patchMoovBox(view, box.payloadStart, box.end, safeDurationSec);
      }
    });
    return outBuf;
  } catch (_) {
    return arrayBuffer;
  }
}
