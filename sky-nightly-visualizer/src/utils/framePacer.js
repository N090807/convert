/**
 * Drift-compensated render loop frame pacer supporting 30 / 60 / 120 / 240 FPS & Uncapped (0 = Native VSync).
 */

export const VALID_FPS_LIMITS = [30, 60, 120, 240, 0];
const MAX_VSYNC_TOLERANCE_MS = 2.0;
const VSYNC_TOLERANCE_RATIO = 0.08;

/**
 * Normalize an FPS limit setting to 30, 60, 120, 240, or 0 (Uncapped Native VSync).
 * @param {unknown} value
 * @returns {0 | 30 | 60 | 120 | 240}
 */
export function normalizeFpsLimit(value) {
  if (
    value === 0 ||
    value === '0' ||
    value === Infinity ||
    (typeof value === 'string' && value.trim().toLowerCase() === 'unlimited')
  ) {
    return 0;
  }
  const num = Number(value);
  if (num === 30) return 30;
  if (num === 120) return 120;
  if (num === 240) return 240;
  return 60;
}

/**
 * Decide whether the current requestAnimationFrame callback should render a frame.
 * Applies a small VSync jitter tolerance so native 60Hz displays do not skip alternating
 * frames at 60 FPS, while 120Hz/144Hz/240Hz/360Hz displays pace accurately (and 0 = uncapped).
 *
 * @param {number} perfNow Current high-resolution timestamp (ms)
 * @param {number} lastRenderPerf Previous paced render anchor (ms)
 * @param {number} fpsLimit Target FPS cap (0 | 30 | 60 | 120 | 240)
 * @returns {{ render: boolean, nextLastPerf: number }}
 */
export function shouldRenderFrame(perfNow, lastRenderPerf, fpsLimit = 60) {
  const safeFps = normalizeFpsLimit(fpsLimit);
  if (safeFps === 0) {
    return { render: true, nextLastPerf: perfNow };
  }
  const interval = 1000 / safeFps;

  if (!Number.isFinite(lastRenderPerf) || lastRenderPerf <= 0 || perfNow < lastRenderPerf) {
    return { render: true, nextLastPerf: perfNow };
  }

  const elapsed = perfNow - lastRenderPerf;
  const tolerance = Math.min(MAX_VSYNC_TOLERANCE_MS, interval * VSYNC_TOLERANCE_RATIO);
  const threshold = interval - tolerance;
  if (elapsed < threshold) {
    return { render: false, nextLastPerf: lastRenderPerf };
  }

  const nextLastPerf = elapsed > interval * 2
    ? perfNow
    : perfNow - (elapsed >= interval ? (elapsed % interval) : 0);

  return { render: true, nextLastPerf };
}
