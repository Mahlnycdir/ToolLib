// The nLab (0.51.0, https://ncatlab.org): definitions, theorems and proofs of mathematics as a source of the research.
// This file knows its addresses, finds pages by their name and reads its full text search; reader-nlab.js turns a page
// into the text of the reader.
// Since 12/2026 the site asks every visitor "are you a robot?" and answers programs with 403. Loom does not go around
// that: it reads the copy the nLab itself publishes for programs (github.com/ncatlab/nlab-content-html). The browser may
// read it directly, so no Mac helper and no fetcher is needed.
//   names      the copy has folders with numbers; vendor/nlab/pages.txt (tools/nlab-index) says which name is which
//              number, all redirects included. Every search by title runs on this device, without a request
//   new pages  a name the list does not know: at most once a day Loom asks the copy for the numbers after the last one
//   full text  /nlab/search, which the robots.txt of the nLab closes to programs: only when YOU press the button for
//              it, one request per press, never by itself (not by the learning search, not by a helper)
import { titleTokens } from './research-merge.js';

const SHOW = 'https://ncatlab.org/nlab/show/';
const COPY = 'https://raw.githubusercontent.com/ncatlab/nlab-content-html/master/pages/';
export const NLAB_TEST = `${COPY}1/0/0/0/1/name`;   // the smallest file of the copy, for the connection test
export const NLAB_AT = '2026-12-19';   // the state of vendor/nlab/pages.txt; raise it with every new list
const STORE = 'loom-nlab';   // a cache of its own, so an update of Loom keeps it
const DAY = 24 * 3600 * 1000;

// ------------------------------------------------------------------ addresses
// "https://ncatlab.org/nlab/show/monoidal+category#x" -> "monoidal category"; '' for everything else (files, diffs, print)
export function nlabTitle(url) {
  const m = String(url || '').match(/^https?:\/\/(?:www\.)?ncatlab\.org\/nlab\/show\/([^/?#]+)\/?(?:[?#]|$)/i);
  if (!m) return '';
  try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim(); } catch { return ''; }
}
// one address per page, however the link to it was written
export const nlabUrl = (title) => SHOW + encodeURIComponent(String(title).trim()).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
// the full text search as you see it in the browser
export const nlabSearchUrl = (query) => `https://ncatlab.org/nlab/search?query=${encodeURIComponent(String(query).trim())}`;
// page 10374 is pages/4/7/3/0/10374/ in the copy: the last four digits, backwards
export const nlabCopyUrl = (id, file = 'content.html') => `${COPY}${[...String(id).padStart(4, '0')].reverse().slice(0, 4).join('/')}/${id}/${file}`;

// ------------------------------------------------------------------ titles
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, ' ').trim();

// The pages an answer of the nLab lists; the old versions kept as "… > history" and the
// menus ("… - contents") are no pages to read.
const readable = (title) => !/ > history$| - contents$/.test(title);
export function nlabLinks(html) {
  const out = [];
  for (const m of String(html).matchAll(/<li>\s*<a href="\/nlab\/show\/[^"/?#]+"[^>]*>([\s\S]*?)<\/a>/g)) {
    const title = text(m[1]);
    if (title && readable(title)) out.push(title);
  }
  return out;
}

// ------------------------------------------------------------------ names and numbers
// "Ward–Takahashi Identity" and "ward-takahashi identity": only asked when the name as written is not there
const loose = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\s_]+/g, ' ').trim().toLowerCase();

// The list as a text -> { last, names: Map id -> name, ids: Map name or redirect -> id, loose: the same without case }
export function readNlabList(raw) {
  const list = { last: 0, names: new Map(), ids: new Map(), loose: new Map() };
  for (const line of String(raw).split('\n')) {
    if (!line || line[0] === '#') continue;
    const [no, ...names] = line.split('\t');
    addPage(list, Number(no), names);
  }
  return list;
}
function addPage(list, id, names) {
  if (!(id > 0) || !names[0]) return;
  list.last = Math.max(list.last, id);
  list.names.set(id, names[0]);
  for (const x of names) {
    if (!list.ids.has(x)) list.ids.set(x, id);
    const l = loose(x);
    if (!list.loose.has(l)) list.loose.set(l, id);
  }
}
// The page a name leads to, redirects followed: { id, title } or null
export function nlabFind(list, name) {
  const x = String(name).replace(/\s+/g, ' ').trim();
  const id = list.ids.get(x) ?? list.loose.get(loose(x));
  return id ? { id, title: list.names.get(id) } : null;
}

const store = async () => { try { return typeof caches === 'undefined' ? null : await caches.open(STORE); } catch { return null; } };
const NEWER = 'https://ncatlab.org/loom-newer';   // only the name of an entry in the cache
let loading = null;   // Promise of { list, newer: { at, upTo, pages: [[id, name]] } }
export function nlabList() {
  loading ||= load().catch((e) => { loading = null; throw e; });
  return loading.then((x) => x.list);
}
async function load() {
  const url = new URL(`../../vendor/nlab/pages.txt?${NLAB_AT}`, import.meta.url).href;
  const c = await store();
  let res = await c?.match(url).catch(() => null);
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`nLab: list ${res.status}`);
    const keep = res.clone();
    // the list before this one (and the one of 0.51.0) goes
    c?.keys().then(async (old) => { for (const k of old) if (k.url !== url && k.url !== NEWER) await c.delete(k); await c.put(url, keep); }).catch(() => {});
  }
  const list = readNlabList(await res.text());
  if (!list.names.size) { c?.delete(url).catch(() => {}); throw new Error('nLab: no names'); }
  const kept = await c?.match(NEWER).then((r) => r?.json()).catch(() => null);
  const newer = { at: 0, upTo: list.last, pages: [] };
  if (Array.isArray(kept?.pages)) {
    newer.at = kept.at || 0;
    newer.pages = kept.pages.filter(([id]) => id > list.last);
    newer.upTo = Math.max(list.last, kept.upTo || 0);
    for (const [id, name] of newer.pages) addPage(list, id, [name]);
  }
  return { list, newer };
}

// Pages written after the list: asks the copy for the numbers behind the last one, 24 at a time, until 24 in a row are
// empty (between two pages at most 8 are). ask(url) gives the text, null when there is no such file, and throws when
// the copy does not answer. True when something came in.
const STEP = 24;
const MOST = 10;
let asking = null;
export function nlabNewer(ask) {
  asking ||= newer(ask).finally(() => { asking = null; });
  return asking;
}
async function newer(ask) {
  await nlabList();
  const { list, newer: n } = await loading;
  if (Date.now() - n.at < DAY) return false;
  const before = n.pages.length;
  for (let k = 0, from = n.upTo + 1; k < MOST; k++, from += STEP) {
    const names = await Promise.all(Array.from({ length: STEP }, (_, i) => ask(nlabCopyUrl(from + i, 'name'))));
    let any = false;
    names.forEach((raw, i) => {
      const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
      if (!name) return;
      any = true;
      n.upTo = from + i;
      n.pages.push([from + i, name]);
      addPage(list, from + i, [name]);
    });
    if (!any) break;
  }
  n.at = Date.now();
  (await store())?.put(NEWER, new Response(JSON.stringify(n), { headers: { 'Content-Type': 'application/json' } })).catch(() => {});
  return n.pages.length > before;
}

// the titles to search in: no old versions, no menus
let titles = { size: 0, all: [] };
export async function nlabTitles() {
  const { names } = await nlabList();
  if (titles.size !== names.size) titles = { size: names.size, all: [...names.values()].filter(readable) };
  return titles.all;
}

// "(∞,1)-categories" and "infinity-1 category" meet: letters and digits of every script, ∞ as a word, no plural
const one = (w) => (/^[a-z]{4,}$/.test(w) ? w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : w);
const tokens = (s) => String(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/∞/g, ' infinity ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).map(one);
// words that ask to be taught something name no page ("introduction to group theory")
const ASK = new Set(['introduction', 'intro', 'lecture', 'note', 'tutorial', 'definition', 'theorem', 'proof', 'nlab', 'what', 'is', 'einfuhrung', 'grundlagen', 'was', 'ist']);

// The titles that fit the words, the best first: the title itself, titles that begin with the words, titles that hold
// all of them, and last the titles that are part of a longer question.
export function rankTitles(titles, query, limit = 15) {
  const all = tokens(query);
  let ask = all.filter((w) => !ASK.has(w) && (!/^[a-z]+$/.test(w) || titleTokens(w).length));   // without "the", "of", "der", …
  if (!ask.length) ask = all;
  if (!ask.length) return [];
  const want = new Set(ask);
  const joined = ask.join(' ');
  const hits = [];
  for (const title of titles) {
    const tt = tokens(title);
    if (!tt.length) continue;
    const own = new Set(tt);
    let s = 0;
    if (tt.join(' ') === joined || tt.join(' ') === all.join(' ')) s = 100;
    else if (ask.every((w) => own.has(w))) s = (tt.slice(0, ask.length).join(' ') === joined ? 70 : 50) - Math.min(40, 3 * (tt.length - ask.length));
    else if (tt.length > 1 && tt.every((w) => want.has(w))) s = Math.min(9, tt.length);
    if (s) hits.push({ title, s });
  }
  return hits.sort((a, b) => b.s - a.s || a.title.length - b.title.length || a.title.localeCompare(b.title)).slice(0, limit).map((x) => x.title);
}

// ------------------------------------------------------------------ searching
export async function nlabByTitle(query, limit = 15) {
  // another name of a page ("Ward-Takahashi identity") leads to it, before the titles that only share words
  const same = nlabFind(await nlabList(), query)?.title;
  const found = rankTitles(await nlabTitles(), query, limit);
  return (same && readable(same) ? [...new Set([same, ...found])].slice(0, limit) : found).map((title) => ({ title, url: nlabUrl(title) }));
}

// The search of the nLab itself (see above: only on your press; the copy has none, so this may be refused). { total, pages: [{ title, url }] }
export async function nlabFullText(query, get, limit = 30) {
  const html = String(await get({ url: nlabSearchUrl(query), as: 'text' }));
  // a single hit can answer with the page itself
  const page = /id="revision"/.test(html) && html.match(/<title>([\s\S]*?) in nLab\s*<\/title>/);
  const titles = page ? [text(page[1])] : [...new Set(nlabLinks(html))];
  const best = rankTitles(titles, query, titles.length);
  const first = new Set(best);
  const pages = [...best, ...titles.filter((x) => !first.has(x))];
  return { total: pages.length, pages: pages.slice(0, limit).map((title) => ({ title, url: nlabUrl(title) })) };
}
