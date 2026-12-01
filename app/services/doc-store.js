// Documents from cards (0.40.3). ENTE (01.12.): "Karten auswählen … anordnen … ein Dokument damit erstellen, zum
// Beispiel eine PDF … A4." You pick cards, put them in your order with headings and texts between them, and the
// document is set flowing on A4 pages (shell/doc-view.js). Unlike the concept document (concept.js), which always
// takes the whole board, a document holds exactly what you chose, and a project can have several.
//
// A document is a node, nodes/docs/<slug>.md (type: document):
//   ---
//   type: document
//   title: "Chapter 2: the anomaly"
//   project: projects/master-thesis.md
//   layout: {"columns":1,"margin":20,"font":11,"serif":true,"cover":true,"toc":true,"numbers":true,"sources":true}
//   ---
//   ## Items
//   - # Introduction                       a heading (## a sub-heading)
//   - > A sentence of your own.            a text of your own (one paragraph per line)
//   - [[schwinger-model]]                  a card, everything it has
//   - [[gauge-anomaly]] | title formula    a card, only these parts (title text formula code source image)
//
// For Python readers: parse/serialize of a small line format, and buildDoc() turns it into Markdown blocks the way a
// template engine would, with numbered headings and sources.
import { t } from '../i18n/i18n.js';
import { getNode, localize, titleOf, sourcesOf, setField, slugify, writeNode } from './nodes.js';
import { nodeBySlug, refreshNode } from './search.js';
import { partText, setPart, keepInPart } from './md-parts.js';
import { firstFormula } from './library-store.js';
import { workOf, formatRef } from './cite.js';
import { KNOWLEDGE, exists } from './storage.js';
import { noteChange } from './sync.js';
import { announce } from './channel.js';
import { addToProject, skipAutoLink } from './projects.js';

export const DIR = 'nodes/docs';
export const SHOW = ['title', 'text', 'formula', 'code', 'source', 'image'];
export const LAYOUT = { columns: 1, margin: 20, font: 11, serif: true, cover: true, toc: true, numbers: true, sources: true };
const CARD = new Set(['formula', 'definition', 'theorem', 'convention', 'term', 'topic']);

// ------------------------------------------------------------------ the line format
export function parseItems(md) {
  const out = [];
  for (const raw of String(md || '').split('\n')) {
    const m0 = raw.match(/^\s*[-*]\s+(.*)$/);
    if (!m0) continue;
    const l = m0[1];
    let m = l.match(/^(#{1,2})\s+(.+)$/);
    if (m) { out.push({ kind: m[1].length === 1 ? 'h1' : 'h2', text: m[2].trim().slice(0, 200) }); continue; }
    m = l.match(/^>\s?(.*)$/);
    if (m) { out.push({ kind: 'text', text: m[1].trim().slice(0, 4000) }); continue; }
    m = l.match(/^\[\[([a-z0-9][\w.-]{0,120})\]\](?:\s*\|\s*([a-z ]+))?\s*$/i);
    if (m) {
      const show = m[2] ? m[2].trim().split(/\s+/).filter((x) => SHOW.includes(x)) : null;
      out.push({ kind: 'card', slug: m[1], show: show && show.length ? show : null });
    }
  }
  return out.slice(0, 1000);
}
export function itemsText(items) {
  return items.map((x) => {
    if (x.kind === 'h1' || x.kind === 'h2') return `- ${x.kind === 'h1' ? '#' : '##'} ${String(x.text || '').replace(/[\r\n]+/g, ' ').trim() || '…'}`;
    if (x.kind === 'text') return `- > ${String(x.text || '').replace(/[\r\n]+/g, ' ').trim()}`;
    return `- [[${x.slug}]]${x.show ? ` | ${x.show.join(' ')}` : ''}`;
  }).join('\n');
}
export function cleanLayout(v) {
  const l = v && typeof v === 'object' ? v : {};
  const pick = (k, ok) => (ok(l[k]) ? l[k] : LAYOUT[k]);
  return {
    columns: pick('columns', (x) => x === 1 || x === 2),
    margin: pick('margin', (x) => [15, 20, 25, 30].includes(x)),
    font: pick('font', (x) => [10, 11, 12, 13].includes(x)),
    serif: pick('serif', (x) => typeof x === 'boolean'),
    cover: pick('cover', (x) => typeof x === 'boolean'),
    toc: pick('toc', (x) => typeof x === 'boolean'),
    numbers: pick('numbers', (x) => typeof x === 'boolean'),
    sources: pick('sources', (x) => typeof x === 'boolean'),
  };
}
export function readDoc(node) {
  const m = node.meta || {};
  return {
    path: node.path, slug: node.slug, title: String(m.title || node.slug || ''), project: typeof m.project === 'string' ? m.project : '',
    layout: cleanLayout(m.layout), items: parseItems(partText(node.body || '', 'Items')),
  };
}
export const withItems = (text, items) => setPart(text, 'Items', keepInPart(itemsText(items)));
export const withLayout = (text, layout) => setField(text, 'layout', JSON.stringify(cleanLayout(layout)));

// The parts a card shows unless you chose: everything that makes sense for its kind.
export function defaultShow(d) {
  if (!d) return ['title', 'text'];
  if (d.type === 'clip' || d.type === 'research') return ['source'];
  if (d.type === 'snippet' || d.type === 'recipe') return ['title', 'text', 'code'];
  if (CARD.has(d.type)) return ['title', 'text', 'formula', 'source'];
  return ['title', 'text', 'image', 'source'];
}

// ------------------------------------------------------------------ building
const cut = (s, max) => (s.length > max ? `${s.slice(0, s.lastIndexOf('\n\n', max) > max * 0.5 ? s.lastIndexOf('\n\n', max) : max).trimEnd()}\n\n…` : s);
function bodyOf(node, lang, { images = true } = {}) {
  let text = localize(node.body, lang)
    .replace(/^::: ?\w*\s*$/gm, '')
    .replace(/^## (Step|Widget|Next|Notes|Calc|Time|Items|Sketch|Parts|Materials|Shopping|Links)\b[\s\S]*$/m, '')   // tool parts stay out
    .replace(/^#{1,6} (.*)$/gm, (m, x) => `*${x.trim()}*`);
  if (!images) text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

// → { blocks: [{ kind: 'h1'|'h2'|'card'|'text', md, num?, text?, slug? }], refs: [{ n, text }], missing: [slug] }
export async function buildDoc(doc, { lang = 'en', style = 'physics' } = {}) {
  const blocks = [];
  const refs = [];
  const refKey = new Map();
  const missing = [];
  const cite = (key, text) => { if (!refKey.has(key)) { refKey.set(key, refs.length + 1); refs.push({ n: refs.length + 1, text }); } return refKey.get(key); };
  let h1 = 0; let h2 = 0;
  for (const it of doc.items) {
    if (it.kind === 'h1') { h1 += 1; h2 = 0; blocks.push({ kind: 'h1', num: `${h1}`, text: it.text, md: `## ${h1} ${it.text}` }); continue; }
    if (it.kind === 'h2') { h2 += 1; const num = `${h1 || 0}.${h2}`; blocks.push({ kind: 'h2', num, text: it.text, md: `### ${num} ${it.text}` }); continue; }
    if (it.kind === 'text') { if (it.text) blocks.push({ kind: 'text', md: it.text }); continue; }
    const d = nodeBySlug(it.slug);
    if (!d) { missing.push(it.slug); blocks.push({ kind: 'card', slug: it.slug, md: `*${t('doc.missing', { slug: it.slug })}*` }); continue; }
    const n = await getNode(d.path).catch(() => null);
    const show = new Set(it.show || defaultShow(d));
    const title = titleOf(n?.meta || d, lang, d.slug);
    const lines = [];
    if (d.type === 'clip' || d.type === 'research') {
      const w = workOf(n?.meta || d, d.slug);
      const k = cite(`w:${d.slug}`, formatRef(w, style));
      lines.push(`**${show.has('title') ? title : t('doc.source')}** [${k}]`);
    } else {
      const marks = [];
      if (show.has('source') && n) for (const sname of sourcesOf(n.meta)) marks.push(cite(`s:${sname.url || sname.title}`, [sname.title, sname.url].filter(Boolean).join(', ')));
      if (show.has('title')) lines.push(`**${title}**${marks.length ? ` [${marks.join(', ')}]` : ''}`);
      if (show.has('text') && n) {
        let text = CARD.has(d.type) ? (d.lead?.[lang] || d.lead?.en || '') : bodyOf(n, lang, { images: show.has('image') });
        if (!CARD.has(d.type) && d.type !== 'snippet') {
          const first = text.split('\n', 1)[0].replace(/^[*_#\s]+|[*_\s]+$/g, '').trim();
          if (first && first === String(title).trim()) text = text.slice(text.indexOf('\n') + 1 || text.length).trim();
        }
        if (d.type === 'snippet' || d.type === 'recipe') text = text.replace(/```[\s\S]*?```/g, '').trim();
        if (text) lines.push('', cut(text, 3000));
      }
      if (show.has('formula') && n) { const tex = firstFormula(localize(n.body, lang)); if (tex) lines.push('', '$$', tex, '$$'); }
      if (show.has('code') && n) { const m = localize(n.body, lang).match(/```(\w*)\n([\s\S]*?)```/); if (m) lines.push('', `\`\`\`${m[1]}`, m[2].replace(/\s+$/, ''), '```'); }
      if (!lines.length) lines.push(`**${title}**`);
    }
    blocks.push({ kind: 'card', slug: d.slug, type: d.type, md: lines.join('\n') });
  }
  return { blocks, refs, missing };
}

// The whole document as one Markdown text (to copy, or for a page of the library).
export function docMarkdown(doc, built) {
  const parts = [`# ${doc.title}`, ...built.blocks.map((b) => b.md)];
  if (doc.layout.sources && built.refs.length) parts.push(`## ${t('doc.references')}`, built.refs.map((r) => `${r.n}. ${r.text}`).join('\n'));
  return `${parts.join('\n\n')}\n`;
}

// ------------------------------------------------------------------ files
export function docText({ title, project = '', items = [], layout = LAYOUT, date = new Date().toISOString().slice(0, 10) }) {
  const head = ['---', 'type: document', `title: ${JSON.stringify(String(title || 'Document'))}`];
  if (project) head.push(`project: ${JSON.stringify(project)}`);
  head.push(`layout: ${JSON.stringify(cleanLayout(layout))}`, `created: "${date}"`, 'source: you', '---', '');
  return withItems(`${head.join('\n')}\n`, items);
}
async function freePath(title) {
  const base = slugify(title) || 'document';
  for (let i = 1; i < 200; i++) { const p = `${DIR}/${i === 1 ? base : `${base}-${i}`}.md`; if (!(await exists(`${KNOWLEDGE}/${p}`))) return p; }
  return `${DIR}/${base}-${Date.now()}.md`;
}
// A new document for a project (it becomes a member of the project, not of the one in focus). → path
export async function createDoc({ title, project = '', items = [] }) {
  const path = await freePath(title);
  skipAutoLink(path);
  await writeNode(path, docText({ title, project, items }));
  await refreshNode(path); await noteChange(path, 'added'); announce([path]);
  if (project) { const slug = path.split('/').pop().replace(/\.md$/, ''); await addToProject(project, [slug]).catch(() => {}); }
  return path;
}
