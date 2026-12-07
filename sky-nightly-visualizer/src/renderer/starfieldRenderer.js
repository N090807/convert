/**
 * Multi-Effect Ambient Background Renderer (60fps, zero-GC pools):
 * Supports 7 dynamic full-web visual effects (stars, aurora, sakura, meteor, rain, snow, orbs, none),
 * audio-reactive brightness/pulse, custom wallpaper cover-fit for video export, and Chroma Key bypass.
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { canvasManager } from './canvasManager.js';

export class StarfieldRenderer {
  constructor(canvas, count = 150) {
    this.canvas = canvas;
    this.lastPerfSec = 0;
    this.theme = SKY_THEMES.night;

    this.effect = 'stars';
    this.density = 1.0; // 0.2 .. 2.0
    this.speed = 1.0;   // 0.2 .. 2.5
    this.audioReactive = true;
    this.audioLevel = 0;
    this.accentRgb = '125, 211, 252';

    this.wallpaperImg = null;
    this.prevWallpaperImg = null;
    this.prevWallpaperPosX = 50;
    this.prevWallpaperPosY = 50;
    this.wallpaperFadeStartPerf = 0;
    this.wallpaperDim = 0;
    this.wallpaperBlur = 0;
    this.wallpaperPosX = 50;
    this.wallpaperPosY = 50;

    this.stars = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.45 + 0.4,
      phase: Math.random() * Math.PI * 2,
      speed: 0.4 + Math.random() * 1.15,
      firefly: Math.random() < 0.2,
      vx: (Math.random() - 0.5) * 0.01,
      vy: -0.005 - Math.random() * 0.009
    }));

    this.petals = Array.from({ length: 72 }, () => ({
      x: Math.random(),
      y: Math.random(),
      size: 4 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 2.2,
      vx: 0.018 + Math.random() * 0.025,
      vy: 0.028 + Math.random() * 0.036,
      swayPhase: Math.random() * Math.PI * 2,
      hueShift: Math.random()
    }));

    this.meteors = Array.from({ length: 8 }, (_, idx) => ({
      x: Math.random(),
      y: Math.random() * 0.45,
      len: 0.09 + Math.random() * 0.12,
      speed: 0.42 + Math.random() * 0.36,
      life: -idx * 0.7 - Math.random() * 1.5,
      maxLife: 0.9 + Math.random() * 0.7
    }));

    this.rainDrops = Array.from({ length: 110 }, () => ({
      x: Math.random(),
      y: Math.random(),
      len: 14 + Math.random() * 24,
      speed: 0.55 + Math.random() * 0.55,
      alpha: 0.15 + Math.random() * 0.32
    }));

    this.snowFlakes = Array.from({ length: 100 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1.2 + Math.random() * 2.8,
      speed: 0.025 + Math.random() * 0.055,
      sway: 0.012 + Math.random() * 0.024,
      phase: Math.random() * Math.PI * 2
    }));

    this.orbs = Array.from({ length: 18 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.06 + Math.random() * 0.12,
      vx: (Math.random() - 0.5) * 0.022,
      vy: (Math.random() - 0.5) * 0.018,
      phase: i * 0.7 + Math.random() * Math.PI,
      tint: i % 3
    }));

    if (canvas) {
      // Cap ambient background DPR at 1x CSS pixels to minimize full-screen fillrate
      canvasManager.register(canvas, { maxDpr: 1 });
    }
    this._clearedEmpty = false;
    this._orbSprites = new Map();
  }

  _getOrbSprite(rgb) {
    if (typeof document === 'undefined') return null;
    const cached = this._orbSprites.get(rgb);
    if (cached) return cached;
    if (this._orbSprites.size >= 12) {
      this._orbSprites.clear();
    }
    const size = 96;
    const half = size * 0.5;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (!octx) return null;
    const grad = octx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, `rgba(${rgb}, 0.55)`);
    grad.addColorStop(0.55, `rgba(${rgb}, 0.18)`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
    this._orbSprites.set(rgb, off);
    return off;
  }

  _syncCanvasVisibility() {
    if (!this.canvas) return;
    const hideCanvas = !this.theme.showStars || this.effect === 'none';
    if (hideCanvas) {
      if (!this._clearedEmpty) {
        const ctx = this.canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this._clearedEmpty = true;
      }
      this.canvas.classList.add('hidden');
    } else {
      this._clearedEmpty = false;
      this.canvas.classList.remove('hidden');
    }
  }

  setTheme(themeId) {
    this.theme = SKY_THEMES[themeId] || SKY_THEMES.night;
    this._syncCanvasVisibility();
  }

  setEffect(effectId) {
    const next = effectId || 'none';
    if (this.effect === next) {
      this._syncCanvasVisibility();
      return;
    }
    this.effect = next;
    this._syncCanvasVisibility();
  }

  setConfig({ effect, density, speed, audioReactive, accentRgb } = {}) {
    if (effect !== undefined) this.effect = effect;
    if (density !== undefined) this.density = Math.max(0.2, Math.min(2.0, Number(density) / 100));
    if (speed !== undefined) this.speed = Math.max(0.2, Math.min(2.5, Number(speed) / 100));
    if (audioReactive !== undefined) this.audioReactive = Boolean(audioReactive);
    if (accentRgb !== undefined) this.accentRgb = accentRgb;
    this._syncCanvasVisibility();
  }

  setAudioLevel(level0to1) {
    const clamped = Math.max(0, Math.min(1, Number(level0to1) || 0));
    this.audioLevel = this.audioLevel * 0.76 + clamped * 0.24;
  }

  setWallpaperImage(imgEl, dimPct = 0, blurPx = 0, posX = 50, posY = 50) {
    const nextImg = imgEl || null;
    if (nextImg && this.wallpaperImg && nextImg !== this.wallpaperImg) {
      this.prevWallpaperImg = this.wallpaperImg;
      this.prevWallpaperPosX = this.wallpaperPosX;
      this.prevWallpaperPosY = this.wallpaperPosY;
      this.wallpaperFadeStartPerf = typeof performance !== 'undefined' ? performance.now() : 0;
    } else if (!nextImg) {
      this.prevWallpaperImg = null;
      this.wallpaperFadeStartPerf = 0;
    }
    this.wallpaperImg = nextImg;
    this.wallpaperDim = Math.max(0, Math.min(0.85, (Number(dimPct) || 0) / 100));
    this.wallpaperBlur = Math.max(0, Math.min(24, Number(blurPx) || 0));
    if (posX !== undefined && posX !== null) {
      this.wallpaperPosX = Math.max(0, Math.min(100, Number(posX)));
    }
    if (posY !== undefined && posY !== null) {
      this.wallpaperPosY = Math.max(0, Math.min(100, Number(posY)));
    }
  }

  _drawSingleCoverImage(ctx, img, width, height, posX, posY, alpha = 1) {
    if (!img || alpha <= 0) return;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(width / iw, height / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (width - dw) * (posX / 100);
    const dy = (height - dh) * (posY / 100);
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    if (this.wallpaperBlur > 0) ctx.filter = `blur(${this.wallpaperBlur}px)`;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  drawWallpaperToContext(ctx, width, height) {
    if (!this.wallpaperImg || !this.theme.showStars) return;
    let fadeT = 1;
    if (this.prevWallpaperImg && this.wallpaperFadeStartPerf > 0 && typeof performance !== 'undefined') {
      const raw = (performance.now() - this.wallpaperFadeStartPerf) / 1500;
      if (raw >= 1) {
        this.prevWallpaperImg = null;
        this.wallpaperFadeStartPerf = 0;
        fadeT = 1;
      } else {
        const clamped = Math.max(0, raw);
        fadeT = clamped * clamped * (3 - 2 * clamped);
      }
    }

    if (this.prevWallpaperImg && fadeT < 1) {
      this._drawSingleCoverImage(ctx, this.prevWallpaperImg, width, height, this.prevWallpaperPosX, this.prevWallpaperPosY, 1);
      this._drawSingleCoverImage(ctx, this.wallpaperImg, width, height, this.wallpaperPosX, this.wallpaperPosY, fadeT);
    } else {
      this._drawSingleCoverImage(ctx, this.wallpaperImg, width, height, this.wallpaperPosX, this.wallpaperPosY, 1);
    }

    if (this.wallpaperDim > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(4, 8, 20, ${this.wallpaperDim})`;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  drawStars(ctx, width, height, tSec, dt, countScale = 1) {
    const fireflyRgb = this.theme.fireflyRgb || '253, 224, 71';
    const starRgb = this.theme.starRgb || '186, 230, 253';
    const beatBoost = this.audioReactive ? this.audioLevel * 0.45 : 0;
    const activeCount = Math.min(this.stars.length, Math.max(12, Math.round(75 * this.density * countScale)));

    for (let i = 0; i < activeCount; i++) {
      const s = this.stars[i];
      if (dt > 0 && s.firefly) {
        s.x = (s.x + s.vx * dt * this.speed + 1) % 1;
        s.y = (s.y + s.vy * dt * this.speed + 1) % 1;
      }
      const alpha = Math.min(1, 0.2 + 0.58 * (0.5 + 0.5 * Math.sin(tSec * s.speed * this.speed + s.phase)) + beatBoost);
      const rad = (s.firefly ? s.r * 1.65 : s.r) * (1 + beatBoost * 0.4);
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, rad, 0, Math.PI * 2);
      ctx.fillStyle = s.firefly
        ? `rgba(${fireflyRgb}, ${alpha * 0.78})`
        : `rgba(${starRgb}, ${alpha * 0.62})`;
      ctx.fill();
    }
  }

  drawAurora(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.7);
    const beatBoost = this.audioReactive ? this.audioLevel * 0.14 : 0;
    const ribbons = [
      { yBase: 0.22, amp: 0.055, freq: 1.8, phase: 0, rgb: '52, 211, 153', alpha: 0.11 },
      { yBase: 0.31, amp: 0.065, freq: 1.35, phase: 2.1, rgb: this.accentRgb || '56, 189, 248', alpha: 0.1 }
    ];

    const step = Math.max(32, width / 20);
    for (let r = 0; r < ribbons.length; r++) {
      const rb = ribbons[r];
      const baseH = height * (0.15 + 0.05 * this.density);
      const a = Math.min(0.24, (rb.alpha + beatBoost) * Math.min(1.2, 0.7 + this.density * 0.35));

      ctx.beginPath();
      for (let x = 0; x <= width + step; x += step) {
        const nx = x / width;
        const wave = Math.sin(nx * Math.PI * rb.freq + tSec * 0.45 * this.speed + rb.phase) * height * rb.amp;
        const y = height * rb.yBase + wave;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let x = width + step; x >= -step; x -= step) {
        const nx = x / width;
        const wave = Math.sin(nx * Math.PI * rb.freq + tSec * 0.45 * this.speed + rb.phase) * height * rb.amp;
        ctx.lineTo(x, height * rb.yBase + wave + baseH);
      }
      ctx.closePath();
      ctx.fillStyle = `rgba(${rb.rgb}, ${a.toFixed(3)})`;
      ctx.fill();
    }
  }

  drawSakura(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.45);
    const activeCount = Math.min(this.petals.length, Math.max(8, Math.round(36 * this.density)));
    const beatBoost = this.audioReactive ? this.audioLevel * 0.3 : 0;

    for (let i = 0; i < activeCount; i++) {
      const p = this.petals[i];
      if (dt > 0) {
        p.x = (p.x + (p.vx + Math.sin(tSec * 1.2 + p.swayPhase) * 0.012) * dt * this.speed + 1) % 1;
        p.y = (p.y + p.vy * dt * this.speed + 1) % 1;
        p.rot += p.rotSpeed * dt * this.speed;
      }
      const px = p.x * width;
      const py = p.y * height;
      const sz = p.size * (1 + beatBoost * 0.25);

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, sz, sz * 0.52, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.hueShift > 0.4
        ? `rgba(249, 168, 212, ${0.46 + beatBoost * 0.35})`
        : `rgba(252, 231, 243, ${0.42 + beatBoost * 0.35})`;
      ctx.fill();
      ctx.restore();
    }
  }

  drawMeteors(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.9);
    const activeCount = Math.min(this.meteors.length, Math.max(2, Math.round(4 * this.density)));
    const starRgb = this.theme.starRgb || '186, 230, 253';

    for (let i = 0; i < activeCount; i++) {
      const m = this.meteors[i];
      if (dt > 0) {
        m.life += dt * this.speed;
        if (m.life > m.maxLife) {
          m.x = 0.15 + Math.random() * 0.95;
          m.y = -0.05 + Math.random() * 0.38;
          m.life = -Math.random() * (2.6 / Math.max(0.4, this.density));
          m.maxLife = 0.8 + Math.random() * 0.6;
        }
      }
      if (m.life <= 0) continue;
      const prog = m.life / m.maxLife;
      const alpha = Math.sin(prog * Math.PI) * 0.88;
      const travel = m.life * m.speed;
      const headX = (m.x - travel * 0.72) * width;
      const headY = (m.y + travel * 0.52) * height;
      const tailX = headX + m.len * width * 0.72;
      const tailY = headY - m.len * height * 0.52;

      const midX = headX + (tailX - headX) * 0.34;
      const midY = headY + (tailY - headY) * 0.34;

      ctx.lineCap = 'round';
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = `rgba(${starRgb}, ${(alpha * 0.32).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      ctx.lineWidth = 2.1;
      ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.88).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.lineTo(midX, midY);
      ctx.stroke();
    }
  }

  drawRain(ctx, width, height, tSec, dt) {
    const activeCount = Math.min(this.rainDrops.length, Math.max(16, Math.round(58 * this.density)));
    const rgb = this.accentRgb || this.theme.starRgb || '125, 211, 252';
    const beatBoost = this.audioReactive ? this.audioLevel * 0.25 : 0;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.25;
    for (let i = 0; i < activeCount; i++) {
      const r = this.rainDrops[i];
      if (dt > 0) {
        r.y = (r.y + r.speed * dt * this.speed) % 1;
        r.x = (r.x - r.speed * 0.12 * dt * this.speed + 1) % 1;
      }
      const x = r.x * width;
      const y = r.y * height;
      ctx.strokeStyle = `rgba(${rgb}, ${Math.min(0.75, r.alpha + beatBoost)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + r.len * 0.16, y - r.len);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawSnow(ctx, width, height, tSec, dt) {
    const activeCount = Math.min(this.snowFlakes.length, Math.max(14, Math.round(52 * this.density)));
    const beatBoost = this.audioReactive ? this.audioLevel * 0.25 : 0;

    for (let i = 0; i < activeCount; i++) {
      const f = this.snowFlakes[i];
      if (dt > 0) {
        f.y = (f.y + f.speed * dt * this.speed) % 1;
        f.x = (f.x + Math.sin(tSec * 1.1 + f.phase) * f.sway * dt * this.speed + 1) % 1;
      }
      ctx.beginPath();
      ctx.arc(f.x * width, f.y * height, f.r * (1 + beatBoost * 0.3), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(241, 245, 249, ${0.42 + beatBoost * 0.4})`;
      ctx.fill();
    }
  }

  drawOrbs(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.45);
    const activeCount = Math.min(this.orbs.length, Math.max(4, Math.round(9 * this.density)));
    const palette = [
      this.accentRgb || '125, 211, 252',
      this.theme.fireflyRgb || '253, 224, 71',
      '192, 132, 252'
    ];
    const beatBoost = this.audioReactive ? this.audioLevel : 0;
    const minSide = Math.min(width, height);
    const prevAlpha = ctx.globalAlpha;

    for (let i = 0; i < activeCount; i++) {
      const o = this.orbs[i];
      if (dt > 0) {
        o.x = (o.x + o.vx * dt * this.speed + 1) % 1;
        o.y = (o.y + o.vy * dt * this.speed + 1) % 1;
      }
      const pulse = 1 + 0.14 * Math.sin(tSec * 1.4 + o.phase) + beatBoost * 0.42;
      const rad = o.r * minSide * pulse;
      const cx = o.x * width;
      const cy = o.y * height;
      const rgb = palette[o.tint % palette.length];
      const sprite = this._getOrbSprite(rgb);
      const alpha = Math.min(0.65, 0.36 + beatBoost * 0.28);
      if (sprite) {
        ctx.globalAlpha = prevAlpha * alpha;
        ctx.drawImage(sprite, cx - rad, cy - rad, rad * 2, rad * 2);
      } else {
        ctx.fillStyle = `rgba(${rgb}, ${(alpha * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = prevAlpha;
  }

  drawEffect(ctx, width, height, tSec, dt) {
    if (!this.theme.showStars || this.effect === 'none') return;
    switch (this.effect) {
      case 'aurora':
        this.drawAurora(ctx, width, height, tSec, dt);
        break;
      case 'sakura':
        this.drawSakura(ctx, width, height, tSec, dt);
        break;
      case 'meteor':
        this.drawMeteors(ctx, width, height, tSec, dt);
        break;
      case 'rain':
        this.drawRain(ctx, width, height, tSec, dt);
        break;
      case 'snow':
        this.drawSnow(ctx, width, height, tSec, dt);
        break;
      case 'orbs':
        this.drawOrbs(ctx, width, height, tSec, dt);
        break;
      case 'stars':
      default:
        this.drawStars(ctx, width, height, tSec, dt, 1);
        break;
    }
  }

  advanceAndDraw(ctx, width, height, tSec) {
    const dt = this.lastPerfSec > 0 ? Math.min(0.05, Math.max(0, tSec - this.lastPerfSec)) : 0.016;
    this.lastPerfSec = tSec;
    this.drawEffect(ctx, width, height, tSec, dt);
  }

  drawToContext(ctx, width, height, tSec) {
    this.drawEffect(ctx, width, height, tSec, 0);
  }

  render(perfMs) {
    if (!this.canvas) return;
    if (!this.theme.showStars || this.effect === 'none') {
      this._syncCanvasVisibility();
      this.lastPerfSec = perfMs * 0.001;
      return;
    }
    if (this.canvas.classList.contains('hidden')) {
      this.canvas.classList.remove('hidden');
    }
    const prep = canvasManager.prepareCanvas(this.canvas);
    if (!prep) return;
    const { ctx, width, height } = prep;
    this._clearedEmpty = false;
    ctx.clearRect(0, 0, width, height);
    this.advanceAndDraw(ctx, width, height, perfMs * 0.001);
  }
}
