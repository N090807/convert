/**
 * Application bootstrap: wires state store, persistence, Web Audio engine,
 * MIDI/LRC parsers, renderers, playlist, and editor/practice/recording controllers.
 */

import './styles/phone-studio.css';
import './styles/fullscreen-hud.css';
import './styles/midi-studio.css';
import './styles/practice.css';
import './styles/composer.css';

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
import { getInstrumentDisplayName, isInstrumentSustainable, resolveBuiltinInstrument } from './config/instruments.js';
import { getBuiltinBackgroundById } from './config/backgrounds.js';
import { DEFAULT_ACCENT_RGB } from './config/palette.js';
import { store, getEffectiveViewMode } from './state/store.js';
import { loadSettings, saveSettings } from './state/persistence.js';
import { parseSkysheet } from './parser/skysheetParser.js';
import { MIDI_CONVERSION_STYLES, parseLrc, findActiveLyric } from './parser/midiStyleMeta.js';
import {
  cleanFileBaseTitle,
  exportModifiedSkysheet,
  exportPureV5Skysheet,
  isGenericSongTitle,
  sanitizeExportBaseName,
  triggerBlobDownload
} from './parser/skysheetExporter.js';
import { SkyAudioEngine } from './audio/audioEngine.js';
import { WebMidiInput } from './audio/webMidiInput.js';
import { workerClient } from './workers/workerClient.js';
import { waitNextPaint, yieldToMain } from './utils/asyncYield.js';
import { initGlobalErrorBoundary, reportRuntimeError } from './utils/errorBoundary.js';
import { normalizeFpsLimit, shouldRenderFrame } from './utils/framePacer.js';
import {
  MobilePerformanceGovernor,
  detectDevicePerfProfile,
  isLiteProfileActive,
  normalizePerfMode
} from './utils/mobileLoadGovernor.js';
import { initI18n, normalizeLanguageSetting, setLanguage as applyI18nLanguage, t } from './i18n/index.js';
import { canvasManager } from './renderer/canvasManager.js';
import { renderSkyBoard } from './renderer/skyBoardRenderer.js';
import { renderTimeline } from './renderer/timelineRenderer.js';
import { drawSpectrumBar } from './renderer/effectsRenderer.js';

import { initToast, showToast } from './ui/toast.js';
import { taskProgress } from './ui/taskProgress.js';
import { initFormControls } from './ui/formControls.js';
import { initWebPlatformIntegration } from './ui/webPlatformIntegration.js';
import { BoardInteractionManager } from './ui/boardInteraction.js';
import { MultiGridView } from './ui/multiGridView.js';
import { MergedBoardView } from './ui/mergedBoardView.js';
import { HeaderController } from './ui/headerController.js';
import { SidebarController } from './ui/sidebarController.js';
import { PlaylistController } from './ui/playlistController.js';
import { closeLayerInfoPopover } from './ui/layerInfoPopover.js';
import { TransportDock } from './ui/transportDock.js';
import { ShortcutsManager } from './ui/shortcutsManager.js';
import { StyleChoiceModal } from './ui/styleChoiceModal.js';
import { StageNoteStripController } from './ui/stageNoteStripController.js';
import { LayerFocusController } from './ui/layerFocusController.js';
import { AppearanceController } from './ui/appearanceModal.js';
import { MobileOrientationController } from './ui/mobileOrientationController.js';

import { CountdownOverlay } from './studio/countdownOverlay.js';
import { YoutubeHudController } from './studio/youtubeHudController.js';
import { PhoneStudioController } from './studio/phoneStudioController.js';
import { SheetRecorder } from './studio/sheetRecorder.js';

function gatherElements() {
  const byId = (id) => document.getElementById(id);
  return {
    skyWallpaper: byId('sky-wallpaper'),
    skyBg: byId('sky-bg'),
    dropOverlay: byId('dropOverlay'),
    toast: byId('toast'),
    taskProgressTopBar: byId('taskProgressTopBar'),
    taskProgressTopFill: byId('taskProgressTopFill'),
    taskProgressPill: byId('taskProgressPill'),
    taskProgressTitle: byId('taskProgressTitle'),
    taskProgressMeta: byId('taskProgressMeta'),
    taskProgressTrackFill: byId('taskProgressTrackFill'),
    countdownOverlay: byId('countdownOverlay'),
    countdownNumber: byId('countdownNumber'),
    countdownCaption: byId('countdownCaption'),
    countdownCancelBtn: byId('countdownCancelBtn'),
    recBadge: byId('recBadge'),
    recBadgeText: byId('recBadgeText'),
    recStopBtn: byId('recStopBtn'),
    exitCleanBtn: byId('exitCleanBtn'),
    mobileExpandBarBtn: byId('mobileExpandBarBtn'),
    landscapeSuggestBar: byId('landscapeSuggestBar'),
    landscapeLockBtn: byId('landscapeLockBtn'),
    landscapeDismissBtn: byId('landscapeDismissBtn'),
    rotatePromptOverlay: byId('rotatePromptOverlay'),
    rotatePromptCloseBtn: byId('rotatePromptCloseBtn'),
    rotatePromptBackBtn: byId('rotatePromptBackBtn'),
    rotateNowBtn: byId('rotateNowBtn'),
    rotateKeepPortraitBtn: byId('rotateKeepPortraitBtn'),

    workspaceShell: byId('workspaceShell'),
    appSidebar: byId('appSidebar'),
    sidebarBrandBtn: byId('sidebarBrandBtn'),
    sidebarBackdrop: byId('sidebarBackdrop'),
    sidebarCollapseBtn: byId('sidebarCollapseBtn'),
    mobileSidebarCloseBtn: byId('mobileSidebarCloseBtn'),
    mobileSidebarBtn: byId('mobileSidebarBtn'),
    mobileHeaderBackBtn: byId('mobileHeaderBackBtn'),
    navHomeBtn: byId('navHomeBtn'),
    navVisualizerBtn: byId('navVisualizerBtn'),
    sidebarPlaylistCount: byId('sidebarPlaylistCount'),

    songTitleGroup: byId('songTitleGroup'),
    songTitle: byId('songTitle'),
    editSongTitleBtn: byId('editSongTitleBtn'),
    songTitleInput: byId('songTitleInput'),
    songBadges: byId('songBadges'),
    metaBpm: byId('metaBpm'),
    metaPitch: byId('metaPitch'),
    metaLayers: byId('metaLayers'),
    metaNotes: byId('metaNotes'),
    songStyleSwitchBtn: byId('songStyleSwitchBtn'),
    songStyleSwitchLabel: byId('songStyleSwitchLabel'),
    ultraHeaderBadge: byId('ultraHeaderBadge'),
    audioStatus: byId('audioStatus'),
    telemetryHud: byId('telemetryHud'),
    stageSpectrumCanvas: byId('stageSpectrumCanvas'),

    freePlayHeaderBtn: byId('freePlayHeaderBtn'),
    practiceHeaderBtn: byId('practiceHeaderBtn'),
    openComposerBtn: byId('openComposerBtn'),
    fileMenuAnchor: byId('fileMenuAnchor'),
    fileMenuBtn: byId('fileMenuBtn'),
    fileMenuDropdown: byId('fileMenuDropdown'),
    fileMenuMobileBackBtn: byId('fileMenuMobileBackBtn'),
    fileMenuMobileCloseBtn: byId('fileMenuMobileCloseBtn'),
    newSheetMenuBtn: byId('newSheetMenuBtn'),
    loadDemoMenuBtn: byId('loadDemoMenuBtn'),
    clearCacheMenuBtn: byId('clearCacheMenuBtn'),
    cacheStatsLabel: byId('cacheStatsLabel'),
    jsonInput: byId('jsonInput'),
    playlistFolderInput: byId('playlistFolderInput'),
    lrcInput: byId('lrcInput'),
    sampleDirInput: byId('sampleDirInput'),
    openMidiStudioBtn: byId('openMidiStudioBtn'),
    openMidiStudioMenuBtn: byId('openMidiStudioMenuBtn'),
    emptyMidiStudioBtn: byId('emptyMidiStudioBtn'),
    exportJsonBtn: byId('exportJsonBtn'),
    exportV5Btn: byId('exportV5Btn'),
    exportLayersZipBtn: byId('exportLayersZipBtn'),
    exportMidiBtn: byId('exportMidiBtn'),
    exportMp3Btn: byId('exportMp3Btn'),
    exportWavBtn: byId('exportWavBtn'),
    exportFlacBtn: byId('exportFlacBtn'),

    midiStudioModal: byId('midiStudioModal'),
    midiStudioMobileBackBtn: byId('midiStudioMobileBackBtn'),
    midiStudioCloseBtn: byId('midiStudioCloseBtn'),
    midiStudioMobileCloseBtn: byId('midiStudioMobileCloseBtn'),
    midiDropCard: byId('midiDropCard'),
    midiSourceName: byId('midiSourceName'),
    midiSourceMeta: byId('midiSourceMeta'),
    midiStudioFileInput: byId('midiStudioFileInput'),
    midiAudioCard: byId('midiAudioCard'),
    midiAudioMeta: byId('midiAudioMeta'),
    midiUploadAudioLabel: byId('midiUploadAudioLabel'),
    midiExternalAudioInput: byId('midiExternalAudioInput'),
    midiClearAudioBtn: byId('midiClearAudioBtn'),
    midiAutoWavChk: byId('midiAutoWavChk'),
    midiPreviewWavBtn: byId('midiPreviewWavBtn'),
    midiStyleTabs: byId('midiStyleTabs'),
    midiModeCards: byId('midiModeCards'),
    midiAdvancedDetails: byId('midiAdvancedDetails'),
    midiPitchField: byId('midiPitchField'),
    midiPitchSelect: byId('midiPitchSelect'),
    midiSoloInstField: byId('midiSoloInstField'),
    midiSoloInstSelect: byId('midiSoloInstSelect'),
    midiPolyphonyField: byId('midiPolyphonyField'),
    midiPolyphonySelect: byId('midiPolyphonySelect'),
    midiMaxLayersField: byId('midiMaxLayersField'),
    midiMaxLayersSelect: byId('midiMaxLayersSelect'),
    midiModulationWrap: byId('midiModulationWrap'),
    midiModulationChk: byId('midiModulationChk'),
    midiSoftForteWrap: byId('midiSoftForteWrap'),
    midiSoftForteChk: byId('midiSoftForteChk'),
    midiUsePedalChk: byId('midiUsePedalChk'),
    midiAutoBalanceChk: byId('midiAutoBalanceChk'),
    midiTrackSelectAllBtn: byId('midiTrackSelectAllBtn'),
    midiTrackList: byId('midiTrackList'),
    midiProgressWrap: byId('midiProgressWrap'),
    midiProgressLabel: byId('midiProgressLabel'),
    midiProgressPct: byId('midiProgressPct'),
    midiProgressFill: byId('midiProgressFill'),
    midiAuditBadges: byId('midiAuditBadges'),
    midiLoadVisualizerBtn: byId('midiLoadVisualizerBtn'),
    midiDownloadHybridBtn: byId('midiDownloadHybridBtn'),
    midiDownloadV5Btn: byId('midiDownloadV5Btn'),
    midiDownloadZipBtn: byId('midiDownloadZipBtn'),
    midiDownloadTabBtn: byId('midiDownloadTabBtn'),
    midiExportAudioAnchor: byId('midiExportAudioAnchor'),
    midiExportAudioBtn: byId('midiExportAudioBtn'),
    midiExportAudioDropdown: byId('midiExportAudioDropdown'),
    midiDownloadMp3Btn: byId('midiDownloadMp3Btn'),
    midiDownloadWavBtn: byId('midiDownloadWavBtn'),
    midiDownloadFlacBtn: byId('midiDownloadFlacBtn'),

    styleChoiceModal: byId('styleChoiceModal'),
    styleChoiceSubtitle: byId('styleChoiceSubtitle'),
    styleChoiceCloseBtn: byId('styleChoiceCloseBtn'),
    styleChoiceEnhancedBtn: byId('styleChoiceEnhancedBtn'),
    styleChoiceEnhancedTag: byId('styleChoiceEnhancedTag'),
    styleChoiceEnhancedStats: byId('styleChoiceEnhancedStats'),
    styleChoiceClassicBtn: byId('styleChoiceClassicBtn'),
    styleChoiceClassicTag: byId('styleChoiceClassicTag'),
    styleChoiceClassicStats: byId('styleChoiceClassicStats'),
    styleChoiceCancelBtn: byId('styleChoiceCancelBtn'),

    playlistMenuAnchor: byId('playlistMenuAnchor'),
    playlistMenuBtn: byId('playlistMenuBtn'),
    playlistPopover: byId('playlistPopover'),
    playlistMobileBackBtn: byId('playlistMobileBackBtn'),
    playlistMobileCloseBtn: byId('playlistMobileCloseBtn'),
    playlistSummaryMeta: byId('playlistSummaryMeta'),
    playlistShuffleBtn: byId('playlistShuffleBtn'),
    playlistSearchInput: byId('playlistSearchInput'),
    playlistSearchClearBtn: byId('playlistSearchClearBtn'),
    playlistSortSelect: byId('playlistSortSelect'),
    playlistCategoryTabs: byId('playlistCategoryTabs'),
    playlistAutoNextChk: byId('playlistAutoNextChk'),
    playlistClearBtn: byId('playlistClearBtn'),
    playlistList: byId('playlistList'),

    viewToggleBtn: byId('viewToggleBtn'),
    settingsMenuAnchor: byId('settingsMenuAnchor'),
    settingsMenuBtn: byId('settingsMenuBtn'),
    settingsPopover: byId('settingsPopover'),
    settingsMobileBackBtn: byId('settingsMobileBackBtn'),
    settingsMobileCloseBtn: byId('settingsMobileCloseBtn'),
    settingsTabs: byId('settingsTabs'),
    settingsTabBasic: byId('settingsTabBasic'),
    settingsTabAdvanced: byId('settingsTabAdvanced'),
    appearanceHeaderBtn: byId('appearanceHeaderBtn'),
    appearanceDrawer: byId('appearanceDrawer'),
    appearanceMobileBackBtn: byId('appearanceMobileBackBtn'),
    appearanceCloseBtn: byId('appearanceCloseBtn'),
    appearanceMobileDoneBtn: byId('appearanceMobileDoneBtn'),
    appThemeSelect: byId('appThemeSelect'),
    bgCustomTopInput: byId('bgCustomTopInput'),
    bgCustomBottomInput: byId('bgCustomBottomInput'),
    bgModeTabs: byId('bgModeTabs'),
    bgPresetRow: byId('bgPresetRow'),
    bgBuiltinSelect: byId('bgBuiltinSelect'),
    bgShuffleBtn: byId('bgShuffleBtn'),
    bgThumbGrid: byId('bgThumbGrid'),
    bgSlideshowRow: byId('bgSlideshowRow'),
    bgSlideshowGroup: byId('bgSlideshowGroup'),
    bgSlideshowInput: byId('bgSlideshowInput'),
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
    helpEditionTabs: byId('helpEditionTabs'),
    helpTabDesktopBtn: byId('helpTabDesktopBtn'),
    helpTabMobileBtn: byId('helpTabMobileBtn'),
    helpPaneDesktop: byId('helpPaneDesktop'),
    helpPaneMobile: byId('helpPaneMobile'),
    helpModalCloseBtn: byId('helpModalCloseBtn'),
    helpModalOkBtn: byId('helpModalOkBtn'),
    sustainToggleChk: byId('sustainToggleChk'),
    speakerSafeChk: byId('speakerSafeChk'),
    stereoStageChk: byId('stereoStageChk'),
    reverbToggleChk: byId('reverbToggleChk'),
    reverbPresetSelect: byId('reverbPresetSelect'),
    reverbWetSlider: byId('reverbWetSlider'),
    reverbWetVal: byId('reverbWetVal'),
    transposeDownBtn: byId('transposeDownBtn'),
    transposeLabel: byId('transposeLabel'),
    transposeUpBtn: byId('transposeUpBtn'),
    languageSelect: byId('languageSelect'),
    fpsLimitGroup: byId('fpsLimitGroup'),
    perfModeGroup: byId('perfModeGroup'),
    experimentalCard: byId('experimentalCard'),
    experimentalModeChk: byId('experimentalModeChk'),
    expSubControls: byId('expSubControls'),
    expHdrBloomChk: byId('expHdrBloomChk'),
    expBgUltraChk: byId('expBgUltraChk'),
    expConstellationChk: byId('expConstellationChk'),
    expAmbientGlowChk: byId('expAmbientGlowChk'),
    expStageSpectrumChk: byId('expStageSpectrumChk'),
    expAudioMasterChk: byId('expAudioMasterChk'),
    expBodyResonanceChk: byId('expBodyResonanceChk'),
    expHumanizerChk: byId('expHumanizerChk'),
    expTelemetryChk: byId('expTelemetryChk'),
    concertTuningGroup: byId('concertTuningGroup'),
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
    emptyResumeBtn: byId('emptyResumeBtn'),
    emptyResumeLabel: byId('emptyResumeLabel'),
    emptyDemoBtn: byId('emptyDemoBtn'),
    emptyFreePlayBtn: byId('emptyFreePlayBtn'),
    emptyComposerBtn: byId('emptyComposerBtn'),
    emptyPlaylistBtn: byId('emptyPlaylistBtn'),
    emptyPlaylistCount: byId('emptyPlaylistCount'),
    emptyHelpBtn: byId('emptyHelpBtn'),
    focusBar: byId('focusBar'),
    focusPrevBtn: byId('focusPrevBtn'),
    focusLabel: byId('focusLabel'),
    focusNextBtn: byId('focusNextBtn'),
    focusInfoBtn: byId('focusInfoBtn'),
    focusSoloBtn: byId('focusSoloBtn'),
    focusPracticeBtn: byId('focusPracticeBtn'),
    focusExitBtn: byId('focusExitBtn'),
    stageNoteStripWrap: byId('stageNoteStripWrap'),
    stageNoteStripCanvas: byId('stageNoteStripCanvas'),
    layerGridToolbar: byId('layerGridToolbar'),
    layerGridModeGroup: byId('layerGridModeGroup'),
    layerGridPager: byId('layerGridPager'),
    layerPagePrevBtn: byId('layerPagePrevBtn'),
    layerPageLabel: byId('layerPageLabel'),
    layerPageNextBtn: byId('layerPageNextBtn'),
    layerGridSummary: byId('layerGridSummary'),
    layerGridColsGroup: byId('layerGridColsGroup'),
    layerQuickJumpSelect: byId('layerQuickJumpSelect'),
    multiGrid: byId('multiGrid'),
    mergedView: byId('mergedView'),
    mergedCanvas: byId('mergedCanvas'),
    mergedLegend: byId('mergedLegend'),
    practiceStudio: byId('practiceStudio'),
    practiceLayerPrevBtn: byId('practiceLayerPrevBtn'),
    practiceLayerSelect: byId('practiceLayerSelect'),
    practiceLayerNextBtn: byId('practiceLayerNextBtn'),
    practiceLayerInfoBtn: byId('practiceLayerInfoBtn'),
    practiceLayerPills: byId('practiceLayerPills'),
    practiceModeGroup: byId('practiceModeGroup'),
    practiceHintWrap: byId('practiceHintWrap'),
    practiceHintChk: byId('practiceHintChk'),
    practiceSpeedWrap: byId('practiceSpeedWrap'),
    practiceSpeedSelect: byId('practiceSpeedSelect'),
    practiceSpeedInput: byId('practiceSpeedInput'),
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
    practicePlayPauseBtn: byId('practicePlayPauseBtn'),
    practiceRestartBtn: byId('practiceRestartBtn'),
    practicePrevBtn: byId('practicePrevBtn'),
    practiceNextBtn: byId('practiceNextBtn'),
    practiceCurrentTime: byId('practiceCurrentTime'),
    practiceTimeSlider: byId('practiceTimeSlider'),
    practiceTotalTime: byId('practiceTotalTime'),
    practiceLoopABtn: byId('practiceLoopABtn'),
    practiceLoopBBtn: byId('practiceLoopBBtn'),
    practiceLoopToggleBtn: byId('practiceLoopToggleBtn'),
    practiceLoopClearBtn: byId('practiceLoopClearBtn'),
    practiceResetStatsBtn: byId('practiceResetStatsBtn'),
    practiceStageArea: byId('practiceStageArea'),
    practiceBoardCanvas: byId('practiceBoardCanvas'),

    composerStudio: byId('composerStudio'),
    composerTitleInput: byId('composerTitleInput'),
    composerBpmInput: byId('composerBpmInput'),
    composerPitchSelect: byId('composerPitchSelect'),
    composerViewToggleGroup: byId('composerViewToggleGroup'),
    composerToolGroup: byId('composerToolGroup'),
    composerTempoGroup: byId('composerTempoGroup'),
    composerInsertColBtn: byId('composerInsertColBtn'),
    composerAppend16Btn: byId('composerAppend16Btn'),
    composerDeleteColBtn: byId('composerDeleteColBtn'),
    composerBreakpointBtn: byId('composerBreakpointBtn'),
    composerUndoBtn: byId('composerUndoBtn'),
    composerRedoBtn: byId('composerRedoBtn'),
    composerPlayBtn: byId('composerPlayBtn'),
    composerApplyBtn: byId('composerApplyBtn'),
    composerExportMenuAnchor: byId('composerExportMenuAnchor'),
    composerExportBtn: byId('composerExportBtn'),
    composerExportDropdown: byId('composerExportDropdown'),
    composerExportMobileCloseBtn: byId('composerExportMobileCloseBtn'),
    composerExportJsonBtn: byId('composerExportJsonBtn'),
    composerExportV5Btn: byId('composerExportV5Btn'),
    composerExportMidiBtn: byId('composerExportMidiBtn'),
    composerExportMp3Btn: byId('composerExportMp3Btn'),
    composerExportWavBtn: byId('composerExportWavBtn'),
    composerExportFlacBtn: byId('composerExportFlacBtn'),
    composerExitBtn: byId('composerExitBtn'),
    composerAddLayerBtn: byId('composerAddLayerBtn'),
    composerLayerList: byId('composerLayerList'),
    composerSkyViewWrap: byId('composerSkyViewWrap'),
    composerSkyStripCanvas: byId('composerSkyStripCanvas'),
    composerGridWrap: byId('composerGridWrap'),
    composerGridCanvas: byId('composerGridCanvas'),
    composerStatusText: byId('composerStatusText'),
    composerCopyBtn: byId('composerCopyBtn'),
    composerPasteBtn: byId('composerPasteBtn'),
    composerClearSelBtn: byId('composerClearSelBtn'),
    composerHoldWrap: byId('composerHoldWrap'),
    composerHoldMinusBtn: byId('composerHoldMinusBtn'),
    composerHoldVal: byId('composerHoldVal'),
    composerApplyHoldBtn: byId('composerApplyHoldBtn'),
    composerHoldPlusBtn: byId('composerHoldPlusBtn'),
    composerAutoStepChk: byId('composerAutoStepChk'),
    composerPadCanvas: byId('composerPadCanvas'),
    composerPrevColBtn: byId('composerPrevColBtn'),
    composerNextColBtn: byId('composerNextColBtn'),
    composerSkyColBadge: byId('composerSkyColBadge'),
    composerSkyLeftRail: byId('composerSkyLeftRail'),
    composerSkyRightRail: byId('composerSkyRightRail'),
    composerSkyInsertBtn: byId('composerSkyInsertBtn'),
    composerSkyDupBtn: byId('composerSkyDupBtn'),
    composerSkyShiftUpBtn: byId('composerSkyShiftUpBtn'),
    composerSkyShiftDownBtn: byId('composerSkyShiftDownBtn'),
    composerSkyClearColBtn: byId('composerSkyClearColBtn'),
    composerSkyDelColBtn: byId('composerSkyDelColBtn'),
    composerSkyPrevBtn: byId('composerSkyPrevBtn'),
    composerSkyNextBtn: byId('composerSkyNextBtn'),
    composerSkyTempoGroup: byId('composerSkyTempoGroup'),
    composerLiveRecChk: byId('composerLiveRecChk'),

    controlsDock: byId('controlsDock'),
    dockMoreBtn: byId('dockMoreBtn'),
    freePlayBar: byId('freePlayBar'),
    freePlayPitchDownBtn: byId('freePlayPitchDownBtn'),
    freePlayPitchLabel: byId('freePlayPitchLabel'),
    freePlayPitchUpBtn: byId('freePlayPitchUpBtn'),
    freePlayMetroBtn: byId('freePlayMetroBtn'),
    freePlayBpmInput: byId('freePlayBpmInput'),
    freePlaySheetRecBtn: byId('freePlaySheetRecBtn'),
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
    speedMenuBtn: byId('speedMenuBtn'),
    speedBtnLabel: byId('speedBtnLabel'),
    speedPopover: byId('speedPopover'),
    speedPopoverCloseBtn: byId('speedPopoverCloseBtn'),
    speedStepDownBtn: byId('speedStepDownBtn'),
    speedCustomInput: byId('speedCustomInput'),
    speedStepUpBtn: byId('speedStepUpBtn'),
    speedRangeSlider: byId('speedRangeSlider'),
    speedPresetGrid: byId('speedPresetGrid'),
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
    phoneCollapseBtn: byId('phoneCollapseBtn'),
    phoneFloatingExpandBtn: byId('phoneFloatingExpandBtn'),
    phoneFloatingExitBtn: byId('phoneFloatingExitBtn'),
    phoneCloseBtn: byId('phoneCloseBtn'),
    phoneTabsBar: byId('phoneTabsBar'),
    phonePaneLayout: byId('phonePaneLayout'),
    phonePaneExport: byId('phonePaneExport'),
    phoneRatioGroup: byId('phoneRatioGroup'),
    phoneColsGroup: byId('phoneColsGroup'),
    phoneViewBtn: byId('phoneViewBtn'),
    phoneThemeSelect: byId('phoneThemeSelect'),
    phoneQuickSolo: byId('phoneQuickSolo'),
    phoneShowTitle: byId('phoneShowTitle'),
    phoneShowProgress: byId('phoneShowProgress'),
    phoneHideMuted: byId('phoneHideMuted'),
    phoneShowBorder: byId('phoneShowBorder'),
    phoneFontScaleSlider: byId('phoneFontScaleSlider'),
    phoneFontScaleVal: byId('phoneFontScaleVal'),
    phoneBoardScaleSlider: byId('phoneBoardScaleSlider'),
    phoneBoardScaleVal: byId('phoneBoardScaleVal'),
    phoneSubtitleInput: byId('phoneSubtitleInput'),
    phoneResGroup: byId('phoneResGroup'),
    phoneFpsGroup: byId('phoneFpsGroup'),
    phoneFormatGroup: byId('phoneFormatGroup'),
    phoneIntroDurGroup: byId('phoneIntroDurGroup'),
    phoneIntroStyleWrap: byId('phoneIntroStyleWrap'),
    phoneIntroStyleGroup: byId('phoneIntroStyleGroup'),
    phoneIntroImgInput: byId('phoneIntroImgInput'),
    phoneIntroImgClearBtn: byId('phoneIntroImgClearBtn'),
    phoneOutroChk: byId('phoneOutroChk'),
    phoneCountdownGroup: byId('phoneCountdownGroup'),
    phoneRecStartBtn: byId('phoneRecStartBtn'),
    phoneRecordWebmBtn: byId('phoneRecordWebmBtn'),
    phoneOfflineMp4Btn: byId('phoneOfflineMp4Btn'),
    phoneThumbnailBtn: byId('phoneThumbnailBtn'),
    phoneFsBtn: byId('phoneFsBtn'),
    phoneMobileExitBtn: byId('phoneMobileExitBtn'),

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

export async function bootstrap(starfield, library) {
  const el = gatherElements();
  initToast(el.toast);
  initGlobalErrorBoundary({
    onErrorToast: (msg) => showToast(msg, { type: 'error', duration: 4500 })
  });
  taskProgress.bindElements(el);
  initFormControls();

  const saved = loadSettings();
  const initialLang = normalizeLanguageSetting(saved.language);
  const initialFps = normalizeFpsLimit(saved.fpsLimit);
  const devicePerfProfile = detectDevicePerfProfile();
  const perfGovernor = new MobilePerformanceGovernor(devicePerfProfile);
  const rawPerfMode = normalizePerfMode(saved.perfMode);
  const initialExpMode = Boolean(saved.experimentalMode || rawPerfMode === 'ultra');
  const initialPerfMode = initialExpMode ? 'ultra' : rawPerfMode;
  perfGovernor.setPerfMode(initialPerfMode);
  const initialLiteActive = isLiteProfileActive(initialPerfMode, devicePerfProfile);

  // Apply gentle anti-lag / anti-crackling defaults once on untouched mobile installs
  // (never overwrites subsequent manual toggles by the user)
  let initBgEffect = saved.bgEffect;
  let initBgAudioReactive = saved.bgAudioReactive;
  let initParticles = saved.particlesEnabled;
  let initReverbRaw = saved.reverbEnabled;
  let initStereoStage = saved.stereoAutoStage;
  if (initialLiteActive && !saved.mobileLiteDefaultsApplied) {
    if (!saved.bgEffectUserCustomized) initBgEffect = 'none';
    initBgAudioReactive = false;
    initParticles = false;
    initReverbRaw = false;
    initStereoStage = false;
    saveSettings({
      mobileLiteDefaultsApplied: true,
      bgAudioReactive: false,
      particlesEnabled: false,
      reverbEnabled: false,
      stereoAutoStage: false
    });
  }

  document.documentElement.classList.toggle('mobile-lite', initialLiteActive);
  canvasManager.setMobileLiteMode(initialLiteActive);

  await initI18n(initialLang);
  const initialReverbEnabled = initReverbRaw !== false && saved.reverbPreset !== 'off' && (saved.reverbWet ?? 30) > 0;
  store.setState({
    viewMode: saved.viewMode,
    layerGridMode: saved.layerGridMode || 'all',
    layerGridCols: saved.layerGridCols || 'auto',
    layerGridPage: 0,
    showApproach: saved.showApproach,
    globalSustainEnabled: saved.globalSustainEnabled,
    speakerSafeMode: saved.speakerSafeMode !== false,
    reverbEnabled: initialReverbEnabled,
    reverbPreset: saved.reverbPreset,
    reverbWet: saved.reverbWet,
    stereoAutoStage: initStereoStage,
    transposeSemitones: saved.transposeSemitones,
    masterVolume: saved.masterVolume,
    playbackRate: saved.playbackRate,
    themeId: saved.themeId,
    bgSourceMode: saved.bgSourceMode || 'random',
    bgBuiltinId: saved.bgBuiltinId || '',
    bgSlideshowSec: saved.bgSlideshowSec ?? 30,
    bgUserCustomized: Boolean(saved.bgUserCustomized),
    bgEffectUserCustomized: Boolean(saved.bgEffectUserCustomized),
    bgEffect: initBgEffect,
    bgEffectDensity: saved.bgEffectDensity,
    bgEffectSpeed: saved.bgEffectSpeed,
    bgAudioReactive: initBgAudioReactive,
    bgCustomTop: saved.bgCustomTop,
    bgCustomBottom: saved.bgCustomBottom,
    bgDim: saved.bgDim,
    bgBlur: saved.bgBlur,
    uiAccentColor: saved.uiAccentColor,
    uiCardOpacity: saved.uiCardOpacity,
    uiCardBlur: saved.uiCardBlur,
    uiCardRadius: saved.uiCardRadius,
    particlesEnabled: initParticles,
    spectrumEnabled: saved.spectrumEnabled,
    adaptBoardShape: saved.adaptBoardShape,
    keyboardLayout: saved.keyboardLayout,
    qwertyEnabled: saved.qwertyEnabled,
    showKeyLabels: saved.showKeyLabels,
    practiceWaitMode: saved.practiceWaitMode,
    practiceShowHints: saved.practiceShowHints !== false,
    sidebarCollapsed: Boolean(saved.sidebarCollapsed),
    loopSpeedStep: saved.loopSpeedStep,
    playlistAutoNext: saved.playlistAutoNext,
    playlistShuffle: Boolean(saved.playlistShuffle),
    playlistSort: saved.playlistSort || 'recent',
    playlistCategory: saved.playlistCategory || 'all',
    phoneRatio: saved.phoneRatio,
    phoneCols: saved.phoneCols,
    phoneShowTitle: saved.phoneShowTitle,
    phoneShowProgress: saved.phoneShowProgress,
    phoneHideMuted: saved.phoneHideMuted,
    phoneShowBorder: saved.phoneShowBorder,
    phoneFontScale: saved.phoneFontScale ?? 100,
    phoneBoardScale: saved.phoneBoardScale ?? 100,
    phoneCustomSubtitle: saved.phoneCustomSubtitle ?? '',
    videoResolution: saved.videoResolution,
    videoFps: saved.videoFps === 120 ? 120 : (saved.videoFps === 60 ? 60 : 30),
    videoFormat: saved.videoFormat === 'webm' ? 'webm' : 'mp4',
    videoIntroSec: [0, 2, 3.5].includes(Number(saved.videoIntroSec)) ? Number(saved.videoIntroSec) : 2,
    videoIntroStyle: ['slide', 'starlight', 'focus'].includes(saved.videoIntroStyle) ? saved.videoIntroStyle : 'slide',
    videoOutroEnabled: saved.videoOutroEnabled !== false,
    fpsLimit: initialFps,
    perfMode: initialPerfMode,
    experimentalMode: initialExpMode,
    experimentalSavedSnapshot: saved.experimentalSavedSnapshot || null,
    expHdrBloom: Boolean(saved.expHdrBloom),
    expStageSpectrum: Boolean(saved.expStageSpectrum),
    expBgUltra: Boolean(saved.expBgUltra),
    expAudioMaster: Boolean(saved.expAudioMaster),
    expHumanizer: Boolean(saved.expHumanizer),
    expTelemetryHud: Boolean(saved.expTelemetryHud),
    expConstellation: Boolean(saved.expConstellation),
    expAmbientGlow: Boolean(saved.expAmbientGlow),
    expBodyResonance: Boolean(saved.expBodyResonance),
    concertTuningHz: [432, 440, 444].includes(Number(saved.concertTuningHz)) ? Number(saved.concertTuningHz) : 440,
    language: initialLang,
    countdownSec: saved.countdownSec
  }, null);

  if (el.stageSpectrumCanvas) {
    canvasManager.register(el.stageSpectrumCanvas, { maxDpr: 2 });
  }

  const engine = new SkyAudioEngine();
  engine.setMobileAudioProfile({
    liteActive: initialLiteActive,
    tier: devicePerfProfile.tier,
    shedLevel: 0
  });
  engine.setMasterVolume(saved.masterVolume);
  engine.setPlaybackRate(saved.playbackRate);
  engine.setGlobalSustain(saved.globalSustainEnabled);
  engine.setSpeakerSafeMode(saved.speakerSafeMode !== false);
  engine.setReverbPreset(saved.reverbPreset, saved.reverbWet);
  engine.setReverb(initialReverbEnabled);
  engine.setStereoAutoStage(initStereoStage);
  engine.setTranspose(saved.transposeSemitones);
  engine.setPracticeWaitMode(saved.practiceWaitMode, -1);

  starfield.setLiteMode(initialLiteActive);
  starfield.setEffect(initBgEffect);
  applyThemeToDocument(saved.themeId, starfield);

  const interaction = new BoardInteractionManager(engine);
  const webMidi = new WebMidiInput(engine, interaction);

  let cacheRestorePromise = null;
  const ensureCachedSamplesRestored = async () => {
    if (cacheRestorePromise) return cacheRestorePromise;
    cacheRestorePromise = (async () => {
      let prog = null;
      try {
        const res = await engine.restoreCachedSamples({
          onProgress: ({ done, total, pct }) => {
            if (total <= 0) return;
            if (!prog) prog = taskProgress.start(t('audio.restoreCache'), t('audio.filesProgress', { done: 0, total }), pct);
            else prog.update(pct, t('audio.filesProgress', { done, total }));
          }
        });
        if (prog) prog.done();
        if (res.decodedCount > 0) {
          store.emit('samples:updated');
        }
      } catch (_) {
        if (prog) prog.fail();
      }
    })();
    return cacheRestorePromise;
  };

  let header = null;
  let sidebar = null;
  let playlist = null;
  let midiStudio = null;
  let styleChoiceModal = null;
  let practice = null;
  let composer = null;
  let sheetRecorder = null;
  let appearance = null;
  let transport = null;
  let stageNoteStrip = null;

  const restoreSongStageIfLoaded = () => {
    const cur = store.getState();
    if (!cur.song || cur.song.isFreePlay) return false;
    const isSingle = cur.song.layers.length <= 1;
    document.body.classList.remove('free-play-active');
    document.body.classList.toggle('single-layer-song', isSingle);
    el.emptyState?.classList.add('hidden');
    el.emptyResumeBtn?.classList.add('hidden');
    const activeVm = getEffectiveViewMode(cur);
    el.multiGrid?.classList.toggle('hidden', activeVm !== 'multi');
    el.mergedView?.classList.toggle('hidden', activeVm !== 'merged');
    el.controlsDock?.classList.remove('hidden');
    el.controlsDock?.classList.remove('free-play-mode');
    el.freePlayBar?.classList.add('hidden');
    el.songBadges?.classList.remove('hidden');
    el.practiceHeaderBtn?.classList.remove('hidden');
    el.viewToggleBtn?.classList.toggle('hidden', isSingle);
    if (el.songTitle) {
      el.songTitle.textContent = cur.song.name;
      el.songTitle.title = t('header.renameHint', { name: cur.song.name });
      el.songTitle.classList.add('editable');
    }
    el.editSongTitleBtn?.classList.remove('hidden');
    store.setState({ homeViewActive: false }, 'view:home', { homeViewActive: false });
    return true;
  };

  const syncExperimentalSubsystems = () => {
    const s = store.getState();
    const expOn = Boolean(s.experimentalMode);
    const bgUltra = Boolean((expOn && s.expBgUltra) || s.perfMode === 'ultra');
    const audioUltra = Boolean(expOn && s.expAudioMaster);
    const bodyResonanceOn = Boolean(expOn && s.expBodyResonance);
    const humanizerOn = Boolean(expOn && s.expHumanizer);
    const showStageSpec = Boolean(expOn && s.expStageSpectrum && !s.phoneStudio && !s.homeViewActive);
    const showTelemetry = Boolean(expOn && s.expTelemetryHud);

    document.documentElement.classList.toggle('ultra-mode', expOn);
    canvasManager.setUltraDprMode(bgUltra);
    starfield.setUltraQuality(Boolean(expOn && s.expBgUltra));
    engine.setUltraAudioMaster(audioUltra);
    engine.setBodyResonanceEnabled(bodyResonanceOn);
    engine.setHumanizerEnabled(humanizerOn);
    engine.setConcertTuningHz(s.concertTuningHz || 440);
    engine.setExtendedTranspose(expOn);

    el.ultraHeaderBadge?.classList.toggle('hidden', !expOn);
    el.telemetryHud?.classList.toggle('hidden', !showTelemetry);
    el.stageSpectrumCanvas?.classList.toggle('hidden', !showStageSpec);
    appearance?.applyAllToDocument?.();
  };

  const actions = {
    async setLanguage(langSetting) {
      const { setting, locale } = await applyI18nLanguage(langSetting);
      store.setState({ language: setting }, 'lang:changed', { language: setting, locale });
      saveSettings({ language: setting });
      const cur = store.getState();
      if (cur.homeViewActive && cur.song && !cur.song.isFreePlay && el.emptyResumeLabel) {
        el.emptyResumeLabel.textContent = t('welcome.resume', { name: cur.song.name });
      }
      store.emit('settings:changed', store.getState());
    },

    setFpsLimit(rawFps) {
      const fpsLimit = normalizeFpsLimit(rawFps);
      store.setState({ fpsLimit }, 'settings:changed');
      saveSettings({ fpsLimit });
      showToast(
        fpsLimit === 0 ? t('toast.fpsUnlimited') : t('toast.fpsChanged', { fps: fpsLimit }),
        { type: 'info', duration: 1800 }
      );
    },

    isMobileLiteActive() {
      return perfGovernor.isLiteActive(store.getState().perfMode);
    },

    setPerfMode(rawMode) {
      const perfMode = normalizePerfMode(rawMode);
      const cur = store.getState();

      // Two-way quality sync: selecting Max ('ultra') automatically enables Experimental Mode
      if (perfMode === 'ultra') {
        if (!cur.experimentalMode) {
          actions.setExperimentalMode(true, { fromPerfMode: true });
          return;
        }
        perfGovernor.setPerfMode('ultra');
        perfGovernor.reset();
        document.documentElement.classList.remove('mobile-lite');
        canvasManager.setMobileLiteMode(false);
        starfield.setLiteMode(false);
        engine.setMobileAudioProfile({
          liteActive: false,
          tier: devicePerfProfile.tier,
          shedLevel: 0
        });
        store.setState({ perfMode: 'ultra' }, 'settings:changed');
        saveSettings({ perfMode: 'ultra' });
        syncExperimentalSubsystems();
        appearance?.syncUI?.();
        showToast(t('toast.perfModeUltra'), { type: 'success', duration: 2600 });
        return;
      }

      // Two-way quality sync: switching away from Max automatically disables Experimental Mode & restores snapshot
      if (cur.experimentalMode) {
        actions.setExperimentalMode(false, { overridePerfMode: perfMode, silentToast: true });
      }

      perfGovernor.setPerfMode(perfMode);
      const liteActive = isLiteProfileActive(perfMode, devicePerfProfile);
      document.documentElement.classList.toggle('mobile-lite', liteActive);
      canvasManager.setMobileLiteMode(liteActive);
      starfield.setLiteMode(liteActive);

      const postCur = store.getState();
      if (perfMode === 'lite') {
        engine.setMobileAudioProfile({
          liteActive: true,
          tier: devicePerfProfile.tier,
          shedLevel: perfGovernor.shedLevel
        });
        engine.setReverb(false);
        engine.setStereoAutoStage(false);
        starfield.setEffect('none');
        const litePatch = {
          perfMode: 'lite',
          bgEffect: 'none',
          bgEffectUserCustomized: false,
          bgAudioReactive: false,
          particlesEnabled: false,
          reverbEnabled: false,
          stereoAutoStage: false
        };
        store.setState(litePatch, 'settings:changed');
        saveSettings({ ...litePatch, mobileLiteDefaultsApplied: true });
        syncExperimentalSubsystems();
        appearance?.syncUI?.();
        showToast(t('toast.perfModeLite'), { type: 'info', duration: 2400 });
        return;
      }

      if (perfMode === 'full') {
        perfGovernor.reset();
        engine.setMobileAudioProfile({
          liteActive: false,
          tier: devicePerfProfile.tier,
          shedLevel: 0
        });
        const fullPatch = { perfMode: 'full' };
        if (!postCur.bgEffectUserCustomized && postCur.bgEffect === 'none') {
          const matchedBg = getBuiltinBackgroundById(postCur.bgBuiltinId);
          fullPatch.bgEffect = matchedBg ? matchedBg.effect : 'stars';
          starfield.setEffect(fullPatch.bgEffect);
        }
        store.setState(fullPatch, 'settings:changed');
        saveSettings(fullPatch);
        syncExperimentalSubsystems();
        appearance?.syncUI?.();
        showToast(t('toast.perfModeFull'), { type: 'info', duration: 2200 });
        return;
      }

      engine.setMobileAudioProfile({
        liteActive,
        tier: devicePerfProfile.tier,
        shedLevel: perfGovernor.shedLevel
      });
      store.setState({ perfMode: 'auto' }, 'settings:changed');
      saveSettings({ perfMode: 'auto' });
      syncExperimentalSubsystems();
      appearance?.syncUI?.();
      showToast(t('toast.perfModeAuto'), { type: 'info', duration: 2000 });
    },

    setExperimentalMode(enabled, { overridePerfMode = null, silentToast = false, fromPerfMode = false } = {}) {
      const nextOn = Boolean(enabled);
      const cur = store.getState();
      if (nextOn === Boolean(cur.experimentalMode)) return;

      if (nextOn) {
        const safePrevPerf = cur.perfMode === 'ultra' ? 'auto' : cur.perfMode;
        const snapshot = cur.experimentalSavedSnapshot || {
          perfMode: safePrevPerf,
          fpsLimit: cur.fpsLimit,
          speakerSafeMode: cur.speakerSafeMode,
          videoResolution: cur.videoResolution,
          videoFps: cur.videoFps,
          videoFormat: cur.videoFormat,
          bgEffectDensity: cur.bgEffectDensity,
          bgAudioReactive: cur.bgAudioReactive,
          particlesEnabled: cur.particlesEnabled,
          spectrumEnabled: cur.spectrumEnabled
        };
        perfGovernor.setPerfMode('ultra');
        perfGovernor.reset();
        document.documentElement.classList.remove('mobile-lite');
        canvasManager.setMobileLiteMode(false);
        starfield.setLiteMode(false);
        engine.setMobileAudioProfile({ liteActive: false, tier: devicePerfProfile.tier, shedLevel: 0 });
        engine.setSpeakerSafeMode(false);

        const ultraPatch = {
          experimentalMode: true,
          experimentalSavedSnapshot: snapshot,
          perfMode: 'ultra',
          fpsLimit: 0,
          speakerSafeMode: false,
          videoResolution: '2160p',
          videoFps: 60,
          videoFormat: 'mp4',
          bgEffectDensity: Math.max(Number(cur.bgEffectDensity) || 100, 180),
          bgAudioReactive: true,
          particlesEnabled: true,
          spectrumEnabled: true,
          expHdrBloom: true,
          expBgUltra: true,
          expStageSpectrum: true,
          expAudioMaster: true,
          expHumanizer: true,
          expTelemetryHud: true,
          expConstellation: true,
          expAmbientGlow: true,
          expBodyResonance: true
        };
        if (!cur.bgEffectUserCustomized && cur.bgEffect === 'none') {
          const matchedBg = getBuiltinBackgroundById(cur.bgBuiltinId);
          ultraPatch.bgEffect = matchedBg ? matchedBg.effect : 'cosmos';
          starfield.setEffect(ultraPatch.bgEffect);
        }
        store.setState(ultraPatch, 'settings:changed');
        saveSettings(ultraPatch);
        syncExperimentalSubsystems();
        appearance?.syncUI?.();
        if (!silentToast) {
          showToast(t(fromPerfMode ? 'toast.perfModeUltra' : 'toast.expOn'), { type: 'success', duration: 3200 });
        }
        return;
      }

      const snap = cur.experimentalSavedSnapshot || {};
      const snapPerf = snap.perfMode && snap.perfMode !== 'ultra' ? snap.perfMode : 'auto';
      const restoredPerf = normalizePerfMode(overridePerfMode || snapPerf);
      const restoredFps = normalizeFpsLimit(snap.fpsLimit ?? 60);
      const restoredSpeakerSafe = snap.speakerSafeMode !== false;
      const restoredTranspose = Math.max(-12, Math.min(12, cur.transposeSemitones || 0));

      perfGovernor.setPerfMode(restoredPerf);
      const liteActive = isLiteProfileActive(restoredPerf, devicePerfProfile);
      document.documentElement.classList.toggle('mobile-lite', liteActive);
      canvasManager.setMobileLiteMode(liteActive);
      starfield.setLiteMode(liteActive);
      engine.setMobileAudioProfile({ liteActive, tier: devicePerfProfile.tier, shedLevel: perfGovernor.shedLevel });
      engine.setSpeakerSafeMode(restoredSpeakerSafe);
      engine.setExtendedTranspose(false);
      if (restoredTranspose !== cur.transposeSemitones) {
        engine.setTranspose(restoredTranspose);
      }

      const offPatch = {
        experimentalMode: false,
        experimentalSavedSnapshot: null,
        perfMode: restoredPerf,
        fpsLimit: restoredFps,
        speakerSafeMode: restoredSpeakerSafe,
        videoResolution: snap.videoResolution || '1080p',
        videoFps: snap.videoFps === 120 ? 120 : (snap.videoFps === 60 ? 60 : 30),
        videoFormat: snap.videoFormat === 'webm' ? 'webm' : 'mp4',
        bgEffectDensity: snap.bgEffectDensity ?? 100,
        bgAudioReactive: snap.bgAudioReactive ?? true,
        particlesEnabled: snap.particlesEnabled ?? true,
        spectrumEnabled: snap.spectrumEnabled ?? true,
        transposeSemitones: restoredTranspose,
        expHdrBloom: false,
        expBgUltra: false,
        expStageSpectrum: false,
        expAudioMaster: false,
        expHumanizer: false,
        expTelemetryHud: false,
        expConstellation: false,
        expAmbientGlow: false,
        expBodyResonance: false
      };
      store.setState(offPatch, 'settings:changed');
      saveSettings(offPatch);
      syncExperimentalSubsystems();
      appearance?.syncUI?.();
      if (!silentToast) {
        showToast(t('toast.expOff'), { type: 'info', duration: 2600 });
      }
    },

    setExperimentalOption(key, enabled) {
      const allowed = new Set([
        'expHdrBloom',
        'expBgUltra',
        'expStageSpectrum',
        'expAudioMaster',
        'expHumanizer',
        'expTelemetryHud',
        'expConstellation',
        'expAmbientGlow',
        'expBodyResonance'
      ]);
      if (!allowed.has(key)) return;
      const val = Boolean(enabled);
      store.setState({ [key]: val }, 'settings:changed');
      saveSettings({ [key]: val });
      syncExperimentalSubsystems();
    },

    setConcertTuningHz(rawHz) {
      const hz = [432, 440, 444].includes(Number(rawHz)) ? Number(rawHz) : 440;
      engine.setConcertTuningHz(hz);
      store.setState({ concertTuningHz: hz }, 'settings:changed');
      saveSettings({ concertTuningHz: hz });
    },

    closeHeaderMenus() {
      header?.closeAllMenus();
      transport?.closeSpeedPopover?.();
      appearance?.close();
      closeLayerInfoPopover();
    },

    libraryError(error) {
      showToast(t('toast.libraryFailed', { msg: error.message }), { duration: 5000, type: 'error' });
      return false;
    },

    async renameCurrentSong(newName) {
      const s = store.getState();
      const trimmed = String(newName || '').trim();
      if (!s.song || s.song.isFreePlay || !trimmed) return;

      const patchJsonName = (jsonData) => {
        if (!jsonData) return;
        if (Array.isArray(jsonData) && jsonData[0] && typeof jsonData[0] === 'object') {
          jsonData[0].name = trimmed;
        } else if (typeof jsonData === 'object') {
          jsonData.name = trimmed;
        }
      };

      s.song.name = trimmed;
      patchJsonName(s.rawJson);
      if (s.midiVariants) {
        patchJsonName(s.midiVariants.enhanced);
        patchJsonName(s.midiVariants.classic);
      }

      if (el.songTitle) {
        el.songTitle.textContent = trimmed;
        el.songTitle.title = t('header.renameHint', { name: trimmed });
      }
      if (el.phoneSongTitle) el.phoneSongTitle.textContent = trimmed;
      if (el.ytTitleChip) el.ytTitleChip.textContent = trimmed;

      if (playlist) {
        try {
          await playlist.renameCurrentSong(trimmed, s.rawJson, s.midiVariants);
        } catch (err) { return actions.libraryError(err); }
      }
      store.emit('playback:state', { isPlaying: engine.isPlaying });
      showToast(t('toast.renamed', { name: trimmed }), { type: 'success', duration: 2000 });
    },

    closeMobileSidebar() {
      sidebar?.closeMobile();
    },

    openMobileSidebar() {
      if (sidebar?.isMobileViewport()) {
        sidebar.setMobileOpen(true);
      }
    },

    backToMobileSidebar() {
      actions.closeHeaderMenus();
      if (midiStudio?.isOpen()) midiStudio.close();
      if (sidebar?.isMobileViewport()) {
        sidebar.setMobileOpen(true);
      }
    },

    mobileNavigateBack() {
      if (header?.hasOpenMenu() || appearance?.isOpen() || transport?.hasOpenSpeedPopover()) {
        actions.closeHeaderMenus();
        return;
      }
      if (composer?.active) {
        composer.close({ applied: false });
        return;
      }
      if (practice?.active) {
        practice.close();
        return;
      }
      const cur = store.getState();
      if (cur.phoneStudio) {
        phoneStudio?.setActive(false);
        return;
      }
      if (cur.focusLayer >= 0) {
        actions.setFocusLayer(-1);
        return;
      }
      if (!cur.homeViewActive) {
        actions.goHome();
      }
    },

    exitComposerFromPrompt() {
      if (composer?.active) {
        composer.close({ applied: false });
      }
    },

    goHome() {
      actions.closeHeaderMenus();
      if (composer?.active) composer.close({ applied: false });
      if (practice?.active) practice.close();
      if (store.getState().phoneStudio) phoneStudio.setActive(false);
      if (store.getState().cleanMode) {
        document.body.classList.remove('clean-mode');
        store.setState({ cleanMode: false }, null);
      }
      if (store.getState().focusLayer >= 0) {
        actions.setFocusLayer(-1, { silent: true });
      }
      if (engine.isPlaying) {
        engine.pause();
        store.emit('playback:state', { isPlaying: false });
      }
      const cur = store.getState();
      if (cur.song?.isFreePlay) {
        engine.stop();
        engine.song = null;
        document.body.classList.remove('free-play-active', 'single-layer-song');
        store.setState({
          song: null,
          rawJson: null,
          midiVariants: null,
          activeMidiStyle: 'enhanced',
          focusLayer: -1,
          homeViewActive: true
        }, 'view:home', { homeViewActive: true });
      } else {
        document.body.classList.remove('free-play-active');
        store.setState({ homeViewActive: true }, 'view:home', { homeViewActive: true });
      }
      const realSong = store.getState().song;
      el.emptyState?.classList.remove('hidden');
      if (el.emptyResumeBtn) {
        const hasRealSong = Boolean(realSong && !realSong.isFreePlay);
        el.emptyResumeBtn.classList.toggle('hidden', !hasRealSong);
        if (hasRealSong && el.emptyResumeLabel) {
          el.emptyResumeLabel.textContent = t('welcome.resume', { name: realSong.name });
          el.emptyResumeBtn.title = realSong.name;
        }
      }
      el.multiGrid?.classList.add('hidden');
      el.layerGridToolbar?.classList.add('hidden');
      el.mergedView?.classList.add('hidden');
      el.controlsDock?.classList.add('hidden');
      el.songBadges?.classList.add('hidden');
      el.viewToggleBtn?.classList.add('hidden');
      if (el.songTitle) {
        el.songTitle.textContent = 'Sky Composer';
        el.songTitle.title = '';
      }
    },

    returnToVisualizer() {
      actions.closeHeaderMenus();
      if (composer?.active) composer.close({ applied: false });
      if (practice?.active) practice.close();
      if (store.getState().phoneStudio) phoneStudio.setActive(false);
      const s = store.getState();
      if (s.song && !s.song.isFreePlay) {
        restoreSongStageIfLoaded();
        return;
      }
      if (s.song?.isFreePlay) {
        if (engine.isPlaying) {
          engine.pause();
          store.emit('playback:state', { isPlaying: false });
        }
        const list = s.playlist;
        if (list && list.length > 0) {
          playlist?.selectSong(list[0].id, false);
        } else {
          actions.goHome();
        }
        return;
      }
      if (s.playlist && s.playlist.length > 0) {
        playlist?.selectSong(s.playlist[0].id, false);
        return;
      }
      showToast(t('toast.openSongFirst'), { type: 'info' });
    },

    closePlaylistPopover() {
      playlist?.closePopover();
    },

    hasOpenPlaylistPopover() {
      return playlist?.hasOpenPopover() || false;
    },

    async loadSkysheetData(jsonObj, sourceLabel, opts = {}) {
      try {
        if (composer?.active) composer.close({ applied: true });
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

        // Preserve user's active Reverb preference regardless of song JSON flag
        const curState = store.getState();
        const revOn = Boolean(curState.reverbEnabled && curState.reverbPreset !== 'off' && curState.reverbWet > 0);
        engine.setReverb(revOn);
        store.setState({ reverbEnabled: revOn }, null);

        const midiVariants = (opts.midiVariants && opts.midiVariants.enhanced && opts.midiVariants.classic)
          ? opts.midiVariants
          : null;
        const activeMidiStyle = opts.activeMidiStyle === 'classic' ? 'classic' : 'enhanced';
        const hasRef = engine.hasReferenceWav() || Boolean(opts.lazyMidiBuffer);
        store.setState({
          rawJson: jsonObj,
          sourceFileName,
          midiVariants,
          activeMidiStyle,
          song: parsed,
          homeViewActive: false,
          focusLayer: -1,
          waitingKeys: [],
          currentLyricText: '',
          lazyMidiBuffer: opts.lazyMidiBuffer || null,
          lazyMidiName: opts.lazyMidiName || '',
          hasReferenceWav: hasRef,
          compareWavActive: false
        }, 'song:loaded', parsed);
        store.emit('midiStyle:changed', { style: activeMidiStyle });
        const activeVm = getEffectiveViewMode(store.getState());
        el.emptyResumeBtn?.classList.add('hidden');
        el.multiGrid?.classList.toggle('hidden', activeVm !== 'multi');
        el.mergedView?.classList.toggle('hidden', activeVm !== 'merged');
        store.emit('compareWav:changed', {
          hasReferenceWav: hasRef,
          compareWavActive: false
        });

        let saveError;
        if (!opts.skipLibrarySave && playlist && sourceLabel !== 'default') {
          await playlist.addOrUpdateSong({
            name: parsed.name,
            fileName: sourceFileName,
            rawJson: jsonObj,
            lyrics: store.getState().lyrics,
            midiVariants,
            activeMidiStyle
          }).catch(err => {
            saveError = err;
            store.setState({ currentSongId: null });
          });
        }

        store.emit('settings:changed', store.getState());

        if (location.protocol !== 'file:') {
          const instNames = parsed.layers.map((l) => l.name);
          const uncachedTotal = engine.countUncachedBuiltinFiles(instNames);
          const fetchProg = uncachedTotal > 0
            ? taskProgress.start(t('audio.fetchingSamples'), t('audio.filesProgress', { done: 0, total: uncachedTotal }), 5)
            : null;
          try {
            await engine.autoFetchSamples(instNames, {
              onProgress: fetchProg
                ? ({ done, total, pct, instName }) => {
                  fetchProg.update(pct, `${instName} · ${done} / ${total}`);
                }
                : null
            });
            if (fetchProg) fetchProg.done();
            store.emit('samples:updated');
          } catch (_) {
            if (fetchProg) fetchProg.fail();
          }
        }
        if (saveError) return actions.libraryError(saveError);
        return true;
      } catch (err) {
        reportRuntimeError('loadSkysheetData', err);
        showToast(t('toast.readError', { source: sourceLabel ? ` (${sourceLabel})` : '', msg: err.message }), { duration: 4000, type: 'error' });
        return false;
      }
    },

    async retryLoadMissingSamples() {
      if (actions._retryingSamples) return;
      const song = store.getState().song;
      if (!song || location.protocol === 'file:') return;
      const missing = [...new Set(song.layers.map((l) => l.name))].filter(
        (name) => !engine.hasSampleForInstrument(name) && Boolean(resolveBuiltinInstrument(name))
      );
      if (missing.length === 0) {
        store.emit('samples:updated');
        return;
      }
      actions._retryingSamples = true;
      const uncachedTotal = engine.countUncachedBuiltinFiles(missing);
      const fetchProg = taskProgress.start('Thử tải lại mẫu nhạc cụ Sky', `0 / ${Math.max(1, uncachedTotal)} tệp`, 5);
      store.emit('samples:updated');
      try {
        const loaded = await engine.autoFetchSamples(missing, {
          onProgress: ({ done, total, pct, instName }) => {
            fetchProg.update(pct, `${instName} · ${done} / ${total}`);
          }
        });
        fetchProg.done();
        store.emit('samples:updated');
        if (loaded > 0) {
          showToast(`Đã tải lại ${loaded} bộ mẫu nhạc cụ Sky`, { type: 'success' });
        } else {
          showToast('Vẫn chưa thể tải mẫu âm thanh — Hãy kiểm tra kết nối mạng', { type: 'warn' });
        }
      } catch (err) {
        fetchProg.fail();
        reportRuntimeError('retryLoadMissingSamples', err);
        showToast('Không thể tải mẫu nhạc cụ — Hãy kiểm tra kết nối mạng', { type: 'error' });
      } finally {
        actions._retryingSamples = false;
        store.emit('samples:updated');
      }
    },

    promptMidiStyleChoice(opts = {}) {
      if (!styleChoiceModal) return Promise.resolve(opts.currentStyle === 'classic' ? 'classic' : 'enhanced');
      return styleChoiceModal.prompt(opts);
    },

    async switchActiveMidiStyle(targetStyle = null, { silentToast = false } = {}) {
      const s = store.getState();
      if (!s.midiVariants?.enhanced || !s.midiVariants?.classic) return false;
      const nextStyle = (targetStyle === 'classic' || targetStyle === 'enhanced')
        ? targetStyle
        : (s.activeMidiStyle === 'classic' ? 'enhanced' : 'classic');
      if (nextStyle === s.activeMidiStyle) return true;

      const nextRawJson = s.midiVariants[nextStyle];
      if (!nextRawJson) return false;

      const wasPlaying = engine.isPlaying;
      const prevTimeMs = engine.getCurrentTimeMs();
      const wasCompareWav = Boolean(s.compareWavActive && engine.hasReferenceWav());
      const revOn = Boolean(s.reverbEnabled && s.reverbPreset !== 'off' && s.reverbWet > 0);
      if (wasPlaying) engine.pause();

      const parsed = parseSkysheet(nextRawJson);
      if (s.sourceFileName && s.sourceFileName !== 'default' && s.sourceFileName !== 'freeplay' && isGenericSongTitle(parsed.name)) {
        const rescued = cleanFileBaseTitle(s.sourceFileName);
        if (rescued && !isGenericSongTitle(rescued)) {
          parsed.name = rescued;
        }
      }

      engine.loadSong(parsed);
      engine.setReverb(revOn);
      if (prevTimeMs > 0) {
        engine.seek(Math.min(prevTimeMs, parsed.durationMs));
      }
      if (wasCompareWav && engine.hasReferenceWav()) {
        engine.setCompareWavEnabled(true);
      }

      store.setState({
        rawJson: nextRawJson,
        song: parsed,
        activeMidiStyle: nextStyle,
        focusLayer: -1,
        waitingKeys: []
      }, 'song:loaded', parsed);
      store.emit('midiStyle:changed', { style: nextStyle });

      const activeVm = getEffectiveViewMode(store.getState());
      el.multiGrid?.classList.toggle('hidden', activeVm !== 'multi');
      el.mergedView?.classList.toggle('hidden', activeVm !== 'merged');

      if (playlist) {
        try {
          await playlist.updateCurrentSongMidiStyle(nextStyle, nextRawJson, parsed.name);
        } catch (err) { actions.libraryError(err); silentToast = true; }
      }

      if (typeof location !== 'undefined' && location.protocol !== 'file:') {
        const instNames = parsed.layers.map((l) => l.name);
        if (engine.countUncachedBuiltinFiles(instNames) > 0) {
          engine.autoFetchSamples(instNames).then((cnt) => {
            if (cnt > 0) store.emit('samples:updated');
          }).catch(() => {});
        }
      }

      if (wasPlaying) {
        engine.play();
        store.emit('playback:state', { isPlaying: engine.isPlaying });
      }

      if (!silentToast) {
        const styleTitle = MIDI_CONVERSION_STYLES[nextStyle]?.label || nextStyle;
        showToast(`Đã chuyển sang phong cách: ${styleTitle}`, { type: 'info', duration: 2200 });
      }
      return true;
    },

    async ensureStyleSelectedForAction(actionLabel = '') {
      const s = store.getState();
      if (!s.song || s.song.isFreePlay || !s.midiVariants?.enhanced || !s.midiVariants?.classic) {
        return {
          style: s.activeMidiStyle || 'enhanced',
          song: s.song,
          rawJson: s.rawJson
        };
      }
      const picked = await actions.promptMidiStyleChoice({
        actionLabel,
        enhancedJson: s.midiVariants.enhanced,
        classicJson: s.midiVariants.classic,
        currentStyle: s.activeMidiStyle
      });
      if (!picked) return null;
      if (picked !== s.activeMidiStyle) {
        await actions.switchActiveMidiStyle(picked, { silentToast: true });
      }
      const next = store.getState();
      return {
        style: picked,
        song: next.song,
        rawJson: next.rawJson
      };
    },

    async openMidiStudio(opts = {}) {
      (await getMidiStudio()).open(opts);
    },

    async handleSingleMusicFile(file, loadImmediately = true, batchProgress = null, batchCollector = null) {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.lrc')) {
        await actions.handleLrcFile(file);
        return null;
      }
      if (lowerName.endsWith('.mid') || lowerName.endsWith('.midi')) {
        const runMidi = async (update) => {
          update(6, `Đang đọc ${file.name}`);
          const arr = await file.arrayBuffer();
          const opts = (await getMidiStudio()).getDefaultOptions();
          const { jsonObj, midiVariants, activeMidiStyle } = await workerClient.convertDirectMidi(arr, file.name, opts, {
            wantReferenceWav: false,
            onProgress: (pct, stage) => update(pct, stage)
          });
          if (loadImmediately) {
            update(98, 'Đang mở bản nhạc');
            if (!await actions.loadSkysheetData(jsonObj, file.name, {
              lazyMidiBuffer: arr,
              lazyMidiName: file.name,
              midiVariants,
              activeMidiStyle
            })) return false;
          } else if (batchCollector) {
            const parsed = parseSkysheet(jsonObj);
            batchCollector.push({
              name: parsed.name,
              fileName: file.name,
              rawJson: jsonObj,
              midiVariants,
              activeMidiStyle
            });
          } else if (playlist) {
            const parsed = parseSkysheet(jsonObj);
            await playlist.addOrUpdateSong({
              name: parsed.name,
              fileName: file.name,
              rawJson: jsonObj,
              midiVariants,
              activeMidiStyle
            });
          }
          return jsonObj;
        };
        if (batchProgress) {
          return runMidi((pct, stage) => batchProgress(pct, stage));
        }
        return taskProgress.run('Chuyển đổi tệp MIDI', runMidi, { detail: file.name });
      }

      const runJson = async (update) => {
        update(18, `Đang đọc ${file.name}`);
        const text = await file.text();
        const data = text.length > 80000
          ? await workerClient.parseJsonText(text, (pct, stage) => update(20 + Math.round(pct * 0.65), stage))
          : JSON.parse(text);
        update(90, 'Đang dựng bản nhạc');
        await yieldToMain();
        if (loadImmediately) {
          if (!await actions.loadSkysheetData(data, file.name)) return false;
        } else if (batchCollector) {
          const parsed = parseSkysheet(data);
          batchCollector.push({ name: parsed.name, fileName: file.name, rawJson: data });
        } else if (playlist) {
          const parsed = parseSkysheet(data);
          await playlist.addOrUpdateSong({ name: parsed.name, fileName: file.name, rawJson: data });
        }
        return data;
      };
      if (batchProgress) {
        return runJson((pct, stage) => batchProgress(pct, stage));
      }
      return taskProgress.run('Mở bản nhạc Skysheet', runJson, { detail: file.name });
    },

    async handleMultipleFiles(fileList, opts = {}) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;

      const forceBatch = Boolean(opts?.forceBatch);
      // Interactive MIDI Studio trigger: single .mid file (unless importing from a folder batch)
      const midiFiles = files.filter((f) => /\.(mid|midi)$/i.test(f.name));
      const jsonFiles = files.filter((f) => /\.(json|txt|skysheet)$/i.test(f.name));
      if (!forceBatch && midiFiles.length === 1 && jsonFiles.length === 0) {
        for (const f of files) {
          if (f.name.toLowerCase().endsWith('.lrc')) await actions.handleLrcFile(f);
        }
        await (await getMidiStudio()).loadMidiFile(midiFiles[0]);
        return;
      }

      const musicFiles = forceBatch
        ? files.filter((f) => /\.(json|txt|skysheet|mid|midi|lrc)$/i.test(f.name) && !f.name.startsWith('.'))
        : files.filter((f) => !/\.(wav|mp3|ogg|m4a|flac)$/i.test(f.name.toLowerCase()));
      if (musicFiles.length === 0) {
        showToast(t('playlist.noMatch'), { type: 'warn' });
        return;
      }
      const isBatch = musicFiles.length > 1;
      const batchHandle = isBatch
        ? taskProgress.start('Nhập danh sách tệp', `0 / ${musicFiles.length} tệp`, 4)
        : null;

      let loadedFirstSong = false;
      let addedCount = 0;
      const pendingLibraryEntries = isBatch ? [] : null;

      try {
        if (isBatch) await waitNextPaint();
        for (let i = 0; i < musicFiles.length; i++) {
          const file = musicFiles[i];
          const lower = file.name.toLowerCase();
          if (lower.endsWith('.lrc')) {
            await actions.handleLrcFile(file);
            continue;
          }
          try {
            const subReporter = batchHandle
              ? (subPct, stage) => {
                const overall = Math.round(((i + Math.max(0, Math.min(100, subPct)) / 100) / musicFiles.length) * 100);
                batchHandle.update(overall, `${i + 1}/${musicFiles.length} · ${stage || file.name}`);
              }
              : null;
            if (batchHandle) {
              batchHandle.update(Math.round((i / musicFiles.length) * 100), `${i + 1}/${musicFiles.length} · ${file.name}`);
            }
            const result = await actions.handleSingleMusicFile(file, !loadedFirstSong, subReporter, pendingLibraryEntries);
            if (result === false) {
              batchHandle?.fail();
              return;
            }
            loadedFirstSong = true;
            addedCount++;
          } catch (err) {
            showToast(`Lỗi đọc ${file.name}: ${err.message}`, { type: 'error' });
          }
          if (isBatch) await yieldToMain();
        }
        if (pendingLibraryEntries && pendingLibraryEntries.length > 0 && playlist) {
          if (batchHandle) batchHandle.update(97, `Lưu ${pendingLibraryEntries.length} bài vào thư viện`);
          await playlist.addSongsBatch(pendingLibraryEntries);
        }
        if (batchHandle) batchHandle.done();
      } catch (err) {
        if (batchHandle) batchHandle.fail();
        return actions.libraryError(err);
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
      await enableRecording();
      if (composer?.active) composer.close({ applied: false });
      if (practice?.active) practice.close();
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
    },

    async loadSampleFiles(fileList) {
      const { decodedCount, instrumentsFound } = await taskProgress.run(
        'Nạp thư mục mẫu âm thanh',
        (update) => engine.loadSamplesFromFileList(fileList, {
          onProgress: ({ done, total, pct, stage }) => {
            update(pct, total > 0 ? `${stage || 'Giải mã'} (${done}/${total})` : (stage || ''));
          }
        }),
        { detail: 'Đang quét tệp âm thanh' }
      );
      store.emit('samples:updated');
      if (decodedCount > 0) {
        showToast(`Đã nạp ${decodedCount} âm thanh (${instrumentsFound.length} nhạc cụ)`, { type: 'success' });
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
      if (store.getState().homeViewActive) restoreSongStageIfLoaded();
      const cur = store.getState();
      if (cur.song && cur.song.layers.length <= 1) return;
      const next = cur.viewMode === 'multi' ? 'merged' : 'multi';
      store.setState({ viewMode: next }, 'view:changed', { viewMode: next });
      saveSettings({ viewMode: next });
    },

    setGlobalSustain(enabled) {
      engine.setGlobalSustain(enabled);
      store.setState({ globalSustainEnabled: enabled }, 'settings:changed');
      store.emit('timeline:rebuild');
      saveSettings({ globalSustainEnabled: enabled });
    },

    setSpeakerSafeMode(enabled) {
      const next = Boolean(enabled);
      engine.setSpeakerSafeMode(next);
      store.setState({ speakerSafeMode: next }, 'settings:changed');
      saveSettings({ speakerSafeMode: next });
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
      const limit = store.getState().experimentalMode ? 24 : 12;
      const clamped = Math.max(-limit, Math.min(limit, Math.round(semitones)));
      engine.setTranspose(clamped);
      store.setState({ transposeSemitones: clamped }, 'settings:changed');
      saveSettings({ transposeSemitones: clamped });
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
        showToast('Đã sẵn sàng nhận đàn MIDI rời qua cáp USB', { type: 'info' });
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

    async toggleCompareWav() {
      const s = store.getState();
      if (!engine.hasReferenceWav() && s.lazyMidiBuffer) {
        const targetSong = s.song;
        try {
          const synth = await taskProgress.run(
            'Tạo âm thanh gốc từ MIDI',
            (update) => workerClient.synthesizeMidiWav(
              s.lazyMidiBuffer,
              s.lazyMidiName || s.sourceFileName || 'MIDI Song.mid',
              { onProgress: (pct, stage) => update(pct, stage) }
            ),
            { detail: s.lazyMidiName || targetSong?.name || '' }
          );
          if (store.getState().song !== targetSong) return;
          if (synth && synth.mono && synth.mono.length > 0) {
            engine.setReferenceWavPcm(synth);
            store.setState({ lazyMidiBuffer: null, hasReferenceWav: true }, null);
          }
        } catch (err) {
          showToast(`Không thể tạo âm thanh gốc: ${err.message}`, { type: 'error' });
          return;
        }
      }
      if (!engine.hasReferenceWav()) {
        showToast('Bài nhạc này không có bản MIDI gốc để nghe đối chiếu', { type: 'warn' });
        return;
      }
      const next = !store.getState().compareWavActive;
      const active = engine.setCompareWavEnabled(next);
      store.setState({ compareWavActive: active }, 'compareWav:changed', {
        hasReferenceWav: engine.hasReferenceWav(),
        compareWavActive: active
      });
      showToast(active ? 'Đang nghe bản nhạc gốc từ MIDI' : 'Đã quay lại tiếng đàn Sky');
    },

    async setLayerInstrument(idx, newInstrumentName) {
      const song = store.getState().song;
      if (!song || !song.layers[idx] || !newInstrumentName) return;
      const layer = song.layers[idx];
      const builtin = resolveBuiltinInstrument(newInstrumentName);
      if (builtin && layer.maxKeyUsed >= builtin.keyCount) {
        showToast(`Nhạc cụ chỉ có ${builtin.keyCount} phím. Hãy chỉnh lại các nốt ngoài quãng trước.`, { type: 'warn' });
        return;
      }
      layer.name = newInstrumentName;
      layer.sustainEnabled = isInstrumentSustainable(newInstrumentName);
      layer.boardShape = builtin ? builtin.shape : '3x5';
      layer.pitched = builtin ? Boolean(builtin.pitched) : true;
      const dispName = getInstrumentDisplayName(newInstrumentName);
      layer.displayName = dispName;
      layer.alias = dispName;

      store.emit('layer:updated', { index: idx });
      store.emit('timeline:rebuild');

      if (!engine.hasSampleForInstrument(newInstrumentName)) {
        const uncached = engine.countUncachedBuiltinFiles([newInstrumentName]);
        const prog = uncached > 0
          ? taskProgress.start(`Tải mẫu ${dispName}`, `0 / ${uncached} tệp`, 6)
          : null;
        try {
          const fetched = await engine.autoFetchSamples([newInstrumentName], {
            onProgress: prog ? ({ done, total, pct }) => prog.update(pct, `${done} / ${total} tệp`) : null
          });
          if (prog) prog.done();
          if (fetched > 0) {
            store.emit('samples:updated');
          }
        } catch (_) {
          if (prog) prog.fail();
        }
      }
    },

    setLayerPitch(idx, newPitch) {
      const song = store.getState().song;
      if (!song || !song.layers[idx] || PITCH_OFFSETS[newPitch] === undefined) return;
      const layer = song.layers[idx];
      layer.pitch = newPitch;
      layer.semitone = PITCH_OFFSETS[newPitch];
      if (song.isFreePlay && idx === 0) {
        song.pitch = newPitch;
        if (el.metaPitch) el.metaPitch.textContent = `Tông ${newPitch}`;
      }
      store.emit('layer:updated', { index: idx });
    },

    async applyInstrumentRecommendation(idx, instId, suggestedPitch = null) {
      const song = store.getState().song;
      if (!song || !song.layers[idx] || !instId) return;
      const shouldSetPitch = Boolean(
        suggestedPitch &&
        PITCH_OFFSETS[suggestedPitch] !== undefined &&
        song.layers[idx].pitch !== suggestedPitch
      );
      const dispName = getInstrumentDisplayName(instId);
      const loadPromise = actions.setLayerInstrument(idx, instId);
      if (shouldSetPitch) {
        actions.setLayerPitch(idx, suggestedPitch);
      }
      showToast(
        shouldSetPitch
          ? `Đã đổi tầng #${idx + 1} sang ${dispName} · Tông ${suggestedPitch}`
          : `Đã đổi tầng #${idx + 1} sang ${dispName}`,
        { type: 'success', duration: 2400 }
      );
      await loadPromise;
    },

    resetLayerToDefault(idx) {
      const song = store.getState().song;
      if (!song || !song.layers[idx]) return;
      const layer = song.layers[idx];
      layer.name = layer.defaultName;
      const defDisp = getInstrumentDisplayName(layer.defaultName);
      layer.displayName = defDisp;
      layer.alias = defDisp;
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
        const defDisp = getInstrumentDisplayName(layer.defaultName);
        layer.displayName = defDisp;
        layer.alias = defDisp;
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
    },

    async exportJson() {
      if (!store.getState().song) {
        showToast('Hãy mở tệp Skysheet .json trước khi xuất', { type: 'warn' });
        return;
      }
      const chosen = await actions.ensureStyleSelectedForAction('Lưu bản nhạc (.json)');
      if (!chosen) return;
      const s = store.getState();
      await taskProgress.run('Lưu bản nhạc (.json)', async (update) => {
        update(42, 'Đang chuẩn bị dữ liệu');
        await yieldToMain();
        const outName = exportModifiedSkysheet(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName);
        update(100, outName);
        showToast(`Đã lưu bản nhạc: ${outName}`, { type: 'success' });
      });
    },

    async exportV5() {
      if (!store.getState().song) {
        showToast('Hãy mở tệp Skysheet trước khi xuất .skysheet', { type: 'warn' });
        return;
      }
      const chosen = await actions.ensureStyleSelectedForAction('Xuất Sky Nightly (.skysheet)');
      if (!chosen) return;
      const s = store.getState();
      await taskProgress.run('Xuất Sky Nightly (.skysheet)', async (update) => {
        update(42, 'Đang tạo tệp .skysheet');
        await yieldToMain();
        const outName = exportPureV5Skysheet(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName);
        update(100, outName);
        showToast(`Đã lưu tệp .skysheet: ${outName}`, { type: 'success' });
      });
    },

    async exportLayersZip() {
      if (!store.getState().song) {
        showToast('Hãy mở tệp Skysheet trước khi tách đàn .zip', { type: 'warn' });
        return;
      }
      const chosen = await actions.ensureStyleSelectedForAction('Tách từng đàn (.zip)');
      if (!chosen) return;
      const s = store.getState();
      try {
        const res = await taskProgress.run('Tách từng đàn (.zip)', (update) =>
          workerClient.buildSplitZip(s.rawJson, s.song, engine.reverbEnabled, s.sourceFileName, (pct, stage) => {
            update(pct, stage);
          })
        );
        const blob = new Blob([res.zipBuffer], { type: 'application/zip' });
        triggerBlobDownload(blob, res.outName);
        showToast(`Đã tách ${res.count} đàn thành tệp .zip: ${res.outName}`, { type: 'success' });
      } catch (err) {
        showToast(`Không thể tách tầng .zip: ${err.message}`, { type: 'error' });
      }
    },

    async exportMidi(songOverride = null, sourceFileNameOverride = null) {
      let s = store.getState();
      let targetSong = songOverride || s.song;
      if (!targetSong || targetSong.isFreePlay) {
        showToast('Hãy mở bản nhạc trước khi xuất MIDI (.mid)', { type: 'warn' });
        return;
      }
      if (!songOverride) {
        const chosen = await actions.ensureStyleSelectedForAction('Xuất MIDI đa track (.mid)');
        if (!chosen) return;
        s = store.getState();
        targetSong = s.song;
      }
      try {
        const midiBuffer = await taskProgress.run(
          'Xuất MIDI đa track (.mid)',
          (update) => workerClient.exportMidi(
            targetSong,
            {
              playbackRate: engine.playbackRate || 1.0,
              transposeSemitones: engine.transposeSemitones || 0,
              globalSustainEnabled: engine.globalSustainEnabled,
              stereoAutoStage: engine.stereoAutoStage
            },
            (pct, stage) => update(pct, stage)
          ),
          { detail: targetSong.name }
        );
        const blob = new Blob([midiBuffer], { type: 'audio/midi' });
        const outName = `${sanitizeExportBaseName(targetSong.name, sourceFileNameOverride || s.sourceFileName)}.mid`;
        triggerBlobDownload(blob, outName);
        const kb = (blob.size / 1024).toFixed(1);
        showToast(`Đã xuất MIDI: ${outName} (${kb} KB)`, { duration: 3400, type: 'success' });
      } catch (err) {
        reportRuntimeError('exportMidi', err);
        showToast(`Lỗi xuất MIDI: ${err.message}`, { duration: 4000, type: 'error' });
      }
    },

    async exportAudio(format = 'wav', btnEl = null, { songOverride = null, sourceFileNameOverride = null, skipStylePrompt = false } = {}) {
      let s = store.getState();
      let targetSong = songOverride || s.song;
      const fmt = String(format || 'wav').toLowerCase();
      const fmtUpper = fmt.toUpperCase();
      if (!targetSong || targetSong.isFreePlay) {
        showToast(`Hãy mở bản nhạc trước khi xuất âm thanh .${fmt}`, { type: 'warn' });
        return;
      }
      if (!songOverride && !skipStylePrompt) {
        const chosen = await actions.ensureStyleSelectedForAction(`Xuất âm thanh (.${fmt})`);
        if (!chosen) return;
        s = store.getState();
        targetSong = s.song;
      }
      if (btnEl) btnEl.disabled = true;
      const prevNodes = btnEl ? Array.from(btnEl.childNodes, (n) => n.cloneNode(true)) : null;
      if (btnEl) btnEl.textContent = `Đang xuất ${fmtUpper}...`;

      try {
        const ultraAudio = Boolean(s.experimentalMode && s.expAudioMaster);
        const bodyResonance = Boolean(s.experimentalMode && s.expBodyResonance);
        const mp3Kbps = ultraAudio ? 320 : 192;
        const wav32Float = fmt === 'wav' && ultraAudio;
        const qualityTag = ultraAudio ? ' (chất lượng cao)' : '';
        const { blob, ext } = await taskProgress.run(
          `Xuất âm thanh (.${fmt})${qualityTag}`,
          async (update) => {
            update(2, 'Đang kiểm tra âm thanh nhạc cụ');
            await ensureCachedSamplesRestored();
            const { renderSongToAudioBlob } = await import('./audio/wavExporter.js');
            return renderSongToAudioBlob(engine, fmt, {
              song: targetSong,
              kbps: mp3Kbps,
              ultraMaster: ultraAudio,
              bodyResonance,
              wav32Float,
              onProgress: (pct, stage) => update(pct, stage),
              encodeOffThread: (channels, sr, onEncPct) => {
                if (fmt === 'mp3') return workerClient.encodeMp3(channels, sr, { kbps: mp3Kbps }, (p) => onEncPct?.(p));
                if (fmt === 'flac') return workerClient.encodeFlac16Bit(channels, sr, (p) => onEncPct?.(p));
                if (wav32Float) return workerClient.encodeWav32Float(channels, sr, (p) => onEncPct?.(p));
                return workerClient.encodeWav16Bit(channels, sr, (p) => onEncPct?.(p));
              }
            });
          },
          { detail: targetSong.name }
        );
        const suffix = wav32Float ? '_hq' : (ultraAudio && fmt === 'mp3' ? '_320k' : '_mix');
        const outName = `${sanitizeExportBaseName(targetSong.name, sourceFileNameOverride || s.sourceFileName)}${suffix}.${ext}`;
        triggerBlobDownload(blob, outName);
        const mb = (blob.size / (1024 * 1024)).toFixed(1);
        showToast(`Đã lưu tệp ${fmtUpper}${qualityTag}: ${outName} (${mb} MB)`, { duration: 3800, type: 'success' });
      } catch (err) {
        reportRuntimeError(`exportAudio:${fmt}`, err);
        showToast(`Không thể xuất tệp ${fmtUpper}: ${err.message}`, { duration: 4000, type: 'error' });
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          if (prevNodes) btnEl.replaceChildren(...prevNodes);
        }
      }
    },

    async exportWav(btnEl) {
      return actions.exportAudio('wav', btnEl);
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

    async openComposer(opts = {}) {
      if (!opts?.blank && store.getState().song && !store.getState().song.isFreePlay) {
        const chosen = await actions.ensureStyleSelectedForAction('Chỉnh sửa bản nhạc');
        if (!chosen) return;
      }
      if (store.getState().homeViewActive) restoreSongStageIfLoaded();
      const { ComposerStudioController } = await import('./composer/composerStudioController.js');
      composer ??= new ComposerStudioController(el, engine, actions);
      shortcuts.composer = composer;
      composer.open(opts);
    },

    toggleComposer() {
      if (composer?.active) {
        composer.close({ applied: false });
      } else {
        actions.openComposer();
      }
    },

    async openPractice(idx = -1) {
      if (store.getState().song && !store.getState().song.isFreePlay) {
        const chosen = await actions.ensureStyleSelectedForAction('Luyện tập đàn');
        if (!chosen) return;
      }
      if (store.getState().homeViewActive) restoreSongStageIfLoaded();
      if (composer?.active) composer.close({ applied: false });
      const curLayers = store.getState().song?.layers?.length || 0;
      const safeIdx = (idx >= 0 && idx < curLayers) ? idx : -1;
      const { PracticeStudioController } = await import('./practice/practiceStudioController.js');
      practice ??= new PracticeStudioController(el, engine, interaction, actions);
      shortcuts.practice = practice;
      practice.open(safeIdx);
    },

    togglePractice() {
      if (composer?.active) composer.close({ applied: false });
      if (practice?.active) {
        practice.close();
      } else {
        actions.openPractice(-1);
      }
    },

    async togglePhoneStudio() {
      if (!store.getState().phoneStudio && store.getState().song && !store.getState().song.isFreePlay) {
        const chosen = await actions.ensureStyleSelectedForAction('Mở Studio quay video');
        if (!chosen) return;
      }
      if (store.getState().homeViewActive) restoreSongStageIfLoaded();
      if (composer?.active) composer.close({ applied: false });
      await enableRecording();
      phoneStudio.toggle();
    }
  };

  // Instantiate Views & Controllers
  const multiGrid = new MultiGridView(el.multiGrid, engine, interaction, actions, el);
  new MergedBoardView(el.mergedView, el.mergedCanvas, el.mergedLegend, engine, interaction, actions);
  sheetRecorder = new SheetRecorder(el, engine, actions);
  new LayerFocusController(el, engine, actions);
  appearance = new AppearanceController(el, starfield, actions);
  header = new HeaderController(el, engine, actions);
  sidebar = new SidebarController(el, actions);
  playlist = new PlaylistController(el, actions);
  styleChoiceModal = new StyleChoiceModal(el);
  async function getMidiStudio() {
    const { MidiStudioModal } = await import('./ui/midiStudioModal.js');
    midiStudio ??= new MidiStudioModal(el, actions);
    shortcuts.midiStudio = midiStudio;
    return midiStudio;
  }
  stageNoteStrip = new StageNoteStripController(el, engine);
  transport = new TransportDock(el, engine, actions);
  const countdown = new CountdownOverlay(el);
  const youtubeHud = new YoutubeHudController(el, engine, actions);
  const mobileOrientation = new MobileOrientationController(el, actions);
  const phoneStudio = new PhoneStudioController(el, engine, youtubeHud, countdown, actions);

  const syncMobileHeaderBackBtn = () => {
    if (!el.mobileHeaderBackBtn) return;
    const s = store.getState();
    const showBack = Boolean(
      s.composerActive ||
      s.practiceActive ||
      s.focusLayer >= 0 ||
      (!s.homeViewActive && s.song)
    );
    el.mobileHeaderBackBtn.classList.toggle('hidden', !showBack);
  };
  store.on('song:loaded', syncMobileHeaderBackBtn);
  store.on('view:home', syncMobileHeaderBackBtn);
  store.on('focus:changed', syncMobileHeaderBackBtn);
  store.on('composer:changed', syncMobileHeaderBackBtn);
  store.on('state:change', syncMobileHeaderBackBtn);
  syncMobileHeaderBackBtn();
  let videoRecorder;
  async function enableRecording() {
    const { VideoRecorder } = await import('./studio/videoRecorder.js');
    if (videoRecorder) return;
    videoRecorder = new VideoRecorder(el, engine, starfield, phoneStudio, countdown, youtubeHud, actions);
    videoRecorder.initIntroImage();
  }
  syncExperimentalSubsystems();
  store.on('view:home', syncExperimentalSubsystems);
  store.on('phoneStudio:changed', syncExperimentalSubsystems);
  const shortcuts = new ShortcutsManager({
    engine,
    header,
    transport,
    interaction,
    phoneStudio,
    youtubeHud,
    mobileOrientation,
    countdown,
    midiStudio,
    styleChoiceModal,
    practice,
    composer,
    appearance,
    sidebar,
    actions
  });

  el.practiceHeaderBtn?.addEventListener('click', () => actions.togglePractice());
  el.playlistFolderInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      actions.handleMultipleFiles(e.target.files, { forceBatch: true });
    }
    e.target.value = '';
  });
  el.emptyPlaylistBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    playlist.openPopover();
  });

  initWebPlatformIntegration({ engine, playlist, actions });
  playlist.init(library);

  engine.onPracticeWaitChange = (keys) => {
    store.setState({ waitingKeys: keys }, null);
  };

  engine.onLiveNote = (layerIdx, keyIdx, waitingSnapshot) => {
    practice?.handleLiveNote(layerIdx, keyIdx, waitingSnapshot);
  };

  engine.onLiveNoteStart = (layerIdx, keyIdx, token, perfNow) => {
    sheetRecorder?.handleNoteStart(layerIdx, keyIdx, token, perfNow);
  };

  engine.onLiveNoteEnd = (layerIdx, keyIdx, token, perfNow) => {
    sheetRecorder?.handleNoteEnd(layerIdx, keyIdx, token, perfNow);
  };

  engine.onLoopWrapped = () => {
    const { loopSpeedStep, playbackRate } = store.getState();
    if (loopSpeedStep > 0 && playbackRate < 1.0) {
      const nextRate = Math.min(1.0, Math.round((playbackRate + loopSpeedStep) * 100) / 100);
      if (nextRate !== playbackRate) {
        engine.setPlaybackRate(nextRate);
        store.setState({ playbackRate: nextRate }, 'settings:changed');
        showToast(`Lặp tăng tốc: ${nextRate}x`);
      }
    }
  };

  engine.onEnded = () => {
    store.emit('playback:state', { isPlaying: false });
    if (store.getState().isRecording) {
      if (!videoRecorder.handleSongEndedWhileRecording()) {
        videoRecorder.stop();
      }
      return;
    }
    const { playlistAutoNext, loopEnabled, practiceWaitMode, practiceActive, composerActive } = store.getState();
    if (composerActive && composer?.active) {
      composer.stopPreview();
      return;
    }
    if (playlistAutoNext && !loopEnabled && !practiceWaitMode && !practiceActive) {
      playlist.playNext(true);
    }
  };

  // Global Drag & Drop for .json / .skysheet / .mid / .lrc from File Explorer
  const hasFileDrag = (ev) => {
    const types = ev.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('Files'));
  };
  const clearAllDragVisuals = () => {
    el.dropOverlay.classList.remove('show');
    midiStudio?.setDropTargetActive(false);
  };

  window.addEventListener('dragenter', (e) => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    if (midiStudio?.isOpen()) {
      el.dropOverlay.classList.remove('show');
      midiStudio.setDropTargetActive(true);
    } else {
      el.dropOverlay.classList.add('show');
    }
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (midiStudio?.isOpen()) {
      el.dropOverlay.classList.remove('show');
      midiStudio.setDropTargetActive(true);
    } else {
      el.dropOverlay.classList.add('show');
    }
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) {
      clearAllDragVisuals();
    }
  });
  window.addEventListener('dragend', clearAllDragVisuals);
  window.addEventListener('blur', clearAllDragVisuals);
  window.addEventListener('drop', (e) => {
    if (!hasFileDrag(e) && !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    const wasMidiOpen = Boolean(midiStudio?.isOpen());
    clearAllDragVisuals();
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    if (wasMidiOpen) {
      const midFile = Array.from(files).find((f) => /\.(mid|midi)$/i.test(f.name));
      if (midFile) {
        midiStudio.loadMidiFile(midFile);
      } else {
        showToast(t('toast.midiOnlyDrop'), { type: 'warn' });
      }
      return;
    }
    actions.handleMultipleFiles(files);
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

  const spectrumFreqBuf = new Uint8Array(256);
  const perLayerNotesPool = [];
  const mergedNotesPool = [];
  const noteEntryPool = [];
  const secondaryHitOnlyPool = [];
  let layerIsActiveBuf = new Uint8Array(16);
  let lastPacedPerf = 0;
  let lastBgPerf = 0;
  let lastTimelinePerf = 0;
  let lastStripPerf = 0;
  let lastTelemetryPerf = 0;
  let lastFramePerf = 0;
  let emaFrameMs = 16.6;
  let frameCount = 0;
  let idleDirtyVersion = 0;
  let lastIdleSig = '';
  let lastSyncedAudioLite = initialLiteActive;
  let lastSyncedAudioShed = 0;
  let lastSyncedAnalyserOn = false;
  let lastSyncedStarEffect = initBgEffect;
  const bumpIdleDirty = () => {
    idleDirtyVersion++;
    lastTimelinePerf = 0;
    lastStripPerf = 0;
  };
  store.on('song:loaded', bumpIdleDirty);
  store.on('layer:updated', bumpIdleDirty);
  store.on('layers:reset', bumpIdleDirty);
  store.on('settings:changed', bumpIdleDirty);
  store.on('view:changed', bumpIdleDirty);
  store.on('focus:changed', bumpIdleDirty);
  store.on('playback:state', bumpIdleDirty);
  store.on('timeline:rebuild', bumpIdleDirty);
  store.on('midiStyle:changed', bumpIdleDirty);

  function mainLoop(perfNow) {
    requestAnimationFrame(mainLoop);

    const s = store.getState();
    if (typeof document !== 'undefined' && document.hidden && !s.isRecording) {
      lastFramePerf = 0;
      lastPacedPerf = 0;
      lastBgPerf = 0;
      return;
    }

    const targetFps = normalizeFpsLimit(s.fpsLimit);
    if (!s.isRecording) {
      const pace = shouldRenderFrame(perfNow, lastPacedPerf, targetFps);
      if (!pace.render) return;
      lastPacedPerf = pace.nextLastPerf;
    } else {
      lastPacedPerf = perfNow;
    }

    const frameWorkStart = performance.now();

    if (lastFramePerf > 0) {
      const dt = perfNow - lastFramePerf;
      if (dt > 0 && dt < 200) {
        emaFrameMs = emaFrameMs * 0.9 + dt * 0.1;
      }
    }
    lastFramePerf = perfNow;
    frameCount++;

    const perfDir = perfGovernor.resolveDirectives({ ...s, isPlaying: engine.isPlaying });
    if (perfDir.liteActive !== lastSyncedAudioLite || perfDir.shedLevel !== lastSyncedAudioShed) {
      lastSyncedAudioLite = perfDir.liteActive;
      lastSyncedAudioShed = perfDir.shedLevel;
      starfield.setLiteMode(perfDir.liteActive);
      engine.setMobileAudioProfile({
        liteActive: perfDir.liteActive,
        tier: devicePerfProfile.tier,
        shedLevel: perfDir.shedLevel
      });
    }

    const stageSpectrumOn = Boolean(s.experimentalMode && s.expStageSpectrum && !s.homeViewActive && !s.phoneStudio);
    const needAnalyser = Boolean(
      (perfDir.effectiveBgAudioReactive && perfDir.effectiveBgEffect !== 'none') ||
      ((s.isRecording || s.phoneStudio) && s.spectrumEnabled) ||
      stageSpectrumOn
    );
    if (needAnalyser !== lastSyncedAnalyserOn) {
      lastSyncedAnalyserOn = needAnalyser;
      engine.setAnalyserActive(needAnalyser);
    }

    if (perfDir.effectiveBgEffect !== lastSyncedStarEffect) {
      lastSyncedStarEffect = perfDir.effectiveBgEffect;
      starfield.setEffect(perfDir.effectiveBgEffect);
    }

    const isMobile = canvasManager.isMobileViewport();
    const soundActive = engine.isActivelyProducingSound() || interaction.hasAnyActiveInput();
    // Throttle cross-thread FFT reads (~20fps) in standard mode; full rate in Ultra mode
    const fftDiv = perfDir.ultraActive ? 1 : (targetFps >= 120 ? 6 : (targetFps <= 30 ? 2 : 3));
    if (perfDir.effectiveBgAudioReactive && perfDir.effectiveBgEffect !== 'none' && soundActive) {
      if ((frameCount % fftDiv) === 0 && engine.getFrequencyData(spectrumFreqBuf)) {
        let sum = 0;
        for (let i = 0; i < 24; i++) sum += spectrumFreqBuf[i];
        starfield.setAudioLevel(sum / (24 * 210));
      }
    } else if (starfield.audioLevel > 0.001) {
      starfield.setAudioLevel(0);
    }

    const layerLen = s.song?.layers?.length || 0;
    if (perfDir.effectiveBgEffect !== 'none') {
      const bgMinIntervalMs = (s.isRecording || perfDir.ultraActive)
        ? 0
        : ((isMobile || perfDir.liteActive || targetFps <= 30 || (soundActive && layerLen >= 6) || emaFrameMs > 28) ? 31.2 : 14.5);
      if (bgMinIntervalMs === 0 || lastBgPerf === 0 || (perfNow - lastBgPerf) >= bgMinIntervalMs) {
        lastBgPerf = perfNow;
        try {
          starfield.render(perfNow);
        } catch (err) {
          reportRuntimeError('starfield.render', err);
        }
      }
    }

    // Live frame rate & audio indicator (~4Hz pure textContent update)
    if (s.experimentalMode && s.expTelemetryHud && el.telemetryHud && (perfNow - lastTelemetryPerf >= 250)) {
      lastTelemetryPerf = perfNow;
      const snap = engine.getTelemetrySnapshot();
      const fpsNow = emaFrameMs > 0.5 ? Math.round(1000 / emaFrameMs) : 0;
      const srPart = snap.sampleRate > 0
        ? ` · ${(snap.sampleRate / 1000).toFixed(snap.sampleRate % 1000 === 0 ? 0 : 1)}kHz`
        : '';
      const hzPart = snap.concertTuningHz !== 440 ? ` · ${snap.concertTuningHz}Hz` : '';
      el.telemetryHud.textContent = `${fpsNow} FPS · ${snap.activeVoices}/${snap.maxVoices} nốt${srPart} · Nét ${canvasManager.dpr.toFixed(1)}x${hzPart}`;
    }

    if (s.composerActive && composer?.active) {
      try {
        composer.render(perfNow);
      } catch (err) {
        reportRuntimeError('composer.render', err);
      }
      perfGovernor.recordRenderedFrame({
        perfNow,
        workMs: performance.now() - frameWorkStart,
        fpsLimit: targetFps,
        isPlaying: engine.isPlaying,
        isRecording: Boolean(s.isRecording)
      });
      return;
    }

    if (s.homeViewActive && !s.practiceActive && !s.isRecording) {
      return;
    }

    if (s.song) {
      const nowMs = engine.getCurrentTimeMs();
      transport.syncTimeDisplay(nowMs);
      const shouldDrawTimeline =
        perfDir.timelineMinIntervalMs <= 0 ||
        !engine.isPlaying ||
        lastTimelinePerf === 0 ||
        (perfNow - lastTimelinePerf) >= perfDir.timelineMinIntervalMs;
      if (shouldDrawTimeline) {
        lastTimelinePerf = perfNow;
        renderTimeline(el.timelineCanvas, nowMs, s.song, s.timelineBitmap, {
          loopA: s.loopA,
          loopB: s.loopB,
          loopEnabled: s.loopEnabled
        });
      }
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
      const ultraFxActive = Boolean(s.experimentalMode && s.expHdrBloom);
      const constellationActive = Boolean(s.experimentalMode && s.expConstellation);
      const ambientGlowActive = Boolean(s.experimentalMode && s.expAmbientGlow);
      if (s.phoneStudio && s.spectrumEnabled && el.phoneSpectrumCanvas) {
        const prep = canvasManager.prepareCanvas(el.phoneSpectrumCanvas);
        if (prep) {
          prep.ctx.clearRect(0, 0, prep.width, prep.height);
          if (soundActive && engine.getFrequencyData(spectrumFreqBuf)) {
            drawSpectrumBar(prep.ctx, spectrumFreqBuf, 0, 0, prep.width, prep.height, DEFAULT_ACCENT_RGB, ultraFxActive);
          }
        }
      }

      // Update live 128-band Stage Spectrum Canvas in Experimental Ultra Mode
      if (stageSpectrumOn && el.stageSpectrumCanvas) {
        const prep = canvasManager.prepareCanvas(el.stageSpectrumCanvas);
        if (prep) {
          prep.ctx.clearRect(0, 0, prep.width, prep.height);
          if (soundActive && engine.getFrequencyData(spectrumFreqBuf)) {
            drawSpectrumBar(prep.ctx, spectrumFreqBuf, 0, 0, prep.width, prep.height, DEFAULT_ACCENT_RGB, true);
          }
        }
      }

      const effectiveVm = getEffectiveViewMode(s);

      // Idle frame skip when paused, no live touch/input, and no canvas resize pending
      const stripMoving = Boolean(stageNoteStrip?.isAnimating?.());
      const isStaticIdle = !soundActive && !stripMoving && !s.isRecording && !s.practiceActive && !s.song.isFreePlay;
      if (isStaticIdle && !canvasManager.hasAnyDirty()) {
        const idleSig = `${s.song.name}|${Math.round(nowMs)}|${effectiveVm}|${s.focusLayer}|${s.waitingKeys?.length || 0}|${idleDirtyVersion}`;
        if (idleSig === lastIdleSig) {
          return;
        }
        lastIdleSig = idleSig;
      } else {
        lastIdleSig = '';
      }

      const approachScaled = APPROACH_MS * engine.playbackRate;
      const hitScaled = HIT_FADE_MS * engine.playbackRate;
      const notes = s.song.notes;
      const needFutureNotes = Boolean(s.showApproach || s.practiceActive || s.isRecording);
      const upperNoteWindowMs = needFutureNotes ? approachScaled : 0;

      const noteLookbackWindowMs = constellationActive
        ? Math.max(hitScaled, 620 * engine.playbackRate)
        : hitScaled;
      const sustainLookback = Math.max(
        noteLookbackWindowMs,
        ACTIVITY_LOOKBACK_MS * engine.playbackRate,
        (s.song.maxNoteDurationMs || 0) + 120
      );
      const minT = nowMs - sustainLookback;
      const maxT = nowMs + Math.max(upperNoteWindowMs, ACTIVITY_LOOKAHEAD_MS * engine.playbackRate);
      let idx = engine.findNoteIndex(minT);

      const layerCount = s.song.layers.length;
      while (perLayerNotesPool.length < layerCount) {
        perLayerNotesPool.push([]);
      }
      for (let l = 0; l < layerCount; l++) {
        perLayerNotesPool[l].length = 0;
      }
      mergedNotesPool.length = 0;
      if (layerIsActiveBuf.length < layerCount) {
        layerIsActiveBuf = new Uint8Array(Math.max(layerCount, layerIsActiveBuf.length * 2));
      }
      layerIsActiveBuf.fill(0, 0, layerCount);

      const perLayerNotes = perLayerNotesPool;
      const mergedNotes = mergedNotesPool;
      const layerIsActive = layerIsActiveBuf;
      let entryPoolIdx = 0;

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

        if (isCurrentlyHeld || (dtMs >= -noteLookbackWindowMs && dtMs <= upperNoteWindowMs)) {
          let entry = noteEntryPool[entryPoolIdx];
          if (!entry) {
            entry = { note: null, dtMs: 0, layer: null };
            noteEntryPool[entryPoolIdx] = entry;
          }
          entryPoolIdx++;
          entry.note = n;
          entry.dtMs = dtMs;
          entry.layer = layer;
          perLayerNotes[n.layer].push(entry);
          if (engine.isLayerAudible(n.layer)) {
            mergedNotes.push(entry);
          }
        }
      }

      const practiceLayerIdx = s.practiceWaitMode ? engine.resolvePracticeLayerIndex() : -1;
      const activeKeyLabels = getKeyboardLayout(s.keyboardLayout).labels;

      if (s.practiceActive && practice?.active && !s.isRecording) {
        if (stageNoteStrip?.visible) stageNoteStrip.syncVisibility();
        try {
          practice.render(
            perfNow,
            nowMs,
            perLayerNotes[practice.layerIdx] || [],
            approachScaled,
            hitScaled,
            s
          );
        } catch (err) {
          reportRuntimeError('practice.render', err);
        }
      } else {
        if (!s.isRecording && stageNoteStrip) {
          const shouldDrawStrip =
            perfDir.stripMinIntervalMs <= 0 ||
            !engine.isPlaying ||
            Boolean(stageNoteStrip.drag) ||
            lastStripPerf === 0 ||
            (perfNow - lastStripPerf) >= perfDir.stripMinIntervalMs;
          if (shouldDrawStrip) {
            lastStripPerf = perfNow;
            try {
              stageNoteStrip.render(perfNow, nowMs, s);
            } catch (err) {
              reportRuntimeError('stageNoteStrip.render', err);
            }
          }
        }
        try {
          if (effectiveVm === 'multi') {
            multiGrid.syncLiveActivity(layerIsActive, perfNow);
            for (let l = 0; l < multiGrid.cards.length; l++) {
              if (s.focusLayer >= 0 && l !== s.focusLayer) continue;
              const cardObj = multiGrid.cards[l];
              if (cardObj._gridFilteredOut) continue;
              // Skip expensive 2D draws for cards scrolled completely out of mobile/desktop viewport
              if (!s.isRecording && s.focusLayer < 0 && !canvasManager.isVisible(cardObj.canvas)) continue;
              const maps = interaction.getLayerMaps(l);
              const audible = engine.isLayerAudible(l);
              const isSingleOrFree = Boolean(s.song.isFreePlay || layerCount === 1 || l === s.focusLayer);
              const hasLiveTouch = maps.liveHolds.size > 0 || maps.manualFlashes.size > 0;
              const active = (Boolean(layerIsActive[l]) || hasLiveTouch || isSingleOrFree) && audible;
              const resting = !active && audible && !isSingleOrFree;
              if (cardObj._lastActive !== active) {
                cardObj._lastActive = active;
                cardObj.cardEl.classList.toggle('active-layer', active);
              }
              if (cardObj._lastResting !== resting) {
                cardObj._lastResting = resting;
                cardObj.cardEl.classList.toggle('resting', resting);
              }

              const layerObj = s.song.layers[l];
              const suppressCardApproach = Boolean(perfDir.suppressSecondaryApproach && !isSingleOrFree && l !== practiceLayerIdx);
              let cardNotes = perLayerNotes[l];
              if (suppressCardApproach && cardNotes.length > 0) {
                secondaryHitOnlyPool.length = 0;
                for (let ni = 0; ni < cardNotes.length; ni++) {
                  if (cardNotes[ni].dtMs <= 0) secondaryHitOnlyPool.push(cardNotes[ni]);
                }
                cardNotes = secondaryHitOnlyPool;
              }
              renderSkyBoard(cardObj.canvas, {
                notesWindow: cardNotes,
                showApproach: suppressCardApproach ? false : s.showApproach,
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
                particlesEnabled: perfDir.effectiveParticles,
                ultraFx: ultraFxActive,
                liteMode: perfDir.liteActive,
                constellationEnabled: constellationActive,
                ambientGlowEnabled: ambientGlowActive,
                nowPerf: perfNow
              });
            }
          } else {
            const mergedLegendEl = el.mergedLegend;
            for (let l = 0; l < mergedLegendEl.children.length; l++) {
              const chipEl = mergedLegendEl.children[l];
              const audible = engine.isLayerAudible(l);
              const active = Boolean(layerIsActive[l]) && audible;
              if (chipEl._lastActive !== active) {
                chipEl._lastActive = active;
                chipEl.classList.toggle('active-layer', active);
              }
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
              particlesEnabled: perfDir.effectiveParticles,
              ultraFx: ultraFxActive,
              liteMode: perfDir.liteActive,
              constellationEnabled: constellationActive,
              ambientGlowEnabled: ambientGlowActive,
              nowPerf: perfNow
            });
          }
        } catch (err) {
          reportRuntimeError('board.render', err);
        }
      }

      if (s.isRecording) {
        try {
          videoRecorder.renderCompositeFrame(perfNow, nowMs, {
            perLayerNotes,
            mergedNotes,
            layerIsActive,
            approachScaled,
            hitScaled,
            interaction
          });
        } catch (err) {
          reportRuntimeError('videoRecorder.render', err);
        }
      }

      perfGovernor.recordRenderedFrame({
        perfNow,
        workMs: performance.now() - frameWorkStart,
        fpsLimit: targetFps,
        isPlaying: engine.isPlaying,
        isRecording: Boolean(s.isRecording)
      });
    }
  }

  requestAnimationFrame(mainLoop);
  return actions;
}
