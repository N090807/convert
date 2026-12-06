/**
 * Modern Web Platform Integration:
 * - Dynamic document <title> showing current song
 * - Dynamic <meta name="theme-color"> synced to active Sky theme
 * - Web Media Session API (hardware media keys, lock-screen & OS media controls)
 * 100% guarded for Node & unsupported browsers.
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { store } from '../state/store.js';

const APP_BASE_TITLE = 'Sky Nightly Visualizer';

export function initWebPlatformIntegration({ engine, playlist, actions }) {
  if (typeof document === 'undefined') return;

  const updateTitleAndMedia = () => {
    const s = store.getState();
    const song = s.song;

    if (!song) {
      document.title = APP_BASE_TITLE;
    } else if (song.isFreePlay) {
      document.title = `Đánh tự do — ${APP_BASE_TITLE}`;
    } else {
      document.title = `${song.name} — ${APP_BASE_TITLE}`;
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        const ms = navigator.mediaSession;
        if (!song || song.isFreePlay) {
          ms.playbackState = 'none';
          return;
        }
        const instList = [...new Set((song.layers || []).map((l) => l.name))].slice(0, 4).join(', ');
        if (typeof MediaMetadata !== 'undefined') {
          ms.metadata = new MediaMetadata({
            title: song.name || APP_BASE_TITLE,
            artist: instList || 'Sky Ensemble',
            album: `${APP_BASE_TITLE} · ${song.bpm} BPM`,
            artwork: [
              { src: './icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: './icon-512.png', sizes: '512x512', type: 'image/png' }
            ]
          });
        }
        ms.playbackState = engine.isPlaying ? 'playing' : 'paused';
      } catch (_) {}
    }
  };

  const updateThemeColorMeta = () => {
    const meta = document.getElementById('metaThemeColor');
    if (!meta) return;
    const s = store.getState();
    const theme = SKY_THEMES[s.themeId] || SKY_THEMES.night;
    const color = s.themeId === 'custom' ? (s.bgCustomTop || '#132044') : (theme.bgMid || '#0c1429');
    meta.setAttribute('content', color);
  };

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    const safeHandler = (action, fn) => {
      try { navigator.mediaSession.setActionHandler(action, fn); } catch (_) {}
    };
    safeHandler('play', () => actions.togglePlayPause?.(true));
    safeHandler('pause', () => {
      if (engine.isPlaying) actions.togglePlayPause?.(false);
    });
    safeHandler('seekbackward', (details) => {
      const off = (details?.seekOffset || 5) * 1000;
      if (store.getState().song) engine.seek(engine.getCurrentTimeMs() - off);
    });
    safeHandler('seekforward', (details) => {
      const off = (details?.seekOffset || 5) * 1000;
      if (store.getState().song) engine.seek(engine.getCurrentTimeMs() + off);
    });
    safeHandler('seekto', (details) => {
      if (store.getState().song && Number.isFinite(details?.seekTime)) {
        engine.seek(details.seekTime * 1000);
      }
    });
    safeHandler('previoustrack', () => playlist?.playPrev?.());
    safeHandler('nexttrack', () => playlist?.playNext?.(true));
  }

  store.on('song:loaded', updateTitleAndMedia);
  store.on('playback:state', updateTitleAndMedia);
  store.on('layer:updated', updateTitleAndMedia);
  store.on('settings:changed', updateThemeColorMeta);

  updateThemeColorMeta();
  updateTitleAndMedia();
}
