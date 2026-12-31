// Loom's mind (0.33.0): what you say to Loom, understood without a language model (decided 16.11.: Loom 1 works
// from your own knowledge only; a model comes later as one more source, see loomModel in settings/loom.js).
//
//   understand(text)          → { intent, arg, target }   what you want: open, search, note (also "in <project>"),
//                                                          card, research, collect, attach, next, surface, deeper,
//                                                          ask (a question) or say (anything else)
//   answerFrom(question)      → { found: [{ d, quote, tex }], query }   the sentences of your nodes that answer best,
//                                                          each with its node as the source
//   suggestions(n)            → [{ text, why, chip }]       what Loom would bring up, always with the reason
//   intents()                 the list for the help in the conversation
//
// Nothing here draws or writes; shell/loom-talk.js acts on it. For Python readers: plain functions over the index,
// like a small rule-based parser (regular expressions first, then a search with scoring).
import { allNodes, nodeByPath, nodeBySlug, normalize, searchNodes, stem } from './search.js';
import { localize, readNodeText, parseNode } from './nodes.js';
import { firstFormula } from './library-store.js';
import { focusProject, projects } from './projects.js';
import { inbox } from './notes.js';
import { newTie } from './next-cards.js';
import { pathsInProgress, doneCount, stepStates } from './paths.js';

// ------------------------------------------------------------------ what you want
const ATTACH = [
  /^(?:häng(?:e)?|haeng(?:e)?)\s+(?:es|das|sie|ihn|die notiz|die karte|den fund)?\s*an\s+(.+)$/i,
  /^an\s+(.+?)\s+(?:hängen|anhängen)$/i,
  /^(?:attach|link|pin)(?:\s+(?:it|this|that))?\s+to\s+(.+)$/i,
];
const VERBS = [
  ['surface', /^(?:auftauchen|tauch(?:e)? auf|zurück nach oben|surface|back up|come up)[.!]?$/i],
  ['next', /^(?:nächster schritt|naechster schritt|was (?:jetzt|als nächstes|nun)|wie geht'?s weiter|was steht an|next(?: step)?|what(?:'s| is)? next)[?.!]?$/i],
  ['deeper', /^(?:tiefer|eine ebene tiefer|geh(?:e)? tiefer|tauch(?:e)? (?:ein|in)|go deeper|dive(?: into)?)(?!\p{L})\s*(.*)$/iu],
  ['open', /^(?:öffne|oeffne|öffnen|zeig(?:e)?(?: mir)?|geh(?:e)? (?:zu|zur|zum|in|ins)|open|show(?: me)?|go to)\s+(.+)$/i],
  ['search', /^(?:such(?:e)?(?: nach)?|finde?|search(?: for)?|find)\s+(.+)$/i],
  ['research', /^(?:recherchier(?:e)?|schlag(?:e)? nach|research|look up)\s+(.+)$/i],
  ['collect', /^(?:sammle(?: daten)?|daten sammeln|collect(?: data)?)(?!\p{L})\s*(?:zu|über|ueber|about|on|for)?\s*(.*)$/iu],
  // 0.56.2: a noun at the start is no order ("Karten sind doof", "Karte oder Notiz?"): a card only when you ask for one
  ['card', /^(?:karte\s*[:–-]|(?:bitte\s+)?(?:eine\s+)?neue karte\b|(?:mach(?:e)?|leg(?:e)?|erstell(?:e)?)\s+(?:(?:mir|bitte|mal|daraus|davon|dazu)\s+)*(?:eine\s+)?(?:neue\s+)?karte\b|(?:daraus|davon)\s+(?:bitte\s+)?eine karte\b|eine karte (?=daraus|davon)|als karte\b)\s*(?:(?:an|daraus|davon|aus|zu|über|ueber|speichern)\b)?\s*[:,–-]?\s*(.*)$/i],
  ['card', /^(?:card\s*[:–-]|(?:a\s+)?new card\b|(?:make|create|add)\s+(?:(?:me|this|that|it)\s+)*(?:into\s+)?(?:a\s+)?(?:new\s+)?card\b|as a card\b)\s*(?:(?:from|of|for|about|out of)\b)?(?:\s+(?:this|that|it)$)?\s*[:,–-]?\s*(.*)$/i],
  ['note', /^(?:notier(?:e)?|(?:notiz|note)(?!\s+(?:ist|sind|war|waren|hat|oder|und|is|was|has|or|and)(?!\p{L}))|merk(?:e)? (?:dir|mir)|schreib(?:e)? auf|note down|jot down|remember)(?!\p{L})\s*[:,\-]?\s*(.*)$/iu],
];
const QUESTION = /\?\s*$|^(?:was|wer|wie|warum|wieso|weshalb|wo|wann|welche[rsnm]?|woher|wozu|womit|gibt es|erklär(?:e)?|erklaer(?:e)?|what|who|how|why|where|when|which|is|are|does|do|can|explain)\b/i;

// "Kannst du notieren: …?" is a note, "Idee: …?" a thought, whatever stands at the end (0.55.1)
const PLEASE_NOTE = /^(?:kannst|könntest|koenntest|würdest|wuerdest|can|could|would) (?:du|you) (?:(?:dir|mir|bitte|mal|das|kurz|please) )*(?:notieren|aufschreiben|merken|note(?: down)?|write down|remember)\s*[:,-]\s*(.+?)\s*\?*$/i;
const THOUGHT = /^(?:idee|gedanke|einfall|todo|to-do|frage an mich|idea|thought)\s*[:–-]/i;
// What Claude may be asked by itself: a question word at the start, "?" at the end, and nothing that looks like a note.
// In doubt it stays here and the button "Claude fragen" is there. Stricter than understand on purpose.
const ASKS = /^(?:was|wer|wen|wem|wie|warum|wieso|weshalb|wo|wann|welche[rsnm]?|woher|wohin|wozu|womit|wodurch|gibt es|what|who|how|why|where|when|which|is there|are there)\b[^:]*\?$/i;
const NOTES = /notier|notiz|aufschreib|schreib\S* .*\bauf\b|\bmerk|erinner|note down|write down|remember|remind/i;
export function plainQuestion(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  return ASKS.test(text) && !NOTES.test(text) && understand(text).intent === 'ask';
}

// 31.12. (ENTE: "wenn ich am Anfang direkt Note sage, soll dann Note Doppelpunkt"): nobody says the colon. A dictated text
// that begins with the word of an order counts as if it were typed with it: "Note Milch kaufen" → "Notiz: Milch kaufen".
// Only for what was spoken, only at the start, and not where a sentence is about notes or cards ("Notiz ist weg").
const SPOKEN = [
  ['Notiz: ', /^(?:(?:neue|eine|new|a)\s+)?(?:notiz|note|notes)(?!\p{L})/iu],
  ['Karte: ', /^(?:(?:neue|eine|new|a)\s+)?(?:karte|card)(?!\p{L})/iu],
];
const ABOUT = /^(?:ist|sind|war|waren|wird|werden|wurde|hat|haben|hatte|kann|können|soll|sollte|muss|müssen|geht|gibt|steht|fehlt|liegt|oder|und|von|vom|die|der|das|ich|wir|is|are|was|were|has|have|can|should|must|or|and|that|which)(?!\p{L})/iu;
export function spokenOrder(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim().replace(/^(?:(?:hey|hallo|okay|ok)\s+)?loom[,.!:]?\s+(?=\p{L})/iu, '');
  for (const [head, re] of SPOKEN) {
    const m = text.match(re);
    if (!m) continue;
    const mark = text.slice(m[0].length).match(/^\s*(?:doppelpunkt|colon)?\s*[:,.–-]*\s*/i)[0];
    const rest = text.slice(m[0].length + mark.length);
    // a mark after the word (you paused there) makes it an order in any case
    if (!rest || (!/[:.,–-]|doppelpunkt|colon/i.test(mark) && (ABOUT.test(rest) || /\?$/.test(rest)))) return String(raw);
    return head + rest;
  }
  return String(raw);
}

export function understand(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return { intent: 'none', arg: '' };
  // 0.59.4: a spoken order may end with a full stop now (punctuate.js); it is no part of the name or the search. Notes keep it.
  const order = text.replace(/([^.\s])\.$/, '$1');
  for (const re of ATTACH) { const m = order.match(re); if (m) return { intent: 'attach', arg: m[1].trim() }; }
  for (const [intent, re] of VERBS) {
    const m = (intent === 'note' ? text : order).match(re);
    if (!m) continue;
    const arg = (m[1] || '').trim();
    if (intent === 'note') { const into = intoProject(arg); return { intent, arg: into.rest, target: into.project }; }
    return { intent, arg };
  }
  const please = text.match(PLEASE_NOTE);
  if (please) { const into = intoProject(please[1]); return { intent: 'note', arg: into.rest, target: into.project }; }
  if (!THOUGHT.test(text) && QUESTION.test(text)) return { intent: 'ask', arg: text };
  return { intent: 'say', arg: text };
}

// "in ToolLib: Farben prüfen" → the project ToolLib and "Farben prüfen" (the longest title that fits wins)
function intoProject(arg) {
  const m = arg.match(/^(?:in|ins|bei|zu|zum|für|fuer|to|into|for)\s+(.+)$/i);
  if (!m) return { project: null, rest: arg };
  const rest = normalize(m[1]);
  let best = null;
  for (const p of projects()) {
    const name = normalize(p.title);
    if (name && rest.startsWith(name) && (!best || name.length > normalize(best.title).length)) best = p;
  }
  if (!best) return { project: null, rest: arg };
  const cut = m[1].slice(best.title.length).replace(/^[\s:,.–-]+/, '');
  return { project: best, rest: cut };
}

// The node a few words mean: its title, another name or the best hit of the search.
export function nodeFor(words) {
  const want = normalize(words).replace(/^(?:die|der|das|den|the|a|an|mein(?:e|en)?|my)\s+/, '');
  if (!want) return null;
  const all = allNodes().filter((d) => !d.conflict);
  const exact = all.find((d) => [d.title, d.title_de, ...(d.aliases || [])].some((n) => n && normalize(n) === want));
  return exact || searchNodes(words, { limit: 1 })[0] || null;
}
// "Öffne …" goes there by itself only when the title says it too: every word that counts stands in one of its names.
// Otherwise the best hits, to choose from (0.56.2; "open question" opened some clip).
export function openFor(words) {
  const d = nodeFor(words);
  if (!d) return { sure: null, maybe: [] };
  const names = [d.title, d.title_de, d.slug, ...(d.aliases || [])].filter(Boolean).map((n) => normalize(n));
  const want = keyWords(words);
  const inName = names.some((n) => { const has = n.split(/[^a-z0-9äöü+]+/); return n === normalize(words) || (want.length && want.every((w) => has.some((x) => near(x, w) || (w.length > 3 && x.includes(w))))); });
  return inName ? { sure: d, maybe: [] } : { sure: null, maybe: searchNodes(words, { limit: 3 }) };
}

// ------------------------------------------------------------------ answers from your knowledge
const STOP = new Set(('der die das den dem des ein eine einen einem einer und oder aber ist sind war was wer wie warum wieso weshalb wo wann welche welcher welches '
  + 'gibt es mir mich ich du dir eigentlich denn noch schon nur auch so zu im in am an auf aus bei mit nach von vor fur fuer uber ueber um wird werden kann '
  + 'man mal bitte eigentlich genau jetzt hier dort sein seine ihr ihre diese dieser dieses wenn dann weil dass ob gibt '
  + 'the a an and or but is are was were what who how why where when which does do can of in on at to for with from about it this that there explain erklar erklare '
  + 'please one you your my me i we our they them be been get make').split(' '));
// two words count as the same when they agree in their first letters (chirale ~ chiral, anomalie ~ anomaly): good
// enough across German and English without a dictionary
export function near(a, b) {
  if (a === b) return true;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  return p >= 5 || (p >= 4 && Math.min(a.length, b.length) <= 6 && Math.abs(a.length - b.length) <= 2);
}
const keyWords = (text) => normalize(text).split(/[^a-z0-9äöü+-]+/).filter((w) => w.length > 1 && !STOP.has(w));

function sentences(md) {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' ').replace(/^#+\s.*$/gm, ' ').replace(/^:::.*$/gm, ' ')
    .replace(/([.!?])\s+/g, '$1\n').split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 12 && x.length < 420);
}

// The best few sentences for a question, each from one node, with the formula of a card when it has one.
// within (0.37.0): a Set of slugs, the knowledge of the chat's project; a hit outside it is only counted (outside)
export async function answerFrom(question, { lang = 'en', limit = 3, within = null } = {}) {
  const words = keyWords(question);
  const query = words.join(' ');
  if (!query) return { found: [], query, outside: 0 };
  const all = searchNodes(query, { limit: within ? 40 : 8 }).filter((d) => !['project', 'library', 'research'].includes(d.type));
  const hits = within ? all.filter((d) => within.has(d.slug)).slice(0, 8) : all;
  const outside = within ? all.length - all.filter((d) => within.has(d.slug)).length : 0;
  const stems = [...new Set(words.map((w) => stem(w)))];
  const hit = (list) => stems.filter((q) => list.some((w) => near(q, w))).length;
  const scored = [];
  for (const [rank, d] of hits.entries()) {
    let body = '';
    try { body = localize(parseNode(await readNodeText(d.path), d.path).body, lang); } catch { continue; }
    let best = null;
    for (const s of sentences(body)) {
      const n = hit(keyWords(s).map((w) => stem(w)));
      const score = n / Math.max(1, stems.length) + 0.15 / (rank + 1);
      if (!best || score > best.score) best = { s, score };
    }
    const lead = d.lead?.[lang] || d.lead?.en || '';
    // only what really speaks about the question: a sentence with one of its words, or a title that names one
    const named = hit(keyWords([d.title, d.title_de, ...(d.aliases || [])].filter(Boolean).join(' ')).map((w) => stem(w))) > 0;
    const said = best && best.score > 0.2;
    if (!said && !named) continue;
    const quote = said ? best.s : lead;
    if (!quote && !firstFormula(body)) continue;
    scored.push({ d, quote, tex: firstFormula(body) || '', score: (best?.score || 0.1) + 0.3 / (rank + 1) });
  }
  scored.sort((a, b) => b.score - a.score);
  return { found: scored.slice(0, limit), query, outside };
}

// ------------------------------------------------------------------ suggestions, always with a reason
// Each is { key, text, why, chip: { label, act, arg } }; what you set aside (pref loom.dismissed) does not come again
// the same day.
// 0.37.3: `project` keeps the suggestions to that project (in its page Loom spoke of the focus project before);
// `skipNext` leaves out the next step where the page already shows it (the light on Heute, the project's head).
export function suggestions({ max = 1, dismissed = [], project = '', skipNext = false } = {}) {
  const out = [];
  const f = project ? projects().find((p) => p.path === project) : focusProject();
  if (f?.steps?.next && !skipNext) out.push({ key: `next:${f.path}:${f.steps.next}`, text: f.steps.next, why: 'next', whyArg: f.title, chip: { label: 'go', act: 'open', arg: f.path } });
  const waiting = (project ? (f ? [f] : []) : projects().filter((p) => p.state === 'active')).filter((p) => p.steps?.wait).slice(0, 1);
  for (const p of waiting) {
    const step = (p.steps.list || []).find((x) => x.status === 'wait');
    if (step) out.push({ key: `wait:${p.path}:${step.text}`, text: step.text, why: 'wait', whyArg: p.title, chip: { label: 'open', act: 'open', arg: p.path } });
  }
  const box = project ? [] : inbox();
  if (box.length) out.push({ key: `inbox:${box.length}`, text: String(box.length), why: 'inbox', chip: { label: 'open', act: 'open', arg: '#/m/inbox' } });
  for (const x of project ? [] : pathsInProgress().slice(0, 1)) {
    const states = stepStates(x.node);
    out.push({ key: `path:${x.node.path}`, text: x.node.title, why: 'path', whyArg: `${doneCount(states)}/${x.node.pathSteps.length}`, chip: { label: 'go', act: 'open', arg: x.node.path } });
  }
  const notes = (f ? f.links : []).map((slug) => allNodes().find((d) => d.slug === slug)).filter((d) => d?.type === 'note' && /\$|=/.test(d.lead?.en || d.title || ''));
  if (notes[0]) out.push({ key: `card:${notes[0].path}`, text: notes[0].title, why: 'card', chip: { label: 'card', act: 'card', arg: notes[0].path } });
  // 0.55.1: two cards that say they belong together (one gives what the other needs) and are not linked yet
  if (out.filter((x) => !dismissed.includes(x.key)).length < max) {
    const held = (f ? f.links : []).map((slug) => nodeBySlug(slug)).filter((d) => d && !d.conflict && (d.needs || []).length);
    const x = newTie(held.filter((d) => !dismissed.some((k) => k.startsWith(`tie:${d.slug}:`))));
    if (x) out.push({ key: `tie:${x.from.slug}:${x.to.slug}`, text: `${x.from.title} · ${x.to.title}`, why: 'tie', whyArg: x.why, chip: { label: 'tie', act: 'tie', arg: [x.from.slug, x.to.slug] } });
  }
  return out.filter((x) => !dismissed.includes(x.key)).slice(0, max);
}

// What Loom understands, for the little help in the conversation.
export const INTENTS = ['ask', 'note', 'noteIn', 'card', 'search', 'open', 'research', 'attach', 'next', 'deeper', 'surface'];
export const nodeOf = (path) => nodeByPath(path);
