// Fuel prices for "Daten sammeln" (0.59.0, ENTE: "eine Vorlage, dass ich das für jede Tankstelle machen kann, wie ich
// will, wo ich gerade bin"): the stations around a place, and the prices of those you picked, once an hour.
//
//   source    Tankerkönig (creativecommons.tankerkoenig.de), free with a key of your own; it passes on what the
//             stations must report to the state (MTS-K). The browser may ask it directly, no fetcher or helper needed.
//             Its rules: one request a minute, 25 km around, ten stations at once, the data not handed on.
//             0.59.3, without a key: the town pages of benzinpreis-aktuell.de, which shows the same reports of the MTS-K
//             under the same station ids, so the history goes on when the key comes. Three pages a town (E5, E10,
//             diesel), read through your fetcher or Mac helper; its robots.txt is kept to. By town, no radius.
//   key       research.tankKey, on this device only; never in a query, never in your knowledge
//   query     data/<id>.json like any other, with `fuel`: { place, rad, type, stations: [{ id, brand, street, place, c }] }
//             (c is the colour of its line). Your own position is used once for the search and never written down.
//   history   data/<id>/<monday>.csv, one short line a measurement, one file a week: a year stays small, and two
//             devices' lines merge as a set (merge.js)
//               2026-12-29T12:03Z 635b10ae=2029/1969/2159 ad0c27c2=-
//             time (UTC), then per station E5/E10/diesel in tenths of a cent; "-" when it was closed
//
// For Python readers: `prices` below is a dict station → { e5, e10, diesel } in euros, a missing price is None.
import { KNOWLEDGE, editFile, listTree, readText, removeFile } from './storage.js';
import { noteChange } from './sync.js';
import { loadPref, savePref } from './prefs.js';
import { fetchPage, hasFetcher } from './research.js';
import { parseRobots, robotsAllows } from './crawl.js';

export const TYPES = ['e10', 'e5', 'diesel'];
export const RADII = [3, 7, 12, 25];
export const MAX_STATIONS = 6;      // more lines cannot be told apart
const ORDER = ['e5', 'e10', 'diesel'];   // in the file
const API = 'https://creativecommons.tankerkoenig.de/json/';
const GAP = 61e3;
const KEY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const WEEK = /^(\d{4}-\d\d-\d\d)\.csv$/;
const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export class FuelError extends Error { constructor(code, secs = 0, more = {}) { super(code); this.code = code; this.secs = secs; Object.assign(this, more); } }
export const fuelKey = () => String(loadPref('research.tankKey', '') || '').trim();
export const isFuelKey = (k) => KEY.test(String(k || '').trim());
export const canFuel = () => isFuelKey(fuelKey()) || hasFetcher();

export function cleanFuel(f) {
  const seen = new Set();
  const used = new Set();
  const stations = [];
  for (const s of Array.isArray(f?.stations) ? f.stations : []) {
    const id = String(s?.id || '').toLowerCase();
    if (!KEY.test(id) || seen.has(id) || stations.length >= MAX_STATIONS) continue;
    seen.add(id);
    let c = Number.isInteger(s.c) && s.c >= 0 && s.c < MAX_STATIONS ? s.c : -1;
    if (c < 0 || used.has(c)) for (c = 0; used.has(c);) c++;
    used.add(c);
    stations.push({ id, brand: str(s.brand, 60), street: str(s.street, 100), place: str(s.place, 60), ...(/^[a-z0-9-]{1,60}$/.test(s.town || '') ? { town: s.town } : {}), c });
  }
  return { place: str(f?.place, 80), rad: RADII.includes(f?.rad) ? f.rad : 7, type: TYPES.includes(f?.type) ? f.type : 'e10', stations };
}

// "CAMBURGER STR." → "Camburger Str.", "ARAL" → "Aral"; JET and HEM are names
const calm = (s) => (s === s.toUpperCase() && s.length > 3 ? s.toLowerCase().replace(/(^|[\s\-(/])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);
const price = (v) => (typeof v === 'number' && v > 0.2 && v < 9 ? v : null);
const pricesOf = (x) => (ORDER.some((k) => price(x?.[k]) != null) ? Object.fromEntries(ORDER.map((k) => [k, price(x[k])])) : null);

// ------------------------------------------------------------------ asking
async function json(url, signal) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new FuelError('offline');
  let r;
  try { r = await fetch(url, { signal: signal || AbortSignal.timeout(20e3), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); } catch { throw new FuelError('network'); }
  const body = await r.json().catch(() => null);
  if (r.status === 429) throw new FuelError('busy');
  if (!body) throw new FuelError('network');
  return body;
}
// one request a minute, also when the window was opened again in between
let asking = false;
async function ask(path, params) {
  const key = fuelKey();
  if (!isFuelKey(key)) throw new FuelError('key');
  const left = Number(loadPref('research.tankAsked', 0)) + GAP - Date.now();
  if (asking || (left > 0 && left <= GAP)) throw new FuelError('wait', Math.max(1, Math.ceil(left / 1000)));
  asking = true;
  try {
    savePref('research.tankAsked', Date.now());
    const body = await json(`${API}${path}?${new URLSearchParams({ ...params, apikey: key })}`);
    if (body.ok !== true) throw new FuelError(/key/i.test(String(body.message || '')) ? 'badkey' : 'busy');
    return body;
  } finally { asking = false; }
}

// The connection test in the settings: what Tankerkönig says to the key, with one request that counts like any other.
// { code, secs }: ok, none (no key), format, badkey, wait (its minute is not over: nothing was asked), else no answer
export async function testFuelKey() {
  if (!isFuelKey(fuelKey())) return { code: fuelKey() ? 'format' : 'none' };
  try { await ask('list.php', { lat: '50.9270', lng: '11.5860', rad: 1, type: 'all', sort: 'dist' }); return { code: 'ok' }; } catch (e) { return { code: e?.code || 'network', secs: e?.secs || 0 }; }
}

// Towns of that name in Germany: [{ name, region, lat, lng }] (Open-Meteo, no key)
export async function findPlace(name) {
  const r = await json(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: 6, language: 'de', countryCode: 'DE' })}`);
  const list = (Array.isArray(r.results) ? r.results : []).filter((x) => Number.isFinite(x?.latitude) && Number.isFinite(x?.longitude))
    .map((x) => ({ name: str(x.name, 60), region: [x.admin3 || x.admin2, x.admin1].map((y) => str(y, 40)).filter(Boolean).join(', '), lat: x.latitude, lng: x.longitude }));
  const exact = list.filter((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  return exact.length ? exact : list;
}

// All stations within 25 km, the nearest first; the radius and the brand are chosen in the window without asking again.
let last = null;   // { lat, lng, time, stations }: in memory only
export async function nearby(lat, lng) {
  const near = (a, b) => Math.abs(a - b) < 0.003;
  if (last && near(last.lat, lat) && near(last.lng, lng) && Date.now() - last.time < 10 * 60e3) return last;
  const body = await ask('list.php', { lat: lat.toFixed(4), lng: lng.toFixed(4), rad: 25, type: 'all', sort: 'dist' });
  const stations = (Array.isArray(body.stations) ? body.stations : []).filter((s) => KEY.test(s?.id || '')).map((s) => ({
    id: s.id.toLowerCase(), brand: calm(str(s.brand, 60) || str(s.name, 60)), street: calm([str(s.street, 80), str(s.houseNumber, 12)].filter(Boolean).join(' ')), place: calm(str(s.place, 60)),
    dist: Number(s.dist) || 0, open: s.isOpen !== false, prices: s.isOpen === false ? null : pricesOf(s),
  })).sort((a, b) => a.dist - b.dist);
  last = { lat, lng, time: Date.now(), stations };
  return last;
}

// ------------------------------------------------------------------ without a key: the pages of a town
const SITE = 'https://www.benzinpreis-aktuell.de';
const PAGES = { e5: 'benzinpreise', e10: 'e10preise', diesel: 'dieselpreise' };
// Towns in Thuringia that have a page (checked 30.12.2026): for "where I am" and for a village without one.
const TOWNS = [['Jena', 50.93, 11.59], ['Weimar', 50.98, 11.33], ['Erfurt', 50.98, 11.03], ['Gera', 50.88, 12.08], ['Apolda', 51.02, 11.51], ['Eisenberg', 50.97, 11.9], ['Hermsdorf', 50.89, 11.86],
  ['Rudolstadt', 50.72, 11.34], ['Saalfeld', 50.65, 11.36, 'saalfeldsaale'], ['Bad Berka', 50.9, 11.28], ['Altenburg', 50.99, 12.43], ['Greiz', 50.66, 12.2], ['Ilmenau', 50.69, 10.91], ['Gotha', 50.95, 10.7],
  ['Eisenach', 50.98, 10.32], ['Bad Salzungen', 50.81, 10.23], ['Schmalkalden', 50.72, 10.45], ['Meiningen', 50.57, 10.42], ['Suhl', 50.61, 10.69], ['Bad Langensalza', 51.11, 10.65], ['Mühlhausen', 51.21, 10.45, 'muehlhausenthueringen'],
  ['Nordhausen', 51.5, 10.79], ['Bleicherode', 51.44, 10.57], ['Sondershausen', 51.37, 10.87]];
const slugOf = (name) => TOWNS.find((x) => x[0].toLowerCase() === name.trim().toLowerCase())?.[3]
  || name.trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// the nearest of them within 40 km: { name, km } or null
export function townNear(lat, lng) {
  const km = ([, a, b]) => Math.hypot((a - lat) * 111.2, (b - lng) * 111.2 * Math.cos((lat * Math.PI) / 180));
  const best = TOWNS.reduce((a, b) => (km(b) < km(a) ? b : a));
  return km(best) <= 40 ? { name: best[0], km: Math.round(km(best)) } : null;
}
let rules = null;
async function pageOf(path) {
  if (!rules) {
    // no robots.txt: allowed; not reachable: the page itself will say so
    try { rules = parseRobots(new TextDecoder().decode((await fetchPage(`${SITE}/robots.txt`)).bytes)).rules; } catch (e) { if (e?.code === 'not-found') rules = []; else throw e; }
  }
  if (!robotsAllows(rules, path)) throw new FuelError('blocked');
  return new DOMParser().parseFromString(new TextDecoder().decode((await fetchPage(`${SITE}${path}`)).bytes), 'text/html');
}
const pagesHere = new Map();   // town → { time, town, stations }: in memory only
export async function townStations(name, town = slugOf(name)) {
  const had = pagesHere.get(town);
  if (had && Date.now() - had.time < 3 * 60e3) return had;
  const all = new Map();
  try {
    for (const k of ORDER) {
      const doc = await pageOf(`/${PAGES[k]}-${town}-heute`);
      const found = doc.querySelectorAll('[id^="station-"][data-mid]');
      if (!found.length) throw new FuelError('nopage');
      for (const e of found) {
        const id = String(e.dataset.mid).toLowerCase();
        if (!KEY.test(id)) continue;
        if (!all.has(id)) {
          const title = str(e.querySelector('strong')?.textContent, 120);
          const [, b, p] = title.match(/^(.*?) Tankstelle (.*)$/) || [null, title, ''];
          all.set(id, { id, town, brand: calm(str(b, 60)), street: calm(str(e.querySelector('strong')?.nextElementSibling?.nextSibling?.textContent, 100)), place: str(p, 60), raw: {} });
        }
        // "1.80" and a raised "9"; closed, or not sold there: "-,--"
        const m = str(e.querySelector('.ns_price')?.textContent, 20).replace(/\s/g, '').match(/^(\d)[.,](\d{3})$/);
        all.get(id).raw[k] = m ? Number(`${m[1]}.${m[2]}`) : null;
      }
    }
  } catch (e) {
    if (e instanceof FuelError && e.code === 'nopage') throw e;
    throw new FuelError('none', 0, { why: e?.code || 'network', status: e?.status || '' });
  }
  if (!all.size) throw new FuelError('nopage');
  const got = { time: Date.now(), town, stations: [...all.values()].map(({ raw, ...s }) => ({ ...s, prices: pricesOf(raw) })).sort((a, b) => a.brand.localeCompare(b.brand) || a.street.localeCompare(b.street)) };
  pagesHere.set(town, got);
  return got;
}
async function pricesFromPages(stations, place) {
  const prices = new Map();
  for (const town of new Set(stations.map((s) => s.town || slugOf(place)))) for (const s of (await townStations('', town)).stations) if (stations.some((x) => x.id === s.id)) prices.set(s.id, s.prices);
  if (!prices.size) throw new FuelError('nopage');
  return { time: Date.now(), prices };
}

// The prices of these stations now: { time, prices: Map id → { e5, e10, diesel } or null (closed) }
// With a key Tankerkönig is asked, and the pages only when it does not answer; `note` is what was wrong with it.
export async function pricesNow(stations, place = '') {
  if (!isFuelKey(fuelKey())) return pricesFromPages(stations, place);
  try { return await pricesByKey(stations.map((s) => s.id)); } catch (e) {
    if (!['badkey', 'busy', 'network'].includes(e?.code) || !hasFetcher()) throw e;
    try { return { ...(await pricesFromPages(stations, place)), note: e.code }; } catch { throw e; }
  }
}
async function pricesByKey(ids) {
  // the list you just opened has them already
  if (last && Date.now() - last.time < 3 * 60e3 && ids.every((id) => last.stations.some((s) => s.id === id))) {
    return { time: last.time, prices: new Map(ids.map((id) => [id, last.stations.find((s) => s.id === id).prices])) };
  }
  const body = await ask('prices.php', { ids: ids.join(',') });
  return { time: Date.now(), prices: new Map(ids.map((id) => { const x = body.prices?.[id]; return [id, x?.status === 'open' ? pricesOf(x) : null]; })) };
}

// Tankerkönig asks what runs by itself not to come at round times, when everybody else does: how long to wait (ms) so
// that the minute is none of :00, :05, :10 … A random wait, so two devices do not come together either.
export const offRound = (now = Date.now()) => (new Date(now).getMinutes() % 5 ? 0 : 61e3 + Math.random() * 119e3);

// ------------------------------------------------------------------ the history
// Eight signs for a station in the file. Random ids: their first eight. Older ids were counted up on one computer and
// begin alike (0.59.3: every "005056ba…"), so for those a checksum (FNV-1a) of the whole id.
const short = (id) => (id[14] === '4' ? id.slice(0, 8) : [...id].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(16).padStart(8, '0'));
export function weekOf(ms) { const d = new Date(ms); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
export const lineOf = (ms, prices) => [`${new Date(ms).toISOString().slice(0, 16)}Z`, ...[...prices].map(([id, p]) => `${short(id)}=${p ? ORDER.map((k) => (p[k] == null ? '' : Math.round(p[k] * 1000))).join('/') : '-'}`)].join(' ');
export function parseLines(text) {
  const out = [];
  for (const l of String(text).split(/\r?\n/)) {
    const [at, ...cells] = l.trim().split(' ');
    const time = /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(at) ? Date.parse(at) : NaN;
    if (!Number.isFinite(time)) continue;
    const prices = {};
    for (const c of cells) {
      const m = c.match(/^([0-9a-f]{8})=(?:-|(\d*)\/(\d*)\/(\d*))$/);
      if (m) prices[m[1]] = m[2] == null ? null : Object.fromEntries(ORDER.map((k, i) => [k, m[i + 2] ? Number(m[i + 2]) / 1000 : null]));
    }
    out.push({ time, prices });
  }
  return out.sort((a, b) => a.time - b.time);
}
const dirOf = (id) => `data/${id}`;
// `files`: the paths under data/ when the caller has just listed them (listQueries)
async function weeksOf(id, files) {
  const list = files ? files.filter((p) => p.startsWith(`${id}/`)).map((p) => p.slice(id.length + 1))
    : (await listTree(`${KNOWLEDGE}/${dirOf(id)}`).catch(() => [])).filter((f) => f.type === 'file').map((f) => f.path);
  return list.filter((n) => WEEK.test(n)).sort();
}
// A minute that has a line already keeps what stands there and takes on the stations it lacks: those you ticked since.
export async function keepMeasurement(id, { time, prices }) {
  const file = `${dirOf(id)}/${weekOf(time)}.csv`;
  const [at, ...cells] = lineOf(time, prices).split(' ');
  const r = await editFile(`${KNOWLEDGE}/${file}`, (now) => {
    const lines = (now || '').split('\n').filter((l) => l.trim());
    const same = lines.map((l, i) => (l.split(' ')[0] === at ? i : -1)).filter((i) => i >= 0);   // two devices may each have one
    const had = new Set(same.flatMap((i) => lines[i].trim().split(' ').slice(1).map((c) => c.split('=')[0])));
    const more = cells.filter((c) => !had.has(c.split('=')[0]));
    if (!more.length) return null;
    if (same.length) lines[same[0]] = [lines[same[0]].trim(), ...more].join(' '); else lines.push([at, ...more].join(' '));
    return `${lines.join('\n')}\n`;
  });
  if (r.changed) await noteChange(file, r.had ? 'edited' : 'added');
  return r.changed;
}
// measurements since a time: [{ time, station id → prices }]
export async function historyOf(id, since = 0) {
  const from = since ? weekOf(since) : '';
  const out = [];
  for (const n of await weeksOf(id)) if (n.slice(0, 10) >= from) out.push(...parseLines(await readText(`${KNOWLEDGE}/${dirOf(id)}/${n}`).catch(() => '')));
  return out.filter((m) => m.time >= since).sort((a, b) => a.time - b.time);
}
export const keyOf = short;   // the name of a station in the weekly files
export const priceIn = (m, stationId) => m.prices[short(stationId)];
export async function lastMeasured(id, files) {
  const n = (await weeksOf(id, files)).pop();
  const all = n ? parseLines(await readText(`${KNOWLEDGE}/${dirOf(id)}/${n}`).catch(() => '')) : [];
  return all.length ? new Date(all[all.length - 1].time).toISOString() : '';
}
export async function dropHistory(id) {
  for (const n of await weeksOf(id)) { await removeFile(`${KNOWLEDGE}/${dirOf(id)}/${n}`); await noteChange(`${dirOf(id)}/${n}`, 'removed'); }
}
