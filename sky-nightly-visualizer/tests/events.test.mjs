import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate14Invariants } from '../src/parser/bespokeCore.js';
import { createBlankComposerDoc, compileComposerDocToHybrid } from '../src/composer/composerModel.js';

test('INV-8 compares identities even when counts match', () => {
  const doc = createBlankComposerDoc({ instrument: 'Violin' });
  doc.layers[0].notes.push({ col: 1, key: 3, holdCols: 3 });
  const [source] = compileComposerDocToHybrid(doc);
  assert.equal(validate14Invariants(source).ok, true);
  for (const mutate of [
    s => { s.songNotes[0].key = '1Key0'; }, s => { s.songNotes[0].key = '2Key3'; },
    s => { s.songNotes[0].time += 10; }, s => { s.songNotes[0].duration -= 100; },
    s => { s.columns[1][1][0][0] = 7; }, s => { s.tracks[0].notes[0][2] = 2; },
    s => { s.tracks[0].notes[0][1] += 2; }
  ]) {
    const sheet = structuredClone(source);
    mutate(sheet);
    const result = validate14Invariants(sheet);
    assert.equal(result.ok, false);
    assert.ok(result.invariantsPassed < 14);
    assert.equal(result.invStatus['INV-8'], false);
  }
});
