// Labels and references inside your own texts (0.56.0), as in LaTeX: \label{…} names something, \ref{…} gives its number,
// \eqref{…} the number in brackets, \cref{…} the word too ("Gl. (2.3)", "Abschnitt 2.1"), \Cref{…} the long word.
//   $$ … \label{eq:mass} $$                      an equation (only these get a number: chapter.running)
//   ## The model \label{sec:model}               a heading; a \label in the text names the section it stands in
//   | a table | … and in the line below it: Values of the model \label{tab:values}
//   ![Setup](assets/x.png) \label{fig:setup}     a picture (or a plot with such a line right below it)
// The numbers of sections are those of the book PDF (book-pdf.js), so a page shows the same ones while you write.
//   bookSource(lib) → what a book is made of (texts read once);  bookRefs(source, { slug, body }) → its references,
//   with the text you are writing in place of the filed one;  localRefs(md) → those of a single text (note, card)
//   A references object: { get(label), list, any, lang, slug } · an entry: { label, kind, num, title, slug, path, line, dup }
//   mathWithRefs(tex, refs) → { tex, labels } for KaTeX;  refText(kind, labels, refs) → the parts of a reference
// For Python readers: a tiny two-pass compiler. Pass 1 (scan) finds the labels and counts, pass 2 (markdown.js) prints.
import { loadPage, ownNumbers } from './library-store.js';
import { nodeBySlug } from './search.js';
import { getLang } from '../i18n/i18n.js';

// The words belong to the text, not to the interface: a German book says "Gl." also while Loom speaks English.
const WORDS = {
  de: { and: 'und', here: 'diese Stelle', eq: ['Gl.', 'Gl.'], Eq: ['Gleichung', 'Gleichungen'], sec: ['Abschnitt', 'Abschnitte'], tab: ['Tabelle', 'Tabellen'], fig: ['Abb.', 'Abb.'], Fig: ['Abbildung', 'Abbildungen'] },
  en: { and: 'and', here: 'this passage', eq: ['eq.', 'eqs.'], Eq: ['Equation', 'Equations'], sec: ['section', 'sections'], Sec: ['Section', 'Sections'], tab: ['table', 'tables'], Tab: ['Table', 'Tables'], fig: ['fig.', 'figs.'], Fig: ['Figure', 'Figures'] },
};
const wordOf = (lang, kind, many, long) => { const w = WORDS[lang] || WORDS.en; const k = kind[0].toUpperCase() + kind.slice(1); return ((long && w[k]) || w[kind])[many ? 1 : 0]; };
export const captionWord = (lang, kind) => wordOf(lang, kind, false, true);

const LABEL = /\\label\{([^{}\n]+)\}/g;
const labelsIn = (s) => [...String(s).matchAll(LABEL)].map((m) => m[1].trim()).filter(Boolean);
export const withoutLabels = (s) => String(s).replace(/\s*\\label\{[^{}\n]+\}/g, '');
export const hasRefs = (md) => /\\label\{|\\(?:eq|[cC])?ref\{/.test(md);
const noCode = (s) => s.replace(/`[^`]+`/g, (x) => ' '.repeat(x.length));

// "1. The model" → { num: '1', text: 'The model' }. In a book whose chapters carry their own numbers, a chapter without
// one ("Conventions", "Appendix") stays without a number, and so do its sections; otherwise the counter numbers all.
export const ownNum = (title, n, own) => {
  const m = String(title || '').match(/^\s*(\d+(?:\.\d+)*)\.?\s+(.*)$/);
  return m ? { num: m[1], text: m[2].trim() } : { num: own ? '' : String(n), text: String(title || '').trim() };
};

// ------------------------------------------------------------------ formulas
const ROWS = /^\s*\\begin\{(align|gather|alignat)\}/;   // each row has its own number
const ONE = /^\s*\\begin\{equation\}/;
const TAG = /\\tag\*?\{((?:[^{}]|\{[^{}]*\})*)\}/;
const rowsOf = (tex) => tex.split(/(\\\\(?:\[[^\]]*\])?)/);
// what is numbered in one formula: [{ labels, tag }]
function unitsOf(tex) {
  const parts = ROWS.test(tex) ? rowsOf(tex).filter((_, i) => i % 2 === 0) : [tex];
  return parts.map((p) => ({ labels: labelsIn(p), tag: (p.match(TAG)?.[1] || '').replace(/[${}\\]/g, '').trim() })).filter((u) => u.labels.length);
}
const NUM = (s) => String(s).replace(/[{}\\$#%&_^~]/g, '');
// The formula as KaTeX takes it: labels become numbers at the right edge, references become text. Without references
// (refs null) or without a label or reference in it, it stays as it is.
// keep: a name nothing has stays as the command (for a text that leaves Loom), instead of "??".
export function mathWithRefs(tex, refs, display = true, { keep = false } = {}) {
  // KaTeX does not know multline (0.56.1); in a text that leaves Loom it stays
  const src = keep ? String(tex) : String(tex).replace(/\\(begin|end)\{multline\*?\}/g, '\\$1{gathered}');
  if (!refs || (!hasRefs(src) && !(refs.any && (ROWS.test(src) || ONE.test(src))))) return { tex: src, labels: [] };
  const lang = refs.lang;
  let out = src.replace(/\\(eqref|ref|[cC]ref)\{([^{}\n]+)\}/g, (all, cmd, list) => {
    const parts = refText(cmd, list, refs);
    if (!keep || !parts.some(unknown)) return `\\text{${NUM(parts.map((p) => p.text).join(''))}}`;
    return parts.every((p) => !p.label || unknown(p)) ? all : parts.map((p) => (unknown(p) ? `\\${cmd}{${p.label}}` : `\\text{${NUM(p.text)}}`)).join('');
  });
  const labels = labelsIn(src);
  if (!display) return { tex: withoutLabels(out), labels: [] };
  const num = (l) => refs.get(l)?.num;
  const one = (part) => {
    const mine = labelsIn(part);
    const bare = withoutLabels(part);
    const n = mine.map(num).find(Boolean);
    return n && !TAG.test(bare) ? { bare, tag: ` \\tag{${NUM(n)}}` } : { bare, tag: '' };
  };
  if (refs.any && (ROWS.test(out) || ONE.test(out))) {
    // KaTeX would count these by itself from 1; only what you named has a number here
    const env = out.match(/\\begin\{(\w+)\}/)[1];
    const end = out.lastIndexOf(`\\end{${env}}`);
    const close = end < 0 ? '' : out.slice(end);
    out = (end < 0 ? out : out.slice(0, end)).replace(`\\begin{${env}}`, `\\begin{${env}*}`);
    out = (ROWS.test(src) ? rowsOf(out) : [out]).map((p, i) => { if (i % 2) return p; const { bare, tag } = one(p); return bare.trimEnd() + tag + (/\n\s*$/.test(bare) ? '\n' : ' '); }).join('') + close.replace(`\\end{${env}}`, `\\end{${env}*}`);
  } else { const { bare, tag } = one(out); out = bare.trimEnd() + tag + bare.slice(bare.trimEnd().length); }
  return { tex: out, labels, lang };
}

// ------------------------------------------------------------------ pass 1: what a text names
const ITEM = /^\s*([-*+]|\d+[.)])\s+/;
const blank = (l) => !l || !l.trim();
const starts = (l) => /^(```|~~~)/.test(l.trim()) || /^\s*\$\$/.test(l) || /^#{1,6}\s/.test(l) || /^\s*>/.test(l) || ITEM.test(l) || /^\s*\|/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);
export const CAPTION = /^(.*?)\s*((?:\\label\{[^{}\n]+\}\s*)+)$/;
export const PICTURE = /^!\[([^\]]*)\]\([^()\s]+(?:\s+"[^"]*")?\)\s*(.*?)\s*((?:\\label\{[^{}\n]+\}\s*)+)$/;
// a first heading that only repeats the title of its page is no section of its own (the PDF leaves it out)
export const repeatsTitle = (text, title) => !!String(title).trim() && plainHead(text) === plainHead(title);
export const plainHead = (s) => withoutLabels(s).replace(/[*`]/g, '').replace(/\$([^$]*)\$/g, '$1').trim();
// The blocks of a text as markdown.js reads them: [{ kind: 'head' | 'eq' | 'tab' | 'fig' | 'here', line, text, labels }]
export function scan(md) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let holds = '';   // the block right above, if a line below it may name it: 'tab' | 'fig'
  while (i < lines.length) {
    const l = lines[i];
    const at = i;
    if (blank(l)) { i++; holds = ''; continue; }
    const fence = l.trim().match(/^(```|~~~)\s*([\w+-]*)(.*)$/);
    if (fence) {
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) i++;
      i++;
      holds = fence[2] === 'plot' || (/^(python|py)$/.test(fence[2]) && /\bplot\b/.test(fence[3])) ? 'fig' : '';
      continue;
    }
    if (/^\s*\$\$/.test(l)) {
      let tex = l.trim().slice(2);
      if (tex.endsWith('$$') && tex.length >= 2) tex = tex.slice(0, -2);
      else {
        const body = [tex];
        i++;
        while (i < lines.length && !lines[i].includes('$$')) body.push(lines[i++]);
        if (i < lines.length) body.push(lines[i].slice(0, lines[i].indexOf('$$')));
        tex = body.join('\n');
      }
      i++;
      for (const u of unitsOf(tex)) out.push({ kind: 'eq', line: at, text: withoutLabels(tex).trim(), labels: u.labels, tag: u.tag });
      holds = '';
      continue;
    }
    const head = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (head) { out.push({ kind: 'head', line: at, text: plainHead(head[2]), labels: labelsIn(noCode(head[2])) }); i++; holds = ''; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { i++; holds = ''; continue; }
    if (/^\s*>/.test(l)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      // a quote: its formulas, tables and pictures count, its headings are no sections
      for (const x of scan(body.join('\n'))) out.push({ ...x, line: at + x.line, kind: x.kind === 'head' ? 'here' : x.kind });
      holds = '';
      continue;
    }
    if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      while (i < lines.length && /^\s*\|/.test(lines[i])) i++;
      holds = 'tab';
      continue;
    }
    if (ITEM.test(l)) {
      while (i < lines.length && (ITEM.test(lines[i]) || (!blank(lines[i]) && /^\s{2,}\S/.test(lines[i])) || (blank(lines[i]) && ITEM.test(lines[i + 1] || '')))) { const ls = labelsIn(noCode(lines[i])); if (ls.length) out.push({ kind: 'here', line: i, labels: ls }); i++; }
      holds = '';
      continue;
    }
    const para = [];
    while (i < lines.length && !blank(lines[i]) && (para.length === 0 || !starts(lines[i]))) para.push(lines[i++].trim());
    const text = para.join(' ');
    const cap = noCode(text).match(CAPTION);
    const pic = text.match(PICTURE);
    if (holds && cap) out.push({ kind: holds, line: at, text: withoutLabels(text).trim(), labels: labelsIn(noCode(text)) });
    else if (pic) out.push({ kind: 'fig', line: at, text: withoutLabels(pic[2]).trim() || pic[1], labels: labelsIn(noCode(text)) });
    else {
      // a display formula inside a sentence is numbered like the others (0.56.1)
      for (const m of noCode(text).matchAll(/\$\$([^$\n]+)\$\$/g)) for (const u of unitsOf(m[1])) out.push({ kind: 'eq', line: at, text: withoutLabels(m[1]).trim(), labels: u.labels, tag: u.tag });
      const ls = labelsIn(noCode(text).replace(/\$\$?[^$\n]+\$\$?/g, ' ')); if (ls.length) out.push({ kind: 'here', line: at, labels: ls }); }
    holds = '';
  }
  return out;
}

// ------------------------------------------------------------------ numbering
// count: running numbers per chapter; those without a chapter number share one counter ('')
function number(blocks, { sec = '', chapter = '', title = '', slug = '', path = '', counts, add }) {
  if (!counts.has(chapter)) counts.set(chapter, { eq: 0, tab: 0, fig: 0 });
  const c = counts.get(chapter);
  let sub = 0;
  let here = { num: sec, title };
  for (const b of blocks) {
    if (b.kind === 'head') {
      if (sub || !repeatsTitle(b.text, title)) { sub += 1; const own = !sec && !chapter ? b.text.match(/^(\d+(?:\.\d+)*)\.?\s+(.*)$/) : null; here = own ? { num: own[1], title: own[2] } : { num: sec ? `${sec}.${sub}` : '', title: b.text }; }
      for (const label of b.labels) add({ label, kind: 'sec', ...here, slug, path, line: b.line });
      continue;
    }
    if (b.kind === 'here') { for (const label of b.labels) add({ label, kind: 'sec', ...here, slug, path, line: b.line }); continue; }
    let num = b.tag || '';
    if (!num) { c[b.kind] += 1; num = chapter ? `${chapter}.${c[b.kind]}` : String(c[b.kind]); }
    for (const label of b.labels) add({ label, kind: b.kind, num, title: b.text, slug, path, line: b.line });
  }
}
function collect(lang, slug = '') {
  const map = new Map();
  const dups = new Set();
  const list = [];
  return {
    add: (e) => { list.push(e); if (map.has(e.label)) dups.add(e.label); else map.set(e.label, e); },
    done: () => ({ get: (l) => map.get(String(l).trim()) || null, list, dups, any: list.some((e) => e.kind === 'eq'), lang, slug }),
  };
}
export function localRefs(md, { lang = getLang() } = {}) {
  const c = collect(lang);
  number(scan(md), { counts: new Map(), add: c.add });
  return c.done();
}

// ------------------------------------------------------------------ a whole book
export async function bookSource(lib) {
  const own = ownNumbers(lib);
  const chapters = lib.chapters.length ? lib.chapters : [{ title: lib.title, pages: lib.loose }];
  const out = [];
  for (const [ci, ch] of chapters.entries()) {
    const c = ownNum(ch.title, ci + 1, own);
    const pages = [];
    for (const slug of ch.pages) {
      const d = nodeBySlug(slug);
      if (!d || d.type !== 'page') continue;
      const p = await loadPage(d.path).catch(() => null);   // one that does not read keeps its number, so the others keep theirs
      pages.push({ slug, path: d.path, title: p?.title || '', body: p?.body || '', page: p });
    }
    out.push({ num: c.num, text: c.text, pages });
  }
  return { slug: lib.slug, lang: lib.lang === 'de' || lib.lang === 'en' ? lib.lang : '', chapters: out };
}
const seen = new WeakMap();   // a page object → its blocks, so typing in one page reads only that one again
const blocksOf = (p) => { if (!seen.has(p)) seen.set(p, scan(p.body)); return seen.get(p); };
export function bookRefs(source, { slug = '', body = null, title = null, lang = getLang() } = {}) {
  const c = collect(source.lang || lang, slug);
  const counts = new Map();
  for (const ch of source.chapters) {
    ch.pages.forEach((p, i) => {
      const live = p.slug === slug && body != null;
      number(live ? scan(body) : blocksOf(p), { sec: ch.num ? `${ch.num}.${i + 1}` : '', chapter: ch.num, title: (live && title != null ? title : p.title) || '', slug: p.slug, path: p.path, counts, add: c.add });
    });
  }
  // a page that stands in no chapter yet
  if (body != null && !source.chapters.some((ch) => ch.pages.some((p) => p.slug === slug))) number(scan(body), { title: title || '', slug, counts: new Map([['', { eq: 0, tab: 0, fig: 0 }]]), add: c.add });
  return c.done();
}

// ------------------------------------------------------------------ pass 2: how a reference reads
// → [{ text, entry?, label? }]: the pieces in order; those with a label are links (entry null: nothing has that name)
export function refText(cmd, body, refs) {
  const labels = String(body).split(',').map((x) => x.trim()).filter(Boolean);
  const lang = refs.lang;
  const nameless = (e) => e && !e.num && !String(e.title || '').trim();   // a label above the first heading of a text without a title
  const show = (e, brackets) => (!e ? '??' : nameless(e) ? (WORDS[lang] || WORDS.en).here : !e.num ? (lang === 'de' ? `„${e.title}“` : `“${e.title}”`) : brackets ? `(${e.num})` : e.num);
  const join = (parts, last) => parts.flatMap((p, i) => (i ? [{ text: i === parts.length - 1 ? last : ', ' }, ...p] : p));
  if (cmd === 'ref' || cmd === 'eqref') return join(labels.map((label) => { const e = refs.get(label); return [{ text: show(e, cmd === 'eqref'), entry: e, label }]; }), ', ');
  const groups = [];
  for (const label of labels) {
    const e = refs.get(label);
    const kind = nameless(e) ? '' : e?.kind || '';
    const g = groups.find((x) => x.kind === kind);
    if (g) g.items.push({ e, label }); else groups.push({ kind, items: [{ e, label }] });
  }
  const and = `\u00a0${(WORDS[lang] || WORDS.en).and} `;
  return join(groups.map((g, i) => {
    const nums = join(g.items.map(({ e, label }) => [{ text: show(e, g.kind === 'eq'), entry: e, label }]), and);
    return g.kind ? [{ text: `${wordOf(lang, g.kind, g.items.length > 1, cmd === 'Cref' && i === 0)}\u00a0` }, ...nums] : nums;
  }), and);
}
const unknown = (p) => !!p.label && !p.entry;
// what an entry is called, for a hint or a list: without commands
export const titleOf = (e, refs) => withoutLabels(String(e.title).replace(/\\(eqref|ref|[cC]ref)\{([^{}\n]+)\}/g, (_, cmd, body) => refText(cmd, body, refs).map((p) => p.text).join(''))).replace(/\s+/g, ' ').trim();
// a whole text with its references written out (a page copied as Markdown): the numbers stand in the formulas (\tag)
// and in front of the captions, so they fit what the text says
export function writeRefs(md, refs) {
  // 0.56.1: a name nothing has stays as you wrote it: "??" lost it for good
  const say = (x) => x.replace(/\\(eqref|ref|[cC]ref)\{([^{}\n]+)\}/g, (all, cmd, body) => { const parts = refText(cmd, body, refs); return parts.every((p) => !p.label || unknown(p)) ? all : parts.map((p) => (unknown(p) ? `\\${cmd}{${p.label}}` : p.text)).join(''); });
  const named = (line) => {
    const first = refs.get(labelsIn(line)[0] || '');
    if (!first || !['tab', 'fig'].includes(first.kind) || !CAPTION.test(line)) return line;
    const head = `**${captionWord(refs.lang, first.kind)} ${first.num}:** `;
    const pic = line.trim().match(PICTURE);
    return pic ? `${line.trim().slice(0, line.trim().indexOf(')') + 1)}\n\n${head}${withoutLabels(pic[2]).trim() || pic[1]}` : `\n${head}${withoutLabels(line).trim()}`;
  };
  return String(md).split(/(^```[\s\S]*?^```|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|`[^`\n]+`)/m).map((part, k) => {
    if (k % 2 === 0) return withoutLabels(say(part.split('\n').map(named).join('\n')));
    if (part.startsWith('$$')) return `$$${mathWithRefs(part.slice(2, -2), refs, true, { keep: true }).tex}$$`;
    return part.startsWith('$') ? `$${mathWithRefs(part.slice(1, -1), refs, false, { keep: true }).tex}$` : part;
  }).join('');
}
