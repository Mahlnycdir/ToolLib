// Claude in Loom (0.41), the parts you see: "Projekt aus Datei".
//   openFromFile({ go })    the whole way: is Claude there? → a file and a word on it → Claude reads (you can wait or
//                           leave; the job waits on the Mac) → its questions → its proposal, which you change, cut and
//                           accept → Loom writes the project (marked: ai: claude, from_file) and opens it
//   applyProposal(prop, { file }) → the path of the new project
// Everything Claude wrote is shown through textContent and inputs, never as HTML. The rules are in services/ai.js.
import { h, toast, modal, confirmDialog, pickFiles, formatBytes } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { aiState, startFromFile, loadJob, answerJob, cancelJob, pendingJob, setPending, cleanProposal, AI_ACCEPT, AI_MAX_BYTES } from '../services/ai.js';
import { createProject, addSubStep, setDue, addLink, addToProject, setProjectField, setFocus } from '../services/projects.js';
import { loadArchive, collectionById, createEntry, nameOf } from '../services/archive.js';
import { readNodeText, writeNode, setField } from '../services/nodes.js';
import { nodeByPath, refreshNode } from '../services/search.js';
import { noteChange } from '../services/sync.js';
import { slugOf } from '../services/library-store.js';
import { newPageIn } from './library-home.js';
import { nodeHref } from './node-view.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const POLL_MS = 2500;
const ERRORS = ['claude-not-installed', 'not-logged-in', 'timeout', 'no-answer', 'claude-error', 'helper-restarted'];
let busy = false;

export async function openFromFile({ go } = {}) {
  if (busy) return null;
  busy = true;
  try {
    const st = await aiState();
    if (!st.reachable || !st.installed) { await notReady(st); return null; }
    const arc = await loadArchive().catch(() => ({ collections: [] }));
    const cols = (arc.collections || []).filter((c) => c.state !== 'proposed');
    let job = null;
    const pend = pendingJob();
    if (pend) {
      job = await loadJob(pend).catch(() => null);
      if (job && ['queued', 'running', 'asking', 'ready'].includes(job.state)) {
        const v = await modal({ title: t('ai.file.title'), body: h('p', { text: t('ai.file.resume', { file: job.file }) }), actions: [{ label: t('ai.file.new'), value: 'new' }, { label: t('ai.file.goOn'), value: 'on', kind: 'primary' }] });
        if (v === null) return null;
        if (v === 'new') { await cancelJob(job.id).catch(() => {}); job = null; setPending(null); }
      } else { job = null; setPending(null); }
    }
    if (!job) job = await askFile(cols);
    if (!job) return null;
    // the conversation: wait, questions, proposal — until you accept, drop or leave
    for (;;) {
      if (job.state === 'queued' || job.state === 'running') { job = await waitFor(job); if (!job) return null; continue; }
      if (job.state === 'asking') { const next = await askQuestions(job); if (!next) return null; job = next; continue; }
      if (job.state === 'ready') {
        const r = await review(job, cols);
        if (!r) return null;
        if (r.feedback) { job = await answerJob(job.id, [{ id: 'feedback', text: r.feedback }]); continue; }
        const path = await applyProposal(r.proposal, { file: job.file, cols });
        setPending(null);
        toast(t('ai.file.done', { title: r.proposal.project.title }), 'ok', 5000);
        go?.(nodeHref(path));
        return path;
      }
      if (job.state === 'cancelled') { setPending(null); return null; }
      await modal({ title: t('ai.file.title'), body: h('div', {}, h('p', { text: ERRORS.includes(job.error) ? t(`ai.err.${job.error}`) : t('ai.err.other') }), job.error === 'claude-error' || job.error === 'no-answer' ? h('p', { class: 'muted small', text: t('ai.err.detail') }) : null), actions: [{ label: t('action.close'), value: true, kind: 'primary' }] });
      setPending(null);
      return null;
    }
  } catch (e) {
    console.warn('ai', e);
    toast(t('ai.err.helper'), 'error', 6000);
    return null;
  } finally { busy = false; }
}

async function notReady(st) {
  const key = !st.helper ? 'ai.setup.noHelper' : !st.reachable ? 'ai.setup.away' : st.old ? 'ai.setup.oldHelper' : 'ai.setup.noClaude';
  await modal({ title: t('ai.file.title'), body: h('div', { class: 'ai-setup' }, h('p', { text: t(key) }), h('p', { class: 'muted small', text: t('ai.setup.how') })), actions: [{ label: t('action.close'), value: true, kind: 'primary' }] });
}

async function askFile(cols) {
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
  const body = h('div', { class: 'ai-ask' },
    h('p', { class: 'muted', text: t('ai.file.lead') }),
    h('div', { class: 'ai-pickrow' }, pick, name),
    h('label', { class: 'set-field', for: 'ai-note' }, h('span', { class: 'field-label', text: t('ai.file.note') }), note),
    h('label', { class: 'set-check', for: 'ai-web' }, web, h('span', {}, h('b', { text: t('ai.file.web') }), h('span', { class: 'field-hint', text: t('ai.file.web.hint') }))),
    h('p', { class: 'muted small ai-privacy', text: t('ai.file.privacy') }));
  const v = await modal({ title: t('ai.file.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('ai.file.go'), kind: 'primary', value: () => (file ? 'go' : (toast(t('ai.file.need'), 'info'), undefined)) }] });
  if (v !== 'go') return null;
  return startFromFile(file, { note: note.value, web: web.checked, collections: cols });
}

// Claude reads: a clock and the way out. Leaving keeps the job; "Projekt aus Datei" later picks it up again.
async function waitFor(job0) {
  let job = job0;
  const status = h('p', { class: 'ai-wait-text', 'aria-live': 'polite' });
  const since = Date.now();
  const draw = () => { status.textContent = t(job.round ? 'ai.wait.again' : 'ai.wait.reading', { file: job.file, s: Math.round((Date.now() - since) / 1000) }); };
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
  if (v === 'stop' && await confirmDialog(t('ai.wait.stop'), t('ai.wait.stop.confirm'), { okLabel: t('ai.wait.stop'), danger: true })) { await cancelJob(job.id).catch(() => {}); setPending(null); }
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
  return answerJob(job.id, fields.filter((f) => f.input.value.trim()).map((f) => ({ id: String(f.q.id || ''), text: f.input.value.trim() })));
}

// ------------------------------------------------------------------ the proposal: change, cut, accept
async function review(job, cols) {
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
  if (v === 'drop') { if (await confirmDialog(t('ai.r.drop'), t('ai.r.drop.confirm'), { okLabel: t('ai.r.drop'), danger: true })) { await cancelJob(job.id).catch(() => {}); setPending(null); } return null; }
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
      const text = await readNodeText(at);
      await writeNode(at, `${setField(setField(text.replace(/^source: you$/m, 'source: claude'), 'ai', 'claude'), 'verified', 'false', ['ai'])
        .replace(/\n*$/, '\n\n')}${pg.body.replace(/^#\s+.*\n+/, '').trim()}\n`);
      await refreshNode(at); await noteChange(at, 'edited');
    } catch (e) { console.warn('page', e); }
  }
  setFocus(path);
  void cols;
  return path;
}
async function markClaude(path) {
  const text = await readNodeText(path);
  await writeNode(path, setField(setField(text.replace(/^source: you$/m, 'source: claude'), 'verified', 'false'), 'ai', 'claude', ['verified']));
  await refreshNode(path); await noteChange(path, 'edited');
}
