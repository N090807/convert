import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseSkysheet } from '../src/parser/skysheetParser.js';
import { buildPureV5SkysheetJson } from '../src/parser/skysheetExporter.js';
import {
  ComposerHistory, compileComposerDocToHybrid, createBlankComposerDoc,
  importSkysheetToComposerDoc, quantizeLiveRecordingToHybrid
} from '../src/composer/composerModel.js';

test('Composer preserves fractional high BPM through edit, quantization and Hybrid roundtrip', () => {
  const history = new ComposerHistory(createBlankComposerDoc({ bpm: 612.45678 }));
  history.setNoteHold(0, 10, 1, 3);
  const raw = compileComposerDocToHybrid(history.doc);
  assert.equal(raw[0].bpm, 612.45678);
  const parsed = parseSkysheet(raw);
  assert.equal(parsed.notes[0].time, Math.round(100 + 600000 / 612.45678));
  assert.equal(importSkysheetToComposerDoc(raw, parsed).bpm, 612.45678);
  history.setMeta({ bpm: 920.125 });
  assert.equal(history.doc.bpm, 920.125);
  assert.equal(quantizeLiveRecordingToHybrid({ bpm: 920.125 }).stats.bpm, 920.125);
  history.undo();
  assert.equal(history.doc.bpm, 612.45678);
  assert.equal(createBlankComposerDoc({ bpm: 5 }).bpm, 20);
  assert.equal(createBlankComposerDoc({ bpm: 60000 }).bpm, 2000);
});

test('Composer keeps recordedGrid origin and sub-ms residuals attached to their notes', () => {
  const raw = [{ songNotes: [
    { key: '1Key2', time: 0 }, { key: '1Key3', time: 170.5, duration: 50.25 }
  ] }];
  const recorded = buildPureV5SkysheetJson(raw, parseSkysheet(raw), false);
  const history = new ComposerHistory(importSkysheetToComposerDoc(recorded));
  history.setMeta({ bpm: 120 });
  assert.equal(history.doc.bpm, 60000);
  history.eraseNote(0, 0, 2);
  const result = () => parseSkysheet(compileComposerDocToHybrid(history.doc)).notes.map(n => [n.time, n.durationMs]);
  assert.deepEqual(result(), [[170.5, 50.25]]);
  history.undo();
  assert.deepEqual(result(), [[0, 0], [170.5, 50.25]]);
});

function roundtrip(raw, count) {
  const song = parseSkysheet(raw);
  assert.equal(raw[0].songNotes.length, count);
  if (raw[0].pitchLevel === 5) assert.equal(song.pitch, 'F');
  const [exported] = buildPureV5SkysheetJson(raw, song, false);
  assert.equal(exported.tracks.flatMap(t => t.notes).length, count);
  assert.equal(exported.songNotes, undefined);
  const result = parseSkysheet(JSON.parse(JSON.stringify(exported)));
  assert.equal(result.pitch, song.pitch);
  const events = s => s.notes.map(n => [n.time, n.layer, n.key, n.durationMs, n.isHeld]);
  assert.deepEqual(events(result), events(song));
}

test('RecordedSong exports each onset and hold including collisions and zero offset', () => {
  roundtrip([{ pitchLevel: 5, songNotes: [
    { key: '1Key2', time: 0 }, { key: '1Key2', time: 1, duration: 1500 },
    { key: '2Key0', time: 1 }, { key: '1Key3', time: 1700.5, duration: 500.25 }
  ] }], 4);
});

for (const [file, count] of [
  ['midi2skysheet/songs/Noir/Noir_1pitch.skysheet', 528],
  ['sky_bespoke/songs/Noir/out/Noir_recorded_exact_ms.json', 568],
  ...['exact_ms', 'wav_sync'].map(s => [
    'sky_bespoke/songs/Recording_2026_12_23/out/Recording_2026_12_23_recorded_' + s + '.json', 1342
  ])
]) {
  const url = new URL('../../../' + file, import.meta.url);
  test('v5 exact events ' + file, { skip: !existsSync(url) }, () => {
    roundtrip(JSON.parse(readFileSync(url, 'utf8')), count);
  });
}
