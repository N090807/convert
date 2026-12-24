// node --expose-gc scripts/history-memory.mjs
import { readFileSync } from 'node:fs';
import { ComposerHistory, importSkysheetToComposerDoc } from '../src/composer/composerModel.js';
import { parseSkysheet } from '../src/parser/skysheetParser.js';

const file = new URL('../../../sky_bespoke/songs/Moonlight_Sonata_No14/out/Moonlight_Sonata_No14_Perform.json', import.meta.url);
const raw = JSON.parse(readFileSync(file));
const doc = importSkysheetToComposerDoc(raw, parseSkysheet(raw));
function measure() {
  const history = new ComposerHistory(doc);
  global.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 60; i++) history.toggleNote(0, 0, 0);
  global.gc();
  const delta = process.memoryUsage().heapUsed - before;
  if (history.undoStack.length !== 60) throw new Error('Incomplete undo stack');
  return +(delta / 1048576).toFixed(3);
}
console.log('Moonlight retained heap MiB', [measure(), measure(), measure()].sort((a, b) => a - b));
