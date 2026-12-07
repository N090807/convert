/**
 * Song Library & Playlist Controller backed by IndexedDB ('sky-nightly-song-library').
 */

import { store } from '../state/store.js';
import {
  loadSongLibrary,
  saveSongToLibrary,
  deleteSongFromLibrary,
  clearSongLibrary,
  saveSettings
} from '../state/persistence.js';
import { showToast } from './toast.js';
import { svgIcon, setButtonIconText } from './icons.js';
import { positionSidebarFlyout } from './sidebarController.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { t } from '../i18n/index.js';

export class PlaylistController {
  constructor(el, actions) {
    this.el = el;
    this.actions = actions;
    this.bindEvents();
    store.on('lang:changed', () => this.render());
  }

  async init() {
    const items = await loadSongLibrary();
    store.setState({ playlist: items }, 'playlist:changed');
    this.render();
  }

  hasOpenPopover() {
    return isElementOpen(this.el.playlistPopover);
  }

  closePopover() {
    if (!this.el.playlistPopover) return;
    closeAnimated(this.el.playlistPopover, 145);
    if (this.el.playlistMenuBtn) this.el.playlistMenuBtn.setAttribute('aria-expanded', 'false');
  }

  bindEvents() {
    if (this.el.playlistMenuBtn) {
      this.el.playlistMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !isElementOpen(this.el.playlistPopover);
        this.actions.closeHeaderMenus?.();
        if (willOpen) {
          this.actions.closeMobileSidebar?.();
          openAnimated(this.el.playlistPopover);
          this.el.playlistMenuBtn.setAttribute('aria-expanded', 'true');
          this.render();
          positionSidebarFlyout(this.el.playlistMenuBtn, this.el.playlistPopover);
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
      const t = e.target;
      const inside = Boolean(this.el.playlistMenuBtn?.contains(t) || this.el.playlistPopover?.contains(t));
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

    if (this.el.playlistClearBtn) {
      this.el.playlistClearBtn.addEventListener('click', () => this.clearAll());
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

  async addOrUpdateSong({
    name,
    fileName,
    rawJson,
    lyrics = [],
    midiVariants = null,
    activeMidiStyle = 'enhanced'
  }) {
    const cleanFileKey = String(fileName || name || 'song').toLowerCase().replace(/\s+/g, '_');
    const id = midiVariants
      ? `midi::${cleanFileKey}`
      : `${name}::${fileName}`.toLowerCase().replace(/\s+/g, '_');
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
    await saveSongToLibrary(entry);
    const updated = await loadSongLibrary();
    store.setState({ playlist: updated, currentSongId: id }, 'playlist:changed');
    this.render();
    return id;
  }

  async updateCurrentSongMidiStyle(activeMidiStyle, rawJson, newName = null) {
    const { currentSongId, playlist } = store.getState();
    if (!currentSongId) return;
    const item = playlist.find((p) => p.id === currentSongId);
    if (!item) return;
    const cleanStyle = activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
    await saveSongToLibrary({
      ...item,
      name: newName || item.name,
      rawJson: rawJson || item.rawJson,
      activeMidiStyle: cleanStyle,
      updatedAt: item.updatedAt || Date.now()
    });
    const updated = await loadSongLibrary();
    store.setState({ playlist: updated }, 'playlist:changed');
    this.render();
  }

  async renameCurrentSong(newName, updatedRawJson = null, updatedMidiVariants = null) {
    const { currentSongId, playlist } = store.getState();
    if (!currentSongId || !newName) return;
    const item = playlist.find((p) => p.id === currentSongId);
    if (!item) return;
    await saveSongToLibrary({
      ...item,
      name: newName,
      rawJson: updatedRawJson || item.rawJson,
      midiVariants: updatedMidiVariants || item.midiVariants || null,
      updatedAt: Date.now()
    });
    const updated = await loadSongLibrary();
    store.setState({ playlist: updated }, 'playlist:changed');
    this.render();
  }

  async attachLyricsToCurrent(lyrics) {
    const { currentSongId, playlist } = store.getState();
    store.setState({ lyrics }, 'lyrics:changed');
    if (!currentSongId) return;
    const item = playlist.find((p) => p.id === currentSongId);
    if (!item) return;
    await saveSongToLibrary({ ...item, lyrics, updatedAt: Date.now() });
    const updated = await loadSongLibrary();
    store.setState({ playlist: updated }, 'playlist:changed');
  }

  async selectSong(id, autoPlay = false) {
    const item = store.getState().playlist.find((p) => p.id === id);
    if (!item) return;
    this.closePopover();
    const activeStyle = item.activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
    const targetJson = (item.midiVariants && item.midiVariants[activeStyle]) || item.rawJson;
    store.setState({ currentSongId: item.id, lyrics: item.lyrics || [] }, null);
    await this.actions.loadSkysheetData(targetJson, item.fileName || item.name, {
      skipLibrarySave: true,
      midiVariants: item.midiVariants || null,
      activeMidiStyle: activeStyle
    });
    this.render();
    if (autoPlay) {
      this.actions.togglePlayPause(true);
    }
  }

  async playPrev(autoPlay = true) {
    const { playlist, currentSongId } = store.getState();
    if (playlist.length <= 1) return false;
    const idx = playlist.findIndex((p) => p.id === currentSongId);
    const prevIdx = idx >= 0 ? (idx - 1 + playlist.length) % playlist.length : 0;
    await this.selectSong(playlist[prevIdx].id, autoPlay);
    return true;
  }

  async playNext(autoPlay = true) {
    const { playlist, currentSongId } = store.getState();
    if (playlist.length <= 1) return false;
    const idx = playlist.findIndex((p) => p.id === currentSongId);
    const nextIdx = idx >= 0 ? (idx + 1) % playlist.length : 0;
    await this.selectSong(playlist[nextIdx].id, autoPlay);
    return true;
  }

  async removeSong(id) {
    await deleteSongFromLibrary(id);
    const updated = await loadSongLibrary();
    const s = store.getState();
    store.setState({
      playlist: updated,
      currentSongId: s.currentSongId === id ? null : s.currentSongId
    }, 'playlist:changed');
    this.render();
  }

  async clearAll() {
    await clearSongLibrary();
    store.setState({ playlist: [], currentSongId: null }, 'playlist:changed');
    this.render();
  }

  render() {
    const { playlist, currentSongId, playlistAutoNext } = store.getState();
    if (this.el.sidebarPlaylistCount) {
      this.el.sidebarPlaylistCount.textContent = String(playlist.length);
    } else if (this.el.playlistMenuBtn) {
      setButtonIconText(this.el.playlistMenuBtn, 'list', `${t('nav.playlist')} (${playlist.length})`, 'chevronDown', 14);
    }
    if (this.el.playlistAutoNextChk) {
      this.el.playlistAutoNextChk.checked = playlistAutoNext;
    }
    if (!this.el.playlistList) return;
    this.el.playlistList.innerHTML = '';

    if (playlist.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'playlist-empty';
      empty.textContent = t('playlist.empty');
      this.el.playlistList.appendChild(empty);
      return;
    }

    for (const item of playlist) {
      const row = document.createElement('div');
      row.className = `playlist-item${item.id === currentSongId ? ' active' : ''}`;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'playlist-item-name';
      playBtn.textContent = item.name;
      playBtn.title = `${item.name} (${item.fileName || 'Skysheet'})`;
      playBtn.addEventListener('click', () => this.selectSong(item.id, true));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-btn playlist-del-btn';
      delBtn.innerHTML = svgIcon('close', 12);
      delBtn.title = t('common.remove');
      delBtn.setAttribute('aria-label', `${t('common.remove')} ${item.name}`);
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.removeSong(item.id);
      });

      row.append(playBtn, delBtn);
      this.el.playlistList.appendChild(row);
    }
  }
}
