/**
 * Production-Ready Automated Quality Gate for Sky Nightly Visualizer.
 * Verifies DOM ID parity, SVG-only UI (0 emoji), A11y aria-labels, CSP/link security,
 * static PWA/SEO assets, case-sensitive instrument files (Linux/GitHub Pages), and clean console.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SRC_DIR = path.join(ROOT_DIR, 'src');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const failures = [];
const okLog = [];

function check(cond, passMsg, failMsg) {
  if (cond) okLog.push(`[PASS] ${passMsg}`);
  else failures.push(`[FAIL] ${failMsg}`);
}

function walkFiles(dir, exts, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, acc);
    else if (exts.some((e) => entry.name.endsWith(e))) acc.push(full);
  }
  return acc;
}

// 1. DOM ID Parity (src/main.js byId(...) vs index.html id="...")
const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const mainJs = fs.readFileSync(path.join(SRC_DIR, 'main.js'), 'utf8');
const byIdList = [...mainJs.matchAll(/byId\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
const htmlIdSet = new Set([...indexHtml.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
const missingIds = byIdList.filter((id) => !htmlIdSet.has(id));
check(
  missingIds.length === 0,
  `DOM ID parity: ${byIdList.length}/${byIdList.length} IDs matched (0 missing)`,
  `Missing DOM IDs in index.html: ${missingIds.join(', ')}`
);

// 2. Zero Emoji in UI markup & icon registry
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const iconsJs = fs.readFileSync(path.join(SRC_DIR, 'ui/icons.js'), 'utf8');
check(!EMOJI_RE.test(indexHtml), '0 emoji in index.html', 'Found emoji character in index.html');
check(!EMOJI_RE.test(iconsJs), '0 emoji in src/ui/icons.js', 'Found emoji character in src/ui/icons.js');

// 3. A11y: every icon-only <button> in index.html must have aria-label / aria-labelledby
const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
const missingAriaBtns = [];
let bm;
while ((bm = btnRe.exec(indexHtml)) !== null) {
  const attrs = bm[1];
  const inner = bm[2];
  const textOnly = inner.replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/<[^>]+>/g, '').trim();
  const hasAria = /\baria-label\s*=|\baria-labelledby\s*=/.test(attrs);
  if (!textOnly && !hasAria) {
    const idm = attrs.match(/\bid=['"]([^'"]+)['"]/);
    missingAriaBtns.push(idm ? idm[1] : attrs.trim().slice(0, 60));
  }
}
check(
  missingAriaBtns.length === 0,
  'A11y: 0 icon-only <button> elements missing aria-label in index.html',
  `Icon-only buttons missing aria-label: ${missingAriaBtns.join(', ')}`
);

// 4. Security: CSP meta tag & rel="noopener noreferrer" on all target="_blank" links
check(
  /http-equiv=['"]Content-Security-Policy['"]/i.test(indexHtml),
  'Security: Content-Security-Policy meta tag present',
  'Missing Content-Security-Policy meta tag in index.html'
);
const blankLinks = [...indexHtml.matchAll(/<a\b[^>]*target=['"]_blank['"][^>]*>/gi)].map((m) => m[0]);
const unsafeLinks = blankLinks.filter((tag) => !/rel=['"][^'"]*noopener[^'"]*noreferrer[^'"]*['"]/i.test(tag));
check(
  unsafeLinks.length === 0,
  `Security: ${blankLinks.length}/${blankLinks.length} external links carry rel="noopener noreferrer"`,
  `Unsafe target="_blank" links missing rel="noopener noreferrer": ${unsafeLinks.join(' | ')}`
);

// 5. Required Production Static Assets (Branding, PWA, SEO, 404)
const requiredAssets = [
  'favicon.ico',
  'favicon.svg',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'site.webmanifest',
  'manifest.json',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'og-preview.png'
];
const missingAssets = requiredAssets.filter((f) => !fs.existsSync(path.join(PUBLIC_DIR, f)));
check(
  missingAssets.length === 0,
  `Static assets: all ${requiredAssets.length} PWA/SEO/Branding files present`,
  `Missing required public assets: ${missingAssets.join(', ')}`
);

// 6. Strict Case-Sensitive Instrument Audio Parity (for Linux/GitHub Pages)
const instMod = await import(pathToFileURL(path.join(SRC_DIR, 'config/instruments.js')).href);
const instRoot = path.join(PUBLIC_DIR, 'instruments');
const diskFolders = new Set(fs.readdirSync(instRoot));
const missingInstFiles = [];
let checkedAudioFiles = 0;
const checkedFolderFileSet = new Map();

for (const inst of instMod.BUILTIN_INSTRUMENTS) {
  if (!diskFolders.has(inst.folder)) {
    missingInstFiles.push(`folder:${inst.folder}`);
    continue;
  }
  if (!checkedFolderFileSet.has(inst.folder)) {
    checkedFolderFileSet.set(inst.folder, new Set(fs.readdirSync(path.join(instRoot, inst.folder))));
  }
  const filesOnDisk = checkedFolderFileSet.get(inst.folder);
  for (const fileName of inst.files || []) {
    checkedAudioFiles++;
    if (!filesOnDisk.has(fileName)) {
      missingInstFiles.push(`${inst.folder}/${fileName}`);
    }
  }
}
check(
  missingInstFiles.length === 0,
  `Instruments parity (case-sensitive): ${checkedFolderFileSet.size} folders, ${checkedAudioFiles} references verified`,
  `Case-sensitive instrument mismatches: ${missingInstFiles.slice(0, 10).join(', ')}`
);

// 7. Built-in backgrounds parity (case-sensitive check for Linux/GitHub Pages)
const { BUILTIN_BACKGROUNDS } = await import('../src/config/backgrounds.js');
const bgRoot = path.join(PUBLIC_DIR, 'bg');
const bgOnDisk = fs.existsSync(bgRoot) ? new Set(fs.readdirSync(bgRoot)) : new Set();
const missingBgFiles = BUILTIN_BACKGROUNDS.map((b) => b.file).filter((f) => !bgOnDisk.has(f));
check(
  BUILTIN_BACKGROUNDS.length === 15 && missingBgFiles.length === 0,
  `Built-in backgrounds parity (case-sensitive): ${BUILTIN_BACKGROUNDS.length} artworks verified in public/bg/`,
  `Missing or mismatched background files: ${missingBgFiles.join(', ')}`
);

// 8. No leftover console.log() calls in src/
const jsFiles = walkFiles(SRC_DIR, ['.js']);
const consoleLogHits = [];
for (const file of jsFiles) {
  const txt = fs.readFileSync(file, 'utf8');
  if (/\bconsole\.log\s*\(/.test(txt)) {
    consoleLogHits.push(path.relative(ROOT_DIR, file));
  }
}
check(
  consoleLogHits.length === 0,
  `Code cleanliness: 0 console.log() across ${jsFiles.length} source modules`,
  `Leftover console.log() found in: ${consoleLogHits.join(', ')}`
);

for (const line of okLog) console.log(line);
if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log(`\nProduction quality gate PASSED (${okLog.length}/${okLog.length} checks).`);
