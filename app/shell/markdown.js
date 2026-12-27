// A small Markdown renderer for nodes. It builds DOM elements directly and never sets innerHTML,
// so text from the knowledge (later also from the web) cannot inject scripts.
// Covers what nodes use: headings, paragraphs, lists, quotes, tables, code blocks with copy buttons,
// formulas ($$ … $$ and $ … $, set with KaTeX since 0.12.0; the copy button gives the LaTeX), inline code, bold,
// italic, links and [[node]] links. Spots of an open convention (0.13.0) come marked from services/choices.js
// and show highlighted. Since 0.17.0: images (![text](assets/… or https://…)), sources [@fund] and [@a, p. 3; @b]
// numbered in order with a list "Sources" at the end, ```plot blocks drawn as a picture (plot.js) and ```python plot
// blocks whose matplotlib figure is stored under assets/plots/ (drawn once with Python, then shown everywhere).
import { assetUrl } from '../services/assets.js';
import { h } from '../services/ui.js';
import { stripMarks, unmarkTex } from '../services/choices.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { typeset } from './math.js';
import { renderPlot } from './plot.js';
import { PLACEHOLDER, fillPlaceholders } from '../services/nodes.js';
import { CAPTION, PICTURE, captionWord, hasRefs, localRefs, mathWithRefs, plainHead, refText, titleOf, withoutLabels, writeRefs } from '../services/refs.js';

const SECTION_KEYS = {
  example: 'section.example', examples: 'section.example', pitfalls: 'section.pitfalls', check: 'section.check', steps: 'section.steps', derivation: 'section.derivation',
  text: 'section.text', references: 'section.references', highlights: 'section.highlights',   // parts of a clip (0.14.1)
};
const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });

// options: onCopy(text, label), onNodeLink(slug) → { label, href } or null, onCite(slug) → { label, href, url } or null
// (sources), onAsset(path) → Promise of an address (images, plots), onPlot(code, figure) (draw a Python plot).
// Since 0.56.0: refs = the labels \ref and \cref know (refs.js: bookRefs); left out, those of this text; null = none
// (texts of others). onRef(entry) opens a place that is not in this text. citeLabel(slug, n) names a source ("Gie12").
export function renderMarkdown(md, options = {}) {
  const top = !options.cites;
  if (top) options = { ...options, cites: new Map() };
  if (options.refs === undefined) options = { ...options, refs: hasRefs(md) ? localRefs(md) : null };
  if (options.refs && !options.named) options = { ...options, named: new Set() };
  const root = h('div', { class: 'md' });
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const isBlank = (l) => !l || !l.trim();
  const startsBlock = (l) => /^(```|~~~)/.test(l.trim()) || /^\s*\$\$/.test(l) || /^#{1,6}\s/.test(l) || /^\s*>/.test(l)
    || /^\s*([-*+]|\d+[.)])\s+/.test(l) || /^\s*\|/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);

  // 0.46: lists. A numbered list starts at its first number (ENTE: "achte auf die automatische Fortsetzung"), a deeper
  // indented item opens a list inside the item above, "- [ ] …" / "- [x] …" is a task with a box. A change from
  // bullets to numbers starts a new list. With options.onTask(line, done) a tap on the box ticks it (line: the index
  // of the item's line in md); without it the box only shows (a page, the PDF).
  const depth = (s) => s.replace(/\t/g, '    ').length;
  const list = (start) => {
    const first = lines[start].match(ITEM);
    const base = depth(first[1]);
    const ordered = /\d/.test(first[2]);
    const el = h(ordered ? 'ol' : 'ul');
    if (ordered && parseInt(first[2], 10) !== 1) el.start = parseInt(first[2], 10);
    let k = start;
    let li = null;
    while (k < lines.length) {
      if (isBlank(lines[k])) {
        const next = lines[k + 1] && lines[k + 1].match(ITEM);
        if (next && depth(next[1]) >= base && (depth(next[1]) > base || /\d/.test(next[2]) === ordered)) { k++; continue; }
        break;
      }
      const m = lines[k].match(ITEM);
      if (!m) break;
      const d = depth(m[1]);
      if (d < base) break;
      if (d > base && li) { const sub = list(k); li.append(sub.el); k = sub.i; continue; }
      if (/\d/.test(m[2]) !== ordered) break;
      const at = k;
      const text = [m[3]];
      k++;
      while (k < lines.length && !isBlank(lines[k]) && /^\s{2,}\S/.test(lines[k]) && !ITEM.test(lines[k])) text.push(lines[k++].trim());
      li = listItem(text.join(' '), at, options);
      el.append(li);
    }
    if ([...el.children].some((x) => x.classList.contains('task'))) el.classList.add('has-tasks');
    return { el, i: k };
  };

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    const fence = line.trim().match(/^(```|~~~)\s*([\w+-]*)(.*)$/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      const code = body.join('\n');
      if (fence[2] === 'plot') root.append(renderPlot(code));
      else if (/^(python|py)$/.test(fence[2]) && /\bplot\b/.test(fence[3])) root.append(pyPlot(code, options));
      else { root.append(codeBlock(code, fence[2], options)); continue; }
      root.lastElementChild.dataset.end = String(i);
      continue;
    }

    if (/^\s*\$\$/.test(line)) {
      let tex = line.trim().slice(2);
      if (tex.endsWith('$$') && tex.length >= 2) tex = tex.slice(0, -2);
      else {
        const body = [tex];
        i++;
        while (i < lines.length && !lines[i].includes('$$')) body.push(lines[i++]);
        if (i < lines.length) body.push(lines[i].slice(0, lines[i].indexOf('$$')));
        tex = body.join('\n');
      }
      i++;
      root.append(mathBlock(tex.trim(), options));
      continue;
    }

    const head = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (head) {
      const level = Math.min(4, Math.max(2, head[1].length));
      const key = SECTION_KEYS[head[2].trim().toLowerCase()];
      const hd = h(`h${level}`, {}, key ? t(key) : inline(head[2], options));
      if (options.refs) hd.dataset.head = plainHead(head[2]);
      root.append(hd);
      i++;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { root.append(h('hr')); i++; continue; }

    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      root.append(h('blockquote', {}, renderMarkdown(body.join('\n'), { ...options, onTask: null })));
      continue;
    }

    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      root.append(table(rows, options));
      root.lastElementChild.dataset.end = String(i);
      continue;
    }

    if (ITEM.test(line)) {
      const out = list(i);
      root.append(out.el);
      i = out.i;
      continue;
    }

    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && (para.length === 0 || !startsBlock(lines[i]))) para.push(lines[i++].trim());
    const text = para.join(' ');
    // 0.56.0: the line below a table or a plot, or behind a picture, that ends in \label names it
    if (options.refs) {
      const above = root.lastElementChild;
      const cap = above && above.dataset.end === String(i - para.length) && text.match(CAPTION);
      const pic = text.match(PICTURE);
      if (cap) { const fig = figure(above.classList.contains('table-wrap') ? 'tab' : 'fig', withoutLabels(text).trim(), text, options); above.replaceWith(fig); fig.prepend(above); continue; }
      if (pic) { const fig = figure('fig', withoutLabels(pic[2]).trim() || pic[1], text, options); fig.prepend(...inline(text.slice(0, text.indexOf(')') + 1), options).childNodes); root.append(fig); continue; }
      if (!withoutLabels(text).trim()) { root.append(h('div', { class: 'md-label-only' }, inline(text, options))); continue; }
    }
    root.append(h('p', {}, inline(text, options)));
  }
  if (top && options.cites.size) root.append(references(options));
  return root;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
function listItem(text, line, options) {
  const task = text.match(TASK);
  if (!task) return h('li', {}, inline(text, options));
  const done = task[1] !== ' ';
  const box = h('span', { class: `task-box${done ? ' on' : ''}`, role: 'checkbox', 'aria-checked': String(done) });
  if (options.onTask) {
    box.tabIndex = 0;
    const tick = (e) => { e.preventDefault(); e.stopPropagation(); options.onTask(line, !done); };
    box.addEventListener('click', tick);
    box.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') tick(e); });
  }
  return h('li', { class: `task${done ? ' done' : ''}` }, box, h('span', { class: 'task-text' }, inline(task[2], options)));
}

// Ticks or unticks the task on line `line` of md (0.46); md stays as it is everywhere else.
export function setTask(md, line, done) {
  const lines = String(md).split('\n');
  const m = lines[line] && lines[line].match(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\](\s+.*)$/);
  if (!m) return md;
  lines[line] = `${m[1]}[${done ? 'x' : ' '}]${m[2]}`;
  return lines.join('\n');
}

// The sources you cited, numbered in the order they first appear, with their address when they have one.
// With names in place of numbers (0.56.0) in the order of the names.
function references(options) {
  const named = !!options.citeLabel;
  const list = h(named ? 'ul' : 'ol', { class: `md-refs${named ? ' named' : ''}` });
  const at = (slug) => { const i = (options.citeOrder || []).indexOf(slug); return i < 0 ? 1e9 : i; };
  const cites = named ? [...options.cites].sort((a, b) => at(a[0]) - at(b[0])) : options.cites;
  for (const [slug, c] of cites) {
    const t0 = c.target;
    list.append(h('li', { id: `ref-${c.n}` },
      named ? h('b', { class: 'md-ref-name', text: `${options.citeLabel(slug, c.n) || c.n} ` }) : null,
      t0?.href ? h('a', { href: t0.href, class: 'node-link', text: t0.label }) : h('span', { class: 'node-link missing', text: slug }),
      t0?.url ? ' · ' : null,
      t0?.url && safeUrl(t0.url) ? h('a', { href: t0.url, target: '_blank', rel: 'noopener noreferrer', class: 'md-ref-url', text: t0.url.replace(/^https?:\/\//, '') }) : null));
  }
  return h('section', { class: 'md-sources' }, h('h3', { text: t('md.sources') }), list);
}

// A Python plot: the stored picture if there is one, a button to draw it (again), the code folded below.
function pyPlot(code, options) {
  const fig = h('figure', { class: 'py-plot' });
  const img = h('img', { class: 'md-img', alt: t('md.plot'), hidden: true });
  const status = h('span', { class: 'small muted' });
  const draw = h('button', { type: 'button', class: 'btn small py-plot-draw' }, h('span', { text: t('md.plot.draw') }));
  draw.addEventListener('click', async () => {
    if (!options.onPlot) return;
    draw.disabled = true;
    status.textContent = t('md.plot.running');
    try {
      const url = await options.onPlot(code);
      if (url) { img.src = url; img.hidden = false; status.textContent = ''; draw.querySelector('span').textContent = t('md.plot.again'); }
      else status.textContent = t('md.plot.none');
    } catch (e) {
      status.textContent = t('md.plot.failed', { error: String(e?.message || e).split('\n')[0].slice(0, 120) });
    } finally { draw.disabled = false; }
  });
  fig.append(img, h('div', { class: 'py-plot-bar' }, options.onPlot ? draw : null, status),
    h('details', { class: 'py-plot-code' }, h('summary', { class: 'small muted', text: t('md.plot.code') }), codeBlock(code, 'python', options)));
  (async () => {
    const { plotPath } = await import('../services/assets.js');
    const url = await options.onAsset?.(await plotPath(code));
    if (url) { img.src = url; img.hidden = false; draw.querySelector('span').textContent = t('md.plot.again'); }
    else if (!options.onPlot) status.textContent = t('md.plot.none');
  })().catch(() => {});
  return fig;
}

// ------------------------------------------------------------------ blocks
function copyButton(getText, label, options) {
  return h('button', {
    type: 'button', class: 'copy-btn', title: t('node.copy'), 'aria-label': `${t('node.copy')}: ${label}`,
    onclick: () => options.onCopy?.(getText(), label),
  }, iconEl('copy'), h('span', { text: t('node.copy') }));
}


const SPOT = /([\uE000\uE002])([^\uE001]*)\uE001/g;
const spotEl = (open, text) => h('mark', { class: `choice-spot${open ? ' open' : ''}`, title: t('choice.spot') }, text);

function codeBlock(code, lang, options) {
  const pre = h('pre', lang ? { dataset: { lang } } : {});   // 0.44.1: a card from the selection keeps the language
  const el = h('code', {});
  let last = 0;
  const plain = (s) => {
    let at = 0;
    for (const m of s.matchAll(SPOT)) {
      el.append(s.slice(at, m.index), spotEl(m[1] === '\uE002', m[2]));
      at = m.index + m[0].length;
    }
    el.append(s.slice(at));
  };
  for (const m of code.matchAll(PLACEHOLDER)) {
    plain(code.slice(last, m.index));
    if (m[1]) plain(m[0].slice(1));   // $${…}: a plain ${…}
    else el.append(h('span', { class: 'ph', title: t('node.placeholder'), text: m[2] }));
    last = m.index + m[0].length;
  }
  plain(code.slice(last));
  pre.append(el);
  const label = lang || t('node.code');
  return h('div', { class: 'code-block' },
    h('div', { class: 'code-head' }, h('span', { class: 'code-lang', text: label }), copyButton(() => stripMarks(fillPlaceholders(code)), label, options)),
    pre);
}

// A display formula: set with KaTeX, without a frame (0.51.2). A tap copies its LaTeX (tex-copy.js).
// 0.56.0: with \label it has its number at the right edge; what you copy is the LaTeX as you wrote it.
function mathBlock(tex, options = {}) {
  const el = h('div', { class: 'math-display', dataset: { display: '1' } });
  const m = mathWithRefs(tex, options.refs);
  typeset(el, m.tex, true, tex);
  if (!m.labels.length) return el;
  return h('div', { class: 'md-named' }, ...m.labels.map((l) => anchor(l, options)), el);
}

// ------------------------------------------------------------------ labels and references (0.56.0)
// where a label stands; a name given twice says so (references go to the first)
function anchor(label, options) {
  const again = options.named.has(label) || (options.refs.dups.has(label) && options.refs.slug && options.refs.get(label)?.slug !== options.refs.slug);
  options.named.add(label);
  return h('span', { class: `md-anchor${again ? ' dup' : ''}`, dataset: again ? { label, dup: t('ref.dup', { label }) } : { label }, title: again ? t('ref.dup', { label }) : null });
}
const labelNames = (s) => [...String(s).matchAll(/\\label\{([^{}\n]+)\}/g)].map((m) => m[1].trim());
const anchors = (s, options) => labelNames(s).map((l) => anchor(l, options));
function figure(kind, caption, text, options) {
  const labels = text.replace(/`[^`]+`/g, '');
  const names = [...labels.matchAll(/\\label\{([^{}\n]+)\}/g)].map((m) => m[1].trim());
  const num = names.map((l) => options.refs.get(l)?.num).find(Boolean) || '';
  return h('figure', { class: `md-figure ${kind}` }, ...anchors(labels, options),
    h('figcaption', {}, h('b', { text: `${captionWord(options.refs.lang, kind)} ${num}${caption ? ':' : ''}` }), caption ? ' ' : null, caption ? inline(caption, options) : null));
}
function reference(cmd, body, options) {
  const out = h('span', { class: 'md-xref' });
  for (const p of refText(cmd, body, options.refs)) {
    if (!p.label) { out.append(p.text); continue; }
    if (!p.entry) { out.append(h('span', { class: 'md-xref-n missing', title: t('ref.missing', { label: p.label }), dataset: { label: p.label }, text: p.text })); continue; }
    const go = (e) => {
      if (e.metaKey || e.ctrlKey) return;
      const all = [...(out.closest('.ds-pages, .pe-preview, .cb-book, main, .modal') || document).querySelectorAll('.md-anchor')];
      const here = all.find((x) => x.dataset.label === p.label && !x.classList.contains('dup'));
      if (here || options.onRef || !p.entry.path) e.preventDefault();
      if (here) showAnchor(here); else options.onRef?.(p.entry);
    };
    out.append(h('a', { class: 'md-xref-n', href: p.entry.path ? `#/n/${p.entry.path.split('/').map(encodeURIComponent).join('/')}` : '#', title: titleOf(p.entry, options.refs).slice(0, 120), dataset: { ref: p.label }, text: p.text, onclick: go }));
  }
  return out;
}
// a reference into another page: that page shows the place once it is drawn
let wanted = null;
export const wantAnchor = (entry) => { wanted = { path: entry.path, label: entry.label, at: Date.now() }; };
export function showWanted(path, root) {
  if (!wanted || wanted.path !== path || Date.now() - wanted.at > 10000) return;
  const { label } = wanted;
  wanted = null;
  setTimeout(() => { const el = [...root.querySelectorAll('.md-anchor')].find((x) => x.dataset.label === label); if (el) showAnchor(el); }, 250);
}
export function showAnchor(el) {
  const box = el.closest('.md-named, .md-figure, h2, h3, h4, p, li') || el.parentElement;
  box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  box.classList.remove('md-hit'); void box.offsetWidth; box.classList.add('md-hit');
  setTimeout(() => box.classList.remove('md-hit'), 1800);
}

function table(rows, options) {
  const cells = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const head = cells(rows[0]);
  const tbl = h('table', {}, h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, inline(c, options))))));
  const body = h('tbody');
  for (const r of rows.slice(2)) body.append(h('tr', {}, cells(r).map((c) => h('td', {}, inline(c, options)))));
  tbl.append(body);
  return h('div', { class: 'table-wrap' }, tbl);
}

// ------------------------------------------------------------------ inline
const INLINE = new RegExp([
  '`([^`]+)`', // 1 code
  '\\[\\[([^\\]|]+)(?:\\|([^\\]]+))?\\]\\]', // 2,3 node link
  '\\[((?:[^\\]\\\\]|\\\\.)+)\\]\\(((?:[^()\\s]|\\([^()\\s]*\\))+)(?:\\s+"[^"]*")?\\)', // 4,5 link, also [text](address "title") and a (bracket) in the address
  '\\*\\*([^*]+)\\*\\*', // 6 bold (no __bold__: Python names like __init__ stay as they are)
  '\\*([^*\\s][^*]*?)\\*', // 7 italic (no _italic_ for the same reason)
  '\\$([^$\\n]+?)\\$', // 8 inline formula
  '(https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?])', // 9 bare address
  '([\\uE000\\uE002])([^\\uE001]*)\\uE001', // 10, 11 spot of an open convention (0.13.0)
  '!\\[([^\\]]*)\\]\\(([^()\\s]+)(?:\\s+"[^"]*")?\\)', // 12, 13 image (0.17.0) (starts at "!", before any link)
  '\\[@([^\\]\\n]+)\\]', // 14 sources (0.17.0)
  '\\$\\$([^$\\n]+)\\$\\$', // 15 a display formula inside a sentence (0.53.1)
  '\\\\(label|eqref|ref|[cC]ref)\\{([^{}\\n]+)\\}', // 16, 17 a name or a reference to one (0.56.0)
].join('|'), 'g');

const safeUrl = (u) => (/^(https?:|mailto:)/i.test(u) ? u : null);

// An image of your knowledge (assets/…) or from an https address; nothing else (no data:, no file:).
function image(alt, src, options) {
  const img = h('img', { class: 'md-img', alt: alt || '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  if (/^assets\//.test(src)) {
    img.dataset.asset = src;
    // 0.40.4: pictures of your knowledge show everywhere, also where the caller gives no onAsset (notes, cards)
    Promise.resolve((options.onAsset || assetUrl)(src)).then((url) => { if (url) img.src = url; else img.replaceWith(h('span', { class: 'md-img-missing small', text: `🖼 ${alt || src}` })); }).catch(() => {});
  } else if (/^https:\/\//i.test(src) && options.remote === false) return h('a', { href: src, target: '_blank', rel: 'noopener noreferrer', text: `🖼 ${alt || src}` });
  else if (/^https:\/\//i.test(src)) img.src = src;
  else return h('span', { class: 'md-img-missing small', text: `🖼 ${alt || src}` });
  return img;
}

// [@a] · [@a, p. 3] · [@a; @b] → [1] · [1, p. 3] · [1; 2], each number a link to the source, numbered in order.
export function parseCite(body) {
  return String(body).split(';').map((part) => part.trim().match(/^@?([\w.-]+)\s*(?:,\s*(.+))?$/)).filter(Boolean).map((m) => ({ slug: m[1], at: (m[2] || '').trim() }));
}
function citation(body, options) {
  const parts = parseCite(body);
  if (!parts.length || !options.cites) return document.createTextNode(`[@${body}]`);
  const round = options.citeStyle === 'authoryear';   // (Gies 2012; Coleman 1975, p. 3)
  const out = h('span', { class: 'md-cite' }, round ? '(' : '[');
  parts.forEach((p, k) => {
    let c = options.cites.get(p.slug);
    if (!c) { c = { n: options.cites.size + 1, target: options.onCite?.(p.slug) || null }; options.cites.set(p.slug, c); }
    if (k) out.append('; ');
    out.append(h('a', { href: c.target?.href || `#ref-${c.n}`, class: `md-cite-n${c.target ? '' : ' missing'}`, title: c.target?.label || p.slug, text: options.citeLabel?.(p.slug, c.n) || String(c.n) }));
    if (p.at) out.append(`, ${p.at}`);
  });
  out.append(round ? ')' : ']');
  return out;
}

// Only the formulas of a short line set, everything else as it stands (the hits of the search, 0.53.1)
export function withFormulas(text) {
  return String(text).split(/(\$[^$\n]+?\$)/).map((x, i) => (i % 2 ? typeset(h('span', { class: 'math-inline' }), x.slice(1, -1), false) : x));
}

export function inline(text, options = {}) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    frag.append(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] != null) frag.append(h('code', { text: m[1] }));
    else if (m[2] != null) {
      const target = options.onNodeLink?.(m[2].trim());
      const label = m[3] || target?.label || m[2];
      frag.append(target ? h('a', { href: target.href, class: 'node-link', text: label }) : h('span', { class: 'node-link missing', title: t('node.missing'), text: label }));
    } else if (m[4] != null) {
      const url = safeUrl(m[5]);
      // "#" and "¶" behind a heading are the permalink marks of documentation pages (Sphinx, MkDocs): no text of yours
      if (/^[#¶§🔗]$/u.test(m[4].trim())) continue;
      frag.append(url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, inline(m[4], options)) : inline(m[4], options));
    } else if (m[6] != null) frag.append(h('strong', {}, inline(m[6], options)));
    else if (m[7] != null) frag.append(h('em', {}, inline(m[7], options)));
    else if (m[8] != null) frag.append(typeset(h('span', { class: 'math-inline', title: unmarkTex(m[8]) }), mathWithRefs(m[8], options.refs, false).tex, false, m[8]));
    else if (m[9] != null) frag.append(h('a', { href: m[9], target: '_blank', rel: 'noopener noreferrer', text: m[9] }));
    else if (m[10] != null) frag.append(spotEl(m[10] === '\uE002', inline(m[11], options)));
    else if (m[13] != null) frag.append(image(m[12], m[13], options));
    else if (m[14] != null) frag.append(citation(m[14], options));
    else if (m[16] != null) {
      if (!options.refs) frag.append(m[0]);
      else frag.append(m[16] === 'label' ? anchor(m[17].trim(), options) : reference(m[16], m[17], options));
    } else if (m[15] != null) {
      // 0.56.1: with its references, and its number behind it (KaTeX sets one only on a line of its own)
      const names = options.refs ? labelNames(m[15]) : [];
      const num = names.map((l) => options.refs.get(l)?.num).find(Boolean);
      const el = typeset(h('span', { class: 'math-inline', title: unmarkTex(m[15]) }), mathWithRefs(m[15].trim(), options.refs, false).tex, false, m[15].trim());
      frag.append(...(names.length ? names.map((l) => anchor(l, options)) : []), el, num ? ` (${num})` : '');
    }
  }
  frag.append(text.slice(last));
  return frag;
}

// A page as Markdown for outside (0.17.0): [@fund] becomes [n](address), and a numbered list of the sources follows.
export function exportMarkdown(md, onCite, heading = 'Sources', refs = null) {
  if (refs && hasRefs(md)) md = writeRefs(md, refs);
  const order = new Map();
  const fenced = String(md).split(/(^```[\s\S]*?^```)/m);
  const body = fenced.map((part, k) => (k % 2 ? part : part.replace(/\[@([^\]\n]+)\]/g, (all, inner) => {
    const parts = parseCite(inner);
    if (!parts.length) return all;
    return `[${parts.map((p) => {
      if (!order.has(p.slug)) order.set(p.slug, { n: order.size + 1, target: onCite?.(p.slug) || null });
      const c = order.get(p.slug);
      const url = c.target?.url;
      return `${url ? `[${c.n}](${url})` : c.n}${p.at ? `, ${p.at}` : ''}`;
    }).join('; ')}]`;
  }))).join('');
  if (!order.size) return body;
  const list = [...order].map(([slug, c]) => `${c.n}. ${c.target?.label || slug}${c.target?.url ? ` — ${c.target.url}` : ''}`).join('\n');
  return `${body.replace(/\s+$/, '')}\n\n## ${heading}\n\n${list}\n`;
}
