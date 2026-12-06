/**
 * Unified Visual Task Progress Controller (100% Node & Browser safe).
 * Renders a GPU-composited top hairline bar + a sleek non-blocking floating glass pill.
 * Supports concurrent tasks cleanly without flicker or main-thread stalls.
 */

import { store } from '../state/store.js';
import { waitNextPaint } from '../utils/asyncYield.js';

export class TaskProgressController {
  constructor() {
    this.el = null;
    this.tasks = new Map(); // id -> { id, title, detail, pct, silentPill, startedAt }
    this.nextId = 1;
    this.hideTimer = null;
    this.activeCount = 0;
  }

  bindElements(el) {
    this.el = el || null;
    this.render();
  }

  /**
   * Start tracking a task and return a control handle { id, update, done, fail }.
   */
  start(title, detail = '', initialPct = 6, opts = {}) {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    const id = this.nextId++;
    const safePct = Math.max(0, Math.min(100, Math.round(Number(initialPct) || 0)));
    this.tasks.set(id, {
      id,
      title: String(title || 'Đang xử lý'),
      detail: String(detail || ''),
      pct: safePct,
      silentPill: Boolean(opts.silentPill),
      startedAt: typeof performance !== 'undefined' ? performance.now() : Date.now()
    });
    this.activeCount = this.tasks.size;
    this.render();

    let closed = false;
    const finish = (finalPct, isError = false) => {
      if (closed) return;
      closed = true;
      const cur = this.tasks.get(id);
      if (cur) {
        cur.pct = finalPct;
        this.tasks.delete(id);
      }
      this.activeCount = this.tasks.size;
      if (this.tasks.size > 0) {
        this.render();
      } else {
        this.renderComplete(isError);
      }
    };

    return {
      id,
      update: (pct, nextDetail = undefined, nextTitle = undefined) => {
        if (closed) return;
        const entry = this.tasks.get(id);
        if (!entry) return;
        if (Number.isFinite(Number(pct))) {
          entry.pct = Math.max(0, Math.min(100, Math.round(Number(pct))));
        }
        if (nextDetail !== undefined) entry.detail = String(nextDetail || '');
        if (nextTitle !== undefined && nextTitle) entry.title = String(nextTitle);
        this.render();
      },
      done: () => finish(100, false),
      fail: () => finish(100, true)
    };
  }

  /**
   * Convenience wrapper: shows progress, optionally yields one paint frame so UI updates
   * before work begins, runs asyncFn(update), and finishes cleanly on resolve or throw.
   */
  async run(title, asyncFn, opts = {}) {
    const handle = this.start(title, opts.detail || '', opts.initialPct ?? 8, opts);
    try {
      if (opts.paintFirst !== false) {
        await waitNextPaint();
      }
      const res = await asyncFn((pct, detail, nextTitle) => handle.update(pct, detail, nextTitle), handle);
      handle.done();
      return res;
    } catch (err) {
      handle.fail();
      throw err;
    }
  }

  getPrimaryTask() {
    if (this.tasks.size === 0) return null;
    let latest = null;
    for (const t of this.tasks.values()) latest = t;
    return latest;
  }

  render() {
    if (!this.el) return;
    const task = this.getPrimaryTask();
    const topBar = this.el.taskProgressTopBar;
    const topFill = this.el.taskProgressTopFill;
    const pill = this.el.taskProgressPill;
    const titleEl = this.el.taskProgressTitle;
    const metaEl = this.el.taskProgressMeta;
    const trackFill = this.el.taskProgressTrackFill;

    if (!task) {
      topBar?.classList.remove('visible', 'error');
      pill?.classList.remove('visible', 'error');
      return;
    }

    const ratio = Math.max(0.03, Math.min(1, task.pct / 100));
    const isRecording = Boolean(store.getState().isRecording);

    if (topBar && topFill) {
      topBar.classList.remove('error');
      topBar.classList.add('visible');
      topFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    if (pill) {
      pill.classList.remove('error');
      const showPill = !isRecording && !task.silentPill;
      pill.classList.toggle('visible', showPill);
      if (titleEl) {
        const extra = this.tasks.size > 1 ? ` (+${this.tasks.size - 1})` : '';
        titleEl.textContent = `${task.title}${extra}`;
      }
      if (metaEl) {
        metaEl.textContent = task.detail ? `${task.detail} · ${task.pct}%` : `${task.pct}%`;
      }
      if (trackFill) {
        trackFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    }
  }

  renderComplete(isError = false) {
    if (!this.el) return;
    const topBar = this.el.taskProgressTopBar;
    const topFill = this.el.taskProgressTopFill;
    const pill = this.el.taskProgressPill;
    const metaEl = this.el.taskProgressMeta;
    const trackFill = this.el.taskProgressTrackFill;

    if (topFill) topFill.style.transform = 'scaleX(1)';
    if (trackFill) trackFill.style.transform = 'scaleX(1)';
    if (isError) {
      topBar?.classList.add('error');
      pill?.classList.add('error');
    } else if (metaEl) {
      metaEl.textContent = '100%';
    }

    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.tasks.size > 0) return;
      topBar?.classList.remove('visible', 'error');
      pill?.classList.remove('visible', 'error');
      if (topFill) topFill.style.transform = 'scaleX(0)';
      if (trackFill) trackFill.style.transform = 'scaleX(0)';
    }, isError ? 360 : 210);
  }
}

export const taskProgress = new TaskProgressController();
