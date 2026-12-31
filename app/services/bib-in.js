// Reading a list of sources (0.56.0): a .bib file, a \bibitem list, DOIs, arXiv numbers, or just lines with author and
// title. parseSources() makes entries of it, lookUp() finds each one in the open sources, judge() says how sure that is.
// The dialog (shell/source-import.js) shows what was found, you tick, and only then keepSources() writes anything.
//   entry = { raw, key, title, authors: ['First Last'], year, venue, type, doi, arxiv, isbn, url, given }
//   given: it came with fields (BibTeX, Claude), so it can be kept as it is when nobody knows it
// For Python readers: parseBibtex is a small hand-written tokenizer (like bibtexparser), decodeTex turns {\"o} into ö.
import { getFor, hasFetcher, researchSettings, sourceOn } from './research.js';
import { sourceById } from './research-sources.js';
import { clipFor, keepWork } from './research-store.js';
import { addToProject } from './projects.js';
import { allNodes } from './search.js';
import { arxivFromUrl, mergeRecords, normArxiv, normDoi, normText, shareAuthor, similar, splitDoi, titleTokens, webUrl } from './research-merge.js';

export const MAX = 2000;
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ TeX in names and titles
const MARKS = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328', r: '\u030A', d: '\u0323', b: '\u0331' };
const SIGNS = { ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', i: 'ı', j: 'ȷ', dh: 'ð', th: 'þ', textendash: '–', textemdash: '—', textquoteright: '’', textquoteleft: '‘', textasciitilde: '\uE003', textasciicircum: '^', textbackslash: '\uE004', ldots: '…', dots: '…', copyright: '©', S: '§' };
function plainTex(s) {
  let x = s;
  x = x.replace(/\\(["'`^~=.])\s*\{?\s*\\?([A-Za-z])\s*\}?/g, (_, m, c) => (c + MARKS[m]).normalize('NFC'));
  x = x.replace(/\\([uvHckrdb])(?:\s*\{\s*\\?([A-Za-z])\s*\}|\s+([A-Za-z]))/g, (_, m, a, b) => ((a || b) + MARKS[m]).normalize('NFC'));
  x = x.replace(/\\(ss|[oOlLijS]|ae|AE|oe|OE|aa|AA|dh|th|textendash|textemdash|textquoteright|textquoteleft|textasciitilde|textasciicircum|textbackslash|ldots|dots|copyright)(?![A-Za-z])\s*(?:\{\})?/g, (_, n) => SIGNS[n]);
  x = x.replace(/\\([&%$#_{}])/g, (_, c) => (c === '{' ? '\uE001' : c === '}' ? '\uE002' : c));
  x = x.replace(/\\(?:newblock|par|,|;|:|!|\/| )/g, ' ').replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])?\s*/g, '');
  return x.replace(/[{}]/g, '').replace(/~/g, ' ').replace(/---/g, '—').replace(/--/g, '–').replace(/``|''/g, '"').replace(/\uE001/g, '{').replace(/\uE002/g, '}').replace(/\uE003/g, '~').replace(/\uE004/g, '\\');
}
// formulas in a title stay as they are
export const decodeTex = (s) => clean(String(s ?? '').split(/((?<!\\)\$[^$]*(?<!\\)\$)/).map((p, i) => (i % 2 ? p : plainTex(p))).join(''));
// "Gies, Holger" → "Holger Gies"; "von Neumann, Jr., John" → "John von Neumann Jr."
export function flipName(s) {
  const p = clean(s).split(/\s*,\s*/).filter(Boolean);
  return p.length === 1 ? p[0] : p.length === 2 ? `${p[1]} ${p[0]}` : p.length > 2 ? `${p.slice(2).join(' ')} ${p[0]} ${p[1]}` : '';
}
// "A and B and others": "and" inside braces belongs to a name ({Bell and Howell})
function namesOf(s) {
  const out = [];
  let depth = 0; let cur = '';
  for (const w of String(s).split(/(\s+)/)) {
    if (depth === 0 && /^and$/i.test(w)) { out.push(cur); cur = ''; continue; }
    depth += (w.match(/(?<!\\)\{/g) || []).length - (w.match(/(?<!\\)\}/g) || []).length;
    cur += w;
  }
  out.push(cur);
  // a name that is one group in braces stays as it is ("{CERN, Theory}")
  return out.map((x) => x.trim()).filter((x) => x && !/^others$/i.test(x)).map((x) => (/^\{[^{}]*\}$/.test(x) ? decodeTex(x) : flipName(decodeTex(x)))).filter(Boolean).slice(0, 60);
}

// ------------------------------------------------------------------ identifiers
const DOI = /\b10\.\d{4,9}\/[^\s"<>{}|\\^`]+/i;
const notYet = (y) => Number(y) > new Date().getFullYear() + 1;   // "Phys. Rev. D 11, 2088" has no year (0.56.1)
const yearIn = (s) => [...s.matchAll(/\b(?:1[5-9]\d\d|20\d\d)\b/g)].map((m) => m[0]).find((y) => !notYet(y)) || '';
export function idsIn(text) {
  const s = String(text);
  const url = webUrl(s.match(/https?:\/\/[^\s"<>{}]+/i)?.[0]?.replace(/[.,;)\]]+$/, ''));
  const d = splitDoi(normDoi(s.replace(/[{}|\\^`]/g, ' ')).replace(/:$/, ''));   // 0.56.1: also out of an address, see normDoi
  const bare = s.match(/arxiv\s*:?\s*\[?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)/i)?.[1] || s.match(/(?:^|[\s[(])((?:hep-(?:th|ph|lat|ex)|cond-mat|math-ph|gr-qc|quant-ph|astro-ph|nucl-(?:th|ex)|math|physics)(?:\.[a-z]{2})?\/\d{7})/i)?.[1] || s.trim().match(/^(\d{4}\.\d{4,5})(?:v\d+)?$/)?.[1];
  const isbn = s.match(/isbn(?:-1[03])?:?\s*((?:97[89][\s-]?)?\d[\d\s-]{7,14}[\dx])/i)?.[1]?.replace(/[\s-]/g, '') || '';
  return { doi: d.doi, arxiv: d.arxiv || arxivFromUrl(url) || normArxiv(bare), isbn: /^(\d{9}[\dx]|\d{13})$/i.test(isbn) ? isbn.toUpperCase() : '', url };
}
const TYPES = { article: 'article', book: 'book', booklet: 'book', inbook: 'chapter', incollection: 'chapter', phdthesis: 'thesis', mastersthesis: 'thesis', thesis: 'thesis', inproceedings: 'article', conference: 'article', online: 'page', www: 'page' };

// ------------------------------------------------------------------ BibTeX
export function parseBibtex(text) {
  const s = String(text).replace(/^[ \t]*%.*$/gm, '');   // a line that is commented out
  const strings = { jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June', jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December' };
  const out = [];
  const head = /@\s*([a-zA-Z]+)\s*([{(])/g;
  let m;
  while ((m = head.exec(s))) {
    const type = m[1].toLowerCase();
    let i = head.lastIndex;
    if (type === 'comment') continue;
    const close = m[2] === '{' ? '}' : ')';
    const start = m.index;
    const skip = () => { while (i < s.length && /[\s,]/.test(s[i])) i++; };
    const word = () => { const a = i; while (i < s.length && !/[\s,={}()#"%]/.test(s[i])) i++; return s.slice(a, i); };
    const value = () => {
      let v = '';
      for (;;) {
        while (i < s.length && /\s/.test(s[i])) i++;
        if (s[i] === '{' || s[i] === '"') {
          const quote = s[i] === '"';
          let depth = quote ? 0 : 1;
          const a = ++i;
          for (; i < s.length; i++) {
            if (s[i] === '\\') { i++; continue; }
            if (quote && depth === 0 && s[i] === '"') break;
            if (s[i] === '{') depth++;
            else if (s[i] === '}') { depth--; if (!quote && depth === 0) break; }
            // a brace that never closes must not swallow the rest of the file
            else if (s[i] === '@' && /\n\s*$/.test(s.slice(Math.max(a, i - 40), i)) && /^@\s*[a-zA-Z]+\s*\{\s*[^\s,{}="]+\s*,/.test(s.slice(i, i + 200))) { i--; const got = s.slice(a, i); return v + got.replace(/[\s,}]+$/, ''); }
          }
          v += s.slice(a, i);
          i++;
        } else { const w = word(); if (!w) return v; v += /^\d+$/.test(w) ? w : strings[w.toLowerCase()] ?? w; }
        while (i < s.length && /\s/.test(s[i])) i++;
        if (s[i] !== '#') return v;
        i++;
      }
    };
    skip();
    if (type === 'preamble') { value(); head.lastIndex = i; continue; }
    if (type === 'string') { const k = word(); while (i < s.length && /[\s=]/.test(s[i])) i++; strings[k.toLowerCase()] = value(); head.lastIndex = i; continue; }
    const a = i;
    while (i < s.length && !/[,\s=})]/.test(s[i])) i++;
    let key = s.slice(a, i).trim();
    while (/\s/.test(s[i] || '')) i++;
    if (s[i] === '=') { key = ''; i = a; }   // no key given
    const f = {};
    for (let guard = 0; guard < 400; guard++) {
      skip();
      if (i >= s.length || s[i] === close || s[i] === '@') break;
      const k = word().toLowerCase();
      while (/\s/.test(s[i] || '')) i++;
      if (!k || s[i] !== '=') { if (!k) i++; continue; }
      i++;
      const v = value();
      if (!(k in f)) f[k] = v;
    }
    head.lastIndex = Math.max(i, start + 1);
    const e = fromFields(type, key, f, s.slice(start, i + 1));
    if (e) out.push(e);
  }
  return out;
}
function fromFields(type, key, f, raw) {
  const t = (k) => decodeTex(f[k]);
  const ids = idsIn([f.doi && !/doi/i.test(f.doi) ? `doi:${f.doi}` : f.doi, f.url, f.howpublished, f.note].filter(Boolean).join(' ').replace(/\\([_%&#])/g, '$1'));
  const eprint = /arxiv/i.test(`${f.archiveprefix || ''}${f.eprinttype || ''}`) || /^(arxiv:)?(\d{4}\.\d{4,5}|[a-z-]+(\.[a-z]{2})?\/\d{7})/i.test(f.eprint || '') ? normArxiv(f.eprint) : '';
  const title = t('title') || t('booktitle');
  if (!title && !ids.doi && !ids.arxiv && !eprint) return null;
  const venue = t('journal') || t('journaltitle') || (f.title ? t('booktitle') : '') || t('publisher') || t('school') || t('institution');
  return {
    raw: raw.slice(0, 4000), key: /^[\w:.+/-]{1,80}$/.test(key) ? key : '', title: t('subtitle') && title ? `${title}: ${t('subtitle')}` : title,
    authors: namesOf(f.author || f.editor || ''), year: (`${f.year || ''} ${f.date || ''}`.match(/\b(1[5-9]|20)\d\d\b/) || [''])[0],
    venue: /^arxiv/i.test(venue) ? '' : venue, volume: t('volume'), pages: t('pages').replace(/\s*[-–—]+\s*/g, '-'), type: TYPES[type] || 'article', doi: ids.doi, arxiv: eprint || ids.arxiv || (/^arxiv/i.test(venue) ? idsIn(venue).arxiv : ''), isbn: idsIn(`isbn ${f.isbn || ''}`).isbn, url: ids.url, given: !!title,
  };
}

// ------------------------------------------------------------------ everything else
const line = (raw, key = '') => {
  const text = clean(raw.replace(/^\s*(?:\[[^\]\s]{1,12}\]|\(?\d{1,3}[.)]|[-*•–])\s+/, ''));
  if (!/\p{L}{2}|\d{4}/u.test(text)) return null;
  const ids = idsIn(text);
  return { raw: text.slice(0, 1200), key: /^[\w:.+/-]{1,80}$/.test(key) ? key : '', title: '', authors: [], year: [...text.replace(DOI, ' ').matchAll(/\((1[5-9]\d\d|20\d\d)[a-z]?\)/g)].map((m) => m[1]).find((y) => !notYet(y)) || yearIn(text.replace(DOI, ' ').replace(/https?:\S+/g, ' ').replace(/\b1[5-8]\d\d\b/g, ' ')), venue: '', type: 'article', ...ids, given: false };
};
// several numbers in one line and nothing else ("10.1103/…, 10.1103/…") are several works (0.56.1)
function apart(l) {
  const words = l.replace(/^\s*(?:\[[^\]\s]{1,12}\]|\(?\d{1,3}[.)]|[-*•–])\s+/, '').replace(/[,;](?=(?:https?:|doi:|arxiv:|10\.\d{4,9}\/))/gi, ' ').split(/[\s,;]+(?=\S)/).filter((w) => w && !/^(?:doi:?|arxiv:?|and|und|&|,|;)$/i.test(w));
  const ids = words.map((w) => idsIn(/^\d{4}\.\d{4,5}(v\d+)?[.,;]?$/.test(w) ? w.replace(/[.,;]$/, '') : w));
  const many = (k) => new Set(ids.map((x) => x[k]).filter(Boolean)).size > 1;
  return words.length > 1 && ids.every((x) => x.doi || x.arxiv) && (many('doi') || many('arxiv')) ? words : [l];
}
const NUMBERED = /^\s*(?:\[[^\]\s]{1,12}\]|\(?\d{1,3}[.)]|[-*•–])\s+\S/;
function parseLines(text) {
  const all = String(text).split('\n');
  const some = all.filter((l) => l.trim());
  const starts = some.filter((l) => NUMBERED.test(l)).length;
  const groups = [];
  if (starts >= 2 || (starts === 1 && NUMBERED.test(some[0]))) {
    for (const l of some) { if (NUMBERED.test(l) || !groups.length) groups.push(l); else groups[groups.length - 1] += ` ${l.trim()}`; }
  } else {
    // paragraphs with a blank line between them are one source each, unless every line names one by itself
    const paras = String(text).split(/\n\s*\n/).map((p) => p.split('\n').filter((l) => l.trim())).filter((p) => p.length);
    const own = (l) => { const x = idsIn(l); return !!(x.doi || x.arxiv || x.url); };
    const alone = (l) => own(l) || !!yearIn(l);   // has a year: a whole reference by itself
    if (paras.length > 1 && paras.some((p) => p.length > 1)) for (const p of paras) { if (p.filter(alone).length > 1) groups.push(...p); else groups.push(p.join(' ')); }
    else for (const l of some) { if (/^\s{2,}\S/.test(l) && groups.length && !own(l)) groups[groups.length - 1] += ` ${l.trim()}`; else groups.push(l); }
  }
  return groups.flatMap(apart).map((g) => line(g)).filter(Boolean);
}
function parseBibitems(text) {
  const parts = text.split(/\\bibitem\s*(?:\[(?:[^[\]]|\{[^}]*\})*\])?\s*\{([^}]*)\}/).slice(1);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) { const e = line(decodeTex(parts[i + 1].replace(/\\end\{thebibliography\}[\s\S]*$/, '').replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\(?:href|url)\s*\{([^}]*)\}/g, ' $1 ')), parts[i].trim()); if (e) out.push(e); }
  return out;
}
const nameOfEntry = (e) => (e.doi ? `d:${e.doi}` : e.arxiv ? `a:${e.arxiv}` : `t:${normText(e.title || e.raw)}|${normText(e.authors[0] || '').split(' ').pop()}|${e.year}`);   // two "Editorial" are two works (0.56.1)
export function parseSources(text) {
  const s = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').slice(0, 2e6);
  const list = /^\s*@\s*[a-zA-Z]+\s*[{(]/m.test(s) ? parseBibtex(s) : /\\bibitem/.test(s) ? parseBibitems(s) : parseLines(s);
  const seen = new Set();
  const all = list.filter((e) => { const k = nameOfEntry(e); if (seen.has(k)) return false; seen.add(k); return true; });
  return Object.assign(all.slice(0, MAX), { over: Math.max(0, all.length - MAX) });   // over: how many did not fit (0.56.1)
}
// what Claude or a program names with fields → an entry (checked like everything from elsewhere)
export function entryOf(x) {
  const str = (v, n = 300) => clean(typeof v === 'string' || typeof v === 'number' ? v : '').slice(0, n);
  const ids = idsIn(`doi:${str(x?.doi)} ${/^https?:/i.test(str(x?.url)) ? str(x.url) : ''}`);
  const e = { raw: str(x?.title) || str(x?.doi) || str(x?.arxiv), key: /^[\w:.+/-]{1,80}$/.test(str(x?.bibkey)) ? str(x.bibkey) : '', title: str(x?.title), authors: (Array.isArray(x?.authors) ? x.authors : []).map((a) => flipName(str(a, 120))).filter(Boolean).slice(0, 60),
    year: (str(x?.year).match(/^(1[5-9]|20)\d\d/) || [''])[0], venue: str(x?.venue), volume: str(x?.volume, 40), pages: str(x?.pages, 40), type: TYPES[str(x?.type)] || 'article', doi: ids.doi, arxiv: normArxiv(str(x?.arxiv)) || ids.arxiv, isbn: '', url: ids.url, given: !!str(x?.title) };
  return e.title || e.doi || e.arxiv ? e : null;
}

// ------------------------------------------------------------------ finding them
// the entry itself as a work, for keepWork()
export function ownWork(e) {
  const versions = [];
  if (e.doi) versions.push({ kind: 'published', free: false, url: `https://doi.org/${e.doi}`, host: e.venue });
  if (e.arxiv) versions.push({ kind: 'preprint', free: true, url: `https://arxiv.org/abs/${e.arxiv}`, pdf: `https://arxiv.org/pdf/${e.arxiv}`, host: 'arXiv' });
  if (e.url && !/doi\.org|arxiv\.org/i.test(e.url)) versions.push({ kind: 'other', free: true, url: e.url, host: '' });
  return { title: e.title || e.raw, authors: e.authors, year: Number(e.year) || null, venue: e.venue, volume: e.volume || '', pages: e.pages || '', type: e.type === 'page' ? 'article' : e.type, abstract: '', cited: 0, ids: { doi: e.doi, arxiv: e.arxiv, isbn: e.isbn ? [e.isbn] : [] }, versions, sources: [] };
}
// "Gauge Invariance and Mass" is not "Gauge Invariance and Mass. II"
const partsOf = (s) => normText(s).split(' ').filter((x) => /^(i{1,3}|iv|vi{0,3}|ix|x|\d{1,2})$/.test(x)).join(' ');
// 'sure' (the same identifier, or title and author agree), 'maybe', 'no'
export function judge(e, w) {
  // every chapter carries the ISBN of its book (0.56.1): only the book itself is sure by it
  const sameBook = !!e.isbn && (w.ids.isbn || []).includes(e.isbn);
  const byId = (e.doi && w.ids.doi === e.doi) || (e.arxiv && w.ids.arxiv === e.arxiv) || (sameBook && w.type === 'book');
  const mine = titleTokens(e.title);
  const theirs = titleTokens(w.title);
  if (byId) return mine.length > 1 && theirs.length > 1 && similar(mine, theirs) < 0.25 ? 'maybe' : 'sure';   // a wrong number in the list shows
  if ((e.doi && w.ids.doi && w.ids.doi !== e.doi && !e.arxiv) || (e.arxiv && w.ids.arxiv && w.ids.arxiv !== e.arxiv)) return 'no';
  const years = !e.year || !w.year ? 0 : Math.abs(Number(e.year) - w.year);
  if (mine.length) {
    const s = similar(mine, theirs);
    if (s >= 0.86 && partsOf(e.title) === partsOf(w.title) && years <= 2 && (e.authors.length ? shareAuthor(e.authors, w.authors) : mine.length > 3)) return 'sure';
    return s >= 0.4 ? 'maybe' : 'no';
  }
  const said = new Set(normText(e.raw).split(' '));
  const inLine = theirs.filter((x) => said.has(x)).length / Math.max(1, theirs.length);
  const who = w.authors.some((a) => said.has(normText(a).split(' ').pop()));
  // the part right behind the title: "… and Mass. II, Phys. Rev."; a number there could be a volume, so only Roman ones
  const said0 = normText(e.raw); const at = said0.indexOf(normText(w.title));
  const more = at >= 0 && /^ (i{2,3}|iv|vi{0,3}|ix)( |$)/.test(said0.slice(at + normText(w.title).length));
  if (sameBook) return 'maybe';
  if (theirs.length > 2 && inLine >= 0.95 && who && years <= 2 && !more) return 'sure';
  return (inLine >= 0.5 && theirs.length > 1) || (who && years === 0 && e.year) ? 'maybe' : 'no';
}
const PLAN = { doi: [['crossref', 'inspire'], ['openalex']], arxiv: [['inspire', 'arxiv'], ['openalex']], isbn: [['crossref'], ['openalex']], text: [['crossref', 'inspire'], ['openalex']] };
// → { state: 'found' | 'none' | 'away', hits: [{ work, sure }] }
export async function lookUp(e, { signal } = {}) {
  const settings = researchSettings();
  const records = [];
  let answered = 0; let asked = 0;
  const ask = async (q) => {
    for (const round of PLAN[q.kind]) {
      await Promise.all(round.map(async (id) => {
        const src = sourceById(id);
        if (!sourceOn(id, settings) || (src.cors === 'no' && !hasFetcher(settings))) return;
        for (const req of src.requests(q, settings, 5)) {
          asked += 1;
          try { records.push(...src.parse(await getFor(src, req, { settings, signal }), req)); answered += 1; } catch (err) { if (signal?.aborted) throw err; }
        }
      }));
      if (records.length) return;
    }
  };
  const ids = [['doi', e.doi], ['arxiv', e.arxiv], ['isbn', e.isbn]].filter(([, v]) => v);
  for (const [kind, value] of ids) { if (!records.length) await ask({ kind, value, text: value }); }
  const words = clean((e.title ? `${e.title} ${e.authors[0] || ''}` : e.raw.replace(/https?:\S+/g, ' ').replace(DOI, ' ').replace(/arxiv\s*:?\s*\S+/gi, ' ')).replace(/\$/g, ' ')).slice(0, 300);
  if (!records.length && normText(words).length > 5) await ask({ kind: 'text', value: words, text: words });
  const hits = mergeRecords(records).map((work) => ({ work, how: judge(e, work) })).filter((x) => x.how !== 'no').sort((a, b) => (a.how === b.how ? 0 : a.how === 'sure' ? -1 : 1)).slice(0, 4)
    // what your list says and nobody else: the volume and the pages
    .map((x) => ({ work: x.how === 'sure' && e.volume && !x.work.volume ? { ...x.work, volume: e.volume, pages: x.work.pages || e.pages } : x.work, sure: x.how === 'sure' }));
  return { state: hits.length ? 'found' : asked && !answered ? 'away' : 'none', hits };
}

// ------------------------------------------------------------------ keeping what you ticked
// picks: [{ work, key }] → { made: [slug], had: [slug], failed: n }; a work you have is only put into the project
export async function keepSources(picks, { project = '' } = {}) {
  const out = { made: [], had: [], failed: 0 };
  for (const { work, key } of picks) {
    try { const mine = haveWork(work); const r = mine && !clipFor(work) ? { slug: mine.slug, existed: true } : await keepWork(work, { bibkey: key }); (r.existed ? out.had : out.made).push(r.slug); } catch (e) { console.warn('source', e); out.failed += 1; }
  }
  const all = [...out.made, ...out.had];
  if (project && all.length) await addToProject(project, all);
  return out;
}
// the clip of a work you have: by its number, else by title and author
export function haveWork(w) {
  const d = clipFor(w);
  if (d) return d;
  const mine = titleTokens(w.title).join(' ');
  if (mine.split(' ').length < 3) return null;
  return allNodes().find((x) => x.type === 'clip' && !x.conflict && x.title && titleTokens(x.title).join(' ') === mine && (!w.authors.length || !x.authors?.length || shareAuthor(w.authors, x.authors)) && !(w.ids.doi && x.doi && w.ids.doi !== x.doi)) || null;
}
