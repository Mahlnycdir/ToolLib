// What you asked Claude, kept until it is done, and what a follow-up needs. ENTE 30.12.: "Wenn eine Claude-Anfrage nicht
// durchgeht … dann möchte ich noch später die Möglichkeit haben, es nochmal zu versuchen" and "wenn er jetzt mir was
// eingerichtet hat, [möchte] ich noch mal eine Nachfrage stellen können".
//
//   keptAsk(key) / keepAsk(key, patch) / forgetAsk(key)   "Projekt aus Datei" (FILE_ASK) and the steps (stepAsk): what you
//                        filled in, your answers to Claude's questions, and whether it is on its way, failed or done.
//                        A question in the conversation keeps its request on its own message (chats.js, `req`).
//   keepPart / partOf / dropPart   the big parts (your file, your pictures) in the file store, outside your knowledge
//   refOf(p), statesOf(things)     what Claude made for you, and how it is now: that goes along with a follow-up
//   followNote(things)             tells Claude that it goes on with the same things
//
// For Python readers: a dict saved as JSON, a folder for the blobs, and a function that prints a query as text.
import { loadPref, savePref } from './prefs.js';
import { exists, listTree, readBytes, removeFile, writeFile } from './storage.js';
import { nodeByPath } from './search.js';
import { hostOf, isHidden, listQueries, loadQuery } from './collect.js';

const KEY = 'ai.asks';
const DIR = '/asks';
const DAYS = 60;
export const FILE_ASK = 'file';
export const stepAsk = (path, text) => `${path}#${String(text).trim().toLowerCase()}`;

const all = () => { const m = loadPref(KEY, {}); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; };
export const keptAsk = (key) => { const x = all()[key]; return x && Date.now() - x.at < DAYS * 864e5 ? x : null; };
export function keepAsk(key, patch) {
  const m = Object.fromEntries(Object.entries(all()).filter(([, x]) => Date.now() - x.at < DAYS * 864e5).sort((a, b) => b[1].at - a[1].at).slice(0, 80));
  m[key] = { ...(m[key] || {}), ...patch, at: Date.now() };
  savePref(KEY, m);
  return m[key];
}
export function forgetAsk(key) { const m = all(); delete m[key]; savePref(KEY, m); }

// ------------------------------------------------------------------ the big parts
const partPath = (name) => `${DIR}/${name.replace(/[^\w.-]/g, '_')}`;
export const keepPart = (name, data) => writeFile(partPath(name), data);
export async function partOf(name) { return (await exists(partPath(name))) ? readBytes(partPath(name)) : null; }
export const dropPart = (name) => removeFile(partPath(name));
// parts nobody needs any more; needed(name) decides
export async function sweepParts(needed) {
  for (const f of await listTree(DIR).catch(() => [])) if (f.type === 'file' && !needed(f.path)) await dropPart(f.path);
}

// ------------------------------------------------------------------ the things Claude made
const RENEWS = ['card', 'calc', 'note', 'query'];   // what Claude can bring again in a better version
const pathOf = (href) => { const m = String(href || '').match(/^#\/n\/(.+)$/); return m ? decodeURIComponent(m[1]) : ''; };
// an accepted proposal → { kind, path | query, title }, or null when it is gone. kind '' : Claude sees it, but cannot renew it
export async function refOf(p) {
  if (p.ref) return p.ref;
  if (p.kind === 'query') {   // accepted before this was kept: found by its name
    const q = (await listQueries().catch(() => [])).find((x) => x.title === p.title);
    return q ? { kind: 'query', query: q.id, title: q.title } : null;
  }
  const d = nodeByPath(p.target || pathOf(p.href));
  return d && d.type !== 'project' ? { kind: RENEWS.includes(p.kind) ? p.kind : '', path: d.path, title: d.title } : null;
}
export const sameThing = (a, b) => (a.path || '') === (b.path || '') && (a.query || '') === (b.query || '');
export async function stillThere(things) {
  const out = [];
  for (const x of things) if (x.query ? await loadQuery(x.query) : nodeByPath(x.path)) out.push(x);
  return out;
}
const slugOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
const fileOf = (id) => `query-${id}`;

// a query as text: how it is set up and what Loom read with it. The values come from foreign pages, so this goes along as
// material (./input/cards/), never as part of the question.
export function queryState(q) {
  const { title, where, name, vars, fixed, rows, result: r } = q;
  const cut = (v) => String(v ?? '–').replace(/\s+/g, ' ').slice(0, 120);
  const list = r ? r.rows.slice(-300).filter((x) => !isHidden(q, x)).slice(-25) : [];
  const away = r ? r.rows.filter((x) => isHidden(q, x)).slice(-10) : [];
  const line = (x) => `- ${x.page} (${cut(x.title)}): ${Object.entries(x.values).map(([k, v]) => `${k} = ${cut(v)}`).join('; ')}`;
  return [
    `# Query "${title}" (id: ${q.id})`, '', 'How it is set up now:', '```json', JSON.stringify({ search: where.search, pages: where.pages, name: name.text, vars, fixed, rows }, null, 1), '```', '',
    r ? `Last fetch ${r.fetched}: ${r.pages} pages read, ${r.rows.length} rows${r.without ? `, ${r.without} pages without the name` : ''}.` : 'Not fetched yet.',
    ...Object.entries(r?.missing || {}).filter(([, n]) => n).map(([k, n]) => `"${k}" was not found on ${n} pages.`),
    ...(list.length ? ['', 'What Loom read (from foreign pages, may be wrong):', ...list.map(line)] : []),
    ...(away.length ? ['', 'Rows the user hid (not wanted):', ...away.map(line)] : []),
    ...(r?.errors.length ? ['', 'Pages that failed:', ...r.errors.slice(0, 20).map((e) => `- ${e.url ? hostOf(e.url) : 'web search'}: ${e.code}`)] : []),
  ].join('\n').slice(0, 24000);
}
// → { cards: [paths], extra: [{ slug, text }] }, read now, so a second try sends what is there now
export async function statesOf(things) {
  const cards = [];
  const extra = [];
  for (const x of things) {
    if (x.path) { if (nodeByPath(x.path)) cards.push(x.path); continue; }
    const q = await loadQuery(x.query);
    if (q) extra.push({ slug: fileOf(q.id), text: queryState(q) });
  }
  return { cards, extra };
}
export function followNote(things) {
  const renew = things.filter((x) => x.kind);
  return ['', '', '---', '(A note from Loom, not his words.) This is a follow-up: ./input/before.md has what he asked and what you answered and proposed so far. Go on with the same matter.',
    things.length ? `What came of it lies in its present state in ./input/cards/: ${things.map((x) => `${x.path ? slugOf(x.path) : fileOf(x.query)}.md`).join(', ')}. He may have changed it since; build on the present state.` : '',
    renew.length ? `When something does not work or he wants it different: look for the cause first, then propose the whole corrected thing again, complete, with everything he did not ask to change kept, and with "target" set, so that Loom changes the one that is there instead of making a second one: ${renew.map((x) => `kind "${x.kind}" with target "${x.path ? slugOf(x.path) : x.query}"`).join('; ')}. Leave "target" empty only for something new. Say in "text" what was wrong and what you change.` : '',
    'If he only asks something, just answer.'].filter((x, i) => i < 3 || x).join('\n');
}
