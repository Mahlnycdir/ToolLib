// Claude in the conversation (0.54.0), the parts you see:
//   askSheet({ question, cards, project, want })   before anything leaves: the question, each card that goes along (take
//                                                  one out), the model, the web; → what you decided, or null
//   askClaude({ chat, question, … })               asks (services/claude.js) and puts the answer into the chat
//   drawClaude(m, { go, onFollow })                an answer: marked as AI, its model, what it is unsure of, sources,
//                                                  what was sent, its proposals, "Nachfragen"; one that did not go
//                                                  through keeps "Erneut versuchen" for as long as the talk is there
//   retryClaude(id)                                the same request again (the message keeps it: requestOf)
//   followOn({ msg, thing }) / followUp(…)         a follow-up: Claude gets the talk so far and how things are now, and
//                                                  what it brings changes the thing it made instead of a second one
//   review(p)                                      one proposal: look, change, accept or drop
//   filedRow({ go })                               proposals from a Claude chat (loom.py propose) that wait for you
//   tasksFor(place)                                what Claude can do on the page you are on
//   modelPicker(value, best)                       Haiku / Sonnet / Opus, used by "Projekt aus Datei" and steps too
// Nothing here writes knowledge except applyProposal after you tapped "Annehmen".
import { h, toast, modal, actionSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { nodeByPath, nodeBySlug } from '../services/search.js';
import { addMessage, allChats, chatById, currentChat, editMessage, messageById, shortTitle } from '../services/chats.js';
import { loadJob } from '../services/ai.js';
import { followNote, keepPart, partOf, refOf, sameThing, statesOf, stillThere, sweepParts } from '../services/claude-asks.js';
import { ask } from '../services/loom-roles.js';
import { plainQuestion } from '../services/loom-mind.js';
import { MODELS, cancelTalk, claudeReady, contextOf, gather, modelFor, resumeTalk } from '../services/claude.js';
import { applyProposal, checkSource, fileProposals, nameOfProposal, problemsOf, settleFile, twinOf } from '../services/proposals.js';
import { hasHelper } from '../services/research.js';
import { loadProject, projects, sectionsOf, threadsOf } from '../services/projects.js';
import { nodeHref, nodeTitle } from './node-view.js';
import { isAsset, smaller } from '../services/assets.js';
import { KNOWLEDGE, readBytes } from '../services/storage.js';
import { readNodeText } from '../services/nodes.js';
import { renderMarkdown, inline } from './markdown.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
export const claudeThere = () => hasHelper();
const onNodeLink = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: nodeTitle(d) } : null; };
// remote: false (0.54.2): a picture from elsewhere is only a link in what Claude wrote. Loading it would call an address
// that a foreign page may have made Claude write, with words of your cards in it.
const md = (text) => renderMarkdown(text, { onNodeLink, remote: false });

// ------------------------------------------------------------------ which model
export function modelPicker(value, best = '', fixed = false) {
  let now = MODELS.includes(value) ? value : 'sonnet';
  let own = fixed;   // chosen before: typing does not change it
  const why = h('p', { class: 'muted small cd-model-why' });
  const seg = h('div', { class: 'segmented small cd-models', role: 'group', 'aria-label': t('claude.model') });
  const draw = () => {
    seg.replaceChildren(...MODELS.map((m) => h('button', { type: 'button', class: m === now ? 'on' : '', 'aria-pressed': String(m === now), dataset: { model: m }, text: t(`claude.model.${m}`), onclick: () => { own = true; now = m; draw(); } })));
    why.textContent = `${t(`claude.model.${now}.for`)}${best === now ? ` · ${t('claude.model.best')}` : ''}`;
  };
  draw();
  return { el: h('div', { class: 'cd-model' }, h('span', { class: 'field-label', text: t('claude.model') }), seg, why), get value() { return now; }, suggest(m) { best = m; if (!own) now = m; draw(); } };
}

// ------------------------------------------------------------------ what Claude can do here
const TASKS = {
  explain: [], check: [], calc: ['calc'], links: ['link'],
  cards: ['card'], append: ['append'], steps: ['step'], thread: ['thread'], merge: ['merge'], groups: ['section', 'attach'], sum: ['note'], query: ['query'], sources: ['works'],
};
export function tasksFor(place) {
  const by = { card: ['explain', 'check', 'calc', 'links'], note: ['cards', 'append', 'steps'], page: ['cards', 'check', 'sources'], kladde: ['cards', 'check'], reader: ['cards'], project: ['steps', 'thread', 'groups', 'sum', 'sources'] };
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
const MAX_PICS = 4;
// the pictures on the cards: Map path -> ['assets/…']
async function picturesOn(cards) {
  const out = new Map();
  for (const d of cards) {
    try {
      const list = [...new Set([...(await readNodeText(d.path)).matchAll(/!\[[^\]]*\]\((assets\/[^)\s]+\.(?:png|jpe?g|webp|gif))\)/gi)].map((m) => m[1]).filter(isAsset))];
      if (list.length) out.set(d.path, list);
    } catch { /* not on this device */ }
  }
  return out;
}
// 0.56.1: those on the cards made small too (a GIF of 7 MB was dropped by the helper without a word); one that does not
// open takes no place from the others
const packed = async (list) => {
  const out = [];
  for (const x of list) {
    if (out.length >= MAX_PICS) break;
    try {
      const blob = x instanceof Blob ? x : (await smaller(new Blob([await readBytes(`${KNOWLEDGE}/${x}`)], { type: /\.png$/i.test(x) ? 'image/png' : '' }))).blob;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      out.push(btoa(s));
    } catch (e) { console.warn('picture', e); }
  }
  return out;
};
export async function askSheet({ question = '', cards = [], project = '', want = [], before = 0, here = '', pictures = new Map(), ticked = null, photos: had = [], web: webOn = null, model: size = '' } = {}) {
  const q = h('textarea', { class: 'field cd-q', rows: '3', placeholder: t('claude.ask.ph'), 'aria-label': t('claude.ask.q') });
  q.value = question;
  // your own notes are named but not ticked (unless you ask on the note itself): private things leave only when you say so
  const picks = cards.map((d) => ({ d, on: ticked ? ticked.includes(d.path) : d.type !== 'note' || d.path === here }));
  const list = h('div', { class: 'cd-cards' }, ...picks.map((x) => {
    const box = h('input', { type: 'checkbox', checked: x.on ? true : null });
    box.addEventListener('change', () => { x.on = box.checked; sayPics(); });
    return h('label', { class: 'set-check' }, box, h('span', { text: x.d.type === 'note' ? `${t('type.note')}: ${nodeTitle(x.d)}` : nodeTitle(x.d) }));
  }));
  const sel = h('select', { class: 'field cd-project', 'aria-label': t('claude.ask.project') }, h('option', { value: '', text: t('claude.ask.noProject') }),
    ...projects().filter((p) => p.state !== 'done' || p.path === project).map((p) => h('option', { value: p.path, text: p.title, selected: p.path === project ? true : null })));
  // 0.55.1: pictures: your own for this question (not kept in your knowledge), and those on the cards when you say so
  const photos = had.map((blob) => ({ blob, url: URL.createObjectURL(blob) }));
  const thumbs = h('div', { class: 'cd-photos' });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, class: 'cd-photo-input' });
  const drawPhotos = () => { sayPics(); thumbs.replaceChildren(...photos.map((x, i) => h('button', { type: 'button', class: 'cd-photo', title: t('claude.ask.photo.off'), 'aria-label': t('claude.ask.photo.off'), onclick: () => { URL.revokeObjectURL(x.url); photos.splice(i, 1); drawPhotos(); } }, h('img', { src: x.url, alt: '' }), iconEl('close')))); };
  file.addEventListener('change', async () => {
    let left = 0;
    for (const f of [...file.files]) {
      if (photos.length >= MAX_PICS) { left += 1; continue; }
      try { const { blob } = await smaller(f); photos.push({ blob, url: URL.createObjectURL(blob) }); } catch { toast(t('photo.failed'), 'error', 5000); }
    }
    if (left) toast(t('claude.ask.maxpics', { max: MAX_PICS }), 'error', 5000);
    file.value = '';
    drawPhotos();
  });
  // how many pictures of the ticked cards go along, beside your own
  const onCards = [...pictures.values()].flat().length;
  const cardPics = h('span');
  function sayPics() {
    if (!onCards) return;
    const n = picks.filter((x) => x.on).flatMap((x) => pictures.get(x.d.path) || []).length;
    const go = Math.min(n, MAX_PICS - photos.length);
    withCards.disabled = !go;
    cardPics.textContent = go < n ? t('claude.ask.cardpicsOf', { n: go, all: n }) : t(n === 1 ? 'claude.ask.cardpics1' : 'claude.ask.cardpics', { n });
  }
  const withCards = h('input', { type: 'checkbox', class: 'cd-cardpics' });
  const pics = h('div', { class: 'cd-pics' }, h('button', { type: 'button', class: 'loom-chip', onclick: () => file.click() }, t('claude.ask.photo')), file, thumbs,
    onCards ? h('label', { class: 'set-check' }, withCards, cardPics) : null);
  if (photos.length) drawPhotos(); else sayPics();
  const talk = h('input', { type: 'checkbox', checked: before ? true : null });
  const web = h('input', { type: 'checkbox', class: 'cd-web', checked: (webOn ?? want.includes('query')) ? true : null });
  const best = modelFor({ question, want });
  const model = modelPicker(size || best, best, !!size);
  q.addEventListener('input', () => model.suggest(modelFor({ question: q.value.trim(), want })));
  const body = h('div', { class: 'cd-ask' }, q,
    h('p', { class: 'cd-goes' }, iconEl('upload'), h('span', { text: t('claude.ask.goes') })),
    picks.length ? list : h('p', { class: 'muted small', text: t('claude.ask.noCards') }),
    pics,
    before ? h('label', { class: 'set-check' }, talk, h('span', { text: t(before === 1 ? 'claude.ask.before1' : 'claude.ask.before', { n: before }) })) : null,
    h('label', { class: 'set-field' }, h('span', { class: 'field-label', text: t('claude.ask.project') }), sel, h('span', { class: 'field-hint', text: t('claude.ask.project.hint') })),
    h('label', { class: 'set-check' }, web, h('span', {}, h('b', { text: t('claude.ask.web') }), h('span', { class: 'field-hint', text: t('claude.ask.web.hint') }))),
    model.el);
  const v = await modal({ title: t('claude.ask.title'), body, wide: true, actions: [{ label: t('action.cancel'), value: null }, { label: t('claude.ask.go'), kind: 'primary', value: () => (q.value.trim() ? 'go' : (q.focus(), undefined)) }],
    onOpen: (content, close) => {
      // Esc: a changed question first leaves the field, a second Esc closes
      content.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || e.isComposing) return; e.preventDefault(); e.stopPropagation(); if (document.activeElement === q && q.value !== question) q.blur(); else close(null); });
      if (!question && window.matchMedia('(hover: hover) and (pointer: fine)').matches) q.focus(); } });
  photos.forEach((x) => URL.revokeObjectURL(x.url));
  if (v !== 'go') return null;
  const mine = photos.map((x) => x.blob);
  const theirs = withCards.checked && !withCards.disabled ? picks.filter((x) => x.on).flatMap((x) => pictures.get(x.d.path) || []) : [];
  return { question: q.value.trim(), cards: picks.filter((x) => x.on).map((x) => x.d), project: sel.value, web: web.checked, model: model.value, talk: before > 0 && talk.checked, images: await packed([...mine, ...theirs]) };
}

// ------------------------------------------------------------------ asking
const ERR = ['too-big', 'no-helper', 'away', 'old', 'no-claude', 'helper', 'timeout', 'not-logged-in', 'no-answer', 'cancelled', 'gone', 'helper-restarted'];
const code = (e) => (e === 'claude-not-installed' ? 'no-claude' : ERR.includes(e) ? e : 'other');
const said = (c, upTo) => { const i = c.msgs.findIndex((m) => m.id === upTo); return (i >= 0 ? c.msgs.slice(0, i) : c.msgs).filter((m) => m.text && !m.wait && !m.err && !ownTo(c, m)).slice(-6); };
// What you noted, ordered or made, and Loom's word on it, is yours: it never goes along as "what was said before"
// (0.54.2). `own` is set when it is said (loom-talk.js); older messages are judged by what they are.
const isOwn = (m) => m.own || !!m.noted || !!m.made || !!m.spoken?.startsWith?.('wait') || (m.who === 'me' && m.own !== false && !plainQuestion(m.text));
function ownTo(c, m) {
  if (m.ai || m.own === false) return false;   // own: false = you sent it to Claude yourself
  const i = c.msgs.indexOf(m);
  if (m.who === 'me') { const next = c.msgs[i + 1]; return isOwn(m) || !!(next && next.who !== 'me' && !next.ai && isOwn(next)); }
  const said = c.msgs.slice(0, i).findLast((x) => x.who === 'me');
  return isOwn(m) || (!!said && isOwn(said) && !c.msgs.slice(c.msgs.indexOf(said), i).some((x) => x.ai));
}
const beforeText = (list) => list.map((m) => `${m.who === 'me' ? 'Frage' : m.ai ? 'Claude' : 'Loom'}: ${m.text.slice(0, 1500)}`).join('\n\n').slice(-6000);

function settle(id, r) {
  if (!messageById(id)?.wait) return;   // another window was faster
  const { error, by, ...a } = r || { error: 'other' };
  if (error) editMessage(id, { wait: '', err: code(error), text: t(`claude.err.${code(error)}`), tried: Date.now() });
  else {
    editMessage(id, { wait: '', err: '', text: a.text, by: { provider: 'claude', model: a.model || by?.model || 'Claude' }, unsure: a.unsure, used: a.used, sources: a.sources, props: a.proposals });
    if (!document.querySelector('.loom-talk:not([hidden])')) toast(t('claude.answered'), 'ok', 5000);
  }
}
const picked = new Set();
const chatOf = (id) => allChats().find((c) => c.msgs.some((m) => m.id === id)) || null;

// What was asked stays on the message (`req`): question, cards, project, web, model, where you were, what was said before,
// the names of your pictures (their data lies beside the knowledge, claude-asks.js). So it can go out again at any time,
// also after a reload, and a follow-up knows what it follows.
function requestOf(m) {
  if (m.req) return m.req;
  // asked before this was kept: put together from what stands in the talk
  const c = chatOf(m.id);
  const mine = c?.msgs.slice(0, c.msgs.indexOf(m)).findLast((x) => x.who === 'me');
  const model = MODELS.find((x) => String(m.by?.model || '').toLowerCase().includes(x)) || 'sonnet';
  return { q: mine?.text || '', cards: (m.sent?.cards || []).map((x) => x.path), project: m.project || '', web: !!m.sent?.web, model, want: m.want || [], place: {}, before: m.sent?.before && mine ? beforeText(said(c, mine.id)) : '', pics: [], lost: m.sent?.pics || 0 };
}
async function keepPics(id, images) {
  const names = [];
  for (const [i, data] of images.entries()) { const name = `pic-${id}-${i}`; try { await keepPart(name, data); names.push(name); } catch (e) { console.warn('picture not kept', e); } }
  return names;
}
async function picsOf(names = []) {
  const out = [];
  for (const n of names) { const b = await partOf(n).catch(() => null); if (b) out.push(new TextDecoder().decode(b)); }
  return out;
}
let swept = false;
function sweepOnce() {
  if (swept) return;
  swept = true;
  // the pictures of a talk go with it
  setTimeout(() => sweepParts((name) => !name.startsWith('pic-') || !!messageById(name.slice(4).replace(/-\d+$/, ''))).catch(() => {}), 20000);
}

// sends what the message says, and puts the answer (or what went wrong) into it. The first time, again, or as a follow-up.
async function launch(id, images = null) {
  picked.add(id);
  sweepOnce();
  try {
    const m = messageById(id);
    const r = requestOf(m);
    const on = await stillThere(m.on || []);
    const now = await statesOf(on);
    const cards = [...new Set([...r.cards, ...now.cards])].map((p) => nodeByPath(p)).filter(Boolean);
    // the title of a note you are on goes along only with the note
    const place = r.place || {};
    const quiet = nodeByPath(place.path)?.type === 'note' && !cards.some((d) => d.path === place.path);
    const context = await contextOf({ place: quiet ? { ...place, title: '' } : place, project: r.project, cards });
    const pics = images || await picsOf(r.pics);
    if (pics.length < Math.max(r.pics?.length || 0, r.lost || 0)) toast(t('claude.retry.nopics'), 'info', 6000);
    const a = await ask('voice', { question: `${r.q}${m.follows || m.on?.length ? followNote(on) : ''}`, cards: cards.map((d) => d.path), extra: now.extra, on, context, before: r.before || '', model: r.model, web: r.web, want: r.want, images: pics, project: r.project, onJob: (job) => editMessage(id, { wait: job, job }) }, 'claude');
    settle(id, a);
  } catch (e) { console.warn('claude', e); settle(id, { error: 'other' }); }
}
// Again, as often as you like. When only the way to the Mac was lost, the job may be done there: then its answer is fetched
// and nothing is asked twice.
export async function retryClaude(id) {
  const m = messageById(id);
  if (!m?.err) return;
  const lostWay = m.err === 'helper' && m.job;
  editMessage(id, { err: '', text: '', wait: 'start', since: Date.now(), tries: (m.tries || 1) + 1 });
  picked.add(id);
  if (lostWay) {
    const job = await loadJob(m.job).catch(() => null);
    if (['queued', 'running', 'ready'].includes(job?.state)) { editMessage(id, { wait: m.job }); settle(id, await resumeTalk(m.job, { project: m.project || '', on: m.on || [] })); return; }
  }
  await launch(id);
}
// the same request, changed first: another question, fewer cards, another model
async function changeRequest(id) {
  const m = messageById(id);
  if (!m?.err) return;
  const r = requestOf(m);
  const cards = r.cards.map((p) => nodeByPath(p)).filter(Boolean);
  const own = (await picsOf(r.pics)).map((s) => new Blob([Uint8Array.from(atob(s), (x) => x.charCodeAt(0))]));
  const go = await askSheet({ question: r.q, cards, ticked: r.cards, project: r.project, want: r.want, before: m.sent?.before || (r.before ? 1 : 0), here: r.place?.path || '', photos: own, web: r.web, model: r.model });
  if (!go || !messageById(id)?.err) return;
  const c = chatOf(id);
  const mine = c.msgs.slice(0, c.msgs.findIndex((x) => x.id === id)).findLast((x) => x.who === 'me' && x.text === r.q);
  if (mine && go.question !== r.q && !mine.noted) editMessage(mine.id, { text: go.question });
  const pics = await keepPics(id, go.images);
  editMessage(id, {
    err: '', text: '', wait: 'start', since: Date.now(), tries: 1, job: '', project: go.project, by: { provider: 'claude', model: t(`claude.model.${go.model}`) },
    sent: { ...(m.sent || {}), ...sentOf({ ...go, talk: go.talk ? m.sent?.before || 1 : 0 }) },
    req: { ...r, q: go.question, cards: go.cards.map((d) => d.path), project: go.project, web: go.web, model: go.model, before: go.talk ? r.before : '', pics, lost: 0 },
  });
  await launch(id, go.images);
}
const sentOf = (go) => ({ cards: go.cards.map((d) => ({ path: d.path, title: nodeTitle(d) })), project: nodeByPath(go.project)?.title || '', before: go.talk, web: go.web, pics: go.images?.length || 0 });

// sheet: false only where you chose in the settings that Claude answers by itself
export async function askClaude({ chat, mine = '', question = '', found = [], place = {}, project = '', want = [], sheet = true, echo = true } = {}) {
  const c = chatById(chat);
  if (!c) return false;
  if (!sheet && await claudeReady()) return false;   // by itself only when it can; the chip stays
  const older = said(c, mine);
  let go = { question, cards: gather({ found, place, project }), project, web: false, model: modelFor({ question, want }), talk: older.length > 0 };
  if (sheet) go = await askSheet({ question, cards: go.cards, project, want, before: older.length, here: place.path || '', pictures: await picturesOn(go.cards) });
  else go.cards = go.cards.filter((d) => d.type !== 'note');   // by itself: never a note
  if (!go) return false;
  // 0.54.2: the question as it was sent stands in the talk, also when you changed it in the sheet
  if (echo || go.question !== question) addMessage(chat, { who: 'me', text: go.question, project: go.project, own: false });
  else if (sheet) { const asked = c.msgs.findLast((m) => m.who === 'me' && m.text === question); if (asked && !asked.noted) editMessage(asked.id, { own: false }); }
  await begin(chat, { q: go.question, cards: go.cards.map((d) => d.path), project: go.project, web: go.web, model: go.model, want, place: { kind: place.kind || '', path: place.path || '', title: place.title || '' }, before: go.talk ? beforeText(older) : '' },
    { sent: sentOf({ ...go, talk: go.talk ? older.length : 0 }), images: go.images || [] });
  return true;
}
async function begin(chat, req, { sent, images = [], ...rest }) {
  const id = addMessage(chat, { who: 'loom', ai: true, want: req.want, text: '', wait: 'start', by: { provider: 'claude', model: t(`claude.model.${req.model}`) }, sent, project: req.project, req, ...rest });
  picked.add(id);
  if (images.length) editMessage(id, { req: { ...req, pics: await keepPics(id, images), lost: images.length } });
  await launch(id, images.length ? images : null);
}

// ------------------------------------------------------------------ a follow-up
// an answer and what it followed, oldest first
function chainOf(m) {
  const out = [];
  for (let x = m; x && out.length < 20 && !out.includes(x); x = x.follows ? messageById(x.follows) : null) out.unshift(x);
  return out;
}
async function thingsOf(m) {
  const out = [];
  const add = (x) => { if (x && !out.some((y) => sameThing(x, y))) out.push(x); };
  for (const x of chainOf(m).reverse()) {
    for (const p of x.props || []) if (p.state === 'made') add(await refOf(p));
    for (const r of x.on || []) add(r);
  }
  return (await stillThere(out)).slice(0, 8);
}
const chainText = (m) => chainOf(m).map((x) => [`Frage: ${requestOf(x).q}`, x.text && !x.err ? `Claude: ${x.text.slice(0, 2500)}` : '', ...(x.props || []).map((p) => `Vorschlag (${p.kind}) "${nameOfProposal(p)}": ${p.state === 'made' ? 'angenommen' : p.state === 'dropped' ? 'verworfen' : `noch offen: ${JSON.stringify({ ...p, project: undefined }).slice(0, 2500)}`}`)].filter(Boolean).join('\n\n')).join('\n\n').slice(-14000);

// What a follow-up is about: an answer of Claude, or a thing (a query) → { msg, chat, things, title, goes }
export async function followOn({ msg = '', thing = null } = {}) {
  let m = msg ? messageById(msg) : null;
  if (thing && !m) {   // the last answer that made or changed it
    for (const c of allChats().filter((x) => !x.archived)) for (const x of c.msgs) {
      if (!x.ai || x.wait || x.err || (m && m.at >= x.at)) continue;
      if ((x.on || []).some((r) => sameThing(r, thing))) { m = x; continue; }
      for (const p of x.props || []) if (p.state === 'made') { const r = await refOf(p); if (r && sameThing(r, thing)) m = x; }
    }
  }
  const things = m ? await thingsOf(m) : [];
  if (thing && !things.some((x) => sameThing(x, thing))) things.unshift(thing);
  const r = m ? requestOf(m) : null;
  const cards = (r?.cards || []).filter((p) => nodeByPath(p) && !things.some((x) => x.path === p));
  const goes = [m ? t('claude.follow.talk') : '', ...things.map((x) => t(x.query ? 'claude.follow.query' : 'claude.follow.thing', { title: x.title })), cards.length ? t(cards.length === 1 ? 'claude.follow.cards1' : 'claude.follow.cards', { n: cards.length }) : '', r?.pics?.length ? t(r.pics.length === 1 ? 'claude.sent.pics1' : 'claude.sent.pics', { n: r.pics.length }) : '', r?.project ? t('claude.sent.project', { title: nodeByPath(r.project)?.title || '' }) : ''].filter(Boolean);
  return { msg: m?.id || '', chat: m ? chatOf(m.id)?.id || '' : '', things, title: thing?.title || things[0]?.title || shortTitle(r?.q || ''), goes: goes.join(' · ') };
}
// Your words go straight out: what goes along stood above the field while you wrote.
export async function followUp({ chat, text, on }) {
  const m = on.msg ? messageById(on.msg) : null;
  const r = m ? requestOf(m) : { cards: [], project: '', web: true, model: modelFor({ question: text, want: ['query'] }), place: {}, pics: [] };
  addMessage(chat, { who: 'me', text, project: r.project, own: false });
  const cards = r.cards.map((p) => nodeByPath(p)).filter(Boolean);
  const images = await picsOf(r.pics);
  await begin(chat, { q: text, cards: cards.map((d) => d.path), project: r.project, web: r.web, model: r.model, want: [], place: r.place || {}, before: m ? chainText(m) : '' },
    { sent: { ...sentOf({ cards, project: r.project, web: r.web, images, talk: 0 }), chain: !!m, things: on.things.map((x) => x.title) }, images, on: on.things, follows: on.msg });
}
// "Projekt aus Datei" leaves a word in the project's talk, so a follow-up has something to follow
export function noteSetup({ path, file, note = '', summary = '', model = '', web = true }) {
  return addMessage(currentChat(path).id, { who: 'loom', ai: true, text: `${t('claude.setup.done', { file })}${summary ? `\n\n${summary}` : ''}`, by: { provider: 'claude', model: model ? t(`claude.model.${model}`) : 'Claude' }, project: path,
    req: { q: `${t('claude.setup.asked', { file })}${note ? ` ${note}` : ''}`, cards: [], project: path, web, model: model || 'opus', want: [], place: { kind: 'project', path, title: nodeByPath(path)?.title || '' }, before: '', pics: [] } });
}

// an answer still waited for when the page was closed: fetched now (the job lies on the Mac)
export function pickUp(msgs) {
  sweepOnce();
  for (const m of msgs) {
    if (!m.wait || picked.has(m.id)) continue;
    if (m.wait === 'start') { if (Date.now() - (m.since || m.at) > 60000) { picked.add(m.id); setTimeout(() => settle(m.id, { error: 'gone' }), 0); } continue; }
    picked.add(m.id);
    resumeTalk(m.wait, { project: m.project || '', on: m.on || [] }).then((r) => settle(m.id, r));
  }
}

// ------------------------------------------------------------------ an answer
export function drawClaude(m, { go, onFollow = null }) {
  const box = h('div', { class: `talk-msg loom ai${m.wait ? ' waiting' : ''}` });
  const badge = h('div', { class: 'cd-badge' }, iconEl('sparkle'), h('b', { text: t('claude.badge') }), h('span', { text: m.by?.model || 'Claude' }));
  box.append(badge);
  if (m.wait) {
    box.append(h('p', { class: 'cd-wait' }, h('span', { class: 'cd-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { text: t('claude.waiting') }),
      m.wait !== 'start' ? h('button', { type: 'button', class: 'loom-chip', text: t('claude.stop'), onclick: () => cancelTalk(m.wait) }) : null));
    return box;
  }
  if (m.err) {
    const again = h('button', { type: 'button', class: 'loom-chip cd-retry', text: t('claude.retry'), onclick: () => { again.disabled = true; retryClaude(m.id); } });
    const when = m.tries > 1 && m.tried ? t('claude.retry.last', { n: m.tries, time: new Date(m.tried).toLocaleTimeString(getLang() === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) }) : t('claude.retry.kept');
    box.append(h('p', { class: 'talk-bubble', text: m.text }), m.err === 'old' ? h('p', { class: 'talk-rough' }, h('code', { text: 'cd ~/ToolLib/mac-helper && bash install.sh' })) : '',
      h('div', { class: 'talk-chips' }, again, h('button', { type: 'button', class: 'loom-chip cd-change', text: t('claude.retry.change'), onclick: () => changeRequest(m.id) })), h('span', { class: 'talk-rough', text: when }));
    return box;
  }
  if (m.text) box.append(h('div', { class: 'talk-bubble cd-text' }, md(m.text)));
  if (m.unsure) box.append(h('p', { class: 'cd-unsure' }, h('b', { text: `${t('claude.unsure')} ` }), inline(m.unsure, { onNodeLink })));
  if (m.sources?.length) box.append(h('ul', { class: 'cd-sources' }, ...m.sources.map((s) => sourceRow(s))));
  (m.props || []).forEach((p, i) => box.append(propRow(p, { go, onState: (patch) => editMessage(m.id, { props: (messageById(m.id)?.props || m.props).map((x, j) => (j === i ? { ...x, ...patch } : x)) }) })));
  if (onFollow) box.append(h('div', { class: 'talk-chips' }, h('button', { type: 'button', class: 'loom-chip cd-follow', text: t('claude.follow'), onclick: () => onFollow(m.id) })));
  if (m.sent) box.append(sentLine(m.sent));
  return box;
}
function sentLine(s) {
  const parts = [t('claude.sent.question')];
  if (s.chain) parts.push(t('claude.follow.talk'));
  for (const title of s.things || []) parts.push(t('claude.follow.thing', { title }));
  if (s.before) parts.push(t(s.before === 1 ? 'claude.ask.before1' : 'claude.ask.before', { n: s.before }));
  if (s.pics) parts.push(t(s.pics === 1 ? 'claude.sent.pics1' : 'claude.sent.pics', { n: s.pics }));
  if (s.project) parts.push(t('claude.sent.project', { title: s.project }));
  parts.push(t('claude.sent.names'));
  return h('details', { class: 'cd-sent' }, h('summary', { text: t(s.cards.length === 1 ? 'claude.sent1' : 'claude.sent', { n: s.cards.length }) }),
    h('p', { text: parts.join(' · ') }), s.cards.length ? h('ul', {}, ...s.cards.map((c) => h('li', {}, h('a', { href: nodeHref(c.path), text: c.title })))) : null, s.web ? h('p', { text: t('claude.sent.web') }) : null);
}
function sourceRow(s, state = null) {
  const name = s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title }) : h('span', { text: s.title });
  return h('li', {}, name, s.at ? h('small', { text: ` · ${s.at}` }) : null, h('small', { class: `cd-seen ${s.seen && s.url ? 'yes' : 'no'}`, text: t(s.seen && s.url ? 'claude.src.seen' : 'claude.src.memory') }), state);
}

// ------------------------------------------------------------------ proposals
const KIND_ICON = { card: 'blocks', calc: 'function', note: 'edit', append: 'edit', step: 'check', attach: 'link', section: 'blocks', thread: 'route', merge: 'route', link: 'link', query: 'search', works: 'bookmark' };
const what = (p) => (p.kind === 'card' ? t(`type.${p.type}`) : t(`claude.kind.${p.kind}`));
function headline(p) {
  const n = (p.cards || p.links || []).length;
  if (p.kind === 'attach') return t(n === 1 ? 'claude.cards1' : 'claude.cards', { n });
  if (p.kind === 'works' && !p.title) return t(p.works.length === 1 ? 'srcin.n1' : 'srcin.n', { n: p.works.length });
  return nameOfProposal(p) || t(`claude.kind.${p.kind}`);
}
export function propRow(p, { go, onState }) {
  const done = p.state === 'made' || p.state === 'dropped';
  const el = h('div', { class: `cd-prop${done ? ` ${p.state}` : ''}`, dataset: { kind: p.kind } }, iconEl(KIND_ICON[p.kind] || 'sparkle'),
    h('div', { class: 'cd-prop-text' }, h('span', { class: 'talk-kind', text: `${done ? '' : `${t(p.update ? 'claude.change' : 'claude.proposal')} · `}${what(p)}` }), h('b', {}, inline(headline(p))), p.why && !done ? h('span', { class: 'cd-why' }, inline(p.why)) : null));
  if (p.state === 'dropped') { el.append(h('span', { class: 'talk-rough', text: t('claude.dropped') })); return el; }
  if (p.state === 'made') { el.append(p.href ? h('a', { class: 'loom-chip', href: p.href, text: t('loom.chip.open') }) : h('span', { class: 'talk-rough', text: t('claude.made') })); return el; }
  el.append(h('button', { type: 'button', class: 'loom-chip cd-look', text: t('claude.look'), onclick: async () => {
    const r = await review(p);
    if (r === 'drop') { await onState({ state: 'dropped' }); return; }
    if (r) {
      // the full text now lives in your knowledge; the chat keeps what it was called and where it is
      try { await onState({ text: '', text_de: '', title: headline(r.p), title_de: '', state: 'made', update: r.p.update || null, ...(await accept(r.p, { go, onUndo: () => onState({ ...r.p, state: '', href: '' }) })) }); } catch (e) { console.warn('proposal', e); toast(t('create.failed'), 'error', 5000); }
    }
  } }));
  return el;
}
// does it, says so, offers Undo; → { href, ref }: where it is, and what a follow-up can change (claude-asks.js)
async function accept(p, { go, onUndo = null }) {
  const r = await applyProposal(p);
  if (r.kept) { const { sayKept } = await import('./source-import.js'); sayKept(r.kept); if (r.kept.failed && !r.kept.made.length && !r.kept.had.length) throw new Error('nothing kept'); return { href: r.href }; }
  if (r.query) {
    const { queueTask } = await import('./research-view.js');
    queueTask('collect', { query: r.query, fetch: r.renewed });
    if (location.hash === r.href) window.dispatchEvent(new HashChangeEvent('hashchange')); else go?.(r.href);
  }
  toast(t(p.update ? 'claude.changed' : 'claude.done', { what: what(p), title: r.label }), 'ok', 7000, r.undo ? { label: t('delete.undo'), run: async () => { const back = await r.undo(); if (back) await onUndo?.(); toast(t(back ? 'delete.undone' : 'claude.undo.late'), 'info', 5000); } } : null);
  return { href: r.href, ref: r.query ? { kind: 'query', query: r.query, title: r.label } : await refOf({ ...p, ref: null, href: r.href }) };
}

export async function review(p0) {
  const p = structuredClone(p0);
  if (p.kind === 'works') { const { openSourceImport } = await import('./source-import.js'); const r = await openSourceImport({ entries: p.works, project: p.project, claude: true, why: p.why }); return r?.picks ? { p: { ...p, picks: r.picks } } : r; }
  const lang = getLang();
  const body = h('div', { class: 'cd-review' }, h('p', { class: 'ai-badge' }, iconEl('sparkle'), h('span', { text: t('claude.review.badge') })), p.why ? h('p', { class: 'muted' }, inline(p.why)) : null);
  const input = (key, label) => { const i = h('input', { type: 'text', class: 'field', value: p[key] || '', dataset: { key } }); i.addEventListener('input', () => { p[key] = i.value.trim(); }); return h('label', { class: 'set-field' }, h('span', { class: 'field-label', text: label }), i); };
  if (p.kind !== 'attach' && p.kind !== 'append' && p.kind !== 'link') body.append(input('title', t(p.kind === 'card' ? 'claude.f.title_en' : 'claude.f.title')));
  if (p.kind === 'card') body.append(input('title_de', t('claude.f.title_de')));
  if (p.target) body.append(h('p', {}, h('b', { text: `${t(p.kind === 'append' ? 'claude.f.into' : 'claude.f.card')} ` }), h('a', { href: nodeHref(p.target), text: nodeTitle(nodeByPath(p.target)) })));
  // a follow-up changes what is there; you can have a new one instead
  if (p.update) {
    const thing = p.update;
    const fresh = h('input', { type: 'checkbox', class: 'cd-as-new' });
    fresh.addEventListener('change', () => { p.update = fresh.checked ? null : thing; });
    body.append(h('p', { class: 'cd-renews' }, h('span', { text: `${t('claude.change.what')} ` }), thing.path ? h('a', { href: nodeHref(thing.path), target: '_blank', text: thing.title }) : h('b', { text: thing.title })), h('label', { class: 'set-check' }, fresh, h('span', { text: t('claude.change.new') })));
  }
  const twin = twinOf(p);
  if (twin && twin.path !== p.update?.path) body.append(h('p', { class: 'cd-warn' }, h('span', { text: `${t('claude.w.twin')} ` }), h('a', { href: nodeHref(twin.path), target: '_blank', text: nodeTitle(twin) })));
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
      // by itself only on the four sites Claude may open as well; every other address on your tap (0.54.2)
      const st = h('small', { class: 'cd-check' });
      const look = () => { st.textContent = t('claude.src.checking'); checkSource(s).then((r) => { st.textContent = t(`claude.src.${r}`); st.classList.add(r); }); };
      if (s.url && /^https:\/\/(?:[\w-]+\.)?(?:ncatlab|arxiv|wikipedia)\.org\//i.test(s.url)) look();
      else if (s.url) st.append(h('button', { type: 'button', class: 'loom-chip', text: t('claude.src.check'), onclick: look }));
      return sourceRow(s, st);
    }))));
  }
  const warn = problemsOf(p);
  if (warn.length) body.append(h('ul', { class: 'cd-warns' }, ...warn.map((w) => h('li', { text: t(`claude.w.${w}`) }))));
  // where it goes
  if (['card', 'calc', 'note', 'attach'].includes(p.kind) && !p.update) {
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
  const v = await modal({ title: `${t(p.update ? 'claude.change' : 'claude.proposal')}: ${what(p)}`, wide: true, body, actions: [{ label: t('claude.drop'), value: 'drop' }, { label: t('claude.accept'), kind: 'primary', value: () => {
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
