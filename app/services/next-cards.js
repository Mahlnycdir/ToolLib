// What comes before a card and what comes after it (0.55.1): from the links you or Claude set (derived_from) and from
// the AI fields of the cards: a card that "gives" what this one "needs" comes before it, one that needs what this one
// gives comes after it. No language model: words are compared.
//
//   around(d)        → { before: [{ d, why, sure }], after: [...], missing: ['…'] }
//                      why = the words that match ('' when it is a link of yours); missing = needs no card gives
//   routeOf(d)       → the cards to go through together: at most two before it, itself, at most two after it
//   newTie(cards)    → { from, to, why } two cards that belong together and are not linked yet, or null
//
// For Python readers: an inverted index word -> phrases, with rare words weighing more (like TF-IDF).
import { allNodes, nodeBySlug, normalize, onIndexChange, stem } from './search.js';
import { graph, relationsOf } from './relations.js';

const STOP = new Set(normalize('a an the of in on at to for with from by and or as is are be it its that this your you their each every one two any some not no into over under between without '
  + 'der die das ein eine eines einer von im in am mit für und oder als').split(' '));
const words = (s) => [...new Set(normalize(String(s).replace(/\$[^$]*\$/g, ' ')).split(/[^a-z0-9+]+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => stem(w)))];

let index = null;
onIndexChange((s) => { if (!s?.building) index = null; });
function build() {
  const rows = { needs: [], gives: [] }; const by = { needs: new Map(), gives: new Map() }; const seen = new Map();
  for (const d of allNodes()) {
    if (d.conflict) continue;
    for (const k of ['needs', 'gives']) for (const text of d[k] || []) {
      const w = words(text); if (!w.length) continue;
      const row = { d, text, w }; rows[k].push(row);
      for (const x of w) { if (!by[k].has(x)) by[k].set(x, []); by[k].get(x).push(row); seen.set(x, (seen.get(x) || 0) + 1); }
    }
  }
  const n = rows.needs.length + rows.gives.length || 1;
  return { by, weight: (x) => Math.log(1 + n / (seen.get(x) || 1)) };
}
// the phrases of the other side that say the same as `text`: most of the weight of both phrases has to be shared
function matches(text, side) {
  index ||= build();
  const w = words(text); const sum = (l) => l.reduce((s, x) => s + index.weight(x), 0); const all = sum(w); const out = new Map();
  for (const x of w) for (const row of index.by[side].get(x) || []) {
    if (out.has(row)) continue;
    const both = row.w.filter((y) => w.includes(y)); const share = sum(both) / Math.max(all, sum(row.w));
    if (share >= 0.6) out.set(row, share);
  }
  return [...out].map(([row, share]) => ({ d: row.d, share }));
}
function side(d, texts, other) {
  const best = new Map(); const open = [];
  for (const text of texts || []) {
    const list = matches(text, other).filter((x) => x.d.slug !== d.slug);
    // half the archive gives "an array": that says nothing
    if (list.length > 6) continue;
    if (!list.length) open.push(text);
    for (const x of list) if (!best.has(x.d.slug) || best.get(x.d.slug).share < x.share) best.set(x.d.slug, { d: x.d, why: text, share: x.share, sure: false });
  }
  return { found: [...best.values()].sort((a, b) => b.share - a.share), open };
}
export function around(d) {
  if (!d) return { before: [], after: [], missing: [] };
  const links = (list) => list.filter((x) => x && !x.conflict).map((x) => ({ d: x, why: '', share: 1, sure: true }));
  const one = (list) => [...new Map(list.reverse().map((x) => [x.d.slug, x])).values()].reverse();
  const need = side(d, d.needs, 'gives'); const give = side(d, d.gives, 'needs');
  const before = one([...links((d.derived || []).map((s) => nodeBySlug(s))), ...need.found]);
  const from = (graph().in.get(d.slug) || []).filter((e) => e.kind === 'derived').map((e) => nodeBySlug(e.from));
  const past = new Set(before.map((x) => x.d.slug));
  return { before, after: one([...links(from), ...give.found]).filter((x) => !past.has(x.d.slug)), missing: need.open };
}
export function routeOf(d) {
  const { before, after } = around(d);
  return [...before.slice(0, 2).reverse().map((x) => x.d), d, ...after.slice(0, 2).map((x) => x.d)].map((x) => x.slug);
}
export function newTie(cards) {
  for (const d of cards) {
    const { before } = around(d);
    const linked = new Set([...relationsOf(d.slug).out, ...relationsOf(d.slug).in].map((x) => x.d?.slug));
    const hit = before.find((x) => !x.sure && x.share >= 0.75 && !linked.has(x.d.slug));
    if (hit) return { from: d, to: hit.d, why: hit.why };
  }
  return null;
}
