// Focus with a garden (0.40.5), the parts you see ("grow", so it is not mixed up with the project focus in focus-ui.js):
//   plantSvg(species, progress, { withered, size })   a plant that grows from seed to full with progress 0…1
//   growPill({ go })            beside the command bar while a session runs, on every page: plant, time left; a tap
//                                opens the sheet
//   openGrowSheet({ path, step, go })   start (length, project, step, plant, strict) or watch the running session
//   growWidget(p, ctx)          the project's widget (instead of the old timer): its session, start, its plants
//   renderGarden(main, mod, ctx) #/m/garden: the forest landscape (0.40.6; day, week, month, year), what unlocked,
//                                streak, minutes by project
//   forestLandscape(list, { onPick })   an island of meadow seen from above at an angle, one plant per session
//   growStartWidget({ go })     0.40.7 Heute: the session now — the growing plant, clock, step out; idle: start, today
//   forestStartWidget({ go })   0.40.7 Heute: your forest this week as a small island, today, streak, next plant
//   wireGrow()                  once at start: the clock every second, leaving and coming back, the end of a session
// The rules are in services/grow.js. All text through textContent; plants are SVG built from numbers.
import { h, toast, modal, confirmDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { focusNow, startFocus, giveUp, tickFocus, noteAway, onFocus, leftMs, progressOf, loadGarden, rewards, SPECIES, LENGTHS, GRACE_MS, BREAK_MS, BREAKS, takeBreak, endBreak, breaksLeft, onBreak } from '../services/grow.js';
import { projects, focusProject, loadProject, nextUp } from '../services/projects.js';
import { nodeByPath, onNodesChange } from '../services/search.js';
import { loadPref, savePref } from '../services/prefs.js';
import { pageHead } from './views.js';
import { nodeHref } from './node-view.js';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v)); if (text != null) el.textContent = String(text); return el; };
const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const mmss = (ms) => { const x = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
const ease = (x) => 1 - (1 - x) ** 2;

// ------------------------------------------------------------------ the plants
// Each plant: a stem that rises, leaves that open, and its own crown at the end. Withered: grey-brown and bent.
const LOOK = {
  sprout: { stem: '#5f9e4f', leaf: '#7cc36a', crown: null, h: 0.5 },
  fern: { stem: '#3f8f5a', leaf: '#5fbf7a', crown: 'fronds', h: 0.62 },
  oak: { stem: '#7a5a3a', leaf: '#4f9a4a', crown: 'round', h: 0.8 },
  cherry: { stem: '#6e4a3a', leaf: '#e89bb3', crown: 'blossom', h: 0.78 },
  pine: { stem: '#6b4a32', leaf: '#2f7a55', crown: 'cone', h: 0.86 },
  cactus: { stem: '#4f9a6a', leaf: '#4f9a6a', crown: 'cactus', h: 0.66 },
  birch: { stem: '#e8e4dc', leaf: '#9cc95a', crown: 'tall', h: 0.9 },
  baobab: { stem: '#8a6a4a', leaf: '#6aa04a', crown: 'flat', h: 0.84 },
};
export function plantSvg(species = 'sprout', progress = 1, { withered = false, size = 96 } = {}) {
  const L = LOOK[species] || LOOK.sprout;
  const p = Math.max(0, Math.min(1, progress));
  const g = ease(p);
  const W = 100; const H = 100;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: size, height: size, class: `plant p-${species}${withered ? ' withered' : ''}`, role: 'img', 'aria-label': t(`grow.sp.${species}`) });
  const col = (c) => (withered ? '#8d7f6a' : c);
  // ground
  svg.append(s('ellipse', { cx: 50, cy: 92, rx: 30, ry: 5, class: 'plant-ground' }));
  if (p < 0.04) { svg.append(s('ellipse', { cx: 50, cy: 89, rx: 4, ry: 3, fill: col('#8a6a3a') })); return svg; }   // a seed
  const top = 90 - g * L.h * 78;
  const bend = withered ? 9 : 0;
  const stemW = species === 'cactus' ? 10 + g * 8 : 1.6 + g * (species === 'oak' || species === 'baobab' ? 5 : 3);
  svg.append(s('path', { d: `M50 90 Q ${50 + bend * 0.6} ${(90 + top) / 2} ${50 + bend} ${top}`, stroke: col(L.stem), 'stroke-width': stemW, fill: 'none', 'stroke-linecap': 'round' }));
  // leaves along the stem, opening as it grows
  const leaves = Math.round(g * 4);
  for (let i = 0; i < leaves && species !== 'cactus'; i++) {
    const y = 88 - (i + 1) * ((90 - top) / 5.5);
    const side = i % 2 ? 1 : -1;
    const len = 6 + g * 7;
    svg.append(s('ellipse', { cx: 50 + side * len * 0.7 + bend * ((90 - y) / (90 - top || 1)), cy: y + (withered ? 4 : 0), rx: len * 0.7, ry: len * 0.32, fill: col(L.leaf), transform: `rotate(${side * (withered ? 55 : -28)} ${50 + side * len * 0.7} ${y})` }));
  }
  // the crown, from the last third on
  const c = Math.max(0, (p - 0.55) / 0.45);
  if (c > 0 && L.crown) {
    const x = 50 + bend; const y = top;
    const r = 4 + c * 20;
    if (L.crown === 'round') svg.append(s('circle', { cx: x, cy: y, r, fill: col(L.leaf) }), s('circle', { cx: x - r * 0.55, cy: y + r * 0.25, r: r * 0.7, fill: col('#438a40') }), s('circle', { cx: x + r * 0.55, cy: y + r * 0.2, r: r * 0.65, fill: col('#5aa654') }));
    else if (L.crown === 'blossom') { svg.append(s('circle', { cx: x, cy: y, r, fill: col('#f2b8c9') })); for (let i = 0; i < 6; i++) svg.append(s('circle', { cx: x + Math.cos(i) * r * 0.6, cy: y + Math.sin(i) * r * 0.5, r: r * 0.28, fill: col('#e26b93') })); }
    else if (L.crown === 'cone') svg.append(s('path', { d: `M${x} ${y - r * 1.2} L${x - r * 0.8} ${y + r * 0.9} L${x + r * 0.8} ${y + r * 0.9} Z`, fill: col(L.leaf) }), s('path', { d: `M${x} ${y - r * 0.5} L${x - r} ${y + r * 1.5} L${x + r} ${y + r * 1.5} Z`, fill: col('#286a48') }));
    else if (L.crown === 'fronds') for (let i = -2; i <= 2; i++) svg.append(s('path', { d: `M${x} ${y + 6} q ${i * r * 0.5} ${-r} ${i * r * 0.9} ${-r * 0.2}`, stroke: col(L.leaf), 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round' }));
    else if (L.crown === 'cactus') svg.append(s('path', { d: `M${x - 9} ${y + 18} q -8 0 -8 -10 v -6`, stroke: col(L.leaf), 'stroke-width': 6, fill: 'none', 'stroke-linecap': 'round' }), s('circle', { cx: x, cy: y - 2, r: 3 + c * 3, fill: col('#f28ab0') }));
    else if (L.crown === 'tall') svg.append(s('ellipse', { cx: x, cy: y + r * 0.3, rx: r * 0.55, ry: r * 1.1, fill: col(L.leaf) }));
    else if (L.crown === 'flat') svg.append(s('ellipse', { cx: x, cy: y, rx: r * 1.3, ry: r * 0.45, fill: col(L.leaf) }));
  } else if (L.crown == null && p > 0.6) svg.append(s('circle', { cx: 50 + bend, cy: top - 2, r: 3 + (p - 0.6) * 6, fill: col('#a8dc8a') }));
  return svg;
}

// ------------------------------------------------------------------ the pill beside the command bar
export function growPill({ go } = {}) {
  const pill = h('button', { type: 'button', class: 'fz-pill', hidden: true, 'aria-live': 'off' });
  const draw = () => {
    const x = focusNow();
    if (!x) { pill.hidden = true; return; }
    pill.hidden = false;
    const left = leftMs(x);
    const proj = x.path ? nodeByPath(x.path) : null;
    const brk = onBreak(x);
    pill.replaceChildren(...[plantSvg(x.species, progressOf(x), { withered: x.withered, size: 26 }), h('span', { class: 'fz-pill-time', text: mmss(left) }), brk ? h('span', { class: 'fz-pill-break', text: t('grow.break.pill', { time: mmss(x.breakUntil - Date.now()) }) }) : null, proj && !brk ? h('span', { class: 'fz-pill-proj', text: proj.title }) : null].filter(Boolean));
    pill.classList.toggle('withered', !!x.withered);
    pill.classList.toggle('on-break', brk);
    pill.title = t('grow.pill.title', { time: mmss(left), project: proj?.title || t('create.general') });
    pill.setAttribute('aria-label', pill.title);
  };
  pill.addEventListener('click', () => openGrowSheet({ go }));
  onFocus(() => draw());
  draw();
  return pill;
}

// ------------------------------------------------------------------ the sheet: start or watch
let sheetOpen = false;
export async function openGrowSheet({ path = '', step = '', go } = {}) {
  if (sheetOpen) return;
  sheetOpen = true;
  try {
    if (focusNow()) await watchSheet({ go });
    else await startSheet({ path, step, go });
  } finally { sheetOpen = false; }
}

async function startSheet({ path, step, go }) {
  const garden = await loadGarden().catch(() => []);
  const rw = rewards(garden);
  const open = projects().filter((p) => p.state !== 'done' && !p.conflict);
  let proj = path || focusProject()?.path || '';
  let minutes = Number(loadPref('grow.minutes', 25)) || 25;
  let species = rw.unlocked.includes(loadPref('grow.species', 'sprout')) ? loadPref('grow.species', 'sprout') : 'sprout';
  let strict = loadPref('grow.strict', true) !== false;
  const preview = h('div', { class: 'fz-preview' });
  const showPreview = () => preview.replaceChildren(plantSvg(species, 1, { size: 110 }), h('p', { class: 'muted small', text: `${t(`grow.sp.${species}`)} · ${minutes} min` }));
  // length: presets and a slider
  const len = h('div', { class: 'fz-lengths', role: 'radiogroup', 'aria-label': t('grow.length') });
  const slider = h('input', { type: 'range', min: '5', max: '180', step: '5', value: String(minutes), class: 'fz-slider', 'aria-label': t('grow.length') });
  const drawLen = () => {
    len.replaceChildren(...LENGTHS.map((m) => { const b = h('button', { type: 'button', class: `chip${m === minutes ? ' on' : ''}`, role: 'radio', 'aria-checked': String(m === minutes), text: `${m}` }); b.addEventListener('click', () => { minutes = m; slider.value = String(m); drawLen(); showPreview(); }); return b; }));
  };
  slider.addEventListener('input', () => { minutes = Number(slider.value); drawLen(); showPreview(); });
  // project and step
  const projSel = h('select', { class: 'field', id: 'fz-project' }, h('option', { value: '', text: t('create.general') }), ...open.map((p) => h('option', { value: p.path, text: p.title })));
  projSel.value = proj;
  const stepSel = h('select', { class: 'field', id: 'fz-step' });
  const fillSteps = async () => {
    stepSel.replaceChildren(h('option', { value: '', text: t('grow.step.none') }));
    if (!proj) { stepSel.disabled = true; return; }
    stepSel.disabled = false;
    const p = await loadProject(proj).catch(() => null);
    const open2 = (p?.steps || []).filter((x) => x.status !== 'done');
    for (const x of open2) stepSel.append(h('option', { value: x.text, text: x.text }));
    stepSel.value = step && open2.some((x) => x.text === step) ? step : nextUp(p?.steps || [])?.text || '';
  };
  projSel.addEventListener('change', () => { proj = projSel.value; step = ''; fillSteps(); });
  // plants: unlocked ones to choose, locked ones with what they need
  const plants = h('div', { class: 'fz-species', role: 'radiogroup', 'aria-label': t('grow.plant') });
  const drawPlants = () => plants.replaceChildren(...SPECIES.map((x) => {
    const has = rw.unlocked.includes(x.id);
    const b = h('button', { type: 'button', class: `fz-sp${x.id === species ? ' on' : ''}${has ? '' : ' locked'}`, role: 'radio', 'aria-checked': String(x.id === species), disabled: has ? null : true, title: has ? t(`grow.sp.${x.id}`) : t('grow.locked', { name: t(`grow.sp.${x.id}`), n: x.need - rw.seeds }) },
      plantSvg(x.id, 1, { size: 40, withered: false }), h('span', { class: 'small', text: has ? t(`grow.sp.${x.id}`) : `${x.need - rw.seeds} min` }));
    b.addEventListener('click', () => { species = x.id; drawPlants(); showPreview(); });
    return b;
  }));
  // 0.40.6: the kind of session instead of a checkbox — Loom cannot see which app you use, so you say it here
  const modes = h('div', { class: 'fz-modes', role: 'radiogroup', 'aria-label': t('grow.mode') });
  const drawModes = () => modes.replaceChildren(...[[true, 'device', 'grow.mode.phone', 'grow.mode.phone.hint'], [false, 'window', 'grow.mode.desk', 'grow.mode.desk.hint']].map(([v, ic, k, hint]) => {
    const b = h('button', { type: 'button', class: `fz-mode${strict === v ? ' on' : ''}`, role: 'radio', 'aria-checked': String(strict === v), 'data-mode': v ? 'phone' : 'desk' },
      iconEl(ic), h('b', { text: t(k) }), h('span', { class: 'field-hint', text: t(hint, { s: GRACE_MS / 1000, n: BREAKS, m: BREAK_MS / 60000 }) }));
    b.addEventListener('click', () => { strict = v; drawModes(); });
    return b;
  }));
  drawModes();
  drawLen(); drawPlants(); showPreview(); fillSteps();
  const body = h('div', { class: 'fz-start' },
    preview,
    h('span', { class: 'field-label', text: t('grow.length') }), len, slider,
    h('div', { class: 'fz-row2' },
      h('label', { class: 'set-field', for: 'fz-project' }, h('span', { class: 'field-label', text: t('ws.project') }), projSel),
      h('label', { class: 'set-field', for: 'fz-step' }, h('span', { class: 'field-label', text: t('grow.step') }), stepSel)),
    h('span', { class: 'field-label', text: t('grow.plant') }), plants,
    h('span', { class: 'field-label', text: t('grow.mode') }), modes,
    h('p', { class: 'muted small', text: rw.next ? t('grow.nextUnlock', { name: t(`grow.sp.${rw.next.species}`), n: rw.next.need }) : t('grow.allUnlocked') }));
  const ok = await modal({ title: t('grow.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('grow.plantIt'), value: 'go', kind: 'primary' }] });
  if (ok !== 'go') return;
  savePref('grow.minutes', minutes); savePref('grow.species', species); savePref('grow.strict', strict);
  startFocus({ path: proj, step: stepSel.value, minutes, species, strict });
  toast(t('grow.started', { min: minutes }), 'ok', 3500);
  void go;
}

async function watchSheet({ go }) {
  const x0 = focusNow();
  if (!x0) return;
  const big = h('div', { class: 'fz-big' });
  const clock = h('div', { class: 'fz-clock', 'aria-live': 'off' });
  const what = h('p', { class: 'fz-what' });
  const note = h('p', { class: 'muted small fz-note' });
  // 0.40.6 "Kurz raus": a short break in a strict session, a few times, for emergencies
  const brkBox = h('div', { class: 'fz-break' });
  const draw = () => {
    const x = focusNow();
    if (!x) { close?.(null); return; }
    big.replaceChildren(plantSvg(x.species, progressOf(x), { withered: x.withered, size: 180 }));
    clock.textContent = mmss(leftMs(x));
    const proj = x.path ? nodeByPath(x.path) : null;
    what.replaceChildren(...[proj ? h('a', { href: nodeHref(x.path), text: proj.title }) : h('span', { text: t('create.general') }), x.step ? h('span', { text: ` · ${x.step}` }) : null].filter(Boolean));
    note.textContent = x.withered ? t('grow.witheredNote', { s: x.lost || 0 }) : x.strict ? t('grow.stay', { s: GRACE_MS / 1000 }) : t('grow.loose');
    if (!x.strict || x.withered) { brkBox.replaceChildren(); return; }
    if (onBreak(x)) {
      const back = h('button', { type: 'button', class: 'btn small', id: 'fz-break-end' }, iconEl('check'), h('span', { text: t('grow.break.end') }));
      back.addEventListener('click', () => endBreak());
      brkBox.replaceChildren(h('p', { class: 'fz-break-on', text: t('grow.break.on', { time: mmss(x.breakUntil - Date.now()) }) }), back);
    } else {
      const left = breaksLeft(x);
      const b = h('button', { type: 'button', class: 'btn small', id: 'fz-break', disabled: left < 1 ? true : null }, iconEl('pause'), h('span', { text: t('grow.break', { m: BREAK_MS / 60000 }) }));
      b.addEventListener('click', () => { if (takeBreak()) toast(t('grow.break.started', { m: BREAK_MS / 60000 }), 'info', 4000); });
      brkBox.replaceChildren(b, h('span', { class: 'muted small', text: left < 1 ? t('grow.break.none') : t('grow.break.left', { n: left }) }));
    }
  };
  let close = null;
  const off = onFocus(() => draw());
  draw();
  const v = await modal({ title: t('grow.title'), body: h('div', { class: 'fz-watch' }, big, clock, what, note, brkBox), actions: [{ label: t('grow.giveUp'), value: 'quit', kind: 'danger' }, { label: t('action.close'), value: null, kind: 'primary' }], onOpen: (_, c) => { close = c; } });
  off();
  if (v === 'quit' && await confirmDialog(t('grow.giveUp'), t('grow.giveUp.confirm'), { okLabel: t('grow.giveUp'), danger: true })) {
    const rec = await giveUp();
    toast(rec && rec.minutes >= 1 ? t('grow.gaveUp', { n: rec.minutes }) : t('grow.gaveUp0'), 'info', 5000);
  }
  void go;
}

// ------------------------------------------------------------------ the project's widget
export function growWidget(p, ctx) {
  const box = h('div', { class: 'fz-widget' });
  const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = day(new Date());
  const weekAgo = day(new Date(Date.now() - 6 * 864e5));
  const sum = (f) => (p.time || []).filter(f).reduce((a, x) => a + x.minutes, 0);
  const garden = h('div', { class: 'fz-mini' });
  loadGarden().then((g) => {
    const mine = g.filter((r) => r.path === ctx.path).slice(-12);
    garden.replaceChildren(...mine.map((r) => { const e = plantSvg(r.species, 1, { withered: !r.ok, size: 28 }); e.append(s('title', {}, `${r.day} · ${r.minutes} min${r.step ? ` · ${r.step}` : ''}`)); return e; }));
  }).catch(() => {});
  const draw = () => {
    const x = focusNow();
    const mine = x && x.path === ctx.path;
    const top = h('div', { class: 'fz-w-top' });
    if (mine) {
      top.append(plantSvg(x.species, progressOf(x), { withered: x.withered, size: 64 }), h('div', {}, h('div', { class: 'fz-w-clock', text: mmss(leftMs(x)) }), h('div', { class: 'muted small', text: x.step || '' })));
      top.addEventListener('click', () => openGrowSheet({ go: ctx.go }));
    } else {
      const start = h('button', { type: 'button', class: 'btn small primary fz-w-start' }, iconEl('play'), h('span', { text: x ? t('grow.elsewhere') : t('grow.start') }));
      start.addEventListener('click', () => openGrowSheet({ path: ctx.path, go: ctx.go }));
      top.append(start);
    }
    box.replaceChildren(top, h('p', { class: 'muted small', text: t('timer.stats', { today: sum((r) => r.day === today), week: sum((r) => r.day >= weekAgo) }) }), garden);
  };
  const off = onFocus((what) => { if (!box.isConnected) { off(); return; } if (what === 'end') ctx.redraw?.(); else draw(); });
  draw();
  return box;
}

// ------------------------------------------------------------------ the garden page
export async function renderGarden(main, mod, { go }) {
  main.dataset.view = 'garden';
  const garden = await loadGarden().catch(() => []);
  const rw = rewards(garden);
  const start = h('button', { type: 'button', class: 'btn primary', id: 'fz-go' }, iconEl('play'), h('span', { text: focusNow() ? t('grow.running') : t('grow.start') }));
  start.addEventListener('click', () => openGrowSheet({ go }));
  main.append(pageHead({ kicker: t('grow.kicker', { n: rw.grown }), title: t('module.garden.name'), lead: t('grow.lead'), actions: [start] }));
  const big = (k, v) => h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t(k) }), h('b', { text: v }));
  main.append(h('section', { class: 'card fz-stats' }, h('div', { class: 'ws-sum-row' },
    big('grow.today', `${rw.today} min`), big('grow.week', `${rw.week} min`), big('grow.streak', t('grow.days', { n: rw.streak })), big('grow.seeds', String(rw.seeds))),
  h('p', { class: 'muted small', text: rw.next ? t('grow.nextUnlock', { name: t(`grow.sp.${rw.next.species}`), n: rw.next.need }) : t('grow.allUnlocked') })));
  // 0.40.6 the forest as a landscape: day, week, month or year; ‹ › go back and forth; a tap on a plant tells its story
  main.append(forestCard(garden));
  // minutes by project
  const byProj = new Map();
  for (const r of garden) { const k = r.path || ''; byProj.set(k, (byProj.get(k) || 0) + r.minutes); }
  if (byProj.size) {
    const max = Math.max(...byProj.values());
    main.append(h('section', { class: 'card fz-byproj' }, h('h2', { class: 'ws-h', text: t('grow.byProject') }),
      h('ul', {}, ...[...byProj].sort((a, b) => b[1] - a[1]).map(([k, n]) => h('li', {}, h('span', { class: 'fz-bp-name', text: k ? (nodeByPath(k)?.title || k) : t('create.general') }), h('span', { class: 'fz-bar' }, h('span', { style: `width:${Math.round((n / max) * 100)}%` })), h('span', { class: 'small muted', text: `${n} min` }))))));
  }
  // what you can grow
  main.append(h('section', { class: 'card fz-unlock' }, h('h2', { class: 'ws-h', text: t('grow.plants') }),
    h('div', { class: 'fz-species' }, ...SPECIES.map((x) => h('div', { class: `fz-sp${rw.unlocked.includes(x.id) ? '' : ' locked'}` }, plantSvg(x.id, 1, { size: 48 }), h('span', { class: 'small', text: rw.unlocked.includes(x.id) ? t(`grow.sp.${x.id}`) : t('grow.needs', { n: x.need }) }))))));
  const off = onNodesChange(() => { if (!main.isConnected) off?.(); });
}

// ------------------------------------------------------------------ the forest landscape (0.40.6)
// An island of meadow seen from above at an angle (isometric: cell (i, j) sits at x = (i − j)·w/2, y = (i + j)·h/2).
// Sessions are planted from the middle outwards in the order they happened; back rows are drawn first so front
// plants stand before them. Empty cells get a stone or a flower, always the same ones for the same period.
const PERIODS = ['day', 'week', 'month', 'year'];
const dayStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function periodRange(kind, offset = 0, today = new Date()) {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  let from; let to;
  if (kind === 'day') { d.setDate(d.getDate() + offset); from = new Date(d); to = new Date(d); }
  else if (kind === 'week') { d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7); from = new Date(d); to = new Date(d); to.setDate(to.getDate() + 6); }
  else if (kind === 'month') { from = new Date(d.getFullYear(), d.getMonth() + offset, 1, 12); to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 12); }
  else { from = new Date(d.getFullYear() + offset, 0, 1, 12); to = new Date(from.getFullYear(), 11, 31, 12); }
  return { from: dayStr(from), to: dayStr(to), start: from, end: to };
}
function periodLabel(kind, r) {
  const lang = getLang() === 'de' ? 'de-DE' : 'en-GB';
  if (kind === 'day') return r.start.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' });
  if (kind === 'week') return `${r.start.toLocaleDateString(lang, { day: 'numeric', month: 'short' })} – ${r.end.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  if (kind === 'month') return r.start.toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  return String(r.start.getFullYear());
}
// a small seeded random, so a period always looks the same
const rng = (seed) => { let x = 2166136261; for (const c of String(seed)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return () => { x = Math.imul(x ^ (x >>> 15), 2246822507); x = Math.imul(x ^ (x >>> 13), 3266489909); x ^= x >>> 16; return (x >>> 0) / 4294967296; }; };

export function forestLandscape(list, { seed = '', onPick } = {}) {
  const n = list.length;
  const side = Math.max(4, Math.ceil(Math.sqrt(n * 1.25)));
  const TW = 64; const TH = 32; const DEPTH = 14;
  const W = side * TW; const top = TW * 0.7;   // room above for the tallest plants in the back
  const H = side * TH + DEPTH + top + 4;
  const ox = W / 2; const oy = top;
  const at = (i, j) => [ox + (i - j) * TW / 2, oy + (i + j) * TH / 2 + TH / 2];
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'fz-land', role: 'group', 'aria-label': t('grow.land.aria', { n }) });
  const defs = s('defs');
  const grad = s('linearGradient', { id: 'fz-grass', x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.append(s('stop', { offset: '0', 'stop-color': '#9fd27a' }), s('stop', { offset: '1', 'stop-color': '#6fb35a' }));
  defs.append(grad);
  svg.append(defs);
  // the island: top face, then the two earth sides
  const [lx, ly] = [ox - side * TW / 2, oy + side * TH / 2];
  const [rx, ry] = [ox + side * TW / 2, oy + side * TH / 2];
  const [bx, by] = [ox, oy + side * TH];
  svg.append(s('path', { d: `M${lx} ${ly} L${bx} ${by} L${bx} ${by + DEPTH} L${lx} ${ly + DEPTH} Z`, class: 'fz-earth-l' }),
    s('path', { d: `M${rx} ${ry} L${bx} ${by} L${bx} ${by + DEPTH} L${rx} ${ry + DEPTH} Z`, class: 'fz-earth-r' }),
    s('path', { d: `M${ox} ${oy} L${rx} ${ry} L${bx} ${by} L${lx} ${ly} Z`, fill: 'url(#fz-grass)', class: 'fz-meadow' }));
  // a soft checker of lighter tiles
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) if ((i + j) % 2 === 0) {
    const [cx, cy] = at(i, j);
    svg.append(s('path', { d: `M${cx} ${cy - TH / 2} L${cx + TW / 2} ${cy} L${cx} ${cy + TH / 2} L${cx - TW / 2} ${cy} Z`, class: 'fz-tile' }));
  }
  // cells from the middle outwards (ties broken by angle, so the order is fixed)
  const mid = (side - 1) / 2;
  const cells = [];
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) cells.push({ i, j, d: Math.hypot(i - mid, j - mid), a: Math.atan2(j - mid, i - mid) });
  cells.sort((p, q) => p.d - q.d || p.a - q.a);
  const r = rng(seed);
  const items = cells.map((c, k) => ({ ...c, rec: list[k] || null, deco: list[k] ? null : (r() < 0.22 ? (r() < 0.5 ? 'stone' : 'flower') : null), jx: (r() - 0.5) * TW * 0.18, jy: (r() - 0.5) * TH * 0.18 }));
  items.sort((p, q) => (p.i + p.j) - (q.i + q.j) || p.i - q.i);
  const P = TW * 1.15;
  items.forEach((c) => {
    const [cx0, cy0] = at(c.i, c.j);
    const cx = cx0 + c.jx; const cy = cy0 + c.jy;
    if (c.rec) {
      const g = s('g', { class: `fz-lp${c.rec.ok ? '' : ' withered'}`, tabindex: '0', role: 'button', 'data-day': c.rec.day });
      const proj = c.rec.path ? nodeByPath(c.rec.path) : null;
      g.setAttribute('aria-label', `${c.rec.day} ${c.rec.at} · ${c.rec.minutes} min · ${t(`grow.sp.${c.rec.species}`)}${proj ? ` · ${proj.title}` : ''}${c.rec.ok ? '' : ` · ${t('grow.withered')}`}`);
      const scale = 0.75 + Math.min(1, c.rec.minutes / 60) * 0.35;
      const sz = P * scale;
      const plant = plantSvg(c.rec.species, 1, { withered: !c.rec.ok, size: sz });
      plant.setAttribute('x', String(cx - sz / 2)); plant.setAttribute('y', String(cy - sz * 0.92));
      g.append(s('ellipse', { cx, cy, rx: TW * 0.2, ry: TH * 0.16, class: 'fz-hole' }), plant);
      const pick = () => { svg.querySelectorAll('.fz-lp.on').forEach((e) => e.classList.remove('on')); g.classList.add('on'); onPick?.(c.rec); };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      svg.append(g);
    } else if (c.deco === 'stone') svg.append(s('ellipse', { cx, cy, rx: 6, ry: 3.5, class: 'fz-stone' }));
    else if (c.deco === 'flower') svg.append(s('circle', { cx, cy: cy - 2, r: 2.4, class: 'fz-flower' }), s('circle', { cx: cx + 5, cy: cy + 1, r: 2, class: 'fz-flower b' }));
  });
  return svg;
}

function forestCard(garden) {
  let kind = PERIODS.includes(loadPref('grow.view', 'week')) ? loadPref('grow.view', 'week') : 'week';
  let offset = 0;
  const card = h('section', { class: 'card fz-forest' });
  const tabs = h('div', { class: 'fz-periods', role: 'tablist', 'aria-label': t('grow.land.period') });
  const label = h('b', { class: 'fz-plabel' });
  const prev = h('button', { type: 'button', class: 'btn small ghost', id: 'fz-prev', 'aria-label': t('grow.land.prev') }, iconEl('chevronLeft'));
  const next = h('button', { type: 'button', class: 'btn small ghost', id: 'fz-next', 'aria-label': t('grow.land.next') }, iconEl('chevronRight'));
  const stage = h('div', { class: 'fz-stage' });
  const sum = h('p', { class: 'muted small fz-psum' });
  const detail = h('div', { class: 'fz-detail', 'aria-live': 'polite' });
  const showDetail = (r) => {
    if (!r) { detail.replaceChildren(h('p', { class: 'muted small', text: t('grow.land.tap') })); return; }
    const proj = r.path ? nodeByPath(r.path) : null;
    detail.replaceChildren(plantSvg(r.species, 1, { withered: !r.ok, size: 56 }), h('div', {},
      h('b', { text: `${t(`grow.sp.${r.species}`)} · ${r.minutes} min${r.ok ? '' : ` · ${t('grow.withered')}`}` }),
      h('div', { class: 'small muted', text: `${r.day} ${r.at}` }),
      h('div', { class: 'small' }, ...[proj ? h('a', { href: nodeHref(r.path), text: proj.title }) : h('span', { text: r.path ? r.path : t('create.general') }), r.step ? h('span', { text: ` · ${r.step}` }) : null].filter(Boolean))));
  };
  const draw = () => {
    tabs.replaceChildren(...PERIODS.map((k) => { const b = h('button', { type: 'button', class: `chip${k === kind ? ' on' : ''}`, role: 'tab', 'aria-selected': String(k === kind), 'data-period': k, text: t(`grow.land.${k}`) }); b.addEventListener('click', () => { kind = k; offset = 0; savePref('grow.view', k); draw(); }); return b; }));
    const r = periodRange(kind, offset);
    label.textContent = periodLabel(kind, r);
    next.disabled = offset >= 0;
    const list = garden.filter((x) => x.day >= r.from && x.day <= r.to);
    const mins = list.reduce((a, x) => a + x.minutes, 0);
    sum.textContent = list.length ? t('grow.land.sum', { n: list.filter((x) => x.ok).length, w: list.filter((x) => !x.ok).length, min: mins }) : t('grow.land.empty');
    stage.replaceChildren(forestLandscape(list, { seed: `${kind}${r.from}`, onPick: showDetail }));
    showDetail(null);
  };
  prev.addEventListener('click', () => { offset -= 1; draw(); });
  next.addEventListener('click', () => { if (offset < 0) { offset += 1; draw(); } });
  card.append(h('div', { class: 'fz-fhead' }, tabs, h('div', { class: 'fz-nav' }, prev, label, next)), stage, sum, detail);
  draw();
  return card;
}

// ------------------------------------------------------------------ the widgets on Heute (0.40.7, only Start)
export function growStartWidget({ go } = {}) {
  const box = h('div', { class: 'fz-sw' });
  let rw = null;
  loadGarden().then((g) => { rw = rewards(g); draw(); }).catch(() => {});
  // every second only the clock, the plant and the break time change; buttons are made anew only when the state does,
  // so a tap never lands on a button that was just replaced
  let key = '';
  let live = null;
  const draw = () => {
    const x = focusNow();
    const k = x ? `${x.id}|${x.withered}|${onBreak(x)}|${breaksLeft(x)}` : `idle|${rw?.today}|${rw?.streak}`;
    if (k === key && live && x) { live(x); return; }
    key = k; live = null;
    if (x) {
      const proj = x.path ? nodeByPath(x.path) : null;
      const plant = h('button', { type: 'button', class: 'fz-sw-plant', 'aria-label': t('grow.title') }, plantSvg(x.species, progressOf(x), { withered: x.withered, size: 92 }));
      plant.addEventListener('click', () => openGrowSheet({ go }));
      const rows = [h('div', { class: 'fz-sw-clock', text: mmss(leftMs(x)) }), h('div', { class: 'small fz-sw-what', text: [proj?.title || t('create.general'), x.step].filter(Boolean).join(' · ') })];
      if (x.withered) rows.push(h('div', { class: 'small muted', text: t('grow.withered') }));
      else if (onBreak(x)) {
        const back = h('button', { type: 'button', class: 'btn small', 'data-act': 'back' }, iconEl('check'), h('span', { text: t('grow.break.end') }));
        back.addEventListener('click', () => endBreak());
        rows.push(h('div', { class: 'small fz-sw-break', text: t('grow.break.pill', { time: mmss(x.breakUntil - Date.now()) }) }), back);
      } else if (x.strict && breaksLeft(x) > 0) {
        const b = h('button', { type: 'button', class: 'btn small ghost', 'data-act': 'break' }, iconEl('pause'), h('span', { text: t('grow.break', { m: BREAK_MS / 60000 }) }));
        b.addEventListener('click', () => { if (takeBreak()) toast(t('grow.break.started', { m: BREAK_MS / 60000 }), 'info', 4000); });
        rows.push(b);
      } else if (!x.strict) rows.push(h('div', { class: 'small muted', text: t('grow.mode.desk') }));
      box.replaceChildren(plant, h('div', { class: 'fz-sw-info' }, ...rows));
      box.classList.add('running');
      live = (y) => {
        plant.replaceChildren(plantSvg(y.species, progressOf(y), { withered: y.withered, size: 92 }));
        rows[0].textContent = mmss(leftMs(y));
        const bt = box.querySelector('.fz-sw-break');
        if (bt) bt.textContent = t('grow.break.pill', { time: mmss(y.breakUntil - Date.now()) });
      };
    } else {
      const sp = rw && rw.unlocked.includes(loadPref('grow.species', 'sprout')) ? loadPref('grow.species', 'sprout') : 'sprout';
      const start = h('button', { type: 'button', class: 'btn small primary', 'data-act': 'start' }, iconEl('play'), h('span', { text: t('grow.start') }));
      start.addEventListener('click', () => openGrowSheet({ go }));
      box.replaceChildren(h('div', { class: 'fz-sw-plant idle' }, plantSvg(sp, 0.35, { size: 72 })), h('div', { class: 'fz-sw-info' },
        h('div', { class: 'small muted', text: rw ? `${t('grow.today')}: ${rw.today} min · ${t('grow.streak')}: ${t('grow.days', { n: rw.streak })}` : '' }), start));
      box.classList.remove('running');
    }
  };
  const off = onFocus((what) => { if (!box.isConnected) { off(); return; } if (what === 'end') loadGarden().then((g) => { rw = rewards(g); draw(); }).catch(() => draw()); else draw(); });
  draw();
  return box;
}

export function forestStartWidget({ go } = {}) {
  const box = h('div', { class: 'fz-fw' });
  const fill = async () => {
    const garden = await loadGarden().catch(() => []);
    const rw = rewards(garden);
    const r = periodRange('week', 0);
    const list = garden.filter((x) => x.day >= r.from && x.day <= r.to);
    const land = h('a', { href: '#/m/garden', class: 'fz-fw-land', 'aria-label': t('module.garden.name') }, forestLandscape(list, { seed: `week${r.from}` }));
    land.addEventListener('click', (e) => { if (go) { e.preventDefault(); go('#/m/garden'); } });
    box.replaceChildren(land, h('div', { class: 'fz-fw-stats' },
      h('span', {}, h('b', { text: `${rw.today}` }), h('span', { class: 'muted small', text: ` min ${t('grow.today').toLowerCase()}` })),
      h('span', {}, h('b', { text: `${rw.week}` }), h('span', { class: 'muted small', text: ` min ${t('grow.land.week').toLowerCase()}` })),
      h('span', {}, h('b', { text: `${rw.streak}` }), h('span', { class: 'muted small', text: ` ${t('grow.streak')}` }))),
    h('p', { class: 'muted small fz-fw-next', text: rw.next ? t('grow.nextUnlock', { name: t(`grow.sp.${rw.next.species}`), n: rw.next.need }) : t('grow.allUnlocked') }));
  };
  const off = onFocus((what) => { if (!box.isConnected) { off(); return; } if (what === 'end') fill(); });
  fill();
  return box;
}

// ------------------------------------------------------------------ once at start
let wired = false;
export function wireGrow() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  setInterval(() => { tickFocus().catch(() => {}); }, 1000);
  document.addEventListener('visibilitychange', () => { noteAway(document.hidden); });
  window.addEventListener('pagehide', () => noteAway(true));
  window.addEventListener('pageshow', () => noteAway(document.hidden));
  noteAway(document.hidden);
  onFocus((what, x) => {
    if (what === 'wither') toast(t('grow.witheredNow', { s: x.lost || 0 }), 'error', 7000);
    if (what === 'end' && x.counted !== false) {
      if (x.ok) { toast(t('grow.done', { n: x.minutes, plant: t(`grow.sp.${x.species}`) }), 'ok', 8000); chime(); try { navigator.vibrate?.([120, 80, 120]); } catch { /* none */ } }
    }
  });
  tickFocus().catch(() => {});
}
// a soft two-tone chime at the end (no file needed)
function chime() {
  try {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return;
    const ac = new A();
    [660, 880].forEach((f, i) => {
      const o = ac.createOscillator(); const g = ac.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ac.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.15, ac.currentTime + i * 0.18 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + i * 0.18 + 0.6);
      o.connect(g).connect(ac.destination); o.start(ac.currentTime + i * 0.18); o.stop(ac.currentTime + i * 0.18 + 0.65);
    });
    setTimeout(() => ac.close?.(), 1500);
  } catch { /* no sound */ }
}
