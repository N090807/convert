/**
 * Layer Info Popover:
 * Displays structured technical & musical metadata for any Sky layer
 * (selected Sky instrument, layout, pitch range, sustain capability, note stats,
 * volume/pan, and preserved original MIDI/track metadata).
 */

import { formatTime } from '../config/skyConstants.js';
import {
  getInstrumentDisplayName,
  getLayerPitchRangeLabel,
  isInstrumentSustainable,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import { isSongMultiPitch, recommendInstrumentsForLayer } from '../audio/instrumentRecommender.js';
import { svgIcon } from './icons.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { t } from '../i18n/index.js';

const ROLE_LABELS = {
  melody: 'Melody',
  bass: 'Bass',
  percussion: 'Percussion',
  inner: 'Harmony',
  solo: 'Solo'
};

let popoverEl = null;
let currentAnchor = null;
let boundGlobal = false;

function ensurePopoverEl() {
  if (popoverEl) return popoverEl;
  popoverEl = document.createElement('div');
  popoverEl.className = 'layer-info-popover hidden';
  popoverEl.setAttribute('role', 'dialog');
  popoverEl.setAttribute('aria-label', 'Thông tin layer');
  popoverEl.addEventListener('click', (e) => e.stopPropagation());
  document.body.appendChild(popoverEl);

  if (!boundGlobal) {
    boundGlobal = true;
    document.addEventListener('click', (e) => {
      if (!isElementOpen(popoverEl)) return;
      if (popoverEl.contains(e.target)) return;
      if (currentAnchor && currentAnchor.contains(e.target)) return;
      closeLayerInfoPopover();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isLayerInfoOpen()) {
        closeLayerInfoPopover();
      }
    });
    window.addEventListener('resize', () => {
      if (isLayerInfoOpen()) closeLayerInfoPopover();
    }, { passive: true });
  }
  return popoverEl;
}

export function isLayerInfoOpen() {
  return isElementOpen(popoverEl);
}

export function closeLayerInfoPopover(immediate = false) {
  if (popoverEl) {
    if (immediate) {
      popoverEl.classList.remove('ui-closing');
      popoverEl.classList.add('hidden');
    } else {
      closeAnimated(popoverEl, 145);
    }
  }
  if (currentAnchor) {
    currentAnchor.classList.remove('active');
    currentAnchor = null;
  }
}

function addRow(listEl, label, value, muted = false) {
  const row = document.createElement('div');
  row.className = 'layer-info-row';
  const k = document.createElement('span');
  k.className = 'layer-info-k';
  k.textContent = label;
  const v = document.createElement('span');
  v.className = 'layer-info-v' + (muted ? ' muted' : '');
  v.textContent = value;
  row.append(k, v);
  listEl.appendChild(row);
}

/**
 * Open or toggle the anchored Layer Info popover for a visualizer or composer layer.
 */
export function openLayerInfoPopover(anchorEl, payload, opts = {}) {
  if (typeof document === 'undefined' || !payload || !payload.layer) return;

  if (!opts.forceRefresh && isLayerInfoOpen() && currentAnchor === anchorEl) {
    closeLayerInfoPopover();
    return;
  }

  if (!opts.forceRefresh) {
    closeLayerInfoPopover(true);
  }
  const el = ensurePopoverEl();
  if (currentAnchor && currentAnchor !== anchorEl) {
    currentAnchor.classList.remove('active');
  }
  currentAnchor = anchorEl || null;
  currentAnchor?.classList.add('active');

  const {
    layer,
    index = 0,
    songPitch = 'C',
    columnSpanText = null,
    song = null,
    onApplyRecommendation = null
  } = payload;
  const instDisplay = getInstrumentDisplayName(layer.name);
  const builtin = resolveBuiltinInstrument(layer.name);
  const keyCount = builtin?.keyCount || 15;
  const shape = layer.boardShape || builtin?.shape || '3x5';
  const effPitch = layer.pitch || songPitch || 'C';
  const isPitched = layer.pitched !== false && (builtin ? builtin.pitched !== false : true);
  const rangeLabel = getLayerPitchRangeLabel(layer.name, effPitch);
  const canSustain = isInstrumentSustainable(layer.name);

  el.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'layer-info-head';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'layer-info-title-wrap';
  const dot = document.createElement('span');
  dot.className = 'layer-info-dot';
  dot.style.backgroundColor = layer.color || '#7dd3fc';
  const title = document.createElement('span');
  title.className = 'layer-info-title';
  title.textContent = `#${index + 1} · ${instDisplay}`;
  titleWrap.append(dot, title);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mini-btn';
  closeBtn.innerHTML = svgIcon('close', 13);
  closeBtn.title = t('common.close');
  closeBtn.setAttribute('aria-label', t('common.close'));
  closeBtn.addEventListener('click', () => closeLayerInfoPopover());

  head.append(titleWrap, closeBtn);
  el.appendChild(head);

  const body = document.createElement('div');
  body.className = 'layer-info-body';

  addRow(body, t('layerInfo.instrument'), `${instDisplay} (${shape.replace('x', '×')} · ${t('layerInfo.keysUnit', { count: keyCount })})`);

  if (isPitched) {
    const pitchChanged = layer.defaultPitch && layer.defaultPitch !== effPitch;
    addRow(body, t('layerInfo.pitchRange'), `${effPitch} · ${rangeLabel}${pitchChanged ? ` (${t('layerInfo.origPitch', { pitch: layer.defaultPitch })})` : ''}`);
  } else {
    addRow(body, t('layerInfo.pitchLabel'), rangeLabel, true);
  }

  const sustainText = canSustain
    ? t('layerInfo.sustainSupported', { state: layer.sustainEnabled !== false ? t('common.on') : t('common.off') })
    : t('layerInfo.sustainNone');
  addRow(body, t('layerInfo.sustain'), sustainText);

  const noteCount = Number.isFinite(layer.noteCount)
    ? layer.noteCount
    : (Array.isArray(layer.notes) ? layer.notes.length : 0);
  const heldCount = Number.isFinite(layer.heldCount)
    ? layer.heldCount
    : (Array.isArray(layer.notes) ? layer.notes.filter((n) => (n.holdCols || 1) >= 2).length : 0);
  const maxKey = Number.isFinite(layer.maxKeyUsed)
    ? layer.maxKeyUsed
    : (Array.isArray(layer.notes) && layer.notes.length > 0 ? Math.max(...layer.notes.map((n) => n.key || 0)) : 0);
  const noteDetail = heldCount > 0
    ? t('common.notesHeldCount', { count: noteCount, held: heldCount })
    : t('common.notesCount', { count: noteCount });
  addRow(body, t('layerInfo.notes'), noteCount > 0 ? `${noteDetail} · ${t('layerInfo.maxKey', { max: maxKey + 1, total: keyCount })}` : t('common.notesCount', { count: 0 }));

  if (columnSpanText) {
    addRow(body, t('layerInfo.colRange'), columnSpanText);
  } else if (layer.firstNoteMs !== null && layer.firstNoteMs !== undefined && layer.lastNoteMs !== null && layer.lastNoteMs !== undefined) {
    addRow(body, t('layerInfo.activeRange'), `${formatTime(layer.firstNoteMs)} – ${formatTime(layer.lastNoteMs)}`);
  }

  const pan = Math.round(layer.pan ?? 0);
  const panStr = pan === 0 ? 'Center' : (pan < 0 ? `L${Math.abs(pan)}` : `R${pan}`);
  const volStr = `${Math.round(layer.volume ?? 100)}%`;
  addRow(body, 'Mix', `Vol ${volStr} · Pan ${panStr}`);

  // Original source metadata (MIDI track / swapped instrument / custom alias)
  const midiSrc = layer.midiSource;
  const origInstDisplay = layer.defaultName ? getInstrumentDisplayName(layer.defaultName) : '';
  const hasSwappedInst = Boolean(origInstDisplay && origInstDisplay.toLowerCase() !== instDisplay.toLowerCase());
  const hasCustomAlias = Boolean(
    layer.sourceAlias &&
    layer.sourceAlias.toLowerCase() !== instDisplay.toLowerCase() &&
    layer.sourceAlias.toLowerCase() !== (layer.name || '').toLowerCase()
  );

  if (midiSrc || hasSwappedInst || hasCustomAlias) {
    const div = document.createElement('div');
    div.className = 'layer-info-divider';
    body.appendChild(div);

    if (midiSrc) {
      const parts = [];
      if (midiSrc.trackName) parts.push(midiSrc.trackName);
      if (midiSrc.channel > 0) parts.push(`Ch ${midiSrc.channel}`);
      if (midiSrc.role) parts.push(ROLE_LABELS[midiSrc.role] || midiSrc.role);
      if (midiSrc.split) parts.push(midiSrc.split);
      if (parts.length > 0) {
        addRow(body, t('layerInfo.midiSource'), parts.join(' · '), true);
      }
    } else if (hasCustomAlias) {
      addRow(body, t('layerInfo.origAlias'), layer.sourceAlias, true);
    }

    if (hasSwappedInst) {
      addRow(body, t('layerInfo.origInst'), origInstDisplay, true);
    }
  }

  // Instrument (+ pitch) recommendations
  if (song && typeof onApplyRecommendation === 'function') {
    const recs = recommendInstrumentsForLayer(song, index, 5);
    if (recs.length > 0) {
      const div = document.createElement('div');
      div.className = 'layer-info-divider';
      body.appendChild(div);

      const recSection = document.createElement('div');
      recSection.className = 'layer-rec-section';

      const recTitle = document.createElement('div');
      recTitle.className = 'layer-rec-title';
      recTitle.textContent = isSongMultiPitch(song)
        ? t('layerInfo.recMultiPitch')
        : t('layerInfo.recTitle');
      recSection.appendChild(recTitle);

      const recList = document.createElement('div');
      recList.className = 'layer-rec-list';

      for (const rec of recs) {
        const chipBtn = document.createElement('button');
        chipBtn.type = 'button';
        chipBtn.className = 'layer-rec-chip';
        chipBtn.title = rec.pitchChanged
          ? t('layerInfo.recTipPitch', { name: rec.displayName, pitch: rec.suggestedPitch })
          : t('layerInfo.recTip', { name: rec.displayName });

        const chipHead = document.createElement('span');
        chipHead.className = 'layer-rec-chip-head';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'layer-rec-name';
        nameSpan.textContent = rec.displayName;
        chipHead.appendChild(nameSpan);

        if (rec.pitchChanged) {
          const pitchBadge = document.createElement('span');
          pitchBadge.className = 'layer-rec-pitch';
          pitchBadge.textContent = t('common.pitchLabel', { pitch: rec.suggestedPitch });
          chipHead.appendChild(pitchBadge);
        }

        const reasonSpan = document.createElement('span');
        reasonSpan.className = 'layer-rec-reason';
        reasonSpan.textContent = rec.reasonLabel;

        chipBtn.append(chipHead, reasonSpan);
        chipBtn.addEventListener('click', () => {
          onApplyRecommendation(rec.id, rec.pitchChanged ? rec.suggestedPitch : null);
          const refreshedLayer = song.layers?.[index];
          if (refreshedLayer) {
            openLayerInfoPopover(anchorEl, {
              ...payload,
              layer: refreshedLayer,
              songPitch: song.pitch || songPitch
            }, { forceRefresh: true });
          }
        });
        recList.appendChild(chipBtn);
      }

      recSection.appendChild(recList);
      body.appendChild(recSection);
    }
  }

  el.appendChild(body);
  openAnimated(el);

  // Position smartly near anchorEl on desktop, or let CSS bottom-sheet handle <= 680px
  if (window.innerWidth > 680 && anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const popW = el.offsetWidth || 292;
    const popH = el.offsetHeight || 220;
    let left = rect.right - popW;
    if (left < 12) left = Math.min(window.innerWidth - popW - 12, rect.left);
    left = Math.max(12, Math.min(window.innerWidth - popW - 12, left));
    let top = rect.bottom + 6;
    if (top + popH > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popH - 6);
    }
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  } else {
    el.style.left = '';
    el.style.top = '';
  }
}
