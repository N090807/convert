/**
 * Multi-Layer Grid View:
 * Safe DOM construction (XSS-free), ResizeObserver Canvas registration,
 * per-layer Sustain / Mute / Solo / Volume (0-400%) / Instrument selector & Reset.
 */

import { LAYER_VOL_MAX } from '../config/skyConstants.js';
import { resolveBuiltinInstrument } from '../config/instruments.js';
import { isSongMultiPitch, recommendInstrumentsForLayer } from '../audio/instrumentRecommender.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { drawLayerIconBadgeSVG } from '../renderer/skyBoardRenderer.js';
import { store, getEffectiveViewMode } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { svgIcon, setButtonIconText } from './icons.js';
import { openLayerInfoPopover } from './layerInfoPopover.js';
import { t } from '../i18n/index.js';

/**
 * Pure multi-layer grid layout/pagination helper for songs with many layers (5..64+).
 */
export function computeMultiGridLayout({
  totalLayers = 0,
  mode = 'all',
  colsSetting = 'auto',
  page = 0,
  audibleMask = null,
  viewportWidth = 1440
} = {}) {
  const n = Math.max(0, Math.floor(Number(totalLayers) || 0));
  const cleanMode = mode === 'paged' || mode === 'active' ? mode : 'all';
  const cleanCols = colsSetting === '2' || colsSetting === '3' || colsSetting === '4' ? colsSetting : 'auto';

  let effectiveCols;
  if (viewportWidth <= 640) {
    effectiveCols = 1;
  } else if (cleanCols !== 'auto') {
    effectiveCols = Number(cleanCols);
  } else if (viewportWidth <= 1180) {
    effectiveCols = Math.min(2, Math.max(1, n));
  } else if (n <= 4) {
    effectiveCols = Math.max(1, n);
  } else {
    // Match auto-fill minmax(284px, 1fr) estimate
    const estStageW = Math.max(320, viewportWidth - 250);
    effectiveCols = Math.max(2, Math.min(4, Math.floor(estStageW / 294) || 2));
  }

  let candidateIndices = [];
  let allMutedFallback = false;
  if (cleanMode === 'active' && Array.isArray(audibleMask) && audibleMask.length >= n) {
    for (let i = 0; i < n; i++) {
      if (audibleMask[i]) candidateIndices.push(i);
    }
    if (candidateIndices.length === 0 && n > 0) {
      allMutedFallback = true;
      for (let i = 0; i < n; i++) candidateIndices.push(i);
    }
  } else {
    for (let i = 0; i < n; i++) candidateIndices.push(i);
  }

  let pageSize = Math.max(1, candidateIndices.length);
  let totalPages = 1;
  let currentPage = 0;
  let visibleIndices = candidateIndices;

  if (cleanMode === 'paged' && candidateIndices.length > 0) {
    pageSize = effectiveCols === 1 ? 4 : effectiveCols * 2;
    totalPages = Math.max(1, Math.ceil(candidateIndices.length / pageSize));
    currentPage = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)));
    const start = currentPage * pageSize;
    visibleIndices = candidateIndices.slice(start, start + pageSize);
  }

  return {
    mode: cleanMode,
    colsSetting: cleanCols,
    effectiveCols,
    pageSize,
    totalPages,
    currentPage,
    visibleIndices,
    totalMatched: candidateIndices.length,
    allMutedFallback
  };
}

export const PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export function populatePitchSelect(selectEl, selectedPitch = 'C') {
  selectEl.innerHTML = '';
  for (const p of PITCH_NAMES) {
    const opt = document.createElement('option');
    opt.value = p;
    opt.textContent = p;
    selectEl.appendChild(opt);
  }
  const normalized = PITCH_NAMES.includes(selectedPitch) ? selectedPitch : 'C';
  selectEl.value = normalized;
}

export function getLayerMaxVol(layer) {
  return Math.max(LAYER_VOL_MAX, Math.ceil((layer.defaultVolume || 100) / 50) * 50);
}

export function findMatchingSelectValue(selectEl, targetName) {
  if (!targetName) return '';
  const selLower = targetName.trim().toLowerCase();
  for (const opt of selectEl.options) {
    if (!opt.dataset.isRec && opt.value.toLowerCase() === selLower) return opt.value;
  }
  const resolved = resolveBuiltinInstrument(targetName);
  if (resolved) {
    const resLower = resolved.id.toLowerCase();
    for (const opt of selectEl.options) {
      if (!opt.dataset.isRec && opt.value.toLowerCase() === resLower) return opt.value;
    }
  }
  for (const opt of selectEl.options) {
    if (opt.value.toLowerCase() === selLower) return opt.value;
  }
  return '';
}

export function populateInstrumentSelect(selectEl, catalog, selectedName, recContext = null) {
  const { builtin = [], custom = [], synth = [] } = catalog;
  selectEl.innerHTML = '';

  const makeOpt = (item, prefix) => {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = `${prefix}${item.label}`;
    return opt;
  };

  if (recContext?.song && Number.isInteger(recContext.layerIndex)) {
    const recs = recommendInstrumentsForLayer(recContext.song, recContext.layerIndex, 5);
    if (recs.length > 0) {
      const grpRec = document.createElement('optgroup');
      grpRec.label = isSongMultiPitch(recContext.song)
        ? t('inst.groupRecommendedPitch')
        : t('inst.groupRecommended');
      for (const rec of recs) {
        const opt = document.createElement('option');
        opt.value = rec.id;
        opt.dataset.isRec = '1';
        if (rec.pitchChanged && rec.suggestedPitch) {
          opt.dataset.suggestedPitch = rec.suggestedPitch;
        }
        const pitchTag = rec.pitchChanged ? ` (${t('common.pitchLabel', { pitch: rec.suggestedPitch })})` : '';
        opt.textContent = `• ${rec.displayName}${pitchTag} — ${rec.reasonLabel}`;
        grpRec.appendChild(opt);
      }
      selectEl.appendChild(grpRec);
    }
  }

  if (custom.length > 0) {
    const grpCustom = document.createElement('optgroup');
    grpCustom.label = t('inst.groupCustom');
    custom.forEach((item) => grpCustom.appendChild(makeOpt(item, '• ')));
    selectEl.appendChild(grpCustom);
  }

  if (builtin.length > 0) {
    const grpBuiltin = document.createElement('optgroup');
    grpBuiltin.label = t('inst.groupSky');
    builtin.forEach((item) => grpBuiltin.appendChild(makeOpt(item, item.isLoaded ? '• ' : '')));
    selectEl.appendChild(grpBuiltin);
  }

  if (synth.length > 0) {
    const grpSynth = document.createElement('optgroup');
    grpSynth.label = t('inst.groupSynth');
    synth.forEach((item) => grpSynth.appendChild(makeOpt(item, '')));
    selectEl.appendChild(grpSynth);
  }

  const matched = findMatchingSelectValue(selectEl, selectedName);
  if (matched) selectEl.value = matched;
}

export class MultiGridView {
  constructor(containerEl, engine, interaction, actions, el = null) {
    this.containerEl = containerEl;
    this.engine = engine;
    this.interaction = interaction;
    this.actions = actions;
    this.el = el || {};
    this.cards = [];
    this._lastActivityCheckPerf = 0;
    this._visibleSet = new Set();

    this.bindToolbarEvents();

    store.on('song:loaded', (song) => this.build(song));
    store.on('layer:updated', ({ index }) => {
      this.syncLayer(index);
      if (store.getState().layerGridMode === 'active') {
        this.applyGridLayout();
      }
      this.populateQuickJump();
    });
    store.on('layers:reset', () => {
      this.syncAll();
      this.applyGridLayout();
      this.populateQuickJump();
    });
    store.on('samples:updated', () => this.refreshInstrumentDropdowns());
    store.on('lang:changed', () => {
      this.refreshInstrumentDropdowns();
      this.populateQuickJump();
      this.applyGridLayout();
    });
    store.on('focus:changed', () => this.applyFocus());
    store.on('settings:changed', () => {
      this.refreshCanvasDpr();
      this.syncToolbarVisibility();
    });
    store.on('view:home', () => this.syncToolbarVisibility());
    store.on('composer:changed', () => this.syncToolbarVisibility());
    store.on('phoneStudio:changed', () => {
      this.syncToolbarVisibility();
      this.applyGridLayout();
    });
    store.on('view:changed', () => {
      this.containerEl.classList.toggle('hidden', getEffectiveViewMode() !== 'multi');
      this.syncToolbarVisibility();
    });
    store.on('state:change', () => this.syncToolbarVisibility());

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        if (this.cards.length > 4) this.applyGridLayout();
      }, { passive: true });
    }
  }

  bindToolbarEvents() {
    if (this.el.layerGridModeGroup) {
      this.el.layerGridModeGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-gmode]');
        if (!btn) return;
        const nextMode = btn.dataset.gmode || 'all';
        store.setState({ layerGridMode: nextMode, layerGridPage: 0 }, null);
        saveSettings({ layerGridMode: nextMode });
        this.applyGridLayout();
        if (this.containerEl) this.containerEl.scrollTop = 0;
      });
    }

    if (this.el.layerGridColsGroup) {
      this.el.layerGridColsGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-gcols]');
        if (!btn) return;
        const nextCols = btn.dataset.gcols || 'auto';
        store.setState({ layerGridCols: nextCols, layerGridPage: 0 }, null);
        saveSettings({ layerGridCols: nextCols });
        this.applyGridLayout();
      });
    }

    if (this.el.layerPagePrevBtn) {
      this.el.layerPagePrevBtn.addEventListener('click', () => this.stepPage(-1));
    }
    if (this.el.layerPageNextBtn) {
      this.el.layerPageNextBtn.addEventListener('click', () => this.stepPage(1));
    }

    if (this.el.layerQuickJumpSelect) {
      this.el.layerQuickJumpSelect.addEventListener('change', (e) => {
        const raw = e.target.value;
        if (raw === '') return;
        const idx = Number(raw);
        e.target.value = '';
        e.target.blur();
        if (Number.isInteger(idx) && idx >= 0) {
          this.actions.setFocusLayer?.(idx);
        }
      });
    }
  }

  stepPage(delta) {
    const s = store.getState();
    const song = s.song;
    if (!song || song.layers.length <= 4) return;
    const layout = computeMultiGridLayout({
      totalLayers: song.layers.length,
      mode: s.layerGridMode,
      colsSetting: s.layerGridCols,
      page: s.layerGridPage,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440
    });
    if (layout.totalPages <= 1) return;
    const nextPage = (layout.currentPage + delta + layout.totalPages) % layout.totalPages;
    store.setState({ layerGridPage: nextPage }, null);
    this.applyGridLayout();
    if (this.containerEl) this.containerEl.scrollTop = 0;
  }

  populateQuickJump() {
    const sel = this.el.layerQuickJumpSelect;
    if (!sel) return;
    const song = store.getState().song;
    sel.innerHTML = '';
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = t('grid.quickJumpPlaceholder');
    sel.appendChild(ph);
    if (!song || !Array.isArray(song.layers)) return;
    song.layers.forEach((layer, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      const pitchTag = layer.pitched !== false && layer.pitch ? ` (${layer.pitch})` : '';
      const mutedTag = this.engine.isLayerAudible(idx) ? '' : ' [M]';
      opt.textContent = `#${idx + 1} ${layer.alias}${pitchTag}${mutedTag}`;
      sel.appendChild(opt);
    });
  }

  syncToolbarVisibility() {
    if (!this.el.layerGridToolbar) return;
    const s = store.getState();
    const shouldShow = Boolean(
      s.song &&
      !s.song.isFreePlay &&
      s.song.layers.length > 4 &&
      getEffectiveViewMode(s) === 'multi' &&
      s.focusLayer < 0 &&
      !s.homeViewActive &&
      !s.practiceActive &&
      !s.composerActive &&
      !s.phoneStudio &&
      !s.cleanMode
    );
    this.el.layerGridToolbar.classList.toggle('hidden', !shouldShow);
  }

  applyGridLayout() {
    const s = store.getState();
    const song = s.song;
    if (!song || this.cards.length === 0) {
      this.syncToolbarVisibility();
      return;
    }

    const total = song.layers.length;
    const useToolbarFilter = total > 4 && s.focusLayer < 0 && !s.phoneStudio;
    const audibleMask = total > 0 ? song.layers.map((_, i) => this.engine.isLayerAudible(i)) : [];
    const layout = computeMultiGridLayout({
      totalLayers: total,
      mode: useToolbarFilter ? s.layerGridMode : 'all',
      colsSetting: useToolbarFilter ? s.layerGridCols : 'auto',
      page: s.layerGridPage,
      audibleMask,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440
    });

    if (useToolbarFilter && layout.currentPage !== s.layerGridPage) {
      store.setState({ layerGridPage: layout.currentPage }, null);
    }

    this._visibleSet.clear();
    for (let i = 0; i < layout.visibleIndices.length; i++) {
      this._visibleSet.add(layout.visibleIndices[i]);
    }

    const visibleCount = layout.visibleIndices.length;
    this.containerEl.classList.toggle('many-layers', total > 4 && layout.mode !== 'paged' && visibleCount > 4);
    this.containerEl.classList.toggle('paged-layers', useToolbarFilter && layout.mode === 'paged');
    this.containerEl.classList.toggle('force-cols-2', useToolbarFilter && layout.colsSetting === '2');
    this.containerEl.classList.toggle('force-cols-3', useToolbarFilter && layout.colsSetting === '3');
    this.containerEl.classList.toggle('force-cols-4', useToolbarFilter && layout.colsSetting === '4');

    this.cards.forEach((cardObj, i) => {
      const hiddenByFilter = useToolbarFilter && !this._visibleSet.has(i);
      cardObj._gridFilteredOut = hiddenByFilter;
      cardObj.cardEl.classList.toggle('grid-filtered-out', hiddenByFilter);
    });

    if (this.el.layerGridModeGroup) {
      this.el.layerGridModeGroup.querySelectorAll('button[data-gmode]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.gmode === s.layerGridMode);
      });
    }
    if (this.el.layerGridColsGroup) {
      this.el.layerGridColsGroup.querySelectorAll('button[data-gcols]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.gcols === s.layerGridCols);
      });
    }
    if (this.el.layerGridPager) {
      const showPager = useToolbarFilter && layout.mode === 'paged';
      this.el.layerGridPager.classList.toggle('hidden', !showPager);
      if (this.el.layerPageLabel) {
        this.el.layerPageLabel.textContent = `${layout.currentPage + 1} / ${layout.totalPages}`;
        this.el.layerPageLabel.classList.remove('offpage-active');
      }
      if (this.el.layerPagePrevBtn) this.el.layerPagePrevBtn.disabled = layout.totalPages <= 1;
      if (this.el.layerPageNextBtn) this.el.layerPageNextBtn.disabled = layout.totalPages <= 1;
    }
    if (this.el.layerGridSummary) {
      this.el.layerGridSummary.textContent = t('grid.showingCount', {
        shown: visibleCount,
        total
      });
    }

    this.syncToolbarVisibility();
  }

  syncLiveActivity(layerIsActive, perfNow = 0) {
    if (!this.el.layerPageLabel || this.cards.length <= 4) return;
    const s = store.getState();
    if (s.layerGridMode !== 'paged' || s.focusLayer >= 0 || s.phoneStudio) return;
    if (perfNow - this._lastActivityCheckPerf < 220) return;
    this._lastActivityCheckPerf = perfNow;

    let offPageActive = false;
    for (let i = 0; i < this.cards.length; i++) {
      if (layerIsActive[i] && this.engine.isLayerAudible(i) && !this._visibleSet.has(i)) {
        offPageActive = true;
        break;
      }
    }
    this.el.layerPageLabel.classList.toggle('offpage-active', offPageActive);
  }

  getCardMaxDpr(layerCount = this.cards.length) {
    const safeMode = Boolean(store.getState().speakerSafeMode);
    if (safeMode || layerCount >= 6) return 1.25;
    if (layerCount >= 4) return 1.5;
    return 2;
  }

  refreshCanvasDpr() {
    if (this.cards.length === 0) return;
    const maxDpr = this.getCardMaxDpr(this.cards.length);
    for (const c of this.cards) {
      canvasManager.register(c.canvas, { maxDpr });
    }
  }

  destroyCards() {
    for (const c of this.cards) {
      canvasManager.unregister(c.canvas);
    }
    this.cards = [];
    this.containerEl.innerHTML = '';
  }

  build(song) {
    this.destroyCards();
    if (!song) return;

    this.containerEl.className = 'multi-grid';
    if (song.layers.length === 1) this.containerEl.classList.add('cols-1');
    else if (song.layers.length === 2) this.containerEl.classList.add('cols-2');
    else if (song.layers.length === 3) this.containerEl.classList.add('cols-3');

    const catalog = this.engine.getInstrumentCatalog();

    song.layers.forEach((layer, idx) => {
      const card = document.createElement('div');
      card.className = 'layer-card resting';
      card.style.setProperty('--layer-color', layer.color);
      const maxVol = getLayerMaxVol(layer);

      // Head
      const head = document.createElement('div');
      head.className = 'layer-head';

      const idWrap = document.createElement('div');
      idWrap.className = 'layer-id';

      const iconBadge = document.createElement('span');
      iconBadge.className = 'layer-icon-badge';
      iconBadge.title = `Icon: ${layer.icon}`;
      iconBadge.innerHTML = drawLayerIconBadgeSVG(layer.icon);

      const titleWrap = document.createElement('div');
      titleWrap.className = 'layer-title-wrap';

      const aliasEl = document.createElement('div');
      aliasEl.className = 'layer-alias';
      aliasEl.textContent = layer.alias;
      aliasEl.title = layer.alias;

      const subEl = document.createElement('div');
      subEl.className = 'layer-sub';

      const idxSpan = document.createElement('span');
      idxSpan.textContent = `#${idx + 1}`;

      const instSelect = document.createElement('select');
      instSelect.className = 'layer-inst-select';
      instSelect.title = 'Đổi nhạc cụ cho tầng này (có đề xuất phù hợp ở đầu danh sách)';
      instSelect.setAttribute('aria-label', `Nhạc cụ đàn #${idx + 1}`);
      const initialRecKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${isSongMultiPitch(song) ? 1 : 0}`;
      populateInstrumentSelect(instSelect, catalog, layer.name, { song, layerIndex: idx });

      const pitchSelect = document.createElement('select');
      pitchSelect.className = 'layer-pitch-select';
      pitchSelect.title = 'Đổi tông (Pitch) riêng cho đàn này';
      pitchSelect.setAttribute('aria-label', `Tông đàn #${idx + 1}`);
      populatePitchSelect(pitchSelect, layer.pitch);

      subEl.append(idxSpan, instSelect, pitchSelect);
      titleWrap.append(aliasEl);
      idWrap.append(iconBadge, titleWrap);

      const controls = document.createElement('div');
      controls.className = 'layer-controls';

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'mini-btn mute-btn';
      muteBtn.innerHTML = svgIcon('volumeOn', 14);
      muteBtn.title = 'Tắt / Bật tiếng đàn này';
      muteBtn.setAttribute('aria-label', `Tắt hoặc bật tiếng đàn #${idx + 1}`);

      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.className = `mini-btn solo-btn${song.layers.length <= 1 ? ' hidden' : ''}`;
      soloBtn.style.width = 'auto';
      soloBtn.style.padding = '0 7px';
      soloBtn.textContent = 'Solo';
      soloBtn.title = 'Chỉ nghe riêng đàn này';

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'mini-btn info-btn';
      infoBtn.innerHTML = svgIcon('info', 14);
      infoBtn.title = 'Thông tin layer';
      infoBtn.setAttribute('aria-label', `Thông tin tầng #${idx + 1}`);

      const mixerBtn = document.createElement('button');
      mixerBtn.type = 'button';
      mixerBtn.className = 'mini-btn mixer-btn';
      mixerBtn.innerHTML = svgIcon('sliders', 14);
      mixerBtn.title = 'Mix & Sustain';
      mixerBtn.setAttribute('aria-label', `Mở bộ trộn âm lượng và ngân cho tầng #${idx + 1}`);

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = `mini-btn focus-btn${song.layers.length === 1 ? ' hidden' : ''}`;
      focusBtn.innerHTML = svgIcon('expand', 14);
      focusBtn.title = `Xem riêng (${idx < 9 ? idx + 1 : 'số'})`;
      focusBtn.setAttribute('aria-label', `Xem riêng đàn #${idx + 1}`);

      const practiceBtn = document.createElement('button');
      practiceBtn.type = 'button';
      practiceBtn.className = `mini-btn practice-btn${song.isFreePlay ? ' hidden' : ''}`;
      practiceBtn.innerHTML = svgIcon('target', 14);
      practiceBtn.title = 'Luyện tập';
      practiceBtn.setAttribute('aria-label', `Luyện tập đàn #${idx + 1}`);

      controls.append(muteBtn, soloBtn, infoBtn, mixerBtn, focusBtn, practiceBtn);
      head.append(idWrap, controls);

      // Collapsible Mixer Row (expanded automatically for single-layer / Free Play, collapsed by default for multi-layer)
      const startExpanded = song.layers.length === 1;
      const volRow = document.createElement('div');
      volRow.className = `layer-vol-row${startExpanded ? '' : ' hidden'}`;
      mixerBtn.classList.toggle('active', startExpanded);

      const volIcon = document.createElement('span');
      volIcon.className = 'layer-vol-icon';
      volIcon.textContent = 'Vol';
      volIcon.title = `Âm lượng đàn này (0%–${maxVol}%)`;

      const volSlider = document.createElement('input');
      volSlider.type = 'range';
      volSlider.className = 'layer-vol-slider';
      volSlider.min = '0';
      volSlider.max = String(maxVol);
      volSlider.step = '1';
      volSlider.value = String(Math.round(layer.volume));
      volSlider.title = `Kéo chỉnh 0%–${maxVol}% · Nhấp đúp để đặt lại (${layer.defaultVolume}%)`;
      volSlider.setAttribute('aria-label', `Âm lượng đàn #${idx + 1}`);

      const volWrap = document.createElement('div');
      volWrap.className = 'layer-vol-input-wrap';
      volWrap.title = `Nhập trực tiếp giá trị 0–${maxVol}%`;

      const volNum = document.createElement('input');
      volNum.type = 'number';
      volNum.className = 'layer-vol-num';
      volNum.min = '0';
      volNum.max = String(maxVol);
      volNum.step = '1';
      volNum.value = String(Math.round(layer.volume));
      volNum.setAttribute('aria-label', `Phần trăm âm lượng đàn #${idx + 1}`);

      const volPct = document.createElement('span');
      volPct.className = 'layer-vol-pct';
      volPct.textContent = '%';

      volWrap.append(volNum, volPct);

      const sustainBtn = document.createElement('button');
      sustainBtn.type = 'button';
      sustainBtn.className = 'mini-btn h-btn sustain-btn';
      sustainBtn.style.width = 'auto';
      sustainBtn.style.padding = '0 7px';
      setButtonIconText(sustainBtn, 'sustain', 'Ngân', null, 13);
      sustainBtn.title = 'Bật/tắt chế độ ngân dài nốt';

      const volResetBtn = document.createElement('button');
      volResetBtn.type = 'button';
      volResetBtn.className = 'mini-btn layer-vol-reset';
      volResetBtn.innerHTML = svgIcon('reset', 13);
      volResetBtn.title = `Đặt lại đàn này về gốc (${layer.defaultName} · ${layer.defaultVolume}%)`;
      volResetBtn.setAttribute('aria-label', `Đặt lại đàn #${idx + 1} về mặc định`);

      const panWrap = document.createElement('div');
      panWrap.className = 'layer-pan-wrap';
      panWrap.title = 'Vị trí loa Trái–Giữa–Phải · Nhấp đúp để đặt lại';

      const panSlider = document.createElement('input');
      panSlider.type = 'range';
      panSlider.className = 'layer-pan-slider';
      panSlider.min = '-100';
      panSlider.max = '100';
      panSlider.step = '5';
      panSlider.value = String(Math.round(layer.pan ?? 0));
      panSlider.setAttribute('aria-label', `Cân bằng loa Trái Phải đàn #${idx + 1}`);

      const panVal = document.createElement('span');
      panVal.className = 'layer-pan-val';
      panVal.textContent = 'C';

      panWrap.append(panSlider, panVal);

      volRow.append(volIcon, volSlider, volWrap, sustainBtn, panWrap, volResetBtn);

      // Canvas wrap
      const canvasWrap = document.createElement('div');
      canvasWrap.className = 'canvas-wrap';
      const canvas = document.createElement('canvas');
      canvasWrap.appendChild(canvas);
      canvasManager.register(canvas, { maxDpr: this.getCardMaxDpr(song.layers.length) });

      card.append(head, subEl, volRow, canvasWrap);
      this.containerEl.appendChild(card);

      // Bind events
      instSelect.addEventListener('change', (e) => {
        const chosenOpt = e.target.selectedOptions?.[0];
        const suggestedPitch = chosenOpt?.dataset?.suggestedPitch || '';
        if (suggestedPitch) {
          this.actions.applyInstrumentRecommendation?.(idx, e.target.value, suggestedPitch);
        } else {
          this.actions.setLayerInstrument(idx, e.target.value);
        }
        e.target.blur();
      });
      pitchSelect.addEventListener('change', (e) => {
        this.actions.setLayerPitch?.(idx, e.target.value);
        e.target.blur();
      });
      sustainBtn.addEventListener('click', () => this.actions.toggleLayerSustain(idx));
      muteBtn.addEventListener('click', () => this.actions.toggleMute(idx));
      soloBtn.addEventListener('click', () => this.actions.toggleSolo(idx));
      infoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curSong = store.getState().song;
        const curLayer = curSong?.layers?.[idx];
        if (curLayer) {
          openLayerInfoPopover(infoBtn, {
            layer: curLayer,
            index: idx,
            songPitch: curSong.pitch,
            song: curSong,
            onApplyRecommendation: (instId, pitch) =>
              this.actions.applyInstrumentRecommendation?.(idx, instId, pitch)
          });
        }
      });
      mixerBtn.addEventListener('click', () => {
        const isNowHidden = volRow.classList.toggle('hidden');
        mixerBtn.classList.toggle('active', !isNowHidden);
      });
      focusBtn.addEventListener('click', () => this.actions.setFocusLayer?.(idx));
      practiceBtn.addEventListener('click', () => this.actions.openPractice?.(idx));
      let cardPointerDownPos = null;
      card.addEventListener('pointerdown', (e) => {
        cardPointerDownPos = { x: e.clientX, y: e.clientY };
      }, { passive: true });
      card.addEventListener('click', (e) => {
        if (e.target.closest('button, select, input, label')) return;
        if (cardPointerDownPos) {
          const moved = Math.hypot(e.clientX - cardPointerDownPos.x, e.clientY - cardPointerDownPos.y);
          cardPointerDownPos = null;
          if (moved > 10) return; // Ignore click fired after a vertical touch scroll
        }
        const s = store.getState();
        if (song.layers.length > 1 && s.focusLayer < 0 && !s.phoneStudio && !s.isRecording) {
          this.actions.setFocusLayer?.(idx);
        } else if (e.target.closest('.layer-head') && song.layers.length > 1) {
          this.actions.setFocusLayer?.(idx);
        }
      });
      volSlider.addEventListener('input', (e) => this.actions.setLayerVolume(idx, e.target.value));
      volSlider.addEventListener('dblclick', () => this.actions.setLayerVolume(idx, layer.defaultVolume));
      volNum.addEventListener('input', (e) => {
        if (e.target.value !== '') this.actions.setLayerVolume(idx, e.target.value);
      });
      volNum.addEventListener('blur', () => this.syncLayer(idx));
      volNum.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') volNum.blur();
      });
      panSlider.addEventListener('input', (e) => this.actions.setLayerPan(idx, e.target.value));
      panSlider.addEventListener('dblclick', () => this.actions.setLayerPan(idx, layer.defaultPan ?? 0));
      panVal.addEventListener('dblclick', () => this.actions.setLayerPan(idx, layer.defaultPan ?? 0));
      volResetBtn.addEventListener('click', () => this.actions.resetLayerToDefault(idx));

      const maps = this.interaction.getLayerMaps(idx);
      this.interaction.bindCanvas(canvas, () => idx, maps.liveHolds, maps.manualFlashes, {
        shouldDelegateToCard: () => {
          const s = store.getState();
          return Boolean(
            s.song &&
            s.song.layers.length > 1 &&
            s.focusLayer < 0 &&
            !s.phoneStudio &&
            !s.isRecording
          );
        }
      });

      this.cards.push({
        cardEl: card,
        aliasEl,
        instSelect,
        pitchSelect,
        sustainBtn,
        muteBtn,
        soloBtn,
        mixerBtn,
        focusBtn,
        practiceBtn,
        volRow,
        volSlider,
        volWrap,
        volNum,
        panSlider,
        panVal,
        volResetBtn,
        canvas,
        _recKey: initialRecKey
      });

      this.syncLayer(idx);
    });

    store.setState({ layerGridPage: 0 }, null);
    this.populateQuickJump();
    this.applyFocus();
    this.applyGridLayout();
    this.containerEl.classList.toggle('hidden', getEffectiveViewMode() !== 'multi');
  }

  applyFocus() {
    const f = store.getState().focusLayer;
    this.containerEl.classList.toggle('focus-mode', f >= 0);
    this.cards.forEach((cardObj, i) => {
      const isFocused = i === f;
      cardObj.cardEl.classList.toggle('focused', isFocused);
      cardObj.cardEl.classList.toggle('focus-hidden', f >= 0 && !isFocused);
      if (cardObj.focusBtn) {
        cardObj.focusBtn.classList.toggle('active', isFocused);
        cardObj.focusBtn.innerHTML = svgIcon(isFocused ? 'collapse' : 'expand', 14);
        cardObj.focusBtn.title = isFocused
          ? 'Quay lại xem tất cả các đàn (Esc / 0)'
          : `Xem riêng đàn này (phím ${i < 9 ? i + 1 : 'số'})`;
      }
      if (isFocused && cardObj.volRow && cardObj.mixerBtn) {
        cardObj.volRow.classList.remove('hidden');
        cardObj.mixerBtn.classList.add('active');
      }
    });
    this.applyGridLayout();
  }

  refreshInstrumentDropdowns() {
    const song = store.getState().song;
    if (!song) return;
    const catalog = this.engine.getInstrumentCatalog();
    const multiFlag = isSongMultiPitch(song) ? 1 : 0;
    song.layers.forEach((layer, idx) => {
      const cardObj = this.cards[idx];
      if (!cardObj) return;
      cardObj._recKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${multiFlag}`;
      populateInstrumentSelect(cardObj.instSelect, catalog, layer.name, { song, layerIndex: idx });
      cardObj.instSelect.classList.toggle(
        'changed',
        layer.name.toLowerCase() !== layer.defaultName.toLowerCase()
      );
    });
  }

  syncAll() {
    const song = store.getState().song;
    if (!song) return;
    for (let i = 0; i < song.layers.length; i++) {
      this.syncLayer(i);
    }
  }

  syncLayer(idx) {
    const song = store.getState().song;
    if (!song) return;
    const layer = song.layers[idx];
    const cardObj = this.cards[idx];
    if (!layer || !cardObj) return;

    const audible = this.engine.isLayerAudible(idx);
    cardObj.muteBtn.classList.toggle('m-on', layer.muted);
    cardObj.muteBtn.innerHTML = svgIcon(layer.muted ? 'volumeOff' : 'volumeOn', 14);
    cardObj.muteBtn.title = layer.muted ? 'Đang tắt tiếng — Bấm để mở lại' : 'Tắt tiếng đàn này';
    cardObj.soloBtn.classList.toggle('s-on', layer.solo);
    cardObj.cardEl.classList.toggle('muted-layer', !audible);

    const susOn = Boolean(layer.sustainEnabled);
    cardObj.sustainBtn.classList.toggle('h-on', susOn);
    cardObj.sustainBtn.title = susOn
      ? 'Chế độ ngân dài nốt: ĐANG BẬT — Bấm để tắt'
      : 'Chế độ ngân dài nốt: ĐANG TẮT — Bấm để bật';

    const vol = Math.round(layer.volume);
    cardObj.volSlider.value = String(vol);
    if (document.activeElement !== cardObj.volNum) {
      cardObj.volNum.value = String(vol);
    }
    cardObj.volWrap.classList.toggle('boosted', vol > 100);
    cardObj.volWrap.classList.toggle('zero', vol === 0);

    const isInstModified = layer.name.toLowerCase() !== layer.defaultName.toLowerCase();
    const recKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${isSongMultiPitch(song) ? 1 : 0}`;
    if (cardObj._recKey !== recKey) {
      cardObj._recKey = recKey;
      populateInstrumentSelect(
        cardObj.instSelect,
        this.engine.getInstrumentCatalog(),
        layer.name,
        { song, layerIndex: idx }
      );
    } else {
      const matchedVal = findMatchingSelectValue(cardObj.instSelect, layer.name);
      if (matchedVal) cardObj.instSelect.value = matchedVal;
    }
    cardObj.instSelect.classList.toggle('changed', isInstModified);
    cardObj.aliasEl.textContent = layer.alias;
    cardObj.aliasEl.title = layer.alias;

    const isPitchModified = Boolean(layer.defaultPitch && layer.pitch !== layer.defaultPitch);
    if (cardObj.pitchSelect) {
      const isPitched = layer.pitched !== false;
      cardObj.pitchSelect.disabled = !isPitched;
      cardObj.pitchSelect.classList.toggle('hidden', !isPitched);
      if (PITCH_NAMES.includes(layer.pitch)) {
        cardObj.pitchSelect.value = layer.pitch;
      }
      cardObj.pitchSelect.classList.toggle('changed', isPitchModified);
      cardObj.pitchSelect.title = isPitched
        ? `Tông đàn này: ${layer.pitch} (Gốc: ${layer.defaultPitch || layer.pitch})`
        : 'Nhạc cụ bộ gõ không đổi cao độ';
    }

    const pan = Math.round(layer.pan ?? 0);
    if (cardObj.panSlider) cardObj.panSlider.value = String(pan);
    if (cardObj.panVal) {
      cardObj.panVal.textContent = pan === 0 ? 'C' : (pan < 0 ? `L${Math.abs(pan)}` : `R${pan}`);
    }

    const anyModified =
      vol !== Math.round(layer.defaultVolume) ||
      pan !== Math.round(layer.defaultPan ?? 0) ||
      isInstModified ||
      isPitchModified ||
      layer.sustainEnabled !== layer.defaultSustainEnabled;
    cardObj.volResetBtn.classList.toggle('modified', anyModified);
    if (cardObj.mixerBtn) {
      cardObj.mixerBtn.classList.toggle('modified', anyModified);
    }
    cardObj.volResetBtn.title = anyModified
      ? `Đặt lại đàn này về gốc (${layer.defaultName} · ${layer.defaultVolume}% · ${layer.defaultSustainEnabled ? 'Ngân' : 'Ngắt'})`
      : `Đang ở thiết lập mặc định (${layer.defaultName} · ${layer.defaultVolume}%)`;
  }
}
