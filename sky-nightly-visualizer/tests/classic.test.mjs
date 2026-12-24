import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { convertMidiDualStyles } from '../src/parser/midiParser.js';
import { validate14Invariants } from '../src/parser/bespokeCore.js';

const recording = 'sky_bespoke/songs/Recording_2026_12_23/';
const files = ['midi2skysheet/songs/Noir/Noir.mid', ...[
  'Recording_2026_12_23.mid', 'Recording_2026_12_23_bar1_trimmed.mid',
  'raw_ai/raw_bytedance.mid', 'raw_ai/raw_transkun.mid'
].map(name => recording + name)].map(name => new URL('../../../' + name, import.meta.url));

test('Classic reports every failed invariant across five MIDI inputs and three modes',
  { skip: !files.every(f => existsSync(f)) }, () => {
    const falsePasses = [];
    for (const f of files) {
      const bytes = readFileSync(f);
      for (const mode of ['solo', '1pitch', 'free']) {
        const { classic } = convertMidiDualStyles(bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength), 'input.mid', { mode });
        const { report, skysheetJson } = classic;
        const inv = validate14Invariants(skysheetJson, { isSolo: mode === 'solo',
          soloPolyphony: report.maxPolyphony, strictHybrid: true });
        if (report.invariantOk !== inv.ok) falsePasses.push([f.pathname, mode, inv.invariantsPassed]);
        assert.ok(report.maxErrorMs >= report.p95ErrorMs);
      }
    }
    assert.equal(falsePasses.length, 0, JSON.stringify(falsePasses));
  });
