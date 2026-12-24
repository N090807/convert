import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSkysheet } from '../src/parser/skysheetParser.js';
import { buildPureV5SkysheetJson } from '../src/parser/skysheetExporter.js';
import { createBlankComposerDoc, compileComposerDocToHybrid, importSkysheetToComposerDoc } from '../src/composer/composerModel.js';

const doc = createBlankComposerDoc({ instrument: 'Violin', bpm: 120 });
doc.layers[0].notes.push({ key: 5, col: 2, holdCols: 3 });
const [hybrid] = compileComposerDocToHybrid(doc);

for (const [type, raw] of [
  ['Hybrid', hybrid], ['v5', buildPureV5SkysheetJson([hybrid], parseSkysheet(hybrid))[0]],
  ['v3 + timed events', { ...hybrid, version: 3, tracks: undefined }]
]) {
  test(type + ' preserves sustain through edit and export after leading rests', () => {
    const parsed = parseSkysheet(raw);
    assert.equal(parsed.notes[0].time, 1100);
    assert.equal(parsed.notes[0].durationMs, 1500);
    const edited = importSkysheetToComposerDoc([raw], parsed);
    edited.layers[0].notes[0].key = 3;
    const [n] = parseSkysheet(compileComposerDocToHybrid(edited)).notes;
    assert.deepEqual([n.key, n.time, n.durationMs, n.isHeld], [3, 1100, 1500, true]);
  });
}

test('adjacent strikes under 25 ms retain independent spans', () => {
  const raw = { bpm: 3000, tracks: [{ instrument: { name: 'GrandPiano' }, notes: [[1, 60], [2, 60, 4]] }],
    songNotes: [{ time: 140, key: '1Key0' }, { time: 120, key: '1Key0' }] };
  assert.deepEqual(parseSkysheet(raw).notes.map(n => n.durationMs), [20, 80]);
});
