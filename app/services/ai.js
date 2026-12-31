// Claude in Loom (0.41): the parts without a screen. ENTE (02.12.): "Ki soll auch Projekte abarbeiten koennen … und
// mit mir zusammen (fragen stellt etc.)", first "Projekt aus Datei": you give Loom a file, Claude (Claude Code on your
// Mac, through the Mac helper) asks what is unclear and proposes steps, sub-steps, pages, cards, sources and links;
// you change and accept it and Loom writes the project. Claude writes nothing itself; what came from it is marked.
//
//   aiState()                       → { reachable, installed, version, busy, tasks }   asks the helper (GET /ai)
//   startFromFile(file, { note, web }) → job      the file goes to the helper with a short context (titles only)
//   loadJob(id) / answerJob(id, answers) / cancelJob(id) → job
//   pendingJob() / setPending(id)   the job you are in, so a reload or another page finds it again (this device)
//   cleanProposal(raw)              what Claude proposed, checked: lengths, only http(s) links, only existing nodes
//                                   and collections; every item gets `on: true` so you can leave it out
// 0.42 "Claude macht diesen Schritt":
//   startStep(p, index, { note, web, repo, subs, collections }) → job   the project, its notes and linked nodes go along
//   stepJob(path, text) / setStepJob(path, text, id)   the job of a step on this device (found again by the step's text)
//   cleanStepResult(raw, collections)   the result checked like a proposal
// `said` (both): what you answered Claude's questions and wanted changed before; it goes along when a request is sent again.
// `page` (startStep): a follow-up: the page Claude made from this step, as it is now.
// jobNow(id): the job, or null when the Mac does not know it any more; throws when the Mac does not answer.
//
// For Python readers: a thin client over the helper's HTTP API (helperFetch) plus one validation function.
import { helperFetch, helperReady, hasHelper } from './research.js';
import { loadPref, savePref } from './prefs.js';
import { allNodes, nodeByPath } from './search.js';
import { projects, projectNodes } from './projects.js';
import { readNodeText } from './nodes.js';
import { getLang } from '../i18n/i18n.js';

export const AI_ACCEPT = '.md,.txt,.tex,.pdf,.docx,.csv,.json,.png,.jpg,.jpeg';
export const AI_MAX_BYTES = 15 * 1024 * 1024;   // base64 makes a third more; the helper takes 24 MB a request
const PENDING = 'ai.job';

export async function aiState() {
  if (!hasHelper()) return { reachable: false, helper: false };
  if (!(await helperReady(undefined, { fresh: true }).catch(() => false))) return { reachable: false, helper: true };
  try {
    const r = await (await helperFetch('/ai')).json();
    return { reachable: true, helper: true, installed: !!r.installed, version: r.version || '', busy: !!r.busy, tasks: Array.isArray(r.tasks) ? r.tasks : [], can: Array.isArray(r.can) ? r.can : [] };
  } catch {
    return { reachable: true, helper: true, installed: false, old: true };   // a helper before 0.41 has no /ai
  }
}

const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// What Claude may know of Loom: titles and paths only (no contents), so it can link to what is already there.
export function aiContext(collections = []) {
  const nodes = allNodes().filter((d) => !d.conflict && d.type !== 'project')
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 300)
    .map((d) => ({ path: d.path, title: d.title, type: d.type }));
  return {
    projects: projects().map((p) => ({ title: p.title, state: p.state })),
    collections: collections.map((c) => ({ id: c.id, title: c.title })),
    nodes,
  };
}

// the helper takes 1500 characters of a note; the answers of before stand in context.json, which has room
const SAID = 'His earlier answers and wishes for this are in ./context.json under "said".';
const withSaid = (note, said) => (said.length ? `${String(note).slice(0, 1500 - SAID.length - 1)} ${SAID}`.trim() : String(note).slice(0, 1500));
const saidIn = (said) => (said.length ? { said: said.slice(-40) } : {});

export async function startFromFile(file, { note = '', web = true, model = '', collections = [], said = [] } = {}) {
  if (!file) throw new Error('no-file');
  if (file.size > AI_MAX_BYTES) throw new Error('file-size');
  const data = b64(await file.arrayBuffer());
  const res = await helperFetch('/ai/start', { method: 'POST', json: { task: 'project-from-file', name: file.name, data, note: withSaid(note, said), web: !!web, model, lang: getLang(), context: { ...aiContext(collections), ...saidIn(said) } } });
  const { job } = await res.json();
  setPending(job.id);
  return job;
}
export const loadJob = async (id) => (await (await helperFetch(`/ai/job/${encodeURIComponent(id)}`)).json()).job;
export async function jobNow(id) {
  try { return await loadJob(id); } catch (e) { if (e?.status === 404) return null; throw e; }
}
export const answerJob = async (id, answers) => (await (await helperFetch(`/ai/job/${encodeURIComponent(id)}/answer`, { method: 'POST', json: { answers } })).json()).job;
export const cancelJob = async (id) => (await (await helperFetch(`/ai/job/${encodeURIComponent(id)}/cancel`, { method: 'POST', json: {} })).json()).job;

export function pendingJob() {
  const p = loadPref(PENDING, null);
  return p && typeof p.id === 'string' && /^[0-9a-f-]{10,40}$/.test(p.id) && Date.now() - p.at < 7 * 864e5 ? p.id : '';
}
export const setPending = (id) => savePref(PENDING, id ? { id, at: Date.now() } : null);

// ------------------------------------------------------------------ checking what Claude proposed
const str = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);
const line = (v, n) => str(v, n).replace(/\s+/g, ' ');
const safeUrl = (u) => { const v = str(u, 600); return /^https?:\/\/[^\s<>"]+$/i.test(v) ? v : ''; };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00`));

export function cleanProposal(raw, collections = []) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const ids = new Set(collections.map((c) => c.id));
  const fallback = ids.has('terms') ? 'terms' : collections[0]?.id || '';
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const due = line(p.project?.due, 10);
  return {
    summary: str(p.summary, 600),
    project: { title: line(p.project?.title, 120), goal: line(p.project?.goal, 300), due: isDay(due) ? due : '' },
    steps: arr(p.steps, 40).map((x) => ({ on: true, text: line(x?.text ?? x, 200), why: line(x?.why, 200), subs: arr(x?.subs, 12).map((y) => ({ on: true, text: line(y, 200) })).filter((y) => y.text) })).filter((x) => x.text),
    pages: arr(p.pages, 12).map((x) => ({ on: true, title: line(x?.title, 120), body: str(x?.body, 20000) })).filter((x) => x.title),
    cards: arr(p.cards, 30).map((x) => ({ on: true, title: line(x?.title, 120), collection: ids.has(x?.collection) ? x.collection : fallback, text: str(x?.text, 4000), formula: str(x?.formula, 2000), code: str(x?.code, 8000) })).filter((x) => x.title && x.collection),
    sources: arr(p.sources, 20).map((x) => ({ on: true, title: line(x?.title, 200), url: safeUrl(x?.url), why: line(x?.why, 200) })).filter((x) => x.title && x.url),
    links: [...new Set(arr(p.links, 30).map((x) => str(x, 300)))].filter((x) => nodeByPath(x)).map((path) => ({ on: true, path })),
  };
}

// ------------------------------------------------------------------ 0.42 a step
const STEPS = 'ai.steps';
const stepKey = (path, text) => `${path}#${String(text).trim().toLowerCase()}`;
export function stepJob(path, text) {
  const m = loadPref(STEPS, {}) || {};
  const x = m[stepKey(path, text)];
  return x && /^[0-9a-f-]{10,40}$/.test(x.id) && Date.now() - x.at < 14 * 864e5 ? x.id : '';
}
export function setStepJob(path, text, id) {
  const m = { ...(loadPref(STEPS, {}) || {}) };
  if (id) m[stepKey(path, text)] = { id, at: Date.now() }; else delete m[stepKey(path, text)];
  savePref(STEPS, m);
}

export async function startStep(p, index, { note = '', web = true, repo = '', model = '', subs = true, collections = [], said = [], page = '' } = {}) {
  const s = p.steps[index];
  if (!s) throw new Error('no-step');
  const project = await readNodeText(p.path);
  const linked = [];
  if (page) linked.push({ slug: 'result-of-this-step', text: (await readNodeText(page)).slice(0, 60000) });
  for (const d of projectNodes(p.links).slice(0, 20)) {
    if (d.path === page) continue;
    try { linked.push({ slug: d.slug, text: (await readNodeText(d.path)).slice(0, 20000) }); } catch { /* a node that cannot be read is left out */ }
  }
  const res = await helperFetch('/ai/start', { method: 'POST', json: {
    task: 'step-work', path: p.path, step: { index, text: s.text, subs: (s.subs || []).map((x) => x.text) }, project, notes: p.notes || '', linked,
    note: withSaid(note, said), web: !!web, model, repo: repo || '', subs: !!subs, lang: getLang(), context: { collections: collections.map((c) => ({ id: c.id, title: c.title })), ...saidIn(said) },
  } });
  const { job } = await res.json();
  setStepJob(p.path, s.text, job.id);
  return job;
}

export function cleanStepResult(raw, collections = []) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const base = cleanProposal({ cards: r.cards, sources: r.sources }, collections);
  return {
    summary: str(r.summary, 800),
    result: { on: true, title: line(r.result?.title, 120), body: str(r.result?.body, 60000) },
    subs: (Array.isArray(r.subs) ? r.subs.slice(0, 12) : []).map((x) => ({ on: true, text: line(x, 200) })).filter((x) => x.text),
    cards: base.cards,
    sources: base.sources,
    done: r.done !== false,
    next: line(r.next, 200),
  };
}
