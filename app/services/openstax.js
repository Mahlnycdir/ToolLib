// OpenStax (0.57.0): free textbooks, among them the series on nursing. It has no search, but its list of books is short
// (45 KB), so it is fetched once every two weeks, kept on this device and searched here, without a request.
import { LEARN_ONLY, plainText, words } from './research-sources.js';
import { titleTokens } from './research-merge.js';
import { getFor } from './research.js';

const LIST = 'https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title,book_state,description,book_subjects&limit=250';
const KEEP_MS = 14 * 24 * 3600 * 1000;
const STORE = 'loom-openstax';
let known = null;   // { at, books: [{ title, url, about, subjects }] }

export const readOpenstax = (data) => (Array.isArray(data?.items) ? data.items : [])
  .filter((b) => b.book_state === 'live' && b.meta?.locale === 'en' && /^https:\/\//.test(b.meta?.html_url || ''))
  .map((b) => ({ title: plainText(b.title), url: b.meta.html_url, about: plainText(b.description), subjects: (b.book_subjects || []).map((s) => s.subject_name).filter(Boolean) }));

async function books(signal) {
  if (!known && typeof caches !== 'undefined') {
    try { const r = (await caches.has(STORE)) && await (await caches.open(STORE)).match(LIST); if (r) known = await r.json(); } catch { /* ask again */ }
  }
  if (known?.books?.length && Date.now() - known.at < KEEP_MS) return known.books;
  try {
    const list = readOpenstax(await getFor(LEARN_ONLY.find((x) => x.id === 'openstax'), { url: LIST, as: 'json', once: true }, { signal }));
    if (!list.length) throw new Error('OpenStax: no books');
    known = { at: Date.now(), books: list };
  } catch (e) {
    if (known?.books?.length) return known.books;   // an old list is nearly as good
    throw e;
  }
  if (typeof caches !== 'undefined') caches.open(STORE).then((c) => c.put(LIST, new Response(JSON.stringify(known), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  return known.books;
}

const stem = (w) => w.replace(/(ing|es|s)$/, '');
// Title words count most; a book whose text names every word is a hit too ("wound care" in Clinical Nursing Skills).
export function rankBooks(list, q, limit = 4) {
  const ask = titleTokens(words(q, 10).join(' ')).map(stem);
  if (!ask.length) return [];
  const share = (text) => { const has = new Set(titleTokens(text).map(stem)); return ask.filter((w) => has.has(w)).length / ask.length; };
  return list.map((b) => ({ b, inTitle: share(`${b.title} ${b.subjects.join(' ')}`), inAll: share(`${b.title} ${b.subjects.join(' ')} ${b.about}`) }))
    .filter((x) => x.inTitle > 0.5 || x.inAll === 1).sort((a, b) => b.inTitle - a.inTitle || b.inAll - a.inAll).slice(0, limit).map((x) => x.b);
}
export const openstaxBooks = async (q, signal) => rankBooks(await books(signal), q).map((b) => ({ title: b.title, url: b.url, content: ['OpenStax', b.subjects[0], b.about.slice(0, 200)].filter(Boolean).join(' · ') }));
