// The way back (0.56.2, ENTE 28.12.: on the iPhone caught in a circle between an entry and Heute).
// Every history entry knows which address it was opened from (history.state.from, set in shell.js). The button says
// where it leads; without a history (after a restart, a link from outside) it leads to the main window of the tool the
// page belongs to. A long press leads there always.
import { h } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { nodeByPath } from '../services/search.js';
import { inbox } from '../services/notes.js';
import { titleOf } from '../services/nodes.js';
import { moduleById, moduleOfType } from './modules.js';
import { getLang } from '../i18n/i18n.js';

// the tool a file belongs to ('shell' when none does)
export function toolOfPath(path) {
  if (path.startsWith('projects/')) return 'projects';
  if (path.startsWith('notes/')) return inbox().some((d) => d.path === path) ? 'inbox' : 'projects';   // 0.58.0
  if (path.startsWith('archive/')) return 'archive';
  return moduleOfType(nodeByPath(path)?.type);
}
const pathIn = (hash) => { try { return hash.split('/').slice(2).map(decodeURIComponent).join('/'); } catch { return ''; } };
export function homeOf(path) {
  const tool = toolOfPath(path);
  return tool && tool !== 'shell' && moduleById(tool) ? `#/m/${tool}` : '#/home';
}
// what an address is called on the button
function nameOf(hash) {
  const [, kind, id] = hash.split('/');
  if (kind === 'n') { const d = nodeByPath(pathIn(hash)); return d ? titleOf(d, getLang(), d.slug) : ''; }
  if (kind === 'm' && id === 'library') return t('module.projects.name');
  if (kind === 'm' && moduleById(id)) return t(`module.${id}.name`);
  if (kind === 'settings') return t('nav.settings');
  return !kind || kind === 'home' ? t('nav.home') : '';
}
export const cameFrom = () => { const f = history.state?.from; return typeof f === 'string' && f && f !== location.hash && history.length > 1 ? f : ''; };

// Back: where you came from, else the main window of the tool
export function goBack(path, go) { if (cameFrom()) history.back(); else go(homeOf(path)); }

// A view that keeps something open under one address (the reader in Research) notes on the history entry how it came
// there: 'handed' = opened from another page, so Back leads to that page; 'own' = Back stays in the view; '' = a new
// visit. It belongs to the entry, not to the device: a later visit of the same view knows nothing of it.
export const entryWay = () => history.state?.way || '';
export function setEntryWay(way) {
  if (entryWay() === way) return;
  try { history.replaceState({ ...(history.state || {}), way }, ''); } catch { /* keeps working without */ }
}

// small: only the arrow (the head of a project)
export function backButton(path, go, { small = false } = {}) {
  const from = cameFrom();
  const home = homeOf(path);
  const name = nameOf(from || home) || t('action.back');
  const label = name === t('action.back') ? name : t('back.to', { name });
  const b = h('button', { type: 'button', class: small ? 'icon-btn back-btn project-back' : 'btn small back-btn', 'aria-label': label, title: from && from !== home ? t('back.hint', { to: label, name: nameOf(home) }) : label, onclick: () => goBack(path, go) });
  b.innerHTML = icon('chevronLeft');
  if (!small) b.append(h('span', { text: name }));
  onLongPress(b, () => go(home));
  return b;
}

// A long press with the finger; the click that follows it does nothing.
const LONG = 500;
export function onLongPress(el, run) {
  let timer = 0; let at = null; let done = 0;
  el.classList.add('press-long');
  const stop = () => { clearTimeout(timer); timer = 0; };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    stop(); at = [e.clientX, e.clientY];
    timer = setTimeout(() => {
      timer = 0; done = Date.now();
      try { navigator.vibrate?.(10); } catch { /* not here */ }
      // the page changes under the finger: lifting it must not tap what lies there now
      const eat = (ev) => { if (Math.hypot(ev.clientX - at[0], ev.clientY - at[1]) < 24) { ev.preventDefault(); ev.stopPropagation(); } };
      document.addEventListener('click', eat, true);
      window.addEventListener('pointerup', () => setTimeout(() => document.removeEventListener('click', eat, true), 400), { once: true });
      window.addEventListener('pointercancel', () => document.removeEventListener('click', eat, true), { once: true });
      run();
    }, LONG);
  });
  el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 10) stop(); });
  for (const x of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(x, stop);
  el.addEventListener('click', (e) => { if (Date.now() - done < 1200) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  el.addEventListener('contextmenu', (e) => { if (timer || Date.now() - done < 1500) e.preventDefault(); });
}
