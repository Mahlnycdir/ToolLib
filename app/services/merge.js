// Merging two devices' versions of one file, knowing what the file means (0.49.0). Pure functions: text in, text out,
// no storage, no page, so a test in Node runs the very same code as the app.
//
//   mergeFile(path, base, ours, theirs) → the merged text, or null when there is no safe way (then sync keeps both:
//                                         GitHub's version and a conflict copy of this device's)
//   textChanges(old, now)               → the places where two texts differ, so an editor can take a merged text over
//                                         without moving the cursor (0.49.1)
//
// base is the version both sides began with ('' when there was none), ours is this device, theirs is GitHub.
//
//   projects/ notes/ clips/ research/ *.md, start.md
//       front matter   key by key; lists as sets (what one side took away stays away), {…} entry by entry; a value
//                      changed on both sides: this device's
//       steps          "- [ ]" lines with their sub-steps: a step is known by its text in the base, then its light, its
//                      text, its deadline and its place are merged one by one
//       other lines    line by line; where both changed the same lines, both stay, GitHub's first
//   data/*.json        rows by page, number and time; confirmed rows stay confirmed
//   data/<id>/*.csv    measurements of fuel prices: one line each, as a set in the order of time (0.59.0)
//   focus/garden.md    one line a session, as a set
//   *.ink              one line a stroke, as a set
//   *.canvas           cards and groups by their id
//   everything else    line by line like git, null when the same lines changed
//
// "Three-way" always means: what only one side changed is taken from that side. Where both changed the same thing, the
// rules for steps do not ask which side is which, so the same steps come out whichever device syncs first.
//
// For Python readers: think of difflib plus dicts. Every merge below first gives the parts of a file a key (the text of
// a step, the id of a card), and then decides per key with pick().
import { diff3Merge } from '../../vendor/git.js';

const NODE = /^(research|clips|projects|notes)\/.*\.md$|^start\.md$/;
const BOOK = /^libraries\/([^/]+)\/\1\.md$/;   // the file of a book: its chapters (0.56.0); its pages are merged line by line
const CONFLICT = Symbol('conflict');
const LINES = /^.*(\r?\n|$)/gm;
const same = (x, y) => x === y || JSON.stringify(x) === JSON.stringify(y);

// The three-way rule for one value. both(o, a, b) decides when the two sides changed it differently.
const pick = (o, a, b, both) => (same(a, b) || same(b, o) ? a : same(a, o) ? b : both(o, a, b));

export function mergeFile(path, base, ours, theirs) {
  const o = base || '';
  if (ours === theirs || theirs === o) return ours;
  if (ours === o) return theirs;
  // the rules below think in "\n"; a file GitHub keeps with Windows line ends gets them back
  const crlf = /\r\n/.test(theirs);
  const [x, a, b] = [o, ours, theirs].map((t) => t.replace(/\r\n/g, '\n'));
  const out = mergeKind(path, x, a, b);
  return out != null && crlf ? out.replace(/\n/g, '\r\n') : out;
}

function mergeKind(path, o, a, b) {
  if (/\.ink$/.test(path)) return mergeInk(o, a, b);
  if (path === 'focus/garden.md') return mergeGarden(o, a, b);
  if (/\.canvas$/.test(path)) return mergeCanvas(o, a, b);
  if (/^data\/[^/]+\.json$/.test(path)) return mergeQuery(o, a, b);
  if (/^data\/[^/]+\/[^/]+\.csv$/.test(path)) return mergeMeasured(o, a, b);
  if (NODE.test(path)) return mergeNode(o, a, b);
  if (BOOK.test(path)) return mergeBook(o, a, b);
  const text = mergeLines(o, a, b);
  // two changes that fit line by line can still leave a comma missing
  return text != null && /\.json$/.test(path) && parseJson(text) === undefined ? null : text;
}

// ------------------------------------------------------------------ lines
const eol = (l) => (l.endsWith('\n') ? l : `${l}\n`);

// Like git's merge. join: at a clash both sides' lines stay (GitHub's first, a line both have only once).
export function mergeLines(o, a, b, join = false) {
  let text = '';
  for (const part of diff3Merge(a.match(LINES), o.match(LINES), b.match(LINES))) {
    if (!part.conflict) { text += part.ok.join(''); continue; }
    if (!join) return null;
    const { a: mine, b: other, o: was } = part.conflict;
    // one side changed a line, the other only wrote something before or after it: that is no clash (0.49.1)
    const beside = was.length ? besideOf(was, mine, other) || besideOf(was, other, mine) : null;
    if (beside) { text += beside.map((l) => (l ? eol(l) : l)).join(''); continue; }
    const seen = new Set(other.map((l) => l.trim()).filter(Boolean));
    text += [...other, ...mine.filter((l) => !l.trim() || !seen.has(l.trim()))].map((l) => (l ? eol(l) : l)).join('');
  }
  return text;
}

// `was` with lines added before or after it by one side (more) and changed by the other: both in their order, or null.
function besideOf(was, changed, more) {
  const same = (list, at) => was.every((l, i) => list[at + i]?.trimEnd() === l.trimEnd());
  if (more.length <= was.length) return null;
  if (same(more, 0)) return [...changed, ...more.slice(was.length)];
  if (same(more, more.length - was.length)) return [...more.slice(0, -was.length), ...changed];
  return null;
}

// ------------------------------------------------------------------ keys in an order
// o, a, b: lists of keys without doubles; keep: the Set of keys that stay. The order is GitHub's, unless only this
// device moved something. What only the other list has goes behind the key it stood behind there; of two new things in
// the same place GitHub's comes first.
function mergeOrder(o, a, b, keep) {
  const moved = (side) => {
    const has = new Set(side);
    const was = o.filter((k) => has.has(k));
    const old = new Set(was);
    return side.filter((k) => old.has(k)).some((k, i) => k !== was[i]);
  };
  const oursLeads = moved(a) && !moved(b);
  const [lead, other] = (oursLeads ? [a, b] : [b, a]).map((l) => l.filter((k) => keep.has(k)));
  const out = [...lead];
  const has = new Set(lead);
  const known = new Set([...other, ...o]);
  other.forEach((k, i) => {
    if (has.has(k)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) if (has.has(other[j])) { at = out.indexOf(other[j]) + 1; break; }
    if (!oursLeads) while (at < out.length && !known.has(out[at])) at++;
    out.splice(at, 0, k);
    has.add(k);
  });
  return out;
}

// Which keys stay: those both sides have, and those one side added. changed(k) → true keeps a key that one side took
// away while the other changed what is behind it.
function mergeKeys(o, a, b, changed = () => false) {
  const [so, sa, sb] = [new Set(o), new Set(a), new Set(b)];
  const keep = new Set();
  for (const k of new Set([...a, ...b])) if ((sa.has(k) && sb.has(k)) || !so.has(k) || changed(k)) keep.add(k);
  return keep;
}
const mergeSet = (o, a, b) => { const [x, y, z] = [o, a, b].map((l) => [...new Set(l)]); return mergeOrder(x, y, z, mergeKeys(x, y, z)); };

// Equal lines (two dots of ink in the same place) are told apart by counting them: "line" + "\n1".
function counted(list) {
  const n = new Map();
  return list.map((l) => { const i = n.get(l) || 0; n.set(l, i + 1); return `${l}\n${i}`; });
}
const mergeCounted = (o, a, b) => mergeSet(counted(o), counted(a), counted(b)).map((k) => k.slice(0, k.lastIndexOf('\n')));

// ------------------------------------------------------------------ JSON values
const parseJson = (t) => { try { return JSON.parse(t); } catch { return undefined; } };
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isPlainList = (v) => Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object');

// Objects entry by entry. both(o, a, b, key) decides about an entry both sides changed (this device's by default).
function mergeObject(o, a, b, both = (x, y) => y) {
  const base = isObject(o) ? o : {};
  const keep = mergeKeys(Object.keys(base), Object.keys(a), Object.keys(b), (k) => !same(k in a ? a[k] : b[k], base[k]));
  const out = {};
  for (const k of mergeOrder(Object.keys(base), Object.keys(a), Object.keys(b), keep)) {
    out[k] = !(k in a) ? b[k] : !(k in b) ? a[k] : pick(base[k], a[k], b[k], (x, y, z) => both(x, y, z, k));
  }
  return out;
}

// "id|name|colour" (the sections and threads of a project): one entry per id, its fields one by one.
const RECORD = /^([a-z0-9-]{1,40})\|/;
function mergeList(o, a, b) {
  const all = [...o, ...a, ...b];
  if (!all.length || !all.every((x) => typeof x === 'string' && RECORD.test(x))) return mergeSet(o, a, b);
  const maps = [o, a, b].map((l) => new Map(l.map((x) => [RECORD.exec(x)[1], x])));
  const [mo, ma, mb] = maps;
  const keep = mergeKeys([...mo.keys()], [...ma.keys()], [...mb.keys()], (k) => (ma.get(k) ?? mb.get(k)) !== mo.get(k));
  return mergeOrder(...maps.map((m) => [...m.keys()]), keep).map((k) => {
    if (!ma.has(k) || !mb.has(k)) return ma.get(k) ?? mb.get(k);
    const [fo, fa, fb] = maps.map((m) => (m.get(k) || '').split('|'));
    const n = Math.max(fa.length, fb.length);
    return Array.from({ length: n }, (_, i) => pick(fo[i] || '', fa[i] || '', fb[i] || '', (x, y) => y)).join('|').replace(/\|+$/, (m) => (n > 3 ? '' : m));
  });
}

// ------------------------------------------------------------------ front matter
const FRONT = /^(\uFEFF?---\n)([\s\S]*?\n)??(---[ \t]*(?:\n|$))/;
const KEY = /^([A-Za-z_][\w-]*):(?:\s|$)/;

// The fields of a head: Map key → its lines as they stand (a block value below the key belongs to it). A line that is
// no field (a comment) is its own key.
function fieldsOf(head) {
  const out = new Map();
  let key = null;
  for (const l of head.split('\n').slice(0, -1)) {
    const m = KEY.exec(l);
    if (!m && key != null && /^(\s+\S|-\s)/.test(l)) { out.set(key, `${out.get(key)}${l}\n`); continue; }
    key = m ? m[1] : `# ${l}`;
    while (out.has(key)) key += ' ';   // a field that stands twice stays twice
    out.set(key, `${l}\n`);
  }
  return out;
}

const valueOf = (raw) => raw.slice(raw.indexOf(':') + 1).trim();
const blockItems = (raw) => { const ls = raw.split('\n').slice(1, -1); return ls.length && /:\s*$/.test(raw.split('\n')[0]) && ls.every((l) => /^\s*- [^:{[]+$/.test(l)) ? ls : null; };

// The chapters of a book (0.56.0), one JSON line each: { title, pages }. Two devices may each add a page, also in
// neighbouring chapters, move one or rename a chapter. A chapter is known by its title, a renamed one by its pages; a page
// stands in one chapter only: where the device that moved it put it.
const chapterList = (raw) => {
  if (!raw || /^chapters:\s*(\[\])?\s*$/.test(raw)) return [];
  const ls = raw.split('\n');
  if (ls.shift().trim() !== 'chapters:') return null;
  const out = ls.filter((l) => l.trim()).map((l) => parseJson(l.replace(/^\s*- /, '')));
  return out.every((c) => isObject(c) && typeof c.title === 'string' && Array.isArray(c.pages) && c.pages.every((p) => typeof p === 'string')) ? out : null;
};
function mergeChapters(o, a, b) {
  const base = counted(o.map((c) => c.title)).map((key, i) => ({ key, c: o[i] }));
  const named = (side) => {
    const out = counted(side.map((c) => c.title)).map((key, i) => ({ key, c: side[i] }));
    const free = base.filter((x) => !out.some((y) => y.key === x.key));
    for (const x of out) {
      if (base.some((y) => y.key === x.key) || !x.c.pages.length) continue;
      const i = free.findIndex((y) => y.c.pages.filter((p) => x.c.pages.includes(p)).length * 2 > y.c.pages.length);
      if (i >= 0) x.key = free.splice(i, 1)[0].key;   // renamed
    }
    return new Map(out.map((x) => [x.key, x.c]));
  };
  const [mo, ma, mb] = [new Map(base.map((x) => [x.key, x.c])), named(a), named(b)];
  const homes = [mo, ma, mb].map((m) => { const h = new Map(); for (const [k, c] of m) for (const p of c.pages) if (!h.has(p)) h.set(p, k); return h; });
  const [ho, ha, hb] = homes;
  const stay = mergeKeys(...homes.map((h) => [...h.keys()]));
  const home = new Map([...stay].map((p) => [p, !ha.has(p) ? hb.get(p) : !hb.has(p) ? ha.get(p) : pick(ho.get(p), ha.get(p), hb.get(p), (x, y) => y)]));
  const used = new Set(home.values());
  const keep = mergeKeys([...mo.keys()], [...ma.keys()], [...mb.keys()], (k) => used.has(k));
  return mergeOrder([...mo.keys()], [...ma.keys()], [...mb.keys()], keep).map((k) => {
    const [co, ca, cb] = [mo.get(k), ma.get(k), mb.get(k)];
    const rest = ca && cb ? mergeObject(co, ca, cb) : { ...(ca || cb) };
    const lists = [co, ca, cb].map((c) => [...new Set(c?.pages || [])]);
    return { ...rest, pages: mergeOrder(...lists, new Set([...home].filter(([, at]) => at === k).map(([p]) => p))) };
  });
}

// One field both sides changed.
function mergeField(key, o, a, b) {
  if (key === 'chapters') {
    const [lo, la, lb] = [o, a, b].map(chapterList);
    if (lo && la && lb) { const l = mergeChapters(lo, la, lb); return l.length ? `chapters:\n${l.map((c) => `  - ${JSON.stringify(c)}`).join('\n')}\n` : 'chapters: []\n'; }
  }
  const multi = [a, b].some((x) => x.indexOf('\n') < x.length - 1);
  if (multi) { // a value over several lines: a plain list as a set, anything else line by line
    const [lo, la, lb] = [o, a, b].map((x) => (x ? blockItems(x) : []));
    if (lo && la && lb) return `${key}:\n${mergeSet(lo, la, lb).join('\n')}\n`;
    return mergeLines(o || '', a, b) ?? CONFLICT;
  }
  const [vo, va, vb] = [o ? parseJson(valueOf(o)) : undefined, parseJson(valueOf(a)), parseJson(valueOf(b))];
  if (isPlainList(va) && isPlainList(vb)) return `${key}: [${mergeList(isPlainList(vo) ? vo : [], va, vb).map((x) => JSON.stringify(x)).join(', ')}]\n`;
  if (isObject(va) && isObject(vb)) return `${key}: ${JSON.stringify(mergeObject(vo, va, vb))}\n`;
  if (key === 'sheets' && Number.isFinite(va) && Number.isFinite(vb)) return `${key}: ${Math.max(va, vb)}\n`;   // the pages of a Kladde
  return a;
}

function mergeHead(o, a, b) {
  const [fo, fa, fb] = [o, a, b].map(fieldsOf);
  const keys = [fo, fa, fb].map((f) => [...f.keys()]);
  const keep = mergeKeys(...keys, (k) => (fa.get(k) ?? fb.get(k)) !== fo.get(k));
  let out = '';
  for (const k of mergeOrder(...keys, keep)) {
    const v = !fa.has(k) ? fb.get(k) : !fb.has(k) ? fa.get(k) : pick(fo.get(k), fa.get(k), fb.get(k), (x, y, z) => mergeField(k, x, y, z));
    if (v === CONFLICT) return null;
    out += v;
  }
  return out;
}

// ------------------------------------------------------------------ a node: head, steps, other lines
function mergeNode(o, a, b) {
  const [mo, ma, mb] = [o, a, b].map((t) => FRONT.exec(t));
  // a text without a head (the list of a widget, a part of a project, the text of a note): its steps as steps too. Line by
  // line, a step taken away here came back as soon as the one beside it was ticked elsewhere (0.56.5).
  if (!ma && !mb) return mergeBody(mo ? o.slice(mo[0].length) : o, a, b);
  if (!ma || !mb) return mergeLines(o, a, b, true);
  const head = mergeHead(mo?.[2] || '', ma[2] || '', mb[2] || '');
  if (head == null) return null;
  const [bo, ba, bb] = [[o, mo], [a, ma], [b, mb]].map(([t, m]) => t.slice(m ? m[0].length : 0));
  return `${mb[1]}${head}${eol(mb[3])}${mergeBody(bo, ba, bb)}`;
}

// A book: the head field by field, its description line by line as before (a clash there stays a conflict).
function mergeBook(o, a, b) {
  const [mo, ma, mb] = [o, a, b].map((t) => FRONT.exec(t));
  const head = ma && mb ? mergeHead(mo?.[2] || '', ma[2] || '', mb[2] || '') : null;
  if (head == null) return mergeLines(o, a, b);
  const body = mergeLines(...[[o, mo], [a, ma], [b, mb]].map(([t, m]) => t.slice(m ? m[0].length : 0)));
  return body == null ? null : `${mb[1]}${head}${eol(mb[3])}${body}`;
}

const STEP = /^- \[([ xX!>])\] (.*)$/;
const SUB = /^(\t[ \t]*|[ \t]{2,})- \[([ xX!>])\] (.*)$/;
const hasSteps = (lines) => lines.some((l) => STEP.test(l));

// The parts of a body: [{ head: '## Next' ('' before the first), lines }]
function partsOf(body) {
  const out = [{ head: '', lines: [] }];
  for (const l of body.split('\n')) if (/^## /.test(l)) out.push({ head: l, lines: [] }); else out.at(-1).lines.push(l);
  return out;
}

// Every part with steps in it is merged by itself; the rest line by line, with one line holding the place of each such
// part. A heading that stands twice, or is missing on one side, is left to the line merge.
function mergeBody(o, a, b) {
  const sides = [o, a, b].map(partsOf);
  const find = (parts, head) => parts.filter((p) => p.head.trimEnd() === head);
  const merged = new Map();
  for (const { head: h } of sides[1]) {
    const head = h.trimEnd();
    const [po, pa, pb] = sides.map((parts) => find(parts, head));
    if (merged.has(head) || pa.length !== 1 || pb.length !== 1 || po.length > 1) continue;
    if (![pa[0], pb[0]].every((p) => hasSteps(p.lines) || !p.lines.some((l) => l.trim())) || !(hasSteps(pa[0].lines) || hasSteps(pb[0].lines))) continue;
    merged.set(head, mergeSteps(po[0]?.lines || [], pa[0].lines, pb[0].lines));
  }
  if (!merged.size) return mergeLines(o, a, b, true);
  const heads = [...merged.keys()];
  const mark = (i) => `\u0000steps ${i}`;
  const text = sides.map((parts) => parts.map((p) => {
    const i = heads.indexOf(p.head.trimEnd());
    const lines = i < 0 ? p.lines : [mark(i)];
    return (p.head ? [p.head, ...lines] : lines).join('\n');
  }).join('\n'));
  let out = mergeLines(...text, true);
  heads.forEach((h, i) => { out = out.split('\n').map((l) => (l === mark(i) ? merged.get(h).join('\n') : l)).join('\n'); });
  return out;
}

// ------------------------------------------------------------------ steps
const DUE = /\s*📅\s*(\d{4}-\d{2}-\d{2})\s*$/;   // as in nodes.js splitDue
const norm = (t) => t.replace(/\s+/g, ' ').trim();
const LIGHT = { ' ': 0, '!': 1, '>': 2, x: 3, X: 3 };
const MARKS = [' ', '!', '>', 'x'];

// { lead, items: [{ light, text, due, up (the step it sits under), raw, rest }], tail }. rest: other lines between a
// step and the next one; tail: the lines behind the last step.
function readSteps(lines) {
  const lead = [];
  const items = [];
  let top = null;
  let open = false;   // sub-steps count only right below their step
  for (const raw of lines) {
    const m = STEP.exec(raw);
    const s = !m && open ? SUB.exec(raw) : null;
    if (!m && !s) { open = false; (top ? top.rest : lead).push(raw); continue; }
    const [mark, line] = m ? [m[1], m[2]] : [s[2], s[3]];
    const due = DUE.exec(line);
    const it = { light: LIGHT[mark], text: norm(due ? line.slice(0, due.index) : line), due: due?.[1] || '', up: m ? null : top, raw, rest: [] };
    if (m) { top = it; open = true; }
    items.push(it);
  }
  const tail = top ? top.rest : [];
  if (top) top.rest = [];
  return { lead, items, tail };
}

// How alike two texts are, 0 … 1: the share of letter pairs they have in common (Dice). Different numbers mean
// different steps ("Chapter 3", "Chapter 4").
function alike(x, y) {
  const nums = (t) => (t.match(/\d+/g) || []).sort().join();
  if (nums(x) && nums(y) && nums(x) !== nums(y)) return 0;
  const pairs = (t) => { const l = ` ${t.toLowerCase()} `; return Array.from({ length: l.length - 1 }, (_, i) => l.slice(i, i + 2)); };
  const [p, q] = [pairs(x), pairs(y)];
  const left = new Map();
  for (const k of p) left.set(k, (left.get(k) || 0) + 1);
  let hit = 0;
  for (const k of q) if (left.get(k) > 0) { hit++; left.set(k, left.get(k) - 1); }
  return (2 * hit) / (p.length + q.length);
}
const RENAMED = 0.6;        // alike enough anywhere in the list
const RENAMED_HERE = 0.4;   // alike enough when it stands in the same place, between the same neighbours

// Finds each step of one side in the base: Map step → base step. First by the same text, then renamed ones by how
// alike they are. A step that is not found is new; better a new step too many than a light on the wrong one.
function trace(base, side) {
  const found = new Map();
  const free = new Set(base);
  const match = (it, was) => { found.set(it, was); free.delete(was); };
  for (const sameLevel of [true, false]) {
    for (const it of side) {
      if (found.has(it)) continue;
      const was = [...free].find((x) => x.text === it.text && (!sameLevel || !x.up === !it.up));
      if (was) match(it, was);
    }
  }
  const before = (list, i, ok) => { while (--i >= 0) if (ok(list[i])) return list[i]; return null; };
  const taken = new Set(found.values());
  const here = (it, was) => {
    const p = before(side, side.indexOf(it), (x) => found.has(x));
    return (p ? found.get(p) : null) === before(base, base.indexOf(was), (x) => taken.has(x));
  };
  const near = [];
  for (const it of side) if (!found.has(it)) for (const was of free) { const n = alike(it.text, was.text); if (n >= RENAMED || (n >= RENAMED_HERE && here(it, was))) near.push([n, it, was]); }
  near.sort((x, y) => y[0] - x[0]);
  for (const [, it, was] of near) if (!found.has(it) && free.has(was)) match(it, was);
  return found;
}

// Both sides changed the same thing of a step. None of these asks which side is which.
const further = (o, a, b) => Math.max(a, b);                                   // done > handed in > next > open
const sooner = (o, a, b) => (!a || !b ? a || b : a < b ? a : b);               // a deadline stays, the earlier one
const fuller = (o, a, b) => (a.length !== b.length ? (a.length > b.length ? a : b) : a > b ? a : b);

function mergeSteps(lo, la, lb) {
  const [o, a, b] = [lo, la, lb].map(readSteps);
  // every step gets a number: one of the base keeps its place there, a new one with the same text on both sides is one
  const id = new Map(o.items.map((x, i) => [x, i]));
  let n = o.items.length;
  const fresh = [];
  for (const side of [b, a]) {
    const found = trace(o.items, side.items);
    const used = new Set();
    for (const it of side.items) {
      if (found.has(it)) { id.set(it, id.get(found.get(it))); continue; }
      const twin = side === a ? fresh.find((x) => x.text === it.text && !used.has(x)) : null;
      if (twin) { used.add(twin); id.set(it, id.get(twin)); } else { id.set(it, n++); if (side === b) fresh.push(it); }
    }
  }
  const [mo, ma, mb] = [o, a, b].map((s) => new Map(s.items.map((x) => [id.get(x), x])));
  const upOf = (it) => (it?.up ? id.get(it.up) : -1);

  // taken away on one side: it stays when the other side renamed it, gave it a date or lit it again; ticking it off is
  // no reason to bring it back
  const keep = mergeKeys([...mo.keys()], [...ma.keys()], [...mb.keys()], (k) => {
    const was = mo.get(k); const now = ma.get(k) || mb.get(k);
    return now.text !== was.text || now.due !== was.due || (now.light !== was.light && now.light !== 3);
  });
  const up = new Map();
  for (const k of [...keep]) {
    const [x, y] = [ma.get(k), mb.get(k)];
    up.set(k, !x ? upOf(y) : !y ? upOf(x) : pick(mo.has(k) ? upOf(mo.get(k)) : undefined, upOf(x), upOf(y), (_, p, q) => (p < 0 || q < 0 ? -1 : lower(p, q))));
  }
  // of two steps the same one on every device: the first in the base, new ones by their text
  function lower(p, q) {
    if (p < o.items.length || q < o.items.length) return Math.min(p, q);
    const t = (k) => (ma.get(k) || mb.get(k)).text;
    return t(p) <= t(q) ? p : q;
  }
  // a sub-step whose step was taken away: that step stays when the sub-step is new or changed, else both go. A
  // sub-step that only stayed because nobody touched it moves up to be a step of its own.
  for (const [k, p] of up) if (p >= 0 && !keep.has(p)) { if (ma.has(p) || mb.has(p)) { keep.add(p); up.set(p, upOf(ma.get(p) || mb.get(p))); } else up.set(k, -1); }
  // one level only: a step that became a sub-step on one side and got sub-steps on the other hands them on
  for (const k of [...up.keys()].sort((p, q) => (p === q ? 0 : lower(p, q) === p ? -1 : 1))) {
    const seen = new Set([k]);
    let p = up.get(k);
    while (p >= 0 && up.get(p) >= 0 && !seen.has(p)) { seen.add(p); p = up.get(p); }
    up.set(k, seen.has(p) ? -1 : p);
  }

  const order = mergeOrder(...[o, a, b].map((s) => s.items.map((x) => id.get(x))), keep);
  const line = (k) => {
    const [was, x, y] = [mo.get(k), ma.get(k), mb.get(k)];
    const f = (name, both) => (!x ? y[name] : !y ? x[name] : pick(was?.[name], x[name], y[name], both));
    const [light, text, due, sub] = [f('light', further), f('text', fuller), f('due', sooner), up.get(k) >= 0];
    // a line that says it already stays as it was written
    const like = [y, x].find((z) => z && z.light === light && z.text === text && z.due === due && !!z.up === sub);
    return like ? like.raw : `${sub ? '  ' : ''}- [${MARKS[light]}] ${text}${due ? ` 📅 ${due}` : ''}`;
  };
  const rest = (k) => {
    const [was, x, y] = [mo, ma, mb].map((m) => m.get(k)?.rest || []);
    return !ma.has(k) ? y : !mb.has(k) ? x : joined(was, x, y);
  };
  const out = [];
  for (const k of order) if (up.get(k) < 0) out.push(line(k), ...order.filter((s) => up.get(s) === k).map(line), ...rest(k));
  const lead = joined(o.lead, a.lead, b.lead);
  const tail = joined(o.tail, a.tail, b.tail);
  return [...lead, ...out, ...tail];
}

// Lists of other lines around the steps; blank ones alone do not add up.
function joined(o, a, b) {
  const blank = (l) => l.every((x) => !x.trim());
  if (blank(a) && blank(b)) return pick(o, a, b, () => (a.length > b.length ? a : b));
  return pick(o, a, b, () => {
    const t = mergeLines(...[o, a, b].map((l) => l.map((x) => `${x}\n`).join('')), true);
    return t ? t.replace(/\n$/, '').split('\n') : [];
  });
}

// ------------------------------------------------------------------ one line each: garden and ink
function mergeInk(o, a, b) {
  const [lo, la, lb] = [o, a, b].map((t) => t.split('\n').map((l) => l.trim()).filter(Boolean));
  if (!/^kladde-ink \d+$/.test(la[0] || '') || la[0] !== lb[0]) return null;
  return `${[lb[0], ...mergeCounted(lo.slice(1), la.slice(1), lb.slice(1))].join('\n')}\n`;
}

const SESSION = /^- (\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)/;
function mergeGarden(o, a, b) {
  const [go, ga, gb] = [o, a, b].map((t) => {
    const lines = t.split('\n');
    const at = lines.findIndex((l) => SESSION.test(l));
    return { head: (at < 0 ? lines : lines.slice(0, at)).join('\n').trimEnd(), rows: (at < 0 ? [] : lines.slice(at)).filter((l) => l.trim()) };
  });
  const when = (l) => SESSION.exec(l)?.[1] || '';
  const sorted = (l) => l.every((x, i) => !i || when(l[i - 1]) <= when(x));
  const rows = mergeCounted(go.rows, ga.rows, gb.rows);
  if (sorted(ga.rows) && sorted(gb.rows)) rows.sort((x, y) => (when(x) < when(y) ? -1 : when(x) > when(y) ? 1 : 0));
  const head = pick(go.head, ga.head, gb.head, (x, y, z) => mergeLines(`${x}\n`, `${y}\n`, `${z}\n`, true).trimEnd());
  return `${head ? `${head}\n\n` : ''}${rows.map((l) => `${l}\n`).join('')}`;
}

// ------------------------------------------------------------------ data/<id>/<monday>.csv (fuel.js)
// every line begins with its time, so sorting the lines sorts the measurements
function mergeMeasured(o, a, b) {
  const lines = [o, a, b].map((t) => t.split('\n').filter((l) => l.trim()));
  return `${mergeCounted(...lines).sort().join('\n')}\n`;
}

// ------------------------------------------------------------------ data/<id>.json (collect.js)
const HISTORY_MAX = 1500;   // as in collect.js

function mergeQuery(o, a, b) {
  const [qo, qa, qb] = [parseJson(o), parseJson(a), parseJson(b)];
  if (![qa, qb].every((q) => isObject(q) && Array.isArray(q.vars))) return null;
  const at = (q) => q.result?.fetched || '';
  const newer = at(qa) >= at(qb) ? (x, y) => y : (x, y, z) => z;
  const out = mergeObject(qo, qa, qb, (x, y, z, k) => {
    if (k === 'result' && isObject(y) && isObject(z)) return CONFLICT;   // below, when it is known what the rows are
    if ((k === 'hidden' || k === 'take') && isPlainList(y) && isPlainList(z)) return mergeSet(isPlainList(x) ? x : [], y, z);
    return isObject(y) && isObject(z) ? mergeObject(x, y, z, newer) : newer(x, y, z);
  });
  if (out.result === CONFLICT) out.result = mergeResult(qo?.result, qa.result, qb.result, out.rows === 'history', newer);
  return `${JSON.stringify(out, null, 1)}\n`;
}

function mergeResult(o, a, b, history, newer) {
  const rows = [o, a, b].map((r) => (Array.isArray(r?.rows) ? r.rows : []));
  const out = mergeObject(o, a, b, newer);
  const was = o?.fetched || '';
  // not a history: a fetch replaces all rows, so after two of them the later one counts, with what you confirmed
  if (!history && a.fetched !== b.fetched && (a.fetched || '') !== was && (b.fetched || '') !== was) {
    const [now, old] = newer(0, 1, 2) === 1 ? [rows[1], rows[2]] : [rows[2], rows[1]];
    const ok = new Set(old.filter((r) => r.ok).map((r) => JSON.stringify([r.page, r.n, r.values])));
    out.rows = now.map((r) => (!r.ok && ok.has(JSON.stringify([r.page, r.n, r.values])) ? { ...r, ok: true } : r));
    return out;
  }
  const maps = rows.map((list) => { const keys = counted(list.map((r) => JSON.stringify([r?.page, r?.n, r?.at || '']))); return new Map(list.map((r, i) => [keys[i], r])); });
  const [mo, ma, mb] = maps;
  const keys = maps.map((m) => [...m.keys()]);
  const keep = mergeKeys(...keys, (k) => !same(ma.get(k) ?? mb.get(k), mo.get(k)));
  const one = (k) => {
    const [x, y, z] = maps.map((m) => m.get(k));
    if (!y || !z) return y || z;
    return pick(x, y, z, () => mergeObject(x, y, z, (p, q, r, f) => (f === 'ok' ? q || r : newer(p, q, r))));
  };
  const list = mergeOrder(...keys, keep).map(one);
  const time = (r) => r.at || '';
  const sorted = (l) => l.every((r, i) => !i || time(l[i - 1]) <= time(r));
  if (sorted(rows[1]) && sorted(rows[2])) list.sort((x, y) => (time(x) < time(y) ? -1 : time(x) > time(y) ? 1 : 0));
  out.rows = list.slice(-HISTORY_MAX);
  return out;
}

// ------------------------------------------------------------------ <project>.canvas (canvas-store.js)
const lineKey = (e) => JSON.stringify([e.fromNode, e.toNode]);

function mergeCanvas(o, a, b) {
  const [co, ca, cb] = [parseJson(o), parseJson(a), parseJson(b)];
  const good = (c) => isObject(c) && Array.isArray(c.nodes) && c.nodes.every((x) => isObject(x) && typeof x.id === 'string') && (c.edges === undefined || (Array.isArray(c.edges) && c.edges.every(isObject)));
  if (!good(ca) || !good(cb)) return null;
  const base = good(co) ? co : { nodes: [], edges: [] };
  const merge = (field, keyOf, one, changed) => {
    const maps = [base, ca, cb].map((c) => { const l = c[field] || []; const k = counted(l.map(keyOf)); return new Map(l.map((x, i) => [k[i], x])); });
    const keys = maps.map((m) => [...m.keys()]);
    const [mo, ma, mb] = maps;
    const keep = mergeKeys(...keys, (k) => changed(mo.get(k), ma.get(k) || mb.get(k)));
    return mergeOrder(...keys, keep).map((k) => (!ma.has(k) || !mb.has(k) ? ma.get(k) || mb.get(k) : pick(mo.get(k), ma.get(k), mb.get(k), one)));
  };
  // where a card lies is one thing (x and y), how big it is another
  const split = (c) => { if (!c) return {}; const { x, y, width, height, sized, ...rest } = c; return { ...rest, place: { x, y }, size: { width, height, sized } }; };
  const card = (x, y, z) => { const { place, size, ...rest } = mergeObject(split(x), split(y), split(z)); return { ...rest, ...place, ...size }; };
  const what = (c) => { const { place, size, ...rest } = split(c); return rest; };
  const nodes = merge('nodes', (c) => c.id, card, (x, y) => !same(what(x), what(y)));   // only moved here, taken away there: gone
  const ids = new Set(nodes.map((c) => c.id));
  const used = new Set();
  const edges = merge('edges', lineKey, (x, y, z) => mergeObject(x, y, z), () => false).filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)).map((e) => {
    let id = String(e.id ?? 'e');
    for (let i = 2; used.has(id); i++) id = `${e.id}-${i}`;
    used.add(id);
    return id === e.id ? e : { ...e, id };
  });
  return `${JSON.stringify({ ...mergeObject(co, ca, cb), nodes, edges }, null, 1)}\n`;
}

// Two versions of a text you write (a note, a part of a project) that began from the same one: never a clash, where
// both changed the same line both stay (0.49.1).
export function mergeText(base, mine, theirs) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  return mergeFile('notes/x.md', `${base}\n`, `${mine}\n`, `${theirs}\n`).trimEnd();
}

// ------------------------------------------------------------------ what differs, for an editor
// [{ from, to, insert }] in positions of old, from top to bottom: replacing each gives now. Line by line (the longest
// common lines stay, like difflib.SequenceMatcher), and inside a changed place only from the first to the last letter
// that differs. Two very different long texts give one single place.
export function textChanges(old, now) {
  if (old === now) return [];
  const a = old.match(LINES).filter(Boolean);
  const b = now.match(LINES).filter(Boolean);
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let end = 0;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const n = a.length - top - end;
  const m = b.length - top - end;
  const pairs = [];   // lines that stay: [index in a, index in b]
  if (n && m && n * m <= 4e6) {
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[top + i] === b[top + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[top + i] === b[top + j]) { pairs.push([top + i, top + j]); i++; j++; }
      else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
      else j++;
    }
  }
  pairs.push([a.length - end, b.length - end]);
  const out = [];
  const size = (list, i, j) => { let k = 0; for (let x = i; x < j; x++) k += list[x].length; return k; };
  let i = top;
  let j = top;
  let at = size(a, 0, top);
  for (const [x, y] of pairs) {
    const was = a.slice(i, x).join('');
    const is = b.slice(j, y).join('');
    if (was !== is) {
      let s = 0;
      while (s < was.length && s < is.length && was[s] === is[s]) s++;
      let e = 0;
      while (e < was.length - s && e < is.length - s && was[was.length - 1 - e] === is[is.length - 1 - e]) e++;
      out.push({ from: at + s, to: at + was.length - e, insert: is.slice(s, is.length - e) });
    }
    at += was.length + (a[x]?.length || 0);
    i = x + 1;
    j = y + 1;
  }
  return out;
}
