// The shell: command bar, module bar, workspace and status bar.
// Routes live in the URL hash: #/home (Start), #/settings (or #/settings/<section>), #/m/<module id>, #/n/<path of a node>,
// #/new (a new snippet of yours), #/edit/<path> (change one of yours) and #/src/<path> (any node as it is written).
// Since 0.15.0 the shell is built around one way of working: Start says where to begin, a project in focus takes in
// whatever you create, "+" creates anything from anywhere, and every node shows what it belongs to.
import { onLongPress, toolOfPath } from './back.js';
import { renderInbox } from './inbox-view.js';
import { h, toast, modal, closeTopModal } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang, setLang, onLangChange } from '../i18n/i18n.js';
import { ACCENTS, READY, moduleById, paintAccent, setAccent } from './modules.js';
import { renderKladde } from './kladde-view.js';
import { renderKobra } from './kobra-view.js';
import { formatTime, renderModule } from './views.js';
import { renderSettings, PAGES } from './settings/index.js';   // 0.25.0: control centre and one page per topic
import { linkFrom } from './link-ui.js';
import { renderNet } from './net-view.js';
import { renderShelf } from './shelf-view.js';
import { renderArchive } from './archive-view.js';
import { renderWorkshop, renderBuild } from './workshop-view.js';
import { renderOnline } from './online-view.js';
import { renderDocument } from './doc-view.js';
import { appearance, onThemeChange, setAppearance, shownTheme } from '../services/theme.js';
import { applyUpdate, checkForUpdate, onPwaChange, pwaState } from '../services/pwa.js';
import { isConfigured, onSyncChange, phaseText, refreshPending, syncKnowledge, syncState } from '../services/sync.js';
import { bind, matches, keyTitle, withKeys, formatKeys, helpRows, onKeysChange, hasKeyboard } from '../services/keys.js';
import { bestProblem, buildIndex, updateIndex, searchScope, indexState, nodeByPath, onIndexChange, onNodesChange, refreshNode, searchDetailed, rememberPick } from '../services/search.js';
import { searchNote } from './search-note.js';
import { renderFormulary } from './formulary.js';
import { copyWithToast, nodeHref, nodeLead, nodeTitle, recentPaths, renderCheatsheet, renderNode, typeAccent, typeIcon, typeLabel } from './node-view.js';
import { renderSnippetForm } from './snippet-form.js';
import { queueSearch, renderResearch } from './research-view.js';
import { parseQuery } from '../services/research-merge.js';
import { onAnnounce } from '../services/channel.js';
import { filterBar, whyLine } from './filter-bar.js';
import { startAutoSync } from '../services/autosync.js';
import { parseStart, resumeInterrupted } from '../services/crawl.js';
import { watchInbox } from '../services/pdf-inbox.js';
import { startBackground } from '../services/background.js';
import { startCollectSchedule } from '../services/collect.js';
import { loadPref, savePref } from '../services/prefs.js';
import { getNode } from '../services/nodes.js';
import { renderStart } from './start.js';
import { renderSource } from './source-editor.js';
import { renderWrite } from './library-home.js';
import { paintProject, renderNote, renderProject, renderProjects } from './projects-view.js';
import { openProjectDrawer } from './project-board.js';
import { CREATORS, createMenu } from './create.js';
import { focusProject, onFocusChange, projects, startAutoLink } from '../services/projects.js';
import { capture, inbox } from '../services/notes.js';
import { mark } from '../services/trail.js';
import { benchStrip, loomMark, openTabs } from './loom.js';
import { toggleTalk } from './loom-talk.js';
import { withFormulas } from './markdown.js';
import { listening, onListenChange } from '../services/listen-note.js';
import { growPill, wireGrow, renderGarden } from './grow-ui.js';
import { wireTexCopy } from './tex-copy.js';
import { draggable, dropZone } from './drag.js';

const SOFT_TOP = '.rs-results, .rs-detail, .rs-collect, .rs-readstart, .rs-side, .rs-loomside, .rd-outline, .rd-text, .rd-marks, .lb-toc, .lb-page, .lb-side, .lb-place, .lp-side, .lp-struct, .ib-pane, .source-right, .talk-list';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
// The view of every tool that has one. A new tool: one line here and one in MODULES (modules.js).
const VIEWS = {
  inbox: (main, mod, ctx) => renderInbox(main, mod, ctx),   // 0.58.0: every note without a project, and all notes
  projects: (main, mod, ctx) => renderProjects(main, mod, ctx),
  cheatsheet: (main, mod, ctx) => renderCheatsheet(main, mod, ctx),
  formulary: (main, mod) => renderFormulary(main, mod),
  scraper: (main, mod) => renderResearch(main, mod),
  kladde: (main, mod, ctx) => renderKladde(main, mod, ctx),
  kobra: (main) => renderKobra(main),
  shelf: (main, mod, ctx) => renderShelf(main, mod, ctx),   // 0.29.0: the library to browse
  workshop: (main, mod, ctx) => renderWorkshop(main, mod, ctx),   // 0.40: #/m/workshop, #/m/workshop/new
  online: (main) => renderOnline(main),   // 0.50.0
  garden: (main, mod, ctx) => renderGarden(main, mod, ctx),   // 0.40.5: the focus garden
  archive: (main, mod, ctx) => renderArchive(main, mod, ctx),   // 0.39.0: #/m/archive, #/m/archive/new, #/m/archive/<collection>
  // 0.26.0: #/m/net/<slug> puts that node in the middle
  net: (main) => renderNet(main, { slug: (() => { try { return decodeURIComponent(location.hash.split('/')[3] || ''); } catch { return ''; } })() }),
};
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export function startShell(root) {
  const app = h('div', { class: 'app' });
  const rail = h('nav', { class: 'rail', 'aria-label': t('nav.modules') });
  const cmd = h('div', { class: 'cmd' });
  const main = h('main', { class: 'main', tabindex: '-1' });
  const status = h('footer', { class: 'status' });
  const scrim = h('div', { class: 'scrim', onclick: () => setDrawer(false) });
  // 0.32.0 (Loom): the bar at the bottom of the phone: Heute, Projekte, Bibliothek, and every tool in the drawer
  const tabbar = h('nav', { class: 'tabbar' });
  app.append(rail, cmd, main, status, tabbar, scrim);
  root.replaceChildren(app);
  // The research window on its own (index.html?solo=1): only the workspace, no module bar.
  const solo = new URLSearchParams(location.search).has('solo');
  if (solo) {
    app.classList.add('solo');
    if (!location.hash || location.hash === '#/' || location.hash === '#/home') history.replaceState(history.state, '', '#/m/scraper');
  }
  // 0.33.0: the page beside (index.html?side=1): a second Loom in the right half, without its own bars or sync
  const side = new URLSearchParams(location.search).has('side');
  if (side) app.classList.add('solo', 'side-frame');
  paintAccent(document.documentElement, 'shell');

  // ---------------------------------------------------------------- routing
  function currentRoute() {
    if (location.hash.startsWith('#/n/')) {
      try { return { kind: 'node', path: location.hash.slice(4).split('/').map(decodeURIComponent).join('/') }; } catch { /* broken address */ }
    }
    if (location.hash.startsWith('#/edit/')) {
      try { return { kind: 'form', mode: 'edit', path: location.hash.slice(7).split('/').map(decodeURIComponent).join('/') }; } catch { /* broken address */ }
    }
    if (location.hash.startsWith('#/src/')) {
      try { return { kind: 'source', path: location.hash.slice(6).split('/').map(decodeURIComponent).join('/') }; } catch { /* broken address */ }
    }
    if (location.hash === '#/new') return { kind: 'form', mode: 'new' };
    const [, kind, id] = location.hash.split('/');
    if (kind === 'settings') return { kind: 'settings', section: id };
    // writing (0.16.0): the pages of a project; libraries are no tool of their own any more
    if (kind === 'm' && id === 'library') return { kind: 'write' };
    if (kind === 'm' && moduleById(id)) return { kind: 'module', mod: moduleById(id) };
    return { kind: 'home' };
  }

  function go(hash) {
    setDrawer(false);
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  // Every history entry remembers how far its view was scrolled, so Back returns to the same place (e.g. in the
  // cheatsheet). The entry gets an id in history.state the first time it is shown. The places are kept on the device
  // too (0.14.1.2): the iPhone drops the app while you are in another app and opens it again on the same page; Back
  // still returns to where you were.
  //
  // Since 0.22.0 a place is the row at the top of the view (a link into the knowledge, or an element with data-anchor)
  // and how far below the top it stood, not just a distance. The iPhone does not hold the place on its own when parts
  // above it come later or a view is drawn again, so the shell puts that row back:
  //  · on Back, and also on a new visit of the same view (Start, a tool, a project, a node), so you stay where you were;
  //  · when a view draws itself again in place (a project after you tick or pick something);
  // each time for a few seconds while the content still changes, until you touch, scroll or type yourself, or the view
  // moves somewhere on purpose (a section you asked for).
  const POS_KEY = 'toollib.scroll';
  const HASH_KEY = 'toollib.scroll.views';
  const readList = (k) => { try { return JSON.parse(sessionStorage.getItem(k) || localStorage.getItem(k) || '[]'); } catch { return []; } };
  const positions = new Map(readList(POS_KEY));
  const byHash = new Map(readList(HASH_KEY));
  const keepPositions = () => {
    for (const [k, map, n] of [[POS_KEY, positions, 40], [HASH_KEY, byHash, 60]]) {
      try { const v = JSON.stringify([...map.entries()].slice(-n)); sessionStorage.setItem(k, v); localStorage.setItem(k, v); } catch { /* keeps working without */ }
    }
  };
  let shownEntry = null;
  let shownHash = '';
  let entrySeq = Date.now();
  let via = '';   // the main window put into the history on the way to a tool's last place (openTool)
  function entryId(before = '') {
    let id = history.state?.toollibEntry;
    if (!id) {
      id = ++entrySeq;
      // from (0.56.2): the address this one was opened from, for the button Back (back.js)
      try { history.replaceState({ ...(history.state || {}), toollibEntry: id, from: via || before || '' }, ''); } catch { /* keeps working without */ }
    }
    return id;
  }

  const ANCHORS = 'a[href^="#/"], [data-anchor]';
  const keyOf = (el) => el.getAttribute('data-anchor') || el.getAttribute('href');
  // a row in a part that stays put while you scroll (a sticky side panel or menu) does not mark the place
  const stays = (el) => { for (let x = el; x && x !== main; x = x.parentElement) { if (/sticky|fixed/.test(getComputedStyle(x).position)) return true; } return false; };
  const sameKey = (key) => [...main.querySelectorAll(ANCHORS)].filter((el) => keyOf(el) === key);
  // The place now: a row found by looking at a few points near the top of the view.
  function placeNow() {
    const y = main.scrollTop;
    if (y <= 0) return { y: 0 };
    const box = main.getBoundingClientRect();
    for (const dy of [12, 48, 96, 160, 240, 340]) {
      if (dy > box.height - 8) break;
      for (const fx of [0.5, 0.25, 0.75]) {
        const hit = document.elementFromPoint(box.left + box.width * fx, box.top + dy);
        const el = hit && main.contains(hit) ? hit.closest(ANCHORS) : null;
        if (!el || !main.contains(el) || stays(el)) continue;
        const key = keyOf(el);
        const all = sameKey(key);
        const n = all.indexOf(el);
        return { y, key, n: Math.max(n, 0), of: all.length, dy: Math.round(el.getBoundingClientRect().top - box.top) };
      }
    }
    return { y };
  }
  // Puts the row back where it stood; without it (gone, or an old entry) the plain distance from the top.
  let lastSet = -1;
  function putBack(want) {
    // the same link can stand twice (a pinned card above, the card in its section): take the one nearest to where the
    // row stood, so a copy that appeared above does not pull the view up
    let el = null;
    // 0.48.0.1 (ENTE 11.12.: back on Heute it landed far below): the same link stands more than once and not all copies
    // are drawn yet: no guessing with another copy, the plain distance until they are all there
    if (want.key && !(want.of > 1 && sameKey(want.key).length < want.of)) {
      const top = main.getBoundingClientRect().top - main.scrollTop;
      const at = want.y + want.dy;
      let best = Infinity;
      sameKey(want.key).forEach((x, i) => {
        const d = Math.abs(x.getBoundingClientRect().top - top - at) + (i === want.n ? 0 : 0.5);
        if (d < best) { best = d; el = x; }
      });
    }
    if (el) {
      const shift = el.getBoundingClientRect().top - main.getBoundingClientRect().top - want.dy;
      if (Math.abs(shift) >= 1) main.scrollTop += shift;
    } else main.scrollTop = want.y;
    lastSet = main.scrollTop;
  }

  // the place you are at, kept up to date while you scroll (for a view that draws itself again)
  let lastPlace = { y: 0 };
  let placeFrame = 0;
  let keeping = null;
  // 0.48.1.1: over the forest the bar is see-through; once the page moves under it, it gets its ground back
  main.addEventListener('scroll', () => { app.classList.toggle('cmd-solid', main.scrollTop > 4); }, { passive: true });
  // 0.59.9 (ENTE 30.12.: "könnte dieser Hardcut im Research beim Scrollen schöner gemacht werden"): a box that scrolls
  // under a standing head gets .soft-top once something is above; styles.css says which boxes run out softly there
  const softly = (e) => e.classList.toggle('soft-top', e.scrollTop > 2);
  const softSize = new ResizeObserver((all) => { for (const x of all) softly(x.target); });   // hidden and shown again it is back at the top
  const softSeen = new WeakSet();
  document.addEventListener('scroll', ({ target: e }) => {
    if (!e.matches?.(SOFT_TOP)) return;
    if (!softSeen.has(e)) { softSeen.add(e); softSize.observe(e); }
    softly(e);
  }, { capture: true, passive: true });
  main.addEventListener('scroll', () => {
    if (keeping) {
      // the view moved somewhere on purpose (not us, and not because the content got shorter): let it
      const max = main.scrollHeight - main.clientHeight;
      if (Math.abs(main.scrollTop - lastSet) > 2 && main.scrollTop < max - 1) keeping.stop('view');
      return;
    }
    if (!placeFrame) placeFrame = requestAnimationFrame(() => { placeFrame = 0; if (!keeping) lastPlace = placeNow(); });
  }, { passive: true });

  function keepPlace(want, token, ms = 5000) {
    keeping?.stop('again');
    if (token !== renderToken) return null;
    if (!want || (!want.y && !want.key)) { main.scrollTop = 0; lastPlace = { y: 0 }; return null; }
    const until = Date.now() + ms;
    let timer = 0;
    let frame = 0;
    const k = { why: '', stop: null, want };
    const watch = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; again(); }); });
    const user = () => k.stop('user');
    k.stop = (why) => {
      if (keeping !== k) return;
      keeping = null;
      k.why = why;
      clearTimeout(timer); cancelAnimationFrame(frame); watch.disconnect();
      main.style.overflowAnchor = '';
      for (const e of ['touchstart', 'wheel', 'keydown', 'pointerdown']) main.removeEventListener(e, user);
      lastPlace = placeNow();
    };
    keeping = k;
    // 0.48.0.1: while the place is put back the browser must not shift the view itself when content above grows
    // (scroll anchoring); that looked like "the view moved on purpose" and the place was given up half way
    main.style.overflowAnchor = 'none';
    for (const e of ['touchstart', 'wheel', 'keydown', 'pointerdown']) main.addEventListener(e, user, { passive: true });
    watch.observe(main, { childList: true, subtree: true });
    function again() {
      if (keeping !== k) return;
      if (token !== renderToken || Date.now() > until) { k.stop('done'); return; }
      putBack(want);
    }
    const tick = () => { again(); if (keeping === k) timer = setTimeout(tick, 150); };
    putBack(want);
    timer = setTimeout(tick, 150);
    return k;
  }

  function savePosition() {
    if (shownEntry === null) return;
    // still putting a place back (the content is coming): that place, not the half-drawn view
    const place = keeping ? keeping.want : placeNow();
    positions.delete(shownEntry);   // newest last, so the oldest go first
    positions.set(shownEntry, place);
    if (shownHash) { byHash.delete(shownHash); byHash.set(shownHash, place); }
    keepPositions();
  }
  const leaving = () => { if (document.visibilityState === 'hidden') savePosition(); };
  document.addEventListener('visibilitychange', leaving);
  window.addEventListener('pagehide', savePosition);

  // where an entry starts: its own place (Back), else the last place in the same view (a new visit)
  const startPlace = (entry, hash) => {
    const own = positions.get(entry);
    const saved = own !== undefined ? own : byHash.get(hash);
    return typeof saved === 'number' ? { y: saved } : saved || { y: 0 };
  };
  let restoring = null;
  const restoreScroll = (entry, token, { again = false } = {}) => {
    // a second try once a node is drawn, unless you or the view already took over
    if (again && (!restoring || restoring.token !== token || (restoring.k && restoring.k.why && restoring.k.why !== 'done'))) return;
    const k = keepPlace(startPlace(entry, shownHash), token);
    restoring = { token, k };
  };
  // a view that draws itself again in place (main emptied outside a route change): keep the row you were at
  let rendering = false;
  new MutationObserver((recs) => {
    if (rendering || keeping || !recs.some((r) => r.removedNodes.length)) return;
    if (lastPlace.y > 0) keepPlace(lastPlace, renderToken, 3000);
  }).observe(main, { childList: true });

  let renderToken = 0;
  let renderedHash = null;
  // what came from a sync while you were busy in the view (0.44.0): drawn once you are done; null = anything
  let stale = null;
  let staleWaiting = false;
  function render() {
    const route = currentRoute();
    const token = ++renderToken;
    stale = null;   // drawn now with everything the index has
    staleWaiting = false;
    // a dialog or sheet belongs to the page it was opened on: a new page closes it (0.25.0; until then it stayed open)
    if (renderedHash !== null && location.hash !== renderedHash) for (let i = 0; i < 6 && closeTopModal(); i++);
    const before = renderedHash;
    renderedHash = location.hash;
    setDrawer(false); // also when the route changes from outside, e.g. the back button
    savePosition();
    const entry = entryId(before);
    via = '';
    shownEntry = entry;
    // only these views come back to their last place on a new visit; settings, writing and forms start fresh
    shownHash = ['home', 'module', 'node'].includes(route.kind) ? location.hash || '#/home' : '';
    rendering = true;
    // a view that holds unsaved work (the library) hands it over before it goes (0.15.1)
    if (main.cleanup) { const done = main.cleanup; main.cleanup = null; try { done(); } catch (e) { console.warn(e); } }
    main.replaceChildren();
    delete main.dataset.view;
    const nodeType = route.kind === 'node' ? nodeByPath(route.path)?.type : null;
    paintAccent(main, route.kind === 'module' ? route.mod.id : route.kind === 'node' ? typeAccent(nodeType) : route.kind === 'form' ? 'cheatsheet' : route.kind === 'write' ? 'projects' : 'shell');
    if (route.kind === 'settings') renderSettings(main, { onChange: refresh, onCheckUpdate: runUpdateCheck, onSync: runSync, section: route.section });
    else if (route.kind === 'module' && VIEWS[route.mod.id]) VIEWS[route.mod.id](main, route.mod, { go });
    else if (route.kind === 'module') renderModule(main, route.mod);
    else if (route.kind === 'write') renderWrite(main, { go });
    else if (route.kind === 'source') renderSource(main, route.path, { go, isCurrent: () => token === renderToken });
    else if (route.kind === 'form') renderSnippetForm(main, { mode: route.mode, path: route.path, go, isCurrent: () => token === renderToken });
    else if (route.kind === 'node') {
      renderAnyNode(route.path, { isCurrent: () => token === renderToken, go, onSync: runSync }).then(() => restoreScroll(entry, token, { again: true }));
    } else renderStart(main, { go, onSync: runSync, onSetup: () => go('#/settings/sync'), focusCommand: () => input.focus() });
    app.dataset.route = route.kind;
    notePlace(route);
    renderRail(route);
    renderTabs();
    renderTabbar(route);
    renderStatus();
    restoreScroll(entry, token);
    // the observer reports after this task; the content drawn so far is part of the route change, not a redraw
    queueMicrotask(() => { rendering = false; });
  }

  // ---------------------------------------------------------------- side by side (0.33.0, Mac)
  // A second page beside the first: another project or a tool, in a frame of its own (the same app on the same
  // knowledge, so both see every change; only this window syncs). Pull a tab to the right edge, or "Daneben öffnen".
  const sidePane = h('aside', { class: 'side-pane', hidden: true, 'aria-label': t('side.label') });
  const sideDrop = h('div', { class: 'side-drop', 'aria-hidden': 'true' }, iconEl('split'), h('span', { text: t('side.drop') }));
  dropZone(sideDrop, { accept: (x) => x.kind === 'tab', place: () => 'into', drop: (x) => openSide(x.hash) });
  function openSide(hash) {
    if (side || window.innerWidth < 1100) { go(hash); return; }
    const src = `${location.pathname}?side=1${hash}`;
    const frame = h('iframe', { class: 'side-frame-el', src, title: t('side.label') });
    const close = h('button', { type: 'button', class: 'icon-btn small side-close', 'aria-label': t('side.close'), title: t('side.close'), html: icon('close'), onclick: closeSide });
    const swap = h('button', { type: 'button', class: 'icon-btn small side-swap', 'aria-label': t('side.swap'), title: t('side.swap'), html: icon('arrowLeft'), onclick: () => { let at = hash; try { at = frame.contentWindow.location.hash || hash; } catch { /* another origin */ } closeSide(); go(at); } });
    sidePane.replaceChildren(h('div', { class: 'side-bar' }, h('span', { class: 'muted small', text: t('side.label') }), swap, close), frame);
    sidePane.hidden = false;
    app.classList.add('side-open');
    savePref('side.route', hash);
  }
  function closeSide() {
    sidePane.hidden = true;
    sidePane.replaceChildren();
    app.classList.remove('side-open');
    savePref('side.route', '');
  }
  window.addEventListener('loom:side', (e) => openSide(String(e.detail || '#/home')));
  if (!side) app.append(sidePane, sideDrop);

  // A project and a note have views of their own; every other node shows in the node view. What you open is
  // remembered, so Start can offer to go on with it.
  async function renderAnyNode(path, ctx) {
    const node = await getNode(path);
    if (!ctx.isCurrent()) return;
    const type = node && !node.conflict && !node.error ? node.meta.type : '';
    if (node) mark('node', { path, title: String(node.meta.title || node.slug) });
    if (type === 'project' || type === 'note') { paintAccent(main, 'projects'); renderRail(); }
    if (type === 'project') return renderProject(main, path, ctx);
    if (type === 'note') return renderNote(main, path, ctx);
    if (type === 'build') { paintAccent(main, 'workshop'); return renderBuild(main, path, ctx); }   // 0.40
    if (type === 'document') { paintAccent(main, 'projects'); return renderDocument(main, path, ctx); }   // 0.40.3
    return renderNode(main, path, ctx);
  }

  function refresh() {
    paintAccent(document.documentElement, 'shell');
    renderCmd();
    renderStatus();
    render();
  }

  // ---------------------------------------------------------------- module bar
  // 0.39.0: the group "Wissen" became the archive. 0.39.1 (ENTE: "Die extra Shortcuts an der Seite für die Snippets und
  // Formeln können weg … wird das schnell zu viel"): only the overview and the network; formulary, cheatsheet and every
  // other collection open from the overview (inArchive in modules.js keeps them out of the rail)
  const RAIL_GROUPS = [['work', ['inbox', 'projects', 'shelf']], ['know', ['archive', 'net']], ['tools', ['scraper', 'kobra', 'kladde', 'workshop', 'online', 'garden']]];
  function railButton({ id, iconName, label, active, onclick, accentId }) {
    const tile = iconEl(iconName, 'tile');
    paintAccent(tile, accentId);
    // on a wide screen the short name stands under the icon (0.15.0), in the drawer of the phone the full one beside it
    const short = t(`rail.${id}`) === `rail.${id}` ? label : t(`rail.${id}`);
    const b = h('button', { type: 'button', class: `rail-btn${active ? ' active' : ''}`, 'aria-label': label, title: label, 'aria-current': active ? 'page' : null, dataset: { id }, onclick },
      tile, h('span', { class: 'rail-label', text: label }), h('span', { class: 'rail-short', 'aria-hidden': 'true', text: short }));
    const action = { home: 'go.home', inbox: 'go.inbox', projects: 'go.projects', scraper: 'go.research', settings: 'go.settings', net: 'go.net' }[id];
    if (action) keyTitle(b, label, action);
    return b;
  }

  // 0.47.2 (ENTE 10.12.: "Irgendwie soll der Weg genau gespeichert sein … Wenn ich zweimal auf ein Tool klicke, dann
  // möchte ich im Hauptfenster des Tools landen, alles andere wird erstmal so gelassen und kann wieder aufgerufen
  // werden"): the last address per tool (a node counts for the tool it belongs to), kept on this device.
  const toolOfRoute = (route) => (route.kind === 'module' ? route.mod.id : route.kind === 'node' ? toolOfNode(route.path) : route.kind === 'write' ? 'projects' : '');
  // 0.58.0: a note without a project belongs to the inbox
  const toolOfNode = (path) => (path.startsWith('projects/') || path.startsWith('notes/') ? toolOfPath(path) : typeAccent(nodeByPath(path)?.type));
  function notePlace(route) {
    const tool = toolOfRoute(route);
    if (!tool || tool === 'shell' || tool === 'inbox' || !location.hash.startsWith('#/')) return;
    const all = loadPref('rail.last', {}) || {};
    if (all[tool] === location.hash) return;
    all[tool] = location.hash;
    savePref('rail.last', all);
  }
  function lastPlaceIn(id) {
    const at = (loadPref('rail.last', {}) || {})[id];
    if (typeof at !== 'string' || !at.startsWith('#/')) return `#/m/${id}`;
    // a node that is gone: the tool's main window
    if (at.startsWith('#/n/')) { try { if (!nodeByPath(at.slice(4).split('/').map(decodeURIComponent).join('/'))) return `#/m/${id}`; } catch { return `#/m/${id}`; } }
    return at;
  }
  // 0.56.2 (ENTE 28.12.): a tool opens where you last were in it, and its main window lies before that in the history, so
  // Back leads there and not to Heute (on the iPhone there is no double-click to get out of the circle).
  function openTool(id) {
    const home = `#/m/${id}`;
    const last = lastPlaceIn(id);
    if (last !== home && location.hash !== home && location.hash !== last) {
      try { history.pushState({ toollibEntry: ++entrySeq, from: location.hash || '#/home' }, '', home); via = home; } catch { /* then without */ }
    }
    go(last);
  }
  // the main window: what the tool had open is put aside (it stays in the list and in your history), then its start
  const TOOL_OPEN = { library: ['library.open'], scraper: ['research.read', 'collect.open', 'crawl.open'], shelf: ['shelf.project'] };
  function toolHome(id) {
    for (const k of TOOL_OPEN[id] || []) { const v = loadPref(k, null); if (v) savePref(`${k}.aside`, v); savePref(k, k === 'library.open' ? null : ''); }
    if (location.hash === `#/m/${id}`) render(); else go(`#/m/${id}`);
  }

  // 0.58.0: how many notes wait in the inbox, small on its button (module bar and the bar of the phone)
  function withCount(b) {
    b.append(h('span', { class: 'nav-count', 'aria-hidden': 'true' }));
    b.dataset.count = '1';
    showCount(b);
  }
  function showCount(b, n = indexState().ready ? inbox().length : 0) {
    const el = b.querySelector('.nav-count');
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n);
    b.setAttribute('aria-label', n ? `${t('module.inbox.name')}, ${t('start.inbox.count', { n })}` : t('module.inbox.name'));
  }
  const showCounts = () => { const n = indexState().ready ? inbox().length : 0; for (const b of app.querySelectorAll('[data-count]')) showCount(b, n); };
  onNodesChange(showCounts);

  function renderRail(route = currentRoute()) {
    rail.replaceChildren();
    rail.append(h('button', { type: 'button', class: 'brand', 'aria-label': t('nav.home'), title: t('nav.home'), onclick: () => go('#/home') },
      h('span', { class: 'brand-loom' }, loomMark(26)), h('span', { class: 'brand-name', text: t('app.name') })));
    // 0.36.1 (Ordnung): the tools in three groups, each with a small name: work, knowledge, tools
    const list = h('div', { class: 'rail-modules' });
    const nodeModule = route.kind === 'node' ? toolOfNode(route.path) : '';
    const home = railButton({ id: 'home', iconName: 'home', label: t('nav.home'), active: route.kind === 'home', accentId: 'shell', onclick: () => go('#/home') });
    const placed = new Set();
    RAIL_GROUPS.forEach(([gid, ids], gi) => {
      const items = ids.map((id) => READY.find((m) => m.id === id)).filter(Boolean);
      if (gi === RAIL_GROUPS.length - 1) items.push(...READY.filter((m) => !m.inArchive && !placed.has(m.id) && !ids.includes(m.id) && !RAIL_GROUPS.some(([, xs]) => xs.includes(m.id))));
      if (gi) list.append(h('span', { class: 'rail-sep', 'aria-hidden': 'true' }));
      list.append(h('span', { class: 'rail-group', text: t(`rail.group.${gid}`) }));
      if (gid === 'work') list.append(home);
      for (const m of items) {
        placed.add(m.id);
        // a collection with its own view (formulary, cheatsheet) and its nodes light up the archive
        const inArc = (id) => !!READY.find((x) => x.id === id)?.inArchive;
        const active = (route.kind === 'module' && (route.mod.id === m.id || (m.id === 'archive' && inArc(route.mod.id)))) || nodeModule === m.id || (m.id === 'archive' && inArc(nodeModule)) || (route.kind === 'form' && m.id === 'archive') || (route.kind === 'write' && m.id === 'projects');
        // 0.39.1: under the heading "Archiv" the button is called "Übersicht" (beside "Netz")
        // 0.47.2 (ENTE 10.12.): a tool opens where you last were in it; a double-click opens its main window (the
        // last place stays and comes back with the next single click from elsewhere)
        const b = railButton({ id: m.id, iconName: m.icon, label: m.id === 'archive' ? t('rail.archive') : t(`module.${m.id}.name`), active, accentId: m.id, onclick: () => (m.href ? location.assign(m.href) : (active || m.id === 'inbox' ? go(`#/m/${m.id}`) : openTool(m.id))) });
        if (m.id === 'inbox') withCount(b);
        if (!m.href) { b.addEventListener('dblclick', () => toolHome(m.id)); onLongPress(b, () => toolHome(m.id)); }
        list.append(b);
      }
    });
    rail.append(list);
    rail.append(h('div', { class: 'rail-spacer' }));
    rail.append(themeButton());
    rail.append(railButton({ id: 'settings', iconName: 'settings', label: t('nav.settings'), active: route.kind === 'settings', accentId: 'shell', onclick: () => go('#/settings') }));
    rail.append(h('div', { class: 'rail-status' }, statusItems()));
  }

  // Light or dark with one tap (0.25.0). The first tap leaves "like the device" and takes the other shade; the choice
  // stays until you change it here or under Settings › Look ("Like the device" brings the automatic back).
  function themeButton() {
    const dark = shownTheme() === 'dark';
    const label = t(dark ? 'theme.toLight' : 'theme.toDark');
    const tile = iconEl(dark ? 'sun' : 'moon', 'tile');
    paintAccent(tile, 'shell');
    const b = h('button', { type: 'button', class: 'rail-btn theme-btn', 'aria-label': label, title: label, dataset: { id: 'theme', theme: shownTheme(), mode: appearance() }, onclick: toggleTheme },
      tile, h('span', { class: 'rail-label', text: label }), h('span', { class: 'rail-short', 'aria-hidden': 'true', text: t(dark ? 'rail.light' : 'rail.dark') }));
    keyTitle(b, label, 'theme.toggle');
    return b;
  }
  function toggleTheme() { setAppearance(shownTheme() === 'dark' ? 'light' : 'dark'); }
  onThemeChange(() => renderRail());

  function setDrawer(open) {
    app.classList.toggle('drawer-open', open);
  }

  // Swipe from the left edge opens the module bar on the phone, a swipe to the left closes it.
  let touchX = null;
  app.addEventListener('touchstart', (e) => {
    const x = e.touches[0].clientX;
    touchX = (x < 24 || app.classList.contains('drawer-open')) ? x : null;
  }, { passive: true });
  app.addEventListener('touchend', (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (dx > 60) setDrawer(true);
    if (dx < -60) setDrawer(false);
    touchX = null;
  }, { passive: true });

  // ---------------------------------------------------------------- command bar
  const input = h('input', {
    class: 'cmd-input', type: 'search', enterkeyhint: 'go', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'cmd-results', 'aria-autocomplete': 'list',
  });
  const results = h('div', { class: 'cmd-results', id: 'cmd-results', role: 'listbox' });
  const menuBtn = h('button', { type: 'button', class: 'icon-btn menu-btn', onclick: () => setDrawer(!app.classList.contains('drawer-open')) });
  const kbd = h('kbd', { class: 'cmd-kbd', text: formatKeys('cmd.focus')[0] || '' });
  // 0.48.1.1: "?" shows everything the line can do, with examples to tap
  let helpMode = false;
  const wantsHelp = () => helpMode || /^\s*\?\s*$/.test(input.value);
  const helpBtn = h('button', { type: 'button', class: 'cmd-help-btn', text: '?' });
  helpBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  helpBtn.addEventListener('click', () => {
    helpMode = !wantsHelp();
    if (!helpMode && /^\s*\?\s*$/.test(input.value)) input.value = '';
    input.focus({ preventScroll: true });
    showResults();
  });
  onKeysChange(() => { kbd.textContent = formatKeys('cmd.focus')[0] || ''; });
  if (!hasKeyboard()) kbd.hidden = true;
  // "+" creates anything from anywhere; the pill names the project in focus and leads to it
  const plusBtn = h('button', { type: 'button', class: 'icon-btn plus-btn', onclick: () => openCreate() });
  // 0.33.0: Loom, the second voice: the conversation beside the page (Alt+T); on the phone a round button above the bar
  const talkBtn = h('button', { type: 'button', class: 'icon-btn talk-btn', onclick: () => toggleTalk({ go }) });
  const fab = h('button', { type: 'button', class: 'loom-fab', onclick: (e) => { if (fab.dataset.moved) { delete fab.dataset.moved; e.preventDefault(); return; } toggleTalk({ go }); } });
  movableFab(fab);
  const showAloud = () => { for (const b of [talkBtn, fab]) b.classList.toggle('aloud', listening()); };
  onListenChange(showAloud);
  showAloud();
  const pill = h('button', { type: 'button', class: 'focus-pill', hidden: true });
  // 0.32.0: tabs for Heute and the projects you work on, "+" for all projects; 0.33.7: exactly the projects in focus,
  // in the order of their priorities, as many as there are (the row scrolls sideways)
  const tabs = h('div', { class: 'loom-tabs', role: 'tablist', 'aria-label': t('tabs.label') });
  function renderTabs() {
    const route = currentRoute();
    const here = route.kind === 'node' ? route.path : '';
    const tab = (cls, on, label, onclick, ...inner) => h('button', { type: 'button', role: 'tab', class: `loom-tab ${cls}${on ? ' on' : ''}`, 'aria-selected': String(on), title: label, onclick }, ...inner);
    const list = [tab('home', route.kind === 'home', t('nav.home'), () => go('#/home'), h('span', { text: t('nav.home') }))];
    for (const { d: p, visit } of openTabs(here)) {
      const b = tab(`project${visit ? ' visit' : ''}`, here === p.path, visit ? t('tabs.visit', { title: p.title }) : p.title, () => go(nodeHref(p.path)), h('span', { class: 'project-dot', 'aria-hidden': 'true' }), h('span', { text: p.title }));
      paintProject(b, p.slug);
      // 0.33.0: a tab pulled to the right edge opens beside the page (Mac)
      if (!side) draggable(b, { data: { kind: 'tab', hash: nodeHref(p.path), title: p.title }, label: p.title, when: () => window.innerWidth >= 1100 });
      list.push(b);
    }
    list.push(tab('plus', route.kind === 'module' && route.mod.id === 'projects', t('tabs.all'), () => go('#/m/projects'), h('span', { text: '＋' })));
    tabs.replaceChildren(...list);
  }
  const openCreate = () => { hideResults(); input.blur(); createMenu({ go, paint: paintAccent }); };
  function renderPill() {
    const f = focusProject();
    pill.hidden = !f;
    if (!f) return;
    paintProject(pill, f.slug);
    pill.replaceChildren(iconEl('target'), h('span', { class: 'focus-pill-title', text: f.title }));
    pill.title = t('focus.pill', { title: f.title });
    pill.setAttribute('aria-label', pill.title);
    // the drawer (0.18.0): the project in focus from anywhere; the node on screen goes into a section with one tap
    pill.onclick = () => { const r = currentRoute(); openProjectDrawer({ go, current: r.kind === 'node' ? r.path : '' }); };
    pill.title = withKeys(t('focus.pill', { title: f.title }), 'project.drawer');
  }
  let selected = 0;
  let shown = [];

  function renderCmd() {
    menuBtn.innerHTML = icon('menu');
    menuBtn.setAttribute('aria-label', t('nav.menu'));
    input.placeholder = t('commandbar.placeholder');
    input.setAttribute('aria-label', t('commandbar.placeholder'));
    plusBtn.innerHTML = icon('plus');
    helpBtn.title = t('cmdhelp.btn');
    helpBtn.setAttribute('aria-label', t('cmdhelp.btn'));
    keyTitle(plusBtn, t('create.title'), 'create');
    plusBtn.setAttribute('aria-label', t('create.title'));
    if (!cmd.firstChild) {
      // 0.40.5: the focus session (plant and time left) beside +, on every page while it runs
      cmd.append(menuBtn, tabs, h('div', { class: 'cmd-field' }, iconEl('cmdline', 'cmd-icon'), input, kbd, helpBtn), talkBtn, growPill({ go }), plusBtn, pill, results);
      wireGrow();
      wireTexCopy();
      // 0.48.1.1: the forest reaches up behind the bar by exactly its height
      new ResizeObserver(() => app.style.setProperty('--cmd-h', `${cmd.offsetHeight}px`)).observe(cmd);
      app.append(fab);
      keepFabClear(fab, main);
    }
    talkBtn.replaceChildren(loomMark(18), iconEl('mic', 'talk-btn-mic'));
    keyTitle(talkBtn, t('loom.talk'), 'loom.talk');
    talkBtn.setAttribute('aria-label', t('loom.talk'));
    fab.replaceChildren(loomMark(22));
    fab.setAttribute('aria-label', t('loom.talk'));
    renderPill();
    renderTabs();
    if (app.classList.contains('cmd-open')) showResults();
  }

  function commands() {
    const list = [
      { label: t('cmd.home'), keys: 'home übersicht start', icon: 'home', run: () => go('#/home') },
      { label: t('cmd.settings'), keys: 'settings einstellungen preferences kontrollzentrale control centre center', icon: 'settings', run: () => go('#/settings') },
      { label: t(shownTheme() === 'dark' ? 'theme.toLight' : 'theme.toDark'), keys: 'theme hell dunkel light dark mode nacht night aussehen', icon: shownTheme() === 'dark' ? 'sun' : 'moon', run: toggleTheme },
      { label: t('cmd.lang.en'), keys: 'language sprache english englisch en', icon: 'translate', run: () => setLang('en') },
      { label: t('cmd.lang.de'), keys: 'language sprache german deutsch de', icon: 'translate', run: () => setLang('de') },
    ];
    for (const m of READY) {
      const name = t(`module.${m.id}.name`);
      list.push({ label: t('cmd.open', { module: name }), keys: `${m.id} module modul ${t(`module.${m.id}.desc`)} ${m.keys || ''}`, icon: m.icon, accent: m.id, run: () => (m.href ? location.assign(m.href) : go(`#/m/${m.id}`)) });
    }
    for (const a of ACCENTS) {
      list.push({ label: t('cmd.accent', { color: t(`accent.${a.id}`) }), keys: `accent akzent colour color farbe ${a.id}`, icon: 'palette', swatch: a.color, run: () => { setAccent('shell', a.id); refresh(); } });
    }
    list.splice(2, 0, isConfigured()
      ? { label: t('cmd.sync'), keys: 'sync abgleichen abgleich git github pull push holen hochladen knowledge wissen', icon: 'refresh', run: runSync }
      : { label: t('cmd.syncSetup'), keys: 'sync abgleichen abgleich einrichten setup git github token knowledge wissen', icon: 'refresh', run: () => go('#/settings/sync') });
    for (const c of CREATORS) {
      list.push({ label: t(`create.${c.id}.cmd`), keys: `new neu neue neues neuer anlegen erstellen create ${c.keys}`, icon: c.icon, accent: c.accent, run: () => c.run({ go }) });
    }
    // every settings page by its name (0.25.0): "Einstellungen Mac-Helfer", "settings python" …
    for (const pg of PAGES) list.push({ label: t('cmd.settingsPage', { page: t(`settings.sec.${pg.id}`) }), keys: `settings einstellungen ${pg.id} ${t(`settings.sec.${pg.id}.hint`)}`, icon: pg.icon, run: () => go(`#/settings/${pg.id}`) });
    // the node on screen: link it with another one (0.25.0)
    const here = currentRoute();
    if (here.kind === 'node') {
      const d = nodeByPath(here.path);
      if (d && !d.conflict) list.push({ label: t('cmd.link', { title: nodeTitle(d) }), keys: 'link verknüpfen verknüpfung verbinden connect relation beziehung', icon: 'link', run: () => linkFrom(d) });
      if (d && !d.conflict) list.push({ label: t('cmd.netAround', { title: nodeTitle(d) }), keys: 'netz graph network netzwerk um around mindmap', icon: 'net', run: () => go(`#/m/net/${encodeURIComponent(d.slug)}`) });
    }
    list.push({ label: t('cmd.update'), keys: 'update aktualisieren version', icon: 'cloudDown', run: runUpdateCheck });
    list.push({ label: t('cmd.help'), keys: 'help hilfe shortcuts tastenkürzel keyboard', icon: 'info', run: showHelp });
    return list;
  }

  // Every word of the query has to appear in the label or the keywords; hits at the start of a word rank higher.
  function match(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = commands();
    if (!words.length) return all.slice(0, 8);
    const scored = [];
    for (const c of all) {
      const hay = `${c.label} ${c.keys}`.toLowerCase();
      let score = 0;
      let ok = true;
      for (const w of words) {
        const i = hay.indexOf(w);
        if (i < 0) { ok = false; break; }
        score += i === 0 || /\s/.test(hay[i - 1]) ? 2 : 1;
      }
      if (ok) scored.push({ c, score });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, 8).map((s) => s.c);
  }

  // Hits from the knowledge come first; a command with a word that starts with the query moves to the top.
  // Where a jump leads (0.15.1): Start and every tool, in the order of the module bar. Alt+1 … Alt+9 go there too.
  // 0.58.0: the inbox stands second but has no number (Alt+I), so every number leads where it always did
  const jumps = () => [{ id: 'home', icon: 'home', accent: 'shell', label: t('nav.home'), run: () => go('#/home') },
    ...[...READY].sort((a, b) => (b.id === 'inbox') - (a.id === 'inbox')).map((m) => ({ id: m.id, icon: m.icon, accent: m.id, label: t(`rail.${m.id}`) === `rail.${m.id}` ? t(`module.${m.id}.name`) : t(`rail.${m.id}`), run: () => { if (m.href) location.href = m.href; else go(`#/m/${m.id}`); } }))];

  const numbered = () => jumps().filter((j) => j.id !== 'inbox');

  let lastNote = null;
  // 0.52.0: the filter of every search, on top of the list; a tap keeps the field focused and the list where it is
  const bar = filterBar({ place: 'cmd', onChange: () => { input.focus({ preventScroll: true }); selected = 0; showResults({ stay: true }); } });
  function entries(query) {
    const q = query.trim();
    const cmds = match(query);
    const lang = getLang();
    // Nothing typed: the bar is a springboard. Tools as tiles, your projects, what you opened last.
    const plusNote = /^\+\s*\S/.test(q);
    const found = bar.find(plusNote ? '' : q, { limit: bar.on() ? 40 : 8 });
    lastNote = found.note;
    if (!q && !found.on) {
      const focus = focusProject();
      const mine = projects().filter((p) => p.state === 'active').sort((a, b) => (b.path === focus?.path) - (a.path === focus?.path)).slice(0, 4);
      return [
        ...jumps().map((j) => ({ ...j, jump: true, hint: (/^[1-9]$/.exec(String(numbered().findIndex((x) => x.id === j.id) + 1)) || [''])[0] })),
        ...mine.map((p) => ({ project: p, label: p.title, detail: p.steps?.next ? `${t('project.next')} ${p.steps.next}` : p.goal, icon: 'target', accent: 'projects', run: () => go(nodeHref(p.path)) })),
        ...recentPaths().map(nodeByPath).filter((d) => d && d.type !== 'project').slice(0, 5).map((d) => ({ node: d, label: nodeTitle(d, lang), detail: typeLabel(d.type), icon: typeIcon(d.type), accent: typeAccent(d.type), run: () => go(nodeHref(d.path)) })),
      ];
    }
    // A hit found through one of its problems shows that problem instead of the first sentence.
    // 0.30.0, "Problem zuerst": a path whose problems fit what you typed comes first, also when the search ranked it lower
    if (q.length >= 3 && !found.on && !plusNote) {
      const way = searchDetailed(q, { limit: 2, scope: searchScope(), filter: (x) => x.type === 'path' }).hits.find((x) => bestProblem(x, q, lang) || found.hits[0]?.path === x.path);
      if (way) found.hits = [way, ...found.hits.filter((x) => x.path !== way.path)].slice(0, 8);
    }
    const nodes = found.hits.map((d) => {
      return {
        node: d, label: nodeTitle(d, lang),
        detail: [typeLabel(d.type), (q && whyLine(d, q)) || nodeLead(d, lang)].filter(Boolean).join(' · '),
        icon: typeIcon(d.type), accent: typeAccent(d.type), run: () => go(nodeHref(d.path)),
      };
    });
    const ql = q.toLowerCase();
    if (found.on && !plusNote) cmds.length = 0;   // whoever filters looks for knowledge, not for a command
    const strong = q && cmds.length && cmds[0].label.toLowerCase().split(/\s+/).some((w) => w.startsWith(ql));
    const list = strong ? [...cmds.slice(0, 3), ...nodes] : [...nodes, ...cmds.slice(0, nodes.length ? 3 : 8)];
    // Catch what you typed as a note (0.15.0): into the project in focus, otherwise into the inbox. "+ text" puts it first.
    const plus = plusNote;
    const noteText = plus ? q.replace(/^\+\s*/, '') : q;
    if (noteText.length >= 2 && indexState().hasKnowledge) {
      const f = focusProject();
      const note = { label: f ? t('cmd.noteIn', { text: noteText, title: f.title }) : t('cmd.note', { text: noteText }), keys: '', icon: 'edit', accent: 'projects', capture: noteText,
        run: async () => { try { await capture(noteText); toast(f ? t('note.keptIn', { title: f.title }) : t('note.keptInbox'), 'ok'); if (currentRoute().kind === 'home') render(); } catch { toast(t('create.failed'), 'error', 5000); } } };
      if (plus) return [note];
      list.push(note);
    }
    // Search the literature for what you typed (0.14.0); a DOI or an arXiv id comes first.
    if (q.length >= 3) {
      const research = { label: t('cmd.research', { query: q }), keys: '', icon: 'globe', accent: 'scraper', run: () => { queueSearch(q); go('#/m/scraper'); } };
      if (parseQuery(q).kind !== 'text') list.unshift(research); else list.push(research);
      // an address or "crawl <address>" (0.14.3): go through the website
      const address = parseQuery(q).kind === 'text' ? parseStart(q) : null;
      if (address) {
        const crawl = { label: t('cmd.crawl', { address: address.replace(/^https?:\/\//, '') }), keys: '', icon: 'globe', accent: 'scraper', run: () => { savePref('crawl.open', address); go('#/m/scraper'); } };
        list.unshift(crawl);
      }
    }
    return list;
  }

  function footText() {
    const s = indexState();
    if (!s.ready || s.building) return t('commandbar.indexing');
    if (!s.hasKnowledge) return t('commandbar.noKnowledge');
    return t('commandbar.indexed', { count: s.count });
  }

  // The help (0.48.1.1): what the line understands, grouped, each with an example that a tap puts into the line
  function lineHelp() {
    const S = (cls, text) => h('span', { class: cls, text });
    const row = (syn, key, ex, run) => ({ syn, key, ex, run });
    return [
      ['find', [
        row([S('ha', t('cmdhelp.arg.words'))], 'find.words', t('cmdhelp.ex.words')),
        row([S('ha', t('cmdhelp.arg.empty'))], 'find.empty', ''),
      ]],
      ['keep', [
        row([S('hv', '+ '), S('ha', t('cmdhelp.arg.text'))], 'keep.plus', t('cmdhelp.ex.plus')),
      ]],
      ['research', [
        row([S('ha', t('cmdhelp.arg.topic'))], 'research.topic', t('cmdhelp.ex.topic')),
        row([S('ha', t('cmdhelp.arg.doi'))], 'research.doi', 'arXiv:1706.03762'),
        row([S('ha', t('cmdhelp.arg.url'))], 'research.url', 'example.org'),
      ]],
      ['cmds', [
        row([S('hv', t('cmdhelp.verb.new')), ' ', S('ha', t('cmdhelp.arg.what'))], 'cmds.new', t('cmdhelp.ex.new')),
        row([S('ha', t('cmdhelp.arg.tool'))], 'cmds.tool', t('cmdhelp.ex.tool')),
        row([S('hv', t('cmdhelp.verb.settings')), ' ', S('ha', t('cmdhelp.arg.page'))], 'cmds.settings', t('cmdhelp.ex.settings')),
        row([S('hv', t('cmdhelp.verb.theme'))], 'cmds.theme', t('cmdhelp.ex.theme')),
        row([S('hv', 'sync')], 'cmds.sync', 'sync'),
        row([S('hv', t('cmdhelp.verb.here'))], 'cmds.here', t('cmdhelp.ex.here')),
        row([S('hv', t('cmdhelp.verb.lang'))], 'cmds.lang', t('cmdhelp.ex.lang')),
      ]],
    ];
  }
  // the list opens right under the line, as wide as it (0.48.1.1); on the phone it stays as it was
  function placeResults() {
    const f = cmd.querySelector('.cmd-field');
    if (!f || window.innerWidth < 760) { results.style.left = results.style.right = results.style.width = ''; return; }
    const w = Math.max(f.offsetWidth, 480);
    results.style.left = `${Math.max(8, Math.min(f.offsetLeft, cmd.clientWidth - w - 8))}px`;
    results.style.width = `${w}px`;
    results.style.right = 'auto';
  }
  function showHelpList() {
    shown = [];
    results.replaceChildren();
    const box = h('div', { class: 'cmd-help' }, h('p', { class: 'cmd-help-intro', text: t('cmdhelp.intro') }));
    for (const [group, rows] of lineHelp()) {
      box.append(h('div', { class: 'cmd-sec', text: t(`cmdhelp.g.${group}`) }));
      for (const r of rows) {
        const b = h('button', { type: 'button', class: 'cmd-help-row' },
          h('span', { class: 'hs' }, ...r.syn),
          h('span', { class: 'he', text: t(`cmdhelp.${r.key}`) }),
          r.ex ? h('span', { class: 'hx' }, t('cmdhelp.eg'), ' ', h('em', { text: r.ex })) : null);
        b.addEventListener('pointerdown', (e) => e.preventDefault());
        b.addEventListener('click', () => { helpMode = false; input.value = r.ex; selected = 0; input.focus({ preventScroll: true }); showResults(); });
        box.append(b);
      }
    }
    if (hasKeyboard()) {
      const k = (keys, label) => [h('kbd', { text: keys }), ` ${label}  `];
      const all = h('button', { type: 'button', class: 'btn small', text: t('cmdhelp.allKeys') });
      all.addEventListener('pointerdown', (e) => e.preventDefault());
      all.addEventListener('click', () => { helpMode = false; input.value = ''; hideResults(); input.blur(); showHelp(); });
      box.append(h('div', { class: 'cmd-help-keys' },
        ...k(formatKeys('cmd.focus')[0] || '', t('cmdhelp.k.line')), ...k('?', t('cmdhelp.k.help')), ...k('↑↓', t('help.choose')),
        ...k('↵', t('help.run')), ...k(formatKeys('cmd.note')[0] || '', t('cmdhelp.k.note')), ...k('Esc', t('help.close')), all));
    }
    results.append(box);
    input.setAttribute('aria-activedescendant', '');
    app.classList.add('cmd-open', 'cmd-help');
    placeResults();
    input.setAttribute('aria-expanded', 'true');
  }

  function showResults({ stay = false } = {}) {
    const at = results.scrollTop;
    if (wantsHelp()) { showHelpList(); return; }
    app.classList.remove('cmd-help');
    shown = entries(input.value);
    selected = Math.min(selected, Math.max(shown.length - 1, 0));
    results.replaceChildren();
    let section = null;
    let tiles = null;
    const words = input.value.trim();
    if (!/^\+\s*\S/.test(words) && indexState().hasKnowledge) results.append(bar.el);
    if ((words || bar.on()) && !shown.some((c) => c.node) && !shown.some((c) => c.capture && /^\+/.test(words)) && (bar.on() || searchScope().length)) results.append(bar.none(''));
    shown.forEach((c, i) => {
      const kind = c.jump ? 'jump' : c.project ? 'projects' : c.node ? (words || bar.on() ? 'hits' : 'recent') : 'commands';
      if (kind !== section) {
        section = kind;
        results.append(h('div', { class: 'cmd-sec', text: t(`commandbar.${kind}`) }));
        // how the hits were found (0.19.0): a corrected word, other names, what you opened before
        if (kind === 'hits' && lastNote) { const n = searchNote(lastNote, 'cmd-note'); if (n) results.append(n); }
        if (kind === 'jump') { tiles = h('div', { class: 'cmd-jumps' }); results.append(tiles); }
      }
      if (c.jump) {
        const tile = iconEl(c.icon, 'tile');
        paintAccent(tile, c.accent);
        const b = h('div', { class: `cmd-row cmd-jump${i === selected ? ' sel' : ''}`, role: 'option', id: `cmd-opt-${i}`, 'aria-selected': String(i === selected), dataset: { id: c.id } }, tile, h('span', { class: 'cmd-label', text: c.label }), c.hint ? h('kbd', { text: c.hint }) : null);
        b.addEventListener('pointerdown', (e) => e.preventDefault());
        b.addEventListener('click', () => runAt(i));
        tiles.append(b);
        return;
      }
      const lead = c.swatch ? h('span', { class: 'swatch small', style: { background: c.swatch } }) : iconEl(c.icon, 'tile small');
      if (c.accent) paintAccent(lead, c.accent);
      const text = c.detail ? h('span', { class: 'cmd-text' }, h('span', { class: 'cmd-label', text: c.label }), h('span', { class: 'cmd-detail' }, ...(c.node ? withFormulas(c.detail) : [c.detail]))) : h('span', { class: 'cmd-label', text: c.label });
      const row = h('div', { class: `cmd-row${i === selected ? ' sel' : ''}`, role: 'option', id: `cmd-opt-${i}`, 'aria-selected': String(i === selected) }, lead, text);
      if (c.node?.code) {
        const copy = h('button', { type: 'button', class: 'icon-btn cmd-copy', title: t('node.copyCode'), 'aria-label': `${t('node.copyCode')}: ${c.label}`, html: icon('copy') });
        copy.addEventListener('pointerdown', (e) => e.preventDefault());
        copy.addEventListener('click', (e) => { e.stopPropagation(); copyWithToast(c.node.code); });
        row.append(copy);
      }
      row.addEventListener('pointerdown', (e) => e.preventDefault());
      row.addEventListener('click', () => runAt(i));
      results.append(row);
    });
    if (!shown.length && !bar.on()) results.append(h('div', { class: 'cmd-empty', text: t('commandbar.empty') }));
    results.append(h('div', { class: 'cmd-foot', text: footText() }));
    input.setAttribute('aria-activedescendant', shown.length ? `cmd-opt-${selected}` : '');
    app.classList.add('cmd-open');
    placeResults();
    input.setAttribute('aria-expanded', 'true');
    if (stay) results.scrollTop = at; else keepInList(results.querySelector('.cmd-row.sel'));
  }

  // Scrolls only the list so the chosen row is seen. scrollIntoView also moved the page on the iPhone (0.22.0).
  function keepInList(row) {
    if (!row) return;
    const r = row.getBoundingClientRect();
    const box = results.getBoundingClientRect();
    if (r.top < box.top + 6) results.scrollTop -= box.top + 6 - r.top;
    else if (r.bottom > box.bottom - 6) results.scrollTop += r.bottom - (box.bottom - 6);
  }

  function hideResults() {
    helpMode = false;
    app.classList.remove('cmd-open', 'cmd-help');
    input.setAttribute('aria-expanded', 'false');
  }

  function runAt(i) {
    const c = shown[i];
    if (!c) return;
    // a node opened after a search: the words lead to it next time (0.19.0)
    if (c.node && input.value.trim()) rememberPick(input.value.trim(), c.node.slug);
    input.value = '';
    selected = 0;
    bar.clear();
    keepUntil = 0;
    hideResults();
    input.blur();
    c.run();
  }

  input.addEventListener('focus', () => { selected = 0; showResults(); });
  input.addEventListener('input', () => { selected = 0; if (input.value.trim() && input.value.trim() !== '?') helpMode = false; showResults(); });
  // 0.44.3: on the phone a tap on a chip of the filter takes the focus from the field, although the chip keeps
  // it with preventDefault on a mouse: the list closed. A tap inside the list now keeps it open and the field focused.
  let keepUntil = 0;
  // The same tap on "?", on an example of the help and on the copy button; and whoever already has the focus back when
  // the timer looks (the iPhone takes it at the tap, the click returns it) keeps the list. hasFocus: another window closes it.
  const keepOpen = (e) => { if (e.target.closest(e.pointerType === 'mouse' ? '.sf, .sf-none' : '.sf, .sf-none, .cmd-help-btn, .cmd-help-row, .cmd-copy')) keepUntil = Date.now() + 600; };
  results.addEventListener('pointerdown', keepOpen, true);
  helpBtn.addEventListener('pointerdown', keepOpen);
  input.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === input && document.hasFocus()) return;
    if (Date.now() < keepUntil) { input.focus({ preventScroll: true }); return; }
    if (results.contains(document.activeElement)) return;   // 0.52.0: Tab leads into the filter
    hideResults();
  }, 120));
  results.addEventListener('focusout', () => setTimeout(() => { if (Date.now() >= keepUntil && document.activeElement !== input && !results.contains(document.activeElement)) hideResults(); }, 120));
  results.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.focus(); } });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); selected = Math.min(selected + 1, shown.length - 1); showResults(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selected = Math.max(selected - 1, 0); showResults(); }
    else if (matches(e, 'cmd.copy') && shown[selected]?.node?.code) { e.preventDefault(); copyWithToast(shown[selected].node.code); }
    else if (matches(e, 'cmd.note')) { e.preventDefault(); const i = shown.findIndex((c) => c.capture); if (i >= 0) runAt(i); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!wantsHelp()) runAt(selected); }
    else if (e.key === 'Escape' && helpMode && !/^\s*\?\s*$/.test(input.value)) { e.preventDefault(); helpMode = false; showResults(); }
    else if (e.key === 'Escape') { e.preventDefault(); input.value = ''; bar.clear(); keepUntil = 0; hideResults(); input.blur(); }
  });

  // the keys of Settings › Keys (0.17.0); Alt+1 … 9 and Escape stay as they are
  bind({
    'cmd.focus': () => { input.focus(); },
    create: () => { if (document.querySelector('.modal-backdrop, .sheet-backdrop')) return false; openCreate(); },
    // 0.48.1.1: "?" opens the line with everything it can do; the list of keys is a button there
    help: () => { if (document.querySelector('.modal-backdrop, .sheet-backdrop')) return false; helpMode = true; input.focus(); showResults(); },
    'go.home': () => go('#/home'),
    'go.inbox': () => go('#/m/inbox'),
    'go.projects': () => go('#/m/projects'),
    'go.write': () => go('#/m/library'),
    'go.research': () => go('#/m/scraper'),
    'go.net': () => { const r = currentRoute(); const d = r.kind === 'node' ? nodeByPath(r.path) : null; go(d && !d.conflict ? `#/m/net/${encodeURIComponent(d.slug)}` : '#/m/net'); },
    'go.settings': () => go('#/settings'),
    sync: () => { runSync(); },
    'theme.toggle': () => { toggleTheme(); },
    'node.link': () => {
      if (document.querySelector('.modal-backdrop, .sheet-backdrop')) return false;
      const r = currentRoute();
      const d = r.kind === 'node' ? nodeByPath(r.path) : null;
      if (!d || d.conflict) return false;
      linkFrom(d);
    },
    'project.drawer': () => { if (document.querySelector('.modal-backdrop, .sheet-backdrop')) return false; const r = currentRoute(); openProjectDrawer({ go, current: r.kind === 'node' ? r.path : '' }); },
    'loom.talk': () => { if (document.querySelector('.modal-backdrop, .sheet-backdrop')) return false; toggleTalk({ go }); },
  });
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) {
      // On a Mac, Option+digit types signs ([ ] | \ { } on a German keyboard). While you type, the sign wins over the jump.
      if (typing && !/^[1-9]$/.test(e.key)) return;
      const j = numbered()[Number(e.code.slice(5)) - 1];
      if (j) { e.preventDefault(); hideResults(); input.blur(); j.run(); }
    }
    // Escape closes the top dialog or sheet. In a text field it is left to the field (it may clear it), except in a
    // sheet: there Escape closes the sheet as a whole (0.26.0; before, a sheet with a field in focus stayed open)
    else if (e.key === 'Escape') {
      const el = document.activeElement;
      const field = typing && !(el?.tagName === 'INPUT' && /^(checkbox|radio|range|button|submit|color)$/.test(el.type));
      const inSheet = !!el?.closest?.('.panel-sheet, .action-sheet');
      if (!field || inSheet) { if (!closeTopModal()) setDrawer(false); }
    }
  });

  function showHelp() {
    const rows = [
      ...helpRows().filter((r) => r.keys.length).map((r) => [r.keys.join('  '), t(`keys.${r.id}`)]),
      ['↑ ↓', t('help.choose')],
      ['Enter', t('help.run')],
      ['Esc', t('help.close')],
    ];
    const more = h('button', { type: 'button', class: 'btn small', onclick: () => { closeTopModal(); go('#/settings/keys'); } }, h('span', { text: t('help.change') }));
    modal({
      title: t('help.title'),
      body: h('div', {}, h('dl', { class: 'keys' }, rows.flatMap(([k, v]) => [h('dt', {}, h('kbd', { text: k })), h('dd', { text: v })])), hasKeyboard() ? h('div', { class: 'btn-row' }, more) : null),
      actions: [{ label: t('action.close'), value: true, kind: 'primary' }],
    });
  }

  async function runUpdateCheck() {
    toast(t('update.checking'));
    const result = await checkForUpdate();
    if (result === 'none') toast(t('update.none'), 'ok');
    else if (result === 'unavailable') toast(t('update.unavailable'), 'info', 4000);
  }

  // ---------------------------------------------------------------- sync
  async function runSync() {
    if (!isConfigured()) {
      toast(t('sync.err.notConfigured'), 'info', 4000);
      go('#/settings/sync');
      return;
    }
    try {
      const r = await syncKnowledge();
      if (r.conflicts.length) toast(t('sync.done.conflicts', { count: r.conflicts.length }), 'error', 6000);
      else if (r.kind === 'cloned') toast(t('sync.done.cloned', { count: r.nodes }), 'ok', 3500);
      else if (r.kind === 'pushed') toast(t('sync.done.pushed', { count: r.uploaded }), 'ok');
      else toast(t(`sync.done.${r.kind}`), 'ok');
    } catch {
      toast(syncState().error, 'error', 6000);
    }
  }

  // what the last sync brought from elsewhere: null = anything may have changed (the first index, a new copy)
  let incoming = null;
  const brought = (list, test) => list === null || list.some(test);
  // While a sync runs only the status bar and the Sync buttons change; afterwards Home shows the new numbers.
  let wasBusy = false;
  const syncKey = (l) => (l ? `${l.head}|${l.nodes}|${l.kind === 'cloned'}` : '');
  let lastKey = syncKey(syncState().last);
  onSyncChange((s) => {
    const key = syncKey(s.last);
    if (key !== lastKey && !s.busy) {
      // A sync that only uploaded your own changes brings nothing new: the index has them already (0.31.0; until
      // then every upload rebuilt it and drew the open view again, which threw you out of the canvas and the reader).
      if (s.last?.kind !== 'pushed' && s.last?.kind !== 'upToDate') {
        incoming = Array.isArray(s.last?.incoming) ? s.last.incoming : null;
        updateIndex(incoming); // after a sync that brought something (0.44.0: only those files), or after removing the local copy
      }
    }
    lastKey = key;
    renderStatus();
    for (const b of document.querySelectorAll('[data-sync-btn]')) {
      b.disabled = s.busy;
      b.classList.toggle('busy', s.busy);
      b.lastChild.textContent = s.busy ? (phaseText(s) || t('status.sync.busy')) : t('action.sync');
    }
    // on Start only the time of the last sync changes; what came from elsewhere draws Start again through the index
    if (wasBusy && !s.busy && currentRoute().kind === 'home' && s.last?.time) {
      const el = main.querySelector('.start-synced');
      if (el) el.textContent = t('status.sync.last', { time: formatTime(s.last.time) });
    }
    wasBusy = s.busy;
  });

  // a view is not drawn again under your fingers while you type in it
  const typingInMain = () => main.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.value;
  // You are in the middle of something the open view holds (0.31.0): a dialog or sheet, the canvas on the whole
  // screen, or writing in an editor. A change from elsewhere then waits until you go to another page.
  // 0.56.5: nor right after a tap: you are ticking off, and a button must not move away under your finger
  let tappedAt = 0;
  main.addEventListener('pointerdown', () => { tappedAt = Date.now(); }, true);
  const busyInMain = () => Date.now() - tappedAt < 1500 || typingInMain() || !!document.querySelector('.modal-backdrop, .sheet-backdrop')
    || document.body.classList.contains('pc-full-open') || !!main.querySelector('.dictate-btn.on, .dictate-btn.writing')
    || (main.contains(document.activeElement) && !!document.activeElement.closest('[contenteditable="true"], .cm-editor'));

  // ---------------------------------------------------------------- status bar
  function statusItems() {
    const { ready, version, supported } = pwaState();
    const online = navigator.onLine;
    return [
      h('span', { class: `st ${ready ? 'ok' : ''}` }, iconEl(ready ? 'check' : 'refresh'), h('span', { text: t(ready ? 'status.offlineReady' : 'status.offlinePreparing') })),
      h('span', { class: `st ${online ? '' : 'warn'}` }, iconEl(online ? 'dot' : 'cloudOff'), h('span', { text: t(online ? 'status.online' : 'status.offline') })),
      syncStatusItem(),
      h('span', { class: 'st dim' }, iconEl('server'), h('span', { text: t('status.hub') })),
      h('span', { class: 'st version', text: supported && version ? `v${version}` : '' }),
    ];
  }

  function syncStatusItem() {
    const s = syncState();
    let cls = 'st st-btn';
    let text;
    if (!s.configured) { cls += ' dim'; text = t('status.sync'); }
    else if (s.busy) { cls += ' busy'; text = phaseText(s) || t('status.sync.busy'); }
    else if (s.error) { cls += ' warn'; text = t('status.sync.error'); }
    else if (s.pending) { cls += ' pending'; text = t('status.sync.pending', { count: s.pending }); }
    else if (s.last?.time) { cls += ' ok'; text = t('status.sync.last', { time: formatTime(s.last.time) }); }
    else text = t('status.sync.ready');
    return h('button', { type: 'button', class: cls, title: s.error || t('cmd.sync'), onclick: runSync },
      iconEl(s.error ? 'warn' : s.pending && !s.busy ? 'cloudUp' : 'refresh', s.busy ? 'spin' : ''), h('span', { text }));
  }

  function renderStatus() {
    status.replaceChildren(benchStrip({ n: 4 }), ...statusItems());
    const drawerStatus = rail.querySelector('.rail-status');
    if (drawerStatus) drawerStatus.replaceChildren(...statusItems());
  }

  // ---------------------------------------------------------------- the bar at the bottom of the phone (0.32.0)
  function renderTabbar(route = currentRoute()) {
    const item = (id, iconName, label, on, onclick) => h('button', { type: 'button', class: on ? 'on' : '', 'aria-current': on ? 'page' : null, dataset: { id }, onclick }, iconEl(iconName), h('span', { text: label }));
    const isProject = route.kind === 'node' && nodeByPath(route.path)?.type === 'project';
    // 0.58.0 (ENTE 29.12.): Heute, Inbox, Projekte, Library; research is with the other tools behind "More"
    const box = item('inbox', 'inbox', t('module.inbox.name'), (route.kind === 'module' && route.mod.id === 'inbox') || (route.kind === 'node' && toolOfNode(route.path) === 'inbox'), () => go('#/m/inbox'));
    withCount(box);
    tabbar.replaceChildren(
      item('home', 'home', t('nav.home'), route.kind === 'home', () => go('#/home')),
      box,
      item('projects', 'target', t('module.projects.name'), (route.kind === 'module' && route.mod.id === 'projects') || isProject, () => go('#/m/projects')),
      item('shelf', 'shelf', t('module.shelf.name'), route.kind === 'module' && route.mod.id === 'shelf', () => go('#/m/shelf')),
      item('tools', 'more', t('tabbar.more'), false, () => setDrawer(true)));
    tabbar.setAttribute('aria-label', t('tabbar.label'));
  }

  // ---------------------------------------------------------------- updates
  let updateBar = null;
  onPwaChange((s) => {
    renderStatus();
    if (s.waiting && !updateBar) {
      updateBar = h('div', { class: 'update-bar', role: 'status' },
        iconEl('sparkle'), h('span', { text: t('update.ready') }),
        h('button', { type: 'button', class: 'btn primary', text: t('action.reload'), onclick: applyUpdate }));
      app.append(updateBar);
    }
  });

  // ---------------------------------------------------------------- viewport
  // On the iPhone the keyboard shrinks the visible area; the shell follows the visual viewport.
  const vv = window.visualViewport;
  // With the keyboard open the iPhone may also slide the visible area down to show the cursor; the app (fixed) sits on
  // the visible area with its offset (--vv-top), so the bar above the keyboard sits right on it. Values are only set
  // when they change: these events come many times a second while the iPhone slides, and every new value on <html>
  // makes the browser work through all styles again (0.23.1).
  let fitted = { h: '', top: '', kb: null };
  // 0.33.8: newer iOS shrinks innerHeight together with the visible area when the keyboard opens, so "innerHeight
  // minus visible height" stayed small and the keyboard was never noticed (the bar at the bottom and the room for
  // Loom's button stayed above the keyboard: a grey strip). Now the tallest height seen without a text field in focus
  // is the measure (new on turning the phone), and only a focused text field can mean a keyboard.
  let tallest = 0;
  let tallW = 0;
  const typing = () => { const a = document.activeElement; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) && !/^(checkbox|radio|button|submit|range|color|file)$/.test(a.type || ''); };
  // The iPhone draws the text cursor itself, where the field stood when it last asked. When only the field moves (the
  // keyboard opens, the bar slides up), WebKit does not ask again, and the cursor can stay beside the line. It does ask
  // when an animation on the field ends: so once all is still, an empty one runs on it, which changes nothing you see.
  let caretTimer = 0;
  function settleCaret() {
    if (typing()) document.activeElement.animate?.([], { duration: 1 });
  }
  function fitViewport() {
    const height = vv ? vv.height : window.innerHeight;
    if (window.innerWidth !== tallW) { tallW = window.innerWidth; tallest = 0; }
    const editing = typing();
    if (!editing) tallest = Math.max(tallest, height, window.innerHeight);
    const keyboard = vv ? editing && Math.max(tallest, window.innerHeight) - vv.height > 140 : false;
    const h = `${Math.round(height)}px`;
    const top = `${keyboard && vv ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`;
    const root = document.documentElement;
    if (h !== fitted.h) root.style.setProperty('--app-h', h);
    if (top !== fitted.top) root.style.setProperty('--vv-top', top);
    if (keyboard !== fitted.kb) app.classList.toggle('kb-open', keyboard);
    fitted = { h, top, kb: keyboard };
    if (window.scrollY && !keyboard) window.scrollTo(0, 0);
    clearTimeout(caretTimer);
    if (keyboard) caretTimer = setTimeout(settleCaret, 120);
  }
  vv?.addEventListener('resize', fitViewport);
  vv?.addEventListener('scroll', fitViewport);
  window.addEventListener('resize', fitViewport);
  // focus moves before the keyboard has finished: look again once it has settled
  document.addEventListener('focusin', () => { fitViewport(); setTimeout(fitViewport, 350); });
  document.addEventListener('focusout', () => setTimeout(fitViewport, 120));
  fitViewport();
  // Toollib is an app, not a page: no zooming with two fingers (iPhone; the Kladde did this for itself already).
  // Zooming in by itself when a small text field gets the focus is off through maximum-scale=1 in index.html.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  // the height of the command bar, so its list fits above it on the phone (0.22.0)
  const cmdHeight = () => document.documentElement.style.setProperty('--cmd-h', `${Math.round(cmd.offsetHeight)}px`);
  if (window.ResizeObserver) new ResizeObserver(cmdHeight).observe(cmd);
  cmdHeight();

  // Another window (the research window) changed nodes: take them into the index here too.
  onAnnounce(async (msg) => {
    if (msg.kind !== 'nodes' || !Array.isArray(msg.paths)) return;
    for (const p of msg.paths) await refreshNode(p);
    refreshPending();
    window.dispatchEvent(new CustomEvent('toollib:nodes', { detail: msg.paths }));
    const route = currentRoute();
    if (route.kind !== 'node' || !msg.paths.includes(route.path)) return;
    // 0.49.1: not under your hands either: while you write here, it waits like what a sync brings
    if (busyInMain()) { stale = !staleWaiting ? [...msg.paths] : stale && [...stale, ...msg.paths]; staleWaiting = true; } else render();
  });

  // Sync by itself (0.14.1.1): quiet, only a clash is reported. The page beside (0.33.0) leaves it to this window.
  if (!side) startAutoSync({ onDone: (r) => { if (r.conflicts.length) toast(t('sync.done.conflicts', { count: r.conflicts.length }), 'error', 6000); } });

  window.addEventListener('online', renderStatus);
  window.addEventListener('offline', renderStatus);
  window.addEventListener('hashchange', render);
  onLangChange(refresh);

  // The index is built in the background; views that show knowledge are drawn again once it is ready.
  // After a sync only a view whose own file came from elsewhere is drawn again (0.31.0): the node you look at, the
  // list of projects; Start always. Links drawn anywhere follow by themselves
  // (relations.js, onRelationsChange).
  onIndexChange((s) => {
    if (s.building) return;
    if (app.classList.contains('cmd-open')) showResults();
    renderPill();
    renderTabs();
    const came = incoming;
    incoming = null;
    // 0.44.0: while you are busy in the view, what came waits and is drawn as soon as you are done (until then it
    // was dropped, and Today showed an old inbox until you went to another page and back)
    if (busyInMain()) { stale = !staleWaiting ? came : stale && came ? [...stale, ...came] : null; staleWaiting = true; return; }
    redrawFor(came);
  });
  function redrawFor(came) {
    const route = currentRoute();
    if (route.kind === 'home') render();
    // (a project's canvas file is not among them: the canvas reads its places again by itself)
    else if (route.kind === 'node' && brought(came, (p) => p === route.path)) render();
    else if (route.kind === 'module' && route.mod.id === 'projects' && brought(came, (p) => p.startsWith('projects/'))) render();
  }
  // a cheap look twice a second, only while something waits
  setInterval(() => {
    if (!staleWaiting || busyInMain()) return;
    const came = stale;
    staleWaiting = false;
    stale = null;
    redrawFor(came);
  }, 500);

  // What is new joins the project in focus (0.15.0); a change of the focus shows in the pill and on Start.
  startAutoLink();
  onFocusChange(() => {
    renderPill();
    renderTabs();
    const route = currentRoute();
    if (route.kind === 'home' || (route.kind === 'module' && route.mod.id === 'projects')) render();
  });
  // a search from a widget (0.28.0, a link tile with a search): into the command bar, with its results
  window.addEventListener('toollib:search', (e) => {
    input.value = String(e.detail || '').slice(0, 200);
    input.focus();
    input.dispatchEvent(new Event('input'));
  });
  // the project in focus took a node in: the node you look at shows it
  window.addEventListener('toollib:linked', (e) => {
    const route = currentRoute();
    // 0.37.0: also not while you write or dictate in the note's editor (before: only plain fields counted)
    if (route.kind === 'node' && (e.detail || []).includes(route.path) && !busyInMain()) render();
  });

  renderCmd();
  renderStatus();
  render();
  buildIndex();
  refreshPending(); // changes from an earlier visit that are not uploaded yet
  // a run through a website the app was closed in (0.14.3) goes on
  if (side) return;
  // the page beside opened before (0.33.0) comes back
  { const was = loadPref('side.route', ''); if (was && typeof was === 'string' && was.startsWith('#/')) openSide(was); }
  resumeInterrupted().then((title) => { if (title) toast(t('crawl.resumed', { title }), 'info', 4000); }).catch((e) => console.warn('Crawl not resumed', e));
  // the Toollib in the Mac helper (0.14.4 part 2): runs that devices hand to the Mac
  startBackground();
  // 0.35.0: queries of "Daten sammeln" that fetch again by themselves (hourly, daily, weekly) while Loom is open
  startCollectSchedule();
  // PDFs you put into the inbox on your Mac (0.14.4) come in by themselves while Toollib is open and the helper answers
  watchInbox({ title: () => t('inbox.folder'), onDone: (r) => toast(r.added ? t('inbox.done', { n: r.added }) : t('inbox.result', r), r.failed ? 'warn' : 'ok', 5000) })
    .catch((e) => console.warn('PDF inbox', e));
}

// 0.34.0 (ENTE, 24.11.: "das muss immer drüber sein"): Loom's round button on the phone never lies on the buttons
// of a tool. Tools that fill the height (Kladde, Kobra, the reader, the network …) have their own bars at the foot;
// the button sat on Kladde's undo, redo and magnifier. After every change of the page the button looks at what lies
// under its usual place; is there something to tap, it rises above the bar that holds it (a row across the screen).
// Pages that flow keep it where it is: their content scrolls past it and ends in room left for it (.main::after).
const FULL_VIEWS = new Set(['research', 'net', 'kobra', 'kladde', 'library-open', 'source']);
function inScroller(el, main) {
  for (let up = el.parentElement; up && up !== main; up = up.parentElement) {
    const o = getComputedStyle(up).overflowY;
    if ((o === 'auto' || o === 'scroll') && up.scrollHeight > up.clientHeight + 4) return true;
  }
  return false;
}
function keepFabClear(fab, main) {
  const TAP = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])';
  let queued = false;
  const phone = window.matchMedia('(max-width: 759px)');
  const place = () => {
    queued = false;
    // on the Mac (no round button) and on pages that flow nothing is measured
    const off = !phone.matches || !FULL_VIEWS.has(main.dataset.view || '');
    if (off && !fab.classList.contains('lifted')) return;
    fab.style.bottom = '';
    fab.classList.remove('lifted');
    if (off || !fab.isConnected || getComputedStyle(fab).display === 'none') return;
    const vh = window.innerHeight;
    for (let round = 0; round < 3; round++) {
      const r = fab.getBoundingClientRect();
      if (!r.width) return;
      let top = Infinity;
      for (const [x, y] of [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]]) {
        for (const el of document.elementsFromPoint(x, y)) {
          if (el === fab || fab.contains(el) || !main.contains(el)) continue;
          const tap = el.closest(TAP);
          // a drawing surface or a page you can focus is not a button: the button may lie on it
          if (!tap || !main.contains(tap) || tap === main || tap.getBoundingClientRect().height > 120) continue;
          // 0.37.3: a button in a list that scrolls is not a bar; it scrolls out from under Loom (lifting stopped the
          // round button on the next row of buttons in the library's contents)
          if (inScroller(tap, main)) continue;
          // the bar: the nearest box around the button that spans most of the screen and is not a whole page
          let bar = tap;
          for (let up = tap.parentElement; up && up !== main; up = up.parentElement) {
            const b = up.getBoundingClientRect();
            if (b.height > 180) break;
            bar = up;
            if (b.width >= window.innerWidth * 0.6) break;
          }
          top = Math.min(top, bar.getBoundingClientRect().top);
          break;
        }
      }
      if (top === Infinity) return;
      // never higher than the lower third: there it would lie on the content itself
      if (vh - top + 10 > vh * 0.4) { fab.style.bottom = ''; fab.classList.remove('lifted'); return; }
      fab.style.bottom = `${Math.round(vh - top + 10)}px`;
      fab.classList.add('lifted');
    }
  };
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(place); } };
  // the whole app: a tool switches its bars by attributes on the app too (Kladde's magnifier, the keyboard)
  new MutationObserver(later).observe(fab.parentElement || main, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-view', 'hidden', 'class', 'data-kladde-lupe'] });
  window.addEventListener('resize', later);
  window.visualViewport?.addEventListener('resize', later);
  phone.addEventListener?.('change', later);
  later();
}

// 0.48.1.1 (ENTE 15.12.: "der schwebende Loom-Knopf muss verschiebbar sein", it covered what was behind it): drag the
// button anywhere; let go and it settles at the nearer side, at that height, and stays there (also after a restart).
function movableFab(fab) {
  const put = (pos) => {
    if (!pos) return;
    const y = Math.max(72, Math.min(window.innerHeight - 140, pos.y * window.innerHeight));
    fab.style.top = `${y}px`; fab.style.bottom = 'auto';
    fab.style.left = pos.side === 'left' ? '12px' : 'auto'; fab.style.right = pos.side === 'left' ? 'auto' : '12px';
  };
  put(loadPref('loom.fab', null));
  window.addEventListener('resize', () => put(loadPref('loom.fab', null)));
  let start = null;
  fab.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY, r: fab.getBoundingClientRect(), moving: false }; fab.setPointerCapture?.(e.pointerId); });
  fab.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x; const dy = e.clientY - start.y;
    if (!start.moving && Math.hypot(dx, dy) < 8) return;
    start.moving = true;
    fab.classList.add('moving');
    fab.style.left = `${start.r.left + dx}px`; fab.style.top = `${start.r.top + dy}px`; fab.style.right = 'auto'; fab.style.bottom = 'auto';
  });
  const end = () => {
    if (!start) return;
    if (start.moving) {
      const r = fab.getBoundingClientRect();
      const pos = { side: r.left + r.width / 2 < window.innerWidth / 2 ? 'left' : 'right', y: r.top / window.innerHeight };
      savePref('loom.fab', pos);
      fab.classList.remove('moving');
      put(pos);
      fab.dataset.moved = '1';
      setTimeout(() => { delete fab.dataset.moved; }, 400);
    }
    start = null;
  };
  fab.addEventListener('pointerup', end);
  fab.addEventListener('pointercancel', end);
}
