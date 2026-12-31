// A4 pages and PDF for everything (0.45). One engine sets blocks on real A4 pages in the browser (each block is
// measured and goes to the next page when it no longer fits; a heading never stays alone at the bottom), with cover,
// contents with page numbers, running header, page numbers and the sources at the end. The same engine serves the
// document from cards (doc-view.js), whole books (book PDF below), the concept document and notes.
// "PDF" prints the chosen pages through the browser's print dialog (Save as PDF; iPhone: Share › Print › Save to Files).
// For Python readers:
//   layPages(host, {blocks, style, cover, refs, lang}) fills host with .ds-page elements and returns {pages, toc}
//   printPages(host, pages, a, b) prints pages a..b (1-based)
//   styleForm(style, onChange) is the panel with every style setting (one place for all PDFs)
//   openPdfStudio({title, build, style, onStyle}) is the full screen view: pages on the right, style on the left
import { h, toast, debounce, shareOrDownload } from '../services/ui.js';
import { isIOS, pagesToPdf } from '../services/page-raster.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { cleanStyle, familyOf, ACCENTS, myStyle, saveMyStyle } from '../services/pdf-style.js';
import { STYLES } from '../services/cite.js';
import { mathReady } from './math.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const PAGE_W_MM = 210;
const MM = 96 / 25.4;   // CSS px per mm

// The pages' container gets the style as classes and CSS variables.
export function styleHost(host, style) {
  const s = cleanStyle(style);
  host.classList.add('ds-pages');
  host.style.setProperty('--dm', `${s.margin}mm`);
  host.style.setProperty('--dfs', `${s.font}pt`);
  host.style.setProperty('--dlh', String(s.line));
  host.style.setProperty('--dacc', ACCENTS[s.accent] || ACCENTS.none);
  for (const f of ['sans', 'serif', 'book']) host.classList.toggle(`fam-${f}`, familyOf(s) === f);
  host.classList.toggle('serif', familyOf(s) !== 'sans');   // the class documents used before 0.45
  host.classList.toggle('cols2', s.columns === 2);
  host.classList.toggle('justify', s.align === 'justify');
  host.classList.toggle('with-head', s.header);
  return s;
}

// blocks: [{ el, kind: 'h1' | 'h2' | 'h3' | 'body', num?, text? }] — headings carry their number and text for the
// contents. cover: { title, subtitle?, project?, author? }. refs: [{ n, text }]. isCurrent(): false stops a run.
export async function layPages(host, { blocks, style, cover = {}, refs = [], lang = getLang(), isCurrent = () => true }) {
  await mathReady().catch(() => {});
  host.replaceChildren();
  const s = styleHost(host, style);
  const newPage = (kind = 'body') => {
    const content = h('div', { class: 'ds-content' });
    const pg = h('div', { class: `ds-page dp-${kind}` }, h('div', { class: 'ds-runhead' }), content, h('div', { class: 'ds-foot' }));
    host.append(pg);
    return { pg, content, kind };
  };
  // a page is full when its last block reaches past the content box (below it, or in two columns: right of it)
  const over = (c) => {
    const last = c.content.lastElementChild;
    if (!last) return false;
    const box = c.content.getBoundingClientRect();
    const r = last.getBoundingClientRect();
    return r.bottom > box.bottom + 1 || r.right > box.right + 1 || c.content.scrollHeight > c.content.clientHeight + 1;
  };
  const waitImages = async (el) => { await Promise.all([...el.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; setTimeout(r, 1500); })))); };
  // A block taller than a whole page (a long table, list or code block) is split: rows, items or lines move to a copy
  // that goes on the next page, until the first part fits (0.45; before, the rest was cut off at the page's bottom).
  const splitTall = (cur, el) => {
    const parts = (node) => {
      const tb = node.querySelector('tbody') || node.querySelector('table');
      if (tb && tb.querySelectorAll(':scope > tr').length > 1) return { box: tb, items: () => [...tb.querySelectorAll(':scope > tr')] };
      const list = node.querySelector('ul, ol');
      if (list && list.children.length > 1) return { box: list, items: () => [...list.children] };
      return null;
    };
    const mine = parts(el);
    if (!mine) return null;
    const rest = el.cloneNode(true);
    const theirs = parts(rest);
    theirs.items().forEach((x) => x.remove());
    rest.querySelectorAll('.md-anchor').forEach((x) => x.remove());   // the caption goes on, the name stands once
    // the copy keeps the head of a table; numbered lists go on with the right number
    while (over(cur) && mine.items().length > 1) {
      const last = mine.items().pop();
      theirs.box.prepend(last);
    }
    if (theirs.box.tagName === 'OL') theirs.box.start = (Number(mine.box.start) || 1) + mine.items().length;
    return theirs.items().length ? rest : null;
  };
  const flow = async (els, kind) => {
    let cur = newPage(kind);
    const placed = [];
    const queue = [...els];
    while (queue.length) {
      const el = queue.shift();
      if (!isCurrent()) return { last: cur, placed };
      cur.content.append(el);
      await waitImages(el);
      if (over(cur) && cur.content.children.length > 1) {
        el.remove();
        // headings at the bottom go along to the next page (0.45: taken off one by one; before, the loop looked at the
        // same last heading again and again and the page froze once a heading came right before a page break)
        const carry = [];
        while (cur.content.lastElementChild?.classList.contains('ds-heading') && cur.content.children.length > 1) {
          const x = cur.content.lastElementChild;
          x.remove();
          carry.unshift(x);
        }
        cur = newPage(kind);
        for (const x of carry) cur.content.append(x);
        cur.content.append(el);
      }
      if (over(cur)) {
        const rest = splitTall(cur, el);
        if (rest) queue.unshift(rest);
      }
      placed.push({ el, page: cur.pg });
    }
    return { last: cur, placed };
  };
  // cover
  if (s.cover) {
    const c = newPage('cover');
    const date = s.date ? new Date().toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const sub = s.subtitle || cover.subtitle || '';
    const author = s.author || cover.author || '';
    c.content.append(h('div', { class: `ds-cover cs-${s.coverStyle}` },
      s.coverStyle === 'band' ? h('div', { class: 'ds-cover-band' }) : null,
      h('div', { class: 'ds-cover-main' },
        h('h1', { text: cover.title || '' }),
        h('div', { class: 'ds-cover-rule' }),
        sub ? h('p', { class: 'ds-cover-sub', text: sub }) : null,
        cover.project ? h('p', { class: 'ds-cover-proj', text: cover.project }) : null),
      h('div', { class: 'ds-cover-foot' }, author ? h('p', { class: 'ds-cover-author', text: author }) : null, date ? h('p', { class: 'ds-cover-date', text: date }) : null)));
  }
  // contents (numbers filled in after the body is set)
  const heads = blocks.filter((b) => ['h1', 'h2', 'h3'].includes(b.kind) && b.text);
  const tocRows = [];
  if (s.toc && heads.length) {
    const title = h('h2', { class: 'ds-toc-title ds-heading', text: t('doc.toc') });
    // like LaTeX: each level indented, the number in a column of its own so the titles of a level line up
    const rows = heads.map((b) => { const r = h('div', { class: `ds-toc-row ${b.kind}` }, h('span', { class: 'ds-toc-label' }, b.num ? h('span', { class: 'ds-toc-num', text: b.num }) : null, h('span', { class: 'ds-toc-text', text: b.text })), h('span', { class: 'ds-toc-dots' }), h('span', { class: 'ds-toc-n', text: '00' })); tocRows.push({ b, r }); return r; });
    await flow([title, ...rows], 'toc');
  }
  // body
  const els = blocks.map((b) => {
    b.el.classList.add('ds-block', `k-${b.kind}`);
    if (['h1', 'h2', 'h3'].includes(b.kind)) b.el.classList.add('ds-heading');
    return b.el;
  });
  if (s.sources && refs.length) {
    els.push(h('div', { class: 'ds-block ds-heading k-h1' }, h('h2', { text: t('doc.references') })));
    for (const r of refs) els.push(h('div', { class: `ds-block ds-ref${r.mark === '' ? ' plain' : /^\[\d+\]$/.test(r.mark ?? '[1]') ? '' : ' named'}` }, r.mark === '' ? null : h('span', { class: 'ds-ref-n', text: r.mark ?? `[${r.n}]` }), h('span', { text: r.text })));
  }
  if (!els.length) els.push(h('p', { class: 'muted', text: t('doc.empty') }));
  const { placed } = await flow(els, 'body');
  const pages = [...host.children];
  const N = pages.length;
  pages.forEach((pg, i) => {
    const foot = pg.querySelector('.ds-foot');
    const n = i + 1;
    foot.textContent = s.numbers && !pg.classList.contains('dp-cover') ? `${n} / ${N}` : '';
    foot.classList.toggle('outer', s.numberPos === 'outer');
    foot.classList.toggle('even', n % 2 === 0);
    pg.querySelector('.ds-runhead').textContent = s.header && pg.classList.contains('dp-body') ? (cover.title || '') : '';
  });
  for (const { b, r } of tocRows) {
    const hit = placed.find((x) => x.el === b.el);
    r.querySelector('.ds-toc-n').textContent = hit ? String(pages.indexOf(hit.page) + 1) : '';
  }
  return { pages, n: N };
}

// The chosen pages through the print dialog (pages a..b, 1-based).
export function printPages(host, pages, a, b, { title = '' } = {}) {
  if (!pages.length) return;
  a = Math.max(1, Math.min(pages.length, Number(a) || 1));
  b = Math.max(a, Math.min(pages.length, Number(b) || pages.length));
  // 0.48.1.1 (ENTE 15.12.: "Faden-PDF herunterladen tut am iPhone nichts"): on the iPhone and iPad a real PDF file,
  // through the share sheet (save to Files, print, send); there the print dialog does not come
  if (isIOS()) { pdfFile(host, pages.slice(a - 1, b), title); return; }
  const root = h('div', { class: 'ds-print-root' });
  const inner = h('div', { class: host.className });
  inner.style.cssText = host.style.cssText;
  pages.slice(a - 1, b).forEach((pg) => inner.append(pg.cloneNode(true)));
  root.append(inner);
  const style = h('style', { text: '@page { size: A4; margin: 0; }' });
  document.head.append(style);
  document.body.append(root);
  document.documentElement.classList.add('ds-printing');
  const done = () => { document.documentElement.classList.remove('ds-printing'); root.remove(); style.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  // right inside the tap: a browser may let the dialog come only then (it came 80 ms later before)
  void root.offsetHeight;
  window.print();
  setTimeout(done, 2000);
}

let making = false;
async function pdfFile(host, list, title) {
  if (making) return;
  making = true;
  toast(t('kladde.pdfMaking'), 'info', 20000);
  try {
    const blob = await pagesToPdf(host, list, { title });
    const name = `${(title || 'Loom').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Loom'}.pdf`;
    await shareOrDownload(blob, name);
  } catch (e) {
    console.warn('PDF:', e);
    toast(t('kladde.pdfFailed'), 'error');
  } finally { making = false; }
}

// Scales the A4 pages to the width there is.
export function fitPages(sizer, scaler, host) {
  const avail = sizer.clientWidth || 600;
  const k = Math.min(1, avail / (PAGE_W_MM * MM));
  scaler.style.transform = `scale(${k})`;
  sizer.style.height = `${host.scrollHeight * k}px`;
}

// The panel with every style setting. onChange(newStyle) after each change. opts.own: show "Als meine Vorlage".
export function styleForm(style, onChange, { own = true } = {}) {
  let s = cleanStyle(style);
  const box = h('div', { class: 'pdf-style' });
  const set = (patch) => { s = cleanStyle({ ...s, ...patch }); onChange(s); };
  const id = (k) => `pdf-${k}`;
  const sel = (key, options, label, num = true) => {
    const el = h('select', { class: 'field', id: id(key) }, ...options.map(([v, l]) => h('option', { value: String(v), selected: s[key] === v ? true : null, text: l })));
    el.addEventListener('change', () => set({ [key]: num ? Number(el.value) : el.value }));
    return h('label', { class: 'set-field', for: id(key) }, h('span', { class: 'field-label', text: label }), el);
  };
  const tick = (key) => {
    const cb = h('input', { type: 'checkbox', id: id(key), checked: s[key] ? true : null });
    cb.addEventListener('change', () => set({ [key]: cb.checked }));
    return h('label', { class: 'set-check', for: id(key) }, cb, h('span', { text: t(`doc.set.${key}`) }));
  };
  const text = (key) => {
    const inp = h('input', { class: 'field', id: id(key), value: s[key], placeholder: t(`pdf.${key}.ph`) });
    inp.addEventListener('input', debounce(() => set({ [key]: inp.value }), 400));
    return h('label', { class: 'set-field', for: id(key) }, h('span', { class: 'field-label', text: t(`pdf.${key}`) }), inp);
  };
  const famValue = s.family || (s.serif ? 'serif' : 'sans');
  const fam = h('select', { class: 'field', id: id('family') }, ...['sans', 'serif', 'book'].map((v) => h('option', { value: v, selected: famValue === v ? true : null, text: t(`pdf.family.${v}`) })));
  fam.addEventListener('change', () => set({ family: fam.value, serif: fam.value !== 'sans' }));
  const swatches = h('div', { class: 'pdf-swatches', role: 'radiogroup', 'aria-label': t('pdf.accent') }, ...Object.entries(ACCENTS).map(([k, c]) => {
    const b = h('button', { type: 'button', class: `pdf-swatch${s.accent === k ? ' on' : ''}`, role: 'radio', 'aria-checked': String(s.accent === k), title: t(`pdf.accent.${k}`), 'aria-label': t(`pdf.accent.${k}`), dataset: { accent: k } });
    b.style.setProperty('--sw', c);
    b.addEventListener('click', () => { set({ accent: k }); swatches.querySelectorAll('.pdf-swatch').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }); });
    return b;
  }));
  const mine = h('button', { type: 'button', class: 'btn small', id: 'pdf-mine' }, iconEl('check'), h('span', { text: t('pdf.mine') }));
  mine.addEventListener('click', () => { saveMyStyle(s); toast(t('pdf.mine.done'), 'ok'); });
  box.append(
    h('h3', { class: 'pdf-h', text: t('pdf.g.text') }),
    h('div', { class: 'dv-set-row' },
      h('label', { class: 'set-field', for: id('family') }, h('span', { class: 'field-label', text: t('pdf.family') }), fam),
      sel('font', [10, 11, 12, 13].map((v) => [v, `${v} pt`]), t('doc.set.font')),
      sel('line', [[1.3, t('pdf.line.tight')], [1.45, t('pdf.line.normal')], [1.6, t('pdf.line.loose')]], t('pdf.line'))),
    h('div', { class: 'dv-set-row' },
      sel('columns', [[1, t('doc.cols1')], [2, t('doc.cols2')]], t('doc.set.columns')),
      sel('margin', [15, 20, 25, 30].map((v) => [v, `${v} mm`]), t('doc.set.margin')),
      sel('align', [['left', t('pdf.align.left')], ['justify', t('pdf.align.justify')]], t('pdf.align'), false)),
    h('div', { class: 'set-field' }, h('span', { class: 'field-label', text: t('pdf.accent') }), swatches),
    h('h3', { class: 'pdf-h', text: t('pdf.g.cover') }),
    h('div', { class: 'dv-set-ticks' }, tick('cover'), tick('date')),
    sel('coverStyle', [['center', t('pdf.cover.center')], ['left', t('pdf.cover.left')], ['band', t('pdf.cover.band')]], t('pdf.coverStyle'), false),
    text('subtitle'), text('author'),
    h('h3', { class: 'pdf-h', text: t('pdf.g.pages') }),
    h('div', { class: 'dv-set-ticks' }, tick('toc'), tick('numbers'), tick('header'), tick('sources')),
    sel('cite', [['', t('pdf.cite.shared')], ...STYLES.map((v) => [v, t(`library.src.${v}`)])], t('library.src.style'), false),
    sel('numberPos', [['center', t('pdf.num.center')], ['outer', t('pdf.num.outer')]], t('pdf.numberPos'), false),
    own ? h('div', { class: 'btn-row' }, mine) : null,
    h('p', { class: 'muted small', text: t('doc.a4') }));
  return box;
}

// 0.46: rendered Markdown (renderMarkdown's element) as blocks for layPages. Headings from <h{top}> down become the
// headings of the PDF (h1, h2, h3; "2.1 Title" keeps its number), higher ones and everything else body text.
// skip(el, k): leave a child out (the title that goes on the cover). Used by the concept document and the note.
export function mdBlocks(root, { top = 2, skip = null } = {}) {
  const blocks = [];
  [...root.children].forEach((el, k) => {
    if (skip?.(el, k)) return;
    const lv = /^H([1-6])$/.exec(el.tagName);
    if (lv && Number(lv[1]) >= top) {
      const m = el.textContent.trim().match(/^(\d+(?:\.\d+)*)\s+(.*)$/);
      blocks.push({ el: h('div', {}, el), kind: ['h1', 'h2', 'h3'][Math.min(2, Number(lv[1]) - top)], num: m ? m[1] : '', text: m ? m[2] : el.textContent.trim() });
      return;
    }
    const wrap = h('div', { class: 'md' });
    wrap.append(el);
    blocks.push({ el: wrap, kind: 'body' });
  });
  return blocks;
}

// The full screen view for a PDF: pages on the right, style on the left (on the phone one of the two at a time).
// build(style): fresh { blocks, refs, cover } each time (the engine places the elements it gets). style: the start style;
// onStyle(s) keeps a changed style (debounced by the caller as it likes).
export function openPdfStudio({ title, build, style, onStyle, lang = getLang() }) {
  let s = cleanStyle(style || myStyle());
  const host = h('div', { class: 'ds-pages' });
  const scaler = h('div', { class: 'ds-scale' }, host);
  const sizer = h('div', { class: 'ds-sizer' }, scaler);
  const status = h('p', { class: 'muted small dv-status', 'aria-live': 'polite' });
  const from = h('input', { class: 'field ws-small', id: 'pdf-from', type: 'number', min: '1', value: '1', 'aria-label': t('doc.from') });
  const to = h('input', { class: 'field ws-small', id: 'pdf-to', type: 'number', min: '1', value: '1', 'aria-label': t('doc.to') });
  to.addEventListener('input', () => { to.dataset.touched = '1'; });
  const printBtn = h('button', { type: 'button', class: 'btn primary', id: 'pdf-print' }, iconEl('download'), h('span', { text: t('doc.pdf') }));
  const closeBtn = h('button', { type: 'button', class: 'icon-btn pdf-close', 'aria-label': t('action.close'), title: t('action.close'), html: icon('close') });
  let pages = [];
  let run = 0;
  const lay = async () => {
    const me = ++run;
    status.textContent = t('doc.setting');
    try {
      const b = await build(s);
      if (me !== run) return;
      const r = await layPages(host, { ...b, style: s, lang, isCurrent: () => me === run && root.isConnected });
      if (me !== run) return;
      pages = r.pages;
      from.max = String(r.n); to.max = String(r.n);
      if (to.dataset.touched !== '1' || Number(to.value) > r.n) to.value = String(r.n);
      if (Number(from.value) > r.n) from.value = '1';
      status.textContent = t('doc.pagesN', { n: r.n });
      fitPages(sizer, scaler, host);
    } catch (e) { console.warn('pdf', e); status.textContent = t('doc.failed'); }
  };
  const relay = debounce(lay, 300);
  const form = styleForm(s, (next) => { s = next; onStyle?.(s); relay(); });
  const left = h('section', { class: 'card pdf-left' }, h('h2', { class: 'ws-h', text: t('pdf.style') }), form);
  const right = h('section', { class: 'card pdf-right' }, h('div', { class: 'dv-prev-head' }, h('h2', { class: 'ws-h', text: t('doc.pages') }), status,
    h('div', { class: 'dv-range' }, h('span', { class: 'small', text: t('doc.range') }), from, h('span', { text: '–' }), to)), sizer);
  const tabs = h('div', { class: 'dv-tabs pdf-tabs', role: 'tablist' });
  const wrap = h('div', { class: 'pdf-wrap show-pages' }, left, right);
  const setTab = (w) => { wrap.className = `pdf-wrap show-${w}`; tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === w))); if (w === 'pages') fitPages(sizer, scaler, host); };
  for (const w of ['pages', 'style']) { const b = h('button', { type: 'button', class: 'chip', role: 'tab', dataset: { tab: w }, 'aria-selected': String(w === 'pages'), text: t(`pdf.tab.${w}`) }); b.addEventListener('click', () => setTab(w)); tabs.append(b); }
  const root = h('div', { class: 'pdf-studio', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'pdf-head' }, h('div', { class: 'pdf-title' }, h('span', { class: 'muted small', text: t('pdf.kicker') }), h('h2', { text: title })), printBtn, closeBtn),
    tabs, wrap);
  const close = () => { run++; ro.disconnect(); root.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape' && !document.documentElement.classList.contains('ds-printing')) { e.preventDefault(); e.stopPropagation(); close(); } };
  closeBtn.addEventListener('click', close);
  printBtn.addEventListener('click', () => printPages(host, pages, from.value, to.value));
  document.addEventListener('keydown', onKey, true);
  document.body.append(root);
  const ro = new ResizeObserver(() => fitPages(sizer, scaler, host));
  ro.observe(sizer);
  lay();
  return { close, root, relayout: lay };
}
