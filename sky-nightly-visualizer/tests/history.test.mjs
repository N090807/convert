import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComposerHistory, createBlankComposerDoc } from '../src/composer/composerModel.js';

test('60 exact mixed undo/redo steps, capacity and branching', () => {
  const h = new ComposerHistory(createBlankComposerDoc({ instrument: 'Violin', columns: 100 }));
  const states = [structuredClone(h.doc)];
  for (let i = 0; i < 65; i++) {
    switch (i % 5) {
      case 0: h.toggleNote(0, i, i % 15); break;
      case 1: h.setNoteHold(0, i - 1, (i - 1) % 15, 3); break;
      case 2: h.insertColumns(1, 2); break;
      case 3: h.deleteColumns(1, 2); break;
      case 4: h.setColumnTempo(i, i + 1, 2); break;
    }
    states.push(structuredClone(h.doc));
  }
  for (let i = 64; i >= 5; i--) {
    assert.equal(h.undo(), true);
    assert.deepEqual(h.doc, states[i]);
  }
  assert.equal(h.undo(), false);
  for (let i = 6; i <= 65; i++) {
    assert.equal(h.redo(), true);
    assert.deepEqual(h.doc, states[i]);
  }
  assert.equal(h.redo(), false);
  h.undo();
  h.toggleNote(0, 1, 2);
  assert.equal(h.canRedo(), false);
});
