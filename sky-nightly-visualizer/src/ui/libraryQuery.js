import { PITCH_OFFSETS } from '../config/skyConstants.js';
import { filterAndSortPlaylist } from '../state/persistence.js';

function pitchOffset(value) {
  const name = String(value || '').replace('♯', '#').replace('♭', 'b');
  const key = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  return Object.hasOwn(PITCH_OFFSETS, key) ? PITCH_OFFSETS[key] : undefined;
}

function parseFilter(token) {
  const pitch = /^pitch:([a-g][b#♯♭]?)$/i.exec(token);
  if (pitch) {
    const offset = pitchOffset(pitch[1]);
    if (offset !== undefined) return item => pitchOffset(item.pitch) === offset;
  }
  const numeric = /^(bpm|layers):(\d+)(?:-(\d+)|(\+))?$/i.exec(token);
  if (!numeric) return null;
  const field = numeric[1].toLowerCase() === 'bpm' ? 'bpm' : 'layerCount';
  const low = Number(numeric[2]);
  const high = numeric[4] ? Number.MAX_SAFE_INTEGER : Number(numeric[3] ?? low);
  if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || low <= 0 || high < low) return null;
  return item => {
    const value = Number(item[field]);
    return Number.isFinite(value) && value >= low && value <= high;
  };
}

// Only consume complete, valid tokens. Leave plain searches and the library's
// category, sort and playback queue semantics with the existing filter.
export function queryLibrary(items, options = {}) {
  const filters = [];
  const query = String(options.query || '').replace(/\S+\s*/g, part => {
    const filter = parseFilter(part.trimEnd());
    if (!filter) return part;
    filters.push(filter);
    return '';
  });
  if (!filters.length) return filterAndSortPlaylist(items, options);
  const matches = (Array.isArray(items) ? items : []).filter(item => item && filters.every(test => test(item)));
  return filterAndSortPlaylist(matches, { ...options, query });
}
