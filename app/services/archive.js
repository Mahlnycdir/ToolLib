// The archive (0.39.0): one place for every collection, and the place where you see how the tools work together.
//
// Three layers, like a Python package of dataclasses:
//   PARTS       the fixed building blocks: text, number (with a unit), LaTeX, code, picture, list, steps, checklist,
//               link (to other nodes), source, place, date, table. Only a new part needs code.
//   skills      what an entry can do (Photo, Measures, Code, LaTeX …): a few parts, where they stand in a node, and
//               the tools entries come from and go to (`from`, `to`). A skill is a file archive/skills/<id>.md, so a
//               new one needs no code: write the file (by hand, or later Claude), and it shows with its tools.
//   collections a name, a colour and skills (plus fields of your own): archive/<slug>.md. Its entries are nodes with
//               `collection: [<id>]` (archive/<slug>/<entry>.md, or any card or snippet you put in). The built-in
//               ones (formulary, cheatsheet, terms, parts, data) take their entries by type and stay where they are.
//
// The built-in skills and collections live here in the same shape as the files; a file with the same id replaces one.
// Everything here reads the index (search.js) and a few files; nothing draws.
import { today } from './day.js';
import { KNOWLEDGE, exists } from './storage.js';
import { createNode, editNode, parseNode, readNodeText, setField, removeField, slugify, writeNode, yamlValue } from './nodes.js';
import { allNodes, nodeBySlug, onNodesChange, refreshNode } from './search.js';
import { noteChange } from './sync.js';
import { announce } from './channel.js';
import { relationsOf } from './relations.js';
import { loadPref, savePref } from './prefs.js';

// ------------------------------------------------------------------ building blocks
// where: 'field' = a line of the head (key: value), 'body' = the main text, 'section' = a "## Label" part of the text,
// 'links' / 'sources' = the head lists every node already has.
export const PARTS = {
  text: { where: 'section' }, number: { where: 'field' }, latex: { where: 'section' }, code: { where: 'section' },
  image: { where: 'section' }, list: { where: 'section' }, steps: { where: 'section' }, checklist: { where: 'section' },
  link: { where: 'links' }, source: { where: 'sources' }, place: { where: 'field' }, date: { where: 'field' }, table: { where: 'section' },
};

// The tools of Loom an entry can come from or go to: an icon, where it opens, and its name key in strings.json.
export const TOOLS = {
  kobra: { icon: 'code', route: '#/m/kobra' },
  scraper: { icon: 'globe', route: '#/m/scraper' },
  reader: { icon: 'book', route: '#/m/scraper', task: 'read' },
  collect: { icon: 'list', route: '#/m/scraper', task: 'collect' },
  kladde: { icon: 'edit', route: '#/m/kladde' },
  camera: { icon: 'camera' },
  speech: { icon: 'mic' },
  pdf: { icon: 'file' },
  note: { icon: 'pen' },
  loom: { icon: 'sparkle' },
  library: { icon: 'shelf', route: '#/m/library' },
  concept: { icon: 'outline' },
  project: { icon: 'target', route: '#/m/projects' },
  paths: { icon: 'route' },
  widget: { icon: 'blocks', route: '#/home' },
  net: { icon: 'net', route: '#/m/net' },
  workshop: { icon: 'hammer', route: '#/m/workshop' },   // 0.40
  pins: { icon: 'board' },
};

// ------------------------------------------------------------------ skills
const P = (key, kind, label, label_de, extra = {}) => ({ key, kind, label, label_de, ...extra });
export const BUILTIN_SKILLS = [
  { id: 'text', icon: 'pen', title: 'Text', title_de: 'Text', what: 'what it is, in your words', what_de: 'was es ist, in deinen Worten', parts: [P('text', 'text', 'Text', 'Text', { where: 'body' })], from: ['note', 'speech', 'loom'], to: ['project', 'loom'] },
  { id: 'photo', icon: 'camera', title: 'Photo', title_de: 'Foto', what: 'take pictures, also a snip of the Kladde', what_de: 'Bilder aufnehmen, auch ein Ausschnitt der Kladde', parts: [P('photo', 'image', 'Photo', 'Foto')], from: ['camera', 'kladde'], to: ['note', 'project', 'concept'] },
  { id: 'measures', icon: 'expand', title: 'Measures', title_de: 'Maße', what: 'lengths with units', what_de: 'Längen mit Einheiten', parts: [P('length', 'number', 'Length', 'Länge', { unit: 'mm' }), P('width', 'number', 'Width', 'Breite', { unit: 'mm' }), P('depth', 'number', 'Depth', 'Tiefe', { unit: 'mm' })], from: ['collect', 'workshop'], to: ['workshop', 'widget'] },
  { id: 'place', icon: 'inbox', title: 'Place', title_de: 'Ort', what: 'where it lies: shelf, box, drawer', what_de: 'wo es liegt: Regal, Kiste, Fach', parts: [P('place', 'place', 'Place', 'Ort')], from: [], to: ['project'] },
  { id: 'speech', icon: 'mic', title: 'Speech', title_de: 'Sprache', what: 'dictate a note to it', what_de: 'eine Notiz dazu diktieren', parts: [P('spoken', 'text', 'Spoken note', 'Gesprochene Notiz')], from: ['speech', 'loom'], to: ['note'] },
  { id: 'code', icon: 'code', title: 'Code', title_de: 'Code', what: 'run it in Kobra, copy it', what_de: 'in Kobra ausführen, kopieren', parts: [P('code', 'code', 'Code', 'Code', { lang: 'python' })], from: ['kobra', 'scraper', 'note'], to: ['kobra', 'paths', 'project'] },
  { id: 'latex', icon: 'vars', title: 'LaTeX', title_de: 'LaTeX', what: 'formulas, also from handwriting and papers', what_de: 'Formeln, auch aus Handschrift und Papern', parts: [P('formula', 'latex', 'Formula', 'Formel')], from: ['kladde', 'reader', 'note'], to: ['library', 'concept'] },
  { id: 'pins', icon: 'board', title: 'Pins', title_de: 'Pins', what: 'pin layout and voltages as a table', what_de: 'Pinbelegung und Spannungen als Tabelle', parts: [P('pins', 'table', 'Pins', 'Pins')], from: ['pdf', 'collect'], to: ['pins'] },
  { id: 'datasheet', icon: 'file', title: 'Datasheet', title_de: 'Datenblatt', what: 'the PDF and the place that matters', what_de: 'das PDF und die Stelle, auf die es ankommt', parts: [P('datasheet', 'source', 'Datasheet', 'Datenblatt')], from: ['pdf', 'collect'], to: ['pins', 'workshop'] },
  { id: 'steps', icon: 'list', title: 'Steps', title_de: 'Schritte', what: 'a guide in steps you can tick', what_de: 'eine Anleitung in Schritten zum Abhaken', parts: [P('steps', 'steps', 'Steps', 'Schritte')], from: ['paths', 'project'], to: ['project', 'workshop'] },
  { id: 'shopping', icon: 'download', title: 'Shopping', title_de: 'Einkauf', what: 'where to buy, the price, a shopping list', what_de: 'Bezugsquelle, Preis, Einkaufszettel', parts: [P('buy', 'checklist', 'Shopping list', 'Einkaufszettel'), P('price', 'number', 'Price', 'Preis', { unit: '€' })], from: ['collect', 'workshop'], to: ['workshop', 'widget'] },
  { id: 'connect', icon: 'link', title: 'Connect', title_de: 'Verknüpfen', what: 'with cards, projects and the network', what_de: 'mit Karten, Projekten und dem Netz', parts: [P('links', 'link', 'Linked', 'Verknüpft')], from: ['net', 'project'], to: ['net', 'project'] },
  { id: 'sources', icon: 'book', title: 'Sources', title_de: 'Quellen', what: 'papers and pages it comes from', what_de: 'Paper und Seiten, aus denen es stammt', parts: [P('sources', 'source', 'Sources', 'Quellen')], from: ['scraper', 'reader', 'pdf'], to: ['library', 'concept'] },
  // 0.48: what you have at home, for electronic parts and for wood and fittings alike (the stock)
  { id: 'stock', icon: 'inbox', title: 'At home', title_de: 'Zu Hause', what: 'how many you have and where', what_de: 'wie viele du hast und wo', parts: [P('have', 'number', 'At home', 'Zu Hause', { unit: 'pcs' }), P('place', 'place', 'Place', 'Ort')], from: ['workshop'], to: ['workshop', 'project'] },
  { id: 'table', icon: 'list', title: 'Table', title_de: 'Tabelle', what: 'rows and columns, also collected from websites', what_de: 'Zeilen und Spalten, auch von Websites gesammelt', parts: [P('table', 'table', 'Table', 'Tabelle')], from: ['collect'], to: ['widget', 'concept'] },
];

// ------------------------------------------------------------------ built-in collections
export const BUILTIN_COLLECTIONS = [
  { id: 'formulary', builtin: true, title: 'Formulary', title_de: 'Formelsammlung', color: 'rose', icon: 'vars', match: ['formula', 'convention', 'definition', 'theorem', 'topic', 'stuck'], skills: ['latex', 'text', 'sources', 'connect'], view: '#/m/formulary' },
  { id: 'cheatsheet', builtin: true, title: 'Cheatsheet', title_de: 'Spickzettel', color: 'sky', icon: 'book', match: ['snippet', 'recipe'], skills: ['code', 'text', 'steps', 'sources'], view: '#/m/cheatsheet' },
  { id: 'terms', builtin: true, title: 'Terms', title_de: 'Begriffe', color: 'violet', icon: 'translate', match: ['term'], skills: ['text', 'sources', 'connect'], view: '#/m/formulary' },
  // 0.48: parts in two archives (electronics; wood and fittings) and one stock for both (ENTE 07.12.)
  { id: 'parts', builtin: true, title: 'Electronic parts', title_de: 'Elektronik-Bauteile', color: 'yellow', icon: 'chip', match: ['part', 'pin_map', 'rule'], skills: ['photo', 'pins', 'datasheet', 'stock', 'shopping'] },
  { id: 'hardware', builtin: true, title: 'Wood and fittings', title_de: 'Holz und Beschläge', color: 'orange', icon: 'hammer', match: [], skills: ['photo', 'measures', 'stock', 'shopping'] },
  { id: 'stock', builtin: true, title: 'At home', title_de: 'Bestand zu Hause', color: 'green', icon: 'inbox', match: [], stock: true, skills: ['stock'] },
  // 0.48: the Rechnungen (appendix): proofs, derivations, solutions, calculations, readable like a section of a book
  { id: 'calcs', builtin: true, title: 'Calculations', title_de: 'Rechnungen', color: 'violet', icon: 'sigma', match: ['calc'], skills: ['latex', 'steps', 'sources', 'connect'], sections: 'kind', book: true },
  // 0.40: every build of the workshop (nodes/builds), with its own view
  { id: 'builds', builtin: true, title: 'Builds', title_de: 'Bauten', color: 'sky', icon: 'hammer', match: ['build'], skills: ['measures', 'shopping', 'steps', 'photo'], view: '#/m/workshop' },
  { id: 'data', builtin: true, title: 'Collected data', title_de: 'Gesammelte Daten', color: 'blue', icon: 'list', match: [], skills: ['table', 'sources'] },
];

// Ready-made starts for "New collection" (0.39.0: the print library ENTE asked about is one of them).
export const TEMPLATES = [
  { id: 'print', title: 'Print library', title_de: 'Drucklibrary', color: 'orange', skills: ['photo', 'measures', 'datasheet', 'shopping'], fields: [P('file', 'source', 'File', 'Datei'), P('material', 'text', 'Material', 'Material'), P('settings', 'text', 'Print settings', 'Druckeinstellung')] },
  { id: 'workshop', title: 'Workshop tools', title_de: 'Werkstatt-Werkzeuge', color: 'orange', skills: ['photo', 'measures', 'place', 'connect'], fields: [] },
  { id: 'patterns', title: 'Code patterns', title_de: 'Code-Muster', color: 'sky', skills: ['code', 'text', 'sources'], fields: [] },
  { id: 'recipes', title: 'Recipes', title_de: 'Rezepte', color: 'teal', skills: ['steps', 'code', 'text'], fields: [] },
];

export const COLORS = ['orange', 'yellow', 'green', 'teal', 'sky', 'blue', 'violet', 'rose'];
const SKILL_DIR = 'archive/skills';
const DIR = 'archive';

const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const str = (v) => (v == null ? '' : String(v));

// A part from a file: only the known kinds count, keys are plain words (they become head fields or section names).
function cleanPart(x) {
  if (!x || typeof x !== 'object') return null;
  const kind = str(x.kind);
  const key = str(x.key).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!PARTS[kind] || !key || ['type', 'title', 'collection', 'source', 'created', 'verified', 'links', 'sources'].includes(key) && !['link', 'source'].includes(kind)) return null;
  return { key, kind, label: str(x.label || key), label_de: str(x.label_de || x.label || key), unit: str(x.unit), lang: str(x.lang), where: x.where === 'body' && kind === 'text' ? 'body' : PARTS[kind].where };
}
const cleanTools = (v) => asList(v).map(str).filter((x) => TOOLS[x]);

// ------------------------------------------------------------------ reading
let cache = null;   // { skills, collections, at }: files read once per change of the index
let known = BUILTIN_COLLECTIONS;   // the collections as last read, for the filter of the search, which cannot wait (0.56.3)

function skillFromNode(n) {
  const m = n.meta;
  const id = str(m.id || n.slug);
  const parts = asList(m.parts).map(cleanPart).filter(Boolean);
  if (!parts.length) return null;
  return { id, path: n.path, title: str(m.title || id), title_de: str(m.title_de || m.title || id), icon: str(m.icon || 'blocks'), what: str(m.what), what_de: str(m.what_de || m.what), parts, from: cleanTools(m.from), to: cleanTools(m.to), own: true };
}

function collectionFromNode(n) {
  const m = n.meta;
  const base = BUILTIN_COLLECTIONS.find((c) => c.id === n.slug);
  return {
    ...(base || {}),
    id: n.slug, path: n.path, title: str(m.title || n.slug), title_de: str(m.title_de || ''),
    color: COLORS.includes(str(m.color)) ? str(m.color) : base?.color || 'teal',
    icon: str(m.icon || base?.icon || 'blocks'),
    skills: asList(m.skills).map(str),
    fields: asList(m.fields).map(cleanPart).filter(Boolean),
    state: m.state === 'proposed' ? 'proposed' : 'active',
    origin: m.origin && typeof m.origin === 'object' ? { project: str(m.origin.project), by: str(m.origin.by) } : null,
    description: n.body.trim().split('\n').find((l) => l.trim() && !l.startsWith(':::')) || '',
    builtin: !!base,
  };
}

// Reads the skill and collection files (few) and joins them with the built-in ones. Call again after a change.
export async function loadArchive({ fresh = false } = {}) {
  const nodes = allNodes();
  const stamp = nodes.length + nodes.filter((d) => d.path.startsWith(`${DIR}/`)).map((d) => d.path).join('|');
  if (cache && !fresh && cache.stamp === stamp) return cache;
  const files = nodes.filter((d) => !d.conflict && d.path.startsWith(`${DIR}/`) && (d.type === 'skill' || d.type === 'collection'));
  const read = async (d) => { try { return parseNode(await readNodeText(d.path), d.path); } catch { return null; } };
  const own = (await Promise.all(files.map(read))).filter(Boolean);
  const skills = new Map(BUILTIN_SKILLS.map((s) => [s.id, { ...s, builtin: true, parts: s.parts.map((p) => ({ ...p, where: p.where || PARTS[p.kind].where })) }]));
  for (const n of own.filter((x) => x.meta.type === 'skill')) { const s = skillFromNode(n); if (s) skills.set(s.id, s); }
  const cols = new Map(BUILTIN_COLLECTIONS.map((c) => [c.id, { ...c, fields: [], state: 'active' }]));
  for (const n of own.filter((x) => x.meta.type === 'collection')) cols.set(n.slug, collectionFromNode(n));
  cache = { stamp, skills: [...skills.values()], collections: [...cols.values()] };
  known = cache.collections.filter((c) => c.state !== 'proposed');
  return cache;
}
// 0.56.3: the accepted collections without waiting; loadArchive() brings them up to date
export const knownCollections = () => known;
export const forgetArchive = () => { cache = null; };
// a skill or collection changed on another device (0.44.0): read them again
onNodesChange((paths) => { if (paths === null || paths.some((p) => p.startsWith(`${DIR}/`))) cache = null; });

export const skillById = (arc, id) => arc.skills.find((s) => s.id === id) || null;
export const collectionById = (arc, id) => arc.collections.find((c) => c.id === id) || null;
export const nameOf = (x, lang) => (lang === 'de' ? x.title_de || x.title : x.title) || x.id;
export const labelOf = (part, lang) => (lang === 'de' ? part.label_de || part.label : part.label) || part.key;

// All fields of a collection: those of its skills, then its own (a key only once).
export function fieldsOf(arc, col) {
  const out = [];
  const seen = new Set();
  for (const id of col.skills || []) for (const p of skillById(arc, id)?.parts || []) if (!seen.has(p.key)) { seen.add(p.key); out.push({ ...p, skill: id }); }
  for (const p of col.fields || []) if (!seen.has(p.key)) { seen.add(p.key); out.push({ ...p, skill: '' }); }
  return out;
}

// Where entries come from and where they go: the tools of its skills, in a stable order.
export function flowsOf(arc, col) {
  const from = new Set(); const to = new Set();
  for (const id of col.skills || []) { const s = skillById(arc, id); for (const x of s?.from || []) from.add(x); for (const x of s?.to || []) to.add(x); }
  if (col.id === 'data') from.add('collect');
  const order = Object.keys(TOOLS);
  const sort = (set) => [...set].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { from: sort(from), to: sort(to) };
}

export const isEntryOf = (col, d) => !!d && !d.conflict && (col.match?.includes(d.type) || (d.collection || []).includes(col.id) || (!!col.stock && d.have > 0));

// 0.48: the sections of a collection, so a long one stays clear: Rechnungen by kind (proofs, derivations …), the
// stock by the archive a thing belongs to, the cheatsheet by group, others by type when they mix types, else by
// group. Returns [{ key, kind: 'kind' | 'col' | 'type' | 'group' | '', items }]; one section with key '' = no sections.
export const CALC_ORDER = ['proof', 'derivation', 'solution', 'calc'];
export function sectionsOf(arc, col, items) {
  const by = (keyOf, kind, order = []) => {
    const m = new Map();
    for (const d of items) { const k = keyOf(d) || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(d); }
    const keys = [...m.keys()].sort((a, b) => ((order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)) || a.localeCompare(b));
    return keys.map((key) => ({ key, kind, items: m.get(key) }));
  };
  if (col.sections === 'kind') return by((d) => (CALC_ORDER.includes(d.kind) ? d.kind : 'calc'), 'kind', CALC_ORDER);
  if (col.stock) return by((d) => arc.collections.find((c) => !c.stock && isEntryOf(c, d))?.id || '', 'col', ['parts', 'hardware']);
  const types = new Set(items.map((d) => d.type));
  if (types.size > 1) return by((d) => d.type, 'type', col.match || []);
  const groups = new Set(items.map((d) => d.group || ''));
  if (groups.size > 1) return by((d) => d.group || 'other', 'group');
  return [{ key: '', kind: '', items }];
}
export const entriesOf = (col, nodes = allNodes()) => nodes.filter((d) => isEntryOf(col, d)).sort((a, b) => String(b.at).localeCompare(String(a.at)) || a.title.localeCompare(b.title));
export const collectionsOfNode = (arc, d) => arc.collections.filter((c) => isEntryOf(c, d));

// The newest entries over all collections, with the tool they came from (for "Recently added").
export function recentEntries(arc, n = 8) {
  const out = [];
  for (const d of allNodes()) {
    if (d.conflict || !d.at) continue;
    const cols = collectionsOfNode(arc, d);
    if (cols.length) out.push({ d, col: cols[0] });
  }
  return out.sort((a, b) => String(b.d.at).localeCompare(String(a.d.at))).slice(0, n);
}

// Where a node came from: the tool written into it, else what its sources and links tell.
export function cameFrom(d) {
  const out = [];
  if (d.fromTool && TOOLS[d.fromTool]) out.push({ tool: d.fromTool });
  for (const s of d.links || []) {
    const n = nodeBySlug(s);
    if (n?.type === 'clip') out.push({ tool: 'reader', node: n });
    else if (n?.type === 'note' && n.ink) out.push({ tool: 'kladde', node: n });
  }
  if (!out.length && d.type === 'clip') out.push({ tool: 'scraper' });
  const seen = new Set();
  return out.filter((x) => { const k = `${x.tool}|${x.node?.path || ''}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// Where it is used: the projects that hold it, and the pages, notes, paths and other nodes that point to it.
export function usedIn(slug) {
  const r = relationsOf(slug);
  return { projects: r.projects, by: r.in.map((x) => x.d).filter((d) => d && d.type !== 'collection') };
}

// The tool the user is in now (written into new entries as from_tool).
export function toolHere(hash = (typeof location !== 'undefined' ? location.hash : '')) {
  if (/^#\/m\/scraper/.test(hash)) return loadPref('research.task', 'search') === 'collect' ? 'collect' : (loadPref('research.task', 'search') === 'read' ? 'reader' : 'scraper');
  if (/^#\/m\/kladde/.test(hash)) return 'kladde';
  if (/^#\/m\/kobra/.test(hash)) return 'kobra';
  if (/^#\/m\/library/.test(hash)) return 'library';
  if (/^#\/n\/notes\//.test(hash)) return 'note';
  if (/^#\/n\/projects\//.test(hash) || /^#\/m\/projects/.test(hash)) return 'project';
  return '';
}

// "Fill from" a tool: the collection waits as the goal of what you make there (for ten minutes).
export function setTarget(colId) { savePref('archive.target', colId ? { id: colId, at: Date.now() } : null); }
export function target() {
  const v = loadPref('archive.target', null);
  return v?.id && Date.now() - (v.at || 0) < 10 * 60 * 1000 ? v.id : '';
}

// The collection a new card or snippet would fit: the goal you set, else the built-in one of its kind.
export function suggestFor(arc, kind) {
  const t = target();
  if (t && collectionById(arc, t)) return t;
  return arc.collections.find((c) => c.builtin && c.match?.includes(kind))?.id || '';
}

// ------------------------------------------------------------------ writing
async function freePath(dir, title) {
  const base = slugify(title) || 'entry';
  for (let i = 1; i < 200; i++) {
    const p = `${dir}/${i === 1 ? base : `${base}-${i}`}.md`;
    if (!(await exists(`${KNOWLEDGE}/${p}`))) return p;
  }
  return `${dir}/${base}-${Date.now()}.md`;
}
const written = async (path) => { await refreshNode(path); await noteChange(path, 'added'); announce([path]); cache = null; return path; };
const partYaml = (p) => `  - { key: ${JSON.stringify(p.key)}, kind: ${JSON.stringify(p.kind)}, label: ${JSON.stringify(p.label)}, label_de: ${JSON.stringify(p.label_de || p.label)}${p.unit ? `, unit: ${JSON.stringify(p.unit)}` : ''} }`;

// A new collection: archive/<slug>.md. state 'proposed' = suggested (later by Claude), shown apart until you accept.
export async function createCollection({ title, title_de = '', color = 'teal', skills = [], fields = [], description = '', state = 'active', origin = null, by = 'you' }) {
  const t = String(title || '').trim();
  if (!t) throw new Error('no-title');
  const head = [
    '---', 'type: collection', `title: ${JSON.stringify(t)}`, title_de ? `title_de: ${JSON.stringify(title_de)}` : null,
    `color: ${COLORS.includes(color) ? color : 'teal'}`, `skills: ${yamlValue(skills)}`,
    fields.length ? `fields:\n${fields.map(cleanPart).filter(Boolean).map(partYaml).join('\n')}` : null,
    `state: ${state === 'proposed' ? 'proposed' : 'active'}`,
    origin?.project ? `origin: { project: ${JSON.stringify(origin.project)}, by: ${JSON.stringify(origin.by || by)} }` : null,
    `source: ${by === 'claude' ? 'claude' : 'you'}`, by === 'claude' ? 'verified: false' : null, `created: ${today()}`, '---',
  ].filter((x) => x !== null);
  return written(await createNode(() => freePath(DIR, t), `${head.join('\n')}\n\n${String(description || '').trim()}\n`));
}

export async function acceptCollection(path) {
  await editNode(path, (text) => setField(removeField(text, 'verified'), 'state', 'active'));
  await refreshNode(path); await noteChange(path, 'edited'); announce([path]); cache = null;
}

// The text of an entry from the values of its fields: head fields, main text, sections. values: { key: value }, where
// a picture is its assets path (or several, one per line), a source a URL or "title | url", steps and checklists one
// per line, links node slugs.
export function entryText(arc, col, title, values, { fromTool = '', lang = 'en' } = {}) {
  const fields = fieldsOf(arc, col);
  const head = ['---', 'type: item', `title: ${JSON.stringify(String(title).trim())}`, `collection: ${yamlValue([col.id])}`];
  const body = [];
  const links = []; const sources = [];
  for (const f of fields) {
    const raw = values[f.key];
    const v = typeof raw === 'string' ? raw.trim() : raw;
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    const lines = String(v).split('\n').map((l) => l.trim()).filter(Boolean);
    const label = labelOf(f, lang);
    if (f.where === 'field') head.push(`${f.key}: ${JSON.stringify(f.kind === 'number' && f.unit && /^-?[\d.,]+$/.test(String(v)) ? `${v} ${f.unit}` : String(v))}`);
    else if (f.where === 'links') links.push(...lines.map((l) => l.replace(/^\[\[|\]\]$/g, '')));
    else if (f.where === 'sources') sources.push(...lines.map((l) => { const [a, b] = l.includes('|') ? l.split('|').map((x) => x.trim()) : [l, l]; return { title: a, url: /^https?:\/\//.test(b) ? b : '', at: f.key === 'sources' ? '' : label }; }));
    else if (f.where === 'body') body.unshift(String(v).trim());
    else {
      let part = '';
      if (f.kind === 'latex') part = `$$\n${String(v).replace(/^\$\$|\$\$$/g, '').trim()}\n$$`;
      else if (f.kind === 'code') part = `\`\`\`${f.lang || 'python'}\n${String(v).replace(/\s+$/, '')}\n\`\`\``;
      else if (f.kind === 'image') part = lines.map((l) => (l.startsWith('![') ? l : `![](${l})`)).join('\n\n');
      else if (f.kind === 'steps') part = lines.map((l, i) => `${i + 1}. ${l.replace(/^\d+[.)]\s*/, '')}`).join('\n');
      else if (f.kind === 'checklist') part = lines.map((l) => (/^- \[[ x]\]/.test(l) ? l : `- [ ] ${l.replace(/^[-*]\s*/, '')}`)).join('\n');
      else if (f.kind === 'list') part = lines.map((l) => (/^[-*] /.test(l) ? l : `- ${l}`)).join('\n');
      else part = String(v).trim();
      body.push(`## ${label}\n\n${part}`);
    }
  }
  if (links.length) head.push(`links: ${yamlValue(links)}`);
  if (sources.length) head.push(`sources:\n${sources.map((s) => `  - title: ${JSON.stringify(s.title)}\n    url: ${JSON.stringify(s.url)}${s.at ? `\n    at: ${JSON.stringify(s.at)}` : ''}`).join('\n')}`);
  if (fromTool) head.push(`from_tool: ${fromTool}`);
  head.push('source: you', `created: ${today()}`, '---');
  return `${head.join('\n')}\n\n${body.join('\n\n')}\n`;
}

// A new entry of a collection: archive/<collection>/<title>.md.
export async function createEntry(arc, col, title, values, opts = {}) {
  const t = String(title || '').trim();
  if (!t) throw new Error('no-title');
  return written(await createNode(() => freePath(`${DIR}/${col.id}`, t), entryText(arc, col, t, values, opts)));
}

// the collections a node names, read from its file (the index may be a moment behind)
const collectionsIn = (text, path) => { const v = parseNode(text, path).meta.collection; return (Array.isArray(v) ? v : v ? [v] : []).map(String); };

// Puts any node (a card, a snippet, a note …) into a collection, or takes it out again: one line of its head.
export async function addToCollection(path, colId) {
  const { changed } = await editNode(path, (text) => {
    const now = collectionsIn(text, path);
    return now.includes(colId) ? null : setField(text, 'collection', yamlValue([...now, colId]));
  });
  if (!changed) return false;
  await refreshNode(path); await noteChange(path, 'edited'); announce([path]);
  return true;
}
export async function removeFromCollection(path, colId) {
  await editNode(path, (text) => {
    const rest = collectionsIn(text, path).filter((x) => x !== colId);
    return rest.length ? setField(text, 'collection', yamlValue(rest)) : removeField(text, 'collection');
  });
  await refreshNode(path); await noteChange(path, 'edited'); announce([path]);
  return true;
}

// 0.48: how many of a thing you have at home (the stock); 0 or less takes the line away.
export async function setHave(path, n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  await editNode(path, (text) => (v > 0 ? setField(text, 'have', String(v)) : removeField(text, 'have')));
  await refreshNode(path); await noteChange(path, 'edited'); announce([path]);
  return v;
}

// A new skill as a file (also for Claude later): archive/skills/<id>.md.
export async function createSkill({ id, title, title_de = '', icon = 'blocks', what = '', what_de = '', parts = [], from = [], to = [], by = 'you' }) {
  const sid = slugify(id || title);
  if (!sid || !parts.length) throw new Error('no-skill');
  const path = `${SKILL_DIR}/${sid}.md`;
  const head = ['---', 'type: skill', `id: ${sid}`, `title: ${JSON.stringify(title || sid)}`, title_de ? `title_de: ${JSON.stringify(title_de)}` : null, `icon: ${icon}`,
    what ? `what: ${JSON.stringify(what)}` : null, what_de ? `what_de: ${JSON.stringify(what_de)}` : null,
    `parts:\n${parts.map(cleanPart).filter(Boolean).map(partYaml).join('\n')}`, `from: ${yamlValue(cleanTools(from))}`, `to: ${yamlValue(cleanTools(to))}`,
    `source: ${by === 'claude' ? 'claude' : 'you'}`, `created: ${today()}`, '---'].filter((x) => x !== null);
  await writeNode(path, `${head.join('\n')}\n`);
  return written(path);
}

// "Daten sammeln › Als Sammlung" (0.39.0): the table of a query as an entry of "Collected data", with its pages as
// sources and the query named (query: <id>). Kept again, the same entry is written anew (one entry per query).
export async function keepCollected({ id, title, table, pages = [], project = '' }) {
  const arc = await loadArchive();
  const col = collectionById(arc, 'data');
  const values = { table, sources: pages.slice(0, 20).join('\n') };
  let text = entryText(arc, col, title, values, { fromTool: 'collect' });
  text = text.replace('\nsource: you', `\nquery: ${JSON.stringify(String(id || ''))}\nsource: you`);
  const old = allNodes().find((d) => d.type === 'item' && (d.collection || []).includes('data') && d.path.startsWith(`${DIR}/data/`) && d.title === String(title).trim());
  const path = old?.path || await createNode(() => freePath(`${DIR}/data`, title), text);
  if (old) await writeNode(path, text);
  await refreshNode(path); await noteChange(path, old ? 'edited' : 'added'); announce([path]); cache = null;
  if (project) {
    const { addToProject } = await import('./projects.js');
    await addToProject(project, [path.split('/').pop().replace(/\.md$/, '')]).catch(() => {});
  }
  return { path, again: !!old };
}
