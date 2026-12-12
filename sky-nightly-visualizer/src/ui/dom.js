/**
 * Safe, zero-innerHTML DOM factory & SVG sprite helpers.
 * All dynamic DOM construction uses createElement / createElementNS / textContent / replaceChildren.
 */

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const SPRITE_URL = './icons/sprite.svg';

/**
 * Safely clear all child nodes of an element without touching .innerHTML.
 * @param {Element | null | undefined} el
 */
export function clearChildren(el) {
  if (!el) return;
  if (typeof el.replaceChildren === 'function') {
    el.replaceChildren();
  } else {
    el.textContent = '';
  }
}

/**
 * Create an inline <svg><use href="./icons/sprite.svg#icon-..." /></svg> element.
 * Falls back cleanly to a lightweight descriptor in headless Node unit tests.
 *
 * @param {string} name
 * @param {number} [size=15]
 * @param {string} [extraClass='']
 * @param {{ viewBox?: string, strokeWidth?: number | string, rawClass?: string } | null} [opts=null]
 * @returns {SVGSVGElement | { tagName: string, iconName: string, size: number }}
 */
export function svgUse(name, size = 15, extraClass = '', opts = null) {
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return { tagName: 'svg', iconName: String(name || ''), size };
  }
  const svg = document.createElementNS(SVG_NS, 'svg');
  const cls = opts?.rawClass !== undefined
    ? opts.rawClass
    : (extraClass ? `ui-icon ${extraClass}` : 'ui-icon');
  if (cls) svg.setAttribute('class', cls);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', opts?.viewBox || '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(opts?.strokeWidth ?? 1.65));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `${SPRITE_URL}#icon-${name}`);
  svg.appendChild(use);
  return svg;
}

/**
 * Replace an element's children with a single sprite SVG icon.
 * @param {Element | null | undefined} targetEl
 * @param {string} name
 * @param {number} [size=15]
 * @param {string} [extraClass='']
 * @param {{ viewBox?: string, strokeWidth?: number | string, rawClass?: string } | null} [opts=null]
 */
export function setIcon(targetEl, name, size = 15, extraClass = '', opts = null) {
  if (!targetEl) return;
  if (typeof document !== 'undefined' && typeof targetEl.replaceChildren === 'function') {
    targetEl.replaceChildren(svgUse(name, size, extraClass, opts));
  } else {
    targetEl.textContent = '';
  }
}

/**
 * Safe DOM element factory (zero innerHTML, strict textContent / attribute assignment).
 * @param {string} tag
 * @param {Record<string, any> | null} [props]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function h(tag, props = null, ...children) {
  const el = document.createElement(tag);
  if (props && typeof props === 'object') {
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null) continue;
      if (key === 'className') el.className = String(val);
      else if (key === 'textContent') el.textContent = String(val);
      else if (key === 'id') el.id = String(val);
      else if (key === 'title') el.title = String(val);
      else if (key === 'type') el.type = String(val);
      else if (key === 'value') el.value = String(val);
      else if (key === 'disabled') el.disabled = Boolean(val);
      else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== undefined && dv !== null) el.dataset[dk] = String(dv);
        }
      } else if (key === 'attrs' && typeof val === 'object') {
        for (const [ak, av] of Object.entries(val)) {
          if (av !== undefined && av !== null) el.setAttribute(ak, String(av));
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else {
        el.setAttribute(key, String(val));
      }
    }
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      el.appendChild(document.createTextNode(String(child)));
    } else {
      el.appendChild(child);
    }
  }
  return el;
}
