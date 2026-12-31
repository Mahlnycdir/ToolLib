// How the sources of a text are named (0.56.0): the numbers [1], [2] as before, or names made of author and year,
// [Gie12] and (Gies 2012). Names need the works first (two works of one author and year get a, b), so they are read
// before a text is drawn.
//   citing(slugs, style, lang) → { options, refs(cites) }: options go to renderMarkdown, refs() is the list at the end
//   citeBook(style, lang)      → for texts Loom writes itself (concept, document): cite(…) now, finish(…) at the end
// A line of the list: { n, mark, text }; mark is what stands in front ("[1]", "[Gie12]", '' for author and year).
import { nodeBySlug } from './search.js';
import { getNode } from './nodes.js';
import { bookSource, bookRefs } from './refs.js';
import { workOf, formatRef, cleanCite, namesSources, citeNames } from './cite.js';

// the sources a text cites with [@a; @b, p. 3], in order; code is no text
export function citedIn(md) {
  const out = [];
  for (const m of String(md).replace(/^(```|~~~)[\s\S]*?^\1/gm, '').matchAll(/\[@([^\]\n]+)\]/g)) {
    for (const part of m[1].split(';')) { const s = part.trim().match(/^@?([\w.-]+)\s*(?:,|$)/); if (s && !out.includes(s[1])) out.push(s[1]); }
  }
  return out;
}
export async function workBySlug(slug) {
  const d = nodeBySlug(slug);
  if (!d) return null;
  const n = await getNode(d.path).catch(() => null);
  return workOf(n?.meta || d, slug);
}
const line = (w, names, style, lang) => ({ mark: style === 'alpha' ? `[${names.names.get(w.slug)}]` : '', text: formatRef(w, style, { year: names.years.get(w.slug), lang }) });

export async function citing(slugs, style, lang = 'de') {
  style = cleanCite(style);
  const works = new Map();
  const get = async (slug) => { if (!works.has(slug)) works.set(slug, await workBySlug(slug)); return works.get(slug); };
  const named = namesSources(style);
  let names = null;
  if (named) { for (const s of slugs) await get(s); names = citeNames([...works.values()].filter(Boolean), style, lang); }
  return {
    options: named ? { citeStyle: style, citeLabel: (slug) => names.names.get(slug) || (works.has(slug) ? slug : ''), citeOrder: names.order } : {},
    has: (slug) => !named || works.has(slug),
    // cites: the map renderMarkdown filled (slug → { n })
    async refs(cites) {
      const list = [];
      for (const [slug, c] of cites) {
        const w = await get(slug);
        if (named && w && names.names.has(slug)) list.push({ n: c.n, slug, ...line(w, names, style, lang) });
        else list.push({ n: c.n, slug, mark: named ? (style === 'alpha' ? `[${slug}]` : '') : `[${c.n}]`, text: w ? formatRef(w, style, { lang }) : slug });
      }
      if (named) { const at = (r) => { const i = names.order.indexOf(r.slug); return i < 0 ? 1e9 : i; }; list.sort((a, b) => at(a) - at(b)); }
      return list;
    },
  };
}

// While the text is written nobody knows yet whether "Gies 2012" needs a letter, so a mark stands there until finish().
export function citeBook(style, lang = 'de') {
  style = cleanCite(style);
  const named = namesSources(style);
  const works = new Map();
  let names = null;
  const fix = () => { if (!names || names.order.length !== works.size) names = citeNames([...works.values()], style, lang); return names; };
  const wrap = (s) => (style === 'authoryear' ? `(${s})` : `[${s}]`);
  return {
    named,
    // what stands in the text for this source; n: its number when sources are numbered
    cite(slug, work, n) { if (!named) return String(n); works.set(slug, { ...work, slug }); return `\uE010${slug}\uE011`; },
    // parts: ["3", "4, p. 2"] → "[3; 4, p. 2]" or "(Gies 2012; …)"
    group: (parts, sep = '; ') => wrap(parts.join(named ? '; ' : sep)),
    finish: (md) => (named ? String(md).replace(/\uE010([^\uE011]*)\uE011/g, (_, s) => fix().names.get(s) || s) : md),
    // text: a line you already have (a source that is no work of yours)
    ref(slug, n, text = '') { if (!named) return { n, slug, mark: `[${n}]`, text }; const l = line(works.get(slug), fix(), style, lang); return { n, slug, mark: l.mark, text: text || l.text }; },
    sort: (refs) => (named ? [...refs].sort((a, b) => fix().order.indexOf(a.slug) - fix().order.indexOf(b.slug)) : refs),
  };
}

// Everything a page of a book needs to know about the others: the numbers of what is named (\ref) and the names of the
// sources, the same as in the PDF. Read once (from the device), then options() follows what you type.
//   options({ slug, body, title }) → for renderMarkdown;  covers(body) false: a source came in, read again
export async function bookContext(lib, { style, lang, body = '' } = {}) {
  const source = await bookSource(lib);
  const words = source.lang || lang;
  const cite = await citing([...new Set([...source.chapters.flatMap((c) => c.pages.flatMap((p) => citedIn(p.body))), ...citedIn(body)])], style, words);
  return {
    // the same as before? then nothing needs to be drawn again
    sign: JSON.stringify([style, bookRefs(source, { lang }).list, cite.options.citeOrder || [], cite.options.citeLabel ? cite.options.citeOrder.map(cite.options.citeLabel) : []]),
    options(x) { return { refs: bookRefs(source, { ...x, lang }), ...cite.options }; },
    covers: (text) => citedIn(text).every((s) => cite.has(s)),
  };
}
