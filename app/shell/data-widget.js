// The data widget (0.60.0): a query of "Daten sammeln" on Heute or in a project, as a line over time, a big number with
// its trend, bars to compare, a usual day (the mean of every hour) or a table, and the window in which you set it up,
// with a preview that follows every tap. The numbers come from services/data-view.js in one shape for all queries.
//   dataBlockBody(cfg, api)   the widget; api.edit() opens its window (when the board offers it)
//   editData(cfg)             → a new config, or null when you cancel
// For Python readers: every view is a function (box, cfg, data) that fills an element; VIEW is the dispatch dict.
import { h, modal, toast } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { savePref } from '../services/prefs.js';
import { follow } from '../services/follow.js';
import { cleanConfig, newBlockId } from '../services/widget-store.js';
import { addStartBlock } from '../services/start-store.js';
import { collectRunning, listQueries, onQueries, runQuery } from '../services/collect.js';
import { GROUP_MS, MAX_LINES, SPANS, VIEWS, colsFor, dataOf, dayPoints, nowOf, points, seriesFor, startConfig, stat } from '../services/data-view.js';
import { ago, when } from './collect-view.js';
import { exportData } from './collect-export.js';
import { slide } from './chart-touch.js';

const NS = 'http://www.w3.org/2000/svg';
const DAY = 864e5;
const loc = () => (getLang() === 'de' ? 'de-DE' : 'en-GB');
const num = (v, dec) => v.toLocaleString(loc(), { minimumFractionDigits: dec, maximumFractionDigits: dec });
const withUnit = (v, c) => `${num(v, c.dec)}${c.unit ? ` ${c.unit}` : ''}`;
const el = (n, a = {}, text = '') => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text) e.textContent = text; return e; };
const VIEW_ICON = { line: 'M3 17l5-6 4 3 8-9', num: 'M5 8l3-2v12M13 9c0-4 6-4 6 0 0 3-6 5-6 9h6', bars: 'M4 6h15M4 12h10M4 18h6', day: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', table: 'M4 5h16v14H4zM4 10h16M10 5v14' };
const viewIcon = (v) => { const s = el('svg', { viewBox: '0 0 24 24', class: 'dw-vi', 'aria-hidden': 'true' }); s.append(el('path', { d: VIEW_ICON[v] })); return s; };
const colour = (cfg, s, many) => `var(--d${many ? s.c : cfg.color >= 0 ? cfg.color : 'x'})`;
const httpLink = (page, text) => (/^https?:\/\//i.test(page || '') ? h('a', { href: page, target: '_blank', rel: 'noopener noreferrer', text }) : h('span', { text }));

// ------------------------------------------------------------------ one chart
// a soft line that never swings beyond its points (monotone cubic, Fritsch and Carlson; scipy: PchipInterpolator)
function smooth(p) {
  if (p.length < 3) return p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('');
  const d = p.slice(1).map((q, i) => (q.y - p[i].y) / (q.x - p[i].x || 1));
  const m = p.map((_, i) => (i === 0 ? d[0] : i === p.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  let out = `M${p[0].x.toFixed(1)},${p[0].y.toFixed(1)}`;
  for (let i = 1; i < p.length; i++) { const w = (p[i].x - p[i - 1].x) / 3; out += `C${(p[i - 1].x + w).toFixed(1)},${(p[i - 1].y + m[i - 1] * w).toFixed(1)} ${(p[i].x - w).toFixed(1)},${(p[i].y - m[i] * w).toFixed(1)} ${p[i].x.toFixed(1)},${p[i].y.toFixed(1)}`; }
  return out;
}
function nice(lo, hi, n) {
  const raw = (hi - lo) / n || Math.abs(hi) / 10 || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((m) => m >= raw * 0.999);
  return { step, lo: Math.floor(lo / step + 1e-9) * step, hi: Math.ceil(hi / step - 1e-9) * step, dec: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}
let ids = 0;
// lines: [{ name, colour, pts: [{ x, y }] }]; o: { col, from, to, ticks(width) → [{ x, text }], label(x), gap, curve, fill, marks, zero, goal, bare }
function chart(lines, o) {
  const svg = el('svg', { class: `dw-chart${o.bare ? ' bare' : ''}`, role: 'img' });
  const tip = h('div', { class: 'dw-tip small', hidden: true });
  const box = h('div', { class: 'dw-chart-box' }, svg, tip);
  const all = lines.flatMap((l) => l.pts.filter((p) => p.y != null).map((p) => ({ ...p, l })));
  const low = all.reduce((a, b) => (b.y < a.y ? b : a)); const high = all.reduce((a, b) => (b.y > a.y ? b : a));
  svg.setAttribute('aria-label', t('dw.chart.label', { what: o.col.label, low: withUnit(low.y, o.col), high: withUnit(high.y, o.col) }));
  const id = `dw${++ids}`;
  let hover = null; let geo = null;
  const draw = () => {
    const W = svg.clientWidth; const H = svg.clientHeight;
    if (!W || !H) return;
    const T = o.bare ? 6 : 18; let B = o.bare ? 6 : 24; const R = 8;
    let lo = low.y; let hi = high.y;
    if (o.goal != null && !o.bare) { lo = Math.min(lo, o.goal); hi = Math.max(hi, o.goal); }
    if (o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    const n = o.bare ? { lo, hi: hi > lo ? hi : lo + 1, step: 0, dec: 0 } : nice(lo, hi, H < 150 ? 2 : 3);
    if (n.hi <= n.lo) n.hi = n.lo + n.step;
    // room below the lowest point for its number
    if (o.marks && !o.bare && ((low.y - n.lo) / (n.hi - n.lo)) * (H - T - B) < 20) B += 18;
    const yText = (v) => num(Math.abs(v) < n.step / 1e6 ? 0 : v, n.dec);
    const L = o.bare ? 4 : Math.max(yText(n.lo).length, yText(n.hi).length) * 7 + 12;
    const X = (x) => L + ((x - o.from) / (o.to - o.from || 1)) * (W - L - R); const Y = (y) => T + ((n.hi - y) / (n.hi - n.lo)) * (H - T - B);
    svg.replaceChildren();
    if (!o.bare) {
      for (let v = n.lo; v <= n.hi + n.step / 9; v += n.step) svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, yText(v)));
      let last = -99;
      for (const k of o.ticks()) { const x = X(k.x); if (x - last < 52 || x < L + 14 || x > W - 20) continue; last = x; svg.append(el('text', { x, y: H - 5, 'text-anchor': 'middle' }, k.text)); }
    }
    for (const l of lines) {
      const parts = []; let part = null;
      for (const p of l.pts) { if (p.y == null) { part = null; continue; } if (!part || (o.gap && p.x - part[part.length - 1].at > o.gap)) { part = []; parts.push(part); } part.push({ x: X(p.x), y: Y(p.y), at: p.x }); }
      const g = el('g', { style: `--c: ${l.colour}` });
      for (const p of parts) {
        const end = p[p.length - 1].x;
        const d = p.length < 2 ? '' : o.curve === 'step' ? p.map((q, i) => (i ? `H${q.x.toFixed(1)}V${q.y.toFixed(1)}` : `M${q.x.toFixed(1)},${q.y.toFixed(1)}`)).join('') : o.curve === 'line' ? p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('') : smooth(p);
        if (!d) { g.append(el('circle', { cx: p[0].x, cy: p[0].y, r: 4, class: 'dot' })); continue; }
        if (o.fill && lines.length === 1) {
          if (!svg.querySelector('defs')) { const defs = el('defs'); const gr = el('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1, style: `--c: ${l.colour}` }); gr.append(el('stop', { offset: 0, class: 'a' }), el('stop', { offset: 1, class: 'b' })); defs.append(gr); svg.append(defs); }
          g.append(el('path', { d: `${d}V${H - B}H${p[0].x.toFixed(1)}Z`, fill: `url(#${id})` }));
        }
        g.append(el('path', { d, class: 'line' }));
        if (p === parts[parts.length - 1] && hover == null) g.append(el('circle', { cx: end, cy: p[p.length - 1].y, r: 4, class: 'dot' }));
      }
      svg.append(g);
    }
    if (o.goal != null && !o.bare) svg.append(el('line', { x1: L, x2: W - R, y1: Y(o.goal), y2: Y(o.goal), class: 'goal' }), el('text', { x: W - R, y: Y(o.goal) - 5, 'text-anchor': 'end', class: 'strong' }, t('dw.goal.at', { v: withUnit(o.goal, o.col) })));
    if (o.marks && !o.bare && hover == null && high.y > low.y) {
      for (const [p, dy] of [[high, -8], [low, 16]]) {
        const x = X(p.x); const y = Y(p.y);
        const words = withUnit(p.y, o.col); const half = words.length * 3.6;
        svg.append(el('circle', { cx: x, cy: y, r: 3.5, class: 'dot', style: `--c: ${p.l.colour}` }), el('text', { x: Math.min(W - R - half, Math.max(L + half, x)), y: Math.min(H - 27, Math.max(12, y + dy)), 'text-anchor': 'middle', class: 'strong halo' }, words));
      }
    }
    geo = { L, R, W };
    tip.hidden = hover == null;
    if (hover != null) {
      const at = all.reduce((a, b) => (Math.abs(b.x - hover) < Math.abs(a.x - hover) ? b : a)).x;
      const x = X(at);
      svg.append(el('line', { x1: x, x2: x, y1: T, y2: H - B, class: 'cross' }));
      // lines measured a little apart: each with its nearest value
      const near = lines.map((l) => ({ l, p: l.pts.reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a), l.pts[0]) })).filter((q) => q.p && Math.abs(q.p.x - at) <= (o.near || 0));
      for (const { l, p } of near) if (p.y != null) svg.append(el('circle', { cx: X(p.x), cy: Y(p.y), r: 4.5, class: 'dot', style: `--c: ${l.colour}` }));
      tip.replaceChildren(h('b', { text: o.label(at) }), ...near.map(({ l, p }) => h('span', { style: { '--c': l.colour } }, lines.length > 1 ? h('i', { text: l.name }) : null, h('strong', { text: p.y == null ? '–' : withUnit(p.y, o.col) }))));
      const w = tip.offsetWidth;
      tip.style.left = `${Math.min(W - w, Math.max(0, x > W / 2 ? x - w - 12 : x + 12))}px`;
    }
  };
  const at = (x) => { if (!geo) return; hover = o.from + ((x - geo.L) / (geo.W - geo.L - geo.R)) * (o.to - o.from); draw(); };
  if (!o.bare) { box.classList.add('chart-read'); slide(svg, { at, off: () => { hover = null; draw(); } }); }
  new ResizeObserver(draw).observe(svg);
  return box;
}

// ------------------------------------------------------------------ the views
const timeTicks = (from, to) => () => {
  const out = []; const days = (to - from) / DAY;
  const d = new Date(from); d.setMinutes(0, 0, 0);
  if (days <= 1.6) { for (d.setHours(d.getHours() + 1); d < to; d.setHours(d.getHours() + 1)) if (days < 0.4 || d.getHours() % 6 === 0) out.push({ x: d.getTime(), text: d.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) }); return out; }
  d.setHours(0);
  for (d.setDate(d.getDate() + 1); d < to; d.setDate(d.getDate() + 1)) if (days < 120 || d.getDate() === 1) out.push({ x: d.getTime(), text: d.toLocaleDateString(loc(), days < 120 ? { day: 'numeric', month: 'numeric' } : { month: 'short', ...(days > 700 ? { year: '2-digit' } : {}) }) });
  return out;
};
const words = (key) => h('p', { class: 'muted dw-none', text: t(key) });
const legend = (cfg, S, c, now) => h('div', { class: 'dw-legend small' }, ...S.map((s) => { const n = now.find((x) => x.s.id === s.id); return h('span', { style: { '--c': `var(--d${s.c})` } }, h('i', { text: s.name }), h('strong', { text: n ? withUnit(n.y, c) : '–' })); }));
const big = (v, c, small = false) => h('div', { class: `dw-num${small ? ' small-num' : ''}` }, h('span', { text: num(v, c.dec) }), c.unit ? h('small', { text: c.unit }) : null);
function change(S, key, c, cfg, period, pick) {
  // the same number, worked out at the beginning of the period: how it moved since
  const now = nowOf(S, key, period);
  const first = now.map(({ s }) => points(s, key, { span: cfg.span }).find((p) => p.y != null)).filter(Boolean);
  if (!first.length || first.length < now.length) return null;
  const at = Math.min(...first.map((p) => p.x));
  if (at >= Math.max(...now.map((x) => x.t))) return null;
  const d = stat(pick, now.map((x) => x.y)) - stat(pick, first.map((p) => p.y));
  const same = Math.abs(d) < 0.5 * 10 ** -c.dec;
  return h('p', { class: 'dw-change muted small' }, same ? t('dw.same', { when: when(new Date(at).toISOString()) }) : t(d < 0 ? 'dw.down' : 'dw.up', { d: withUnit(Math.abs(d), c), when: when(new Date(at).toISOString()) }));
}
function lineOf(cfg, d, S, c, bare = false) {
  const to = Date.now();
  const lines = S.map((s) => ({ name: s.name, colour: colour(cfg, s, S.length > 1), pts: points(s, c.key, { span: cfg.span, group: cfg.group, kind: cfg.stat }) })).filter((l) => l.pts.some((p) => p.y != null));
  if (!lines.length) return null;
  const xs = lines.flatMap((l) => l.pts.map((p) => p.x));
  const first = Math.min(...xs);
  const end = cfg.span ? to : Math.max(...xs);
  const from = cfg.span ? Math.max(to - cfg.span * DAY, first) : first;   // just begun: no empty weeks before the first value
  const step = Math.max(d.period, GROUP_MS[cfg.group] || 0);
  return chart(lines, { col: c, from: Math.min(from, end - 36e5), to: end, bare, gap: step ? 2.2 * step : 0, near: step ? step / 2 : 60e3, curve: cfg.curve, fill: cfg.fill, marks: cfg.marks, zero: cfg.zero, goal: cfg.goal, ticks: timeTicks(from, end),
    label: (x) => (cfg.group === 'day' || cfg.group === 'week' ? new Date(x).toLocaleDateString(loc(), { weekday: 'short', day: 'numeric', month: 'short' }) : when(new Date(x).toISOString())) });
}
const VIEW = {
  line(box, cfg, d) {
    const S = seriesFor(cfg, d); const C = colsFor(cfg, d);
    if (!d.time) { box.append(words('dw.needHistory')); return; }
    for (const c of C) {
      const now = nowOf(S, c.key, d.period);
      const plot = lineOf(cfg, d, S, c);
      box.append(h('div', { class: 'dw-part' }, C.length > 1 ? h('h4', { text: c.label }) : null,
        S.length > 1 ? legend(cfg, S, c, now) : now.length ? h('div', { class: 'dw-top' }, big(now[0].y, c, true), change(S, c.key, c, cfg, d.period, 'avg')) : null,
        plot || words('dw.span.none')));
    }
  },
  num(box, cfg, d) {
    const S = seriesFor(cfg, d);
    const wrap = h('div', { class: 'dw-nums' });
    for (const c of colsFor(cfg, d)) {
      const now = d.time ? nowOf(S, c.key, d.period).map((x) => ({ y: x.y, name: x.s.name })) : d.rows.filter((r) => typeof r.v[c.key] === 'number').map((r) => ({ y: r.v[c.key], name: r.name }));
      const part = h('div', { class: 'dw-part' }, colsFor(cfg, d).length > 1 ? h('h4', { text: c.label }) : null);
      wrap.append(part);
      if (!now.length) { part.append(words('dw.span.none')); continue; }
      const v = stat(cfg.pick, now.map((x) => x.y));
      const who = now.find((x) => x.y === v);
      part.append(big(v, c), ...(now.length > 1 ? [h('p', { class: 'dw-who small', text: cfg.pick === 'avg' || !who ? t('dw.mean', { n: now.length }) : t(`dw.who.${cfg.pick}`, { name: who.name, n: now.length }) })] : []));
      if (cfg.goal != null) part.append(h('p', { class: 'dw-goal small', text: t(v <= cfg.goal ? 'dw.goal.below' : 'dw.goal.above', { v: withUnit(cfg.goal, c) }) }));
      if (!d.time) continue;
      const ch = change(S, c.key, c, cfg, d.period, cfg.pick);
      if (ch) part.append(ch);
      const all = S.flatMap((s) => points(s, c.key, { span: cfg.span })).map((p) => p.y).filter((y) => y != null);
      const plot = lineOf({ ...cfg, group: '' }, d, S, c, true);
      if (plot && all.length > 1) part.append(plot);
      const lo = Math.min(...all); const hi = Math.max(...all);
      if (hi > lo && v >= lo && v <= hi) part.append(h('div', { class: 'dw-range small', 'aria-label': t('dw.range', { low: withUnit(lo, c), high: withUnit(hi, c) }) }, h('span', { text: num(lo, c.dec) }), h('i', { style: { '--at': `${((v - lo) / (hi - lo)) * 100}%`, '--c': S.length > 1 ? 'var(--dx)' : colour(cfg, S[0], false) } }), h('span', { text: num(hi, c.dec) })));
    }
    box.append(wrap);
  },
  bars(box, cfg, d) {
    const S = seriesFor(cfg, d); const C = colsFor(cfg, d);
    for (const c of C) {
      let list = d.time ? nowOf(S, c.key, d.period).map((x) => ({ name: x.s.name, page: x.s.id, y: x.y })) : d.rows.filter((r) => typeof r.v[c.key] === 'number').map((r) => ({ name: r.name, page: r.page, y: r.v[c.key] }));
      if (!list.length) { box.append(words('collect.block.empty')); continue; }
      if (cfg.order !== 'given') list = [...list].sort((a, b) => (cfg.order === 'down' ? b.y - a.y : a.y - b.y));
      const best = stat(cfg.order === 'down' ? 'max' : 'min', list.map((x) => x.y));
      list = list.slice(0, cfg.rows);
      const top = Math.max(...list.map((x) => x.y)); const bar = top > 0 && list.every((x) => x.y >= 0);
      // no price at the moment: the station stays in the list
      const rest = d.time ? S.filter((s) => !list.some((x) => x.page === s.id)).slice(0, cfg.rows - Math.min(list.length, cfg.rows)) : [];
      box.append(h('div', { class: 'dw-part' }, C.length > 1 ? h('h4', { text: c.label }) : null, h('ol', { class: 'dw-bars', style: { '--c': cfg.color >= 0 ? `var(--d${cfg.color})` : 'var(--dx)' } }, ...list.map((x) => h('li', { class: x.y === best ? 'best' : '' },
        httpLink(x.page, x.name), h('span', { class: 'dw-diff muted small', text: x.y === best ? '' : `${x.y > best ? '+' : '−'}${num(Math.abs(x.y - best), c.dec)}` }), h('strong', { text: withUnit(x.y, c) }),
        bar ? h('i', { style: { width: `${Math.max(1, (x.y / top) * 100)}%` } }) : null)),
        ...rest.map((s) => h('li', { class: 'none muted' }, h('span', { text: s.name }), h('span'), h('span', { text: s.pts.length && !Object.keys(s.pts[s.pts.length - 1].v).length ? t('fuel.closed') : '–' }))))));
    }
  },
  // when is it usually cheapest, when warmest: the mean of every hour
  day(box, cfg, d) {
    const S = seriesFor(cfg, d); const C = colsFor(cfg, d);
    if (!d.time) { box.append(words('dw.needHistory')); return; }
    const hour = (x) => t('dw.hour', { h: x });
    for (const c of C) {
      const lines = S.map((s) => ({ name: s.name, colour: colour(cfg, s, S.length > 1), pts: dayPoints(s, c.key, { span: cfg.span }) })).filter((l) => l.pts.length);
      const all = lines.flatMap((l) => l.pts);
      if (new Set(all.map((p) => p.x)).size < 3) { box.append(words('dw.day.few')); continue; }
      const low = all.reduce((a, b) => (b.y < a.y ? b : a)); const high = all.reduce((a, b) => (b.y > a.y ? b : a));
      box.append(h('div', { class: 'dw-part' }, C.length > 1 ? h('h4', { text: c.label }) : null,
        h('p', { class: 'dw-say', text: t('dw.day.say', { low: hour(low.x), lowv: withUnit(low.y, c), high: hour(high.x), highv: withUnit(high.y, c) }) }),
        S.length > 1 ? h('div', { class: 'dw-legend small' }, ...S.map((s) => h('span', { style: { '--c': `var(--d${s.c})` } }, h('i', { text: s.name })))) : null,
        chart(lines, { col: c, from: 0, to: 23, gap: 3, near: 0.5, curve: cfg.curve === 'step' ? 'smooth' : cfg.curve, fill: cfg.fill, marks: cfg.marks, zero: cfg.zero, goal: cfg.goal, ticks: () => [0, 6, 12, 18].map((x) => ({ x, text: hour(x) })), label: hour })));
    }
  },
  table(box, cfg, d) {
    const S = seriesFor(cfg, d); const C = colsFor(cfg, d);
    const from = cfg.span ? Date.now() - cfg.span * DAY : 0;
    const named = cfg.own && (d.time ? S.length > 1 : !d.cols.some((c) => !c.num && C.some((x) => x.key === c.key)));
    const rows = (d.time ? S.flatMap((s) => s.pts.filter((p) => !cfg.own || p.t >= from).map((p) => ({ t: p.t, name: s.name, page: s.id, v: p.v, ok: p.ok }))).sort((a, b) => b.t - a.t) : d.rows).slice(0, cfg.rows);
    if (!rows.length) { box.append(words(d.time && d.series.length ? 'dw.span.none' : 'collect.block.empty')); return; }
    const cell = (v, c) => (v == null ? '–' : typeof v === 'number' ? (c.num ? withUnit(v, c) : num(v, c.dec)) : String(v));
    box.append(h('div', { class: 'dw-table-wrap' }, h('table', { class: 'cl-block-table small' }, h('tr', {}, d.time ? h('th', { text: t('collect.when') }) : null, named ? h('th', { text: t('dw.source') }) : null, ...C.map((c) => h('th', { class: c.num ? 'n' : '', text: c.label }))),
      ...rows.map((r) => h('tr', { class: r.ok === false ? 'unchecked' : '' }, d.time ? h('td', { text: when(new Date(r.t).toISOString()) }) : null, named ? h('td', {}, httpLink(r.page, r.name)) : null, ...C.map((c) => h('td', { class: c.num ? 'n' : '', text: cell(r.v[c.key], c) })))))));
  },
};
function fill(box, cfg, d) {
  box.replaceChildren();
  if (d.time ? !d.series.some((s) => s.pts.length) : !d.rows.length) { box.append(words('collect.block.empty')); return; }
  if (cfg.as !== 'table' && !d.cols.some((c) => c.num)) { box.append(words('dw.noNumber')); return; }
  if (d.time && !seriesFor(cfg, d).length) { box.append(words('dw.noSource')); return; }
  VIEW[cfg.as](box, cfg, d);
}
const usesSpan = (cfg, d) => d.time && cfg.as !== 'bars';
const spanBar = (span, set) => h('div', { class: 'dw-spans', role: 'group', 'aria-label': t('dw.span') }, ...SPANS.map((x) => h('button', { type: 'button', class: span === x ? 'on' : '', 'aria-pressed': String(span === x), 'aria-label': t(`dw.span.${x}.long`), dataset: { key: `span${x}` }, text: t(`dw.span.${x}`), onclick: () => set(x) })));

// ------------------------------------------------------------------ the widget
export function dataBlockBody(raw, api = {}) {
  const cfg = cleanConfig(raw);
  const box = h('div', { class: 'dw' });
  let span = cfg.span;   // a quick look at another period stays in the widget; what it starts with is set in its window
  let shown = ''; let busy = false;
  async function draw(force = false) {
    const q = (await listQueries()).find((x) => x.id === cfg.query);
    const key = q ? JSON.stringify([q.title, q.vars, q.fixed, q.fuel, q.hidden, q.every, q.result?.fetched, q.result?.rows]) : '-';
    if (!force && key === shown) return;
    shown = key;
    if (!q) { box.replaceChildren(h('p', { class: 'muted small', text: t('collect.block.gone') }), foot(null)); return; }
    // without a name of its own the widget is called like its query (the head may be older than the list of queries)
    const head = !cfg.title && box.closest('.widget')?.querySelector('.widget-head h3');
    if (head && q.title) head.textContent = q.title;
    let d;
    try { d = await dataOf(q); } catch (e) { console.warn(e); box.replaceChildren(words('dw.failed'), foot(q)); return; }
    const main = h('div', { class: 'dw-main' });
    fill(main, { ...cfg, span }, d);
    box.replaceChildren(main, ...(usesSpan(cfg, d) && ['line', 'day'].includes(cfg.as) ? [spanBar(span, (x) => { span = x; draw(true); })] : []), foot(q));
  }
  const btn = (name, label, run) => h('button', { type: 'button', class: 'icon-btn small', title: t(label), 'aria-label': t(label), html: icon(name), onclick: run });
  function foot(q) {
    const openIt = () => { savePref('research.task', 'collect'); savePref('collect.open', q.id); (api.go || ((x) => { location.hash = x; }))('#/m/scraper'); };
    const again = q && btn('refresh', 'collect.go', async () => {
      if (busy) return;
      if (collectRunning()) { toast(t('collect.busy'), 'info'); return; }
      busy = true; again.disabled = true; again.classList.add('spin');
      try { await runQuery(q); } catch (e) { const code = `fuel.err.${e?.code}`; toast(q.fuel && t(code, { n: e?.secs || 0 }) !== code ? t(code, { n: e?.secs || 0 }) : t('collect.failed'), 'error', 5000); }
      busy = false; if (again.isConnected) { again.disabled = false; again.classList.remove('spin'); }
      draw();
    });
    return h('div', { class: 'cl-block-foot dw-foot small' }, h('span', { class: 'muted', text: q?.result ? ago(q.result.fetched) : '' }), ...(q ? [again, btn('download', 'collect.export', () => exportData(q)), btn('external', 'collect.block.open', openIt)] : []), api.edit ? btn('settings', 'dw.set', api.edit) : null);
  }
  draw();
  follow(onQueries, box, () => { if (!busy) draw(); });
  return box;
}

// ------------------------------------------------------------------ its window
export async function editData(cfg0, { fresh = !cfg0.query } = {}) {
  const queries = await listQueries({ fresh: true });
  if (!queries.length) {
    const go = await modal({ title: t('dw.new'), body: h('p', { text: t('dw.noQuery') }), actions: [{ label: t('action.cancel'), value: null }, { label: t('dw.toCollect'), value: 'go', kind: 'primary' }] });
    if (go) { savePref('research.task', 'collect'); location.hash = '#/m/scraper'; }
    return null;
  }
  let q = queries.find((x) => x.id === cfg0.query);
  if (!q) q = queries.find((x) => x.result) || queries[0];
  let d = await dataOf(q);
  // a widget from before 0.60.0 opens as the table it was
  let cfg = cleanConfig(!fresh && q.id === cfg0.query ? { ...cfg0, ...(cfg0.own ? {} : { span: 0 }), own: true } : { ...startConfig(q, d), title: cfg0.title || '', own: true });
  let more = false;
  const head = h('h3', {});
  const main = h('div', { class: 'dw-main' });
  const form = h('div', { class: 'dw-form' });
  const preview = () => { head.textContent = cfg.title || q.title; fill(main, cfg, d); };
  const set = (x) => { cfg = cleanConfig({ ...cfg, ...x }); drawForm(); preview(); };
  const field = (label, ...kids) => h('div', { class: 'dw-field', role: 'group', 'aria-label': label }, h('span', { class: 'field-label', text: label }), ...kids);
  const pickOne = (label, key, items) => field(label, h('div', { class: 'dw-chips' }, ...items.map(([v, text]) => h('button', { type: 'button', class: `chip${cfg[key] === v ? ' ok' : ''}`, 'aria-pressed': String(cfg[key] === v), dataset: { key: `${key}${v}` }, text, onclick: () => set({ [key]: v }) }))));
  const many = (label, items, on, flip, hint) => field(label, h('div', { class: 'dw-chips' }, ...items.map(([v, text, c]) => h('button', { type: 'button', class: `chip${on(v) ? ' ok' : ''}`, 'aria-pressed': String(on(v)), dataset: { key: `m${v}` }, style: c == null ? null : { '--c': c }, onclick: () => flip(v) }, c == null ? null : h('i', { class: 'dw-dot' }), h('span', { text })))), hint ? h('span', { class: 'muted small', text: hint }) : null);
  const tick = (label, key) => h('label', { class: 'dw-tick' }, h('input', { type: 'checkbox', checked: cfg[key] ? true : null, dataset: { key }, onchange: (e) => set({ [key]: e.target.checked }) }), h('span', { text: label }));
  const input = (label, value, on, attrs = {}) => h('label', { class: 'dw-field' }, h('span', { class: 'field-label', text: label }), h('input', { class: 'field', type: 'text', value, ...attrs, oninput: (e) => { on(e.target.value); preview(); } }));
  function drawForm() {
    const was = form.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    const query = h('select', { class: 'field dw-query', 'aria-label': t('dw.query') }, ...queries.map((x) => h('option', { value: x.id, selected: x.id === q.id ? true : null, text: x.title || x.id })));
    query.addEventListener('change', async () => {
      const next = queries.find((x) => x.id === query.value);
      const data = await dataOf(next);
      if (query.value !== next.id) return;   // another one chosen meanwhile
      q = next; d = data;
      cfg = cleanConfig({ ...startConfig(q, d), title: cfg.title, own: true, color: cfg.color }); drawForm(); preview();
    });
    const usable = d.cols.filter((c) => c.num || cfg.as === 'table');
    const chosen = colsFor(cfg, d).map((c) => c.key);
    const S = seriesFor(cfg, d);
    const lines = ['line', 'day'].includes(cfg.as);
    const one = S.length < 2 || !d.time;
    const views = h('div', { class: 'dw-views' }, ...VIEWS.map((v) => {
      const off = ['line', 'day'].includes(v) && !d.time;
      return h('button', { type: 'button', class: cfg.as === v ? 'on' : '', 'aria-pressed': String(cfg.as === v), disabled: off ? true : null, title: off ? t('dw.needHistory') : null, dataset: { key: `v${v}` }, onclick: () => set({ as: v, ...(cfg.as === 'table' || v === 'table' ? { col: [] } : {}) }) }, viewIcon(v), h('span', { text: t(`dw.as.${v}`) }));
    }));
    const flipCol = (k) => { const next = chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]; if (next.length) set({ col: d.cols.map((c) => c.key).filter((x) => next.includes(x)) }); };
    const flipOff = (id) => { const shown = S.map((s) => s.id); if (shown.includes(id)) { if (shown.length > 1) set({ off: d.series.map((s) => s.id).filter((x) => x === id || !shown.includes(x)) }); } else if (shown.length < MAX_LINES) set({ off: d.series.map((s) => s.id).filter((x) => x !== id && !shown.includes(x)) }); else toast(t('dw.max', { n: MAX_LINES }), 'info'); };
    const units = colsFor(cfg, d).filter((c) => c.num && !q.fuel);
    const look = [
      lines ? pickOne(t('dw.curve'), 'curve', ['smooth', 'line', ...(cfg.as === 'line' ? ['step'] : [])].map((x) => [x, t(`dw.curve.${x}`)])) : null,
      one && cfg.as !== 'table' ? field(t('dw.color'), h('div', { class: 'dw-colors' }, ...[-1, 0, 1, 2, 3, 4, 5].map((c) => h('button', { type: 'button', class: cfg.color === c ? 'on' : '', 'aria-pressed': String(cfg.color === c), 'aria-label': t(`dw.color.${c}`), title: t(`dw.color.${c}`), dataset: { key: `c${c}` }, style: { '--c': `var(--d${c < 0 ? 'x' : c})` }, onclick: () => set({ color: c }) })))) : null,
      cfg.as === 'line' ? pickOne(t('dw.group'), 'group', [['', t('dw.group.all')], ['hour', t('dw.group.hour')], ['day', t('dw.group.day')], ['week', t('dw.group.week')]]) : null,
      cfg.as === 'line' && cfg.group ? pickOne(t('dw.stat'), 'stat', ['avg', 'min', 'max'].map((x) => [x, t(`dw.stat.${x}`)])) : null,
      lines || cfg.as === 'num' ? input(t('dw.goal'), cfg.goal == null ? '' : String(cfg.goal).replace('.', getLang() === 'de' ? ',' : '.'), (v) => { const n = v.trim() ? Number(v.trim().replace(',', '.')) : null; cfg = cleanConfig({ ...cfg, goal: Number.isFinite(n) ? n : null }); }, { inputmode: 'text', placeholder: t('dw.goal.hint'), dataset: { key: 'goal' } }) : null,
      ...units.map((c) => input(t('dw.unit', { name: c.label }), c.unit, (v) => { cfg = cleanConfig({ ...cfg, unit: { ...cfg.unit, [c.key]: v } }); }, { maxlength: '12', dataset: { key: `u${c.key}` } })),
      lines ? h('div', { class: 'dw-ticks' }, one ? tick(t('dw.fill'), 'fill') : null, tick(t('dw.marks'), 'marks'), tick(t('dw.zero'), 'zero')) : null,
    ].filter(Boolean);
    const details = look.length ? h('details', { class: 'dw-more', open: more ? true : null }, h('summary', { text: t('dw.look') }), h('div', { class: 'dw-form' }, ...look)) : null;
    details?.addEventListener('toggle', () => { more = details.open; });
    form.replaceChildren(...[
      h('label', { class: 'dw-field' }, h('span', { class: 'field-label', text: t('dw.query') }), query),
      field(t('dw.as'), views),
      usable.length > 1 ? many(t('dw.cols'), usable.map((c) => [c.key, c.label]), (k) => chosen.includes(k), flipCol) : null,
      d.series.length > 1 ? many(t('dw.sources'), d.series.map((s) => { const on = S.find((x) => x.id === s.id); return [s.id, s.name, on && cfg.as !== 'table' && cfg.as !== 'bars' ? `var(--d${on.c})` : null]; }), (id) => S.some((s) => s.id === id), flipOff, d.series.length > MAX_LINES ? t('dw.max', { n: MAX_LINES }) : '') : null,
      usesSpan(cfg, d) ? field(t('dw.span'), spanBar(cfg.span, (x) => set({ span: x }))) : null,
      cfg.as === 'num' && (d.time ? S.length : d.rows.length) > 1 ? pickOne(t('dw.pick'), 'pick', ['min', 'max', 'avg'].map((x) => [x, t(`dw.pick.${x}`)])) : null,
      cfg.as === 'bars' ? pickOne(t('dw.order'), 'order', ['up', 'down', 'given'].map((x) => [x, t(`dw.order.${x}`)])) : null,
      ['bars', 'table'].includes(cfg.as) ? pickOne(t('dw.rows'), 'rows', [3, 5, 10, 20].map((n) => [n, String(n)])) : null,
      input(t('block.title'), cfg.title, (v) => { cfg = cleanConfig({ ...cfg, title: v }); }, { maxlength: '80', placeholder: q.title, dataset: { key: 'title' } }), details].filter(Boolean));
    if (was) [...form.querySelectorAll('[data-key]')].find((e) => e.dataset.key === was)?.focus({ preventScroll: true });
  }
  drawForm(); preview();
  const ok = await modal({ title: t(fresh ? 'dw.new' : 'dw.set'), wide: true, body: h('div', { class: 'dw-set' }, h('div', { class: 'dw dw-preview' }, head, main), form),
    actions: [{ label: t('action.cancel'), value: null }, { label: t('action.save'), value: 'save', kind: 'primary' }] });
  return ok === 'save' ? cleanConfig(cfg) : null;
}

// "As a widget on Today" in "Daten sammeln": its window first, then the new widget; a query may have several
export async function queryToStart(q) {
  const cfg = await editData({ kind: 'data', title: '', query: q.id }, { fresh: true });
  if (!cfg) return false;
  await addStartBlock(newBlockId(), cfg);
  return true;
}
