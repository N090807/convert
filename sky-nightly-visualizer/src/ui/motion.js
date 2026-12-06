/**
 * Lightweight GPU-composited Open / Close transition helper.
 * Cancels pending close timers on rapid re-open and falls back immediately
 * in Node tests or when prefers-reduced-motion: reduce is active.
 */

const closeTimers = new WeakMap();

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Returns true if the element is visibly open (not hidden and not playing a close animation).
 * @param {HTMLElement|null|undefined} el
 * @returns {boolean}
 */
export function isElementOpen(el) {
  return Boolean(el && !el.classList.contains('hidden') && !el.classList.contains('ui-closing'));
}

/**
 * Reveal an element cleanly, cancelling any in-flight close animation timer.
 * @param {HTMLElement|null|undefined} el
 */
export function openAnimated(el) {
  if (!el) return;
  const pending = closeTimers.get(el);
  if (pending) {
    clearTimeout(pending);
    closeTimers.delete(el);
  }
  el.classList.remove('ui-closing', 'hidden');
}

/**
 * Play the CSS `.ui-closing` GPU exit animation and hide the element afterward.
 * @param {HTMLElement|null|undefined} el
 * @param {number} [durationMs=155]
 */
export function closeAnimated(el, durationMs = 155) {
  if (!el || el.classList.contains('hidden') || el.classList.contains('ui-closing')) return;
  if (prefersReducedMotion() || durationMs <= 0) {
    el.classList.remove('ui-closing');
    el.classList.add('hidden');
    return;
  }
  el.classList.add('ui-closing');
  const timer = setTimeout(() => {
    closeTimers.delete(el);
    el.classList.remove('ui-closing');
    el.classList.add('hidden');
  }, durationMs);
  closeTimers.set(el, timer);
}
