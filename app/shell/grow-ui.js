// Focus with a garden (0.40.5), the parts you see ("grow", so it is not mixed up with the project focus in focus-ui.js):
//   plantSvg(species, progress, { withered, size })   a plant that grows from seed to full with progress 0…1
//   growPill({ go })            beside the command bar while a session runs, on every page: plant, time left; a tap
//                                opens the sheet
//   openGrowSheet({ path, step, go })   start (length, project, step, plant, strict) or watch the running session
//   growWidget(p, ctx)          the project's widget (instead of the old timer): its session, start, its plants
//   renderGarden(main, mod, ctx) #/m/focus: your garden by week, what unlocked, streak, minutes by project
//   wireGrow()                  once at start: the clock every second, leaving and coming back, the end of a session
// The rules are in services/grow.js. All text through textContent; plants are SVG built from numbers.
import { h, toast, modal, confirmDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { focusNow, startFocus, giveUp, tickFocus, noteAway, onFocus, leftMs, progressOf, loadGarden, rewards, SPECIES, LENGTHS, GRACE_MS } from '../services/grow.js';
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
    pill.replaceChildren(...[plantSvg(x.species, progressOf(x), { withered: x.withered, size: 26 }), h('span', { class: 'fz-pill-time', text: mmss(left) }), proj ? h('span', { class: 'fz-pill-proj', text: proj.title }) : null].filter(Boolean));
    pill.classList.toggle('withered', !!x.withered);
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
  const strictBox = h('input', { type: 'checkbox', id: 'fz-strict', checked: strict ? true : null });
  strictBox.addEventListener('change', () => { strict = strictBox.checked; });
  drawLen(); drawPlants(); showPreview(); fillSteps();
  const body = h('div', { class: 'fz-start' },
    preview,
    h('span', { class: 'field-label', text: t('grow.length') }), len, slider,
    h('div', { class: 'fz-row2' },
      h('label', { class: 'set-field', for: 'fz-project' }, h('span', { class: 'field-label', text: t('ws.project') }), projSel),
      h('label', { class: 'set-field', for: 'fz-step' }, h('span', { class: 'field-label', text: t('grow.step') }), stepSel)),
    h('span', { class: 'field-label', text: t('grow.plant') }), plants,
    h('label', { class: 'set-check', for: 'fz-strict' }, strictBox, h('span', {}, h('b', { text: t('grow.strict') }), h('span', { class: 'field-hint', text: t('grow.strict.hint', { s: GRACE_MS / 1000 }) }))),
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
  const draw = () => {
    const x = focusNow();
    if (!x) { close?.(null); return; }
    big.replaceChildren(plantSvg(x.species, progressOf(x), { withered: x.withered, size: 180 }));
    clock.textContent = mmss(leftMs(x));
    const proj = x.path ? nodeByPath(x.path) : null;
    what.replaceChildren(...[proj ? h('a', { href: nodeHref(x.path), text: proj.title }) : h('span', { text: t('create.general') }), x.step ? h('span', { text: ` · ${x.step}` }) : null].filter(Boolean));
    note.textContent = x.withered ? t('grow.witheredNote', { s: x.lost || 0 }) : x.strict ? t('grow.stay', { s: GRACE_MS / 1000 }) : t('grow.loose');
  };
  let close = null;
  const off = onFocus(() => draw());
  draw();
  const v = await modal({ title: t('grow.title'), body: h('div', { class: 'fz-watch' }, big, clock, what, note), actions: [{ label: t('grow.giveUp'), value: 'quit', kind: 'danger' }, { label: t('action.close'), value: null, kind: 'primary' }], onOpen: (_, c) => { close = c; } });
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
  // the garden by week, newest first
  const weeks = new Map();
  for (const r of garden) {
    const d = new Date(`${r.day}T12:00:00`);
    const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const k = monday.toISOString().slice(0, 10);
    if (!weeks.has(k)) weeks.set(k, []);
    weeks.get(k).push(r);
  }
  const lang = getLang() === 'de' ? 'de-DE' : 'en-GB';
  const plots = [...weeks].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([k, list]) => h('section', { class: 'card fz-week' },
    h('h2', { class: 'ws-h', text: t('grow.weekOf', { date: new Date(`${k}T12:00:00`).toLocaleDateString(lang, { day: 'numeric', month: 'long' }), n: list.reduce((a, r) => a + r.minutes, 0) }) }),
    h('div', { class: 'fz-plot' }, ...list.map((r) => {
      const proj = r.path ? nodeByPath(r.path) : null;
      const e = h('div', { class: `fz-tree${r.ok ? '' : ' withered'}`, title: `${r.day} ${r.at} · ${r.minutes} min${proj ? ` · ${proj.title}` : ''}${r.step ? ` · ${r.step}` : ''}${r.ok ? '' : ` · ${t('grow.withered')}`}` }, plantSvg(r.species, 1, { withered: !r.ok, size: 54 }), h('span', { class: 'small muted', text: `${r.minutes}′` }));
      return e;
    }))));
  main.append(...(plots.length ? plots : [h('section', { class: 'card fz-week' }, h('p', { class: 'muted', text: t('grow.empty') }))]));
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
