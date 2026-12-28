// The filters of every search in Loom (0.52.0): which nodes stay, and how many each choice would leave. No surface
// here, so the tests can load it; shell/filter-bar.js draws it.
//
// A facet is one question about a node (which kind? checked?). facets = { type: ['formula'], checked: ['no'] } keeps
// what passes every facet; two choices inside one facet mean "one of them", only "has" means "all of them".
// For Python readers: a facet is a key, its choices a list, like {"type": ["formula"], "checked": ["no"]}.
import { allNodes, nodeBySlug, searchDetailed, searchScope } from './search.js';
import { titleOf } from './nodes.js';
import { isEntryOf, knownCollections } from './archive.js';
import { getLang } from '../i18n/i18n.js';

export const FACETS = ['type', 'archive', 'topic', 'source', 'checked', 'has'];
export const IN_ARCHIVE = '*';   // facet archive (0.56.3): in any collection; the other choices are the ids of collections
export const noFacets = () => Object.fromEntries(FACETS.map((f) => [f, []]));
export const facetCount = (facets) => FACETS.reduce((n, f) => n + (facets[f]?.length || 0), 0);

// the kinds that should name problems and carry the AI fields; a note without them is not a gap
const WANTS = new Set(['formula', 'definition', 'theorem', 'convention', 'term', 'calc', 'snippet']);
const hasProblems = (d) => d.problems.length > 0 || d.problems_de.length > 0;
const hasAi = (d) => d.needs.length > 0 && d.gives.length > 0 && d.useWhen.length > 0;

// a card in a topic is also in the topics above it (parent, any depth; a ring of parents ends)
function topicsOf(d) {
  const out = new Set(d.type === 'topic' ? [d.slug, ...d.parents] : d.topics);
  for (const id of out) for (const up of nodeBySlug(id)?.parents || []) out.add(up);
  return [...out];
}

// The choices a node belongs to. Topics of cards and groups of snippets are one facet: "t:anomalies", "g:numpy".
export function valuesOf(d, facet) {
  if (facet === 'type') return [d.type];
  if (facet === 'archive') { const ids = knownCollections().filter((c) => isEntryOf(c, d)).map((c) => c.id); return ids.length ? [IN_ARCHIVE, ...ids] : []; }
  if (facet === 'topic') return [...topicsOf(d).map((x) => `t:${x}`), ...(d.group ? [`g:${d.group}`] : [])];
  if (facet === 'source') return d.source ? [d.source] : [];
  if (facet === 'checked') return d.checked ? [d.checked] : [];
  const wants = WANTS.has(d.type);
  return [hasProblems(d) ? 'problems' : wants ? 'noProblems' : '', hasAi(d) ? 'ai' : wants ? 'noAi' : ''].filter(Boolean);
}

export function passes(d, facets, except = '') {
  return FACETS.every((f) => {
    const want = f === except ? [] : facets[f] || [];
    if (!want.length) return true;
    const got = valuesOf(d, f);
    return f === 'has' ? want.every((v) => got.includes(v)) : want.some((v) => got.includes(v));
  });
}

// What each choice of a facet would show, given the other facets: Map(choice → number), the largest first
// ("everything in the archive" before its collections).
// A chosen one stays in the list with 0, so it can always be taken back.
export function countsOf(pool, facets, facet) {
  const out = new Map((facets[facet] || []).map((v) => [v, 0]));
  for (const d of pool) if (passes(d, facets, facet === 'has' ? '' : facet)) for (const v of valuesOf(d, facet)) out.set(v, (out.get(v) || 0) + 1);
  return new Map([...out].sort((a, b) => (b[0] === IN_ARCHIVE) - (a[0] === IN_ARCHIVE) || b[1] - a[1] || a[0].localeCompare(b[0])));
}

// One search for every place: { hits, note, pool, on }. pool = what was found before the facets (for the counts).
// Without words the facets alone choose from all nodes, by title (or from list, in its order); without both, hits is
// everything there is.
export function findNodes(query, { filter = null, list = null, limit = Infinity, facets = noFacets(), scope = searchScope() } = {}) {
  const on = facetCount(facets) > 0;
  const refine = on ? (d) => passes(d, facets) : null;
  if (String(query).trim()) return { ...searchDetailed(query, { limit, filter, scope, refine }), on };
  const pool = (list || allNodes()).filter((d) => d && !d.conflict && (!filter || filter(d)));
  const hits = refine ? pool.filter(refine) : pool;
  const name = (d) => titleOf(d, getLang(), d.slug);
  if (on && !list) hits.sort((a, b) => name(a).localeCompare(name(b)));
  return { hits: hits.slice(0, limit), note: null, pool, on };
}
