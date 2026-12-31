// Reader (0.14.1): a web page -> Markdown. Readability finds the main text, Turndown writes Markdown, and formulas the
// page carries as LaTeX (KaTeX and MathJax annotations, Wikipedia's alt text, math/tex scripts) are taken over unchanged.
// Formulas Wikipedia writes as text ({{math}}: letters, <sub>, <sup>) become LaTeX too (0.51.0), and a page of the nLab
// is taken as reader-nlab.js prepares it.
// Needs a DOM (DOMParser); the libraries come from vendor/reader.js when the first page is read.
import { nlabTitle } from './nlab.js';
import { prepareNlab } from './reader-nlab.js';

let lib = null;
const load = async () => { lib = lib || (await import('../../vendor/reader.js')); return lib; };

const MATH_OPEN = '';
const MATH_CLOSE = '';

export function decodeHtml(bytes, contentType = '') {
  let charset = (contentType.match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
    charset = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || head.match(/<meta[^>]+content=["'][^"']*charset=([\w-]+)/i) || [])[1];
  }
  try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

const stripDisplay = (tex) => String(tex || '').trim().replace(/^\{\\(?:displaystyle|textstyle|scriptstyle)\s+([\s\S]*)\}$/, '$1').trim();

// Looks into one math element or container for LaTeX; returns { tex, display } or null.
function texOf(el) {
  const tag = el.localName;
  // 0.51.0: Wikipedia's page API sends most formulas without an annotation now; their source stands in data-mw
  const wiki = el.matches('[typeof~="mw:Extension/math"]') ? el : el.querySelector?.('[typeof~="mw:Extension/math"]');
  if (wiki) {
    let src = '';
    try { src = String(JSON.parse(wiki.getAttribute('data-mw') || '{}').body?.extsrc || '').trim(); } catch { /* the ways below */ }
    // two words of MediaWiki that LaTeX does not know; aligned lines are always a formula of their own
    src = src.replace(/\\(Q|C)(?![a-zA-Z])/g, '\\mathbb{$1}').replace(/\\part(?![a-zA-Z])/g, '\\partial');
    if (src) return { tex: stripDisplay(src), display: displayOf(el) || alone(el) || /^\\begin\{(align|gather|equation)/.test(src) };
  }
  if (tag === 'script') {
    const type = el.getAttribute('type') || '';
    return { tex: el.textContent.trim(), display: /mode=display/.test(type) };
  }
  const ann = el.querySelector?.('annotation[encoding="application/x-tex"], annotation[encoding="application/x-latex"]') || (tag === 'annotation' ? el : null);
  if (ann) return { tex: stripDisplay(ann.textContent), display: displayOf(el) };
  const math = tag === 'math' ? el : el.querySelector?.('math[alttext]');
  if (math?.getAttribute('alttext')) return { tex: stripDisplay(math.getAttribute('alttext')), display: displayOf(el) || math.getAttribute('display') === 'block' };
  const img = el.querySelector?.('img[alt]');
  if (img && /^\{\\(?:displaystyle|textstyle)/.test(img.getAttribute('alt') || '')) return { tex: stripDisplay(img.getAttribute('alt')), display: displayOf(el) };
  return null;
}
// a formula that is all of an indented line (":<math>…</math>.")
const alone = (el) => el.parentElement?.localName === 'dd' && /^[\s.,;]*$/.test([...el.parentElement.childNodes].filter((n) => n !== el).map((n) => n.textContent).join(''));
function displayOf(el) {
  if (el.matches?.('.mwe-math-element-block')) return true;
  if (el.closest?.('.katex-display, .MathJax_Display, .mwe-math-mathml-display')) return true;
  if (el.querySelector?.('.mwe-math-mathml-display')) return true;
  const d = el.getAttribute?.('display') || el.querySelector?.('math[display]')?.getAttribute('display');
  return d === 'block' || d === 'true' || el.classList?.contains('katex-display') || false;
}

// 0.35.0: equations that LaTeXML (arXiv's HTML, ar5iv) lays out as tables (equation, eqnarray, align): one display
// formula per table, rows as lines of an aligned block, the cells of a row joined at "&", equation numbers left out.
// Before, the table came through as raw HTML with the formula cut into pieces.
const EQ_TABLES = 'table.ltx_equation, table.ltx_equationgroup, table.ltx_eqn_table';
function takeEquationTables(doc, maths) {
  for (const tbl of doc.querySelectorAll(EQ_TABLES)) {
    if (!tbl.isConnected) continue;
    const rows = [];
    for (const tr of tbl.querySelectorAll('tr')) {
      // the cells between the paddings and the number; an empty one keeps its column (a continued line)
      const cells = [...tr.children].filter((td) => td.nodeName === 'TD' && !td.matches('.ltx_eqn_eqno, .ltx_eqn_center_padleft, .ltx_eqn_center_padright, .ltx_eqn_left_padleft, .ltx_eqn_right_padright'));
      let parts = cells.map((td) => [...td.querySelectorAll('math')].map((m) => texOf(m)?.tex || '').filter(Boolean).join(' ').replace(/^\\displaystyle\s*/, '').trim());
      if (!parts.some(Boolean)) continue;
      while (parts.length && !parts[parts.length - 1]) parts.pop();
      // eqnarray puts the relation in a cell of its own ("a & = & b"): it joins the right side ("a & = b")
      const merged = [];
      for (let i = 0; i < parts.length; i++) {
        if (i + 1 < parts.length && /^(=|<|>|\\[lg]eq?|\\equiv|\\approx|\\sim|\\simeq|\\to|\\rightarrow|\\Rightarrow|\\neq|:=|\+|-)$/.test(parts[i])) { merged.push(`${parts[i]} ${parts[i + 1]}`); i++; }
        else merged.push(parts[i]);
      }
      parts = merged;
      rows.push(parts.join(' & '));
    }
    if (!rows.length) continue;
    const many = rows.length > 1 || rows.some((r) => r.includes(' & '));
    const tex = many ? `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}` : rows[0];
    maths.push({ tex, display: true });
    const p = doc.createElement('p');
    p.textContent = `${MATH_OPEN}${maths.length - 1}${MATH_CLOSE}`;
    tbl.replaceWith(p);
  }
}

// 0.51.0: Wikipedia's {{math}} and {{mvar}} (span.texhtml) as LaTeX: slanted letters, bold, <sub> and <sup>, signs,
// roots and fractions. null for anything else in it (a table, a line break, an unknown sign): then it stays text.
const TEX_SIGN = Object.fromEntries(('α alpha β beta γ gamma δ delta ε varepsilon ϵ epsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu µ mu ν nu ξ xi π pi ϖ varpi ρ rho ϱ varrho σ sigma ς varsigma τ tau υ upsilon φ varphi ϕ phi χ chi ψ psi ω omega '
  + 'Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega ∆ Delta ℏ hbar ħ hbar ℓ ell ∂ partial ∇ nabla ∞ infty ∅ varnothing ∀ forall ∃ exists ¬ neg '
  + '× times · cdot ⋅ cdot ∗ ast ∘ circ • bullet ± pm ∓ mp ÷ div ⊗ otimes ⊕ oplus ∧ wedge ∨ vee ∩ cap ∪ cup ∖ setminus † dagger ‡ ddagger ⊥ perp ∥ parallel '
  + '≤ leq ≥ geq ≪ ll ≫ gg ≠ neq ≡ equiv ≈ approx ≅ cong ≃ simeq ∼ sim ∝ propto ∈ in ∉ notin ∋ ni ⊂ subset ⊃ supset ⊆ subseteq ⊇ supseteq ∣ mid ∤ nmid ⊢ vdash ⊨ models '
  + '→ to ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow ⇔ Leftrightarrow ↦ mapsto ↑ uparrow ↓ downarrow ⟨ langle ⟩ rangle 〈 langle 〉 rangle ∑ sum ∏ prod ∫ int ∮ oint … ldots ⋯ cdots ⋮ vdots').split(' ').reduce((a, x, i, l) => (i % 2 ? a : [...a, [x, `\\${l[i + 1]}`]]), []));
const TEX_PLAIN = { '−': '-', '′': "'", '″': "''", '‴': "'''", '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '&': '\\&', _: '\\_', '~': '\\sim ', '–': '\\text{–}', '¯': null, '\\': '\\setminus ' };
const TEX_NAMES = /^(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|coth|arcsin|arccos|arctan|exp|log|ln|lim|sup|inf|max|min|det|dim|ker|hom|arg|gcd|deg|Pr)$/;
const TEX_DOUBLE = Object.fromEntries([...'ℕNℤZℚQℝRℂCℍHℙP𝔽F𝕂K'].reduce((a, x, i, l) => (i % 2 ? a : [...a, [x, `\\mathbb{${l[i + 1]}}`]]), []));

function signsToTex(text, slanted) {
  let out = '';
  const add = (x) => { out += /\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(x) ? ` ${x}` : x; };
  for (const m of text.matchAll(/[a-zA-Z]+|\s+|[^]/gu)) {
    const c = m[0];
    if (/^[a-zA-Z]/.test(c)) add(slanted ? c : TEX_NAMES.test(c) ? `\\${c}` : `\\mathrm{${c}}`);
    else if (/^\s/.test(c)) out += /\\mathrm\{[a-zA-Z]{2,}\}$/.test(out) ? '\\ ' : ' ';
    else if (/[\u200b-\u200f\u2060-\u2064\ufeff]/.test(c)) continue;
    else if (TEX_SIGN[c]) add(TEX_SIGN[c]);
    else if (TEX_DOUBLE[c]) add(TEX_DOUBLE[c]);
    else if (c in TEX_PLAIN) { if (TEX_PLAIN[c] == null) return null; add(TEX_PLAIN[c]); }
    else if (/[\x21-\x7e√]/.test(c)) add(c);   // "√" waits for the bar behind it
    else return null;
  }
  return out;
}
export function htmlToTex(el, slanted = el.classList?.contains('mvar') || false) {
  let out = '';
  for (const n of el.childNodes) {
    let x = '';
    if (n.nodeType === 3) x = signsToTex(n.nodeValue, slanted);
    else if (n.nodeType !== 1 || /^(link|style|meta)$/.test(n.localName) || n.matches('.sr-only, sup.reference, .mw-ref')) continue;
    else {
      const tag = n.localName;
      const style = n.getAttribute('style') || '';
      const num = n.matches('.sfrac, .frac') && n.querySelector('.num');
      const den = num && n.querySelector('.den');
      if (num && den) { const a = htmlToTex(num, slanted); const b = htmlToTex(den, slanted); x = a == null || b == null ? null : `\\frac{${a}}{${b}}`; } else if (!/^(i|em|var|b|strong|sub|sup|span|a|small|big)$/.test(tag) || /inline-block|inline-table/.test(style)) return null;
      else {
        x = htmlToTex(n, /^(i|em|var)$/.test(tag) || n.matches('.mvar') ? true : slanted);
        if (x == null) return null;
        x = x.trim() && /^(sub|sup)$/.test(tag) ? `${tag === 'sub' ? '_' : '^'}{${x.trim()}}` : x;
        if (/^(b|strong)$/.test(tag) && x.trim()) x = `\\mathbf{${x.replace(/^\\mathrm\{([a-zA-Z]+)\}$/, '$1')}}`;
        // the bar over the number behind a root sign belongs to the root
        if (/border-top|overline/.test(style)) {
          if (/√\s*$/.test(out)) { out = out.replace(/√\s*$/, ''); x = `\\sqrt{${x.trim()}}`; } else if (x.trim()) x = `\\overline{${x.trim()}}`;
        }
      }
    }
    if (x == null) return null;
    // TeX allows one exponent: x² with a prime behind it needs a new base
    if (/^['^]/.test(x) && /(\^\{(?:[^{}]|\{[^{}]*\})*\}|')$/.test(out) && !(x[0] === "'" && out.endsWith("'")) && !(x[0] === '^' && out.endsWith("'"))) out += '{}';
    if (/\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(x)) out += ' ';
    out += x;
  }
  return out;
}
function takeTextMath(doc, maths) {
  for (const el of doc.querySelectorAll('span.texhtml')) {
    if (!el.isConnected || el.parentElement?.closest('span.texhtml') || el.querySelector('math, img, .mwe-math-element')) continue;
    const tex = htmlToTex(el)?.replace(/\s+/g, ' ').trim();
    if (!tex || tex.includes('√') || tex.length > 400) continue;
    maths.push({ tex, display: false });
    el.replaceWith(doc.createTextNode(`${MATH_OPEN}${maths.length - 1}${MATH_CLOSE}`));
  }
}

// Replaces every formula in the page by a marker in the text; returns the list of formulas.
function takeMath(doc, maths = []) {
  const put = (el, found) => {
    if (!found?.tex) return false;
    maths.push(found);
    el.replaceWith(doc.createTextNode(`${MATH_OPEN}${maths.length - 1}${MATH_CLOSE}`));
    return true;
  };
  // rendered containers first (they hold a formula once), then bare scripts and bare <math>
  const containers = 'span.katex-display, span.katex, .mwe-math-element, span.MathJax, span.MathJax_Preview, mjx-container, .MathJax_Display, span.math, div.math';
  for (const el of doc.querySelectorAll(containers)) {
    if (!el.isConnected) continue;
    if (el.matches('.MathJax_Preview')) { el.remove(); continue; }
    const top = el.closest('.katex-display') || el;
    if (el.matches('span.katex') && el.parentElement?.closest('.katex-display')) continue;
    put(top.isConnected ? top : el, texOf(top));
  }
  for (const el of doc.querySelectorAll('script[type^="math/tex"], script[type^="math/latex"]')) put(el, texOf(el));
  for (const el of doc.querySelectorAll('math')) { if (el.isConnected) put(el, texOf(el)); }
  return maths;
}

// Text nodes with $…$, $$…$$, \(…\) and \[…\]: pages that leave the formulas to MathJax in the browser.
function takeInlineTex(doc, maths) {
  const hasEngine = !!doc.querySelector('script[src*="mathjax" i], script[src*="katex" i], script[type*="mathjax" i]') || /MathJax|renderMathInElement/.test(doc.documentElement.innerHTML.slice(0, 200000));
  const walker = doc.createTreeWalker(doc.body, 4);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$\w])\$(?!\s)([^$\n]{1,200}?)(?<!\s)\$(?![\w$])/g;
  for (const node of nodes) {
    if (node.parentElement?.closest('code, pre, script, style, textarea')) continue;
    const text = node.nodeValue;
    if (!/[$\\]/.test(text)) continue;
    let out = '';
    let last = 0;
    let any = false;
    for (const m of text.matchAll(re)) {
      const tex = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
      const single = m[4] != null;
      // single dollars only on pages with a math engine, and only when it looks like math
      if (single && !(hasEngine && /[\\^_={}]/.test(tex))) continue;
      maths.push({ tex, display: m[1] != null || m[2] != null });
      out += text.slice(last, m.index) + `${MATH_OPEN}${maths.length - 1}${MATH_CLOSE}`;
      last = m.index + m[0].length;
      any = true;
    }
    if (any) node.nodeValue = out + text.slice(last);
  }
}

const JUNK = 'script, style, noscript, iframe, form, button, svg, canvas, sup.reference, .mw-editsection, .noprint, .navbox, .hatnote, .mw-cite-backlink, .metadata, table.ambox, .printfooter, .catlinks, [aria-hidden="true"].icon'
  // 0.35.0: arXiv HTML (LaTeXML): its table of contents (the reader has its own outline), page chrome, addresses
  + ', nav.ltx_TOC, .ltx_TOC, .ltx_page_logo, .ltx_page_footer, .ltx_role_affiliation, .ltx_role_address, .ltx_contact, .ltx_role_email, .ltx_author_notes, .ar5iv-footer, #mw-toc-heading, .toc, #toc';

// 0.56.1: a page with tens of thousands of paragraphs stopped the window for seconds. From BIG characters on Loom lets
// the window breathe between the steps, takes the text the page itself marks as its main part instead of searching for
// it, and writes the Markdown in pieces. For Python readers: like `await asyncio.sleep(0)` between two chunks.
const BIG = 400000;
const PIECE = 60000;
const BLOCK = /^(P|DIV|SECTION|ARTICLE|H[1-6]|UL|OL|DL|TABLE|PRE|BLOCKQUOTE|FIGURE|HR)$/;
const breathe = () => new Promise((r) => { setTimeout(r, 0); });
const BOX = /^(DIV|SECTION|ARTICLE|MAIN)$/;
function pieces(html) {
  const out = [];
  let now = '';
  const flush = () => { if (now.trim()) out.push(now); now = ''; };
  const walk = (box) => {
    for (const n of box.childNodes) {
      const text = n.nodeType === 1 ? n.outerHTML : n.nodeType === 3 ? n.data.replace(/&/g, '&amp;').replace(/</g, '&lt;') : '';
      // one box around everything is no piece: go into it (its own pieces, apart from what stands before and after)
      if (text.length > PIECE && BOX.test(n.nodeName)) { flush(); walk(n); flush(); continue; }
      if (now.length > PIECE && BLOCK.test(n.nodeName)) flush();
      now += text;
    }
  };
  walk(new DOMParser().parseFromString(html, 'text/html').body);
  flush();
  return out;
}

export async function htmlToDoc(html, url) {
  const { Readability, TurndownService, gfm } = await load();
  const parse = () => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = doc.createElement('base');
    base.href = url;
    doc.head.prepend(base);
    return doc;
  };
  const big = html.length > BIG;
  const rest = async () => { if (big) await breathe(); };
  const doc = parse();
  await rest();
  const siteTitle = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || '';
  const maths = [];
  const nlab = nlabTitle(url) ? prepareNlab(doc, url) : null;
  takeEquationTables(doc, maths);
  takeMath(doc, maths);
  await rest();
  takeTextMath(doc, maths);
  await rest();
  if (!nlab) takeInlineTex(doc, maths);
  await rest();
  for (const el of doc.querySelectorAll(JUNK)) el.remove();
  // permalink marks behind headings (Sphinx "#", MkDocs "¶", GitHub's anchor): no part of the text
  for (const el of doc.querySelectorAll('a.headerlink, a.anchor, a.anchorjs-link, a.header-anchor, a.heading-anchor, a.hash-link, a[title^="Link to this"], a[title^="Permalink"], a[aria-label^="Permalink"], a[aria-label^="Link to this"]')) el.remove();

  let article = null;
  const known = big && doc.querySelectorAll('main, article, [role="main"]').length === 1;
  if (!nlab && !known) try { article = new Readability(doc.cloneNode(true), { charThreshold: 150, keepClasses: false }).parse(); } catch { article = null; }
  let contentHtml = nlab ? nlab.root.innerHTML : article?.content || '';
  let title = (nlab?.title || article?.title || doc.title || '').trim();
  if (nlab) { /* the text is known: nothing to look for */ } else if (!article || (article.textContent || '').trim().length < 300) {
    const main = doc.querySelector('main, article, #content, #main, .content, [role="main"]') || doc.body;
    if (main && (main.textContent || '').trim().length > (article?.textContent || '').trim().length) contentHtml = main.innerHTML;
  }

  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', strongDelimiter: '**', linkStyle: 'inlined', hr: '---' });
  td.use(gfm);
  td.escape = (s) => s.replace(/\$/g, '＄').replace(/\*/g, '∗').replace(/`/g, "'").replace(/^(\s*)([#>+-]|\d+[.)])(\s)/, '$1​$2$3');
  // 0.35.0: pictures stay (https only), with their caption; a figure that holds a table keeps the table
  const pic = (img) => {
    let src = img.getAttribute('src') || '';
    try { src = new URL(src, url).href; } catch { return ''; }
    const w = Number(img.getAttribute('width')) || 0;
    if (!/^https:\/\//i.test(src) || (w && w < 40) || /\.svg(\?|$)/i.test(src) && w && w < 80) return '';
    const alt = (img.getAttribute('alt') || '').replace(/[\[\]\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `![${alt}](${src.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')})`;
  };
  const tableMd = (node) => {
    const rows = [...node.querySelectorAll('tr')].map((tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.nodeName)).map((c) => (c.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
    const wide = Math.max(0, ...rows.map((r) => r.length));
    const kept = rows.filter((r) => r.some(Boolean));
    if (!kept.length) return '';
    // a table of one column is a list of lines, not a table
    if (wide < 2) return `\n\n${kept.map((r) => r[0]).join('\n\n')}\n\n`;
    const pad = (r) => [...r, ...Array(wide - r.length).fill('')];
    const cap = node.querySelector('caption')?.textContent.replace(/\s+/g, ' ').trim();
    const lines = [`| ${pad(kept[0]).join(' | ')} |`, `| ${Array(wide).fill('---').join(' | ')} |`, ...kept.slice(1).map((r) => `| ${pad(r).join(' | ')} |`)];
    return `\n\n${cap ? `*${cap}*\n\n` : ''}${lines.join('\n')}\n\n`;
  };
  td.addRule('figure', {
    filter: 'figure',
    replacement: (content, node) => {
      const cap = node.querySelector('figcaption')?.textContent.replace(/\s+/g, ' ').trim();
      const tables = [...node.querySelectorAll('table')].map(tableMd).join('');
      const imgs = [...node.querySelectorAll('img')].map(pic).filter(Boolean).join('\n\n');
      return `\n\n${imgs ? `${imgs}\n\n` : ''}${tables}${cap ? `> *${cap}*` : ''}\n\n`;
    },
  });
  td.remove(['figcaption']);
  td.addRule('table', { filter: 'table', replacement: (content, node) => (node.parentElement?.closest('table') ? '' : tableMd(node)) });
  // links without their title ("(in NumPy v2.4)"), so the text stays readable and every reader shows them
  td.addRule('plainLink', {
    filter: (node) => node.nodeName === 'A' && node.getAttribute('href'),
    replacement: (content, node) => {
      const text = content.replace(/\s+/g, ' ').trim();
      let href = node.getAttribute('href') || '';
      try { href = new URL(href, url).href; } catch { /* stays as written */ }
      href = href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
      if (!text) return '';
      return /^https?:/i.test(href) ? `[${text}](${href})` : text;
    },
  });
  td.addRule('image', { filter: 'img', replacement: (c, node) => { const alt = (node.getAttribute('alt') || '').replace(/\s+/g, ' ').trim(); if (alt.includes(MATH_OPEN)) return ''; const md = pic(node); return md ? `\n\n${md}\n\n` : alt.length > 12 ? `*[${alt}]*` : ''; } });
  td.addRule('plainHeading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, node) => {
      const text = content.replace(/\s+/g, ' ').trim();
      if (!text) return '';
      const level = Number(node.nodeName[1]);
      if (level <= 2) return `\n\n### ${text}\n\n`;
      if (level === 3) return `\n\n#### ${text}\n\n`;
      return `\n\n**${text}**\n\n`;
    },
  });
  let md = '';
  if (big) { const parts = []; for (const p of pieces(contentHtml)) { await breathe(); parts.push(td.turndown(p)); } md = parts.join('\n\n'); await breathe(); } else md = td.turndown(contentHtml || '');

  // formulas back, as LaTeX
  md = md.replace(new RegExp(`${MATH_OPEN}(\\d+)${MATH_CLOSE}`, 'g'), (all, k, at, whole) => {
    const f = maths[Number(k)];
    if (!f) return '';
    const tex = f.tex.replace(/\s*\n\s*/g, ' ').replace(/\$/g, '');
    if (!f.display) return `$${tex}$`;
    // 0.51.0: inside a quote the formula stays inside it (every line keeps its ">")
    const quote = whole.slice(whole.lastIndexOf('\n', at) + 1).match(/^(?:>\s?)*/)[0].replace(/\s*$/, '');
    return `\n\n$$\n${tex}\n$$\n\n`.replace(/\n/g, `\n${quote ? `${quote} ` : ''}`);
  });
  md = md.replace(/^(> ?)+[ \t]*$/gm, (l) => l.trimEnd()).replace(/(?:^>\n){2,}/gm, '>\n');
  md = md.replace(/^\s*\*\*\*\s*$/gm, '---').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // the title is shown by the reader: drop it when the text starts with it
  const firstHeading = md.match(/^### (.+)\n/);
  if (firstHeading && title && firstHeading[1].trim().toLowerCase() === title.toLowerCase()) md = md.slice(firstHeading[0].length).trim();

  const warnings = [];
  const plainLength = md.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, '').length;
  if (plainLength < 600 && !nlab) warnings.push('thin');
  return {
    title, byline: article?.byline || '', site: nlab ? 'nLab' : article?.siteName || siteTitle, lang: article?.lang || doc.documentElement.lang || '',
    markdown: md, abstract: '', references: [], via: 'html', warnings, stats: { formulas: maths.length, characters: md.length },
  };
}
