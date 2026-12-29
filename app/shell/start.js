// Start (0.15.0; a board of your own since 0.28.0). At the top, fixed: the question and the ways to answer it
// (search, and everything you can create), and since 0.30.0 "Problem zuerst": what you want to solve, with suggestions,
// one small step and ideas by theme (problem-ui.js). Below: your widgets, which you choose, order, make wide and take away,
// kept in start.md in your knowledge (start-store.js), so the Mac and the iPhone show the same:
//   pult      the control panel: the projects in focus, priority 1 open (pult.js)
//   resume    where you left off
//   inbox     quick notes and what waits in the inbox
//   projects  your other projects
//   tools     your tools
//   and building blocks you put together (a list from a search, a note, a checklist, links, a piece of the network,
//   a countdown; widget-blocks.js).
// At the bottom: the knowledge, the sync, installing.
// 0.32.0 (Loom, "Heute"): the date and a greeting on top, the light on the project in focus (focusCard), Loom's card.
// 0.33.0: everything below the head is a widget (focus, loom, problem, step, themes, bench join the others) and
// "Anordnen" arranges them like a phone's home screen (widget-frame.js: ×, corner, tray, long press; Esc ends it).
//
// For Python readers: renderStart draws the fixed parts at once and the board from the last start it read (cache),
// then reads start.md again and draws the board anew if something changed; every change to the board writes the file
// and draws again (start-store.js onStartChange).
import { follow, onKeyDown } from '../services/follow.js';
import { forestStage } from './forest-scene.js';
import { h, toast, savePref, loadPref, redrawInPlace } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { PLANNED, READY, paintAccent } from './modules.js';
import { indexState, nodeByPath } from '../services/search.js';
import { isConfigured, knowledgeStats, syncState } from '../services/sync.js';
import { isStandalone, platform } from '../services/pwa.js';
import { focusList, focusProject, onFocusChange, projects, setFocus } from '../services/projects.js';
import { focusRows, openFocusSheet } from './focus-ui.js';
import { capture, inbox } from '../services/notes.js';
import { dictateButton } from './dictate.js';
import { trail } from '../services/trail.js';
import { newBlockId } from '../services/widget-store.js';
import {
  DEFAULT_START, DEFAULT_THEMES, START_WIDGETS, addStartBlock, cachedStart, loadStart, onStartChange, removeStartWidget, restoreStartWidget, saveStartBlock, saveStartContent, setPult, setStartLayout,
  setStartThemes, setStartWidgets, startSnapshot, restoreOldOrder,
} from '../services/start-store.js';
import { problemBox } from './problem-ui.js';
import { nodeHref, nodeTitle, typeLabel, typeTile } from './node-view.js';
import { paintProject, ringText } from './projects-view.js';
import { conflictActions } from './conflict-actions.js';
import { formatTime, syncButton } from './views.js';
import { widgetGrid } from './widget-frame.js';
import { BLOCK_ICON, blockBody, blockChoices, blockHasContent, blockTitle, editBlock } from './widget-blocks.js';
import { pultProjects, pultWidget } from './pult.js';
import { benchStrip, loomWidget } from './loom.js';
import { growStartWidget, forestStartWidget } from './grow-ui.js';
import { deadlinesWidget } from './deadlines.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const originalOf = (copy) => copy.replace(/\.conflict-[a-z0-9-]+(\.[^./]+)?$/, '$1');
const ICON = { due: 'calendar', pult: 'target', resume: 'history', inbox: 'inbox', projects: 'folder', tools: 'blocks', focus: 'target', loom: 'sparkle', problem: 'route', step: 'play', themes: 'sparkle', bench: 'edit', grow: 'leaf', forest: 'leaf' };
// widgets that bring their own surface (no frame; the head shows only while you arrange)
const BARE = new Set(['focus', 'loom', 'problem', 'step', 'themes', 'bench']);

function greeting() {
  const hr = new Date().getHours();
  return t(hr < 5 ? 'start.night' : hr < 11 ? 'start.morning' : hr < 18 ? 'start.day' : 'start.evening');
}

// 0.48.0.1 (ENTE 11.12.: "Bei der Einkaufsliste springe ich immer noch nach oben"): a widget that saves its own content
// (checklist, note) has already drawn itself; the board then only takes note of it instead of drawing everything anew
// 0.56.5: it takes note of exactly the content that widget wrote. Before, it looked away for 0.6 seconds, and what a sync
// brought in that time was never shown.
let ownSaves = 0;
const ownSaved = new Set();
const onOwnSaved = (fn) => { ownSaved.add(fn); return () => ownSaved.delete(fn); };
const saveOwnContent = async (id, text, base) => {
  ownSaves++;
  let r = null;
  try { r = await saveStartContent(id, text, base); return r; } finally {
    ownSaves--;
    // the widget takes in what was merged first, then the board looks whether anything else is new
    setTimeout(() => { for (const fn of ownSaved) fn(id, r?.text); }, 0);
  }
};
// what a board shows: its frame, and the content of every building block
const boardKey = (s, arranging) => ({
  frame: JSON.stringify([s.widgets, s.size, s.pult, s.themes, arranging, [...s.blocks].map(([id, b]) => [id, { ...b, content: '' }])]),
  texts: new Map([...s.blocks].map(([id, b]) => [id, b.content || ''])),
});
const sameBoard = (a, b) => !!a && a.frame === b.frame && a.texts.size === b.texts.size && [...a.texts].every(([id, x]) => b.texts.get(id) === x);

export function renderStart(main, { go, onSync, onSetup, focusCommand }) {
  main.dataset.view = 'start';
  const ready = indexState().ready;

  // ---------------------------------------------------------------- the head (fixed): the date, a greeting, arrange, create
  // 0.36.1 (Ordnung): the row of verbs is gone from Heute; making something new is "+" and ⌘K in the bar on top
  const today = new Date().toLocaleDateString(getLang() === 'de' ? 'de-DE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const arrange = h('button', { type: 'button', class: 'btn small ghost start-arrange', 'aria-pressed': 'false' }, iconEl('blocks'), h('span', { text: t('start.arrange') }));
  // 0.33.0: arranging is a state of the page; the board is drawn anew with ×, corners and the tray
  let arranging = false;
  const setArranging = (on) => {
    if (on === arranging) return;
    arranging = on;
    board.classList.toggle('arranging', on);
    arrange.classList.toggle('on', on);
    arrange.setAttribute('aria-pressed', String(on));
    arrange.lastChild.textContent = t(on ? 'start.arranged' : 'start.arrange');
    document.body.classList.toggle('arranging-now', on);
    draw(cachedStart() || { ...DEFAULT_START, pult: null, themes: DEFAULT_THEMES, blocks: new Map(), size: DEFAULT_START.size }, true);
  };
  document.body.classList.remove('arranging-now');   // left while arranging
  arrange.addEventListener('click', () => setArranging(!arranging));
  // 0.48.1.1 (ENTE 15.12.): Heute stands on the forest: your focus rounds of the week grow in front, a sapling while one runs
  main.append(forestStage(h('header', { class: 'start-head' },
    h('div', {}, h('p', { class: 'start-hello muted', text: today }), h('h1', { class: 'start-ask', text: greeting() })), arrange), { go, cls: 'start-stage' }));

  if (!isConfigured() || indexState().hasKnowledge === false) {
    main.append(h('section', { class: 'card start-setup' }, h('h2', { text: t('home.knowledge.title') }),
      h('p', { class: 'muted', text: t(isConfigured() ? 'home.knowledge.first' : 'home.knowledge.setup') }),
      isConfigured() ? syncButton(onSync) : h('button', { type: 'button', class: 'btn primary', onclick: onSetup }, iconEl('settings'), h('span', { text: t('action.setup') }))));
  }

  // ---------------------------------------------------------------- your board: everything else is a widget (0.33.0)
  const board = h('div', { class: 'start-board' });
  main.append(board);
  let shown = null;
  function draw(s, force = false) {
    const key = boardKey(s, arranging);
    if (!force && sameBoard(shown, key) && board.firstChild) return;
    shown = key;
    redrawInPlace(board, () => board.replaceChildren(startGrid(s, { go, ready, arranging, onArrange: setArranging })));
  }
  if (cachedStart()) draw(cachedStart());
  loadStart().then((s) => { if (board.isConnected) { draw(s); tellNewOrder(s); addDeadlinesOnce(s); } });
  // while you type in a widget the board waits, so the field keeps its text and its focus; it catches up when you leave it
  let waiting = false;
  const catchUp = () => {
    if (ownSaves || !cachedStart()) return;   // a widget is saving: onOwnSaved comes back here
    waiting = board.contains(document.activeElement) && document.activeElement.matches('input:not([type="checkbox"]), textarea');
    if (!waiting) draw(cachedStart());
  };
  follow(onStartChange, board, catchUp);
  follow(onOwnSaved, board, (id, text) => { if (text != null && shown?.texts.has(id)) shown.texts.set(id, text); catchUp(); });
  board.addEventListener('focusout', () => { if (waiting) setTimeout(() => { if (waiting && board.isConnected) catchUp(); }, 1000); });
  // Escape ends arranging (when no dialog is open)
  const esc = (e) => {
    if (e.key === 'Escape' && arranging && !document.querySelector('.modal-backdrop, .sheet-backdrop')) setArranging(false);
  };
  follow(onKeyDown, board, esc);

  // ---------------------------------------------------------------- the bottom line: knowledge, sync, install
  const foot = h('footer', { class: 'start-foot muted small' });
  main.append(foot);
  (async () => {
    if (!isConfigured()) return;
    let stats = null;
    try { stats = await knowledgeStats(); } catch { /* nothing on this device yet */ }
    if (!foot.isConnected || !stats) return;
    const s = syncState();
    foot.append(...[h('span', { class: 'know-count', text: t('home.knowledge.count', { count: stats.total }) }),
      s.last?.time ? h('span', { class: 'start-synced', text: t('status.sync.last', { time: formatTime(s.last.time) }) }) : null,
      s.error ? h('span', { class: 'error-text', text: s.error }) : null,
      !isStandalone() ? h('span', { class: 'start-install', text: `${t('home.install.title')}: ${t({ ios: 'home.install.ios', mac: 'home.install.mac' }[platform()] || 'home.install.other')}` }) : null].filter(Boolean));
    const sync = syncButton(onSync, { primary: false });
    sync.classList.add('small', 'start-sync');
    foot.append(sync);
    if (stats.conflicts.length) {
      const list = h('ul', { class: 'conflicts' });
      const note = h('div', { class: 'note warn' });
      for (const copy of stats.conflicts) {
        const li = h('li', {}, h('a', { href: nodeHref(copy), text: copy }), ' ', h('span', { class: 'muted small', text: t('home.knowledge.conflictOf', { path: originalOf(copy) }) }),
          conflictActions(copy, () => { li.remove(); if (!list.children.length) note.remove(); }));
        list.append(li);
      }
      note.append(iconEl('warn'), h('div', {}, h('p', { text: t('home.knowledge.conflicts', { count: stats.conflicts.length }) }), list));
      foot.before(note);
    }
  })();
}

// 0.36.1: the first time Heute shows the new order on this device, it says so, with "Undo" (back to what you had)
function tellNewOrder(s) {
  if (!s.reordered || !s.old || loadPref('start.order.told', false)) return;
  savePref('start.order.told', true);
  toast(t('start.order.new'), 'info', 12000, { label: t('delete.undo'), run: async () => { await restoreOldOrder(s.old); toast(t('start.order.back'), 'ok'); } });
}

// The light of Heute (0.32.0): the project in focus, its next step and how far it is (done of all steps).
function focusCard({ go }) {
  const f = focusList()[0] || focusProject();
  if (!f) return null;
  const st = f.steps || { open: 0, done: 0, next: '' };
  const all = st.open + st.done;
  const part = all ? st.done / all : 0;
  const R = 18; const C = 2 * Math.PI * R;
  const NS = 'http://www.w3.org/2000/svg';
  const ring = document.createElementNS(NS, 'svg');
  ring.setAttribute('viewBox', '0 0 44 44'); ring.setAttribute('class', 'loom-ring'); ring.setAttribute('role', 'img');
  ring.setAttribute('aria-label', t('start.focus.part', { n: Math.round(part * 100) }));
  const circle = (stroke, dash) => { const c = document.createElementNS(NS, 'circle'); for (const [k, v] of Object.entries({ cx: 22, cy: 22, r: R, fill: 'none', stroke, 'stroke-width': 3, 'stroke-linecap': 'round', transform: 'rotate(-90 22 22)' })) c.setAttribute(k, v); if (dash) c.setAttribute('stroke-dasharray', dash); return c; };
  ring.append(circle('var(--line)'), circle('var(--light)', `${(part * C).toFixed(1)} ${C.toFixed(1)}`));
  const label = document.createElementNS(NS, 'text');
  for (const [k, v] of Object.entries({ x: 22, y: 25.5, 'text-anchor': 'middle', fill: 'currentColor', 'font-size': 10, 'font-weight': 600 })) label.setAttribute(k, v);
  ringText(label, part, all);
  ring.append(label);
  return h('button', { type: 'button', class: 'loom-focus', onclick: () => go(nodeHref(f.path)) }, ring,
    h('span', { class: 'loom-focus-text' },
      h('span', { class: 'loom-focus-kicker', text: t('start.focus.kicker', { title: f.title }) }),
      h('span', { class: 'loom-focus-title', text: st.next || f.title }),
      h('span', { class: 'loom-focus-sub', text: [all ? t('start.focus.sub', { done: st.done, all }) : t('start.focus.noSteps'), dueText(f.due)].filter(Boolean).join(' · ') })),
    h('span', { class: 'loom-go', text: t('start.focus.go') }));
}

// 0.37.3: the deadline of the project in the light ("noch 14 Tage"), so it stands where you start the day
function dueText(due) {
  if (!due) return '';
  const left = Math.round((new Date(`${due}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
  return left === 0 ? t('due.today') : t(left > 0 ? 'lp.daysLeft' : 'lp.overdue', { n: Math.abs(left) });
}

// No project in focus: the light waits for one.
function noFocus({ go }) {
  const list = projects().filter((p) => p.state === 'active').slice(0, 4);
  return h('section', { class: 'loom-focus none' },
    h('span', { class: 'loom-focus-text' }, h('span', { class: 'loom-focus-kicker', text: t('start.focus.none') }),
      h('span', { class: 'loom-focus-sub', text: t('start.focus.noneHint') }),
      list.length ? h('span', { class: 'loom-chips' }, list.map((p) => h('button', { type: 'button', class: 'loom-chip', text: p.title, onclick: () => { setFocus(p.path); go(nodeHref(p.path)); } })),
        h('button', { type: 'button', class: 'loom-chip ghost', text: t('focus.manage'), onclick: () => openFocusSheet() })) : null));
}

// 0.33.7: the focus widget: the light of priority 1, below one line for every other project in focus (number, light,
// next step with a tick); on the phone the first two, the rest behind "+ n more". Draws again when the focus changes.
function focusWidget({ go }) {
  const host = h('div', { class: 'focus-widget' });
  const phone = () => window.matchMedia('(max-width: 640px)').matches;
  const draw = () => {
    const card = focusCard({ go });
    // 0.36.1: below the light, the other projects in focus under their own heading
    const rest = focusList().length > 1;
    host.replaceChildren(...(card ? [card, rest ? h('h2', { class: 'focus-rows-h', text: t('start.focus.others') }) : null, focusRows({ go, skipFirst: true, max: phone() ? 2 : 0 })].filter(Boolean) : [noFocus({ go })]));
  };
  draw();
  follow(onFocusChange, host, () => { draw(); });
  return host;
}

// The widgets of Start in the shared frame.
function startGrid(s, { go, ready, arranging, onArrange }) {
  return widgetGrid({
    scope: 'start',
    list: s.widgets,
    sizes: s.size || {},
    col: s.col || {},
    arranging,
    onArrange,
    tray: t('tray.title'),
    // 0.33.1: the phone is for working on the go: the focus, Loom, the question, one step, go on and the inbox
    phoneHidden: ['pult', 'themes', 'projects', 'tools', 'bench'],
    render: (id) => {
      const block = s.blocks.get(id);
      if (block) {
        const body = blockBody(block, { go, focus: focusProject(), draftKey: `start.md#${id}`, saveContent: (text, base) => saveOwnContent(id, text, base) });
        return body && { kind: `block-${block.kind}`, title: blockTitle(block), icon: BLOCK_ICON[block.kind], body, editable: true, hasContent: blockHasContent(block) };
      }
      const body = OWN[id]?.({ go, ready, s });
      return body && { kind: id === 'pult' ? 'pult' : `start-${id}`, title: t(`start.widget.${id}`), icon: ICON[id], body, bare: BARE.has(id) };
    },
    save: async ({ list, sizes, col }) => {
      const same = list.join() === s.widgets.join() && JSON.stringify(sizes) === JSON.stringify(s.size || {}) && JSON.stringify(col || {}) === JSON.stringify(s.col || {});
      if (!same) await setStartLayout({ list, sizes, col: col || {} });
    },
    remove: async (id) => {
      const snap = startSnapshot(s, id);
      await removeStartWidget(id);
      return () => restoreStartWidget(snap);
    },
    edit: async (id) => { const cfg = await editBlock(s.blocks.get(id)); if (cfg) await saveStartBlock(id, cfg); },
    choices: () => {
      const own = START_WIDGETS.filter((w) => !s.widgets.includes(w)).map((w) => ({ label: t(`start.widget.${w}`), value: w, icon: ICON[w], detail: t(`start.widget.${w}.hint`) }));
      return [...own, ...(own.length ? ['-'] : []), ...blockChoices()];
    },
    add: async (value) => {
      if (!value.startsWith('block:')) { await setStartWidgets([...s.widgets, value]); return; }
      const cfg = await editBlock({ kind: value.slice(6), title: '' });
      if (cfg) await addStartBlock(newBlockId(), cfg);
    },
  });
}

// ------------------------------------------------------------------ the widgets Start brings
// 0.48.1.1: the deadlines come onto Heute once by themselves (after Loom and the focus); taken away, they stay away
function addDeadlinesOnce(s) {
  if (loadPref('dl.added', false)) return;
  savePref('dl.added', true);
  if (s.widgets.includes('due')) return;
  const list = [...s.widgets];
  const at = Math.max(list.indexOf('loom'), list.indexOf('focus')) + 1;
  list.splice(at, 0, 'due');
  setStartLayout({ list, sizes: { ...(s.size || {}), due: '2x1' }, col: s.col || {} }).catch(() => {});
}

const OWN = {
  // 0.48.1.1 (ENTE 15.12.): every deadline, a strip of the coming weeks and the list in order
  due: ({ go }) => deadlinesWidget({ go }),
  // 0.33.0: the pieces that stood fixed on Heute until 0.32
  focus: ({ go, ready }) => (ready ? focusWidget({ go }) : null),
  loom: ({ go, s }) => loomWidget({ go, skipNext: s.widgets.includes('focus') }),   // 0.37.3: the light already shows the next step
  problem: ({ go, ready, s }) => (ready ? problemBox({ go, themes: s.themes || DEFAULT_THEMES, saveThemes: (list) => setStartThemes(list), only: 'field' }) : null),
  step: ({ go, ready, s }) => (ready ? problemBox({ go, themes: s.themes || DEFAULT_THEMES, only: 'step' }) : null),
  themes: ({ go, ready, s }) => (ready ? problemBox({ go, themes: s.themes || DEFAULT_THEMES, saveThemes: (list) => setStartThemes(list), only: 'ideas' }) : null),
  bench: () => h('div', { class: 'bench-card' }, benchStrip({ n: 6 })),

  // the control panel
  pult: ({ go }) => pultWidget({ go }),
  // 0.40.7 the focus garden on Heute: the session now (start, watch, step out) and your forest
  grow: ({ go }) => growStartWidget({ go }),
  forest: ({ go }) => forestStartWidget({ go }),

  // where you left off: a snippet draft, a work you read, a page you wrote, a node you opened
  resume({ go, ready }) {
    const lang = getLang();
    const focus = focusProject();
    const items = [];
    const draft = loadPref('snippet.draft', null);
    if (draft && (draft.code || draft.title)) items.push({ icon: 'code', accent: 'cheatsheet', verb: t('start.resume.draft'), title: draft.title || draft.fromTitle || t('cmd.newSnippet'), run: () => go('#/new') });
    for (const e of trail()) {
      const d = nodeByPath(e.path);
      if (ready && !d) continue;
      const title = d ? nodeTitle(d, lang) : e.title;
      if (e.kind === 'read') items.push({ type: 'clip', verb: t('start.resume.read'), title, run: () => { savePref('research.read', e.path); go('#/m/scraper'); } });
      else if (e.kind === 'write') items.push({ type: 'page', verb: t('start.resume.write'), title, run: () => { savePref('library.open', { path: e.lib, page: e.path, at: Date.now() }); go('#/m/library'); } });
      else if (d?.type !== 'project' || d.path !== focus?.path) items.push({ type: d?.type || 'note', verb: d ? typeLabel(d.type) : '', title, run: () => go(nodeHref(e.path)) });
      if (items.length >= 5) break;
    }
    // 0.29.0: everything you read and write stands in the library
    const shelf = h('a', { class: 'small resume-shelf', href: '#/m/shelf' }, iconEl('shelf'), h('span', { text: t('start.resume.shelf') }));
    if (!items.length) return h('div', { class: 'start-resume' }, h('p', { class: 'muted small', text: t('start.resume.none') }), shelf);
    return h('div', { class: 'start-resume' }, h('ul', { class: 'resume-list' }, items.map((it) => {
      const tile = it.type ? typeTile(it.type, 'small') : iconEl(it.icon, 'tile small');
      if (it.accent) paintAccent(tile, it.accent);
      return h('li', {}, h('button', { type: 'button', class: 'resume-item', onclick: it.run }, tile,
        h('span', { class: 'resume-text' }, h('span', { class: 'resume-verb muted small', text: it.verb }), h('span', { class: 'resume-title', text: it.title }))));
    })), shelf);
  },

  // a quick note, and what waits in the inbox
  inbox({ ready }) {
    const lang = getLang();
    const box = h('div', { class: 'start-inbox' });
    const list = h('div', { class: 'inbox-notes' });
    // the field and the microphone stay while the list below is drawn again (a take in progress goes on)
    const quick = h('input', { class: 'field quick-note', type: 'text', placeholder: t('start.inbox.quick'), 'aria-label': t('start.inbox.quick'), enterkeyhint: 'done' });
    quick.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || !quick.value.trim()) return;
      e.preventDefault();
      try { await capture(quick.value, { inbox: true }); quick.value = ''; draw(); quick.focus(); } catch { toast(t('create.failed'), 'error', 5000); }
    });
    // 0.46 (ENTE: "noch eine Diktierfunktion"): speak a note into the inbox; what you say shows in the field while you
    // speak and becomes a note when you tap again (with what you had typed before it)
    const mic = dictateButton({ cls: 'btn small inbox-mic', session: () => {
      const before = quick.value.trim();
      const join = (x) => [before, String(x || '').trim()].filter(Boolean).join(' ');
      box.classList.add('dictating');
      const done = () => box.classList.remove('dictating');
      return {
        show: (firm, moving) => { quick.value = join(`${firm || ''} ${moving || ''}`); },
        end: async (x) => {
          done();
          const text = join(x);
          quick.value = '';
          if (!text) return;
          try {
            const made = await capture(text, { inbox: true });
            toast(t('start.inbox.dictated'), 'ok', 6000, { label: t('note.card.open'), run: () => { location.hash = nodeHref(made); } });
            draw();
          } catch { quick.value = text; toast(t('create.failed'), 'error', 5000); }
        },
        cancel: () => { done(); quick.value = before; },
      };
    } });
    box.append(h('div', { class: 'inbox-row' }, quick, mic), list);
    const draw = () => {
      const notes = ready ? inbox() : [];
      list.replaceChildren(...[
        notes.length ? h('p', { class: 'muted small inbox-count', text: t('start.inbox.count', { n: notes.length }) }) : null,
        notes.length ? h('ul', { class: 'inbox-list' }, notes.slice(0, 5).map((n) => h('li', {}, h('a', { class: 'inbox-item', href: nodeHref(n.path) }, h('span', { class: 'inbox-title', text: nodeTitle(n, lang) }),
          h('span', { class: 'muted small', text: n.at ? formatTime(new Date(n.at).getTime()) : '' })))))
          : h('p', { class: 'muted small', text: t('start.inbox.none') }),
        notes.length > 5 ? h('p', { class: 'muted small', text: t('start.inbox.more', { n: notes.length - 5 }) }) : null].filter(Boolean));
    };
    draw();
    return box;
  },

  // your other projects (the ones not in the control panel)
  projects({ s }) {
    const inPult = new Set(pultProjects().map((p) => p.path));
    const rest = projects().filter((p) => !inPult.has(p.path) && p.state !== 'done');
    return h('div', { class: 'start-projects' },
      rest.length ? h('div', { class: 'project-chips' }, rest.slice(0, 10).map((p) => {
        const a = h('a', { class: 'project-chip', href: nodeHref(p.path) }, h('span', { class: 'project-dot', 'aria-hidden': 'true' }), h('span', { class: 'project-chip-title', text: p.title }),
          p.steps?.next ? h('span', { class: 'muted small project-chip-next', text: p.steps.next }) : null);
        paintProject(a, p.slug);
        return a;
      })) : h('p', { class: 'muted small', text: t('start.projects.none') }),
      h('a', { class: 'small start-all', href: '#/m/projects', text: t('start.all') }));
  },

  // your tools
  tools() {
    const row = h('div', { class: 'tool-row' });
    for (const m of READY) {
      const tile = iconEl(m.icon, 'tile');
      paintAccent(tile, m.id);
      row.append(h('a', { class: 'tool', href: m.href || `#/m/${m.id}`, dataset: { id: m.id } }, tile, h('span', { class: 'tool-text' }, h('span', { class: 'tool-name', text: t(`module.${m.id}.name`) }), h('span', { class: 'muted small', text: t(`module.${m.id}.desc`) }))));
    }
    return h('div', { class: 'start-tools' }, row, PLANNED.length ? h('p', { class: 'muted small start-planned', text: t('start.planned', { list: PLANNED.map((m) => t(`module.${m.id}.name`)).join(', ') }) }) : null);
  },
};
