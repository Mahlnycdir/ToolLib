// Formulas set with KaTeX (0.12.0). KaTeX is loaded with the first formula on screen, from vendor/katex.
// It builds DOM nodes itself, so text from the knowledge never goes through innerHTML. trust allows exactly one
// thing: \htmlClass{choice-spot}{…}, the highlight of an open convention (0.13.0); \href, \url and the other
// \html… commands do nothing. A formula KaTeX cannot read keeps its LaTeX in red.
import { h } from '../services/ui.js';
import { loadPref } from '../services/prefs.js';
import { unmarkTex } from '../services/choices.js';

// The macros of ENTE's paper draft and master thesis (Preamble/commands.tex), plus the parts of the physics
// package that nodes use. Copying a formula gives the LaTeX as written, so it works in the paper unchanged.
export const MACROS = {
  // paper draft
  '\\gammach': '\\gamma^{\\mathrm{ch}}',
  '\\D': '\\mathcal{D}',
  '\\dx': '\\mathrm{d}^2x\\;',
  '\\dy': '\\mathrm{d}^2y\\;',
  '\\T': '\\mathrm{T}',
  // thesis: general mathematics
  '\\Re': '\\operatorname{Re}',
  '\\Im': '\\operatorname{Im}',
  '\\ii': '\\mathrm{i}',
  '\\R': '\\mathbb{R}',
  '\\C': '\\mathbb{C}',
  '\\Z': '\\mathbb{Z}',
  '\\id': '\\mathbb{1}',
  '\\intx': '\\int_x\\,',
  // thesis: fields, spinors, operators
  '\\Lag': '\\mathcal{L}',
  '\\Ham': '\\mathcal{H}',
  '\\Action': '\\mathcal{S}',
  '\\pathD': '\\mathcal{D}',
  '\\slashed': '\\not{#1}',
  '\\slap': '\\not{#1}',
  '\\pslash': '\\not{p}',
  '\\Dslash': '\\not{D}',
  '\\dslash': '\\not{\\partial}',
  '\\psibar': '\\overline{\\Psi}',
  '\\psib': '\\bar{\\psi}',
  // thesis: gamma matrices, chirality, metric
  '\\gamm': '\\gamma^{#1}',
  '\\gfive': '\\gamma^{5}',
  '\\PL': 'P_{\\mathrm{L}}',
  '\\PR': 'P_{\\mathrm{R}}',
  '\\metric': '\\eta_{\\mu\\nu}',
  '\\Feps': '\\varepsilon',
  // thesis: gauge sector
  '\\Dcov': '\\mathrm{D}',
  '\\Fmn': 'F_{\\mu\\nu}',
  '\\Fmnup': 'F^{\\mu\\nu}',
  '\\gaugeA': 'A_{\\mu}',
  '\\chargeSet': '\\mathcal{Q}',
  '\\chiralitySet': '\\mathcal{X}',
  '\\diag': '\\mathrm{diag}\\left({#1}\\right)',
  // thesis: 3-4-5-0 model
  '\\gch': '\\gamma^{\\mathrm{ch}}',
  '\\Pich': '\\Pi_{\\chi}',
  '\\Qch': 'Q_{\\chi}',
  '\\Lhalf': '\\Lambda_{1/2}',
  '\\sigmn': '\\sigma^{\\mu\\nu}',
  '\\epsmn': '\\epsilon^{\\mu\\nu}',
  '\\jcur': 'j',
  '\\sgn': '\\operatorname{sgn}',
  // physics package (without optional arguments)
  '\\dd': '\\mathrm{d}',
  '\\dv': '\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}',
  '\\pdv': '\\frac{\\partial #1}{\\partial #2}',
  '\\fdv': '\\frac{\\delta #1}{\\delta #2}',
  '\\tr': '\\operatorname{tr}',
  '\\Tr': '\\operatorname{Tr}',
  '\\abs': '\\left\\lvert #1\\right\\rvert',
  '\\norm': '\\left\\lVert #1\\right\\rVert',
  '\\qty': '\\left(#1\\right)',
  '\\order': '\\mathcal{O}\\left(#1\\right)',
  '\\ket': '\\left\\lvert #1\\right\\rangle',
  '\\bra': '\\left\\langle #1\\right\\rvert',
  '\\braket': '\\left\\langle #1\\middle\\vert #2\\right\\rangle',
  '\\expval': '\\left\\langle #1\\right\\rangle',
  '\\comm': '\\left[#1,#2\\right]',
  '\\acomm': '\\left\\{#1,#2\\right\\}',
  '\\Res': '\\operatorname*{Res}',
};

let katex = null;
let loading = null;

function load() {
  if (!loading) {
    if (!document.querySelector('link[data-katex]')) {
      document.head.append(h('link', { rel: 'stylesheet', href: new URL('../../vendor/katex/katex.min.css', import.meta.url).href, 'data-katex': '' }));
    }
    loading = import('../../vendor/katex/katex.js').then((m) => { katex = m.default; return katex; });
    loading.catch((e) => { console.warn('KaTeX did not load', e); loading = null; });
  }
  return loading;
}

export const onlyChoiceSpots = (c) => c.command === '\\htmlClass' && /^choice-spot( open)?$/.test(String(c.class));

// Your own macros (0.17.0, Settings › Writing): { "\\name": "expansion with #1" }; they come after the ones above and
// may replace one of them. Only names of letters and expansions as text: KaTeX reads them like any formula.
export function ownMacros() {
  const own = loadPref('editor.macros', {}) || {};
  const out = {};
  for (const [k, v] of Object.entries(own)) if (/^\\[a-zA-Z]{1,40}$/.test(k) && typeof v === 'string' && v.length <= 500) out[k] = v;
  return out;
}
export const allMacros = () => ({ ...MACROS, ...ownMacros() });

// 0.33.8: formulas from papers and websites carry what only works in a LaTeX environment (\tag{1}, \label{…},
// \nonumber) or commands of their own (\1 for the unit, \bf …); KaTeX showed such a formula in red as source.
// It first tries the formula as it is, then without those parts, and only then shows the source, calmly.
const tidyTex = (tex) => String(tex)
  .replace(/\\(tag|label)\*?\{[^{}]*\}/g, '').replace(/\\(?:eq|[cC])?ref\{([^{}]*)\}/g, '\\text{$1}').replace(/\\(nonumber|notag)\b/g, '')
  .replace(/\\1(?![0-9])/g, '\\mathbb{1}').replace(/\\bf\b/g, '\\boldsymbol').trim();
// Commutative diagrams (30.12.): KaTeX hangs the labels of vertical arrows beside the arrow without giving them room, so
// a label wider than its column was cut off at the edge of the diagram: at the right the formula scrolled in a box that
// was too narrow, at the left the label could not be reached at all. The diagram gets the missing room at its edges.
// Measured on a copy out of sight, because the formula itself may not be on the page yet; in em, so it fits any size.
async function roomForLabels(el) {
  const tables = () => [...new Set([...el.querySelectorAll('.cd-vert-arrow')].map((x) => x.closest('.mtable')))];
  const real = tables();
  if (!real.length) return;
  const copies = real.map((x) => x.cloneNode(true));
  const off = h('div', { class: 'cd-measure', 'aria-hidden': 'true' }, copies.map((x) => h('div', {}, h('span', { class: 'katex' }, x))));
  document.body.append(off);
  off.getBoundingClientRect();   // the layout asks for the fonts
  try {
    await document.fonts?.ready;
    copies.forEach((x, i) => {
      const box = x.getBoundingClientRect();
      const em = parseFloat(getComputedStyle(x).fontSize) || 16;
      const over = [...x.querySelectorAll('.cd-label-left, .cd-label-right')].filter((y) => y.textContent).map((y) => y.getBoundingClientRect());
      const left = Math.max(0, ...over.map((r) => box.left - r.left));
      const right = Math.max(0, ...over.map((r) => r.right - box.right));
      if (left > 0.5) real[i].style.paddingLeft = `${(left / em + 0.1).toFixed(2)}em`;
      if (right > 0.5) real[i].style.paddingRight = `${(right / em + 0.1).toFixed(2)}em`;
    });
  } finally { off.remove(); }
}
function draw(el, tex, display) {
  const opts = { displayMode: display, throwOnError: true, trust: onlyChoiceSpots, strict: 'ignore', maxExpand: 1000, macros: allMacros(), output: 'htmlAndMathml' };
  for (const src of [tex, tidyTex(tex)]) {
    try { katex.render(src, el, opts); roomForLabels(el).catch((e) => console.warn('diagram', e)); el.classList.add('typeset'); el.classList.remove('tex-error'); return; } catch { /* next try */ }
  }
  el.textContent = tex;
  el.classList.add('tex-error');
}

// Sets tex into el, which keeps the LaTeX to copy in data-tex (a tap copies it, tex-copy.js). Until KaTeX is there (first formula, a fraction of a second) the LaTeX shows as text.
// copy (0.56.0): the LaTeX to copy when it differs from what is set (numbers in place of \label).
export function typeset(el, tex, display = false, copy = tex) {
  el.dataset.tex = unmarkTex(copy);
  if (katex) draw(el, tex, display);
  else {
    el.textContent = tex;
    load()?.then(() => draw(el, tex, display)).catch(() => {});
  }
  return el;
}

export const mathReady = () => (katex ? Promise.resolve(katex) : load());

// Why KaTeX cannot set a formula, or '' (the editor underlines it, 0.17.0). Needs KaTeX loaded (mathReady).
export function texError(tex, display = false) {
  if (!katex) return '';
  try {
    katex.renderToString(String(tex).replace(/[\uE000-\uE002]/g, '').replace(/\\label\{[^{}\n]*\}/g, '').replace(/\\(?:eq|[cC])?ref\{[^{}\n]*\}/g, '\\text{1}'), { displayMode: display, throwOnError: true, trust: onlyChoiceSpots, strict: 'ignore', maxExpand: 1000, macros: allMacros() });
    return '';
  } catch (e) {
    return String(e?.message || e).replace(/^KaTeX parse error:\s*/, '');
  }
}
