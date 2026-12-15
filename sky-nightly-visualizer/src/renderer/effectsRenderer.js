/**
 * Starlight Hit/Sustain Particles & Real-Time Audio Spectrum Bar Renderer.
 * Uses a fixed-size pre-allocated particle pool (max 160) for zero-GC 60fps.
 */

import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';

const MAX_PARTICLES = 480;
const bloomSpriteCache = new Map();

/**
 * Cached 64x64 radial bloom sprite for zero-shadowBlur HDR key/arc glow blitting.
 * Node-safe: returns null when document is unavailable.
 */
export function getBloomSprite(rgb = DEFAULT_ACCENT_RGB) {
  if (typeof document === 'undefined') return null;
  const key = rgb || DEFAULT_ACCENT_RGB;
  const cached = bloomSpriteCache.get(key);
  if (cached) return cached;
  if (bloomSpriteCache.size >= 24) {
    bloomSpriteCache.clear();
  }
  const size = 64;
  const half = size * 0.5;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (!octx) return null;
  const grad = octx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(255, 255, 255, 0.72)`);
  grad.addColorStop(0.28, `rgba(${key}, 0.62)`);
  grad.addColorStop(0.65, `rgba(${key}, 0.22)`);
  grad.addColorStop(1, `rgba(${key}, 0)`);
  octx.fillStyle = grad;
  octx.fillRect(0, 0, size, size);
  bloomSpriteCache.set(key, off);
  return off;
}

export class EffectsRenderer {
  constructor() {
    this.pool = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 2,
      rgb: DEFAULT_ACCENT_RGB
    }));
    this.cursor = 0;
    this.lastPerfSec = 0;
  }

  emitParticle(x, y, rgb, count = 1, upwardBias = -32) {
    for (let i = 0; i < count; i++) {
      const p = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 14;
      p.y = y + (Math.random() - 0.5) * 14;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const speed = 18 + Math.random() * 44;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed + upwardBias * 0.25;
      p.life = 0;
      p.maxLife = 0.45 + Math.random() * 0.55;
      p.size = 1.6 + Math.random() * 2.4;
      p.rgb = rgb || DEFAULT_ACCENT_RGB;
    }
  }

  /**
   * Draw active particles and advance simulation (clamped dt <= 0.05s).
   * Note: particles are normalized in screen/stage or per-canvas space.
   */
  updateAndDraw(ctx, perfMs, active = true) {
    const tSec = perfMs * 0.001;
    const dt = this.lastPerfSec > 0 ? Math.min(0.05, Math.max(0, tSec - this.lastPerfSec)) : 0.016;
    this.lastPerfSec = tSec;

    if (!active) return;

    ctx.save();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 14 * dt; // gentle float upward

      const ratio = 1 - p.life / p.maxLife;
      const alpha = ratio * ratio * 0.85;
      const rad = p.size * (0.6 + 0.4 * ratio);

      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = rgba(p.rgb, alpha);
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Draw symmetrical center-outward audio spectrum bars onto any 2D context.
 */
export function drawSpectrumBar(ctx, freqData, x, y, width, height, accentRgb = DEFAULT_ACCENT_RGB, ultra = false) {
  if (!freqData || freqData.length === 0 || width < 20 || height < 4) return;
  const barCount = ultra ? 64 : 28; // mirrored 128 bars in Ultra, 56 bars in normal mode
  const totalSlots = barCount * 2;
  const slotW = width / totalSlots;
  const barW = Math.max(ultra ? 1.5 : 2, slotW * (ultra ? 0.68 : 0.62));
  const cx = x + width / 2;
  const midY = y + height / 2;
  const spanRatio = ultra ? 0.86 : 0.72;

  ctx.save();
  for (let i = 0; i < barCount; i++) {
    const binIdx = Math.min(freqData.length - 1, Math.floor((i / barCount) * (freqData.length * spanRatio)));
    const val = freqData[binIdx] / 255;
    const h = Math.max(2, val * height * (ultra ? 0.96 : 0.92));
    const alpha = (ultra ? 0.34 : 0.28) + val * 0.66;
    ctx.fillStyle = rgba(accentRgb, alpha);

    const dx = i * slotW + (slotW - barW) * 0.5;
    const radius = Math.min(barW / 2, h / 2);

    // Right side
    ctx.beginPath();
    ctx.roundRect(cx + dx, midY - h / 2, barW, h, radius);
    ctx.fill();

    // Left mirrored side
    ctx.beginPath();
    ctx.roundRect(cx - dx - barW, midY - h / 2, barW, h, radius);
    ctx.fill();

    if (ultra && val > 0.14) {
      const capYTop = midY - h * 0.5 - 2.2;
      const capYBot = midY + h * 0.5 + 0.8;
      const capH = Math.min(2.2, Math.max(1.2, barW * 0.65));
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.35 + val * 0.6).toFixed(3)})`;
      ctx.fillRect(cx + dx, capYTop, barW, capH);
      ctx.fillRect(cx - dx - barW, capYTop, barW, capH);
      ctx.fillRect(cx + dx, capYBot, barW, capH);
      ctx.fillRect(cx - dx - barW, capYBot, barW, capH);
    }
  }
  ctx.restore();
}
