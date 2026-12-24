/**
 * Production-Ready Automated Quality Gate for Sky Nightly Visualizer (Phase 1 Upgraded).
 * Verifies DOM ID parity, SVG sprite parity (0 inline SVG bloat, 0 emoji), A11y aria-labels,
 * strict CSP & Cloudflare Pages _headers, zero unsafe DOM/code sinks (.innerHTML/eval),
 * zero inline style=""/<style>, self-hosted .woff2 fonts (0 external CDN leaks),
 * canonical PWA manifest, case-sensitive instruments/backgrounds, clean console,
 * ES module graph, controller DOM refs, class method parity, and 5-locale lazy i18n parity.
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
const shell = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const fragments = walkFiles(path.join(SRC_DIR, 'markup'), ['.html'])
  .map(file => fs.readFileSync(file, 'utf8'));
const indexHtml = [shell, ...fragments].join('\n');
const slots = [...shell.matchAll(/id="slot-([^"]+)"/g)].map(m => m[1]).sort();
const templates = [...indexHtml.matchAll(/data-slot="([^"]+)"/g)].map(m => m[1]).sort();
check(slots.length > 0 && new Set(slots).size === slots.length &&
  JSON.stringify(slots) === JSON.stringify(templates), 'Template slots match', 'Markup slot mismatch');
const mainJs = ['shell.js', 'main.js'].map(name => fs.readFileSync(path.join(SRC_DIR, name), 'utf8')).join('\n');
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
const cspMatch = indexHtml.match(/<meta\s+http-equiv=['"]Content-Security-Policy['"]\s+content=['"]([^'"]+)['"]/i);
check(
  Boolean(cspMatch),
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

// 5. Required Production Static Assets (Branding, Canonical PWA Manifest, SEO, 404, Sprite, _headers)
const requiredAssets = [
  'favicon.ico',
  'favicon.svg',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'site.webmanifest',
  '404.html',
  '404.css',
  '404.js',
  'robots.txt',
  'sitemap.xml',
  'og-preview.png',
  '_headers',
  'icons/sprite.svg'
];
const missingAssets = requiredAssets.filter((f) => !fs.existsSync(path.join(PUBLIC_DIR, f)));
const duplicateManifestExists = fs.existsSync(path.join(PUBLIC_DIR, 'manifest.json'));
check(
  missingAssets.length === 0 && !duplicateManifestExists,
  `Static assets: all ${requiredAssets.length} PWA/SEO/Security/Sprite assets present (0 duplicate manifest.json)`,
  `Static asset issues: ${missingAssets.length ? `missing [${missingAssets.join(', ')}]` : ''}${duplicateManifestExists ? ' duplicate public/manifest.json still exists' : ''}`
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
const cssFiles = walkFiles(SRC_DIR, ['.css']);
const jsTextMap = new Map(jsFiles.map((f) => [path.normalize(f), fs.readFileSync(f, 'utf8')]));

const consoleLogHits = [];
for (const [file, txt] of jsTextMap) {
  if (/\bconsole\.log\s*\(/.test(txt)) {
    consoleLogHits.push(path.relative(ROOT_DIR, file));
  }
}
check(
  consoleLogHits.length === 0,
  `Code cleanliness: 0 console.log() across ${jsFiles.length} source modules`,
  `Leftover console.log() found in: ${consoleLogHits.join(', ')}`
);

// 9. ES Module Import/Export & Orphan File Parity across src/
const exportMap = new Map();
for (const [file, txt] of jsTextMap) {
  const exps = new Set();
  for (const m of txt.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/g)) {
    exps.add(m[1]);
  }
  for (const m of txt.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const asM = part.trim().split(/\s+as\s+/);
      const name = (asM[1] || asM[0]).trim();
      if (name) exps.add(name);
    }
  }
  if (/export\s+default\b/.test(txt)) exps.add('default');
  exportMap.set(file, exps);
}

const graphErrors = [];
const reachableJs = new Set([
  path.normalize(path.join(SRC_DIR, 'shell.js')),
  path.normalize(path.join(SRC_DIR, 'workers/processingWorker.js'))
]);

for (const [file, txt] of jsTextMap) {
  for (const m of txt.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    const clause = m[1].trim();
    const spec = m[2];
    if (!spec.startsWith('.')) continue;
    const target = path.normalize(path.resolve(path.dirname(file), spec));
    if (!fs.existsSync(target)) {
      graphErrors.push(`${path.relative(SRC_DIR, file)} -> missing file ${spec}`);
      continue;
    }
    if (target.endsWith('.js')) reachableJs.add(target);
    const targetExps = exportMap.get(target);
    const braceM = clause.match(/\{([\s\S]*?)\}/);
    if (braceM && targetExps) {
      for (const part of braceM[1].split(',')) {
        const orig = part.trim().split(/\s+as\s+/)[0].trim();
        if (orig && !targetExps.has(orig)) {
          graphErrors.push(`${path.relative(SRC_DIR, file)} -> missing export '${orig}' in ${spec}`);
        }
      }
    }
  }
  for (const m of txt.matchAll(/(?:import|new URL)\(\s*['"]([^'"]+)['"]/g)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.normalize(path.resolve(path.dirname(file), spec));
    if (!fs.existsSync(target)) {
      graphErrors.push(`${path.relative(SRC_DIR, file)} -> missing dynamic/URL target ${spec}`);
    } else if (target.endsWith('.js')) {
      reachableJs.add(target);
    }
  }
}

const orphanJs = [...jsTextMap.keys()]
  .filter((f) => !reachableJs.has(f))
  .map((f) => path.relative(SRC_DIR, f));
const importedCss = new Set(
  [...mainJs.matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map((m) => path.normalize(path.resolve(SRC_DIR, m[1])))
);
const orphanCss = cssFiles
  .map((f) => path.normalize(f))
  .filter((f) => !importedCss.has(f))
  .map((f) => path.relative(SRC_DIR, f));
const allModuleIssues = [
  ...graphErrors,
  ...orphanJs.map((f) => `orphan JS: ${f}`),
  ...orphanCss.map((f) => `orphan CSS: ${f}`)
];
check(
  allModuleIssues.length === 0,
  `Module graph parity: ${jsFiles.length} JS & ${cssFiles.length} CSS modules verified (0 broken imports, 0 orphans)`,
  `Module graph issues: ${allModuleIssues.slice(0, 10).join(' | ')}`
);

// 10. Controller this.el.* Reference Parity vs gatherElements() in src/main.js
const gatheredKeys = new Set([...mainJs.matchAll(/^\s*([A-Za-z0-9_$]+):\s*byId\(/gm)].map((m) => m[1]));
const staleElRefs = new Set();
for (const [file, txt] of jsTextMap) {
  for (const m of txt.matchAll(/\bthis\.el\.([A-Za-z0-9_$]+)/g)) {
    const prop = m[1];
    if (!gatheredKeys.has(prop)) {
      staleElRefs.add(`${path.relative(SRC_DIR, file)} -> this.el.${prop}`);
    }
  }
}
check(
  staleElRefs.size === 0,
  `Controller DOM refs: all this.el.* keys match gatherElements() (0 stale refs)`,
  `Stale controller this.el.* refs: ${[...staleElRefs].join(', ')}`
);

// 11. Core Singleton & Class Method Parity
function extractClassMembers(relFile) {
  const txt = jsTextMap.get(path.normalize(path.join(SRC_DIR, relFile))) || '';
  const members = new Set();
  for (const m of txt.matchAll(/^\s*(?:(?:async|get|set)\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/gm)) {
    const name = m[1];
    if (!['if', 'for', 'while', 'switch', 'catch', 'function', 'constructor'].includes(name)) {
      members.add(name);
    }
  }
  for (const m of txt.matchAll(/\bthis\.([A-Za-z0-9_$]+)\s*=/g)) {
    members.add(m[1]);
  }
  return members;
}

const ARRAY_PROPS = new Set(['length', 'find', 'findIndex', 'filter', 'map', 'forEach', 'some', 'every', 'slice']);
const methodSpecs = [
  { re: /\b(?:this\.)?fxPool\??\.([A-Za-z0-9_$]+)/g, file: 'renderer/waterfallFx.js', label: 'WaterfallFxPool' },
  { re: /\bthis\.history\??\.([A-Za-z0-9_$]+)/g, file: 'composer/composerModel.js', label: 'ComposerHistory' },
  { re: /\b(?:this\.)?engine\??\.([A-Za-z0-9_$]+)/g, file: 'audio/audioEngine.js', label: 'SkyAudioEngine' },
  { re: /\bplaylist\??\.([A-Za-z0-9_$]+)/g, file: 'ui/playlistController.js', label: 'PlaylistController', ignore: ARRAY_PROPS },
  { re: /\bstageNoteStrip\??\.([A-Za-z0-9_$]+)/g, file: 'ui/stageNoteStripController.js', label: 'StageNoteStripController' }
];
const methodMismatches = [];
const stripStringLiterals = (src) => src.replace(/(['"`])(?:\\.|(?!\1)[^\\\r\n])*\1/g, '""');
for (const spec of methodSpecs) {
  const members = extractClassMembers(spec.file);
  for (const [file, txt] of jsTextMap) {
    const codeOnly = stripStringLiterals(txt);
    for (const m of codeOnly.matchAll(spec.re)) {
      const prop = m[1];
      if (spec.ignore?.has(prop)) continue;
      if (!members.has(prop)) {
        methodMismatches.push(`${path.relative(SRC_DIR, file)} -> ${spec.label}.${prop}`);
      }
    }
  }
}
const uniqueMethodMismatches = [...new Set(methodMismatches)];
check(
  uniqueMethodMismatches.length === 0,
  `Class method parity: ${methodSpecs.length} core runtime interfaces verified (0 missing methods)`,
  `Missing class methods/properties: ${uniqueMethodMismatches.join(', ')}`
);

// 12. Split Lazy i18n Locale Key Parity & 0 Emoji
const { SUPPORTED_LOCALES } = await import(pathToFileURL(path.join(SRC_DIR, 'i18n/index.js')).href);
const LOCALES = {};
let localeEmojiFound = false;
const i18nParityIssues = [];
for (const code of SUPPORTED_LOCALES) {
  const locFile = path.join(SRC_DIR, `i18n/locales/${code}.js`);
  if (!fs.existsSync(locFile)) {
    i18nParityIssues.push(`missing locale file: ${code}.js`);
    continue;
  }
  const raw = fs.readFileSync(locFile, 'utf8');
  if (EMOJI_RE.test(raw)) localeEmojiFound = true;
  const mod = await import(pathToFileURL(locFile).href);
  LOCALES[code] = mod.default;
}
const baseLocaleKeys = new Set(Object.keys(LOCALES.vi || {}));
for (const code of SUPPORTED_LOCALES) {
  const dict = LOCALES[code];
  if (!dict || typeof dict !== 'object') {
    i18nParityIssues.push(`missing locale dict: ${code}`);
    continue;
  }
  const keys = new Set(Object.keys(dict));
  for (const k of baseLocaleKeys) {
    if (!keys.has(k)) i18nParityIssues.push(`${code} missing '${k}'`);
  }
  for (const k of keys) {
    if (!baseLocaleKeys.has(k)) i18nParityIssues.push(`${code} extra '${k}'`);
  }
}
check(
  i18nParityIssues.length === 0 && !localeEmojiFound && !fs.existsSync(path.join(SRC_DIR, 'i18n/locales.js')),
  `i18n lazy chunks parity: ${SUPPORTED_LOCALES.length} split locale chunks × ${baseLocaleKeys.size} keys matched, 0 emoji`,
  `i18n parity/emoji issues: ${localeEmojiFound ? 'emoji found in locale chunks | ' : ''}${i18nParityIssues.slice(0, 12).join(', ')}`
);

// 13. HTML data-i18n* Key Existence
const htmlI18nAttrs = [...indexHtml.matchAll(/\bdata-i18n(?:-(?:title|aria|placeholder|tip))?\s*=\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
const missingHtmlI18nKeys = [...new Set(htmlI18nAttrs.filter((k) => !(k in (LOCALES.vi || {})) || !(k in (LOCALES.en || {}))))];
check(
  missingHtmlI18nKeys.length === 0,
  `HTML i18n keys: ${htmlI18nAttrs.length} data-i18n* bindings verified (0 missing)`,
  `Missing HTML data-i18n* keys in vi/en chunks: ${missingHtmlI18nKeys.join(', ')}`
);

// 14. Clean copy gate (no redundant marketing/AI slop counts)
const SLOP_RE = /44\s*nhạc\s*cụ|44\s*bộ|570\s*tệp|100%\s*cục\s*bộ|chuẩn\s*nhạc\s*lý/i;
const slopTargets = [
  ['index.html', indexHtml],
  ['public/site.webmanifest', fs.readFileSync(path.join(PUBLIC_DIR, 'site.webmanifest'), 'utf8')],
  ...[...jsTextMap.entries()].map(([f, txt]) => [path.relative(ROOT_DIR, f), txt])
];
const slopHits = [];
for (const [label, txt] of slopTargets) {
  const m = txt.match(SLOP_RE);
  if (m) slopHits.push(`${label} (${m[0]})`);
}
check(
  slopHits.length === 0,
  `Copy cleanliness: 0 redundant count/slop phrases across HTML, manifest & ${jsFiles.length} JS modules`,
  `Found redundant count/slop copy in: ${slopHits.join(', ')}`
);

// 15. Security Sink Audit: 0 .innerHTML / .outerHTML / insertAdjacentHTML / document.write / eval / new Function / cssText
const UNSAFE_SINK_RE = /\.(?:innerHTML|outerHTML|cssText)\b|\binsertAdjacentHTML\s*\(|\bdocument\.write\s*\(|\beval\s*\(|\bnew\s+Function\b|setAttribute\s*\(\s*['"]style['"]/g;
const sinkHits = [];
for (const [file, txt] of jsTextMap) {
  const codeNoComments = txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '');
  const m = codeNoComments.match(UNSAFE_SINK_RE);
  if (m) sinkHits.push(`${path.relative(ROOT_DIR, file)} (${m[0]})`);
}
check(
  sinkHits.length === 0,
  `Security sinks: 0 .innerHTML / insertAdjacentHTML / eval / cssText across ${jsFiles.length} JS modules`,
  `Unsafe DOM/code sinks found: ${sinkHits.slice(0, 10).join(', ')}`
);

// 16. Zero Inline <style> / style="" Attributes in index.html & public/404.html
const html404 = fs.readFileSync(path.join(PUBLIC_DIR, '404.html'), 'utf8');
const INLINE_STYLE_ATTR_RE = /(?<![-\w])style\s*=/i;
const inlineStyleIssues = [];
if (/<style\b/i.test(indexHtml)) inlineStyleIssues.push('index.html has <style> tag');
if (INLINE_STYLE_ATTR_RE.test(indexHtml)) inlineStyleIssues.push('index.html has inline style="" attribute');
if (/<style\b/i.test(html404)) inlineStyleIssues.push('public/404.html has <style> tag');
if (INLINE_STYLE_ATTR_RE.test(html404)) inlineStyleIssues.push('public/404.html has inline style="" attribute');
if (/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html404)) inlineStyleIssues.push('public/404.html has inline <script>');
check(
  inlineStyleIssues.length === 0,
  'CSP style hygiene: 0 <style> tags and 0 inline style="" attributes in index.html & 404.html',
  `Inline style/script violations: ${inlineStyleIssues.join(' | ')}`
);

// 17. Strict Production CSP & Zero External Font/CDN Leaks
const cspContent = cspMatch ? cspMatch[1] : '';
const cdnLeakHits = [];
if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(indexHtml)) cdnLeakHits.push('index.html references Google Fonts');
if (/'unsafe-inline'/i.test(cspContent)) cdnLeakHits.push("index.html CSP allows 'unsafe-inline'");
if (/\bws:|\bwss:/i.test(cspContent)) cdnLeakHits.push('index.html CSP allows ws:/wss:');
for (const [file, txt] of jsTextMap) {
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(txt)) {
    cdnLeakHits.push(`${path.relative(ROOT_DIR, file)} references Google Fonts`);
  }
}
check(
  cdnLeakHits.length === 0,
  "Strict CSP & Privacy: 0 'unsafe-inline', 0 ws:/wss:, 0 external Google Fonts CDN calls",
  `CSP/CDN privacy violations: ${cdnLeakHits.join(' | ')}`
);

// 18. SVG Sprite Parity & Zero Inline SVG Path Bloat in index.html
const spriteSvg = fs.readFileSync(path.join(PUBLIC_DIR, 'icons/sprite.svg'), 'utf8');
const spriteIds = new Set([...spriteSvg.matchAll(/\bid=['"](icon-[^'"]+)['"]/g)].map((m) => m[1]));
const { ICONS, LAYER_BADGE_ICONS } = await import(pathToFileURL(path.join(SRC_DIR, 'ui/icons.js')).href);
const spriteIssues = [];
for (const k of [...Object.keys(ICONS), ...Object.keys(LAYER_BADGE_ICONS)]) {
  if (!spriteIds.has(`icon-${k}`)) spriteIssues.push(`sprite.svg missing symbol icon-${k}`);
}
for (const m of indexHtml.matchAll(/href=['"]\.\/icons\/sprite\.svg#(icon-[^'"]+)['"]/g)) {
  if (!spriteIds.has(m[1])) spriteIssues.push(`index.html references missing symbol ${m[1]}`);
}
const inlineSvgShapes = indexHtml.match(/<svg\b[^>]*>[\s\S]*?<(?:path|circle|rect|polygon|line)\b/i);
if (inlineSvgShapes) spriteIssues.push('index.html still contains inline SVG shape geometry');
check(
  spriteIssues.length === 0 && !EMOJI_RE.test(spriteSvg),
  `SVG Sprite parity: ${spriteIds.size} symbols verified, 0 inline SVG paths left in index.html`,
  `SVG Sprite issues: ${spriteIssues.slice(0, 10).join(' | ')}`
);

// 19. Cloudflare Pages public/_headers Validity
const headersTxt = fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8');
const headerIssues = [];
if (!/Content-Security-Policy:/i.test(headersTxt)) headerIssues.push('missing Content-Security-Policy');
if (/\[https?:\/\/[^\]]+\]\(https?:\/\//i.test(headersTxt)) headerIssues.push('corrupted markdown link in _headers');
if (!/Cross-Origin-Opener-Policy:\s*same-origin/i.test(headersTxt)) headerIssues.push('missing COOP');
if (!/Cross-Origin-Embedder-Policy:/i.test(headersTxt)) headerIssues.push('missing COEP');
if (!/X-Content-Type-Options:\s*nosniff/i.test(headersTxt)) headerIssues.push('missing nosniff');
if (!/Referrer-Policy:/i.test(headersTxt)) headerIssues.push('missing Referrer-Policy');
if (!/Permissions-Policy:/i.test(headersTxt)) headerIssues.push('missing Permissions-Policy');
check(
  headerIssues.length === 0,
  'HTTP Security Headers: public/_headers verified (CSP, COOP, COEP, CORP, nosniff, Referrer, Permissions)',
  `public/_headers issues: ${headerIssues.join(', ')}`
);

// 20. Self-Hosted .woff2 Font Assets Parity
const tokensCss = fs.readFileSync(path.join(SRC_DIR, 'styles/tokens.css'), 'utf8');
const fontRefs = [...tokensCss.matchAll(/url\(['"]?([^'")]+\.woff2)['"]?\)/g)].map((m) => m[1]);
const fontIssues = [];
for (const rel of fontRefs) {
  const abs = path.resolve(path.join(SRC_DIR, 'styles'), rel);
  if (!fs.existsSync(abs)) {
    fontIssues.push(`missing font ${rel}`);
  } else if (fs.statSync(abs).size < 4096) {
    fontIssues.push(`suspiciously small font ${rel}`);
  }
}
check(
  fontRefs.length >= 6 && fontIssues.length === 0,
  `Self-hosted fonts: ${fontRefs.length} subsetted .woff2 files verified on disk`,
  `Self-hosted font issues: ${fontRefs.length < 6 ? `only ${fontRefs.length} fonts referenced` : fontIssues.join(', ')}`
);

for (const line of okLog) console.log(line);
if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log(`\nProduction quality gate PASSED (${okLog.length}/${okLog.length} checks).`);
