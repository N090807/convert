import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComposerHistory, createBlankComposerDoc } from '../src/composer/composerModel.js';
import { ComposerStudioController } from '../src/composer/composerStudioController.js';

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

function composerGestures() {
  const handlers = {};
  const canvas = {
    dataset: {}, style: {}, clientWidth: 500, clientHeight: 300,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 300 }),
    addEventListener(type, fn) { handlers[type] = fn; }
  };
  const c = Object.assign(Object.create(ComposerStudioController.prototype), {
    active: true, history: new ComposerHistory(), activeLayerIdx: 0, cursorCol: 0,
    selStart: null, selEnd: null, tool: 'draw', viewMode: 'grid', editLocked: false,
    renderScrollX: 0, scrollX: 0, playheadAnchorRatio: 0.26, holdColsInput: 1,
    el: { composerGridCanvas: canvas, composerPadCanvas: canvas },
    previews: 0, auditionKey() { this.previews++; }, flashPadKey() {}, spawnStripFeedback() {}
  });
  const send = (type, x, y = 290, extra = {}) => handlers[type]({
    type, button: 0, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y,
    preventDefault() {}, ...extra
  });
  return { c, send };
}

test('Pad previews once on press and commits only a clean release on the same key', () => {
  const { c, send } = composerGestures();
  c.bindPadPointerEvents();
  send('pointerdown', 250, 150);
  assert.equal(c.previews, 1);
  assert.equal(c.history.canUndo(), false);
  send('pointermove', 262, 150);
  send('pointerup', 250, 150);
  send('pointerdown', 250, 150);
  send('pointercancel', 250, 150);
  send('pointerdown', 250, 150);
  send('pointerup', 250, 150, { pointerId: 2 });
  assert.equal(c.history.canUndo(), false);
  send('pointerup', 250, 150);
  assert.equal(c.previews, 3);
  assert.equal(c.history.totalNoteCount(), 1);
  send('pointerdown', 250, 150);
  c.setEditLocked(true);
  send('pointerup', 250, 150);
  send('pointerdown', 250, 150);
  send('pointerup', 250, 150);
  assert.equal(c.history.totalNoteCount(), 1);
  assert.equal(c.previews, 5);
});

test('Locked navigation, keyboard, erase and end-of-sheet stepping preserve notes and history', () => {
  const { c, send } = composerGestures();
  c.bindGridPointerEvents();
  c.history.setNoteHold(0, 0, 0, 3);
  const before = structuredClone(c.history.doc);
  c.setEditLocked(true);
  send('pointerdown', 70, 290, { button: 2 });
  send('pointerup', 70);
  send('pointerdown', 230);
  send('pointerup', 230);
  assert.equal(c.cursorCol, 4);
  c.toggleKeyAtCursor(1);
  c.moveCursor(-4);
  c.handleKeyDown({ key: 'Delete', preventDefault() {} });
  c.undo();
  c.moveCursor(100);
  c.stepNextNightly();
  assert.equal(c.cursorCol, 31);
  assert.deepEqual(c.history.doc, before);
  assert.equal(c.history.undoStack.length, 1);
});

test('Grid ignores cancelled edits, touch pans and Draw taps on existing notes, with one undo per hold', () => {
  const { c, send } = composerGestures();
  c.bindGridPointerEvents();
  send('pointerdown', 70);
  send('pointermove', 150);
  send('pointercancel', 150);
  send('pointerdown', 70);
  send('pointermove', 150, 290, { pointerType: 'touch' });
  send('pointerup', 150, 290, { pointerType: 'touch' });
  assert.equal(c.history.canUndo(), false);
  assert.equal(c.scrollX, -80);
  c.scrollX = c.renderScrollX = 0;
  send('pointerdown', 70);
  send('pointermove', 150);
  assert.equal(c.history.totalNoteCount(), 0);
  send('pointerup', 150);
  for (const x of [70, 110, 150]) {
    send('pointerdown', x);
    send('pointerup', x);
  }
  assert.equal(c.history.undoStack.length, 1);
  assert.equal(c.history.getNote(0, 0, 0).holdCols, 3);
  send('pointerdown', 70, 290, { button: 2 });
  send('pointerup', 70);
  assert.equal(c.history.totalNoteCount(), 0);
  c.undo();
  assert.equal(c.history.getNote(0, 0, 0).holdCols, 3);
});
