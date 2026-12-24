// Change only onsets in the selected columns. The next strike of each key
// limits its hold even when that strike is outside the selection.
export function applySelectionHold(history, layerIndex, start, end, length) {
  const layer = history.doc.layers[layerIndex];
  const columns = history.doc.columnTempos.length;
  if (!layer || ![start, end, length].every(Number.isInteger)) return 0;
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  if (first < 0 || last >= columns || length < 1 || length > 16) return 0;

  const next = new Map();
  let changed = 0;
  // ComposerHistory maintains notes in column order.
  for (let i = layer.notes.length - 1; i >= 0; i--) {
    const note = layer.notes[i];
    if (note.col < first) break;
    if (note.col <= last) {
      const span = Math.min(length, (next.get(note.key) ?? columns) - note.col);
      if (span !== note.holdCols) {
        if (!changed) history.pushSnapshot();
        note.holdCols = span;
        changed++;
      }
    }
    next.set(note.key, note.col);
  }
  return changed;
}
