// The archive "Rechnungen" read like a section of a book (0.48, the appendix of etappen-0712.md): every proof,
// derivation, solution and calculation one after the other, grouped by kind, with a contents list at the top.
// Formulas are set with KaTeX and each one copies as LaTeX (markdown.js); a [[name]] in a step jumps to its card;
// below each Rechnung the cards it uses and the statement it proves. "PDF" lays the same text out on A4 pages with
// the engine of 0.45 (pdf-pages.js).
//
// For Python readers: renderCalcBook draws into `main`, like a view function; calcText() builds one Markdown text of
// all Rechnungen, which both the PDF and the tests use.
import { h } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { getNode, localize } from '../services/nodes.js';
import { nodeBySlug } from '../services/search.js';
import { loadPref, savePref } from '../services/prefs.js';
import { myStyle, cleanStyle, citeOf } from '../services/pdf-style.js';
import { entriesOf, sectionsOf, nameOf } from '../services/archive.js';
import { renderMarkdown } from './markdown.js';
import { nodeHref, nodeTitle, copyWithToast } from './node-view.js';
import { mdBlocks, openPdfStudio } from './pdf-pages.js';
import { citing, citedIn } from '../services/cite-text.js';
import { hasRefs, localRefs } from '../services/refs.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const anchor = (d) => `calc-${d.slug}`;
// headings inside a Rechnung go two levels down, so they sit below its title in the book
const lower = (md) => md.replace(/^(#{1,4})(\s)/gm, (_m, hs, sp) => `${'#'.repeat(Math.min(6, hs.length + 2))}${sp}`);

// The sections (kinds) with their Rechnungen and their texts, in reading order.
async function load(arc, col, lang) {
  const items = entriesOf(col).sort((a, b) => nodeTitle(a, lang).localeCompare(nodeTitle(b, lang)));
  const secs = sectionsOf(arc, col, items);
  for (const s of secs) {
    s.calcs = [];
    for (const d of s.items) {
      const n = await getNode(d.path).catch(() => null);
      s.calcs.push({ d, body: n ? localize(n.body, lang).trim() : '' });
    }
  }
  return secs;
}

// One Markdown text: "## Beweise", "### <title>", the text (its headings lowered), then what it proves and uses.
export function calcText(secs, lang = getLang()) {
  const out = [];
  for (const s of secs) {
    out.push(`## ${t(`archive.sec.${s.key || 'calc'}`)}`, '');
    for (const { d, body } of s.calcs) {
      out.push(`### ${nodeTitle(d, lang)}`, '');
      if (body) out.push(lower(body), '');
      const proves = (d.proves || []).map((x) => `[[${x}]]`);
      const uses = (d.uses || []).map((x) => `[[${x}]]`);
      if (proves.length) out.push(`*${t('calc.proves')}* ${proves.join(', ')}`, '');
      if (uses.length) out.push(`*${t('archive.book.uses')}* ${uses.join(', ')}`, '');
    }
  }
  return out.join('\n');
}

const link = (lang) => (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: nodeTitle(d, lang) } : null; };

export async function renderCalcBook(main, arc, col, { go }) {
  const lang = getLang();
  main.dataset.view = 'archive';
  const back = h('a', { href: `#/m/archive/${encodeURIComponent(col.id)}`, text: nameOf(col, lang) });
  const pdfBtn = h('button', { type: 'button', class: 'btn small primary cb-pdf' }, iconEl('download'), h('span', { text: t('doc.pdf') }));
  main.append(h('p', { class: 'lb-crumb small ar-crumb' }, h('a', { href: '#/m/archive', text: t('module.archive.name') }), h('span', { class: 'muted', text: ' › ' }), back));
  const head = h('header', { class: 'cb-head' }, h('h1', { class: 'view-title', text: nameOf(col, lang) }), pdfBtn);
  const toc = h('nav', { class: 'cb-toc', 'aria-label': t('archive.book.contents') });
  const book = h('article', { class: 'cb-book' });
  main.append(head, toc, book);
  const secs = await load(arc, col, lang);
  if (!main.isConnected) return;
  const onNodeLink = link(lang);
  // one count of formulas through the whole book, as in its PDF
  const whole = calcText(secs, lang);
  const named = { refs: hasRefs(whole) ? localRefs(whole, { lang }) : null, named: new Set() };
  toc.append(h('h2', { class: 'cb-toc-h', text: t('archive.book.contents') }), h('ol', {}, ...secs.map((s) => h('li', {},
    h('strong', { text: t(`archive.sec.${s.key || 'calc'}`) }),
    h('ol', {}, ...s.calcs.map(({ d }) => h('li', {}, h('a', { href: `#${anchor(d)}`, onclick: (e) => { e.preventDefault(); main.querySelector(`#${CSS.escape(anchor(d))}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, text: nodeTitle(d, lang) }))))))));
  for (const s of secs) {
    book.append(h('h2', { class: 'cb-kind', text: t(`archive.sec.${s.key || 'calc'}`) }));
    for (const { d, body } of s.calcs) {
      const sec = h('section', { class: 'cb-calc', id: anchor(d), dataset: { slug: d.slug } },
        h('h3', { class: 'cb-title' }, h('a', { href: nodeHref(d.path), title: t('archive.book.open'), text: nodeTitle(d, lang) })));
      sec.append(renderMarkdown(lower(body), { onCopy: (text) => copyWithToast(text), onNodeLink, ...named }));
      const chips = (key, slugs) => {
        const ds = slugs.map((x) => nodeBySlug(x)).filter(Boolean);
        return ds.length ? h('p', { class: 'cb-links small' }, h('span', { class: 'muted', text: `${t(key)} ` }), ...ds.map((x) => h('a', { class: 'chip small', href: nodeHref(x.path), text: nodeTitle(x, lang) }))) : null;
      };
      const p = chips('calc.proves', d.proves || []);
      const u = chips('archive.book.uses', d.uses || []);
      if (p) sec.append(p);
      if (u) sec.append(u);
      book.append(sec);
    }
  }
  pdfBtn.addEventListener('click', () => openPdfStudio({
    title: nameOf(col, lang),
    style: cleanStyle(loadPref('calcs.pdfStyle', null), myStyle()),
    onStyle: (st) => savePref('calcs.pdfStyle', st),
    build: async (style) => {
      const fresh = await load(arc, col, lang);
      const text = calcText(fresh, lang);
      const cite = await citing(citedIn(text), citeOf(style), lang);
      const cites = new Map();
      const root = renderMarkdown(text, { cites, onNodeLink, onCite: onNodeLink, ...cite.options });
      return { blocks: mdBlocks(root, { top: 2 }), refs: await cite.refs(cites), cover: { title: nameOf(col, lang) } };
    },
  }));
}
