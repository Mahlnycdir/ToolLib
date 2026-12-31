// "Tankpreise" in "Daten sammeln" (0.59.0): the window of a query of fuel prices. A town or where you are, the stations
// around with a tick each, and one chart in which every ticked station has its line. The asking, the rules of
// Tankerkönig and the files are in services/fuel.js; the schedule is the one of every other query (collect.js).
// On the iPhone the price and the chart come first, the choice below; without a station it is the other way round.
// For Python readers: `q` is the query as a dict; keep() writes it to its file, nothing is written before the first tick.
import { slide } from './chart-touch.js';
import { h, toast, confirmDialog, loadPref, savePref } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { EVERY, EVERY_MS, collectRunning, keepPrices, onQueries, removeQuery, runQuery, saveQuery } from '../services/collect.js';
import { MAX_STATIONS, RADII, TYPES, cleanFuel, findPlace, fuelKey, historyOf, isFuelKey, nearby, priceIn, townNear, townStations } from '../services/fuel.js';
import { saveResearchSetting } from '../services/research.js';
import { ago } from './collect-view.js';
import { exportData } from './collect-export.js';
import { queryToStart } from './data-widget.js';

const NS = 'http://www.w3.org/2000/svg';
const DAY = 864e5;
const SPANS = [1, 3, 7];
const loc = () => (getLang() === 'de' ? 'de-DE' : 'en-GB');
const euro = (v) => v.toLocaleString(loc(), { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const nameOf = (s) => [s.brand, s.street].filter(Boolean).join(', ');
const whenOf = (ms) => new Date(ms).toLocaleString(loc(), { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
// "1,949" with the last digit raised, as on the sign at the road
const sign = (v) => { const s = euro(v); return h('span', { class: 'fu-price', 'aria-label': `${s} €` }, h('span', { 'aria-hidden': 'true' }, s.slice(0, -1), h('sup', { text: s.slice(-1) }))); };

export function fuelView(q0, { onOpen = () => {}, onCopy = () => {} } = {}) {
  const q = { ...q0, fuel: cleanFuel(q0.fuel) };
  const f = q.fuel;
  let brand = '';
  let near = null;       // the stations around, once you searched: { time, stations }
  let towns = [];        // several towns of one name
  let series = [];       // the measurements of the last week
  let span = SPANS.includes(loadPref('fuel.span', 3)) ? loadPref('fuel.span', 3) : 3;
  let hover = null;      // the time under the finger
  let busy = false;
  const autoTitle = () => (f.place ? t('fuel.title', { place: f.place }) : t('fuel.title.new'));
  let ownTitle = !!q.title && !(f.place && q.title === autoTitle()) && q.title !== t('fuel.title.new');
  if (!q.title) q.title = autoTitle();

  const say = h('p', { class: 'fu-say small', role: 'status' });
  const tell = (code, vars) => {
    say.textContent = code ? t(code, vars) : '';
    const box = say.getBoundingClientRect();   // scrolled away: then as a message at the edge
    if (code && (box.top < 60 || box.bottom > window.innerHeight - 60)) toast(say.textContent, 'info', 4000);
  };
  const hasKey = () => isFuelKey(fuelKey());
  const fail = (e) => {
    if (!e?.code || !e?.name) console.warn(e);
    if (e?.code === 'none') { tell('fuel.err.none', { why: t(`research.err.${e.why}`, { status: e.status }).trim() }); return; }
    if (e?.code === 'nopage') { tell('fuel.err.nopage'); return; }
    tell(['key', 'badkey', 'wait', 'busy', 'offline', 'network'].includes(e?.code) ? `fuel.err.${e.code}` : 'fuel.err.network', { n: e?.secs || 0 }); if (e?.code === 'key' || e?.code === 'badkey') drawKey(true);
  };

  let saving = Promise.resolve();
  const keep = () => {
    saving = saving.then(async () => {
      if (!q.id && !f.stations.length) return;
      const fresh = !q.id;
      const saved = await saveQuery(q);
      if (fresh) { q.id = saved.id; onOpen(q.id); }
    }).catch((e) => { console.warn(e); toast(t('create.failed'), 'error', 5000); });
    return saving;
  };

  // ---------------------------------------------------------------- head
  const title = h('input', { class: 'cl-title', type: 'text', value: q.title, 'aria-label': t('collect.title.placeholder'), maxlength: '100' });
  title.addEventListener('change', () => { ownTitle = !!title.value.trim(); q.title = title.value.trim() || autoTitle(); title.value = q.title; keep(); });
  const retitle = () => { if (!ownTitle) { q.title = autoTitle(); title.value = q.title; } };

  // ---------------------------------------------------------------- the key, until there is one
  const keyBox = h('div', { class: 'fu-keybox' });
  // 0.59.3: without one it works too, so only a line; the form opens on a tap
  function drawKey(show = false) {
    rad.hidden = !hasKey(); drawSource();
    if (!show) { keyBox.replaceChildren(...(hasKey() ? [] : [h('p', { class: 'muted small fu-nokey' }, t('fuel.nokey'), ' ', h('button', { type: 'button', class: 'link-btn small', text: t('fuel.nokey.enter'), onclick: () => { drawKey(true); keyBox.querySelector('input')?.focus(); } }))])); return; }
    if (keyBox.querySelector('form')) return;
    const input = h('input', { class: 'field fu-key', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': t('fuel.key.title') });
    const form = h('form', { class: 'cl-card' }, h('h3', { class: 'fu-h', text: t('fuel.key.title') }),
      h('p', { class: 'muted small' }, t('fuel.key.hint'), ' ', h('a', { href: 'https://onboarding.tankerkoenig.de/', target: '_blank', rel: 'noopener noreferrer', text: t('fuel.key.get') })),
      h('div', { class: 'fu-row' }, input, h('button', { type: 'submit', class: 'btn', text: t('fuel.key.save') })));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isFuelKey(input.value)) { tell('fuel.key.bad'); return; }
      saveResearchSetting('tankKey', input.value);
      drawKey(false); tell('fuel.key.saved');
    });
    keyBox.replaceChildren(form);
  }

  // ---------------------------------------------------------------- where
  const source = h('a', { target: '_blank', rel: 'noopener noreferrer' });
  const drawSource = () => { source.href = hasKey() ? 'https://creativecommons.tankerkoenig.de/' : 'https://www.benzinpreis-aktuell.de/'; source.textContent = t(hasKey() ? 'fuel.source' : 'fuel.source.pages'); };
  const place = h('input', { class: 'field fu-place', type: 'search', enterkeyhint: 'search', value: f.place, placeholder: t('fuel.place'), 'aria-label': t('fuel.place'), autocomplete: 'off' });
  const find = h('button', { type: 'submit', class: 'btn', text: t('fuel.find') });
  const here = h('button', { type: 'button', class: 'btn' }, h('span', { class: 'icon', html: icon('target') }), h('span', { text: t('fuel.here') }));
  const rad = h('select', { class: 'field fu-rad', 'aria-label': t('fuel.rad') }, ...RADII.map((r) => h('option', { value: String(r), selected: f.rad === r ? true : null, text: `${r} km` })));
  rad.addEventListener('change', () => { f.rad = Number(rad.value); drawList(); keep(); });
  const working = async (fn) => {
    if (busy) return;
    busy = true; find.disabled = here.disabled = true; tell('');
    try { await fn(); } catch (e) { fail(e); } finally { busy = false; find.disabled = here.disabled = false; }
  };
  async function around(lat, lng, name) {
    near = await nearby(lat, lng);
    await show(name || near.stations[0]?.place || '');
  }
  // without a key: the stations of a town, or of the nearest one that has a page
  async function town(name) {
    let km = 0; let found = name;
    try { near = await townStations(name); } catch (e) {
      if (e?.code !== 'nopage') throw e;
      const at = (await findPlace(name))[0];
      const other = at && townNear(at.lat, at.lng);
      if (!other) throw e;
      near = await townStations(other.name); found = other.name; km = other.km;
    }
    await show(found);
    if (found !== name) tell('fuel.nearest', { name, town: found, n: km });
  }
  async function show(name) {
    f.place = name;
    place.value = f.place; towns = []; brand = '';
    retitle(); drawAll(); await keep();
  }
  const where = h('form', { class: 'fu-where' }, place, h('div', { class: 'fu-row' }, find, here, rad));
  where.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = place.value.trim();
    if (!name) { place.focus(); return; }
    working(async () => {
      if (!hasKey()) { await town(name); return; }
      towns = await findPlace(name);
      if (!towns.length) { drawList(); tell('fuel.noplace'); return; }
      if (towns.length === 1) await around(towns[0].lat, towns[0].lng, towns[0].name); else drawList();
    });
  });
  here.addEventListener('click', () => {
    working(async () => {
      let pos;
      try { pos = await new Promise((ok, no) => { if (!navigator.geolocation) no(new Error('none')); else navigator.geolocation.getCurrentPosition(ok, no, { timeout: 15e3, maximumAge: 120e3 }); }); } catch (e) { tell(e?.code === 1 ? 'fuel.err.denied' : 'fuel.err.position'); return; }
      if (hasKey()) { await around(pos.coords.latitude, pos.coords.longitude, ''); return; }
      const at = townNear(pos.coords.latitude, pos.coords.longitude);
      if (at) await town(at.name); else tell('fuel.err.far');
    });
  });

  // ---------------------------------------------------------------- which stations
  const list = h('div', { class: 'fu-list' });
  const latest = (id) => { for (let i = series.length - 1; i >= 0; i--) { const p = priceIn(series[i], id); if (p !== undefined) return { time: series[i].time, prices: p }; } return null; };
  function drawList() {
    const focus = list.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    if (towns.length > 1) {
      list.replaceChildren(h('p', { class: 'muted small', text: t('fuel.which') }), h('div', { class: 'fu-chips' }, ...towns.map((x) => h('button', { type: 'button', class: 'chip small', text: [x.name, x.region].filter(Boolean).join(' · '), onclick: () => working(() => around(x.lat, x.lng, x.name)) }))));
      return;
    }
    if (!near && !f.stations.length) { list.replaceChildren(h('p', { class: 'muted', text: t('fuel.start') })); return; }
    const within = near ? near.stations.filter((s) => s.dist == null || s.dist <= f.rad) : [];
    const mine = f.stations.filter((s) => !within.some((x) => x.id === s.id));   // ticked, but elsewhere: always in sight
    const brands = [...new Set(within.map((s) => s.brand))].sort((a, b) => a.localeCompare(b));
    if (!brands.includes(brand)) brand = '';
    const chip = (b, text) => h('button', { type: 'button', class: `chip small${brand === b ? ' ok' : ''}`, 'aria-pressed': String(brand === b), dataset: { key: `b${b}` }, text, onclick: () => { brand = b; drawList(); } });
    const row = (s) => {
      const on = f.stations.find((x) => x.id === s.id);
      const p = s.prices === undefined ? latest(s.id)?.prices : s.prices;
      return h('button', { type: 'button', class: `fu-st${on ? ' on' : ''}`, 'aria-pressed': String(!!on), dataset: { key: s.id }, style: on ? { '--c': `var(--fu${on.c})` } : null, onclick: () => toggle(s) },
        h('span', { class: 'fu-box', html: on ? icon('check') : '' }),
        h('span', { class: 'fu-st-t' }, h('strong', { text: s.brand }), h('span', { class: 'muted small', text: [s.street, s.place && s.place !== f.place ? s.place : '', s.dist == null ? '' : `${s.dist.toLocaleString(loc())} km`].filter(Boolean).join(' · ') })),
        p?.[f.type] != null ? sign(p[f.type]) : h('span', { class: 'muted small', text: p === null ? t('fuel.closed') : '–' }));
    };
    list.replaceChildren(...[
      brands.length > 1 ? h('div', { class: 'fu-chips' }, chip('', t('fuel.all')), ...brands.map((b) => chip(b, b))) : null,
      ...mine.map(row), ...within.filter((s) => !brand || s.brand === brand).map(row),
      near && !within.length ? h('p', { class: 'muted small', text: t('fuel.none', { n: f.rad }) }) : null].filter(Boolean));
    if (focus) [...list.querySelectorAll('[data-key]')].find((e) => e.dataset.key === focus)?.focus();
  }
  async function toggle(s) {
    tell('');
    const at = f.stations.findIndex((x) => x.id === s.id);
    if (at >= 0) f.stations.splice(at, 1);
    else {
      if (f.stations.length >= MAX_STATIONS) { tell('fuel.max'); return; }
      f.stations = cleanFuel({ stations: [...f.stations, { ...s, c: -1 }] }).stations;
    }
    const first = !q.id;
    const from = near;
    drawAll();
    await keep();
    if (at >= 0 || !q.id || !from) return;
    // the list has the prices already: every ticked station gets its value at once, with the time of the list and
    // without a request. All of them, not only the new one: the schedule counts from the last line.
    const known = f.stations.map((x) => from.stations.find((y) => y.id === x.id)).filter((x) => x && x.prices !== undefined);
    try { await keepPrices(q.id, { time: from.time, prices: new Map(known.map((x) => [x.id, x.prices])) }); } catch (e) { fail(e); }
    await load();
    if (first && Date.now() - from.time > 3 * 60e3) fetchNow(true);   // the list stood open for a while
  }

  // ---------------------------------------------------------------- the price now and the chart
  const now = h('div', { class: 'fu-now' });
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'fu-chart'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', t('fuel.chart'));
  const legend = h('div', { class: 'fu-legend small' });
  const tip = h('p', { class: 'fu-tip small muted' });
  const seg = (label, items, is, set) => h('div', { class: 'segmented small', role: 'group', 'aria-label': label }, ...items.map(([v, text]) => {
    const b = h('button', { type: 'button', class: is(v) ? 'on' : '', 'aria-pressed': String(is(v)), text });
    b.addEventListener('click', () => { for (const x of b.parentElement.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); } set(v); });
    return b;
  }));
  const types = seg(t('fuel.types'), TYPES.map((x) => [x, t(`fuel.type.${x}`)]), (v) => f.type === v, (v) => { f.type = v; drawList(); drawNow(); drawChart(); keep(); });
  const spans = seg(t('fuel.spans'), SPANS.map((x) => [x, t(`fuel.span.${x}`)]), (v) => span === v, (v) => { span = v; savePref('fuel.span', v); hover = null; drawChart(); });

  function drawNow() {
    const cur = f.stations.map((s) => ({ s, l: latest(s.id) })).filter((x) => x.l?.prices?.[f.type] != null);
    const time = Math.max(...cur.map((x) => x.l.time));
    const live = cur.filter((x) => time - x.l.time < 2 * 36e5);   // a station added later must not win with an old price
    if (!live.length) { now.replaceChildren(); return; }
    const v = Math.min(...live.map((x) => x.l.prices[f.type]));
    const same = live.filter((x) => x.l.prices[f.type] === v);
    const old = Date.now() - time > period() + 30 * 60e3;
    now.replaceChildren(h('strong', {}, sign(v), ' €'), h('span', { text: t(`fuel.low${old ? '.old' : ''}${same.length > 1 ? '.same' : ''}`, { name: nameOf(same[0].s), n: same.length, ago: ago(new Date(time).toISOString()) }) }));
  }

  const el = (n, a = {}, text = '') => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text) e.textContent = text; return e; };
  const period = () => EVERY_MS[q.every] || EVERY_MS.hourly;
  let geo = null;        // how the chart lies, for the finger
  function drawChart() {
    const W = svg.clientWidth; const H = svg.clientHeight;
    if (!W) return;
    const to = Date.now(); const from = to - span * DAY;
    const gap = q.every === 'daily' ? 37 * 36e5 : 2.2 * period();   // longer without a measurement: nobody knows, no line
    const lines = f.stations.map((s) => ({ s, pts: series.filter((m) => m.time >= from && priceIn(m, s.id) !== undefined).map((m) => ({ x: m.time, y: priceIn(m, s.id)?.[f.type] ?? null })) }));
    const ys = lines.flatMap((l) => l.pts.map((p) => p.y)).filter((y) => y != null);
    svg.replaceChildren(); legend.replaceChildren(); geo = null;
    if (!ys.length) {
      const words = t(f.stations.length ? 'fuel.chart.none' : 'fuel.chart.pick');
      svg.append(el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, words)); tip.textContent = ''; return;
    }
    const L = 46; const R = 10; const T = 10; const B = 26;
    // whole cents, at least four of them, so equal prices do not look like a storm
    let lo = Math.floor(Math.min(...ys) * 100); let hi = Math.ceil(Math.max(...ys) * 100);
    const step = Math.max(1, Math.ceil((hi - lo) / 4));
    if (hi - lo < 4 * step) hi = lo + 4 * step;
    const X = (x) => L + ((x - from) / (to - from)) * (W - L - R); const Y = (y) => T + ((hi - y * 100) / (hi - lo)) * (H - T - B);
    for (let c = lo; c <= hi; c += step) { const y = Y(c / 100); svg.append(el('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'grid' }), el('text', { x: L - 8, y: y + 4, 'text-anchor': 'end' }, (c / 100).toLocaleString(loc(), { minimumFractionDigits: 2 }))); }
    const d = new Date(from); d.setMinutes(0, 0, 0);
    let used = -99;
    for (d.setHours(d.getHours() + 1); d.getTime() < to; d.setHours(d.getHours() + 1)) {
      if (d.getHours() % (span === 1 ? 6 : 24)) continue;
      const x = X(d.getTime());
      if (x < L + 14 || x > W - 24 || x - used < 46) continue;
      used = x;
      svg.append(el('text', { x, y: H - 6, 'text-anchor': 'middle' }, d.getHours() ? d.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(loc(), { day: 'numeric', month: 'numeric' })));
    }
    for (const l of lines) {
      let path = ''; let was = null; const alone = [];
      l.pts.forEach((p, i) => {
        if (p.y == null) { was = null; return; }
        const joined = was && p.x - was.x <= gap;
        path += joined ? `H${X(p.x).toFixed(1)}V${Y(p.y).toFixed(1)}` : `M${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`;
        const next = l.pts[i + 1];
        // the last one before a gap holds until the next was due, at most two hours
        if (!(next && next.y != null && next.x - p.x <= gap)) {
          const end = X(Math.min(p.x + Math.min(period(), 2 * 36e5), to, next ? next.x : to));
          path += `H${end.toFixed(1)}`;
          if (!joined && end - X(p.x) < 5) alone.push(p);
        }
        was = p;
      });
      const g = el('g', { style: `--c: var(--fu${l.s.c})` });
      g.append(el('path', { d: path, class: 'line' }), ...alone.map((p) => el('circle', { cx: X(p.x), cy: Y(p.y), r: 4 })));
      svg.append(g);
    }
    legend.append(...f.stations.map((s) => h('span', { style: { '--c': `var(--fu${s.c})` }, text: nameOf(s) })));
    geo = { L, R, W, from, to };
    if (hover != null) {
      const times = lines.flatMap((l) => l.pts.map((p) => p.x));
      const at = times.reduce((a, b) => (Math.abs(b - hover) < Math.abs(a - hover) ? b : a));
      svg.append(el('line', { x1: X(at), x2: X(at), y1: T, y2: H - B, class: 'cross' }));
      const parts = [];
      for (const l of lines) { const p = l.pts.find((x) => x.x === at); if (p?.y == null) { if (p) parts.push(`${nameOf(l.s)} ${t('fuel.closed')}`); continue; } svg.append(el('circle', { cx: X(at), cy: Y(p.y), r: 4.5, class: 'dot', style: `--c: var(--fu${l.s.c})` })); parts.push(`${nameOf(l.s)} ${euro(p.y)} €`); }
      tip.textContent = `${whenOf(at)}: ${parts.join(' · ')}`;
    } else {
      let m = null;
      for (const l of lines) for (const p of l.pts) if (p.y != null && (!m || p.y < m.y)) m = { ...p, s: l.s };
      tip.textContent = t('fuel.lowest', { price: `${euro(m.y)} €`, when: whenOf(m.x), name: nameOf(m.s) });
    }
  }
  slide(svg, { at: (x) => { if (!geo) return; hover = geo.from + ((x - geo.L) / (geo.W - geo.L - geo.R)) * (geo.to - geo.from); drawChart(); }, off: () => { hover = null; drawChart(); } });

  // ---------------------------------------------------------------- fetching
  const go = h('button', { type: 'button', class: 'btn primary fu-go' }, h('span', { class: 'icon', html: icon('refresh') }), h('span', { text: t('fuel.fetch') }));
  async function fetchNow(quiet = false) {
    if (collectRunning()) { if (!quiet) toast(t('collect.busy'), 'info'); return; }
    go.disabled = true; tell('');
    try { await saving; const got = await runQuery(q); if (!quiet && got) tell(got.note ? `fuel.note.${got.note}` : got.added ? 'fuel.fetched' : 'fuel.fetched.same'); } catch (e) { fail(e); }
    await load();
  }
  go.addEventListener('click', () => fetchNow());
  const every = h('select', { class: 'field fu-every', 'aria-label': t('collect.every') }, ...EVERY.filter((x) => x !== 'weekly').map((x) => h('option', { value: x, selected: q.every === x ? true : null, text: t(`collect.every.${x}`) })));
  every.addEventListener('change', () => { q.every = every.value; keep(); drawChart(); });
  const copy = h('button', { type: 'button', class: 'btn', text: t('fuel.copy') });
  copy.addEventListener('click', async () => { await saving; onCopy({ title: '', every: q.every, fuel: { rad: f.rad, type: f.type } }); });
  const out = h('button', { type: 'button', class: 'btn cl-export', onclick: async () => { await saving; exportData({ ...q, fuel: f }); } }, h('span', { class: 'icon', html: icon('download') }), h('span', { text: t('collect.export') }));   // 0.60.0
  const widget = h('button', { type: 'button', class: 'btn cl-widget', onclick: async () => { await saving; try { if (await queryToStart(q)) toast(t('collect.widget.done'), 'ok', 5000, { label: t('nav.home'), run: () => { location.hash = '#/home'; } }); } catch (e) { console.warn(e); toast(t('create.failed'), 'error', 5000); } } }, h('span', { class: 'icon', html: icon('blocks') }), h('span', { text: t('collect.widget') }));
  const del = h('button', { type: 'button', class: 'link-btn small', text: t('collect.delete') });
  del.addEventListener('click', async () => {
    if (!(await confirmDialog(t('collect.delete'), t('collect.delete.confirm', { title: q.title }), { okLabel: t('delete.ok'), danger: true }))) return;
    await saving; await removeQuery(q.id); onCopy({ title: '', every: q.every, fuel: { rad: f.rad, type: f.type } });
  });

  async function load() {
    series = q.id ? await historyOf(q.id, Date.now() - 7 * DAY) : [];
    drawAll();
  }
  const result = h('section', { class: 'fu-result' }, now,
    h('div', { class: 'cl-chart-box' }, h('div', { class: 'fu-bar' }, types, spans), svg, legend, tip),
    h('div', { class: 'fu-row' }, go, every, out, widget, copy), h('p', { class: 'muted small fu-note', text: t('fuel.open') }), del);
  // the order is settled when the window opens: ticking the first station must not push the list away
  const root = h('div', { class: `fu${f.stations.length ? ' fu-first' : ''}` }, h('header', { class: 'cl-head' }, h('div', { class: 'cl-kicker small', text: t('research.task.collect') }), title),
    keyBox, say,
    h('div', { class: 'fu-body' }, h('section', { class: 'fu-choice' }, where, list,
      h('p', { class: 'muted small' }, source)), result));
  function drawAll() {
    root.classList.toggle('fu-empty', !f.stations.length);
    result.hidden = !f.stations.length && !q.id;
    go.disabled = !f.stations.length;
    del.hidden = !q.id; out.disabled = widget.disabled = !q.id;
    drawList(); drawNow(); drawChart();
  }
  const ro = new ResizeObserver(() => drawChart());
  ro.observe(svg);
  // the schedule, or a sync, brought a measurement
  const stop = onQueries(() => { if (!root.isConnected) { stop(); ro.disconnect(); return; } if (q.id && !collectRunning()) load(); });
  drawKey();
  load();
  return root;
}
