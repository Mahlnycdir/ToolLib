// Several red threads on the board and the canvas (0.48.1, ENTE 07.12.: "mehrere rote Fäden in Projekten …
// zusammenführbar … zu jedem auf Wunsch ein Dokument"). The data live in projects.js since 0.47 (threadsOf, addThread,
// updateThread, removeThread, mergeThreads); this file is the part every view shares:
//
//   which thread you work on     one per project, remembered on this device (pref thread.active); the overview,
//                                the canvas in "Red thread" and the buttons of the board change that one
//   which threads you see        each can be hidden (pref thread.hidden); the one you work on always shows
//   its colour                   the first thread stays red, the others take the colours of the sections in turn
//   threadBar(p, …)              the row of chips: tap = work on it, the eye = show/hide, "+" = new thread, and on
//                                the active one "⋯" with rename, merge, document, delete
//
// For Python readers: the prefs are small dicts {project path: value} in localStorage (prefs.js).
import { h, toast, promptDialog, confirmDialog, actionSheet, modal } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { loadPref, savePref } from '../services/prefs.js';
import { nodeBySlug } from '../services/search.js';
import { MAIN_THREAD, threadsOf, addThread, updateThread, removeThread, mergeThreads, loadProject } from '../services/projects.js';
import { nodeHref, nodeTitle } from './node-view.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const OTHER_COLOURS = ['sky', 'green', 'violet', 'orange', 'teal', 'yellow', 'blue', 'rose'];

export const threadColour = (p, id) => {
  if (id === MAIN_THREAD) return 'red';
  const i = threadsOf(p).filter((x) => x.id !== MAIN_THREAD).findIndex((x) => x.id === id);
  return OTHER_COLOURS[(i < 0 ? 0 : i) % OTHER_COLOURS.length];
};
// the CSS colour of a thread: the red of the red thread, else a section colour
export const threadCss = (p, id) => (id === MAIN_THREAD ? 'var(--red-thread)' : `var(--c-${threadColour(p, id)})`);
export const threadName = (p, x) => x.name || (x.id === MAIN_THREAD ? t('thread.main') : x.id);

export function activeThread(p) {
  const id = (loadPref('thread.active', {}) || {})[p.path];
  return threadsOf(p).find((x) => x.id === id) || threadsOf(p)[0];
}
export function setActiveThread(p, id) { savePref('thread.active', { ...(loadPref('thread.active', {}) || {}), [p.path]: id }); }
const hiddenOf = (p) => new Set((loadPref('thread.hidden', {}) || {})[p.path] || []);
export function shownThreads(p) {
  const hid = hiddenOf(p);
  const act = activeThread(p).id;
  return threadsOf(p).filter((x) => x.id === act || !hid.has(x.id));
}
export function setThreadShown(p, id, on) {
  const all = loadPref('thread.hidden', {}) || {};
  const hid = new Set(all[p.path] || []);
  if (on) hid.delete(id); else hid.add(id);
  savePref('thread.hidden', { ...all, [p.path]: [...hid] });
}

// "Zusammenführen": the other thread, which comes first, how many cards both have (they come once). Resolves true.
async function askMerge(p, a) {
  const others = threadsOf(p).filter((x) => x.id !== a.id);
  if (!others.length) { toast(t('thread.merge.none'), 'info'); return false; }
  const lang = getLang();
  let b = others[0];
  let firstA = true;
  const sel = h('select', { class: 'field small thread-merge-with', 'aria-label': t('thread.merge.with') }, ...others.map((x) => h('option', { value: x.id, text: `${threadName(p, x)} (${x.cards.length})` })));
  const order = h('div', { class: 'segmented small thread-merge-order', role: 'group', 'aria-label': t('thread.merge.order') });
  const info = h('p', { class: 'muted small thread-merge-info' });
  const preview = h('ol', { class: 'thread-merge-preview small' });
  const draw = () => {
    const [x, y] = firstA ? [a, b] : [b, a];
    order.replaceChildren(...[[true, a], [false, b]].map(([v, th]) => {
      const btn = h('button', { type: 'button', class: firstA === v ? 'on' : '', 'aria-pressed': String(firstA === v), dataset: { first: th.id }, text: t('thread.merge.first', { name: threadName(p, th) }) });
      btn.addEventListener('click', () => { firstA = v; draw(); });
      return btn;
    }));
    const both = x.cards.filter((s) => y.cards.includes(s));
    const cards = [...new Set([...x.cards, ...y.cards])];
    info.textContent = both.length ? t(both.length === 1 ? 'thread.merge.twice1' : 'thread.merge.twice', { n: both.length, titles: both.slice(0, 3).map((s) => { const d = nodeBySlug(s); return d ? nodeTitle(d, lang) : s; }).join(', ') }) : t('thread.merge.noTwice');
    preview.replaceChildren(...cards.slice(0, 12).map((s) => { const d = nodeBySlug(s); return h('li', { class: both.includes(s) ? 'twice' : '', text: d ? nodeTitle(d, lang) : s }); }), cards.length > 12 ? h('li', { class: 'muted', text: '…' }) : '');
  };
  sel.addEventListener('change', () => { b = others.find((x) => x.id === sel.value) || others[0]; draw(); });
  draw();
  const ok = await modal({ title: t('thread.merge.title', { name: threadName(p, a) }), body: h('div', { class: 'thread-merge' }, h('label', { class: 'small' }, t('thread.merge.with'), ' ', sel), order, info, preview),
    actions: [{ label: t('action.cancel'), value: null }, { label: t('thread.merge.ok'), kind: 'primary', value: true }] });
  if (!ok) return false;
  const ids = firstA ? [a.id, b.id] : [b.id, a.id];
  await mergeThreads(p.path, ids);
  setActiveThread(p, ids[0]);
  toast(t('thread.merged'), 'ok');
  return true;
}

// The document of a thread: open it if there is one, else make one from its cards in order and keep it with the thread.
export async function threadDocument(p, th, go = (x) => { location.hash = x.slice(1); }) {
  const doc = th.doc && nodeBySlug(th.doc);
  if (doc) { go(nodeHref(doc.path)); return doc.path; }
  if (!th.cards.length) { toast(t('thread.empty'), 'info'); return null; }
  const { newDocument } = await import('./doc-view.js');
  const title = th.id === MAIN_THREAD && !th.name ? t('doc.threadTitle', { project: p.title }) : t('thread.docTitle', { project: p.title, name: threadName(p, th) });
  const made = await newDocument({ project: p.path, title, items: th.cards.map((slug) => ({ kind: 'card', slug, show: null })), go: () => {} });
  if (!made) return null;
  await updateThread(p.path, th.id, { doc: made.split('/').pop().replace(/\.md$/, '') });
  toast(t('doc.made'), 'ok');
  go(nodeHref(made));
  return made;
}

// The row of thread chips. onChange(fresh project) after anything changed (active, shown, new, renamed …).
export function threadBar(p0, { onChange = () => {}, go } = {}) {
  let p = p0;
  const bar = h('div', { class: 'thread-bar', role: 'group', 'aria-label': t('thread.bar') });
  const fresh = async () => { p = (await loadProject(p.path).catch(() => null)) || p; draw(); onChange(p); };
  const draw = () => {
    const list = threadsOf(p);
    const act = activeThread(p).id;
    const hid = hiddenOf(p);
    bar.replaceChildren(...list.map((x) => {
      const on = x.id === act;
      const seen = on || !hid.has(x.id);
      const chip = h('button', { type: 'button', class: `chip thread-chip${on ? ' on' : ''}${seen ? '' : ' hidden-thread'}`, dataset: { thread: x.id }, 'aria-pressed': String(on), title: t('thread.work') },
        h('span', { class: 'thread-dot', style: { background: threadCss(p, x.id) } }), h('span', { class: 'thread-chip-name', text: threadName(p, x) }), h('span', { class: 'count', text: String(x.cards.length) }));
      chip.addEventListener('click', () => { setActiveThread(p, x.id); draw(); onChange(p); });
      const eye = list.length > 1 && !on ? h('button', { type: 'button', class: 'icon-btn small thread-eye', 'aria-pressed': String(seen), title: t(seen ? 'thread.hide' : 'thread.show'), 'aria-label': `${t(seen ? 'thread.hide' : 'thread.show')}: ${threadName(p, x)}`, html: icon(seen ? 'eye' : 'eyeOff') }) : null;
      eye?.addEventListener('click', () => { setThreadShown(p, x.id, !seen); draw(); onChange(p); });
      const more = on ? h('button', { type: 'button', class: 'icon-btn small thread-more', title: t('thread.more'), 'aria-label': `${t('thread.more')}: ${threadName(p, x)}`, html: icon('more') }) : null;
      more?.addEventListener('click', () => menu(x));
      return h('span', { class: 'thread-chip-wrap' }, chip, eye, more);
    }));
    const add = h('button', { type: 'button', class: 'chip thread-new', title: t('thread.new.hint') }, iconEl('plus'), h('span', { text: t('thread.new.btn') }));
    add.addEventListener('click', async () => {
      const name = await promptDialog(t('thread.new.title'), { label: t('thread.new.label') });
      if (!name || !name.trim()) return;
      const id = await addThread(p.path, name.trim());
      setActiveThread(p, id);
      toast(t('thread.new.made', { name: name.trim() }), 'ok');
      fresh();
    });
    bar.append(add);
  };
  async function menu(x) {
    const doc = x.doc && nodeBySlug(x.doc);
    const items = [
      { label: t('thread.rename'), value: 'rename', icon: 'edit' },
      threadsOf(p).length > 1 ? { label: t('thread.merge'), value: 'merge', icon: 'link' } : null,
      x.cards.length || doc ? { label: t(doc ? 'thread.doc.open' : 'thread.doc.make'), value: 'doc', icon: 'outline' } : null,
      { label: t(x.id === MAIN_THREAD ? 'canvas.thread.clear' : 'thread.remove'), value: 'remove', icon: 'trash' },
    ].filter(Boolean);
    const v = await actionSheet(threadName(p, x), items);
    if (v === 'rename') {
      const name = await promptDialog(t('thread.rename'), { label: t('thread.new.label'), value: x.name });
      if (name == null) return;
      await updateThread(p.path, x.id, { name });
      fresh();
    } else if (v === 'merge') { if (await askMerge(p, x)) fresh(); }
    else if (v === 'doc') await threadDocument(p, x, go);
    else if (v === 'remove') {
      const main = x.id === MAIN_THREAD;
      if (!(await confirmDialog(threadName(p, x), t(main ? 'canvas.thread.clear.confirm' : 'thread.remove.confirm'), { okLabel: t(main ? 'canvas.thread.clear' : 'thread.remove'), danger: true }))) return;
      await removeThread(p.path, x.id);
      if (!main) setActiveThread(p, MAIN_THREAD);
      fresh();
    }
  }
  draw();
  bar.refresh = (np) => { p = np || p; draw(); };
  return bar;
}

// Where a card stands in each thread of a project: [{ thread, index, prev, next, list }]
export function threadPlaces(p, slug) {
  return threadsOf(p).map((x) => {
    const i = x.cards.indexOf(slug);
    return i < 0 ? null : { thread: x, index: i, prev: x.cards[i - 1] || null, next: x.cards[i + 1] || null, list: x.cards };
  }).filter(Boolean);
}
