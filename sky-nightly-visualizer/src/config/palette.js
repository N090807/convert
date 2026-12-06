/**
 * Multi-layer nocturnal palette with pre-parsed RGB tuples to eliminate per-frame hex parsing.
 */

export const LAYER_COLORS = [
  '#7dd3fc', // 1. Sky Cyan
  '#c084fc', // 2. Starlight Violet
  '#fde047', // 3. Firefly Gold
  '#fb7185', // 4. Rose Nova
  '#34d399', // 5. Aurora Emerald
  '#fb923c', // 6. Amber Glow
  '#60a5fa', // 7. Deep Cobalt
  '#f472b6', // 8. Nebula Pink
  '#2dd4bf', // 9. Teal Mist
  '#a3e635'  // 10. Comet Lime
];

export const DEFAULT_ACCENT_RGB = [125, 211, 252];

function parseHexToRgb(hex) {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Convert HSL (h in [0, 360), s,l in [0, 100]) to integer [r, g, b].
 */
export function hslToRgbTuple(h, s, l) {
  const sn = s / 100;
  const ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp >= 0 && hp < 1) { r1 = c; g1 = x; }
  else if (hp < 2) { r1 = x; g1 = c; }
  else if (hp < 3) { g1 = c; b1 = x; }
  else if (hp < 4) { g1 = x; b1 = c; }
  else if (hp < 5) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  const m = ln - c / 2;
  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255)
  ];
}

function rgbTupleToHex([r, g, b]) {
  const toHex = (v) => v.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const PRE_PARSED_BASE = LAYER_COLORS.map((hex) => ({
  css: hex,
  rgb: parseHexToRgb(hex)
}));

const dynamicCache = new Map();

/**
 * Get cached { css, rgb } color entry for any layer index (0..N).
 * @param {number} index
 * @returns {{ css: string, rgb: [number, number, number] }}
 */
export function getLayerColorEntry(index) {
  if (index >= 0 && index < PRE_PARSED_BASE.length) {
    return PRE_PARSED_BASE[index];
  }
  if (dynamicCache.has(index)) {
    return dynamicCache.get(index);
  }
  const hue = (index * 137.508) % 360;
  const rgb = hslToRgbTuple(hue, 82, 68);
  const entry = {
    css: rgbTupleToHex(rgb),
    rgb
  };
  dynamicCache.set(index, entry);
  return entry;
}

/**
 * Fast zero-parse rgba string builder for 60fps canvas rendering.
 * @param {[number, number, number]} rgb
 * @param {number} alpha
 * @returns {string}
 */
export function rgba(rgb, alpha) {
  const tuple = rgb || DEFAULT_ACCENT_RGB;
  return `rgba(${tuple[0]}, ${tuple[1]}, ${tuple[2]}, ${alpha})`;
}
