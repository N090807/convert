import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComposerHistory, compileComposerDocToHybrid, createBlankComposerDoc } from '../src/composer/composerModel.js';
import { applySelectionHold } from '../src/composer/selectionHold.js';

function fixture() {
  const doc = createBlankComposerDoc({ columns: 8, instrument: 'HandPan' });
  doc.layers[0].notes = [[0, 0], [1, 2], [1, 7], [3, 2], [5, 2], [6, 0]]
    .map(([col, key]) => ({ col, key, holdCols: 1 }));
  doc.layers.push(structuredClone(doc.layers[0]));
  return new ComposerHistory(doc);
}

test('range holds respect following attacks outside the selection, other layers and undo', () => {
  const h = fixture();
  const before = structuredClone(h.doc);
  assert.equal(applySelectionHold(h, 0, 3, 1, 4), 3);
  assert.deepEqual(h.doc.layers[0].notes.map(n => n.holdCols), [1, 2, 4, 2, 1, 1]);
  assert.deepEqual(h.doc.layers[1], before.layers[1]);
  const [hybrid] = compileComposerDocToHybrid(h.doc);
  assert.deepEqual(hybrid.tracks[0].notes.map(n => n[2] ?? 1), [1, 2, 4, 2, 1, 1]);
  assert.equal(applySelectionHold(h, 0, 1, 3, 4), 0);
  assert.ok(h.undo());
  assert.deepEqual(h.doc, before);
  assert.equal(h.canUndo(), false);
  assert.equal(applySelectionHold(h, 0, 1, 3, 1), 0);
  assert.ok(h.redo());
  assert.equal(h.getNote(0, 1, 7).holdCols, 4);
});

test('clamps at song end and can restore taps in a single column', () => {
  const h = fixture();
  assert.equal(applySelectionHold(h, 0, 6, 6, 16), 1);
  assert.equal(h.getNote(0, 6, 0).holdCols, 2);
  assert.equal(applySelectionHold(h, 0, 6, 6, 1), 1);
  assert.equal(h.getNote(0, 6, 0).holdCols, 1);
});

test('missing, empty and invalid selections do not edit or create history', () => {
  const h = fixture();
  for (const args of [[0, null, null, 4], [0, 2, 2, 4], [4, 1, 3, 2], [0, -1, 4, 5],
    [0, 1, 8, 2], [0, 1, 3, 0], [0, 1, 3, 17], [0, 1, 3, NaN]]) {
    assert.equal(applySelectionHold(h, ...args), 0);
  }
  assert.equal(h.canUndo(), false);
});
