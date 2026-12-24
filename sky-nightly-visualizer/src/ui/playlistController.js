/**
 * Unlimited Song Library & Playlist Controller backed by IndexedDB ('sky-nightly-song-library' v2).
 * Uses lightweight metadata in RAM + lazy per-song payload loading + windowed scroll rendering.
 */

import { store } from '../state/store.js';
import {
  loadSongLibrary,
  loadSongPayloadFromLibrary,
  saveSongToLibrary,
  saveSongsBatchToLibrary,
  updateSongMetaInLibrary,
  deleteSongFromLibrary,
  clearSongLibrary,
  saveSettings
} from '../state/persistence.js';
import { queryLibrary } from './libraryQuery.js';
import { showToast } from './toast.js';
import { setIcon, setButtonIconText } from './icons.js';
import { positionSidebarFlyout } from './sidebarController.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { t } from '../i18n/index.js';

const PAGE_CHUNK = 80;

function formatCompactDuration(ms) {
  const totalSec = Math.round((Number(ms) || 0) / 1000);
  if (totalSec <= 0) return '';
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function makeSongEntryId({ name, fileName, midiVariants }) {
  const cleanFileKey = String(fileName || name || 'song').toLowerCase().replace(/\s+/g, '_');
  return midiVariants
    ? `midi::${cleanFileKey}`
    : `${name}::${fileName}`.toLowerCase().replace(/\s+/g, '_');
}

export class PlaylistController {
  constructor(el, actions) {
    this.el = el;
    this.actions = actions;
    this.searchQuery = '';
    this.renderLimit = PAGE_CHUNK;
    this._filteredItems = [];
    this._renderedCount = 0;
    this._clearArmed = false;
    this._clearConfirmTimer = null;
    this.bindEvents();
    store.on('lang:changed', () => this.render());
  }

  async init(library) {
    const items = await (library ?? loadSongLibrary());
    store.setState({ playlist: items }, 'playlist:changed');
    this.render();
  }

  hasOpenPopover() {
    return isElementOpen(this.el.playlistPopover);
  }

  openPopover() {
    if (!this.el.playlistPopover) return;
    this.actions.closeHeaderMenus?.();
    this.actions.closeMobileSidebar?.();
    openAnimated(this.el.playlistPopover);
    if (this.el.playlistMenuBtn) this.el.playlistMenuBtn.setAttribute('aria-expanded', 'true');
    this.renderLimit = PAGE_CHUNK;
    this.render();
    positionSidebarFlyout(this.el.playlistMenuBtn, this.el.playlistPopover);
  }

  closePopover() {
    if (!this.el.playlistPopover) return;
    this.resetClearArmed();
    closeAnimated(this.el.playlistPopover, 145);
    if (this.el.playlistMenuBtn) this.el.playlistMenuBtn.setAttribute('aria-expanded', 'false');
  }

  resetClearArmed() {
    this._clearArmed = false;
    if (this._clearConfirmTimer) {
      clearTimeout(this._clearConfirmTimer);
      this._clearConfirmTimer = null;
    }
    if (this.el.playlistClearBtn) {
      this.el.playlistClearBtn.classList.remove('danger-armed');
      this.el.playlistClearBtn.textContent = t('common.clearAll');
    }
  }

  getVisibleItems() {
    const s = store.getState();
    return queryLibrary(s.playlist, {
      query: this.searchQuery,
      category: s.playlistCategory || 'all',
      sortBy: s.playlistSort || 'recent'
    });
  }

  bindEvents() {
    if (this.el.playlistMenuBtn) {
      this.el.playlistMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !isElementOpen(this.el.playlistPopover);
        this.actions.closeHeaderMenus?.();
        if (willOpen) {
          this.openPopover();
        }
      });
    }

    if (this.el.playlistPopover) {
      this.el.playlistPopover.addEventListener('click', (e) => {
        if (e.target.closest('label.menu-item')) {
          this.closePopover();
          return;
        }
        e.stopPropagation();
      });
    }

    document.addEventListener('click', (e) => {
      const target = e.target;
      const inside = Boolean(
        this.el.playlistMenuBtn?.contains(target) ||
        this.el.playlistPopover?.contains(target) ||
        this.el.emptyPlaylistBtn?.contains(target)
      );
      if (!inside) {
        this.closePopover();
      }
    });

    if (this.el.playlistAutoNextChk) {
      this.el.playlistAutoNextChk.checked = store.getState().playlistAutoNext;
      this.el.playlistAutoNextChk.addEventListener('change', () => {
        const val = this.el.playlistAutoNextChk.checked;
        store.setState({ playlistAutoNext: val }, null);
        saveSettings({ playlistAutoNext: val });
      });
    }

    if (this.el.playlistShuffleBtn) {
      this.el.playlistShuffleBtn.addEventListener('click', () => {
        const nextVal = !store.getState().playlistShuffle;
        store.setState({ playlistShuffle: nextVal }, null);
        saveSettings({ playlistShuffle: nextVal });
        this.syncHeaderControls();
      });
    }

    if (this.el.playlistSearchInput) {
      this.el.playlistSearchInput.addEventListener('input', () => {
        this.searchQuery = this.el.playlistSearchInput.value || '';
        this.renderLimit = PAGE_CHUNK;
        this.render();
      });
      this.el.playlistSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.searchQuery) {
          e.stopPropagation();
          this.searchQuery = '';
          this.el.playlistSearchInput.value = '';
          this.renderLimit = PAGE_CHUNK;
          this.render();
        }
      });
    }

    if (this.el.playlistSearchClearBtn) {
      this.el.playlistSearchClearBtn.addEventListener('click', () => {
        this.searchQuery = '';
        if (this.el.playlistSearchInput) {
          this.el.playlistSearchInput.value = '';
          this.el.playlistSearchInput.focus();
        }
        this.renderLimit = PAGE_CHUNK;
        this.render();
      });
    }

    if (this.el.playlistSortSelect) {
      this.el.playlistSortSelect.value = store.getState().playlistSort || 'recent';
      this.el.playlistSortSelect.addEventListener('change', () => {
        const nextSort = this.el.playlistSortSelect.value || 'recent';
        store.setState({ playlistSort: nextSort }, null);
        saveSettings({ playlistSort: nextSort });
        this.renderLimit = PAGE_CHUNK;
        this.render();
      });
    }

    if (this.el.playlistCategoryTabs) {
      this.el.playlistCategoryTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-pcat]');
        if (!btn) return;
        const cat = btn.dataset.pcat || 'all';
        store.setState({ playlistCategory: cat }, null);
        saveSettings({ playlistCategory: cat });
        this.renderLimit = PAGE_CHUNK;
        this.render();
      });
    }

    if (this.el.playlistList) {
      this.el.playlistList.addEventListener('scroll', () => {
        const listEl = this.el.playlistList;
        if (!listEl) return;
        if (this._renderedCount >= this._filteredItems.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 120) {
          this.renderLimit += PAGE_CHUNK;
          this.appendNextChunk();
        }
      }, { passive: true });
    }

    if (this.el.playlistClearBtn) {
      this.el.playlistClearBtn.addEventListener('click', () => {
        const items = store.getState().playlist;
        if (items.length === 0) return;
        if (items.length > 3 && !this._clearArmed) {
          this._clearArmed = true;
          this.el.playlistClearBtn.classList.add('danger-armed');
          this.el.playlistClearBtn.textContent = t('playlist.confirmClear');
          if (this._clearConfirmTimer) clearTimeout(this._clearConfirmTimer);
          this._clearConfirmTimer = setTimeout(() => this.resetClearArmed(), 3000);
          return;
        }
        this.resetClearArmed();
        this.clearAll();
      });
    }

    this.el.playlistMobileCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closePopover();
    });
    this.el.playlistMobileBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions.backToMobileSidebar?.();
    });
  }

  mergeMetaIntoState(metaEntries, nextCurrentSongId = undefined) {
    const incoming = Array.isArray(metaEntries) ? metaEntries.filter((m) => m && m.id) : [];
    const curState = store.getState();
    const byIdMap = new Map();
    for (const existing of curState.playlist) {
      if (existing && existing.id) byIdMap.set(existing.id, existing);
    }
    for (const meta of incoming) {
      byIdMap.set(meta.id, meta);
    }
    const merged = Array.from(byIdMap.values());
    merged.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const patch = { playlist: merged };
    if (nextCurrentSongId !== undefined) {
      patch.currentSongId = nextCurrentSongId;
    }
    store.setState(patch, 'playlist:changed');
    this.render();
  }

  async addOrUpdateSong({
    name,
    fileName,
    rawJson,
    lyrics = [],
    midiVariants = null,
    activeMidiStyle = 'enhanced'
  }) {
    const id = makeSongEntryId({ name, fileName, midiVariants });
    const entry = {
      id,
      name,
      fileName: fileName || name,
      rawJson,
      lyrics,
      midiVariants: midiVariants && typeof midiVariants === 'object' ? midiVariants : null,
      activeMidiStyle: activeMidiStyle === 'classic' ? 'classic' : 'enhanced',
      updatedAt: Date.now()
    };
    const savedMeta = await saveSongToLibrary(entry);
    if (savedMeta) {
      this.mergeMetaIntoState([savedMeta], id);
    }
    return id;
  }

  async addSongsBatch(entries = []) {
    const prepared = [];
    const baseNow = Date.now();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e) continue;
      const id = makeSongEntryId(e);
      prepared.push({
        id,
        name: e.name || 'Untitled',
        fileName: e.fileName || e.name || '',
        rawJson: e.rawJson,
        lyrics: Array.isArray(e.lyrics) ? e.lyrics : [],
        midiVariants: e.midiVariants && typeof e.midiVariants === 'object' ? e.midiVariants : null,
        activeMidiStyle: e.activeMidiStyle === 'classic' ? 'classic' : 'enhanced',
        updatedAt: baseNow - i
      });
    }
    if (prepared.length === 0) return [];
    const savedMetas = await saveSongsBatchToLibrary(prepared);
    if (savedMetas.length > 0) {
      this.mergeMetaIntoState(savedMetas);
    }
    return savedMetas;
  }

  async toggleFavorite(id) {
    const items = store.getState().playlist;
    const item = items.find((p) => p.id === id);
    if (!item) return;
    const nextFav = !item.favorite;
    const updatedMeta = await updateSongMetaInLibrary(id, { favorite: nextFav, keepUpdatedAt: true });
    const nextItem = updatedMeta || { ...item, favorite: nextFav };
    this.mergeMetaIntoState([nextItem]);
  }

  async updateCurrentSongMidiStyle(activeMidiStyle, rawJson, newName = null) {
    const { currentSongId, playlist: items } = store.getState();
    if (!currentSongId) return;
    const item = items.find((p) => p.id === currentSongId);
    if (!item) return;
    const cleanStyle = activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
    const savedMeta = await saveSongToLibrary({
      ...item,
      name: newName || item.name,
      rawJson: rawJson || undefined,
      activeMidiStyle: cleanStyle,
      updatedAt: item.updatedAt || Date.now()
    });
    if (savedMeta) this.mergeMetaIntoState([savedMeta]);
  }

  async renameCurrentSong(newName, updatedRawJson = null, updatedMidiVariants = null) {
    const { currentSongId, playlist: items } = store.getState();
    if (!currentSongId || !newName) return;
    const item = items.find((p) => p.id === currentSongId);
    if (!item) return;
    const savedMeta = await saveSongToLibrary({
      ...item,
      name: newName,
      rawJson: updatedRawJson !== null ? updatedRawJson : undefined,
      midiVariants: updatedMidiVariants !== null ? updatedMidiVariants : undefined,
      updatedAt: Date.now()
    });
    if (savedMeta) this.mergeMetaIntoState([savedMeta]);
  }

  async attachLyricsToCurrent(lyrics) {
    const { currentSongId, playlist: items } = store.getState();
    store.setState({ lyrics }, 'lyrics:changed');
    if (!currentSongId) return;
    const item = items.find((p) => p.id === currentSongId);
    if (!item) return;
    const savedMeta = await saveSongToLibrary({
      ...item,
      lyrics,
      updatedAt: Date.now()
    });
    if (savedMeta) this.mergeMetaIntoState([savedMeta]);
  }

  async selectSong(id, autoPlay = false) {
    const item = store.getState().playlist.find((p) => p.id === id);
    if (!item) return;
    this.closePopover();

    const activeStyle = item.activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
    let rawJson = item.rawJson || null;
    let midiVariants = item.midiVariants || null;
    let lyrics = Array.isArray(item.lyrics) ? item.lyrics : null;

    if (!rawJson && !midiVariants) {
      const payload = await loadSongPayloadFromLibrary(id);
      if (payload) {
        rawJson = payload.rawJson;
        midiVariants = payload.midiVariants;
        lyrics = payload.lyrics;
      }
    }

    const targetJson = (midiVariants && midiVariants[activeStyle]) || rawJson;
    if (!targetJson) {
      showToast(t('toast.readError', { source: ` (${item.name})`, msg: 'Missing song data' }), { type: 'error' });
      return;
    }

    store.setState({ currentSongId: item.id, lyrics: lyrics || [] }, null);
    await this.actions.loadSkysheetData(targetJson, item.fileName || item.name, {
      skipLibrarySave: true,
      midiVariants: midiVariants || null,
      activeMidiStyle: activeStyle
    });

    // Touch updatedAt in background so 'Recently opened' sort stays accurate
    const touchedNow = Date.now();
    updateSongMetaInLibrary(id, { updatedAt: touchedNow }).then((updatedMeta) => {
      if (updatedMeta) this.mergeMetaIntoState([updatedMeta]);
    }).catch(() => {});

    this.render();
    if (autoPlay) {
      this.actions.togglePlayPause(true);
    }
  }

  getPlaybackQueue() {
    const visible = this.getVisibleItems();
    if (visible.length > 0) return visible;
    return store.getState().playlist;
  }

  async playPrev(autoPlay = true) {
    const queue = this.getPlaybackQueue();
    const { currentSongId } = store.getState();
    if (queue.length <= 1) return false;
    const idx = queue.findIndex((p) => p.id === currentSongId);
    const prevIdx = idx >= 0 ? (idx - 1 + queue.length) % queue.length : 0;
    await this.selectSong(queue[prevIdx].id, autoPlay);
    return true;
  }

  async playNext(autoPlay = true) {
    const queue = this.getPlaybackQueue();
    const { currentSongId, playlistShuffle } = store.getState();
    if (queue.length <= 1) return false;
    const idx = queue.findIndex((p) => p.id === currentSongId);
    let nextIdx = idx >= 0 ? (idx + 1) % queue.length : 0;
    if (playlistShuffle && queue.length > 1) {
      let rand = Math.floor(Math.random() * (queue.length - 1));
      if (idx >= 0 && rand >= idx) rand += 1;
      nextIdx = rand % queue.length;
    }
    await this.selectSong(queue[nextIdx].id, autoPlay);
    return true;
  }

  async removeSong(id) {
    await deleteSongFromLibrary(id);
    const s = store.getState();
    const nextList = s.playlist.filter((p) => p.id !== id);
    store.setState({
      playlist: nextList,
      currentSongId: s.currentSongId === id ? null : s.currentSongId
    }, 'playlist:changed');
    this.render();
  }

  async clearAll() {
    await clearSongLibrary();
    store.setState({ playlist: [], currentSongId: null }, 'playlist:changed');
    this.render();
  }

  syncHeaderControls() {
    const s = store.getState();
    if (this.el.playlistAutoNextChk) {
      this.el.playlistAutoNextChk.checked = s.playlistAutoNext;
    }
    if (this.el.playlistShuffleBtn) {
      const shuf = Boolean(s.playlistShuffle);
      this.el.playlistShuffleBtn.classList.toggle('active', shuf);
      this.el.playlistShuffleBtn.setAttribute('aria-pressed', String(shuf));
    }
    if (this.el.playlistSortSelect) {
      this.el.playlistSortSelect.value = s.playlistSort || 'recent';
    }
    if (this.el.playlistSearchClearBtn) {
      this.el.playlistSearchClearBtn.classList.toggle('hidden', !this.searchQuery);
    }
    if (this.el.playlistCategoryTabs) {
      const activeCat = s.playlistCategory || 'all';
      this.el.playlistCategoryTabs.querySelectorAll('button[data-pcat]').forEach((btn) => {
        const isActive = btn.dataset.pcat === activeCat;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
      });
    }
  }

  buildPlaylistRow(item, currentSongId) {
    const row = document.createElement('div');
    row.className = `playlist-item${item.id === currentSongId ? ' active' : ''}`;

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'playlist-item-main';
    mainBtn.title = `${item.name}${item.fileName ? ` (${item.fileName})` : ''}`;

    const topRow = document.createElement('div');
    topRow.className = 'playlist-item-top';

    if (item.id === currentSongId) {
      const playingDot = document.createElement('span');
      playingDot.className = 'playlist-playing-dot';
      playingDot.setAttribute('aria-hidden', 'true');
      topRow.appendChild(playingDot);
    }

    const titleEl = document.createElement('span');
    titleEl.className = 'playlist-item-title';
    titleEl.textContent = item.name;
    topRow.appendChild(titleEl);

    const metaParts = [];
    const durText = formatCompactDuration(item.durationMs);
    if (durText) metaParts.push(durText);
    if (item.bpm > 0) metaParts.push(`${item.bpm} BPM`);
    if (item.pitch) metaParts.push(item.pitch);
    const layers = Number(item.layerCount) || 1;
    metaParts.push(`${layers} ${t('playlist.unitLayers')}`);

    const metaRow = document.createElement('div');
    metaRow.className = 'playlist-item-meta';

    const metaText = document.createElement('span');
    metaText.className = 'playlist-meta-text';
    metaText.textContent = metaParts.join(' · ');
    metaRow.appendChild(metaText);

    const srcBadge = document.createElement('span');
    srcBadge.className = `playlist-type-tag ${item.sourceType === 'midi' ? 'midi' : 'sheet'}`;
    srcBadge.textContent = item.sourceType === 'midi' ? 'MIDI' : 'SKY';
    metaRow.appendChild(srcBadge);

    if (item.hasLyrics) {
      const lrcBadge = document.createElement('span');
      lrcBadge.className = 'playlist-type-tag lrc';
      lrcBadge.textContent = 'LRC';
      metaRow.appendChild(lrcBadge);
    }

    mainBtn.append(topRow, metaRow);
    mainBtn.addEventListener('click', () => this.selectSong(item.id, true));

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = `mini-btn playlist-fav-btn${item.favorite ? ' active' : ''}`;
    setIcon(favBtn, item.favorite ? 'starFilled' : 'star', 13);
    favBtn.title = t('playlist.favToggle');
    favBtn.setAttribute('aria-label', `${t('playlist.favToggle')} ${item.name}`);
    favBtn.setAttribute('aria-pressed', String(Boolean(item.favorite)));
    favBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFavorite(item.id);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn playlist-del-btn';
    setIcon(delBtn, 'close', 12);
    delBtn.title = t('common.remove');
    delBtn.setAttribute('aria-label', `${t('common.remove')} ${item.name}`);
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.removeSong(item.id);
    });

    row.append(mainBtn, favBtn, delBtn);
    return row;
  }

  appendNextChunk() {
    if (!this.el.playlistList) return;
    const { currentSongId } = store.getState();
    const end = Math.min(this.renderLimit, this._filteredItems.length);
    if (end <= this._renderedCount) return;
    const frag = document.createDocumentFragment();
    for (let i = this._renderedCount; i < end; i++) {
      frag.appendChild(this.buildPlaylistRow(this._filteredItems[i], currentSongId));
    }
    this.el.playlistList.appendChild(frag);
    this._renderedCount = end;
  }

  render() {
    const s = store.getState();
    const allItems = s.playlist;
    const filtered = this.getVisibleItems();
    this._filteredItems = filtered;
    this._renderedCount = 0;

    if (this.el.sidebarPlaylistCount) {
      this.el.sidebarPlaylistCount.textContent = String(allItems.length);
    } else if (this.el.playlistMenuBtn) {
      setButtonIconText(this.el.playlistMenuBtn, 'list', `${t('nav.playlist')} (${allItems.length})`, 'chevronDown', 14);
    }
    if (this.el.emptyPlaylistCount) {
      this.el.emptyPlaylistCount.textContent = String(allItems.length);
    }
    if (this.el.playlistSummaryMeta) {
      this.el.playlistSummaryMeta.textContent =
        filtered.length === allItems.length
          ? t('playlist.countTotal', { count: allItems.length })
          : t('playlist.countFiltered', { shown: filtered.length, total: allItems.length });
    }
    if (this.el.playlistClearBtn && !this._clearArmed) {
      this.el.playlistClearBtn.textContent = t('common.clearAll');
      this.el.playlistClearBtn.disabled = allItems.length === 0;
    }

    this.syncHeaderControls();

    if (!this.el.playlistList) return;
    this.el.playlistList.replaceChildren();

    if (allItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'playlist-empty';
      empty.textContent = t('playlist.empty');
      this.el.playlistList.appendChild(empty);
    } else if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'playlist-empty';
      empty.textContent = t('playlist.noMatch');
      this.el.playlistList.appendChild(empty);
    } else {
      this.appendNextChunk();
    }

    if (this.hasOpenPopover()) {
      positionSidebarFlyout(this.el.playlistMenuBtn, this.el.playlistPopover);
    }
  }
}
