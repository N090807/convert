/**
 * Zero-GC 60fps Waterfall Effects Engine:
 * - Fixed-slot particle & shockwave ring pool (zero per-frame array allocations)
 * - Frame-rate-independent exponential scroll damper (`dampScroll`) so columns/cards glide smoothly
 * - Living breathing strike bar renderer with intensity boost on chord impact
 *
 * 100% Node-testable (no DOM required).
 */

import { rgba } from '../config/palette.js';

const PARTICLE_CAP = 56;
const WAVE_CAP = 12;

/**
 * Frame-rate-independent exponential smoothing toward target scroll position.
 */
export function dampScroll(current, target, dtMs, lambda = 0.022) {
  if (!Number.isFinite(current)) return target;
  if (!Number.isFinite(target)) return current;
  const diff = target - current;
  if (Math.abs(diff) < 0.35) return target;
  const dt = Math.max(4, Math.min(64, Number(dtMs) || 16.67));
  const factor = 1 - Math.exp(-lambda * dt);
  return current + diff * factor;
}

export class WaterfallFxPool {
  constructor() {
    this.particles = Array.from({ length: PARTICLE_CAP }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 380,
      size: 2.2,
      r: 125,
      g: 211,
      b: 252
    }));
    this.waves = Array.from({ length: WAVE_CAP }, () => ({
      active: false,
      x: 0,
      y: 0,
      life: 0,
      maxLife: 320,
      maxRadius: 24,
      r: 125,
      g: 211,
      b: 252
    }));
    this.pCursor = 0;
    this.wCursor = 0;
    this.lastPerf = 0;
    this.activeCount = 0;
  }

  reset() {
    for (let i = 0; i < PARTICLE_CAP; i++) this.particles[i].active = false;
    for (let i = 0; i < WAVE_CAP; i++) this.waves[i].active = false;
    this.activeCount = 0;
    this.lastPerf = 0;
  }

  /**
   * Emit crisp luminous sparks + shockwave ring when a note crosses the fixed strike bar.
   */
  spawnStrike(x, y, rgb = [125, 211, 252], count = 4, maxRadius = 22) {
    const r = rgb[0] ?? 125;
    const g = rgb[1] ?? 211;
    const b = rgb[2] ?? 252;

    const w = this.waves[this.wCursor];
    this.wCursor = (this.wCursor + 1) % WAVE_CAP;
    w.active = true;
    w.x = x;
    w.y = y;
    w.life = 0;
    w.maxLife = 300;
    w.maxRadius = maxRadius;
    w.r = r;
    w.g = g;
    w.b = b;

    const n = Math.max(1, Math.min(8, count));
    for (let i = 0; i < n; i++) {
      const p = this.particles[this.pCursor];
      this.pCursor = (this.pCursor + 1) % PARTICLE_CAP;
      const spread = ((i / Math.max(1, n - 1)) - 0.5) * 1.45;
      const speed = 0.095 + ((this.pCursor * 19) % 10) * 0.011;
      p.active = true;
      p.x = x;
      p.y = y + spread * 4;
      p.vx = -speed * (0.9 + Math.abs(spread) * 0.35);
      p.vy = spread * 0.09;
      p.life = 0;
      p.maxLife = 290 + ((this.pCursor * 37) % 160);
      p.size = 1.6 + ((this.pCursor * 13) % 4) * 0.45;
      p.r = r;
      p.g = g;
      p.b = b;
    }
  }

  step(perfNow) {
    const dt = this.lastPerf > 0 ? Math.max(4, Math.min(50, perfNow - this.lastPerf)) : 16.67;
    this.lastPerf = perfNow;

    let alive = 0;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      const drag = Math.pow(0.95, dt / 16.67);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= drag;
      p.vy *= drag;
      alive++;
    }

    for (let i = 0; i < WAVE_CAP; i++) {
      const w = this.waves[i];
      if (!w.active) continue;
      w.life += dt;
      if (w.life >= w.maxLife) {
        w.active = false;
        continue;
      }
      alive++;
    }

    this.activeCount = alive;
    return dt;
  }

  render(ctx) {
    if (this.activeCount === 0 || !ctx) return;

    ctx.save();
    for (let i = 0; i < WAVE_CAP; i++) {
      const w = this.waves[i];
      if (!w.active) continue;
      const t = w.life / w.maxLife;
      const eased = 1 - Math.pow(1 - t, 2.4);
      const rad = 4 + eased * w.maxRadius;
      const alpha = (1 - t) * 0.52;
      ctx.beginPath();
      ctx.arc(w.x, w.y, rad, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${w.r}, ${w.g}, ${w.b}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, 2 * (1 - t));
      ctx.stroke();
    }

    for (let i = 0; i < PARTICLE_CAP; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      const t = p.life / p.maxLife;
      const alpha = (1 - t) * (1 - t) * 0.92;
      const r = p.size * (1 - t * 0.45);
      // Soft comet tail
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 24, p.y - p.vy * 24);
      ctx.strokeStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${(alpha * 0.45).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, r * 0.9);
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(248, 250, 252, ${alpha.toFixed(3)})`;
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Draw an alive, subtly pulsing fixed waterfall playhead laser beam.
 */
export function drawLivingStrikeBar(ctx, anchorX, topY, bottomY, rgb, perfNow, isPlaying = false, strikeIntensity = 0) {
  const h = Math.max(4, bottomY - topY);
  const pulse = isPlaying ? (0.82 + 0.18 * Math.sin(perfNow * 0.008)) : 0.72;
  const boost = Math.min(1, strikeIntensity * 0.35);

  ctx.save();
  // Soft ambient halo ribbon
  const haloW = isPlaying ? (14 + boost * 10) : 8;
  const halo = ctx.createLinearGradient(anchorX - haloW, 0, anchorX + haloW, 0);
  halo.addColorStop(0, rgba(rgb, 0));
  halo.addColorStop(0.5, rgba(rgb, (isPlaying ? 0.16 : 0.08) + boost * 0.18));
  halo.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(anchorX - haloW, topY, haloW * 2, h);

  // Core beam with traveling shimmer wave
  const beamGrad = ctx.createLinearGradient(0, topY, 0, bottomY);
  const wavePos = ((perfNow * 0.00055) % 1);
  beamGrad.addColorStop(0, rgba(rgb, 0.45 * pulse));
  beamGrad.addColorStop(Math.max(0.05, Math.min(0.95, wavePos)), `rgba(248, 250, 252, ${(0.88 + boost * 0.12).toFixed(3)})`);
  beamGrad.addColorStop(1, rgba(rgb, 0.45 * pulse));
  ctx.fillStyle = beamGrad;
  ctx.fillRect(anchorX - 1, topY, 2 + boost * 0.8, h);
  ctx.restore();
}
