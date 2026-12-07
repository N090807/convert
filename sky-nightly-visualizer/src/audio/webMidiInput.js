/**
 * Web MIDI API Controller:
 * Connects external USB/Bluetooth MIDI keyboards to play Sky 3x5 keys live & satisfy Practice Wait-for-Note.
 */

import { INSTRUMENT_BASE_MIDI, resolveBuiltinInstrument } from '../config/instruments.js';
import { midiToSkyKey } from '../parser/skysheetParser.js';
import { store, getEffectiveViewMode } from '../state/store.js';

export class WebMidiInput {
  constructor(engine, interaction) {
    this.engine = engine;
    this.interaction = interaction;
    this.midiAccess = null;
    this.activeMidiNotes = new Map(); // midiNote -> { layerIdx, keyIdx, handle, liveMap }
    this.supported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
  }

  async connect() {
    if (!this.supported) {
      return { ok: false, reason: 'Trình duyệt không hỗ trợ Web MIDI API.' };
    }
    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess.onstatechange = () => this.bindInputs();
      this.bindInputs();
      return {
        ok: true,
        deviceName: store.getState().midiDeviceName
      };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Không có quyền truy cập thiết bị MIDI.' };
    }
  }

  bindInputs() {
    if (!this.midiAccess) return;
    const names = [];
    for (const input of this.midiAccess.inputs.values()) {
      if (input.state === 'connected') {
        names.push(input.name || 'MIDI Device');
        input.onmidimessage = (e) => this.handleMidiMessage(e);
      }
    }
    store.setState({
      midiConnected: names.length > 0,
      midiDeviceName: names[0] || ''
    }, 'midi:status');
  }

  handleMidiMessage(event) {
    const data = event.data;
    if (!data || data.length < 2) return;
    const status = data[0] & 0xf0;
    const midiNote = data[1];
    const velocity = data.length > 2 ? data[2] : 0;

    const state = store.getState();
    if (!state.song) return;

    if (status === 0x90 && velocity > 0) {
      this.releaseMidiNote(midiNote);
      const layerIdx = this.interaction.resolveQwertyLayerIndex();
      if (layerIdx < 0) return;
      const layer = state.song.layers[layerIdx];
      if (!layer) return;

      const builtin = resolveBuiltinInstrument(layer.name);
      const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[layer.name.toLowerCase()] ?? 60);
      const keyIdx = midiToSkyKey(
        midiNote,
        baseMidi,
        layer.semitone + (state.transposeSemitones || 0)
      );

      const isMerged = getEffectiveViewMode(state) === 'merged';
      const maps = state.practiceActive
        ? { liveHolds: this.interaction.practiceLiveHolds, manualFlashes: this.interaction.practiceManualFlashes }
        : (isMerged
            ? { liveHolds: this.interaction.mergedLiveHolds, manualFlashes: this.interaction.mergedManualFlashes }
            : this.interaction.getLayerMaps(layerIdx));

      const targetDurationMs = this.engine.resolveExpectedHoldDurationMs(layerIdx, keyIdx);
      const handle = this.engine.startLiveNote(layerIdx, keyIdx);
      const meta = {
        startPerf: performance.now(),
        color: layer.color,
        rgb: layer.rgb,
        icon: layer.icon,
        targetDurationMs
      };
      if (handle) maps.liveHolds.set(keyIdx, meta);
      else maps.manualFlashes.set(keyIdx, meta);

      this.activeMidiNotes.set(midiNote, { keyIdx, handle, liveMap: maps.liveHolds });
    } else if (status === 0x80 || (status === 0x90 && velocity === 0)) {
      this.releaseMidiNote(midiNote);
    }
  }

  releaseMidiNote(midiNote) {
    const active = this.activeMidiNotes.get(midiNote);
    if (!active) return;
    if (active.handle) this.engine.releaseLiveNote(active.handle);
    active.liveMap.delete(active.keyIdx);
    this.activeMidiNotes.delete(midiNote);
  }
}
