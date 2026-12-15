/**
 * Multi-Effect Ambient Background Renderer (60fps, zero-GC pools):
 * Supports 7 dynamic full-web visual effects (stars, aurora, sakura, meteor, rain, snow, orbs, none),
 * audio-reactive brightness/pulse, custom wallpaper cover-fit for video export, and Chroma Key bypass.
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { canvasManager } from './canvasManager.js';

export class StarfieldRenderer {
  constructor(canvas, count = 260) {
    this.canvas = canvas;
    this.lastPerfSec = 0;
    this.theme = SKY_THEMES.night;

    this.effect = 'stars';
    this.density = 1.0; // 0.2 .. 3.0
    this.speed = 1.0;   // 0.2 .. 2.5
    this.audioReactive = true;
    this.audioLevel = 0;
    this.accentRgb = '125, 211, 252';
    this.ultraBg = false;
    this.liteMode = false;
    this._gradedWpCache = null;

    this.wallpaperImg = null;
    this.prevWallpaperImg = null;
    this.prevWallpaperPosX = 50;
    this.prevWallpaperPosY = 50;
    this.wallpaperFadeStartPerf = 0;
    this.wallpaperDim = 0;
    this.wallpaperBlur = 0;
    this.wallpaperPosX = 50;
    this.wallpaperPosY = 50;

    const depthTiers = [0.42, 0.76, 1.15];

    this.stars = Array.from({ length: count }, (_, idx) => {
      const depth = depthTiers[idx % 3];
      return {
        x: Math.random(),
        y: Math.random(),
        r: (Math.random() * 1.45 + 0.42) * (0.68 + depth * 0.36),
        depth,
        phase: Math.random() * Math.PI * 2,
        speed: 0.4 + Math.random() * 1.15,
        firefly: Math.random() < 0.2,
        vx: (Math.random() - 0.5) * 0.01 * depth,
        vy: (-0.005 - Math.random() * 0.009) * depth
      };
    });

    this.petals = Array.from({ length: 140 }, (_, idx) => {
      const depth = depthTiers[idx % 3];
      return {
        x: Math.random(),
        y: Math.random(),
        size: (4.2 + Math.random() * 5.8) * (0.65 + depth * 0.42),
        depth,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 2.2,
        tilt: Math.random() * Math.PI * 2,
        tiltSpeed: 1.4 + Math.random() * 2.1,
        vx: (0.018 + Math.random() * 0.025) * depth,
        vy: (0.026 + Math.random() * 0.034) * depth,
        swayPhase: Math.random() * Math.PI * 2,
        hueShift: Math.random()
      };
    });

    this.meteors = Array.from({ length: 16 }, (_, idx) => ({
      x: Math.random(),
      y: Math.random() * 0.45,
      len: 0.09 + Math.random() * 0.12,
      speed: 0.42 + Math.random() * 0.36,
      life: -idx * 0.7 - Math.random() * 1.5,
      maxLife: 0.9 + Math.random() * 0.7
    }));

    this.rainDrops = Array.from({ length: 200 }, (_, idx) => {
      const depth = depthTiers[idx % 3];
      return {
        x: Math.random(),
        y: Math.random(),
        len: (13 + Math.random() * 22) * (0.62 + depth * 0.42),
        depth,
        speed: (0.52 + Math.random() * 0.52) * depth,
        alpha: (0.14 + Math.random() * 0.28) * (0.6 + depth * 0.42)
      };
    });

    this.snowFlakes = Array.from({ length: 180 }, (_, idx) => {
      const depth = depthTiers[idx % 3];
      return {
        x: Math.random(),
        y: Math.random(),
        r: (1.1 + Math.random() * 2.5) * (0.62 + depth * 0.44),
        depth,
        speed: (0.024 + Math.random() * 0.05) * depth,
        sway: (0.012 + Math.random() * 0.022) * depth,
        phase: Math.random() * Math.PI * 2
      };
    });

    this.orbs = Array.from({ length: 32 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.06 + Math.random() * 0.12,
      vx: (Math.random() - 0.5) * 0.022,
      vy: (Math.random() - 0.5) * 0.018,
      phase: i * 0.7 + Math.random() * Math.PI,
      tint: i % 3
    }));

    this.sunBeams = Array.from({ length: 7 }, (_, i) => ({
      x: 0.08 + (i / 6) * 0.84 + (Math.random() - 0.5) * 0.06,
      widthRatio: 0.075 + Math.random() * 0.075,
      lengthRatio: 0.85 + Math.random() * 0.35,
      phase: i * 1.15 + Math.random() * Math.PI,
      speed: 0.28 + Math.random() * 0.26,
      tint: i % 2
    }));

    this.cloudMists = Array.from({ length: 7 }, (_, i) => {
      const depth = depthTiers[i % 3];
      return {
        x: (i / 7) + Math.random() * 0.14,
        y: 0.14 + (i % 4) * 0.21 + (Math.random() - 0.5) * 0.05,
        wRatio: (0.34 + Math.random() * 0.28) * (0.78 + depth * 0.28),
        hRatio: (0.14 + Math.random() * 0.11) * (0.78 + depth * 0.28),
        vx: (0.008 + Math.random() * 0.012) * depth,
        depth,
        phase: i * 0.9 + Math.random() * Math.PI
      };
    });

    this.sunMotes = Array.from({ length: 48 }, (_, i) => {
      const depth = depthTiers[i % 3];
      return {
        x: Math.random(),
        y: Math.random(),
        r: (1.0 + Math.random() * 1.9) * (0.68 + depth * 0.38),
        depth,
        vx: (0.006 + Math.random() * 0.01) * depth,
        vy: (-0.008 - Math.random() * 0.014) * depth,
        phase: Math.random() * Math.PI * 2
      };
    });

    this._clearedEmpty = false;
    this._orbSprites = new Map();
    this._auroraSprites = new Map();
    this._sunbeamSprites = new Map();
    this._cloudMistSprites = new Map();
    this._syncDprRegistration();
  }

  _syncDprRegistration() {
    if (!this.canvas) return;
    const targetMaxDpr = this.ultraBg ? 4 : (this.liteMode ? 1 : 2);
    canvasManager.register(this.canvas, { maxDpr: targetMaxDpr });
  }

  _getAuroraSprite(rgb) {
    if (typeof document === 'undefined') return null;
    const key = rgb || '52, 211, 153';
    const cached = this._auroraSprites.get(key);
    if (cached) return cached;
    if (this._auroraSprites.size >= 12) this._auroraSprites.clear();
    const off = document.createElement('canvas');
    off.width = 48;
    off.height = 256;
    const octx = off.getContext('2d');
    if (!octx) return null;
    const grad = octx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, `rgba(${key}, 0)`);
    grad.addColorStop(0.24, `rgba(${key}, 0.12)`);
    grad.addColorStop(0.64, `rgba(${key}, 0.56)`);
    grad.addColorStop(0.84, `rgba(${key}, 0.28)`);
    grad.addColorStop(1.0, `rgba(${key}, 0)`);
    octx.fillStyle = grad;
    octx.fillRect(0, 0, 48, 256);
    this._auroraSprites.set(key, off);
    return off;
  }

  _getSunbeamSprite(rgb) {
    if (typeof document === 'undefined') return null;
    const key = rgb || '254, 240, 138';
    const cached = this._sunbeamSprites.get(key);
    if (cached) return cached;
    if (this._sunbeamSprites.size >= 8) this._sunbeamSprites.clear();
    const w = 96;
    const h = 320;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    if (!octx) return null;
    const vGrad = octx.createLinearGradient(0, 0, 0, h);
    vGrad.addColorStop(0.0, `rgba(${key}, 0.36)`);
    vGrad.addColorStop(0.35, `rgba(${key}, 0.24)`);
    vGrad.addColorStop(0.75, `rgba(${key}, 0.08)`);
    vGrad.addColorStop(1.0, `rgba(${key}, 0)`);
    octx.fillStyle = vGrad;
    octx.fillRect(0, 0, w, h);

    // Feathered horizontal soft edges via destination-in mask once on cache build
    octx.globalCompositeOperation = 'destination-in';
    const hGrad = octx.createLinearGradient(0, 0, w, 0);
    hGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
    hGrad.addColorStop(0.28, 'rgba(255, 255, 255, 0.85)');
    hGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1)');
    hGrad.addColorStop(0.72, 'rgba(255, 255, 255, 0.85)');
    hGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    octx.fillStyle = hGrad;
    octx.fillRect(0, 0, w, h);
    octx.globalCompositeOperation = 'source-over';
    this._sunbeamSprites.set(key, off);
    return off;
  }

  _getCloudMistSprite(rgb) {
    if (typeof document === 'undefined') return null;
    const key = rgb || '226, 232, 240';
    const cached = this._cloudMistSprites.get(key);
    if (cached) return cached;
    if (this._cloudMistSprites.size >= 8) this._cloudMistSprites.clear();
    const w = 256;
    const h = 96;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    if (!octx) return null;
    const lobes = [
      { cx: 88, cy: 52, rx: 78, ry: 34, a: 0.24 },
      { cx: 142, cy: 46, rx: 86, ry: 38, a: 0.28 },
      { cx: 184, cy: 56, rx: 64, ry: 28, a: 0.2 }
    ];
    for (let i = 0; i < lobes.length; i++) {
      const lb = lobes[i];
      octx.save();
      octx.translate(lb.cx, lb.cy);
      octx.scale(1, lb.ry / lb.rx);
      const grad = octx.createRadialGradient(0, 0, 0, 0, 0, lb.rx);
      grad.addColorStop(0, `rgba(${key}, ${lb.a})`);
      grad.addColorStop(0.55, `rgba(${key}, ${(lb.a * 0.42).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${key}, 0)`);
      octx.fillStyle = grad;
      octx.beginPath();
      octx.arc(0, 0, lb.rx, 0, Math.PI * 2);
      octx.fill();
      octx.restore();
    }
    this._cloudMistSprites.set(key, off);
    return off;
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
    if (density !== undefined) this.density = Math.max(0.2, Math.min(3.0, Number(density) / 100));
    if (speed !== undefined) this.speed = Math.max(0.2, Math.min(2.5, Number(speed) / 100));
    if (audioReactive !== undefined) this.audioReactive = Boolean(audioReactive);
    if (accentRgb !== undefined) this.accentRgb = accentRgb;
    this._syncCanvasVisibility();
  }

  setUltraQuality(enabled) {
    const next = Boolean(enabled);
    if (this.ultraBg === next) return;
    this.ultraBg = next;
    this._gradedWpCache = null;
    this._syncDprRegistration();
  }

  setLiteMode(enabled) {
    const next = Boolean(enabled);
    if (this.liteMode === next) return;
    this.liteMode = next;
    this._syncDprRegistration();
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
    this._gradedWpCache = null;
  }

  _getGradedWallpaperBitmap(img, targetW, targetH) {
    if (typeof document === 'undefined' || !img) return null;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih || targetW < 8 || targetH < 8) return null;

    const tw = Math.max(16, Math.min(3840, Math.round(targetW)));
    const th = Math.max(16, Math.min(2160, Math.round(targetH)));
    const srcTag = img.currentSrc || img.src || 'wp';
    const key = `${srcTag}|${tw}x${th}|b${this.wallpaperBlur}|u${this.ultraBg ? 1 : 0}`;
    if (this._gradedWpCache && this._gradedWpCache.key === key) {
      return this._gradedWpCache.canvas;
    }

    const off = document.createElement('canvas');
    off.width = tw;
    off.height = th;
    const octx = off.getContext('2d');
    if (!octx) return null;

    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';

    // Progressive 2-step resampling when scaling dramatically (>1.8x or <0.5x) for crisp 4K bicubic fidelity
    let drawSource = img;
    const scaleRatio = Math.max(tw / iw, th / ih);
    if (this.ultraBg && (scaleRatio > 1.8 || scaleRatio < 0.5)) {
      const midW = Math.max(16, Math.min(3840, Math.round((iw + tw) * 0.5)));
      const midH = Math.max(16, Math.min(2160, Math.round((ih + th) * 0.5)));
      const midCanvas = document.createElement('canvas');
      midCanvas.width = midW;
      midCanvas.height = midH;
      const mctx = midCanvas.getContext('2d');
      if (mctx) {
        mctx.imageSmoothingEnabled = true;
        mctx.imageSmoothingQuality = 'high';
        mctx.drawImage(img, 0, 0, midW, midH);
        drawSource = midCanvas;
      }
    }

    const filters = [];
    if (this.wallpaperBlur > 0) filters.push(`blur(${this.wallpaperBlur}px)`);
    if (this.ultraBg) filters.push('contrast(1.06) saturate(1.10) brightness(1.02)');
    if (filters.length > 0 && 'filter' in octx) {
      octx.filter = filters.join(' ');
    }
    octx.drawImage(drawSource, 0, 0, tw, th);
    this._gradedWpCache = { key, canvas: off };
    return off;
  }

  _drawSingleCoverImage(ctx, img, width, height, posX, posY, alpha = 1, tSec = 0) {
    if (!img || alpha <= 0) return;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const baseScale = Math.max(width / iw, height / ih);
    const kbZoom = this.ultraBg ? (1.022 + 0.022 * Math.sin(tSec * 0.11)) : 1;
    const scale = baseScale * kbZoom;
    const dw = iw * scale;
    const dh = ih * scale;
    const driftX = this.ultraBg ? Math.sin(tSec * 0.07) * (dw - width) * 0.35 : 0;
    const driftY = this.ultraBg ? Math.cos(tSec * 0.055) * (dh - height) * 0.35 : 0;
    const dx = Math.min(0, Math.max(width - dw, (width - dw) * (posX / 100) + driftX));
    const dy = Math.min(0, Math.max(height - dh, (height - dh) * (posY / 100) + driftY));

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (alpha < 1) ctx.globalAlpha = alpha;

    const graded = (this.ultraBg || this.wallpaperBlur > 0)
      ? this._getGradedWallpaperBitmap(img, dw, dh)
      : null;
    if (graded) {
      ctx.drawImage(graded, dx, dy, dw, dh);
    } else {
      if (this.wallpaperBlur > 0) ctx.filter = `blur(${this.wallpaperBlur}px)`;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
    ctx.restore();
  }

  drawWallpaperToContext(ctx, width, height, tSec = 0) {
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
      this._drawSingleCoverImage(ctx, this.prevWallpaperImg, width, height, this.prevWallpaperPosX, this.prevWallpaperPosY, 1, tSec);
      this._drawSingleCoverImage(ctx, this.wallpaperImg, width, height, this.wallpaperPosX, this.wallpaperPosY, fadeT, tSec);
    } else {
      this._drawSingleCoverImage(ctx, this.wallpaperImg, width, height, this.wallpaperPosX, this.wallpaperPosY, 1, tSec);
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
    const activeCount = Math.min(this.stars.length, Math.max(12, Math.round(82 * this.density * countScale)));
    const fireflySprite = !this.liteMode ? this._getOrbSprite(fireflyRgb) : null;
    const canDrawImg = Boolean(fireflySprite && typeof ctx.drawImage === 'function');
    const prevAlpha = ctx.globalAlpha;

    for (let i = 0; i < activeCount; i++) {
      const s = this.stars[i];
      if (dt > 0 && s.firefly) {
        s.x = (s.x + s.vx * dt * this.speed + 1) % 1;
        s.y = (s.y + s.vy * dt * this.speed + 1) % 1;
      }
      const depthAlpha = 0.62 + (s.depth || 0.75) * 0.34;
      const alpha = Math.min(1, (0.2 + 0.58 * (0.5 + 0.5 * Math.sin(tSec * s.speed * this.speed + s.phase)) + beatBoost) * depthAlpha);
      const rad = (s.firefly ? s.r * 1.55 : s.r) * (1 + beatBoost * 0.38);
      const sx = s.x * width;
      const sy = s.y * height;

      if (s.firefly && canDrawImg) {
        const haloR = rad * 4.2;
        ctx.globalAlpha = prevAlpha * Math.min(0.62, alpha * 0.56);
        ctx.drawImage(fireflySprite, sx - haloR, sy - haloR, haloR * 2, haloR * 2);
        ctx.globalAlpha = prevAlpha;
      }

      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fillStyle = s.firefly
        ? `rgba(${fireflyRgb}, ${(alpha * 0.85).toFixed(3)})`
        : `rgba(${starRgb}, ${(alpha * 0.68).toFixed(3)})`;
      ctx.fill();

      // Delicate 4-point starlight cross glints on brightest foreground stars
      if (!this.liteMode && !s.firefly && s.r > 1.52 && alpha > 0.42) {
        const rayLen = rad * (2.6 + beatBoost * 1.4);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.46).toFixed(3)})`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(sx - rayLen, sy);
        ctx.lineTo(sx + rayLen, sy);
        ctx.moveTo(sx, sy - rayLen);
        ctx.lineTo(sx, sy + rayLen);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = prevAlpha;
  }

  _drawSilkAuroraRibbon(ctx, width, height, tSec, rb, alphaScale) {
    const baseH = height * (0.24 + 0.06 * Math.min(2.2, this.density));
    const a = Math.min(0.42, (rb.alpha + alphaScale) * Math.min(1.25, 0.74 + this.density * 0.28));
    const sprite = this._getAuroraSprite(rb.rgb);

    if (sprite && typeof ctx.drawImage === 'function') {
      const slices = this.liteMode ? 24 : 44;
      const sliceW = width / slices;
      const overlapW = sliceW * 1.65;
      const prevAlpha = ctx.globalAlpha;
      for (let s = 0; s <= slices; s++) {
        const nx = s / slices;
        const x = s * sliceW;
        const wave1 = Math.sin(nx * Math.PI * rb.freq + tSec * 0.42 * this.speed + rb.phase) * height * rb.amp;
        const wave2 = Math.cos(nx * Math.PI * (rb.freq * 1.75) - tSec * 0.28 * this.speed + rb.phase * 1.3) * height * (rb.amp * 0.36);
        const y = height * rb.yBase + wave1 + wave2 - baseH * 0.35;
        const shimmer = 0.65 + 0.35 * Math.sin(nx * Math.PI * 5.2 + tSec * 1.15 * this.speed + rb.phase);
        const edgeFade = Math.sin(nx * Math.PI);
        ctx.globalAlpha = prevAlpha * a * shimmer * (0.25 + 0.75 * edgeFade);
        ctx.drawImage(sprite, x - overlapW * 0.25, y, overlapW, baseH * (0.9 + 0.22 * shimmer));
      }
      ctx.globalAlpha = prevAlpha;
      return;
    }

    // Headless / Node fallback when offscreen canvas sprites are unavailable
    const step = Math.max(32, width / 20);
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
      ctx.lineTo(x, height * rb.yBase + wave + baseH * 0.6);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${rb.rgb}, ${(a * 0.5).toFixed(3)})`;
    ctx.fill();
  }

  drawAurora(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.7);
    const beatBoost = this.audioReactive ? this.audioLevel * 0.18 : 0;
    const ribbons = [
      { yBase: 0.22, amp: 0.055, freq: 1.8, phase: 0, rgb: '52, 211, 153', alpha: 0.26 },
      { yBase: 0.31, amp: 0.065, freq: 1.35, phase: 2.1, rgb: this.accentRgb || '56, 189, 248', alpha: 0.24 }
    ];
    for (let r = 0; r < ribbons.length; r++) {
      this._drawSilkAuroraRibbon(ctx, width, height, tSec, ribbons[r], beatBoost);
    }
  }

  drawSakura(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.45);
    const activeCount = Math.min(this.petals.length, Math.max(8, Math.round(38 * this.density)));
    const beatBoost = this.audioReactive ? this.audioLevel * 0.28 : 0;
    const hasQuad = typeof ctx.quadraticCurveTo === 'function';

    for (let i = 0; i < activeCount; i++) {
      const p = this.petals[i];
      if (dt > 0) {
        p.x = (p.x + (p.vx + Math.sin(tSec * 1.2 + p.swayPhase) * 0.012 * (p.depth || 0.75)) * dt * this.speed + 1) % 1;
        p.y = (p.y + p.vy * dt * this.speed + 1) % 1;
        p.rot += p.rotSpeed * dt * this.speed;
        p.tilt = (p.tilt || 0) + (p.tiltSpeed || 1.8) * dt * this.speed;
      }
      const px = p.x * width;
      const py = p.y * height;
      const sz = p.size * (1 + beatBoost * 0.22);
      const tumbleY = 0.32 + 0.68 * Math.abs(Math.cos(p.tilt || 0));
      const depthAlpha = 0.58 + (p.depth || 0.75) * 0.36;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot);
      ctx.scale(1, tumbleY);
      ctx.beginPath();
      if (hasQuad) {
        // Authentic notched sakura petal silhouette
        ctx.moveTo(0, sz * 0.9);
        ctx.quadraticCurveTo(-sz * 0.92, sz * 0.18, -sz * 0.44, -sz * 0.85);
        ctx.lineTo(0, -sz * 0.48);
        ctx.lineTo(sz * 0.44, -sz * 0.85);
        ctx.quadraticCurveTo(sz * 0.92, sz * 0.18, 0, sz * 0.9);
      } else {
        ctx.arc(0, 0, sz * 0.6, 0, Math.PI * 2);
      }
      ctx.closePath();
      const alpha = Math.min(0.92, (p.hueShift > 0.4 ? 0.54 : 0.48) * depthAlpha + beatBoost * 0.28);
      ctx.fillStyle = p.hueShift > 0.4
        ? `rgba(249, 168, 212, ${alpha.toFixed(3)})`
        : `rgba(252, 231, 243, ${alpha.toFixed(3)})`;
      ctx.fill();
      ctx.restore();
    }
  }

  drawMeteors(ctx, width, height, tSec, dt) {
    this.drawStars(ctx, width, height, tSec, dt, 0.9);
    const activeCount = Math.min(this.meteors.length, Math.max(2, Math.round(4 * this.density)));
    const starRgb = this.theme.starRgb || '186, 230, 253';
    const headSprite = !this.liteMode ? this._getOrbSprite(starRgb) : null;
    const canDrawImg = Boolean(headSprite && typeof ctx.drawImage === 'function');
    const prevAlpha = ctx.globalAlpha;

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
      const alpha = Math.sin(prog * Math.PI) * 0.92;
      const travel = m.life * m.speed;
      const headX = (m.x - travel * 0.72) * width;
      const headY = (m.y + travel * 0.52) * height;
      const tailX = headX + m.len * width * 0.72;
      const tailY = headY - m.len * height * 0.52;

      const p1X = headX + (tailX - headX) * 0.26;
      const p1Y = headY + (tailY - headY) * 0.26;
      const p2X = headX + (tailX - headX) * 0.62;
      const p2Y = headY + (tailY - headY) * 0.62;

      ctx.lineCap = 'round';
      // Far faint tail
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = `rgba(${starRgb}, ${(alpha * 0.18).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(p2X, p2Y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      // Mid luminous tail
      ctx.lineWidth = 1.85;
      ctx.strokeStyle = `rgba(${starRgb}, ${(alpha * 0.48).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(p1X, p1Y);
      ctx.lineTo(p2X, p2Y);
      ctx.stroke();

      // Bright core head streak
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.92).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.lineTo(p1X, p1Y);
      ctx.stroke();

      // Glowing meteor head bloom
      if (canDrawImg) {
        const glowR = 11;
        ctx.globalAlpha = prevAlpha * Math.min(0.85, alpha * 0.75);
        ctx.drawImage(headSprite, headX - glowR, headY - glowR, glowR * 2, glowR * 2);
        ctx.globalAlpha = prevAlpha;
      }
      ctx.beginPath();
      ctx.arc(headX, headY, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.fill();
    }
    ctx.globalAlpha = prevAlpha;
  }

  drawRain(ctx, width, height, tSec, dt) {
    const activeCount = Math.min(this.rainDrops.length, Math.max(16, Math.round(62 * this.density)));
    const rgb = this.accentRgb || this.theme.starRgb || '125, 211, 252';
    const beatBoost = this.audioReactive ? this.audioLevel * 0.25 : 0;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < activeCount; i++) {
      const r = this.rainDrops[i];
      if (dt > 0) {
        r.y = (r.y + r.speed * dt * this.speed) % 1;
        r.x = (r.x - r.speed * 0.12 * dt * this.speed + 1) % 1;
      }
      const x = r.x * width;
      const y = r.y * height;
      ctx.lineWidth = 0.8 + (r.depth || 0.75) * 0.7;
      ctx.strokeStyle = `rgba(${rgb}, ${Math.min(0.8, r.alpha + beatBoost).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + r.len * 0.16, y - r.len);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawSnow(ctx, width, height, tSec, dt) {
    const activeCount = Math.min(this.snowFlakes.length, Math.max(14, Math.round(56 * this.density)));
    const beatBoost = this.audioReactive ? this.audioLevel * 0.25 : 0;

    for (let i = 0; i < activeCount; i++) {
      const f = this.snowFlakes[i];
      if (dt > 0) {
        f.y = (f.y + f.speed * dt * this.speed) % 1;
        f.x = (f.x + Math.sin(tSec * 1.1 + f.phase) * f.sway * dt * this.speed + 1) % 1;
      }
      const depthAlpha = 0.56 + (f.depth || 0.75) * 0.36;
      ctx.beginPath();
      ctx.arc(f.x * width, f.y * height, f.r * (1 + beatBoost * 0.3), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(241, 245, 249, ${Math.min(0.92, (0.44 + beatBoost * 0.36) * depthAlpha).toFixed(3)})`;
      ctx.fill();
    }
  }

  drawCloudMist(ctx, width, height, tSec, dt, opacityScale = 1) {
    const mistRgb = this.theme.starRgb || '226, 232, 240';
    const sprite = this._getCloudMistSprite(mistRgb);
    const canDrawImg = Boolean(sprite && typeof ctx.drawImage === 'function');
    const beatBoost = this.audioReactive ? this.audioLevel * 0.12 : 0;
    const prevAlpha = ctx.globalAlpha;

    for (let i = 0; i < this.cloudMists.length; i++) {
      const c = this.cloudMists[i];
      if (dt > 0) {
        c.x = (c.x + c.vx * dt * this.speed) % 1.45;
      }
      const w = c.wRatio * width;
      const h = c.hRatio * height;
      const cx = (c.x - 0.22) * width;
      const cy = c.y * height + Math.sin(tSec * 0.25 + c.phase) * height * 0.015;
      const alpha = Math.min(0.65, (0.34 + beatBoost) * (0.62 + c.depth * 0.3) * opacityScale);
      if (canDrawImg) {
        ctx.globalAlpha = prevAlpha * alpha;
        ctx.drawImage(sprite, cx - w * 0.5, cy - h * 0.5, w, h);
      } else {
        ctx.fillStyle = `rgba(${mistRgb}, ${(alpha * 0.14).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.min(w, h) * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = prevAlpha;
  }

  drawSunbeams(ctx, width, height, tSec, dt) {
    // 1. Soft drifting cloud-mist banks in the background
    this.drawCloudMist(ctx, width, height, tSec, dt, 0.92);

    // 2. Diagonal heavenly Sky sunbeams gently breathing from upper sky
    const warmRgb = this.theme.fireflyRgb || '254, 240, 138';
    const skyRgb = this.accentRgb || this.theme.starRgb || '186, 230, 253';
    const beatBoost = this.audioReactive ? this.audioLevel * 0.22 : 0;
    const beamCount = Math.min(this.sunBeams.length, Math.max(3, Math.round(5 * Math.min(1.5, this.density))));
    const prevAlpha = ctx.globalAlpha;

    for (let i = 0; i < beamCount; i++) {
      const b = this.sunBeams[i];
      const rgb = b.tint === 0 ? warmRgb : skyRgb;
      const sprite = this._getSunbeamSprite(rgb);
      const breath = 0.58 + 0.42 * Math.sin(tSec * b.speed * this.speed + b.phase);
      const beamW = b.widthRatio * width * (0.9 + 0.16 * breath);
      const beamH = b.lengthRatio * Math.max(width, height);
      const swayX = Math.sin(tSec * 0.16 * this.speed + b.phase) * width * 0.025;
      const originX = b.x * width + swayX;
      const originY = -height * 0.14;
      const alpha = Math.min(0.75, (0.34 + beatBoost) * breath);

      ctx.save();
      ctx.translate(originX, originY);
      ctx.rotate(-0.42); // ~-24 deg diagonal heavenly shaft
      if (sprite && typeof ctx.drawImage === 'function') {
        ctx.globalAlpha = prevAlpha * alpha;
        ctx.drawImage(sprite, -beamW * 0.5, 0, beamW, beamH);
      } else {
        ctx.fillStyle = `rgba(${rgb}, ${(alpha * 0.16).toFixed(3)})`;
        ctx.fillRect(-beamW * 0.5, 0, beamW, beamH);
      }
      ctx.restore();
    }
    ctx.globalAlpha = prevAlpha;

    // 3. Warm floating sunlit dust motes
    const moteCount = Math.min(this.sunMotes.length, Math.max(12, Math.round(28 * this.density)));
    for (let i = 0; i < moteCount; i++) {
      const m = this.sunMotes[i];
      if (dt > 0) {
        m.x = (m.x + m.vx * dt * this.speed + 1) % 1;
        m.y = (m.y + m.vy * dt * this.speed + 1) % 1;
      }
      const shimmer = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tSec * 1.6 * this.speed + m.phase));
      const a = Math.min(0.88, (0.28 + beatBoost) * shimmer * (0.62 + m.depth * 0.35));
      ctx.beginPath();
      ctx.arc(m.x * width, m.y * height, m.r * (1 + beatBoost * 0.3), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${warmRgb}, ${a.toFixed(3)})`;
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
      if (sprite && typeof ctx.drawImage === 'function') {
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

  drawCosmos(ctx, width, height, tSec, dt) {
    const beatBoost = this.audioReactive ? this.audioLevel * 0.2 : 0;
    if (!this.liteMode) {
      this.drawCloudMist(ctx, width, height, tSec, dt, 0.45);
    }
    const ribbons = [
      { yBase: 0.18, amp: 0.055, freq: 1.9, phase: 0.2, rgb: '52, 211, 153', alpha: 0.24 },
      { yBase: 0.29, amp: 0.068, freq: 1.45, phase: 2.1, rgb: this.accentRgb || '56, 189, 248', alpha: 0.26 },
      { yBase: 0.41, amp: 0.048, freq: 2.25, phase: 4.0, rgb: '192, 132, 252', alpha: 0.21 }
    ];
    for (let r = 0; r < ribbons.length; r++) {
      this._drawSilkAuroraRibbon(ctx, width, height, tSec, ribbons[r], beatBoost);
    }
    this.drawOrbs(ctx, width, height, tSec, dt);
    this.drawMeteors(ctx, width, height, tSec, dt);
  }

  drawEffect(ctx, width, height, tSec, dt) {
    if (!this.theme.showStars || this.effect === 'none') return;
    switch (this.effect) {
      case 'cosmos':
        this.drawCosmos(ctx, width, height, tSec, dt);
        break;
      case 'sunbeams':
        this.drawSunbeams(ctx, width, height, tSec, dt);
        break;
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
