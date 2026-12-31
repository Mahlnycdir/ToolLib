// Claude in Loom (0.41), the parts you see: "Projekt aus Datei".
//   openFromFile({ go })    the whole way: is Claude there? → a file and a word on it → Claude reads (you can wait or
//                           leave; the job waits on the Mac) → its questions → its proposal, which you change, cut and
//                           accept → Loom writes the project (marked: ai: claude, from_file) and opens it
//   applyProposal(prop, { file }) → the path of the new project
// What you filled in and answered is kept until it is done (claude-asks.js): when it does not go through, "Erneut
// versuchen" sends it again, now or another day. After a step is accepted, its sparkle stays: a follow-up works on, and
// what Claude brings goes into the same page.
//   openStepWork({ path, index, go, redraw })   0.42 "Claude macht diesen Schritt": a wish, web, sub-steps, the
//                           project folder on the Mac → Claude works (asks when unclear) → its result: a page, changed
//                           files (you check with git diff, Claude never commits), sub-steps, cards, sources → you
//                           accept (the step turns green), answer, or drop
// Everything Claude wrote is shown through textContent and inputs, never as HTML. The rules are in services/ai.js.
import { h, toast, modal, confirmDialog, pickFiles, formatBytes } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { modelPicker, noteSetup } from './claude-ui.js';
import { helperWhy } from './helper-why.js';
import { FILE_ASK, dropPart, forgetAsk, keepAsk, keepPart, keptAsk, partOf, stepAsk } from '../services/claude-asks.js';
import { aiState, startFromFile, loadJob, jobNow, answerJob, cancelJob, pendingJob, setPending, cleanProposal, AI_ACCEPT, AI_MAX_BYTES, startStep, stepJob, setStepJob, cleanStepResult } from '../services/ai.js';
import { createProject, addSubStep, setDue, addLink, addToProject, setProjectField, setFocus, loadProject, setStepStatus } from '../services/projects.js';
import { loadArchive, collectionById, createEntry, nameOf } from '../services/archive.js';
import { editNode, readNodeText, setField } from '../services/nodes.js';
import { nodeByPath, refreshNode } from '../services/search.js';
import { noteChange } from '../services/sync.js';
import { slugOf } from '../services/library-store.js';
import { newPageIn } from './library-home.js';
import { nodeHref } from './node-view.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const POLL_MS = 2500;
const ERRORS = ['claude-not-installed', 'not-logged-in', 'timeout', 'no-answer', 'claude-error', 'helper-restarted', 'repo-missing', 'repo-outside', 'repo-not-git'];
let busy = false;

// Something went wrong: what, and "Erneut versuchen" as often as you like. "Später" keeps it (claude-asks.js).
async function failed(title, error) {
  const key = ERRORS.includes(error) || error === 'helper' ? `ai.err.${error}` : 'ai.err.other';
  return (await modal({ title, body: h('div', { class: 'ai-failed' }, h('p', { text: t(key) }), h('p', { class: 'muted small', text: t('ai.retry.kept') }), error === 'claude-error' || error === 'no-answer' ? h('p', { class: 'muted small', text: t('ai.err.detail') }) : null),
    actions: [{ label: t('ai.wait.later'), value: null }, { label: t('claude.retry'), value: 'again', kind: 'primary' }] })) === 'again';
}
const whyOf = (e) => { const m = `${e?.message || ''} ${e?.detail || ''}`.match(/repo-(?:missing|outside|not-git)/); return m ? m[0] : ['helper', 'no-helper', 'network', 'timeout'].includes(e?.code) && !(e.status >= 400) ? 'helper' : 'other'; };
// does fn until it works or you say "Später" (→ undefined)
async function until(title, fn, onFail = () => {}) {
  for (;;) {
    try { return await fn(); } catch (e) {
      console.warn('ai', e);
      const why = whyOf(e);
      onFail(why);
      if (!(await failed(title, why))) return undefined;
    }
  }
}
async function ready() {
  for (;;) {
    const st = await aiState();
    if (st.reachable && st.installed) return true;
    if (!(await notReady(st))) return false;
  }
}
// Your answers go to Claude; they are kept first, so they go along when they do not arrive now, and in a new try
async function tell(title, key, job, answers) {
  const qs = Object.fromEntries((job.questions || []).map((q) => [String(q.id || ''), q.text]));
  keepAsk(key, { said: [...(keptAsk(key)?.said || []), ...answers.map((a) => ({ asked: qs[a.id] || 'Feedback on your result', said: a.text }))].slice(-40), unsent: answers });
  return send(title, key, job);
}
async function send(title, key, job) {
  const next = await until(title, async () => {
    const now = await jobNow(job.id);
    if (!now) return { ...job, state: 'error', error: 'helper-restarted' };
    if (!['asking', 'ready'].includes(now.state)) return now;   // it had arrived
    return answerJob(job.id, keptAsk(key)?.unsent || []);
  });
  if (next) keepAsk(key, { unsent: null, state: 'sent' });
  return next;
}

const FILE_PART = 'project-file';
export async function openFromFile({ go } = {}) {
  if (busy) return null;
  busy = true;
  const title = t('ai.file.title');
  const drop = () => { setPending(null); forgetAsk(FILE_ASK); dropPart(FILE_PART).catch(() => {}); };
  try {
    if (!(await ready())) return null;
    const arc = await loadArchive().catch(() => ({ collections: [] }));
    const cols = (arc.collections || []).filter((c) => c.state !== 'proposed');
    // sends what is kept: the file and what you said to it
    const start = () => until(title, async () => {
      const a = keptAsk(FILE_ASK);
      const bytes = await partOf(FILE_PART);
      if (!a || !bytes) throw new Error('nothing kept');
      const job = await startFromFile(new File([bytes], a.file), { note: a.note, web: a.web, model: a.model, collections: cols, said: a.said || [] });
      keepAsk(FILE_ASK, { state: 'sent', unsent: null });
      return job;
    }, () => keepAsk(FILE_ASK, { state: 'failed' }));
    let job = null;
    let again = false;
    const pend = pendingJob();
    if (pend) {
      job = await until(title, () => jobNow(pend));
      if (job === undefined) return null;
      if (job && ['queued', 'running', 'asking', 'ready'].includes(job.state)) {
        const v = await modal({ title, body: h('p', { text: t('ai.file.resume', { file: job.file }) }), actions: [{ label: t('ai.file.new'), value: 'new' }, { label: t('ai.file.goOn'), value: 'on', kind: 'primary' }] });
        if (v === null) return null;
        if (v === 'new') { await cancelJob(job.id).catch(() => {}); job = null; drop(); }
      } else { job = null; setPending(null); if (keptAsk(FILE_ASK)) keepAsk(FILE_ASK, { state: 'failed' }); }
    }
    const kept = keptAsk(FILE_ASK);
    if (!job && kept && await partOf(FILE_PART)) {
      const v = await modal({ title, body: h('div', { class: 'ai-failed' }, h('p', { text: t('ai.retry.file', { file: kept.file }) }), kept.note ? h('p', { class: 'muted small', text: kept.note }) : null), actions: [{ label: t('ai.file.new'), value: 'new' }, { label: t('claude.retry'), value: 'again', kind: 'primary' }] });
      if (v === null) return null;
      again = v === 'again';
    }
    if (!job) {
      if (!again) {
        const x = await askFile();
        if (!x) return null;
        const { file, ...rest } = x;
        await keepPart(FILE_PART, new Uint8Array(await file.arrayBuffer()));
        forgetAsk(FILE_ASK);
        keepAsk(FILE_ASK, { ...rest, file: file.name, state: 'sent', said: [] });
      }
      job = await start();
    }
    // the conversation: wait, questions, proposal — until you accept, drop or leave
    for (;;) {
      if (!job) return null;
      if (job.state === 'queued' || job.state === 'running') { job = await waitFor(job, { onStop: drop }); continue; }
      if (['asking', 'ready'].includes(job.state) && keptAsk(FILE_ASK)?.unsent) { job = await send(title, FILE_ASK, job); continue; }
      if (job.state === 'asking') { const a = await askQuestions(job); if (!a) return null; job = await tell(title, FILE_ASK, job, a); continue; }
      if (job.state === 'ready') {
        const r = await review(job, cols, drop);
        if (!r) return null;
        if (r.feedback) { job = await tell(title, FILE_ASK, job, feedbackOf(r.feedback)); continue; }
        const path = await applyProposal(r.proposal, { file: job.file, cols });
        const a = keptAsk(FILE_ASK);
        drop();
        noteSetup({ path, file: job.file, note: a?.note, summary: r.proposal.summary, model: job.model || a?.model, web: a?.web !== false });
        toast(t('ai.file.done', { title: r.proposal.project.title }), 'ok', 7000, { label: t('claude.follow'), run: async () => { const { openTalk } = await import('./loom-talk.js'); openTalk({ go }); } });
        go?.(nodeHref(path));
        return path;
      }
      setPending(null);
      if (job.state === 'cancelled') { drop(); return null; }
      if (keptAsk(FILE_ASK)) keepAsk(FILE_ASK, { state: 'failed' });
      if (!(await failed(title, job.error)) || !keptAsk(FILE_ASK)) return null;
      job = await start();
    }
  } catch (e) {
    console.warn('ai', e);
    toast(t(whyOf(e) === 'helper' ? 'ai.err.helper' : 'ai.err.other'), 'error', 6000);
    return null;
  } finally { busy = false; }
}
// the helper takes 800 characters an answer
const feedbackOf = (text) => (text.match(/[\s\S]{1,780}/g) || []).map((x) => ({ id: 'feedback', text: x }));

async function notReady(st) {
  const key = !st.helper ? 'ai.setup.noHelper' : !st.reachable ? 'ai.setup.away' : st.old ? 'ai.setup.oldHelper' : 'ai.setup.noClaude';
  return (await modal({ title: t('ai.title.claude'), body: h('div', { class: 'ai-setup' }, h('p', { text: key === 'ai.setup.away' ? helperWhy() : t(key) }), h('p', { class: 'muted small', text: t('ai.setup.how') })), actions: [{ label: t('action.close'), value: null }, { label: t('claude.retry'), value: 'again', kind: 'primary' }] })) === 'again';
}

async function askFile() {
  let file = null;
  const name = h('span', { class: 'muted small ai-fname', text: t('ai.file.none') });
  const pick = h('button', { type: 'button', class: 'btn', id: 'ai-pick' }, iconEl('upload'), h('span', { text: t('ai.file.pick') }));
  const take = (f) => {
    if (!f) return;
    if (f.size > AI_MAX_BYTES) { toast(t('ai.file.tooBig', { max: formatBytes(AI_MAX_BYTES) }), 'error', 5000); return; }
    file = f; name.textContent = `${f.name} · ${formatBytes(f.size)}`;
  };
  pick.addEventListener('click', async () => { const fs = await pickFiles({ accept: AI_ACCEPT, multiple: false }); take(fs[0]); });
  const note = h('textarea', { class: 'field', rows: '3', id: 'ai-note', placeholder: t('ai.file.notePh') });
  const web = h('input', { type: 'checkbox', id: 'ai-web', checked: true });
  const model = modelPicker('opus', 'opus');
  const body = h('div', { class: 'ai-ask' },
    h('p', { class: 'muted', text: t('ai.file.lead') }),
    h('div', { class: 'ai-pickrow' }, pick, name),
    h('label', { class: 'set-field', for: 'ai-note' }, h('span', { class: 'field-label', text: t('ai.file.note') }), note),
    h('label', { class: 'set-check', for: 'ai-web' }, web, h('span', {}, h('b', { text: t('ai.file.web') }), h('span', { class: 'field-hint', text: t('ai.file.web.hint') }))),
    model.el,
    h('p', { class: 'muted small ai-privacy', text: t('ai.file.privacy') }));
  const v = await modal({ title: t('ai.file.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('ai.file.go'), kind: 'primary', value: () => (file ? 'go' : (toast(t('ai.file.need'), 'info'), undefined)) }] });
  if (v !== 'go') return null;
  return { file, note: note.value, web: web.checked, model: model.value };
}

// Claude reads: a clock and the way out. Leaving keeps the job; "Projekt aus Datei" later picks it up again.
async function waitFor(job0, { onStop }) {
  let job = job0;
  const status = h('p', { class: 'ai-wait-text', 'aria-live': 'polite' });
  const since = Date.now();
  const draw = () => { status.textContent = t(job.round ? 'ai.wait.again' : job.task === 'step-work' ? 'ai.wait.step' : 'ai.wait.reading', { file: job.file, s: Math.round((Date.now() - since) / 1000) }); };
  draw();
  let timer = 0;
  let closeIt = null;
  const tick = async () => {
    try {
      job = await loadJob(job.id);
      if (!['queued', 'running'].includes(job.state)) { closeIt?.('next'); return; }
    } catch { /* the helper did not answer this time: ask again */ }
    draw();
    timer = setTimeout(tick, POLL_MS);
  };
  const v = await modal({ title: t('ai.file.title'), body: h('div', { class: 'ai-wait' }, h('div', { class: 'ai-spin', 'aria-hidden': 'true' }), status, h('p', { class: 'muted small', text: t('ai.wait.leave') })),
    actions: [{ label: t('ai.wait.stop'), value: 'stop', kind: 'danger' }, { label: t('ai.wait.later'), value: null }],
    onOpen: (_, close) => { closeIt = close; timer = setTimeout(tick, POLL_MS); } });
  clearTimeout(timer);
  if (v === 'next') return job;
  if (v === 'stop' && await confirmDialog(t('ai.wait.stop'), t('ai.wait.stop.confirm'), { okLabel: t('ai.wait.stop'), danger: true })) { await cancelJob(job.id).catch(() => {}); onStop(); }
  return null;
}

async function askQuestions(job) {
  const fields = (job.questions || []).map((q, i) => {
    const id = `ai-q${i}`;
    const input = h('input', { type: 'text', class: 'field', id });
    const opts = Array.isArray(q.options) ? q.options.slice(0, 5).map((o) => {
      const b = h('button', { type: 'button', class: 'chip', text: String(o).slice(0, 120) });
      b.addEventListener('click', () => { input.value = String(o); opts.forEach((x) => x.classList.toggle('on', x === b)); });
      return b;
    }) : [];
    input.addEventListener('input', () => opts.forEach((x) => x.classList.remove('on')));
    return { q, input, el: h('div', { class: 'ai-q' }, h('label', { class: 'ai-q-text', for: id, text: String(q.text || '').slice(0, 400) }), opts.length ? h('div', { class: 'ai-q-opts' }, ...opts) : null, input) };
  });
  const v = await modal({ title: t('ai.q.title'), wide: true, body: h('div', { class: 'ai-qs' }, h('p', { class: 'muted small', text: t('ai.q.lead') }), ...fields.map((f) => f.el)),
    actions: [{ label: t('ai.wait.later'), value: null }, { label: t('ai.q.send'), kind: 'primary', value: () => (fields.some((f) => f.input.value.trim()) ? 'send' : (toast(t('ai.q.need'), 'info'), undefined)) }] });
  if (v !== 'send') return null;
  return fields.filter((f) => f.input.value.trim()).map((f) => ({ id: String(f.q.id || ''), text: f.input.value.trim() }));
}

// ------------------------------------------------------------------ the proposal: change, cut, accept
async function review(job, cols, forget) {
  const p = cleanProposal(job.proposal, cols);
  const lang = getLang();
  const box = (item) => { const c = h('input', { type: 'checkbox', checked: item.on ? true : null, class: 'ai-on' }); c.addEventListener('change', () => { item.on = c.checked; c.closest('.ai-item')?.classList.toggle('off', !c.checked); }); return c; };
  const edit = (item, key, cls = 'field') => { const i = h('input', { type: 'text', class: `${cls} ai-edit`, value: item[key] }); i.addEventListener('input', () => { item[key] = i.value; }); return i; };
  const sec = (title, n, ...kids) => (n ? h('section', { class: 'ai-sec' }, h('h3', { class: 'ai-h', text: `${title} · ${n}` }), ...kids) : null);
  const title = h('input', { type: 'text', class: 'field ai-title', id: 'ai-ptitle', value: p.project.title || job.file.replace(/\.[^.]+$/, '') });
  const goal = h('input', { type: 'text', class: 'field', id: 'ai-pgoal', value: p.project.goal });
  const due = h('input', { type: 'date', class: 'field', id: 'ai-pdue', value: p.project.due });
  const steps = p.steps.map((s) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(s), edit(s, 'text')), s.why ? h('p', { class: 'muted small ai-why', text: s.why }) : null,
    s.subs.length ? h('ul', { class: 'ai-subs' }, ...s.subs.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), edit(x, 'text'))))) : null));
  const pages = p.pages.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), edit(x, 'title')), h('details', {}, h('summary', { class: 'small muted', text: t('ai.r.preview') }), h('pre', { class: 'ai-pre', text: x.body.slice(0, 3000) }))));
  const cards = p.cards.map((x) => {
    const sel = h('select', { class: 'field ai-col', 'aria-label': t('ai.r.collection') }, ...cols.map((c) => h('option', { value: c.id, text: nameOf(c, lang), selected: c.id === x.collection ? true : null })));
    sel.addEventListener('change', () => { x.collection = sel.value; });
    return h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), edit(x, 'title'), sel), h('p', { class: 'muted small ai-why', text: [x.text, x.formula].filter(Boolean).join(' · ').slice(0, 220) }));
  });
  const sources = p.sources.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', text: x.title })), x.why ? h('p', { class: 'muted small ai-why', text: x.why }) : null));
  const links = p.links.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), h('span', { text: nodeByPath(x.path)?.title || x.path }))));
  const feedback = h('textarea', { class: 'field', rows: '2', id: 'ai-feedback', placeholder: t('ai.r.feedbackPh') });
  const body = h('div', { class: 'ai-review' },
    h('p', { class: 'ai-badge' }, iconEl('sparkle'), h('span', { text: t('ai.r.badge') })),
    p.summary ? h('p', { class: 'muted ai-summary', text: p.summary }) : null,
    h('div', { class: 'ai-head' },
      h('label', { class: 'set-field', for: 'ai-ptitle' }, h('span', { class: 'field-label', text: t('ai.r.title') }), title),
      h('label', { class: 'set-field', for: 'ai-pgoal' }, h('span', { class: 'field-label', text: t('ai.r.goal') }), goal),
      h('label', { class: 'set-field', for: 'ai-pdue' }, h('span', { class: 'field-label', text: t('ai.r.due') }), due)),
    sec(t('ai.r.steps'), steps.length, h('ol', { class: 'ai-list' }, ...steps)),
    sec(t('ai.r.pages'), pages.length, h('ul', { class: 'ai-list' }, ...pages)),
    sec(t('ai.r.cards'), cards.length, h('ul', { class: 'ai-list' }, ...cards)),
    sec(t('ai.r.sources'), sources.length, h('ul', { class: 'ai-list' }, ...sources)),
    sec(t('ai.r.links'), links.length, h('ul', { class: 'ai-list' }, ...links)),
    h('label', { class: 'set-field', for: 'ai-feedback' }, h('span', { class: 'field-label', text: t('ai.r.feedback') }), feedback));
  const v = await modal({ title: t('ai.r.title.h', { file: job.file }), wide: true, body, actions: [
    { label: t('ai.r.drop'), value: 'drop', kind: 'danger' },
    { label: t('ai.r.again'), value: () => (feedback.value.trim() ? 'again' : (toast(t('ai.r.needFeedback'), 'info'), undefined)) },
    { label: t('ai.r.make'), kind: 'primary', value: () => (title.value.trim() ? 'make' : (toast(t('ai.r.needTitle'), 'info'), undefined)) }] });
  if (v === 'drop') { if (await confirmDialog(t('ai.r.drop'), t('ai.r.drop.confirm'), { okLabel: t('ai.r.drop'), danger: true })) { await cancelJob(job.id).catch(() => {}); forget(); } return null; }
  if (v === 'again') return { feedback: feedback.value.trim() };
  if (v !== 'make') return null;
  p.project = { title: title.value.trim(), goal: goal.value.trim(), due: due.value };
  return { proposal: p };
}

// ------------------------------------------------------------------ writing it: the project, then everything that hangs on it
export async function applyProposal(p, { file = '', cols = [] } = {}) {
  const steps = p.steps.filter((s) => s.on && s.text.trim());
  const path = await createProject({ title: p.project.title, goal: p.project.goal, steps: steps.map((s) => ({ text: s.text.trim() })) });
  await setProjectField(path, 'ai', 'claude');
  if (file) await setProjectField(path, 'from_file', file);
  for (let i = 0; i < steps.length; i++) for (const x of steps[i].subs.filter((y) => y.on && y.text.trim())) await addSubStep(path, i, x.text.trim());
  if (p.project.due) await setDue(path, p.project.due);
  for (const s of p.sources.filter((x) => x.on)) await addLink(path, s.title, s.url);
  const slugs = p.links.filter((x) => x.on).map((x) => slugOf(x.path));
  // cards: entries of their collection, marked as written by Claude and not yet checked
  if (p.cards.some((x) => x.on)) {
    const arc = await loadArchive({ fresh: true });
    for (const c of p.cards.filter((x) => x.on && x.title.trim())) {
      const col = collectionById(arc, c.collection);
      if (!col) continue;
      try {
        const at = await createEntry(arc, col, c.title.trim(), { text: c.text, formula: c.formula, code: c.code });
        await markClaude(at);
        slugs.push(slugOf(at));
      } catch (e) { console.warn('card', e); }
    }
  }
  if (slugs.length) await addToProject(path, slugs);
  // pages: in the project's own pages, the text below the title, marked too
  for (const pg of p.pages.filter((x) => x.on && x.title.trim())) {
    try {
      const at = await newPageIn(path, pg.title.trim());
      await editNode(at, (text) => `${setField(setField(text.replace(/^source: you$/m, 'source: claude'), 'ai', 'claude'), 'verified', 'false', ['ai'])
        .replace(/\n*$/, '\n\n')}${pg.body.replace(/^#\s+.*\n+/, '').trim()}\n`);
      await refreshNode(at); await noteChange(at, 'edited');
    } catch (e) { console.warn('page', e); }
  }
  setFocus(path);
  void cols;
  return path;
}
async function markClaude(path) {
  await editNode(path, (text) => setField(setField(text.replace(/^source: you$/m, 'source: claude'), 'verified', 'false'), 'ai', 'claude', ['verified']));
  await refreshNode(path); await noteChange(path, 'edited');
}

// ------------------------------------------------------------------ 0.42 Claude macht diesen Schritt
const stepIndex = (p, text) => p.steps.findIndex((x) => x.text.trim().toLowerCase() === String(text).trim().toLowerCase());

export async function openStepWork({ path, index, go, redraw } = {}) {
  if (busy) return null;
  busy = true;
  const title = t('ai.step.title');
  try {
    let p = await loadProject(path).catch(() => null);
    const s0 = p?.steps[index];
    if (!s0) return null;
    if (!(await ready())) return null;
    const arc = await loadArchive().catch(() => ({ collections: [] }));
    const cols = (arc.collections || []).filter((c) => c.state !== 'proposed');
    const stepText = s0.text;
    const key = stepAsk(path, stepText);
    // dropped or stopped: a follow-up only goes back to the page it was about, a first request goes
    const forget = () => { setStepJob(path, stepText, ''); const a = keptAsk(key); if (a?.page) keepAsk(key, { state: 'done', unsent: null }); else forgetAsk(key); };
    const start = () => until(title, async () => {
      const a = keptAsk(key);
      p = (await loadProject(path).catch(() => null)) || p;
      const i = stepIndex(p, stepText);
      const page = a.page && nodeByPath(a.page) ? a.page : '';
      const job = await startStep(p, i < 0 ? index : i, { note: page ? followText(a.note) : a.note, web: a.web, model: a.model, subs: a.subs, repo: a.repo, collections: cols, said: a.said || [], page });
      keepAsk(key, { state: 'sent', unsent: null });
      return job;
    }, () => { keepAsk(key, { state: 'failed' }); redraw?.(); });
    let job = null;
    const pend = stepJob(path, stepText);
    if (pend) {
      job = await until(title, () => jobNow(pend));
      if (job === undefined) return null;
      if (!job || !['queued', 'running', 'asking', 'ready'].includes(job.state)) { job = null; setStepJob(path, stepText, ''); if (keptAsk(key)) keepAsk(key, { state: 'failed' }); }
    }
    if (!job) {
      const kept = keptAsk(key);
      let v = kept && (kept.state === 'done' ? 'follow' : 'again');
      if (v === 'again') {
        v = await modal({ title, body: h('div', { class: 'ai-failed' }, h('p', { class: 'ai-step-name' }, iconEl('sparkle'), h('b', { text: stepText })), h('p', { text: t('ai.retry.step') }), kept.note ? h('p', { class: 'muted small', text: kept.note }) : null), actions: [{ label: t('ai.retry.change'), value: 'new' }, { label: t('claude.retry'), value: 'again', kind: 'primary' }] });
        if (!v) return null;
      }
      if (v === 'follow' || (v === 'new' && kept.page)) {
        const a = await askFollow(stepText, kept, v === 'new' ? kept.note : '');
        if (!a) return null;
        keepAsk(key, { note: a.note, model: a.model, state: 'sent', said: v === 'follow' ? [...(kept.said || []), { asked: 'What he wanted', said: kept.note || stepText }, ...(kept.summary ? [{ asked: 'What you did', said: kept.summary }] : [])].slice(-40) : kept.said });
      } else if (v !== 'again') {
        const a = await askStep(p, index, kept);
        if (!a) return null;
        forgetAsk(key);
        keepAsk(key, { ...a, state: 'sent', said: v === 'new' ? kept.said || [] : [] });
      }
      job = await start();
    }
    for (;;) {
      if (!job) { redraw?.(); return null; }
      if (job.state === 'queued' || job.state === 'running') { job = await waitFor(job, { onStop: forget }); continue; }
      if (['asking', 'ready'].includes(job.state) && keptAsk(key)?.unsent) { job = await send(title, key, job); continue; }
      if (job.state === 'asking') { const a = await askQuestions(job); job = a && await tell(title, key, job, a); continue; }
      if (job.state === 'ready') {
        const old = keptAsk(key)?.page;
        const page = old && nodeByPath(old) ? old : '';
        const r = await reviewStep(job, cols, forget, page);
        if (!r) { redraw?.(); return null; }
        if (r.feedback) { job = await tell(title, key, job, feedbackOf(r.feedback)); continue; }
        p = (await loadProject(path).catch(() => null)) || p;
        const at = await applyStep(p, stepText, r.result, { cols, done: r.done, page });
        setStepJob(path, stepText, '');
        // jobs begun before this was kept have only what the job says
        keepAsk(key, { web: job.web !== false, model: job.model || 'opus', subs: true, repo: job.repo || '', ...(keptAsk(key) || {}), state: 'done', page: at || page, summary: r.result.summary, unsent: null });
        toast(t(r.done ? 'ai.step.doneToast' : 'ai.step.keptToast', { step: stepText }), 'ok', 5000);
        redraw?.();
        if (at && r.open) go?.(nodeHref(at));
        return at;
      }
      setStepJob(path, stepText, '');
      if (job.state === 'cancelled') { forget(); return null; }
      if (keptAsk(key)) keepAsk(key, { state: 'failed' });
      redraw?.();
      if (!(await failed(title, job.error)) || !keptAsk(key)) return null;
      job = await start();
    }
  } catch (e) {
    console.warn('ai step', e);
    toast(t(`ai.err.${whyOf(e)}`), 'error', 6000);
    return null;
  } finally { busy = false; }
}
const followText = (note) => `A follow-up on this step: you worked on it before, your result as it is now is ./input/linked/result-of-this-step.md. Bring the whole page again, corrected, and keep what he did not ask to change. He says: ${note}`;

// the step is done, and something still does not fit: Claude goes on with its own result
async function askFollow(stepText, kept, text = '') {
  const page = nodeByPath(kept.page);
  const note = h('textarea', { class: 'field', rows: '4', id: 'ai-follow-note', maxlength: '1100', placeholder: t('claude.follow.ph') });
  note.value = text;
  const model = modelPicker(kept.model || 'opus', kept.model || 'opus');
  const body = h('div', { class: 'ai-ask' }, h('p', { class: 'ai-step-name' }, iconEl('sparkle'), h('b', { text: stepText })), kept.summary ? h('p', { class: 'muted small', text: kept.summary }) : null,
    h('label', { class: 'set-field', for: 'ai-follow-note' }, h('span', { class: 'field-label', text: t('ai.follow.what') }), note),
    page ? h('p', { class: 'muted small' }, h('span', { text: `${t('ai.follow.page')} ` }), h('a', { href: nodeHref(page.path), target: '_blank', text: page.title })) : null,
    kept.repo ? h('p', { class: 'muted small', text: t('ai.follow.repo', { folder: kept.repo }) }) : null,
    model.el, h('p', { class: 'muted small ai-privacy', text: t('ai.step.privacy') }));
  const v = await modal({ title: t('ai.step.more'), wide: true, body, actions: [{ label: t('action.cancel'), value: null }, { label: t('claude.ask.go'), kind: 'primary', value: () => (note.value.trim() ? 'go' : (toast(t('ai.r.needFeedback'), 'info'), note.focus(), undefined)) }] });
  return v === 'go' ? { note: note.value.trim(), model: model.value } : null;
}

async function askStep(p, index, had = null) {
  const s = p.steps[index];
  const note = h('textarea', { class: 'field', rows: '3', id: 'ai-step-note', placeholder: t('ai.step.notePh') });
  note.value = had?.note || '';
  const web = h('input', { type: 'checkbox', id: 'ai-step-web', checked: true });
  const model = modelPicker(had?.model || 'opus', 'opus');
  const subs = h('input', { type: 'checkbox', id: 'ai-step-subs', checked: true });
  const known = String(p.mac_repo || '');
  const useRepo = h('input', { type: 'checkbox', id: 'ai-step-repo', checked: known ? true : null });
  const folder = h('input', { type: 'text', class: 'field', id: 'ai-step-folder', value: known, placeholder: '~/chiral-gauge-theories-in-2d', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  const folderRow = h('div', { class: 'ai-folder', hidden: known ? null : true }, folder, h('span', { class: 'field-hint', text: t('ai.step.folder.hint') }));
  useRepo.addEventListener('change', () => { folderRow.hidden = !useRepo.checked; if (useRepo.checked) folder.focus(); });
  const subsLine = (s.subs || []).length ? h('p', { class: 'muted small', text: `${t('ai.step.subs.now')}: ${(s.subs || []).map((x) => x.text).join(' · ')}` }) : null;
  const body = h('div', { class: 'ai-ask' },
    h('p', { class: 'ai-step-name' }, iconEl('sparkle'), h('b', { text: s.text })),
    subsLine,
    h('p', { class: 'muted', text: t('ai.step.lead') }),
    h('label', { class: 'set-field', for: 'ai-step-note' }, h('span', { class: 'field-label', text: t('ai.step.note') }), note),
    h('label', { class: 'set-check', for: 'ai-step-web' }, web, h('span', {}, h('b', { text: t('ai.step.web') }), h('span', { class: 'field-hint', text: t('ai.step.web.hint') }))),
    h('label', { class: 'set-check', for: 'ai-step-subs' }, subs, h('span', {}, h('b', { text: t('ai.step.subs') }))),
    h('label', { class: 'set-check', for: 'ai-step-repo' }, useRepo, h('span', {}, h('b', { text: t('ai.step.repo') }), h('span', { class: 'field-hint', text: t('ai.step.repo.hint') }))),
    folderRow,
    model.el,
    h('p', { class: 'muted small ai-privacy', text: t('ai.step.privacy') }));
  const okFolder = (v) => /^(~|\/Users\/)[^\n"]{0,300}$/.test(v);
  const v = await modal({ title: t('ai.step.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('ai.step.go'), kind: 'primary', value: () => {
    if (useRepo.checked && !okFolder(folder.value.trim())) { toast(t('ai.step.folder.bad'), 'info', 5000); folder.focus(); return undefined; }
    return 'go';
  } }] });
  if (v !== 'go') return null;
  const repo = useRepo.checked ? folder.value.trim() : '';
  if (repo && repo !== known) await setProjectField(p.path, 'mac_repo', repo);   // remembered for the next step
  return { note: note.value, web: web.checked, model: model.value, subs: subs.checked, repo };
}

async function reviewStep(job, cols, forget, page = '') {
  const r = cleanStepResult(job.proposal, cols);
  const lang = getLang();
  const box = (item) => { const c = h('input', { type: 'checkbox', checked: item.on ? true : null, class: 'ai-on' }); c.addEventListener('change', () => { item.on = c.checked; c.closest('.ai-item')?.classList.toggle('off', !c.checked); }); return c; };
  const sec = (title, n, ...kids) => (n ? h('section', { class: 'ai-sec' }, h('h3', { class: 'ai-h', text: `${title} · ${n}` }), ...kids) : null);
  const ptitle = h('input', { type: 'text', class: 'field', id: 'ai-rtitle', value: (page && nodeByPath(page)?.title) || r.result.title || job.file, readOnly: page ? true : null });
  const changes = (job.changes || []).map((c) => h('li', { class: 'ai-change' }, h('code', { text: c.path }), h('span', { class: 'muted small', text: ` ${c.status || ''}` })));
  const subs = r.subs.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), (() => { const i = h('input', { type: 'text', class: 'field ai-edit', value: x.text }); i.addEventListener('input', () => { x.text = i.value; }); return i; })())));
  const cards = r.cards.map((x) => {
    const sel = h('select', { class: 'field ai-col', 'aria-label': t('ai.r.collection') }, ...cols.map((c) => h('option', { value: c.id, text: nameOf(c, lang), selected: c.id === x.collection ? true : null })));
    sel.addEventListener('change', () => { x.collection = sel.value; });
    return h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), h('span', { text: x.title }), sel));
  });
  const sources = r.sources.map((x) => h('li', { class: 'ai-item' }, h('div', { class: 'ai-row' }, box(x), h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', text: x.title }))));
  const done = h('input', { type: 'checkbox', id: 'ai-done', checked: true });
  const open = h('input', { type: 'checkbox', id: 'ai-open' });
  const feedback = h('textarea', { class: 'field', rows: '2', id: 'ai-feedback', placeholder: t('ai.step.feedbackPh') });
  const pageBox = box(r.result);
  const body = h('div', { class: 'ai-review' },
    h('p', { class: 'ai-badge' }, iconEl('sparkle'), h('span', { text: t('ai.step.badge') })),
    r.summary ? h('p', { class: 'ai-summary', text: r.summary }) : null,
    !r.done && r.next ? h('p', { class: 'muted small', text: `${t('ai.step.notDone')}: ${r.next}` }) : r.next ? h('p', { class: 'muted small', text: `${t('ai.step.next')}: ${r.next}` }) : null,
    r.result.body ? h('section', { class: 'ai-sec' }, h('div', { class: 'ai-row' }, pageBox, h('label', { class: 'set-field ai-grow', for: 'ai-rtitle' }, h('span', { class: 'field-label', text: t(page ? 'ai.follow.into' : 'ai.step.page') }), ptitle)),
      h('pre', { class: 'ai-pre ai-result', text: r.result.body })) : null,
    changes.length ? h('section', { class: 'ai-sec' }, h('h3', { class: 'ai-h', text: `${t('ai.step.files')} · ${changes.length}` }), h('ul', { class: 'ai-changes' }, ...changes),
      h('p', { class: 'muted small', text: t('ai.step.files.hint', { folder: job.repo }) })) : null,
    sec(t('ai.step.newSubs'), subs.length, h('ul', { class: 'ai-list' }, ...subs)),
    sec(t('ai.r.cards'), cards.length, h('ul', { class: 'ai-list' }, ...cards)),
    sec(t('ai.r.sources'), sources.length, h('ul', { class: 'ai-list' }, ...sources)),
    h('label', { class: 'set-check', for: 'ai-done' }, done, h('span', {}, h('b', { text: t('ai.step.markDone') }))),
    h('label', { class: 'set-check', for: 'ai-open' }, open, h('span', {}, h('b', { text: t('ai.step.openPage') }))),
    h('label', { class: 'set-field', for: 'ai-feedback' }, h('span', { class: 'field-label', text: t('ai.r.feedback') }), feedback));
  const v = await modal({ title: t('ai.step.review', { step: job.file }), wide: true, body, actions: [
    { label: t('ai.r.drop'), value: 'drop', kind: 'danger' },
    { label: t('ai.r.again'), value: () => (feedback.value.trim() ? 'again' : (toast(t('ai.r.needFeedback'), 'info'), undefined)) },
    { label: t('ai.step.accept'), kind: 'primary', value: 'take' }] });
  if (v === 'drop') {
    if (await confirmDialog(t('ai.r.drop'), t(changes.length ? 'ai.step.drop.files' : 'ai.r.drop.confirm', { folder: job.repo }), { okLabel: t('ai.r.drop'), danger: true })) { await cancelJob(job.id).catch(() => {}); forget(); }
    return null;
  }
  if (v === 'again') return { feedback: feedback.value.trim() };
  if (v !== 'take') return null;
  r.result.title = ptitle.value.trim() || job.file;
  return { result: r, done: done.checked, open: open.checked };
}

async function applyStep(p, stepText, r, { cols = [], done = true, page = '' } = {}) {
  const path = p.path;
  let at = '';
  if (r.result.on && r.result.body.trim() && page) {   // a follow-up: the page that is there, not a second one
    at = page;
    const before = await readNodeText(at);
    const text = r.result.body.replace(/^#\s+.*\n+/, '').trim();
    await editNode(at, (now) => { const head = now.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/)?.[0] || ''; const h1 = now.slice(head.length).match(/^\s*#\s+.*\n/)?.[0].trim(); return `${setField(setField(head, 'ai', 'claude'), 'verified', 'false', ['ai'])}\n${h1 ? `${h1}\n\n` : ''}${text}\n`; });
    await refreshNode(at); await noteChange(at, 'edited');
    const after = await readNodeText(at);
    if (before !== after) toast(t('ai.follow.changed'), 'ok', 9000, { label: t('delete.undo'), run: async () => { let back = false; await editNode(at, (now) => { if (now !== after) return null; back = true; return before; }); if (back) { await refreshNode(at); await noteChange(at, 'edited'); } toast(t(back ? 'delete.undone' : 'claude.undo.late'), 'info', 5000); } });
  } else if (r.result.on && r.result.body.trim()) {
    at = await newPageIn(path, r.result.title);
    await editNode(at, (text) => `${setField(setField(text.replace(/^source: you$/m, 'source: claude'), 'ai', 'claude'), 'verified', 'false', ['ai'])
      .replace(/\n*$/, '\n\n')}${r.result.body.replace(/^#\s+.*\n+/, '').trim()}\n`);
    await refreshNode(at); await noteChange(at, 'edited');
  }
  for (const s of r.sources.filter((x) => x.on)) await addLink(path, s.title, s.url);
  const slugs = [];
  if (r.cards.some((x) => x.on)) {
    const arc = await loadArchive({ fresh: true });
    for (const c of r.cards.filter((x) => x.on && x.title.trim())) {
      const col = collectionById(arc, c.collection);
      if (!col) continue;
      try { const cp = await createEntry(arc, col, c.title.trim(), { text: c.text, formula: c.formula, code: c.code }); await markClaude(cp); slugs.push(slugOf(cp)); } catch (e) { console.warn('card', e); }
    }
  }
  if (slugs.length) await addToProject(path, slugs);
  // the step may have moved meanwhile: it is found again by its text
  let i = stepIndex((await loadProject(path).catch(() => null)) || p, stepText);
  for (const x of r.subs.filter((y) => y.on && y.text.trim())) { if (i >= 0) await addSubStep(path, i, x.text.trim()); }
  i = stepIndex((await loadProject(path).catch(() => null)) || p, stepText);
  if (done && i >= 0) await setStepStatus(path, i, 'done');
  void cols;
  return at;
}
