// Widgets from building blocks (0.28.0). A building block is a small widget you put together yourself, without code:
//   link       tiles to a tool, a node or project, or a search
//   search     a list from a search that stays up to date
//   note       a few lines of text
//   check      a checklist
//   net        a piece of the network around a node (or the project in focus)
//   countdown  the days until a date
// It lives in the file of its board (start.md, or a project) in three places:
//   widgets: [..., "bk3x9q2a"]                       its place among the widgets
//   w_bk3x9q2a: {"kind": "note", "title": "Ideas"}    what it is: one line of JSON, which YAML reads as it is
//   ## Widget bk3x9q2a                               its content below (note, checklist), if it has some
// and `wide: [ids]` says which widgets take two columns. Every piece sits on a line or part of its own, so the sync
// joins two devices that change different widgets.
//
// For Python readers: cleanConfig is a validator (like a pydantic model): whatever comes from a file is checked
// field by field and anything odd is dropped, so a hand-edited or broken file never breaks the page.
import { setField, removeField } from './nodes.js';
import { keepInPart, partText, removePart, setPart } from './md-parts.js';

export const BLOCKS = ['link', 'search', 'note', 'check', 'net', 'countdown', 'data', 'build'];   // data: a query of "Daten sammeln" (0.35.0); build: a build of the workshop (0.40)
export const isBlockId = (id) => /^b[a-z0-9]{4,12}$/.test(String(id));
export const newBlockId = () => `b${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`;
const cfgKey = (id) => `w_${id}`;
const partName = (id) => `Widget ${id}`;
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');
const asList = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);

// A clean config, or null when it is not a building block.
export function cleanConfig(c) {
  if (!c || typeof c !== 'object' || !BLOCKS.includes(c.kind)) return null;
  const out = { kind: c.kind, title: str(c.title, 80) };
  if (c.kind === 'link') {
    out.items = (Array.isArray(c.items) ? c.items : []).slice(0, 12)
      .map((x) => ({ t: ['tool', 'node', 'search'].includes(x?.t) ? x.t : '', v: str(x?.v, 300), label: str(x?.label, 60) }))
      .filter((x) => x.t && x.v && (x.t !== 'tool' || /^[a-z]{2,20}$/.test(x.v)) && (x.t !== 'node' || /^[\w./-]+\.md$/.test(x.v)));
  } else if (c.kind === 'search') {
    out.q = str(c.q, 200);
    out.max = Math.min(12, Math.max(1, Math.round(Number(c.max)) || 6));
  } else if (c.kind === 'net') {
    out.center = /^[\w./-]+\.md$/.test(String(c.center || '')) ? String(c.center) : '';
    out.depth = Number(c.depth) === 2 ? 2 : 1;
  } else if (c.kind === 'data') {
    out.query = /^[a-z0-9-]{1,60}$/.test(String(c.query || '')) ? String(c.query) : '';
    dataView(c, out);
  } else if (c.kind === 'build') {
    out.build = /^nodes\/builds\/[a-z0-9][a-z0-9-]{0,80}\.md$/.test(String(c.build || '')) ? String(c.build) : '';
  } else if (c.kind === 'countdown') {
    out.date = /^\d{4}-\d\d-\d\d$/.test(String(c.date || '')) ? String(c.date) : '';
    out.what = str(c.what, 80);
  }
  return out;
}

// How a data widget shows its query (0.60.0; services/data-view.js says what each field does). Only what differs from the
// start is written, so a line in start.md stays short. `own`: set up in its window; a widget from before stays its table.
const one = (v, list, d) => (list.includes(v) ? v : d);
const keys = (v, max) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x).map((x) => x.slice(0, 600)))].slice(0, max);
function dataView(c, out) {
  out.own = c.own === true;
  out.as = one(c.as, ['line', 'num', 'bars', 'day', 'table'], 'table');
  out.col = keys(c.col, 32);
  out.off = keys(c.off, 60);
  out.span = one(c.span, [1, 3, 7, 30, 365, 0], 3);
  out.group = one(c.group, ['', 'hour', 'day', 'week'], '');
  out.stat = one(c.stat, ['avg', 'min', 'max'], 'avg');
  out.pick = one(c.pick, ['min', 'max', 'avg'], 'min');
  out.order = one(c.order, ['up', 'down', 'given'], 'up');
  out.rows = one(c.rows, [3, 5, 10, 20], 5);
  out.curve = one(c.curve, ['smooth', 'line', 'step'], 'smooth');
  out.color = one(c.color, [-1, 0, 1, 2, 3, 4, 5], -1);
  out.fill = c.fill !== false; out.marks = c.marks !== false; out.zero = c.zero === true;
  out.goal = typeof c.goal === 'number' && Math.abs(c.goal) < 1e12 ? c.goal : null;
  out.unit = c.unit && typeof c.unit === 'object' && !Array.isArray(c.unit) ? Object.fromEntries(Object.entries(c.unit).filter(([k, v]) => k.length <= 40 && !['__proto__', 'constructor', 'prototype'].includes(k) && typeof v === 'string').slice(0, 32).map(([k, v]) => [k, str(v, 12)])) : {};
}
const DATA_START = {}; dataView({}, DATA_START);
const slim = (cfg) => (cfg?.kind === 'data' ? Object.fromEntries(Object.entries(cfg).filter(([k, v]) => !(k in DATA_START) || JSON.stringify(v) !== JSON.stringify(DATA_START[k]))) : cfg);

// The blocks among `ids`: Map id → { ...config, content }.
export function blocksOf(meta, text, ids) {
  const out = new Map();
  for (const id of ids) {
    if (!isBlockId(id)) continue;
    let raw = meta?.[cfgKey(id)];
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
    const cfg = cleanConfig(raw);
    if (cfg) out.set(id, { ...cfg, content: partText(text, partName(id)) });
  }
  return out;
}

// The list of widgets of a board: names it knows, and building blocks.
export const widgetList = (v, known) => [...new Set(asList(v).filter((w) => known.includes(w) || isBlockId(w)))];
export const wideList = (v) => [...new Set(asList(v).filter((w) => /^[a-z0-9]{2,16}$/.test(w)))];

export const contentPart = (id) => partName(id);   // the name of the part that holds a block's content

// Changes on the text of a board file (each returns the new text).
export const withConfig = (text, id, cfg, after = ['widgets']) => setField(text, cfgKey(id), JSON.stringify(slim(cleanConfig(cfg))), after);
export const withContent = (text, id, body) => setPart(text, partName(id), keepInPart(body));
export const withoutBlock = (text, id) => removePart(removeField(text, cfgKey(id)), partName(id));

// A checklist is kept as Markdown: "- [ ] …" and "- [x] …" lines.
export function checkItems(content) {
  return [...String(content).matchAll(/^- \[([ xX])\] (.*)$/gm)].map((m) => ({ done: m[1] !== ' ', text: m[2].trim() }));
}
export const checkText = (items) => items.map((x) => `- [${x.done ? 'x' : ' '}] ${String(x.text).replace(/\s+/g, ' ').trim()}`).join('\n');
