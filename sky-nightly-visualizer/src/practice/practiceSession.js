/**
 * Pure Practice Session Logic (DOM-free for unit testing):
 * - Groups single-layer notes into simultaneous chord frames
 * - Supports 'wait' (Wait-for-Note) and 'rhythm' (Timed hit window) grading
 * - Tracks accuracy, streak, missed notes, and resync on timeline seek
 */

export const CHORD_TOLERANCE_MS = 22; // matches audioEngine (waitAt + 22)
export const RHYTHM_HIT_WINDOW_MS = 180;

/**
 * Group notes for a single layer into ordered simultaneous chord frames.
 * @param {object|null} song
 * @param {number} layerIdx
 * @param {number} [tol=CHORD_TOLERANCE_MS]
 * @returns {Array<{index:number, time:number, keys:number[], maxDurationMs:number, isHeld:boolean}>}
 */
export function buildChordFrames(song, layerIdx, tol = CHORD_TOLERANCE_MS) {
  if (!song || !Array.isArray(song.notes) || song.notes.length === 0) return [];
  if (!Number.isInteger(layerIdx) || layerIdx < 0) return [];

  const frames = [];
  let curTime = -Infinity;
  let curKeys = null;
  let curMaxDur = 0;

  const flush = () => {
    if (!curKeys || curKeys.size === 0) return;
    const keys = [...curKeys].sort((a, b) => a - b);
    frames.push({
      index: frames.length,
      time: curTime,
      keys,
      maxDurationMs: curMaxDur,
      isHeld: curMaxDur >= 150
    });
  };

  for (let i = 0; i < song.notes.length; i++) {
    const n = song.notes[i];
    if (!n || n.layer !== layerIdx) continue;
    const t = Number(n.time) || 0;
    const k = Number(n.key);
    if (!Number.isFinite(k) || k < 0) continue;
    const dur = Number(n.durationMs) || 0;

    if (!curKeys) {
      curTime = t;
      curKeys = new Set([k]);
      curMaxDur = dur;
    } else if (t <= curTime + tol) {
      curKeys.add(k);
      if (dur > curMaxDur) curMaxDur = dur;
    } else {
      flush();
      curTime = t;
      curKeys = new Set([k]);
      curMaxDur = dur;
    }
  }
  flush();

  return frames;
}

/**
 * Binary search: first frame index with frame.time >= timeMs (may equal frames.length).
 * @param {Array<{time:number}>} frames
 * @param {number} timeMs
 * @returns {number}
 */
export function findFrameIndexAtOrAfter(frames, timeMs) {
  if (!Array.isArray(frames) || frames.length === 0) return 0;
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].time < timeMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class PracticeSession {
  constructor(frames = [], { hitWindowMs = RHYTHM_HIT_WINDOW_MS } = {}) {
    this.frames = Array.isArray(frames) ? frames : [];
    this.hitWindowMs = hitWindowMs;
    this.stats = { correct: 0, wrong: 0, missed: 0, streak: 0, bestStreak: 0 };
    this.hitKeys = new Set();
    this.sweepIdx = 0;
  }

  setFrames(frames) {
    this.frames = Array.isArray(frames) ? frames : [];
    this.reset();
  }

  reset() {
    this.stats = { correct: 0, wrong: 0, missed: 0, streak: 0, bestStreak: 0 };
    this.hitKeys = new Set();
    this.sweepIdx = 0;
  }

  registerPress(timeMs, key, { mode = 'wait', waitingKeys = [] } = {}) {
    if (mode === 'wait') {
      if (!Array.isArray(waitingKeys) || waitingKeys.length === 0) {
        return { result: 'ignored', expectedKeys: [], offsetMs: null };
      }
      const fi = findFrameIndexAtOrAfter(this.frames, timeMs - CHORD_TOLERANCE_MS);
      if (waitingKeys.includes(key)) {
        this.hitKeys.add(`${fi}:${key}`);
        this.stats.correct++;
        this.stats.streak++;
        if (this.stats.streak > this.stats.bestStreak) {
          this.stats.bestStreak = this.stats.streak;
        }
        return { result: 'correct', expectedKeys: [...waitingKeys], offsetMs: 0 };
      }
      this.stats.wrong++;
      this.stats.streak = 0;
      return { result: 'wrong', expectedKeys: [...waitingKeys], offsetMs: null };
    }

    // Rhythm mode: search frames within [timeMs - hitWindowMs, timeMs + hitWindowMs]
    const win = this.hitWindowMs;
    const startIdx = findFrameIndexAtOrAfter(this.frames, timeMs - win);

    let bestUnhitIdx = -1;
    let bestUnhitAbsDt = Infinity;
    let hasAlreadyHitMatch = false;
    let nearestIdx = -1;
    let nearestAbsDt = Infinity;

    for (let i = startIdx; i < this.frames.length; i++) {
      const f = this.frames[i];
      if (f.time > timeMs + win) break;
      const absDt = Math.abs(timeMs - f.time);
      if (absDt < nearestAbsDt) {
        nearestAbsDt = absDt;
        nearestIdx = i;
      }
      if (f.keys.includes(key)) {
        const token = `${i}:${key}`;
        if (!this.hitKeys.has(token)) {
          if (absDt < bestUnhitAbsDt) {
            bestUnhitAbsDt = absDt;
            bestUnhitIdx = i;
          }
        } else {
          hasAlreadyHitMatch = true;
        }
      }
    }

    if (bestUnhitIdx >= 0) {
      const matched = this.frames[bestUnhitIdx];
      this.hitKeys.add(`${bestUnhitIdx}:${key}`);
      this.stats.correct++;
      this.stats.streak++;
      if (this.stats.streak > this.stats.bestStreak) {
        this.stats.bestStreak = this.stats.streak;
      }
      return {
        result: 'correct',
        expectedKeys: [...matched.keys],
        offsetMs: Math.round(timeMs - matched.time)
      };
    }

    if (hasAlreadyHitMatch) {
      return { result: 'ignored', expectedKeys: [], offsetMs: null };
    }

    this.stats.wrong++;
    this.stats.streak = 0;
    const expectedKeys = nearestIdx >= 0 ? [...this.frames[nearestIdx].keys] : [];
    return { result: 'wrong', expectedKeys, offsetMs: null };
  }

  sweepMisses(nowMs) {
    const cutoff = nowMs - this.hitWindowMs;
    while (this.sweepIdx < this.frames.length && this.frames[this.sweepIdx].time < cutoff) {
      const f = this.frames[this.sweepIdx];
      for (let j = 0; j < f.keys.length; j++) {
        const token = `${this.sweepIdx}:${f.keys[j]}`;
        if (!this.hitKeys.has(token)) {
          this.stats.missed++;
          this.stats.streak = 0;
        }
      }
      this.sweepIdx++;
    }
  }

  resync(nowMs) {
    this.sweepIdx = findFrameIndexAtOrAfter(this.frames, nowMs - this.hitWindowMs);
  }

  getAccuracy() {
    const total = this.stats.correct + this.stats.wrong + this.stats.missed;
    if (total === 0) return null;
    return Math.round((this.stats.correct * 100) / total);
  }
}
