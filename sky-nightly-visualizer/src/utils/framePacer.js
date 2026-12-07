/**
 * Drift-compensated render loop frame pacer supporting 30 / 60 / 120 FPS caps.
 */

export const VALID_FPS_LIMITS = [30, 60, 120];
const MAX_VSYNC_TOLERANCE_MS = 2.0;
const VSYNC_TOLERANCE_RATIO = 0.08;

/**
 * Normalize an FPS limit setting to 30, 60, or 120 (default 60).
 * @param {unknown} value
 * @returns {30 | 60 | 120}
 */
export function normalizeFpsLimit(value) {
  const num = Number(value);
  if (num === 30) return 30;
  if (num === 120) return 120;
  return 60;
}

/**
 * Decide whether the current requestAnimationFrame callback should render a frame.
 * Applies a small VSync jitter tolerance so native 60Hz displays do not skip alternating
 * frames at 60 FPS, while 120Hz/144Hz/165Hz/240Hz displays pace accurately.
 *
 * @param {number} perfNow Current high-resolution timestamp (ms)
 * @param {number} lastRenderPerf Previous paced render anchor (ms)
 * @param {number} fpsLimit Target FPS cap (30 | 60 | 120)
 * @returns {{ render: boolean, nextLastPerf: number }}
 */
export function shouldRenderFrame(perfNow, lastRenderPerf, fpsLimit = 60) {
  const safeFps = normalizeFpsLimit(fpsLimit);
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
