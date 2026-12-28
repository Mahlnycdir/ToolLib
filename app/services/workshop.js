// Werkstatt (0.40): the build calculator for every project in which something gets built — furniture from boards,
// frames from battens, an enclosure for electronics, a bracket, a repair. ENTE (01.12.): "Die Tools sind für
// zukünftige Projekte. Sie sollen aber das Gleiche können, nur überall anwendbar."
//
// A build is a node in your knowledge, nodes/builds/<slug>.md (type: build), readable and editable by hand:
//
//   ---
//   type: build
//   title: Bookshelf hall
//   kind: wood                      wood | metal | electronics | print | repair | other
//   project: projects/flur.md       the project it belongs to (optional)
//   template: shelf                 the template it was made from, and its values (one line of JSON)
//   params: {"H": 1800, "B": 800}
//   kerf: 3                         the saw cut in mm, between parts on a board or batten
//   rotate: true                    parts may turn on a board (false: keep the grain)
//   tools: ["tinkercad"]            online tools for it (WORKSHOP_TOOLS)
//   bought: ["Plywood 18 mm"]       what is ticked off the shopping list
//   ---
//   ## Parts
//   | Part | Qty | Length | Width | Thickness | Material | Note |
//   ## Materials
//   | Material | Form | Stock | Price | Source |
//   ## Shopping                     things to buy beyond the parts: - [ ] Wood glue · 1 · 6.99 · https://…
//   ## Links                        your own links: - [Title](https://…)
//   ## Sketch                       the drawing with ruler (0.40.2): a ```json block, one shape per line, mm
//
// Forms of a material, and what its stock and price mean:
//   sheet  boards and plates  stock "2500x1250" (mm)  price per sheet   parts: Length × Width, cut with the kerf
//   bar    battens, profiles  stock "2400" (mm)       price per bar     parts: Length, cut with the kerf
//   piece  screws, a PCB      stock –                 price per piece   parts: Qty
//   print  3D printing        stock "1000" (g spool)  price per spool   parts: Length × Width × Thickness as solid
//
// Headings of the tables may be English or German and in any order, so a hand-written table works too.
// For Python readers: everything here is pure functions over text and numbers (no browser), like a module of
// dataclasses with a parse() and a plan(); the sheet layout is a greedy "shelf" packing, the bars first-fit-decreasing.
import { today } from './day.js';
import { partText, setPart, keepInPart } from './md-parts.js';

export const DIR = 'nodes/builds';
export const KINDS = ['wood', 'metal', 'electronics', 'print', 'repair', 'other'];
export const KIND_ICON = { wood: 'hammer', metal: 'wrench', electronics: 'chip', print: 'cube', repair: 'wrench', other: 'blocks' };
export const FORMS = ['sheet', 'bar', 'piece', 'print'];
const PLA_DENSITY = 1.24;   // g/cm³

// ------------------------------------------------------------------ numbers and tables
// 0.50.0: numbers as they are written in German: "1.800" → 1800, "1.299,00 €" → 1299, "1,5" → 1.5, "2 500" → 2500;
// a dot before anything but three digits is a decimal point ("89.9", "0.125"); '' → null. fileNum() writes a number so
// that num() reads the same one back ("12.125" would be twelve thousand, so it is written "12.1250").
export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/\s+/g, '').replace(/€|mm|g$/gi, '');
  if (!s) return null;
  const german = /^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s) || /\.\d+,\d+$/.test(s);
  const n = Number(german ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,(?=\d+$)/, '.').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}
export const fileNum = (n) => (n == null || n === '' ? '' : /^-?\d+\.\d{3}$/.test(String(n)) ? `${n}0` : String(n));
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const cell = (v) => String(v ?? '').replace(/\|/g, '/').replace(/[\r\n]+/g, ' ').trim();
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

const PART_HEAD = { part: ['part', 'teil', 'name'], qty: ['qty', 'anzahl', 'stück', 'menge'], length: ['length', 'länge', 'l'], width: ['width', 'breite', 'b', 'w'], thickness: ['thickness', 'dicke', 'stärke', 't', 'd'], material: ['material'], note: ['note', 'notiz', 'hinweis'] };
const MAT_HEAD = { material: ['material', 'name'], form: ['form', 'art'], stock: ['stock', 'lagermaß', 'format', 'größe'], price: ['price', 'preis'], source: ['source', 'quelle', 'bezug', 'link'] };
export const PART_COLS = ['part', 'qty', 'length', 'width', 'thickness', 'material', 'note'];
export const MAT_COLS = ['material', 'form', 'stock', 'price', 'source'];
const COL_EN = { part: 'Part', qty: 'Qty', length: 'Length', width: 'Width', thickness: 'Thickness', material: 'Material', note: 'Note', form: 'Form', stock: 'Stock', price: 'Price', source: 'Source' };

// A Markdown table → rows of { key: text } by the headings it knows.
export function readTable(md, heads) {
  const rows = String(md || '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));
  if (rows.length < 2) return [];
  const split = (l) => l.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
  const head = split(rows[0]).map((h) => Object.keys(heads).find((k) => heads[k].includes(h.toLowerCase())) || '');
  return rows.slice(1).filter((l) => !/^\|[\s:|-]+\|?$/.test(l)).map((l) => {
    const cells = split(l);
    const out = {};
    head.forEach((k, i) => { if (k) out[k] = cells[i] ?? ''; });
    return out;
  }).filter((r) => Object.values(r).some((v) => v !== ''));
}
export function writeTable(rows, cols) {
  const head = `| ${cols.map((c) => COL_EN[c]).join(' | ')} |`;
  const sep = `| ${cols.map(() => '---').join(' | ')} |`;
  return [head, sep, ...rows.map((r) => `| ${cols.map((c) => cell(typeof r[c] === 'number' ? fileNum(r[c]) : r[c])).join(' | ')} |`)].join('\n');
}

// "2500x1250", "2500 × 1250" → [2500, 1250]
export function stockSize(s) {
  const m = String(s || '').replace(/\s+/g, '').match(/^(\d+(?:[.,]\d+)?)(?:[x×*](\d+(?:[.,]\d+)?))?/i);
  return m ? [num(m[1]), m[2] != null ? num(m[2]) : null] : [null, null];
}

// ------------------------------------------------------------------ reading and writing a build
export function parseShopping(md) {
  return String(md || '').split('\n').map((l) => l.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/)).filter(Boolean).map((m) => {
    const [text = '', qty = '', price = '', url = ''] = m[2].split(/\s+·\s+/);
    return { done: m[1] !== ' ', text: text.trim(), qty: num(qty) ?? 1, price: num(price), url: /^https:\/\//.test(url.trim()) ? url.trim() : '' };
  }).filter((x) => x.text);
}
export const shoppingText = (items) => items.map((x) => `- [${x.done ? 'x' : ' '}] ${[cell(x.text).replace(/·/g, '-'), fileNum(x.qty ?? 1), fileNum(x.price), x.url || ''].join(' · ').replace(/(\s·\s)+$/, '')}`).join('\n');
export function parseLinks(md) {
  return String(md || '').split('\n').map((l) => l.match(/^\s*[-*]\s+\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/)).filter(Boolean).map((m) => ({ title: m[1], url: m[2] }));
}

// ------------------------------------------------------------------ sketch (0.40.2)
// { grid: mm, views: { front: [shape], top: [shape], side: [shape] } }; a shape is one of
//   { t: 'line' | 'dim', x1, y1, x2, y2, off? }   { t: 'rect', x, y, w, h }   { t: 'circle', x, y, r }
//   { t: 'text', x, y, text, size }   { t: 'part', part: name, face: 0..2, rot: 0|90, x, y }
// Every shape has an id; numbers are mm, y grows downwards. A broken block gives an empty sketch.
export const VIEWS = ['front', 'top', 'side'];
export const SHAPES = ['line', 'dim', 'rect', 'circle', 'text', 'part'];
const n0 = (v, min = -1e6, max = 1e6) => { const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x * 10) / 10)) : 0; };
export function cleanShape(x) {
  if (!x || typeof x !== 'object' || !SHAPES.includes(x.t)) return null;
  const id = /^[a-z0-9]{1,16}$/.test(String(x.id || '')) ? String(x.id) : Math.random().toString(36).slice(2, 9);
  if (x.t === 'line' || x.t === 'dim') return { id, t: x.t, x1: n0(x.x1), y1: n0(x.y1), x2: n0(x.x2), y2: n0(x.y2), ...(x.t === 'dim' ? { off: n0(x.off, -1e5, 1e5) } : {}) };
  if (x.t === 'rect') return { id, t: 'rect', x: n0(x.x), y: n0(x.y), w: n0(x.w, 0), h: n0(x.h, 0) };
  if (x.t === 'circle') return { id, t: 'circle', x: n0(x.x), y: n0(x.y), r: n0(x.r, 0) };
  if (x.t === 'text') return { id, t: 'text', x: n0(x.x), y: n0(x.y), text: String(x.text || '').replace(/[\r\n]+/g, ' ').slice(0, 200), size: n0(x.size || 0, 0, 1e4) };
  return { id, t: 'part', part: String(x.part || '').replace(/[\r\n|]+/g, ' ').slice(0, 120), face: [0, 1, 2].includes(Number(x.face)) ? Number(x.face) : 0, rot: Number(x.rot) === 90 ? 90 : 0, x: n0(x.x), y: n0(x.y) };
}
export function parseSketch(md) {
  const empty = { grid: 10, views: { front: [], top: [], side: [] } };
  const m = String(md || '').match(/```json\s*\n([\s\S]*?)\n```/);
  if (!m) return empty;
  try {
    const j = JSON.parse(m[1]);
    const views = {};
    for (const v of VIEWS) views[v] = (Array.isArray(j?.views?.[v]) ? j.views[v] : []).slice(0, 2000).map(cleanShape).filter(Boolean);
    return { grid: [1, 2, 5, 10, 20, 50, 100].includes(Number(j.grid)) ? Number(j.grid) : 10, views };
  } catch { return empty; }
}
// one shape per line, so two devices that draw different shapes merge in Git
export function sketchText(sk) {
  const views = VIEWS.map((v) => `    ${JSON.stringify(v)}: [${(sk.views[v] || []).length ? `\n${sk.views[v].map((x) => `      ${JSON.stringify(x)}`).join(',\n')}\n    ` : ''}]`).join(',\n');
  return `\`\`\`json\n{\n  "grid": ${sk.grid || 10},\n  "views": {\n${views}\n  }\n}\n\`\`\``;
}
export const withSketch = (text, sk) => setPart(text, 'Sketch', sketchText(sk));
export const sketchEmpty = (sk) => VIEWS.every((v) => !(sk.views[v] || []).length);
// The size a part shows in a sketch: face 0 = length × width, 1 = length × thickness, 2 = width × thickness; turned 90°
export function partFace(p, face = 0, rot = 0) {
  const L = p?.length || 0; const W = p?.width || 0; const T = p?.thickness || 0;
  let [a, b] = face === 1 ? [L, T] : face === 2 ? [W, T] : [L, W];
  if (!b) b = Math.max(T, W, 1) || 1;
  if (!a) a = 1;
  return rot === 90 ? { w: b, h: a } : { w: a, h: b };
}

// node → the build: { path, slug, title, kind, project, template, params, kerf, rotate, tools, bought, parts, materials, shopping, links }
export function readBuild(node) {
  const m = node.meta || {};
  const body = node.body || '';
  const parts = readTable(partText(body, 'Parts') || partText(body, 'Teile'), PART_HEAD).map((r) => ({
    part: r.part || '', qty: num(r.qty) ?? 1, length: num(r.length), width: num(r.width), thickness: num(r.thickness), material: r.material || '', note: r.note || '',
  }));
  const materials = readTable(partText(body, 'Materials') || partText(body, 'Material'), MAT_HEAD).map((r) => ({
    material: r.material || '', form: formOf(r.form), stock: r.stock || '', price: num(r.price), source: /^https:\/\//.test(r.source || '') ? r.source : '',
  })).filter((r) => r.material);
  const list = (v) => (Array.isArray(v) ? v.map(String) : []);
  return {
    path: node.path, slug: node.slug, title: m.title || node.slug || '', kind: KINDS.includes(m.kind) ? m.kind : 'other',
    project: typeof m.project === 'string' ? m.project : '', template: typeof m.template === 'string' ? m.template : '',
    params: m.params && typeof m.params === 'object' && !Array.isArray(m.params) ? m.params : {},
    kerf: num(m.kerf) ?? 3, rotate: m.rotate !== false && m.rotate !== 'false',
    tools: list(m.tools).filter((id) => WORKSHOP_TOOLS.some((x) => x.id === id)), bought: list(m.bought),
    parts, materials, shopping: parseShopping(partText(body, 'Shopping') || partText(body, 'Einkauf')), links: parseLinks(partText(body, 'Links')),
    sketch: parseSketch(partText(body, 'Sketch')),
  };
}
const FORM_WORDS = { sheet: ['sheet', 'platte', 'board'], bar: ['bar', 'stab', 'latte', 'profil', 'rohr', 'leiste'], piece: ['piece', 'stück', 'teil'], print: ['print', 'druck', '3d', 'filament'] };
export function formOf(v) {
  const s = String(v || '').trim().toLowerCase();
  return FORMS.find((f) => FORM_WORDS[f].includes(s)) || (s ? 'piece' : 'piece');
}

export const withParts = (text, parts) => setPart(text, 'Parts', writeTable(parts.map((p) => ({ ...p, qty: p.qty ?? 1 })), PART_COLS));
export const withMaterials = (text, mats) => setPart(text, 'Materials', writeTable(mats, MAT_COLS));
export const withShopping = (text, items) => setPart(text, 'Shopping', keepInPart(shoppingText(items)));
export const withLinks = (text, links) => setPart(text, 'Links', links.map((l) => `- [${cell(l.title).replace(/[[\]]/g, '')}](${l.url})`).join('\n'));

// ------------------------------------------------------------------ planning
// A sheet: pieces packed in shelves (rows), largest height first; each new piece goes into the first shelf it fits,
// else a new shelf, else a new sheet. Every cut is a straight line through the board (a guillotine plan you can saw).
// 0.50.0: with turning allowed both ways are laid out (turned and as given) and the one with fewer sheets is taken;
// turning alone sometimes needed one sheet more.
export function packSheets(pieces, W, H, kerf = 3, rotate = true) {
  const a = layOut(pieces, W, H, kerf, rotate);
  if (!rotate || a.sheets.length < 2) return a;
  const b = layOut(pieces, W, H, kerf, false);
  return b.tooBig.length <= a.tooBig.length && b.sheets.length < a.sheets.length ? b : a;
}
function layOut(pieces, W, H, kerf, rotate) {
  const sheets = [];
  const tooBig = [];
  const fits = (w, h) => w <= W && h <= H;
  const list = pieces.map((p) => {
    let w = p.w; let h = p.h;
    // lay the long side along the sheet's long side when allowed
    if (rotate && (h > w) === (H < W) && fits(h, w)) [w, h] = [h, w];
    if (!fits(w, h) && rotate && fits(h, w)) [w, h] = [h, w];
    return { ...p, w, h, rot: w !== p.w };
  }).sort((a, b) => b.h - a.h || b.w - a.w);
  for (const p of list) {
    if (!fits(p.w, p.h)) { tooBig.push(p); continue; }
    let placed = false;
    for (const s of sheets) {
      for (const sh of s.shelves) {
        for (const [w, h, rot] of rotate ? [[p.w, p.h, p.rot], [p.h, p.w, !p.rot]] : [[p.w, p.h, p.rot]]) {
          if (h <= sh.h && sh.x + w <= W) { s.items.push({ ...p, w, h, rot, x: sh.x, y: sh.y }); sh.x += w + kerf; placed = true; break; }
        }
        if (placed) break;
      }
      if (!placed && s.y + p.h <= H) { s.shelves.push({ y: s.y, h: p.h, x: p.w + kerf }); s.items.push({ ...p, x: 0, y: s.y }); s.y += p.h + kerf; placed = true; }
      if (placed) break;
    }
    if (!placed) sheets.push({ shelves: [{ y: 0, h: p.h, x: p.w + kerf }], items: [{ ...p, x: 0, y: 0 }], y: p.h + kerf });
  }
  return {
    sheets: sheets.map((s) => {
      const used = s.items.reduce((a, i) => a + i.w * i.h, 0);
      return { items: s.items.map(({ shelves, ...i }) => i), used, waste: 1 - used / (W * H) };
    }),
    tooBig,
  };
}

// A bar: the longest pieces first, each into the first bar with room left (first fit decreasing).
export function packBars(pieces, L, kerf = 3) {
  const bars = [];
  const tooLong = [];
  for (const p of [...pieces].sort((a, b) => b.len - a.len)) {
    if (p.len > L) { tooLong.push(p); continue; }
    const b = bars.find((x) => x.used + (x.items.length ? kerf : 0) + p.len <= L);
    if (b) { b.items.push({ ...p, at: b.used + (b.items.length ? kerf : 0) }); b.used = b.items.at(-1).at + p.len; } else bars.push({ items: [{ ...p, at: 0 }], used: p.len });
  }
  return { bars: bars.map((b) => ({ ...b, rest: L - b.used })), tooLong };
}

// The whole plan: per material what is cut from what, how much to buy and what it costs.
//   { groups: [{ material, form, mat, sheets|bars|count|grams, buy, unitPrice, cost, problems }], loose: [parts without
//     a known material], extras, total, totalOpen (cost of what is not ticked yet), missingPrices }
export function planBuild(b) {
  const groups = [];
  const loose = [];
  const byMat = new Map();
  for (const p of b.parts) {
    const mat = b.materials.find((x) => same(x.material, p.material));
    if (!mat) { if (p.qty > 0) loose.push(p); continue; }
    if (!byMat.has(mat.material)) byMat.set(mat.material, { mat, parts: [] });
    byMat.get(mat.material).parts.push(p);
  }
  // materials without parts still count when they are pieces you listed (e.g. screws with a Qty in Parts)
  for (const { mat, parts } of byMat.values()) {
    const g = { material: mat.material, form: mat.form, mat, unitPrice: mat.price, problems: [], parts };
    const expand = (fn) => parts.flatMap((p) => Array.from({ length: Math.max(0, Math.round(p.qty || 0)) }, (_, i) => fn(p, i)));
    if (mat.form === 'sheet') {
      const [W, H] = stockSize(mat.stock);
      if (!W || !H) { g.problems.push({ code: 'stock' }); g.buy = 0; } else {
        const pieces = expand((p, i) => ({ name: p.part, w: p.length || 0, h: p.width || 0, n: i + 1 })).filter((x) => x.w > 0 && x.h > 0);
        const missing = parts.filter((p) => !(p.length > 0 && p.width > 0) && p.qty > 0);
        if (missing.length) g.problems.push({ code: 'size', parts: missing.map((p) => p.part) });
        const r = packSheets(pieces, W, H, b.kerf, b.rotate);
        Object.assign(g, { W, H, sheets: r.sheets, buy: r.sheets.length, area: pieces.reduce((a, x) => a + x.w * x.h, 0) });
        if (r.tooBig.length) g.problems.push({ code: 'tooBig', parts: [...new Set(r.tooBig.map((x) => x.name))] });
      }
    } else if (mat.form === 'bar') {
      const [L] = stockSize(mat.stock);
      if (!L) { g.problems.push({ code: 'stock' }); g.buy = 0; } else {
        const pieces = expand((p, i) => ({ name: p.part, len: p.length || 0, n: i + 1 })).filter((x) => x.len > 0);
        const missing = parts.filter((p) => !(p.length > 0) && p.qty > 0);
        if (missing.length) g.problems.push({ code: 'length', parts: missing.map((p) => p.part || '?') });
        const r = packBars(pieces, L, b.kerf);
        Object.assign(g, { L, bars: r.bars, buy: r.bars.length, length: pieces.reduce((a, x) => a + x.len, 0) });
        if (r.tooLong.length) g.problems.push({ code: 'tooLong', parts: [...new Set(r.tooLong.map((x) => x.name))] });
      }
    } else if (mat.form === 'print') {
      const spool = stockSize(mat.stock)[0] || 1000;
      const grams = parts.reduce((a, p) => a + (p.qty || 0) * ((p.length || 0) * (p.width || 0) * (p.thickness || 0)) / 1000 * PLA_DENSITY, 0);
      Object.assign(g, { grams: round(grams, 0), spool, buy: Math.ceil(grams / spool), share: grams / spool });
    } else {
      Object.assign(g, { count: parts.reduce((a, p) => a + (p.qty || 0), 0) });
      g.buy = g.count;
    }
    // print: what the build uses of a spool counts, not whole spools; everything else is bought whole
    g.cost = mat.price == null ? null : round(mat.form === 'print' ? (g.share || 0) * mat.price : (g.buy || 0) * mat.price);
    groups.push(g);
  }
  const extras = b.shopping.map((x) => ({ ...x, cost: x.price == null ? null : round((x.qty || 1) * x.price) }));
  const total = round(groups.reduce((a, g) => a + (g.cost || 0), 0) + extras.reduce((a, x) => a + (x.cost || 0), 0));
  const bought = new Set(b.bought.map((x) => x.toLowerCase()));
  const totalOpen = round(groups.filter((g) => !bought.has(g.material.toLowerCase())).reduce((a, g) => a + (g.cost || 0), 0) + extras.filter((x) => !x.done).reduce((a, x) => a + (x.cost || 0), 0));
  const missingPrices = groups.filter((g) => g.cost == null).map((g) => g.material).concat(extras.filter((x) => x.cost == null).map((x) => x.text));
  const done = groups.filter((g) => bought.has(g.material.toLowerCase())).length + extras.filter((x) => x.done).length;
  return { groups, loose, extras, total, totalOpen, missingPrices, items: groups.length + extras.length, done };
}

// One line per thing to buy (for the widget and the copy button): "2 × Plywood 18 mm (2500×1250) · 179.80 €"
export function shoppingLines(b, plan = planBuild(b)) {
  const bought = new Set(b.bought.map((x) => x.toLowerCase()));
  return [
    ...plan.groups.map((g) => ({ key: g.material, done: bought.has(g.material.toLowerCase()), qty: g.form === 'print' ? g.grams : g.buy, unit: g.form, form: g.form, text: g.material, stock: g.mat.stock, cost: g.cost, url: g.mat.source })),
    ...plan.extras.map((x, i) => ({ key: `extra:${i}`, extra: i, done: x.done, qty: x.qty, unit: 'piece', form: 'piece', text: x.text, cost: x.cost, url: x.url })),
  ];
}

// ------------------------------------------------------------------ templates
// A template: values you set (params), parts and materials written as small formulas over them. Formulas know
// + − × / and brackets, numbers and the names of the values; nothing else runs (no eval).
export function evalExpr(src, vars = {}) {
  const s = String(src ?? '').replace(/×/g, '*').replace(/−/g, '-');
  let i = 0;
  const peek = () => { while (s[i] === ' ') i++; return s[i]; };
  const expr = () => { let v = term(); for (let c = peek(); c === '+' || c === '-'; c = peek()) { i++; v = c === '+' ? v + term() : v - term(); } return v; };
  const term = () => { let v = factor(); for (let c = peek(); c === '*' || c === '/'; c = peek()) { i++; const r = factor(); v = c === '*' ? v * r : v / r; } return v; };
  const factor = () => {
    const c = peek();
    if (c === '-') { i++; return -factor(); }
    if (c === '(') { i++; const v = expr(); if (peek() !== ')') throw new Error('bracket'); i++; return v; }
    const m = s.slice(i).match(/^(\d+(?:[.,]\d+)?|[A-Za-z_][A-Za-z0-9_]*)/);
    if (!m) throw new Error('syntax');
    i += m[0].length;
    if (/^\d/.test(m[0])) return Number(m[0].replace(',', '.'));
    if (!(m[0] in vars)) throw new Error(`unknown ${m[0]}`);
    return Number(vars[m[0]]) || 0;
  };
  const v = expr();
  if (peek() !== undefined) throw new Error('syntax');
  return Number.isFinite(v) ? round(v, 1) : 0;
}
const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : _));

// name/name_de, params: [{ key, label, label_de, value, unit, yes? (a switch, 1 or 0) }], parts: [{ part, part_de, qty, length, width,
// thickness, material }], materials: [{ material, form, stock, price, when? }]. A material's "when" (a formula) leaves
// it out at 0; so do parts with qty 0. Material names may use {key}.
export const TEMPLATES = [
  {
    id: 'shelf', kind: 'wood', icon: 'shelf', name: 'Furniture from boards (shelf, cabinet)', name_de: 'Möbel aus Platten (Regal, Schrank)',
    params: [
      { key: 'H', label: 'Height', label_de: 'Höhe', value: 1800, unit: 'mm' }, { key: 'B', label: 'Width', label_de: 'Breite', value: 800, unit: 'mm' },
      { key: 'T', label: 'Depth', label_de: 'Tiefe', value: 300, unit: 'mm' }, { key: 't', label: 'Board thickness', label_de: 'Plattenstärke', value: 18, unit: 'mm' },
      { key: 'n', label: 'Shelves inside', label_de: 'Fachböden', value: 3, unit: '' }, { key: 'back', label: 'Back panel', label_de: 'Rückwand', value: 1, unit: '', yes: true },
    ],
    parts: [
      { part: 'Side', part_de: 'Seite', qty: '2', length: 'H', width: 'T', thickness: 't', material: 'Board {t} mm' },
      { part: 'Top and bottom', part_de: 'Deckel und Boden', qty: '2', length: 'B - 2*t', width: 'T', thickness: 't', material: 'Board {t} mm' },
      { part: 'Shelf', part_de: 'Fachboden', qty: 'n', length: 'B - 2*t - 2', width: 'T - 3*back', thickness: 't', material: 'Board {t} mm' },
      { part: 'Back panel', part_de: 'Rückwand', qty: 'back', length: 'H - 4', width: 'B - 4', thickness: '3', material: 'HDF 3 mm' },
      { part: 'Screws 4×50', part_de: 'Schrauben 4×50', qty: '(2 + n) * 4', material: 'Screws 4×50' },
      { part: 'Nails for the back', part_de: 'Nägel für die Rückwand', qty: 'back * 30', material: 'Nails 1.6×25' },
    ],
    materials: [
      { material: 'Board {t} mm', form: 'sheet', stock: '2500x1250' }, { material: 'HDF 3 mm', form: 'sheet', stock: '2800x2070', when: 'back' },
      { material: 'Screws 4×50', form: 'piece' }, { material: 'Nails 1.6×25', form: 'piece', when: 'back' },
    ],
  },
  {
    id: 'frame', kind: 'wood', icon: 'expand', name: 'Frame from battens', name_de: 'Rahmen aus Latten',
    params: [
      { key: 'B', label: 'Width outside', label_de: 'Breite außen', value: 1000, unit: 'mm' }, { key: 'H', label: 'Height outside', label_de: 'Höhe außen', value: 600, unit: 'mm' },
      { key: 's', label: 'Batten width', label_de: 'Lattenbreite', value: 44, unit: 'mm' }, { key: 'd', label: 'Batten thickness', label_de: 'Lattendicke', value: 24, unit: 'mm' },
      { key: 'm', label: 'Cross braces', label_de: 'Querstreben', value: 1, unit: '' }, { key: 'L', label: 'Stock length', label_de: 'Lattenlänge im Handel', value: 2400, unit: 'mm' },
    ],
    parts: [
      { part: 'Top and bottom', part_de: 'Oben und unten', qty: '2', length: 'B', width: 's', thickness: 'd', material: 'Batten {s}×{d}' },
      { part: 'Side', part_de: 'Seite', qty: '2', length: 'H - 2*s', width: 's', thickness: 'd', material: 'Batten {s}×{d}' },
      { part: 'Cross brace', part_de: 'Querstrebe', qty: 'm', length: 'H - 2*s', width: 's', thickness: 'd', material: 'Batten {s}×{d}' },
      { part: 'Screws 5×70', part_de: 'Schrauben 5×70', qty: '(4 + 2*m) * 2', material: 'Screws 5×70' },
    ],
    materials: [{ material: 'Batten {s}×{d}', form: 'bar', stock: '{L}' }, { material: 'Screws 5×70', form: 'piece' }],
  },
  {
    id: 'enclosure', kind: 'electronics', icon: 'chip', name: 'Enclosure for electronics', name_de: 'Gehäuse für Elektronik',
    params: [
      { key: 'L', label: 'Inside length (board + room)', label_de: 'Innen Länge (Platine + Luft)', value: 100, unit: 'mm' },
      { key: 'W', label: 'Inside width', label_de: 'Innen Breite', value: 60, unit: 'mm' }, { key: 'H', label: 'Inside height', label_de: 'Innen Höhe', value: 40, unit: 'mm' },
      { key: 't', label: 'Wall', label_de: 'Wandstärke', value: 3, unit: 'mm' },
      { key: 'printed', label: '3D printed (else from a sheet)', label_de: '3D-gedruckt (sonst aus Platte)', value: 1, unit: '', yes: true },
    ],
    parts: [
      { part: 'Bottom', part_de: 'Boden', qty: '1', length: 'L + 2*t', width: 'W + 2*t', thickness: 't', material: 'MAT' },
      { part: 'Lid', part_de: 'Deckel', qty: '1', length: 'L + 2*t', width: 'W + 2*t', thickness: 't', material: 'MAT' },
      { part: 'Long side', part_de: 'Seite lang', qty: '2', length: 'L + 2*t', width: 'H', thickness: 't', material: 'MAT' },
      { part: 'Short side', part_de: 'Seite kurz', qty: '2', length: 'W', width: 'H', thickness: 't', material: 'MAT' },
      { part: 'Circuit board', part_de: 'Platine', qty: '1', material: 'Circuit board' },
      { part: 'Standoffs M3×10', part_de: 'Abstandshalter M3×10', qty: '4', material: 'Standoffs M3×10' },
      { part: 'Screws M3×8', part_de: 'Schrauben M3×8', qty: '8', material: 'Screws M3×8' },
      { part: 'Cable gland', part_de: 'Kabeldurchführung', qty: '1', material: 'Cable gland' },
    ],
    // MAT: the wall material, by "printed"
    mat: { printed: 'PLA', sheet: 'Acrylic {t} mm' },
    materials: [
      { material: 'PLA', form: 'print', stock: '1000', when: 'printed' }, { material: 'Acrylic {t} mm', form: 'sheet', stock: '500x300', when: '1 - printed' },
      { material: 'Circuit board', form: 'piece' }, { material: 'Standoffs M3×10', form: 'piece' }, { material: 'Screws M3×8', form: 'piece' }, { material: 'Cable gland', form: 'piece' },
    ],
  },
  {
    id: 'bracket', kind: 'metal', icon: 'wrench', name: 'Bracket or angle', name_de: 'Halterung oder Winkel',
    params: [
      { key: 'A', label: 'Leg A', label_de: 'Schenkel A', value: 80, unit: 'mm' }, { key: 'C', label: 'Leg B', label_de: 'Schenkel B', value: 60, unit: 'mm' },
      { key: 'w', label: 'Flat bar width', label_de: 'Flachstab Breite', value: 40, unit: 'mm' }, { key: 't', label: 'Flat bar thickness', label_de: 'Flachstab Dicke', value: 3, unit: 'mm' },
      { key: 'k', label: 'How many', label_de: 'Wie viele', value: 2, unit: '' },
    ],
    parts: [
      { part: 'Leg A', part_de: 'Schenkel A', qty: 'k', length: 'A', width: 'w', thickness: 't', material: 'Aluminium flat bar {w}×{t}' },
      { part: 'Leg B', part_de: 'Schenkel B', qty: 'k', length: 'C', width: 'w', thickness: 't', material: 'Aluminium flat bar {w}×{t}' },
      { part: 'Screws M5×12 with nut', part_de: 'Schrauben M5×12 mit Mutter', qty: 'k * 4', material: 'Screws M5×12' },
    ],
    materials: [{ material: 'Aluminium flat bar {w}×{t}', form: 'bar', stock: '1000' }, { material: 'Screws M5×12', form: 'piece' }],
  },
  { id: 'free', kind: 'other', icon: 'blocks', name: 'Free: your own parts', name_de: 'Frei: eigene Teile', params: [], parts: [], materials: [] },
];
export const templateById = (id) => TEMPLATES.find((x) => x.id === id) || null;

// The parts and materials of a template for these values (lang 'de' names the parts in German).
export function fromTemplate(tpl, values = {}, lang = 'en') {
  const vars = Object.fromEntries(tpl.params.map((p) => [p.key, num(values[p.key]) ?? p.value]));
  const de = lang === 'de';
  const mat = (name) => (name === 'MAT' && tpl.mat ? fill(vars.printed ? tpl.mat.printed : tpl.mat.sheet, vars) : fill(name, vars));
  const T = (s) => (de ? TR_DE[s] || s : s);
  const parts = tpl.parts.map((p) => ({
    part: de ? p.part_de || p.part : p.part, qty: evalExpr(p.qty ?? '1', vars),
    length: p.length != null ? evalExpr(p.length, vars) : null, width: p.width != null ? evalExpr(p.width, vars) : null,
    thickness: p.thickness != null ? evalExpr(p.thickness, vars) : null, material: T(mat(p.material)), note: '',
  })).filter((p) => p.qty > 0);
  const materials = tpl.materials.filter((m) => m.when == null || evalExpr(m.when, vars) > 0)
    .map((m) => ({ material: T(fill(m.material, vars)), form: m.form, stock: fill(m.stock || '', vars), price: m.price ?? null, source: '' }));
  return { parts, materials, params: vars };
}
// ------------------------------------------------------------------ values and parts together (0.50.0)
// Changed values give new parts; what you added yourself stays. asMade: the parts of the template are still as the
// template made them, so a new value may be worked in at once; else the page asks first.
const low = (x) => String(x || '').trim().toLowerCase();
const madeFrom = (b, tpl) => {
  const both = ['de', 'en'].map((lang) => fromTemplate(tpl, b.params, lang));
  const hits = (m) => m.parts.filter((p) => b.parts.some((x) => low(x.part) === low(p.part))).length;
  return hits(both[1]) > hits(both[0]) ? both[1] : both[0];
};
const SAME = ['part', 'material', 'qty', 'length', 'width', 'thickness'];
export function asMade(b, tpl) {
  const made = madeFrom(b, tpl).parts;
  return made.every((p) => { const x = b.parts.filter((y) => low(y.part) === low(p.part)); return x.length === 1 && SAME.every((k) => (x[0][k] ?? '') === (p[k] ?? '')); });
}
export function withValues(b, tpl, values, lang = 'en') {
  const old = madeFrom(b, tpl);
  const now = fromTemplate(tpl, values, lang);
  const names = new Set(old.parts.concat(now.parts).map((p) => low(p.part)));
  const own = b.parts.filter((p) => !names.has(low(p.part)));
  // prices, sources and sizes stay with a material of the same name; one you added or still use stays altogether
  const mats = now.materials.map((m) => { const o = b.materials.find((x) => same(x.material, m.material)); return o ? { ...m, form: o.form, price: o.price, source: o.source, stock: o.stock || m.stock } : m; });
  const rest = b.materials.filter((m) => !mats.some((x) => same(x.material, m.material)) && (!old.materials.some((x) => same(x.material, m.material)) || own.some((p) => same(p.material, m.material))));
  return { params: now.params, parts: [...now.parts, ...own], materials: [...mats, ...rest] };
}

// The build as a picture: boxes in mm, x to the right, y to the back, z up, in the order they are drawn (what is in
// front comes last). null for a template without a picture. For Python readers: a list of dicts, no drawing here.
export function pictureOf(tpl, values = {}) {
  if (!tpl?.params.length) return null;
  const v = Object.fromEntries(tpl.params.map((p) => { const n = num(values[p.key]) ?? p.value; return [p.key, Math.min(1e5, Math.max(p.unit ? 0.1 : 0, n))]; }));
  const box = (x, y, z, w, d, h, glass = false) => ({ x, y, z, w: Math.max(0.1, w), d: Math.max(0.1, d), h: Math.max(0.1, h), glass });
  const many = (n) => Math.min(40, Math.max(0, Math.round(n)));
  if (tpl.id === 'shelf') {
    const { H, B, T, t } = v; const n = many(v.n); const back = v.back > 0; const inner = B - 2 * t; const gap = (H - 2 * t - n * t) / (n + 1);
    return { w: B, d: T, h: H, boxes: [...(back ? [box(2, T - 3, 2, B - 4, 3, H - 4)] : []), box(0, 0, 0, t, T, H), box(t, 0, 0, inner, T, t),
      ...Array.from({ length: n }, (_, i) => box(t, 0, t + gap + i * (gap + t), inner, T - (back ? 3 : 0), t)), box(t, 0, H - t, inner, T, t), box(B - t, 0, 0, t, T, H)] };
  }
  if (tpl.id === 'frame') {
    const { B, H, s, d } = v; const m = many(v.m); const gap = (B - 2 * s - m * s) / (m + 1); const up = H - 2 * s;
    return { w: B, d, h: H, boxes: [box(0, 0, 0, B, d, s), box(0, 0, s, s, d, up), ...Array.from({ length: m }, (_, i) => box(s + gap + i * (gap + s), 0, s, s, d, up)), box(B - s, 0, s, s, d, up), box(0, 0, H - s, B, d, s)] };
  }
  if (tpl.id === 'enclosure') {
    const { L, W, H, t } = v; const w = L + 2 * t; const d = W + 2 * t;
    return { w, d, h: H + 2 * t, boxes: [box(0, 0, 0, w, d, t), box(0, d - t, t, w, t, H), box(0, t, t, t, W, H), box(w - t, t, t, t, W, H), box(0, 0, t, w, t, H, true), box(0, 0, H + t + H * 0.45, w, d, t)] };
  }
  if (tpl.id === 'bracket') {
    const { A, C, w, t } = v;
    return { w: A, d: w, h: C, boxes: [box(0, 0, 0, A, w, t), box(0, 0, t, t, w, C - t)] };
  }
  return null;
}
// The cutting list as text, for the shop that cuts it: one line per part, by material.
export function cutLines(plan) {
  return plan.groups.filter((g) => g.form === 'sheet' || g.form === 'bar').map((g) => ({ material: g.material, stock: g.mat.stock,
    parts: g.parts.filter((p) => p.qty > 0 && p.length > 0).map((p) => ({ qty: p.qty, length: p.length, width: g.form === 'sheet' ? p.width : null, part: p.part })) })).filter((g) => g.parts.length);
}

// German names of the template materials (the English ones are the keys)
const TR_DE_RAW = { Board: 'Platte', Screws: 'Schrauben', Nails: 'Nägel', Batten: 'Latte', 'Circuit board': 'Platine', Standoffs: 'Abstandshalter', 'Cable gland': 'Kabeldurchführung', Acrylic: 'Acryl', 'Aluminium flat bar': 'Alu-Flachstab' };
const TR_DE = new Proxy({}, { get: (_, s) => { const k = Object.keys(TR_DE_RAW).sort((a, b) => b.length - a.length).find((x) => String(s).startsWith(x)); return k ? TR_DE_RAW[k] + String(s).slice(k.length) : undefined; } });

// The text of a new build file.
export function buildText({ title, kind = 'other', project = '', template = '', params = {}, parts = [], materials = [], date = today() }) {
  const lines = ['---', 'type: build', `title: ${JSON.stringify(String(title || 'Build'))}`, `kind: ${KINDS.includes(kind) ? kind : 'other'}`];
  if (project) lines.push(`project: ${JSON.stringify(project)}`);
  if (template) lines.push(`template: ${template}`, `params: ${JSON.stringify(params)}`);
  lines.push('kerf: 3', 'tools: []', 'bought: []', `created: "${date}"`, 'source: you', '---', '');
  let text = `${lines.join('\n')}\n`;
  text = withParts(text, parts);
  text = withMaterials(text, materials);
  text = withShopping(text, []);
  return text;
}

// ------------------------------------------------------------------ online tools
// 0.50.0 (ENTE 06.12.: "online Tool Tinkercad hinzufügen, benutze es mittlerweile … einen neuen Abschnitt Online Tools
// in der Bar … lösche die weiteren Programme zum Woodwork und verbessere lieber den Workshop"): the tools have their own
// place in the bar (shell/online-view.js, #/m/online). use: true = the ones you work with, shown first; the others are
// open until you decide. They open in a new tab (your logins stay in the browser's keychain). None for wood: that is
// the workshop's own work.
export const WORKSHOP_TOOLS = [
  { id: 'tinkercad', name: 'Tinkercad', url: 'https://www.tinkercad.com/', use: true, kinds: ['print', 'electronics'], what: 'draw 3D shapes for the printer, try out circuits', what_de: '3D-Formen für den Drucker zeichnen, Schaltungen ausprobieren' },
  { id: 'onshape', name: 'Onshape', url: 'https://cad.onshape.com/', kinds: ['print', 'metal', 'electronics'], what: 'parametric CAD in the browser', what_de: 'parametrisches CAD im Browser' },
  { id: 'printables', name: 'Printables', url: 'https://www.printables.com/', kinds: ['print', 'repair'], what: 'models to print, spare parts', what_de: 'Modelle zum Drucken, Ersatzteile' },
  { id: 'thingiverse', name: 'Thingiverse', url: 'https://www.thingiverse.com/', kinds: ['print', 'repair'], what: 'models to print', what_de: 'Modelle zum Drucken' },
  { id: 'kiri', name: 'Kiri:Moto', url: 'https://grid.space/kiri/', kinds: ['print'], what: 'slicer in the browser', what_de: 'Slicer im Browser' },
  { id: 'falstad', name: 'Falstad Circuit', url: 'https://www.falstad.com/circuit/', kinds: ['electronics'], what: 'circuit simulation for intuition', what_de: 'Schaltungssimulation fürs Gefühl' },
  { id: 'wokwi', name: 'Wokwi', url: 'https://wokwi.com/', kinds: ['electronics'], what: 'ESP32 and Arduino simulated', what_de: 'ESP32 und Arduino simuliert' },
  { id: 'easyeda', name: 'EasyEDA', url: 'https://easyeda.com/', kinds: ['electronics'], what: 'schematic and board in the browser', what_de: 'Schaltplan und Platine im Browser' },
  { id: 'kicad', name: 'KiCad', url: 'https://www.kicad.org/', kinds: ['electronics'], what: 'schematic and board (on the Mac)', what_de: 'Schaltplan und Platine (auf dem Mac)' },
  { id: 'lcsc', name: 'LCSC', url: 'https://www.lcsc.com/', kinds: ['electronics'], what: 'parts and datasheets', what_de: 'Bauteile und Datenblätter' },
  { id: 'reichelt', name: 'reichelt', url: 'https://www.reichelt.de/', kinds: ['electronics', 'repair'], what: 'parts in Germany', what_de: 'Bauteile aus Deutschland' },
  { id: 'threads', name: 'Metric threads (table)', name_de: 'Metrische Gewinde (Tabelle)', url: 'https://www.engineeringtoolbox.com/metric-threads-d_777.html', kinds: ['metal', 'repair'], what: 'core drill sizes for taps', what_de: 'Kernlochbohrer fürs Gewindeschneiden' },
  { id: 'ifixit', name: 'iFixit', url: 'https://www.ifixit.com/', kinds: ['repair', 'electronics'], what: 'repair guides', what_de: 'Reparaturanleitungen' },
];
