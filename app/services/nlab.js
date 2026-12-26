// The nLab (0.51.0, https://ncatlab.org): definitions, theorems and proofs of mathematics as a source of the research.
// This file knows its addresses, finds pages by their title and reads its full text search; reader-nlab.js turns a page
// into the text of the reader. It fetches nothing itself: get(req) comes from research.js (Mac helper or fetcher, the
// nLab allows no browser), so requests keep their distance and answers are kept.
//   titles     the list of all pages (/nlab/all_pages, 2 MB) once every two weeks, kept on this device; every search by
//              title then runs here, without a request
//   full text  /nlab/search, which the robots.txt of the nLab closes to programs: only when YOU press the button for
//              it, one request per press, never by itself (not by the learning search, not by a helper)
import { titleTokens } from './research-merge.js';

const SHOW = 'https://ncatlab.org/nlab/show/';
export const NLAB_ALL = 'https://ncatlab.org/nlab/all_pages';
const KEEP_MS = 14 * 24 * 3600 * 1000;
const STORE = 'loom-nlab';   // a cache of its own, so an update of Loom keeps it

// ------------------------------------------------------------------ addresses
// "https://ncatlab.org/nlab/show/monoidal+category#x" -> "monoidal category"; '' for everything else (files, diffs, print)
export function nlabTitle(url) {
  const m = String(url || '').match(/^https?:\/\/(?:www\.)?ncatlab\.org\/nlab\/show\/([^/?#]+)\/?(?:[?#]|$)/i);
  if (!m) return '';
  try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim(); } catch { return ''; }
}
// one address per page, however the link to it was written
export const nlabUrl = (title) => SHOW + encodeURIComponent(String(title).trim()).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');

// ------------------------------------------------------------------ titles
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, ' ').trim();

// The pages an answer of the nLab lists; the old versions kept as "… > history" and the
// menus ("… - contents") are no pages to read.
export function nlabLinks(html) {
  const out = [];
  for (const m of String(html).matchAll(/<li>\s*<a href="\/nlab\/show\/[^"/?#]+"[^>]*>([\s\S]*?)<\/a>/g)) {
    const title = text(m[1]);
    if (title && !/ > history$| - contents$/.test(title)) out.push(title);
  }
  return out;
}

let known = null;   // { at, titles }
async function kept() {
  if (typeof caches === 'undefined' || !(await caches.has(STORE))) return null;
  const r = await (await caches.open(STORE)).match(NLAB_ALL);
  const d = r ? await r.json() : null;
  return Array.isArray(d?.titles) && d.titles.length ? d : null;
}
export async function nlabTitles(get) {
  if (!known) known = await kept().catch(() => null);
  if (known && Date.now() - known.at < KEEP_MS) return known.titles;
  try {
    const titles = nlabLinks(await get({ url: NLAB_ALL, as: 'text', once: true }));
    if (!titles.length) throw new Error('nLab: no titles');
    known = { at: Date.now(), titles };
  } catch (e) {
    if (known) return known.titles;   // an old list finds nearly everything too
    throw e;
  }
  if (typeof caches !== 'undefined') {
    caches.open(STORE).then((c) => c.put(NLAB_ALL, new Response(JSON.stringify(known), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  }
  return known.titles;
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
export async function nlabByTitle(query, get, limit = 15) {
  return rankTitles(await nlabTitles(get), query, limit).map((title) => ({ title, url: nlabUrl(title) }));
}

// The search of the nLab itself (see above: only on your press). { total, pages: [{ title, url }] }
export async function nlabFullText(query, get, limit = 30) {
  const html = String(await get({ url: `https://ncatlab.org/nlab/search?query=${encodeURIComponent(String(query).trim())}`, as: 'text' }));
  // a single hit can answer with the page itself
  const page = /id="revision"/.test(html) && html.match(/<title>([\s\S]*?) in nLab\s*<\/title>/);
  const titles = page ? [text(page[1])] : [...new Set(nlabLinks(html))];
  const best = rankTitles(titles, query, titles.length);
  const first = new Set(best);
  const pages = [...best, ...titles.filter((x) => !first.has(x))];
  return { total: pages.length, pages: pages.slice(0, limit).map((title) => ({ title, url: nlabUrl(title) })) };
}
