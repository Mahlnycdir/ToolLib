// Claude as a voice of Loom (0.54.0): plays the role `voice` (loom-roles.js) through Claude Code on your Mac (the Mac
// helper, task "talk"). No key anywhere: Claude Code is logged in on the Mac.
//
//   modelFor({ question, want })   which size a job gets by itself: haiku (small), sonnet (normal), opus (complex)
//   gather({ question, found, place, project })   the cards that would go along (you can take each one out)
//   ask('voice', { question, cards, context, before, model, web, want, onJob })   → { text, sources, … } or { error }
//   resumeTalk(id)                 the answer of a job begun before a reload
//
// What leaves your devices: exactly what askSheet (shell/claude-ui.js) lists: the question, the last lines of the
// talk, the texts of the cards, and the names in contextOf(). What comes back is checked here and never written.
// For Python readers: an async client that polls a job queue, with one validation function for the answer.
import { today } from './day.js';
import { registerProvider } from './loom-roles.js';
import { aiState, cancelJob, loadJob } from './ai.js';
import { helperFetch } from './research.js';
import { loadPref } from './prefs.js';
import { allNodes, nodeByPath, nodeBySlug } from './search.js';
import { loadProject, projectNodes, sectionsOf, threadsOf } from './projects.js';
import { readNodeText } from './nodes.js';
import { relationsOf } from './relations.js';
import { cleanProposals, cleanSources, noRemotePictures } from './proposals.js';
import { knownTopics } from './reader-cards.js';
import { getLang, t } from '../i18n/i18n.js';

export const MODELS = ['haiku', 'sonnet', 'opus'];
export const MODEL_NAME = { haiku: 'Claude Haiku', sonnet: 'Claude Sonnet', opus: 'Claude Opus' };
export const chosenSize = () => { const v = loadPref('loom.claude.model', 'auto'); return MODELS.includes(v) ? v : 'auto'; };
const HARD = /\b(beweis\w*|herleit\w*|leite\b.*\bher|zeige,? dass|prüf\w*|nachrechn\w*|warum gilt|widerspr\w*|proof|prove|derive|derivation|show that|check|verify|contradict\w*)\b/i;
export function modelFor({ question = '', want = [] } = {}) {
  if (chosenSize() !== 'auto') return chosenSize();
  if (want.some((k) => ['calc', 'thread', 'merge', 'section'].includes(k)) || HARD.test(question)) return 'opus';
  if (!want.length && question.length < 90 && !/\n/.test(question)) return 'haiku';
  return 'sonnet';
}

// ------------------------------------------------------------------ what goes along
const MAX_CARDS = 8;
export function gather({ found = [], place = {}, project = '' } = {}) {
  // the card you are on comes with what it follows from and the conventions it is written in: signs depend on them
  const here = nodeByPath(place.path);
  const list = [here, ...found.map((x) => nodeByPath(x.path || x.d?.path)), ...[...(here?.derived || []), ...(here?.conventions || [])].map((s) => nodeBySlug(s))].filter((d) => d && !d.conflict && d.type !== 'project');
  // in a project without a page of its own: its red thread, else its newest cards, so an order about the project has something to work on
  const p = nodeByPath(project);
  if (p && place.kind === 'project') list.push(...projectNodes(p.links).filter((d) => !['library', 'research', 'clip'].includes(d.type)).slice(0, MAX_CARDS));
  return [...new Map(list.map((d) => [d.path, d])).values()].slice(0, MAX_CARDS);
}
// Names only (no texts): where you are, so that a proposal can name a section, a thread, a topic that exists
export async function contextOf({ place = {}, project = '', cards = [] } = {}) {
  const p = project ? await loadProject(project).catch(() => null) : null;
  const name = (d) => ({ slug: d.slug, title: d.title, type: d.type });
  return {
    page: place.title || '', today: today(),
    project: p ? {
      slug: p.slug, title: p.title, goal: p.goal, steps: p.steps.map((s) => ({ text: s.text, status: s.status, subs: s.subs.map((x) => x.text) })),
      sections: sectionsOf(p).map((s) => ({ id: s.id, title: s.title || (['collect', 'keep', 'apply'].includes(s.id) ? t(`station.${s.id}`) : s.id), parent: s.parent || '' })),
      threads: threadsOf(p).map((x) => ({ id: x.id, name: x.name, cards: x.cards.filter((s) => nodeBySlug(s)?.type !== 'note'), document: x.doc || '' })),
      cards: projectNodes(p.links).filter((d) => d.type !== 'note').slice(0, 200).map(name),
    } : null,
    linked: [...new Map(cards.flatMap((d) => { const r = relationsOf(d.slug); return [...r.out, ...r.in].map((x) => x.d); }).filter((d) => d && d.type !== 'note' && !cards.includes(d)).map((d) => [d.slug, name(d)])).values()].slice(0, 60),
    topics: knownTopics().slice(0, 80), conventions: allNodes().filter((d) => d.type === 'convention' && !d.conflict).slice(0, 40).map(name),
  };
}

// ------------------------------------------------------------------ asking
export async function claudeReady() {
  const st = await aiState();
  if (!st.helper) return 'no-helper';
  if (!st.reachable) return 'away';
  if (st.old || !(st.tasks || []).includes('talk')) return 'old';
  return st.installed ? '' : 'no-claude';
}
const str = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n);
export function cleanTalk(raw, { project = '', on = [] } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    text: noRemotePictures(str(r.text, 16000)), unsure: noRemotePictures(str(r.unsure, 800)),
    used: [...new Set((Array.isArray(r.used) ? r.used : []).map((s) => String(s).replace(/^\[\[|\]\]$/g, '')))].map((s) => nodeBySlug(s)).filter(Boolean).slice(0, 8).map((d) => d.path),
    sources: cleanSources(r.sources), proposals: cleanProposals(r.proposals, { project, on }),
  };
}
const nameOfRun = (job) => { const m = String(job.ran || '').match(/(haiku|sonnet|opus)-(\d+)(?:-(\d{1,2}))?(?!\d)/); return m ? `${MODEL_NAME[m[1]]} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : MODEL_NAME[job.model] || 'Claude'; };
const stop = new Set();
export async function cancelTalk(id) { stop.add(id); await cancelJob(id).catch(() => {}); }
const running = new Map();
// on: what this follow-up is about (claude-asks.js); a proposal may change those
export function resumeTalk(id, { project = '', on = [] } = {}) {
  if (!running.has(id)) running.set(id, wait(id, project, on).finally(() => running.delete(id)));
  return running.get(id);
}
async function wait(id, project, on) {
  let away = 0;
  for (let n = 0; ; n++) {
    if (stop.has(id)) return { error: 'cancelled' };
    let job = null;
    try { job = await loadJob(id); away = 0; } catch (e) {
      if (/no-job|404/.test(`${e?.message} ${e?.detail} ${e?.status}`)) return { error: 'gone' };
      if (++away > 40) return { error: 'helper' };
    }
    if (job?.state === 'ready') { const a = cleanTalk(job.proposal, { project, on }); return a.text || a.proposals.length ? { ...a, model: nameOfRun(job) } : { error: 'no-answer' }; }
    if (job?.state === 'error') return { error: job.error || 'other' };
    if (job?.state === 'cancelled') return { error: 'cancelled' };
    await new Promise((r) => { setTimeout(r, n < 20 ? 1200 : 3000); });
  }
}
async function voice({ question, cards = [], context = {}, before = '', model = '', web = false, want = [], images = [], project = '', extra = [], on = [], onJob = null }) {
  const why = await claudeReady();
  if (why) return { error: why };
  if (images.length && !(await aiState()).can?.includes('images')) return { error: 'old' };   // a helper before 0.55.1 would drop them silently
  const texts = [];
  for (const path of cards.slice(0, 20)) { try { texts.push({ slug: nodeByPath(path)?.slug || path, text: (await readNodeText(path)).slice(0, 30000) }); } catch { /* gone meanwhile */ } }
  texts.push(...extra);   // a follow-up: how the query is now
  let job;
  try {
    job = (await (await helperFetch('/ai/start', { method: 'POST', json: { task: 'talk', question, before, cards: texts, context, model: MODELS.includes(model) ? model : modelFor({ question, want }), web: !!web, want, images, lang: getLang() } })).json()).job;
  } catch (e) { console.warn('claude', e); return { error: e?.status === 413 ? 'too-big' : 'helper' }; }
  onJob?.(job.id);
  return resumeTalk(job.id, { project, on });
}

// It takes some seconds, so the conversation shows your own places first and the answer when it comes (`later`)
registerProvider({ id: 'claude', later: true, roles: { voice } });
