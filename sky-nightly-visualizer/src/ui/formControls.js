/**
 * Event-driven range slider track fill synchronizer (zero 60fps polling).
 * Updates `--slider-pct` for standard sliders and `--pan-start`/`--pan-end`
 * for center-origin bipolar pan sliders (`.layer-pan-slider`).
 */

import { store } from '../state/store.js';

/**
 * Compute & apply fill CSS custom properties to a single range input element.
 * Returns normalized percentage data (Node unit-testable with lightweight mock elements).
 */
export function syncRangeSliderFill(inputEl) {
  if (!inputEl || !inputEl.style) return null;
  const min = Number(inputEl.min ?? 0);
  const max = Number(inputEl.max ?? 100);
  const val = Number(inputEl.value ?? min);
  const span = max - min;
  const rawPct = span > 0 ? ((val - min) / span) * 100 : 0;
  const pct = Math.max(0, Math.min(100, rawPct));
  const pctStr = `${pct.toFixed(2)}%`;
  inputEl.style.setProperty('--slider-pct', pctStr);

  const isBipolar = min < 0 && max > 0;
  if (isBipolar) {
    const center = Math.max(0, Math.min(100, ((0 - min) / span) * 100));
    const start = Math.min(center, pct);
    const end = Math.max(center, pct);
    inputEl.style.setProperty('--pan-start', `${start.toFixed(2)}%`);
    inputEl.style.setProperty('--pan-end', `${end.toFixed(2)}%`);
    return { pct, isBipolar: true, start, end };
  }

  return { pct, isBipolar: false };
}

/**
 * Synchronize all `<input type="range">` elements inside `root`.
 */
export function syncAllRangeSliders(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  const sliders = root.querySelectorAll('input[type="range"]');
  for (let i = 0; i < sliders.length; i++) {
    syncRangeSliderFill(sliders[i]);
  }
  return sliders.length;
}

let initialized = false;

/**
 * Attach delegated listeners once so every slider updates live on drag AND on programmatic store changes.
 */
export function initFormControls() {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;

  const onRangeEvent = (e) => {
    const target = e.target;
    if (target && target.tagName === 'INPUT' && target.type === 'range') {
      syncRangeSliderFill(target);
    }
  };

  document.addEventListener('input', onRangeEvent, { passive: true });
  document.addEventListener('change', onRangeEvent, { passive: true });

  const scheduleSync = () => {
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(() => syncAllRangeSliders(document));
    } else {
      Promise.resolve().then(() => syncAllRangeSliders(document));
    }
  };

  store.on('settings:changed', scheduleSync);
  store.on('song:loaded', scheduleSync);
  store.on('layer:updated', scheduleSync);
  store.on('layers:reset', scheduleSync);
  store.on('composer:changed', scheduleSync);
  store.on('view:changed', scheduleSync);

  syncAllRangeSliders(document);
}
