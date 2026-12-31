// A note as PDF (0.46, ENTE: "Notes mit pdf Funktion wären noch super, wie bei den anderen halt"): the same view and
// style as the book and the document (pdf-pages.js). Lists, numbers and task boxes come as they stand in the note.
// A note starts without cover and contents (it is short); the style you set for notes is kept (pref note.pdfStyle).
import { getLang } from '../i18n/i18n.js';
import { loadPref, savePref } from '../services/prefs.js';
import { cleanStyle, myStyle, citeOf } from '../services/pdf-style.js';
import { loadNote } from '../services/notes.js';
import { nodeBySlug } from '../services/search.js';
import { assetUrl } from '../services/assets.js';
import { renderMarkdown } from './markdown.js';
import { nodeHref } from './node-view.js';
import { mdBlocks, openPdfStudio } from './pdf-pages.js';
import { citing, citedIn } from '../services/cite-text.js';

export const noteStyle = () => cleanStyle(loadPref('note.pdfStyle', null), { ...myStyle(), cover: false, toc: false });

// The blocks of a note: headings # / ## → h1, ### → h2, #### → h3. With a cover the first line (the title) goes there.
export async function noteBlocks(text, { title = '', cover = false, lang = getLang(), style = null } = {}) {
  const cite = await citing(citedIn(text), citeOf(style), lang);
  const cites = new Map();
  const link = (slug) => { const d = nodeBySlug(slug); return d ? { href: nodeHref(d.path), label: lang === 'de' && d.title_de ? d.title_de : d.title } : null; };
  const root = renderMarkdown(text, { cites, onCite: link, onNodeLink: link, onAsset: assetUrl, ...cite.options });
  const head = title.replace(/…$/, '').trim();
  // only a block that is the title and nothing more (a paragraph can hold the lines below the title too)
  const isTitle = (el) => { const x = el.textContent.replace(/\s+/g, ' ').trim(); return !!head && (x === head || (/^H\d$/.test(el.tagName) && title.endsWith('…') && x.startsWith(head))); };
  const blocks = mdBlocks(root, { top: 2, skip: (el, k) => cover && k === 0 && isTitle(el) });
  return { blocks, refs: await cite.refs(cites) };
}

export async function openNotePdf(path) {
  const first = await loadNote(path);
  return openPdfStudio({
    title: first.title,
    style: noteStyle(),
    onStyle: (s) => savePref('note.pdfStyle', s),
    build: async () => {
      const n = await loadNote(path).catch(() => first);
      const s = noteStyle();
      const { blocks, refs } = await noteBlocks(n.text, { title: n.title, cover: s.cover, style: s });
      return { blocks, refs, cover: { title: n.title } };
    },
  });
}
