/**
 * ResizeObserver-backed Canvas Manager with DPR caching.
 * Eliminates getBoundingClientRect() layout thrashing inside the 60fps render loop.
 */

class CanvasManager {
  constructor() {
    this.entries = new Map(); // HTMLCanvasElement -> { width, height, ctx, dirty }
    this.dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((list) => {
          for (const item of list) {
            const canvas = item.target;
            const entry = this.entries.get(canvas);
            if (!entry) continue;
            const cr = item.contentRect;
            if (cr.width !== entry.width || cr.height !== entry.height) {
              entry.width = cr.width;
              entry.height = cr.height;
              entry.dirty = true;
            }
          }
        })
      : null;

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
        if (nextDpr !== this.dpr) {
          this.dpr = nextDpr;
          for (const entry of this.entries.values()) {
            entry.dirty = true;
          }
        }
      }, { passive: true });
    }
  }

  register(canvas, opts = {}) {
    if (!canvas) return null;
    const maxDpr = Number.isFinite(opts.maxDpr) && opts.maxDpr > 0 ? opts.maxDpr : 2;
    if (this.entries.has(canvas)) {
      const existing = this.entries.get(canvas);
      if (opts.maxDpr !== undefined && existing.maxDpr !== maxDpr) {
        existing.maxDpr = maxDpr;
        existing.dirty = true;
      }
      return existing;
    }
    const entry = {
      width: canvas.clientWidth || 0,
      height: canvas.clientHeight || 0,
      ctx: canvas.getContext('2d'),
      maxDpr,
      dirty: true
    };
    this.entries.set(canvas, entry);
    if (this.observer) this.observer.observe(canvas);
    return entry;
  }

  unregister(canvas) {
    if (!canvas) return;
    if (this.observer) this.observer.unobserve(canvas);
    this.entries.delete(canvas);
  }

  hasAnyDirty() {
    for (const entry of this.entries.values()) {
      if (entry.dirty) return true;
    }
    return false;
  }

  /**
   * Prepare canvas backing store and transform in O(1) without forcing reflow.
   * @param {HTMLCanvasElement} canvas
   * @returns {{ ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number } | null}
   */
  prepareCanvas(canvas) {
    const entry = this.entries.get(canvas) || this.register(canvas);
    if (!entry) return null;

    // Seed once only if previously hidden (0x0) and just became visible before observer microtask
    if (entry.width < 4 || entry.height < 4) {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw >= 4 && ch >= 4) {
        entry.width = cw;
        entry.height = ch;
        entry.dirty = true;
      } else {
        return null;
      }
    }

    const dpr = Math.min(this.dpr, entry.maxDpr || 2);
    let resized = false;
    if (entry.dirty) {
      const targetW = Math.round(entry.width * dpr);
      const targetH = Math.round(entry.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      entry.dirty = false;
      resized = true;
    }

    entry.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {
      ctx: entry.ctx,
      width: entry.width,
      height: entry.height,
      dpr,
      resized
    };
  }
}

export const canvasManager = new CanvasManager();
