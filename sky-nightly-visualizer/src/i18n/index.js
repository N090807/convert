/**
 * Lightweight on-demand i18n runtime with browser language auto-detection.
 * Dynamically imports ONLY the active locale chunk (~6 KB gzip) at runtime.
 * Pure leaf module (does not import store or UI controllers to avoid circular chunks).
 */

export const SUPPORTED_LOCALES = ['vi', 'en', 'ja', 'ko', 'zh'];

export const LOCALE_NATIVE_NAMES = {
  vi: 'Tiếng Việt',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  zh: '中文'
};

const LOCALE_LOADERS = {
  vi: () => import('./locales/vi.js'),
  en: () => import('./locales/en.js'),
  ja: () => import('./locales/ja.js'),
  ko: () => import('./locales/ko.js'),
  zh: () => import('./locales/zh.js')
};

const loadedDicts = Object.create(null);

let currentSetting = 'auto';
let activeLocale = 'en';

function normalizePrimaryTag(tag) {
  if (typeof tag !== 'string' || !tag.trim()) return '';
  return tag.trim().toLowerCase().split(/[-_]/)[0];
}

/**
 * Resolve the best supported locale from browser language preferences.
 * Falls back to 'en' when no supported language matches.
 *
 * @param {readonly string[] | null | undefined} navLanguages
 * @param {string | null | undefined} navLanguage
 * @returns {'vi' | 'en' | 'ja' | 'ko' | 'zh'}
 */
export function resolveBrowserLanguage(navLanguages, navLanguage) {
  const candidates = [];
  if (Array.isArray(navLanguages)) {
    for (const item of navLanguages) {
      if (item) candidates.push(item);
    }
  }
  if (navLanguage) candidates.push(navLanguage);

  for (const tag of candidates) {
    const primary = normalizePrimaryTag(tag);
    if (SUPPORTED_LOCALES.includes(primary)) {
      return primary;
    }
  }
  return 'en';
}

/**
 * Resolve effective locale given a saved setting ('auto' or explicit locale code).
 *
 * @param {string | null | undefined} langSetting
 * @param {readonly string[] | null | undefined} [navLanguages]
 * @param {string | null | undefined} [navLanguage]
 * @returns {'vi' | 'en' | 'ja' | 'ko' | 'zh'}
 */
export function resolveEffectiveLocale(
  langSetting,
  navLanguages = typeof navigator !== 'undefined' ? navigator.languages : undefined,
  navLanguage = typeof navigator !== 'undefined' ? navigator.language : undefined
) {
  if (typeof langSetting === 'string') {
    const trimmed = langSetting.trim().toLowerCase();
    if (SUPPORTED_LOCALES.includes(trimmed)) {
      return trimmed;
    }
  }
  return resolveBrowserLanguage(navLanguages, navLanguage);
}

/**
 * Normalize a persisted language setting ('auto' or a supported code).
 * @param {unknown} value
 * @returns {'auto' | 'vi' | 'en' | 'ja' | 'ko' | 'zh'}
 */
export function normalizeLanguageSetting(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (SUPPORTED_LOCALES.includes(trimmed)) return trimmed;
  }
  return 'auto';
}

export function getLocale() {
  return activeLocale;
}

export function getLanguageSetting() {
  return currentSetting;
}

/**
 * Lazily load and cache a single locale dictionary chunk.
 * @param {string} code
 * @returns {Promise<Record<string, string>>}
 */
export async function loadLocale(code) {
  const safeCode = SUPPORTED_LOCALES.includes(code) ? code : 'en';
  if (loadedDicts[safeCode]) return loadedDicts[safeCode];
  const loader = LOCALE_LOADERS[safeCode] || LOCALE_LOADERS.en;
  const mod = await loader();
  const dict = mod?.default || {};
  loadedDicts[safeCode] = dict;
  return dict;
}

/**
 * Translate a key with optional {param} interpolation.
 * @param {string} key
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function t(key, params) {
  const activeDict = loadedDicts[activeLocale];
  let template = activeDict?.[key] ?? loadedDicts.en?.[key] ?? loadedDicts.vi?.[key] ?? key;
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

/**
 * Apply translations declaratively to DOM elements tagged with data-i18n* attributes.
 * Never overwrites child elements when placed on leaf text nodes.
 * @param {ParentNode} [root]
 */
export function applyI18nToDom(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;

  if (typeof document !== 'undefined' && root === document) {
    document.documentElement.lang = activeLocale;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', t('meta.description'));
  }

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });
  root.querySelectorAll('[data-i18n-tip]').forEach((el) => {
    const key = el.getAttribute('data-i18n-tip');
    if (key) el.setAttribute('data-tip', t(key));
  });
}

/**
 * Initialize i18n from saved setting (loads ONLY the active locale chunk).
 * @param {string} [langSetting='auto']
 * @returns {Promise<{ setting: string, locale: string }>}
 */
export async function initI18n(langSetting = 'auto') {
  currentSetting = normalizeLanguageSetting(langSetting);
  activeLocale = resolveEffectiveLocale(currentSetting);
  await loadLocale(activeLocale);
  applyI18nToDom();
  return { setting: currentSetting, locale: activeLocale };
}

/**
 * Switch language setting at runtime (lazily loads target chunk if needed) and re-apply DOM translations.
 * @param {string} langSetting
 * @returns {Promise<{ setting: string, locale: string }>}
 */
export async function setLanguage(langSetting) {
  currentSetting = normalizeLanguageSetting(langSetting);
  activeLocale = resolveEffectiveLocale(currentSetting);
  await loadLocale(activeLocale);
  applyI18nToDom();
  return { setting: currentSetting, locale: activeLocale };
}
