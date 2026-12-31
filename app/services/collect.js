// Daten sammeln (0.35.0, P17, ENTE: "Webscraper für beliebige Entitäten, Variablen (Regex), feste Werte, Ausgabe als
// Tabelle/Visualisierung über mehrere Websites"). You say what you look for; Loom fetches it from several pages and
// lays it out as a table.
//
//   where     pages (addresses), and/or a search on the web (SearXNG in your Mac helper), how deep (0: the pages
//             themselves, 1: also the pages they link to on the same site) and how many pages at most
//   what      variables: a name, a kind (text, number, price, link) and an expression (a regular expression; its
//             first group is the value). Without an expression the name itself is looked for, and the value of its
//             kind after it ("Genauigkeit ±0,3 °C" → 0.3 for a number called Genauigkeit)
//   name      0.40.4 (ENTE: "nach einem Produkt Ausschau halten mittels Namensfilter … Abwandlungen mittels Regex"):
//             what a page must name to count (a product, a part). Plain words find their spellings by themselves
//             (case, spaces, hyphens, ä/ae, ß/ss; "ESP32-S3 | ESP32S3" for alternatives); with regex signs it is a
//             regular expression of its own. "near": values only from around the name. Without a search of its own
//             the web search looks for the name.
//             0.60.x: for a price it is the product: only a price whose own product name fits counts (collect-offers.js),
//             the other pages are listed below the result with the reason, and you can take one all the same (take)
//   fixed     values you set (Menge = 3, Versand = 4,95) and formulas over the variables (Gesamt = Menge · Preis +
//             Versand), worked out for every row
//   rows      one row per page (the first hit of each variable), one row per hit (the n-th hit of every variable),
//             or a history (0.37.4): every fetch adds one row per page with its date, the rows before stay (a price
//             or a temperature over time; with "every" it grows by itself)
//   result    each row keeps its page; everything is unchecked until you confirm it (ok); "every" fetches again by
//             itself (hourly, every two hours, daily, weekly) while Loom is open
//
// A query is a JSON file in your knowledge, data/<id>.json, so it syncs to your other devices. robots.txt is read
// and kept to, and requests to one site keep a distance (fetchPage keeps one per host, this file one more second).
// For Python readers: runQuery is a loop over pages with re.finditer per variable; the formulas are compiled once
// (plot.js compile, like the scratch pad) and called with the numbers of each row.
import { escapeRe, exprOf, findValues, hasOwnExpr, lookIn, nameRegex, nearName, spellings, toNumber, VALUE } from './collect-match.js';
import { productFit, productWanted } from './collect-match.js';
import { currencyIn, isOldPrice, oddPrices, readOffers } from './collect-offers.js';
import { KNOWLEDGE, editFile, exists, listTree, readText, removeFile } from './storage.js';
import { noteChange } from './sync.js';
import { loadPref, savePref } from './prefs.js';
import { canWebSearch, fetchPage, hasFetcher, helperReady, webSearch } from './research.js';
import { normalizeLink, parseRobots, robotsAllows, sameSite, scopeFor, isPdfUrl, skipByName } from './crawl.js';
import { slugify } from './nodes.js';
import { compile } from '../shell/plot.js';
import { onNodesChange } from './search.js';
import { canFuel, cleanFuel, dropHistory, keepMeasurement, lastMeasured, offRound, pricesNow } from './fuel.js';

export const DIR = 'data';
export const KINDS = ['text', 'number', 'price', 'link'];
export const EVERY = ['off', 'hourly', '2h', 'daily', 'weekly'];
export const EVERY_MS = { hourly: 3600e3, '2h': 2 * 3600e3, daily: 864e5, weekly: 7 * 864e5 };
const MAX_PAGES = 60;
const str = (v, max = 300) => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');
const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const isUrl = (u) => { if (!/^https?:\/\/[^\s]+$/i.test(String(u || ''))) return false; try { return new URL(u).hostname.includes('.'); } catch { return false; } };
export const ROWS = ['page', 'match', 'history'];
const HISTORY_MAX = 1500;

// ------------------------------------------------------------------ the shape of a query
export function cleanQuery(q = {}) {
  const vars = (Array.isArray(q.vars) ? q.vars : []).slice(0, 16).map((v) => ({ name: str(v?.name, 40), kind: KINDS.includes(v?.kind) ? v.kind : 'text', expr: str(v?.expr, 300) })).filter((v) => v.name);
  const fixed = (Array.isArray(q.fixed) ? q.fixed : []).slice(0, 16).map((f) => ({ name: str(f?.name, 40), value: str(f?.value, 200) })).filter((f) => f.name && f.value);
  const where = q.where || {};
  return {
    id: /^[a-z0-9-]{1,60}$/.test(q.id || '') ? q.id : '',
    title: str(q.title, 100),
    where: {
      pages: [...new Set((Array.isArray(where.pages) ? where.pages : []).map((u) => str(u, 600)).filter(isUrl))].slice(0, 40),
      search: str(where.search, 200),
      depth: num(where.depth, 0, 1, 0),
      max: num(where.max, 1, MAX_PAGES, 20),
    },
    vars,
    fixed,
    name: { text: str(q.name?.text, 200), near: q.name?.near === true },
    rows: ROWS.includes(q.rows) ? q.rows : 'page',
    every: EVERY.includes(q.every) ? q.every : 'off',
    widget: q.widget === true,
    // 0.37.5: what you hid (a page, or one hit of a page) stays away, also in later fetches
    hidden: [...new Set((Array.isArray(q.hidden) ? q.hidden : []).map((k) => str(k, 700)).filter(Boolean))].slice(0, 300),
    // pages whose price you took although Loom would leave them out
    ...(Array.isArray(q.take) && q.take.length ? { take: [...new Set(q.take.map((k) => str(k, 700)).filter(Boolean))].slice(0, 300) } : {}),
    result: cleanResult(q.result),
    ...(q.fuel ? { fuel: cleanFuel(q.fuel) } : {}),   // 0.59.0: a query of fuel prices (fuel.js)
  };
}
function cleanResult(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    fetched: str(r.fetched, 40),
    rows: (Array.isArray(r.rows) ? r.rows : []).slice(-HISTORY_MAX).map((x) => ({
      page: str(x?.page, 600), title: str(x?.title, 200), n: num(x?.n, 0, 999, 0), ok: x?.ok === true,
      ...(x?.at ? { at: str(x.at, 40) } : {}),
      ...(x?.from ? { from: str(x.from, 600) } : {}),   // 0.56.1: the list of offers it was read from, when page is the offer
      ...(x?.read && typeof x.read === 'object' ? { read: cleanRead(x.read) } : {}),   // what a price was read from
      values: Object.fromEntries(Object.entries(x?.values || {}).slice(0, 40).map(([k, v]) => [str(k, 40), v == null ? null : typeof v === 'number' ? v : str(String(v), 300)])),
    })),
    pages: num(r.pages, 0, 999, 0),
    missing: Object.fromEntries(Object.entries(r.missing || {}).slice(0, 40).map(([k, v]) => [str(k, 40), num(v, 0, 999, 0)])),
    errors: (Array.isArray(r.errors) ? r.errors : []).slice(0, 60).map((e) => ({ url: str(e?.url, 600), code: str(e?.code, 40), ...(e?.read && typeof e.read === 'object' ? { read: cleanRead(e.read) } : {}) })),
    without: num(r.without, 0, 999, 0),
  };
}
// the product name a price belongs to, where it stood (data, box, list, near, text), its currency when it is not the euro
function cleanRead(x) {
  const price = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const out = { name: str(x.name, 200), src: str(x.src, 10), cur: str(x.cur, 5), price: price(x.price), high: price(x.high), out: x.out === true, net: x.net === true };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}
// a new query to fill in: one empty variable row to start with (the file never keeps rows without a name)
export const emptyQuery = (title = '') => ({ ...cleanQuery({ title }), vars: [{ name: '', kind: 'text', expr: '' }] });

// ------------------------------------------------------------------ keeping queries (data/<id>.json)
let cache = null;
const listeners = new Set();
export const onQueries = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.warn(e); } } };
const fileOf = (id) => `${DIR}/${id}.json`;

export async function listQueries({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  const out = [];
  const files = (await listTree(`${KNOWLEDGE}/${DIR}`).catch(() => [])).filter((f) => f.type === 'file');
  for (const f of files) {
    if (!/^[a-z0-9-]+\.json$/.test(f.path)) continue;
    try { const q = cleanQuery(JSON.parse(await readText(`${KNOWLEDGE}/${DIR}/${f.path}`))); q.id = f.path.replace(/\.json$/, ''); if (q.fuel) q.result = await fuelResult(q.id, files.map((x) => x.path)); else withLook(q); out.push(q); } catch { /* a broken file stays out */ }
  }
  out.sort((a, b) => (b.result?.fetched || '').localeCompare(a.result?.fetched || '') || a.title.localeCompare(b.title));
  cache = out;
  return out;
}
// A fetch by itself that found just what is there already writes no file, so it makes no commit. When it looked stays on
// this device: then the query is not due again at once, and "fetched … ago" is right here.
const LOOKED = 'collect.looked';
function withLook(q) {
  const at = loadPref(LOOKED, {})?.[q.id];
  if (q.result && at > q.result.fetched) q.result = { ...q.result, fetched: at };
}
function noteLook(id, at) {
  const all = loadPref(LOOKED, {}) || {};
  for (const k of Object.keys(all)) if (Date.now() - Date.parse(all[k]) > 30 * 864e5) delete all[k];
  savePref(LOOKED, { ...all, [id]: at });
}
// fuel prices keep their measurements in files of their own; the query only learns when the last one was
async function fuelResult(id, files) { const fetched = await lastMeasured(id, files); return fetched ? cleanResult({ fetched }) : null; }
export async function loadQuery(id) { return (await listQueries()).find((q) => q.id === id) || null; }
export const queryNow = (id) => cache?.find((q) => q.id === id) || null;

async function freeId(title) {
  const base = slugify(title || 'abfrage').slice(0, 40).replace(/-+$/, '') || 'abfrage';
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!(await exists(`${KNOWLEDGE}/${fileOf(id)}`))) return id; }
}
export async function saveQuery(q0) {
  const q = cleanQuery(q0);
  if (q.fuel) q.result = null;
  if (!q.title) q.title = q.where.search || hostOf(q.where.pages[0]) || 'Abfrage';
  let r;
  if (q.id) r = await editFile(`${KNOWLEDGE}/${fileOf(q.id)}`, () => `${JSON.stringify(q, null, 1)}\n`);
  // a new one never takes a name that another one got in the same moment
  else do { q.id = await freeId(q.title); r = await editFile(`${KNOWLEDGE}/${fileOf(q.id)}`, (now) => (now == null ? `${JSON.stringify(q, null, 1)}\n` : null)); } while (!r.changed);
  if (!r.changed) return q;
  const { had } = r;
  await noteChange(fileOf(q.id), had ? 'edited' : 'added');
  cache = null;
  await listQueries();
  tell();
  return q;
}
export async function removeQuery(id) {
  const file = `${KNOWLEDGE}/${fileOf(id)}`;
  if (!(await exists(file))) return false;
  await removeFile(file);
  await noteChange(fileOf(id), 'removed');
  await dropHistory(id);
  cache = null;
  await listQueries();
  tell();
  return true;
}
// after a sync the files may have changed
export function forgetQueries() { cache = null; tell(); }

// ------------------------------------------------------------------ finding values in a page
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
// 0.56.1: a number whole: groups of three ("1.234.567", "1'234.5"), a typographic minus, a power of ten ("1.6e-27", "9.1×10−31")
// The expressions themselves are in collect-match.js; findIn runs your own ones in a worker with a time limit.
export { exprOf, findValues, lookIn, nameRegex, nearName, spellings, toNumber };
let finder = null;     // the worker, kept between two pages
let asked = 0;
// What stands in a text: { found: name → [texts] }, or null when the page does not name what you look for. 0.56.1: an
// expression like (a+)+$ can take minutes on a few letters and nothing in the page can stop it; the worker can be ended.
// For Python readers: like a call in a multiprocessing.Process with join(timeout) and terminate().
export async function findIn(q, title, text, { ms = 2000 } = {}) {
  const job = { name: q.name, vars: q.vars };
  if (typeof Worker === 'undefined' || !hasOwnExpr(job)) return lookIn(job, title, text);
  const w = finder || new Worker(new URL('./collect-worker.js', import.meta.url), { type: 'module' });
  finder = null;       // taken; a second question meanwhile gets a worker of its own
  const id = ++asked;
  return new Promise((ok, no) => {
    let limit = null;
    const end = (fn, x, alive) => { clearTimeout(limit); if (alive && !finder) finder = w; else w.terminate(); w.onmessage = null; w.onerror = null; fn(x); };
    w.onerror = (e) => { e.preventDefault?.(); end(no, Object.assign(new Error(e.message || 'worker'), { code: 'expr' }), false); };
    w.onmessage = ({ data }) => {
      if (data.ready) { limit = setTimeout(() => end(no, Object.assign(new Error('slow expression'), { code: 'slow' }), false), ms); return; }
      if (data.id === id) end(ok, data.result, true);
    };
    w.postMessage({ id, job, title: String(title || ''), text });
  });
}

// The text the expressions look at: the page as Markdown without the link syntax (the link text stays)
export const plainOf = (md) => String(md || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\((https?:[^)]*)\)/g, '$1 $2').replace(/[*_`#>]/g, '');

// The price a page states in its data for machines: JSON-LD (schema.org Product → offers: price, lowPrice), microdata
// (itemprop="price") and Open Graph (product:price:amount). Returns numbers, the lowest offer first.
export function offeredPrices(html) {
  const out = [];
  const dom = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const walk = (x, depth = 0) => {
    if (!x || typeof x !== 'object' || depth > 8 || out.length > 20) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
    const type = [].concat(x['@type'] || []).join(' ');
    if (/Offer/.test(type)) for (const k of ['lowPrice', 'price']) { const n = toNumber(x[k]); if (n != null && n > 0) { out.push(n); break; } }
    for (const k of ['offers', 'hasVariant', '@graph', 'mainEntity', 'itemListElement', 'item']) if (x[k]) walk(x[k], depth + 1);
  };
  for (const sc of dom.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(sc.textContent)); } catch { /* a broken block stays out */ } }
  for (const m of dom.querySelectorAll('[itemprop="price"], [itemprop="lowPrice"], meta[property="product:price:amount"], meta[property="og:price:amount"]')) {
    const n = toNumber(m.getAttribute('content') ?? m.textContent);
    if (n != null && n > 0) out.push(n);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

// 0.47.2 (ENTE 10.12.: "bei Amazon oder Geizhals kann er ganz oft nicht die Angebotspreise herausholen … beim ESP32 gab
// es eine Vielzahl an Angeboten, aber es stand nur eins in Loom, mit einem komplett falschen Preis"): a list of
// offers (a shop's search, a price comparison) has one price per product card; the first price in the page text was
// often a filter ("bis 399 €") or an advertisement. listedOffers finds the cards: an element that holds a price
// (Amazon .a-price, Geizhals .gh_price, any class with "price") inside a repeated block with a link and a title.
// With a name, only cards whose title names it count. Returns [{ title, price, url }], the cheapest first.
const PRICE_SEL = '.a-price .a-offscreen, .gh_price, [class*="price" i]:not(:has([class*="price" i])), [data-price]';
const CARD_SEL = '[data-asin]:not([data-asin=""]), [data-component-type="s-search-result"], li, article, tr, [class*="product" i], [class*="item" i], [class*="offer" i]';
export function listedOffers(html, base = '', name = '', fit = null) {
  let dom;
  try { dom = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch { return []; }
  const nre = name ? nameRegex(name, 'i') : null;
  const priceRe = new RegExp(VALUE.price, 'i');
  const out = new Map();
  let els = [];
  try { els = [...dom.querySelectorAll(PRICE_SEL)].slice(0, 400); } catch { els = [...dom.querySelectorAll('.a-price .a-offscreen, .gh_price, [data-price]')]; }
  for (const el of els) {
    const raw = el.getAttribute('data-price') || el.textContent || '';
    const m = raw.match(priceRe);
    const n = toNumber(m ? m.slice(1).find((x) => x != null) : el.getAttribute('data-price'));
    if (n == null || n <= 0) continue;
    // the nearest block that also has the link: Shopware's price sits in a "product-price-info" of its own (BerryBase)
    let card = el.closest(CARD_SEL);
    while (card && !card.querySelector('a[href]')) card = card.parentElement?.closest(CARD_SEL);
    if (card && card.querySelectorAll('[class*="price" i]:not(:has([class*="price" i]))').length > 12) continue;   // the whole list
    if (isOldPrice(el, card)) continue;   // the price before ("bold" and "placeholder" are not "old")
    if (!card || card === dom.body) continue;
    const a = card.querySelector('h2 a[href], h3 a[href], a[href] h2, a[href] h3, a[title][href], a[href]');
    const link = a?.closest('a[href]') || a;
    const title = (card.querySelector('h2, h3, [class*="title" i], [class*="name" i]')?.textContent || link?.getAttribute('title') || link?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title || !link) continue;
    if (fit ? !fit(title) : nre && !(nre instanceof Error) && !nre.test(title)) continue;
    let url = '';
    try { url = new URL(link.getAttribute('href'), base || undefined).href; } catch { url = ''; }
    const key = url || title;
    if (!out.has(key) || out.get(key).price > n) out.set(key, { title, price: n, url, currency: currencyIn(raw) });
  }
  // one card alone is no list (a product page): those have offeredPrices
  return out.size >= (fit ? 1 : 2) ? [...out.values()].sort((x, y) => x.price - y.price).slice(0, 60) : [];
}

// The values of one page: { name → [values …] } (each value as found, as text)
// a price never has three decimals, so there the language does not matter
const valueOf = (raw, kind, lang) => (raw == null ? null : kind === 'number' ? toNumber(raw, { lang }) : kind === 'price' ? toNumber(raw) : raw);
// the language a page says it is in; data for programs (JSON) writes its decimals with a point
const langOf = (html) => String(html).slice(0, 20000).match(/<html\b[^>]*?\slang\s*=\s*["']?([a-z]{2,3}(?:-[a-z0-9]+)*)/i)?.[1] || '';

// The fixed values and formulas, compiled once: a function row values → { name → number }
export function fixedFor(q) {
  const names = [...q.vars.map((v) => v.name), ...q.fixed.map((f) => f.name)];
  const ids = names.map((_, i) => `v${i}`);
  // your names in the formulas become v0, v1 … (names may have spaces and umlauts), longest first
  const order = names.map((n, i) => [n, i]).sort((a, b) => b[0].length - a[0].length);
  const prep = (src) => {
    let s = ` ${String(src).replace(/[·×]/g, '*').replace(/(\d),(\d)/g, '$1.$2')} `;
    for (const [n, i] of order) s = s.replace(new RegExp(`(^|[^\\wäöüÄÖÜß])${escapeRe(n)}(?=$|[^\\wäöüÄÖÜß])`, 'gi'), `$1v${i}`);
    return s.trim();
  };
  const fns = q.fixed.map((f) => { try { return compile(prep(f.value), ids); } catch (e) { return e; } });
  return {
    errors: Object.fromEntries(q.fixed.map((f, i) => [f.name, fns[i] instanceof Error ? String(fns[i].message || fns[i]) : ''])),
    run(values) {
      const vals = names.map((n, i) => (i < q.vars.length ? (typeof values[n] === 'number' ? values[n] : toNumber(values[n])) : null));
      const out = {};
      q.fixed.forEach((f, k) => {
        const fn = fns[k];
        let r = null;
        if (!(fn instanceof Error)) { try { r = fn(...vals.map((x) => (x == null ? NaN : x))); } catch { r = null; } }
        if (!Number.isFinite(r)) r = null;
        out[f.name] = r == null ? null : Math.round(r * 1e6) / 1e6;
        vals[q.vars.length + k] = r;
      });
      return out;
    },
  };
}

// The rows of one page
export function rowsOf(q, page, title, text, { offered = [], listed = [], lang = '', look = lookIn(q, title, text) } = {}) {
  if (!look) return null;
  const { found } = look;
  // 0.37.4: the price the shop states for its product (schema.org offers, meta tags) comes first for a price without
  // its own expression: it is the price of the product, not of a delivery, an accessory or an advertisement
  for (const v of q.vars) if (v.kind === 'price' && !v.expr && offered.length) found[v.name] = [...offered.map(String), ...found[v.name]];
  // 0.47.2: on a list of offers the prices of the product cards, not any number in the text; one row per offer
  // (with its title and address) when the query makes a row per hit, else the cheapest offer
  if (!offered.length && listed.length && q.vars.some((v) => v.kind === 'price' && !v.expr)) {
    const fixed = fixedFor(q);
    const one = (o, n) => {
      const values = {};
      for (const v of q.vars) values[v.name] = v.kind === 'price' && !v.expr ? o.price : valueOf(found[v.name]?.[0], v.kind, lang);
      return { page: q.rows === 'match' && o.url ? o.url : page, title: q.rows === 'match' ? o.title : `${title} · ${o.title}`.slice(0, 300), n, ok: false, values: { ...values, ...fixed.run(values) } };
    };
    return q.rows === 'match' ? listed.slice(0, 200).map(one) : [one(listed[0], 0)];
  }
  const fixed = fixedFor(q);
  const make = (pick, n) => {
    const values = {};
    for (const v of q.vars) values[v.name] = valueOf(pick(found[v.name]), v.kind, lang);
    return { page, title, n, ok: false, values: { ...values, ...fixed.run(values) } };
  };
  if (q.rows === 'match') {
    const count = Math.max(0, ...q.vars.map((v) => found[v.name].length));
    return Array.from({ length: Math.min(count, 200) }, (_, i) => make((l) => l[i], i));
  }
  if (!q.vars.some((v) => found[v.name].length)) return [];
  return [make((l) => l[0], 0)];
}
// 0.60.x: which column takes the price of the product: the one called price, else the only one; "Versand" keeps looking for
// its own word. Its own expression counts as before.
export const priceCol = (q) => { const l = q.vars.filter((v) => v.kind === 'price' && !v.expr); return l.find((v) => /preis|price|kost|cost|€/i.test(v.name)) || (l.length === 1 ? l[0] : null); };
// The rows of a page for a query with such a column, from what readOffers found
function offerRows(q, page, title, found, offers, lang) {
  const col = priceCol(q);
  const fixed = fixedFor(q);
  return offers.slice(0, 200).map((o, n) => {
    const values = {};
    for (const v of q.vars) values[v.name] = v === col ? o.price : valueOf(found[v.name]?.[0], v.kind, lang);
    const own = q.rows === 'match' && o.url;
    return { page: own ? o.url : page, title: q.rows === 'match' && o.name ? o.name : title, n, ok: false, read: cleanRead({ ...o, cur: o.currency }), values: { ...values, ...fixed.run(values) } };
  });
}
// rows that stand far away from the others: row → factor
export function oddRows(q) { const col = priceCol(q) || q.vars.find((v) => v.kind === 'price'); return col ? oddPrices(visibleRows(q), col.name) : new Map(); }
// what a price query looks for: your name, else the model words of its web search
export const wantedOf = (q, search = true) => (priceCol(q) ? productWanted(q, { search }) : null);
// a page left out: take it all the same (from the next fetch on it counts), or leave it out again
export async function takePage(id, url, take = true) {
  const q = await loadQuery(id);
  if (!q) return null;
  const list = (q.take || []).filter((u) => u !== url);
  const e = q.result?.errors.find((x) => x.url === url && x.read?.price);
  const col = priceCol(q);
  const next = { ...q, take: take ? [...list, url] : list };
  if (take && e && col) {
    const values = { ...Object.fromEntries(q.vars.map((v) => [v.name, null])), [col.name]: e.read.price };
    const row = { page: url, title: e.read.name || hostOf(url), n: 0, ok: false, ...(q.rows === 'history' ? { at: q.result.fetched } : {}), read: e.read, values };
    next.result = { ...q.result, rows: [...q.result.rows, row], errors: q.result.errors.filter((x) => x !== e) };
  }
  return saveQuery(recompute(next));
}

// never fetch this page again (the same as hiding its row)
export async function dropPage(id, url, drop = true) {
  const q = await loadQuery(id);
  return q && saveQuery({ ...q, hidden: drop ? [...new Set([...q.hidden, url])] : q.hidden.filter((k) => k !== url) });
}

// the values again after you changed fixed values or formulas (no fetching)
export function recompute(q) {
  if (!q.result) return q;
  const fixed = fixedFor(q);
  const names = new Set(q.vars.map((v) => v.name));
  const rows = q.result.rows.map((r) => {
    const base = Object.fromEntries(Object.entries(r.values).filter(([k]) => names.has(k)));
    return { ...r, values: { ...base, ...fixed.run(base) } };
  });
  return { ...q, result: { ...q.result, rows } };
}

// ------------------------------------------------------------------ fetching
const robots = new Map();   // host → rules (for this app session)
async function allowed(url, signal) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!robots.has(u.host)) {
    let rules = null;
    try {
      const r = await fetchPage(`${u.protocol}//${u.host}/robots.txt`, { signal });
      rules = parseRobots(new TextDecoder().decode(r.bytes));
    } catch { rules = null; }   // none, or unreachable: allowed
    robots.set(u.host, rules);
  }
  const rules = robots.get(u.host);
  return !rules || robotsAllows(rules.rules, u.pathname + u.search);
}
const pause = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('aborted')); }, { once: true }); });

// The addresses to look at: your pages, the hits of the search, and with depth 1 the links of those pages on their site
// 0.59.4: an address you typed is asked once more straight from this browser when the helper or the fetcher gets nothing
// (Open-Meteo turns away busy shared addresses like Cloudflare's, but lets any browser ask). A refusal stays a refusal.
const ALONE = { worker: '', token: '', helper: '', helperToken: '' };
const TRY_ALONE = new Set(['network', 'timeout', 'rate', 'helper', 'worker', 'helper-token', 'worker-token', 'helper-origin', 'worker-origin']);
async function getPage(url, { signal, own }) {
  try { return await fetchPage(url, { signal }); } catch (e) {
    if (!own || signal.aborted || !hasFetcher() || !TRY_ALONE.has(e?.code)) throw e;
    try { return await fetchPage(url, { signal, settings: ALONE }); } catch { throw e; }
  }
}

// 0.60.x: for a price, hits whose title is the product come first, then the unclear ones, a case or a set for it last, and no
// shop fills the list alone (a search is often half eBay); too few hits: a second page of the search
async function inOrder(q, hits, more) {
  const want = wantedOf(q);
  if (!want) return hits;
  let all = hits;
  if (all.length < q.where.max) { try { all = [...all, ...((await more(2)).results || [])]; } catch { /* the first page is enough */ } }
  const per = new Map();
  const rank = (x) => { const f = productFit(want, [x.title]); return f === 'ok' ? 0 : f === 'other' ? 1 : 2; };
  return all.filter((x) => !NOT_DATA.test(x.url)).map((x) => { const h = hostOf(x.url); const n = per.get(h) || 0; per.set(h, n + 1); return { x, k: rank(x) + (n >= 2 ? 3 : 0) }; }).sort((a, b) => a.k - b.k).map((e) => e.x);
}

async function startPages(q, { signal }) {
  const list = [...q.where.pages];
  // 0.40.4: no search of its own, but a name: the web is searched for the name (its first spelling, without regex signs)
  const words = q.where.search || (q.name?.text ? q.name.text.split('|')[0].replace(/[\\[\](){}?*+^$]/g, ' ').replace(/\s+/g, ' ').trim() : '');
  // 0.59.4: whether the helper can search is only known once it answered; right after the start nobody had asked it yet
  if (words) await helperReady();
  let searchFailed = !!words && !canWebSearch();
  if (words && canWebSearch()) {
    try {
      // looking for a price: the search asks for prices too ("Bambu Lab P2S" → "Bambu Lab P2S Preis")
      const wantsPrice = q.vars.some((v) => v.kind === 'price') && !/preis|price|kosten|€/i.test(words);
      const r = await webSearch(wantsPrice ? `${words} Preis` : words, { signal });
      for (const x of await inOrder(q, r.results || [], (page) => webSearch(`${words} Preis`, { signal, page }))) if (isUrl(x.url) && !list.includes(x.url)) list.push(x.url);
    } catch (e) { if (signal?.aborted) throw e; searchFailed = true; }
  }
  return { list: list.slice(0, q.where.max), searchFailed };
}

// pages that never hold the data you look for (0.37.4: the P2S query went to the privacy policy and the imprint)
const NOT_DATA = /\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:policies|policy|privacy|datenschutz|impressum|imprint|legal|agb|terms|tos|cookies?|login|signin|sign-in|register|account|konto|cart|warenkorb|checkout|kasse|contact|kontakt|jobs|karriere|careers|newsletter|help|hilfe|faq|support)(?:[/?#.-]|$)/i;

let running = null;   // { id, done, total, abort }
export const collectRunning = () => (running ? { id: running.id, done: running.done, total: running.total } : null);
export function stopQuery() { running?.abort.abort(); }

// Fetches, finds, works out and keeps the result in the query. onProgress({ done, total, url }).
// Returns the saved query; rows you confirmed before stay confirmed when their values did not change.
// auto: the schedule fetches; then nothing is written when nothing new came.
export async function runQuery(q0, { onProgress, auto = false } = {}) {
  if (running) throw new Error('busy');
  if (q0.fuel) return runFuel(q0);
  let q = auto ? q0 : await saveQuery(q0);
  const abort = new AbortController();
  const signal = abort.signal;
  running = { id: q.id, done: 0, total: 0, abort };
  tell();
  const rows = [];
  const errors = [];
  const seen = new Set();
  const read = new Set();   // pages that answered this time
  let pages = 0;
  let without = 0;
  let searchFailed = false;
  const now = new Date().toISOString();
  // a history keeps one row per page and fetch, with its time
  const stamp = (list) => (q.rows === 'history' ? list.slice(0, 1).map((r) => ({ ...r, at: now })) : list);
  try {
    const mine = new Set(q.where.pages);
    const start = await startPages(q, { signal });
    searchFailed = start.searchFailed;
    if (searchFailed && (q.where.search || !start.list.length)) errors.push({ url: '', code: 'search' });
    const queue = start.list.map((url) => ({ url, depth: 0 }));
    running.total = queue.length;
    while (queue.length && pages < q.where.max) {
      const { url, depth } = queue.shift();
      const key = url.replace(/#.*$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      if (q.hidden.includes(url) || q.hidden.includes(key)) continue;   // hidden by you: not fetched again
      onProgress?.({ done: pages, total: running.total, url });
      // 0.47.2 (ENTE 10.12.: "das Beispiel mit der Temperatur in Jena findet nichts"): robots.txt is for pages a crawler
      // finds by itself; an address you typed into the query is fetched like in a browser (Open-Meteo's API is closed
      // to crawlers in its robots.txt). Pages from the search and the links found on a page still ask robots.txt.
      if (!(depth === 0 && mine.has(url)) && !(await allowed(url, signal))) { errors.push({ url, code: 'robots' }); continue; }
      let page;
      try { page = await getPage(url, { signal, own: depth === 0 && mine.has(url) }); } catch (e) { if (signal.aborted) break; errors.push({ url, code: e?.code || 'network' }); continue; }
      pages += 1;
      running.done = pages;
      const ct = page.contentType || '';
      if (/pdf/.test(ct)) { errors.push({ url, code: 'pdf' }); continue; }
      const { decodeHtml, htmlToDoc } = await import('./reader-html.js');
      const html = decodeHtml(page.bytes, ct);
      // 0.37.4: plain text and JSON (an API, wttr.in) are read as they are
      if (/json|text\/plain|csv/.test(ct)) {
        let look;
        try { look = await findIn(q, hostOf(url), html); } catch (e) { errors.push({ url, code: e.code || 'expr' }); continue; }
        const got = rowsOf(q, url, hostOf(url), html, { look, lang: /json/.test(ct) ? 'en' : '' }); read.add(url); if (got) rows.push(...stamp(got)); else without += 1;
        if (queue.length) await pause(1000, signal);
        continue;
      }
      let doc = null;
      try { doc = await htmlToDoc(html, page.finalUrl || url); } catch { errors.push({ url, code: 'parse' }); continue; }
      const plain = plainOf(doc.markdown);
      let look;
      const col = priceCol(q);
      try { look = await findIn(q, doc.title || hostOf(url), plain); } catch (e) { errors.push({ url, code: e.code || 'expr' }); continue; }
      if (col) {
        // a page you typed is only checked against a name you typed, a hit of the search also against the search itself
        const typed = mine.has(url) || depth > 0;
        const taken = !!q.take?.includes(url);
        const want = taken ? null : productWanted(q, { search: !typed });
        const at = page.finalUrl || url;
        let { offers, aside, gate } = readOffers(html, at, want, { all: q.rows === 'match', cards: want ? listedOffers(html, at, '', (x) => productFit(want, [x]) === 'ok') : [] });
        if (gate) { pages -= 1; errors.push({ url, code: 'blocked' }); continue; }
        const { found } = look || await findIn({ ...q, name: { text: '', near: false } }, '', plain);
        // no product on a page you chose yourself: the word and the number after it, or a list, as before
        if (!offers.length && typed && !want && !aside?.product) {
          const cards = q.rows === 'match' ? listedOffers(html, at) : [];
          const m = found[col.name].length ? toNumber(found[col.name][0]) : null;
          offers = cards.length ? cards.map((c) => ({ ...c, name: c.title, src: 'list' })) : m > 0 ? [{ name: '', price: m, src: 'text' }] : [];
        }
        read.add(url);
        if (offers.length) rows.push(...stamp(offerRows(q, url, doc.title || hostOf(url), found, offers, langOf(html))).map((r) => (r.page === url ? r : { ...r, from: url })));
        else { without += 1; errors.push({ url, code: aside?.why || 'noprice', read: aside ? { ...aside, cur: aside.currency } : undefined }); }
        if (depth >= q.where.depth) { if (queue.length) await pause(1000, signal); continue; }
      }
      const got = col ? null : rowsOf(q, url, doc.title || hostOf(url), plain, { look, offered: offeredPrices(html), listed: listedOffers(html, page.finalUrl || url, q.name?.text || ''), lang: langOf(html) });
      read.add(url);
      if (got) rows.push(...stamp(got).map((r) => (r.page === url ? r : { ...r, from: url }))); else if (!col) without += 1;   // 0.40.4: the page does not name what you look for
      // depth 1: the links of this page on its own site (the whole site: a list at /liste links products at /p/…)
      if (depth < q.where.depth) {
        const scope = scopeFor(new URL(page.finalUrl || url));
        const dom = new DOMParser().parseFromString(html, 'text/html');
        for (const a of dom.querySelectorAll('a[href]')) {
          const next = normalizeLink(a.getAttribute('href'), page.finalUrl || url);
          if (!next || !sameSite(next, scope) || isPdfUrl(next) || skipByName(next) || NOT_DATA.test(next) || seen.has(next)) continue;
          if (queue.length + pages >= q.where.max * 2) break;
          queue.push({ url: next, depth: depth + 1 });
        }
        running.total = Math.min(q.where.max, pages + queue.length);
      }
      if (queue.length) await pause(1000, signal);
    }
  } finally {
    running = null;
  }
  // two kinds of money in one column cannot be compared: the kind most pages use stays, the others are listed with their price
  const curs = rows.map((r) => r.read?.cur).filter(Boolean);
  const cur = curs.sort((a, b) => curs.filter((x) => x === b).length - curs.filter((x) => x === a).length)[0];
  if (cur) for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]; if (r.read?.cur && r.read.cur !== cur && !q.take?.includes(r.page)) { rows.splice(i, 1); without += 1; errors.push({ url: r.page, code: 'money', read: { ...r.read, price: r.values[priceCol(q).name] } }); } }
  // 0.56.1: what you changed while it ran counts (hidden, confirmed, deleted rows, a new schedule); before, the end wrote
  // the state of the start over it, and a query you had deleted came back
  cache = null;
  const at = await loadQuery(q.id);
  if (!at) { tell(); return null; }
  const had = new Set((q.result?.rows || []).map((r) => `${rowKey(q, r)}#${r.n}`));
  const still = new Set((at.result?.rows || []).map((r) => `${rowKey(at, r)}#${r.n}`));
  if (q.rows !== 'history') for (let i = rows.length - 1; i >= 0; i--) { const k = `${rowKey(q, rows[i])}#${rows[i].n}`; if (had.has(k) && !still.has(k)) rows.splice(i, 1); }
  q = at;
  // confirmed rows stay confirmed when nothing changed
  const before = new Map((q.result?.rows || []).filter((r) => r.ok).map((r) => [`${r.page}#${r.n}`, JSON.stringify(r.values)]));
  for (const r of rows) if (before.get(`${r.page}#${r.n}`) === JSON.stringify(r.values)) r.ok = true;
  // a history: the rows of earlier fetches stay as they were, the new ones come after them
  // rows you hid stay in the result as they were (not fetched again), so "show" can bring them back
  // 0.56.1: a page that did not answer this time (no network, too many requests, stopped by you) keeps its rows and what
  // you confirmed; only an answer replaces them. With links or a search in between the pages behind them count too.
  const failed = new Set(errors.map((e) => e.url));
  const lost = (r) => {
    const from = r.from || r.page;
    if (read.has(from)) return false;
    return failed.has(from) || signal.aborted || searchFailed || errors.some((e) => hostOf(e.url) === hostOf(from) && (q.where.depth || q.rows === 'match'));
  };
  const kept = q.rows === 'history' ? (q.result?.rows || []).filter((r) => r.at)
    : (q.result?.rows || []).filter((r) => (isHidden(q, r) || lost(r)) && !rows.some((x) => rowKey(q, x) === rowKey(q, r)));
  const missing = {};
  const byPage = new Map();
  for (const r of rows) byPage.set(r.page, [...(byPage.get(r.page) || []), r]);
  for (const v of q.vars) missing[v.name] = [...byPage.values()].filter((list) => list.every((r) => r.values[v.name] == null)).length + Math.max(0, pages - without - byPage.size);
  const next = recompute({ ...q, result: { fetched: now, rows: [...kept, ...rows].slice(-HISTORY_MAX), pages, missing, errors, without } });
  const plain = (x) => JSON.stringify({ ...cleanResult(x), fetched: '' });
  if (auto && q.result && plain(next.result) === plain(q.result)) { noteLook(q.id, now); cache = null; q = await loadQuery(q.id); } else q = await saveQuery(next);
  tell();
  return q;
}

// fuel prices: one request for all stations, one line in the history
async function runFuel(q) {
  let added = false;
  let note = '';
  running = { id: q.id, done: 0, total: 1, abort: new AbortController() };
  tell();
  try { const got = await pricesNow(q.fuel.stations, q.fuel.place); note = got.note || ''; added = (await exists(`${KNOWLEDGE}/${fileOf(q.id)}`)) && await keepMeasurement(q.id, got); } finally { running = null; cache = null; await listQueries(); tell(); }
  const now = await loadQuery(q.id);
  return now && { ...now, added, note };
}

// prices the open list knows already, for the stations just ticked: { time, prices }, no request
export async function keepPrices(id, got) {
  if (!got.prices.size || !(await exists(`${KNOWLEDGE}/${fileOf(id)}`))) return false;
  const added = await keepMeasurement(id, got);
  if (added) { cache = null; await listQueries(); tell(); }
  return added;
}

// ------------------------------------------------------------------ hiding and deleting (0.37.5)
// ENTE: "Bei den Cards hätte ich gerne die Möglichkeit, gewisse Produkte auszublenden oder zu löschen, zum Beispiel
// wenn das gar nichts damit zu tun hatte." Hiding remembers the row's key in the query: a page (one row per page,
// history) or a page and the hit's name (one row per hit); a hidden page is not fetched again. Deleting takes one
// row out of the result now (a wrong measurement); the next fetch may bring the page back.
export function rowKey(q, row) {
  if (q.rows !== 'match') return row.page;
  const label = q.vars.find((v) => v.kind === 'text')?.name;
  const name = label && row.values?.[label];
  return `${row.page}#${name ? String(name).trim().toLowerCase().slice(0, 120) : row.n}`;
}
export const isHidden = (q, row) => (q.hidden || []).includes(rowKey(q, row)) || (q.hidden || []).includes(row.page);
export const visibleRows = (q) => (q.result?.rows || []).filter((r) => !isHidden(q, r));
export async function hideRow(id, row, hide = true) {
  const q = await loadQuery(id);
  if (!q) return null;
  const key = rowKey(q, row);
  const hidden = hide ? [...new Set([...q.hidden, key])] : q.hidden.filter((k) => k !== key && k !== row.page);
  return saveQuery({ ...q, hidden });
}
export async function deleteRow(id, index) {
  const q = await loadQuery(id);
  if (!q?.result?.rows[index]) return null;
  const rows = q.result.rows.slice();
  const [gone] = rows.splice(index, 1);
  return { q: await saveQuery({ ...q, result: { ...q.result, rows } }), gone, index };
}
export async function restoreRow(id, index, row) {
  const q = await loadQuery(id);
  if (!q?.result) return null;
  const rows = q.result.rows.slice();
  rows.splice(Math.min(index, rows.length), 0, row);
  return saveQuery({ ...q, result: { ...q.result, rows } });
}

// confirm one row (or all with index -1), or take one out
export async function confirmRows(id, index = -1, ok = true) {
  const q = await loadQuery(id);
  if (!q?.result) return null;
  const rows = q.result.rows.map((r, i) => (index < 0 || i === index ? { ...r, ok } : r));
  return saveQuery({ ...q, result: { ...q.result, rows } });
}

// ------------------------------------------------------------------ fetching again by itself
export const dueAt = (q) => (q.every === 'off' || !EVERY_MS[q.every] ? Infinity : (Date.parse(q.result?.fetched || '') || 0) + EVERY_MS[q.every] - (q.fuel ? 5 * 60e3 : 0));   // looked at every ten minutes: fuel prices keep to the hour
let timer = 0;
// Called once when the app starts (shell.js); looks every ten minutes, one query at a time, only online and with a
// knowledge that is there already (a fresh device first clones).
export function startCollectSchedule() {
  if (timer) return;
  // a sync may have brought queries from another device
  onNodesChange((paths) => { if (paths === null || paths.some((p) => p.startsWith(`${DIR}/`))) forgetQueries(); });
  const look = async () => {
    if (running || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    if (!(await exists(`${KNOWLEDGE}/.git`))) return;
    const due = (await listQueries({ fresh: true })).filter((q) => dueAt(q) <= Date.now() && (q.fuel ? q.fuel.stations.length && canFuel() : q.vars.length && (q.where.pages.length || q.where.search)));
    if (due[0]?.fuel) {
      const ms = offRound();
      if (ms) { await new Promise((ok) => setTimeout(ok, ms)); due[0] = await loadQuery(due[0].id); if (!due[0] || running || dueAt(due[0]) > Date.now()) return; }
    }
    if (due.length) { try { await runQuery(due[0], { auto: true }); } catch (e) { console.warn('Collect', e); } }
  };
  timer = setInterval(look, 10 * 60e3);
  setTimeout(look, 30e3);
}

// ------------------------------------------------------------------ as a table for a note (Archiv later)
export function tableMarkdown(q) {
  const cols = [...q.vars.map((v) => v.name), ...q.fixed.map((f) => f.name)];
  const cell = (v) => (v == null ? '' : String(typeof v === 'number' ? String(v).replace('.', ',') : v).replace(/\|/g, '\\|'));
  const lines = [`| ${[...cols, 'Seite'].join(' | ')} |`, `| ${[...cols, ''].map(() => '---').join(' | ')} |`];
  const odd = oddRows(q);   // "(?)": far away from the others
  for (const r of visibleRows(q)) lines.push(`| ${cols.map((c) => cell(r.values[c])).join(' | ')}${odd.has(r) ? ' (?)' : ''} | [${hostOf(r.page)}](${r.page}) |`);
  return lines.join('\n');
}

// ------------------------------------------------------------------ examples (0.37.4)
// ENTE: "In Research in collect data die Beispiele sind nicht ausgefüllt" – a tap on an example now brings the whole
// query (where, what, how the rows go, how often), not just its title. The labels are research.ex.collect in
// strings.json, in this order.
export const EXAMPLES = [
  // a price over time: the lowest price at two price comparisons and the shop itself, once a day
  { title: 'Preisverlauf Bambu Lab P2S',
    where: { pages: ['https://geizhals.de/bambu-lab-p2s-a3628286.html', 'https://www.billiger.de/products/5430193875-bambu-lab-p2s', 'https://eu.store.bambulab.com/de/products/p2s'], search: '', depth: 0, max: 3 },
    vars: [{ name: 'Preis', kind: 'price', expr: '' }], fixed: [], rows: 'history', every: 'daily' },
  // prices from a search, with a formula
  { title: 'Preise von ESP32-Boards',
    where: { pages: ['https://www.reichelt.de/de/de/shop/produkt/entwicklungsboard_esp32-wroom-32e-341303'], search: 'ESP32-DevKitC V4 kaufen', depth: 0, max: 20 },
    // the board of Espressif by its names: with the module 32D, today 32E (Reichelt says so only in its part number); not 32U, VE, S3
    name: { text: 'ESP32-DevKitC V4 | ESP32-DevKitC-32E | ESP32-DevKitC-32D | ESP32-DevKitC', near: false },
    vars: [{ name: 'Preis', kind: 'price', expr: '' }], fixed: [{ name: 'Menge', value: '3' }, { name: 'Gesamt', value: 'Menge · Preis' }], rows: 'page', every: 'off' },
  // a measurement over time from an open interface (Open-Meteo, no key): the temperature in Jena every hour,
  // to compare with your measuring node later
  { title: 'Temperatur in Jena',
    where: { pages: ['https://api.open-meteo.com/v1/forecast?latitude=50.93&longitude=11.59&current=temperature_2m,relative_humidity_2m'], search: '', depth: 0, max: 1 },
    vars: [{ name: 'Temperatur', kind: 'number', expr: '"temperature_2m":\\s*(-?\\d+(?:\\.\\d+)?)' }, { name: 'Luftfeuchte', kind: 'number', expr: '"relative_humidity_2m":\\s*(\\d+(?:\\.\\d+)?)' }],
    fixed: [], rows: 'history', every: 'hourly' },
];

// 0.59.4: a query under the title of an example that can never find anything any more: no variables, no pages, its page
// hidden with nothing left to show, or the page answers and your expression fits nowhere (ENTE's had a whole piece of the
// answer with its clock time in it). Returns it filled up from the example (rows and schedule kept) for Loom to OFFER;
// null when all is well. Nothing is changed by itself.
const OLD_ESP32 = 'ESP32 DevKitC V4 Board kaufen';
export function mendExample(q) {
  const x = EXAMPLES.find((e) => e.title === q.title);
  if (!x || q.fuel) return null;
  // the ESP32 example of before had no product name, so any board, case or set counted: the new one is offered
  if (x.name && q.where.search === OLD_ESP32 && !q.name.text) return cleanQuery({ ...q, where: x.where, name: x.name });
  const nothing = !visibleRows(q).length;
  const noWhere = !q.where.pages.length && !q.where.search;
  const shut = nothing && x.where.pages.length > 0 && x.where.pages.every((u) => q.hidden.includes(u));
  const own = JSON.stringify(cleanQuery(q).vars) !== JSON.stringify(cleanQuery(x).vars);
  // 0.59.9: old values in the table hid the offer: now the last fetch counts. Pages answered, and no variable was on any of them
  const last = q.result;
  const read = last ? last.pages - last.without : 0;
  const silent = read > 0 && q.vars.every((v) => (last.missing[v.name] || 0) >= read);
  const deaf = !q.vars.length || (own && ((nothing && last?.pages > 0) || silent));
  if (!deaf && !noWhere && !shut) return null;
  // values you have stay: their column (recompute() drops what has no variable), and the history they stand in
  const names = new Set([...x.vars, ...x.fixed].map((v) => v.name));
  const old = q.vars.filter((v) => !names.has(v.name) && last?.rows.some((r) => r.values[v.name] != null));
  const rows = q.rows === 'history' && last?.rows.length ? 'history' : x.rows;
  const dated = deaf && rows === 'history' && last ? { result: { ...last, rows: last.rows.map((r) => (r.at ? r : { ...r, at: last.fetched })) } } : {};
  return cleanQuery({
    ...q,
    ...dated,
    where: noWhere ? x.where : q.where,
    ...(deaf ? { vars: [...x.vars, ...old], fixed: q.fixed.length ? q.fixed : x.fixed, rows } : {}),
    hidden: shut ? q.hidden.filter((u) => !x.where.pages.includes(u)) : q.hidden,
  });
}

// ------------------------------------------------------------------ collectors (0.59.1)
// ENTE: "nicht einfach Beispiele, sondern schon ein bisschen mehr": a collector is a small tool with a window of its own that nobody could
// put together from pages and expressions. research-view.js shows them before the examples; the texts are
// collect.own.<id> and collect.own.<id>.s. `is` finds the queries made from it, so a tap opens the one you have.
export const COLLECTORS = [
  { id: 'fuel', icon: 'history', is: (q) => !!q.fuel, preset: { title: '', fuel: { place: 'Jena' }, every: 'hourly' } },
];
