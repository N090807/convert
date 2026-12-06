/**
 * Toast notification helper with semantic types.
 */

let toastEl = null;
let toastTimer = null;

export function initToast(el) {
  toastEl = el;
}

/**
 * Display a brief toast message.
 * @param {string} msg
 * @param {number | { duration?: number, type?: 'info'|'success'|'warn'|'error' }} [durationOrOpts]
 */
export function showToast(msg, durationOrOpts = 2600) {
  if (!toastEl) return;
  let duration = 2600;
  let type = 'info';
  if (typeof durationOrOpts === 'number') {
    duration = durationOrOpts;
  } else if (durationOrOpts && typeof durationOrOpts === 'object') {
    duration = durationOrOpts.duration ?? 2600;
    type = durationOrOpts.type ?? 'info';
  }

  toastEl.textContent = msg;
  toastEl.dataset.type = type;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, duration);
}
