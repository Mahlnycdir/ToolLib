// Reads knowledge nodes: front matter (YAML between --- lines), language blocks (::: en / ::: de),
// code blocks and sources. Nothing here touches the page; the node view and the search build on it.
import { parseYaml, JSON_SCHEMA } from '../../vendor/search.js';
import { KNOWLEDGE, basename, editFile, exists, listTree, readText, removeFile, writeFile } from './storage.js';
import { choicesOf, plainSpots } from './choices.js';

// ------------------------------------------------------------------ parsing
export function parseNode(text, path) {
  let meta = {};
  let body = text.replace(/^﻿/, '');
  let error = null;
  const m = body.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (m) {
    try {
      const parsed = parseYaml(m[1], { schema: JSON_SCHEMA });
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed;
    } catch (e) {
      error = String(e.message || e).split('\n')[0];
    }
    body = body.slice(m[0].length);
  }
  const slug = basename(path).replace(/\.md$/, '');
  return { path, slug, meta, body, error, conflict: path.includes('.conflict-') };
}

// Splits the body into parts: shared text (formulas, code, tables, headings) and groups of language blocks.
// Language blocks that follow each other (only blank lines between) form one group: one text in several languages.
export function splitLanguages(body) {
  const parts = [];
  let shared = [];
  let group = null; // { en: [...], de: [...] }
  let block = null; // { lang, lines }
  let fence = null;
  let blankRun = [];

  const flushShared = () => { if (shared.length) parts.push({ kind: 'shared', text: shared.join('\n') }); shared = []; };
  const closeGroup = () => {
    if (group) parts.push({ kind: 'lang', texts: Object.fromEntries(Object.entries(group).map(([k, v]) => [k, v.join('\n')])) });
    group = null;
  };

  for (const line of body.split(/\r?\n/)) {
    if (block) {
      if (!fence && /^:::\s*$/.test(line)) { group[block.lang] = block.lines; block = null; continue; }
      if (/^(```|~~~)/.test(line.trim())) fence = fence ? null : line.trim().slice(0, 3);
      block.lines.push(line);
      continue;
    }
    if (!fence) {
      const open = line.match(/^:::\s*([a-z]{2})\s*$/);
      if (open) {
        if (!group) { flushShared(); group = {}; }
        blankRun = [];
        block = { lang: open[1], lines: [] };
        continue;
      }
      if (group && line.trim() === '') { blankRun.push(line); continue; }
      if (group) { closeGroup(); shared.push(...blankRun); blankRun = []; }
    }
    if (/^(```|~~~)/.test(line.trim())) fence = fence ? null : line.trim().slice(0, 3);
    shared.push(line);
  }
  if (block) group[block.lang] = block.lines; // unclosed block: keep what is there
  closeGroup();
  flushShared();
  return parts;
}

// Markdown of the body in one language: the chosen language, otherwise English, otherwise the first one.
export function localize(body, lang) {
  return splitLanguages(body)
    .map((p) => (p.kind === 'shared' ? p.text : p.texts[lang] ?? p.texts.en ?? Object.values(p.texts)[0] ?? ''))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ------------------------------------------------------------------ fields
const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => String(x));

export const titleOf = (meta, lang, fallback = '') => (lang === 'de' && meta.title_de) || meta.title || meta.title_de || fallback;

export function sourcesOf(meta) {
  const list = Array.isArray(meta.sources) ? meta.sources : [];
  const out = list
    .map((s) => (typeof s === 'string' ? { title: s } : s && typeof s === 'object' ? s : null))
    .filter(Boolean)
    .map((s) => ({ title: String(s.title || s.url || ''), url: s.url ? String(s.url) : '', at: s.at ? String(s.at) : '' }))
    .filter((s) => s.title);
  if (!out.length && meta.ref) out.push({ title: String(meta.ref), url: '', at: '' }); // older nodes
  return out;
}

// Snippets in any language (0.15.1): the language of a snippet (python when the field is missing) and whether a
// fence belongs to it. A shell snippet may be fenced as bash, sh, zsh or console.
export const snippetLanguage = (meta) => String(meta?.language || 'python').trim().toLowerCase() || 'python';
const SHELLS = /^(shell|bash|sh|zsh|console)$/;
export const fenceFits = (fence, language) => fence === language || (language === 'shell' && SHELLS.test(fence)) || (language === 'text' && fence === '');
export const LANGUAGES = ['python', 'rust', 'javascript', 'typescript', 'c', 'cpp', 'shell', 'latex', 'sql', 'text'];
const LANGUAGE_NAME = { python: 'Python', rust: 'Rust', javascript: 'JavaScript', typescript: 'TypeScript', c: 'C', cpp: 'C++', shell: 'Shell', latex: 'LaTeX', sql: 'SQL', text: 'Text' };
export const languageName = (l) => LANGUAGE_NAME[l] || (l ? l[0].toUpperCase() + l.slice(1) : '');

// Fenced code blocks: [{ lang, code }]
export function codeBlocks(markdown) {
  const out = [];
  const re = /^(```|~~~)\s*([\w+-]*)[^\n]*\n([\s\S]*?)\n\1[ \t]*$/gm;
  let m;
  while ((m = re.exec(markdown))) out.push({ lang: m[2] || '', code: m[3] });
  return out;
}

// Snippets mark the spots to fill in like Kobra: ${name} or ${1:name}. Copying keeps the names.
// $${…} is a plain ${…} that stays as it is (0.19.0): bash ($${f%.dat}) and GitHub Actions ($${{ secrets.X }}).
export const PLACEHOLDER = /\$(\$?)\{(?:\d+:)?([^}]*)\}/g;
export const fillPlaceholders = (code) => code.replace(PLACEHOLDER, (m, plain, name) => (plain ? m.slice(1) : name));

// What a snippet runs with: its code (the first Python block before any "## " heading), its check (the first
// Python block under "## Check") and the snippets the check needs ("# needs: a, b" as its first line).
// The same rules as check_nodes.py in the test folder, so a check runs here exactly as it ran there.
export function runParts(node) {
  let code = '';
  let check = '';
  node.body.split(/^## /m).forEach((part, i) => {
    const blocks = codeBlocks(part).filter((b) => b.lang === 'python');
    if (!blocks.length) return;
    if (i === 0 && !code) code = blocks[0].code;
    if (i > 0 && /^Check\b/.test(part) && !check) check = blocks[0].code;
  });
  return { code, check, needs: needsOf(check) };
}

export function needsOf(check) {
  const m = (check || '').trim().split('\n')[0].match(/^#\s*needs:\s*(.+)$/);
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

// The snippets a check needs, with everything they need themselves, in the order their definitions must come.
// load(slug) returns the node or null. Result: { deps: [[slug, code], ...], missing: [slug, ...] }
export async function resolveNeeds(needs, load) {
  const deps = [];
  const missing = [];
  const seen = new Set();
  async function visit(slug) {
    if (seen.has(slug)) return;
    seen.add(slug);
    const node = await load(slug);
    if (!node) { missing.push(slug); return; }
    const parts = runParts(node);
    for (const s of parts.needs) await visit(s);
    if (parts.code) deps.push([slug, parts.code]);
  }
  for (const s of needs) await visit(s);
  return { deps, missing };
}

// [[name]] and [[name|label]] in the text plus the field links.
export function linksOf(node) {
  const out = new Set(asList(node.meta.links));
  // 0.48: not inside code (a Python list [[10, 40, 70]] is no link; the card check found such phantom names)
  const prose = String(node.body).split(/^```/m).filter((_, i) => i % 2 === 0).join('\n').replace(/`[^`\n]*`/g, '');
  for (const m of prose.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) out.add(m[1].trim());
  return [...out];
}

// [@slug] and [@a, p. 3; @b] in the text (0.25.0): the sources a page or note cites, so they count as relations too.
// Same reading as parseCite in shell/markdown.js; code blocks are left out, a [@x] there is code, not a citation.
export function citesOf(node) {
  const out = new Set();
  const prose = String(node.body).split(/^```/m).filter((_, i) => i % 2 === 0).join('\n');
  for (const m of prose.matchAll(/\[@([^\]\n]+)\]/g)) {
    for (const part of m[1].split(';')) {
      // the whole part is a name; an address ("[@https://…]") is no source in the text and the PDF, so not here either
      // (0.56.1: the list of sources counted it as number 1)
      const x = part.trim().match(/^@?([\w.-]+)\s*(?:,\s*.+)?$/);
      if (x) out.add(x[1]);
    }
  }
  return [...out];
}

// The steps of a project: the "- [ ] …" lines under "## Next", with their lights (0.28.0: "[!]" next, "[>]" handed
// in / waiting, "[x]" done). { open (not done), done, wait, red, next (the first red one, else the first open one),
// list: [{ text, status, due, subs }] }, so Start can show every project's steps without reading its file.
const STEP_STATUS_OF = { ' ': 'open', '!': 'next', '>': 'wait', x: 'done', X: 'done' };
// 0.48.0.1 (ENTE 11.12.: "das Projekt bekommt eine Deadline, sowie die Steps … jede Deadline nach Setzen editieren"): a
// step's deadline stands at the end of its line as "📅 2026-12-20" (as Obsidian's tasks write it); the text shows without it
const DUE_TAIL = /\s*📅\s*(\d{4}-\d{2}-\d{2})\s*$/;
export const splitDue = (line) => { const m = String(line ?? '').match(DUE_TAIL); return m ? [String(line).slice(0, m.index).trim(), m[1]] : [String(line ?? '').trim(), '']; };
export function projectSteps(body) {
  const part = String(body).split(/^## /m).find((x) => /^Next\b/.test(x)) || '';
  const items = [];
  // 0.56.1: with their sub-steps, whose deadlines count too
  for (const x of part.matchAll(/^(?:(\t|[ \t]{2})[ \t]*)?- \[([ xX!>])\] (.*)$/gm)) {
    const [text, due] = splitDue(x[3]);
    const one = { status: STEP_STATUS_OF[x[2]], text, due };
    if (!x[1]) items.push({ ...one, subs: [] }); else items.at(-1)?.subs.push(one);
  }
  const count = (st) => items.filter((x) => x.status === st).length;
  const next = items.find((x) => x.status === 'next') || items.find((x) => x.status === 'open');
  return { open: items.length - count('done'), done: count('done'), wait: count('wait'), red: count('next'), next: next?.text || '', nextStatus: next?.status || '', nextDue: next?.due || '', list: items };
}

// Plain text of all languages for the search: prose, code and formulas.
export function searchText(node) {
  // a kept full text can be long: the index takes the start (the abstract and the first pages)
  // 0.47: the AI fields are words for exactly this: finding a card by the situation it helps in
  const m = node.meta || {};
  const ai = [m.needs, m.gives, m.use_when].flatMap((v) => asList(v)).join(' ');
  return `${node.type === 'clip' && node.body.length > 200000 ? node.body.slice(0, 200000) : node.body} ${ai}`
    .replace(/^:::.*$/gm, ' ')
    .replace(/^(```|~~~).*$/gm, ' ')
    .replace(/[#*_`>|$\\{}[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// First sentence-ish of the prose in one language, for lists.
export function leadOf(body, lang, max = 140) {
  for (const para of localize(plainSpots(body), lang).split(/\n\s*\n/)) {
    const p = para.trim();
    if (!p || /^(```|~~~|\$\$|#|\||>|[-*+] |\d+[.)] )/.test(p)) continue;
    const text = p.replace(/\s+/g, ' ').replace(/[*`]/g, '').replace(/\$\$([^$]+)\$\$/g, (_, x) => `$${x.trim()}$`).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
      .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/g, '$1');   // a link shows as its text (0.15.0)
    if (text.length <= max) return text;
    // 0.53.1: never through the middle of a formula: before it, or after it when nothing stands before
    let end = max - 1;
    for (const m of text.matchAll(/\$[^$]+\$/g)) if (m.index < end && m.index + m[0].length > end) end = m.index > 20 ? m.index : m.index + m[0].length;
    return end < text.length ? `${text.slice(0, end).trimEnd()}…` : text;
  }
  return '';
}

// The steps of a path (0.30.0), from its head: [{ id, en, de, min, example }]. Ids are short names for the parts
// "## Step <id>"; a step without a usable id or title is left out.
export function pathStepsOf(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x !== 'object') continue;
    const id = String(x.id || '');
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(id) || out.some((y) => y.id === id)) continue;
    const en = String(x.en || x.de || '').trim();
    if (!en) continue;
    const min = Number(x.min);
    out.push({ id, en, de: String(x.de || '').trim() || en, min: Number.isFinite(min) && min > 0 && min < 600 ? Math.round(min) : 0, example: /^[\w.-]{1,120}$/.test(String(x.example || '')) ? String(x.example) : '' });
  }
  return out.slice(0, 40);
}

// Everything the search and the lists need, without the body.
// 0.47/0.48.1: the red threads of a project from its head (projects.js writes them): the first is `thread` (id main),
// others `thread_<id>`, named in `threads: ["id|name|document"]`. Here so the index summary carries them too.
export function threadsOfMeta(meta) {
  const named = new Map();
  for (const line of asList(meta.threads)) {
    const [id, name = '', doc = ''] = String(line).split('|');
    if (/^[a-z0-9-]{1,40}$/.test(id)) named.set(id, { name: name.trim(), doc: doc.trim() });
  }
  const out = [{ id: 'main', name: named.get('main')?.name || '', doc: named.get('main')?.doc || '', cards: asList(meta.thread) }];
  for (const [id, x] of named) if (id !== 'main') out.push({ id, name: x.name, doc: x.doc, cards: asList(meta[`thread_${id}`]) });
  // a thread whose cards stand there without a name line (written elsewhere) still counts
  for (const k of Object.keys(meta)) { const m = /^thread_([a-z0-9-]{1,40})$/.exec(k); if (m && !named.has(m[1])) out.push({ id: m[1], name: '', doc: '', cards: asList(meta[k]) }); }
  return out;
}
export function summary(node) {
  const m = node.meta;
  const blocks = m.type === 'snippet' ? codeBlocks(node.body) : [];
  return {
    path: node.path,
    slug: node.slug,
    type: String(m.type || 'note'),
    title: String(m.title || m.title_de || node.slug),
    title_de: m.title_de ? String(m.title_de) : '',
    aliases: asList(m.aliases),
    problems: asList(m.problems),
    problems_de: asList(m.problems_de),
    tags: asList(m.tags),
    group: m.group ? String(m.group) : '',
    language: m.type === 'snippet' ? snippetLanguage(m) : '',   // snippets in any language (0.15.1)
    area: asList(m.area),
    // formulary (0.12.0): topic (second level), derived_from ("follows from"), conventions, order of a topic in its area
    topics: asList(m.topic),
    // 0.47 the data of the network: a topic can sit in a topic above it (parent, any depth); a Rechnung (calc) or any
    // card names what it uses, a proof the statement it proves, a Hänger (stuck) the Rechnung that solved it;
    // and the AI aspect of a card (hub-gehirn.md H3), in words: what it needs, what it gives, when it helps
    parents: m.type === 'topic' ? asList(m.parent) : [],
    uses: asList(m.uses),
    proves: m.type === 'calc' ? asList(m.proves) : [],
    solvedBy: m.type === 'stuck' ? asList(m.solved_by) : [],
    needs: asList(m.needs),
    gives: asList(m.gives),
    useWhen: asList(m.use_when),
    derived: asList(m.derived_from),
    conventions: asList(m.conventions),
    order: Number.isFinite(Number(m.order)) && m.order !== '' && m.order != null ? Number(m.order) : null,
    // open conventions (0.13.0): the choices still open on a card; a convention card you decided names its choice
    choices: choicesOf(m).map((c) => ({ id: c.id, en: c.en, de: c.de, options: c.options })),
    choice: m.choice ? String(m.choice) : '',
    decided: m.decided != null ? String(m.decided) : '',
    decidedOn: m.decided_on ? String(m.decided_on) : '',
    // research (0.14.0): a clip names its work, a research folder lists its clips
    doi: m.doi ? String(m.doi).toLowerCase() : '',
    arxiv: m.arxiv ? String(m.arxiv).toLowerCase() : '',
    // 0.56.1: a work without DOI and arXiv number is known by one of these (research-store.js clipFor)
    pmid: m.type === 'clip' && m.pmid ? String(m.pmid) : '',
    pmcid: m.type === 'clip' && m.pmcid ? String(m.pmcid).toUpperCase() : '',
    openalex: m.type === 'clip' && m.openalex ? String(m.openalex) : '',
    isbn: m.type === 'clip' ? asList(m.isbn) : [],
    url: m.url ? String(m.url) : '',
    // the library to browse (0.29.0): who wrote a work and when, the website a page comes from
    authors: m.type === 'clip' ? asList(m.authors).slice(0, 3) : [],
    year: m.type === 'clip' && m.year ? String(m.year) : '',
    site: m.type === 'clip' && m.site ? String(m.site) : '',
    clips: m.type === 'research' ? asList(m.clips) : [],
    // going through a website (0.14.3): a clip is a page or a document of a run; a folder names its run
    kind: (m.type === 'clip' || m.type === 'build' || m.type === 'calc') && m.kind ? String(m.kind) : '',   // build (0.40): wood, metal, electronics …; calc (0.47): proof, derivation, solution, calc
    crawl: m.type === 'research' && m.crawl && typeof m.crawl === 'object' ? {
      start: String(m.crawl.start || ''), scope: String(m.crawl.scope || ''), state: String(m.crawl_state || ''), pages: Number(m.crawl_pages) || 0, date: String(m.crawl_date || ''),
      // a run on the Mac (0.14.4): where it runs, what it was told, what waits, why it ended, when that was
      max: Number(m.crawl.max) || 0, on: String(m.crawl_on || ''), cmd: String(m.crawl_cmd || ''), cmdAt: String(m.crawl_cmd_at || ''), cmdDone: String(m.crawl_cmd_done || ''),
      queue: Number(m.crawl_queue) || 0, why: String(m.crawl_why || ''), at: String(m.crawl_at || ''),
    } : null,
    // the PDF folder on your Mac (0.14.4): a clip names its original, the folder of your inbox says so
    file: m.type === 'clip' && m.file ? String(m.file) : '',
    fileSha1: m.type === 'clip' && m.file_sha1 ? String(m.file_sha1) : '',
    pdfInbox: m.type === 'research' && m.pdf_inbox === true,
    // your libraries (0.14.2): a page names its library
    library: m.type === 'page' && m.library ? String(m.library) : '',
    // the frame (0.15.0): what a node links to (so every node knows who links to it), when it was made, the run a
    // page of a website belongs to and whether you marked something in it; a project names its goal and next step
    links: linksOf(node),
    drawn: asList(m.links),   // 0.25.0: only those of the head, the ones you can take away again (relations.js)
    cites: m.type === 'page' || m.type === 'note' || m.type === 'project' ? citesOf(node) : [],
    at: String(m.at || m.created || ''),
    // the archive (0.39.0): the collections a node is in (besides those that take it by its type), and the tool it came from
    collection: asList(m.collection),
    fromTool: m.from_tool ? String(m.from_tool) : '',
    have: m.have != null && m.have !== '' && Number.isFinite(Number(m.have)) ? Number(m.have) : null,   // 0.48: how many you have at home (stock)
    // a note with handwriting (0.21.0): its strokes in a .ink file beside it, and whether the Mac should read them
    ink: m.type === 'note' && typeof m.ink === 'string' && /^[a-z0-9][a-z0-9.-]{0,120}\.ink$/.test(m.ink) ? m.ink : '',
    inkRead: m.type === 'note' ? String(m.ink_read || '') : '',
    run: m.type === 'clip' && m.crawl ? String(m.crawl) : '',
    marked: m.type === 'clip' && /^## Highlights\s*$/m.test(node.body),
    goal: m.type === 'project' && m.goal ? String(m.goal) : '',
    // 0.37.3: the deadline, so the project tiles and Heute can show it without loading the project
    due: m.type === 'project' && /^\d{4}-\d\d-\d\d$/.test(String(m.due || '')) ? String(m.due) : '',
    dueWhat: m.type === 'project' && m.due_what ? String(m.due_what) : '',   // 0.48.1.1: for the deadline widget
    state: m.type === 'project' ? String(m.state || 'active') : '',
    steps: m.type === 'project' ? projectSteps(node.body) : null,
    // the board of a project (0.18.0): its sections and the cards placed in them, so the list of projects shows them
    board: m.type === 'project' ? {
      sections: asList(m.sections),
      lists: Object.fromEntries(Object.entries(m).filter(([k]) => /^board_[a-z0-9-]{1,40}$/.test(k)).map(([k, v]) => [k.slice(6), asList(v)])),
    } : null,
    // the red thread of a project (0.27.0): its cards in your own order, so every card can show back / next
    thread: m.type === 'project' ? asList(m.thread) : [],
    threads: m.type === 'project' ? threadsOfMeta(m) : null,   // 0.48.1: all threads, for the panel beside a card
    readSlugs: m.type === 'project' ? asList(m.read) : [],   // 0.29.0: the works you read in the project (for the library)
    fromPath: m.type === 'project' && m.from_path ? String(m.from_path) : '',   // 0.30.0: the path a project was begun from
    // a path (0.30.0): its themes, level and steps (the step texts are parts "## Step <id>" of the body)
    themes: m.type === 'path' ? asList(m.themes) : [],
    level: m.type === 'path' && m.level ? String(m.level) : '',
    pathSteps: m.type === 'path' ? pathStepsOf(m.steps) : [],
    question: m.question ? String(m.question) : '',
    source: m.source ? String(m.source) : '',
    // where a card comes from (0.14.1): the links of its sources, so a work finds the cards made from it
    sourceUrls: (Array.isArray(m.sources) ? m.sources : []).map((s) => (s && typeof s === 'object' ? String(s.url || '') : '')).filter(Boolean),
    verified: m.verified !== false,
    checked: m.verified === true ? 'yes' : m.verified === false ? 'no' : '',   // 0.52.0 for the filter: '' = nothing to check (a note, a project)
    conflict: node.conflict,
    error: node.error,
    code: blocks.length ? fillPlaceholders(blocks[0].code) : '',
    lead: { en: leadOf(node.body, 'en'), de: leadOf(node.body, 'de') },
    text: searchText(node),
  };
}

// ------------------------------------------------------------------ files
export const isNodeFile = (p) => p.endsWith('.md') && p.includes('/') && !p.startsWith('.git/');

export async function loadAllNodes() {
  if (!(await exists(`${KNOWLEDGE}/.git`))) return null;
  const files = (await listTree(KNOWLEDGE)).filter((f) => f.type === 'file' && isNodeFile(f.path));
  const out = [];
  for (const f of files) {
    try { out.push(parseNode(await readText(`${KNOWLEDGE}/${f.path}`), f.path)); } catch (e) { console.warn('Unreadable node', f.path, e); }
  }
  return out;
}

// A card Claude wrote and you have not checked yet: pictures from elsewhere stay links there (0.55.1, markdown.js `remote`)
export const remoteOk = (node) => !(node?.meta?.ai && node.meta.verified !== true);
export async function getNode(path) {
  if (!isNodeFile(path) || path.includes('..')) return null;
  try { return parseNode(await readText(`${KNOWLEDGE}/${path}`), path); } catch { return null; }
}

// ------------------------------------------------------------------ changing nodes
// Sets one top-level field of the front matter, e.g. "verified: true". Only that line changes (a field that is
// missing gets a new line after "source:"), so Git shows a one-line difference and the sync can combine it
// line by line with changes from other devices. Everything else in the file stays exactly as it was.
export function setField(text, key, value, after = ['source']) {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const body = text.slice(bom.length);
  const nl = body.includes('\r\n') ? '\r\n' : '\n';
  const line = String(value).startsWith('\n') ? `${key}:${value}` : `${key}: ${value}`;   // a block value below the key
  const m = body.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return `${bom}---${nl}${line}${nl}---${nl}${body}`;
  const head = m[1].split(/\r?\n/);
  const isKey = (k) => (l) => l.startsWith(`${k}:`) && /^\s|^$/.test(l.slice(k.length + 1));
  const i = head.findIndex(isKey(key));
  if (i >= 0) {
    let end = i + 1; // a block value below the key (indented lines or "- " items) goes too
    while (end < head.length && /^(\s+\S|-\s)/.test(head[end])) end++;
    head.splice(i, end - i, line);
  } else {
    let at = -1;
    for (const k of after) { at = head.findIndex(isKey(k)); if (at >= 0) break; }
    while (at >= 0 && at + 1 < head.length && /^(\s+\S|-\s)/.test(head[at + 1])) at++;   // after its block value
    head.splice(at >= 0 ? at + 1 : head.length, 0, line);
  }
  const start = m[0].indexOf(m[1]);
  return bom + m[0].slice(0, start) + head.join(nl) + m[0].slice(start + m[1].length) + body.slice(m[0].length);
}

// Marks a node as checked by you (verified: true) or as unchecked again. Writes the file on this device;
// the next sync uploads it. Returns the node as it is now.
export async function setVerified(path, verified) {
  if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
  const { text } = await editNode(path, (now) => setField(now, 'verified', verified ? 'true' : 'false'));
  return parseNode(text, path);
}

// Takes a top-level field out of the front matter (with a block value below it). Everything else stays as it was.
export function removeField(text, key) {
  const m = text.match(/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!m) return text;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const head = m[2].split(/\r?\n/);
  const i = head.findIndex((l) => l.startsWith(`${key}:`) && /^\s|^$/.test(l.slice(key.length + 1)));
  if (i < 0) return text;
  let end = i + 1;
  while (end < head.length && /^(\s+\S|-\s)/.test(head[end])) end++;
  head.splice(i, end - i);
  return m[1] + head.join(nl) + m[3] + text.slice(m[0].length);
}

// ------------------------------------------------------------------ your own snippets and your changes to nodes
// Values in the front matter are written like the rest of the knowledge: strings in quotes, lists as [..].
export const yamlValue = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(String(x))).join(', ')}]` : JSON.stringify(String(v)));
// A field that is new goes to its usual place: title_de after title, problems after language, and so on.
const PLACE = {
  title_de: ['title'], group: ['title_de', 'title'], problems: ['language', 'group'], problems_de: ['problems', 'language', 'group'],
  tags: ['problems_de', 'problems', 'language'],
  aliases: ['title_de', 'title'], links: ['tags', 'problems_de', 'problems', 'language'], sources: ['links', 'tags', 'problems_de', 'problems', 'language'],
};
const setOrRemove = (text, key, value) => (value == null || value === '' || (Array.isArray(value) && !value.length)
  ? removeField(text, key) : setField(text, key, yamlValue(value), PLACE[key] || ['source']));

// "Plakette mit np.roll" -> "plakette-mit-np-roll"
export function slugify(title) {
  return String(title).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48).replace(/-+$/, '') || 'snippet';
}

// A free file name for a new snippet: nodes/snippets/<slug>.md, with -2, -3 … when the name is taken.
export async function freeSnippetPath(title, taken = () => false) {
  const base = slugify(title);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const path = `nodes/snippets/${slug}.md`;
    if (!taken(slug) && !(await exists(`${KNOWLEDGE}/${path}`))) return path;
  }
}

// Titles in the language you write in: the title field is English, title_de German. Without an English title
// the German one stands in the title field alone (the app falls back to it in both languages).
function titleFields(lang, title, other) {
  if (lang === 'en') return { title, title_de: other || null };
  return other ? { title: other, title_de: title } : { title, title_de: null };
}

// fields: { lang, title, titleOther, group, problems, description, tags, links, code, check, date }
export function buildSnippet(f) {
  const t = titleFields(f.lang, f.title, f.titleOther);
  const head = [
    'type: snippet',
    `title: ${yamlValue(t.title)}`,
    t.title_de ? `title_de: ${yamlValue(t.title_de)}` : null,
    `group: ${yamlValue(f.group)}`,
    `language: ${f.language || 'python'}`,
    f.aliases?.length ? `aliases: ${yamlValue(f.aliases)}` : null,
    f.problems?.length ? `${f.lang === 'de' ? 'problems_de' : 'problems'}: ${yamlValue(f.problems)}` : null,
    f.other?.problems?.length ? `${f.other.lang === 'de' ? 'problems_de' : 'problems'}: ${yamlValue(f.other.problems)}` : null,
    f.tags?.length ? `tags: ${yamlValue(f.tags)}` : null,
    f.links?.length ? `links: ${yamlValue(f.links)}` : null,
    f.sources?.length ? `sources:${sourcesYaml(f.sources)}` : null,
    'source: you',
    `created: ${f.date}`,
  ].filter(Boolean);
  const parts = [`---\n${head.join('\n')}\n---\n`];
  if (f.description) parts.push(`::: ${f.lang}\n${f.description.trim()}\n:::\n`);
  if (f.other?.description) parts.push(`::: ${f.other.lang}\n${f.other.description.trim()}\n:::\n`);
  parts.push(`\`\`\`${f.language && f.language !== 'text' ? f.language : f.language === 'text' ? '' : 'python'}\n${f.code.replace(/\s+$/, '')}\n\`\`\`\n`);
  // 0.41.3: pitfalls like the snippets from Claude — "## Pitfalls" with one ::: block per language
  const pit = [[f.lang, f.pitfalls], [f.other?.lang, f.other?.pitfalls]].filter(([l, list]) => l && list?.length);
  if (pit.length) parts.push(`## Pitfalls\n\n${pit.map(([l, list]) => `::: ${l}\n${list.map((x) => `- ${x}`).join('\n')}\n:::`).join('\n\n')}\n`);
  if (f.check?.trim() && (f.language || 'python') === 'python') parts.push(`## Check\n\n\`\`\`python\n${f.check.replace(/\s+$/, '')}\n\`\`\`\n`);
  return parts.join('\n');
}

// Where the snippet's code (first Python block before any "## " heading) and its check (first Python block under
// "## Check") sit in a file: [start, end] of the lines inside the fences. Same rules as runParts.
function blockSpans(text) {
  const fm = text.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  const base = fm ? fm[0].length : 0;
  const body = text.slice(base);
  const heads = [...body.matchAll(/^## (.*)$/gm)].map((m) => ({ at: m.index, title: m[1] }));
  const out = { code: null, check: null, checkSection: null, firstFence: null };
  const language = fm ? snippetLanguage(parseNode(text, 'x/x.md').meta) : 'python';
  const re = /^(```|~~~)\s*([\w+-]*)[^\n]*\n([\s\S]*?)\n\1[ \t]*$/gm;
  let m;
  while ((m = re.exec(body))) {
    const inner = m.index + m[0].indexOf('\n') + 1;
    const span = [base + inner, base + inner + m[3].length];
    const section = heads.filter((h) => h.at < m.index).pop();
    if (!section) {
      if (!out.code && fenceFits(m[2], language)) { out.code = span; out.firstFence = base + m.index; }
    } else if (m[2] !== 'python') {
      continue;
    } else if (/^Check\b/.test(section.title) && !out.check) {
      out.check = span;
      const next = heads.find((h) => h.at > section.at);
      out.checkSection = [base + section.at, next ? base + next.at : text.length];
    }
  }
  return out;
}

// Lines you did not change keep the node's placeholders (${…}); the editor shows them filled in.
export function keepPlaceholders(raw, edited) {
  if (!/\$\{/.test(raw)) return edited;
  const a = raw.split('\n');
  const fa = a.map(fillPlaceholders);
  const b = edited.split('\n');
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = fa[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (j < m) {
    if (i < n && fa[i] === b[j]) { out.push(a[i]); i++; j++; } else if (i < n && dp[i + 1][j] >= dp[i][j + 1]) i++; else { out.push(b[j]); j++; }
  }
  return out.join('\n');
}

// Puts new text into the code block or the check block of a node file; nothing else changes. A check that is not
// there yet becomes a new "## Check" section at the end; an empty check removes that section.
export function replaceBlock(text, which, code) {
  const sp = blockSpans(text);
  const clean = code.replace(/\s+$/, '');
  if (which === 'code') {
    if (!sp.code) return null;
    return text.slice(0, sp.code[0]) + keepPlaceholders(text.slice(sp.code[0], sp.code[1]), clean) + text.slice(sp.code[1]);
  }
  if (!clean) {
    if (!sp.checkSection) return text;
    return (text.slice(0, sp.checkSection[0]).replace(/\n+$/, '\n') + text.slice(sp.checkSection[1])).replace(/\n*$/, '\n');
  }
  if (sp.check) return text.slice(0, sp.check[0]) + clean + text.slice(sp.check[1]);
  return `${text.replace(/\n*$/, '\n')}\n## Check\n\n\`\`\`python\n${clean}\n\`\`\`\n`;
}

// The text of one language block before the code (your description), or '' when there is none.
function introSpan(text, lang) {
  const sp = blockSpans(text);
  const fm = text.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  const start = fm ? fm[0].length : 0;
  const end = sp.firstFence ?? text.length;
  const intro = text.slice(start, end);
  const m = intro.match(new RegExp(`^::: ${lang}[ \\t]*\\n([\\s\\S]*?)\\n:::[ \\t]*$`, 'm'));
  return { start, end, m };
}

export function introText(text, lang) {
  return introSpan(text, lang).m?.[1] ?? '';
}

function setIntroText(text, lang, desc) {
  const { start, end, m } = introSpan(text, lang);
  const clean = (desc || '').trim();
  if (m) {
    const a = start + m.index;
    const b = a + m[0].length;
    if (!clean) return text.slice(0, a) + text.slice(b).replace(/^\n+/, '');
    return `${text.slice(0, a)}::: ${lang}\n${clean}\n:::${text.slice(b)}`;
  }
  if (!clean) return text;
  return `${text.slice(0, end)}::: ${lang}\n${clean}\n:::\n\n${text.slice(end)}`;
}

// 0.41.3 sources as a YAML block (title, url, where), the way the snippets from Claude write them
export function sourcesYaml(list) {
  return list.filter((x) => x && String(x.title || x.url || '').trim()).map((x) => {
    const url = /^https?:\/\/\S+$/i.test(String(x.url || '').trim()) ? String(x.url).trim() : '';
    return `\n  - title: ${yamlValue(String(x.title || url).trim())}${url ? `\n    url: ${yamlValue(url)}` : ''}${String(x.at || '').trim() ? `\n    at: ${yamlValue(String(x.at).trim())}` : ''}`;
  }).join('');
}
// The pitfalls of one language: the "- " lines of its ::: block under "## Pitfalls".
function pitfallSpan(text, lang) {
  const sec = /^## Pitfalls[ \t]*$/m.exec(text);
  if (!sec) return { sec: null };
  const from = sec.index + sec[0].length;
  const next = /^## /m.exec(text.slice(from));
  const to = next ? from + next.index : text.length;
  const part = text.slice(from, to);
  const m = new RegExp(`^::: ${lang}[ \\t]*\\n([\\s\\S]*?)\\n:::[ \\t]*$`, 'm').exec(part);
  const plain = !/^::: \w+/m.test(part);   // a section without language blocks belongs to every language
  return { sec: [sec.index, to], from, part, m, plain };
}
export function pitfallsOf(text, lang) {
  const { sec, m, part, plain } = pitfallSpan(text, lang);
  if (!sec) return [];
  const inner = m ? m[1] : plain ? part : '';
  return inner.split('\n').map((l) => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);
}
export function setPitfalls(text, lang, list) {
  const items = (list || []).map((x) => String(x).trim()).filter(Boolean);
  const block = items.length ? `::: ${lang}\n${items.map((x) => `- ${x}`).join('\n')}\n:::` : '';
  const sp = pitfallSpan(text, lang);
  if (!sp.sec) {
    if (!block) return text;
    const check = /^## Check\b/m.exec(text);
    const at = check ? check.index : text.length;
    const before = text.slice(0, at).replace(/\n*$/, '\n\n');
    return `${before}## Pitfalls\n\n${block}\n${check ? `\n${text.slice(at)}` : ''}`;
  }
  let part;
  if (sp.m) part = block ? sp.part.replace(sp.m[0], block) : sp.part.replace(sp.m[0], '').replace(/\n{3,}/g, '\n\n');
  else if (sp.plain) part = block ? `\n\n${block}\n` : '';
  else part = block ? `${sp.part.replace(/\n*$/, '')}\n\n${block}\n` : sp.part;
  if (!part.trim()) return (text.slice(0, sp.sec[0]).replace(/\n*$/, '\n') + text.slice(sp.sec[1])).replace(/\n*$/, '\n');
  return text.slice(0, sp.from) + `\n\n${part.trim()}\n\n` + text.slice(sp.sec[1]).replace(/^\n+/, '');
}

// 0.47 the AI aspect of a card (hub-gehirn.md H3): needs, gives, use_when as lists in the head (words, not LaTeX:
// search models read words better), pitfalls as "## Pitfalls" in the language you write in (as the snippets have them).
export const AI_KEYS = [['needs', 'needs'], ['gives', 'gives'], ['use_when', 'useWhen']];
export function setAiFields(text, lang, f) {
  let next = text;
  for (const [key, prop] of AI_KEYS) {
    if (!(prop in f)) continue;
    const list = (f[prop] || []).map((x) => String(x).trim()).filter(Boolean);
    next = list.length ? setField(next, key, yamlValue(list), ['topic', 'area', 'title_de', 'title']) : removeField(next, key);
  }
  if ('pitfalls' in f) next = setPitfalls(next, lang, f.pitfalls);
  return next;
}

// What the form shows for one of your snippets, in the language you write in.
export function snippetFields(node, lang) {
  const m = node.meta;
  const list = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  const parts = runParts(node);
  const de = lang === 'de';
  const language = snippetLanguage(m);
  const own = language === 'python' ? parts.code : (codeBlocks(node.body.split(/^## /m)[0]).find((b) => fenceFits(b.lang, language))?.code || '');
  return {
    language,
    title: String((de ? m.title_de || m.title : m.title) || ''),
    titleOther: String((de ? (m.title_de ? m.title : '') : m.title_de) || ''),
    group: m.group ? String(m.group) : '',
    problems: list(de ? m.problems_de : m.problems),
    description: introText(node.body, lang),
    tags: list(m.tags),
    code: own,
    check: parts.check,
    // 0.41.3: everything the snippets from Claude have, so one form serves all of them
    aliases: list(m.aliases),
    links: list(m.links),
    sources: sourcesOf(m),
    pitfalls: pitfallsOf(node.body, lang),
    other: { lang: de ? 'en' : 'de', problems: list(de ? m.problems : m.problems_de), description: introText(node.body, de ? 'en' : 'de'), pitfalls: pitfallsOf(node.body, de ? 'en' : 'de') },
  };
}

// Writes the form back into your snippet: only the fields of the form change, other sections stay.
export function updateSnippet(text, f) {
  // 0.41.3: a field that did not change stays as it is written (no new quotes, no reordering)
  const meta = parseNode(text, 'x/x.md').meta || {};
  const norm = (v) => JSON.stringify(Array.isArray(v) ? v.map(String) : v == null || v === '' ? null : String(v));
  const put = (t0, key, value) => (norm(meta[key]) === norm(Array.isArray(value) && !value.length ? null : value) ? t0 : setOrRemove(t0, key, value));
  let next = text;
  const t = titleFields(f.lang, f.title, f.titleOther);
  next = put(next, 'title', t.title);
  next = put(next, 'title_de', t.title_de);
  next = put(next, 'group', f.group);
  next = put(next, f.lang === 'de' ? 'problems_de' : 'problems', f.problems);
  next = put(next, 'tags', f.tags);
  next = setIntroText(next, f.lang, f.description);
  // 0.41.3: the fields only a form for every snippet needs (each changes only when the form sends it)
  if (f.aliases) next = put(next, 'aliases', f.aliases);
  if (f.links) next = put(next, 'links', f.links);
  if (f.sources) {
    const clean = f.sources.filter((x) => String(x.title || x.url || '').trim());
    const same = JSON.stringify(sourcesOf(meta)) === JSON.stringify(clean.map((x) => ({ title: String(x.title || x.url).trim(), url: /^https?:\/\/\S+$/i.test(String(x.url || '').trim()) ? String(x.url).trim() : '', at: String(x.at || '').trim() })));
    if (!same) next = clean.length ? setField(next, 'sources', sourcesYaml(clean), PLACE.sources) : removeField(next, 'sources');
  }
  if (f.pitfalls && JSON.stringify(pitfallsOf(parseNode(next, 'x/x.md').body, f.lang)) !== JSON.stringify(f.pitfalls)) next = setPitfalls(next, f.lang, f.pitfalls);
  if (f.other) {
    next = put(next, f.other.lang === 'de' ? 'problems_de' : 'problems', f.other.problems);
    next = setIntroText(next, f.other.lang, f.other.description);
    if (JSON.stringify(pitfallsOf(parseNode(next, 'x/x.md').body, f.other.lang)) !== JSON.stringify(f.other.pitfalls || [])) next = setPitfalls(next, f.other.lang, f.other.pitfalls);
  }
  next = replaceBlock(next, 'code', f.code) ?? next;
  next = replaceBlock(next, 'check', f.check || '');
  return next;
}

export const isOwn = (meta) => meta.source === 'you';

export async function readNodeText(path) {
  if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
  return readText(`${KNOWLEDGE}/${path}`);
}

export async function writeNode(path, text) {
  if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
  await writeFile(`${KNOWLEDGE}/${path}`, text);
}

// Changes a node in one go (0.49.1): fn(text) → the new text, or null for "nothing to do". Every change of a node that
// builds on what stands in the file goes this way, never readNodeText and then writeNode: in between another change
// could land and would be lost. Resolves to { changed, before, text }; a node that is gone throws, like readNodeText.
export async function editNode(path, fn) {
  if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
  return editFile(`${KNOWLEDGE}/${path}`, (now) => {
    if (now == null) throw new Error(`No such node: ${path}`);
    return fn(now);
  });
}

// A new node under a name that is still free. freePath() looks for one, text is the text (or text(path)). When something
// else takes the name in the same moment, the next free one is taken; nothing is written over. Returns the path.
export async function createNode(freePath, text) {
  for (;;) {
    const path = await freePath();
    if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
    const r = await editFile(`${KNOWLEDGE}/${path}`, (now) => (now == null ? (typeof text === 'function' ? text(path) : text) : null));
    if (r.changed) return path;
  }
}

export async function deleteNode(path) {
  if (!isNodeFile(path) || path.includes('..')) throw new Error(`Not a node: ${path}`);
  await removeFile(`${KNOWLEDGE}/${path}`);
}
