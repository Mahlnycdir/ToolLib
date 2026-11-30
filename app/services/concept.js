// The concept document (0.36.0, P10/P11): a project's board as one document. Its sections (the groups of board and
// canvas, subgroups as sub-headings) in their order, the cards of each section along the red thread (the others as
// the board has them), each card with what it says: a formula card its formula, a note its text, a work as a source.
// Sources are numbered per section ([1], [2] … from 1 in every section) and listed at the end, section by section.
// The document is Markdown (formulas as $…$/$$…$$), so it shows in the app, prints to PDF and copies as text.
import { t } from '../i18n/i18n.js';
import { getNode, localize, titleOf } from './nodes.js';
import { nodeBySlug } from './search.js';
import { boardOf, loadProject, projectNodes } from './projects.js';
import { firstFormula } from './library-store.js';
import { workOf, formatRef } from './cite.js';

const CARD = new Set(['formula', 'definition', 'theorem', 'convention', 'term']);
const sectionName = (s) => s.title || (['collect', 'keep', 'apply'].includes(s.id) ? t(`station.${s.id}`) : s.id);
// a card's body for the document: one language, no head marks, own headings one level down
function bodyFor(node, lang) {
  const text = localize(node.body, lang)
    .replace(/^::: ?\w*\s*$/gm, '')
    .replace(/^#{1,6} (.*)$/gm, (m, x) => `*${x.trim()}*`);   // a note's own headings stay below the sections
  return text.replace(/\n{3,}/g, '\n\n').trim();
}
const cutAt = (s, max) => (s.length > max ? `${s.slice(0, s.lastIndexOf('\n\n', max) > max * 0.5 ? s.lastIndexOf('\n\n', max) : max).trimEnd()}\n\n…` : s);

// [{ id, title, depth, num, items: [summary] }] in reading order (parents before their subgroups)
export function conceptOutline(p, members = projectNodes(p.links)) {
  const board = boardOf(p, members);
  const pos = new Map((p.thread || []).map((s, i) => [s, i]));
  const byParent = new Map();
  for (const s of board) { const k = s.parent || ''; if (!byParent.has(k)) byParent.set(k, []); byParent.get(k).push(s); }
  const out = [];
  const walk = (parent, prefix, depth) => {
    (byParent.get(parent) || []).forEach((s, i) => {
      const num = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
      // along the red thread first (its order), the rest as the board has them
      const inThread = s.items.filter((x) => pos.has(x.slug)).sort((a, b) => pos.get(a.slug) - pos.get(b.slug));
      const rest = s.items.filter((x) => !pos.has(x.slug));
      out.push({ id: s.id, title: sectionName(s), depth, num, color: s.color, items: [...inThread, ...rest] });
      if (depth < 3) walk(s.id, num, depth + 1);
    });
  };
  walk('', '', 0);
  return out;
}

// The whole document. Returns { title, goal, sections: [{ id, num, title, depth, count, sources: [{ n, slug, ref }] }],
// markdown, empty }
export async function buildConcept(path, { lang = 'en', style = 'physics', withNotes = true } = {}) {
  const p = await loadProject(path);
  const outline = conceptOutline(p);
  const lines = [`# ${p.title}`];
  if (p.goal) lines.push('', `*${p.goal}*`);
  const sections = [];
  const cache = new Map();
  const node = async (d) => { if (!cache.has(d.path)) cache.set(d.path, await getNode(d.path).catch(() => null)); return cache.get(d.path); };
  for (const s of outline) {
    const level = '#'.repeat(Math.min(4, s.depth + 2));
    lines.push('', `${level} ${s.num} ${s.title}`);
    const nums = [];
    const cite = (slug) => { let i = nums.indexOf(slug); if (i < 0) { nums.push(slug); i = nums.length - 1; } return i + 1; };
    // [@a; @b, p. 3] in a note's text → [1; 2, p. 3] numbered in this section
    const citeText = (md) => md.replace(/\[@([^\]\n]+)\]/g, (all, inner) => {
      const parts = inner.split(';').map((x) => x.trim().match(/^@?([\w.-]+)(.*)$/)).filter(Boolean);
      return parts.length ? `[${parts.map((m) => `${cite(m[1])}${m[2] ? m[2].replace(/^\s*,?\s*/, ', ').trimEnd() : ''}`).join('; ')}]` : all;
    });
    let count = 0;
    for (const d of s.items) {
      if (d.type === 'library') continue;
      const n = await node(d);
      const title = titleOf(n?.meta || d, lang, d.slug);
      if (d.type === 'clip') {
        const w = workOf(n?.meta || d, d.slug);
        lines.push('', `**${t('concept.source')} [${cite(d.slug)}]** ${w.title}${w.authors.length ? ` — ${w.authors.slice(0, 3).join(', ')}${w.authors.length > 3 ? ' et al.' : ''}` : ''}${w.year ? ` (${w.year})` : ''}`);
        count += 1;
        continue;
      }
      if (d.type === 'note') {
        if (!withNotes) continue;
        // a note whose first line is its title says it once
        let body = n ? bodyFor(n, lang) : '';
        const first = body.split('\n', 1)[0].replace(/^(#+|[-*+]|\d+[.)])\s*/, '').trim();
        if (first && first === String(title).trim()) body = body.slice(body.indexOf('\n') + 1 || body.length).trim();
        const text = body ? citeText(cutAt(body, 2400)) : '';
        lines.push('', `**${title}**`);
        if (text) lines.push('', text);
        count += 1;
        continue;
      }
      lines.push('', `**${title}**`);
      const lead = d.lead?.[lang] || d.lead?.en || '';
      if (lead) lines.push('', citeText(lead));
      if (CARD.has(d.type) && n) {
        const tex = firstFormula(localize(n.body, lang));
        if (tex) lines.push('', '$$', tex, '$$');
      }
      count += 1;
    }
    if (!count) lines.push('', `*${t('concept.emptySection')}*`);
    const sources = [];
    for (const [i, slug] of nums.entries()) {
      const d = nodeBySlug(slug);
      const n = d ? await node(d) : null;
      sources.push({ n: i + 1, slug, ref: d ? formatRef(workOf(n?.meta || d, slug), style) : `${slug} (${t('concept.missing')})` });
    }
    sections.push({ id: s.id, num: s.num, title: s.title, depth: s.depth, count, sources });
  }
  const withSources = sections.filter((s) => s.sources.length);
  if (withSources.length) {
    lines.push('', `## ${t('concept.references')}`);
    for (const s of withSources) {
      lines.push('', `**${s.num} ${s.title}**`, '');
      for (const x of s.sources) lines.push(`${x.n}. ${x.ref}`);
    }
  }
  return { title: p.title, goal: p.goal, sections, markdown: `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`, empty: !sections.some((s) => s.count) };
}
