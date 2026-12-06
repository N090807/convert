/**
 * Non-blocking event-loop yield helpers (100% Browser & Node safe).
 * Uses MessageChannel in browser contexts to avoid 4ms nested setTimeout clamping.
 */

let sharedChannel = null;
const pendingCallbacks = [];

function ensureMessageChannel() {
  if (sharedChannel) return sharedChannel;
  if (typeof MessageChannel === 'undefined' || typeof window === 'undefined') return null;
  try {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      const cb = pendingCallbacks.shift();
      if (cb) cb();
    };
    sharedChannel = ch;
    return ch;
  } catch (_) {
    return null;
  }
}

/**
 * Yield control back to the browser event loop so painting and user input stay smooth.
 */
export function yieldToMain() {
  const ch = ensureMessageChannel();
  if (ch) {
    return new Promise((resolve) => {
      pendingCallbacks.push(resolve);
      ch.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Wait one animation frame (when running in a browser window) so newly shown progress UI paints immediately.
 */
export function waitNextPaint() {
  if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && !document.hidden) {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  return yieldToMain();
}

/**
 * Create a lightweight time-budget yielder for long main-thread loops.
 * @param {number} budgetMs Max continuous execution time before yielding (default 10ms for 60fps safety).
 */
export function createFrameBudgetYielder(budgetMs = 10) {
  const safeBudget = Math.max(4, Number(budgetMs) || 10);
  const nowFn = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let sliceStart = nowFn();

  return async function maybeYield() {
    const now = nowFn();
    if (now - sliceStart >= safeBudget) {
      await yieldToMain();
      sliceStart = nowFn();
      return true;
    }
    return false;
  };
}
