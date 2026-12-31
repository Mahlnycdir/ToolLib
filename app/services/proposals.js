// Proposals (0.54.0, the rule of 07.12.: "nur als Vorschlag … erst Annehmen in Loom macht sie gültig"): what Claude
// would like to make. It is data until you accept it; this module checks it and then does it with Loom's own functions.
//
//   cleanProposals(raw, { project, on })   checked: known kinds, lengths, only existing slugs, only http(s) links;
//                                      on: the things a follow-up is about: a proposal that names one gets `update`
//   problemsOf(p)                      what is still thin about it (few problems, no LaTeX, a twin), in keys for t()
//   applyProposal(p)  → { path, href, label, undo }   writes it; undo() takes back a change of a project or a note
//   checkSource(s)    → 'ok' | 'other' | 'away' | 'none'   Loom opens the page itself and compares the title
//   fileProposals() / dropFile(path)   proposals from a Claude chat (loom.py propose): proposals/<id>.json
//
// Kinds: card, calc, note, append (to a note), step, attach (cards into a project), section (group, subgroup),
// thread (new or in a new order, with a document), merge (threads), link (cards), query ("Daten sammeln"),
// works (sources to cite, 0.56.0: Loom looks each one up and you tick, shell/source-import.js).
// Everything written from a proposal says so: source: claude, ai: claude, verified: false.
// For Python readers: like pydantic models with one save() per kind, only as two functions and a dict of handlers.
import { today } from './day.js';
import { KNOWLEDGE, editFile, exists, listTree, readText, removeFile } from './storage.js';
import { createNode, editNode, parseNode, readNodeText, setField, setPitfalls, slugify, sourcesYaml, yamlValue } from './nodes.js';
import { allNodes, nodeByPath, nodeBySlug, refreshNode, searchNodes } from './search.js';
import { noteChange } from './sync.js';
import { announce } from './channel.js';
import { addSection, addStep, addSubStep, addThread, addToProject, loadProject, mergeThreads, placeItem, projects, sectionsOf, setThread, skipAutoLink, threadsOf, updateThread, MAIN_THREAD } from './projects.js';
import { capture } from './notes.js';
import { connect } from './relations.js';
import { createDoc } from './doc-store.js';
import { cleanQuery, collectRunning, loadQuery, saveQuery, stopQuery } from './collect.js';
import { fetchPage } from './research.js';
import { areaOf, freeCardPath } from './reader-cards.js';
import { entryOf, keepSources, parseSources } from './bib-in.js';
import { getLang } from '../i18n/i18n.js';

export const PROPOSAL_KINDS = ['card', 'calc', 'note', 'append', 'step', 'attach', 'section', 'thread', 'merge', 'link', 'query', 'works'];
export const CARD_TYPES = ['formula', 'definition', 'theorem', 'term'];
const ARTS = ['proof', 'derivation', 'solution', 'calc'];
export const PROPOSALS_DIR = 'proposals';

// ------------------------------------------------------------------ checking
// a picture from elsewhere becomes a link, also in a card you accept (0.54.2); every "!" goes and the words may run
// over lines, as the renderer reads them (0.55.1)
export const noRemotePictures = (s) => String(s).replace(/!+(?=\[[^\]]*\]\((?!assets\/))/g, '').replace(/(^|[^!])\[\](?=\(\s*<?https?:)/g, '$1[Link]');
const str = (v, n) => noRemotePictures(String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n));
const line = (v, n) => str(v, n * 2).replace(/\s+/g, ' ').slice(0, n);
const lines = (v, max = 12, n = 200) => [...new Set((Array.isArray(v) ? v : []).map((x) => line(x, n)).filter(Boolean))].slice(0, max);
export const safeUrl = (u) => { const v = str(u, 600); return /^https?:\/\/[^\s<>"]+$/i.test(v) ? v : ''; };
const bare = (s) => line(s, 160).replace(/^\[\[|\]\]$/g, '').replace(/^.*\//, '').replace(/\.md$/, '');
const slugs = (v, max = 40) => lines(v, max, 160).map(bare).filter((s) => { const d = nodeBySlug(s); return d && !d.conflict; });
export const cleanSources = (v, max = 12) => (Array.isArray(v) ? v : []).slice(0, max).map((x) => ({ title: line(x?.title, 240), url: safeUrl(x?.url), at: line(x?.at, 120), seen: x?.seen === true })).filter((x) => x.title);
const projectOf = (v, fallback) => { const s = bare(v); const d = s ? projects().find((p) => p.slug === s || p.path === v) : null; return d ? d.path : nodeByPath(fallback)?.type === 'project' ? fallback : ''; };
// A line that starts with ":::" would end the language block it goes into
const inFile = (s) => s.replace(/^:::/gm, '\\:::');

function clean(x, project) {
  const kind = x?.kind;
  if (!PROPOSAL_KINDS.includes(kind)) return null;
  const p = { kind, why: line(x.why, 240), title: line(x.title, 140), project: projectOf(x.project, project) };
  if (kind === 'card' || kind === 'calc') {
    const topic = nodeBySlug(bare(x.topic));
    Object.assign(p, {
      text: str(x.text, kind === 'calc' ? 30000 : 6000), topic: topic?.type === 'topic' ? topic.slug : allNodes().some((d) => (d.topics || []).includes(bare(x.topic))) ? bare(x.topic) : '',
      problems: lines(x.problems), problems_de: lines(x.problems_de), needs: lines(x.needs), gives: lines(x.gives), use_when: lines(x.use_when), pitfalls: lines(x.pitfalls, 12, 400),
      links: slugs(x.links), derived_from: slugs(x.derived_from), sources: cleanSources(x.sources, 6), section: line(x.section, 60), thread: line(x.thread, 60),
    });
    if (kind === 'card') Object.assign(p, { type: CARD_TYPES.includes(x.type) ? x.type : 'term', title_de: line(x.title_de, 140), text_de: str(x.text_de, 6000) });
    else Object.assign(p, { art: ARTS.includes(x.art) ? x.art : 'calc', uses: slugs(x.uses), proves: slugs(x.proves) });
    return (p.title || p.title_de) && (p.text || p.text_de) ? p : null;
  }
  if (kind === 'note') { p.text = str(x.text, 30000); return p.text ? p : null; }
  if (kind === 'append') { const d = nodeBySlug(bare(x.target)); p.target = d?.type === 'note' ? d.path : ''; p.text = str(x.text, 30000); return p.target && p.text ? p : null; }
  if (kind === 'step') { p.subs = lines(x.subs); return p.title && p.project ? p : null; }
  if (kind === 'attach') { p.cards = slugs(x.cards); p.section = line(x.section, 60); return p.cards.length && p.project ? p : null; }
  if (kind === 'section') { p.cards = slugs(x.cards); p.parent = line(x.parent, 60); return p.title && p.project ? p : null; }
  if (kind === 'thread') { p.cards = slugs(x.cards, 80); p.thread = line(x.thread, 60); p.text = str(x.text, 30000); return p.cards.length && p.project ? p : null; }
  if (kind === 'merge') { p.threads = lines(x.threads, 12, 60); return p.threads.length > 1 && p.project ? p : null; }
  if (kind === 'link') { const d = nodeBySlug(bare(x.target)); p.target = d && !d.conflict ? d.path : ''; p.links = slugs(x.links).filter((s) => s !== d?.slug); return p.target && p.links.length ? p : null; }
  // named with fields, or as a list the way you would paste it
  if (kind === 'works') { p.works = (Array.isArray(x.works) ? x.works.map(entryOf).filter(Boolean) : parseSources(str(x.text, 200000))).slice(0, 2000).map((w) => ({ ...w, raw: w.raw.slice(0, 400) })); return p.works.length ? p : null; }
  const q = x.query || {};
  // a pattern the browser cannot read would find nothing: then the name of the variable is searched
  const vars = (Array.isArray(q.vars) ? q.vars : []).map((v) => { const expr = str(v?.expr, 300).replace(/^\(\?[a-z]+\)/, ''); try { RegExp(expr); return { ...v, expr }; } catch { return { ...v, expr: '' }; } });
  p.query = cleanQuery({ title: p.title, where: { pages: q.pages, search: q.search, depth: 0, max: 20 }, vars, fixed: q.fixed, name: { text: q.name, near: false }, rows: q.rows });
  return (p.query.where.search || p.query.where.pages.length || p.query.name.text) && p.query.vars.length ? p : null;
}
// A follow-up: does this proposal renew something Claude made before? Only those things can be named, nothing else of yours.
// A query without a target counts as the one you asked about when there is only one (you can still say "new" in the dialog).
function renews(raw, p, on) {
  const mine = on.filter((x) => x.kind && x.kind === p.kind);
  const target = bare(raw?.target);
  const hit = mine.find((x) => (x.query || bare(x.path)) === target) || (p.kind === 'query' && !target && mine.length === 1 ? mine[0] : null);
  return hit ? { ...p, update: hit } : p;
}
export const cleanProposals = (raw, { project = '', on = [] } = {}) => (Array.isArray(raw) ? raw : []).slice(0, 12).map((x) => { const p = clean(x, project); return p && renews(x, p, on); }).filter(Boolean);

export const nameOfProposal = (p) => (getLang() === 'de' && p.title_de) || p.title || p.title_de || (p.target && nodeByPath(p.target)?.title) || '';

// A card of the same name that is there already
const same = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
export function twinOf(p) {
  if (p.kind !== 'card' && p.kind !== 'calc') return null;
  const names = [p.title, p.title_de].map(same).filter(Boolean);
  for (const n of names) {
    const hit = searchNodes(n, { limit: 5, filter: (d) => !d.conflict && d.type !== 'project' }).find((d) => [d.title, d.title_de, ...(d.aliases || [])].map(same).includes(n));
    if (hit) return hit;
  }
  return null;
}
export function problemsOf(p) {
  const out = [];
  if (p.kind === 'card') {
    if (p.problems.length < 4 || p.problems_de.length < 4) out.push('fewProblems');
    if (p.type !== 'term' && !/\$/.test(p.text + p.text_de)) out.push('noFormula');
    if (!p.text || !p.text_de) out.push('oneLanguage');
    if (!p.needs.length && !p.gives.length && !p.use_when.length) out.push('noFields');
  }
  if ((p.kind === 'card' || p.kind === 'calc')) {
    if (((p.text.match(/\$\$/g) || []).length % 2) || (((p.text_de || '').match(/\$\$/g) || []).length % 2)) out.push('openFormula');
    if (!p.topic) out.push('noTopic');
    if (!p.sources.some((s) => s.seen && s.url)) out.push('noSource');
  }
  return out;
}

// Loom looks for itself: does the page open, and does it name what Claude says it is?
export async function checkSource(s) {
  if (!s.url) return 'none';
  try {
    const page = await fetchPage(s.url);
    const text = (page.text ?? new TextDecoder().decode(page.bytes || new Uint8Array())).slice(0, 400000).toLowerCase();
    const words = [...new Set(same(s.title).split(' ').filter((w) => w.length > 3))].slice(0, 12);
    if (!words.length || /pdf/i.test(page.contentType || '')) return 'ok';
    return words.filter((w) => text.includes(w)).length >= Math.ceil(words.length / 2) ? 'ok' : 'other';
  } catch { return 'away'; }
}

// ------------------------------------------------------------------ writing
const slugOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
const href = (path) => `#/n/${path.split('/').map(encodeURIComponent).join('/')}`;

export function proposalCardText(p, date = today()) {
  const calc = p.kind === 'calc';
  const list = (k, v) => (v?.length ? `${k}: ${yamlValue(v)}` : null);
  const src = sourcesYaml(p.sources);
  const head = [
    `type: ${calc ? 'calc' : p.type}`, calc ? `kind: ${p.art}` : null, `title: ${yamlValue(p.title || p.title_de)}`, !calc && p.title_de ? `title_de: ${yamlValue(p.title_de)}` : null,
    list('area', areaOf(p.topic)), p.topic ? list('topic', [p.topic]) : null, list('problems', p.problems), list('problems_de', p.problems_de), list('derived_from', p.derived_from), list('links', p.links),
    calc ? list('uses', p.uses) : null, calc ? list('proves', p.proves) : null, list('needs', p.needs), list('gives', p.gives), list('use_when', p.use_when),
    src ? `sources:${src}` : null, 'source: claude', 'verified: false', 'ai: claude', `created: ${date}`,
  ].filter(Boolean);
  const block = (lang, text) => (text ? `::: ${lang}\n${inFile(text)}\n:::\n` : '');
  const body = calc ? `${inFile(p.text)}\n` : [block('en', p.text), block('de', p.text_de)].filter(Boolean).join('\n');
  const text = `---\n${head.join('\n')}\n---\n\n${body}`;
  return p.pitfalls.length ? setPitfalls(text, getLang() === 'de' ? 'de' : 'en', p.pitfalls) : text;
}

async function fresh(path) { await refreshNode(path); await noteChange(path, 'added'); announce([path]); }
async function made(path, how = 'edited') { await refreshNode(path); await noteChange(path, how); announce([path]); }
async function markClaude(path) {
  await editNode(path, (text) => setField(setField(text, 'source', 'claude'), 'ai', 'claude'));
  await made(path);
}
// The card as it is now, with what a follow-up brought: fields that came again are replaced, links are added to, and what
// else stands in the file (your own sections, pitfalls, fields) stays.
export function renewedCardText(now, p) {
  const { meta } = parseNode(now, 'x.md');
  const both = (k) => [...new Set([...(Array.isArray(meta[k]) ? meta[k] : meta[k] ? [meta[k]] : []).map(String), ...(p[k] || [])])];
  const fresh = proposalCardText({ ...p, pitfalls: [], links: both('links'), derived_from: both('derived_from'), uses: both('uses'), proves: both('proves') });
  const [, head, body] = fresh.match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/);
  let out = now;
  for (const [, key, value] of head.matchAll(/^(\w+):((?:.*)(?:\n[ ]+.*)*)/gm)) if (!['type', 'kind', 'created'].includes(key)) out = setField(out, key, value.startsWith('\n') ? value : value.trim());
  const top = out.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/)[0];
  const rest = out.slice(top.length);
  const cut = rest.search(/^## Pitfalls[ \t]*$/m);
  let main = cut < 0 ? rest : rest.slice(0, cut);
  const tail = cut < 0 ? '' : rest.slice(cut);
  if (p.kind === 'calc' || !/^::: (?:en|de)[ \t]*$/m.test(main)) main = `\n${body}`;
  else for (const [lang, text] of [['en', p.text], ['de', p.text_de]]) {
    if (!text) continue;
    const block = `::: ${lang}\n${inFile(text)}\n:::`;
    const old = new RegExp(`^::: ${lang}[ \\t]*\\n[\\s\\S]*?\\n:::[ \\t]*$`, 'm');
    main = old.test(main) ? main.replace(old, () => block) : `${main.trimEnd()}\n\n${block}\n`;
  }
  out = `${top}${tail ? `${main.trimEnd()}\n\n${tail}` : main}`;
  return p.pitfalls.length ? setPitfalls(out, getLang() === 'de' ? 'de' : 'en', p.pitfalls) : out;
}

// what a change of one file did, to be taken back while nothing else changed the file since
async function undoable(path, fn) {
  const before = await readNodeText(path);
  await fn();
  const after = await readNodeText(path);
  return before === after ? null : async () => {
    let back = false;
    await editNode(path, (now) => { if (now !== after) return null; back = true; return before; });
    if (back) await made(path);
    return back;
  };
}
// cards into the project, then into the section and the thread the proposal names (when they exist)
async function join(path, cards, { section = '', thread = '' } = {}) {
  await addToProject(path, cards);
  const p = await loadProject(path);
  if (section && sectionsOf(p).some((s) => s.id === section)) for (const s of cards) await placeItem(path, s, section, -1);
  const th = thread && threadsOf(p).find((x) => x.id === thread);
  if (th) await setThread(path, [...th.cards, ...cards], th.id);
}
const textItems = (md) => md.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).map((x) => { const m = x.match(/^(#{1,6})\s+([^\n]+)$/); return m ? { kind: m[1].length === 1 ? 'h1' : 'h2', text: m[2] } : { kind: 'text', text: x }; });

const DO = {
  async card(p) {
    const path = await createNode(() => freeCardPath(p.kind === 'calc' ? 'calc' : p.type, p.title || p.title_de), proposalCardText(p));
    skipAutoLink(path);
    await fresh(path);
    if (p.project) await join(p.project, [slugOf(path)], p);
    return { path };
  },
  calc: (p) => DO.card(p),
  async note(p) {
    const text = p.title && !p.text.startsWith(p.title) ? `${p.title}\n\n${p.text}` : p.text;
    const path = await capture(inFile(text), { project: p.project, inbox: !p.project });
    await markClaude(path);
    return { path };
  },
  // Your note stays yours; what is added says where it comes from
  async append(p) {
    const mark = getLang() === 'de' ? `*Von Claude, ${new Date().toLocaleDateString('de-DE')}:*` : `*From Claude, ${today()}:*`;
    const undo = await undoable(p.target, async () => { await editNode(p.target, (now) => `${now.trimEnd()}\n\n${mark}\n\n${inFile(p.text)}\n`); await made(p.target); });
    return { path: p.target, undo };
  },
  async step(p) {
    const undo = await undoable(p.project, async () => {
      await addStep(p.project, p.title);
      const at = (await loadProject(p.project)).steps.findLastIndex((s) => s.text === p.title);
      if (at >= 0) for (const x of p.subs) await addSubStep(p.project, at, x);
    });
    return { path: p.project, undo };
  },
  async attach(p) { return { path: p.project, undo: await undoable(p.project, () => join(p.project, p.cards, p)) }; },
  async section(p) {
    const undo = await undoable(p.project, async () => {
      const id = await addSection(p.project, p.title, 'slate', p.parent);
      if (p.cards.length) await join(p.project, p.cards, { section: id });
    });
    return { path: p.project, undo };
  },
  async thread(p) {
    const undo = await undoable(p.project, async () => {
      await addToProject(p.project, p.cards);
      const list = threadsOf(await loadProject(p.project));
      let th = list.find((x) => x.id === p.thread);
      // the first thread is there from the start; while it is empty and has no name, it takes the first one
      if (!th && !list.find((x) => x.id === MAIN_THREAD)?.cards.length && !list.find((x) => x.id === MAIN_THREAD)?.name) th = list.find((x) => x.id === MAIN_THREAD);
      let id = th?.id;
      // a new order: a card of yours that the proposal leaves out stays, at the end
      if (th) { await setThread(p.project, [...p.cards, ...th.cards.filter((c) => !p.cards.includes(c))], id); if (p.title && !th.name) await updateThread(p.project, id, { name: p.title }); } else id = await addThread(p.project, p.title, p.cards);
      if (p.text && !th?.doc) {
        const doc = await createDoc({ title: p.title || (await loadProject(p.project)).title, project: p.project, items: textItems(p.text) });
        await markClaude(doc);
        await updateThread(p.project, id, { doc: slugOf(doc) });
      }
    });
    return { path: p.project, undo };
  },
  async merge(p) { return { path: p.project, undo: await undoable(p.project, () => mergeThreads(p.project, p.threads, p.title || null)) }; },
  async link(p) { return { path: p.target, undo: await undoable(p.target, async () => { for (const s of p.links) await connect(slugOf(p.target), s); }) }; },
  // p.picks: what you ticked in the dialog
  async works(p) { const r = await keepSources(p.picks || [], { project: p.project }); const first = r.made[0] || r.had[0]; return { path: p.project || (first && nodeBySlug(first)?.path) || '', kept: r }; },
  async query(p) { const q = await saveQuery({ ...p.query, title: p.title || p.query.title }); return { path: '', href: '#/m/scraper', query: q.id }; },
};
const noteBody = (p) => inFile(p.title && !p.text.startsWith(p.title) ? `${p.title}\n\n${p.text}` : p.text);
const RENEW = {
  card: (path, p) => editNode(path, (now) => renewedCardText(now, p)),
  calc: (path, p) => editNode(path, (now) => renewedCardText(now, p)),
  note: (path, p) => editNode(path, (now) => { const head = now.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/)?.[0] || ''; return `${setField(setField(p.title ? setField(head, 'title', yamlValue(p.title)) : head, 'source', 'claude'), 'ai', 'claude')}\n${noteBody(p)}\n`; }),
};
// the same query set up anew: name, how often, widget, depth and what you hid stay; so do the rows of a history. Rows read
// with the old setup would be wrong now, so they go and Loom fetches again.
const planOf = (q) => JSON.stringify([q.title, q.where, q.vars, q.fixed, q.name, q.rows]);
async function renewQuery(id, p) {
  if (collectRunning()?.id === id) { stopQuery(); for (let n = 0; n < 60 && collectRunning()?.id === id; n++) await new Promise((r) => { setTimeout(r, 250); }); }
  const old = await loadQuery(id);
  if (!old) throw new Error('query gone');
  const before = JSON.parse(JSON.stringify(old));
  const { where, vars, fixed, name, rows } = p.query;
  const now = await saveQuery({ ...before, title: p.title || before.title, where: { ...before.where, pages: where.pages, search: where.search }, vars, fixed, name: { ...before.name, text: name.text }, rows, result: rows === 'history' && before.rows === 'history' ? before.result : null });
  const undo = async () => { const cur = await loadQuery(id); if (!cur || planOf(cur) !== planOf(now)) return false; await saveQuery({ ...before, every: cur.every, widget: cur.widget }); return true; };
  return { path: '', href: '#/m/scraper', query: id, renewed: true, undo };
}
async function renew(p) {
  if (p.kind === 'query') return renewQuery(p.update.query, p);
  const { path } = p.update;
  const undo = await undoable(path, async () => { await RENEW[p.kind](path, p); await made(path); });
  return { path, undo };
}
export async function applyProposal(p) {
  const r = await (p.update ? renew(p) : DO[p.kind](p));
  return { href: r.path ? href(r.path) : '', undo: null, ...r, label: nameOfProposal(p) || (r.path && nodeByPath(r.path)?.title) || '' };
}

// ------------------------------------------------------------------ proposals from a Claude chat (loom.py propose)
// proposals/<id>.json: { at, from, project, proposals: [...] }; what you decided leaves the file, an empty file goes
export async function fileProposals() {
  const out = [];
  for (const f of await listTree(`${KNOWLEDGE}/${PROPOSALS_DIR}`).catch(() => [])) {
    if (f.type !== 'file' || !/^[a-z0-9-]+\.json$/.test(f.path)) continue;
    const path = `${PROPOSALS_DIR}/${f.path}`;
    try {
      const x = JSON.parse(await readText(`${KNOWLEDGE}/${path}`));
      const project = projectOf(x.project, '');
      (Array.isArray(x.proposals) ? x.proposals : []).slice(0, 60).forEach((raw) => { const p = clean(raw, project); if (p) out.push({ file: path, key: JSON.stringify(raw), at: line(x.at, 40), from: line(x.from, 80), p }); });
    } catch (e) { console.warn('proposals', path, e); }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
export async function settleFile(item) {
  const file = `${KNOWLEDGE}/${item.file}`;
  if (!(await exists(file))) return;
  let left = 1;
  const r = await editFile(file, (now) => {
    const x = JSON.parse(now);
    const i = x.proposals.findIndex((raw) => JSON.stringify(raw) === item.key);
    if (i < 0) return null;
    x.proposals.splice(i, 1);
    left = x.proposals.length;
    return `${JSON.stringify(x, null, 1)}\n`;
  });
  if (!left) { await removeFile(file); await noteChange(item.file, 'removed'); } else if (r.changed) await noteChange(item.file, 'edited');
}
