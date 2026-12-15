/**
 * Header Controller:
 * - Song metadata & audio status badges
 * - Grouped File & Export dropdown menu (.json / .mid / .lrc / samples / export)
 * - Expanded Settings popover (Audio Studio, Sky Themes, Visual FX, Practice Wait-for-Note, QWERTY, Web MIDI, Loop Step)
 */

import { KEYBOARD_LAYOUTS, REVERB_PRESETS, SKY_THEMES, getKeyboardLayout } from '../config/skyConstants.js';
import { resolveBuiltinInstrument } from '../config/instruments.js';
import { store } from '../state/store.js';
import { getCachedSampleStats, saveSettings } from '../state/persistence.js';
import { normalizeFpsLimit } from '../utils/framePacer.js';
import { normalizePerfMode } from '../utils/mobileLoadGovernor.js';
import { LOCALE_NATIVE_NAMES, SUPPORTED_LOCALES, resolveBrowserLanguage, t } from '../i18n/index.js';
import { showToast } from './toast.js';
import { setButtonIconText } from './icons.js';
import { positionSidebarFlyout } from './sidebarController.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';

export class HeaderController {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;

    this.populateStaticSelects();
    this.bindMenuToggles();
    this.bindControls();

    store.on('song:loaded', (song) => this.syncSongMeta(song));
    store.on('samples:updated', () => {
      this.updateAudioStatusBadge();
      this.refreshCacheStats();
    });
    store.on('view:changed', ({ viewMode }) => {
      setButtonIconText(
        this.el.viewToggleBtn,
        viewMode === 'multi' ? 'grid' : 'merged',
        viewMode === 'multi' ? t('header.viewMulti') : t('header.viewMerged')
      );
      this.el.viewToggleBtn.classList.add('active');
    });
    store.on('lang:changed', () => {
      this.populateStaticSelects();
      const curSong = store.getState().song;
      if (curSong) this.syncSongMeta(curSong);
      this.syncSettingsUI();
      this.syncMidiStatus();
      this.syncMidiStyleBadge();
      this.updateAudioStatusBadge();
      this.refreshCacheStats();
    });
    store.on('settings:changed', () => this.syncSettingsUI());
    store.on('midi:status', () => this.syncMidiStatus());
    store.on('layer:updated', () => this.updateAudioStatusBadge());
    store.on('midiStyle:changed', () => this.syncMidiStyleBadge());
    store.on('view:home', ({ homeViewActive }) => {
      if (homeViewActive) {
        this.cancelTitleEdit();
        this.el.editSongTitleBtn?.classList.add('hidden');
        this.el.songTitle?.classList.remove('editable');
      } else {
        const curSong = store.getState().song;
        const canRename = Boolean(curSong && !curSong.isFreePlay);
        this.el.editSongTitleBtn?.classList.toggle('hidden', !canRename);
        this.el.songTitle?.classList.toggle('editable', canRename);
      }
    });

    this.syncSettingsUI();
    this.syncMidiStatus();
    this.syncMidiStyleBadge();
    this.updateAudioStatusBadge();
    this.refreshCacheStats();
  }

  populateStaticSelects() {
    if (this.el.languageSelect) {
      const detected = resolveBrowserLanguage(
        typeof navigator !== 'undefined' ? navigator.languages : undefined,
        typeof navigator !== 'undefined' ? navigator.language : undefined
      );
      this.el.languageSelect.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('lang.auto', { name: LOCALE_NATIVE_NAMES[detected] || 'English' });
      this.el.languageSelect.appendChild(autoOpt);
      for (const code of SUPPORTED_LOCALES) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = LOCALE_NATIVE_NAMES[code];
        this.el.languageSelect.appendChild(opt);
      }
      this.el.languageSelect.value = store.getState().language || 'auto';
    }
    if (this.el.reverbPresetSelect) {
      this.el.reverbPresetSelect.replaceChildren();
      for (const preset of Object.values(REVERB_PRESETS)) {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = t(`reverb.${preset.id}`);
        this.el.reverbPresetSelect.appendChild(opt);
      }
    }
    if (this.el.themeSelect) {
      this.el.themeSelect.replaceChildren();
      for (const theme of Object.values(SKY_THEMES)) {
        const opt = document.createElement('option');
        opt.value = theme.id;
        opt.textContent = t(`theme.${theme.id}`);
        this.el.themeSelect.appendChild(opt);
      }
    }
    if (this.el.keyboardLayoutSelect) {
      this.el.keyboardLayoutSelect.replaceChildren();
      for (const layout of Object.values(KEYBOARD_LAYOUTS)) {
        const opt = document.createElement('option');
        opt.value = layout.id;
        opt.textContent = t(`kbd.${layout.id}`);
        this.el.keyboardLayoutSelect.appendChild(opt);
      }
    }
  }

  closeAllMenus() {
    closeAnimated(this.el.fileMenuDropdown, 145);
    this.el.fileMenuBtn?.setAttribute('aria-expanded', 'false');
    closeAnimated(this.el.settingsPopover, 145);
    this.el.settingsMenuBtn?.setAttribute('aria-expanded', 'false');
    this.actions.closePlaylistPopover?.();
  }

  hasOpenMenu() {
    return (
      isElementOpen(this.el.fileMenuDropdown) ||
      isElementOpen(this.el.settingsPopover) ||
      Boolean(this.actions.hasOpenPlaylistPopover?.())
    );
  }

  isHelpOpen() {
    return isElementOpen(this.el.helpModal);
  }

  openHelpModal() {
    if (!this.el.helpModal) return;
    this.closeAllMenus();
    const isMobile = typeof document !== 'undefined' && document.body.classList.contains('is-mobile-ui');
    this.switchHelpEdition(isMobile ? 'mobile' : 'desktop');
    openAnimated(this.el.helpModal);
  }

  switchHelpEdition(edition = 'desktop') {
    const isMobile = edition === 'mobile';
    const tabIdx = isMobile ? 1 : 0;
    if (this.el.helpEditionTabs) {
      this.el.helpEditionTabs.style.setProperty('--tab-idx', String(tabIdx));
    }
    this.el.helpTabDesktopBtn?.classList.toggle('active', !isMobile);
    this.el.helpTabDesktopBtn?.setAttribute('aria-selected', !isMobile ? 'true' : 'false');
    this.el.helpTabMobileBtn?.classList.toggle('active', isMobile);
    this.el.helpTabMobileBtn?.setAttribute('aria-selected', isMobile ? 'true' : 'false');
    this.el.helpPaneDesktop?.classList.toggle('hidden', isMobile);
    this.el.helpPaneMobile?.classList.toggle('hidden', !isMobile);
  }

  closeHelpModal() {
    closeAnimated(this.el.helpModal, 155);
  }

  toggleHelpModal() {
    if (this.isHelpOpen()) this.closeHelpModal();
    else this.openHelpModal();
  }

  switchSettingsTab(tabId) {
    const isBasic = tabId !== 'advanced';
    const nextIdx = isBasic ? 0 : 1;
    const prevIdx = this._settingsTabIdx ?? 0;
    this._settingsTabIdx = nextIdx;

    const showPane = isBasic ? this.el.settingsTabBasic : this.el.settingsTabAdvanced;
    const hidePane = isBasic ? this.el.settingsTabAdvanced : this.el.settingsTabBasic;
    if (hidePane) {
      hidePane.classList.add('hidden');
      hidePane.classList.remove('slide-from-left', 'slide-from-right');
    }
    if (showPane) {
      showPane.classList.remove('hidden', 'slide-from-left', 'slide-from-right');
      if (prevIdx !== nextIdx) {
        void showPane.offsetWidth;
        showPane.classList.add(nextIdx > prevIdx ? 'slide-from-right' : 'slide-from-left');
      }
    }
    if (this.el.settingsTabs) {
      this.el.settingsTabs.style.setProperty('--tab-idx', String(nextIdx));
      this.el.settingsTabs.querySelectorAll('button[data-settings-tab]').forEach((btn) => {
        const active = btn.dataset.settingsTab === (isBasic ? 'basic' : 'advanced');
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    if (!isBasic) {
      this.refreshCacheStats();
    }
  }

  bindMenuToggles() {
    this.el.fileMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !isElementOpen(this.el.fileMenuDropdown);
      this.actions.closeHeaderMenus?.();
      if (willOpen) {
        this.actions.closeMobileSidebar?.();
        openAnimated(this.el.fileMenuDropdown);
        this.el.fileMenuBtn.setAttribute('aria-expanded', 'true');
        positionSidebarFlyout(this.el.fileMenuBtn, this.el.fileMenuDropdown);
      }
    });

    this.el.settingsMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !isElementOpen(this.el.settingsPopover);
      this.actions.closeHeaderMenus?.();
      if (willOpen) {
        this.actions.closeMobileSidebar?.();
        openAnimated(this.el.settingsPopover);
        this.el.settingsMenuBtn.setAttribute('aria-expanded', 'true');
        this.refreshCacheStats();
        positionSidebarFlyout(this.el.settingsMenuBtn, this.el.settingsPopover);
      }
    });

    if (this.el.settingsTabs) {
      this.el.settingsTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-settings-tab]');
        if (!btn) return;
        this.switchSettingsTab(btn.dataset.settingsTab);
        positionSidebarFlyout(this.el.settingsMenuBtn, this.el.settingsPopover);
      });
    }

    if (this.el.helpEditionTabs) {
      this.el.helpEditionTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-help-edition]');
        if (!btn) return;
        this.switchHelpEdition(btn.dataset.helpEdition);
      });
    }

    this.el.fileMenuDropdown.addEventListener('click', (e) => {
      if (e.target.closest('button.menu-item') || e.target.closest('label.menu-item')) {
        this.closeAllMenus();
      }
    });

    this.el.settingsPopover.addEventListener('click', (e) => e.stopPropagation());

    this.el.mobileHeaderBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions.mobileNavigateBack?.();
    });

    this.el.settingsMobileCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeAllMenus();
    });
    this.el.settingsMobileBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions.backToMobileSidebar?.();
    });

    this.el.fileMenuMobileCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeAllMenus();
    });
    this.el.fileMenuMobileBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions.backToMobileSidebar?.();
    });

    document.addEventListener('click', (e) => {
      const t = e.target;
      const insideFile = Boolean(this.el.fileMenuBtn?.contains(t) || this.el.fileMenuDropdown?.contains(t));
      const insideSettings = Boolean(this.el.settingsMenuBtn?.contains(t) || this.el.settingsPopover?.contains(t));
      if (!insideFile && !insideSettings) {
        closeAnimated(this.el.fileMenuDropdown, 145);
        this.el.fileMenuBtn?.setAttribute('aria-expanded', 'false');
        closeAnimated(this.el.settingsPopover, 145);
        this.el.settingsMenuBtn?.setAttribute('aria-expanded', 'false');
      }
    });
  }

  bindControls() {
    this.el.jsonInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        this.actions.handleMultipleFiles(e.target.files);
      }
      e.target.value = '';
    });

    if (this.el.lrcInput) {
      this.el.lrcInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.actions.handleLrcFile(e.target.files[0]);
        }
        e.target.value = '';
      });
    }

    this.el.sampleDirInput.addEventListener('change', async (e) => {
      if (!e.target.files || e.target.files.length === 0) return;
      await this.actions.loadSampleFiles(e.target.files);
      e.target.value = '';
    });

    this.el.loadDemoMenuBtn.addEventListener('click', () => this.actions.loadDemoSong());
    this.el.emptyDemoBtn.addEventListener('click', () => this.actions.loadDemoSong());
    this.el.emptyResumeBtn?.addEventListener('click', () => this.actions.returnToVisualizer?.());

    this.el.freePlayHeaderBtn?.addEventListener('click', () => this.actions.startFreePlay?.());
    this.el.emptyFreePlayBtn?.addEventListener('click', () => this.actions.startFreePlay?.());

    this.el.helpModalBtn?.addEventListener('click', () => this.toggleHelpModal());
    this.el.emptyHelpBtn?.addEventListener('click', () => this.openHelpModal());
    this.el.helpModalCloseBtn?.addEventListener('click', () => this.closeHelpModal());
    this.el.helpModalOkBtn?.addEventListener('click', () => this.closeHelpModal());
    this.el.helpModal?.addEventListener('click', (e) => {
      if (e.target === this.el.helpModal) this.closeHelpModal();
    });

    this.el.openMidiStudioBtn?.addEventListener('click', () => this.actions.openMidiStudio?.({ fromSidebar: true }));
    this.el.openMidiStudioMenuBtn?.addEventListener('click', () => this.actions.openMidiStudio?.({ fromSidebar: false }));
    this.el.emptyMidiStudioBtn?.addEventListener('click', () => this.actions.openMidiStudio?.({ fromSidebar: false }));

    this.el.openComposerBtn?.addEventListener('click', () => this.actions.toggleComposer?.());
    this.el.newSheetMenuBtn?.addEventListener('click', () => this.actions.openComposer?.({ blank: true }));
    this.el.emptyComposerBtn?.addEventListener('click', () => this.actions.openComposer?.({ blank: true }));

    this.el.clearCacheMenuBtn.addEventListener('click', async () => {
      await this.engine.clearSampleCache();
      store.emit('samples:updated');
      showToast(t('toast.cacheCleared'), { type: 'info' });
    });

    this.el.exportJsonBtn.addEventListener('click', () => this.actions.exportJson());
    this.el.exportV5Btn?.addEventListener('click', () => this.actions.exportV5?.());
    this.el.exportLayersZipBtn?.addEventListener('click', () => this.actions.exportLayersZip?.());
    this.el.exportMidiBtn?.addEventListener('click', () => this.actions.exportMidi?.());
    this.el.exportMp3Btn?.addEventListener('click', () => this.actions.exportAudio?.('mp3', this.el.exportMp3Btn));
    this.el.exportWavBtn.addEventListener('click', () => this.actions.exportWav(this.el.exportWavBtn));
    this.el.exportFlacBtn?.addEventListener('click', () => this.actions.exportAudio?.('flac', this.el.exportFlacBtn));

    this.el.viewToggleBtn.addEventListener('click', () => this.actions.toggleViewMode());
    this.el.songStyleSwitchBtn?.addEventListener('click', () => this.actions.switchActiveMidiStyle?.());

    const triggerTitleEdit = (e) => {
      e.stopPropagation();
      const s = store.getState();
      if (!s.song || s.song.isFreePlay || s.homeViewActive) return;
      this.beginTitleEdit();
    };
    this.el.songTitle?.addEventListener('click', triggerTitleEdit);
    this.el.editSongTitleBtn?.addEventListener('click', triggerTitleEdit);

    if (this.el.songTitleInput) {
      this.el.songTitleInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.commitTitleEdit(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.cancelTitleEdit();
        }
      });
      this.el.songTitleInput.addEventListener('blur', () => {
        if (this._editingTitle) {
          this.commitTitleEdit(true);
        }
      });
    }

    if (this.el.audioStatus) {
      const triggerRetry = () => {
        if (this.el.audioStatus.classList.contains('retryable')) {
          this.actions.retryLoadMissingSamples?.();
        }
      };
      this.el.audioStatus.addEventListener('click', triggerRetry);
      this.el.audioStatus.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          triggerRetry();
        }
      });
    }

    this.el.sustainToggleChk.addEventListener('change', () => {
      this.actions.setGlobalSustain(this.el.sustainToggleChk.checked);
    });
    if (this.el.speakerSafeChk) {
      this.el.speakerSafeChk.addEventListener('change', () => {
        this.actions.setSpeakerSafeMode?.(this.el.speakerSafeChk.checked);
      });
    }
    this.el.approachToggleChk.addEventListener('change', () => {
      this.actions.setShowApproach(this.el.approachToggleChk.checked);
    });

    if (this.el.stereoStageChk) {
      this.el.stereoStageChk.addEventListener('change', () => {
        const enabled = this.el.stereoStageChk.checked;
        this.engine.setStereoAutoStage(enabled);
        store.setState({ stereoAutoStage: enabled }, 'settings:changed');
        saveSettings({ stereoAutoStage: enabled });
      });
    }

    if (this.el.reverbToggleChk) {
      this.el.reverbToggleChk.addEventListener('change', () => {
        const checked = Boolean(this.el.reverbToggleChk.checked);
        const cur = store.getState();
        if (checked && (cur.reverbPreset === 'off' || cur.reverbWet <= 0)) {
          this.actions.setReverbPreset('forest', cur.reverbWet > 0 ? cur.reverbWet : 30);
        } else {
          this.actions.setReverb(checked);
        }
      });
    }

    if (this.el.reverbPresetSelect) {
      this.el.reverbPresetSelect.addEventListener('change', (e) => {
        this.actions.setReverbPreset(e.target.value);
        e.target.blur();
      });
    }

    if (this.el.reverbWetSlider) {
      this.el.reverbWetSlider.addEventListener('input', (e) => {
        const wet = Number(e.target.value);
        const curPreset = store.getState().reverbPreset;
        const nextPreset = wet > 0 && curPreset === 'off' ? 'forest' : curPreset;
        this.actions.setReverbPreset(nextPreset, wet);
      });
    }

    if (this.el.transposeDownBtn) {
      this.el.transposeDownBtn.addEventListener('click', () => {
        this.actions.setTranspose(store.getState().transposeSemitones - 1);
      });
    }
    if (this.el.transposeUpBtn) {
      this.el.transposeUpBtn.addEventListener('click', () => {
        this.actions.setTranspose(store.getState().transposeSemitones + 1);
      });
    }

    if (this.el.languageSelect) {
      this.el.languageSelect.addEventListener('change', (e) => {
        this.actions.setLanguage?.(e.target.value);
        e.target.blur();
      });
    }

    if (this.el.fpsLimitGroup) {
      this.el.fpsLimitGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-fps]');
        if (!btn) return;
        this.actions.setFpsLimit?.(parseInt(btn.dataset.fps, 10));
      });
    }

    if (this.el.perfModeGroup) {
      this.el.perfModeGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-perf]');
        if (!btn) return;
        this.actions.setPerfMode?.(btn.dataset.perf);
      });
    }

    if (this.el.ultraHeaderBadge) {
      this.el.ultraHeaderBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        this.actions.closeHeaderMenus?.();
        this.switchSettingsTab('basic');
        openAnimated(this.el.settingsPopover);
        this.el.settingsMenuBtn?.setAttribute('aria-expanded', 'true');
        positionSidebarFlyout(this.el.settingsMenuBtn, this.el.settingsPopover);
        this.el.experimentalCard?.scrollIntoView?.({ block: 'nearest' });
      });
    }

    if (this.el.experimentalModeChk) {
      this.el.experimentalModeChk.addEventListener('change', () => {
        this.actions.setExperimentalMode?.(this.el.experimentalModeChk.checked);
      });
    }

    const bindExpSubToggle = (chk, key) => {
      if (!chk) return;
      chk.addEventListener('change', () => {
        this.actions.setExperimentalOption?.(key, chk.checked);
      });
    };
    bindExpSubToggle(this.el.expHdrBloomChk, 'expHdrBloom');
    bindExpSubToggle(this.el.expBgUltraChk, 'expBgUltra');
    bindExpSubToggle(this.el.expConstellationChk, 'expConstellation');
    bindExpSubToggle(this.el.expAmbientGlowChk, 'expAmbientGlow');
    bindExpSubToggle(this.el.expStageSpectrumChk, 'expStageSpectrum');
    bindExpSubToggle(this.el.expAudioMasterChk, 'expAudioMaster');
    bindExpSubToggle(this.el.expBodyResonanceChk, 'expBodyResonance');
    bindExpSubToggle(this.el.expHumanizerChk, 'expHumanizer');
    bindExpSubToggle(this.el.expTelemetryChk, 'expTelemetryHud');

    if (this.el.concertTuningGroup) {
      this.el.concertTuningGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-hz]');
        if (!btn) return;
        this.actions.setConcertTuningHz?.(parseInt(btn.dataset.hz, 10));
      });
    }

    if (this.el.themeSelect) {
      this.el.themeSelect.addEventListener('change', (e) => {
        this.actions.setTheme(e.target.value);
        e.target.blur();
      });
    }

    if (this.el.particlesChk) {
      this.el.particlesChk.addEventListener('change', () => {
        const particlesEnabled = this.el.particlesChk.checked;
        store.setState({ particlesEnabled }, 'settings:changed');
        saveSettings({ particlesEnabled });
      });
    }

    if (this.el.spectrumChk) {
      this.el.spectrumChk.addEventListener('change', () => {
        const spectrumEnabled = this.el.spectrumChk.checked;
        store.setState({ spectrumEnabled }, 'settings:changed');
        saveSettings({ spectrumEnabled });
      });
    }

    if (this.el.adaptShapeChk) {
      this.el.adaptShapeChk.addEventListener('change', () => {
        const adaptBoardShape = this.el.adaptShapeChk.checked;
        store.setState({ adaptBoardShape }, 'settings:changed');
        saveSettings({ adaptBoardShape });
      });
    }

    this.el.qwertyToggleChk.addEventListener('change', () => {
      const enabled = this.el.qwertyToggleChk.checked;
      store.setState({ qwertyEnabled: enabled }, 'qwerty:changed', { enabled });
      saveSettings({ qwertyEnabled: enabled });
    });

    if (this.el.keyboardLayoutSelect) {
      this.el.keyboardLayoutSelect.addEventListener('change', (e) => {
        const layout = getKeyboardLayout(e.target.value);
        store.setState({ keyboardLayout: layout.id }, 'settings:changed');
        saveSettings({ keyboardLayout: layout.id });
        e.target.blur();
      });
    }

    this.el.showKeyLabelsChk.addEventListener('change', () => {
      const showKeyLabels = this.el.showKeyLabelsChk.checked;
      store.setState({ showKeyLabels }, 'settings:changed');
      saveSettings({ showKeyLabels });
    });

    if (this.el.practiceWaitChk) {
      this.el.practiceWaitChk.addEventListener('change', () => {
        const enabled = this.el.practiceWaitChk.checked;
        this.actions.setPracticeWaitMode(enabled);
      });
    }

    this.el.qwertyLayerSelect.addEventListener('change', (e) => {
      const idx = parseInt(e.target.value, 10);
      const safeIdx = Number.isFinite(idx) ? idx : -1;
      store.setState({ qwertyTargetLayer: safeIdx }, 'settings:changed');
      this.engine.setPracticeWaitMode(store.getState().practiceWaitMode, safeIdx);
      e.target.blur();
    });

    if (this.el.connectMidiBtn) {
      this.el.connectMidiBtn.addEventListener('click', () => this.actions.connectWebMidi());
    }

    if (this.el.loopStepGroup) {
      this.el.loopStepGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-step]');
        if (!btn) return;
        const step = parseFloat(btn.dataset.step);
        store.setState({ loopSpeedStep: step }, 'settings:changed');
        saveSettings({ loopSpeedStep: step });
      });
    }

    this.el.countdownSegGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-sec]');
      if (!btn) return;
      const sec = parseInt(btn.dataset.sec, 10);
      this.actions.setCountdownSec(sec);
    });
  }

  async refreshCacheStats() {
    if (!this.el.cacheStatsLabel) return;
    const { instrumentCount, fileCount } = await getCachedSampleStats();
    this.el.cacheStatsLabel.textContent = instrumentCount > 0
      ? t('settings.cacheStats', { insts: instrumentCount, files: fileCount })
      : t('common.empty');
  }

  syncMidiStatus() {
    if (!this.el.midiStatusLabel) return;
    const { midiConnected, midiDeviceName } = store.getState();
    this.el.midiStatusLabel.textContent = midiConnected
      ? t('settings.midiConnected', { name: midiDeviceName })
      : t('settings.midiDisconnected');
    if (this.el.connectMidiBtn) {
      this.el.connectMidiBtn.classList.toggle('active', midiConnected);
    }
  }

  syncSongMeta(song) {
    if (!song) return;
    const isFree = Boolean(song.isFreePlay);
    const isSingleLayer = song.layers.length <= 1;
    document.body.classList.toggle('free-play-active', isFree);
    document.body.classList.toggle('single-layer-song', isSingleLayer);

    this.el.emptyState.classList.add('hidden');
    this.el.songBadges?.classList.remove('hidden');
    this.el.freePlayHeaderBtn?.classList.toggle('active', isFree);
    this.el.practiceHeaderBtn?.classList.toggle('hidden', isFree);
    this.el.viewToggleBtn?.classList.toggle('hidden', isSingleLayer);

    this.cancelTitleEdit();
    const canRename = !isFree;
    this.el.songTitle.textContent = song.name;
    this.el.songTitle.title = canRename ? t('header.renameHint', { name: song.name }) : song.name;
    this.el.songTitle.classList.toggle('editable', canRename);
    this.el.editSongTitleBtn?.classList.toggle('hidden', !canRename);
    if (song.isFreePlay) {
      this.el.metaBpm.classList.add('hidden');
      this.el.metaNotes.classList.add('hidden');
      this.el.metaPitch.textContent = t('common.pitchLabel', { pitch: song.pitch });
      this.el.metaLayers.textContent = t('common.freePlayBadge');
    } else {
      this.el.metaBpm.classList.remove('hidden');
      this.el.metaNotes.classList.remove('hidden');
      this.el.metaBpm.textContent = `${song.bpm} BPM`;
      this.el.metaPitch.textContent = t('common.pitchLabel', { pitch: song.pitch });
      this.el.metaLayers.textContent = t('common.layersCount', { count: song.layers.length });
      this.el.metaNotes.textContent = song.heldNoteCount > 0
        ? t('common.notesHeldCount', { count: song.notes.length.toLocaleString(), held: song.heldNoteCount.toLocaleString() })
        : t('common.notesCount', { count: song.notes.length.toLocaleString() });
    }

    const sel = this.el.qwertyLayerSelect;
    const prevTarget = String(store.getState().qwertyTargetLayer ?? -1);
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = '-1';
    autoOpt.textContent = t('settings.autoFirstLayer');
    sel.appendChild(autoOpt);

    song.layers.forEach((layer, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `#${idx + 1} · ${layer.alias}`;
      sel.appendChild(opt);
    });
    const keepVal = [...sel.options].some((o) => o.value === prevTarget) ? prevTarget : '-1';
    sel.value = keepVal;
    store.setState({ qwertyTargetLayer: parseInt(keepVal, 10) }, null);

    this.syncSettingsUI();
    this.syncMidiStyleBadge();
    this.updateAudioStatusBadge();
  }

  beginTitleEdit() {
    const s = store.getState();
    if (!s.song || s.song.isFreePlay || !this.el.songTitleInput) return;
    this._editingTitle = true;
    this.el.songTitle?.classList.add('hidden');
    this.el.editSongTitleBtn?.classList.add('hidden');
    this.el.songTitleInput.value = s.song.name || '';
    this.el.songTitleInput.classList.remove('hidden');
    requestAnimationFrame(() => {
      this.el.songTitleInput?.focus();
      this.el.songTitleInput?.select();
    });
  }

  cancelTitleEdit() {
    if (!this._editingTitle && this.el.songTitleInput?.classList.contains('hidden')) return;
    this._editingTitle = false;
    this.el.songTitleInput?.classList.add('hidden');
    this.el.songTitle?.classList.remove('hidden');
    const s = store.getState();
    const canRename = Boolean(s.song && !s.song.isFreePlay && !s.homeViewActive);
    this.el.editSongTitleBtn?.classList.toggle('hidden', !canRename);
  }

  commitTitleEdit(save = true) {
    if (!this._editingTitle) return;
    this._editingTitle = false;
    const raw = (this.el.songTitleInput?.value || '').trim();
    this.el.songTitleInput?.classList.add('hidden');
    this.el.songTitle?.classList.remove('hidden');
    const s = store.getState();
    const canRename = Boolean(s.song && !s.song.isFreePlay && !s.homeViewActive);
    this.el.editSongTitleBtn?.classList.toggle('hidden', !canRename);
    if (save && raw && s.song && raw !== s.song.name) {
      this.actions.renameCurrentSong?.(raw);
    }
  }

  syncMidiStyleBadge() {
    if (!this.el.songStyleSwitchBtn) return;
    const s = store.getState();
    const hasDual = Boolean(
      s.song &&
      !s.song.isFreePlay &&
      s.midiVariants?.enhanced &&
      s.midiVariants?.classic
    );
    this.el.songStyleSwitchBtn.classList.toggle('hidden', !hasDual);
    if (hasDual && this.el.songStyleSwitchLabel) {
      this.el.songStyleSwitchLabel.textContent = s.activeMidiStyle === 'classic'
        ? t('header.styleClassic')
        : t('header.styleEnhanced');
    }
  }

  syncSettingsUI() {
    const s = store.getState();
    this.el.sustainToggleChk.checked = s.globalSustainEnabled;
    if (this.el.speakerSafeChk) this.el.speakerSafeChk.checked = s.speakerSafeMode !== false;
    this.el.approachToggleChk.checked = s.showApproach;
    if (this.el.stereoStageChk) this.el.stereoStageChk.checked = s.stereoAutoStage;
    const revActive = Boolean(s.reverbEnabled && s.reverbPreset !== 'off' && s.reverbWet > 0);
    if (this.el.reverbToggleChk) this.el.reverbToggleChk.checked = revActive;
    if (this.el.reverbPresetSelect) {
      this.el.reverbPresetSelect.value = s.reverbPreset;
      this.el.reverbPresetSelect.disabled = !s.reverbEnabled && s.reverbPreset !== 'off';
    }
    if (this.el.reverbWetSlider) {
      this.el.reverbWetSlider.value = String(s.reverbWet);
      this.el.reverbWetSlider.disabled = !revActive;
    }
    if (this.el.reverbWetVal) this.el.reverbWetVal.textContent = revActive ? `${s.reverbWet}%` : t('common.off');
    if (this.el.languageSelect) this.el.languageSelect.value = s.language || 'auto';
    if (this.el.fpsLimitGroup) {
      const curFps = normalizeFpsLimit(s.fpsLimit);
      this.el.fpsLimitGroup.querySelectorAll('button[data-fps]').forEach((btn) => {
        btn.classList.toggle('active', parseInt(btn.dataset.fps, 10) === curFps);
      });
    }
    if (this.el.perfModeGroup) {
      const curPerf = normalizePerfMode(s.perfMode);
      this.el.perfModeGroup.querySelectorAll('button[data-perf]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.perf === curPerf);
      });
    }
    const expOn = Boolean(s.experimentalMode);
    if (this.el.experimentalModeChk) this.el.experimentalModeChk.checked = expOn;
    this.el.experimentalCard?.classList.toggle('ultra-active', expOn);
    this.el.expSubControls?.classList.toggle('hidden', !expOn);
    this.el.ultraHeaderBadge?.classList.toggle('hidden', !expOn);
    if (this.el.expHdrBloomChk) this.el.expHdrBloomChk.checked = Boolean(s.expHdrBloom);
    if (this.el.expBgUltraChk) this.el.expBgUltraChk.checked = Boolean(s.expBgUltra);
    if (this.el.expConstellationChk) this.el.expConstellationChk.checked = Boolean(s.expConstellation);
    if (this.el.expAmbientGlowChk) this.el.expAmbientGlowChk.checked = Boolean(s.expAmbientGlow);
    if (this.el.expStageSpectrumChk) this.el.expStageSpectrumChk.checked = Boolean(s.expStageSpectrum);
    if (this.el.expAudioMasterChk) this.el.expAudioMasterChk.checked = Boolean(s.expAudioMaster);
    if (this.el.expBodyResonanceChk) this.el.expBodyResonanceChk.checked = Boolean(s.expBodyResonance);
    if (this.el.expHumanizerChk) this.el.expHumanizerChk.checked = Boolean(s.expHumanizer);
    if (this.el.expTelemetryChk) this.el.expTelemetryChk.checked = Boolean(s.expTelemetryHud);
    if (this.el.concertTuningGroup) {
      const curHz = Number(s.concertTuningHz) || 440;
      this.el.concertTuningGroup.querySelectorAll('button[data-hz]').forEach((btn) => {
        btn.classList.toggle('active', parseInt(btn.dataset.hz, 10) === curHz);
      });
    }
    if (this.el.transposeLabel) {
      this.el.transposeLabel.textContent = s.transposeSemitones > 0
        ? `+${s.transposeSemitones}`
        : String(s.transposeSemitones);
    }
    if (this.el.themeSelect) this.el.themeSelect.value = s.themeId;
    if (this.el.particlesChk) this.el.particlesChk.checked = s.particlesEnabled;
    if (this.el.spectrumChk) this.el.spectrumChk.checked = s.spectrumEnabled;
    if (this.el.adaptShapeChk) this.el.adaptShapeChk.checked = s.adaptBoardShape;
    this.el.qwertyToggleChk.checked = s.qwertyEnabled;
    this.el.showKeyLabelsChk.checked = s.showKeyLabels;
    if (this.el.keyboardLayoutSelect) {
      this.el.keyboardLayoutSelect.value = s.keyboardLayout || 'yuiop';
    }
    if (this.el.practiceWaitChk) this.el.practiceWaitChk.checked = s.practiceWaitMode;
    if (this.el.qwertyLayerSelect) {
      const v = String(s.qwertyTargetLayer ?? -1);
      if ([...this.el.qwertyLayerSelect.options].some((o) => o.value === v)) {
        this.el.qwertyLayerSelect.value = v;
      }
    }

    setButtonIconText(
      this.el.viewToggleBtn,
      s.viewMode === 'multi' ? 'grid' : 'merged',
      s.viewMode === 'multi' ? t('header.viewMulti') : t('header.viewMerged')
    );

    if (this.el.loopStepGroup) {
      this.el.loopStepGroup.querySelectorAll('button[data-step]').forEach((btn) => {
        btn.classList.toggle('active', parseFloat(btn.dataset.step) === s.loopSpeedStep);
      });
    }

    if (this.el.countdownSegGroup) {
      this.el.countdownSegGroup.querySelectorAll('button[data-sec]').forEach((btn) => {
        btn.classList.toggle('active', parseInt(btn.dataset.sec, 10) === s.countdownSec);
      });
    }
  }

  updateAudioStatusBadge() {
    const song = store.getState().song;
    const isFileProto = typeof location !== 'undefined' && location.protocol === 'file:';
    const badge = this.el.audioStatus;
    if (!badge) return;

    const setRetryable = (enabled, titleText = '') => {
      badge.classList.toggle('retryable', enabled);
      if (enabled) {
        badge.setAttribute('role', 'button');
        badge.tabIndex = 0;
        badge.title = titleText || t('audio.missingTitle');
      } else {
        badge.removeAttribute('role');
        badge.removeAttribute('tabindex');
        badge.title = titleText || '';
      }
    };

    if (!song) {
      badge.textContent = '';
      badge.className = 'pill hidden';
      setRetryable(false);
      return;
    }

    const needed = [...new Set(song.layers.map((l) => l.name))];
    const ready = needed.filter((name) => this.engine.hasSampleForInstrument(name)).length;
    const pendingBuiltin = needed.filter(
      (name) => !this.engine.hasSampleForInstrument(name) && Boolean(resolveBuiltinInstrument(name))
    ).length;
    const isFetching = this.engine.sampleLoader?.pendingFetches?.size > 0;

    if (ready === needed.length && needed.length > 0) {
      badge.textContent = '';
      badge.className = 'pill hidden';
      setRetryable(false);
    } else if (pendingBuiltin > 0 && !isFileProto) {
      if (isFetching) {
        badge.textContent = t('audio.loadingSamples', { ready, total: needed.length });
        badge.className = 'pill warn';
        setRetryable(false, t('audio.loadingTitle'));
      } else {
        badge.textContent = t('audio.missingRetry', { ready, total: needed.length });
        badge.className = 'pill warn retryable';
        setRetryable(true, t('audio.missingTitle'));
      }
    } else if (ready > 0) {
      badge.textContent = t('audio.partial', { ready, total: needed.length });
      badge.className = 'pill warn';
      setRetryable(false);
    } else {
      badge.textContent = t('audio.synthFallback');
      badge.className = 'pill warn';
      setRetryable(false);
    }
  }
}
