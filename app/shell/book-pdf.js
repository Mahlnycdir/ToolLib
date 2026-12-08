// A whole book as PDF (0.45): every chapter and section of a library on A4 pages, with cover, contents, running
// numbers (chapter 1, section 1.1, subsection 1.1.1 from the headings inside a section), the sources cited with
// [@…] numbered through the whole book and listed at the end. The style is the shared one (pdf-pages.js); a book
// keeps its own style as `pdf:` in its library file (only what differs from the default), new books start from yours.
// For Python readers: openBookPdf(path) opens the PDF view; bookBlocks(lib) turns the library into blocks.
import { h, debounce, toast } from '../services/ui.js';
import { t, getLang } from '../i18n/i18n.js';
import { loadLibrary, loadPage, ownNumbers } from '../services/library-store.js';
import { getNode, readNodeText, writeNode, setField } from '../services/nodes.js';
import { nodeBySlug, refreshNode } from '../services/search.js';
import { noteChange } from '../services/sync.js';
import { announce } from '../services/channel.js';
import { workOf, formatRef } from '../services/cite.js';
import { cleanStyle, styleDiff, myStyle } from '../services/pdf-style.js';
import { loadPref } from '../services/prefs.js';
import { renderMarkdown } from './markdown.js';
import { assetUrl } from '../services/assets.js';
import { nodeHref } from './node-view.js';
import { openPdfStudio } from './pdf-pages.js';

// "1. The model" → { num: '1', text: 'The model' }. In a book whose chapters carry their own numbers, a chapter without
// one ("Conventions", "Appendix") stays without a number, and so do its sections; otherwise the counter numbers all.
const ownNum = (title, n, own) => {
  const m = String(title || '').match(/^\s*(\d+(?:\.\d+)*)\.?\s+(.*)$/);
  return m ? { num: m[1], text: m[2].trim() } : { num: own ? '' : String(n), text: String(title || '').trim() };
};
const label = (num, text) => (num ? `${num} ${text}` : text);

export async function bookBlocks(lib, { lang = getLang() } = {}) {
  const blocks = [];
  const cites = new Map();
  const extra = [];   // sources of the sections that are not cited in the text
  const onCite = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: lang === 'de' && d.title_de ? d.title_de : d.title } : null; };
  const onNodeLink = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: lang === 'de' && d.title_de ? d.title_de : d.title } : null; };
  const chapters = lib.chapters.length ? lib.chapters : [{ title: lib.title, pages: lib.loose }];
  const own = ownNumbers(lib);
  for (const [ci, ch] of chapters.entries()) {
    const c = ownNum(ch.title, ci + 1, own);
    blocks.push({ el: h('div', {}, h('h2', { text: label(c.num, c.text) })), kind: 'h1', num: c.num, text: c.text });
    let si = 0;
    for (const slug of ch.pages) {
      const d = nodeBySlug(slug);
      if (!d || d.type !== 'page') continue;
      si += 1;
      let page;
      try { page = await loadPage(d.path); } catch { continue; }
      const sn = c.num ? `${c.num}.${si}` : '';
      blocks.push({ el: h('div', {}, h('h3', { text: label(sn, page.title) })), kind: 'h2', num: sn, text: page.title });
      const md = renderMarkdown(page.body, { cites, onCite, onNodeLink, onAsset: assetUrl });
      let sub = 0;
      for (const el of [...md.children]) {
        const hd = /^H[1-6]$/.test(el.tagName) ? el : null;
        if (hd) {
          // a first heading that only repeats the title of the section is left out
          if (!sub && hd.textContent.trim() === page.title.trim()) continue;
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
  const refs = await refsOf(cites);
  for (const x of [...new Set(extra)]) if (!refs.some((r) => r.text.includes(x))) refs.push({ n: refs.length + 1, text: x });
  return { blocks, refs };
}

// What [@…] cited (renderMarkdown's cites map: slug → { n }) as the list of sources at the end: [{ n, text }].
export async function refsOf(cites) {
  const style = loadPref('library.src.style', 'physics');
  const refs = [];
  for (const [slug, c] of cites) {
    const d = nodeBySlug(slug);
    let text = slug;
    if (d) { const n = await getNode(d.path).catch(() => null); text = formatRef(workOf(n?.meta || d, slug), style); }
    refs.push({ n: c.n, text });
  }
  return refs;
}

// The PDF view of a book. path: the library file.
export async function openBookPdf(path) {
  let lib = await loadLibrary(path);
  const node = await getNode(path);
  const saved = node?.meta?.pdf;
  const start = saved && typeof saved === 'object' ? cleanStyle(saved, myStyle()) : myStyle();
  const keep = debounce(async (s) => {
    try {
      const text = await readNodeText(path);
      const next = setField(text, 'pdf', JSON.stringify(styleDiff(s)));
      if (next === text) return;
      await writeNode(path, next); await refreshNode(path); await noteChange(path, 'edited'); announce([path]);
    } catch (e) { toast(String(e.message || e), 'error', 5000); }
  }, 900);
  return openPdfStudio({
    title: lib.title,
    style: start,
    onStyle: keep,
    build: async () => {
      lib = await loadLibrary(path);
      const { blocks, refs } = await bookBlocks(lib);
      return { blocks, refs, cover: { title: lib.title, subtitle: lib.description.split('\n')[0] || '' } };
    },
  });
}
