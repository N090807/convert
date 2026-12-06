/**
 * Global Client-Side Error Boundary & Local Diagnostic Ring Buffer.
 * Captures uncaught runtime errors and unhandled promise rejections cleanly
 * without sending any user data to external servers.
 */

const MAX_DIAGNOSTIC_ENTRIES = 20;
const TOAST_COOLDOWN_MS = 4000;
const IGNORED_ERROR_RE = /ResizeObserver loop|AbortError|The user aborted a request|NotAllowedError/i;

let initialized = false;
let lastToastAt = 0;

function normalizeErrorRecord(context, err) {
  const message = typeof err === 'string'
    ? err
    : (err?.message || err?.reason?.message || String(err || 'Unknown runtime error'));
  const stack = typeof err === 'object' && err?.stack ? String(err.stack).slice(0, 600) : '';
  return {
    time: new Date().toISOString(),
    context: String(context || 'runtime'),
    message: String(message).slice(0, 260),
    stack
  };
}

function pushDiagnostic(record) {
  if (typeof window === 'undefined') return;
  try {
    if (!Array.isArray(window.__SKY_DIAGNOSTICS__)) {
      window.__SKY_DIAGNOSTICS__ = [];
    }
    window.__SKY_DIAGNOSTICS__.push(record);
    if (window.__SKY_DIAGNOSTICS__.length > MAX_DIAGNOSTIC_ENTRIES) {
      window.__SKY_DIAGNOSTICS__.splice(0, window.__SKY_DIAGNOSTICS__.length - MAX_DIAGNOSTIC_ENTRIES);
    }
  } catch (_) {}
}

export function reportRuntimeError(context, err) {
  const rec = normalizeErrorRecord(context, err);
  pushDiagnostic(rec);
  if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
    console.warn(`[SkyVisualizer:${rec.context}]`, err);
  }
  return rec;
}

export function initGlobalErrorBoundary({ onErrorToast = null } = {}) {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const notifyUser = (rec) => {
    if (typeof onErrorToast !== 'function') return;
    if (IGNORED_ERROR_RE.test(rec.message)) return;
    const now = Date.now();
    if (now - lastToastAt < TOAST_COOLDOWN_MS) return;
    lastToastAt = now;
    try {
      onErrorToast(`Đã xảy ra lỗi không mong muốn (${rec.context}). Hãy thử tải lại hoặc mở lại tệp.`);
    } catch (_) {}
  };

  window.addEventListener('error', (event) => {
    const err = event?.error || event?.message || 'Script error';
    const rec = reportRuntimeError('window.error', err);
    notifyUser(rec);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason || 'Unhandled promise rejection';
    const rec = reportRuntimeError('unhandledrejection', reason);
    if (IGNORED_ERROR_RE.test(rec.message)) {
      event?.preventDefault?.();
      return;
    }
    notifyUser(rec);
  });
}
