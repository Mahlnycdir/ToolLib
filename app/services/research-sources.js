// Research (0.14.0): the open interfaces Toollib searches, each turned into the same records (research-merge.js).
// An adapter builds the addresses for a search and reads the answers; research.js does the fetching.
//   cors 'yes': the browser may read the answers directly; 'no': only through your fetcher (fetch-proxy/worker.js);
//   'try': directly first, through the fetcher when the browser refuses.
//   find(q, get, limit) instead of parse(): the source looks for itself (nLab).
// All of them are free; OpenAlex wants a free key, Semantic Scholar works better with one. None gets your name.
import { NLAB_ALL, nlabByTitle } from './nlab.js';
import { arxivFromUrl, normArxiv, normDoi, normPmcid, normPmid, splitDoi } from './research-merge.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const year = (v) => { const n = parseInt(String(v ?? '').slice(0, 4), 10); return n > 1000 && n < 3000 ? n : null; };
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const enc = encodeURIComponent;

// Markup in abstracts (Crossref sends JATS XML) as plain text.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const entities = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
export function plainText(s) {
  return clean(entities(String(s ?? '')
    .replace(/<\/?(jats:)?(p|sec|title)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')))
    .replace(/^abstract\s*[:.]?\s+/i, '');
}

// A title: only what is surely markup goes (tags of HTML, JATS and MathML), so "for p < q and q > r" stays (0.56.1).
const MARKUP = /<\/?(?:(?:jats|mml|m):[\w-]+|math|m(?:i|n|o|s|text|row|sub|sup|subsup|frac|sqrt|root|over|under|underover|style|space|fenced|table|tr|td|padded|multiscripts)|semantics|i|b|u|s|em|strong|sub|sup|font|small|big|tt|span|scp|sc|br|p|title|inline-formula|tex-math|inf)(?:\s[^<>]*)?\/?>/gi;
export const plainTitle = (s) => {
  const bare = String(s ?? '').replace(/<((?:mml:)?annotation(?:-xml)?)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(MARKUP, '');
  return clean(entities(bare));
};
// The records of an answer: one broken entry leaves out itself, not all the others (0.56.1).
function each(list, fn) {
  let broken = 0;
  const all = Array.isArray(list) ? list : [];
  const out = all.map((x, i) => { try { return x && typeof x === 'object' ? fn(x, i) : null; } catch { broken += 1; return null; } }).filter(Boolean);
  if (broken && broken === all.length) throw unreadable('no entry reads');
  return out;
}
// An answer that is not what the source promises (an error page); research.js says so instead of "0 hits".
const unreadable = (why) => Object.assign(new Error(why), { code: 'parse' });

// Words of a query for interfaces with their own query language: no operators, no quotes.
export const words = (q, max = 12) => clean(String(q).replace(/[\\/:()[\]{}^~*?"!<>|&+=,;]/g, ' ')).split(' ').filter(Boolean).slice(0, max);
const span = (a, b) => (clean(a) ? (clean(b) && clean(b) !== clean(a) ? `${clean(a)}-${clean(b)}` : clean(a)) : '');   // pages "2088-2097"
const isCc = (url) => /creativecommons\.org|\/licenses\/(by|cc0)/i.test(String(url || ''));

// ------------------------------------------------------------------ OpenAlex
const OA_SELECT = 'id,doi,title,display_name,publication_year,type,ids,open_access,best_oa_location,primary_location,locations,authorships,cited_by_count,abstract_inverted_index,is_retracted,biblio';
const oaKind = (v) => ({ publishedVersion: 'published', acceptedVersion: 'accepted', submittedVersion: 'preprint' }[v] || 'other');

function oaAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const out = [];
  for (const [word, places] of Object.entries(inv)) for (const p of places || []) out[p] = word;
  return clean(out.filter(Boolean).join(' '));
}

function oaRecord(w, rank) {
  const ids = w.ids || {};
  const fromDoi = splitDoi(w.doi || ids.doi);
  const locs = Array.isArray(w.locations) && w.locations.length ? w.locations : [w.primary_location, w.best_oa_location].filter(Boolean);
  let arxiv = fromDoi.arxiv;
  const versions = locs.map((l) => {
    const url = l.landing_page_url || l.pdf_url || '';
    const ax = arxivFromUrl(url) || arxivFromUrl(l.pdf_url);
    if (ax && !arxiv) arxiv = ax;
    const host = l.source?.display_name || l.raw_source_name || hostOf(url);
    return { kind: ax ? 'preprint' : oaKind(l.version), free: !!l.is_oa, url, pdf: l.pdf_url || '', host, license: l.license || '' };
  });
  const type = { article: 'article', 'book-chapter': 'chapter', book: 'book', preprint: 'preprint', dissertation: 'thesis', review: 'article', letter: 'article' }[w.type] || (w.type ? 'other' : 'article');
  return {
    source: 'openalex', rank,
    title: plainTitle(w.title || w.display_name),
    authors: (w.authorships || []).map((a) => clean(a.author?.display_name || a.raw_author_name)).filter(Boolean),
    year: w.publication_year || null,
    venue: clean(w.primary_location?.source?.display_name),
    volume: clean(w.biblio?.volume), pages: span(w.biblio?.first_page, w.biblio?.last_page),
    ...(w.is_retracted === true ? { retracted: true } : {}),
    type,
    abstract: oaAbstract(w.abstract_inverted_index),
    cited: w.cited_by_count || 0,
    ids: { doi: fromDoi.doi, arxiv, pmid: normPmid(ids.pmid), pmcid: normPmcid(ids.pmcid), openalex: String(w.id || '').replace(/^https?:\/\/openalex\.org\//, '') },
    versions,
  };
}

const openalex = {
  id: 'openalex', name: 'OpenAlex', home: 'https://openalex.org', cors: 'yes', keyed: true, what: { en: 'all disciplines, with the free copies Unpaywall knows', de: 'alle Fächer, mit den freien Fassungen aus Unpaywall' },
  key: (s) => (s.openalexKey ? `&api_key=${enc(s.openalexKey)}` : ''),
  requests(q, s, limit) {
    const k = this.key(s);
    const one = (path) => [{ url: `https://api.openalex.org/works/${path}?select=${OA_SELECT}${k}`, as: 'json', one: true }];
    if (q.kind === 'doi') return one(`doi:${enc(q.value)}`);
    if (q.kind === 'arxiv') return one(`doi:10.48550/arxiv.${enc(q.value)}`);
    if (q.kind === 'pmid') return one(`pmid:${q.value}`);
    if (q.kind === 'pmcid') return one(`pmcid:${q.value}`);
    return [{ url: `https://api.openalex.org/works?search=${enc(q.value)}&per-page=${limit}&select=${OA_SELECT}${k}`, as: 'json' }];
  },
  versionRequests(work, s) {
    return work.title ? [{ url: `https://api.openalex.org/works?filter=title.search:${enc(words(work.title, 16).join(' '))}&per-page=6&select=${OA_SELECT}${this.key(s)}`, as: 'json' }] : [];
  },
  parse(data, req) {
    const list = req.one ? (data && data.id ? [data] : []) : data?.results || [];
    return each(list, oaRecord);
  },
};

// ------------------------------------------------------------------ Crossref
const CR_SELECT = 'DOI,title,subtitle,author,issued,container-title,type,license,link,relation,is-referenced-by-count,publisher,abstract,ISBN,URL,volume,page,article-number';
function crRecord(m, rank) {
  if (/^crossref listing of deleted dois$/i.test(clean((m['container-title'] || [])[0]))) return null;   // a DOI that was taken back
  const doi = normDoi(m.DOI);
  const now = Date.now();
  const openLicense = (m.license || []).some((l) => isCc(l.URL) && (!l.start?.timestamp || l.start.timestamp <= now) && (l['content-version'] || 'vor') !== 'am');
  const preprint = m.type === 'posted-content' || m.subtype === 'preprint';
  const pdf = (m.link || []).find((l) => /pdf/i.test(l['content-type'] || '') && (l['intended-application'] || '') !== 'similarity-checking');
  const versions = [{ kind: preprint ? 'preprint' : 'published', free: openLicense || preprint, url: `https://doi.org/${doi}`, pdf: openLicense && pdf ? pdf.URL : '', host: clean(m.publisher), license: (m.license || []).map((l) => l.URL).find(isCc) || '' }];
  // Preprints Crossref knows (has-preprint) are versions too; arXiv ones carry their id.
  for (const rel of m.relation?.['has-preprint'] || []) {
    const s = splitDoi(rel.id);
    if (s.arxiv) versions.push({ kind: 'preprint', free: true, url: `https://arxiv.org/abs/${s.arxiv}`, pdf: `https://arxiv.org/pdf/${s.arxiv}`, host: 'arXiv' });
    else if (s.doi) versions.push({ kind: 'preprint', free: true, url: `https://doi.org/${s.doi}`, host: '' });
  }
  const type = { 'journal-article': 'article', 'proceedings-article': 'article', 'book-chapter': 'chapter', book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book', 'posted-content': 'preprint', dissertation: 'thesis' }[m.type] || 'other';
  const title = plainTitle([...(m.title || []).slice(0, 1), ...(m.subtitle || []).slice(0, 1)].join(': '));
  return {
    source: 'crossref', rank, title,
    authors: (m.author || []).map((a) => clean(a.name || [a.given, a.family].filter(Boolean).join(' '))).filter(Boolean),
    year: year(m.issued?.['date-parts']?.[0]?.[0]),
    venue: plainTitle((m['container-title'] || [])[0] || (type === 'book' ? m.publisher : '')),
    volume: clean(m.volume), pages: clean(m.page || m['article-number']),
    type, abstract: plainText(m.abstract), cited: m['is-referenced-by-count'] || 0,
    ids: { doi, isbn: (m.ISBN || []).map((x) => x.replace(/-/g, '')) },
    versions,
  };
}

const CR_BOOKS = ['book', 'monograph', 'edited-book', 'reference-book'].map((x) => `,type:${x}`).join('');
const crossref = {
  id: 'crossref', name: 'Crossref', home: 'https://www.crossref.org', cors: 'yes', what: { en: 'every DOI, published versions', de: 'alle DOIs, veröffentlichte Fassungen' },
  requests(q, _s, limit) {
    if (q.kind === 'doi') return [{ url: `https://api.crossref.org/works/${enc(q.value)}`, as: 'json', one: true }];
    // every chapter carries the ISBN of its book: the book is asked for by itself, so it is not lost among them (0.56.1)
    if (q.kind === 'isbn') return [CR_BOOKS, ''].map((only) => ({ url: `https://api.crossref.org/works?filter=isbn:${enc(q.value)}${only}&rows=${limit}&select=${CR_SELECT}`, as: 'json' }));
    if (q.kind !== 'text') return [];
    return [{ url: `https://api.crossref.org/works?query.bibliographic=${enc(q.value)}&rows=${limit}&select=${CR_SELECT}`, as: 'json' }];
  },
  versionRequests(work) {
    if (!work.title || work.ids.doi) return [];
    const who = (work.authors[0] || '').split(' ').pop();
    return [{ url: `https://api.crossref.org/works?query.bibliographic=${enc(`${work.title} ${who}`)}&rows=5&select=${CR_SELECT}`, as: 'json' }];
  },
  parse(data, req) {
    const list = req.one ? (data?.message ? [data.message] : []) : data?.message?.items || [];
    return each(list, crRecord);
  },
};

// ------------------------------------------------------------------ arXiv (Atom; the browser may not read it directly)
function arxivRecords(xml) {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement?.localName !== 'feed') throw unreadable('not an Atom feed');   // 0.56.1: an error page was "0 hits"
  const NS = 'http://www.w3.org/2005/Atom';
  const AX = 'http://arxiv.org/schemas/atom';
  const text = (el, tag, ns = NS) => clean(el.getElementsByTagNameNS(ns, tag)[0]?.textContent);
  return [...doc.getElementsByTagNameNS(NS, 'entry')].map((e, i) => {
    if (/arxiv\.org\/api\/errors/.test(text(e, 'id'))) throw unreadable('arXiv says it could not read the question');
    const id = normArxiv(text(e, 'id').replace(/^https?:\/\/arxiv\.org\/abs\//, ''));
    if (!id) return null;
    const doi = normDoi(text(e, 'doi', AX));
    const journal = text(e, 'journal_ref', AX);
    const versions = [{ kind: 'preprint', free: true, url: `https://arxiv.org/abs/${id}`, pdf: `https://arxiv.org/pdf/${id}`, host: 'arXiv', license: '' }];
    if (doi) versions.push({ kind: 'published', free: false, url: `https://doi.org/${doi}`, host: journal || '' });
    return {
      source: 'arxiv', rank: i,
      title: text(e, 'title'),
      authors: [...e.getElementsByTagNameNS(NS, 'author')].map((a) => text(a, 'name')).filter(Boolean),
      year: year(text(e, 'published')),
      venue: journal,
      type: doi || journal ? 'article' : 'preprint',
      abstract: text(e, 'summary'),
      cited: 0,
      ids: { arxiv: id, doi },
      versions,
    };
  }).filter(Boolean);
}

// arXiv does not keep these words: "all:and" finds nothing, and with AND the whole question then finds nothing (0.56.1)
export const NOT_KEPT = new Set('a an and are as at be but by for from if in into is it its no not of on or such that the their then there these they this to was were which will with'.split(' '));
const arxivQuery = (ws, field = 'all') => {
  const kept = ws.filter((w) => !NOT_KEPT.has(w.toLowerCase()));
  return (kept.length ? kept : ws).map((w) => `${field}:${w}`).join(' AND ');
};
const arxiv = {
  id: 'arxiv', name: 'arXiv', home: 'https://arxiv.org', cors: 'no', gap: 3100, ttl: 3600, what: { en: 'preprints in physics, maths and computer science', de: 'Preprints aus Physik, Mathematik und Informatik' },
  requests(q, _s, limit) {
    if (q.kind === 'arxiv') return [{ url: `https://export.arxiv.org/api/query?id_list=${enc(q.value)}&max_results=1`, as: 'text' }];
    if (q.kind !== 'text') return [];
    const ws = words(q.value, 14);
    return ws.length ? [{ url: `https://export.arxiv.org/api/query?search_query=${enc(arxivQuery(ws))}&sortBy=relevance&max_results=${limit}`, as: 'text' }] : [];
  },
  versionRequests(work) {
    if (!work.title || work.ids.arxiv) return [];
    const ws = words(work.title, 16).filter((w) => w.length > 2 && !NOT_KEPT.has(w.toLowerCase())).slice(0, 8);
    const who = normArxivAuthor(work.authors[0]);
    const query = arxivQuery(ws, 'ti') + (who ? ` AND au:${who}` : '');
    return ws.length ? [{ url: `https://export.arxiv.org/api/query?search_query=${enc(query)}&max_results=5`, as: 'text' }] : [];
  },
  parse: (xml) => arxivRecords(xml),
};
function normArxivAuthor(name) {
  const last = clean(name).split(' ').pop() || '';
  return last.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z-]/g, '');
}

// ------------------------------------------------------------------ Semantic Scholar
const S2_FIELDS = 'title,year,authors,externalIds,openAccessPdf,venue,citationCount,abstract,publicationTypes,isOpenAccess';
function s2Record(p, rank) {
  const x = p.externalIds || {};
  const doi = splitDoi(x.DOI);
  const arxivId = normArxiv(x.ArXiv) || doi.arxiv;
  const versions = [];
  const oa = p.openAccessPdf;
  if (oa?.url) {
    const ax = arxivFromUrl(oa.url);
    const kind = ax ? 'preprint' : /GOLD|HYBRID|BRONZE/i.test(oa.status || '') ? 'published' : 'other';
    versions.push({ kind, free: true, url: oa.url, pdf: /\.pdf($|\?)/i.test(oa.url) || ax ? oa.url : '', host: hostOf(oa.url), license: oa.license || '' });
  }
  if (doi.doi) versions.push({ kind: 'published', free: false, url: `https://doi.org/${doi.doi}`, host: clean(p.venue) });
  if (arxivId) versions.push({ kind: 'preprint', free: true, url: `https://arxiv.org/abs/${arxivId}`, pdf: `https://arxiv.org/pdf/${arxivId}`, host: 'arXiv' });
  const types = p.publicationTypes || [];
  return {
    source: 's2', rank,
    title: plainTitle(p.title),
    authors: (p.authors || []).map((a) => clean(a.name)).filter(Boolean),
    year: p.year || null,
    venue: clean(p.venue),
    type: types.includes('Book') ? 'book' : types.includes('JournalArticle') || types.includes('Conference') ? 'article' : arxivId && !doi.doi ? 'preprint' : 'article',
    abstract: clean(p.abstract), cited: p.citationCount || 0,
    ids: { doi: doi.doi, arxiv: arxivId, pmid: normPmid(x.PubMed), pmcid: x.PubMedCentral ? normPmcid(`PMC${x.PubMedCentral}`) : '', s2: p.paperId || '' },
    versions,
  };
}

const s2 = {
  id: 's2', name: 'Semantic Scholar', home: 'https://www.semanticscholar.org', cors: 'try', keyed: true, gap: 1100, what: { en: 'all disciplines, links to free PDFs', de: 'alle Fächer, Links zu freien PDFs' },
  headers: (s) => (s.s2Key ? { 'x-api-key': s.s2Key } : {}),
  requests(q, s, limit) {
    const one = (id) => [{ url: `https://api.semanticscholar.org/graph/v1/paper/${id}?fields=${S2_FIELDS}`, as: 'json', one: true, headers: this.headers(s) }];
    if (q.kind === 'doi') return one(`DOI:${enc(q.value)}`);
    if (q.kind === 'arxiv') return one(`arXiv:${enc(q.value)}`);
    if (q.kind === 'pmid') return one(`PMID:${q.value}`);
    if (q.kind === 'pmcid') return one(`PMCID:${q.value.replace(/^PMC/, '')}`);
    if (q.kind !== 'text') return [];
    return [{ url: `https://api.semanticscholar.org/graph/v1/paper/search?query=${enc(q.value)}&limit=${limit}&fields=${S2_FIELDS}`, as: 'json', headers: this.headers(s) }];
  },
  versionRequests(work, s) {
    return work.title ? [{ url: `https://api.semanticscholar.org/graph/v1/paper/search/match?query=${enc(work.title)}&fields=${S2_FIELDS}`, as: 'json', headers: this.headers(s) }] : [];
  },
  parse(data, req) {
    const list = req.one ? (data?.paperId ? [data] : []) : data?.data || [];
    return each(list, s2Record);
  },
};

// ------------------------------------------------------------------ Europe PMC (life sciences, medicine, nursing)
function epmcRecord(r, rank) {
  const pmcid = normPmcid(r.pmcid);
  const free = r.isOpenAccess === 'Y' || r.inEPMC === 'Y';
  const versions = [];
  if (r.source === 'PPR') {
    versions.push({ kind: 'preprint', free: true, url: `https://europepmc.org/article/PPR/${r.id}`, host: 'Europe PMC' });
  } else if (pmcid) {
    versions.push({ kind: r.authMan === 'Y' || r.epmcAuthMan === 'Y' ? 'accepted' : 'published', free, url: `https://europepmc.org/article/PMC/${pmcid}`, pdf: r.hasPDF === 'Y' ? `https://europepmc.org/articles/${pmcid}?pdf=render` : '', host: 'Europe PMC', license: r.license || '' });
  }
  for (const f of r.fullTextUrlList?.fullTextUrl || []) {
    if (!f.url || /europepmc\.org/i.test(f.url)) continue;
    const open = f.availabilityCode === 'OA' || f.availabilityCode === 'F';
    versions.push({ kind: f.documentStyle === 'doi' ? 'published' : 'other', free: open, url: f.url, pdf: f.documentStyle === 'pdf' && open ? f.url : '', host: f.site || hostOf(f.url) });
  }
  if (r.doi) versions.push({ kind: r.source === 'PPR' ? 'preprint' : 'published', free: r.source === 'PPR', url: `https://doi.org/${normDoi(r.doi)}`, host: clean(r.journalInfo?.journal?.title || r.journalTitle) });
  const authors = (r.authorList?.author || []).map((a) => clean(a.firstName && a.lastName ? `${a.firstName} ${a.lastName}` : a.fullName || a.collectiveName)).filter(Boolean);
  return {
    source: 'europepmc', rank,
    title: plainTitle(r.title).replace(/\.$/, ''),
    authors: authors.length ? authors : clean(r.authorString).replace(/\.$/, '').split(/,\s*/).filter(Boolean),
    year: year(r.pubYear),
    venue: clean(r.journalInfo?.journal?.title || r.journalTitle || r.bookOrReportDetails?.publisher),
    volume: clean(r.journalInfo?.volume), pages: clean(r.pageInfo),
    type: r.source === 'PPR' ? 'preprint' : r.pubModel === 'Book' || r.hasBook === 'Y' ? 'book' : 'article',
    abstract: plainText(r.abstractText), cited: r.citedByCount || 0,
    ids: { doi: splitDoi(r.doi).doi, pmid: normPmid(r.pmid), pmcid },
    versions,
  };
}

const europepmc = {
  id: 'europepmc', name: 'Europe PMC', home: 'https://europepmc.org', cors: 'yes', what: { en: 'medicine, nursing and life sciences', de: 'Medizin, Pflege und Biowissenschaften' },
  requests(q, _s, limit) {
    const query = { doi: `DOI:"${q.value}"`, pmid: `EXT_ID:${q.value} AND SRC:MED`, pmcid: `PMCID:${q.value}` }[q.kind] || (q.kind === 'text' ? q.value : '');
    return query ? [{ url: `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${enc(query)}&format=json&resultType=core&pageSize=${limit}`, as: 'json' }] : [];
  },
  versionRequests(work) {
    return work.title && !work.ids.pmid ? [{ url: `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${enc(`TITLE:"${words(work.title, 16).join(' ')}"`)}&format=json&resultType=core&pageSize=5`, as: 'json' }] : [];
  },
  parse: (data) => each(data?.resultList?.result, epmcRecord),
};

// ------------------------------------------------------------------ DOAJ (open access journals)
function doajRecord(r, rank) {
  const b = r.bibjson || {};
  const doi = normDoi((b.identifier || []).find((x) => String(x.type).toLowerCase() === 'doi')?.id);
  const links = (b.link || []).filter((l) => l.url);
  const versions = links.map((l) => ({ kind: 'published', free: true, url: l.url, pdf: /pdf/i.test(l.content_type || '') ? l.url : '', host: clean(b.journal?.publisher) || hostOf(l.url) }));
  if (doi) versions.push({ kind: 'published', free: true, url: `https://doi.org/${doi}`, host: clean(b.journal?.publisher) });
  if (!versions.length && r.id) versions.push({ kind: 'published', free: true, url: `https://doaj.org/article/${r.id}`, host: 'DOAJ' });
  return {
    source: 'doaj', rank,
    title: plainTitle(b.title),
    authors: (b.author || []).map((a) => clean(a.name)).filter(Boolean),
    year: year(b.year),
    venue: clean(b.journal?.title),
    volume: clean(b.journal?.volume), pages: span(b.start_page, b.end_page),
    type: 'article', abstract: plainText(b.abstract), cited: 0,
    ids: { doi },
    versions,
  };
}

const doaj = {
  id: 'doaj', name: 'DOAJ', home: 'https://doaj.org', cors: 'yes', what: { en: 'articles in open access journals', de: 'Artikel aus Open-Access-Zeitschriften' },
  requests(q, _s, limit) {
    const query = q.kind === 'doi' ? `doi:"${q.value}"` : q.kind === 'text' ? words(q.value).join(' ') : '';
    return query ? [{ url: `https://doaj.org/api/search/articles/${enc(query)}?pageSize=${limit}`, as: 'json' }] : [];
  },
  versionRequests(work) {
    return work.title && !work.ids.doi ? [{ url: `https://doaj.org/api/search/articles/${enc(`bibjson.title:"${words(work.title, 16).join(' ')}"`)}?pageSize=5`, as: 'json' }] : [];
  },
  parse: (data) => each(data?.results, doajRecord),
};

// ------------------------------------------------------------------ DOAB (open access books, DSpace REST)
function doabRecord(item, rank) {
  const md = Array.isArray(item.metadata) ? item.metadata : [];
  const all = (k) => md.filter((m) => m.key === k).map((m) => clean(m.value)).filter(Boolean);
  const first = (...ks) => { for (const k of ks) { const v = all(k)[0]; if (v) return v; } return ''; };
  const doi = normDoi(first('oapen.identifier.doi', 'dc.identifier.doi'));
  const handle = item.handle ? `https://directory.doabooks.org/handle/${item.handle}` : '';
  const versions = [];
  for (const b of item.bitstreams || []) {
    if (b.bundleName && b.bundleName !== 'ORIGINAL') continue;
    if (!/pdf|epub/i.test(`${b.mimeType} ${b.format} ${b.name}`) || !b.retrieveLink) continue;
    versions.push({ kind: 'published', free: true, url: handle || `https://directory.doabooks.org${b.retrieveLink}`, pdf: `https://directory.doabooks.org${b.retrieveLink}`, host: 'DOAB', license: first('dc.rights.uri', 'dc.rights') });
  }
  for (const u of [...all('oapen.identifier.downloadUrl'), ...all('dc.identifier.uri')]) {
    if (/^https?:/.test(u) && !/\/handle\//.test(u)) versions.push({ kind: 'published', free: true, url: u, pdf: /\.pdf($|\?)|\/bitstream\//i.test(u) ? u : '', host: hostOf(u) });
  }
  if (handle && !versions.length) versions.push({ kind: 'published', free: true, url: handle, host: 'DOAB' });
  if (doi) versions.push({ kind: 'published', free: true, url: `https://doi.org/${doi}`, host: first('publisher.name', 'dc.publisher') });
  return {
    source: 'doab', rank,
    title: first('dc.title') || clean(item.name),
    authors: [...all('dc.contributor.author'), ...all('dc.contributor.editor')].map(firstLast),
    year: year(first('dc.date.issued')),
    venue: first('publisher.name', 'dc.publisher', 'oapen.relation.isPublishedBy'),
    type: 'book', abstract: plainText(first('dc.description.abstract')), cited: 0,
    ids: { doi, isbn: [...all('oapen.identifier.isbn'), ...all('dc.identifier.isbn')].map((x) => x.replace(/[^\dX]/gi, '')) },
    versions,
  };
}

// "Doe, Jane" -> "Jane Doe"
const firstLast = (name) => { const m = String(name).match(/^([^,]+),\s*(.+)$/); return m ? `${m[2]} ${m[1]}` : name; };

const doab = {
  id: 'doab', name: 'DOAB', home: 'https://www.doabooks.org', cors: 'try', what: { en: 'open access books', de: 'Open-Access-Bücher' },
  requests(q, _s, limit) {
    const query = q.kind === 'isbn' || q.kind === 'doi' ? q.value : q.kind === 'text' ? words(q.value).join(' ') : '';
    return query ? [{ url: `https://directory.doabooks.org/rest/search?query=${enc(query)}&expand=metadata,bitstreams&limit=${limit}`, as: 'json' }] : [];
  },
  versionRequests: () => [],
  parse: (data) => each(Array.isArray(data) ? data : data?.items, doabRecord),
};

// ------------------------------------------------------------------ nLab (0.51.0; the browser may not read it directly)
// Its pages have no authors and no year; find() instead of parse(): the list of titles is on this device (nlab.js).
const nlab = {
  id: 'nlab', name: 'nLab', home: 'https://ncatlab.org', cors: 'no', gap: 2000, ttl: 86400, what: { en: 'definitions, theorems and proofs in mathematics and physics', de: 'Definitionen, Sätze und Beweise aus Mathematik und Physik' },
  requests: (q) => (q.kind === 'text' ? [{ url: NLAB_ALL, as: 'text', once: true }] : []),
  find: async (q, get, limit) => (await nlabByTitle(q.value, get, limit)).map((p, i) => ({
    source: 'nlab', rank: i, title: p.title, authors: [], year: null, venue: 'nLab', type: 'page', abstract: '', cited: 0,
    ids: { nlab: p.title }, versions: [{ kind: 'other', free: true, url: p.url, pdf: '', host: 'nLab', license: '' }],
  })),
};

// ------------------------------------------------------------------ INSPIRE (0.56.0; API read and tried 26.12.2026)
// High energy physics complete, with the journal reference; no key, the browser may read it, 15 requests in 5 seconds.
const IN_FIELDS = 'titles,authors.full_name,dois,arxiv_eprints,publication_info,document_type,citation_count,abstracts,earliest_date,texkeys,isbns';
function inspireRecord(hit, rank) {
  const m = hit.metadata || {};
  const doi = splitDoi((m.dois || [])[0]?.value).doi;
  const arxivId = normArxiv((m.arxiv_eprints || [])[0]?.value);
  const pub = (m.publication_info || []).find((x) => x.journal_title) || (m.publication_info || [])[0] || {};
  const kinds = m.document_type || [];
  const versions = [];
  if (doi) versions.push({ kind: 'published', free: false, url: `https://doi.org/${doi}`, host: clean(pub.journal_title) });
  if (arxivId) versions.push({ kind: 'preprint', free: true, url: `https://arxiv.org/abs/${arxivId}`, pdf: `https://arxiv.org/pdf/${arxivId}`, host: 'arXiv' });
  const page = m.control_number || hit.id;
  if (page) versions.push({ kind: 'other', free: false, url: `https://inspirehep.net/literature/${page}`, host: 'INSPIRE' });
  return {
    source: 'inspire', rank,
    title: plainTitle((m.titles || [])[0]?.title),
    authors: (m.authors || []).slice(0, 60).map((a) => clean(String(a.full_name || '').split(/\s*,\s*/).reverse().join(' '))).filter(Boolean),
    year: year(pub.year) || year(m.earliest_date),
    venue: clean(String(pub.journal_title || '').replace(/\.(?=[A-Z])/g, '. ')),
    volume: pub.journal_title ? clean(pub.journal_volume) : '', pages: pub.journal_title ? span(pub.page_start, pub.page_end) || clean(pub.artid) : '',
    type: kinds.includes('book') ? 'book' : kinds.includes('book chapter') ? 'chapter' : kinds.includes('thesis') ? 'thesis' : doi || pub.journal_title ? 'article' : 'preprint',
    abstract: plainText((m.abstracts || [])[0]?.value), cited: m.citation_count || 0,
    ids: { doi, arxiv: arxivId, isbn: (m.isbns || []).map((x) => String(x.value || '').replace(/-/g, '')).filter(Boolean) },
    versions,
  };
}
const inspire = {
  fields: IN_FIELDS,
  id: 'inspire', name: 'INSPIRE', home: 'https://inspirehep.net', cors: 'yes', gap: 400, what: { en: 'particle and high energy physics, with the journal reference', de: 'Teilchen- und Hochenergiephysik, mit der Stelle in der Zeitschrift' },
  requests(q, _s, limit) {
    const ask = (x) => [{ url: `https://inspirehep.net/api/literature?q=${enc(x)}&size=${limit}&fields=${IN_FIELDS}`, as: 'json' }];
    if (q.kind === 'doi') return ask(`doi ${q.value}`);
    if (q.kind === 'arxiv') return ask(`arxiv:${q.value}`);
    if (q.kind !== 'text') return [];
    const ws = words(q.value, 14);
    return ws.length ? ask(ws.join(' ')) : [];
  },
  versionRequests(work) {
    const q = work.ids.doi ? { kind: 'doi', value: work.ids.doi } : work.ids.arxiv ? { kind: 'arxiv', value: work.ids.arxiv } : null;
    return q ? this.requests(q, null, 2) : [];
  },
  parse: (data) => each(data?.hits?.hits, inspireRecord).filter((r) => r.title),
};

// ------------------------------------------------------------------ DNB (0.57.0; tried 29.12.2026)
// The German National Library: dissertations and other theses that are free to read. No key, the browser may read it.
// Its index has no ranking, so works with the words in the title come first, then works that name them anywhere.
const DNB_SKIP = new Set('a an and of the in on for to with by from der die das den dem des und oder in im am an auf zu zur zum von vom mit für bei ein eine einer eines als aus'.split(' '));
export function dnbRecords(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw unreadable('not xml');
  const DC = 'http://purl.org/dc/elements/1.1/';
  const said = doc.getElementsByTagNameNS('http://www.loc.gov/zing/srw/diagnostic/', 'message')[0];
  if (said) throw unreadable(clean(said.textContent));
  return each([...doc.getElementsByTagNameNS('http://www.loc.gov/zing/srw/', 'recordData')], (e, i) => {
    const all = (n) => [...e.getElementsByTagNameNS(DC, n)].map((x) => clean(x.textContent)).filter(Boolean);
    const [title] = all('title').map((s) => s.split(' / ')[0]);
    const links = all('identifier');
    const file = links.find((u) => /^https?:\/\/d-nb\.info\/[\dX]+\/34$/i.test(u))?.replace(/^http:/, 'https:') || '';
    const home = links.find((u) => /^https?:\/\//.test(u) && !/d-nb\.info|nbn-resolving|doi\.org/i.test(u)) || links.find((u) => /nbn-resolving/.test(u)) || file;
    if (!title || !home) return null;
    const by = all('creator');
    const names = by.filter((s) => /\[(Verfasser|Autor)[^\]]*\]/i.test(s));
    const versions = [{ kind: 'published', free: true, url: home.replace(/^http:\/\/nbn-/, 'https://nbn-'), pdf: '', host: hostOf(home), license: '' }];
    if (file && file !== home) versions.push({ kind: 'published', free: true, url: file, pdf: '', host: 'DNB', license: '' });
    return {
      source: 'dnb', rank: i, title: plainTitle(title), authors: (names.length ? names : by.filter((s) => !/\[/.test(s))).map((s) => firstLast(clean(s.replace(/\[[^\]]*\]/g, '')))),
      year: year(all('date')[0]), venue: clean((all('publisher')[0] || '').split(' : ').pop()), type: 'thesis', abstract: '', cited: 0,
      ids: { doi: normDoi(links.find((u) => /10\.\d{4,9}\//.test(u))) }, versions,
    };
  });
}
const dnb = {
  id: 'dnb', name: 'DNB', home: 'https://www.dnb.de', cors: 'try', gap: 400, startsOff: true, what: { en: 'German National Library: free dissertations', de: 'Deutsche Nationalbibliothek: freie Dissertationen' },
  ask(q, field, limit) {
    const ws = words(q.value.replace(/[-'’]/g, ' '), 8).filter((w) => !DNB_SKIP.has(w.toLowerCase()));
    return ws.length ? { url: `https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&recordSchema=oai_dc&maximumRecords=${limit}&query=${enc(`${ws.map((w) => `${field}="${w}"`).join(' and ')} and location=onlinefree and catalog=dnb.hss`)}`, as: 'text' } : null;
  },
  requests(q, _s, limit) { const r = q.kind === 'text' ? this.ask(q, 'TIT', limit) : null; return r ? [r] : []; },
  async find(q, get, limit) {
    const found = dnbRecords(await get(this.ask(q, 'TIT', limit)));
    if (found.length < limit) {
      const known = new Set(found.map((r) => r.versions[0].url));
      found.push(...dnbRecords(await get(this.ask(q, 'WOE', limit))).filter((r) => !known.has(r.versions[0].url)));
    }
    return found.slice(0, limit).map((r, rank) => ({ ...r, rank }));
  },
  parse: (xml) => dnbRecords(xml),
};

// ------------------------------------------------------------------ only for "Learn" (0.57.0; tried 29.12.2026)
// OERSI asks programs to say who they are, which a browser cannot; so it goes through the fetcher or the Mac helper.
export const LEARN_ONLY = [
  { id: 'physicsse', name: 'Physics Stack Exchange', home: 'https://physics.stackexchange.com', cors: 'try', gap: 300 },
  { id: 'oersi', name: 'OERSI', home: 'https://oersi.org', cors: 'no', gap: 500, ttl: 3600 },
  { id: 'openstax', name: 'OpenStax', home: 'https://openstax.org', cors: 'try', gap: 500 },
];

export const SOURCES = [openalex, crossref, arxiv, inspire, s2, europepmc, doaj, doab, dnb, nlab];
export const sourceById = (id) => SOURCES.find((s) => s.id === id) || null;
