// The sketch with ruler (0.40.2): a drawing in mm for a build. ENTE (01.12.): "leichte Zeichnungen … Skizzen quasi,
// aber wirklich Lineal". Lines, rectangles, circles, dimension lines and text on a mm grid, with snapping to the grid
// and to the corners and ends of what is there, lengths and angles shown while you draw and typed exactly afterwards.
// Parts of the build are laid in at their true size (any face, turned), and a drawn rectangle becomes a new part.
// Three views per build (front, top, side). Finger, pen and mouse work the same (pointer events); two fingers move
// and zoom, as does the wheel (with Ctrl/⌘ or a pinch on the trackpad zoom, otherwise it moves).
//
//   sketchEditor({ sketch, parts, onChange(sketch), onNewPart({ w, h }) → name|null }) → { el, setParts(parts) }
//
// The format is in services/workshop.js (parseSketch, sketchText). Text is always drawn as SVG text nodes.
// For Python readers: the drawing is a list of small dicts per view; every change replaces the list and keeps the old
// one on an undo stack; the screen is redrawn from the list each time (like an immediate-mode GUI).
import { h, toast, promptDialog, downloadBlob } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { VIEWS, cleanShape, partFace } from '../services/workshop.js';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v)); if (text != null) el.textContent = String(text); return el; };
const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });
const mm = (n) => Number(n || 0).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 });
const newId = () => Math.random().toString(36).slice(2, 9);
const TOOLS = [['select', 'pointer', 'V'], ['line', 'line', 'L'], ['rect', 'square', 'R'], ['circle', 'circle', 'C'], ['dim', 'ruler', 'D'], ['text', 'type', 'T'], ['hand', 'hand', 'H']];
const GRIDS = [1, 5, 10, 50, 100];
let uid = 0;

export function sketchEditor({ sketch, parts = [], onChange, onNewPart }) {
  const id = `sk${++uid}`;
  const sk = { grid: sketch?.grid || 10, views: Object.fromEntries(VIEWS.map((v) => [v, (sketch?.views?.[v] || []).map((x) => ({ ...x }))])) };
  let partsNow = parts;
  let view = 'front';
  let tool = 'select';
  let placing = '';          // the part name waiting to be put down (tool 'part')
  let sel = '';
  let snapOn = true;
  const undo = [];
  const redo = [];
  let vb = { x: -100, y: -100, w: 1400, h: 900 };
  let draft = null;          // the shape being drawn
  let hint = null;           // { x, y, text } shown next to the pointer
  let snapMark = null;       // the point snapped to

  // ---------------------------------------------------------------- layout
  const svg = s('svg', { class: 'sk-svg', role: 'img', 'aria-label': t('sk.title'), tabindex: '0' });
  const defs = s('defs');
  const gGrid = s('g'); const gShapes = s('g'); const gTop = s('g');
  svg.append(defs, gGrid, gShapes, gTop);
  const toolbar = h('div', { class: 'sk-bar', role: 'toolbar', 'aria-label': t('sk.tools') });
  const viewTabs = h('div', { class: 'sk-views', role: 'tablist', 'aria-label': t('sk.view') });
  const inspector = h('div', { class: 'sk-insp', 'aria-live': 'polite' });
  const partsBox = h('div', { class: 'sk-parts' });
  const gridSel = h('select', { class: 'field sk-grid', 'aria-label': t('sk.grid') }, ...GRIDS.map((g) => h('option', { value: String(g), text: t('sk.gridN', { n: g }) })));
  gridSel.value = String(sk.grid);
  gridSel.addEventListener('change', () => { sk.grid = Number(gridSel.value); render(); onChange?.(snapshot()); });
  const snapBox = h('input', { type: 'checkbox', id: `${id}-snap`, checked: true });
  snapBox.addEventListener('change', () => { snapOn = snapBox.checked; });
  const btn = (name, label, fn, extra = {}) => { const b = h('button', { type: 'button', class: 'icon-btn sk-btn', title: label, 'aria-label': label, html: icon(name), ...extra }); b.addEventListener('click', fn); return b; };
  const undoBtn = btn('undo', t('sk.undo'), () => doUndo());
  const redoBtn = btn('redo', t('sk.redo'), () => doRedo());
  const delBtn = btn('trash', t('sk.delete'), () => removeSel());
  const fitBtn = btn('target', t('sk.fit'), () => { fit(); render(); });
  const svgBtn = h('button', { type: 'button', class: 'btn small' }, iconEl('download'), h('span', { text: 'SVG' }));
  svgBtn.addEventListener('click', () => exportSvg());
  const pngBtn = h('button', { type: 'button', class: 'btn small' }, iconEl('image'), h('span', { text: 'PNG' }));
  pngBtn.addEventListener('click', () => exportPng());
  const toolBtns = TOOLS.map(([tid, ic, key]) => {
    const b = h('button', { type: 'button', class: 'icon-btn sk-btn sk-tool', 'data-tool': tid, title: `${t(`sk.tool.${tid}`)} (${key})`, 'aria-label': t(`sk.tool.${tid}`), 'aria-pressed': 'false', html: icon(ic) });
    b.addEventListener('click', () => setTool(tid));
    return b;
  });
  toolbar.append(h('div', { class: 'sk-group' }, ...toolBtns), h('div', { class: 'sk-group' }, undoBtn, redoBtn, delBtn, fitBtn),
    h('div', { class: 'sk-group' }, gridSel, h('label', { class: 'sk-snap', for: `${id}-snap` }, snapBox, h('span', { text: t('sk.snap') }))),
    h('div', { class: 'sk-group' }, svgBtn, pngBtn));
  const el = h('div', { class: 'sk' }, viewTabs, toolbar, h('div', { class: 'sk-stage' }, svg), h('div', { class: 'sk-side' }, inspector, partsBox));

  // ---------------------------------------------------------------- state helpers
  const shapes = () => sk.views[view];
  const byId = (x) => shapes().find((y) => y.id === x);
  const snapshot = () => ({ grid: sk.grid, views: Object.fromEntries(VIEWS.map((v) => [v, sk.views[v].map((x) => ({ ...x }))])) });
  const remember = () => { undo.push(JSON.stringify(sk.views[view])); if (undo.length > 200) undo.shift(); redo.length = 0; };
  const commit = (fn) => { remember(); fn(); render(); onChange?.(snapshot()); };
  function doUndo() { if (!undo.length) return; redo.push(JSON.stringify(sk.views[view])); sk.views[view] = JSON.parse(undo.pop()); sel = ''; render(); onChange?.(snapshot()); }
  function doRedo() { if (!redo.length) return; undo.push(JSON.stringify(sk.views[view])); sk.views[view] = JSON.parse(redo.pop()); sel = ''; render(); onChange?.(snapshot()); }
  function removeSel() { if (!sel) return; const x = sel; commit(() => { sk.views[view] = shapes().filter((y) => y.id !== x); sel = ''; }); }
  function setTool(x, part = '') {
    tool = x; placing = part; draft = null; hint = null;
    if (x !== 'select') sel = '';
    toolBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === x)));
    svg.dataset.tool = x;
    render();
  }
  const partOf = (name) => partsNow.find((p) => p.part.trim().toLowerCase() === String(name || '').trim().toLowerCase()) || null;
  const pxk = () => vb.w / Math.max(1, svg.clientWidth || 600);    // world mm per screen pixel

  // the corners of a shape in world coordinates (for snapping and fitting)
  function pointsOf(x) {
    if (x.t === 'line' || x.t === 'dim') return [[x.x1, x.y1], [x.x2, x.y2]];
    if (x.t === 'rect') return [[x.x, x.y], [x.x + x.w, x.y], [x.x, x.y + x.h], [x.x + x.w, x.y + x.h], [x.x + x.w / 2, x.y + x.h / 2]];
    if (x.t === 'circle') return [[x.x, x.y], [x.x + x.r, x.y], [x.x - x.r, x.y], [x.x, x.y + x.r], [x.x, x.y - x.r]];
    if (x.t === 'part') { const f = partFace(partOf(x.part), x.face, x.rot); return [[x.x, x.y], [x.x + f.w, x.y], [x.x, x.y + f.h], [x.x + f.w, x.y + f.h]]; }
    return [[x.x, x.y]];
  }
  function snap(p, skip = '') {
    snapMark = null;
    if (!snapOn) return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    const tol = 10 * pxk();
    let best = null;
    for (const x of shapes()) {
      if (x.id === skip) continue;
      for (const [px, py] of pointsOf(x)) { const d = Math.hypot(px - p.x, py - p.y); if (d < tol && (!best || d < best.d)) best = { x: px, y: py, d }; }
    }
    if (best) { snapMark = best; return { x: best.x, y: best.y, point: true }; }
    // else each coordinate on its own: in line with an edge or corner nearby, otherwise on the grid
    const g = sk.grid;
    let bx = null; let by = null;
    for (const x of shapes()) {
      if (x.id === skip) continue;
      for (const [px, py] of pointsOf(x)) {
        if (Math.abs(px - p.x) < tol && (bx == null || Math.abs(px - p.x) < Math.abs(bx - p.x))) bx = px;
        if (Math.abs(py - p.y) < tol && (by == null || Math.abs(py - p.y) < Math.abs(by - p.y))) by = py;
      }
    }
    return { x: bx ?? Math.round(p.x / g) * g, y: by ?? Math.round(p.y / g) * g, edge: bx != null || by != null };
  }
  // lines keep to 15° steps near them; the length then keeps to the grid
  function angleSnap(a, b) {
    if (!snapOn || b.point) return b;
    const dx = b.x - a.x; const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (!len) return b;
    const ang = Math.atan2(dy, dx);
    const step = Math.PI / 12;
    const near = Math.round(ang / step) * step;
    if (Math.abs(near - ang) > (5 * Math.PI) / 180) return b;
    const L = Math.max(sk.grid, Math.round(len / sk.grid) * sk.grid);
    return { x: Math.round((a.x + Math.cos(near) * L) * 10) / 10, y: Math.round((a.y + Math.sin(near) * L) * 10) / 10 };
  }
  const lenAng = (x) => { const L = Math.hypot(x.x2 - x.x1, x.y2 - x.y1); let a = (-Math.atan2(x.y2 - x.y1, x.x2 - x.x1) * 180) / Math.PI; if (a < 0) a += 360; return { L, a: Math.round(a * 10) / 10 }; };

  // ---------------------------------------------------------------- drawing
  function render() {
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    const k = pxk();
    // grid: minor every step, major every ten steps (patterns in world units)
    const g = sk.grid;
    const maj = g * 10;
    defs.replaceChildren(
      s('pattern', { id: `${id}-g1`, width: g, height: g, patternUnits: 'userSpaceOnUse' }, null),
      s('pattern', { id: `${id}-g2`, width: maj, height: maj, patternUnits: 'userSpaceOnUse' }, null));
    defs.firstChild.append(s('path', { d: `M ${g} 0 L 0 0 0 ${g}`, class: 'sk-grid-minor' }));
    defs.lastChild.append(s('path', { d: `M ${maj} 0 L 0 0 0 ${maj}`, class: 'sk-grid-major' }));
    const minorVisible = g / k >= 6;
    gGrid.replaceChildren(...[
      s('rect', { x: vb.x, y: vb.y, width: vb.w, height: vb.h, class: 'sk-bg' }),
      minorVisible ? s('rect', { x: vb.x, y: vb.y, width: vb.w, height: vb.h, fill: `url(#${id}-g1)` }) : null,
      maj / k >= 6 ? s('rect', { x: vb.x, y: vb.y, width: vb.w, height: vb.h, fill: `url(#${id}-g2)` }) : null,
      s('line', { x1: vb.x, y1: 0, x2: vb.x + vb.w, y2: 0, class: 'sk-axis' }), s('line', { x1: 0, y1: vb.y, x2: 0, y2: vb.y + vb.h, class: 'sk-axis' })].filter(Boolean));
    gShapes.replaceChildren(...shapes().map((x) => shapeEl(x, k, x.id === sel)));
    gTop.replaceChildren();
    if (draft) gTop.append(shapeEl(draft, k, false, true));
    if (sel && byId(sel)) handlesOf(byId(sel), k).forEach((n) => gTop.append(n));
    if (snapMark) gTop.append(s('circle', { cx: snapMark.x, cy: snapMark.y, r: 5 * k, class: 'sk-snapmark' }));
    if (hint) {
      const fs = 12 * k;
      const tx = s('text', { x: hint.x + 12 * k, y: hint.y - 10 * k, 'font-size': fs, class: 'sk-hint' }, hint.text);
      gTop.append(tx);
    }
    viewTabs.replaceChildren(...VIEWS.map((v) => {
      const b = h('button', { type: 'button', class: `chip${v === view ? ' on' : ''}`, role: 'tab', 'aria-selected': String(v === view), text: `${t(`sk.view.${v}`)}${sk.views[v].length ? ` · ${sk.views[v].length}` : ''}` });
      b.addEventListener('click', () => { view = v; sel = ''; undo.length = 0; redo.length = 0; fit(); render(); });
      return b;
    }));
    undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length; delBtn.disabled = !sel;
    drawInspector(); drawParts();
  }
  function label(x, y, text, k, cls = 'sk-label', anchor = 'middle', rot = 0) {
    return s('text', { x, y, 'font-size': 11 * k, 'text-anchor': anchor, 'dominant-baseline': 'middle', class: cls, transform: rot ? `rotate(${rot} ${x} ${y})` : null }, text);
  }
  function shapeEl(x, k, on, isDraft = false) {
    const g = s('g', { 'data-id': isDraft ? null : x.id, class: `sk-shape sk-${x.t}${on ? ' on' : ''}${isDraft ? ' draft' : ''}` });
    const hit = (el) => { el.setAttribute('class', 'sk-hit'); el.setAttribute('stroke-width', String(14 * k)); return el; };
    if (x.t === 'line') {
      g.append(hit(s('line', { x1: x.x1, y1: x.y1, x2: x.x2, y2: x.y2 })), s('line', { x1: x.x1, y1: x.y1, x2: x.x2, y2: x.y2, class: 'sk-stroke' }));
      if (on || isDraft) { const { L } = lenAng(x); g.append(label((x.x1 + x.x2) / 2, (x.y1 + x.y2) / 2 - 10 * k, mm(L), k)); }
    } else if (x.t === 'dim') {
      const { L } = lenAng(x);
      const nx = -(x.y2 - x.y1) / (L || 1); const ny = (x.x2 - x.x1) / (L || 1);
      const off = x.off ?? -20;
      const a = [x.x1 + nx * off, x.y1 + ny * off]; const b = [x.x2 + nx * off, x.y2 + ny * off];
      const tick = 5 * k;
      const ang = (Math.atan2(x.y2 - x.y1, x.x2 - x.x1) * 180) / Math.PI;
      const rot = ang > 90 || ang < -90 ? ang + 180 : ang;
      g.append(hit(s('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] })),
        s('line', { x1: x.x1, y1: x.y1, x2: a[0] + nx * Math.sign(off) * 4 * k, y2: a[1] + ny * Math.sign(off) * 4 * k, class: 'sk-ext' }),
        s('line', { x1: x.x2, y1: x.y2, x2: b[0] + nx * Math.sign(off) * 4 * k, y2: b[1] + ny * Math.sign(off) * 4 * k, class: 'sk-ext' }),
        s('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'sk-dimline' }),
        s('line', { x1: a[0] - (nx + ny) * tick, y1: a[1] - (ny - nx) * tick, x2: a[0] + (nx + ny) * tick, y2: a[1] + (ny - nx) * tick, class: 'sk-dimline' }),
        s('line', { x1: b[0] - (nx + ny) * tick, y1: b[1] - (ny - nx) * tick, x2: b[0] + (nx + ny) * tick, y2: b[1] + (ny - nx) * tick, class: 'sk-dimline' }),
        label((a[0] + b[0]) / 2 + nx * Math.sign(off || -1) * 9 * k, (a[1] + b[1]) / 2 + ny * Math.sign(off || -1) * 9 * k, mm(L), k, 'sk-label sk-dimlabel', 'middle', rot));
    } else if (x.t === 'rect') {
      g.append(s('rect', { x: x.x, y: x.y, width: x.w, height: x.h, class: 'sk-stroke sk-fill' }));
      if (on || isDraft) g.append(label(x.x + x.w / 2, x.y + x.h / 2, `${mm(x.w)} × ${mm(x.h)}`, k));
    } else if (x.t === 'circle') {
      g.append(s('circle', { cx: x.x, cy: x.y, r: x.r, class: 'sk-stroke sk-fill' }));
      if (on || isDraft) g.append(label(x.x, x.y, `Ø ${mm(x.r * 2)}`, k));
    } else if (x.t === 'text') {
      g.append(s('text', { x: x.x, y: x.y, 'font-size': x.size || 14 * k, class: 'sk-text' }, x.text));
    } else if (x.t === 'part') {
      const p = partOf(x.part);
      const f = partFace(p, x.face, x.rot);
      g.append(s('rect', { x: x.x, y: x.y, width: f.w, height: f.h, class: `sk-partrect${p ? '' : ' gone'}` }));
      const big = Math.max(f.w, f.h);
      if (big / k > 40) {
        const vertical = f.h > f.w * 1.4;
        g.append(label(x.x + f.w / 2, x.y + f.h / 2, `${x.part} ${mm(f.w)}×${mm(f.h)}`, k, 'sk-label sk-partlabel', 'middle', vertical ? -90 : 0));
      }
      g.append(s('title', {}, p ? `${x.part}: ${mm(f.w)} × ${mm(f.h)} mm` : t('sk.partGone', { name: x.part })));
    }
    return g;
  }
  function handlesOf(x, k) {
    const r = 6 * k;
    const hd = (hx, hy, name) => s('circle', { cx: hx, cy: hy, r, class: 'sk-handle', 'data-h': name });
    if (x.t === 'line' || x.t === 'dim') return [hd(x.x1, x.y1, 'p1'), hd(x.x2, x.y2, 'p2')];
    if (x.t === 'rect') return [hd(x.x + x.w, x.y + x.h, 'se')];
    if (x.t === 'circle') return [hd(x.x + x.r, x.y, 'r')];
    return [];
  }

  // ---------------------------------------------------------------- inspector: exact numbers
  function numField(labelText, value, onSet, keyId) {
    const inp = h('input', { class: 'field sk-num', type: 'number', step: 'any', inputmode: 'decimal', value: String(Math.round(value * 10) / 10), id: `${id}-${keyId}` });
    inp.addEventListener('change', () => { const v = Number(String(inp.value).replace(',', '.')); if (Number.isFinite(v)) onSet(v); });
    return h('label', { class: 'sk-f', for: `${id}-${keyId}` }, h('span', { class: 'muted small', text: labelText }), inp);
  }
  function drawInspector() {
    const x = sel && byId(sel);
    if (!x) {
      inspector.replaceChildren(h('p', { class: 'muted small', text: tool === 'part' ? t('sk.placing', { name: placing }) : t(`sk.help.${tool}`) }));
      return;
    }
    const set = (patch) => commit(() => Object.assign(x, patch));
    const rows = [];
    if (x.t === 'line' || x.t === 'dim') {
      const { L, a } = lenAng(x);
      rows.push(numField(t('sk.len'), L, (v) => { const r = (a * Math.PI) / 180; set({ x2: x.x1 + Math.cos(r) * v, y2: x.y1 - Math.sin(r) * v }); }, 'len'),
        numField(t('sk.angle'), a, (v) => { const r = (v * Math.PI) / 180; set({ x2: x.x1 + Math.cos(r) * L, y2: x.y1 - Math.sin(r) * L }); }, 'ang'),
        numField('x₁', x.x1, (v) => set({ x1: v }), 'x1'), numField('y₁', x.y1, (v) => set({ y1: v }), 'y1'));
      if (x.t === 'dim') rows.push(numField(t('sk.offset'), x.off ?? -20, (v) => set({ off: v }), 'off'));
    } else if (x.t === 'rect') {
      rows.push(numField(t('sk.w'), x.w, (v) => set({ w: Math.max(0, v) }), 'w'), numField(t('sk.h'), x.h, (v) => set({ h: Math.max(0, v) }), 'h'),
        numField('x', x.x, (v) => set({ x: v }), 'x'), numField('y', x.y, (v) => set({ y: v }), 'y'));
      const asPart = h('button', { type: 'button', class: 'btn small primary sk-aspart' }, iconEl('plus'), h('span', { text: t('sk.asPart') }));
      asPart.addEventListener('click', async () => {
        const name = await onNewPart?.({ w: x.w, h: x.h });
        if (!name) return;
        commit(() => { const i = shapes().indexOf(x); shapes()[i] = { id: x.id, t: 'part', part: name, face: 0, rot: x.w >= x.h ? 0 : 90, x: x.x, y: x.y }; });
      });
      rows.push(asPart);
    } else if (x.t === 'circle') {
      rows.push(numField('Ø', x.r * 2, (v) => set({ r: Math.max(0, v / 2) }), 'd'), numField('x', x.x, (v) => set({ x: v }), 'x'), numField('y', x.y, (v) => set({ y: v }), 'y'));
    } else if (x.t === 'text') {
      const inp = h('input', { class: 'field', value: x.text, id: `${id}-txt`, 'aria-label': t('sk.tool.text') });
      inp.addEventListener('change', () => set({ text: inp.value.slice(0, 200) }));
      rows.push(inp, numField(t('sk.size'), x.size || 14, (v) => set({ size: Math.max(1, v) }), 'size'));
    } else if (x.t === 'part') {
      const p = partOf(x.part);
      const f = partFace(p, x.face, x.rot);
      const face = h('button', { type: 'button', class: 'btn small' }, iconEl('expand'), h('span', { text: t('sk.face', { side: t(`sk.face.${x.face}`) }) }));
      face.addEventListener('click', () => set({ face: (x.face + 1) % 3 }));
      const turn = h('button', { type: 'button', class: 'btn small' }, iconEl('rotate'), h('span', { text: t('sk.turn') }));
      turn.addEventListener('click', () => set({ rot: x.rot === 90 ? 0 : 90 }));
      rows.push(h('p', { class: 'small' }, h('b', { text: x.part }), h('span', { class: 'muted', text: p ? ` · ${mm(f.w)} × ${mm(f.h)} mm` : ` · ${t('sk.partGone', { name: x.part })}` })),
        numField('x', x.x, (v) => set({ x: v }), 'x'), numField('y', x.y, (v) => set({ y: v }), 'y'), face, turn);
    }
    inspector.replaceChildren(h('div', { class: 'sk-insp-head' }, h('b', { class: 'small', text: t(`sk.shape.${x.t}`) })), h('div', { class: 'sk-fields' }, ...rows));
  }
  // the parts of the build, to lay in at their true size
  function drawParts() {
    const names = [...new Map(partsNow.filter((p) => p.part && (p.length > 0)).map((p) => [p.part.trim().toLowerCase(), p])).values()];
    if (!names.length) { partsBox.replaceChildren(h('p', { class: 'muted small', text: t('sk.noParts') })); return; }
    const laid = (p) => shapes().filter((x) => x.t === 'part' && x.part.trim().toLowerCase() === p.part.trim().toLowerCase()).length;
    partsBox.replaceChildren(h('b', { class: 'small', text: t('sk.parts') }), h('ul', { class: 'sk-partlist' }, ...names.map((p) => {
      const b = h('button', { type: 'button', class: `btn small${tool === 'part' && placing === p.part ? ' primary' : ''}`, title: t('sk.place') }, iconEl('plus'), h('span', { text: p.part }));
      b.addEventListener('click', () => setTool('part', p.part));
      return h('li', {}, b, h('span', { class: 'muted small', text: ` ${mm(p.length)}${p.width ? `×${mm(p.width)}` : ''}${p.thickness ? `×${mm(p.thickness)}` : ''} · ${t('sk.laid', { n: laid(p), q: p.qty })}` }));
    })));
  }

  // ---------------------------------------------------------------- camera
  function fit() {
    const pts = shapes().flatMap(pointsOf);
    const W = Math.max(1, svg.clientWidth || 800); const H = Math.max(1, svg.clientHeight || 500);
    if (!pts.length) { vb = { x: -50, y: -50, w: 1250, h: (1250 * H) / W }; return; }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const m = Math.max(x1 - x0, y1 - y0, 100) * 0.12;
    let w = x1 - x0 + 2 * m; let hh = y1 - y0 + 2 * m;
    if (w / hh > W / H) hh = (w * H) / W; else w = (hh * W) / H;
    vb = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - hh / 2, w, h: hh };
  }
  const toWorld = (cx, cy) => {
    const r = svg.getBoundingClientRect();
    return { x: vb.x + ((cx - r.left) / r.width) * vb.w, y: vb.y + ((cy - r.top) / r.height) * vb.h };
  };
  function zoomAt(cx, cy, f) {
    const p = toWorld(cx, cy);
    const w = Math.min(1e6, Math.max(5, vb.w * f));
    const k = w / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w, h: vb.h * k };
  }

  // ---------------------------------------------------------------- pointer
  const pointers = new Map();
  let act = null;   // { kind: 'pan'|'draw'|'move'|'handle'|'pinch', … }
  svg.addEventListener('pointerdown', async (e) => {
    svg.focus({ preventScroll: true });
    try { svg.setPointerCapture?.(e.pointerId); } catch { /* a pointer the browser does not track */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      draft = null; hint = null;
      const [a, b] = [...pointers.values()];
      act = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      render(); return;
    }
    const w = toWorld(e.clientX, e.clientY);
    if (tool === 'hand' || e.button === 1) { act = { kind: 'pan', last: { x: e.clientX, y: e.clientY } }; return; }
    if (tool === 'select') {
      const hEl = e.target.closest?.('[data-h]');
      const sEl = e.target.closest?.('[data-id]');
      if (hEl && sel) { remember(); act = { kind: 'handle', h: hEl.dataset.h, id: sel }; return; }
      if (sEl) {
        sel = sEl.dataset.id;
        const x = byId(sel);
        remember();
        act = { kind: 'move', id: sel, start: w, orig: { ...x }, moved: false };
        render(); return;
      }
      sel = ''; render();
      act = { kind: 'pan', last: { x: e.clientX, y: e.clientY } };
      return;
    }
    if (tool === 'text') {
      const p = snap(w);
      const text = await promptDialog(t('sk.tool.text'), { label: t('sk.textLabel'), value: '' });
      if (text && text.trim()) { const x = { id: newId(), t: 'text', x: p.x, y: p.y, text: text.trim().slice(0, 200), size: Math.round(14 * pxk()) || 14 }; commit(() => shapes().push(x)); sel = x.id; setTool('select'); sel = x.id; render(); }
      return;
    }
    if (tool === 'part') {
      const p = snap(w);
      const x = { id: newId(), t: 'part', part: placing, face: 0, rot: 0, x: p.x, y: p.y };
      commit(() => shapes().push(x));
      sel = x.id; setTool('select'); sel = x.id; render();
      return;
    }
    const p = snap(w);
    act = { kind: 'draw', a: p };
    draft = tool === 'rect' ? { t: 'rect', x: p.x, y: p.y, w: 0, h: 0 } : tool === 'circle' ? { t: 'circle', x: p.x, y: p.y, r: 0 } : { t: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, off: -20 };
    render();
  });
  svg.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!act) {
      // a hint where the next click lands
      if (tool !== 'select' && tool !== 'hand' && e.pointerType === 'mouse') { const p = snap(toWorld(e.clientX, e.clientY)); hint = { x: p.x, y: p.y, text: `${mm(p.x)}, ${mm(p.y)}` }; render(); }
      return;
    }
    if (act.kind === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = svg.getBoundingClientRect();
      vb.x -= ((c.x - act.c.x) / r.width) * vb.w; vb.y -= ((c.y - act.c.y) / r.height) * vb.h;
      if (d > 0 && act.d > 0) zoomAt(c.x, c.y, act.d / d);
      act.d = d; act.c = c; render(); return;
    }
    if (act.kind === 'pan') {
      const r = svg.getBoundingClientRect();
      vb.x -= ((e.clientX - act.last.x) / r.width) * vb.w; vb.y -= ((e.clientY - act.last.y) / r.height) * vb.h;
      act.last = { x: e.clientX, y: e.clientY }; render(); return;
    }
    const w = toWorld(e.clientX, e.clientY);
    if (act.kind === 'draw') {
      let p = snap(w);
      if (draft.t === 'line' || draft.t === 'dim') { p = angleSnap(act.a, p); draft.x2 = p.x; draft.y2 = p.y; const { L, a } = lenAng(draft); hint = { x: p.x, y: p.y, text: `${mm(L)} mm · ${mm(a)}°` }; }
      if (draft.t === 'rect') { draft.x = Math.min(act.a.x, p.x); draft.y = Math.min(act.a.y, p.y); draft.w = Math.abs(p.x - act.a.x); draft.h = Math.abs(p.y - act.a.y); hint = { x: p.x, y: p.y, text: `${mm(draft.w)} × ${mm(draft.h)} mm` }; }
      if (draft.t === 'circle') { draft.r = Math.round(Math.hypot(p.x - act.a.x, p.y - act.a.y) * 10) / 10; hint = { x: p.x, y: p.y, text: `Ø ${mm(draft.r * 2)} mm` }; }
      render(); return;
    }
    const x = byId(act.id);
    if (!x) return;
    if (act.kind === 'move') {
      const o = act.orig;
      // the shape's first point snaps; the rest follows
      const first = pointsOf(o)[0];
      const p = snap({ x: first[0] + (w.x - act.start.x), y: first[1] + (w.y - act.start.y) }, x.id);
      const dx = p.x - first[0]; const dy = p.y - first[1];
      if (x.t === 'line' || x.t === 'dim') Object.assign(x, { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy }); else Object.assign(x, { x: o.x + dx, y: o.y + dy });
      act.moved = act.moved || Math.hypot(dx, dy) > 0;
      hint = { x: p.x, y: p.y, text: `${mm(p.x)}, ${mm(p.y)}` };
      render(); return;
    }
    if (act.kind === 'handle') {
      let p = snap(w, x.id);
      if (act.h === 'p1' || act.h === 'p2') {
        const other = act.h === 'p1' ? { x: x.x2, y: x.y2 } : { x: x.x1, y: x.y1 };
        p = angleSnap(other, p);
        if (act.h === 'p1') Object.assign(x, { x1: p.x, y1: p.y }); else Object.assign(x, { x2: p.x, y2: p.y });
        const { L, a } = lenAng(x); hint = { x: p.x, y: p.y, text: `${mm(L)} mm · ${mm(a)}°` };
      } else if (act.h === 'se') { x.w = Math.max(0, p.x - x.x); x.h = Math.max(0, p.y - x.y); hint = { x: p.x, y: p.y, text: `${mm(x.w)} × ${mm(x.h)} mm` }; } else if (act.h === 'r') { x.r = Math.round(Math.hypot(p.x - x.x, p.y - x.y) * 10) / 10; hint = { x: p.x, y: p.y, text: `Ø ${mm(x.r * 2)} mm` }; }
      render();
    }
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (!act) return;
    if (act.kind === 'pinch') { if (pointers.size < 2) act = null; return; }
    if (act.kind === 'draw') {
      const d = draft; draft = null; hint = null; snapMark = null;
      const big = d.t === 'rect' ? d.w > 0 && d.h > 0 : d.t === 'circle' ? d.r > 0 : Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 0;
      if (big) { const x = cleanShape({ ...d, id: newId() }); commit(() => shapes().push(x)); sel = x.id; render(); } else render();
      act = null; return;
    }
    if (act.kind === 'move' && !act.moved) undo.pop();
    if (act.kind === 'move' || act.kind === 'handle') { hint = null; snapMark = null; render(); onChange?.(snapshot()); }
    act = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', () => { if (!act && hint) { hint = null; snapMark = null; render(); } });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * 0.01));
    else { const r = svg.getBoundingClientRect(); vb.x += (e.deltaX / r.width) * vb.w; vb.y += (e.deltaY / r.height) * vb.h; }
    render();
  }, { passive: false });
  svg.addEventListener('keydown', (e) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeSel(); return; }
    if (e.key === 'Escape') { draft = null; act = null; hint = null; if (tool !== 'select') setTool('select'); else { sel = ''; render(); } return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tl = TOOLS.find(([, , key]) => key === e.key.toUpperCase());
    if (tl) { e.preventDefault(); setTool(tl[0]); }
    if (sel && /^Arrow/.test(e.key)) {
      e.preventDefault();
      const x = byId(sel); const st = e.shiftKey ? sk.grid * 10 : sk.grid;
      const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0; const dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
      commit(() => { if (x.t === 'line' || x.t === 'dim') Object.assign(x, { x1: x.x1 + dx, y1: x.y1 + dy, x2: x.x2 + dx, y2: x.y2 + dy }); else Object.assign(x, { x: x.x + dx, y: x.y + dy }); });
    }
  });

  // ---------------------------------------------------------------- export
  function exportSvgText() {
    const pts = shapes().flatMap(pointsOf);
    if (!pts.length) return null;
    const saveVb = vb; const saveSel = sel;
    sel = ''; fit(); render();
    const clone = svg.cloneNode(true);
    clone.querySelectorAll('.sk-hit, .sk-handle, .sk-snapmark, .sk-hint').forEach((n) => n.remove());
    clone.setAttribute('xmlns', SVG);
    clone.setAttribute('width', '1600');
    clone.setAttribute('height', String(Math.round((1600 * vb.h) / vb.w)));
    const style = s('style', {}, '.sk-bg{fill:#fff}.sk-grid-minor{stroke:#e4e8e6;fill:none;stroke-width:.5;vector-effect:non-scaling-stroke}.sk-grid-major{stroke:#c9d2ce;fill:none;stroke-width:1;vector-effect:non-scaling-stroke}.sk-axis{stroke:#b9c4bf;vector-effect:non-scaling-stroke}.sk-stroke,.sk-dimline,.sk-ext{stroke:#1c2a23;fill:none;stroke-width:1.5;vector-effect:non-scaling-stroke}.sk-ext{stroke-width:.8}.sk-fill{fill:rgba(60,120,160,.06)}.sk-partrect{fill:rgba(60,140,180,.18);stroke:#2b6f8f;stroke-width:1.2;vector-effect:non-scaling-stroke}.sk-label,.sk-text{fill:#1c2a23;font-family:system-ui,sans-serif}');
    clone.insertBefore(style, clone.firstChild);
    const out = new XMLSerializer().serializeToString(clone);
    vb = saveVb; sel = saveSel; render();
    return out;
  }
  function exportSvg() {
    const txt = exportSvgText();
    if (!txt) { toast(t('sk.empty'), 'info'); return; }
    downloadBlob(new Blob([txt], { type: 'image/svg+xml' }), `${t('sk.file')}-${t(`sk.view.${view}`)}.svg`);
  }
  async function exportPng() {
    const txt = exportSvgText();
    if (!txt) { toast(t('sk.empty'), 'info'); return; }
    const img = new Image();
    const url = URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' }));
    try {
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 1600; c.height = img.naturalHeight || 1000;
      c.getContext('2d').drawImage(img, 0, 0);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      if (blob) downloadBlob(blob, `${t('sk.file')}-${t(`sk.view.${view}`)}.png`);
    } catch { toast(t('sk.exportFailed'), 'error'); } finally { URL.revokeObjectURL(url); }
  }

  // first draw once the editor has a size
  setTool('select');
  requestAnimationFrame(() => { fit(); render(); });
  new ResizeObserver(() => { const W = svg.clientWidth; const H = svg.clientHeight; if (W && H) { vb.h = (vb.w * H) / W; render(); } }).observe(svg);
  return { el, setParts(list) { partsNow = list; render(); } };
}
