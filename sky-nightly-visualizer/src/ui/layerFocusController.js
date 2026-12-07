/**
 * Layer Focus Controller:
 * Manages the top Focus Bar when viewing a single layer enlarged without altering audio mix
 * (optional 1-click Solo or jump directly to Practice Studio for that layer).
 */

import { store, getEffectiveViewMode } from '../state/store.js';
import { setButtonIconText } from './icons.js';
import { openLayerInfoPopover } from './layerInfoPopover.js';
import { t } from '../i18n/index.js';

export class LayerFocusController {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;

    this.bindEvents();

    store.on('focus:changed', () => this.sync());
    store.on('layer:updated', () => this.sync());
    store.on('layers:reset', () => this.sync());
    store.on('song:loaded', () => this.sync());
    store.on('view:changed', () => this.sync());
    store.on('lang:changed', () => this.sync());

    this.sync();
  }

  bindEvents() {
    this.el.focusPrevBtn?.addEventListener('click', () => this.actions.cycleFocusLayer?.(-1));
    this.el.focusNextBtn?.addEventListener('click', () => this.actions.cycleFocusLayer?.(1));
    this.el.focusExitBtn?.addEventListener('click', () => this.actions.setFocusLayer?.(-1));
    this.el.focusSoloBtn?.addEventListener('click', () => {
      const f = store.getState().focusLayer;
      if (f >= 0) this.actions.toggleSolo?.(f);
    });
    this.el.focusInfoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = store.getState();
      const layer = s.song?.layers?.[s.focusLayer];
      if (layer) {
        openLayerInfoPopover(this.el.focusInfoBtn, {
          layer,
          index: s.focusLayer,
          songPitch: s.song.pitch,
          song: s.song,
          onApplyRecommendation: (instId, pitch) =>
            this.actions.applyInstrumentRecommendation?.(s.focusLayer, instId, pitch)
        });
      }
    });
    this.el.focusPracticeBtn?.addEventListener('click', () => {
      const f = store.getState().focusLayer;
      if (f >= 0) this.actions.openPractice?.(f);
    });
  }

  sync() {
    const s = store.getState();
    const f = s.focusLayer;
    const song = s.song;
    const active = Boolean(
      f >= 0 &&
      song &&
      song.layers[f] &&
      getEffectiveViewMode(s) === 'multi' &&
      !s.practiceActive
    );

    this.el.focusBar?.classList.toggle('hidden', !active);
    this.el.multiGrid?.parentElement?.classList.toggle('focus-active', active);

    if (!active) return;

    const layer = song.layers[f];
    if (this.el.focusLabel) {
      this.el.focusLabel.textContent = t('focus.label', {
        num: f + 1,
        total: song.layers.length,
        name: layer.alias
      });
      this.el.focusLabel.title = `#${f + 1} · ${layer.alias}`;
    }

    if (this.el.focusSoloBtn) {
      this.el.focusSoloBtn.classList.toggle('active', Boolean(layer.solo));
      setButtonIconText(
        this.el.focusSoloBtn,
        'headphones',
        t('focus.solo'),
        null,
        14
      );
    }

    const multiLayers = song.layers.length > 1;
    this.el.focusPrevBtn?.classList.toggle('hidden', !multiLayers);
    this.el.focusNextBtn?.classList.toggle('hidden', !multiLayers);
    this.el.focusPracticeBtn?.classList.toggle('hidden', Boolean(song.isFreePlay));
  }
}
