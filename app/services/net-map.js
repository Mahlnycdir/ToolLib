// The map behind the network view "Nebel" (0.55.0): where every topic and every card lies, as circles inside circles.
// ENTE (07.12. and 10.12.): made for very many bubbles, so clusters by topic, chunks, levels of detail; seeds so that
// the picture is the same on every device; a soft change when something is added.
//
// Nothing is laid out ahead: a cluster places its members only when you come close to it (kidsOf), so the size of the
// whole knowledge does not matter for what is drawn. A cluster with more than PART members is split into chunks
// ("around …") of at most PART, again and again, so no level holds more than PART cards and PART clusters.
//
// For Python readers: a tree of dicts { id, kind, x, y, r, n, kids }, where x, y, r are numbers in one big plane (the
// root is the unit circle) and `kids` is filled on first use, like a cached property.
//
//   knowledgeSource({ keep }) → source   the topics and cards of net-data.js; keep(d) decides which cards are in
//   createMap(source)         → { root, kidsOf(node), find(slug), byId, forget(ids) }
//   source: { root: item, members(item) → [item], chain(slug) → [cluster ids from the outside in] | null, tie(a, b) → 0…1 }
//   item:   { id, kind: 'root' | 'area' | 'topic' | 'auto' | 'part' | 'card', n (cards below), … }
import { clusters, homotopySeed, rng, seedOf, weightOf } from './net-data.js';
import { graph } from './relations.js';

export const PART = 48;
export const cardId = (slug) => `card:${slug}`;

// ------------------------------------------------------------------ chunks
// More than PART items become at most PART chunks of neighbours in the list (which is ordered by connection).
function chunked(items, from, to, owner, name) {
  const n = to - from;
  if (n <= PART) return items.slice(from, to);
  let size = PART;
  while (n / size > PART) size *= PART;
  const out = [];
  const rest = n % size;   // a small rest shares evenly with the chunk before it, so no chunk of one card appears
  const last = rest && rest < size / 3 ? to - Math.ceil((size + rest) / 2) : 0;
  for (let i = from, end; i < to; i = end) {
    end = Math.min(to, i + size);
    if (last && i < last && end > last) end = last;
    let count = 0;
    if (items[i].kind === 'card') count = end - i; else for (let k = i; k < end; k++) count += items[k].n;
    out.push({ id: `part:${owner}:${i}-${end}`, kind: 'part', n: count, items, from: i, to: end, owner, area: items[i].area, name: name?.(items, i, end) });
  }
  return out;
}

// ------------------------------------------------------------------ placing circles in a circle
// Only + - * / and sqrt are exact in every browser. sin, cos, powers and hypot differ in the last digit, and the pushing
// below blows that up: the Mac and the iPhone would then show two different maps.
const len = (x, y) => Math.sqrt(x * x + y * y);
const even = (x) => Math.round(x * 1e6) / 1e6;
// Every member starts at a spot drawn from the seeds of its cluster and of itself (so a new card hardly moves the
// others), then springs pull connected ones together and circles push each other apart. Result: x, y, r in the unit circle.
export function place(owner, items, tie) {
  const m = items.length;
  if (!m) return [];
  const rad = items.map((it) => (it.kind === 'card' ? 1 : even(Math.min(6, 0.8 + it.n ** 0.32))));
  if (m === 1) return [{ x: 0, y: 0, r: items[0].kind === 'card' ? 0.5 : 0.8 }];
  const seed = seedOf(owner);
  const spread = Math.sqrt(rad.reduce((s, r) => s + (r + 0.2) ** 2, 0)) * 1.15;
  const p = items.map((it) => {
    const next = rng((seed ^ seedOf(it.id)) >>> 0);
    const a = next() * Math.PI * 2; const d = Math.sqrt(next()) * spread;
    return [even(Math.cos(a) * d), even(Math.sin(a) * d)];
  });
  const ties = [];
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) { const w = tie(items[i], items[j]); if (w > 0) ties.push([i, j, w]); }
  const gap = 0.3;
  const steps = 260;
  for (let s = 0; s < steps; s++) {
    const calm = s > steps * 0.6;   // the last part only sorts out overlaps
    const pull = calm ? 0.004 : 0.03;
    for (let i = 0; i < m; i++) { p[i][0] *= 1 - pull; p[i][1] *= 1 - pull; }
    if (!calm) {
      for (const [i, j, w] of ties) {
        const dx = p[j][0] - p[i][0]; const dy = p[j][1] - p[i][1]; const d = len(dx, dy) || 1e-6;
        const f = ((d - rad[i] - rad[j] - gap) / d) * 0.06 * w;
        if (f > 0) { p[i][0] += dx * f; p[i][1] += dy * f; p[j][0] -= dx * f; p[j][1] -= dy * f; }
      }
    }
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        let dx = p[j][0] - p[i][0]; let dy = p[j][1] - p[i][1]; let d = len(dx, dy);
        const want = rad[i] + rad[j] + gap;
        if (d >= want) continue;
        if (d < 1e-6) { dx = 1; dy = (i - j) * 0.1; d = len(dx, dy); }
        const f = ((want - d) / d) * 0.5; const wi = rad[j] / (rad[i] + rad[j]);   // the smaller one gives way more
        p[i][0] -= dx * f * 2 * wi; p[i][1] -= dy * f * 2 * wi; p[j][0] += dx * f * 2 * (1 - wi); p[j][1] += dy * f * 2 * (1 - wi);
      }
    }
  }
  // the smallest circle around all: walk from the middle toward the farthest one, in ever smaller steps
  let cx = 0; let cy = 0; let R = 0;
  for (let s = 0; s < 80; s++) {
    let far = 0; R = -1;
    for (let i = 0; i < m; i++) { const d = len(p[i][0] - cx, p[i][1] - cy) + rad[i]; if (d > R) { R = d; far = i; } }
    const step = 0.5 / (s + 2);
    cx += (p[far][0] - cx) * step; cy += (p[far][1] - cy) * step;
  }
  R = Math.max(...p.map((q, i) => len(q[0] - cx, q[1] - cy) + rad[i]));
  const k = 0.9 / R;
  return p.map((q, i) => ({ x: (q[0] - cx) * k, y: (q[1] - cy) * k, r: rad[i] * k }));
}

// ------------------------------------------------------------------ the map
export function createMap(source) {
  const byId = new Map();
  const root = { ...source.root, x: 0, y: 0, r: 1, depth: 0, parent: null, kids: null };
  byId.set(root.id, root);
  const wait = homotopySeed();
  function kidsOf(node) {
    if (node.kids) return node.kids;
    if (node.kind === 'card') return (node.kids = []);
    const items = node.kind === 'part' ? chunked(node.items, node.from, node.to, node.owner, source.partName) : source.members(node);
    const at = place(node.id, items, source.tie || (() => 0));
    node.kids = items.map((it, i) => {
      const kid = { ...it, x: node.x + at[i].x * node.r, y: node.y + at[i].y * node.r, r: at[i].r * node.r, depth: node.depth + 1, parent: node, kids: null, late: rng((wait ^ seedOf(it.id)) >>> 0)() };
      byId.set(kid.id, kid);
      return kid;
    });
    return node.kids;
  }
  // The circle of a card: down the clusters it lies in, through the chunks.
  function find(slug) {
    const id = cardId(slug);
    if (byId.has(id)) return byId.get(id);
    const chain = source.chain(slug);
    if (!chain) return null;
    let node = root;
    const want = [...chain, id];
    for (let guard = 0; want.length && guard < 200; guard++) {
      const kids = kidsOf(node);
      const hit = kids.find((k) => k.id === want[0]);
      if (hit) { node = hit; want.shift(); continue; }
      const part = kids.find((k) => { if (k.kind !== 'part') return false; for (let i = k.from; i < k.to; i++) if (k.items[i].id === want[0]) return true; return false; });
      if (!part) return null;
      node = part;
    }
    return want.length ? null : node;
  }
  // Lets go of what lies inside a cluster (far away, not drawn): laid out again when you come back, at the same place.
  function forget(node) {
    if (!node.kids) return;
    for (const k of node.kids) { forget(k); byId.delete(k.id); }
    node.kids = null;
  }
  return { root, byId, kidsOf, find, forget };
}

// ------------------------------------------------------------------ the knowledge as a source
export function knowledgeSource({ keep = () => true } = {}) {
  const g = graph();
  const { roots, byId, of } = clusters();
  // Every card has one place: its first topic. The topic's own card lies in its topic.
  const own = new Map([...byId.keys()].map((id) => [id, []]));
  const home = new Map();
  for (const d of g.nodes.values()) {
    if (!keep(d)) continue;
    const id = d.type === 'topic' ? `topic:${d.slug}` : of.get(d.slug)?.[0];
    if (!id || !own.has(id)) continue;
    own.get(id).push(d.slug); home.set(d.slug, id);
  }
  const areaOf = (c) => { for (let x = c, i = 0; x && i < 50; x = byId.get(x.parent), i++) if (x.kind === 'area') return x.id.slice(5); return ''; };
  const count = new Map();
  const countOf = (c, seen = new Set()) => {
    if (count.has(c.id)) return count.get(c.id);
    if (seen.has(c.id)) return 0;
    seen.add(c.id);
    const n = own.get(c.id).length + c.children.reduce((s, id) => s + countOf(byId.get(id), seen), 0);
    count.set(c.id, n);
    return n;
  };
  for (const c of byId.values()) countOf(c);
  const itemOf = (c) => ({ id: c.id, kind: c.kind, n: count.get(c.id), cluster: c, area: areaOf(c) });
  const card = (slug, area) => ({ id: cardId(slug), kind: 'card', n: 1, slug, d: g.nodes.get(slug), area });
  // connected cards next to each other, so a chunk holds what belongs together
  const ordered = (slugs) => {
    if (slugs.length <= PART || slugs.length > 20000) return slugs;
    const left = new Set(slugs); const out = [];
    for (const s of [...slugs].sort((a, b) => ((g.out.get(b)?.length || 0) + (g.in.get(b)?.length || 0)) - ((g.out.get(a)?.length || 0) + (g.in.get(a)?.length || 0)) || (a < b ? -1 : 1))) {
      const line = [s];
      while (line.length) {
        const x = line.shift();
        if (!left.delete(x)) continue;
        out.push(x);
        for (const e of [...(g.out.get(x) || []), ...(g.in.get(x) || [])]) { const o = e.from === x ? e.to : e.from; if (left.has(o)) line.push(o); }
      }
    }
    return out;
  };
  const pairs = new Map();
  const tieOf = (a, b) => {
    let w = 0;
    for (const e of g.out.get(a) || []) if (e.to === b) w = Math.max(w, weightOf(e));
    for (const e of g.out.get(b) || []) if (e.to === a) w = Math.max(w, weightOf(e));
    return w;
  };
  return {
    root: { id: 'root', kind: 'root', n: home.size },
    members(node) {
      const tops = node.kind === 'root' ? roots : node.cluster.children.map((id) => byId.get(id));
      const inner = tops.filter((c) => count.get(c.id) > 0).map(itemOf);
      const area = node.area || '';
      const cards = node.kind === 'root' ? [] : ordered(own.get(node.id)).map((s) => card(s, area));
      return [...chunked(inner, 0, inner.length, `${node.id}/c`), ...chunked(cards, 0, cards.length, node.id, this.partName)];
    },
    chain(slug) {
      const at = home.get(slug);
      if (!at) return null;
      const out = [];
      for (let c = byId.get(at), i = 0; c && i < 50; c = byId.get(c.parent), i++) out.unshift(c.id);
      return out;
    },
    // a chunk is named after its best connected card
    partName(items, from, to) {
      if (items[from].kind !== 'card') return null;
      let best = items[from]; let most = -1;
      for (let i = from; i < Math.min(to, from + 2000); i++) { const s = items[i].slug; const n = (g.out.get(s)?.length || 0) + (g.in.get(s)?.length || 0); if (n > most) { most = n; best = items[i]; } }
      return best.d;
    },
    tie: (a, b) => {
      if (a.kind !== 'card' || b.kind !== 'card') return 0;
      const k = `${a.slug}|${b.slug}`;
      if (!pairs.has(k)) { if (pairs.size > 50000) pairs.clear(); pairs.set(k, tieOf(a.slug, b.slug)); }
      return pairs.get(k);
    },
    size: home.size,
    has: (slug) => home.has(slug),
  };
}
