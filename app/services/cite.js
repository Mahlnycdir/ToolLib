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
  };
}
export const linkOf = (w) => (w.doi ? `https://doi.org/${w.doi}` : w.arxiv ? `https://arxiv.org/abs/${w.arxiv}` : w.url || '');

// ---------------------------------------------------------------- BibTeX
const ascii = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]/g, '');
const STOP = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'and', 'to', 'for', 'with', 'der', 'die', 'das', 'ein', 'eine', 'zur', 'zum', 'und', 'von', 'uber', 'ueber']);
// "gies2012introduction" (lower case, like Google Scholar's keys)
export function bibKey(w) {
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
const tex = (s) => String(s).replace(/\\/g, '\\textbackslash{}').replace(/([&%$#_])/g, '\\$1').replace(/[{}]/g, (c) => `\\${c}`).replace(/~/g, '\\textasciitilde{}').replace(/\^/g, '\\textasciicircum{}');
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
export const STYLES = ['physics', 'apa'];
function authorList(w, style) {
  const names = w.authors.map(splitName);
  if (!names.length) return '';
  if (style === 'apa') {
    const one1 = (n) => (n.first ? `${n.last}, ${initials(n.first)}` : n.last);
    if (names.length > 20) return `${names.slice(0, 19).map(one1).join(', ')}, … ${one1(names[names.length - 1])}`;
    return names.length === 1 ? one1(names[0]) : `${names.slice(0, -1).map(one1).join(', ')}, & ${one1(names[names.length - 1])}`;
  }
  const one2 = (n) => (n.first ? `${initials(n.first)} ${n.last}` : n.last);
  if (names.length > 4) return `${one2(names[0])} et al.`;
  return names.length === 1 ? one2(names[0]) : `${names.slice(0, -1).map(one2).join(', ')} and ${one2(names[names.length - 1])}`;
}
const end = (s) => (/[.?!]$/.test(s) ? s : `${s}.`);
export function formatRef(w, style = 'physics') {
  const who = authorList(w, style);
  if (style === 'apa') {
    const parts = [who ? `${who} (${w.year || 'o. J.'}).` : '', end(w.title)];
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
