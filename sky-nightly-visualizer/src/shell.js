/** Keep the welcome screen useful while the player and studios stay off the network. */
import './styles/tokens.css';
import './styles/base.css';
import './styles/sidebar.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/controls.css';
import './styles/transitions.css';
import './styles/mobile-orientation.css';
import { initI18n } from './i18n/index.js';
import { loadSettings, loadSongLibrary } from './state/persistence.js';
import { StarfieldRenderer } from './renderer/starfieldRenderer.js';
import { SKY_THEMES } from './config/skyConstants.js';
import { initToast, showToast } from './ui/toast.js';

// Only the two bundled HTML assets are parsed here, never song data.
async function mountMarkup(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to load ${url.pathname} (${response.status})`);
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const templates = doc.querySelectorAll('template[data-slot]');
  if (!templates.length) throw new Error('Missing interface templates');
  for (const template of templates) {
    document.getElementById('slot-' + template.dataset.slot)?.replaceWith(template.content);
  }
}

const saved = loadSettings();
const starfield = new StarfieldRenderer(document.getElementById('sky-bg'));
const theme = SKY_THEMES[saved.themeId] || SKY_THEMES.night;
for (const [name, value] of Object.entries({ top: theme.bgTop, mid: theme.bgMid, deep: theme.bgDeep })) {
  document.documentElement.style.setProperty('--bg-' + name, value);
}
document.body.classList.toggle('sidebar-collapsed', Boolean(saved.sidebarCollapsed));
starfield.setTheme(theme.id);
starfield.setEffect(saved.bgEffect);
initToast(document.getElementById('toast'));
const locale = mountMarkup(new URL('./markup/home.html', import.meta.url))
  .then(() => initI18n(saved.language))
  .catch(error => showToast(error.message, { type: 'error' }));
const library = loadSongLibrary();
Promise.all([library, locale]).then(([items]) => {
  for (const id of ['emptyPlaylistCount', 'sidebarPlaylistCount']) {
    const counter = document.getElementById(id);
    if (counter) counter.textContent = String(items.length);
  }
});

let frame;
let last = 0;
function animate(now) {
  if (now - last >= 1000 / 30) {
    starfield.render(now);
    last = now;
  }
  frame = requestAnimationFrame(animate);
}
frame = requestAnimationFrame(animate);

const listeners = new AbortController();
const options = { capture: true, signal: listeners.signal };
let loading;
async function enter(perform) {
  document.body.setAttribute('aria-busy', 'true');
  try {
    loading ??= Promise.all([
      import('./main.js'), locale, mountMarkup(new URL('./markup/player.html', import.meta.url))
    ]).then(async ([player]) => {
      const actions = await player.bootstrap(starfield, library);
      listeners.abort();
      cancelAnimationFrame(frame);
      return actions;
    });
    const actions = await loading;
    await perform(actions);
  } catch (error) {
    loading = null;
    showToast(error.message, { type: 'error', duration: 5000 });
  } finally {
    document.body.removeAttribute('aria-busy');
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  enter(() => button.click());
}, options);
document.addEventListener('change', event => {
  if (event.target.id !== 'jsonInput') return;
  const files = Array.from(event.target.files);
  event.target.value = '';
  enter(actions => actions.handleMultipleFiles(files));
}, options);
window.addEventListener('dragover', event => event.preventDefault(), options);
window.addEventListener('drop', event => {
  event.preventDefault();
  const files = Array.from(event.dataTransfer.files);
  if (files.length) enter(actions => actions.handleMultipleFiles(files));
}, options);
window.addEventListener('keydown', event => {
  if (event.repeat || ['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
  if (event.target.closest?.('button') && ['Enter', ' '].includes(event.key)) return;
  if (event.ctrlKey || event.metaKey) {
    if (event.code !== 'KeyB') return;
  }
  event.preventDefault();
  const replay = new KeyboardEvent('keydown', event);
  enter(() => event.target.dispatchEvent(replay));
}, options);
