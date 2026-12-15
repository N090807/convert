/**
 * Curated Built-in Background Catalog (`./bg/*`):
 * Each artwork carries:
 * - Standardized case-sensitive filename in `public/bg/`
 * - Vietnamese display title
 * - Calibrated focal coordinates (`posX`, `posY` in %) for responsive portrait/landscape framing & `.webm` export
 * - Matched ambient particle/shader effect (`stars`, `orbs`, `snow`, `meteor`, `aurora`, `rain`, `sakura`)
 *
 * Pure module — zero DOM dependencies (100% Node-testable).
 */

export const BUILTIN_BACKGROUNDS = [
  {
    id: 'sky-meadow-duet',
    file: '01-sky-meadow-duet.jpg',
    label: '01 · Đôi bạn Đánh đàn Đồng cỏ',
    posX: 50,
    posY: 58,
    effect: 'stars'
  },
  {
    id: 'hidden-forest-jellyfish',
    file: '02-hidden-forest-jellyfish.png',
    label: '02 · Rừng Ẩn & Sứa Phát sáng',
    posX: 50,
    posY: 48,
    effect: 'stars'
  },
  {
    id: 'daylight-prairie-eden',
    file: '03-daylight-prairie-eden.png',
    label: '03 · Thảo nguyên Ánh sáng',
    posX: 58,
    posY: 64,
    effect: 'sunbeams'
  },
  {
    id: 'wind-paths-flight',
    file: '04-wind-paths-flight.jpg',
    label: '04 · Đồi gió Hướng đỉnh Eden',
    posX: 46,
    posY: 60,
    effect: 'orbs'
  },
  {
    id: 'vault-cosmic-mantas',
    file: '05-vault-cosmic-mantas.png',
    label: '05 · Đài Tinh tú & Cá đuối Sao',
    posX: 50,
    posY: 48,
    effect: 'stars'
  },
  {
    id: 'eden-starlight-crest',
    file: '06-eden-starlight-crest.jpg',
    label: '06 · Đỉnh núi Ánh sao Tuyết',
    posX: 50,
    posY: 42,
    effect: 'snow'
  },
  {
    id: 'cloud-sanctuary-harp',
    file: '07-cloud-sanctuary-harp.jpg',
    label: '07 · Thánh đường Đàn Hạc Mây',
    posX: 50,
    posY: 52,
    effect: 'sunbeams'
  },
  {
    id: 'crimson-lake-piano',
    file: '08-crimson-lake-piano.jpg',
    label: '08 · Hoàng hôn Hồ Dương cầm',
    posX: 38,
    posY: 62,
    effect: 'stars'
  },
  {
    id: 'starry-twilight-horizon',
    file: '09-starry-twilight-horizon.jpg',
    label: '09 · Chân trời Ngân hà Đỏ',
    posX: 54,
    posY: 56,
    effect: 'meteor'
  },
  {
    id: 'meteor-shower-meadow',
    file: '10-meteor-shower-meadow.jpg',
    label: '10 · Mưa Sao băng Đêm hè',
    posX: 50,
    posY: 54,
    effect: 'meteor'
  },
  {
    id: 'mirror-horizon-dusk',
    file: '11-mirror-horizon-dusk.jpg',
    label: '11 · Mặt gương Chạng vạng',
    posX: 46,
    posY: 56,
    effect: 'aurora'
  },
  {
    id: 'rooftop-sunset-glow',
    file: '12-rooftop-sunset-glow.jpg',
    label: '12 · Chiều tím trên Mái phố',
    posX: 42,
    posY: 58,
    effect: 'meteor'
  },
  {
    id: 'emerald-sanctuary-woods',
    file: '13-emerald-sanctuary-woods.jpg',
    label: '13 · Thung lũng Cổ thụ Xanh',
    posX: 52,
    posY: 54,
    effect: 'rain'
  },
  {
    id: 'sunlit-shrine-crossing',
    file: '14-sunlit-shrine-crossing.jpg',
    label: '14 · Lối nắng Đền Rừng xanh',
    posX: 56,
    posY: 58,
    effect: 'sakura'
  },
  {
    id: 'golden-horizon-waves',
    file: '15-golden-horizon-waves.jpg',
    label: '15 · Sóng mây Chân trời Vàng',
    posX: 50,
    posY: 54,
    effect: 'aurora'
  }
];

export const BG_SLIDESHOW_INTERVALS = [
  { sec: 15, label: '15s' },
  { sec: 30, label: '30s' },
  { sec: 60, label: '1p' },
  { sec: 120, label: '2p' }
];

/**
 * Look up a built-in background spec by ID (or null if not found).
 * @param {string} id
 */
export function getBuiltinBackgroundById(id) {
  if (!id) return null;
  return BUILTIN_BACKGROUNDS.find((b) => b.id === id) || null;
}

/**
 * Build relative asset path safe for Vite dev, production dist, and GitHub Pages subpaths.
 * @param {{ file: string }} bg
 * @returns {string}
 */
export function getBuiltinBackgroundUrl(bg) {
  if (!bg || !bg.file) return '';
  return `./bg/${bg.file}`;
}

/**
 * Lightweight 192x114 thumbnail path (`~5 KB`) for fast drawer rendering on weak devices.
 * @param {{ file: string }} bg
 * @returns {string}
 */
export function getBuiltinBackgroundThumbUrl(bg) {
  if (!bg || !bg.file) return '';
  const stem = bg.file.replace(/\.[^.]+$/, '');
  return `./bg/thumbs/${stem}.jpg`;
}

/**
 * Pick a random built-in background, avoiding `excludeId` when possible so consecutive rolls always feel fresh.
 * @param {string} [excludeId='']
 * @param {() => number} [rng=Math.random]
 */
export function pickRandomBuiltinBackground(excludeId = '', rng = Math.random) {
  const pool = BUILTIN_BACKGROUNDS.length > 1 && excludeId
    ? BUILTIN_BACKGROUNDS.filter((b) => b.id !== excludeId)
    : BUILTIN_BACKGROUNDS;
  const idx = Math.max(0, Math.min(pool.length - 1, Math.floor(rng() * pool.length)));
  return pool[idx];
}

/**
 * Return the next built-in background in catalog order (wrapping around).
 * @param {string} currentId
 */
export function getNextBuiltinBackground(currentId) {
  const idx = BUILTIN_BACKGROUNDS.findIndex((b) => b.id === currentId);
  const nextIdx = idx >= 0 ? (idx + 1) % BUILTIN_BACKGROUNDS.length : 0;
  return BUILTIN_BACKGROUNDS[nextIdx];
}
