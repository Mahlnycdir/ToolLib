// A page of the nLab for the reader (0.51.0). The page carries every formula as MathML with its source (itex) in an
// annotation, so nothing has to be guessed. What the site does with scripts or leaves to the browser happens here:
// the numbers of definitions and theorems and the references to them, the numbers of equations, the menus on the side.
// Definitions, theorems and proofs become quotes that begin with their name in bold ("Definition 2.1"); the reader
// shows them as boxes with a button for a card (theoremBoxes below finds them again in the text).
import { t } from '../i18n/i18n.js';

// ------------------------------------------------------------------ itex -> LaTeX
// itex is LaTeX with a few words of its own; and it sets a run of letters upright as one name ("Hom", "Cat").
const RAW = new Set(['text', 'textrm', 'textbf', 'textit', 'texttt', 'textsf', 'mbox', 'hbox', 'mathrm', 'mathbf', 'mathbb', 'mathcal', 'mathfrak', 'mathscr', 'mathsf', 'mathtt', 'mathit', 'boldsymbol', 'operatorname', 'begin', 'end', 'color', 'textcolor', 'class', 'href', 'tag', 'label']);
const SAME = { maps: '\\colon', infinity: '\\infty', plusmn: '\\pm', esh: '\\text{ʃ}', neArrow: '\\mathrel{⇗}', nwArrow: '\\mathrel{⇖}', seArrow: '\\mathrel{⇘}', swArrow: '\\mathrel{⇙}', embedsin: '\\hookrightarrow', implies: '\\Rightarrow', iff: '\\Leftrightarrow', conint: '\\oint', varhash: '\\#', underoverset: '', itexarray: '' };

// The group that starts at s[i] ("{…}", a command or one character), after blanks: [content, end].
function group(s, from) {
  let i = from;
  while (/\s/.test(s[i] || '')) i++;
  if (s[i] === '{') {
    let depth = 0;
    for (let k = i; k < s.length; k++) {
      if (s[k] === '\\') { k++; continue; }
      if (s[k] === '{') depth++;
      else if (s[k] === '}' && !--depth) return [s.slice(i + 1, k), k + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  const m = s.slice(i).match(/^\\(?:[a-zA-Z]+|.)|^[\s\S]/);
  return m ? [m[0], i + m[0].length] : ['', s.length];
}
// Commands with arguments of their own, and how many: itex lets them stand bare behind "^", "_" or an accent, LaTeX
// wants braces around them ("^\\mathllap{x}", "\\hat \\mathbf{c}").
const ARGS = { mathllap: 1, mathrlap: 1, mathclap: 1, llap: 1, rlap: 1, phantom: 1, sqrt: 1, frac: 2, tfrac: 2, dfrac: 2, overset: 2, underset: 2, stackrel: 2, underoverset: 3 };
const ACCENT = new Set(['hat', 'widehat', 'tilde', 'widetilde', 'bar', 'overline', 'underline', 'vec', 'dot', 'ddot', 'check', 'breve']);
for (const x of [...RAW, ...ACCENT]) if (!ARGS[x] && x !== 'begin' && x !== 'end') ARGS[x] = 1;
function bare(s, from) {
  const m = s.slice(from).match(/^\s*\\([a-zA-Z]+)/);
  if (!m || !ARGS[m[1]]) return null;
  let end = from + m[0].length;
  for (let k = 0; k < ARGS[m[1]]; k++) { const inner = bare(s, end); end = inner ? inner[1] : group(s, end)[1]; }
  return [s.slice(from, end).trim(), end];
}

// The most cells in a row of an array, not counting what stands in inner groups.
function columns(body) {
  let depth = 0;
  let n = 1;
  let most = 1;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') { if (body[i + 1] === '\\' && !depth) n = 1; i++; } else if (c === '{') depth++; else if (c === '}') depth--;
    else if (c === '&' && !depth) most = Math.max(most, ++n);
  }
  return most;
}

export function itexToTex(src) {
  const s = String(src);
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s[i] === '\\') {
      const name = (s.slice(i + 1).match(/^[a-zA-Z]+/) || [''])[0];
      if (!name) { out += s.slice(i, i + 2); i += 2; continue; }
      i += 1 + name.length;
      if (name === 'array' || name === 'itexarray') {
        const [body, end] = group(s, i);
        const inner = body.replace(/^\s*\\arrayopts\s*\{(?:[^{}]|\{[^{}]*\})*\}/, '');
        out += `\\begin{array}{${'c'.repeat(columns(inner))}}${itexToTex(inner)}\\end{array}`;
        i = end;
      } else if (name === 'underoverset') {
        const [under, a] = group(s, i);
        const [over, b] = group(s, a);
        const [base, end] = group(s, b);
        out += `\\overset{${itexToTex(over)}}{\\underset{${itexToTex(under)}}{${itexToTex(base)}}}`;
        i = end;
      } else if (RAW.has(name) && /^\s*\{/.test(s.slice(i))) {
        const [body, end] = group(s, i);
        out += `\\${name}{${body}}`;
        i = end;
        // the columns of an array written the LaTeX way are no letters of the formula
        if (name === 'begin' && /^(array|tabular)$/.test(body) && /^\s*\{/.test(s.slice(i))) { const [cols, e2] = group(s, i); out += `{${cols}}`; i = e2; }
      } else if (ACCENT.has(name) && bare(s, i)) {
        const [arg, end] = bare(s, i);
        out += `\\${name}{${itexToTex(arg)}}`;
        i = end;
      } else {
        const same = SAME[name];
        out += same || `\\${name}`;
        if (same && /[a-zA-Z]$/.test(same) && /[a-zA-Z]/.test(s[i] || '')) out += ' ';
      }
      continue;
    }
    if ((s[i] === '^' || s[i] === '_') && bare(s, i + 1)) {
      const [arg, end] = bare(s, i + 1);
      out += `${s[i]}{${itexToTex(arg)}}`;
      i = end;
      continue;
    }
    const word = s.slice(i).match(/^[a-zA-Z]{2,}/);
    if (word) { out += `\\mathrm{${word[0]}}`; i += word[0].length; continue; }
    out += s[i++];
  }
  return out.trim();
}

// ------------------------------------------------------------------ the page
const COUNTED = 'theorem|lemma|prop|cor|defn|example|note|remark';   // what the nLab numbers
const kindOf = (el) => (el.getAttribute('class') || '').split(/\s+/).find((c) => /^(num|un)_\w+$|^proof$/.test(c)) || '';
const words = (el, n = 9) => {
  let out = '';
  // up to the first formula: a link that jumps finds the words again
  const walk = (node) => { for (const c of node.childNodes) { if (c.localName === 'math') return false; if (c.nodeType === 3) out += c.nodeValue; else if (c.nodeType === 1 && !walk(c)) return false; } return true; };
  walk(el);
  return out.replace(/\s+/g, ' ').trim().split(' ').slice(0, n).join(' ');
};

// Makes the page ready for the reader (reader-html.js takes the formulas and writes the Markdown).
// Returns { root, title } or null when this is no page of the nLab.
export function prepareNlab(doc, url) {
  const root = doc.getElementById('revision');
  if (!root) return null;
  const head = doc.getElementById('pageName')?.cloneNode(true);
  for (const x of head?.querySelectorAll('span, svg') || []) x.remove();
  const title = (head?.textContent || '').replace(/\s+/g, ' ').trim();

  for (const x of root.querySelectorAll('title, meta, link, style, script, .rightHandSide, .maruku_toc, .toc')) x.remove();
  for (const x of root.querySelectorAll('h1')) if (/^contents$/i.test(x.textContent.trim())) x.remove();

  // links to pages nobody wrote yet are words
  for (const x of root.querySelectorAll('.newWikiWord')) x.replaceWith(doc.createTextNode(x.textContent.replace(/\?\s*$/, '')));

  // numbers as the site shows them: sections, and in each its definitions and theorems
  const label = new Map();   // element -> "2.1"
  let sec = 0;
  let n = 0;
  for (const x of root.querySelectorAll('h2, div')) {
    if (x.localName === 'h2') { sec++; n = 0; label.set(x, `${sec}`); x.prepend(doc.createTextNode(`${sec} `)); continue; }
    if (new RegExp(`^num_(${COUNTED})$`).test(kindOf(x))) label.set(x, `${sec}.${++n}`);
  }

  // drawings (commutative diagrams as SVG) cannot be part of the text: a link says that there is one
  const drawn = [...root.querySelectorAll('svg')].filter((x) => !x.parentElement?.closest('svg') && !x.closest('math'));
  for (const x of root.querySelectorAll('math')) if (x.querySelector('svg') || /\\begin\{svg\}/.test(x.textContent)) drawn.push(x);
  for (const x of drawn) {
    const a = doc.createElement('a');
    a.setAttribute('href', url.replace(/#.*$/, ''));
    a.textContent = t('nlab.diagram');
    x.replaceWith(a);
  }

  // pictures: the site shows them only to visitors who passed its question for robots
  for (const x of root.querySelectorAll('img[src]')) {
    let src = null;
    try { src = new URL(x.getAttribute('src'), url); } catch { continue; }
    if (!/(^|\.)ncatlab\.org$/.test(src.hostname)) continue;
    const a = doc.createElement('a');
    a.setAttribute('href', src.href.replace(/^http:/, 'https:'));
    a.textContent = t('nlab.picture');
    (x.closest('a') || x).replaceWith(a);
  }

  // equations: the number goes into the formula, so "(2)" in the text has something to point to
  for (const x of root.querySelectorAll('.maruku-eq-number')) {
    const ann = x.parentElement?.querySelector('annotation[encoding="application/x-tex"]');
    const no = x.textContent.replace(/[()\s]/g, '');
    if (ann && no) ann.setAttribute('data-no', no);
    x.remove();
  }
  for (const x of root.querySelectorAll('annotation[encoding="application/x-tex"]')) {
    let tex = itexToTex(x.textContent);
    // inside bold, italic and headings a bare "*" would end the emphasis of the Markdown
    if (x.closest('strong, em, b, i, h1, h2, h3, h4, h5, h6')) tex = tex.replace(/\*/g, '\\ast ');
    const no = x.getAttribute('data-no');
    x.textContent = no ? `${tex} \\tag{${no}}` : tex;
  }

  // links inside the page: the number of what they point to, and the words to find it by (a text fragment, which
  // browsers understand too)
  const names = new Map();   // element -> its name in the reader
  for (const x of root.querySelectorAll('div')) {
    const h6 = kindOf(x) && x.querySelector(':scope > h6, :scope > h5, :scope > h4');
    if (h6) names.set(x, [h6.textContent.replace(/[.:\s]+$/, '').trim(), label.get(x)].filter(Boolean).join(' '));
  }
  for (const a of root.querySelectorAll('a[href^="#"]')) {
    const id = a.getAttribute('href').slice(1);
    let to = null;
    try { to = doc.getElementById(decodeURIComponent(id)); } catch { /* no such place */ }
    if (!to || !root.contains(to)) { if (!a.textContent.trim()) a.textContent = '…'; continue; }
    const box = names.has(to) ? to : /^h[1-6]$/.test(to.localName) ? names.has(to.parentElement) && to.parentElement : null;
    if (!a.textContent.trim()) a.textContent = label.get(box || to) || names.get(box) || words(to, 5) || '…';
    const find = box ? names.get(box) : id.startsWith('eq:') ? '' : words(to);
    a.setAttribute('href', `${url.replace(/#.*$/, '')}#${id}${find ? `:~:text=${encodeURIComponent(find)}` : ''}`);
  }

  // definitions, theorems, proofs: a box that begins with its name
  for (const [x, name] of [...names].reverse()) {
    x.querySelector(':scope > h6, :scope > h5, :scope > h4').remove();
    const strong = doc.createElement('strong');
    strong.textContent = name;
    const first = x.firstElementChild;
    if (first?.localName === 'p') first.prepend(strong, doc.createTextNode(' '));
    else { const p = doc.createElement('p'); p.append(strong); x.prepend(p); }
    const q = doc.createElement('blockquote');
    q.append(...x.childNodes);
    x.replaceWith(q);
  }
  return { root, title };
}

// ------------------------------------------------------------------ boxes in the text
const BOX = /^>\s*\*\*((Definition|Theorem|Lemma|Proposition|Corollary|Proof|Example|Remark|Note|Terminology|Notation|Conjecture|Claim|Observation|Fact|Axiom|Construction|Warning)s?\b[^*]*)\*\*\s*/i;
const CARD = { definition: 'definition', terminology: 'definition', notation: 'definition', axiom: 'definition', construction: 'definition', example: 'definition', remark: 'definition', note: 'definition', warning: 'definition', proof: 'calc' };
export const boxName = (el) => (el?.localName === 'blockquote' ? el.querySelector(':scope > .md > p:first-child > strong:first-child')?.textContent.trim() || '' : '');

// The boxes of a text of the nLab in their order: { name, kind, title, head, text }. title: the name in brackets behind the
// number ("Definition 2.1 (strict monoidal category)"), or ''; head: how much of the text it takes. text: Markdown for a
// card, links as their words.
export function theoremBoxes(markdown) {
  const out = [];
  const lines = String(markdown).split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('>')) continue;
    const from = i;
    while (i + 1 < lines.length && lines[i + 1].startsWith('>')) i++;
    const m = lines[from].match(BOX);
    if (!m) continue;
    const body = [lines[from].slice(m[0].length), ...lines.slice(from + 1, i + 1).map((l) => l.replace(/^>\s?/, ''))].join('\n')
      .replace(/(^|[^!])\[((?:[^\]\\]|\\.)+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1$2').trim();
    const named = body.match(/^\*{0,2}\(([^\n]{2,120}?)\)\*{0,2}(?=\s|$)/);
    const kind = m[2].toLowerCase();
    out.push({ name: m[1].trim(), kind: CARD[kind] || 'theorem', title: named ? named[1].replace(/\*+/g, '').trim() : '', text: body, head: named ? named[0].length : 0 });
  }
  return out;
}
