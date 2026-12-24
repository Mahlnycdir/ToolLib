// Claude in the conversation (0.54.0), the parts you see:
//   askSheet({ question, cards, project, want })   before anything leaves: the question, each card that goes along (take
//                                                  one out), the model, the web; → what you decided, or null
//   askClaude({ chat, question, … })               asks (services/claude.js) and puts the answer into the chat
//   drawClaude(m, { go })                          an answer: marked as AI, its model, what it is unsure of, sources,
//                                                  what was sent, and its proposals
//   review(p)                                      one proposal: look, change, accept or drop
//   filedRow({ go })                               proposals from a Claude chat (loom.py propose) that wait for you
//   tasksFor(place)                                what Claude can do on the page you are on
//   modelPicker(value, best)                       Haiku / Sonnet / Opus, used by "Projekt aus Datei" and steps too
// Nothing here writes knowledge except applyProposal after you tapped "Annehmen".
import { h, toast, modal, actionSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { nodeByPath, nodeBySlug } from '../services/search.js';
import { addMessage, chatById, editMessage, messageById } from '../services/chats.js';
import { ask } from '../services/loom-roles.js';
import { MODELS, cancelTalk, claudeReady, contextOf, gather, modelFor, resumeTalk } from '../services/claude.js';
import { applyProposal, checkSource, fileProposals, nameOfProposal, problemsOf, settleFile, twinOf } from '../services/proposals.js';
import { hasHelper } from '../services/research.js';
import { loadProject, projects, sectionsOf, threadsOf } from '../services/projects.js';
import { nodeHref, nodeTitle } from './node-view.js';
import { renderMarkdown, inline } from './markdown.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
export const claudeThere = () => hasHelper();
const onNodeLink = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: nodeTitle(d) } : null; };
const md = (text) => renderMarkdown(text, { onNodeLink });

// ------------------------------------------------------------------ which model
export function modelPicker(value, best = '') {
  let now = MODELS.includes(value) ? value : 'sonnet';
  const why = h('p', { class: 'muted small cd-model-why' });
  const seg = h('div', { class: 'segmented small cd-models', role: 'group', 'aria-label': t('claude.model') });
  const draw = () => {
    seg.replaceChildren(...MODELS.map((m) => h('button', { type: 'button', class: m === now ? 'on' : '', 'aria-pressed': String(m === now), dataset: { model: m }, text: t(`claude.model.${m}`), onclick: () => { now = m; draw(); } })));
    why.textContent = `${t(`claude.model.${now}.for`)}${best === now ? ` · ${t('claude.model.best')}` : ''}`;
  };
  draw();
  return { el: h('div', { class: 'cd-model' }, h('span', { class: 'field-label', text: t('claude.model') }), seg, why), get value() { return now; } };
}

// ------------------------------------------------------------------ what Claude can do here
const TASKS = {
  explain: [], check: [], calc: ['calc'], links: ['link'],
  cards: ['card'], append: ['append'], steps: ['step'], thread: ['thread'], merge: ['merge'], groups: ['section', 'attach'], sum: ['note'], query: ['query'],
};
export function tasksFor(place) {
  const by = { card: ['explain', 'check', 'calc', 'links'], note: ['cards', 'append', 'steps'], page: ['cards', 'check'], kladde: ['cards', 'check'], reader: ['cards'], project: ['steps', 'thread', 'groups', 'sum'] };
  const list = [...(by[place.kind] || [])];
  if (place.kind === 'project' && (nodeByPath(place.path)?.threads || []).length > 1) list.splice(2, 0, 'merge');
  if (place.kind === 'reader' && !place.path) list.length = 0;
  if (location.hash.startsWith('#/m/scraper')) list.push('query');
  return list;
}
// → { question, want } or null
export async function pickTask(place) {
  if (!tasksFor(place).length) return { question: '', want: [] };
  const v = await actionSheet(t('claude.tasks'), [...tasksFor(place).map((id) => ({ label: t(`claude.task.${id}`), icon: 'sparkle', value: id })), { label: t('claude.task.own'), icon: 'edit', value: 'own' }]);
  if (!v) return null;
  if (v === 'own') return { question: '', want: [] };
  return { question: t(`claude.task.${v}.say`, { title: place.title || '' }), want: TASKS[v] };
}

// ------------------------------------------------------------------ before anything leaves
export async function askSheet({ question = '', cards = [], project = '', want = [], before = 0, here = '' } = {}) {
  const q = h('textarea', { class: 'field cd-q', rows: '3', placeholder: t('claude.ask.ph'), 'aria-label': t('claude.ask.q') });
  q.value = question;
  // your own notes are named but not ticked (unless you ask on the note itself): private things leave only when you say so
  const picks = cards.map((d) => ({ d, on: d.type !== 'note' || d.path === here }));
  const list = h('div', { class: 'cd-cards' }, ...picks.map((x) => {
    const box = h('input', { type: 'checkbox', checked: x.on ? true : null });
    box.addEventListener('change', () => { x.on = box.checked; });
    return h('label', { class: 'set-check' }, box, h('span', { text: x.d.type === 'note' ? `${t('type.note')}: ${nodeTitle(x.d)}` : nodeTitle(x.d) }));
  }));
  const sel = h('select', { class: 'field cd-project', 'aria-label': t('claude.ask.project') }, h('option', { value: '', text: t('claude.ask.noProject') }),
    ...projects().filter((p) => p.state !== 'done' || p.path === project).map((p) => h('option', { value: p.path, text: p.title, selected: p.path === project ? true : null })));
  const talk = h('input', { type: 'checkbox', checked: before ? true : null });
  const web = h('input', { type: 'checkbox', class: 'cd-web', checked: want.includes('query') ? true : null });
  const best = modelFor({ question, want });
  const model = modelPicker(best, best);
  const body = h('div', { class: 'cd-ask' }, q,
    h('p', { class: 'cd-goes' }, iconEl('upload'), h('span', { text: t('claude.ask.goes') })),
    picks.length ? list : h('p', { class: 'muted small', text: t('claude.ask.noCards') }),
    before ? h('label', { class: 'set-check' }, talk, h('span', { text: t(before === 1 ? 'claude.ask.before1' : 'claude.ask.before', { n: before }) })) : null,
    h('label', { class: 'set-field' }, h('span', { class: 'field-label', text: t('claude.ask.project') }), sel, h('span', { class: 'field-hint', text: t('claude.ask.project.hint') })),
    h('label', { class: 'set-check' }, web, h('span', {}, h('b', { text: t('claude.ask.web') }), h('span', { class: 'field-hint', text: t('claude.ask.web.hint') }))),
    model.el);
  const v = await modal({ title: t('claude.ask.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('claude.ask.go'), kind: 'primary', value: () => (q.value.trim() ? 'go' : (q.focus(), undefined)) }],
    onOpen: () => { if (!question && window.matchMedia('(hover: hover) and (pointer: fine)').matches) q.focus(); } });
  if (v !== 'go') return null;
  return { question: q.value.trim(), cards: picks.filter((x) => x.on).map((x) => x.d), project: sel.value, web: web.checked, model: model.value, talk: before > 0 && talk.checked };
}

// ------------------------------------------------------------------ asking
const ERR = ['no-helper', 'away', 'old', 'no-claude', 'helper', 'timeout', 'not-logged-in', 'no-answer', 'cancelled', 'gone', 'helper-restarted'];
const code = (e) => (e === 'claude-not-installed' ? 'no-claude' : ERR.includes(e) ? e : 'other');
const said = (c, upTo) => { const i = c.msgs.findIndex((m) => m.id === upTo); return (i >= 0 ? c.msgs.slice(0, i) : c.msgs).filter((m) => m.text && !m.wait).slice(-6); };
const beforeText = (list) => list.map((m) => `${m.who === 'me' ? 'Frage' : m.ai ? 'Claude' : 'Loom'}: ${m.text.slice(0, 1500)}`).join('\n\n').slice(-6000);

function settle(id, r) {
  if (!messageById(id)?.wait) return;   // another window was faster
  const { error, by, ...a } = r || { error: 'other' };
  if (error) editMessage(id, { wait: '', err: code(error), text: t(`claude.err.${code(error)}`) });
  else {
    editMessage(id, { wait: '', err: '', text: a.text, by: { provider: 'claude', model: a.model || by?.model || 'Claude' }, unsure: a.unsure, used: a.used, sources: a.sources, props: a.proposals });
    if (!document.querySelector('.loom-talk:not([hidden])')) toast(t('claude.answered'), 'ok', 5000);
  }
}
const picked = new Set();
// sheet: false only where you chose in the settings that Claude answers by itself
export async function askClaude({ chat, mine = '', question = '', found = [], place = {}, project = '', want = [], sheet = true, echo = true } = {}) {
  const c = chatById(chat);
  if (!c) return false;
  if (!sheet && await claudeReady()) return false;   // by itself only when it can; the chip stays
  const older = said(c, mine);
  let go = { question, cards: gather({ found, place, project }), project, web: false, model: modelFor({ question, want }), talk: older.length > 0 };
  if (sheet) go = await askSheet({ question, cards: go.cards, project, want, before: older.length, here: place.path || '' });
  else go.cards = go.cards.filter((d) => d.type !== 'note');   // by itself: never a note
  if (!go) return false;
  if (echo) addMessage(chat, { who: 'me', text: go.question, project: go.project });
  const sent = { cards: go.cards.map((d) => ({ path: d.path, title: nodeTitle(d) })), project: nodeByPath(go.project)?.title || '', before: go.talk ? older.length : 0, web: go.web };
  const id = addMessage(chat, { who: 'loom', ai: true, want, text: '', wait: 'start', by: { provider: 'claude', model: t(`claude.model.${go.model}`) }, sent, project: go.project });
  picked.add(id);
  const context = await contextOf({ place, project: go.project, cards: go.cards });
  const r = await ask('voice', { question: go.question, cards: go.cards.map((d) => d.path), context, before: go.talk ? beforeText(older) : '', model: go.model, web: go.web, want, project: go.project, onJob: (job) => editMessage(id, { wait: job }) }, 'claude');
  settle(id, r);
  return true;
}
// an answer still waited for when the page was closed: fetched now (the job lies on the Mac)
export function pickUp(msgs) {
  for (const m of msgs) {
    if (!m.wait || picked.has(m.id)) continue;
    if (m.wait === 'start') { if (Date.now() - m.at > 60000) { picked.add(m.id); setTimeout(() => settle(m.id, { error: 'gone' }), 0); } continue; }
    picked.add(m.id);
    resumeTalk(m.wait, { project: m.project || '' }).then((r) => settle(m.id, r));
  }
}

// ------------------------------------------------------------------ an answer
export function drawClaude(m, { go }) {
  const box = h('div', { class: `talk-msg loom ai${m.wait ? ' waiting' : ''}` });
  const badge = h('div', { class: 'cd-badge' }, iconEl('sparkle'), h('b', { text: t('claude.badge') }), h('span', { text: m.by?.model || 'Claude' }));
  box.append(badge);
  if (m.wait) {
    box.append(h('p', { class: 'cd-wait' }, h('span', { class: 'cd-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { text: t('claude.waiting') }),
      m.wait !== 'start' ? h('button', { type: 'button', class: 'loom-chip', text: t('claude.stop'), onclick: () => cancelTalk(m.wait) }) : null));
    return box;
  }
  if (m.err) { box.append(h('p', { class: 'talk-bubble', text: m.text }), m.err === 'old' ? h('p', { class: 'talk-rough' }, h('code', { text: 'cd ~/ToolLib/mac-helper && bash install.sh' })) : ''); return box; }
  if (m.text) box.append(h('div', { class: 'talk-bubble cd-text' }, md(m.text)));
  if (m.unsure) box.append(h('p', { class: 'cd-unsure' }, h('b', { text: `${t('claude.unsure')} ` }), inline(m.unsure, { onNodeLink })));
  if (m.sources?.length) box.append(h('ul', { class: 'cd-sources' }, ...m.sources.map((s) => sourceRow(s))));
  (m.props || []).forEach((p, i) => box.append(propRow(p, { go, onState: (patch) => editMessage(m.id, { props: m.props.map((x, j) => (j === i ? { ...x, ...patch } : x)) }) })));
  if (m.sent) box.append(sentLine(m.sent));
  return box;
}
function sentLine(s) {
  const parts = [t('claude.sent.question')];
  if (s.before) parts.push(t(s.before === 1 ? 'claude.ask.before1' : 'claude.ask.before', { n: s.before }));
  if (s.project) parts.push(t('claude.sent.project', { title: s.project }));
  return h('details', { class: 'cd-sent' }, h('summary', { text: t(s.cards.length === 1 ? 'claude.sent1' : 'claude.sent', { n: s.cards.length }) }),
    h('p', { text: parts.join(' · ') }), s.cards.length ? h('ul', {}, ...s.cards.map((c) => h('li', {}, h('a', { href: nodeHref(c.path), text: c.title })))) : null, s.web ? h('p', { text: t('claude.sent.web') }) : null);
}
function sourceRow(s, state = null) {
  const name = s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title }) : h('span', { text: s.title });
  return h('li', {}, name, s.at ? h('small', { text: ` · ${s.at}` }) : null, h('small', { class: `cd-seen ${s.seen && s.url ? 'yes' : 'no'}`, text: t(s.seen && s.url ? 'claude.src.seen' : 'claude.src.memory') }), state);
}

// ------------------------------------------------------------------ proposals
const KIND_ICON = { card: 'blocks', calc: 'function', note: 'edit', append: 'edit', step: 'check', attach: 'link', section: 'blocks', thread: 'route', merge: 'route', link: 'link', query: 'search' };
const what = (p) => (p.kind === 'card' ? t(`type.${p.type}`) : t(`claude.kind.${p.kind}`));
function headline(p) {
  const n = (p.cards || p.links || []).length;
  if (p.kind === 'attach') return t(n === 1 ? 'claude.cards1' : 'claude.cards', { n });
  return nameOfProposal(p) || t(`claude.kind.${p.kind}`);
}
export function propRow(p, { go, onState }) {
  const done = p.state === 'made' || p.state === 'dropped';
  const el = h('div', { class: `cd-prop${done ? ` ${p.state}` : ''}`, dataset: { kind: p.kind } }, iconEl(KIND_ICON[p.kind] || 'sparkle'),
    h('div', { class: 'cd-prop-text' }, h('span', { class: 'talk-kind', text: `${done ? '' : `${t('claude.proposal')} · `}${what(p)}` }), h('b', {}, inline(headline(p))), p.why && !done ? h('span', { class: 'cd-why' }, inline(p.why)) : null));
  if (p.state === 'dropped') { el.append(h('span', { class: 'talk-rough', text: t('claude.dropped') })); return el; }
  if (p.state === 'made') { el.append(p.href ? h('a', { class: 'loom-chip', href: p.href, text: t('loom.chip.open') }) : h('span', { class: 'talk-rough', text: t('claude.made') })); return el; }
  el.append(h('button', { type: 'button', class: 'loom-chip cd-look', text: t('claude.look'), onclick: async () => {
    const r = await review(p);
    if (r === 'drop') { await onState({ state: 'dropped' }); return; }
    if (r) {
      // the full text now lives in your knowledge; the chat keeps what it was called and where it is
      try { await onState({ text: '', text_de: '', title: headline(r.p), title_de: '', state: 'made', href: await accept(r.p, { go }) }); } catch (e) { console.warn('proposal', e); toast(t('create.failed'), 'error', 5000); }
    }
  } }));
  return el;
}
// does it, says so, offers Undo; → where it is
async function accept(p, { go }) {
  const r = await applyProposal(p);
  if (r.query) {
    const { queueTask } = await import('./research-view.js');
    queueTask('collect', { query: r.query });
    if (location.hash === r.href) window.dispatchEvent(new HashChangeEvent('hashchange')); else go?.(r.href);
  }
  toast(t('claude.done', { what: what(p), title: r.label }), 'ok', 7000, r.undo ? { label: t('delete.undo'), run: async () => { toast(t(await r.undo() ? 'delete.undone' : 'claude.undo.late'), 'info', 5000); } } : null);
  return r.href;
}

export async function review(p0) {
  const p = structuredClone(p0);
  const lang = getLang();
  const body = h('div', { class: 'cd-review' }, h('p', { class: 'ai-badge' }, iconEl('sparkle'), h('span', { text: t('claude.review.badge') })), p.why ? h('p', { class: 'muted' }, inline(p.why)) : null);
  const input = (key, label) => { const i = h('input', { type: 'text', class: 'field', value: p[key] || '', dataset: { key } }); i.addEventListener('input', () => { p[key] = i.value.trim(); }); return h('label', { class: 'set-field' }, h('span', { class: 'field-label', text: label }), i); };
  if (p.kind !== 'attach' && p.kind !== 'append' && p.kind !== 'link') body.append(input('title', t(p.kind === 'card' ? 'claude.f.title_en' : 'claude.f.title')));
  if (p.kind === 'card') body.append(input('title_de', t('claude.f.title_de')));
  if (p.target) body.append(h('p', {}, h('b', { text: `${t(p.kind === 'append' ? 'claude.f.into' : 'claude.f.card')} ` }), h('a', { href: nodeHref(p.target), text: nodeTitle(nodeByPath(p.target)) })));
  const twin = twinOf(p);
  if (twin) body.append(h('p', { class: 'cd-warn' }, h('span', { text: `${t('claude.w.twin')} ` }), h('a', { href: nodeHref(twin.path), target: '_blank', text: nodeTitle(twin) })));
  // the text set as it will look; a tap on "Text ändern" shows the Markdown
  const text = (key, label) => {
    if (!p[key]) return;
    const show = h('div', { class: 'cd-text cd-preview' });
    const area = h('textarea', { class: 'field cd-edit', rows: '8', hidden: true, 'aria-label': label });
    area.value = p[key];
    const draw = () => show.replaceChildren(md(p[key]));
    const b = h('button', { type: 'button', class: 'btn small ghost', text: t('claude.f.edit') });
    b.addEventListener('click', () => { const open = area.hidden; area.hidden = !open; show.hidden = open; if (!open) draw(); b.textContent = t(open ? 'claude.f.view' : 'claude.f.edit'); });
    area.addEventListener('input', () => { p[key] = area.value; });
    draw();
    body.append(h('section', { class: 'cd-sec' }, h('div', { class: 'cd-sec-h' }, h('span', { class: 'field-label', text: label }), b), show, area));
  };
  if (p.kind === 'card') { const a = [['text_de', t('claude.f.text_de')], ['text', t('claude.f.text_en')]]; if (lang !== 'de') a.reverse(); a.forEach((x) => text(...x)); } else text('text', t(p.kind === 'thread' ? 'claude.f.doc' : 'claude.f.text'));
  // lists: every line can be left out
  const picks = (key, label, name = (x) => x) => {
    if (!p[key]?.length) return;
    const all = [...p[key]];
    const on = new Set(all);
    body.append(h('section', { class: 'cd-sec' }, h('span', { class: 'field-label', text: label }), h('ul', { class: 'cd-list' }, ...all.map((x) => {
      const box = h('input', { type: 'checkbox', checked: true });
      box.addEventListener('change', () => { if (box.checked) on.add(x); else on.delete(x); p[key] = all.filter((y) => on.has(y)); });
      return h('li', {}, h('label', { class: 'set-check' }, box, h('span', {}, inline(String(name(x))))));
    }))));
  };
  const title = (s) => (nodeBySlug(s) ? nodeTitle(nodeBySlug(s)) : s);
  picks('cards', t(p.kind === 'thread' ? 'claude.f.order' : 'claude.f.cards'), title);
  picks('subs', t('claude.f.subs'));
  picks('links', t('claude.f.links'), title);
  picks('derived_from', t('claude.f.derived'), title);
  picks('uses', t('claude.f.uses'), title);
  picks('proves', t('claude.f.proves'), title);
  for (const k of ['problems_de', 'problems', 'use_when', 'gives', 'needs', 'pitfalls']) picks(k, t(`claude.f.${k}`));
  if (p.kind === 'merge') { const pr = await loadProject(p.project); body.append(h('p', { text: threadsOf(pr).filter((x) => p.threads.includes(x.id)).map((x) => x.name || t('claude.thread.main')).join(' + ') })); }
  if (p.kind === 'query') {
    const q = p.query;
    body.append(h('dl', { class: 'cd-dl' }, ...[[t('collect.where.search'), q.where.search], [t('collect.where'), q.where.pages.join('\n')], [t('collect.name'), q.name.text], [t('claude.f.vars'), q.vars.map((v) => v.name).join(', ')], [t('claude.f.fixed'), q.fixed.map((f) => `${f.name} = ${f.value}`).join('\n')]]
      .filter(([, v]) => v).flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])), h('p', { class: 'muted small', text: t('claude.query.hint') }));
  }
  if (p.sources?.length) {
    body.append(h('section', { class: 'cd-sec' }, h('span', { class: 'field-label', text: t('ai.r.sources') }), h('ul', { class: 'cd-sources' }, ...p.sources.map((s) => {
      const st = h('small', { class: 'cd-check', text: s.url ? t('claude.src.checking') : '' });
      if (s.url) checkSource(s).then((r) => { st.textContent = t(`claude.src.${r}`); st.classList.add(r); });
      return sourceRow(s, st);
    }))));
  }
  const warn = problemsOf(p);
  if (warn.length) body.append(h('ul', { class: 'cd-warns' }, ...warn.map((w) => h('li', { text: t(`claude.w.${w}`) }))));
  // where it goes
  if (['card', 'calc', 'note', 'attach'].includes(p.kind)) {
    const sel = h('select', { class: 'field cd-into' }, p.kind === 'attach' ? null : h('option', { value: '', text: t('claude.ask.noProject') }), ...projects().filter((x) => x.state !== 'done' || x.path === p.project).map((x) => h('option', { value: x.path, text: x.title, selected: x.path === p.project ? true : null })));
    const sec = h('select', { class: 'field cd-section', 'aria-label': t('claude.f.section') });
    const { sectionTitle } = await import('./project-board.js');
    const drawSec = async () => {
      const pr = p.project ? await loadProject(p.project).catch(() => null) : null;
      const list = pr ? sectionsOf(pr) : [];
      if (!list.some((s) => s.id === p.section)) p.section = '';
      sec.hidden = !list.length || p.kind === 'note';
      sec.replaceChildren(h('option', { value: '', text: t('claude.f.section.none') }), ...list.map((s) => h('option', { value: s.id, text: sectionTitle(s), selected: s.id === p.section ? true : null })));
    };
    sel.addEventListener('change', () => { p.project = sel.value; drawSec(); });
    sec.addEventListener('change', () => { p.section = sec.value; });
    await drawSec();
    body.append(h('label', { class: 'set-field' }, h('span', { class: 'field-label', text: t('claude.f.project') }), sel), sec);
  } else if (p.project) body.append(h('p', { class: 'muted small', text: `${t('claude.f.project')}: ${nodeByPath(p.project)?.title || ''}` }));
  const v = await modal({ title: `${t('claude.proposal')}: ${what(p)}`, wide: true, body, actions: [{ label: t('claude.drop'), value: 'drop' }, { label: t('claude.accept'), kind: 'primary', value: () => {
    const empty = (['card', 'calc'].includes(p.kind) && !(p.title || p.title_de)) || (['step', 'section'].includes(p.kind) && !p.title) || (['attach', 'thread'].includes(p.kind) && !p.cards.length) || (p.kind === 'link' && !p.links.length);
    if (empty) { toast(t('claude.empty'), 'info'); return undefined; }
    return 'take';
  } }] });
  return v === 'take' ? { p } : v;
}

// ------------------------------------------------------------------ proposals from a Claude chat
let filed = [];
export async function filedRow({ go, redraw = () => {} }) {
  filed = await fileProposals().catch(() => []);
  if (!filed.length) return null;
  return h('button', { type: 'button', class: 'cd-filed', onclick: () => reviewFiled({ go }).then(redraw) }, iconEl('sparkle'), h('span', {}, h('b', { text: t(filed.length === 1 ? 'claude.filed1' : 'claude.filed', { n: filed.length }) }), h('small', { text: filed[0].from || t('claude.filed.from') })), iconEl('chevronRight'));
}
// one after the other; closing the dialog leaves the rest for later
async function reviewFiled({ go }) {
  for (const item of await fileProposals()) {
    const r = await review(item.p);
    if (!r) return;
    try { if (r !== 'drop') await accept(r.p, { go }); await settleFile(item); } catch (e) { console.warn('proposal', e); toast(t('create.failed'), 'error', 5000); return; }
  }
}
