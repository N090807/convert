/**
 * Application Bootstrap v3.0:
 * Connects Store, Persistence, Audio Studio, MIDI/LRC Parsers, Web MIDI,
 * Renderers (Particles/Spectrum/Board Shapes), Playlist & Creator Studio Pro.
 */

import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/phone-studio.css';
import './styles/fullscreen-hud.css';
import './styles/midi-studio.css';
import './styles/practice.css';

import {
  APPROACH_MS,
  HIT_FADE_MS,
  ACTIVITY_LOOKBACK_MS,
  ACTIVITY_LOOKAHEAD_MS,
  LAYER_VOL_MAX,
  PITCH_OFFSETS,
  REVERB_PRESETS,
  SKY_THEMES,
  createDemoSkysheet,
  createFreePlaySkysheet,
  getKeyboardLayout
} from './config/skyConstants.js';
import { isInstrumentSustainable, resolveBuiltinInstrument } from './config/instruments.js';
import { DEFAULT_ACCENT_RGB } from './config/palette.js';
import { store } from './state/store.js';
import { loadSettings, saveSettings } from './state/persistence.js';
import { parseSkysheet } from './parser/skysheetParser.js';
import { parseMidiBinary, parseMidiToSkysheet, parseLrc, findActiveLyric } from './parser/midiParser.js';
import {
  cleanFileBaseTitle,
  exportModifiedSkysheet,
  exportPureV5Skysheet,
  exportSplitLayersZip,
  isGenericSongTitle,
  sanitizeExportBaseName,
  triggerBlobDownload
} from './parser/skysheetExporter.js';
import { SkyAudioEngine } from './audio/audioEngine.js';
import { synthesizeMidiToMonoPcm } from './audio/midiWavAudit.js';
import { renderSongToWavBlob } from './audio/wavExporter.js';
import { WebMidiInput } from './audio/webMidiInput.js';
import { canvasManager } from './renderer/canvasManager.js';
import { StarfieldRenderer } from './renderer/starfieldRenderer.js';
import { renderSkyBoard } from './renderer/skyBoardRenderer.js';
import { renderTimeline } from './renderer/timelineRenderer.js';
import { drawSpectrumBar } from './renderer/effectsRenderer.js';

import { initToast, showToast } from './ui/toast.js';
import { BoardInteractionManager } from './ui/boardInteraction.js';
import { MultiGridView } from './ui/multiGridView.js';
import { MergedBoardView } from './ui/mergedBoardView.js';
import { HeaderController } from './ui/headerController.js';
import { PlaylistController } from './ui/playlistController.js';
import { TransportDock } from './ui/transportDock.js';
import { ShortcutsManager } from './ui/shortcutsManager.js';
import { MidiStudioModal } from './ui/midiStudioModal.js';
import { LayerFocusController } from './ui/layerFocusController.js';
import { AppearanceController } from './ui/appearanceModal.js';
import { PracticeStudioController } from './practice/practiceStudioController.js';

import { CountdownOverlay } from './studio/countdownOverlay.js';
import { YoutubeHudController } from './studio/youtubeHudController.js';
import { PhoneStudioController } from './studio/phoneStudioController.js';
import { VideoRecorder } from './studio/videoRecorder.js';

function gatherElements() {
  const byId = (id) => document.getElementById(id);
  return {
    skyWallpaper: byId('sky-wallpaper'),
    skyBg: byId('sky-bg'),
    dropOverlay: byId('dropOverlay'),
    toast: byId('toast'),
    countdownOverlay: byId('countdownOverlay'),
    countdownNumber: byId('countdownNumber'),
    countdownCaption: byId('countdownCaption'),
    countdownCancelBtn: byId('countdownCancelBtn'),
    recBadge: byId('recBadge'),
    recBadgeText: byId('recBadgeText'),
    recStopBtn: byId('recStopBtn'),
    exitCleanBtn: byId('exitCleanBtn'),

    songTitle: byId('songTitle'),
    songWelcomeHint: byId('songWelcomeHint'),
    songBadges: byId('songBadges'),
    metaBpm: byId('metaBpm'),
    metaPitch: byId('metaPitch'),
    metaLayers: byId('metaLayers'),
    metaNotes: byId('metaNotes'),
    audioStatus: byId('audioStatus'),

    freePlayHeaderBtn: byId('freePlayHeaderBtn'),
    practiceHeaderBtn: byId('practiceHeaderBtn'),
    fileMenuAnchor: byId('fileMenuAnchor'),
    fileMenuBtn: byId('fileMenuBtn'),
    fileMenuDropdown: byId('fileMenuDropdown'),
    loadDemoMenuBtn: byId('loadDemoMenuBtn'),
    clearCacheMenuBtn: byId('clearCacheMenuBtn'),
    cacheStatsLabel: byId('cacheStatsLabel'),
    jsonInput: byId('jsonInput'),
    lrcInput: byId('lrcInput'),
    sampleDirInput: byId('sampleDirInput'),
    openMidiStudioBtn: byId('openMidiStudioBtn'),
    openMidiStudioMenuBtn: byId('openMidiStudioMenuBtn'),
    emptyMidiStudioBtn: byId('emptyMidiStudioBtn'),
    exportJsonBtn: byId('exportJsonBtn'),
    exportV5Btn: byId('exportV5Btn'),
    exportLayersZipBtn: byId('exportLayersZipBtn'),
    exportWavBtn: byId('exportWavBtn'),

    midiStudioModal: byId('midiStudioModal'),
    midiStudioCloseBtn: byId('midiStudioCloseBtn'),
    midiDropCard: byId('midiDropCard'),
    midiSourceName: byId('midiSourceName'),
    midiSourceMeta: byId('midiSourceMeta'),
    midiStudioFileInput: byId('midiStudioFileInput'),
    midiAudioCard: byId('midiAudioCard'),
    midiAudioMeta: byId('midiAudioMeta'),
    midiAutoWavChk: byId('midiAutoWavChk'),
    midiPreviewWavBtn: byId('midiPreviewWavBtn'),
    midiModeCards: byId('midiModeCards'),
    midiPitchField: byId('midiPitchField'),
    midiPitchSelect: byId('midiPitchSelect'),
    midiSoloInstField: byId('midiSoloInstField'),
    midiSoloInstSelect: byId('midiSoloInstSelect'),
    midiPolyphonyField: byId('midiPolyphonyField'),
    midiPolyphonySelect: byId('midiPolyphonySelect'),
    midiMaxLayersField: byId('midiMaxLayersField'),
    midiMaxLayersSelect: byId('midiMaxLayersSelect'),
    midiSoftForteWrap: byId('midiSoftForteWrap'),
    midiSoftForteChk: byId('midiSoftForteChk'),
    midiUsePedalChk: byId('midiUsePedalChk'),
    midiAutoBalanceChk: byId('midiAutoBalanceChk'),
    midiTrackSelectAllBtn: byId('midiTrackSelectAllBtn'),
    midiTrackList: byId('midiTrackList'),
    midiAuditBadges: byId('midiAuditBadges'),
    midiLoadVisualizerBtn: byId('midiLoadVisualizerBtn'),
    midiDownloadHybridBtn: byId('midiDownloadHybridBtn'),
    midiDownloadV5Btn: byId('midiDownloadV5Btn'),
    midiDownloadZipBtn: byId('midiDownloadZipBtn'),

    playlistMenuAnchor: byId('playlistMenuAnchor'),
    playlistMenuBtn: byId('playlistMenuBtn'),
    playlistPopover: byId('playlistPopover'),
    playlistAutoNextChk: byId('playlistAutoNextChk'),
    playlistClearBtn: byId('playlistClearBtn'),
    playlistList: byId('playlistList'),

    viewToggleBtn: byId('viewToggleBtn'),
    presentMenuAnchor: byId('presentMenuAnchor'),
    presentMenuBtn: byId('presentMenuBtn'),
    presentMenuDropdown: byId('presentMenuDropdown'),
    settingsMenuAnchor: byId('settingsMenuAnchor'),
    settingsMenuBtn: byId('settingsMenuBtn'),
    settingsPopover: byId('settingsPopover'),
    settingsTabs: byId('settingsTabs'),
    settingsTabBasic: byId('settingsTabBasic'),
    settingsTabAdvanced: byId('settingsTabAdvanced'),
    appearanceHeaderBtn: byId('appearanceHeaderBtn'),
    appearanceDrawer: byId('appearanceDrawer'),
    appearanceCloseBtn: byId('appearanceCloseBtn'),
    appThemeSelect: byId('appThemeSelect'),
    bgCustomTopInput: byId('bgCustomTopInput'),
    bgCustomBottomInput: byId('bgCustomBottomInput'),
    bgWallpaperInput: byId('bgWallpaperInput'),
    bgWallpaperClearBtn: byId('bgWallpaperClearBtn'),
    bgDimSlider: byId('bgDimSlider'),
    bgDimVal: byId('bgDimVal'),
    bgBlurSlider: byId('bgBlurSlider'),
    bgBlurVal: byId('bgBlurVal'),
    bgEffectSelect: byId('bgEffectSelect'),
    bgDensitySlider: byId('bgDensitySlider'),
    bgDensityVal: byId('bgDensityVal'),
    bgSpeedSlider: byId('bgSpeedSlider'),
    bgSpeedVal: byId('bgSpeedVal'),
    bgReactiveChk: byId('bgReactiveChk'),
    uiAccentInput: byId('uiAccentInput'),
    uiAccentSwatches: byId('uiAccentSwatches'),
    uiOpacitySlider: byId('uiOpacitySlider'),
    uiOpacityVal: byId('uiOpacityVal'),
    uiBlurSlider: byId('uiBlurSlider'),
    uiBlurVal: byId('uiBlurVal'),
    uiRadiusSlider: byId('uiRadiusSlider'),
    uiRadiusVal: byId('uiRadiusVal'),
    uiResetAppearanceBtn: byId('uiResetAppearanceBtn'),
    helpModalBtn: byId('helpModalBtn'),
    helpModal: byId('helpModal'),
    helpModalCloseBtn: byId('helpModalCloseBtn'),
    helpModalOkBtn: byId('helpModalOkBtn'),
    sustainToggleChk: byId('sustainToggleChk'),
    stereoStageChk: byId('stereoStageChk'),
    reverbPresetSelect: byId('reverbPresetSelect'),
    reverbWetSlider: byId('reverbWetSlider'),
    reverbWetVal: byId('reverbWetVal'),
    transposeDownBtn: byId('transposeDownBtn'),
    transposeLabel: byId('transposeLabel'),
    transposeUpBtn: byId('transposeUpBtn'),
    themeSelect: byId('themeSelect'),
    approachToggleChk: byId('approachToggleChk'),
    particlesChk: byId('particlesChk'),
    spectrumChk: byId('spectrumChk'),
    adaptShapeChk: byId('adaptShapeChk'),
    keyboardLayoutSelect: byId('keyboardLayoutSelect'),
    qwertyToggleChk: byId('qwertyToggleChk'),
    showKeyLabelsChk: byId('showKeyLabelsChk'),
    practiceWaitChk: byId('practiceWaitChk'),
    qwertyLayerSelect: byId('qwertyLayerSelect'),
    midiStatusLabel: byId('midiStatusLabel'),
    connectMidiBtn: byId('connectMidiBtn'),
    loopStepGroup: byId('loopStepGroup'),
    countdownSegGroup: byId('countdownSegGroup'),

    phoneStudioBtn: byId('phoneStudioBtn'),
    cleanModeBtn: byId('cleanModeBtn'),
    fullscreenBtn: byId('fullscreenBtn'),

    emptyState: byId('emptyState'),
    emptyDemoBtn: byId('emptyDemoBtn'),
    emptyFreePlayBtn: byId('emptyFreePlayBtn'),
    emptyHelpBtn: byId('emptyHelpBtn'),
    focusBar: byId('focusBar'),
    focusPrevBtn: byId('focusPrevBtn'),
    focusLabel: byId('focusLabel'),
    focusNextBtn: byId('focusNextBtn'),
    focusSoloBtn: byId('focusSoloBtn'),
    focusPracticeBtn: byId('focusPracticeBtn'),
    focusExitBtn: byId('focusExitBtn'),
    multiGrid: byId('multiGrid'),
    mergedView: byId('mergedView'),
    mergedCanvas: byId('mergedCanvas'),
    mergedLegend: byId('mergedLegend'),
    practiceStudio: byId('practiceStudio'),
    practiceLayerSelect: byId('practiceLayerSelect'),
    practiceModeGroup: byId('practiceModeGroup'),
    practiceSpeedWrap: byId('practiceSpeedWrap'),
    practiceSpeedSelect: byId('practiceSpeedSelect'),
    practiceSelfPlayWrap: byId('practiceSelfPlayWrap'),
    practiceSelfPlayChk: byId('practiceSelfPlayChk'),
    practiceExitBtn: byId('practiceExitBtn'),
    practiceStripCanvas: byId('practiceStripCanvas'),
    practiceSongName: byId('practiceSongName'),
    practiceLayerName: byId('practiceLayerName'),
    practiceInstName: byId('practiceInstName'),
    practiceProgressLabel: byId('practiceProgressLabel'),
    practiceProgressFill: byId('practiceProgressFill'),
    practiceAccuracy: byId('practiceAccuracy'),
    practiceStreak: byId('practiceStreak'),
    practiceCorrect: byId('practiceCorrect'),
    practiceWrong: byId('practiceWrong'),
    practiceFeedback: byId('practiceFeedback'),
    practicePrevBtn: byId('practicePrevBtn'),
    practiceNextBtn: byId('practiceNextBtn'),
    practiceResetStatsBtn: byId('practiceResetStatsBtn'),
    practiceBoardCanvas: byId('practiceBoardCanvas'),

    controlsDock: byId('controlsDock'),
    freePlayBar: byId('freePlayBar'),
    freePlayPitchDownBtn: byId('freePlayPitchDownBtn'),
    freePlayPitchLabel: byId('freePlayPitchLabel'),
    freePlayPitchUpBtn: byId('freePlayPitchUpBtn'),
    freePlayRecBtn: byId('freePlayRecBtn'),
    freePlayStudioBtn: byId('freePlayStudioBtn'),
    freePlayDemoBtn: byId('freePlayDemoBtn'),
    playbackTransportGroup: byId('playbackTransportGroup'),
    timelineWrap: byId('timelineWrap'),
    timelineCanvas: byId('timelineCanvas'),
    timelineTooltip: byId('timelineTooltip'),
    currentTimeLabel: byId('currentTimeLabel'),
    totalTimeLabel: byId('totalTimeLabel'),
    playPauseBtn: byId('playPauseBtn'),
    restartBtn: byId('restartBtn'),
    back5Btn: byId('back5Btn'),
    fwd5Btn: byId('fwd5Btn'),
    loopDrawerBtn: byId('loopDrawerBtn'),
    compareWavBtn: byId('compareWavBtn'),
    abLoopDrawer: byId('abLoopDrawer'),
    loopABtn: byId('loopABtn'),
    loopBBtn: byId('loopBBtn'),
    loopToggleBtn: byId('loopToggleBtn'),
    loopClearBtn: byId('loopClearBtn'),
    loopRangeLabel: byId('loopRangeLabel'),
    speedGroup: byId('speedGroup'),
    speedSelect: byId('speedSelect'),
    resetMixBtn: byId('resetMixBtn'),
    masterVol: byId('masterVol'),
    masterVolLabel: byId('masterVolLabel'),

    phoneTopBanner: byId('phoneTopBanner'),
    phoneSongTitle: byId('phoneSongTitle'),
    phoneSongSub: byId('phoneSongSub'),
    phoneSpectrumCanvas: byId('phoneSpectrumCanvas'),
    phoneLyricLine: byId('phoneLyricLine'),
    phoneMiniProgress: byId('phoneMiniProgress'),
    phoneProgressFill: byId('phoneProgressFill'),
    phoneProgressTime: byId('phoneProgressTime'),
    phoneStudioPanel: byId('phoneStudioPanel'),
    phoneCloseBtn: byId('phoneCloseBtn'),
    phoneRatioGroup: byId('phoneRatioGroup'),
    phoneColsGroup: byId('phoneColsGroup'),
    phoneViewBtn: byId('phoneViewBtn'),
    phoneThemeSelect: byId('phoneThemeSelect'),
    phoneQuickSolo: byId('phoneQuickSolo'),
    phoneShowTitle: byId('phoneShowTitle'),
    phoneShowProgress: byId('phoneShowProgress'),
    phoneHideMuted: byId('phoneHideMuted'),
    phoneShowBorder: byId('phoneShowBorder'),
    phoneSafeZoneChk: byId('phoneSafeZoneChk'),
    phoneResGroup: byId('phoneResGroup'),
    phoneCountdownGroup: byId('phoneCountdownGroup'),
    phoneRecStartBtn: byId('phoneRecStartBtn'),
    phoneRecordWebmBtn: byId('phoneRecordWebmBtn'),
    phoneFsBtn: byId('phoneFsBtn'),

    ytHud: byId('ytHud'),
    ytTimelineBar: byId('ytTimelineBar'),
    ytTimelineFill: byId('ytTimelineFill'),
    ytPlayPauseBtn: byId('ytPlayPauseBtn'),
    ytRestartBtn: byId('ytRestartBtn'),
    ytBack5Btn: byId('ytBack5Btn'),
    ytFwd5Btn: byId('ytFwd5Btn'),
    ytTimeText: byId('ytTimeText'),
    ytTitleChip: byId('ytTitleChip'),
    ytViewBtn: byId('ytViewBtn'),
    ytPhoneBtn: byId('ytPhoneBtn'),
    ytExitFsBtn: byId('ytExitFsBtn'),
    ytCenterFlash: byId('ytCenterFlash')
  };
}

function applyThemeToDocument(themeId, starfield) {
  const theme = SKY_THEMES[themeId] || SKY_THEMES.night;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--bg-top', theme.bgTop);
  rootStyle.setProperty('--bg-mid', theme.bgMid);
  rootStyle.setProperty('--bg-deep', theme.bgDeep);
  starfield.setTheme(theme.id);
}

function bootstrap() {
  const el = gatherElements();
  initToast(el.toast);

  const saved = loadSettings();
  store.setState({
    viewMode: saved.viewMode,
    showApproach: saved.showApproach,
    globalSustainEnabled: saved.globalSustainEnabled,
    reverbEnabled: saved.reverbPreset !== 'off',
    reverbPreset: saved.reverbPreset,
    reverbWet: saved.reverbWet,
    stereoAutoStage: saved.stereoAutoStage,
    transposeSemitones: saved.transposeSemitones,
    masterVolume: saved.masterVolume,
    playbackRate: saved.playbackRate,
    themeId: saved.themeId,
    bgEffect: saved.bgEffect,
    bgEffectDensity: saved.bgEffectDensity,
    bgEffectSpeed: saved.bgEffectSpeed,
    bgAudioReactive: saved.bgAudioReactive,
    bgCustomTop: saved.bgCustomTop,
    bgCustomBottom: saved.bgCustomBottom,
    bgDim: saved.bgDim,
    bgBlur: saved.bgBlur,
    uiAccentColor: saved.uiAccentColor,
    uiCardOpacity: saved.uiCardOpacity,
    uiCardBlur: saved.uiCardBlur,
    uiCardRadius: saved.uiCardRadius,
    particlesEnabled: saved.particlesEnabled,
    spectrumEnabled: saved.spectrumEnabled,
    adaptBoardShape: saved.adaptBoardShape,
    keyboardLayout: saved.keyboardLayout,
    qwertyEnabled: saved.qwertyEnabled,
    showKeyLabels: saved.showKeyLabels,
    practiceWaitMode: saved.practiceWaitMode,
    loopSpeedStep: saved.loopSpeedStep,
    playlistAutoNext: saved.playlistAutoNext,
    phoneRatio: saved.phoneRatio,
    phoneCols: saved.phoneCols,
    phoneShowTitle: saved.phoneShowTitle,
    phoneShowProgress: saved.phoneShowProgress,
    phoneHideMuted: saved.phoneHideMuted,
    phoneShowBorder: saved.phoneShowBorder,
    phoneSafeZone: saved.phoneSafeZone,
    videoResolution: saved.videoResolution,
    countdownSec: saved.countdownSec
  }, null);

  const engine = new SkyAudioEngine();
  engine.setMasterVolume(saved.masterVolume);
  engine.setPlaybackRate(saved.playbackRate);
  engine.setGlobalSustain(saved.globalSustainEnabled);
  engine.setReverbPreset(saved.reverbPreset, saved.reverbWet);
  engine.setStereoAutoStage(saved.stereoAutoStage);
  engine.setTranspose(saved.transposeSemitones);
  engine.setPracticeWaitMode(saved.practiceWaitMode, -1);

  const starfield = new StarfieldRenderer(el.skyBg);
  applyThemeToDocument(saved.themeId, starfield);

  const interaction = new BoardInteractionManager(engine);
  const webMidi = new WebMidiInput(engine, interaction);

  let cacheRestorePromise = null;
  const ensureCachedSamplesRestored = async () => {
    if (cacheRestorePromise) return cacheRestorePromise;
    cacheRestorePromise = (async () => {
      try {
        const res = await engine.restoreCachedSamples();
        if (res.decodedCount > 0) {
          store.emit('samples:updated');
          showToast(`Đã khôi phục ${res.decodedCount} audio sample từ bộ nhớ đệm (${res.instrumentsFound.length} nhạc cụ)`);
        }
      } catch (_) {}
    })();
    return cacheRestorePromise;
  };

  let header = null;
  let playlist = null;
  let midiStudio = null;
  let practice = null;
  let appearance = null;

  const actions = {
    closeHeaderMenus() {
      header?.closeAllMenus();
      appearance?.close();
    },

    closePlaylistPopover() {
      playlist?.closePopover();
    },

    hasOpenPlaylistPopover() {
      return playlist?.hasOpenPopover() || false;
    },

    async loadSkysheetData(jsonObj, sourceLabel, opts = {}) {
      try {
        const parsed = parseSkysheet(jsonObj);
        const sourceFileName = sourceLabel && sourceLabel !== 'default' ? sourceLabel : parsed.name;
        if (sourceLabel && sourceLabel !== 'default' && sourceLabel !== 'freeplay' && isGenericSongTitle(parsed.name)) {
          const rescued = cleanFileBaseTitle(sourceLabel);
          if (rescued && !isGenericSongTitle(rescued)) {
            parsed.name = rescued;
          }
        }
        engine.loadSong(parsed);
        engine.setReferenceWavPcm(opts.referenceWav || null);

        // Preserve user's chosen reverb preset unless song disables reverb explicitly
        if (!parsed.reverb && store.getState().reverbPreset !== 'off') {
          engine.setReverb(false);
          store.setState({ reverbEnabled: false }, null);
        } else {
          engine.setReverb(store.getState().reverbPreset !== 'off');
          store.setState({ reverbEnabled: store.getState().reverbPreset !== 'off' }, null);
        }

        store.setState({
          rawJson: jsonObj,
          sourceFileName,
          song: parsed,
          focusLayer: -1,
          waitingKeys: [],
          currentLyricText: '',
          hasReferenceWav: engine.hasReferenceWav(),
          compareWavActive: false
        }, 'song:loaded', parsed);
        store.emit('compareWav:changed', {
          hasReferenceWav: engine.hasReferenceWav(),
          compareWavActive: false
        });

        if (!opts.skipLibrarySave && playlist && sourceLabel !== 'default') {
          await playlist.addOrUpdateSong({
            name: parsed.name,
            fileName: sourceFileName,
            rawJson: jsonObj,
            lyrics: store.getState().lyrics
          });
        }

        store.emit('settings:changed', store.getState());

        if (!opts.silentToast) {
          const heldInfo = parsed.heldNoteCount > 0 ? ` · ${parsed.heldNoteCount} nốt ngân` : '';
          showToast(`Đã mở: ${parsed.name} (${parsed.layers.length} nhạc cụ · ${parsed.notes.length} nốt${heldInfo})`);
        }

        if (location.protocol !== 'file:') {
          const instNames = parsed.layers.map((l) => l.name);
          const fetched = await engine.autoFetchSamples(instNames);
          store.emit('samples:updated');
          if (fetched > 0) {
            showToast(`Đã nạp mẫu âm thanh chuẩn cho ${fetched} nhạc cụ`);
          }
        }
      } catch (err) {
        console.error(err);
        showToast(`Lỗi đọc tệp${sourceLabel ? ` (${sourceLabel})` : ''}: ${err.message}`, { duration: 4000, type: 'error' });
      }
    },

    openMidiStudio() {
      midiStudio?.open();
    },

    async handleSingleMusicFile(file, loadImmediately = true) {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.lrc')) {
        await actions.handleLrcFile(file);
        return null;
      }
      if (lowerName.endsWith('.mid') || lowerName.endsWith('.midi')) {
        const arr = await file.arrayBuffer();
        const opts = midiStudio ? midiStudio.getDefaultOptions() : {};
        const parsedMidi = parseMidiBinary(arr, file.name, { usePedal: opts.usePedal !== false });
        const jsonObj = parseMidiToSkysheet(arr, file.name, { ...opts, _preParsed: parsedMidi });
        if (loadImmediately) {
          let referenceWav = null;
          try {
            referenceWav = synthesizeMidiToMonoPcm(parsedMidi);
          } catch (_) {}
          await actions.loadSkysheetData(jsonObj, file.name, { referenceWav });
        } else if (playlist) {
          const parsed = parseSkysheet(jsonObj);
          await playlist.addOrUpdateSong({ name: parsed.name, fileName: file.name, rawJson: jsonObj });
        }
        return jsonObj;
      }
      const text = await file.text();
      const data = JSON.parse(text);
      if (loadImmediately) {
        await actions.loadSkysheetData(data, file.name);
      } else if (playlist) {
        const parsed = parseSkysheet(data);
        await playlist.addOrUpdateSong({ name: parsed.name, fileName: file.name, rawJson: data });
      }
      return data;
    },

    async handleMultipleFiles(fileList) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;

      // Interactive MIDI Studio trigger: single .mid file (optionally dropped together with a reference .wav/.mp3)
      const midiFiles = files.filter((f) => /\.(mid|midi)$/i.test(f.name));
      const jsonFiles = files.filter((f) => /\.(json|txt|skysheet)$/i.test(f.name));
      if (midiFiles.length === 1 && jsonFiles.length === 0 && midiStudio) {
        for (const f of files) {
          if (f.name.toLowerCase().endsWith('.lrc')) await actions.handleLrcFile(f);
        }
        await midiStudio.loadMidiFile(midiFiles[0]);
        return;
      }

      let loadedFirstSong = false;
      let addedCount = 0;

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.lrc')) {
          await actions.handleLrcFile(file);
          continue;
        }
        if (/\.(wav|mp3|ogg|m4a|flac)$/i.test(lower)) {
          continue;
        }
        try {
          await actions.handleSingleMusicFile(file, !loadedFirstSong);
          loadedFirstSong = true;
          addedCount++;
        } catch (err) {
          showToast(`Lỗi đọc ${file.name}: ${err.message}`, { type: 'error' });
        }
      }

      if (addedCount > 1) {
        showToast(`Đã thêm ${addedCount} bài hát vào Playlist`, { type: 'success' });
      }
    },

    async handleLrcFile(file) {
      if (!file) return;
      try {
        const text = await file.text();
        const lyrics = parseLrc(text);
        if (lyrics.length === 0) {
          showToast('Tệp .lrc không chứa mốc thời gian hợp lệ', { type: 'warn' });
          return;
        }
        if (playlist) {
          await playlist.attachLyricsToCurrent(lyrics);
        } else {
          store.setState({ lyrics }, 'lyrics:changed');
        }
        showToast(`Đã nạp ${lyrics.length} dòng lời bài hát (${file.name})`, { type: 'success' });
      } catch (err) {
        showToast(`Lỗi đọc .lrc: ${err.message}`, { type: 'error' });
      }
    },

    async loadDemoSong() {
      await ensureCachedSamplesRestored();
      await actions.loadSkysheetData(createDemoSkysheet(), 'Nocturne_Sustain_Demo.json');
    },

    async startFreePlay(instrumentName = 'GrandPiano') {
      if (engine.isPlaying) {
        engine.pause();
        store.emit('playback:state', { isPlaying: false });
      }
      await ensureCachedSamplesRestored();
      await actions.loadSkysheetData(createFreePlaySkysheet(instrumentName), 'freeplay', {
        skipLibrarySave: true,
        silentToast: true
      });
      store.setState({
        viewMode: 'multi',
        qwertyEnabled: true,
        showKeyLabels: true
      }, null);
      store.emit('view:changed', { viewMode: 'multi' });
      store.emit('qwerty:changed', { enabled: true });
      store.emit('settings:changed', store.getState());
      const hint = getKeyboardLayout(store.getState().keyboardLayout).shortHint;
      showToast(`Đánh đàn tự do: bấm mặt đàn hoặc gõ ${hint}`, { duration: 3200 });
    },

    async loadSampleFiles(fileList) {
      showToast('Đang giải mã bộ mẫu âm thanh...', 2000);
      const { decodedCount, instrumentsFound } = await engine.loadSamplesFromFileList(fileList);
      store.emit('samples:updated');
      if (decodedCount > 0) {
        showToast(`Đã nạp & lưu cache ${decodedCount} mẫu âm thanh (${instrumentsFound.length} nhạc cụ)`, { type: 'success' });
      } else {
        showToast('Không tìm thấy tệp 0..20.mp3 hợp lệ trong thư mục đã chọn', { duration: 3500, type: 'warn' });
      }
    },

    togglePlayPause(forcePlay = false) {
      const s = store.getState();
      if (!s.song) {
        showToast('Hãy chọn bài nhạc, bấm Nghe thử bản mẫu hoặc Đánh đàn tự do trước nhé', { type: 'warn' });
        return;
      }
      if (s.song.isFreePlay) {
        showToast('Đang ở chế độ Đánh tự do — hãy bấm trực tiếp lên mặt đàn hoặc chọn một bài nhạc để phát tự động', { type: 'info' });
        return;
      }
      ensureCachedSamplesRestored();
      if (forcePlay) {
        if (!engine.isPlaying) engine.play();
      } else if (engine.isPlaying) {
        engine.pause();
      } else {
        engine.play();
      }
      store.emit('playback:state', { isPlaying: engine.isPlaying });
    },

    toggleViewMode() {
      const next = store.getState().viewMode === 'multi' ? 'merged' : 'multi';
      store.setState({ viewMode: next }, 'view:changed', { viewMode: next });
      saveSettings({ viewMode: next });
    },

    setGlobalSustain(enabled) {
      engine.setGlobalSustain(enabled);
      store.setState({ globalSustainEnabled: enabled }, 'settings:changed');
      store.emit('timeline:rebuild');
      saveSettings({ globalSustainEnabled: enabled });
      showToast(enabled ? 'Đã bật chế độ kéo nốt (Sustain / Hold)' : 'Đã tắt chế độ kéo nốt');
    },

    setShowApproach(enabled) {
      store.setState({ showApproach: enabled }, 'settings:changed');
      saveSettings({ showApproach: enabled });
    },

    setReverb(enabled) {
      engine.setReverb(enabled);
      store.setState({ reverbEnabled: enabled }, 'settings:changed');
      saveSettings({ reverbEnabled: enabled });
    },

    setReverbPreset(presetId, customWet = null) {
      const preset = REVERB_PRESETS[presetId] || REVERB_PRESETS.forest;
      const wet = customWet !== null ? customWet : preset.defaultWet;
      engine.setReverbPreset(preset.id, wet);
      const reverbEnabled = preset.id !== 'off' && wet > 0;
      engine.setReverb(reverbEnabled);
      store.setState({
        reverbPreset: preset.id,
        reverbWet: engine.reverbWet,
        reverbEnabled
      }, 'settings:changed');
      saveSettings({
        reverbPreset: preset.id,
        reverbWet: engine.reverbWet,
        reverbEnabled
      });
    },

    setTranspose(semitones) {
      const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
      engine.setTranspose(clamped);
      store.setState({ transposeSemitones: clamped }, 'settings:changed');
      saveSettings({ transposeSemitones: clamped });
      showToast(`Dịch giọng: ${clamped > 0 ? `+${clamped}` : clamped} bán cung`);
    },

    setTheme(themeId) {
      const theme = SKY_THEMES[themeId] || SKY_THEMES.night;
      applyThemeToDocument(theme.id, starfield);
      store.setState({ themeId: theme.id }, 'settings:changed');
      saveSettings({ themeId: theme.id });
    },

    setPracticeWaitMode(enabled) {
      const targetLayer = store.getState().qwertyTargetLayer;
      engine.setPracticeWaitMode(enabled, targetLayer);
      store.setState({ practiceWaitMode: enabled, waitingKeys: [] }, 'settings:changed');
      saveSettings({ practiceWaitMode: enabled });
      showToast(enabled ? 'Đã bật Tập đàn: Chờ bấm đúng phím để tiếp tục' : 'Đã tắt chế độ chờ bấm phím');
    },

    async connectWebMidi() {
      const res = await webMidi.connect();
      if (!res.ok) {
        showToast(res.reason, { type: 'warn' });
        return;
      }
      if (res.deviceName) {
        showToast(`Đã kết nối USB MIDI: ${res.deviceName}`, { type: 'success' });
      } else {
        showToast('Web MIDI sẵn sàng — Hãy cắm thiết bị MIDI vào máy', { type: 'info' });
      }
    },

    setCountdownSec(sec) {
      const clamped = [0, 3, 5].includes(sec) ? sec : 3;
      store.setState({ countdownSec: clamped }, 'settings:changed');
      saveSettings({ countdownSec: clamped });
    },

    toggleLayerSustain(idx) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      song.layers[idx].sustainEnabled = !song.layers[idx].sustainEnabled;
      store.emit('layer:updated', { index: idx });
      store.emit('timeline:rebuild');
    },

    toggleMute(idx) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const layer = song.layers[idx];
      layer.muted = !layer.muted;
      if (layer.muted) layer.solo = false;
      engine.updateLayerGains();
      store.emit('layer:updated', { index: idx });
    },

    toggleSolo(idx) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const layer = song.layers[idx];
      layer.solo = !layer.solo;
      if (layer.solo) layer.muted = false;
      engine.updateLayerGains();
      store.emit('layer:updated', { index: idx });
    },

    setLayerVolume(idx, rawValue) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const layer = song.layers[idx];
      const maxVol = Math.max(LAYER_VOL_MAX, Math.ceil((layer.defaultVolume || 100) / 50) * 50);
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed)) return;
      layer.volume = Math.max(0, Math.min(maxVol, Math.round(parsed)));
      engine.updateLayerGains();
      store.emit('layer:updated', { index: idx });
    },

    setLayerPan(idx, rawPan) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const parsed = Number(rawPan);
      if (!Number.isFinite(parsed)) return;
      song.layers[idx].pan = Math.max(-100, Math.min(100, Math.round(parsed)));
      engine.updateLayerGains();
      store.emit('layer:updated', { index: idx });
    },

    toggleCompareWav() {
      if (!engine.hasReferenceWav()) {
        showToast('Bài nhạc này không có dữ liệu MIDI gốc để so sánh WAV', { type: 'warn' });
        return;
      }
      const next = !store.getState().compareWavActive;
      const active = engine.setCompareWavEnabled(next);
      store.setState({ compareWavActive: active }, 'compareWav:changed', {
        hasReferenceWav: engine.hasReferenceWav(),
        compareWavActive: active
      });
      showToast(active ? 'Đang nghe đối chiếu WAV gốc từ MIDI' : 'Đã quay lại âm thanh Sky');
    },

    async setLayerInstrument(idx, newInstrumentName) {
      const song = store.getState().song;
      if (!song || !song.layers[idx] || !newInstrumentName) return;
      const layer = song.layers[idx];
      const prevName = layer.name;
      layer.name = newInstrumentName;
      layer.sustainEnabled = isInstrumentSustainable(newInstrumentName);
      const builtin = resolveBuiltinInstrument(newInstrumentName);
      layer.boardShape = builtin ? builtin.shape : '3x5';
      layer.pitched = builtin ? Boolean(builtin.pitched) : true;

      if (layer.alias && prevName && layer.alias.toLowerCase().startsWith(prevName.toLowerCase())) {
        layer.alias = newInstrumentName + layer.alias.slice(prevName.length);
      }

      store.emit('layer:updated', { index: idx });
      store.emit('timeline:rebuild');

      if (!engine.hasSampleForInstrument(newInstrumentName)) {
        const fetched = await engine.autoFetchSamples([newInstrumentName]);
        if (fetched > 0) {
          store.emit('samples:updated');
          showToast(`Đã tự nạp sample cho ${newInstrumentName}`);
        }
      }
    },

    setLayerPitch(idx, newPitch) {
      const song = store.getState().song;
      if (!song || !song.layers[idx] || PITCH_OFFSETS[newPitch] === undefined) return;
      const layer = song.layers[idx];
      const prevPitch = layer.pitch;
      layer.pitch = newPitch;
      layer.semitone = PITCH_OFFSETS[newPitch];
      if (layer.alias && prevPitch) {
        const escaped = prevPitch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        layer.alias = layer.alias.replace(new RegExp(`\\[${escaped}\\]$`), `[${newPitch}]`);
      }
      if (song.isFreePlay && idx === 0) {
        song.pitch = newPitch;
        if (el.metaPitch) el.metaPitch.textContent = `Tông ${newPitch}`;
      }
      store.emit('layer:updated', { index: idx });
    },

    resetLayerToDefault(idx) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const layer = song.layers[idx];
      layer.name = layer.defaultName;
      layer.alias = layer.defaultAlias;
      layer.pitch = layer.defaultPitch || song.pitch || 'C';
      layer.semitone = layer.defaultSemitone ?? (PITCH_OFFSETS[layer.pitch] ?? 0);
      layer.volume = layer.defaultVolume;
      layer.pan = layer.defaultPan;
      layer.sustainEnabled = layer.defaultSustainEnabled;
      const builtin = resolveBuiltinInstrument(layer.defaultName);
      layer.boardShape = builtin ? builtin.shape : '3x5';
      layer.pitched = builtin ? Boolean(builtin.pitched) : true;
      engine.updateLayerGains();
      store.emit('layer:updated', { index: idx });
      store.emit('timeline:rebuild');
    },

    resetAllLayerMix() {
      const song = store.getState().song;
      if (!song) return;
      song.layers.forEach((layer) => {
        layer.name = layer.defaultName;
        layer.alias = layer.defaultAlias;
        layer.pitch = layer.defaultPitch || song.pitch || 'C';
        layer.semitone = layer.defaultSemitone ?? (PITCH_OFFSETS[layer.pitch] ?? 0);
        layer.volume = layer.defaultVolume;
        layer.pan = layer.defaultPan;
        layer.sustainEnabled = layer.defaultSustainEnabled;
        const builtin = resolveBuiltinInstrument(layer.defaultName);
        layer.boardShape = builtin ? builtin.shape : '3x5';
        layer.pitched = builtin ? Boolean(builtin.pitched) : true;
      });
      engine.updateLayerGains();
      store.emit('layers:reset');
      store.emit('timeline:rebuild');
      showToast('Đã đặt lại nhạc cụ, tông, kéo nốt, pan & âm lượng về mặc định');
    },

    exportJson() {
      const s = store.getState();
      if (!s.song) {
        showToast('Hãy mở tệp Skysheet .json trước khi xuất', { type: 'warn' });
        return;
      }
      const outName = exportModifiedSkysheet(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName);
      showToast(`Đã xuất tệp Hybrid JSON: ${outName}`, { type: 'success' });
    },

    exportV5() {
      const s = store.getState();
      if (!s.song) {
        showToast('Hãy mở tệp Skysheet trước khi xuất .skysheet', { type: 'warn' });
        return;
      }
      const outName = exportPureV5Skysheet(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName);
      showToast(`Đã xuất .skysheet (v5): ${outName}`, { type: 'success' });
    },

    exportLayersZip() {
      const s = store.getState();
      if (!s.song) {
        showToast('Hãy mở tệp Skysheet trước khi tách tầng .zip', { type: 'warn' });
        return;
      }
      try {
        const { outName, count } = exportSplitLayersZip(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName);
        showToast(`Đã xuất ${count} tầng khớp 0ms: ${outName}`, { type: 'success' });
      } catch (err) {
        showToast(`Không thể tách tầng .zip: ${err.message}`, { type: 'error' });
      }
    },

    async exportWav(btnEl) {
      const s = store.getState();
      if (!s.song) {
        showToast('Hãy mở tệp Skysheet .json trước khi xuất audio', { type: 'warn' });
        return;
      }
      if (btnEl) btnEl.disabled = true;
      const prevHtml = btnEl ? btnEl.innerHTML : '';
      if (btnEl) btnEl.textContent = 'Đang kết xuất WAV...';
      showToast('Đang kết xuất audio (.wav)...', 3200);

      try {
        await ensureCachedSamplesRestored();
        await new Promise((r) => setTimeout(r, 40));
        const wavBlob = await renderSongToWavBlob(engine);
        const outName = `${sanitizeExportBaseName(s.song.name, s.sourceFileName)}_mix.wav`;
        triggerBlobDownload(wavBlob, outName);
        const mb = (wavBlob.size / (1024 * 1024)).toFixed(1);
        showToast(`Đã xuất audio: ${outName} (${mb} MB)`, { duration: 3600, type: 'success' });
      } catch (err) {
        console.error(err);
        showToast(`Lỗi kết xuất WAV: ${err.message}`, { duration: 4000, type: 'error' });
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.innerHTML = prevHtml;
        }
      }
    },

    setFocusLayer(idx, { silent = false } = {}) {
      const s = store.getState();
      if (idx >= 0 && (s.phoneStudio || s.isRecording)) {
        if (!silent) {
          showToast('Xem riêng từng đàn không dùng khi đang quay video', { type: 'warn' });
        }
        return;
      }
      if (!s.song || s.practiceActive) return;

      const isInvalid = !Number.isInteger(idx) || idx < 0 || idx >= s.song.layers.length;
      const next = (isInvalid || idx === s.focusLayer) ? -1 : idx;

      if (next >= 0 && s.viewMode !== 'multi') {
        store.setState({ viewMode: 'multi' }, 'view:changed', { viewMode: 'multi' });
        saveSettings({ viewMode: 'multi' });
      }

      store.setState({ focusLayer: next, qwertyTargetLayer: next }, 'focus:changed', { focusLayer: next });
      engine.setPracticeWaitMode(s.practiceWaitMode, next);
      store.emit('settings:changed', store.getState());

      if (!silent && next >= 0) {
        const layer = s.song.layers[next];
        showToast(`Đang xem riêng: ${layer.alias} · Esc để xem tất cả`, { duration: 2600 });
      }
    },

    cycleFocusLayer(dir) {
      const s = store.getState();
      if (s.focusLayer < 0 || !s.song || s.song.layers.length <= 1) return;
      const n = s.song.layers.length;
      const next = (s.focusLayer + dir + n) % n;
      if (next === s.focusLayer) return;
      actions.setFocusLayer(next, { silent: true });
    },

    exitFocusAndPractice() {
      practice?.close();
      if (store.getState().focusLayer >= 0) {
        actions.setFocusLayer(-1, { silent: true });
      }
    },

    openPractice(idx = -1) {
      practice?.open(idx);
    },

    togglePractice() {
      if (practice?.active) practice.close();
      else practice?.open(-1);
    },

    togglePhoneStudio() {
      phoneStudio.toggle();
    }
  };

  // Instantiate Views & Controllers
  const multiGrid = new MultiGridView(el.multiGrid, engine, interaction, actions);
  new MergedBoardView(el.mergedView, el.mergedCanvas, el.mergedLegend, engine, interaction, actions);
  practice = new PracticeStudioController(el, engine, interaction, actions);
  new LayerFocusController(el, engine, actions);
  appearance = new AppearanceController(el, starfield, actions);
  header = new HeaderController(el, engine, actions);
  playlist = new PlaylistController(el, actions);
  midiStudio = new MidiStudioModal(el, actions);
  const transport = new TransportDock(el, engine, actions);
  const countdown = new CountdownOverlay(el);
  const youtubeHud = new YoutubeHudController(el, engine, actions);
  const phoneStudio = new PhoneStudioController(el, engine, youtubeHud, countdown, actions);
  const videoRecorder = new VideoRecorder(el, engine, starfield, phoneStudio, countdown, youtubeHud);
  new ShortcutsManager({
    engine,
    header,
    transport,
    interaction,
    phoneStudio,
    youtubeHud,
    countdown,
    midiStudio,
    practice,
    appearance,
    actions
  });

  el.practiceHeaderBtn?.addEventListener('click', () => actions.togglePractice());

  playlist.init();

  engine.onPracticeWaitChange = (keys) => {
    store.setState({ waitingKeys: keys }, null);
  };

  engine.onLiveNote = (layerIdx, keyIdx, waitingSnapshot) => {
    practice?.handleLiveNote(layerIdx, keyIdx, waitingSnapshot);
  };

  engine.onLoopWrapped = () => {
    const { loopSpeedStep, playbackRate } = store.getState();
    if (loopSpeedStep > 0 && playbackRate < 1.0) {
      const nextRate = Math.min(1.0, Math.round((playbackRate + loopSpeedStep) * 100) / 100);
      if (nextRate !== playbackRate) {
        engine.setPlaybackRate(nextRate);
        store.setState({ playbackRate: nextRate }, 'settings:changed');
        showToast(`Progressive Loop: tốc độ ${nextRate}x`);
      }
    }
  };

  engine.onEnded = () => {
    store.emit('playback:state', { isPlaying: false });
    if (store.getState().isRecording) {
      videoRecorder.stop();
      return;
    }
    const { playlistAutoNext, loopEnabled, practiceWaitMode, practiceActive } = store.getState();
    if (playlistAutoNext && !loopEnabled && !practiceWaitMode && !practiceActive) {
      playlist.playNext(true);
    }
  };

  // Global Drag & Drop for .json / .mid / .lrc files
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.add('show');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.remove('show');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove('show');
    if (e.dataTransfer?.files?.length) {
      actions.handleMultipleFiles(e.dataTransfer.files);
    }
  });

  const unlockAndRestore = () => {
    ensureCachedSamplesRestored();
    engine.preloadCoreDefaults().then((count) => {
      if (count > 0) store.emit('samples:updated');
    });
    window.removeEventListener('pointerdown', unlockAndRestore);
    window.removeEventListener('keydown', unlockAndRestore);
  };
  window.addEventListener('pointerdown', unlockAndRestore, { passive: true });
  window.addEventListener('keydown', unlockAndRestore, { passive: true });

  const spectrumFreqBuf = new Uint8Array(64);

  function mainLoop(perfNow) {
    const s = store.getState();
    if (s.bgAudioReactive && engine.getFrequencyData(spectrumFreqBuf)) {
      let sum = 0;
      for (let i = 0; i < 24; i++) sum += spectrumFreqBuf[i];
      starfield.setAudioLevel(sum / (24 * 210));
    } else {
      starfield.setAudioLevel(0);
    }
    starfield.render(perfNow);

    if (s.song) {
      const nowMs = engine.getCurrentTimeMs();
      transport.syncTimeDisplay(nowMs);
      renderTimeline(el.timelineCanvas, nowMs, s.song, s.timelineBitmap, {
        loopA: s.loopA,
        loopB: s.loopB,
        loopEnabled: s.loopEnabled
      });
      youtubeHud.updateProgress(nowMs);

      // Update live synchronized lyrics
      if (s.lyrics && s.lyrics.length > 0) {
        const line = findActiveLyric(s.lyrics, nowMs);
        if (line !== s.currentLyricText) {
          store.setState({ currentLyricText: line }, null);
          phoneStudio.syncLyricText(line);
        }
      }

      // Update live Phone Studio spectrum bar
      if (s.phoneStudio && s.spectrumEnabled && el.phoneSpectrumCanvas) {
        const prep = canvasManager.prepareCanvas(el.phoneSpectrumCanvas);
        if (prep) {
          prep.ctx.clearRect(0, 0, prep.width, prep.height);
          if (engine.getFrequencyData(spectrumFreqBuf)) {
            drawSpectrumBar(prep.ctx, spectrumFreqBuf, 0, 0, prep.width, prep.height, DEFAULT_ACCENT_RGB);
          }
        }
      }

      const approachScaled = APPROACH_MS * engine.playbackRate;
      const hitScaled = HIT_FADE_MS * engine.playbackRate;
      const notes = s.song.notes;

      const sustainLookback = Math.max(
        hitScaled,
        ACTIVITY_LOOKBACK_MS * engine.playbackRate,
        (s.song.maxNoteDurationMs || 0) + 120
      );
      const minT = nowMs - sustainLookback;
      const maxT = nowMs + Math.max(approachScaled, ACTIVITY_LOOKAHEAD_MS * engine.playbackRate);
      let idx = engine.findNoteIndex(minT);

      const perLayerNotes = Array.from({ length: s.song.layers.length }, () => []);
      const mergedNotes = [];
      const layerIsActive = new Uint8Array(s.song.layers.length);

      while (idx < notes.length && notes[idx].time <= maxT) {
        const n = notes[idx++];
        const layer = s.song.layers[n.layer];
        if (!layer || !layer.visible) continue;
        const dtMs = n.time - nowMs;
        const isCurrentlyHeld =
          engine.globalSustainEnabled &&
          layer.sustainEnabled &&
          n.isHeld &&
          dtMs <= 0 &&
          (-dtMs) <= n.durationMs;

        if (
          isCurrentlyHeld ||
          (dtMs >= -ACTIVITY_LOOKBACK_MS * engine.playbackRate && dtMs <= ACTIVITY_LOOKAHEAD_MS * engine.playbackRate)
        ) {
          layerIsActive[n.layer] = 1;
        }

        if (isCurrentlyHeld || (dtMs >= -hitScaled && dtMs <= approachScaled)) {
          const entry = { note: n, dtMs, layer };
          perLayerNotes[n.layer].push(entry);
          if (engine.isLayerAudible(n.layer)) {
            mergedNotes.push(entry);
          }
        }
      }

      const practiceLayerIdx = s.practiceWaitMode ? engine.resolvePracticeLayerIndex() : -1;
      const activeKeyLabels = getKeyboardLayout(s.keyboardLayout).labels;

      if (s.practiceActive && practice?.active && !s.isRecording) {
        practice.render(
          perfNow,
          nowMs,
          perLayerNotes[practice.layerIdx] || [],
          approachScaled,
          hitScaled,
          s
        );
      } else if (s.viewMode === 'multi') {
        for (let l = 0; l < multiGrid.cards.length; l++) {
          if (s.focusLayer >= 0 && l !== s.focusLayer) continue;
          const cardObj = multiGrid.cards[l];
          const maps = interaction.getLayerMaps(l);
          const audible = engine.isLayerAudible(l);
          const isSingleOrFree = Boolean(s.song.isFreePlay || s.song.layers.length === 1 || l === s.focusLayer);
          const hasLiveTouch = maps.liveHolds.size > 0 || maps.manualFlashes.size > 0;
          const active = (Boolean(layerIsActive[l]) || hasLiveTouch || isSingleOrFree) && audible;
          cardObj.cardEl.classList.toggle('active-layer', active);
          cardObj.cardEl.classList.toggle('resting', !active && audible && !isSingleOrFree);

          const layerObj = s.song.layers[l];
          renderSkyBoard(cardObj.canvas, {
            notesWindow: perLayerNotes[l],
            showApproach: s.showApproach,
            approachWindowMs: approachScaled,
            hitFadeMs: hitScaled,
            mergedMode: false,
            singleLayerColor: layerObj.color,
            singleLayerRgb: layerObj.rgb,
            manualFlashes: maps.manualFlashes,
            liveHolds: maps.liveHolds,
            globalSustain: engine.globalSustainEnabled,
            showKeyLabels: s.showKeyLabels,
            keyLabels: activeKeyLabels,
            boardShape: layerObj.boardShape,
            adaptBoardShape: s.adaptBoardShape,
            maxKeyUsed: layerObj.maxKeyUsed,
            waitingKeys: l === practiceLayerIdx ? s.waitingKeys : null,
            practiceMode: l === practiceLayerIdx,
            particlesEnabled: s.particlesEnabled,
            nowPerf: perfNow
          });
        }
      } else {
        const mergedLegendEl = el.mergedLegend;
        for (let l = 0; l < mergedLegendEl.children.length; l++) {
          const audible = engine.isLayerAudible(l);
          const active = Boolean(layerIsActive[l]) && audible;
          mergedLegendEl.children[l].classList.toggle('active-layer', active);
        }
        renderSkyBoard(el.mergedCanvas, {
          notesWindow: mergedNotes,
          showApproach: s.showApproach,
          approachWindowMs: approachScaled,
          hitFadeMs: hitScaled,
          mergedMode: true,
          singleLayerColor: '#7dd3fc',
          manualFlashes: interaction.mergedManualFlashes,
          liveHolds: interaction.mergedLiveHolds,
          globalSustain: engine.globalSustainEnabled,
          showKeyLabels: s.showKeyLabels,
          keyLabels: activeKeyLabels,
          waitingKeys: s.waitingKeys,
          particlesEnabled: s.particlesEnabled,
          nowPerf: perfNow
        });
      }

      if (s.isRecording) {
        videoRecorder.renderCompositeFrame(perfNow, nowMs, {
          perLayerNotes,
          mergedNotes,
          layerIsActive,
          approachScaled,
          hitScaled,
          interaction
        });
      }
    }

    requestAnimationFrame(mainLoop);
  }

  async function tryAutoLoadDefaultSong() {
    if (location.protocol === 'file:') return;
    const candidates = [
      './by The Caretaker_Arr. Sam Cao - Its Just a Burning Memory_freepitch_pro.json',
      encodeURI('./by The Caretaker_Arr. Sam Cao - Its Just a Burning Memory_freepitch_pro.json'),
      './Luvsic × Night × Fireflies × And you.json',
      encodeURI('./Luvsic × Night × Fireflies × And you.json')
    ];
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('json')) continue;
        const data = await res.json();
        await actions.loadSkysheetData(data, 'default', { skipLibrarySave: true });
        return;
      } catch (_) {}
    }
  }

  requestAnimationFrame(mainLoop);
  tryAutoLoadDefaultSong();
}

bootstrap();
