// The inbox as a page of its own (0.58.0, ENTE 29.12.): right under Heute in the bar. On top the bar for a quick note
// (capture-bar.js), below your notes by day: what is from today large and with its text, older ones ever tighter.
// "To sort" are the notes without a project, "All notes" all of them. On a wide screen the chosen note stands beside
// the list (renderNote, the same page as #/n/notes/…) with your projects in focus above it: one click files it.
//
// For Python readers: renderInbox draws the frame once, draw() fills the list from the index each time a note changes.
import { actionSheet, copyText, h, toast } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { getLang, t } from '../i18n/i18n.js';
import { indexState, nodeByPath, onIndexChange, onNodesChange } from '../services/search.js';
import { follow } from '../services/follow.js';
import { inbox, loadNote, notes } from '../services/notes.js';
import { addToProject, focusList, onFocusChange, projects, projectsWith, removeFromProject } from '../services/projects.js';
import { nodeHref } from './node-view.js';
import { cardFromNote, noteAway, paintProject, renderNote } from './projects-view.js';
import { newProject, newSnippet } from './create.js';
import { queueSearch } from './research-view.js';
import { captureBar } from './capture-bar.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const WIDE = '(min-width: 1100px)';
const wide = () => window.matchMedia(WIDE).matches;
const STEP = 20;                 // older notes shown at once, the rest behind "+ n more"
const texts = new Map();         // path → the text of a note, read once
onNodesChange((paths) => { if (paths) for (const p of paths) texts.delete(p); else texts.clear(); });
// what you had chosen, as long as the app runs
const kept = { all: false, open: '' };

async function textOf(path) {
  if (!texts.has(path)) { try { texts.set(path, (await loadNote(path)).text); } catch { return null; } }
  return texts.get(path) ?? null;
}
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? Infinity : Math.round((midnight(new Date()) - midnight(d)) / 864e5); };
const GROUPS = [['today', (n) => n <= 0], ['yesterday', (n) => n === 1], ['week', (n) => n < 7], ['earlier', () => true]];
function timeOf(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const lang = getLang() === 'de' ? 'de-DE' : 'en-GB';
  const n = daysAgo(at);
  if (n < 2) return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString(lang, n < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

// What a row shows of a note: its text without marks, the open items of a list, pictures by their sign
const PIC = /!\[[^\]]*\]\([^)]*\)/;
const PICS = new RegExp(PIC, 'g');
const plain = (s) => s.replace(PICS, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (all, a, b) => b || a).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^(?:#+|>|[-*+]|\d+[.)])\s+/, '').replace(/[*`]/g, '').trim();
export function glance(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const box = (l) => l.match(/^(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s*(.*)$/);
  const tasks = lines.map(box).filter(Boolean);
  const first = lines.findIndex((l) => plain(l));
  const rest = lines.slice(first + 1).map((l) => { const b = box(l); return b ? (b[1] === ' ' ? plain(b[2]) : '') : plain(l); }).filter(Boolean);
  return { body: rest.join(tasks.length ? ', ' : ' ').slice(0, 400), tasks: tasks.length, done: tasks.filter((b) => b[1] !== ' ').length, photo: PIC.test(text || '') };
}

export function renderInbox(main, mod, { go }) {
  main.dataset.view = 'inbox';
  let words = '';
  let more = STEP;
  let shownNote = '';
  let run = 0;
  const seg = h('div', { class: 'ib-seg', role: 'group', 'aria-label': t('inbox.which') });
  const find = h('input', { type: 'search', class: 'ib-find', placeholder: t('inbox.find'), 'aria-label': t('inbox.find'), autocomplete: 'off' });
  const list = h('div', { class: 'ib-list' });
  const pane = h('section', { class: 'ib-pane', 'aria-label': t('type.note') });
  main.append(h('div', { class: 'ib' },
    h('header', { class: 'ib-head' }, h('h1', { class: 'view-title', text: t('module.inbox.name') })),
    h('div', { class: 'ib-left' }, captureBar({ onSaved: (path) => { if (wide()) kept.open = path; draw(); } }),
      h('div', { class: 'ib-tools' }, seg, h('label', { class: 'ib-findbox' }, iconEl('search'), find)), list),
    pane));
  find.addEventListener('input', () => { words = find.value.trim().toLowerCase(); more = STEP; draw(); });

  // ---------------------------------------------------------------- what you do with a note
  async function putInto(d, project) {
    await addToProject(project, [d.slug]);
    toast(t('note.filed', { title: nodeByPath(project)?.title || '' }), 'ok', 8000, { label: t('delete.undo'), run: async () => { kept.open = d.path; await removeFromProject(project, d.slug); } });
  }
  async function file(d) {
    const there = new Set(projectsWith(d.slug).map((p) => p.path));
    const all = projects().filter((p) => p.state !== 'done' && !there.has(p.path));
    const pick = await actionSheet(t('note.toProject'), [...all.map((p) => ({ label: p.title, value: p.path, icon: 'target' })), ...(all.length ? ['-'] : []), { label: t('create.project'), value: 'new', icon: 'plus' }]);
    if (!pick) return;
    const target = pick === 'new' ? await newProject({ go: null }) : pick;
    if (target) await putInto(d, target);
  }
  async function menu(d) {
    const pick = await actionSheet(d.title, [
      { label: t('note.card.open'), value: 'open', icon: 'expand' }, { label: t('note.toProject'), value: 'file', icon: 'target' },
      { label: t('note.toCard'), value: 'card', icon: 'vars' }, { label: t('note.toSnippet'), value: 'snippet', icon: 'code' }, { label: t('note.toSearch'), value: 'search', icon: 'search' },
      { label: t('note.copyAll'), value: 'copy', icon: 'copy' }, { label: t('note.pdf'), value: 'pdf', icon: 'download' }, '-', { label: t('note.delete'), value: 'delete', icon: 'trash' }]);
    if (!pick) return;
    const text = (await textOf(d.path)) || '';
    if (pick === 'open') go(nodeHref(d.path));
    else if (pick === 'file') await file(d);
    else if (pick === 'card') await cardFromNote(d, text, { go });
    else if (pick === 'snippet') newSnippet({ go, code: text, title: d.title });
    else if (pick === 'search') { queueSearch(d.title || text.slice(0, 80)); go('#/m/scraper'); }
    else if (pick === 'copy') { const ok = await copyText(text); toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error'); }
    else if (pick === 'pdf') (await import('./note-pdf.js')).openNotePdf(d.path);
    else if (pick === 'delete') await noteAway(d, { go, stay: true });
  }

  // ---------------------------------------------------------------- the note beside the list
  function chips(d) {
    const there = new Set(projectsWith(d.slug).map((p) => p.path));
    const near = focusList().filter((p) => !there.has(p.path)).slice(0, 4);
    return h('div', { class: 'ib-into' }, h('span', { class: 'muted small', text: t('inbox.into') }), near.map((p) => {
      const b = h('button', { type: 'button', class: 'ib-chip', onclick: () => putInto(d, p.path) }, h('span', { class: 'project-dot', 'aria-hidden': 'true' }), h('span', { text: p.title }));
      paintProject(b, p.slug);
      return b;
    }), h('button', { type: 'button', class: 'ib-chip ghost', text: t('inbox.into.other'), onclick: () => file(d) }));
  }
  function mark() { for (const r of list.querySelectorAll('.ib-row')) { const is = !!shownNote && r.dataset.path === shownNote; r.classList.toggle('sel', is); if (is) r.querySelector('.ib-main').setAttribute('aria-current', 'true'); else r.querySelector('.ib-main').removeAttribute('aria-current'); } }
  function show(d) {
    const path = d && wide() ? d.path : '';
    if (path === shownNote && (!path || pane.firstChild)) { if (path) pane.querySelector('.ib-into')?.replaceWith(chips(d)); mark(); return; }
    shownNote = path;
    if (path) kept.open = path;
    mark();
    if (!path) { pane.replaceChildren(); return; }
    const host = h('div', { class: 'ib-note' });
    pane.replaceChildren(chips(d), host);
    pane.scrollTop = 0;
    // what leads to the note itself stays here
    const goOn = (hash) => { if (hash !== nodeHref(path)) go(hash); };
    renderNote(host, path, { isCurrent: () => host.isConnected, go: goOn, embedded: true });
  }
  // while you write or dictate in the note it stays, whatever changes around it
  const writing = () => !!pane.querySelector('.note-view.editing, .note-view.dictating');

  // ---------------------------------------------------------------- the list
  function row(d, text) {
    const g = glance(text);
    const inProject = projectsWith(d.slug)[0];
    const chip = inProject ? h('span', { class: 'ib-proj' }, h('span', { class: 'project-dot', 'aria-hidden': 'true' }), h('span', { text: inProject.title })) : null;
    if (chip) paintProject(chip, inProject.slug);
    const act = (key, name, fn) => h('button', { type: 'button', class: 'ib-act', 'aria-label': `${t(key)}: ${d.title}`, title: t(key), onclick: fn }, iconEl(name));
    return h('article', { class: 'ib-row', dataset: { path: d.path } },
      h('a', { class: 'ib-main', href: nodeHref(d.path), onclick: (e) => { if (!wide() || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); show(d); } },
        h('span', { class: 'ib-title', text: d.title }), g.body ? h('span', { class: 'ib-body', text: g.body }) : null,
        h('span', { class: 'ib-meta' }, h('span', { text: timeOf(d.at) }),
          g.tasks ? h('span', { class: 'ib-sign' }, iconEl('check'), t('inbox.tasks', { done: g.done, n: g.tasks })) : null,
          g.photo ? h('span', { class: 'ib-sign' }, iconEl('image'), t('note.photo')) : null,
          d.ink ? h('span', { class: 'ib-sign' }, iconEl('pen'), t('inbox.ink')) : null, chip)),
      h('div', { class: 'ib-acts' }, act('note.toProject', 'target', () => file(d)), act('inbox.more', 'more', () => menu(d))));
  }
  function drawSeg(box, every) {
    seg.replaceChildren(...[[false, 'inbox.sort', box.length], [true, 'inbox.all', every.length]].map(([v, key, n]) => h('button', {
      type: 'button', class: v === kept.all ? 'on' : '', 'aria-pressed': String(v === kept.all), onclick: () => { kept.all = v; more = STEP; draw(); },
    }, h('span', { text: t(key) }), h('span', { class: 'ib-n', text: String(n) }))));
  }
  async function draw() {
    const mine = ++run;
    if (!indexState().ready) { list.replaceChildren(h('p', { class: 'muted ib-wait', text: t('commandbar.indexing') })); return; }
    const box = inbox();
    const every = notes();
    drawSeg(box, every);
    const items = (await Promise.all((kept.all ? every : box).map(async (d) => ({ d, text: await textOf(d.path) })))).filter((x) => x.text != null);
    if (mine !== run || !list.isConnected) return;
    const hits = words ? items.filter((x) => `${x.d.title}\n${x.text}`.toLowerCase().includes(words)) : items;
    const out = [];
    const left = [...hits];
    for (const [id, belongs] of GROUPS) {
      const own = left.filter((x) => belongs(daysAgo(x.d.at)));
      for (const x of own) left.splice(left.indexOf(x), 1);
      if (!own.length) continue;
      const seen = id === 'earlier' ? own.slice(0, more) : own;
      out.push(h('section', { class: `ib-group g-${id}` }, h('h2', { text: t(`inbox.group.${id}`) }), seen.map((x) => row(x.d, x.text)),
        seen.length < own.length ? h('button', { type: 'button', class: 'btn small ghost ib-older', text: t('start.inbox.more', { n: own.length - seen.length }), onclick: () => { more += STEP * 2; draw(); } }) : null));
    }
    if (!out.length) out.push(h('div', { class: 'ib-empty' }, iconEl(words ? 'search' : 'check'), h('p', { text: t(words ? 'inbox.noHit' : 'inbox.none') }), h('p', { class: 'muted small', text: t(words ? (kept.all ? 'inbox.noHit.other' : 'inbox.noHit.all') : 'inbox.none.hint') })));
    // the row with the focus keeps it when the list is drawn anew
    const at = list.contains(document.activeElement) ? document.activeElement.closest('.ib-row')?.dataset.path : '';
    // a filed or deleted note leaves: the one after it moves up
    const before = [...list.querySelectorAll('.ib-row')].map((r) => r.dataset.path);
    list.replaceChildren(...out);
    if (at) list.querySelector(`.ib-row[data-path="${CSS.escape(at)}"] .ib-main`)?.focus({ preventScroll: true });
    if (!wide()) { show(null); return; }
    if (writing() && nodeByPath(shownNote)) { mark(); return; }
    const is = new Map(hits.map((x) => [x.d.path, x.d]));
    const next = before.slice(before.indexOf(kept.open) + 1).find((p) => is.has(p)) || before.slice(0, Math.max(0, before.indexOf(kept.open))).reverse().find((p) => is.has(p));
    show(is.get(kept.open) || is.get(next) || hits[0]?.d || null);
  }
  follow(onIndexChange, list, (s) => { if (!s.building) draw(); });
  follow(onNodesChange, list, () => draw());
  follow(onFocusChange, list, () => draw());
  const mq = window.matchMedia(WIDE);
  const turned = () => { if (!list.isConnected) { mq.removeEventListener('change', turned); return; } draw(); };
  mq.addEventListener('change', turned);
  draw();
}
