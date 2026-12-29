// Learning a subject (0.15.1): papers alone rarely teach it. For one query this asks, side by side, for what gets
// you started: an overview (Wikipedia, for mathematics the nLab), introductions, lecture notes and reviews (OpenAlex,
// INSPIRE, arXiv, Europe PMC), free books (OpenAlex, DOAB, Open Library, OpenStax, NCBI Bookshelf), courses and textbooks
// on the web (Wikibooks, Wikiversity, OERSI), things to try (GitHub), questions with answers (Physics Stack Exchange)
// and, with the Mac helper, tutorials on the web (SearXNG). Each part reports by itself; a part that fails is left out.
//   groups: overview, intro, books, courses, practice, questions, web
//   an item: { title, url, content } (a page, shown like a hit on the web); a work: as in the paper search
// LEARN_SOURCES can be switched off one by one (setting learn.off); what you search for goes to those you leave on.
// Works of all sources are merged like in the paper search, so the same review found twice is one hit (0.57.0).
import { loadPref, savePref } from './prefs.js';
import { getLang, t } from '../i18n/i18n.js';
import { LEARN_ONLY, NOT_KEPT, plainText, sourceById, words } from './research-sources.js';
import { openstaxBooks } from './openstax.js';
import { mergeRecords, titleTokens } from './research-merge.js';
import { canWebSearch, getFor, hasFetcher, helperReady, nlabPages, researchSettings, webSearch } from './research.js';

export const LEARN_GROUPS = ['overview', 'intro', 'books', 'courses', 'practice', 'questions', 'web'];
export const LEARN_SOURCES = [
  { id: 'wikipedia', name: 'Wikipedia', groups: ['overview'] },
  { id: 'nlab', name: 'nLab', groups: ['overview'] },
  { id: 'openalex', name: 'OpenAlex', groups: ['intro', 'books'] },
  { id: 'inspire', name: 'INSPIRE', groups: ['intro'] },
  { id: 'arxiv', name: 'arXiv', groups: ['intro'] },
  { id: 'europepmc', name: 'Europe PMC', groups: ['intro'] },
  { id: 'doab', name: 'DOAB', groups: ['books'] },
  { id: 'openlibrary', name: 'Open Library', groups: ['books'] },
  { id: 'openstax', name: 'OpenStax', groups: ['books'] },
  { id: 'bookshelf', name: 'NCBI Bookshelf', groups: ['books'] },
  { id: 'wikibooks', name: 'Wikibooks', groups: ['courses'] },
  { id: 'oersi', name: 'OERSI', groups: ['courses'] },
  { id: 'github', name: 'GitHub', groups: ['practice'] },
  { id: 'physicsse', name: 'Physics Stack Exchange', groups: ['questions'] },
  { id: 'web', name: 'SearXNG', groups: ['web'], helper: true },
];
export const learnOn = (id) => !loadPref('learn.off', []).includes(id);
export function setLearnOn(id, on) {
  const off = new Set(loadPref('learn.off', []));
  if (on) off.delete(id); else off.add(id);
  savePref('learn.off', [...off]);
}

const enc = encodeURIComponent;
// words that mark a text written to teach
export const TEACHES = /\b(introduction|introductory|intro|lecture notes?|lectures?|primer|tutorial|review|overview|pedagogical|beginners?|basics|fundamentals|course|textbook|handbook|guide|einf(ü|ue)hrung|grundlagen|skript|vorlesung(en)?|lehrbuch|(ü|ue)bersicht)\b/i;

async function getJson(url, signal) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  signal?.addEventListener('abort', () => ctrl.abort());
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// One of the wikis of Wikimedia: the best pages for a query with their first sentences.
async function wiki(host, q, limit, signal) {
  const data = await getJson(`https://${host}/w/api.php?action=query&generator=search&gsrsearch=${enc(q)}&gsrlimit=${limit}&prop=extracts%7Cinfo&exintro=1&explaintext=1&exsentences=3&exlimit=${limit}&inprop=url&format=json&origin=*`, signal);
  return Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({ title: String(p.title || ''), url: String(p.fullurl || ''), content: String(p.extract || '').replace(/\s+/g, ' ').trim(), host }))
    .filter((p) => p.title && /^https:\/\//.test(p.url));
}

const PICKED = new Set(['inspire', 'arxiv', 'europepmc']);
// How well a work teaches: its title says so, it is a book or a review, it is free, people cite it.
export function teachScore(w, queryWords) {
  let s = 0;
  if (TEACHES.test(w.title)) s += 3;
  if (w.type === 'book' || w.type === 'chapter') s += 1;
  if (w.free) s += 2;
  if (w.free && w.sources?.some((x) => PICKED.has(x))) s += 1.5;   // asked for reviews and lectures only
  s += Math.min(2, Math.log10(1 + (w.cited || 0)) / 2);
  const tt = new Set(titleTokens(w.title));
  if (queryWords.length) s += 2 * (queryWords.filter((x) => tt.has(x)).length / queryWords.length);
  return s;
}

async function openalex(q, signal) {
  const src = sourceById('openalex');
  const settings = researchSettings();
  const key = settings.openalexKey ? `&api_key=${enc(settings.openalexKey)}` : '';
  const select = 'id,doi,title,display_name,publication_year,type,ids,open_access,best_oa_location,primary_location,locations,authorships,cited_by_count,abstract_inverted_index';
  const plain = q.replace(/[,|:]/g, ' ').trim();
  const reqs = [
    `https://api.openalex.org/works?search=${enc(plain)}&filter=type:review%7Cbook%7Cbook-chapter&per-page=15&select=${select}${key}`,
    `https://api.openalex.org/works?filter=title.search:${enc(plain)},title.search:introduction%7Clectures%7Clecture%7Cprimer%7Ctutorial%7Cpedagogical%7Cbasics%7Ccourse&per-page=15&select=${select}${key}`,
  ];
  const records = [];
  let failed = 0;
  await Promise.all(reqs.map(async (url, i) => {
    try {
      const data = await getFor(src, { url, as: 'json' }, { settings, signal });
      records.push(...src.parse(data, {}).map((r) => ({ ...r, rank: r.rank + i * 5 })));
    } catch { failed++; }
  }));
  if (failed === reqs.length) throw new Error('OpenAlex');
  return records;
}

// The works of all parts so far, merged and ordered: { intro, books }.
export function teachingWorks(records, query) {
  const qw = titleTokens(query);
  const works = mergeRecords(records).map((w) => ({ ...w, teach: teachScore(w, qw) })).sort((a, b) => b.teach - a.teach);
  const isBook = (w) => (w.type === 'book' || w.type === 'chapter') && !TEACHES.test(w.title);
  return { intro: works.filter((w) => !isBook(w)).slice(0, 14), books: works.filter(isBook).slice(0, 8) };
}

// ------------------------------------------------------------------ more places that teach (0.57.0)
const askWords = (q) => { const ws = words(q, 10); const kept = ws.filter((w) => !NOT_KEPT.has(w.toLowerCase()) && !TEACHES.test(w)); return kept.length ? kept : ws; };
const stem = (w) => w.replace(/(ies|es|s|en|e)$/, '');
// How much of the question a title holds, 0 to 1: these places answer loosely, half of the words have to be there.
export function holds(title, q) {
  const ask = titleTokens(askWords(q).join(' ')).map(stem);
  const has = new Set(titleTokens(title).map(stem));
  return ask.length ? ask.filter((w) => has.has(w)).length / ask.length : 0;
}
async function from(id, url, signal, as = 'json') {
  const src = LEARN_ONLY.find((x) => x.id === id) || sourceById(id);
  return { src, data: await getFor(src, { url, as }, { signal }) };
}

// INSPIRE knows which works are reviews (tc r) and lectures (tc l). Every condition stands on both sides of the "or".
async function inspire(q, signal) {
  const title = askWords(q).map((w) => `t ${w}`).join(' and ');
  const { src, data } = await from('inspire', `https://inspirehep.net/api/literature?q=${enc(`${title} and tc r or ${title} and tc l`)}&size=10&sort=mostcited&fields=${sourceById('inspire').fields}`, signal);
  return src.parse(data, {});
}

async function arxiv(q, signal) {
  const ask = `(ti:lectures OR ti:lecture OR ti:introduction OR ti:primer OR ti:review OR ti:pedagogical) AND ${askWords(q).map((w) => `ti:${w}`).join(' AND ')}`;
  const { src, data } = await from('arxiv', `https://export.arxiv.org/api/query?search_query=${enc(ask)}&sortBy=relevance&max_results=10`, signal, 'text');
  return src.parse(data, {});
}

const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&query=';
async function europepmc(q, signal) {
  const { src, data } = await from('europepmc', `${EPMC}${enc(`TITLE:(${askWords(q).join(' AND ')}) AND PUB_TYPE:"Review" NOT HAS_BOOK:Y`)}&pageSize=10`, signal);
  return src.parse(data, {});
}

async function doab(q, signal) {
  const src = sourceById('doab');
  const [req] = src.requests({ kind: 'text', value: askWords(q).join(' ') }, {}, 10);
  const { data } = await from('doab', req.url, signal);
  return src.parse(data, {}).filter((r) => holds(r.title, q) >= 0.5);
}

// The Bookshelf of the NCBI (StatPearls and other handbooks), asked through Europe PMC, which lists its chapters.
async function bookshelf(q, signal) {
  const ws = askWords(q).join(' AND ');
  const { data } = await from('europepmc', `${EPMC}${enc(`HAS_BOOK:Y AND (TITLE:(${ws}) OR (${ws}))`)}&pageSize=25`, signal);
  return (data?.resultList?.result || []).map((r) => {
    const nbk = (r.fullTextUrlList?.fullTextUrl || []).map((u) => String(u.url).match(/NBK\d+/)?.[0]).find(Boolean);
    const title = plainText(r.title).replace(/\.$/, '');
    const book = plainText(r.bookOrReportDetails?.comprisingTitle).replace(/\.$/, '');
    return nbk ? { title, url: `https://www.ncbi.nlm.nih.gov/books/${nbk}/`, fit: holds(title, q), chapter: !!book && book !== title, content: [book === title ? '' : book, r.bookOrReportDetails?.yearOfPublication].filter(Boolean).join(' · ') } : null;
  }).filter((x) => x && !/\(archived\)/i.test(x.title) && x.fit >= (x.chapter ? 0.5 : 1)).sort((a, b) => b.chapter - a.chapter || b.fit - a.fit || a.title.length - b.title.length).slice(0, 5)
    .map(({ title, url, content }) => ({ title, url, content }));
}

// OERSI, the index of free teaching material of German universities and others; German material comes first.
const kindOf = (x, lang) => (x.learningResourceType || []).filter((k) => !/^other$/i.test(k?.prefLabel?.en || '')).map((k) => k?.prefLabel?.[lang] || k?.prefLabel?.en)[0];
async function oersi(q, signal) {
  const ws = askWords(q).join(' ');
  const ask = `(name:(${ws})^3 OR description:(${ws}) OR keywords:(${ws})) AND inLanguage:(de^4 OR en)`;
  const { data } = await from('oersi', `https://oersi.org/api/search/oer_data/_search?q=${enc(ask)}&default_operator=AND&size=6&_source_includes=name,id,description,sourceOrganization.name,learningResourceType.prefLabel,inLanguage`, signal);
  const lang = getLang();
  return (data?.hits?.hits || []).map(({ _source: x = {} }) => ({
    title: plainText(x.name), url: String(x.id || ''),
    content: [kindOf(x, lang), x.sourceOrganization?.[0]?.name, plainText(x.description).slice(0, 200)].filter(Boolean).join(' · '),
  })).filter((r) => r.title && /^https?:\/\//.test(r.url));
}

// Questions somebody answered. 300 requests a day without a key; an answer stays 15 minutes (getFor).
async function physicsse(q, signal) {
  const { data } = await from('physicsse', `https://api.stackexchange.com/2.3/search/advanced?site=physics&order=desc&sort=relevance&answers=1&pagesize=15&q=${enc(askWords(q).join(' '))}`, signal);
  return (data?.items || []).map((x) => ({ x, title: plainText(x.title).replace(/\$([^$]*)\$/g, (_, m) => m.replace(/\\(mathrm|mathcal|mathbb|text|rm)\b/g, '').replace(/[{}]/g, '').trim()) })).filter(({ title }) => holds(title, q) >= 0.5).slice(0, 5).map(({ x, title }) => ({
    title, url: x.link,
    content: t('learn.answers', { n: x.answer_count, score: x.score }),
  }));
}

async function openLibrary(q, signal) {
  const data = await getJson(`https://openlibrary.org/search.json?q=${enc(q)}&has_fulltext=true&limit=12&fields=key,title,author_name,first_publish_year,ebook_access`, signal);
  return (data?.docs || []).filter((d) => d.ebook_access === 'public' || d.ebook_access === 'borrowable').slice(0, 5).map((d) => ({
    title: [d.title, d.author_name?.[0]].filter(Boolean).join(' · '), url: `https://openlibrary.org${d.key}`,
    content: [d.first_publish_year, d.ebook_access === 'public' ? 'Open Library: free to read' : 'Open Library: free to borrow'].filter(Boolean).join(' · '),
  }));
}

async function github(q, signal) {
  const data = await getJson(`https://api.github.com/search/repositories?q=${enc(`${q} in:name,description,topics`)}&sort=stars&order=desc&per_page=8`, signal);
  return (data?.items || []).filter((r) => r.stargazers_count >= 100 && !r.archived).slice(0, 6).map((r) => ({
    title: r.full_name, url: r.html_url, content: [r.description, `★ ${r.stargazers_count.toLocaleString('en')}`, r.language].filter(Boolean).join(' · '),
  }));
}

// Starts the search. onUpdate({ query, groups, finished }) runs when a part reports; groups[id] = { state, items, works }
// with state busy | done | error | off. Returns { cancel(), done }.
export function learnSearch(raw, { onUpdate } = {}) {
  const query = String(raw || '').trim();
  const ctrl = new AbortController();
  const groups = {};
  for (const g of LEARN_GROUPS) groups[g] = { state: 'off', items: [], works: [] };
  let finished = false;
  const open = {};      // how many parts of a group are still under way: it stays busy until the last one is in
  const records = [];   // the works of all parts, so the same one from two places is one hit
  const emit = () => { if (!ctrl.signal.aborted) onUpdate?.({ query, groups: { ...groups }, finished }); };
  const part = async (ids, fn) => {
    for (const g of ids) { open[g] = (open[g] || 0) + 1; groups[g] = { ...groups[g], state: 'busy' }; }
    const end = (g) => { open[g] -= 1; return open[g] ? 'busy' : ''; };
    try {
      const out = await fn();
      if (out.records) {
        records.push(...out.records);
        const w = teachingWorks(records, query);
        for (const g of ['intro', 'books']) groups[g] = { ...groups[g], works: w[g], state: groups[g].state === 'off' ? 'done' : groups[g].state };
      }
      for (const g of ids) groups[g] = { state: end(g) || (out.off ? 'off' : 'done'), items: [...groups[g].items, ...(out[g]?.items || [])], works: [...groups[g].works, ...(out[g]?.works || [])] };
    } catch (e) {
      if (ctrl.signal.aborted) return;
      for (const g of ids) groups[g] = { ...groups[g], state: end(g) || (groups[g].items.length || groups[g].works.length ? 'done' : 'error') };
    }
    emit();
  };
  const langs = getLang() === 'de' ? ['de', 'en'] : ['en', 'de'];
  const jobs = [];
  if (learnOn('wikipedia')) jobs.push(part(['overview'], async () => {
    const [a, b] = await Promise.all(langs.map((l) => wiki(`${l}.wikipedia.org`, query, 2, ctrl.signal).catch(() => [])));
    if (!a.length && !b.length) throw new Error('Wikipedia');
    return { overview: { items: [...a, ...b] } };
  }));
  if (learnOn('nlab') && hasFetcher()) jobs.push(part(['overview'], async () => ({
    overview: { items: (await nlabPages(query, { signal: ctrl.signal, limit: 3 })).map((r) => ({ title: r.title, url: r.versions[0].url, content: '' })) },
  })));
  const works = (id, g, fn) => { if (learnOn(id)) jobs.push(part([g], async () => ({ records: await fn(query, ctrl.signal) }))); };
  works('openalex', 'intro', openalex);
  works('inspire', 'intro', inspire);
  if (hasFetcher()) works('arxiv', 'intro', arxiv);
  works('europepmc', 'intro', europepmc);
  works('doab', 'books', doab);
  const items = (id, g, fn) => { if (learnOn(id)) jobs.push(part([g], async () => ({ [g]: { items: await fn(query, ctrl.signal) } }))); };
  items('openstax', 'books', openstaxBooks);
  items('bookshelf', 'books', bookshelf);
  if (hasFetcher()) items('oersi', 'courses', oersi);
  items('physicsse', 'questions', physicsse);
  if (learnOn('openlibrary')) jobs.push(part(['books'], async () => ({ books: { items: await openLibrary(query, ctrl.signal) } })));
  if (learnOn('wikibooks')) jobs.push(part(['courses'], async () => {
    const hosts = [`${langs[0]}.wikibooks.org`, 'en.wikiversity.org', ...(langs[0] === 'en' ? [] : ['en.wikibooks.org'])];
    const all = await Promise.all(hosts.map((host) => wiki(host, query, 2, ctrl.signal).catch(() => [])));
    return { courses: { items: all.flat() } };
  }));
  if (learnOn('github')) jobs.push(part(['practice'], async () => ({ practice: { items: await github(query, ctrl.signal) } })));
  if (learnOn('web')) jobs.push(part(['web'], async () => {
    if (!(await helperReady()) || !canWebSearch()) return { off: true };
    const r = await webSearch(`${query} tutorial`, { signal: ctrl.signal });
    return { web: { items: (r.results || []).slice(0, 8) } };
  }));
  const done = (async () => {
    await null;
    emit();
    await Promise.all(jobs);
    // a part that was skipped while it ran (the helper is away) must not stay busy
    for (const g of LEARN_GROUPS) if (groups[g].state === 'busy') groups[g] = { ...groups[g], state: 'done' };
    finished = true;
    emit();
    return { query, groups };
  })();
  return { query, cancel: () => ctrl.abort(), done };
}
