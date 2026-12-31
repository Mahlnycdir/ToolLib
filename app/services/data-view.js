// What a data widget shows (0.60.0, ENTE: "Collect Data nutzen als so eine Art Einstellung und dann die Daten richtig
// nutzen"): the measurements of one query, whichever kind, in one shape, and the small arithmetic on them. Nothing here
// touches the page; shell/data-widget.js draws.
//
//   dataOf(q)   → { time, cols, series, rows, period }
//                 cols    [{ key, label, unit, dec, num }]         what can be shown (dec: decimals)
//                 series  [{ id, name, c, pts: [{ t, v: { key → number, text or null } }] }]   a history: one per page or station
//                 rows    [{ name, page, ok, v }]                  a query with one row per page or hit
//                 period  the usual time between two fetches (ms, 0: by hand); a longer gap breaks the line
//
// For Python readers: dataOf is an adapter in front of two sources (a query's rows, the weekly files of the fuel
// prices), so that the drawing knows only one format, like turning everything into the same DataFrame first.
import { EVERY_MS, hostOf, visibleRows } from './collect.js';
import { historyOf, priceIn } from './fuel.js';

export const VIEWS = ['line', 'num', 'bars', 'day', 'table'];
export const SPANS = [1, 3, 7, 30, 365, 0];     // days; 0: everything
export const MAX_LINES = 6;                      // more cannot be told apart
const DAY = 864e5;
const decimals = (list) => Math.min(2, Math.max(0, ...list.map((v) => (String(v).split('.')[1] || '').length)));
// a unit for the obvious ones; everything else you type in the window of the widget
const UNITS = [[/temperatur|temperature/i, '°C'], [/feucht|humid/i, '%'], [/druck|pressure/i, 'hPa'], [/wind/i, 'km/h']];
const unitOf = (x) => (x.kind === 'price' ? '€' : UNITS.find(([re]) => re.test(x.name))?.[1] || '');

export async function dataOf(q) {
  const period = EVERY_MS[q.every] || 0;
  if (q.fuel) {
    const all = await historyOf(q.id);
    return {
      time: true, period, rows: [], cols: ['e10', 'e5', 'diesel'].map((key) => ({ key, label: { e10: 'E10', e5: 'E5', diesel: 'Diesel' }[key], unit: '€', dec: 3, num: true })),
      series: unique(q.fuel.stations.map((s) => ({ id: s.id, c: s.c, name: [s.brand, s.street].filter(Boolean).join(', '), pts: all.filter((m) => priceIn(m, s.id) !== undefined).map((m) => ({ t: m.time, v: priceIn(m, s.id) || {} })) }))),
    };
  }
  const list = visibleRows(q);
  const cols = [...q.vars, ...q.fixed.map((f) => ({ name: f.name, kind: 'number' }))].map((x) => {
    const nums = list.map((r) => r.values[x.name]).filter((v) => typeof v === 'number');
    const num = x.kind === 'price' || x.kind === 'number';
    return { key: x.name, label: x.name, num, unit: num ? unitOf(x) : '', dec: x.kind === 'price' ? 2 : decimals(nums) };
  });
  const text = q.vars.find((v) => v.kind === 'text')?.name;
  const nameOf = (r) => String((text && r.values[text]) || (q.rows === 'history' ? hostOf(r.page) : r.title || hostOf(r.page)) || '').slice(0, 80);
  if (q.rows !== 'history') return { time: false, period, cols, series: [], rows: list.map((r) => ({ name: nameOf(r), page: r.page, ok: r.ok, v: r.values })) };
  const by = new Map();
  for (const r of list) {
    const t = Date.parse(r.at || '');
    if (!Number.isFinite(t)) continue;
    if (!by.has(r.page)) by.set(r.page, { id: r.page, name: '', pts: [] });
    const s = by.get(r.page);
    s.name = nameOf(r);
    s.pts.push({ t, v: r.values, ok: r.ok });
  }
  return { time: true, period, cols, rows: [], series: unique([...by.values()].map((s, c) => ({ ...s, c, pts: s.pts.sort((a, b) => a.t - b.t) }))) };
}
// two pages of one shop: numbered, so the names stay apart
function unique(series) {
  const n = new Map();
  for (const s of series) n.set(s.name, (n.get(s.name) || 0) + 1);
  const at = new Map();
  return series.map((s) => { if (n.get(s.name) < 2) return s; at.set(s.name, (at.get(s.name) || 0) + 1); return { ...s, name: `${s.name} ${at.get(s.name)}` }; });
}

// ------------------------------------------------------------------ what a widget of this query starts with
export function startConfig(q, d) {
  const nums = d.cols.filter((c) => c.num).map((c) => c.key);
  const as = !nums.length ? 'table' : d.time ? 'line' : 'bars';
  const price = q.vars.some((v) => v.kind === 'price') || !!q.fuel;
  const col = q.fuel ? [q.fuel.type] : as === 'table' ? d.cols.slice(0, 3).map((c) => c.key) : nums.slice(0, 1);
  return { kind: 'data', title: '', query: q.id, as, col, off: [], span: q.every === 'daily' || q.every === 'weekly' ? 30 : 3, curve: price ? 'step' : 'smooth' };
}
// the columns a widget shows, with the unit you gave them
export function colsFor(cfg, d) {
  const usable = d.cols.filter((c) => c.num || cfg.as === 'table');
  const asked = (cfg.col || []).map((k) => usable.find((c) => c.key === k)).filter(Boolean);
  return (asked.length ? asked : usable.slice(0, cfg.as === 'table' ? 3 : 1)).map((c) => ({ ...c, unit: cfg.unit?.[c.key] ?? c.unit }));
}
// the lines a widget shows; a line keeps its colour when you take another away
export function seriesFor(cfg, d) {
  const on = d.series.filter((s) => !(cfg.off || []).includes(s.id)).slice(0, MAX_LINES);
  const used = new Set(on.map((s) => s.c).filter((c) => c < MAX_LINES));
  const seen = new Set();
  return on.map((s) => { let c = s.c; if (!(c < MAX_LINES) || seen.has(c)) for (c = 0; used.has(c);) c++; used.add(c); seen.add(c); return { ...s, c }; });
}

// ------------------------------------------------------------------ the arithmetic
const STAT = { min: (a) => Math.min(...a), max: (a) => Math.max(...a), avg: (a) => a.reduce((x, y) => x + y, 0) / a.length };
export const stat = (kind, list) => (list.length ? (STAT[kind] || STAT.avg)(list) : null);
// one value of a line over a time, { x, y }, y null where there was none; group: one point per hour, day or week
export function points(s, key, { span, now = Date.now(), group = '', kind = 'avg' }) {
  const from = span ? now - span * DAY : -Infinity;
  const raw = s.pts.filter((p) => p.t >= from && p.t <= now + 6e4).map((p) => ({ x: p.t, y: typeof p.v[key] === 'number' ? p.v[key] : null }));
  if (!group) return raw;
  const by = new Map();
  for (const p of raw) {
    if (p.y == null) continue;
    const d = new Date(p.x);
    if (group === 'hour') d.setMinutes(0, 0, 0); else d.setHours(0, 0, 0, 0);
    if (group === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    by.set(d.getTime(), [...(by.get(d.getTime()) || []), p.y]);
  }
  return [...by].map(([x, list]) => ({ x, y: stat(kind, list) }));
}
export const GROUP_MS = { hour: 3600e3, day: DAY, week: 7 * DAY };
// a usual day: the mean of every hour, { x: 0 … 23, y }
export function dayPoints(s, key, opts) {
  const by = Array.from({ length: 24 }, () => []);
  for (const p of points(s, key, { ...opts, group: '' })) if (p.y != null) by[new Date(p.x).getHours()].push(p.y);
  return by.map((list, x) => ({ x, y: stat('avg', list) })).filter((p) => p.y != null);
}
// what each line stands at now; one that was not measured for a while does not count any more
export function nowOf(series, key, period) {
  const last = series.map((s) => ({ s, p: s.pts[s.pts.length - 1] })).filter((x) => x.p);
  const newest = Math.max(...last.map((x) => x.p.t));
  return last.filter((x) => typeof x.p.v[key] === 'number' && (!period || newest - x.p.t <= 2.2 * period)).map((x) => ({ s: x.s, t: x.p.t, y: x.p.v[key] }));
}
