/**
 * Dual MIDI Conversion Style Choice Modal:
 * Prompts the user to pick between 'enhanced' (Tinh chỉnh - Mới) and 'classic' (Nguyên bản - Cũ)
 * whenever downloading, editing, practicing, or recording a song that holds both MIDI style variants.
 */

import { parseSkysheet } from '../parser/skysheetParser.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';

function summarizeSkysheetVariant(rawJson) {
  if (!rawJson) return '';
  try {
    const parsed = parseSkysheet(rawJson);
    const heldPart = parsed.heldNoteCount > 0 ? ` (${parsed.heldNoteCount.toLocaleString()} ngân)` : '';
    return `${parsed.layers.length} nhạc cụ · ${parsed.notes.length.toLocaleString()} nốt${heldPart} · Tông ${parsed.pitch}`;
  } catch (_) {
    return '';
  }
}

export class StyleChoiceModal {
  constructor(el) {
    this.el = el;
    this._pendingResolve = null;
    this.bindEvents();
  }

  isOpen() {
    return isElementOpen(this.el.styleChoiceModal);
  }

  bindEvents() {
    if (!this.el.styleChoiceModal) return;

    this.el.styleChoiceEnhancedBtn?.addEventListener('click', () => {
      this.resolveAndClose('enhanced');
    });

    this.el.styleChoiceClassicBtn?.addEventListener('click', () => {
      this.resolveAndClose('classic');
    });

    this.el.styleChoiceCloseBtn?.addEventListener('click', () => {
      this.cancel();
    });

    this.el.styleChoiceCancelBtn?.addEventListener('click', () => {
      this.cancel();
    });

    this.el.styleChoiceModal.addEventListener('click', (e) => {
      if (e.target === this.el.styleChoiceModal) {
        this.cancel();
      }
    });
  }

  prompt({
    actionLabel = '',
    enhancedJson = null,
    classicJson = null,
    currentStyle = 'enhanced'
  } = {}) {
    if (!this.el.styleChoiceModal) {
      return Promise.resolve(currentStyle === 'classic' ? 'classic' : 'enhanced');
    }

    if (this._pendingResolve) {
      const prev = this._pendingResolve;
      this._pendingResolve = null;
      prev(null);
    }

    const isClassic = currentStyle === 'classic';
    if (this.el.styleChoiceSubtitle) {
      this.el.styleChoiceSubtitle.textContent = actionLabel
        ? `Thao tác: ${actionLabel} — Chọn 1 trong 2 phong cách bản nhạc`
        : 'Chọn 1 trong 2 phong cách chuyển đổi để tiếp tục';
    }

    const enhStats = summarizeSkysheetVariant(enhancedJson);
    const clsStats = summarizeSkysheetVariant(classicJson);
    if (this.el.styleChoiceEnhancedStats) {
      this.el.styleChoiceEnhancedStats.textContent = enhStats || 'Bản Tinh chỉnh (Mới)';
    }
    if (this.el.styleChoiceClassicStats) {
      this.el.styleChoiceClassicStats.textContent = clsStats || 'Bản Nguyên bản (Cũ)';
    }

    this.el.styleChoiceEnhancedBtn?.classList.toggle('current-style', !isClassic);
    this.el.styleChoiceClassicBtn?.classList.toggle('current-style', isClassic);

    if (this.el.styleChoiceEnhancedTag) {
      this.el.styleChoiceEnhancedTag.textContent = !isClassic ? 'Đang xem' : 'Mới';
    }
    if (this.el.styleChoiceClassicTag) {
      this.el.styleChoiceClassicTag.textContent = isClassic ? 'Đang xem' : 'Gốc';
    }

    openAnimated(this.el.styleChoiceModal);
    requestAnimationFrame(() => {
      const targetBtn = isClassic ? this.el.styleChoiceClassicBtn : this.el.styleChoiceEnhancedBtn;
      targetBtn?.focus?.();
    });

    return new Promise((resolve) => {
      this._pendingResolve = resolve;
    });
  }

  resolveAndClose(value) {
    const fn = this._pendingResolve;
    this._pendingResolve = null;
    if (this.el.styleChoiceModal) {
      closeAnimated(this.el.styleChoiceModal, 150);
    }
    if (fn) fn(value);
  }

  cancel() {
    this.resolveAndClose(null);
  }
}
