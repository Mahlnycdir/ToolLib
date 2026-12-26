// Sources for writing (0.36.0, P11/P23): a work as BibTeX and as a formatted reference, the sources of your pages
// together (the "Quellen-Regal" of a library), numbered in the order you cite them first.
// A work comes from the head of its clip (title, authors, year, venue, doi, arxiv, url, kind, site).
const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => String(x));
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// "Holger Gies" → { first: 'Holger', last: 'Gies' }; "Gies, Holger" too; a single word is a last name.
export function splitName(name) {
  const s = one(name);
  if (!s) return { first: '', last: '' };
  if (s.includes(',')) { const [last, first = ''] = s.split(',', 2); return { first: one(first), last: one(last) }; }
  const parts = s.split(' ');
  // a lone initial behind the name, as some databases leave it ("Holger Gies A"), is not part of it
  if (parts.length > 2 && /^[A-Z]\.?$/.test(parts[parts.length - 1]) && parts[parts.length - 2].length > 1) parts.pop();
  // particles stay with the last name: "Gerard 't Hooft", "Ludwig van Beethoven"
  let k = parts.length - 1;
  while (k > 1 && /^(van|von|der|de|den|del|della|di|da|du|le|la|'t|ten|ter)$/i.test(parts[k - 1])) k -= 1;
  return { first: parts.slice(0, k).join(' '), last: parts.slice(k).join(' ') };
}
const initials = (first) => first.split(/[\s.]+/).filter(Boolean).map((w) => (w.includes('-') ? w.split('-').map((x) => `${x[0]}.`).join('-') : `${w[0]}.`)).join(' ');

// A work from a clip's head (meta) and its slug.
export function workOf(meta = {}, slug = '') {
  const kind = one(meta.kind).toLowerCase();
  return {
    slug,
    kind,
    title: one(meta.title) || slug,
    authors: asList(meta.authors).map(one).filter(Boolean),
    year: /^\d{4}/.test(String(meta.year ?? '')) ? String(meta.year).slice(0, 4) : '',
    venue: one(meta.venue),
    doi: one(meta.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''),
    arxiv: one(meta.arxiv).replace(/^arxiv:/i, ''),
    url: /^https?:\/\//i.test(one(meta.url)) ? one(meta.url) : '',
    site: one(meta.site),
    key: /^[\w:.+/-]{1,80}$/.test(one(meta.bibkey)) ? one(meta.bibkey) : '',   // the key in your own .bib (0.56.0)
  };
}
export const linkOf = (w) => (w.doi ? `https://doi.org/${w.doi}` : w.arxiv ? `https://arxiv.org/abs/${w.arxiv}` : w.url || '');

// ---------------------------------------------------------------- BibTeX
const ascii = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]/g, '');
const STOP = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'and', 'to', 'for', 'with', 'der', 'die', 'das', 'ein', 'eine', 'zur', 'zum', 'und', 'von', 'uber', 'ueber']);
// "gies2012introduction" (lower case, like Google Scholar's keys)
export function bibKey(w) {
  if (w.key) return w.key;
  const last = ascii(splitName(w.authors[0] || '').last).toLowerCase() || 'anon';
  const word = (w.title.split(/\s+/).map((x) => ascii(x).toLowerCase()).find((x) => x.length > 2 && !STOP.has(x))) || 'work';
  return `${last}${w.year || ''}${word}`;
}
// unique keys for a list of works: a, b, c … behind keys that would clash
export function bibKeys(works) {
  const base = works.map(bibKey);
  const count = new Map();
  for (const k of base) count.set(k, (count.get(k) || 0) + 1);
  const seen = new Map();
  return base.map((k) => {
    if (count.get(k) === 1) return k;
    const n = seen.get(k) || 0;
    seen.set(k, n + 1);
    return `${k}${String.fromCharCode(97 + (n % 26))}`;
  });
}
// braces and the characters TeX treats specially; capitals of a title kept with an outer brace
const TEX = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
const tex = (s) => String(s).replace(/[\\&%$#_{}~^]/g, (c) => TEX[c] || `\\${c}`);   // in one go (0.56.0): the {} of a backslash was escaped again
// a title keeps its $math$ as it is (BibTeX passes it on to LaTeX)
const texTitle = (s) => String(s).split(/(\$[^$]+\$)/).map((part, i) => (i % 2 ? part : tex(part))).join('');
export function bibType(w) {
  if (w.kind === 'chapter' || w.kind === 'book-chapter') return 'incollection';
  if (w.kind === 'book' || w.kind === 'monograph') return 'book';
  if (w.kind === 'thesis' || w.kind === 'dissertation') return 'phdthesis';
  if (w.kind === 'proceedings-article' || w.kind === 'conference') return 'inproceedings';
  if (w.kind === 'page' || w.kind === 'document' || w.site || (!w.venue && !w.doi)) return w.arxiv && !w.site ? 'article' : 'misc';
  return 'article';
}
export function toBibtex(w, key = bibKey(w)) {
  const type = bibType(w);
  const f = [];
  if (w.authors.length) f.push(['author', w.authors.map((a) => { const n = splitName(a); return tex(n.first ? `${n.last}, ${n.first}` : n.last); }).join(' and ')]);
  f.push(['title', `{${texTitle(w.title)}}`]);
  if (w.venue) f.push([{ incollection: 'booktitle', inproceedings: 'booktitle', book: 'publisher', phdthesis: 'school', misc: 'howpublished' }[type] || 'journal', tex(w.venue)]);
  else if (type === 'article' && w.arxiv) f.push(['journal', `arXiv preprint arXiv:${tex(w.arxiv)}`]);
  if (w.year) f.push(['year', w.year]);
  // identifiers stay as they are (biblatex and the usual styles read them verbatim)
  if (w.doi) f.push(['doi', w.doi.replace(/[{}\s]/g, '')]);
  if (w.arxiv) { f.push(['eprint', w.arxiv.replace(/[{}\s]/g, '')]); f.push(['archivePrefix', 'arXiv']); }
  if (w.url && !w.doi && !w.arxiv) f.push(['url', w.url.replace(/[{}\s]/g, '')]);
  const width = Math.max(...f.map(([k]) => k.length));
  return `@${type}{${key},\n${f.map(([k, v]) => `  ${k.padEnd(width)} = {${v}}`).join(',\n')}\n}`;
}

// ---------------------------------------------------------------- formatted
// physics: "H. Gies, Introduction to the functional RG …, Lecture notes in physics (2012), arXiv:hep-ph/0611146."
// apa:     "Gies, H. (2012). Introduction to the functional RG …. Lecture notes in physics. https://doi.org/…"
// authoryear (0.56.0): "Gies, H. (2012a). …", in the text (Gies 2012a); alpha: as physics, in the text [Gie12].
export const STYLES = ['physics', 'apa', 'authoryear', 'alpha'];
export const cleanCite = (s) => (STYLES.includes(s) ? s : 'physics');
// Both name a source by its author and year; the list at the end then stands in that order, not in the one you cite.
export const namesSources = (style) => style === 'authoryear' || style === 'alpha';
function authorList(w, style) {
  const names = w.authors.map(splitName);
  if (!names.length) return '';
  if (style === 'apa' || style === 'authoryear') {
    const one1 = (n) => (n.first ? `${n.last}, ${initials(n.first)}` : n.last);
    if (names.length > 20) return `${names.slice(0, 19).map(one1).join(', ')}, … ${one1(names[names.length - 1])}`;
    return names.length === 1 ? one1(names[0]) : `${names.slice(0, -1).map(one1).join(', ')}, & ${one1(names[names.length - 1])}`;
  }
  const one2 = (n) => (n.first ? `${initials(n.first)} ${n.last}` : n.last);
  if (names.length > 4) return `${one2(names[0])} et al.`;
  return names.length === 1 ? one2(names[0]) : `${names.slice(0, -1).map(one2).join(', ')} and ${one2(names[names.length - 1])}`;
}
const end = (s) => (/[.?!]$/.test(s) ? s : `${s}.`);
// year: with its letter when an author has two works of one year ("2012a", from citeLabels)
export function formatRef(w, style = 'physics', { year = w.year, lang = 'de' } = {}) {
  const who = authorList(w, style);
  if (style === 'apa' || style === 'authoryear') {
    const when = year || (lang === 'en' ? 'n.d.' : 'o. J.');
    const parts = who ? [`${who} (${when}).`, end(w.title)] : style === 'apa' ? ['', end(w.title)] : [`${w.title} (${when}).`];
    if (w.venue) parts.push(end(w.venue));
    const link = linkOf(w);
    if (link) parts.push(link);
    return parts.filter(Boolean).join(' ');
  }
  let head = [who, w.title].filter(Boolean).join(', ');
  const ids = [w.arxiv ? `arXiv:${w.arxiv}` : '', w.doi ? `doi:${w.doi}` : '', !w.arxiv && !w.doi && w.url ? w.url : ''].filter(Boolean);
  if (w.venue) return end([head, [w.venue, w.year ? `(${w.year})` : ''].filter(Boolean).join(' '), ...ids].join(', '));
  if (w.year) head += ` (${w.year})`;
  return end([head, ...ids].join(', '));
}

// ---------------------------------------------------------------- names of sources in the text (0.56.0)
// works in the order you cite them → { names: Map slug → 'Gie12' | 'Gies 2012a', years: Map slug → '2012a', order: [slug] }
// alpha as BibTeX: one author three letters, two to four their initials, more the first three and "+".
const letters = (s) => ascii(s).replace(/[^A-Za-z]/g, '');
function nameFor(w, style, lang) {
  const last = w.authors.map((a) => splitName(a).last).filter(Boolean);
  if (style === 'alpha') {
    const init = (x) => { const parts = x.split(/[\s'-]+/).filter(Boolean); return parts.length > 1 && /^[a-z]/.test(parts[0]) ? parts.map((p) => letters(p)[0] || '').join('') : (letters(x)[0] || ''); };
    const who = !last.length ? letters(w.title).slice(0, 3) : last.length === 1 ? letters(last[0]).slice(0, 3) : last.length <= 4 ? last.map(init).join('') : `${last.slice(0, 3).map(init).join('')}+`;
    return `${who || '?'}${w.year ? w.year.slice(2) : ''}`;
  }
  const short = w.title.length > 40 ? `${w.title.slice(0, 38).trimEnd()}…` : w.title;
  const who = !last.length ? short : last.length === 1 ? last[0] : last.length === 2 ? `${last[0]} ${lang === 'en' ? 'and' : 'und'} ${last[1]}` : `${last[0]} et al.`;
  return `${who} ${w.year || (lang === 'en' ? 'n.d.' : 'o. J.')}`;
}
const LETTER = (n) => { let s = ''; for (let k = n + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s; return s; };
export function citeNames(works, style, lang = 'de') {
  const base = new Map(works.map((w) => [w.slug, nameFor(w, style, lang)]));
  const sortKey = (w) => `${w.authors.map((a) => { const n = splitName(a); return `${n.last} ${n.first}`; }).join(' ') || w.title}\u0001${w.year || '9999'}\u0001${w.title}`;
  const sorted = [...works].sort((a, b) => (style === 'alpha' ? base.get(a.slug).localeCompare(base.get(b.slug), lang) : 0) || sortKey(a).localeCompare(sortKey(b), lang) || a.slug.localeCompare(b.slug));
  const same = new Map();
  for (const w of sorted) { const k = base.get(w.slug); same.set(k, [...(same.get(k) || []), w.slug]); }
  const names = new Map(); const years = new Map();
  for (const w of sorted) {
    const k = base.get(w.slug);
    const group = same.get(k);
    const x = group.length > 1 ? LETTER(group.indexOf(w.slug)) : '';
    names.set(w.slug, k + (x && !w.year && style === 'authoryear' ? `-${x}` : x));
    years.set(w.slug, w.year ? w.year + x : x ? `${lang === 'en' ? 'n.d.' : 'o. J.'}-${x}` : '');
  }
  return { names, years, order: sorted.map((w) => w.slug) };
}

// ---------------------------------------------------------------- the sources of a set of pages
// pages: [{ slug, title, cites: [slug] }] in reading order; works: Map slug → work (the ones that exist).
// Returns [{ slug, n, work|null, pages: [page slugs], count }] in the order of first citation, then the works that
// are not cited yet (n = 0) in the order given (extra).
export function sourceShelf(pages, works, extra = []) {
  const out = new Map();
  for (const p of pages) {
    for (const slug of p.cites || []) {
      let e = out.get(slug);
      if (!e) { e = { slug, n: out.size + 1, work: works.get(slug) || null, pages: [], count: 0 }; out.set(slug, e); }
      e.count += 1;
      if (!e.pages.includes(p.slug)) e.pages.push(p.slug);
    }
  }
  const list = [...out.values()];
  for (const slug of extra) if (!out.has(slug)) list.push({ slug, n: 0, work: works.get(slug) || null, pages: [], count: 0 });
  return list;
}

// Numbers per section (P11): each section counts its sources from 1 in the order it cites them.
// sections: [{ id, cites: [slug] }] → Map id → [{ slug, n }]
export function numberPerSection(sections) {
  const out = new Map();
  for (const s of sections) {
    const seen = [];
    for (const slug of s.cites || []) if (!seen.includes(slug)) seen.push(slug);
    out.set(s.id, seen.map((slug, i) => ({ slug, n: i + 1 })));
  }
  return out;
}
