/**
 * Ambient Starfield & Fireflies background renderer with Sky Realm Theme & Chroma Key support.
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { canvasManager } from './canvasManager.js';

export class StarfieldRenderer {
  constructor(canvas, count = 75) {
    this.canvas = canvas;
    this.lastPerfSec = 0;
    this.theme = SKY_THEMES.night;
    this.stars = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.4 + 0.4,
      phase: Math.random() * Math.PI * 2,
      speed: 0.4 + Math.random() * 1.1,
      firefly: Math.random() < 0.16,
      vx: (Math.random() - 0.5) * 0.008,
      vy: -0.004 - Math.random() * 0.008
    }));
    if (canvas) {
      canvasManager.register(canvas);
    }
  }

  setTheme(themeId) {
    this.theme = SKY_THEMES[themeId] || SKY_THEMES.night;
  }

  advanceAndDraw(ctx, width, height, tSec) {
    const dt = this.lastPerfSec > 0 ? Math.min(0.05, Math.max(0, tSec - this.lastPerfSec)) : 0.016;
    this.lastPerfSec = tSec;

    if (!this.theme.showStars) return;

    const fireflyRgb = this.theme.fireflyRgb || '253, 224, 71';
    const starRgb = this.theme.starRgb || '186, 230, 253';

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      if (s.firefly) {
        s.x = (s.x + s.vx * dt + 1) % 1;
        s.y = (s.y + s.vy * dt + 1) % 1;
      }
      const alpha = 0.22 + 0.58 * (0.5 + 0.5 * Math.sin(tSec * s.speed + s.phase));
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.firefly ? s.r * 1.6 : s.r, 0, Math.PI * 2);
      ctx.fillStyle = s.firefly
        ? `rgba(${fireflyRgb}, ${alpha * 0.72})`
        : `rgba(${starRgb}, ${alpha * 0.6})`;
      ctx.fill();
    }
  }

  drawToContext(ctx, width, height, tSec) {
    if (!this.theme.showStars) return;
    const fireflyRgb = this.theme.fireflyRgb || '253, 224, 71';
    const starRgb = this.theme.starRgb || '186, 230, 253';

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const alpha = 0.22 + 0.58 * (0.5 + 0.5 * Math.sin(tSec * s.speed + s.phase));
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.firefly ? s.r * 1.6 : s.r, 0, Math.PI * 2);
      ctx.fillStyle = s.firefly
        ? `rgba(${fireflyRgb}, ${alpha * 0.72})`
        : `rgba(${starRgb}, ${alpha * 0.6})`;
      ctx.fill();
    }
  }

  render(perfMs) {
    if (!this.canvas) return;
    const prep = canvasManager.prepareCanvas(this.canvas);
    if (!prep) return;
    const { ctx, width, height } = prep;
    ctx.clearRect(0, 0, width, height);
    this.advanceAndDraw(ctx, width, height, perfMs * 0.001);
  }
}
