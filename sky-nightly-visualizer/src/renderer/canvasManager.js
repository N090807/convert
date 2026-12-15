/**
 * ResizeObserver + IntersectionObserver-backed Canvas Manager with DPR caching.
 * Eliminates getBoundingClientRect() layout thrashing inside the 60fps render loop
 * and skips off-screen canvas redraws on scrollable mobile multi-layer grids.
 */

export function detectMobileViewport() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
  } catch (_) {}
  return window.innerWidth <= 860;
}

function computeCappedDpr(mobileLite = false, ultraDpr = false) {
  if (typeof window === 'undefined') return 1;
  const raw = window.devicePixelRatio || 1;
  if (ultraDpr) return Math.min(raw, 4);
  if (mobileLite) return 1;
  return Math.min(raw, detectMobileViewport() ? 1.25 : 2);
}

class CanvasManager {
  constructor() {
    this.entries = new Map(); // HTMLCanvasElement -> { width, height, ctx, maxDpr, dirty, inView, lastDpr }
    this.mobileViewport = detectMobileViewport();
    this.mobileLite = false;
    this.ultraDpr = false;
    this.dpr = computeCappedDpr(false, false);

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

    this.intersectionObserver = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((list) => {
          for (const item of list) {
            const entry = this.entries.get(item.target);
            if (!entry) continue;
            entry.inView = Boolean(item.isIntersecting);
          }
        }, { rootMargin: this.mobileViewport ? '24px 0px' : '100px 0px' })
      : null;

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        this.mobileViewport = detectMobileViewport();
        const nextDpr = computeCappedDpr(this.mobileLite, this.ultraDpr);
        if (nextDpr !== this.dpr) {
          this.dpr = nextDpr;
          for (const entry of this.entries.values()) {
            entry.dirty = true;
          }
        }
      }, { passive: true });
    }
  }

  setMobileLiteMode(enabled) {
    const next = Boolean(enabled);
    if (this.mobileLite === next) return;
    this.mobileLite = next;
    const nextDpr = computeCappedDpr(this.mobileLite, this.ultraDpr);
    if (nextDpr !== this.dpr) {
      this.dpr = nextDpr;
      for (const entry of this.entries.values()) {
        entry.dirty = true;
      }
    }
  }

  setUltraDprMode(enabled) {
    const next = Boolean(enabled);
    if (this.ultraDpr === next) return;
    this.ultraDpr = next;
    this.dpr = computeCappedDpr(this.mobileLite, this.ultraDpr);
    for (const entry of this.entries.values()) {
      entry.dirty = true;
    }
  }

  isMobileViewport() {
    return this.mobileViewport;
  }

  isVisible(canvas) {
    if (!canvas) return false;
    const entry = this.entries.get(canvas);
    return entry ? entry.inView !== false : true;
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
      dirty: true,
      inView: true
    };
    this.entries.set(canvas, entry);
    if (this.observer) this.observer.observe(canvas);
    if (this.intersectionObserver) this.intersectionObserver.observe(canvas);
    return entry;
  }

  unregister(canvas) {
    if (!canvas) return;
    if (this.observer) this.observer.unobserve(canvas);
    if (this.intersectionObserver) this.intersectionObserver.unobserve(canvas);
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

    const effectiveMaxDpr = this.ultraDpr ? Math.max(entry.maxDpr || 2, 4) : (entry.maxDpr || 2);
    const dpr = Math.min(this.dpr, effectiveMaxDpr);
    let resized = false;
    if (entry.dirty || entry.lastDpr !== dpr) {
      const targetW = Math.round(entry.width * dpr);
      const targetH = Math.round(entry.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      entry.dirty = false;
      entry.lastDpr = dpr;
      resized = true;
    }

    entry.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    entry.ctx.imageSmoothingEnabled = true;
    entry.ctx.imageSmoothingQuality = 'high';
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
