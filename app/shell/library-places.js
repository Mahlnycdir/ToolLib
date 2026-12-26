// The library in the new look (0.36.0, "Bibliothek und Masterarbeit"): besides the page you write, the middle of the
// library shows three places, chosen at the top of the contents:
//   Overview  – the book at a glance: chapters as cards with their pages and how long they are, where you go on.
//   Sources   – the "Quellen-Regal" (P11, P23): every work your pages cite and the ones the project keeps, numbered in
//               the order you cite them first, sortable, as formatted references (physics or APA) and BibTeX to copy,
//               each with the pages that cite it; Cite puts [@…] into the page you wrote in last.
//   Concept   – the concept document (P10, P11): the project's board as one document, sources numbered per section,
//               to read here, print as PDF, copy as Markdown or keep as a page of the library.
import { h, toast, copyText, loadPref, savePref, debounce } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { nodeBySlug, nodeByPath, allNodes } from '../services/search.js';
import { getNode } from '../services/nodes.js';
import { loadPage, createPage, savePage, loadLibrary } from '../services/library-store.js';
import { ownNumbers } from '../services/library-store.js';
import { projectWorks } from '../services/projects.js';
import { workOf, toBibtex, bibKeys, formatRef, sourceShelf, linkOf, STYLES } from '../services/cite.js';
import { citeNames, namesSources, cleanCite } from '../services/cite.js';
import { bookStyle, citeOf } from '../services/pdf-style.js';
import { buildConcept } from '../services/concept.js';
import { renderMarkdown } from './markdown.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const words = (s) => (String(s).replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' x ').match(/[\p{L}\p{N}]+/gu) || []).length;
const pageOrder = (lib) => [...lib.chapters.flatMap((c, ci) => c.pages.map((slug) => ({ slug, ci }))), ...lib.loose.map((slug) => ({ slug, ci: -1 }))];

// ---------------------------------------------------------------- overview
// ctx: { lib, lang, openPage(path), newPage(chapter), newChapter(), project }
export function overviewView(ctx) {
  const { lib, lang } = ctx;
  const root = h('div', { class: 'lb-place lb-overview' });
  const order = pageOrder(lib);
  const pages = order.map((x) => ({ ...x, d: nodeBySlug(x.slug) })).filter((x) => x.d);
  const cited = new Set(pages.flatMap((x) => x.d.cites || []));
  const target = loadPref('library.target', null);
  const last = target?.path && nodeByPath(target.path) && pages.some((x) => x.d.path === target.path) ? nodeByPath(target.path) : null;
  const stat = (n, key) => h('div', { class: 'lb-stat' }, h('b', { class: 'lb-stat-n', text: String(n) }), h('span', { class: 'muted small', text: t(key) }));
  const wordStat = h('b', { class: 'lb-stat-n', text: '…' });
  const goOn = last ? h('button', { type: 'button', class: 'btn primary lb-goon', onclick: () => ctx.openPage(last.path) }, iconEl('edit'), h('span', { text: t('library.over.goOn', { page: lang === 'de' && last.title_de ? last.title_de : last.title }) }))
    : pages.length ? null : h('button', { type: 'button', class: 'btn primary lb-goon', onclick: () => ctx.newPage(0) }, iconEl('plus'), h('span', { text: t('library.page.first') }));
  root.append(h('header', { class: 'lb-over-head' },
    h('div', { class: 'lb-over-title' },
      h('span', { class: 'muted small lb-kicker', text: ctx.project ? t('library.over.kicker', { project: ctx.project.title }) : t('library.over.kickerLib') }),
      h('h2', { text: ctx.project?.title || lib.title }),
      ctx.project?.goal ? h('p', { class: 'muted', text: ctx.project.goal }) : null),
    h('div', { class: 'lb-stats' }, stat(lib.chapters.length, 'library.over.chapters'), stat(pages.length, 'library.over.pages'),
      h('div', { class: 'lb-stat' }, wordStat, h('span', { class: 'muted small', text: t('library.over.words') })), stat(cited.size, cited.size === 1 ? 'library.over.cited1' : 'library.over.cited')),
    goOn));
  // chapters as cards, each page with its length as a bar (longest page = full)
  const grid = h('div', { class: 'lb-ch-grid' });
  const bars = new Map();
  lib.chapters.forEach((c, i) => {
    const list = h('ol', { class: 'lb-ch-card-pages' }, ...c.pages.map((slug) => {
      const d = nodeBySlug(slug);
      if (!d) return h('li', { class: 'muted small', text: slug });
      const bar = h('span', { class: 'lb-len-fill' });
      const n = h('span', { class: 'muted small lb-pg-words', text: '' });
      bars.set(d.path, { bar, n });
      return h('li', {}, h('button', { type: 'button', class: 'lb-ch-card-pg', onclick: () => ctx.openPage(d.path) },
        h('span', { class: 'lb-ch-card-pg-t', text: lang === 'de' && d.title_de ? d.title_de : d.title }), n),
      h('span', { class: 'lb-len' }, bar));
    }));
    grid.append(h('article', { class: 'lb-ch-card' },
      h('div', { class: 'lb-ch-card-head' }, ownNumbers(lib) ? null : h('span', { class: 'lb-ch-num', text: String(i + 1) }), h('h3', { text: c.title || t('library.chapter.untitled') }),
        h('button', { type: 'button', class: 'icon-btn', title: t('library.page.new'), 'aria-label': t('library.page.new'), html: icon('plus'), onclick: () => ctx.newPage(i) })),
      c.pages.length ? list : h('p', { class: 'muted small', text: t('library.chapter.empty') })));
  });
  grid.append(h('button', { type: 'button', class: 'lb-ch-card lb-ch-add', onclick: () => ctx.newChapter() }, iconEl('plus'), h('span', { text: t('library.chapter.new') })));
  root.append(grid);
  // lengths after the pages are read (the summary has no length); a page you cannot read counts 0
  (async () => {
    let total = 0; let max = 1;
    const counts = [];
    for (const x of pages) {
      const p = await loadPage(x.d.path).catch(() => null);
      const n = p ? words(p.body) : 0;
      counts.push([x.d.path, n]); total += n; max = Math.max(max, n);
    }
    if (!root.isConnected) return;
    wordStat.textContent = total.toLocaleString(lang);
    for (const [path, n] of counts) {
      const b = bars.get(path);
      if (!b) continue;
      b.bar.style.width = `${Math.round((n / max) * 100)}%`;
      b.n.textContent = t('library.over.wordsN', { n: n.toLocaleString(lang) });
    }
  })();
  return root;
}

// ---------------------------------------------------------------- the sources
// ctx: { lib, lang, project, cite(slug), onRead(path), openPage(path) }
export function sourcesView(ctx) {
  const { lib, lang } = ctx;
  const st = { filter: loadPref('library.src.filter', 'all'), sort: loadPref('library.src.sort', 'text'), style: loadPref('library.src.style', 'physics'), q: '' };
  // 0.56.0: a book that has a style of its own keeps it; choosing one here changes it there too
  let own = false;
  const useStyle = async () => {
    const meta = (await getNode(lib.path).catch(() => null))?.meta;
    own = !!bookStyle(meta).cite;
    st.style = cleanCite(citeOf(bookStyle(meta)));
  };
  st.style = cleanCite(st.style);
  const words = lib.lang === 'en' || lib.lang === 'de' ? lib.lang : lang;
  const root = h('div', { class: 'lb-place lb-sources-shelf' });
  const list = h('div', { class: 'src-list' }, h('p', { class: 'muted small', text: t('library.loading') }));
  const counts = h('p', { class: 'muted small src-counts' });
  const seg = (key, options, onPick) => h('div', { class: 'segmented small src-seg', role: 'group', 'aria-label': t(`library.src.${key}`) },
    ...options.map(([v, label]) => h('button', { type: 'button', class: st[key] === v ? 'on' : '', 'aria-pressed': String(st[key] === v), dataset: { v }, text: t(label), onclick: () => { st[key] = v; savePref(`library.src.${key}`, v); onPick(); if (key === 'style' && own) keepStyle(v); } })));
  const keepStyle = async (v) => {
    try { const { saveBookStyle } = await import('./book-pdf.js'); await saveBookStyle(lib.path, { ...bookStyle((await getNode(lib.path))?.meta), cite: v }); } catch (e) { toast(String(e.message || e), 'error', 5000); }
  };
  const search = h('input', { class: 'field src-q', type: 'search', placeholder: t('library.src.search'), 'aria-label': t('library.src.search') });
  search.addEventListener('input', debounce(() => { st.q = search.value.trim().toLowerCase(); draw(); }, 150));
  let entries = [];
  let keys = new Map();
  const tools = h('div', { class: 'src-tools' });
  const drawTools = () => tools.replaceChildren(
    seg('filter', [['all', 'library.src.all'], ['cited', 'library.src.cited'], ['open', 'library.src.uncited']], () => { drawTools(); draw(); }),
    seg('sort', [['text', 'library.src.byText'], ['author', 'library.src.byAuthor'], ['year', 'library.src.byYear']], () => { drawTools(); draw(); }),
    seg('style', STYLES.map((v) => [v, `library.src.${v}`]), () => { drawTools(); draw(); }),
    search);
  drawTools();
  const shown = () => {
    let xs = entries.filter((e) => (st.filter === 'cited' ? e.n > 0 : st.filter === 'open' ? e.n === 0 : true));
    if (st.q) xs = xs.filter((e) => `${e.work?.title || e.slug} ${(e.work?.authors || []).join(' ')} ${e.work?.year || ''}`.toLowerCase().includes(st.q));
    const last = (e) => String((e.work?.authors || [])[0] || '').split(/\s+/).pop().toLowerCase();
    if (st.sort === 'author') xs = [...xs].sort((a, b) => last(a).localeCompare(last(b)) || (a.work?.year || '').localeCompare(b.work?.year || ''));
    else if (st.sort === 'year') xs = [...xs].sort((a, b) => (b.work?.year || '').localeCompare(a.work?.year || '') || last(a).localeCompare(last(b)));
    else xs = [...xs].sort((a, b) => (a.n || 1e9) - (b.n || 1e9));
    return xs;
  };
  // what stands in the text for a source, and its line in the list
  let names = null;
  const nameAll = () => { names = namesSources(st.style) ? citeNames(entries.filter((e) => e.n && e.work).map((e) => e.work), st.style, words) : null; };
  const markOf = (e) => (!e.n ? '–' : !names ? `[${e.n}]` : st.style === 'alpha' ? `[${names.names.get(e.slug) || e.slug}]` : `(${names.names.get(e.slug) || e.slug})`);
  const refOf = (e) => formatRef(e.work, st.style, { year: names?.years.get(e.slug) || e.work.year, lang: words });
  const listLine = (e, i) => (!names ? `[${e.n || i + 1}] ${refOf(e)}` : st.style === 'alpha' && e.n ? `${markOf(e)} ${refOf(e)}` : refOf(e));
  const copyAll = async (kind) => {
    let xs = shown().filter((e) => e.work);
    if (!xs.length) { toast(t('library.src.nothing'), 'info'); return; }
    // a list with names stands in the order of the names, unless you chose another one
    if (names && kind !== 'bib' && st.sort === 'text') xs = [...xs].sort((a, b) => (names.order.indexOf(a.slug) + 1 || 1e9) - (names.order.indexOf(b.slug) + 1 || 1e9));
    const text = kind === 'bib' ? xs.map((e) => toBibtex(e.work, keys.get(e.slug))).join('\n\n') : xs.map(listLine).join('\n');
    const ok = await copyText(text);
    toast(ok ? t(kind === 'bib' ? 'library.src.bibCopied' : 'library.src.listCopied', { n: xs.length }) : t('node.copyFailed'), ok ? 'ok' : 'error');
  };
  const download = () => {
    const xs = shown().filter((e) => e.work);
    if (!xs.length) { toast(t('library.src.nothing'), 'info'); return; }
    const blob = new Blob([`${xs.map((e) => toBibtex(e.work, keys.get(e.slug))).join('\n\n')}\n`], { type: 'application/x-bibtex' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${lib.slug || 'sources'}.bib` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  root.append(h('header', { class: 'src-head' },
    h('div', {}, h('h2', { text: t('library.src.title') }), counts),
    h('div', { class: 'btn-row src-actions' },
      h('button', { type: 'button', class: 'btn small primary src-import', onclick: () => readIn() }, iconEl('plus'), h('span', { text: t('srcin.title') })),
      h('button', { type: 'button', class: 'btn small src-copy-list', onclick: () => copyAll('list') }, iconEl('copy'), h('span', { text: t('library.src.copyList') })),
      h('button', { type: 'button', class: 'btn small src-copy-bib', onclick: () => copyAll('bib') }, iconEl('copy'), h('span', { text: t('library.src.copyBib') })),
      h('button', { type: 'button', class: 'btn small src-download', title: t('library.src.download'), 'aria-label': t('library.src.download'), onclick: download }, iconEl('download'), h('span', { class: 'src-dl-label', text: '.bib' })))),
  tools, list);

  // 0.56.0: a .bib file or a list of works in; nothing is made before you confirm
  const readIn = async () => {
    const { openSourceImport, sayKept } = await import('./source-import.js');
    const v = await openSourceImport({ project: ctx.project?.path || '' });
    if (!v?.picks) return;
    const { keepSources } = await import('../services/bib-in.js');
    const r = await keepSources(v.picks, v);
    sayKept(r);
    for (const s of [...r.made, ...r.had]) if (!fresh.includes(s)) fresh.push(s);
    if (root.isConnected) await load();
  };
  const fresh = [];   // read in just now: also without a project they show here until you leave
  function row(e) {
    const w = e.work;
    const pageChips = e.pages.map((slug) => { const d = nodeBySlug(slug); return d ? h('button', { type: 'button', class: 'chip small src-page', onclick: () => ctx.openPage(d.path), text: lang === 'de' && d.title_de ? d.title_de : d.title }) : null; });
    const copyBib = async () => { const ok = await copyText(toBibtex(w, keys.get(e.slug))); toast(ok ? t('library.src.oneBib') : t('node.copyFailed'), ok ? 'ok' : 'error'); };
    const copyRef = async () => { const ok = await copyText(refOf(e)); toast(ok ? t('library.src.oneRef') : t('node.copyFailed'), ok ? 'ok' : 'error'); };
    const link = w ? linkOf(w) : '';
    return h('article', { class: `src-row${e.n ? '' : ' uncited'}${w ? '' : ' missing'}`, dataset: { slug: e.slug } },
      h('span', { class: `src-n${names ? ' named' : ''}`, text: markOf(e), title: e.n ? t(names ? 'library.src.nameHint' : 'library.src.nHint') : t('library.src.notYet') }),
      h('div', { class: 'src-main' },
        h('p', { class: 'src-ref', text: w ? refOf(e) : t('library.src.missing', { slug: e.slug }) }),
        h('div', { class: 'src-meta' },
          e.count ? h('span', { class: 'muted small', text: t('library.src.citedIn', { n: e.count }) }) : h('span', { class: 'muted small', text: t('library.src.notYet') }),
          ...pageChips.filter(Boolean),
          w ? h('code', { class: 'src-key small', text: keys.get(e.slug) }) : null)),
      w ? h('div', { class: 'src-btns' },
        h('button', { type: 'button', class: 'btn small primary src-cite', title: t('library.cite.hint'), onclick: () => ctx.cite(e.slug) }, h('span', { text: t('library.cite') })),
        h('button', { type: 'button', class: 'btn small src-bib', onclick: copyBib }, h('span', { text: 'BibTeX' })),
        h('button', { type: 'button', class: 'icon-btn src-ref-copy', title: t('library.src.copyOne'), 'aria-label': t('library.src.copyOne'), html: icon('copy'), onclick: copyRef }),
        nodeBySlug(e.slug)?.type === 'clip' ? h('button', { type: 'button', class: 'icon-btn src-read', title: t('library.marks.read'), 'aria-label': t('library.marks.read'), html: icon('book'), onclick: () => ctx.onRead(nodeBySlug(e.slug).path) }) : null,
        link ? h('a', { class: 'icon-btn src-link', href: link, target: '_blank', rel: 'noopener noreferrer', title: link, 'aria-label': t('library.src.open'), html: icon('external') }) : null) : null);
  }
  function draw() {
    nameAll();
    root.classList.toggle('named', !!names);
    const xs = shown();
    const cited = entries.filter((e) => e.n > 0).length;
    counts.textContent = t('library.src.counts', { cited, open: entries.length - cited });
    if (!entries.length) { list.replaceChildren(h('div', { class: 'lb-empty-card' }, iconEl('book'), h('p', { text: t('library.src.none') }), h('p', { class: 'muted small', text: t('library.src.noneHint') }), h('button', { type: 'button', class: 'btn small', onclick: () => readIn() }, iconEl('plus'), h('span', { text: t('srcin.title') })))); return; }
    list.replaceChildren(...(xs.length ? xs.map(row) : [h('p', { class: 'muted small', text: t('library.src.noMatch') })]));
  }
  const load = async () => {
    const order = pageOrder(lib).map((x) => nodeBySlug(x.slug)).filter(Boolean);
    const pages = order.map((d) => ({ slug: d.slug, cites: d.cites || [] }));
    const extra = [...new Set([...(ctx.project ? projectWorks(nodeByPath(ctx.project.path) || ctx.project).clips.map((d) => d.slug) : []), ...fresh])];
    const slugs = new Set([...pages.flatMap((p) => p.cites), ...extra]);
    const works = new Map();
    for (const slug of slugs) {
      const d = nodeBySlug(slug);
      if (!d) continue;
      const n = await getNode(d.path).catch(() => null);
      works.set(slug, workOf(n?.meta || d, slug));
    }
    entries = sourceShelf(pages, works, extra);
    const withWork = entries.filter((e) => e.work);
    const ks = bibKeys(withWork.map((e) => e.work));
    keys = new Map(withWork.map((e, i) => [e.slug, ks[i]]));
    draw();
  };
  useStyle().then(() => { drawTools(); return load(); });
  return root;
}

// ---------------------------------------------------------------- the concept document
// ctx: { lib, lang, project, go, openPage(path), onSaved() }
export function conceptView(ctx) {
  const { lang } = ctx;
  const root = h('div', { class: 'lb-place lb-concept' });
  if (!ctx.project) { root.append(h('p', { class: 'muted', text: t('concept.noProject') })); return root; }
  const st = { style: cleanCite(loadPref('library.src.style', 'physics')), notes: loadPref('concept.notes', true) };
  const doc = h('div', { class: 'concept-doc' }, h('p', { class: 'muted small', text: t('library.loading') }));
  const outline = h('nav', { class: 'concept-outline', 'aria-label': t('concept.outline') });
  let built = null;
  const notesBtn = h('button', { type: 'button', class: `btn small concept-notes${st.notes ? ' on' : ''}`, 'aria-pressed': String(st.notes) }, iconEl('edit'), h('span', { text: t('concept.withNotes') }));
  notesBtn.addEventListener('click', () => { st.notes = !st.notes; savePref('concept.notes', st.notes); notesBtn.classList.toggle('on', st.notes); notesBtn.setAttribute('aria-pressed', String(st.notes)); build(); });
  const print = h('button', { type: 'button', class: 'btn small concept-print', onclick: () => printDoc() }, iconEl('download'), h('span', { text: t('concept.pdf') }));
  const copy = h('button', { type: 'button', class: 'btn small concept-copy', onclick: async () => { if (!built) return; const ok = await copyText(built.markdown); toast(ok ? t('concept.copied') : t('node.copyFailed'), ok ? 'ok' : 'error'); } }, iconEl('copy'), h('span', { text: t('concept.copy') }));
  const keep = h('button', { type: 'button', class: 'btn small primary concept-keep', onclick: () => keepAsPage() }, iconEl('book'), h('span', { text: t('concept.keep') }));
  // 0.40.3: your own document: starts with the sections and cards of this concept, then you choose and arrange
  const own = h('button', { type: 'button', class: 'btn small concept-own' }, iconEl('outline'), h('span', { text: t('doc.fromConcept') }));
  own.addEventListener('click', async () => {
    const { conceptOutline } = await import('../services/concept.js');
    const { loadProject } = await import('../services/projects.js');
    const { newDocument } = await import('./doc-view.js');
    const p = await loadProject(ctx.project.path);
    const items = [];
    for (const sec of conceptOutline(p)) {
      const cards = sec.items.filter((d) => d.type !== 'library');
      if (!cards.length) continue;
      items.push({ kind: sec.depth ? 'h2' : 'h1', text: sec.title });
      for (const d of cards) items.push({ kind: 'card', slug: d.slug, show: null });
    }
    await newDocument({ project: ctx.project.path, title: t('doc.conceptTitle', { project: ctx.project.title }), items, go: ctx.go });
  });
  root.append(h('header', { class: 'concept-head' },
    h('div', {}, h('span', { class: 'muted small lb-kicker', text: t('concept.kicker') }), h('h2', { text: t('concept.title') }), h('p', { class: 'muted small', text: t('concept.what') })),
    h('div', { class: 'btn-row' }, notesBtn, copy, print, keep, own)),
  h('div', { class: 'concept-body' }, outline, doc));

  async function build() {
    try {
      built = await buildConcept(ctx.project.path, { lang, style: st.style, withNotes: st.notes });
    } catch (e) {
      console.warn('Concept document', e);
      doc.replaceChildren(h('p', { class: 'muted', text: t('concept.failed') }));
      return;
    }
    doc.replaceChildren(built.empty ? h('div', { class: 'lb-empty-card' }, iconEl('board'), h('p', { text: t('concept.empty') })) : renderMarkdown(built.markdown, {}));
    // headings get ids, the outline leads to them
    doc.querySelector('h2')?.classList.add('concept-title');
    const heads = [...doc.querySelectorAll('h2, h3, h4')];
    heads.forEach((x, i) => { x.id = `concept-${i}`; });
    outline.replaceChildren(h('h4', { class: 'lb-side-h', text: t('concept.outline') }), h('ol', {}, ...built.sections.map((s) => {
      const target = heads.find((x) => x.textContent.startsWith(`${s.num} `));
      return h('li', { class: `co-d${s.depth}` }, h('button', { type: 'button', onclick: () => target?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
        h('span', { class: 'co-num', text: s.num }), h('span', { text: s.title }), h('span', { class: 'muted small', text: String(s.count) })));
    })));
  }
  // 0.45: the concept document as A4 pages with the shared PDF style (cover, contents, page numbers)
  async function printDoc() {
    if (!built) return;
    const { openPdfStudio, mdBlocks } = await import('./pdf-pages.js');
    const { cleanStyle, myStyle } = await import('../services/pdf-style.js');
    const conceptTitle = ctx.project.title;
    openPdfStudio({
      title: t('concept.title') + ' · ' + conceptTitle,
      style: cleanStyle(loadPref('concept.pdfStyle', null), myStyle()),
      onStyle: (s) => savePref('concept.pdfStyle', s),
      build: async (style) => {
        const cite = cleanCite(citeOf(style));
        const built = await buildConcept(ctx.project.path, { lang, style: cite, withNotes: st.notes });
        // the first heading (the title) goes on the cover
        const blocks = mdBlocks(renderMarkdown(built.markdown, {}), { top: 3, skip: (el, k) => k === 0 && el.tagName === 'H2' });
        return { blocks, refs: [], cover: { title: conceptTitle, subtitle: t('concept.title') } };
      },
    });
  }
  // kept as a page of the library (chapter "Konzept"/"Concept" at the end); keeping again updates the same page
  async function keepAsPage() {
    if (!built) return;
    keep.disabled = true;
    try {
      const lib = await loadLibrary(ctx.lib.path);
      const title = t('concept.pageTitle', { project: ctx.project.title });
      const existing = allNodes().find((d) => d.type === 'page' && d.library === lib.slug && d.title === title);
      let path = existing?.path;
      if (!path) path = await createPage(lib.path, Math.max(0, lib.chapters.length - 1), title, lang);
      const page = await loadPage(path);
      const body = built.markdown.replace(/^# .*\n+/, '');
      await savePage(path, { title, problems: page.problems, body, sources: page.sources, links: page.links }, page.text);
      toast(t('concept.kept'), 'ok');
      ctx.onSaved?.(path);
    } catch (e) {
      console.warn('Could not keep the concept document', e);
      toast(t('library.saveFailed'), 'error', 5000);
    } finally { keep.disabled = false; }
  }
  build();
  return root;
}
