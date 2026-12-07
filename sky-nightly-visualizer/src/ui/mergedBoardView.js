/**
 * Merged Sky Nightly Board View + 2-way synced Legend Chips.
 */

import { isSongMultiPitch } from '../audio/instrumentRecommender.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { drawLayerIconBadgeSVG } from '../renderer/skyBoardRenderer.js';
import { store, getEffectiveViewMode } from '../state/store.js';
import {
  PITCH_NAMES,
  getLayerMaxVol,
  populateInstrumentSelect,
  populatePitchSelect,
  findMatchingSelectValue
} from './multiGridView.js';
import { svgIcon } from './icons.js';
import { openLayerInfoPopover } from './layerInfoPopover.js';

export class MergedBoardView {
  constructor(viewEl, canvasEl, legendEl, engine, interaction, actions) {
    this.viewEl = viewEl;
    this.canvasEl = canvasEl;
    this.legendEl = legendEl;
    this.engine = engine;
    this.interaction = interaction;
    this.actions = actions;
    this.chips = [];

    canvasManager.register(this.canvasEl);
    this.interaction.bindCanvas(
      this.canvasEl,
      () => {
        const song = store.getState().song;
        if (!song) return -1;
        const idx = song.layers.findIndex((_, i) => this.engine.isLayerAudible(i));
        return idx >= 0 ? idx : 0;
      },
      this.interaction.mergedLiveHolds,
      this.interaction.mergedManualFlashes
    );

    store.on('song:loaded', (song) => this.build(song));
    store.on('layer:updated', ({ index }) => this.syncChip(index));
    store.on('layers:reset', () => this.syncAll());
    store.on('samples:updated', () => this.refreshInstrumentDropdowns());
    store.on('view:changed', () => {
      this.viewEl.classList.toggle('hidden', getEffectiveViewMode() !== 'merged');
    });
  }

  build(song) {
    this.legendEl.innerHTML = '';
    this.chips = [];
    if (!song) return;

    const catalog = this.engine.getInstrumentCatalog();

    song.layers.forEach((layer, idx) => {
      const maxVol = getLayerMaxVol(layer);
      const chip = document.createElement('div');
      chip.className = 'legend-chip';
      chip.style.setProperty('--layer-color', layer.color);

      const badge = document.createElement('span');
      badge.className = 'layer-icon-badge';
      badge.style.width = '18px';
      badge.style.height = '18px';
      badge.innerHTML = drawLayerIconBadgeSVG(layer.icon);

      const nameEl = document.createElement('span');
      nameEl.className = 'chip-name';
      nameEl.textContent = layer.alias;
      nameEl.style.cursor = 'pointer';
      nameEl.title = `${layer.alias} — Bấm để xem riêng đàn này`;
      nameEl.addEventListener('click', () => this.actions.setFocusLayer?.(idx));

      const instSelect = document.createElement('select');
      instSelect.className = 'chip-inst-select';
      instSelect.title = 'Đổi nhạc cụ cho tầng này (có đề xuất phù hợp ở đầu danh sách)';
      instSelect.setAttribute('aria-label', `Nhạc cụ đàn #${idx + 1}`);
      const initialRecKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${isSongMultiPitch(song) ? 1 : 0}`;
      populateInstrumentSelect(instSelect, catalog, layer.name, { song, layerIndex: idx });

      const pitchSelect = document.createElement('select');
      pitchSelect.className = 'chip-pitch-select';
      pitchSelect.title = 'Đổi tông (Pitch) riêng cho đàn này';
      pitchSelect.setAttribute('aria-label', `Tông đàn #${idx + 1}`);
      populatePitchSelect(pitchSelect, layer.pitch);

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'mini-btn mute-btn';
      muteBtn.style.width = '22px';
      muteBtn.style.height = '19px';
      muteBtn.innerHTML = svgIcon('volumeOn', 13);
      muteBtn.title = 'Tắt / Bật tiếng đàn này';
      muteBtn.setAttribute('aria-label', `Tắt hoặc bật tiếng đàn #${idx + 1}`);

      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.className = 'mini-btn solo-btn';
      soloBtn.style.width = 'auto';
      soloBtn.style.padding = '0 5px';
      soloBtn.style.height = '19px';
      soloBtn.textContent = 'Solo';
      soloBtn.title = 'Chỉ nghe riêng đàn này';

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'mini-btn info-btn';
      infoBtn.style.width = '22px';
      infoBtn.style.height = '19px';
      infoBtn.innerHTML = svgIcon('info', 13);
      infoBtn.title = 'Thông tin layer';
      infoBtn.setAttribute('aria-label', `Thông tin tầng #${idx + 1}`);

      const startExpanded = song.layers.length === 1;
      const mixerBtn = document.createElement('button');
      mixerBtn.type = 'button';
      mixerBtn.className = `mini-btn mixer-btn${startExpanded ? ' active' : ''}`;
      mixerBtn.style.width = '22px';
      mixerBtn.style.height = '19px';
      mixerBtn.innerHTML = svgIcon('sliders', 13);
      mixerBtn.title = 'Mix & Sustain';
      mixerBtn.setAttribute('aria-label', `Mở bộ trộn tầng #${idx + 1}`);

      const volWrap = document.createElement('span');
      volWrap.className = `chip-vol-wrap${startExpanded ? '' : ' hidden'}`;

      const sustainBtn = document.createElement('button');
      sustainBtn.type = 'button';
      sustainBtn.className = 'mini-btn h-btn sustain-btn';
      sustainBtn.style.width = '22px';
      sustainBtn.style.height = '19px';
      sustainBtn.innerHTML = svgIcon('sustain', 13);
      sustainBtn.title = 'Bật/tắt ngân dài nốt';
      sustainBtn.setAttribute('aria-label', `Bật hoặc tắt ngân dài tầng #${idx + 1}`);

      const volSlider = document.createElement('input');
      volSlider.type = 'range';
      volSlider.className = 'chip-vol-slider';
      volSlider.min = '0';
      volSlider.max = String(maxVol);
      volSlider.step = '1';
      volSlider.value = String(Math.round(layer.volume));
      volSlider.title = `Chỉnh âm lượng 0%–${maxVol}% · Nhấp đúp để đặt lại (${layer.defaultVolume}%)`;
      volSlider.setAttribute('aria-label', `Âm lượng tầng #${idx + 1}`);

      const volVal = document.createElement('span');
      volVal.className = 'chip-vol-val';
      volVal.textContent = `${Math.round(layer.volume)}%`;
      volVal.title = `Nhấp đúp để đặt lại (${layer.defaultVolume}%)`;

      volWrap.append(sustainBtn, volSlider, volVal);
      chip.append(badge, nameEl, instSelect, pitchSelect, muteBtn, soloBtn, infoBtn, mixerBtn, volWrap);
      this.legendEl.appendChild(chip);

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
        const isNowHidden = volWrap.classList.toggle('hidden');
        mixerBtn.classList.toggle('active', !isNowHidden);
      });
      volSlider.addEventListener('input', (e) => this.actions.setLayerVolume(idx, e.target.value));
      volSlider.addEventListener('dblclick', () => this.actions.setLayerVolume(idx, layer.defaultVolume));
      volVal.addEventListener('dblclick', () => this.actions.setLayerVolume(idx, layer.defaultVolume));

      this.chips.push({
        chipEl: chip,
        nameEl,
        instSelect,
        pitchSelect,
        sustainBtn,
        muteBtn,
        soloBtn,
        mixerBtn,
        volWrap,
        volSlider,
        volVal,
        _recKey: initialRecKey
      });

      this.syncChip(idx);
    });

    this.viewEl.classList.toggle('hidden', getEffectiveViewMode() !== 'merged');
  }

  refreshInstrumentDropdowns() {
    const song = store.getState().song;
    if (!song) return;
    const catalog = this.engine.getInstrumentCatalog();
    const multiFlag = isSongMultiPitch(song) ? 1 : 0;
    song.layers.forEach((layer, idx) => {
      const chipObj = this.chips[idx];
      if (!chipObj) return;
      chipObj._recKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${multiFlag}`;
      populateInstrumentSelect(chipObj.instSelect, catalog, layer.name, { song, layerIndex: idx });
      chipObj.instSelect.classList.toggle(
        'changed',
        layer.name.toLowerCase() !== layer.defaultName.toLowerCase()
      );
    });
  }

  syncAll() {
    const song = store.getState().song;
    if (!song) return;
    for (let i = 0; i < song.layers.length; i++) {
      this.syncChip(i);
    }
  }

  syncChip(idx) {
    const song = store.getState().song;
    if (!song) return;
    const layer = song.layers[idx];
    const chipObj = this.chips[idx];
    if (!layer || !chipObj) return;

    const audible = this.engine.isLayerAudible(idx);
    chipObj.muteBtn.classList.toggle('m-on', layer.muted);
    chipObj.muteBtn.innerHTML = svgIcon(layer.muted ? 'volumeOff' : 'volumeOn', 13);
    chipObj.muteBtn.title = layer.muted ? 'Đang tắt tiếng — Bấm để mở lại' : 'Tắt tiếng đàn này';
    chipObj.soloBtn.classList.toggle('s-on', layer.solo);
    chipObj.chipEl.classList.toggle('muted-layer', !audible);

    const susOn = Boolean(layer.sustainEnabled);
    chipObj.sustainBtn.classList.toggle('h-on', susOn);
    chipObj.sustainBtn.title = susOn ? 'Ngân dài nốt: Bật' : 'Ngân dài nốt: Tắt';

    const vol = Math.round(layer.volume);
    chipObj.volSlider.value = String(vol);
    chipObj.volVal.textContent = `${vol}%`;
    chipObj.volVal.classList.toggle('boosted', vol > 100);
    chipObj.volVal.classList.toggle('zero', vol === 0);

    const isInstModified = layer.name.toLowerCase() !== layer.defaultName.toLowerCase();
    const isPitchModified = Boolean(layer.defaultPitch && layer.pitch !== layer.defaultPitch);
    if (chipObj.pitchSelect) {
      const isPitched = layer.pitched !== false;
      chipObj.pitchSelect.disabled = !isPitched;
      chipObj.pitchSelect.classList.toggle('hidden', !isPitched);
      if (PITCH_NAMES.includes(layer.pitch)) chipObj.pitchSelect.value = layer.pitch;
      chipObj.pitchSelect.classList.toggle('changed', isPitchModified);
    }
    const anyModified =
      vol !== Math.round(layer.defaultVolume) ||
      isInstModified ||
      isPitchModified ||
      layer.sustainEnabled !== layer.defaultSustainEnabled;
    if (chipObj.mixerBtn) chipObj.mixerBtn.classList.toggle('modified', anyModified);
    const recKey = `${layer.name}|${layer.pitch || song.pitch || 'C'}|${isSongMultiPitch(song) ? 1 : 0}`;
    if (chipObj._recKey !== recKey) {
      chipObj._recKey = recKey;
      populateInstrumentSelect(
        chipObj.instSelect,
        this.engine.getInstrumentCatalog(),
        layer.name,
        { song, layerIndex: idx }
      );
    } else {
      const matchedVal = findMatchingSelectValue(chipObj.instSelect, layer.name);
      if (matchedVal) chipObj.instSelect.value = matchedVal;
    }
    chipObj.instSelect.classList.toggle('changed', isInstModified);
    chipObj.nameEl.textContent = layer.alias;
    chipObj.nameEl.title = layer.alias;
  }
}
