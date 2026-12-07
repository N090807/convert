/**
 * Lightweight i18n runtime with browser language auto-detection.
 * Pure leaf module (does not import store or UI controllers to avoid circular chunks).
 */

import { LOCALES, LOCALE_NATIVE_NAMES, SUPPORTED_LOCALES } from './locales.js';

export { LOCALES, LOCALE_NATIVE_NAMES, SUPPORTED_LOCALES };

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
 * Translate a key with optional {param} interpolation.
 * @param {string} key
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function t(key, params) {
  const dict = LOCALES[activeLocale] || LOCALES.en;
  let template = dict[key] ?? LOCALES.en[key] ?? LOCALES.vi[key] ?? key;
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
 * Initialize i18n from saved setting (defaulting to 'auto' -> browser language).
 * @param {string} [langSetting='auto']
 * @returns {{ setting: string, locale: string }}
 */
export function initI18n(langSetting = 'auto') {
  currentSetting = normalizeLanguageSetting(langSetting);
  activeLocale = resolveEffectiveLocale(currentSetting);
  applyI18nToDom();
  return { setting: currentSetting, locale: activeLocale };
}

/**
 * Switch language setting at runtime and re-apply DOM translations.
 * @param {string} langSetting
 * @returns {{ setting: string, locale: string }}
 */
export function setLanguage(langSetting) {
  currentSetting = normalizeLanguageSetting(langSetting);
  activeLocale = resolveEffectiveLocale(currentSetting);
  applyI18nToDom();
  return { setting: currentSetting, locale: activeLocale };
}
