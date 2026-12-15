/**
 * Lightweight Reactive State Store + EventBus.
 */

import { reportRuntimeError } from '../utils/errorBoundary.js';

export function createStore(initialState) {
  let state = { ...initialState };
  const listeners = new Map();

  function on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => off(event, handler);
  }

  function off(event, handler) {
    const set = listeners.get(event);
    if (set) set.delete(handler);
  }

  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload, state);
      } catch (err) {
        reportRuntimeError(`store:${event}`, err);
      }
    }
  }

  function getState() {
    return state;
  }

  function setState(patch, eventName = 'state:change', payload = null) {
    const nextPatch = typeof patch === 'function' ? patch(state) : patch;
    if (!nextPatch || typeof nextPatch !== 'object') return state;
    state = { ...state, ...nextPatch };
    if (eventName) {
      emit(eventName, payload !== null ? payload : state);
    }
    if (eventName !== 'state:change') {
      emit('state:change', state);
    }
    return state;
  }

  return {
    getState,
    setState,
    on,
    off,
    emit
  };
}

export const store = createStore({
  song: null,
  rawJson: null,
  sourceFileName: '',
  midiVariants: null,
  activeMidiStyle: 'enhanced',
  homeViewActive: true,
  lazyMidiBuffer: null,
  lazyMidiName: '',

  // Playback & audio studio
  isPlaying: false,
  playbackRate: 1.0,
  masterVolume: 1.0,
  reverbEnabled: true,
  reverbPreset: 'forest',
  reverbWet: 30,
  stereoAutoStage: true,
  transposeSemitones: 0,
  globalSustainEnabled: true,
  speakerSafeMode: true,
  hasReferenceWav: false,
  compareWavActive: false,

  // A-B Loop + progressive speed
  loopEnabled: false,
  loopA: null,
  loopB: null,
  loopSpeedStep: 0, // 0 | 0.05 | 0.1

  // View & visual effects
  viewMode: 'multi',
  layerGridMode: 'all',
  layerGridCols: 'auto',
  layerGridPage: 0,
  focusLayer: -1,
  practiceActive: false,
  practiceLayer: -1,
  practiceShowHints: true,
  sidebarCollapsed: false,
  composerActive: false,
  showApproach: true,
  themeId: 'night',
  bgSourceMode: 'random',
  bgBuiltinId: '',
  bgSlideshowSec: 30,
  bgUserCustomized: false,
  bgEffectUserCustomized: false,
  bgEffect: 'stars',
  bgEffectDensity: 100,
  bgEffectSpeed: 100,
  bgAudioReactive: true,
  bgCustomTop: '#132044',
  bgCustomBottom: '#050814',
  bgDim: 0,
  bgBlur: 0,
  uiAccentColor: '#7dd3fc',
  uiCardOpacity: 55,
  uiCardBlur: 0,
  uiCardRadius: 26,
  hasCustomWallpaper: false,
  particlesEnabled: true,
  spectrumEnabled: true,
  adaptBoardShape: true,
  cleanMode: false,
  isFullscreen: false,

  // Physical QWERTY 3x5 & Practice / Web MIDI
  keyboardLayout: 'yuiop',
  qwertyEnabled: false,
  qwertyTargetLayer: -1,
  showKeyLabels: false,
  practiceWaitMode: false,
  waitingKeys: [],
  midiConnected: false,
  midiDeviceName: '',

  // Phone Video Studio & Creator Pro
  phoneStudio: false,
  phoneRatio: '9-16',
  phoneCols: 'auto',
  phoneShowTitle: true,
  phoneShowProgress: true,
  phoneHideMuted: true,
  phoneShowBorder: true,
  phoneFontScale: 100,
  phoneBoardScale: 100,
  phoneCustomSubtitle: '',
  phonePanelCollapsed: false,
  videoResolution: '1080p',
  videoFps: 30,
  videoFormat: 'mp4',
  videoIntroSec: 2,
  videoIntroStyle: 'slide',
  videoOutroEnabled: true,
  hasCustomIntroImage: false,
  fpsLimit: 60,
  perfMode: 'auto',
  experimentalMode: false,
  experimentalSavedSnapshot: null,
  expHdrBloom: false,
  expStageSpectrum: false,
  expBgUltra: false,
  expAudioMaster: false,
  expHumanizer: false,
  expTelemetryHud: false,
  expConstellation: false,
  expAmbientGlow: false,
  expBodyResonance: false,
  concertTuningHz: 440,
  language: 'auto',
  lyrics: [],
  currentLyricText: '',

  // Playlist / Song Library
  playlist: [],
  currentSongId: null,
  playlistAutoNext: true,
  playlistShuffle: false,
  playlistSort: 'recent',
  playlistCategory: 'all',

  // Countdown & Video Recorder
  countdownSec: 3,
  isCountingDown: false,
  isRecording: false,
  recordingElapsedSec: 0,

  // Cached timeline bitmap
  timelineBitmap: null
});

/**
 * Resolve effective board layout view mode.
 * Single-layer / Solo songs always render in 'multi' card layout (preserving user's saved multi-layer viewMode preference).
 */
export function getEffectiveViewMode(state = store.getState()) {
  if (!state?.song || state.song.layers.length <= 1) return 'multi';
  return state.viewMode === 'merged' ? 'merged' : 'multi';
}
