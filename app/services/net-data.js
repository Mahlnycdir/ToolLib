// The data of the network (0.47): clusters, weights and seeds, so the network view (0.51) and the second brain
// (hub-gehirn.md H4) work on the same numbers. ENTE (07.12.): "diese Connections … mit gewissen Gewichtungen … so
// dass nichts veraltet bleibt … alles dynamisch sich ändert"; "ein seed System … mit einem Hauptseed und
// nebenseeds … für die Themen Cluster + homotopie seed für einen smoothen Übergang bei der Änderung der Auflösung".
//
// Decided 10.12.: the clusters build on the topics (a topic can sit in a topic above it, `parent`, any depth; a card
// can be in several topics); cards without a topic are grouped by their connections, computed and not stored. In the
// knowledge stand only rules and seeds (net/net.json); every weight is computed from them and from the cards, live,
// so it changes with every card. Weights learned from "helped / does not fit" go into the hub's database (05.12.).
//
//   net/net.json  { v: 1, seed, homotopy, seeds: { <cluster id>: n }, weights: { <kind>: 0…1 } }
//
// clusters()  → { roots: [cluster], byId: Map, of: Map slug → [cluster id] }
//   cluster   { id, kind: 'area' | 'topic' | 'auto', title, title_de, slug (topic node), parent, children: [id], cards: [slug] }
//   ids: "area:<name>", "topic:<slug>" (also for a topic only named in cards), "auto:<n>" (a group without topic)
// weightOf(edge) → 0…1, weights() → Map "from>to>kind" → weight
// seedOf(clusterId) → n, rng(seed) → () => 0…1 (the same numbers on every device)
import { KNOWLEDGE, editFile, readText } from './storage.js';
import { onNodesChange } from './search.js';
import { graph, onRelationsChange } from './relations.js';
import { noteChange } from './sync.js';

export const NET_FILE = 'net/net.json';

// How strongly a kind of connection ties two cards, before anything else counts. A proof, a derivation and "uses"
// carry the most; a convention little (almost every card hangs on the metric); a project holds many things loosely.
export const BASE = { derived: 1, proves: 1, uses: 0.9, solved: 0.9, parent: 0.8, page: 0.6, link: 0.5, cite: 0.4, convention: 0.3, member: 0.2 };
const MUTUAL = 1.25;      // both name each other
const SAME_TOPIC = 1.2;   // both are in a topic together

// ------------------------------------------------------------------ the file
let net = null;
const int32 = (v) => (Number.isInteger(v) ? v >>> 0 : null);
function clean(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const weights = {};
  for (const [k, v] of Object.entries(r.weights || {})) if (k in BASE && Number.isFinite(Number(v))) weights[k] = Math.max(0, Math.min(1, Number(v)));
  const seeds = {};
  for (const [k, v] of Object.entries(r.seeds || {})) if (/^(area|topic|auto):[\w.-]{1,80}$/.test(k) && int32(v) != null) seeds[k] = int32(v);
  return { v: 1, seed: int32(r.seed) ?? null, homotopy: int32(r.homotopy) ?? null, seeds, weights };
}

export async function loadNet() {
  if (net) return net;
  try { net = clean(JSON.parse(await readText(`${KNOWLEDGE}/${NET_FILE}`))); } catch { net = clean({}); }
  return net;
}
// What is in force now (before the file was read: the defaults).
export const netNow = () => net || clean({});

// Changes the file: patch { seed, homotopy, seeds: {id: n|null}, weights: {kind: w|null} }. A missing main or homotopy
// seed is drawn once and then kept, so the picture is the same on every device and after every start.
export async function saveNet(patch = {}) {
  const draw = () => (crypto.getRandomValues(new Uint32Array(1))[0]);
  let next = null;
  const { had } = await editFile(`${KNOWLEDGE}/${NET_FILE}`, (now) => {
    let cur;
    try { cur = clean(JSON.parse(now)); } catch { cur = clean({}); }
    next = clean({
      ...cur, ...patch,
      seeds: Object.fromEntries(Object.entries({ ...cur.seeds, ...(patch.seeds || {}) }).filter(([, v]) => v != null)),
      weights: Object.fromEntries(Object.entries({ ...cur.weights, ...(patch.weights || {}) }).filter(([, v]) => v != null)),
    });
    if (next.seed == null) next.seed = draw();
    if (next.homotopy == null) next.homotopy = draw();
    return `${JSON.stringify(next, null, 1)}\n`;
  });
  await noteChange(NET_FILE, had ? 'edited' : 'added');
  net = next;
  dropCache();
  return next;
}
// a sync brought a new file: read it again next time
export function forgetNet() { net = null; dropCache(); }
onNodesChange((paths) => { if (!paths || paths.includes(NET_FILE)) { net = null; loadNet().then(dropCache); } });

// ------------------------------------------------------------------ seeds
// A small generator with a seed (mulberry32): the same seed gives the same numbers on every device.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s, start = 2166136261) {
  let h = start >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
// The seed of a cluster: its own one when you set it, else drawn from the main seed and its id (so adding a topic does
// not move the others). Without a main seed yet: 1 (saveNet draws one).
export const seedOf = (id) => { const n = netNow(); return n.seeds[id] ?? hash(id, n.seed ?? 1); };
export const homotopySeed = () => netNow().homotopy ?? hash('homotopy', netNow().seed ?? 1);

// ------------------------------------------------------------------ weights and clusters, computed, kept until a card changes
let cache = null;
function dropCache() { cache = null; }
onRelationsChange(dropCache);

const OUTSIDE = new Set(['project', 'research', 'start', 'library', 'path']);   // they hold cards, they are not in a topic
const key = (e) => `${e.from}>${e.to}>${e.kind}`;

// The area of a node, for colours, filters and the groups (one rule for all since 0.55.1): its own `area:`, or one from its kind.
export function areaOf(d) {
  if (d.area?.length) return String(d.area[0]).toLowerCase();
  if (d.type === 'snippet' || d.type === 'recipe') return 'programming';
  if (d.type === 'path') return d.themes?.includes('programming') ? 'programming' : String(d.themes?.[0] || '');   // 0.30.0
  return '';
}

function compute() {
  const g = graph();
  const n = netNow();
  const base = { ...BASE, ...n.weights };
  const nodes = [...g.nodes.values()].filter((d) => !OUTSIDE.has(d.type));
  const topicsOf = (d) => (d.type === 'topic' ? [d.slug] : d.topics || []);

  // weights
  const weights = new Map();
  const has = (a, b) => (g.out.get(a) || []).some((e) => e.to === b);
  for (const list of g.out.values()) {
    for (const e of list) {
      const a = g.nodes.get(e.from); const b = g.nodes.get(e.to);
      let w = base[e.kind] ?? 0.3;
      if (has(e.to, e.from)) w *= MUTUAL;
      if (a && b && topicsOf(a).some((x) => topicsOf(b).includes(x))) w *= SAME_TOPIC;
      weights.set(key(e), Math.min(1, Math.round(w * 1000) / 1000));
    }
  }

  // clusters: areas, topics (with their parents), groups
  const byId = new Map();
  const of = new Map();
  const make = (id, kind, extra = {}) => { if (!byId.has(id)) byId.set(id, { id, kind, title: '', title_de: '', slug: '', parent: null, children: [], cards: [], ...extra }); return byId.get(id); };
  const topicNodes = new Map(nodes.filter((d) => d.type === 'topic').map((d) => [d.slug, d]));
  const topicCluster = (slug, seen = new Set()) => {
    const id = `topic:${slug}`;
    if (byId.has(id)) return byId.get(id);
    const d = topicNodes.get(slug);
    const c = make(id, 'topic', { title: d ? d.title : slug, title_de: d?.title_de || '', slug: d ? slug : '' });
    seen.add(slug);
    // above it: its first parent topic (not in a circle), else its area
    const up = (d?.parents || []).find((p) => !seen.has(p));
    const parent = up ? topicCluster(up, seen) : make(`area:${(d && areaOf(d)) || areaFromCards(slug) || 'other'}`, 'area');
    c.parent = parent.id;
    parent.children.push(id);
    return c;
  };
  const areaFromCards = (slug) => { const counts = new Map(); for (const d of nodes) if ((d.topics || []).includes(slug) && areaOf(d)) counts.set(areaOf(d), (counts.get(areaOf(d)) || 0) + 1); return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
  for (const slug of topicNodes.keys()) topicCluster(slug);
  const put = (slug, id) => { const c = byId.get(id); if (!c.cards.includes(slug)) c.cards.push(slug); if (!of.has(slug)) of.set(slug, []); if (!of.get(slug).includes(id)) of.get(slug).push(id); };
  const loose = [];
  for (const d of nodes) {
    if (d.type === 'topic') continue;
    const ts = d.topics || [];
    if (ts.length) for (const x of ts) put(d.slug, topicCluster(x).id);
    else loose.push(d);
  }
  // cards without topic: into the topic they are tied to most strongly (one round, in the order of the main seed),
  // else into a group with the loose cards they hang together with
  const order = loose.map((d) => d.slug).sort((a, b) => hash(a, n.seed ?? 1) - hash(b, n.seed ?? 1));
  const pull = (slug) => {
    const score = new Map();
    for (const e of [...(g.out.get(slug) || []), ...(g.in.get(slug) || [])]) {
      const other = e.from === slug ? e.to : e.from;
      for (const id of of.get(other) || []) if (byId.get(id).kind === 'topic') score.set(id, (score.get(id) || 0) + (weights.get(key(e)) || 0));
    }
    return [...score.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  };
  const left = [];
  for (const slug of order) { const best = pull(slug); if (best && best[1] >= 0.3) put(slug, best[0]); else left.push(slug); }
  const leftSet = new Set(left);
  let auto = 0;
  const seenLoose = new Set();
  for (const slug of left) {
    if (seenLoose.has(slug)) continue;
    const group = []; const stack = [slug]; seenLoose.add(slug);
    while (stack.length) {
      const s = stack.pop(); group.push(s);
      for (const e of [...(g.out.get(s) || []), ...(g.in.get(s) || [])]) {
        const o = e.from === s ? e.to : e.from;
        if (leftSet.has(o) && !seenLoose.has(o)) { seenLoose.add(o); stack.push(o); }
      }
    }
    const area = areaOf(g.nodes.get(group[0])) || 'other';
    const id = group.length > 1 ? `auto:${++auto}` : `area:${area}`;
    if (group.length > 1) {
      // a name from what its cards share most: their group (snippets), first tag, language, else their kind
      const votes = new Map();
      for (const s of group) { const d = g.nodes.get(s); const v = d.group || d.tags?.[0] || d.language || d.type; if (v) votes.set(v, (votes.get(v) || 0) + 1); }
      const name = [...votes.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] || '';
      const c = make(id, 'auto', { title: name });
      const parent = make(`area:${area}`, 'area'); c.parent = parent.id; parent.children.push(id);
    }
    else make(id, 'area');
    for (const s of group) put(s, id);
  }
  for (const c of byId.values()) if (c.kind === 'area' && !c.title) c.title = c.id.slice(5);
  const roots = [...byId.values()].filter((c) => !c.parent).sort((a, b) => a.id.localeCompare(b.id));
  return { weights, clusters: { roots, byId, of } };
}

const now = () => { if (!cache) cache = compute(); return cache; };
export const weights = () => now().weights;
export const weightOf = (e) => now().weights.get(key(e)) ?? 0;
export const clusters = () => now().clusters;
// Every card of a cluster and the clusters inside it (a topic shows all it holds when you zoom out).
export function cardsBelow(id) {
  const c = clusters().byId.get(id);
  if (!c) return [];
  const out = new Set(c.cards);
  for (const ch of c.children) for (const s of cardsBelow(ch)) out.add(s);
  return [...out];
}
