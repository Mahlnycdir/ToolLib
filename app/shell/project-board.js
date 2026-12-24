// A project as a board (0.18.0): your own sections in colour (the three stations to start with), cards you drag
// within and between them, sections you drag too; above them widgets you choose per project (next steps, reading
// list, pinned formulas and snippets, a scratch pad that calculates, a focus timer, a date, links, the pages, notes).
// The drawer shows the project in focus from anywhere and takes the node you are looking at into a section.
// 0.27.0: the same cards also as a canvas (project-canvas.js), switched above the board and kept per project; on the
// board a card shows its threads to the other cards when you point at it (tap once on a phone), and its number in
// the red thread.
// 0.28.0: the widgets sit in the same frame as on Start (widget-frame.js), can be wide, and include building blocks
// you put together yourself (widget-blocks.js); the next steps have lights (steps-ui.js).
// 0.33.0: four views (Fokus, Board, Leinwand, Widgets; Fokus is project-focus.js), sections with subgroups shared
// by board and canvas, widgets arranged like on Heute.
import { h, toast, promptDialog, confirmDialog, actionSheet, debounce, loadPref, savePref, modal, copyText, openSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { filterBar } from './filter-bar.js';
import { allNodes, nodeByPath, nodeBySlug } from '../services/search.js';
import { getNode } from '../services/nodes.js';
import { keepText } from '../services/drafts.js';
import { cleanPart, keepNotes } from '../services/md-parts.js';
import { draftLine, setField, showSaved } from './draft-line.js';
import {
  WIDGETS, addLink, addSection, addToProject, boardOf, focusPath, loadProject, moveSectionTo, placeItem, projectWorks,
  removeFromProject, removeLink, removeSection, saveCalc, saveProjectNotes, sectionsOf, setFocus, setPinned, setRead,
  setWidgets, updateSection, widgetsOf, SECTION_COLOURS, focusProject, projectNodes, nextUp,
  addProjectBlock, saveProjectBlock, saveProjectBlockContent, removeProjectWidget,
  sectionTree, depthOfSection, setSectionParent, setProjectLayout, projectSnapshot, restoreProjectWidget, orderByThread,
  pinNew, pinNext, routeNextTo,
} from '../services/projects.js';
import { openThread } from './thread-sheet.js';
import { activeThread, shownThreads, threadBar, threadCss, threadDocument, threadName } from './thread-pick.js';
import { threadsOf } from '../services/projects.js';
import { newBlockId } from '../services/widget-store.js';
import { BLOCK_ICON, blockBody, blockChoices, blockHasContent, blockTitle, editBlock } from './widget-blocks.js';
import { stepsEditor, editProjectDue } from './steps-ui.js';
import { capture } from '../services/notes.js';
import { nodeHref, nodeLead, nodeTitle, typeLabel, typeTile } from './node-view.js';
import { newCard, newCrawl, newNote, newSnippet } from './create.js';
import { openWriting } from './library-home.js';
import { loadLibrary, firstFormula } from '../services/library-store.js';
import { dissolveFolder } from '../services/research-store.js';
import { queueSearch } from './research-view.js';
import { draggable, dropZone } from './drag.js';
import { typeset } from './math.js';
import { compile } from './plot.js';
import { keyTitle } from '../services/keys.js';
import { PALETTE, colourVar, typeColour } from './colors.js';
import { graph, onRelationsChange } from '../services/relations.js';
import { aheadBody } from './problem-ui.js';
import { focusView } from './project-focus.js';
import { photoButton, imageLine } from './photo.js';
import { growWidget } from './grow-ui.js';   // 0.40.5

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const narrow = () => window.matchMedia('(max-width: 899px)').matches;
// section colours come from the one colour system (colors.js): light and dark shades, switched by CSS (0.25.0)
export const COLOUR_HEX = Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, v[0]]));   // light shades, for older callers
const paintSection = (el, color) => el.style.setProperty('--sec', colourVar(color));
export const sectionTitle = (s) => s.title || (['collect', 'keep', 'apply'].includes(s.id) ? t(`station.${s.id}`) : s.id);
const WIDGET_ICON = { steps: 'check', ahead: 'route', reading: 'book', pins: 'bookmark', calc: 'vars', timer: 'history', due: 'target', links: 'link', pages: 'file', notes: 'edit' };
const upper = (e, el) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height * 0.6 ? 'before' : 'after'; };

// ------------------------------------------------------------------ the body of a project: actions, widgets, board
// ctx: { path, go, redraw, refocus: { get, set } }
export function projectBody(p, ctx) {
  const { path, go, redraw } = ctx;
  const lang = getLang();
  const members = projectNodes(p.links);
  const here = (fn) => { if (focusPath() !== path) setFocus(path); return fn(); };

  // actions: what you can add, and a thought caught in one line
  const quick = h('input', { class: 'field quick-note', type: 'text', placeholder: t('project.quick'), 'aria-label': t('project.quick'), enterkeyhint: 'done' });
  quick.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !quick.value.trim()) return;
    e.preventDefault();
    try { await capture(quick.value, { project: path }); toast(t('note.kept'), 'ok'); ctx.refocus.set('quick'); redraw(); } catch { toast(t('create.failed'), 'error', 5000); }
  });
  // 0.36.1 (Ordnung): one line: the thought, a photo, and "Add" with the seven ways (before: seven buttons in a row)
  const ADD = [
    ['project.fromKnowledge.btn', 'search', () => knowledgePicker(p, ctx)],
    ['create.card', 'vars', () => here(() => newCard({ go }))],
    ['create.note', 'edit', async () => { if (await newNote({ project: path })) redraw(); }],
    // 0.38.0: a handwritten note that goes into this project as soon as you write
    ['create.kladde', 'edit', () => { savePref('kladde.attach', { project: path, at: Date.now() }); savePref('kladde.open', ''); go('#/m/kladde'); }],
    ['create.snippet', 'code', () => here(() => newSnippet({ go }))],
    ['project.write', 'file', () => openWriting(path, { go })],
    ['project.do.search', 'globe', () => here(() => { queueSearch(p.title); go('#/m/scraper'); })],
    ['create.crawl', 'globe', () => here(() => newCrawl({ go }))],
  ];
  const addBtn = h('button', { type: 'button', class: 'btn project-add-btn' }, iconEl('plus'), h('span', { text: t('project.add') }));
  addBtn.addEventListener('click', async () => {
    const v = await actionSheet(t('project.add.title', { title: p.title }), ADD.map(([key, ic], i) => ({ label: t(key), icon: ic, value: String(i) })));
    if (v != null && ADD[+v]) ADD[+v][2]();
  });
  const actions = h('div', { class: 'project-add' }, quick);

  // 0.33.0: a photo goes into a quick note of the project (P33)
  const photo = photoButton({ cls: 'small', onPath: async (img) => {
    try { await capture(`${imageLine(img)}\n\n${quick.value.trim()}`.trim(), { project: path }); quick.value = ''; toast(t('note.kept'), 'ok'); redraw(); } catch { toast(t('create.failed'), 'error', 5000); }
  } });
  const quickRow = h('div', { class: 'project-quick' });
  quick.before(quickRow);
  quickRow.append(quick, photo, addBtn);
  return [actions, cardsArea(p, members, ctx)];
}

// ------------------------------------------------------------------ the views of a project (0.27.0; menu since 0.48.1.1)
// 0.48.1.1 (ENTE, Bugfixes 15.12.): no canvas any more; Fokus, Board, Liste and Schritte, then one page for each widget of
// the project (its widgets list, as before), and "+" to add one. Right-click or a long press on a page: edit or take it
// away (with undo). The focus time sits in the head of the project now, not as a page. Kept per project (pref project.view).
export const PROJECT_VIEWS = ['focus', 'board', 'list', 'steps'];
const VIEW_ICON = { focus: 'target', board: 'board', list: 'list', steps: 'check' };
const NOT_PAGES = ['steps', 'timer'];
export const pagesOf = (p) => widgetsOf(p).filter((w) => !NOT_PAGES.includes(w));
export const viewOf = (slug) => loadPref('project.view', {})[slug] || 'focus';
export function keepView(slug, v) {
  const all = loadPref('project.view', {});
  if (v && v !== 'focus') all[slug] = v; else delete all[slug];
  savePref('project.view', Object.fromEntries(Object.entries(all).slice(-100)));
}
// a press of half a second (phone) or a right-click (desktop) on el runs fn
function onHold(el, fn) {
  let timer = 0;
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); fn(); });
  el.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; timer = setTimeout(() => { timer = 0; el.dataset.held = '1'; fn(); }, 500); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { clearTimeout(timer); timer = 0; });
}
// 0.48.1.1 (ENTE: "mit dem Mausrad da durchgehen, ohne dass es sich mit dem Seiten-Scrollen überlagert"): a row that is
// wider than its place scrolls sideways with the wheel while the pointer is on it. One turn of the wheel belongs to
// one scroller: a turn that started on the row stays on the row (also at its end), one that started on the page stays
// on the page. Faded edges show that there is more.
function sideScroller(row) {
  let mine = 0;
  let page = 0;
  row.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;   // pinch, or already sideways (trackpad)
    const now = performance.now();
    if (now - page < 250) { page = now; return; }
    const room = row.scrollWidth - row.clientWidth;
    const can = room > 1 && (e.deltaY > 0 ? row.scrollLeft < room - 1 : row.scrollLeft > 0);
    if (now - mine < 250 || can) { e.preventDefault(); mine = now; row.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : 1); return; }
    page = now;
  }, { passive: false });
  // a wheel turn on the page that runs over the row stays the page's
  window.addEventListener('wheel', (e) => { if (!row.contains(e.target) && row.isConnected) page = performance.now(); }, { passive: true });
  const edges = () => { const room = row.scrollWidth - row.clientWidth; row.classList.toggle('more-left', row.scrollLeft > 2); row.classList.toggle('more-right', room > 2 && row.scrollLeft < room - 2); };
  row.addEventListener('scroll', edges, { passive: true });
  new ResizeObserver(edges).observe(row);
}
function cardsArea(p, members, ctx) {
  const { path, redraw } = ctx;
  const holder = h('div', { class: 'project-cards' });
  // 0.33.6: each view is drawn from the project as it stands now
  const fresh = async () => {
    try { const now = await loadProject(ctx.path || p.path); if (now) { p = now; members = projectNodes(p.links); } } catch { /* keeps what it has */ }
  };
  const pageInfo = (id) => (PROJECT_VIEWS.includes(id) ? { title: t(`project.view.${id}`), icon: VIEW_ICON[id] } : projectWidgetView(id, p, ctx, members));
  const pageMenu = async (id) => {
    const info = pageInfo(id);
    const block = p.blocks?.get(id);
    const pick = await actionSheet(info?.title || id, [
      ...(block ? [{ label: t('project.page.edit'), value: 'edit', icon: 'edit' }] : []),
      { label: t('project.page.remove'), value: 'remove', icon: 'trash', danger: true },
    ]);
    if (pick === 'edit') { const cfg = await editBlock(block); if (cfg && await saveProjectBlock(path, id, cfg)) redraw(); return; }
    if (pick !== 'remove') return;
    const snap = projectSnapshot(p, id);
    if (viewOf(p.slug) === id) keepView(p.slug, 'focus');
    if (!(await removeProjectWidget(path, id))) return;
    redraw();
    toast(t('widget.removed', { name: info?.title || id }), 'ok', 8000, { label: t('delete.undo'), run: async () => { if (await restoreProjectWidget(path, snap)) { keepView(p.slug, id); redraw(); } } });
  };
  const addPage = async () => {
    const list = widgetsOf(p);
    const own = WIDGETS.filter((w) => !list.includes(w) && !NOT_PAGES.includes(w)).map((w) => ({ label: t(`widget.${w}`), value: w, icon: WIDGET_ICON[w], detail: t(`widget.${w}.hint`) }));
    const value = await actionSheet(t('project.page.add'), [...own, ...(own.length ? ['-'] : []), ...blockChoices()]);
    if (!value) return;
    if (!value.startsWith('block:')) { if (await setWidgets(path, [...list, value])) { keepView(p.slug, value); redraw(); } return; }
    const cfg = await editBlock({ kind: value.slice(6), title: '' });
    const id = newBlockId();
    if (cfg && await addProjectBlock(path, id, cfg)) { keepView(p.slug, id); redraw(); }
  };
  const show = (v) => {
    holder.querySelector('.lf')?.cleanup?.();
    const pages = pagesOf(p);
    if (!PROJECT_VIEWS.includes(v) && !pages.includes(v)) v = 'focus';
    holder.dataset.view = v;
    // 0.33.7: the board and the list get the whole width beside the structure
    const wide = () => holder.closest('.lp')?.classList.toggle('lp-wide', v === 'board' || v === 'list');
    wide(); requestAnimationFrame(wide);
    const tab = (id) => {
      const info = pageInfo(id);
      if (!info) return null;
      const b = h('button', { type: 'button', class: v === id ? 'on' : '', 'aria-pressed': String(v === id), dataset: { view: id } }, iconEl(info.icon || 'blocks'), h('span', { text: info.title }));
      b.addEventListener('click', async () => { if (b.dataset.held) { delete b.dataset.held; return; } if (id === v) return; keepView(p.slug, id); await fresh(); show(id); });
      if (!PROJECT_VIEWS.includes(id)) { onHold(b, () => pageMenu(id)); b.title = t('project.page.hold'); }
      return b;
    };
    const plus = h('button', { type: 'button', class: 'view-add', title: t('project.page.add'), 'aria-label': t('project.page.add'), html: icon('plus') });
    plus.addEventListener('click', addPage);
    const sw = h('div', { class: 'segmented small view-switch', role: 'group', 'aria-label': t('project.view') }, ...[...PROJECT_VIEWS, ...pages].map(tab), plus);
    sideScroller(sw);
    // 0.48.1.4: only the tab row moves sideways to the chosen tab; scrollIntoView also pulled the whole page down when
    // the row sat below the fold (the head slid under the bar on a mid-wide Mac window)
    requestAnimationFrame(() => {
      const on = sw.querySelector('.on');
      if (on) { const a = on.getBoundingClientRect(); const r = sw.getBoundingClientRect(); if (a.left < r.left) sw.scrollLeft -= r.left - a.left + 12; else if (a.right > r.right) sw.scrollLeft += a.right - r.right + 12; }
      sw.dispatchEvent(new Event('scroll'));
    });
    // 0.36.1: the views are tabs; the title of a view is there for screen readers only
    const top = (title, ...more) => h('div', { class: 'board-top' }, h('h2', { class: 'board-h sr-only' }, h('span', { text: title })), sw, ...more);
    if (v === 'board') holder.replaceChildren(board(p, members, ctx, sw));
    else if (v === 'list') holder.replaceChildren(h('section', { class: 'board-wrap' }, top(t('project.view.list')), cardList(p, members, ctx)));
    else if (v === 'steps') holder.replaceChildren(stepsPage(p, ctx, top));
    else if (v !== 'focus') {
      const info = pageInfo(v);
      holder.replaceChildren(h('section', { class: `board-wrap project-page page-${info?.kind || v}` }, top(info?.title || v), h('div', { class: 'project-page-body' }, info?.body || h('p', { class: 'muted', text: t('widget.empty') }))));
    } else holder.replaceChildren(focusView(p, { ...ctx, members, sw, show: switchTo }));
  };
  const switchTo = async (v) => { await fresh(); show(v); };
  ctx.showView = switchTo;
  show(viewOf(p.slug));
  return holder;
}

// 0.48.1.1: the steps as a page of their own, sortable for reading (your own order stays the order in the file)
const STEP_SORTS = ['own', 'due', 'az', 'status'];
function stepsPage(p, ctx, top) {
  let how = loadPref('steps.sort', {})[p.slug] || 'own';
  const all = (p.steps || []).length;
  const done = (p.steps || []).filter((x) => x.status === 'done').length;
  const body = h('div', { class: 'project-page-body' });
  const seg = h('div', { class: 'segmented small steps-sort', role: 'group', 'aria-label': t('steps.sort') });
  const draw = () => {
    seg.replaceChildren(...STEP_SORTS.map((id) => {
      const b = h('button', { type: 'button', class: how === id ? 'on' : '', 'aria-pressed': String(how === id), text: t(`steps.sort.${id}`) });
      b.addEventListener('click', () => { how = id; const k = loadPref('steps.sort', {}); if (id === 'own') delete k[p.slug]; else k[p.slug] = id; savePref('steps.sort', k); draw(); });
      return b;
    }));
    body.replaceChildren(stepsEditor(p, { ...ctx, sort: how }));
  };
  draw();
  const head = h('div', { class: 'steps-page-head' }, h('span', { class: 'steps-page-count', text: all ? t('lp.steps.h', { done, all }) : t('lp.steps.none') }), seg);
  return h('section', { class: 'board-wrap project-page page-steps' }, top(t('project.view.steps')), head, body);
}

// 0.48.1.1 (instead of the canvas): every card of the project in one list: search, filter by kind, sort by a column.
// Stays quick with hundreds of cards (one row each, drawn as text).
function cardList(p, members, ctx) {
  const lang = getLang();
  const secs = boardOf(p, members);
  const secOf = new Map();
  for (const s of secs) for (const n of s.items) secOf.set(n.slug, sectionTitle(s));
  const kinds = [...new Set(members.map((n) => n.type))].sort();
  let q = '';
  let kind = '';
  let by = loadPref('cardlist.sort', 'title');
  let dir = 1;
  const field = h('input', { class: 'field cl-search', type: 'search', placeholder: t('cardlist.search', { n: members.length }), 'aria-label': t('cardlist.search', { n: members.length }) });
  const kindSel = h('select', { class: 'field cl-kind', 'aria-label': t('cardlist.kind') }, h('option', { value: '', text: t('cardlist.allKinds') }), ...kinds.map((k) => h('option', { value: k, text: typeLabel(k) })));
  const table = h('table', { class: 'cl-table' });
  const date = (n) => n.at || n.updated || n.created || '';
  const cols = [['title', t('cardlist.col.title')], ['type', t('cardlist.col.kind')], ['sec', t('cardlist.col.section')], ['date', t('cardlist.col.date')]];
  const val = { title: (n) => nodeTitle(n, lang).toLowerCase(), type: (n) => typeLabel(n.type), sec: (n) => secOf.get(n.slug) || '', date };
  const draw = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = members.filter((n) => (!kind || n.type === kind) && words.every((w) => `${nodeTitle(n, lang)} ${nodeLead(n, lang) || ''} ${secOf.get(n.slug) || ''}`.toLowerCase().includes(w)))
      .sort((a, b) => dir * String(val[by](a)).localeCompare(String(val[by](b)), lang, { numeric: true }));
    const head = h('tr', {}, ...cols.map(([id, label]) => {
      const b = h('button', { type: 'button', class: `cl-sort${by === id ? ' on' : ''}`, text: label + (by === id ? (dir > 0 ? ' ↑' : ' ↓') : '') });
      b.addEventListener('click', () => { if (by === id) dir = -dir; else { by = id; dir = 1; savePref('cardlist.sort', id); } draw(); });
      return h('th', { scope: 'col', 'aria-sort': by === id ? (dir > 0 ? 'ascending' : 'descending') : 'none' }, b);
    }));
    const body = rows.map((n) => h('tr', {},
      h('td', { class: 'cl-title' }, h('a', { href: nodeHref(n.path) }, typeTile(n.type, 'small'), h('span', { text: nodeTitle(n, lang) }))),
      h('td', { class: 'cl-muted', text: typeLabel(n.type) }), h('td', { class: 'cl-muted', text: secOf.get(n.slug) || '' }),
      h('td', { class: 'cl-muted cl-date', text: date(n) ? new Date(date(n)).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB') : '' })));
    table.replaceChildren(h('thead', {}, head), h('tbody', {}, ...body));
    if (!rows.length) table.append(h('caption', { class: 'muted small', text: t(members.length ? 'cardlist.none' : 'board.empty') }));
  };
  field.addEventListener('input', debounce(() => { q = field.value; draw(); }, 120));
  kindSel.addEventListener('change', () => { kind = kindSel.value; draw(); });
  draw();
  return h('div', { class: 'cardlist' }, h('div', { class: 'cl-tools' }, field, kindSel), h('div', { class: 'cl-scroll' }, table));
}

// ------------------------------------------------------------------ the board
// 0.33.0: board and canvas share one structure of groups (the sections of the project). A section can hold
// subgroups (up to three levels); they sit inside its column, move with it, and take cards like any section. Drag a
// section by its head onto another head: it takes that place; onto the body of another: it becomes its subgroup.
function board(p, members, ctx, sw = null) {
  const { path, redraw } = ctx;
  const lang = getLang();
  const secs = boardOf(p, members);
  const collapsed = new Set(loadPref('board.collapsed', []));
  const wrap = h('div', { class: 'board', role: 'list', 'aria-label': t('board.title') });
  const kids = (pid) => secs.filter((x) => (x.parent || '') === pid);
  const total = (x) => x.items.length + kids(x.id).reduce((n, c) => n + total(c), 0);
  const inTree = (id, other) => other === id || sectionTree(secs, id).includes(other);
  const after = (id) => Math.max(...[id, ...sectionTree(secs, id)].map((x) => secs.findIndex((y) => y.id === x))) + 1;
  function sectionEl(sec, depth) {
    const key = `${p.slug}:${sec.id}`;
    const col = h('section', { class: `${depth ? 'board-sub' : 'board-col station'} station-${sec.id}${collapsed.has(key) ? ' collapsed' : ''}`, id: `station-${sec.id}`, dataset: { sec: sec.id, depth: String(depth) }, role: depth ? null : 'listitem' });
    paintSection(col, sec.color);
    // 0.33.8: a column whose subgroups have subgroups of their own gets twice the width, so cards stay readable
    if (!depth && kids(sec.id).some((c) => kids(c.id).length)) col.classList.add('deep');
    const menu = h('button', { type: 'button', class: 'icon-btn board-menu no-drag', 'aria-label': t('board.section.menu'), title: t('board.section.menu'), html: icon('more') });
    menu.addEventListener('click', () => sectionMenu(p, sec, secs, ctx));
    const fold = h('button', { type: 'button', class: 'board-title', 'aria-expanded': String(!col.classList.contains('collapsed')) },
      h('span', { class: 'board-dot' }), h('span', { class: 'board-name', text: sectionTitle(sec) }), h('span', { class: 'count', text: String(total(sec)) }));
    fold.addEventListener('click', () => {
      if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
      savePref('board.collapsed', [...collapsed].slice(-200));
      col.classList.toggle('collapsed');
      fold.setAttribute('aria-expanded', String(!col.classList.contains('collapsed')));
    });
    const head = h('header', { class: 'board-head' }, fold, menu);
    draggable(head, { data: { kind: 'section', id: sec.id, project: path }, label: sectionTitle(sec) });
    // A section dropped on another head takes its place (0.19.0): from the right it goes in front, from the left behind
    // it; from another group it moves into this one's group (0.33.0).
    const takePlace = (x) => (secs.findIndex((y) => y.id === x.id) > secs.indexOf(sec) ? 'before' : 'after');
    dropZone(head, {
      accept: (x) => (x.kind === 'section' && x.project === path && !inTree(x.id, sec.id)) || (x.kind === 'card' && x.project === path),
      place: (x) => (x.kind === 'card' ? 'into' : takePlace(x)),
      drop: async (x, place) => {
        if (x.kind === 'card') { if (await placeItem(path, x.slug, sec.id, -1)) redraw(); return; }
        let changed = await setSectionParent(path, x.id, sec.parent || '');
        changed = (await moveSectionTo(path, x.id, place === 'before' ? secs.indexOf(sec) : after(sec.id))) || changed;
        if (changed) redraw();
      },
    });
    const list = h('ul', { class: 'board-cards members' }, ...sec.items.map((n, k) => cardRow(n, k, sec, p, ctx, lang)));
    if (!sec.items.length && !kids(sec.id).length) list.append(h('li', { class: 'board-empty muted small', text: t('board.empty') }));
    dropZone(list, { accept: (x) => x.kind === 'card' && x.project === path, place: () => 'into', drop: async (x) => { if (await placeItem(path, x.slug, sec.id, -1)) redraw(); } });
    const add = h('button', { type: 'button', class: 'btn small board-add' }, iconEl('plus'), h('span', { text: t('board.add') }));
    add.addEventListener('click', () => addToSection(p, sec, ctx));
    const body = h('div', { class: 'board-body' }, list, ...kids(sec.id).map((c) => sectionEl(c, depth + 1)), add);
    // a section dropped on the body of another becomes its subgroup
    dropZone(body, {
      accept: (x) => x.kind === 'section' && x.project === path && !inTree(x.id, sec.id) && depth < 2 && x.id !== sec.id,
      place: () => 'into',
      drop: async (x) => { if (await setSectionParent(path, x.id, sec.id)) { toast(t('board.sub.moved', { title: sectionTitle(sec) }), 'ok'); redraw(); } },
    });
    col.append(head, body);
    return col;
  }
  for (const sec of kids('')) wrap.append(sectionEl(sec, 0));
  const newSec = h('button', { type: 'button', class: 'btn small board-new', id: 'board-new-section' }, iconEl('plus'), h('span', { text: t('board.section.new') }));
  newSec.addEventListener('click', async () => {
    const v = await promptDialog(t('board.section.new'), { label: t('board.section.name'), validate: (x) => (x.trim() ? '' : t('project.needTitle')) });
    if (!v) return;
    const used = new Set(sectionsOf(p).map((x) => x.color));
    await addSection(path, v, SECTION_COLOURS.find((c) => !used.has(c)) || 'slate');
    redraw();
  });
  // 0.34.0: the red thread as a list to reorder and insert into (thread-sheet.js), and "Ausrichten": the cards of
  // every section in the order of the thread
  // 0.48.1: the button names the thread you work on (thread-pick.js); with several threads their chips stand below
  const act = activeThread(p);
  const actName = threadsOf(p).length > 1 ? threadName(p, act) : t('canvas.thread');
  const threadBtn = h('button', { type: 'button', class: 'btn small board-thread', title: t('thread.overview.hint') }, iconEl('thread'), h('span', { text: act.cards.length ? `${actName} · ${act.cards.length}` : actName }));
  threadBtn.addEventListener('click', () => { let changed = false; openThread({ path, title: p.title, onChange: () => { changed = true; }, onClose: () => { if (changed) redraw(); } }); });
  // 0.40.4: the red thread as a document (A4, PDF) right here, its cards in this order
  const hasDoc = act.doc && nodeBySlug(act.doc);
  const docBtn = act.cards.length || hasDoc ? h('button', { type: 'button', class: 'btn small board-doc', title: t('doc.fromThread.hint') }, iconEl('outline'), h('span', { text: t(hasDoc ? 'thread.doc.open' : 'doc.fromThread') })) : null;
  docBtn?.addEventListener('click', () => threadDocument(p, activeThread(p), ctx.go || ((x) => { location.hash = x.slice(1); })));
  const chips = threadsOf(p).length > 1 ? threadBar(p, { onChange: () => redraw(), go: ctx.go }) : null;
  const alignBtn = h('button', { type: 'button', class: 'btn small board-align', title: t('board.align.hint') }, iconEl('format'), h('span', { text: t('board.align') }));
  alignBtn.addEventListener('click', () => alignBoard(p, ctx));
  // 0.48.1.1: the menu stands alone on top (it grew with the project's pages); the board's own tools in a row below.
  // "Kompakt" shows one line per card, for projects with many cards (kept for all projects).
  const compactOn = () => loadPref('board.compact', false);
  const compactBtn = h('button', { type: 'button', class: `btn small board-compact-btn${compactOn() ? ' on' : ''}`, 'aria-pressed': String(compactOn()), title: t('board.compact.hint') }, iconEl('list'), h('span', { text: t('board.compact') }));
  compactBtn.addEventListener('click', () => { const on = !compactOn(); savePref('board.compact', on); wrap.classList.toggle('compact', on); compactBtn.classList.toggle('on', on); compactBtn.setAttribute('aria-pressed', String(on)); });
  wrap.classList.toggle('compact', compactOn());
  const section = h('section', { class: 'board-wrap' }, sw ? h('div', { class: 'board-top' }, h('h2', { class: 'board-h sr-only' }, h('span', { text: t('board.title') })), sw) : '',
    h('div', { class: 'board-tools' }, h('span', { class: 'muted small board-hint', text: t(narrow() ? 'board.hint.touch' : 'board.hint') }), h('div', { class: 'board-top-end' }, compactBtn, threadBtn, docBtn, alignBtn, newSec)), chips || '', topScroller(wrap), wrap);
  boardThreads(section, wrap, p);
  return section;
}

// The scrollbar of a wide board also above it (0.33.6, ENTE: "der Scroller muss nach oben, sonst ist es viel zu
// umständlich, wenn das Board gefüllt ist"): it stays at the top of the page while you scroll down the columns and
// moves the board sideways like the one at its foot (both follow each other). Hidden when the board fits.
function topScroller(boardEl) {
  // drawn by hand (a track and a thumb), so it shows the same everywhere, also where scrollbars hide themselves
  const thumb = h('div', { class: 'board-scroll-thumb' });
  const bar = h('div', { class: 'board-scroll', hidden: true, role: 'scrollbar', 'aria-orientation': 'horizontal', 'aria-label': t('board.scroll') }, thumb);
  const span = () => Math.max(1, boardEl.scrollWidth - boardEl.clientWidth);
  const draw = () => {
    const wide = boardEl.scrollWidth > boardEl.clientWidth + 1;
    bar.hidden = !wide;
    if (!wide) return;
    const track = bar.clientWidth;
    const w = Math.max(40, Math.round(track * (boardEl.clientWidth / boardEl.scrollWidth)));
    thumb.style.width = `${w}px`;
    thumb.style.transform = `translateX(${Math.round((track - w) * (boardEl.scrollLeft / span()))}px)`;
    bar.setAttribute('aria-valuenow', String(Math.round((boardEl.scrollLeft / span()) * 100)));
  };
  // the thumb follows your finger or mouse; the columns do not snap meanwhile, so it does not jump back
  thumb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const s0 = boardEl.scrollLeft;
    const k = span() / Math.max(1, bar.clientWidth - thumb.offsetWidth);
    boardEl.style.scrollSnapType = 'none';
    thumb.classList.add('held');
    try { thumb.setPointerCapture(e.pointerId); } catch { /* a pointer made up by a test */ }
    const move = (ev) => { boardEl.scrollLeft = s0 + (ev.clientX - x0) * k; };
    const up = () => {
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', up);
      thumb.removeEventListener('pointercancel', up);
      thumb.classList.remove('held');
      boardEl.style.scrollSnapType = '';
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', up);
    thumb.addEventListener('pointercancel', up);
  });
  // a tap on the track: one board width toward it
  bar.addEventListener('pointerdown', (e) => {
    if (e.target !== bar) return;
    const r = thumb.getBoundingClientRect();
    boardEl.scrollBy({ left: (e.clientX < r.left ? -1 : 1) * boardEl.clientWidth * 0.9, behavior: 'smooth' });
  });
  boardEl.addEventListener('scroll', draw, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => { if (!boardEl.isConnected && bar.dataset.seen) { ro.disconnect(); return; } bar.dataset.seen = '1'; draw(); });
    ro.observe(boardEl);
    ro.observe(bar);
    new MutationObserver(() => draw()).observe(boardEl, { childList: true, subtree: true });
  }
  requestAnimationFrame(draw);
  return bar;
}

// ------------------------------------------------------------------ threads on the board (0.27.0)
// Point at a card (tap it once on a phone): lines to the cards on this board it is tied to, those cards stand out,
// the others step back; its neighbours in the red thread are joined in red. A second tap opens the card.
// For Python readers: an SVG lies over the whole board; drawing asks every card where it is on the screen
// (getBoundingClientRect) and joins the middles of their edges with a curve.
const SVGNS = 'http://www.w3.org/2000/svg';
function boardThreads(section, boardEl, p) {
  const overlay = document.createElementNS(SVGNS, 'svg');
  overlay.setAttribute('class', 'board-lines');
  overlay.setAttribute('aria-hidden', 'true');
  section.append(overlay);
  let lit = null;
  const cardOf = (slug) => boardEl.querySelector(`.board-card[data-slug="${CSS.escape(slug)}"]`);
  // the other cards of the board this one is tied to (both directions, every kind but "member of")
  const tiesOf = (slug) => {
    const g = graph();
    const here = new Set([...boardEl.querySelectorAll('.board-card')].map((el) => el.dataset.slug));
    const out = new Map();
    for (const e of g.out.get(slug) || []) if (e.kind !== 'member' && here.has(e.to)) out.set(e.to, e.kind);
    for (const e of g.in.get(slug) || []) if (e.kind !== 'member' && here.has(e.from) && !out.has(e.from)) out.set(e.from, e.kind);
    return out;
  };
  const draw = () => {
    overlay.replaceChildren();
    boardEl.querySelectorAll('.board-card.lit, .board-card.near, .board-card.far').forEach((el) => el.classList.remove('lit', 'near', 'far'));
    section.classList.toggle('threads-on', !!lit);
    if (!lit) return;
    const from = cardOf(lit);
    if (!from) { lit = null; section.classList.remove('threads-on'); return; }
    const box = section.getBoundingClientRect();
    overlay.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    // 0.33.8: lines stay inside the part of the board you see (before they ran over the steps beside the board to
    // cards scrolled out of view): only cards whose middle is in sight, and everything drawn is cut at its edges
    const bb = boardEl.getBoundingClientRect();
    const mainBox = boardEl.closest('.main')?.getBoundingClientRect() || bb;
    const clip = { left: Math.max(bb.left, mainBox.left), right: Math.min(bb.right, mainBox.right), top: Math.max(bb.top, mainBox.top), bottom: Math.min(bb.bottom, mainBox.bottom) };
    const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height }; };
    const a0 = rectOf(from);
    const visible = (r) => { const cx = r.x + r.w / 2 + box.left; const cy = r.y + r.h / 2 + box.top; return cx > clip.left && cx < clip.right && cy > clip.top - 400 && cy < clip.bottom + 400; };
    overlay.style.clipPath = `inset(${Math.max(0, clip.top - box.top)}px ${Math.max(0, box.right - clip.right)}px ${Math.max(0, box.bottom - clip.bottom)}px ${Math.max(0, clip.left - box.left)}px)`;
    const line = (b, cls, colour) => {
      // from the side of a that faces b to the side of b that faces a
      const right = b.x > a0.x + a0.w / 2;
      const sameCol = Math.abs(b.x - a0.x) < 20;
      const ax = sameCol ? a0.x + a0.w : right ? a0.x + a0.w : a0.x; const ay = a0.y + a0.h / 2;
      const bx = sameCol ? b.x + b.w : right ? b.x : b.x + b.w; const by = b.y + b.h / 2;
      const bulge = sameCol ? 46 + Math.min(80, Math.abs(by - ay) * 0.15) : (bx - ax) * 0.45;
      const d = `M${ax.toFixed(1)},${ay.toFixed(1)} C${(ax + bulge).toFixed(1)},${ay.toFixed(1)} ${(bx - (sameCol ? -bulge : bulge)).toFixed(1)},${by.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', cls);
      if (colour) path.style.stroke = colour;
      overlay.append(path);
      for (const [x, y] of [[ax, ay], [bx, by]]) {
        const dot = document.createElementNS(SVGNS, 'circle');
        dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', y.toFixed(1)); dot.setAttribute('r', '3.2');
        dot.setAttribute('class', `${cls}-dot`);
        if (colour) dot.style.fill = colour;
        overlay.append(dot);
      }
    };
    from.classList.add('lit');
    const ties = tiesOf(lit);
    for (const el of boardEl.querySelectorAll('.board-card')) if (el !== from) el.classList.add(ties.has(el.dataset.slug) ? 'near' : 'far');
    for (const [slug, kind] of ties) {
      const el = cardOf(slug);
      if (!el) continue;
      const r = rectOf(el);
      if (visible(r)) line(r, `board-line k-${kind}`, colourVar(typeColour(el.dataset.type)));
    }
    // the red threads you show (0.48.1: each in its colour): to the card before and the card after
    for (const th of shownThreads(p)) {
      const i = th.cards.indexOf(lit);
      if (i < 0) continue;
      for (const s of [th.cards[i - 1], th.cards[i + 1]]) {
        const el = s && cardOf(s);
        if (!el) continue;
        el.classList.remove('far');
        el.classList.add('near');
        const r = rectOf(el);
        if (visible(r)) line(r, 'board-red', th.id === 'main' ? null : threadCss(p, th.id));
      }
    }
  };
  const light = (slug) => { if (slug === lit) return; lit = slug; draw(); };
  let touch = false;
  boardEl.addEventListener('pointerdown', (e) => { touch = e.pointerType !== 'mouse'; }, true);
  boardEl.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || document.body.classList.contains('dragging-now')) return;
    const card = e.target.closest('.board-card');
    if (card) light(card.dataset.slug);
  });
  section.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') light(null); });
  // a phone: the first tap on a card with ties lights them up, the second one opens it
  boardEl.addEventListener('click', (e) => {
    const card = e.target.closest('.board-card');
    if (!touch || !card || e.target.closest('button')) return;
    const slug = card.dataset.slug;
    if (lit === slug) return;
    const has = tiesOf(slug).size || shownThreads(p).some((th) => th.cards.includes(slug));
    if (!has) return;
    e.preventDefault();
    light(slug);
  }, true);
  document.addEventListener('pointerdown', function off(e) {
    if (!section.isConnected) { document.removeEventListener('pointerdown', off, true); return; }
    if (lit && !e.target.closest?.('.board-card')) light(null);
  }, true);
  boardEl.addEventListener('scroll', () => { if (lit) draw(); }, { passive: true });
  // a link drawn elsewhere: the lines follow
  const stop = onRelationsChange(() => { if (!section.isConnected) { stop(); return; } if (lit) draw(); });
}

function cardRow(n, index, s, p, ctx, lang) {
  const { path, redraw } = ctx;
  const pinned = p.pins.includes(n.slug);
  const rm = h('button', { type: 'button', class: 'icon-btn small member-rm no-drag', title: t('project.takeOut'), 'aria-label': `${t('project.takeOut')}: ${nodeTitle(n, lang)}`, html: icon('close') });
  rm.addEventListener('click', async (e) => { e.preventDefault(); await removeFromProject(path, n.slug); redraw(); });
  const pin = h('button', { type: 'button', class: `icon-btn small member-pin no-drag${pinned ? ' on' : ''}`, title: t(pinned ? 'board.unpin' : 'board.pin'), 'aria-label': t(pinned ? 'board.unpin' : 'board.pin'), 'aria-pressed': String(pinned), html: icon('bookmark') });
  pin.addEventListener('click', async (e) => {
    e.preventDefault();
    await setPinned(path, n.slug);
    if (!pinned && !widgetsOf(p).includes('pins')) await setWidgets(path, [...widgetsOf(p), 'pins']);
    redraw();
  });
  let li;
  if (n.type === 'research' && !n.crawl && !n.pdfInbox) {
    // a folder from before 0.16.0: one tap moves its works and notes into the project, the folder goes
    const take = h('button', { type: 'button', class: 'btn small member-dissolve no-drag', title: t('project.dissolve.hint') }, iconEl('check'), h('span', { text: t('project.dissolve') }));
    take.addEventListener('click', async () => {
      take.disabled = true;
      try { await dissolveFolder(n.path, path); toast(t('research.adopted', { project: p.title }), 'ok'); } catch (e) { console.warn(e); toast(t('create.failed'), 'error', 5000); }
      redraw();
    });
    li = h('li', { class: 'member member-old board-card', dataset: { slug: n.slug, type: n.type } }, h('a', { class: 'member-main', href: nodeHref(n.path) }, typeTile(n.type, 'small'),
      h('span', { class: 'member-text' }, h('span', { class: 'member-title', text: nodeTitle(n, lang) }), h('span', { class: 'muted small member-lead', text: t('project.oldFolder', { n: n.clips.length }) }))), take);
  } else {
    const lead = n.type === 'research' ? t('research.kept', { n: n.clips.length }) : n.type === 'note' ? `${typeLabel('note')}${n.at ? `, ${new Date(n.at).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB')}` : ''}` : nodeLead(n, lang) || typeLabel(n.type);
    const read = n.type === 'clip' && p.read.includes(n.slug) ? h('span', { class: 'board-read', title: t('reading.read'), html: icon('check') }) : null;
    // its place in the red thread (0.27.0)
    // 0.48.1: one number for each thread you show that holds the card, in the thread's colour
    const nums = shownThreads(p).map((th) => ({ th, step: th.cards.indexOf(n.slug) })).filter((x) => x.step >= 0);
    const num = nums.length ? h('span', { class: 'board-thread-nums' }, ...nums.map(({ th, step }) => h('span', { class: 'board-thread-num', dataset: { thread: th.id }, style: th.id === 'main' ? {} : { background: threadCss(p, th.id) },
      title: `${threadName(p, th)}: ${t('board.thread.n', { n: step + 1 })}`, 'aria-label': `${threadName(p, th)}: ${t('board.thread.n', { n: step + 1 })}`, text: String(step + 1) }))) : null;
    li = h('li', { class: `member board-card type-${n.type}`, dataset: { slug: n.slug, type: n.type } }, num, h('a', { class: 'member-main', href: nodeHref(n.path) }, typeTile(n.type, 'small'),
      h('span', { class: 'member-text' }, h('span', { class: 'member-title', text: nodeTitle(n, lang) }), h('span', { class: 'muted small member-lead', text: lead }))), read, pin, rm);
  }
  draggable(li, { data: { kind: 'card', slug: n.slug, project: path }, label: nodeTitle(n, lang) });
  dropZone(li, {
    accept: (x) => x.kind === 'card' && x.project === path && x.slug !== n.slug,
    place: (x, e, el) => upper(e, el),
    drop: async (x, place) => { if (await placeItem(path, x.slug, s.id, place === 'before' ? index : index + 1)) redraw(); },
  });
  return li;
}

// "Ausrichten" on the board (0.34.0): the cards of the sections (all, or ids) in the order of the red thread, with Undo
async function alignBoard(p, ctx, ids = []) {
  const { path, redraw } = ctx;
  if (!p.thread?.length) { toast(t('board.align.none'), 'info', 5000); return; }
  const was = Object.fromEntries(Object.entries(p.board || {}).map(([k, v]) => [k, [...v]]));
  if (!(await orderByThread(path, ids))) { toast(t('board.align.same'), 'info'); return; }
  toast(t('board.aligned'), 'ok', 6000, { label: t('delete.undo'), run: async () => {
    for (const sec of sectionsOf(p)) {
      const list = was[sec.id];
      if (!list) continue;
      for (let i = 0; i < list.length; i++) await placeItem(path, list[i], sec.id, i);
    }
    redraw();
  } });
  redraw();
}

async function sectionMenu(p, s, secs, ctx) {
  const { path, redraw } = ctx;
  const sibs = secs.filter((x) => (x.parent || '') === (s.parent || ''));
  const si = sibs.indexOf(s);
  const depth = depthOfSection(secs, s.id);
  const own = new Set([s.id, ...sectionTree(secs, s.id)]);
  const homes = secs.filter((x) => !own.has(x.id) && x.id !== s.parent && depthOfSection(secs, x.id) < 2);
  const pick = await actionSheet(sectionTitle(s), [
    { label: t('board.section.rename'), value: 'rename', icon: 'edit' },
    { label: t('board.section.colour'), value: 'colour', icon: 'palette' },
    ...(p.thread?.length ? [{ label: t('board.align.section'), value: 'align', icon: 'format' }] : []),
    ...(si > 1 ? [{ label: t('board.section.first'), value: 'first', icon: 'arrowLeft' }] : []),
    { label: t('board.section.left'), value: 'left', icon: 'arrowLeft', disabled: si === 0 },
    { label: t('board.section.right'), value: 'right', icon: 'arrowRight', disabled: si === sibs.length - 1 },
    '-',
    ...(depth < 2 ? [{ label: t('board.sub.new'), value: 'sub', icon: 'plus' }] : []),
    ...(homes.length ? [{ label: t('board.sub.into'), value: 'into', icon: 'blocks' }] : []),
    ...(s.parent ? [{ label: t('board.sub.out'), value: 'out', icon: 'arrowUp' }] : []),
    '-',
    { label: t('board.section.delete'), value: 'delete', icon: 'trash', danger: true, disabled: secs.length < 2 },
  ]);
  const idx = (id) => secs.findIndex((x) => x.id === id);
  const afterTree = (id) => Math.max(...[id, ...sectionTree(secs, id)].map(idx)) + 1;
  if (pick === 'align') { await alignBoard(p, ctx, [s.id, ...sectionTree(secs, s.id)]); return; }
  if (pick === 'rename') {
    const v = await promptDialog(t('board.section.rename'), { value: sectionTitle(s), validate: (x) => (x.trim() ? '' : t('project.needTitle')) });
    if (v == null || v.trim() === sectionTitle(s)) return;
    if (await updateSection(path, s.id, { title: v })) { toast(t('board.section.renamed', { title: v.trim() }), 'ok'); redraw(); }
    else toast(t('board.section.renameFailed'), 'error', 6000);
  } else if (pick === 'colour') {
    const c = await actionSheet(t('board.section.colour'), SECTION_COLOURS.map((id) => ({ label: t(`colour.${id}`), value: id, icon: 'dot', color: COLOUR_HEX[id] })));
    if (c && await updateSection(path, s.id, { color: c })) redraw();
  } else if (pick === 'first') {
    if (await moveSectionTo(path, s.id, idx(sibs[0].id))) redraw();
  } else if (pick === 'left' || pick === 'right') {
    if (await moveSectionTo(path, s.id, pick === 'left' ? idx(sibs[si - 1].id) : afterTree(sibs[si + 1].id))) redraw();
  } else if (pick === 'sub') {
    const v = await promptDialog(t('board.sub.new'), { label: t('board.section.name'), validate: (x) => (x.trim() ? '' : t('project.needTitle')) });
    if (v && await addSection(path, v, s.color, s.id)) redraw();
  } else if (pick === 'into') {
    const to = await actionSheet(t('board.sub.into'), homes.map((x) => ({ label: sectionTitle(x), value: x.id, icon: 'dot', color: COLOUR_HEX[x.color] })));
    if (to && await setSectionParent(path, s.id, to)) redraw();
  } else if (pick === 'out') {
    const up = secs.find((x) => x.id === s.parent);
    if (await setSectionParent(path, s.id, up?.parent || '')) redraw();
  } else if (pick === 'delete') {
    if (!(await confirmDialog(t('board.section.delete'), t('board.section.delete.confirm', { title: sectionTitle(s), n: s.items.length }), { okLabel: t('board.section.delete'), danger: true }))) return;
    if (await removeSection(path, s.id)) redraw();
  }
}

async function addToSection(p, s, ctx) {
  const { path, redraw } = ctx;
  const pick = await actionSheet(sectionTitle(s), [
    { label: t('board.add.note'), value: 'note', icon: 'edit' },
    { label: t('project.fromKnowledge.btn'), value: 'know', icon: 'search' },
  ]);
  if (pick === 'note') {
    const v = await promptDialog(t('board.add.note'), { label: t('project.quick') });
    if (!v || !v.trim()) return;
    const made = await capture(v, { project: path });
    await placeItem(path, made.slice(made.lastIndexOf('/') + 1).replace(/\.md$/, ''), s.id, -1);
    redraw();
  } else if (pick === 'know') knowledgePicker(p, ctx, s);
}

// What your knowledge already has on the project: search, one tap adds it (into a section, if one was chosen).
function knowledgePicker(p, ctx, section = null) {
  const { path, redraw } = ctx;
  const lang = getLang();
  const input = h('input', { class: 'field', type: 'search', placeholder: t('project.fromKnowledge'), 'aria-label': t('project.fromKnowledge'), autocapitalize: 'off', spellcheck: 'false' });
  const list = h('ul', { class: 'members suggestions' });
  const has = new Set(p.links);
  const bar = filterBar({ place: 'pick', once: true, onChange: () => draw() });   // 0.52.0
  let changed = false;
  const draw = () => {
    const query = input.value.trim() || `${p.title} ${p.goal}`.trim();
    const { hits } = bar.find(query, { limit: 12, filter: (n) => n && !n.conflict && n.type !== 'project' && !has.has(n.slug) && !(n.type === 'clip' && n.run) && n.path !== path });
    list.replaceChildren(...(hits.length ? hits.map((n) => {
      const add = h('button', { type: 'button', class: 'btn small member-add', 'aria-label': `${t('project.add')}: ${nodeTitle(n, lang)}` }, iconEl('plus'), h('span', { text: t('project.add') }));
      add.addEventListener('click', async () => {
        add.disabled = true;
        await addToProject(path, [n.slug]);
        if (section) await placeItem(path, n.slug, section.id, -1);
        has.add(n.slug);
        changed = true;
        add.replaceChildren(iconEl('check'), h('span', { text: t('project.added') }));
      });
      return h('li', { class: 'member' }, h('span', { class: 'member-main' }, typeTile(n.type, 'small'),
        h('span', { class: 'member-text' }, h('span', { class: 'member-title', text: nodeTitle(n, lang) }), h('span', { class: 'muted small member-lead', text: typeLabel(n.type) }))), add);
    }) : [h('li', {}, bar.none(t(input.value.trim() ? 'project.fromKnowledge.none' : 'project.fromKnowledge.empty')))]));
  };
  input.addEventListener('input', debounce(draw, 150));
  draw();
  modal({ title: section ? t('board.add.into', { section: sectionTitle(section) }) : t('project.fits'), body: h('div', { class: 'project-suggest' }, input, bar.el, list), actions: [{ label: t('action.close'), value: true, kind: 'primary' }], onOpen: () => setTimeout(() => input.focus(), 60) })
    .then(() => { if (changed) redraw(); });
}

// ------------------------------------------------------------------ widgets
// The project's widgets in the shared frame (widget-frame.js): the ones Toollib brings (WIDGET_BODY below) and
// building blocks you put together (widget-blocks.js), kept in the project file.
// 0.33.0: arranged like Heute (×, corner, tray, long press); whether a project is being arranged stays while it redraws
const arrangingIn = new Set();

// The body of one of the project's own widgets, for the control panel on Start (timer, date).
export const projectWidgetBody = (id, p, ctx) => WIDGET_BODY[id]?.(p, projectNodes(p.links), ctx) || null;
// One widget of a project as the frame draws it: { kind, title, icon, body, editable, hasContent } or null. Also for
// the "Project" tab beside the page you write (0.29.0, library-view.js).
export function projectWidgetView(id, p, ctx, members = projectNodes(p.links)) {
  const { path, go } = ctx;
  const block = p.blocks?.get(id);
  if (block) {
    const body = blockBody(block, { go, focus: nodeByPath(path), draftKey: `${path}#${id}`, saveContent: (text, base) => saveProjectBlockContent(path, id, text, base) });
    return body && { kind: `block-${block.kind}`, title: blockTitle(block), icon: BLOCK_ICON[block.kind], body, editable: true, hasContent: blockHasContent(block) };
  }
  const body = WIDGET_BODY[id]?.(p, members, ctx);
  return body && { kind: id, title: t(`widget.${id}`), icon: WIDGET_ICON[id], body };
}

const WIDGET_BODY = {
  // next steps with their lights: tick, change the light, remove, add; the field keeps the focus (steps-ui.js)
  steps(p, members, ctx) {
    return stepsEditor(p, ctx);
  },

  // "Weiterkommen" (0.30.0): the path the project walks, and what your knowledge has for its next step and its goal;
  // a field for what you are stuck on (problem-ui.js)
  ahead(p, members, ctx) {
    return aheadBody(p, ctx);
  },

  // the works of the project: read or not yet, read them from here
  reading(p, members, ctx) {
    const { path, go, redraw } = ctx;
    const works = projectWorks(p).clips;
    if (!works.length) return h('p', { class: 'muted small', text: t('reading.none') });
    const done = works.filter((w) => p.read.includes(w.slug)).length;
    const bar = h('span', { class: 'meter reading-meter' }, h('span', { style: { width: `${Math.round((done / works.length) * 100)}%` } }));
    const list = h('ul', { class: 'reading-list' }, ...works.sort((a, b) => Number(p.read.includes(a.slug)) - Number(p.read.includes(b.slug))).map((w) => {
      const read = p.read.includes(w.slug);
      const box = h('input', { type: 'checkbox', checked: read ? true : null, 'aria-label': `${t('reading.read')}: ${w.title}` });
      box.addEventListener('change', async () => { await setRead(path, w.slug, box.checked); redraw(); });
      const open = h('button', { type: 'button', class: 'icon-btn small reading-open', title: t('research.read'), 'aria-label': `${t('research.read')}: ${w.title}`, html: icon('book') });
      open.addEventListener('click', () => { savePref('research.read', w.path); savePref('research.readFrom', nodeHref(path)); go('#/m/scraper'); });
      return h('li', { class: read ? 'read' : '' }, h('label', {}, box, h('span', { class: 'reading-title', text: w.title })), open);
    }));
    return h('div', {}, h('div', { class: 'reading-progress small' }, h('span', { text: t('reading.progress', { n: done, of: works.length }) }), bar), list);
  },

  // pinned cards and snippets, readable at a glance: the formula set, the code to copy
  pins(p, members, ctx) {
    const { path, redraw } = ctx;
    const nodes = p.pins.map((s) => nodeBySlug(s)).filter(Boolean);
    const box = h('div', { class: 'pins' });
    if (!nodes.length) box.append(h('p', { class: 'muted small', text: t('pins.none') }));
    for (const n of nodes) {
      const body = h('div', { class: 'pin-body' });
      const unpin = h('button', { type: 'button', class: 'icon-btn small', title: t('board.unpin'), 'aria-label': t('board.unpin'), html: icon('close') });
      unpin.addEventListener('click', async () => { await setPinned(path, n.slug, false); redraw(); });
      box.append(h('article', { class: 'pin' }, h('div', { class: 'pin-head' }, typeTile(n.type, 'small'), h('a', { href: nodeHref(n.path), class: 'pin-title', text: nodeTitle(n) }), unpin), body));
      if (n.code) {
        const copy = h('button', { type: 'button', class: 'btn small', onclick: async () => { const ok = await copyText(n.code); toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error'); } }, iconEl('copy'), h('span', { text: t('node.copy') }));
        body.append(h('pre', { class: 'pin-code' }, h('code', { text: n.code.split('\n').slice(0, 8).join('\n') })), copy);
      } else {
        getNode(n.path).then((node) => {
          const tex = node ? firstFormula(node.body) || (node.body.match(/\$([^$\n]+)\$/) || [])[1] : '';
          if (tex) body.append(typeset(h('div', { class: 'pin-tex' }), tex, true));
          else body.append(h('p', { class: 'muted small', text: nodeLead(n, getLang()) }));
        }).catch(() => {});
      }
    }
    const add = h('button', { type: 'button', class: 'btn small' }, iconEl('bookmark'), h('span', { text: t('pins.add') }));
    add.addEventListener('click', () => pinPicker(p, ctx));
    // 0.47.1 (ENTE 10.12.: "Bei Pin: möchte auch neu etwas erstellen können, was direkt gepinnt ist")
    const fresh = h('button', { type: 'button', class: 'btn small pins-new' }, iconEl('plus'), h('span', { text: t('pins.new') }));
    fresh.addEventListener('click', () => pinFresh(p, ctx));
    box.append(h('div', { class: 'btn-row pins-actions' }, add, fresh));
    return box;
  },

  // a scratch pad that calculates: "m = 9.11e-31", "v = 2e6", "m v^2 / 2" → the result beside each line
  calc(p, members, ctx) {
    const { path } = ctx;
    const area = h('textarea', { class: 'field code-edit calc-text', rows: '6', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', placeholder: 'c = 2.998e8\nm = 9.109e-31\nm c^2', 'aria-label': t('widget.calc') });
    const pad = keepText({ key: `${path}#calc`, file: p.calc, clean: cleanPart, store: (text, base) => saveCalc(path, text, base), set: (v) => { setField(area, v); draw(); } });
    area.value = pad.text;
    const out = h('ol', { class: 'calc-out', 'aria-live': 'polite' });
    const status = h('span', { class: 'muted small' });
    const draw = () => out.replaceChildren(...calcLines(area.value).map((r) => h('li', { class: r.error ? 'err' : r.name ? 'def' : '', title: r.error || '' }, r.text)));
    const store = async () => showSaved(status, await pad.save());
    const save = debounce(store, 1200);
    area.addEventListener('input', () => { pad.input(area.value); draw(); status.textContent = ''; save(); });
    draw();
    if (pad.restored) store();
    return h('div', {}, pad.restored ? draftLine(() => pad.discard()) : null, h('div', { class: 'calc' }, area, out), h('p', { class: 'muted small calc-hint' }, h('span', { text: t('calc.hint') }), ' ', status));
  },

  // a focus timer (0.40.5): the focus garden — its session here, start with this project, its plants
  timer(p, members, ctx) { return growWidget(p, ctx); },

  // a date the project works towards, with the days left
  due(p, members, ctx) {
    const { path, redraw } = ctx;
    const box = h('div', { class: 'due' });
    if (p.due) {
      const days = Math.round((new Date(`${p.due}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
      box.classList.toggle('soon', days <= 3);
      box.append(h('div', { class: 'due-days' }, days === 0 ? h('b', { text: t('due.today') }) : [h('b', { text: String(Math.abs(days)) }), h('span', { text: t(days < 0 ? 'due.ago' : days === 1 ? 'due.day' : 'due.days') })]),
        h('p', { class: 'small', text: `${p.dueWhat ? `${p.dueWhat} · ` : ''}${new Date(`${p.due}T00:00:00`).toLocaleDateString(getLang() === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium' })}` }));
    } else box.append(h('p', { class: 'muted small', text: t('due.none') }));
    const edit = h('button', { type: 'button', class: 'btn small due-edit' }, iconEl('edit'), h('span', { text: t(p.due ? 'due.change' : 'due.set') }));
    edit.addEventListener('click', () => editProjectDue(p, path, redraw));
    box.append(edit);
    return box;
  },

  // links to the outside: the repository, the Overleaf project, a course page
  links(p, members, ctx) {
    const { path, redraw } = ctx;
    const list = h('ul', { class: 'links-list' }, ...p.links2.map((l, i) => {
      const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': `${t('action.remove')}: ${l.title}`, html: icon('close') });
      rm.addEventListener('click', async () => { await removeLink(path, i); redraw(); });
      return h('li', {}, iconEl('external'), h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.title }), rm);
    }));
    const url = h('input', { class: 'field links-url', type: 'text', placeholder: 'https://…', 'aria-label': t('links.url'), inputmode: 'url', autocapitalize: 'off' });
    const title = h('input', { class: 'field links-title', type: 'text', placeholder: t('links.title'), 'aria-label': t('links.title') });
    const add = async () => {
      const u = url.value.trim();
      if (!/^https?:\/\/\S+$/.test(u)) { toast(t('links.bad'), 'error'); return; }
      if (await addLink(path, title.value, u)) redraw();
    };
    for (const f of [url, title]) f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    return h('div', {}, p.links2.length ? list : h('p', { class: 'muted small', text: t('links.none') }), h('div', { class: 'links-add' }, url, title, h('button', { type: 'button', class: 'btn small', onclick: add }, iconEl('plus'))));
  },

  // the pages you write in the project, by chapter
  pages(p, members, ctx) {
    const { path, go } = ctx;
    const lang = getLang();
    const lib = members.find((n) => n.type === 'library');
    const box = h('div', { class: 'project-pages' });
    const write = h('button', { type: 'button', class: 'btn small', onclick: () => openWriting(path, { go }) }, iconEl('file'), h('span', { text: t('project.write') }));
    if (!lib) { box.append(h('p', { class: 'muted small', text: t('project.pages.empty') }), write); return box; }
    loadLibrary(lib.path).then((l) => {
      const chapters = l.chapters.filter((c) => c.pages.length);
      if (!chapters.length) { box.replaceChildren(h('p', { class: 'muted small', text: t('project.pages.empty') }), write); return; }
      box.replaceChildren(...chapters.map((c) => h('div', { class: 'project-chapter' },
        h('span', { class: 'muted small project-chapter-title', text: c.title }),
        h('ul', { class: 'members' }, c.pages.map((slug) => {
          const d = allNodes().find((x) => x.slug === slug && x.type === 'page');
          return d ? h('li', { class: 'member' }, h('button', { type: 'button', class: 'member-main project-page', onclick: () => openWriting(path, { page: d.path, go }) }, typeTile('page', 'small'),
            h('span', { class: 'member-text' }, h('span', { class: 'member-title', text: nodeTitle(d, lang) })))) : null;
        }).filter(Boolean)))), write);
    }).catch(() => {});
    return box;
  },

  // free notes of the project
  notes(p, members, ctx) {
    const { path } = ctx;
    const notes = h('textarea', { class: 'field project-notes', rows: '5', placeholder: t('project.notesHint'), 'aria-label': t('project.notes') });
    const own = keepText({ key: `${path}#notes`, file: p.notes, clean: (s) => cleanPart(s, keepNotes), store: (text, base) => saveProjectNotes(path, text, base), set: (v) => setField(notes, v) });
    notes.value = own.text;
    const saved = h('span', { class: 'muted small' });
    const save = async () => showSaved(saved, await own.save());
    const later = debounce(save, 1200);
    notes.addEventListener('input', () => { own.input(notes.value); saved.textContent = ''; later(); });
    notes.addEventListener('blur', () => { later.cancel?.(); save(); });
    if (own.restored) save();
    return h('div', { class: 'project-notes-box' }, own.restored ? draftLine(() => own.discard()) : null, notes, saved);
  },
};

// The lines of the scratch pad: definitions (name = expression) carry on to the lines below.
export function calcLines(text) {
  const env = Object.create(null);
  const fmt = (v) => (!Number.isFinite(v) ? String(v) : Math.abs(v) !== 0 && (Math.abs(v) >= 1e6 || Math.abs(v) < 1e-3) ? v.toExponential(6).replace(/\.?0+e/, 'e').replace('e+', 'e') : String(+v.toPrecision(8)));
  return String(text).split('\n').map((raw) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return { text: '' };
    const m = line.match(/^([a-zA-Zα-ω_][\wα-ω]*)\s*=\s*(.+)$/);
    const expr = m ? m[2] : line;
    try {
      const names = Object.keys(env);
      const v = compile(expr, names)(...names.map((k) => env[k]));
      if (m) env[m[1]] = v;
      return { text: m ? `${m[1]} = ${fmt(v)}` : `= ${fmt(v)}`, name: m ? m[1] : '' };
    } catch (e) {
      return { text: '?', error: String(e.message || e) };
    }
  });
}

// Something new that is pinned here at once: a card or a note (you stay on the project), or a snippet (pinned once
// you save it in the snippet form).
async function pinFresh(p, ctx) {
  const { path, go, redraw } = ctx;
  const kind = await actionSheet(t('pins.new.title'), [
    { label: t('pins.new.card'), detail: t('pins.new.card.hint'), value: 'card', icon: 'vars' },
    { label: t('pins.new.note'), detail: t('pins.new.note.hint'), value: 'note', icon: 'edit' },
    { label: t('pins.new.snippet'), detail: t('pins.new.snippet.hint'), value: 'snippet', icon: 'code' },
  ]);
  if (!kind) return;
  const slugOf = (x) => x.slice(x.lastIndexOf('/') + 1).replace(/\.md$/, '');
  const pin = async (made) => {
    if (!made) { routeNextTo(null); return; }
    await pinNew(path, slugOf(made));
    toast(t('pins.pinned', { project: p.title }), 'ok');
    redraw();
  };
  if (kind === 'card') { routeNextTo(path); await pin(await newCard({ go: () => {} })); }
  else if (kind === 'note') await pin(await newNote({ project: path }));
  else { routeNextTo(path); pinNext(path, ['snippet']); newSnippet({ go }); }
}

function pinPicker(p, ctx) {
  const { path, redraw } = ctx;
  const input = h('input', { class: 'field', type: 'search', placeholder: t('pins.search'), 'aria-label': t('pins.search'), autocapitalize: 'off', spellcheck: 'false' });
  const list = h('ul', { class: 'members' });
  const bar = filterBar({ place: 'pick', once: true, onChange: () => draw() });   // 0.52.0
  let changed = false;
  const draw = () => {
    const q = input.value.trim();
    const own = projectNodes(p.links).filter((n) => ['formula', 'definition', 'theorem', 'term', 'snippet', 'convention', 'recipe'].includes(n.type) && !p.pins.includes(n.slug));
    // without words: the cards of the project; a filter alone looks through everything
    const found = bar.find(q, { limit: 12, filter: (n) => n && !n.conflict && !p.pins.includes(n.slug) && n.type !== 'project' });
    const hits = q || found.on ? found.hits : own.slice(0, 12);
    list.replaceChildren(...(hits.length ? hits.map((n) => {
      const b = h('button', { type: 'button', class: 'btn small' }, iconEl('bookmark'), h('span', { text: t('board.pin') }));
      b.addEventListener('click', async () => { b.disabled = true; await addToProject(path, [n.slug]); await setPinned(path, n.slug, true); p.pins.push(n.slug); changed = true; b.replaceChildren(iconEl('check')); });
      return h('li', { class: 'member' }, h('span', { class: 'member-main' }, typeTile(n.type, 'small'), h('span', { class: 'member-text' }, h('span', { class: 'member-title', text: nodeTitle(n) }), h('span', { class: 'muted small member-lead', text: typeLabel(n.type) }))), b);
    }) : [h('li', {}, bar.none(t('project.fromKnowledge.none')))]));
  };
  input.addEventListener('input', debounce(draw, 150));
  draw();
  modal({ title: t('pins.add'), body: h('div', {}, input, bar.el, list), actions: [{ label: t('action.close'), value: true, kind: 'primary' }], onOpen: () => setTimeout(() => input.focus(), 60) }).then(() => { if (changed) redraw(); });
}

// ------------------------------------------------------------------ the drawer: the project in focus, from anywhere
// current: the path of the node on screen, if any; it can go into a section with one tap.
export async function openProjectDrawer({ go, current = '' } = {}) {
  const d = focusProject();
  if (!d) { go('#/m/projects'); return; }
  let p;
  try { p = await loadProject(d.path); } catch { go(nodeHref(d.path)); return; }
  const lang = getLang();
  const body = h('div', { class: 'drawer' });
  const sheet = openSheet(d.title, body, { onClose: () => {} });
  sheet.sheet.classList.add('project-drawer');
  const draw = async () => {
    p = await loadProject(d.path);
    const secs = boardOf(p);
    const node = current ? nodeByPath(current) : null;
    const open = h('button', { type: 'button', class: 'btn small primary drawer-open', onclick: () => { sheet.close(); go(nodeHref(d.path)); } }, iconEl('target'), h('span', { text: t('drawer.open') }));
    const next = nextUp(p.steps);
    const parts = [h('div', { class: 'drawer-top' }, next ? h('p', { class: 'small' }, h('span', { class: 'muted', text: `${t('project.next')} ` }), h('span', { text: next.text })) : h('span'), open)];
    if (node && node.type !== 'project' && node.path !== d.path) {
      const inIt = p.links.includes(node.slug);
      const row = h('div', { class: 'drawer-here' }, h('p', { class: 'small', text: t(inIt ? 'drawer.move' : 'drawer.take', { title: nodeTitle(node, lang) }) }),
        h('div', { class: 'chips' }, ...secs.map((s) => {
          const c = h('button', { type: 'button', class: 'chip drawer-sec' }, h('span', { class: 'board-dot' }), h('span', { text: sectionTitle(s) }));
          paintSection(c, s.color);
          c.addEventListener('click', async () => {
            if (!inIt) await addToProject(d.path, [node.slug]);
            await placeItem(d.path, node.slug, s.id, -1);
            toast(t('drawer.done', { section: sectionTitle(s) }), 'ok');
            draw();
          });
          return c;
        })));
      parts.push(row);
    }
    for (const s of secs) {
      const col = h('section', { class: 'drawer-col' }, h('h3', {}, h('span', { class: 'board-dot' }), h('span', { text: sectionTitle(s) }), h('span', { class: 'count', text: String(s.items.length) })),
        h('ul', { class: 'drawer-items' }, ...s.items.slice(0, 8).map((n) => h('li', {}, h('a', { href: nodeHref(n.path), onclick: () => sheet.close() }, typeTile(n.type, 'small'), h('span', { text: nodeTitle(n, lang) })))),
          ...(s.items.length > 8 ? [h('li', { class: 'muted small', text: t('drawer.more', { n: s.items.length - 8 }) })] : [])));
      paintSection(col, s.color);
      parts.push(col);
    }
    body.replaceChildren(...parts);
  };
  await draw();
}
