import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryLibrary } from '../src/ui/libraryQuery.js';

const songs = [
  { name: 'Spring 10', pitch: 'Gb', layerCount: 2, bpm: 110, favorite: true },
  { name: 'Spring 1', pitch: 'F#', layerCount: 4, bpm: 80, favorite: true },
  { name: 'Fall', pitch: 'F', layerCount: 1, bpm: 100 },
  { name: 'Spring 9', pitch: 'Gb', layerCount: 3, bpm: 105 },
  { name: 'Unknown', bpm: 0 }
];
const names = (query, options = {}) => queryLibrary(songs, { query, ...options }).map(s => s.name);

test('combines title, ranges, sharps, category and sort without reading song payloads', () => {
  const before = structuredClone(songs);
  assert.deepEqual(names('BPM:80-110 Spring layers:2+ pitch:F#', { category: 'fav', sortBy: 'nameAsc' }),
    ['Spring 1', 'Spring 10']);
  assert.deepEqual(names('pitch:g♭ layers:3-4 bpm:100+'), ['Spring 9']);
  assert.deepEqual(names('layers:1 pitch:F bpm:100'), ['Fall']);
  assert.deepEqual(names('pitch:f♯ layers:2'), ['Spring 10']);
  assert.deepEqual(songs, before);
});

test('filters exclude absent metadata and support empty or contradictory results', () => {
  assert.equal(names('bpm:1+').length, 4);
  assert.equal(names('layers:1+').length, 4);
  assert.deepEqual(names('pitch:C'), []);
  assert.deepEqual(names('bpm:100+ bpm:60-90'), []);
  assert.deepEqual(queryLibrary([null, {}], { query: 'bpm:120' }), []);
  assert.deepEqual(queryLibrary([], { query: 'pitch:C' }), []);
});

test('unknown or malformed tokens remain plain text and old search preserves whitespace', () => {
  for (const query of ['bpm:90-80', 'bpm:0', 'layers:two', 'pitch:X', 'pitch:E#', 'file:a', 'Song  Name']) {
    const row = { name: query, bpm: 95 };
    assert.deepEqual(queryLibrary([row], { query }), [row]);
    assert.deepEqual(queryLibrary([row], { query: 'bpm:95 ' + query }), [row]);
  }
  assert.deepEqual(names('spring 10'), ['Spring 10']);
  assert.equal(names('').length, songs.length);
});
