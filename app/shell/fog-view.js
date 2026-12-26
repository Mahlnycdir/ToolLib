// The network as a map of bubbles in mist, "Nebel" (0.55.0; design A, chosen by ENTE on 10.12.).
//
//   A closed topic is a cloud with its name. Come closer and the mist inside lifts: you see its topics and cards, names
//   first. Come closer to a card and its mist lifts too (from 90 px radius) and its content stands there (at 150 px):
//   text, formulas, links, to scroll and to tap. Only one card is open: the one you chose, else the one in the middle.
//
//   tap a closed cloud    fly into it          tap a card        fly to it, it opens
//   tap beside a bubble   nothing (never throws you out of a topic)
//   double tap, both at the same spot: on a card its page, beside one a step closer
//   "Verbindungen" on a card: the list of what it is connected with; a tap flies there and opens only that card
//   During a flight no other card opens and taps do nothing. Drag moves, two fingers / wheel zoom.
//
// Where the circles lie: services/net-map.js (from the clusters and seeds of net-data.js). Only what is on the screen is
// laid out and drawn; the contents of cards are read when their bubble comes close, at most KEEP of them are held.
//
// For Python readers: cam is a dict (x, y, k); draw() is a function of cam and the map; the open card is one HTML
// element laid exactly over its circle, everything else is painted on one canvas.
import { h, toast, openSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { loadPref, savePref } from '../services/prefs.js';
import { nodeByPath, nodeBySlug, onNodesChange } from '../services/search.js';
import { getNode, localize, remoteOk } from '../services/nodes.js';
import { graph, onRelationsChange, relationsOf } from '../services/relations.js';
import { loadNet, netNow, saveNet } from '../services/net-data.js';
import { createMap, knowledgeSource } from '../services/net-map.js';
import { calm, onThemeChange } from '../services/theme.js';
import { assetUrl } from '../services/assets.js';
import { copyWithToast, nodeHref, nodeTitle, typeLabel } from './node-view.js';
import { areaColour, colourValue, colourVar, typeColour } from './colors.js';
import { renderMarkdown } from './markdown.js';
import { pickNode } from './link-ui.js';

export const FOG = 90;      // from this radius (px) the mist over a card lifts …
export const CLEAR = 150;   // … and from this one its content stands there
const CLOUD = [70, 125];    // the same for a topic: closed below, open above (a little earlier on a small screen)
export const KEEP = 60;     // so many contents are held at most
const DOUBLE = { ms: 380, px: 24 };
const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });
const smooth = (v, a, b) => { const x = Math.min(1, Math.max(0, (v - a) / (b - a))); return x * x * (3 - 2 * x); };

const areaName = (a) => { if (!a || a === 'other') return t('fog.other'); const key = `area.${a}`; return t(key) === key ? a.charAt(0).toUpperCase() + a.slice(1) : t(key); };
export function nameOf(node) {
  if (node.kind === 'root') return t('fog.all');
  if (node.kind === 'card') return nodeTitle(node.d);
  if (node.kind === 'part') return node.name ? t('fog.around', { title: nodeTitle(node.name) }) : t('fog.part', { a: nameOf(node.items[node.from]), b: nameOf(node.items[node.to - 1]) });
  const c = node.cluster;
  if (c.kind === 'area') return areaName(c.id.slice(5));
  return (getLang() === 'de' && c.title_de) || c.title || c.id.slice(6);
}

// view: the settings shared with the other picture (hideTypes, hideAreas, colourBy); areaOf(d): from net-view.js
export function renderFog(main, { slug = '', view, areaOf, onLook, onFilter }) {
  const box = h('div', { class: 'net-view fog-view' });
  const stage = h('div', { class: 'net-stage fog-stage' });
  const canvas = h('canvas', { class: 'net-canvas', role: 'img', 'aria-label': t('fog.label'), tabindex: '0' });
  const bar = h('div', { class: 'net-bar' });
  const crumbs = h('nav', { class: 'fog-crumbs', 'aria-label': t('fog.where') });
  const empty = h('div', { class: 'net-empty', hidden: true, text: t('net.empty') });
  const card = h('article', { class: 'fog-card', hidden: true });
  const say = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const g = canvas.getContext('2d');
  stage.append(canvas, card, crumbs, empty, say);
  box.append(bar, h('div', { class: 'net-body' }, stage));
  main.append(box);

  // ---------------------------------------------------------------- state
  let map = null; let source = null;
  const cam = { x: 0, y: 0, k: 200 };   // the point of the plane in the middle of the free space, pixels per unit
  let w = 300; let hh = 300; let dpr = 1;
  let flight = null;      // { path(s) → [x, y, k], t0, ms, target, done }
  let chosen = '';        // slug of the card you chose
  let aim = null;         // where you zoom in: the bubble there opens, even beside the middle
  let shown = '';         // slug of the card that is open now
  let hover = null;
  let old = null;         // { at: Map id → [x, y, r], t0 } while the picture changes softly
  let seen = [];          // [{ node, sx, sy, r, open }] drawn last, outermost first
  let frame = 0; let gone = false;
  const phone = () => w < 700;
  const top = () => (phone() ? 100 : 108);   // the bar and the path above the picture
  const midY = () => top() + (hh - top() - (phone() ? 30 : 0)) / 2;   // on the phone a little higher: the zoom buttons stay off the text
  const still = () => calm() || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const readR = () => Math.max(CLEAR + 4, Math.min(330, (w - 20) / 1.56, (hh - top()) * 0.48));
  const fitK = (node) => (Math.min(w, hh - top()) * 0.47) / node.r;
  const at = (n) => {   // where a circle is right now (between its old and its new place while the picture changes)
    if (!old) return n;
    const o = old.at.get(n.id);
    if (!o) return n;
    const e = smooth((performance.now() - old.t0) / 900 - (n.late || 0) * 0.4, 0, 0.6);
    return { x: o[0] + (n.x - o[0]) * e, y: o[1] + (n.y - o[1]) * e, r: o[2] + (n.r - o[2]) * e };
  };
  const screen = (n) => { const p = at(n); return [w / 2 + (p.x - cam.x) * cam.k, midY() + (p.y - cam.y) * cam.k, p.r * cam.k]; };
  const world = (sx, sy) => [cam.x + (sx - w / 2) / cam.k, cam.y + (sy - midY()) / cam.k];

  // ---------------------------------------------------------------- the map
  const keep = (d) => !d.conflict && !view.hideTypes.includes(d.type) && !view.hideAreas.includes(areaOf(d) || '-');
  function build({ soft = false } = {}) {
    const before = map;
    const anchor = before ? middle() : null;
    const where = anchor ? screen(anchor) : null;
    source = knowledgeSource({ keep });
    map = createMap(source);
    empty.hidden = source.size > 0;
    if (before && soft) {
      const places = new Map([...before.byId.values()].map((n) => [n.id, [n.x, n.y, n.r]]));
      old = still() ? null : { at: places, t0: performance.now() };
      // stay where you are: the circle in the middle keeps its spot and its size on the screen
      const same = anchor.kind === 'card' ? map.find(anchor.slug) : reach(anchor);
      if (same && where) { old = null; cam.k = where[2] / same.r; cam.x = same.x - (where[0] - w / 2) / cam.k; cam.y = same.y - (where[1] - midY()) / cam.k; old = still() ? null : { at: rebase(places, anchor, same), t0: performance.now() }; }
    }
    wake();
  }
  // the old places, seen from the circle that stays: so nothing jumps when its surroundings are laid out anew
  function rebase(places, from, to) {
    const s = to.r / from.r;
    return new Map([...places].map(([id, [x, y, r]]) => [id, [to.x + (x - from.x) * s, to.y + (y - from.y) * s, r * s]]));
  }
  function reach(node) {   // the same cluster in the new map
    const chain = []; for (let n = node; n; n = n.parent) chain.unshift(n.id);
    let now = map.root;
    for (const id of chain.slice(1)) { const k = map.kidsOf(now).find((x) => x.id === id); if (!k) break; now = k; }
    return now;
  }
  // the topic you are in: the innermost one around the middle that fills a good part of the view
  function place() { let n = middle(); while (n.parent && (n.kind === 'card' || screen(n)[2] < Math.min(w, hh - top()) * 0.36)) n = n.parent; return n; }
  // the innermost open circle around the middle of the view
  function middle() { const hit = pick(w / 2, midY()); return hit.node || map.root; }

  // ---------------------------------------------------------------- what is where
  const openOf = (node, r) => (node.kind === 'root' ? 1 : node.kind === 'card' ? 0 : smooth(r, ...(phone() ? [58, 92] : CLOUD)));
  function visit(fn) {
    const go = (node, up) => {
      const [sx, sy, r] = screen(node);
      const live = node.kind === 'root' ? 1 : smooth(up * 1.35 - (node.late || 0) * 0.35, 0.05, 1);
      if (live <= 0 || r < 1.2 || sx + r < 0 || sy + r < 0 || sx - r > w || sy - r > hh) return;
      const open = openOf(node, r) * live;
      fn(node, sx, sy, r, live, open);
      if (open > 0.02 && node.kind !== 'card') for (const k of map.kidsOf(node)) go(k, open);
    };
    go(map.root, 1);
  }
  // the innermost thing under a point: { node, closed } (node null = outside of everything)
  function pick(px, py) {
    let hit = { node: null, closed: false };
    for (const s of seen) if (s.live > 0.5 && Math.hypot(px - s.sx, py - s.sy) <= Math.max(s.r, s.node.kind === 'card' ? 12 : 0) && (!hit.node || s.node.depth > hit.node.depth)) hit = { node: s.node, closed: s.node.kind !== 'card' && s.open < 0.5, r: s.r };
    return hit;
  }

  // ---------------------------------------------------------------- moving
  function clampCam() {
    cam.k = Math.max(cam.k, fitK(map.root) * 0.6);
    // closest: a card fills the screen comfortably; beside a card as near as its neighbours allow
    const mid = middle();
    const near = mid.kind === 'card' ? mid.r : Math.min(...map.kidsOf(mid).map((n) => n.r), mid.r);
    if (Number.isFinite(near)) cam.k = Math.min(cam.k, readR() / near);
    const d = Math.hypot(cam.x, cam.y); if (d > 1.1) { cam.x *= 1.1 / d; cam.y *= 1.1 / d; }
  }
  function zoomAt(f, sx = w / 2, sy = midY()) {
    if (flight) return;
    aim = f > 1 || aim ? [sx, sy] : null;
    const [x0, y0] = world(sx, sy);
    cam.k *= f; clampCam();
    const [x1, y1] = world(sx, sy);
    cam.x += x0 - x1; cam.y += y0 - y1;
    wake();
  }
  function pan(dx, dy) { if (flight) return; if (!drag?.pinch) aim = null; cam.x -= dx / cam.k; cam.y -= dy / cam.k; clampCam(); wake(); }
  // A flight that rises before it sinks (van Wijk and Nuij 2003): you see where you come from and where you go.
  function flyCam(to, target = null, done = null) {
    const W = Math.min(w, hh); const [x0, y0, w0] = [cam.x, cam.y, W / cam.k]; const [x1, y1, w1] = [to.x, to.y, W / to.k];
    const rho = 1.3; const r2 = rho * rho; const dx = x1 - x0; const dy = y1 - y0; const d1 = Math.hypot(dx, dy);
    let S; let path;
    if (d1 < 1e-9 || d1 < Math.min(w0, w1) * 1e-3) {
      S = Math.log(w1 / w0) / rho;
      path = (s) => [x0 + s * dx, y0 + s * dy, w0 * Math.exp(rho * s * S)];
    } else {
      const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d1 * d1) / (2 * w0 * r2 * d1); const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d1 * d1) / (2 * w1 * r2 * d1);
      const q0 = -Math.asinh(b0); const q1 = -Math.asinh(b1);
      S = (q1 - q0) / rho;
      path = (s) => { const u = (w0 / (r2 * d1)) * (Math.cosh(q0) * Math.tanh(rho * s * S + q0) - Math.sinh(q0)); return [x0 + u * dx, y0 + u * dy, (w0 * Math.cosh(q0)) / Math.cosh(rho * s * S + q0)]; };
    }
    flight = { path: (s) => { const [x, y, ww] = s >= 1 ? [x1, y1, w1] : path(s); return [x, y, W / ww]; }, t0: performance.now(), ms: still() ? 1 : Math.min(1800, Math.max(380, Math.abs(S) * 520)), target, done };
    wake();
  }
  const flyTo = (node, done) => flyCam({ x: node.x, y: node.y, k: fitK(node) }, null, done);
  function choose(slugNow, { fly = true } = {}) {
    const node = map.find(slugNow);
    if (!node) return false;
    chosen = slugNow; load(node);
    replaceHash(slugNow);
    const to = { x: node.x, y: node.y, k: readR() / node.r };
    if (fly) flyCam(to, slugNow); else { Object.assign(cam, to); wake(); }
    return true;
  }
  function replaceHash(s) { const want = s ? `#/m/net/${encodeURIComponent(s)}` : '#/m/net'; if (location.hash !== want) history.replaceState(history.state, '', want); }

  // ---------------------------------------------------------------- contents: read when a bubble comes close
  const held = new Map();   // slug → { el } | { wait }, the last used at the end
  function load(node) {
    const { slug: s, d } = node;
    const have = held.get(s);
    if (have) { held.delete(s); held.set(s, have); return have; }
    const item = { el: null };
    held.set(s, item);
    while (held.size > KEEP) { const first = [...held.keys()].find((k) => k !== shown && k !== chosen); if (!first) break; held.delete(first); }
    getNode(d.path).then((n) => {
      const text = n ? localize(n.body, getLang()) : '';
      item.el = text.trim() ? renderMarkdown(text.slice(0, 40000), { onNodeLink: linkFor, onCopy: (x) => copyWithToast(x), onAsset: assetUrl, remote: remoteOk(n) }) : h('p', { class: 'muted', text: t('fog.noText') });
      if (shown === s) fill(s); else wake();
    }).catch(() => { held.delete(s); });
    return item;
  }
  const linkFor = (s) => { const d = nodeBySlug(s); return d ? { label: nodeTitle(d), href: nodeHref(d.path) } : null; };

  // ---------------------------------------------------------------- the open card
  let listOpen = false;
  function connections(s) {
    const r = relationsOf(s); const rows = new Map();
    const words = { out: { uses: 'uses', proves: 'proves', solved: 'solved', parent: 'parent', derived: 'derived', convention: 'convention', cite: 'cite', page: 'page' }, in: { uses: 'usedIn', proves: 'provedBy', solved: 'solves', parent: 'child', derived: 'leadsTo', page: 'page' } };
    for (const side of ['out', 'in']) for (const x of r[side]) { if (!x.d || x.d.slug === s || x.d.conflict) continue; const word = words[side][x.kind]; const now = rows.get(x.d.slug); if (!now) rows.set(x.d.slug, { d: x.d, word }); else if (!now.word) now.word = word; }
    return [...rows.values()].sort((a, b) => !a.word - !b.word);
  }
  function fill(s) {
    const node = map.find(s); if (!node) return;
    const d = node.d;
    const rows = connections(s);
    const body = h('div', { class: 'fog-body', tabindex: '0' });
    const title = h('h2', { class: 'fog-title', text: nodeTitle(d) });
    const rel = h('button', { type: 'button', class: 'fog-btn fog-rel', 'aria-expanded': String(listOpen) }, iconEl(listOpen ? 'arrowLeft' : 'link'), h('span', { text: listOpen ? t('fog.back') : t('fog.links', { n: rows.length }) }));
    rel.addEventListener('click', () => { listOpen = !listOpen; fill(s); });
    const page = h('a', { class: 'fog-btn fog-page', href: nodeHref(d.path) }, iconEl('arrowRight'), h('span', { text: t('net.open') }));
    if (listOpen) {
      body.append(rows.length ? h('ul', { class: 'fog-list' }, ...rows.map(({ d: x, word }) => {
        const inMap = source.has(x.slug);
        const row = h(inMap ? 'button' : 'a', { class: 'fog-row', ...(inMap ? { type: 'button' } : { href: nodeHref(x.path) }), dataset: { slug: x.slug } }, dot(x), h('span', { class: 'fog-row-t', text: nodeTitle(x) }), h('small', { text: word ? t(`rel.kind.${word}`) : typeLabel(x.type) }));
        if (inMap) row.addEventListener('click', () => { listOpen = false; choose(x.slug); });
        return h('li', {}, row);
      })) : h('p', { class: 'muted', text: t('fog.noLinks') }));
    } else {
      const item = load(node);
      body.append(item.el || h('p', { class: 'muted', text: t('fog.loading') }));
    }
    card.replaceChildren(h('p', { class: 'fog-kind' }, h('span', { text: typeLabel(d.type) }), d.verified === false ? h('span', { class: 'fog-un', text: t('fog.unchecked') }) : null), title, body, h('div', { class: 'fog-acts' }, rel, page));
    card.style.setProperty('--c', colourVar(colourOf(node)));
    card.setAttribute('aria-label', nodeTitle(d));
  }
  const dot = (d) => { const x = h('span', { class: 'net-dot' }); x.style.setProperty('--c', colourVar(typeColour(d.type))); return x; };
  // a link inside a card: to a card of the map we fly, everything else opens as usual
  card.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#/n/"]');
    if (!a || a.classList.contains('fog-btn') || e.metaKey || e.ctrlKey || e.shiftKey) return;
    let d = null; try { d = nodeByPath(decodeURIComponent(a.getAttribute('href').slice(4))); } catch { /* a broken address: leave it to the browser */ }
    if (d && source.has(d.slug)) { e.preventDefault(); listOpen = false; choose(d.slug); }
  });

  // which card is open now: during a flight only its goal; else the chosen one while it is in view, else the one you zoom into (under the pointer or
  // between two fingers), else the middle one
  function whichOpen() {
    const near = (s) => { const v = seen.find((x) => x.node.kind === 'card' && x.node.slug === s); return v && v.r >= FOG && v.live > 0.5 ? v : null; };
    if (flight) return flight.target ? near(flight.target) : null;
    const c = chosen && near(chosen);
    if (c && c.sx + c.r * 0.5 > 0 && c.sx - c.r * 0.5 < w && c.sy + c.r * 0.5 > top() && c.sy - c.r * 0.5 < hh) return c;
    if (chosen) { chosen = ''; replaceHash(''); }
    const at = aim && pick(...aim); const m = at?.node?.kind === 'card' ? at : pick(w / 2, midY());
    return m.node?.kind === 'card' ? near(m.node.slug) : null;
  }
  function placeCard() {
    const v = whichOpen();
    const s = v ? v.node.slug : '';
    if (s !== shown) { shown = s; listOpen = false; card.hidden = !s; if (s) { fill(s); card.querySelector('.fog-body').scrollTop = 0; } }
    if (!v) return;
    const a = smooth(v.r, FOG, CLEAR);
    card.style.width = card.style.height = `${(v.r * 2).toFixed(1)}px`; card.style.setProperty('--r', `${v.r.toFixed(1)}px`);
    card.style.transform = `translate(${(v.sx - v.r).toFixed(1)}px, ${(v.sy - v.r).toFixed(1)}px)`;
    card.style.opacity = a.toFixed(3);
    card.classList.toggle('ready', a > 0.9 && !flight);
    card.classList.toggle('small', v.r < 175);
  }

  // ---------------------------------------------------------------- drawing
  let col = null;
  function colours() {
    const cs = getComputedStyle(document.documentElement); const v = (n, fb) => cs.getPropertyValue(n).trim() || fb;
    const dark = document.documentElement.dataset.theme === 'dark';
    return { dark, ink: v('--fg', '#111'), bg1: v('--net-bg1', dark ? '#141c2e' : '#fbfcff'), bg2: v('--net-bg2', dark ? '#06090f' : '#e6ecf6'), ring: v('--accent', '#c90') };
  }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; };
  const sprites = new Map();
  // the mist: many soft puffs in one little picture per colour, the same every time
  function mist(name) {
    const key = `${name}|${col.dark}`;
    if (sprites.has(key)) return sprites.get(key);
    const c = document.createElement('canvas'); c.width = c.height = 160; const q = c.getContext('2d'); const hex = colourValue(name);
    let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const puff = (x, y, r, a) => { const gr = q.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(hex, a)); gr.addColorStop(1, rgba(hex, 0)); q.fillStyle = gr; q.fillRect(0, 0, 160, 160); };
    q.fillStyle = rgba(hex, col.dark ? 0.2 : 0.16); q.fillRect(0, 0, 160, 160);
    for (let i = 0; i < 60; i++) { const a = rnd() * 6.283; const d = Math.sqrt(rnd()) * 74; puff(80 + Math.cos(a) * d, 80 + Math.sin(a) * d, 20 + rnd() * 30, (col.dark ? 0.1 : 0.075) * (0.4 + rnd())); }
    sprites.set(key, c);
    return c;
  }
  // the same, small and round already: hundreds of tiny bubbles then need no clipping and no gradient of their own
  function mistDot(name) {
    const key = `dot|${name}|${col.dark}`;
    if (sprites.has(key)) return sprites.get(key);
    const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d'); const hex = colourValue(name);
    q.beginPath(); q.arc(32, 32, 31, 0, 6.2832); q.clip(); q.globalAlpha = 0.8; q.drawImage(mist(name), -4, -4, 72, 72); q.globalAlpha = 1;
    q.fillStyle = rgba(hex, col.dark ? 0.1 : 0.08); q.fillRect(0, 0, 64, 64);
    q.beginPath(); q.arc(32, 32, 30.5, 0, 6.2832); q.lineWidth = 2; q.strokeStyle = rgba(hex, 0.55); q.stroke();
    sprites.set(key, c);
    return c;
  }
  function colourOf(node) {
    if (node.kind === 'card') return view.colourBy === 'area' ? (node.area && node.area !== 'other' ? areaColour(node.area) : 'slate') : typeColour(node.d.type);
    if (node.kind === 'root') return 'slate';
    return node.area && node.area !== 'other' ? areaColour(node.area) : 'slate';
  }
  const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
  const texts = new Map();   // name|size|width → lines
  const words = (text) => text.split(/\s+|(?<=[-–])(?=\p{L}{3})/u);
  const longest = (text) => words(text).reduce((a, b) => (b.length > a.length ? b : a), '');
  const fitsWord = (word, size, width, bold) => { const key = `w|${word}|${bold ? 1 : 0}`; let at = texts.get(key); if (at === undefined) { g.font = `${bold ? 650 : 500} 100px ${FONT}`; at = g.measureText(word).width / 100; texts.set(key, at); } return at * size <= width; };
  function wrap(text, size, width, max, bold) {
    const key = `${text}|${size}|${Math.round(width / 6)}|${max}`;
    if (texts.has(key)) return texts.get(key);
    if (texts.size > 4000) texts.clear();
    g.font = `${bold ? 650 : 500} ${size}px ${FONT}`;
    const fits = (x) => g.measureText(x).width <= width;
    const cut = (x) => { let y = x; while (y.length > 1 && !fits(`${y}…`)) y = y.slice(0, -1); return y.length > 2 ? `${y.trimEnd()}…` : ''; };
    const lines = []; let line = '';
    for (const word of words(text)) {
      const glue = line && !/[-–]$/.test(line) ? ' ' : '';
      if (fits(line + glue + word)) { line += glue + word; continue; }
      if (line) lines.push(line);
      line = word;
      if (lines.length >= max) break;
    }
    if (line && lines.length < max) lines.push(line); else if (lines.length) lines[max - 1] = `${lines[max - 1]} …`;
    const out = lines.slice(0, max).map((x) => (fits(x) ? x : cut(x))).filter(Boolean);
    texts.set(key, out);
    return out;
  }
  const plain = (s) => String(s).replace(/\$([^$]*)\$/g, (m, x) => x.replace(/\\(?:mathrm|text|mathbf|mathcal|mathbb)\{([^}]*)\}/g, '$1').replace(/[\\{}]/g, ''));
  function draw() {
    col ||= colours();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1;
    const bg = g.createRadialGradient(w / 2, hh * 0.42, 0, w / 2, hh * 0.42, Math.max(w, hh) * 0.8);
    bg.addColorStop(0, col.bg1); bg.addColorStop(1, col.bg2); g.fillStyle = bg; g.fillRect(0, 0, w, hh);
    seen = [];
    visit((node, sx, sy, r, live, open) => seen.push({ node, sx, sy, r, live, open }));
    const now = whichOpen();
    const names = []; const outer = [];
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const v of seen) {
      const { node, sx, sy, r, live, open } = v;
      if (node.kind === 'root') { g.globalAlpha = 0.5; g.strokeStyle = rgba(colourValue('slate'), 0.35); g.lineWidth = 1; g.beginPath(); g.arc(sx, sy, r, 0, 6.2832); g.stroke(); continue; }
      const c = colourOf(node); const hex = colourValue(c);
      const lifted = node.kind === 'card' ? (now === v ? smooth(r, FOG, CLEAR) : 0) : open;
      // the glass of the bubble
      g.globalAlpha = live;
      if (node.kind === 'card' && r < 20 && node !== hover && node.slug !== chosen) { g.globalAlpha = live; g.drawImage(mistDot(c), sx - r, sy - r, r * 2, r * 2); continue; }
      const gr = g.createRadialGradient(sx - r * 0.3, sy - r * 0.35, r * 0.05, sx, sy, r);
      gr.addColorStop(0, rgba(hex, col.dark ? 0.1 : 0.05)); gr.addColorStop(0.75, rgba(hex, col.dark ? 0.07 : 0.07)); gr.addColorStop(1, rgba(hex, col.dark ? 0.2 : 0.18));
      g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, r, 0, 6.2832); g.fill();
      const mark = (node === hover && open < 0.5) || (node.kind === 'card' && node.slug === chosen);
      g.strokeStyle = mark ? col.ring : rgba(hex, node.kind === 'card' ? 0.55 : 0.4); g.lineWidth = mark ? 2 : 1; g.stroke();
      // the mist in it
      if (lifted < 0.99) {
        g.globalAlpha = live * (1 - lifted) * (node.kind === 'card' ? 0.8 : 1);
        g.save(); g.beginPath(); g.arc(sx, sy, r, 0, 6.2832); g.clip();
        g.translate(sx, sy); g.rotate((node.late || 0) * 6.2832); g.drawImage(mist(c), -r * 1.12, -r * 1.12, r * 2.24, r * 2.24); g.restore();
      }
      if (node.kind !== 'card' && open > 0.5) { if (r > 120) outer.push(v); }
      const veil = 1 - smooth(lifted, 0, node.kind === 'card' ? 0.8 : 0.35);   // the name goes before what lies behind it comes
      if (veil > 0.02) names.push([v, live * veil]);
    }
    drawTies(now);
    // names: inside the bubble when they fit, else across it (only of clouds), none on top of another; under the pointer below it
    const taken = [];
    const free = (b) => !taken.some((x) => b[0] < x[2] && b[2] > x[0] && b[1] < x[3] && b[3] > x[1]);
    const roomy = (v) => v.r >= (v.node.kind === 'card' ? 21 : 30);   // names inside a bubble first: a name below one gives way to them
    names.sort((a, b) => (a[0].node === hover) - (b[0].node === hover) || roomy(b[0]) - roomy(a[0]) || b[0].r - a[0].r);
    for (const [v, a] of names) {
      const { node, sx, sy, r } = v; const cloud = node.kind !== 'card'; const name = plain(nameOf(node));
      if (r >= (cloud ? 30 : 21)) {
        let size = Math.round(Math.min(cloud ? 17 : 15, Math.max(10, r * (cloud ? 0.2 : 0.22))));
        const long = longest(name); let less = size; while (less > Math.max(8, size * 0.72) && !fitsWord(long, less, r * 1.62, cloud)) less -= 1;
        if (fitsWord(long, less, r * 1.62, cloud)) size = less;   // rather a little smaller than cut
        const room = cloud && r > 40 ? size * 1.1 : 0;
        const lines = wrap(name, size, r * 1.62, Math.max(1, Math.min(4, Math.floor((r * 1.3 - room) / (size * 1.2)))), cloud);
        g.globalAlpha = a; g.fillStyle = col.ink; g.font = `${cloud ? 650 : 500} ${size}px ${FONT}`;
        const y0 = sy - ((lines.length - 1) * size * 1.2 + room) / 2;
        const wide = Math.max(0, ...lines.map((l) => g.measureText(l).width)) / 2 + 2;
        taken.push([sx - wide, y0 - size * 0.7, sx + wide, y0 + (lines.length - 1) * size * 1.2 + size * 0.7 + room]);
        lines.forEach((l, i) => g.fillText(l, sx, y0 + i * size * 1.2));
        if (room) { g.globalAlpha = a * 0.7; g.font = `500 ${Math.max(10, size - 3)}px ${FONT}`; g.fillText(t(node.n === 1 ? 'fog.n1' : 'fog.n', { n: node.n.toLocaleString(getLang()) }), sx, y0 + (lines.length - 1) * size * 1.2 + size * 1.25); }
      } else if ((cloud && r > 5) || node === hover) {
        // a small cloud: in two short lines when it goes, so the name stays near its bubble
        const two = node === hover ? [] : wrap(name, 10, Math.max(46, r * 2.5), 2, true);
        if (two.length === 2 && !two.some((x) => x.includes('…'))) {
          g.font = `600 10px ${FONT}`; const wide = Math.max(...two.map((x) => g.measureText(x).width)) / 2 + 3; const b = [sx - wide, sy - 12, sx + wide, sy + 12];
          if (!free(b)) continue;
          taken.push(b); g.globalAlpha = a * 0.9; g.fillStyle = col.ink; two.forEach((x, i) => g.fillText(x, sx, sy - 5.5 + i * 11)); continue;
        }
        const [l] = wrap(name, 11, node === hover ? 260 : 110, 1, true); if (!l) continue;
        const half = g.measureText(l).width / 2 + 4; const dy = node === hover ? r + 10 : 0; const b = [sx - half, sy + dy - 8, sx + half, sy + dy + 8];
        if (node === hover) { g.globalAlpha = 0.9; g.fillStyle = col.bg1; g.beginPath(); g.roundRect(b[0], b[1], half * 2, 16, 8); g.fill(); } else if (!free(b)) continue;
        taken.push(b); g.globalAlpha = a * 0.9; g.fillStyle = col.ink; g.font = `600 11px ${FONT}`; g.fillText(l, sx, sy + dy);
      }
    }
    // the name of an open topic on its upper edge
    for (const v of outer) {
      const y = v.sy - v.r; if (y < top() - 6 || y > hh - 10) continue;
      const [l] = wrap(plain(nameOf(v.node)), 12, Math.min(260, v.r * 1.5), 1, true); if (!l) continue;
      g.font = `650 12px ${FONT}`; const half = g.measureText(l).width / 2 + 9; const b = [v.sx - half, y - 11, v.sx + half, y + 11]; if (!free(b)) continue;
      taken.push(b); g.globalAlpha = v.open; g.fillStyle = col.bg1; g.beginPath(); g.roundRect(b[0], b[1], half * 2, 22, 11); g.fill(); g.strokeStyle = rgba(colourValue(colourOf(v.node)), 0.6); g.lineWidth = 1; g.stroke(); g.fillStyle = col.ink; g.fillText(l, v.sx, y + 0.5);
    }
    g.globalAlpha = 1;
    placeCard();
    preload();
  }
  // from the open card to what it is connected with, as far as that is on the screen (else to the cloud it lies in)
  function drawTies(now) {
    if (!now || flight) return;
    const vis = new Map(seen.filter((v) => v.live > 0.5).map((v) => [v.node.id, v])); let n = 0;
    for (const { d } of connections(now.node.slug)) {
      if (n >= 24 || !source.has(d.slug)) continue;
      let node = map.byId.get(`card:${d.slug}`) || null;
      while (node && !vis.has(node.id)) node = node.parent;
      const v = node && vis.get(node.id); if (!v || v.node.kind !== 'card' && v.open > 0.5) continue;
      const dx = v.sx - now.sx; const dy = v.sy - now.sy; const L = Math.hypot(dx, dy); if (L < now.r + v.r) continue;
      n++; const a = [now.sx + (dx / L) * now.r, now.sy + (dy / L) * now.r]; const b = [v.sx - (dx / L) * v.r, v.sy - (dy / L) * v.r];
      g.globalAlpha = 0.55; g.strokeStyle = colourValue(colourOf(v.node)); g.lineWidth = 1.4; g.beginPath(); g.moveTo(...a); g.quadraticCurveTo((a[0] + b[0]) / 2 - (b[1] - a[1]) * 0.12, (a[1] + b[1]) / 2 + (b[0] - a[0]) * 0.12, ...b); g.stroke();
    }
  }
  // the cards around the middle are read before you reach them
  let preTimer = 0;
  function preload() {
    if (preTimer || flight) return;
    preTimer = setTimeout(() => {
      preTimer = 0; if (gone || flight) return;
      seen.filter((v) => v.node.kind === 'card' && v.r > 55).sort((a, b) => Math.hypot(a.sx - w / 2, a.sy - midY()) - Math.hypot(b.sx - w / 2, b.sy - midY())).slice(0, 8).forEach((v) => load(v.node));
      // far more laid out than drawn: let go of what is not on the screen
      if (map.byId.size > 20000) { const on = new Set(seen.map((v) => v.node.id)); for (const n of [...map.byId.values()]) if (n.kids && !on.has(n.id) && map.byId.has(n.id)) map.forget(n); }
    }, 120);
  }

  // ---------------------------------------------------------------- the path above the picture: where you are, and back
  let crumbKey = '';
  function paintCrumbs() {
    if (flight) return;
    const list = []; for (let n = place(); n; n = n.parent) list.unshift(n);
    const key = list.map((n) => n.id).join('>'); if (key === crumbKey) return; crumbKey = key;
    crumbs.replaceChildren(...list.flatMap((n, i) => {
      const b = h('button', { type: 'button', class: 'fog-crumb', text: plain(nameOf(n)), 'aria-current': i === list.length - 1 ? 'true' : null });
      b.addEventListener('click', () => { chosen = ''; replaceHash(''); flyTo(map.byId.get(n.id) || map.root); });
      return i ? [h('span', { class: 'fog-sep', 'aria-hidden': 'true', text: '›' }), b] : [b];
    }));
    crumbs.scrollLeft = crumbs.scrollWidth;
    say.textContent = list.length ? nameOf(list.at(-1)) : '';
  }

  // ---------------------------------------------------------------- the loop: only while something moves
  function tick(now) {
    frame = 0; if (gone) return;
    let busy = false;
    if (flight) {
      const s = Math.min(1, (now - flight.t0) / flight.ms); const e = s < 0.5 ? 2 * s * s : 1 - 2 * (1 - s) ** 2;
      [cam.x, cam.y, cam.k] = flight.path(s >= 1 ? 1 : Math.max(0, e));
      if (s >= 1) { const f = flight; flight = null; f.done?.(); busy = true; } else busy = true;
    }
    if (old) { if (performance.now() - old.t0 > 1500) old = null; busy = true; }
    draw(); paintCrumbs();
    if (busy) wake(); else remember();
  }
  function wake() { if (!frame && !gone && map) frame = requestAnimationFrame(tick); }
  let remTimer = 0;
  function remember() { clearTimeout(remTimer); remTimer = setTimeout(() => { if (!gone) savePref('net.fog', { x: cam.x, y: cam.y, k: cam.k / Math.min(w, hh) }); }, 500); }

  // ---------------------------------------------------------------- finger, mouse, keys
  const pointers = new Map(); let drag = null; let last = null;
  const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const onCard = (e) => !!e.target.closest?.('.fog-card, .fog-crumbs, .net-zoom');
  stage.addEventListener('pointerdown', (e) => {
    const inside = onCard(e);
    if (inside && e.pointerType === 'mouse') return;
    const p = local(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; drag = { pinch: true, d: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return; }
    if (inside || pointers.size > 2 || e.button > 0) return;   // one finger on the open card scrolls it
    drag = { from: p, at: p, moved: false, flying: !!flight };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (!drag) { if (e.pointerType === 'mouse' && !onCard(e)) { const n = pick(...p); const now = n.node && (n.closed || n.node.kind === 'card') ? n.node : null; canvas.style.cursor = now ? 'pointer' : 'grab'; if (now !== hover) { hover = now; wake(); } } return; }
    if (drag.pinch) {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      pan(mid[0] - drag.mid[0], mid[1] - drag.mid[1]); if (drag.d > 0) zoomAt(d / drag.d, ...mid); drag.d = d; drag.mid = mid; return;
    }
    if (!drag.moved && Math.hypot(p[0] - drag.from[0], p[1] - drag.from[1]) < (e.pointerType === 'mouse' ? 4 : 9)) return;
    if (!drag.moved && flight) flight = null;   // you take over
    drag.moved = true; pan(p[0] - drag.at[0], p[1] - drag.at[1]); drag.at = p; canvas.style.cursor = 'grabbing';
  });
  const up = (e) => {
    const p = local(e); const had = pointers.delete(e.pointerId); const d = drag;
    if (!had || !d) return;
    if (d.pinch) { if (!pointers.size) drag = null; return; }
    drag = null; canvas.style.cursor = '';
    if (e.type === 'pointercancel' || d.moved) { last = null; return; }
    tap(...p);
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (hover && !drag) { hover = null; wake(); } });
  function tap(px, py) {
    const now = performance.now();
    if (last && now - last.t < DOUBLE.ms && Math.hypot(px - last.x, py - last.y) < DOUBLE.px) {
      const { slug: s, free } = last; last = null;
      if (s) location.hash = nodeHref(nodeBySlug(s).path);
      else if (free) { const [x, y] = world(px, py); const k = cam.k; cam.k *= 2; clampCam(); const to = cam.k; cam.k = k; flyCam({ x: x - (px - w / 2) / to, y: y - (py - midY()) / to, k: to }); }
      return;
    }
    last = null;
    if (flight) return;
    const hit = pick(px, py);
    if (hit.node?.kind === 'card') { last = { t: now, x: px, y: py, slug: hit.node.slug }; choose(hit.node.slug); }
    else if (hit.closed) { last = { t: now, x: px, y: py }; flyTo(hit.node); }
    else last = { t: now, x: px, y: py, free: true };   // beside a bubble in an open topic: nothing happens
  }
  stage.addEventListener('wheel', (e) => {
    const body = e.target.closest?.('.fog-body'); const zoom = e.ctrlKey || e.metaKey;
    if (body && !zoom && body.scrollHeight > body.clientHeight + 1) return;   // the text scrolls
    if (e.target.closest?.('.fog-crumbs')) return;
    e.preventDefault();
    const steps = e.deltaMode === 1 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50 && e.deltaX === 0);
    if (zoom || steps) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : e.deltaMode === 1 ? 0.05 : 0.0022)), ...local(e)); else pan(-e.deltaX, -e.deltaY);
  }, { passive: false });
  // Safari on the Mac: a pinch on the trackpad comes as a gesture, not as a wheel
  let gest = 1;
  stage.addEventListener('gesturestart', (e) => { e.preventDefault(); gest = 1; });
  stage.addEventListener('gesturechange', (e) => { e.preventDefault(); if (pointers.size || !e.scale) return; zoomAt(e.scale / gest, ...local(e)); gest = e.scale; });
  // The keys work wherever you are in the net, also in the text of a card or after a jump, when nothing has the focus
  // (0.55.1). Arrows and Enter belong to the text and its buttons there. Not while a dialog is open or you write.
  const onKey = (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented || !stage.isConnected) return;
    const inside = stage.contains(e.target);
    if (!inside && e.target !== document.body && e.target !== document.documentElement) return;
    if (!inside && document.querySelector('.modal-backdrop, .sheet-backdrop')) return;
    if (inside && e.target !== canvas && !['+', '=', '-', '0', 'Escape'].includes(e.key)) return;
    const up1 = () => { const p = shown ? middle().parent : place().parent; chosen = ''; replaceHash(''); flyTo(p || map.root); };
    const enter = () => { const m = pick(w / 2, midY()); if (m.node?.kind === 'card') choose(m.node.slug); else if (m.closed) flyTo(m.node); else { const near = seen.filter((v) => v.node.parent === (m.node || map.root)).sort((a, b) => Math.hypot(a.sx - w / 2, a.sy - midY()) - Math.hypot(b.sx - w / 2, b.sy - midY()))[0]; if (near) { if (near.node.kind === 'card') choose(near.node.slug); else flyTo(near.node); } } };
    const keys = { '+': () => zoomAt(1.3), '=': () => zoomAt(1.3), '-': () => zoomAt(0.77), 0: () => all(), ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60), Escape: up1, Enter: enter };
    if (keys[e.key]) { keys[e.key](); e.preventDefault(); }
  };
  document.addEventListener('keydown', onKey);
  const all = () => { chosen = ''; replaceHash(''); flyTo(map.root); };

  // ---------------------------------------------------------------- the bar
  const btn = (cls, ic, label, fn, title = label) => { const b = h('button', { type: 'button', class: `btn ${cls}`, title, 'aria-label': label }, iconEl(ic), h('span', { text: label })); b.addEventListener('click', fn); return b; };
  bar.append(h('h1', { class: 'net-title', text: t('net.title') }),
    btn('fog-find', 'search', t('fog.find'), async () => { const d = await pickNode({ title: t('fog.find') }); if (!d) return; if (!choose(d.slug)) toast(t('fog.notHere'), 'info', 4000, { label: t('net.open'), run: () => { location.hash = nodeHref(d.path); } }); }),
    btn('net-filter', 'filter', t('net.filter'), () => onFilter(() => { crumbKey = ''; build({ soft: true }); })),
    btn('net-colour', 'palette', t('fog.colour'), () => { view.colourBy = view.colourBy === 'area' ? 'type' : 'area'; savePref('net.view', view); if (shown) fill(shown); wake(); }),
    btn('fog-mix', 'refresh', t('fog.mix'), mixSheet, t('fog.mix.hint')),
    h('span', { class: 'net-gap' }),
    btn('fog-look', 'net', t('fog.lines'), onLook, t('fog.lines.hint')));
  const small = (ic, label, fn) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, html: icon(ic), onclick: fn });
  stage.append(h('div', { class: 'net-zoom' }, small('minus', t('net.zoomOut'), () => zoomAt(0.75)), small('maximize', t('net.fit'), all), small('plus', t('net.zoomIn'), () => zoomAt(1.33))));

  // Laying a topic out anew: a new seed, kept in the knowledge (net/net.json), so only when you ask for it here
  function mixSheet() {
    let node = place(); while (node.parent && !/^(area|topic|auto):/.test(node.id)) node = node.parent;
    const whole = node.kind === 'root';
    const go = h('button', { type: 'button', class: 'btn primary', text: t('fog.mix.go') });
    const { close } = openSheet(t('fog.mix'), h('div', { class: 'net-more-body' }, h('p', { text: whole ? t('fog.mix.all') : t('fog.mix.one', { title: nameOf(node) }) }), h('p', { class: 'muted small', text: t('fog.mix.file') }), h('div', { class: 'btn-row' }, go)));
    go.addEventListener('click', async () => {
      close();
      const seed = crypto.getRandomValues(new Uint32Array(1))[0]; const was = whole ? netNow().seed ?? 1 : netNow().seeds[node.id] ?? null;
      const set = async (v) => { await saveNet(whole ? { seed: v } : { seeds: { [node.id]: v } }); build({ soft: true }); };
      try { await set(seed); toast(t('fog.mixed'), 'ok', 5000, { label: t('delete.undo'), run: () => set(was) }); } catch (e) { console.warn(e); toast(t('archive.failed'), 'error'); }
    });
  }

  // ---------------------------------------------------------------- live
  const stops = [onThemeChange(() => { col = null; wake(); }), onRelationsChange(() => { if (gone) return; build({ soft: true }); if (shown) { if (map.find(shown)) fill(shown); else { chosen = ''; shown = ''; card.hidden = true; } } }),
    onNodesChange((paths) => { if (!paths) held.clear(); else for (const p of paths) { const d = nodeByPath(p); if (d) held.delete(d.slug); } })];
  function resize() {
    const r = stage.getBoundingClientRect(); if (!r.width || !r.height) return;
    const first = !canvas.width || w === 300; const was = Math.min(w, hh);
    w = r.width; hh = r.height; dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
    if (!first && map) { if (chosen && map.find(chosen) && !flight) cam.k = readR() / map.find(chosen).r; else cam.k *= Math.min(w, hh) / was; }
    wake();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage);
  window.__fog = { cam: () => ({ ...cam }), flying: () => !!flight, open: () => shown, held: () => held.size, laid: () => map.byId.size, seen: () => seen.map((v) => ({ id: v.node.id, kind: v.node.kind, x: v.sx, y: v.sy, r: v.r, open: v.open, live: v.live, name: nameOf(v.node) })) };
  main.cleanup = () => { gone = true; document.removeEventListener('keydown', onKey); stops.forEach((f) => f?.()); ro.disconnect(); clearTimeout(preTimer); clearTimeout(remTimer); if (frame) cancelAnimationFrame(frame); delete window.__fog; };

  resize();
  const begin = () => {
    if (gone) return;
    build();
    cam.x = 0; cam.y = 0; cam.k = fitK(map.root);
    if (slug && map.find(slug)) {   // come from a card: first where it lies, then into it
      const n = map.find(slug); const p = n.parent; Object.assign(cam, { x: p.x, y: p.y, k: fitK(p) }); choose(slug);
    } else { const was = loadPref('net.fog', null); if (was && Number.isFinite(was.k + was.x + was.y)) { Object.assign(cam, { x: was.x, y: was.y, k: was.k * Math.min(w, hh) }); wake(); requestAnimationFrame(() => { if (!gone) { draw(); clampCam(); wake(); } }); } }
    wake();
  };
  loadNet().then(begin, begin);
  requestAnimationFrame(() => canvas.focus({ preventScroll: true }));
}
// is this card on the map at all? (projects, books and sources are not: they show in the picture of lines)
export const inFog = (slug) => { const d = graph().nodes.get(slug); return !!d && knowledgeSource({ keep: (x) => x === d }).has(slug); };
