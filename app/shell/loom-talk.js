// Talking with Loom (0.33.0): the second voice, reachable everywhere; it takes the place of the planned "work
// mode" (Arbeitsmodus, arbeitsmodus.md): one conversation instead of a mode of its own.
//
//   You speak (the microphone: the speech recognition of the browser; where it does not start, the dictation of the
//   keyboard) or type. Loom understands what you want (services/loom-mind.js) and does it: opens, searches, notes
//   (also "notier in ToolLib …" into another project), makes a card, researches, attaches, says the next step, goes
//   one level deeper or up again. A question gets the sentences of your own nodes that answer it, each with its source;
//   where nothing fits, Loom says so and offers to research.
//   "Laut denken" (0.53.0): everything you say goes into one running note (services/listen-note.js), shown above the
//   field; "Loom, …" is an order meanwhile, "fertig" ends it.
//   0.53.0: the conversation asks roles, not a model (services/loom-roles.js), and offers what fits the page you are on
//   (loom-place.js).
//
//   0.54.0: Claude can answer too (claude-ui.js): on the chip "Claude fragen" or, if you chose it, by itself after Loom's
//   own places; marked as AI, and what it wants to make comes as proposals.
//
//   talkPanel({ go })                      the conversation as an element
//   openTalk({ go }) / toggleTalk({ go })  the panel docked on the right (Mac) or over the page (iPhone); Alt+T
//   sendToLoom(text, { go })               what the Loom widget on Heute hands over
//
// The conversations are kept on this device; nothing leaves the device. 0.37.0: several chats per topic
// (services/chats.js): a project's chat answers from that project's knowledge, from everything only when you say so
// (the chip "Im ganzen Wissen", or the chat's menu); a chat can be renamed, saved as a note, card or page, archived
// and deleted (with Undo).
// For Python readers: respond() is a dispatcher (like a dict of handlers keyed by intent); every handler returns the
// message Loom answers with, which is stored and drawn.
import { h, toast, actionSheet, loadPref, savePref, confirmDialog, promptDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { nodeByPath, nodeBySlug, onIndexChange, searchNodes } from '../services/search.js';
import { capture, loadNote, noteTitle } from '../services/notes.js';
import { connect, disconnect, neighbourhood, relationsOf } from '../services/relations.js';
import { around } from '../services/next-cards.js';
import { endLearn, goLearn, learning, nextLearn, questionFor, startLearn } from '../services/together.js';
import { localize, parseNode, readNodeText } from '../services/nodes.js';
import { firstFormula } from '../services/library-store.js';
import { nlabPages } from '../services/research.js';
import { addToProject, focusPath, loadProject, nextUp, placeItem, projects, projectsWith, sectionsOf } from '../services/projects.js';
import { createCard } from '../services/reader-cards.js';
import { nodeFor, openFor, plainQuestion, spokenOrder, suggestions } from '../services/loom-mind.js';
import { answersLater, ask } from '../services/loom-roles.js';
import { askClaude, claudeThere, drawClaude, followOn, followUp, pickTask, pickUp } from './claude-ui.js';
import { addLine, continueNote, fileRunning, heardAs, listening, newNote, onListenChange, runningNote, setListening } from '../services/listen-note.js';
import { pageProject, placeHere } from './loom-place.js';
import { addFind, diveInto, hereOf } from '../services/dive.js';
import { loomSuggest } from './settings/loom.js';
import { nodeHref, nodeTitle, typeLabel } from './node-view.js';
import { typeset } from './math.js';
import { inline } from './markdown.js';
import { loomMark } from './loom.js';
import { photoButton, imageLine } from './photo.js';
import { MODULES } from './modules.js';
import { SPEECH_LANGS, speechLang, setSpeechLang, record, isSilent, writeDown, vocabulary, keepForMac, wavOf, drain, loadHere, learnWords, liveEngine, liveWriter, warmUp, activeEngine, AUTO_SECONDS, MAX_SECONDS, INSTANT_SECONDS, RATE, resample, instantOn, instantWriter, instantFailed, preciseOnMac, instantAgain, instantAvailable, instantProven, LATE_SECONDS, soon, worthAgain, readAgain, silentKey, goneDeaf, recognitionDeaf, speechEngine } from '../services/speech.js';
import { hasHelper as hasHelperNow } from '../services/research.js';
import { saveNote } from '../services/notes.js';
import { dropDraft, readDraft, writeDraft } from '../services/drafts.js';
import { leftTakes } from '../services/takes.js';
import { addMessage, archiveChat, archivedChats, chatById, chatMarkdown, chatTitle, currentChat, deleteChat, editMessage, markSaved, newChat, onChatsChange, openChats, renameChat, selectChat, setWide } from '../services/chats.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const slugOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
// the language Loom listens in, recording and writing down: services/speech.js (0.33.4)
export { SPEECH_LANGS, speechLang } from '../services/speech.js';

// ------------------------------------------------------------------ where you are (the project and the card deep in it)
let placeHint = { project: '', at: 0 };
export function setTalkPlace(project) { placeHint = { project: project || '', at: Date.now() }; }
// 0.40.4: where the talk puts what you say: null = as before (the project page you are on, else the one in focus);
// a project path = always there; '' = general (inbox, no project). Chosen with the chip in the talk's head.
let talkTarget = null;
export function setTalkTarget(v) { talkTarget = v; }
export const talkTargetNow = () => talkTarget;
function placeNow() {
  if (talkTarget === '') return { project: '', node: '', general: true };
  if (talkTarget && nodeByPath(talkTarget)) return { project: talkTarget, node: hereOf(talkTarget) };
  let project = pageProject();
  if (!project && placeHint.project && nodeByPath(placeHint.project)) project = placeHint.project;
  if (!project) project = focusPath() && nodeByPath(focusPath()) ? focusPath() : '';
  return { project, node: project ? hereOf(project) : '' };
}

// Where the running note goes (0.53.0): the project you chose or whose page you are on, else the inbox; never quietly
// the project in focus.
const listenProject = () => (talkTarget === '' ? '' : talkTarget && nodeByPath(talkTarget) ? talkTarget : pageProject());

// ------------------------------------------------------------------ the conversations on this device (0.37.0)
const panels = new Set();
const redrawAll = () => { for (const p of [...panels]) { if (p.isConnected) p.redraw(); else panels.delete(p); } };
onChatsChange(redrawAll);
onListenChange(redrawAll);
// a line into a chat (by default the current one) → its id
const push = (msg, chat = '') => addMessage(chat || currentChat().id, msg);
// a message written down roughly first, precisely later (0.33.4); found in whichever chat it is
const editMsg = (id, patch) => editMessage(id, patch);
const topicName = (path) => { const d = nodeByPath(path); return d ? nodeTitle(d) : ''; };
const nameOf = (c) => chatTitle(c, { topicName, general: t('loom.chat.general') });

// What a project's chat answers from (0.37.0): the project, what it holds, and what that is linked with (two steps,
// not on through conventions and other projects, which would reach almost everything).
export function projectScope(path) {
  const d = nodeByPath(path);
  if (!d) return null;
  const { nodes } = neighbourhood(d.slug, { depth: 2, max: 800, through: (slug) => { const n = nodeBySlug(slug); return !!n && !['convention', 'project'].includes(n.type); } });
  return new Set([...nodes.keys(), ...(Array.isArray(d.links) ? d.links : [])]);
}
const scopeOf = (c) => (c && c.topic && !c.wide && nodeByPath(c.topic) ? projectScope(c.topic) : null);
// The Mac writes down what waited (0.33.4): the precise text replaces the quick one, in the conversation and in the
// note it became; a voice message that waited becomes a note now, where you spoke it.
async function applyPrecise(item, text) {
  if (!text) { if (item.msg) editMsg(item.msg, { spoken: 'mac' }); return; }
  if (item.rough) {
    if (item.msg) editMsg(item.msg, { text, spoken: 'mac' });
    if (item.note) {
      const n = await loadNote(item.note).catch(() => null);
      if (n && n.text.includes(item.rough)) await saveNote(item.note, n.text.replace(item.rough, text), n.text);
    }
    return;
  }
  const path = await capture(text, { project: item.project || '' });
  if (item.msg) editMsg(item.msg, { text, spoken: 'mac', made: { label: text.slice(0, 60), href: nodeHref(path) } });
}
export const writeWaiting = () => drain(applyPrecise);
// whenever the Mac may be in reach again: on start, when the page comes back, online again, every five minutes
let drainTimer = 0;
function drainSoon(ms = 3000) {
  clearTimeout(drainTimer);
  drainTimer = setTimeout(async () => {
    const n = await writeWaiting().catch(() => 0);
    if (n) toast(t('loom.voice.done', { n }), 'ok', 5000);
  }, ms);
}
if (typeof window !== 'undefined' && new URLSearchParams(location.search).get('side') !== '1') {
  window.addEventListener('online', () => drainSoon());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') drainSoon(); });
  setInterval(() => drainSoon(0), 5 * 60 * 1000);
  setTimeout(() => rescue().catch((e) => console.warn('speech: rescue', e)).finally(() => drainSoon(2000)), 6000);
}

// 30.12.: a recording Loom was closed in (the phone does that in the background): written down now, as a note in the
// inbox, or it waits for the Mac like a voice message. It is only taken out of takes.js once it is safe elsewhere.
async function rescue() {
  let n = 0;
  for (const x of await leftTakes()) {
    const pcm = await resample(x.pcm, x.rate);
    if (!isSilent(pcm)) {
      const { project = '', prompt = '', lang = speechLang().slice(0, 2) } = x.meta;
      const res = await writeDown(pcm, { lang, prompt });
      if (res.text) await capture(res.text, { inbox: true });
      else await keepForMac({ wav: wavOf(pcm), lang, prompt, rough: '', msg: '', note: '', project, seconds: pcm.length / RATE });
      n += 1;
    }
    await x.drop();
  }
  if (n) toast(t('loom.voice.rescued', { n }), 'info', 12000);
}

let lastMade = '';   // the note or card Loom made last: "als Karte", "häng das an …" mean it

// ------------------------------------------------------------------ what Loom does
async function noteHere(text, { project = '' } = {}) {
  const place = placeNow();
  const into = project || place.project;
  const path = await capture(text, { project: into, inbox: !into && !!place.general });
  lastMade = path;
  // deep in a card: the note hangs on it and is a find to take along
  if (place.node && into === place.project) { await connect(slugOf(path), slugOf(place.node)).catch(() => false); addFind(into, path); }
  const p = into ? nodeByPath(into) : null;
  const chips = [{ label: t('loom.chip.card'), act: 'card', arg: path }];
  if (into) chips.push({ label: t('loom.chip.attach'), act: 'attach', arg: path });
  if (place.node) chips.push({ label: t('loom.chip.deeper'), act: 'deeper', arg: place.node });
  return { text: p ? t('loom.noted.in', { title: p.title }) : t('loom.noted.inbox'), made: { label: noteTitle(text).slice(0, 60), href: nodeHref(path) }, chips, project: into };
}

// A note on the card, paper or page you look at ("Notiz dazu"): an ordinary note, linked with it
async function noteOnto(text, path) {
  const r = await noteHere(text);
  const d = nodeByPath(path);
  if (d) await connect(slugOf(lastMade), d.slug).catch(() => false);
  return { ...r, text: d ? `${r.text} ${t('loom.onto.done', { title: nodeTitle(d) })}` : r.text };
}

async function cardFrom(text, { fromNote = '' } = {}) {
  const { cardDialog } = await import('./card-dialog.js');
  const values = await cardDialog({ text });
  if (!values) return { text: t('loom.card.later') };
  const made = await createCard({ ...values, fromTool: 'loom', section: '', work: null, clipSlug: '' });
  lastMade = made;
  const place = placeNow();
  if (fromNote) {
    await connect(slugOf(fromNote), slugOf(made)).catch(() => false);
    const note = nodeByPath(fromNote);
    for (const p of note ? projectsWith(note.slug) : []) await addToProject(p.path, [slugOf(made)]);
  } else if (place.project) await addToProject(place.project, [slugOf(made)]);
  if (place.node) { await connect(slugOf(made), slugOf(place.node)).catch(() => false); addFind(place.project, made); }
  return { text: t('loom.card.made', { title: values.title }), made: { label: values.title, href: nodeHref(made) }, chips: [{ label: t('loom.chip.open'), act: 'open', arg: made }] };
}

// the tools by the names you would say, in German and English (the names in strings.json, and a few more)
const TOOL_WORDS = {
  projects: 'projekte projekt projects project', shelf: 'bibliothek library regal shelf bücher', net: 'netz network graph netzwerk',
  scraper: 'recherche research suche papers webscraper', formulary: 'formelsammlung formeln formulary formulas karten',
  cheatsheet: 'spickzettel snippets cheatsheet', kobra: 'kobra code editor python', kladde: 'kladde handschrift notizbuch handwriting',
};
function toolFor(words) {
  const w = String(words).toLowerCase().replace(/^(?:die|der|das|den|the|my|meine?n?)\s+/, '').trim();
  if (/^(heute|today|start)$/.test(w)) return { id: 'home', href: '#/home', name: t('nav.home') };
  if (/^(einstellungen|settings)$/.test(w)) return { id: 'settings', href: '#/settings', name: w };
  if (/^(schreiben|write|seiten|pages)$/.test(w)) return { id: 'write', href: '#/m/library', name: w };
  for (const m of MODULES) {
    if (m.planned) continue;
    const names = [m.id, t(`module.${m.id}.name`), ...(TOOL_WORDS[m.id] || '').split(' '), ...(m.keys || '').split(' ')].map((x) => String(x).toLowerCase()).filter(Boolean);
    if (names.some((n) => n === w)) return { id: m.id, href: m.href || `#/m/${m.id}`, name: t(`module.${m.id}.name`) };
  }
  return null;
}

function itemsOf(list) {
  const lang = getLang();
  return list.map((x) => ({ path: x.d.path, title: nodeTitle(x.d, lang), type: x.d.type, quote: x.quote || '', tex: x.tex || '', verified: x.d.checked !== 'no' }));
}

const madeOf = (path) => { const d = nodeByPath(path); return d ? { made: { label: d.title.slice(0, 60), href: nodeHref(path) }, chips: [{ label: t('loom.chip.card'), act: 'card', arg: path }] } : {}; };
// Thinking aloud: one more line of the running note; Loom does not answer (the note stands above the field)
async function thought(text) {
  const place = placeNow();
  const { path, started } = await addLine(text, { project: listenProject() });
  lastMade = path;
  // begun deep in a card: the note hangs on it and is a find to take along, like a single note
  const project = runningNote()?.project || '';
  if (started && place.node && project && project === place.project) { await connect(slugOf(path), slugOf(place.node)).catch(() => false); addFind(project, path); }
  return { silent: true, note: path, project };
}

export async function respond(raw, { go, within = null }) {
  let text = String(raw || '').trim();
  if (listening()) {
    const heard = heardAs(text);
    if (heard.kind === 'done') { const r = runningNote(); setListening(false); return r ? { text: t('loom.run.done'), ...madeOf(r.path) } : { text: t('loom.aloud.off') }; }
    if (heard.kind === 'next') { newNote(); return { text: t('loom.run.next') }; }
    if (heard.kind === 'line') return thought(heard.text);
    text = heard.text;
  }
  const u = await ask('guide', { text, place: placeHere() });
  const place = placeNow();
  const lang = getLang();
  switch (u.intent) {
    case 'open': {
      const tool = toolFor(u.arg);
      if (tool) { go(tool.href); return { text: t('loom.opened', { title: tool.name }), went: true }; }
      const { sure: d, maybe } = openFor(u.arg);
      if (!d && maybe.length) return { text: t('loom.open.which', { q: u.arg }), items: itemsOf(maybe.map((x) => ({ d: x }))) };
      if (!d) return { text: t('loom.notFound', { q: u.arg }), chips: [{ label: t('loom.chip.research'), act: 'research', arg: u.arg }] };
      go(nodeHref(d.path));
      return { text: t('loom.opened', { title: nodeTitle(d, lang) }), went: true };
    }
    case 'search': {
      const hits = searchNodes(u.arg, { limit: 5 });
      if (!hits.length) return { text: t('loom.notFound', { q: u.arg }), chips: [{ label: t('loom.chip.research'), act: 'research', arg: u.arg }] };
      return { text: t('loom.found', { n: hits.length, q: u.arg }), items: itemsOf(hits.map((d) => ({ d, quote: d.lead?.[lang] || d.lead?.en || '' }))) };
    }
    case 'note': {
      if (!u.arg) return { text: t('loom.note.what') };
      return noteHere(u.arg, { project: u.target?.path || '', go });
    }
    case 'card': {
      if (u.arg) return cardFrom(u.arg);
      if (lastMade && nodeByPath(lastMade)?.type === 'note') { const n = await loadNote(lastMade).catch(() => null); return cardFrom(n?.text || '', { fromNote: lastMade }); }
      return cardFrom('');
    }
    case 'research': {
      const { queueSearch } = await import('./research-view.js');
      queueSearch(u.arg);
      go('#/m/scraper');
      return { text: t('loom.research', { q: u.arg }), went: true };
    }
    case 'collect': {
      // 0.35.0: opens "Daten sammeln" with what you said as the title of a new query
      const { queueTask } = await import('./research-view.js');
      queueTask('collect', { title: u.arg || ' ' });
      go('#/m/scraper');
      return { text: u.arg ? t('loom.collect.open', { q: u.arg }) : t('loom.collect.empty'), went: true };
    }
    case 'attach': return attachTo(lastMade, u.arg);
    case 'next': {
      const p = place.project ? await loadProject(place.project).catch(() => null) : null;
      const step = p ? nextUp(p.steps) : null;
      if (!p) return { text: t('loom.next.noProject') };
      if (!step) return { text: t('loom.next.none', { title: p.title }), chips: [{ label: t('loom.chip.open'), act: 'open', arg: p.path }] };
      return { text: t('loom.next', { title: p.title, step: step.text }), chips: [{ label: t('loom.chip.go'), act: 'open', arg: p.path }] };
    }
    case 'surface':
      window.dispatchEvent(new CustomEvent('loom:surface', { detail: place.project }));
      return { text: place.node ? t('loom.surfaced') : t('loom.surface.top') };
    case 'deeper': {
      if (!place.project) return { text: t('loom.next.noProject') };
      const d = u.arg ? nodeFor(u.arg) : null;
      if (!d) return { text: t('loom.deeper.which') };
      diveInto(place.project, d.path);
      go(nodeHref(place.project));
      return { text: t('loom.deeper', { title: nodeTitle(d, lang) }), went: true };
    }
    case 'ask': return answer(text, { lang, within });
    default: {
      const a = await answer(text, { lang, quiet: true, within });
      if (a.items?.length || a.chips?.[0]?.act === 'wide') return a;
      return { text: t('loom.say.what'), chips: [{ label: t('loom.chip.note'), act: 'note', arg: text }, { label: t('loom.chip.research'), act: 'research', arg: text }] };
    }
  }
}

async function answer(question, { lang, quiet = false, within = null, except = '' }) {
  const place = placeHere();
  const { found: all = [], query = '', outside = 0, by } = await ask('search', { question, lang, within, place }) || {};
  const found = all.filter((x) => x.d.path !== except);
  const claude = claudeThere() ? [{ label: t('claude.chip'), act: 'claude', arg: question, found: found.map((x) => x.d.path) }] : [];
  // 0.37.0: more outside the project → one chip asks across everything, for this question only
  const wide = within && outside ? [{ label: t('loom.chip.wide', { n: outside }), act: 'wide', arg: question }] : [];
  if (!found.length) {
    if (wide.length) return { text: t('loom.answer.noneHere'), chips: [...claude, ...wide, { label: t('loom.chip.note'), act: 'note', arg: question }] };
    return { text: quiet ? t('loom.say.what') : t('loom.answer.none'), chips: [...claude, { label: t('loom.chip.nlab'), act: 'nlab', arg: query || question }, { label: t('loom.chip.research'), act: 'research', arg: query || question }, { label: t('loom.chip.note'), act: 'note', arg: question }] };
  }
  // a voice that takes long comes afterwards as a message of its own (send)
  const voice = answersLater() ? null : await ask('voice', { question, found, lang, place });
  return { text: voice?.text || (found.length === 1 ? t('loom.answer.one') : t('loom.answer.some', { n: found.length })), by: voice?.by || by, items: itemsOf(found), ...(claude.length || wide.length ? { chips: [...claude, ...wide] } : {}) };
}

async function attachTo(path, words = '') {
  if (!path || !nodeByPath(path)) return { text: t('loom.attach.nothing') };
  const place = placeNow();
  // a section of the project ("an Kapitel 2"), otherwise a node ("an die Karte Spektralfluss")
  if (place.project) {
    const p = await loadProject(place.project).catch(() => null);
    const want = String(words).toLowerCase().trim();
    const { sectionTitle } = await import('./project-board.js');
    const secs = p ? sectionsOf(p) : [];
    let s = want ? secs.find((x) => sectionTitle(x).toLowerCase() === want || sectionTitle(x).toLowerCase().startsWith(want)) : null;
    if (!s && !want && secs.length) {
      const pick = await actionSheet(t('loom.attach.where'), secs.map((x) => ({ label: sectionTitle(x), value: x.id, icon: 'blocks' })));
      s = secs.find((x) => x.id === pick) || null;
      if (!s) return { text: t('loom.card.later') };
    }
    if (s) {
      await addToProject(place.project, [slugOf(path)]);
      await placeItem(place.project, slugOf(path), s.id, -1);
      return { text: t('loom.attached', { title: sectionTitle(s) }) };
    }
  }
  const d = nodeFor(words);
  if (!d) return { text: t('loom.notFound', { q: words }) };
  await connect(slugOf(path), d.slug);
  return { text: t('loom.attached', { title: nodeTitle(d) }) };
}

// What hangs on a card: what it points to and what points to it, each once
function linkedWith(path) {
  const d = nodeByPath(path);
  if (!d) return null;
  const { out, in: into, projects: held } = relationsOf(d.slug);
  const list = [...new Map([...out, ...into].map((x) => x.d).concat(held).filter(Boolean).map((x) => [x.path, x])).values()];
  return { text: t('loom.linked', { n: list.length, title: nodeTitle(d) }), items: itemsOf(list.slice(0, 6).map((x) => ({ d: x, quote: '' }))) };
}

// What comes before a card and after it, and what it needs that no card gives (0.55.1)
function aroundOf(path) {
  const d = nodeByPath(path);
  if (!d) return null;
  const { before, after, missing } = around(d);
  const row = (key) => (x) => ({ d: x.d, quote: x.sure ? t(`around.${key}.sure`) : t(`around.${key}`, { why: x.why }) });
  const list = [...before.slice(0, 3).map(row('before')), ...after.slice(0, 3).map(row('after'))];
  const near = [...before.slice(0, 3).map((x) => [x, d.slug, x.d.slug]), ...after.slice(0, 3).map((x) => [x, x.d.slug, d.slug])].filter(([x]) => !x.sure);
  const linked = new Set([...relationsOf(d.slug).out, ...relationsOf(d.slug).in].map((x) => x.d?.slug));
  return {
    text: [t(list.length ? 'around.text' : 'around.none', { title: nodeTitle(d) }), missing.length ? t('around.missing', { list: missing.slice(0, 4).join('; ') }) : ''].filter(Boolean).join('\n'),
    items: itemsOf(list),
    chips: [...near.filter(([x]) => !linked.has(x.d.slug)).slice(0, 2).map(([x, from, to]) => ({ label: t('loom.chip.tie', { title: nodeTitle(x.d) }), act: 'tie', arg: [from, to] })),
      ...(missing.length ? [{ label: t('loom.chip.research'), act: 'research', arg: missing[0] }] : [])],
  };
}
async function tie([from, to]) {
  if (!nodeBySlug(from) || !nodeBySlug(to)) return { text: t('loom.attach.nothing') };
  await connect(from, to);
  toast(t('around.tied', { a: nodeTitle(nodeBySlug(from)), b: nodeTitle(nodeBySlug(to)) }), 'ok', 7000, { label: t('delete.undo'), run: () => disconnect(from, to) });
  return null;
}
// The nLab, only on a tap: its titles are compared on this device; your question itself is not sent
async function nlabFor(q) {
  const known = searchNodes(q, { limit: 1 })[0];
  const seen = new Map();
  for (const x of new Set([q, known && known.title].filter(Boolean))) for (const p of await nlabPages(x, { limit: 5 })) { const v = p.versions?.[0]?.url || p.url; if (v) seen.set(v, { title: p.title, url: v }); }
  const pages = [...seen.values()].slice(0, 5);
  return { text: t(pages.length ? 'loom.nlab.found' : 'loom.nlab.none', { q }), pages, chips: [{ label: t('loom.chip.research'), act: 'research', arg: q }] };
}

// ------------------------------------------------------------------ going through a card together (0.55.1, together.js)
const learnEnd = () => ({ label: t('learn.end'), act: 'learnEnd' });
function learnAsk(slug, chat, { first = false } = {}) {
  const d = nodeBySlug(slug);
  if (!d) return null;
  const s = learning(chat);
  const q = questionFor(d, getLang());
  const start = first && s ? `${t(s.route.length === 1 ? 'learn.start1' : 'learn.start', { n: s.route.length })}\n` : '';
  return { text: `${start}${t('learn.at', { title: nodeTitle(d) })} ${t(q.key, q.args)}`, chips: [{ label: t('learn.show'), act: 'learnShow', arg: slug }, learnEnd()] };
}
// what the card says, beside what you said; Loom gives no marks
async function learnShow(slug, chat, said = '') {
  const d = nodeBySlug(slug);
  if (!d) return null;
  const lang = getLang();
  let body = '';
  try { body = localize(parseNode(await readNodeText(d.path), d.path).body, lang); } catch { /* the card is not on this device */ }
  const lead = body.replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/^#+\s.*$/gm, '').split(/\n\s*\n/).map((x) => x.replace(/\s+/g, ' ').trim()).find((x) => x.length > 12)?.replace(/\s*:$/, '.') || d.lead?.[lang] || d.lead?.en || '';   // the formula it leads to stands above it
  const notes = relationsOf(d.slug).in.map((x) => x.d).filter((x) => x?.type === 'note').slice(0, 2);
  const next = nextLearn(chat);
  return {
    text: [t(said ? 'learn.compare' : 'learn.card'), d.checked === 'no' ? t('learn.unchecked') : '', notes.length ? t('learn.notes') : ''].filter(Boolean).join(' '),
    items: [...itemsOf([{ d, quote: lead, tex: firstFormula(body) || '' }]), ...itemsOf(notes.map((n) => ({ d: n, quote: n.lead?.[lang] || n.lead?.en || '' })))],
    chips: [said ? { label: t('learn.keep'), act: 'learnKeep', arg: d.path, said } : null,
      claudeThere() ? { label: t(said ? 'learn.claude' : 'claude.chip'), act: 'claude', arg: t(said ? 'learn.claude.say' : 'learn.claude.open', { title: nodeTitle(d), said }), found: [d.path], echo: true } : null,
      next ? { label: t('learn.next', { title: nodeTitle(nodeBySlug(next)) }), act: 'learnGo', arg: next } : null, learnEnd()].filter(Boolean),
  };
}
const learnStop = (chat) => { const n = endLearn(chat); return { text: t(n === 1 ? 'learn.done1' : 'learn.done', { n }) }; };
// what you say while a round is on: a thought about the card. Orders and questions go on as always.
async function learnReply(text, chat, other) {
  const s = learning(chat);
  const word = text.toLowerCase().replace(/[.!]+$/, '').trim();
  if (/^(genug|stopp?|fertig|schluss|enough|stop|done)$/.test(word)) return learnStop(chat);
  if (/^(weiter|nächste(?: karte)?|next(?: card)?|go on)$/.test(word)) { const next = nextLearn(chat); return next ? learnAsk(goLearn(chat, next), chat) : learnStop(chat); }
  const u = await ask('guide', { text, place: placeHere() });
  if (/\?\s*$/.test(text) || !['say', 'ask'].includes(u.intent)) return other();
  return { ...(await learnShow(s.route[s.i], chat, text)), own: true };
}

// the project a page belongs to: the one in focus when it holds it too
const heldBy = (path) => { const list = path ? projectsWith(slugOf(path)) : []; return (list.find((p) => p.path === focusPath()) || list[0])?.path || ''; };
// Claude, from a chip, from the page you are on or from "Daten sammeln"
function claudeOn({ chat, question = '', found = [], ...rest }) {
  const c = chatById(chat);
  const place = placeHere();
  const project = place.kind === 'project' ? place.path : c?.topic && nodeByPath(c.topic) ? c.topic : pageProject() || heldBy(place.path);
  return askClaude({ chat, question, found: found.map((path) => ({ path })), place, project, mine: rest.echo === false ? c?.msgs.findLast((m) => m.who === 'me')?.id : '', ...rest });
}
export async function askClaudeHere({ go, question = '', want = [] }) { openTalk({ go, focus: false }); await claudeOn({ chat: currentChat().id, question, want }); }
// a follow-up to Claude about something that is there (a query): in the talk where it was set up, else in the current one
export async function followHere({ go, thing }) {
  const on = await followOn({ thing });
  if (on.chat) pick(on.chat);
  openTalk({ go, focus: false }).follow({ ...on, chat: chatHere().id });
}

async function runChip(c, { go, chat = '' }) {
  try {
    // a chip that leads somewhere: on the phone the conversation steps down to the lower half, so you see where
    // you are and can go on talking (0.33.1)
    if (c.act === 'open') { go(String(c.arg).startsWith('#') ? c.arg : nodeHref(c.arg)); peekTalk(); return; }
    if (c.act === 'research') { const { queueSearch } = await import('./research-view.js'); queueSearch(c.arg); go('#/m/scraper'); peekTalk(); return; }
    if (c.act === 'deeper') { const place = placeNow(); if (place.project) { diveInto(place.project, c.arg); go(nodeHref(place.project)); peekTalk(); } return; }
    if (c.act === 'claude') { await claudeOn({ chat: chat || currentChat().id, question: c.arg, found: c.found, echo: !!c.echo }); return; }
    let reply = null;
    if (c.act === 'note') reply = await noteHere(c.arg, { go });
    else if (c.act === 'card') { const n = await loadNote(c.arg).catch(() => null); reply = await cardFrom(n?.text || '', { fromNote: c.arg }); }
    else if (c.act === 'attach') reply = await attachTo(c.arg);
    else if (c.act === 'wide') reply = await answer(c.arg, { lang: getLang() });
    else if (c.act === 'known') reply = await answer(c.arg, { lang: getLang(), except: placeHere().path });
    else if (c.act === 'linked') reply = linkedWith(c.arg);
    else if (c.act === 'around') reply = aroundOf(c.arg);
    else if (c.act === 'tie') reply = await tie(c.arg);
    else if (c.act === 'nlab') { try { reply = await nlabFor(c.arg); } catch (e) { console.warn('nLab', e); reply = { text: t('loom.nlab.away'), chips: [{ label: t('loom.chip.research'), act: 'research', arg: c.arg }] }; } }
    else if (c.act === 'learn') { const id = chat || currentChat().id; reply = learnAsk(startLearn(id, slugOf(c.arg)), id, { first: true }); }
    else if (c.act === 'learnGo') { const id = chat || currentChat().id; reply = learnAsk(goLearn(id, c.arg), id); }
    else if (c.act === 'learnShow') reply = await learnShow(c.arg, chat || currentChat().id);
    else if (c.act === 'learnKeep') reply = await noteOnto(c.said, c.arg);
    else if (c.act === 'learnEnd') reply = learnStop(chat || currentChat().id);
    if (reply) push({ who: 'loom', project: placeNow().project, ...reply }, chat);
  } catch (e) { console.warn('Loom', e); toast(t('create.failed'), 'error', 5000); }
}

// ------------------------------------------------------------------ the chats (0.37.0)
const when = (at) => {
  const d = new Date(at);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(getLang(), { day: 'numeric', month: 'short' });
};
const chatItem = (c, now) => ({ label: nameOf(c), detail: `${c.topic ? topicName(c.topic) || c.topic : t('loom.chat.general')} · ${when(c.at)}${c.wide ? ` · ${t('loom.chat.scope.wide')}` : ''}`, icon: c.id === now ? 'check' : 'comment', value: c.id });
// The chat shown (0.48.1.1, ENTE 15.12.: one Loom; on a project's page that project's chat, anywhere else the general
// one). 0.53.0: a chat you pick from the list is shown until you go to another page (before, picking a project's chat on
// Heute changed nothing).
let picked = { id: '', hash: '' };
function pick(id) { picked = { id, hash: location.hash }; selectChat(id); }
function chatHere() {
  const c = picked.hash === location.hash ? chatById(picked.id) : null;
  return c && !c.archived ? c : currentChat(pageProject());
}
// The list of chats, a new one, the archive.
export async function switchChat() {
  const now = chatHere().id;
  const list = openChats().slice(0, 14);
  const here = placeNow().project;
  const items = list.map((c) => chatItem(c, now));
  items.push('-');
  if (here) items.push({ label: t('loom.chat.newIn', { title: topicName(here) || here }), icon: 'plus', value: 'new:here' });
  items.push({ label: t(here ? 'loom.chat.newGeneral' : 'loom.chat.new'), icon: 'plus', value: 'new:general' });
  const arch = archivedChats();
  if (arch.length) items.push({ label: t('loom.chat.archive', { n: arch.length }), icon: 'history', value: 'archive' });
  const v = await actionSheet(t('loom.chat.chats'), items);
  if (!v) return;
  if (v === 'archive') { await showArchive(); return; }
  pick(v === 'new:here' ? newChat(here).id : v === 'new:general' ? newChat('').id : v);
}
async function showArchive() {
  const id = await actionSheet(t('loom.chat.archived'), archivedChats().slice(0, 30).map((c) => chatItem(c, '')));
  if (!id) return;
  const c = chatById(id);
  if (!c) return;
  const v = await actionSheet(nameOf(c), [{ label: t('loom.chat.restore'), icon: 'undo', value: 'back' }, { label: t('loom.chat.delete'), icon: 'trash', value: 'delete', danger: true }]);
  if (v === 'back') { archiveChat(id, false); pick(id); toast(t('loom.chat.restored'), 'ok'); }
  if (v === 'delete') await dropChat(c);
}
async function dropChat(c) {
  if (c.msgs.length > 2 && !(await confirmDialog(t('loom.chat.delete'), t('loom.chat.deleteAsk', { title: nameOf(c), n: c.msgs.length }), { okLabel: t('loom.chat.delete'), danger: true }))) return;
  const undo = deleteChat(c.id);
  if (undo) toast(t('loom.chat.deleted'), 'info', 8000, { label: t('delete.undo'), run: () => { undo(); toast(t('delete.undone'), 'ok'); } });
}
// The chat's menu: rename, keep it (note, card, the project's pages), answer across everything, archive, delete.
export async function chatActions(c, { go } = {}) {
  if (!c) return;
  const inProject = !!(c.topic && nodeByPath(c.topic));
  const said = c.msgs.some((m) => m.text);
  const items = [
    { label: t('loom.chat.rename'), icon: 'edit', value: 'rename' },
    '-',
    { label: t('loom.chat.asNote'), icon: 'inbox', value: 'note', disabled: !said },
    { label: t('loom.chat.asCard'), icon: 'blocks', value: 'card', disabled: !said },
    inProject ? { label: t('loom.chat.asPage'), icon: 'file', value: 'page', disabled: !said } : null,
    inProject ? '-' : null,
    inProject ? { label: t(c.wide ? 'loom.chat.narrow' : 'loom.chat.widen'), detail: t(c.wide ? 'loom.chat.narrow.hint' : 'loom.chat.widen.hint'), icon: c.wide ? 'target' : 'globe', value: 'wide' } : null,
    '-',
    { label: t('loom.chat.toArchive'), icon: 'history', value: 'archive' },
    { label: t('loom.chat.delete'), icon: 'trash', value: 'delete', danger: true },
  ].filter(Boolean);
  const v = await actionSheet(nameOf(c), items);
  if (!v) return;
  try {
    if (v === 'rename') {
      const name = await promptDialog(t('loom.chat.rename'), { value: nameOf(c), okLabel: t('action.save') });
      if (name != null) renameChat(c.id, name);
    } else if (v === 'wide') setWide(c.id, !c.wide);
    else if (v === 'archive') { archiveChat(c.id, true); toast(t('loom.chat.archivedOne'), 'info', 6000, { label: t('delete.undo'), run: () => { archiveChat(c.id, false); selectChat(c.id); } }); }
    else if (v === 'delete') await dropChat(c);
    else await keepChat(c, v, { go });
  } catch (e) { console.warn('chat', e); toast(t('create.failed'), 'error', 5000); }
}
// A chat as a note, a card or a page of its project; the chat remembers where it went.
async function keepChat(c, how, { go }) {
  const title = nameOf(c);
  const body = chatMarkdown(c, { ai: t('claude.md.ai'), unsure: t('claude.unsure'), memory: t('claude.md.memory'), me: t('loom.chat.me'), loom: 'Loom', slugOf });
  let path = '';
  if (how === 'note') path = await capture(`${t('loom.chat.noteTitle', { title })}\n\n${body}`, { project: c.topic && nodeByPath(c.topic) ? c.topic : '' });
  else if (how === 'card') {
    const { cardDialog } = await import('./card-dialog.js');
    const values = await cardDialog({ text: body, title, kind: 'term' });
    if (!values) return;
    path = await createCard({ ...values, fromTool: 'loom', section: '', work: null, clipSlug: '' });
    if (c.topic && nodeByPath(c.topic)) await addToProject(c.topic, [slugOf(path)]);
  } else if (how === 'page') {
    const { newPageIn } = await import('./library-home.js');
    const { savePage } = await import('../services/library-store.js');
    path = await newPageIn(c.topic, title);
    await savePage(path, { body });
  }
  if (!path) return;
  markSaved(c.id, path);
  toast(t(`loom.chat.saved.${how}`), 'ok', 6000, { label: t('loom.chip.open'), run: () => go?.(how === 'page' ? '#/m/library' : nodeHref(path)) });
}

// ------------------------------------------------------------------ the panel
let shared = { open: false, el: null };
const PAUSE_SECONDS = 60;   // thinking aloud: so long without a word and the microphone goes off
export function talkPanel({ go, onClose = null } = {}) {
  const el = h('section', { class: 'loom-talk', 'aria-label': t('loom.talk') });
  const list = h('div', { class: 'talk-list', 'aria-live': 'polite' });
  const field = h('textarea', { class: 'talk-in', rows: '1', placeholder: t('loom.talk.placeholder'), 'aria-label': t('loom.talk.placeholder'), enterkeyhint: 'send' });
  const wave = h('div', { class: 'talk-wave', 'aria-hidden': 'true' }, ...Array.from({ length: 22 }, (_, i) => h('span', { style: `--i:${i}` })));
  const mic = h('button', { type: 'button', class: 'talk-mic', 'aria-label': t('loom.mic'), title: t('loom.mic'), html: icon('mic') });
  // what you said lands in the field first (0.33.4): you check it, change it if you like, then send
  const sendBtn = h('button', { type: 'button', class: 'talk-send', hidden: true, 'aria-label': t('loom.send'), title: t('loom.send'), html: icon('arrowUp') });
  // DE / EN: tap to switch the language Loom listens in
  const langBtn = h('button', { type: 'button', class: 'talk-lang', title: t('loom.mic.lang'), 'aria-label': t('loom.mic.lang') });
  const showLang = () => { langBtn.textContent = speechLang().slice(0, 2).toUpperCase(); };
  showLang();
  langBtn.addEventListener('click', () => { const i = SPEECH_LANGS.indexOf(speechLang()); setSpeechLang(SPEECH_LANGS[(i + 1) % SPEECH_LANGS.length]); showLang(); });
  const aloud = h('button', { type: 'button', class: 'talk-aloud', 'aria-pressed': 'false', 'aria-label': t('loom.aloud'), title: t('loom.aloud.hint') }, iconEl('wave'), h('span', { class: 'talk-aloud-text', text: t('loom.aloud') }));
  // what Loom is doing, in words above the field; empty while it waits (0.53.0; before it was only a dot, so the
  // seconds until it sends by itself could not be read)
  const state = h('p', { class: 'talk-state', role: 'status', hidden: true });
  const say = (text = '') => { state.textContent = text; state.hidden = !text; };
  const close = onClose ? h('button', { type: 'button', class: 'icon-btn small talk-close', 'aria-label': t('action.close'), title: t('action.close'), html: icon('close'), onclick: onClose }) : null;
  const chat = chatHere;
  const photo = photoButton({ cls: 'small', onPath: async (path) => {
    const c = chat().id;
    push({ who: 'me', text: t('loom.photo.me'), project: placeNow().project, own: true }, c);
    const text = `${imageLine(path)}\n\n${field.value.trim()}`.trim();
    field.value = '';
    fitField();
    showSend();
    const on = ontoPath;
    const r = on ? await noteOnto(text, on) : listening() ? await thought(text) : await noteHere(text);
    if (on) setOnto('');
    if (!r.silent) push({ who: 'loom', ...r }, c);
  } });
  const chatName = h('b', { class: 'talk-chat-name' });
  const chatScope = h('small', { class: 'talk-chat-scope' });
  const chatBtn = h('button', { type: 'button', class: 'talk-chat', 'aria-haspopup': 'menu', title: t('loom.chat.switch') }, h('span', { class: 'talk-chat-text' }, chatName, chatScope), iconEl('chevronDown', 'talk-chat-more'));
  const chatMenu = h('button', { type: 'button', class: 'icon-btn small talk-menu', 'aria-label': t('loom.chat.menu'), title: t('loom.chat.menu'), html: icon('more') });
  // 0.40.4: where notes go: automatic (here or focus), a project, or general; while Loom listens, where the running
  // note lies
  const intoBtn = h('button', { type: 'button', class: 'talk-into', title: t('loom.into.hint'), 'aria-haspopup': 'menu' }, iconEl('target'), h('span', { class: 'talk-into-name' }));
  const showInto = () => {
    const path = listening() ? runningNote()?.project ?? listenProject() : placeNow().project;
    intoBtn.querySelector('.talk-into-name').textContent = nodeByPath(path)?.title || t('create.general');
    intoBtn.classList.toggle('set', talkTarget !== null);
  };
  intoBtn.addEventListener('click', async () => {
    const open = projects().filter((x) => x.state !== 'done' && !x.conflict);
    const v = await actionSheet(t('loom.into'), [
      { label: t('loom.into.auto'), detail: t(listening() ? 'loom.into.auto.aloud' : 'loom.into.auto.hint'), icon: 'refresh', value: '\u0000auto' },
      { label: t('create.general'), detail: t('loom.into.general.hint'), icon: 'inbox', value: '\u0000none' },
      ...open.map((x) => ({ label: x.title, icon: 'target', value: x.path })),
    ]);
    if (v == null) return;
    talkTarget = v === '\u0000auto' ? null : v === '\u0000none' ? '' : v;
    if (listening() && runningNote()) await fileRunning(listenProject()).catch((e) => { console.warn('Loom', e); toast(t('create.failed'), 'error', 5000); });
    showInto();
  });
  const head = h('header', { class: 'talk-head' }, h('span', { class: 'talk-mark' }, loomMark(18)), chatBtn, chatMenu, close);
  chatBtn.addEventListener('click', () => switchChat());
  chatMenu.addEventListener('click', () => chatActions(chat(), { go }));
  // the phone (0.33.1): a handle on top; tap it to switch between the whole screen and the lower half; 0.53.0: or pull
  // it (up: whole, down: half, then closed)
  const grab = h('button', { type: 'button', class: 'talk-grab', 'aria-label': t('loom.half'), title: t('loom.half') });
  let pullFrom = null;
  let pulled = false;
  grab.addEventListener('pointerdown', (e) => { pullFrom = e.clientY; pulled = false; grab.setPointerCapture?.(e.pointerId); });
  grab.addEventListener('pointerup', (e) => {
    const by = pullFrom == null ? 0 : e.clientY - pullFrom;
    pullFrom = null;
    if (Math.abs(by) < 24) return;
    pulled = true;
    if (by < 0) el.classList.remove('half');
    else if (el.classList.contains('half')) onClose?.();
    else el.classList.add('half');
  });
  grab.addEventListener('pointercancel', () => { pullFrom = null; });
  grab.addEventListener('click', () => { if (pulled) { pulled = false; return; } el.classList.toggle('half'); });
  const hint = h('p', { class: 'talk-hint', hidden: true });
  const liveFirm = h('span', { class: 'live-firm' });
  const liveMoving = h('span', { class: 'live-moving' });
  const liveBox = h('div', { class: 'talk-live', 'aria-hidden': 'true' }, liveFirm, liveMoving);
  const run = h('div', { class: 'talk-run', hidden: true });
  const place = h('div', { class: 'talk-place', hidden: true });
  const onto = h('div', { class: 'talk-onto', hidden: true });
  // 0.53.0: the field and, beside it, send and microphone: always at its foot, also when the text grows; how and where
  // (photo, language, thinking aloud, where notes go) in one quiet row below
  el.append(grab, head, list, run, place, hint, state, h('div', { class: 'talk-bar' }, onto,
    h('div', { class: 'talk-row' }, h('div', { class: 'talk-field' }, wave, field, liveBox), sendBtn, mic),
    h('div', { class: 'talk-tools' }, photo, langBtn, aloud, intoBtn)));
  field.addEventListener('focus', () => el.classList.remove('half'));

  function listen(on) {
    if (on === listening()) return;
    setListening(on);
    toast(t(on ? 'loom.aloud.on' : 'loom.aloud.off'), 'info', 3000);
  }
  aloud.addEventListener('click', () => listen(!listening()));

  // the running note: where it lies and its last lines, growing while you speak
  let runKey = '';
  async function drawRun() {
    const on = listening();
    aloud.setAttribute('aria-pressed', String(on));
    el.classList.toggle('aloud', on);
    field.placeholder = rec ? field.placeholder : t(follow ? 'claude.follow.ph' : on ? 'loom.talk.aloud' : 'loom.talk.placeholder');
    run.hidden = !on;
    if (!on) { runKey = ''; return; }
    const r = runningNote();
    const key = JSON.stringify([r, Date.now()]);
    runKey = key;
    const note = r ? await loadNote(r.path).catch(() => null) : null;
    if (runKey !== key) return;   // a newer line is being drawn already
    const lines = note ? note.text.split('\n').map((l) => l.trim()).filter(Boolean) : [];
    const shown = lines.slice(-4);
    const btn = (key2, fn) => h('button', { type: 'button', class: 'loom-chip', text: t(key2), onclick: fn });
    run.replaceChildren(...[
      h('div', { class: 'talk-run-head' }, iconEl('wave'), h('b', { text: t('loom.run') }), h('small', { text: note ? t(lines.length === 1 ? 'loom.run.line' : 'loom.run.lines', { n: lines.length }) : '' })),
      note ? h('div', { class: 'talk-run-text' }, lines.length > shown.length ? h('p', { class: 'muted', text: '…' }) : null, ...shown.map((l) => h('p', {}, inline(l.replace(/^([-*+])\s+(\[[ xX]\]\s+)?/, '· '))))) : h('p', { class: 'muted small', text: t('loom.run.empty') }),
      h('div', { class: 'talk-chips' }, ...[
        note ? btn('loom.run.open', () => { go(nodeHref(r.path)); peekTalk(); }) : null,
        note ? btn('loom.run.new', () => newNote()) : null,
        btn('loom.run.end', () => listen(false))].filter(Boolean)),
    ]);
  }

  // what fits the page you are on
  let ontoPath = '';
  let placeKey = '';
  // a follow-up to Claude: what you write or say next goes to Claude, about what it did (`onto` shows it and what goes along)
  let follow = null;
  const FOLLOW = 'loom.talk.follow';   // kept with the words in the field, so that after a reload they still go to Claude
  function setFollow(on) {
    follow = on;
    if (on) writeDraft(FOLLOW, { text: JSON.stringify(on) }); else dropDraft(FOLLOW);
    ontoPath = '';
    onto.classList.toggle('follow', !!on);
    onto.hidden = !on;
    onto.replaceChildren(...(on ? [iconEl('sparkle'), h('div', { class: 'talk-follow' }, h('b', { text: t('claude.follow.on', { title: on.title }) }), on.goes ? h('small', { text: `${t('claude.ask.goes')} ${on.goes}` }) : null),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('claude.follow.off'), title: t('claude.follow.off'), html: icon('close'), onclick: () => setFollow(null) })] : []));
    if (!rec) field.placeholder = t(on ? 'claude.follow.ph' : listening() ? 'loom.talk.aloud' : 'loom.talk.placeholder');
    if (on) { el.classList.remove('half'); if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) field.focus({ preventScroll: true }); }
  }
  el.follow = setFollow;
  const startFollow = async (id) => setFollow({ ...(await followOn({ msg: id })), chat: chat().id });
  function setOnto(path) {
    if (follow) setFollow(null);
    ontoPath = nodeByPath(path) ? path : '';
    onto.hidden = !ontoPath;
    onto.replaceChildren(...(ontoPath ? [iconEl('link'), h('span', { text: t('loom.onto', { title: nodeTitle(nodeByPath(ontoPath)) }) }),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('loom.onto.off'), title: t('loom.onto.off'), html: icon('close'), onclick: () => setOnto('') })] : []));
  }
  async function runPlace(a) {
    if (a.act === 'say') { send(a.arg); return; }
    if (a.act === 'aloud') { listen(true); return; }
    if (a.act === 'continue') { continueNote(a.arg, projectsWith(slugOf(a.arg))[0]?.path || ''); if (!rec && !busy) mic.click(); return; }
    if (a.act === 'noteOn') { setOnto(a.arg); field.focus(); return; }
    await runChip(a, { go, chat: chat().id });
  }
  async function claudeTask() {
    const x = await pickTask(placeHere());
    if (x) await claudeOn({ chat: chat().id, ...x }).catch((e) => { console.warn('Claude', e); toast(t('loom.failed'), 'error'); });
  }
  function drawPlace() {
    const p = placeHere();
    // thinking aloud, the running note takes this room, except where you can go on in the note you look at
    const acts = p.actions.filter((a) => (listening() ? a.act === 'continue' && runningNote()?.path !== a.arg : true));
    const key = JSON.stringify([p.key, acts, claudeThere()]);
    if (key === placeKey) return;
    placeKey = key;
    if (ontoPath && p.path !== ontoPath) setOnto('');
    place.hidden = !acts.length && !claudeThere();
    place.replaceChildren(h('span', { class: 'talk-place-name', title: p.title }, iconEl(p.icon), h('span', { text: p.title })),
      claudeThere() ? h('button', { type: 'button', class: 'talk-act', dataset: { act: 'claude' }, onclick: () => claudeTask() }, iconEl('sparkle'), h('span', { text: 'Claude' })) : '',
      ...acts.map((a) => h('button', { type: 'button', class: 'talk-act', dataset: { act: a.id }, onclick: () => runPlace(a) }, iconEl(a.icon), h('span', { text: t(`loom.place.${a.id}`) }))));
  }
  // the reader, Kladde and the pages open another thing without another address: a look once a second while open
  const watch = setInterval(() => { if (!el.isConnected) { clearInterval(watch); return; } if (!el.hidden && !document.hidden) drawPlace(); }, 1000);

  function drawMsg(m, i, all) {
    if (m.ai) return drawClaude(m, { go: (x) => { go(x); peekTalk(); }, onFollow: startFollow });
    const me = m.who === 'me';
    const box = h('div', { class: `talk-msg ${me ? 'me' : 'loom'}` }, h('p', { class: 'talk-bubble', text: m.text }));
    if (m.by?.model) box.append(h('span', { class: 'talk-by', text: m.by.model }));
    // once below the last of several lines
    if (m.noted && !all[i + 1]?.noted) box.append(h('span', { class: 'talk-rough', text: t('loom.run.in') }));
    // spoken and written down roughly here, or waiting: the Mac makes it precise later (0.33.4)
    if (m.spoken === 'here' || m.spoken === 'waiting') box.append(h('span', { class: 'talk-rough', text: t(m.spoken === 'here' ? 'loom.voice.rough' : 'loom.voice.wait') }));
    if (m.items?.length) {
      box.append(h('div', { class: 'talk-items' }, m.items.map((it) => {
        const a = h('a', { class: 'talk-item', href: nodeHref(it.path) }, h('span', { class: 'talk-kind' }, typeLabel(it.type), it.verified === false ? h('em', { text: t('cheatsheet.unverified') }) : null), h('b', { text: it.title }));
        if (it.tex) a.append(typeset(h('span', { class: 'talk-tex' }), it.tex, false));
        // 0.33.8: formulas ($…$), code and emphasis in the quote are set like everywhere else (before: raw $\theta$)
        if (it.quote) a.append(h('span', { class: 'talk-quote' }, inline(it.quote.length > 260 ? `${it.quote.slice(0, 258)} …` : it.quote)));
        return a;
      })));
    }
    if (m.pages?.length) box.append(h('ul', { class: 'cd-sources' }, m.pages.map((x) => h('li', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', text: x.title }), h('small', { text: ' · nLab' })))));
    if (m.made) box.append(h('a', { class: 'talk-made', href: m.made.href, text: `+ ${m.made.label}` }));
    if (m.chips?.length) box.append(h('div', { class: 'talk-chips' }, m.chips.map((c) => h('button', { type: 'button', class: 'loom-chip', text: c.label, onclick: () => runChip(c, { go, chat: chat().id }) }))));
    return box;
  }
  function suggestBox() {
    const mode = loomSuggest();
    if (mode === 'off' || listening()) return null;
    const dismissed = loadPref('loom.dismissed', []);
    const items = suggestions({ max: mode === 'more' ? 3 : 1, dismissed: Array.isArray(dismissed) ? dismissed : [], skipNext: !!document.querySelector('.main .loom-focus:not(.none)') });
    if (!items.length) return null;
    return h('div', { class: 'talk-suggest' }, items.map((x) => suggestRow(x, { go, redraw })));
  }
  // an empty chat shows what you can say; a tap puts it into the field, you finish the sentence
  const examples = () => h('div', { class: 'talk-examples' }, ['ask', 'note', 'open', 'deeper'].map((k) => h('button', { type: 'button', class: 'talk-example', onclick: () => {
    field.value = t(`loom.ex.${k}.put`);
    fitField();
    showSend();
    field.focus();
  } }, h('b', { text: t(`loom.ex.${k}`) }), h('span', { text: t(`loom.ex.${k}.eg`) }))));
  let shownChat = '';
  let shownKey = '';
  function redraw() {
    // "Notiz dazu" meant the page you were on
    if (ontoPath && (listening() || placeHere().path !== ontoPath)) setOnto('');
    showInto();
    drawPlace();
    drawRun();
    const c = chat();
    if (follow && follow.chat !== c.id) setFollow(null);
    // the same talk drawn again (a proposal decided): you stay where you read; an answer longer than the panel starts at its top
    const last = c.msgs.at(-1);
    const now = `${c.id}|${last?.id || ''}|${last?.wait ? 1 : 0}`;
    const same = now === shownKey;
    const at = same && list.scrollHeight - list.scrollTop - list.clientHeight > 40 ? list.scrollTop : -1;
    shownKey = now;
    shownChat = c.id;
    pickUp(c.msgs);
    chatName.textContent = nameOf(c);
    const topic = c.topic ? topicName(c.topic) || c.topic : '';
    chatScope.textContent = !c.topic ? t('loom.chat.scope.all') : c.wide ? t('loom.chat.scope.wide') : chatName.textContent === topic ? t('loom.chat.scope.here') : t('loom.chat.scope.project', { title: topic });
    el.classList.toggle('chat-wide', !!c.wide);
    const shown = c.msgs.slice(-40);
    list.replaceChildren(...(shown.length ? shown.map(drawMsg) : [h('div', { class: 'talk-empty' }, h('p', { class: 'talk-hello', text: t('loom.talk.empty') }), examples())]), ...[suggestBox()].filter(Boolean));
    list.scrollTop = at >= 0 ? at : list.scrollHeight;
    const box = !same && last?.ai && !last.wait ? [...list.querySelectorAll('.talk-msg')].at(-1) : null;
    if (box && box.offsetHeight > list.clientHeight) list.scrollTop += box.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }
  el.redraw = redraw;
  // the knowledge changed (or is there only now, right after the start): names and the running note, the talk itself
  // only when it is another one, so your place in it stays
  const offIndex = onIndexChange((s) => {
    if (!el.isConnected) { offIndex(); return; }
    if (s.building || el.hidden) return;
    if (chat().id !== shownChat) redraw(); else { showInto(); drawPlace(); drawRun(); }
  });
  panels.add(el);

  // what is in the field is safe while you speak and until it is sent (30.12.)
  const FIELD = 'loom.talk.field';
  const keepField = () => { if (field.value.trim()) writeDraft(FIELD, { text: field.value }); else dropDraft(FIELD); };
  const kept = readDraft(FIELD);
  const keptFollow = readDraft(FOLLOW);
  if (kept && !kept.own && typeof kept.text === 'string') setTimeout(() => {
    if (field.value) return;
    field.value = kept.text;
    fitField();
    showSend();
    if (!keptFollow || keptFollow.own || follow) return;
    let on = null;
    try { on = JSON.parse(keptFollow.text); } catch { /* not readable: an ordinary message */ }
    if (on?.chat === chat().id) setFollow(on); else dropDraft(FOLLOW);
  }, 0);
  else if (keptFollow && !keptFollow.own) dropDraft(FOLLOW);

  // → { msg, note, project }: the id of your message, the note it became (if any), where you were (0.33.4)
  let pending = null;   // what was spoken into the field: { text, precise, later, keep }
  async function send(value, { spoken = '' } = {}) {
    const text = String(value || '').trim();
    if (!text) return null;
    field.value = '';
    keepField();
    fitField();
    showSend();
    // spoken text you corrected: Loom learns the words; unchanged rough text waits for the Mac to make it precise
    const said = pending;
    pending = null;
    if (said && !spoken) {
      const changed = said.text.trim() !== text;
      if (changed) learnWords(said.text, text);
      spoken = said.precise ? 'mac' : said.later && !changed ? 'here' : 'device';
    }
    const c = chat();
    if (follow) {
      const on = follow;
      setFollow(null);
      followUp({ chat: c.id, text, on }).catch((e) => { console.warn('Claude', e); toast(t('loom.failed'), 'error'); });
      return { msg: '', note: '', project: '' };
    }
    // a project's chat notes into its project (also when it is open in the docked panel elsewhere)
    const at = c.topic && nodeByPath(c.topic) ? c.topic : placeNow().project;
    if (at) setTalkPlace(at);
    const msg = push({ who: 'me', text, project: at, ...(spoken ? { spoken } : {}) }, c.id);
    say(t('loom.thinking'));
    const before = lastMade;
    const on = ontoPath;
    let into = '';
    try {
      // 31.12.: spoken, "Note …" at the start counts like the typed "Note: …"
      const plain = () => respond(said && !listening() ? spokenOrder(text) : text, { go, within: scopeOf(c) });
      const reply = on ? await noteOnto(text, on) : !listening() && learning(c.id) ? await learnReply(text, c.id, plain) : await plain();
      const { went, silent, note = '', ...rest } = reply;
      // only a question, and only as you asked it: never a note, an order or a thought
      const asked = !on && answersLater() && plainQuestion(text) && rest.chips?.find((x) => x.act === 'claude' && x.arg === text);
      into = note;
      if (on) setOnto('');
      const own = on || silent || note || rest.made || rest.own || !plainQuestion(text);   // yours: never along to Claude as "said before"
      if (silent) editMsg(msg, { noted: note, own: true });
      else { if (own) editMsg(msg, { own: true }); push({ who: 'loom', project: reply.project ?? at, ...(own ? { own: true } : {}), ...rest }, c.id); }
      if (went) peekTalk();
      // chosen in the settings: Claude answers questions by itself, after your own places
      if (asked) claudeOn({ chat: c.id, question: text, found: asked.found, echo: false, sheet: false }).catch((e) => console.warn('Claude', e));
    } catch (e) { console.warn('Loom', e); push({ who: 'loom', text: t('loom.failed'), project: at }, c.id); }
    say();
    const done = { msg, note: into || (lastMade !== before ? lastMade : ''), project: at };
    if (said && spoken === 'here') await keepForMac({ ...said.keep, rough: text, msg: done.msg, note: done.note, project: done.project }).catch(() => {});
    return done;
  }
  el.send = send;
  const fitField = () => { field.style.height = 'auto'; field.style.height = `${Math.min(Math.max(120, Math.round(window.innerHeight * 0.32)), field.scrollHeight)}px`; };
  field.addEventListener('input', () => { keepField(); fitField(); showSend(); if (!field.value.trim()) pending = null; });
  const showSend = () => { sendBtn.hidden = !field.value.trim(); };
  sendBtn.addEventListener('click', () => send(field.value));
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(field.value); }
    if (e.key === 'Escape' && onClose) { e.preventDefault(); e.stopPropagation(); onClose(); }
  });

  // ---------------- speaking: the browser's speech recognition, or the keyboard's dictation
  // Speaking (0.33.4, ENTE: "wie eine Sprachnachricht … aber nicht meine Tastatur"): a tap on the microphone
  // records, a second tap ends it (or 5 minutes); the keyboard never opens. 0.33.5 ("Text in Echtzeit", "nach 10
  // Sekunden Stille automatisch schicken, außer ich sage warte"): what you say appears in the field while you speak
  // (the Mac writes along, or the model on this device); after 10 s of silence it is sent by itself, unless your last
  // word was "warte" (then Loom waits until you speak again). A tap on the microphone instead ends it and lets you check
  // the text first. Same in "Laut denken".
  let rec = null;
  let live = null;
  let instantBroken = false;   // the device's recognition refused once: recording from then on (this panel)
  let base = '';
  let busy = false;
  let tick = 0;
  let hintTimer = 0;
  const showHint = (key, args, ms = 12000, action = null) => {
    hint.textContent = t(key, args);
    if (action) hint.append(' ', h('button', { type: 'button', class: 'btn small', text: action.label, onclick: () => { hint.hidden = true; action.run(); } }));
    hint.hidden = false;
    clearTimeout(hintTimer);
    if (ms) hintTimer = setTimeout(() => { hint.hidden = true; }, ms);
  };
  // 0.59.5: the device's recognition once more, at once (it must start inside a tap)
  const retry = { label: t('loom.mic.retry'), run: () => { instantAgain(); instantBroken = false; if (!rec && !busy) startMic(); else showHint('settings.loom.speech.instant.again', {}, 4000); } };
  const canRetry = () => (instantAvailable() ? retry : null);
  let told = false;   // this take already said why no word is there
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const micIdle = () => { field.placeholder = t(follow ? 'claude.follow.ph' : listening() ? 'loom.talk.aloud' : 'loom.talk.placeholder'); mic.innerHTML = icon('mic'); mic.setAttribute('aria-pressed', 'false'); mic.title = t('loom.mic'); mic.setAttribute('aria-label', t('loom.mic')); el.classList.remove('listening', 'live-text'); el.style.removeProperty('--level'); field.readOnly = false; liveFirm.textContent = ''; liveMoving.textContent = ''; };
  const autoSend = () => loadPref('loom.autoSend', true) !== false;
  // the small model on this device: asked once before it is fetched (about 230 MB)
  const mayLoad = async () => {
    if (Date.now() - Number(loadPref('loom.speech.declined', 0)) < 24 * 3600 * 1000) return false;
    if (!(await confirmDialog(t('loom.model.title'), t('loom.model.ask'), { okLabel: t('loom.model.load') }))) { savePref('loom.speech.declined', Date.now()); return false; }
    try {
      await loadHere((share) => showHint('loom.model.loading', { n: Math.round((share || 0) * 100) }, 0));
      showHint('loom.model.ready', {}, 4000);
      return true;
    } catch (e) { console.warn('speech model', e); showHint('loom.model.failed'); return false; }
  };
  // the text is there: into the field after what stood there before; sent at once when it came by itself (auto)
  async function landed(text, { precise, later, pcm, lang, prompt, seconds, auto, instant = false }) {
    field.value = base ? `${base} ${text}` : text;
    const keep = later && !precise && !base;
    pending = { text: field.value, precise, later: keep, keep: keep ? { wav: wavOf(pcm), lang, prompt, seconds } : null };
    fitField();
    showSend();
    keepField();
    if (auto) { await send(field.value); return; }
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) { field.focus({ preventScroll: true }); field.setSelectionRange(field.value.length, field.value.length); }
    if (!precise && !later && !instant) showHint('loom.mic.roughOnly', {}, 6000);
  }
  // written down only now (nothing wrote along): the Mac, the device, or it waits as a voice message
  async function heard(pcm, seconds, { lang, prompt }) {
    if (isSilent(pcm)) { field.value = base; showSend(); showHint(silentKey(pcm), {}, 8000); return; }
    const res = await writeDown(pcm, { lang, prompt, mayLoad });
    if (res.text) { await landed(res.text, { precise: res.precise, later: res.later, pcm, lang, prompt, seconds, auto: false }); return; }
    field.value = base;
    showSend();
    if (res.later) {
      const c = chat();
      const at = c.topic || placeNow().project;
      const text = t('loom.voice.waiting', { time: clock(seconds) });
      const msg = push({ who: 'me', text, project: at, spoken: 'waiting' }, c.id);
      // thinking aloud, its line stands in the running note already; the Mac's text takes its place
      const kept = listening() ? await thought(text) : null;
      await keepForMac({ wav: wavOf(pcm), lang, prompt, rough: kept ? text : '', msg, note: kept?.note || '', project: at, seconds });
      return;
    }
    await waitForMac(pcm, prompt, lang);
    showHint('dictate.kept');
  }
  const waitForMac = (pcm, prompt, lang) => keepForMac({ wav: wavOf(pcm), lang, prompt, rough: '', msg: '', note: '', project: chat().topic || placeNow().project, seconds: pcm.length / RATE });
  // the end of an instant take: the text at once; where the Mac heard it too, its precise text replaces it (when you
  // have not changed it yet), or is waited for when it is sent by itself
  async function instantDone(out, lw, { pcm, voiced, lang, prompt, seconds, auto }) {
    if (!out.text) {
      if (out.broken) {
        instantBroken = !pcm && out.reason !== 'not-allowed';
        instantFailed(out.reason);
        if (pcm) { await heard(pcm, seconds, { lang, prompt }); return; }
        showHint('loom.mic.instantFailed', { error: out.reason || '?' }, 12000, retry);
      } else if (pcm && voiced) { await heard(pcm, seconds, { lang, prompt }); return; }   // 31.12.: your voice is in the recording
      else if (!pcm && lw.deaf > 1.5) showHint('loom.mic.deaf.end', {}, 12000, retry);
      else showHint(silentKey(pcm), {}, 8000);
      field.value = base;
      showSend();
      return;
    }
    const refine = pcm ? preciseOnMac(pcm, { lang, prompt }) : null;
    const go = auto && !lw.hold;
    if (go && refine) { const p = await soon(refine); await landed(p || out.text, { precise: !!p, later: false, instant: true, pcm, lang, prompt, seconds, auto: true }); return; }
    await landed(out.text, { precise: false, later: false, instant: true, pcm, lang, prompt, seconds, auto: go });
    if (refine && !go) better(refine);
  }
  // a more precise text of the take comes later: it takes the place in the field, if you have not changed or sent it
  function better(later) {
    const shown = field.value;
    const before = base;
    const mine = pending;
    later.then((p) => {
      if (!p || rec || field.value !== shown || !pending || pending !== mine) return;
      field.value = before ? `${before} ${p}` : p;
      pending = { ...pending, text: field.value, precise: true };
      fitField();
    });
  }
  async function finish({ auto = false } = {}) {
    const r = rec;
    const lw = live;
    rec = null;
    live = null;
    clearInterval(tick);
    micIdle();
    busy = true;
    mic.disabled = true;
    say(t('loom.writing'));
    const lang = speechLang().slice(0, 2);
    const prompt = r.prompt;
    let pcm = null;
    try {
      const seconds = r.seconds();
      pcm = await r.stop();
      const out = lw ? await lw.finish() : null;
      if (goneDeaf(lw, r.pcmRec)) recognitionDeaf();
      if (lw && lw.engine === 'browser') await instantDone(out, lw, { pcm, voiced: r.pcmRec?.voicedSeconds() >= 0.5, lang, prompt, seconds, auto });
      else if (out && !out.broken) {
        if (out.text) {
          const go = auto && !lw.hold;
          await landed(out.text, { precise: lw.engine === 'mac', later: lw.engine === 'here' && !!r.canLater, pcm, lang, prompt, seconds, auto: go });
          // Nachlesen: what stays in the field to be looked at, the Mac reads once more as a whole
          if (!go && worthAgain(lw.engine, out, pcm)) better(readAgain(pcm, out.text, { lang, prompt }));
        }
        else { field.value = base; showSend(); showHint(silentKey(pcm), {}, 8000); }
      } else await heard(pcm, seconds, { lang, prompt });
      r.done?.();
    } catch (e) {
      console.warn('speech', e);
      const safe = pcm && !isSilent(pcm) ? await waitForMac(pcm, prompt, lang).then(() => { r.done?.(); return true; }, () => false) : false;
      showHint(safe ? 'dictate.kept' : 'loom.mic.failed', { error: e?.name || 'stop' });
    }
    busy = false;
    mic.disabled = false;
    say();
    // thinking aloud goes on after a pause (0.53.0); a minute without a word ends it (see begin)
    if (auto && listening() && !el.hidden && el.isConnected) startMic({ again: true });
  }
  // the words while you speak: into the field, and into the copy that shows the moving ones lighter (0.37.0)
  function showLive({ text, tentative }) {
    field.value = base ? `${base} ${text}` : text;
    el.classList.toggle('live-text', !!field.value);
    // a text field cannot colour a part of its text
    const firm = tentative && field.value.endsWith(tentative) ? field.value.slice(0, field.value.length - tentative.length).trimEnd() : field.value;
    liveFirm.textContent = firm;
    liveMoving.textContent = tentative && firm ? ` ${tentative}` : tentative || '';
    keepField();
    fitField();
  }
  function begin(r) {
    rec = r;
    told = false;
    base = field.value.trim();
    field.readOnly = true;
    el.classList.add('listening');
    mic.innerHTML = icon('stop');
    mic.setAttribute('aria-pressed', 'true');
    mic.title = t('loom.mic.stop');
    mic.setAttribute('aria-label', t('loom.mic.stop'));
    say(t('loom.recording', { time: '0:00' }));
    r.prompt = vocabulary({ project: placeNow().project, lang: speechLang().slice(0, 2) });
    r.about?.({ project: placeNow().project, prompt: r.prompt, lang: speechLang().slice(0, 2) });
    tick = setInterval(() => {
      if (rec !== r) return;
      if (!el.isConnected) { drop(); return; }
      const sec = r.seconds();
      const quiet = r.silence();
      // it went on listening by itself and nobody speaks: the microphone goes off (a recording is looked at first)
      if (r.again && !live?.said && (quiet >= PAUSE_SECONDS || (r.instant && live?.broken))) { if (r.instant && !r.pcmRec) { drop(); showHint('loom.run.paused'); } else finish(); return; }
      if (r.instant) el.style.setProperty('--level', String(Math.max(0, 0.8 - quiet * 0.8).toFixed(2)));
      // 31.12.: neither the recording nor the recognition gets a sound
      if (!told && (r.dead || (r.pcmRec?.dead && live?.deaf))) { told = true; showHint('loom.mic.dead', {}, 15000); }
      // the device's recognition gave up while you spoke (no network, refused): what was recorded is written down
      // 0.59.5: or it hears nothing while your voice is in the recording: the same take goes on with Whisper
      if (live && live.engine === 'browser' && !live.said && r.pcmRec && (live.broken || deaf(r))) { fallBack(r); return; }
      if (live && live.engine === 'browser' && live.broken && !r.recording) { const said = live.said; const why = live.reason; finish().then(() => { if (said) showHint('loom.mic.cut', { error: why || '?' }, 12000, retry); }); return; }
      if (!told && live?.late > LATE_SECONDS) { told = true; showHint(live.engine === 'mac' ? 'loom.mic.late.mac' : 'loom.mic.late.here', {}, 12000, canRetry()); }
      if (live && live.hold) say(t('loom.hold'));
      else if (live && live.said && autoSend() && quiet >= AUTO_SECONDS - 3) say(t(listening() ? 'loom.autosend.aloud' : 'loom.autosend.in', { n: Math.max(1, Math.ceil(AUTO_SECONDS - quiet)) }));
      else say(t('loom.recording', { time: clock(sec) }));
      if (live && live.said && !live.hold && !live.busy && autoSend() && quiet >= AUTO_SECONDS) { finish({ auto: true }); return; }
      if (r.instant && r.pcmRec && live?.said && r.pcmRec.seconds() >= MAX_SECONDS) { r.pcmRec.cancel(); r.pcmRec = null; }
      if (r.lost) { const why = r.lost; finish().then(() => showHint('dictate.lost', { error: why })); return; }
      if (sec >= (r.instant && !r.pcmRec ? INSTANT_SECONDS : MAX_SECONDS)) { const aloud = listening(); finish({ auto: aloud }).then(() => { if (!aloud) showHint('dictate.full', { n: Math.round(sec / 60) }); }); }
    }, 250);
  }
  // 0.37.1 (ENTE: "wie in Claude … sofort transkribiert"): the device's own recognition, started inside the tap.
  // On the Mac with the helper the recording runs beside it, so Whisper can make the text precise at the end.
  function listenAtOnce(again) {
    const r = { instant: true, again, prompt: '', canLater: false, pcmRec: null };
    let iw;
    try {
      iw = instantWriter({ lang: speechLang(), onText: (x) => { if (rec === r) showLive(x); } });
    } catch (e) { console.warn('speech: instant', e); instantBroken = true; return false; }
    r.seconds = iw.seconds;
    r.silence = iw.silence;
    r.stop = async () => (r.pcmRec ? r.pcmRec.stop() : null);
    r.done = () => r.pcmRec?.done();
    r.cancel = () => { iw.cancel(); r.pcmRec?.cancel(); };
    live = iw;
    begin(r);
    field.placeholder = t('loom.listening.instant');
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && hasHelperNow() && speechEngine() !== 'here') {
      r.recording = true;   // the microphone is still opening
      record({ keep: false, needed: () => iw.deaf > 0 }).then((pr) => { if (rec === r) r.pcmRec = pr; else pr.cancel(); }).catch(() => {}).finally(() => { r.recording = false; });
    }
    return true;
  }
  mic.addEventListener('click', () => {
    if (busy) return;
    if (rec) { finish(); return; }
    startMic();
  });
  async function startMic({ again = false } = {}) {
    hint.hidden = true;
    if (instantOn() && !instantBroken && listenAtOnce(again)) return;
    let r;
    try {
      r = await record({ onLevel: (v) => el.style.setProperty('--level', v.toFixed(2)) });
    } catch (e) {
      showHint(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'loom.mic.denied' : e?.name === 'NotSupportedError' ? 'loom.mic.none' : 'loom.mic.failed', { error: e?.name || '?' });
      return;
    }
    r.again = again;
    begin(r);
    startLive(r);
  }
  // who writes along is found out while you already speak (the recording keeps everything from the start)
  function startLive(r) {
    const lang = speechLang().slice(0, 2);
    // 0.33.7: the field says who writes down (and the model wakes at once, so the first words do not wait for it)
    field.placeholder = t('loom.listening');
    const wantLive = loadPref('loom.live', true) !== false;
    (wantLive ? liveEngine() : activeEngine()).then((engine) => {
      if (rec !== r) return;
      warmUp(engine);
      field.placeholder = t(!engine ? 'loom.listening.later' : !wantLive ? 'loom.listening.end' : engine === 'mac' ? 'loom.listening.mac' : 'loom.listening.here');
    }).catch(() => {});
    if (wantLive) {
      liveEngine().then((engine) => {
        if (!engine || rec !== r) return;
        r.canLater = engine === 'here' && hasHelperNow();
        live = liveWriter(r, { engine, lang, prompt: r.prompt, onText: (x) => { if (rec === r) showLive(x); } });
      }).catch(() => {});
    }
  }
  // the device's recognition gave up while the recording ran beside it (Vivaldi has it, but nothing behind it):
  // the same take goes on with the recording and Whisper, and this device records from the next tap on
  // your voice is in the recording for some seconds, but the recognition has not given a word (nor an error)
  function deaf(r) { const p = r.pcmRec; if (goneDeaf(live, p)) { recognitionDeaf(); return true; } if (instantProven() || !p.voiced(0, p.samples())) return false; r.voiceAt ||= Date.now(); return Date.now() - r.voiceAt > LATE_SECONDS * 1000; }
  function fallBack(r) {
    const pr = r.pcmRec;
    pr.keep();
    if (live?.broken || !live?.deaf) instantFailed(live?.reason || 'silent'); else showHint('loom.mic.deaf', {}, 12000, retry);
    live?.cancel();
    live = null;
    clearInterval(tick);
    const before = base;
    field.value = before;
    begin(pr);
    base = before;
    startLive(pr);
  }
  // Escape while recording: thrown away
  const drop = () => {
    live?.cancel();
    rec.cancel();
    rec = null;
    live = null;
    clearInterval(tick);
    micIdle();
    field.value = base;
    keepField();
    showSend();
    say();
  };
  el.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || !rec) return; e.stopPropagation(); drop(); });
  // 0.37.2: the panel closed or gone (another page) while you speak: the microphone stops; closed, what was said
  // stays in the field; gone, the take is thrown away (before, it went on listening in the background)
  el.stopListening = () => { if (rec) finish(); };
  el.dropListening = () => { if (rec) drop(); };
  redraw();
  return el;
}

// One suggestion: what, why, and one chip to act; "×" sets it aside.
export function suggestRow(x, { go, redraw = () => {} }) {
  const label = { go: t('loom.chip.go'), open: t('loom.chip.open'), card: t('loom.chip.card'), tie: t('loom.chip.link') }[x.chip.label] || x.chip.label;
  const text = x.why === 'inbox' ? t(x.text === '1' ? 'loom.sug.inbox1' : 'loom.sug.inbox', { n: x.text }) : x.text;
  const away = h('button', { type: 'button', class: 'icon-btn small sug-away', 'aria-label': t('loom.sug.away'), title: t('loom.sug.away'), html: icon('close') });
  away.addEventListener('click', () => { const list = loadPref('loom.dismissed', []); savePref('loom.dismissed', [...(Array.isArray(list) ? list : []), x.key].slice(-80)); redraw(); });
  return h('div', { class: 'sug' }, h('div', { class: 'sug-text' }, h('b', { text }), h('span', { class: 'sug-why', text: t(`loom.why.${x.why}`, { title: x.whyArg || '', n: x.text, arg: x.whyArg || '' }) })),
    h('button', { type: 'button', class: 'loom-chip', text: label, onclick: () => runChip(x.chip, { go }) }), away);
}

// ------------------------------------------------------------------ the docked panel (Alt+T, the Loom button)
export function openTalk({ go, text = '', focus = true } = {}) {
  if (!shared.el || !shared.el.isConnected) {
    shared.el = talkPanel({ go, onClose: () => closeTalk() });
    shared.el.classList.add('docked');
    document.querySelector('.app')?.append(shared.el);
  }
  shared.open = true;
  document.querySelector('.app')?.classList.add('talk-open');
  shared.el.hidden = false;
  shared.el.classList.remove('half');
  shared.el.redraw();
  if (text) shared.el.send(text);
  // the field takes the keys only on a Mac (mouse and keyboard); on the phone a tap on the field opens the keyboard,
  // nothing else does (0.33.2)
  else if (focus && window.matchMedia('(hover: hover) and (pointer: fine)').matches) setTimeout(() => shared.el?.querySelector('.talk-in')?.focus({ preventScroll: true }), 60);
  return shared.el;
}
// the docked conversation follows the page: another project, or out of one, shows that chat
window.addEventListener('hashchange', () => { if (shared.open && shared.el?.isConnected) shared.el.redraw?.(); });
export function closeTalk() {
  shared.el?.stopListening?.();
  shared.open = false;
  document.querySelector('.app')?.classList.remove('talk-open');
  if (shared.el) shared.el.hidden = true;
}
export function toggleTalk({ go }) {
  if (shared.open) closeTalk(); else openTalk({ go });
}
export const sendToLoom = (text, { go }) => openTalk({ go, text });
// the phone: the docked conversation to the lower half (after a chip or an answer led somewhere)
export function peekTalk() {
  if (!shared.open || !shared.el || window.innerWidth >= 760) return;
  shared.el.classList.add('half');
  document.activeElement?.blur?.();
}
export const talkIsOpen = () => shared.open;
