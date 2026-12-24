import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseSkysheet } from '../src/parser/skysheetParser.js';
import { buildModifiedSkysheetJson, buildPureV5SkysheetJson } from '../src/parser/skysheetExporter.js';
import { resolveBuiltinInstrument } from '../src/config/instruments.js';

const noir = new URL('../../../sky_bespoke/songs/Noir/out/Noir_1pitch_ensemble.skysheet.json', import.meta.url);
test('Noir GrandPiano to Harp keeps every playable key', { skip: !existsSync(noir) }, () => {
  const raw = JSON.parse(readFileSync(noir));
  const song = parseSkysheet(raw);
  assert.equal(song.layers[0].name, 'GrandPiano');
  song.layers[0].name = 'Harp';
  const [out] = buildModifiedSkysheetJson(raw, song);
  const harp = resolveBuiltinInstrument('Harp');
  const invalid = out.tracks[0].notes.filter(([, m]) =>
    !harp.keySemitones.includes(m - harp.baseMidi - song.layers[0].semitone));
  assert.equal(invalid.length, 0);
  assert.equal(out.tracks[0].instrument.pitch, '');
  const v5 = parseSkysheet(buildPureV5SkysheetJson(raw, song));
  for (let i = 0; i < song.notes.length; i++) {
    assert.equal(v5.notes[i].key, song.notes[i].key);
    assert.equal(v5.notes[i].layer, song.notes[i].layer);
  }
  song.layers[0].name = 'FortuneDrum';
  assert.throws(() => buildModifiedSkysheetJson(raw, song), /range/);
});

test('solo transposition updates pitchLevel and track MIDI', () => {
  const raw = [{ pitch: 'F', pitchLevel: 5, tracks: [
    { instrument: { name: 'GrandPiano', pitch: '' }, notes: [[0, 65]] }
  ] }];
  const song = parseSkysheet(raw);
  Object.assign(song.layers[0], { pitch: 'G', semitone: 7 });
  const [out] = buildModifiedSkysheetJson(raw, song);
  assert.equal(out.pitchLevel, 7);
  assert.equal(out.tracks[0].notes[0][1], 67);
});
