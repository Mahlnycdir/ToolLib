// A whole book as PDF (0.45): every chapter and section of a library on A4 pages, with cover, contents, running
// numbers (chapter 1, section 1.1, subsection 1.1.1 from the headings inside a section), the sources cited with
// [@…] numbered through the whole book and listed at the end. The style is the shared one (pdf-pages.js); a book
// keeps its own style as `pdf:` in its library file (only what differs from the default), new books start from yours.
// For Python readers: openBookPdf(path) opens the PDF view; bookBlocks(lib) turns the library into blocks.
import { h, debounce, toast } from '../services/ui.js';
import { t, getLang } from '../i18n/i18n.js';
import { loadLibrary } from '../services/library-store.js';
import { editNode, getNode, setField } from '../services/nodes.js';
import { nodeBySlug, refreshNode } from '../services/search.js';
import { noteChange } from '../services/sync.js';
import { announce } from '../services/channel.js';
import { citing, citedIn } from '../services/cite-text.js';
import { bookSource, bookRefs, repeatsTitle } from '../services/refs.js';
import { bookStyle, styleDiff, myStyle, citeOf } from '../services/pdf-style.js';
import { renderMarkdown } from './markdown.js';
import { assetUrl } from '../services/assets.js';
import { nodeHref } from './node-view.js';
import { openPdfStudio } from './pdf-pages.js';

const label = (num, text) => (num ? `${num} ${text}` : text);

export async function bookBlocks(lib, { lang = getLang(), style = null } = {}) {
  const blocks = [];
  const cites = new Map();
  const extra = [];   // sources of the sections that are not cited in the text
  const onCite = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: lang === 'de' && d.title_de ? d.title_de : d.title } : null; };
  const onNodeLink = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: lang === 'de' && d.title_de ? d.title_de : d.title } : null; };
  // 0.56.0: the texts once, first for the numbers of what they name (\\label) and the names of the sources
  const source = await bookSource(lib);
  const refsAll = bookRefs(source, { lang });
  const words = source.lang || lang;
  const cite = await citing([...new Set(source.chapters.flatMap((c) => c.pages.flatMap((p) => citedIn(p.body))))], citeOf(style), words);
  for (const c of source.chapters) {
    blocks.push({ el: h('div', {}, h('h2', { text: label(c.num, c.text) })), kind: 'h1', num: c.num, text: c.text });
    for (const [k, { slug, page }] of c.pages.entries()) {
      if (!page) continue;
      const sn = c.num ? `${c.num}.${k + 1}` : '';
      blocks.push({ el: h('div', {}, h('h3', { text: label(sn, page.title) })), kind: 'h2', num: sn, text: page.title });
      const md = renderMarkdown(page.body, { cites, onCite, onNodeLink, onAsset: assetUrl, refs: { ...refsAll, slug }, ...cite.options });
      let sub = 0;
      for (const el of [...md.children]) {
        const hd = /^H[1-6]$/.test(el.tagName) ? el : null;
        if (hd) {
          // a first heading that only repeats the title of the section is left out
          if (!sub && repeatsTitle(hd.dataset.head ?? hd.textContent, page.title)) {
            // … but not the name it carries: that is the section's
            const names = [...hd.querySelectorAll('.md-anchor')];
            if (names.length) blocks.push({ el: h('div', { class: 'md-label-only' }, ...names), kind: 'body' });
            continue;
          }
          sub += 1;
          const num = sn ? `${sn}.${sub}` : '';
          const text = hd.textContent.trim();
          blocks.push({ el: h('div', {}, h('h4', { text: label(num, text) })), kind: 'h3', num, text });
          continue;
        }
        const wrap = h('div', { class: 'md' });
        wrap.append(el);
        blocks.push({ el: wrap, kind: 'body' });
      }
      for (const s of page.sources) if (s.title) extra.push([s.title, s.url].filter(Boolean).join(', '));
    }
  }
  // the sources: what [@…] cites, in the order it is first cited, then the other sources of the sections
  const refs = await cite.refs(cites);
  for (const x of [...new Set(extra)]) if (!refs.some((r) => r.text.includes(x))) refs.push({ n: refs.length + 1, mark: cite.options.citeLabel ? '' : `[${refs.length + 1}]`, text: x });
  return { blocks, refs };
}

// Keeps the style of a book in its library file: what differs from the default or from your own template, so a book
// can also say no to something the template has.
export async function saveBookStyle(path, s) {
  const { changed } = await editNode(path, (text) => setField(text, 'pdf', JSON.stringify({ ...styleDiff(s), ...styleDiff(s, myStyle()) })));
  if (!changed) return;
  await refreshNode(path); await noteChange(path, 'edited'); announce([path]);
}

// The PDF view of a book. path: the library file.
export async function openBookPdf(path) {
  let lib = await loadLibrary(path);
  const node = await getNode(path);
  const start = bookStyle(node?.meta);
  const keep = debounce((s) => saveBookStyle(path, s).catch((e) => toast(String(e.message || e), 'error', 5000)), 900);
  return openPdfStudio({
    title: lib.title,
    style: start,
    onStyle: keep,
    build: async (style) => {
      lib = await loadLibrary(path);
      const { blocks, refs } = await bookBlocks(lib, { style });
      return { blocks, refs, cover: { title: lib.title, subtitle: lib.description.split('\n')[0] || '' } };
    },
  });
}
