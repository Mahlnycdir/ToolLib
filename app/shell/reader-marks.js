// Reader (0.14.1): highlights in the displayed text. A highlight is stored as the marked words (the quote); here the
// quote is found again in the page and wrapped in <mark class="rd-hl">. Formulas count as one unit and read as their
// LaTeX ($…$ or $$…$$), taken from data-tex, so a quote with a formula survives KaTeX loading late.

const BLOCK = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'DIV', 'TR', 'TD', 'TH', 'PRE', 'UL', 'OL', 'TABLE', 'SECTION', 'HR']);
const SKIP = '.copy-btn, .code-head, script, style, button';

const atomText = (el) => (el.dataset.display ? `$$${el.dataset.tex}$$` : `$${el.dataset.tex}$`);

// The text of root as a list of pieces (text nodes, formulas, separators) and the whole string.
export function buildIndex(root) {
  const segs = [];
  let full = '';
  const sep = () => { if (full && !full.endsWith(' ')) { segs.push({ type: 'sep', start: full.length, end: full.length + 1 }); full += ' '; } };
  const walk = (node) => {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) {
        const text = c.nodeValue;
        segs.push({ type: 'text', node: c, start: full.length, end: full.length + text.length });
        full += text;
      } else if (c.nodeType === 1) {
        if (c.matches(SKIP)) continue;
        if (c.dataset?.tex != null) {
          const text = atomText(c);
          segs.push({ type: 'atom', el: c, start: full.length, end: full.length + text.length });
          full += text;
          continue;
        }
        const block = BLOCK.has(c.nodeName);
        if (block) sep();
        walk(c);
        if (block) sep();
      }
    }
  };
  walk(root);
  return { segs, full };
}

// Whitespace runs become one space; map[i] is the position in the original for position i of the result.
function normalize(s) {
  let out = '';
  const map = [];
  let space = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      if (!space) { out += ' '; map.push(i); space = true; }
    } else { out += ch; map.push(i); space = false; }
  }
  if (out.endsWith(' ')) { out = out.slice(0, -1); map.pop(); }
  return { out, map };
}
export const normalizeQuote = (q) => normalize(String(q)).out;

// [start, end) of the quote in index.full, or null.
export function findQuote(index, quote) {
  const q = normalizeQuote(quote);
  if (!q) return null;
  const n = normalize(index.full);
  const at = n.out.indexOf(q);
  if (at >= 0) return { start: n.map[at], end: n.map[at + q.length - 1] + 1 };
  // 0.47.2 (ENTE 10.12.: "it's saved on the right-hand side menu, but isn't highlighted in the text"): the selection and
  // the page may break between blocks differently (a heading, table cells, a formula: "FooBar" against "Foo Bar"), so
  // the quote is looked for once more without any whitespace
  const bare = (s0) => { let out = ''; const map = []; for (let i = 0; i < s0.length; i++) if (!/\s/.test(s0[i])) { out += s0[i]; map.push(i); } return { out, map }; };
  const qb = bare(q).out;
  if (!qb) return null;
  const b = bare(index.full);
  const k = b.out.indexOf(qb);
  if (k < 0) return null;
  return { start: b.map[k], end: b.map[k + qb.length - 1] + 1 };
}

// Wraps [start, end) in marks made by make(); returns the marks.
export function wrapRange(index, start, end, make) {
  const marks = [];
  for (const seg of index.segs) {
    if (seg.type === 'sep' || seg.end <= start || seg.start >= end) continue;
    if (seg.type === 'atom') {
      const m = make();
      m.classList.add('rd-hl-atom');
      seg.el.parentNode.insertBefore(m, seg.el);
      m.append(seg.el);
      marks.push(m);
      continue;
    }
    const from = Math.max(start, seg.start) - seg.start;
    const to = Math.min(end, seg.end) - seg.start;
    if (to <= from || !seg.node.nodeValue.slice(from, to).trim()) continue;
    let mid = seg.node;
    if (from > 0) mid = mid.splitText(from);
    if (to - from < mid.nodeValue.length) mid.splitText(to - from);
    const m = make();
    mid.parentNode.insertBefore(m, mid);
    m.append(mid);
    marks.push(m);
  }
  return marks;
}

export function unwrap(marks) {
  const parents = new Set();
  for (const m of marks) {
    if (!m.parentNode) continue;
    parents.add(m.parentNode);
    m.replaceWith(...m.childNodes);
  }
  for (const p of parents) p.normalize();
}

// The selection inside root: { text, section, range } or null. Formulas touched are taken whole.
export function selectionQuote(root) {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const range = r.cloneRange();
  const atomOf = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest('[data-tex]');
  const a = atomOf(range.startContainer);
  const b = atomOf(range.endContainer);
  if (a && root.contains(a)) range.setStartBefore(a);
  if (b && root.contains(b)) range.setEndAfter(b);
  const frag = range.cloneContents();
  for (const el of frag.querySelectorAll('[data-tex]')) el.replaceWith(document.createTextNode(` ${atomText(el)} `));
  for (const el of frag.querySelectorAll(SKIP)) el.remove();
  for (const el of frag.querySelectorAll('p, li, h3, h4, blockquote, tr, pre')) el.append(document.createTextNode(' '));
  const markdown = fragMarkdown(range, frag);
  const text = frag.textContent.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  let section = '';
  for (const head of root.querySelectorAll('h3, h4')) {
    if (head.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING || head.contains(range.startContainer)) section = head.textContent.trim();
    else break;
  }
  return { text, section, range, markdown };
}

// 0.44.1: the selection as Markdown for a new card: code and shell blocks stay fenced blocks with their language,
// inline code stays `code`, paragraphs and list items stay apart (before, everything became one line of text).
// frag: the selection already cleaned (formulas as $…$, buttons and code heads gone).
const BLOCKS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TR', 'DIV', 'SECTION', 'FIGCAPTION', 'DD', 'DT']);
export function guessCodeLang(code, hint = '') {
  const h0 = String(hint || '').toLowerCase().replace(/^language-/, '');
  if (h0 && h0 !== 'code') return h0;
  const lines = String(code).split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length && lines.every((l) => /^(\$|#|>)\s|^(sudo|cd|ls|git|pip|npm|brew|curl|wget|mkdir|rm|cp|mv|cat|echo|export|python3?|bash|sh|apt|chmod|ssh)\b/.test(l))) return 'bash';
  if (/\b(def |import |print\(|lambda |self\.)/.test(code)) return 'python';
  if (/\b(const |let |var |function |=>|console\.|window\.|document\.)/.test(code) || /;\s*$/m.test(code) && /\(.*\)/.test(code)) return 'js';
  return '';
}
function fragMarkdown(range, frag) {
  // the whole selection inside one code block: the copy has no <pre> around it
  const startEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement);
  const inPre = startEl?.closest('pre');
  if (inPre && inPre.contains(range.endContainer)) {
    const code = frag.textContent.replace(/\n+$/, '');
    return code.trim() ? `\`\`\`${guessCodeLang(code, inPre.dataset.lang || inPre.querySelector('code')?.className)}\n${code}\n\`\`\`` : '';
  }
  const out = [];
  let line = '';
  const flush = () => { const t2 = line.replace(/\s+/g, ' ').trim(); if (t2) out.push(t2); line = ''; };
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { line += n.textContent; continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (tag === 'PRE') {
        flush();
        const code = n.textContent.replace(/\n+$/, '').replace(/\s+$/, '');
        if (code.trim()) out.push(`\`\`\`${guessCodeLang(code, n.dataset.lang || n.querySelector('code')?.className)}\n${code}\n\`\`\``);
      } else if (tag === 'CODE') {
        const c = n.textContent.replace(/\s+/g, ' ').trim();
        if (c) line += ` \`${c.replace(/`/g, 'ˋ')}\` `;
      } else if (tag === 'BR') {
        line += ' ';
      } else if (BLOCKS.has(tag)) {
        flush();
        const before = out.length;
        walk(n);
        flush();
        if (tag === 'LI' && out.length > before) out[before] = `- ${out[before]}`;
        if (/^H[1-6]$/.test(tag) && out.length > before) out[before] = `**${out[before]}**`;
      } else walk(n);
    }
  };
  walk(frag);
  flush();
  return out.join('\n\n').replace(/ +([,.;:!?)])/g, '$1');
}
