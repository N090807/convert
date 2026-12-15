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
  const key = Array.isArray(rgb)
    ? `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`
    : (rgb || DEFAULT_ACCENT_RGB);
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
 * Draw symmetrical center-outward audio spectrum bars with soft water-mirror reflection below.
 */
export function drawSpectrumBar(ctx, freqData, x, y, width, height, accentRgb = DEFAULT_ACCENT_RGB, ultra = false) {
  if (!freqData || freqData.length === 0 || width < 20 || height < 4) return;
  const barCount = ultra ? 64 : 32; // mirrored 128 bars in Ultra, 64 bars in normal mode
  const totalSlots = barCount * 2;
  const slotW = width / totalSlots;
  const barW = Math.max(ultra ? 1.5 : 2, slotW * (ultra ? 0.68 : 0.62));
  const cx = x + width / 2;
  const baselineY = y + height * 0.66;
  const maxUpperH = Math.max(2, height * 0.62);
  const maxLowerH = Math.max(1.5, height * 0.30);
  const spanRatio = ultra ? 0.86 : 0.74;
  const hasRoundRect = typeof ctx.roundRect === 'function';

  const fillBar = (bx, by, bw, bh, br) => {
    ctx.beginPath();
    if (hasRoundRect) {
      ctx.roundRect(bx, by, bw, bh, br);
    } else {
      ctx.rect(bx, by, bw, bh);
    }
    ctx.fill();
  };

  ctx.save();
  // Subtle mirror horizon hairline
  ctx.fillStyle = rgba(accentRgb, 0.18);
  ctx.fillRect(x + width * 0.08, baselineY + 0.5, width * 0.84, 1);

  for (let i = 0; i < barCount; i++) {
    const binIdx = Math.min(freqData.length - 1, Math.floor((i / barCount) * (freqData.length * spanRatio)));
    const val = freqData[binIdx] / 255;
    const upperH = Math.max(1.8, val * maxUpperH * (ultra ? 1.0 : 0.94));
    const reflH = Math.max(1.2, val * maxLowerH);
    const alpha = (ultra ? 0.40 : 0.34) + val * 0.60;
    const reflAlpha = 0.10 + val * 0.20;

    const dx = i * slotW + (slotW - barW) * 0.5;
    const rx = cx + dx;
    const lx = cx - dx - barW;
    const radius = Math.min(barW / 2, upperH / 2);

    // Upper luminous bars (mirrored right & left)
    ctx.fillStyle = rgba(accentRgb, alpha);
    fillBar(rx, baselineY - upperH, barW, upperH, radius);
    fillBar(lx, baselineY - upperH, barW, upperH, radius);

    // Soft water-reflection bars below baseline
    ctx.fillStyle = rgba(accentRgb, reflAlpha);
    const reflRad = Math.min(barW / 2, reflH / 2);
    fillBar(rx, baselineY + 1.5, barW, reflH, reflRad);
    fillBar(lx, baselineY + 1.5, barW, reflH, reflRad);

    // Bright crown peak caps
    if (val > 0.08) {
      const capH = Math.min(2.4, Math.max(1.2, barW * 0.72));
      const capY = baselineY - upperH - capH - 0.8;
      ctx.fillStyle = rgba('255, 255, 255', (ultra ? 0.38 : 0.32) + val * 0.62);
      ctx.fillRect(rx, capY, barW, capH);
      ctx.fillRect(lx, capY, barW, capH);
    }
  }
  ctx.restore();
}
