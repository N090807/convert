/**
 * Lightweight MIDI Arrangement Style Metadata & Synchronized Lyrics (.lrc) Parser.
 * Kept separate from heavy SMF binary / Viterbi codecs so main-thread UI modules stay tiny.
 */

export const MIDI_CONVERSION_STYLES = {
  enhanced: {
    id: 'enhanced',
    label: 'Phối tách bè',
    shortLabel: 'Tách bè',
    desc: 'Tách tay trái/phải, lọc nốt chói — nghe thoáng, rõ giai điệu'
  },
  classic: {
    id: 'classic',
    label: 'Giữ nguyên bè',
    shortLabel: 'Nguyên bè',
    desc: 'Giữ nguyên track MIDI — dày nốt, sát mật độ bản gốc'
  }
};

/**
 * Parse synchronized lyrics (.lrc) into sorted [{ timeMs, text }].
 */
export function parseLrc(text) {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split(/\r?\n/);
  const result = [];
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const line of lines) {
    const timestamps = [];
    let match;
    tagRe.lastIndex = 0;
    while ((match = tagRe.exec(line)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const fracRaw = match[3] || '0';
      const ms = fracRaw.length === 3
        ? parseInt(fracRaw, 10)
        : fracRaw.length === 2
          ? parseInt(fracRaw, 10) * 10
          : parseInt(fracRaw, 10) * 100;
      timestamps.push(min * 60000 + sec * 1000 + ms);
    }
    if (timestamps.length === 0) continue;
    const cleanText = line.replace(tagRe, '').trim();
    for (const timeMs of timestamps) {
      result.push({ timeMs, text: cleanText });
    }
  }

  result.sort((a, b) => a.timeMs - b.timeMs);
  return result;
}

/**
 * Binary search the active lyric line at `nowMs`.
 */
export function findActiveLyric(lyrics, nowMs) {
  if (!lyrics || lyrics.length === 0) return '';
  if (nowMs < lyrics[0].timeMs) return '';
  let lo = 0;
  let hi = lyrics.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (lyrics[mid].timeMs <= nowMs) lo = mid;
    else hi = mid - 1;
  }
  return lyrics[lo]?.text || '';
}
