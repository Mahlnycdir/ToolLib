// A document from cards (0.40.3): the list you arrange on the left (headings, cards, your own texts), the A4 pages on
// the right, set flowing: every block is measured on a real A4 page in the browser and goes to the next page when it
// no longer fits; a heading never stays alone at the bottom. Cover, contents with page numbers, page numbers and the
// sources at the end; the style (font, spacing, colour, cover …) is the panel every PDF shares (0.45: pdf-pages.js sets
// the pages for documents, books, the concept and notes). "PDF" prints the pages you choose (from–to) through the
// browser's print dialog (Save as PDF; on the iPhone: Share › Print › Save to Files).
// The format and the content come from services/doc-store.js. Text you typed is drawn as text, cards through the
// Markdown renderer (the one every note uses).
import { h, toast, modal, promptDialog, debounce, copyText } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { allNodes, nodeBySlug, refreshNode } from '../services/search.js';
import { editNode, getNode, setField } from '../services/nodes.js';
import { dropDraft, offered, readFields, withdraw, writeDraft } from '../services/drafts.js';
import { draftLine } from './draft-line.js';
import { noteChange } from '../services/sync.js';
import { announce } from '../services/channel.js';
import { projects, projectNodes, focusProject } from '../services/projects.js';
import { readDoc, buildDoc, docMarkdown, withItems, withLayout, defaultShow, SHOW, createDoc } from '../services/doc-store.js';
import { hasRefs, localRefs } from '../services/refs.js';
import { pageHead } from './views.js';
import { nodeHref, nodeTitle, typeLabel, typeTile } from './node-view.js';
import { renderMarkdown } from './markdown.js';
import { layPages, printPages, fitPages, styleForm } from './pdf-pages.js';
import { pickNode } from './link-ui.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });

// ------------------------------------------------------------------ creating (from the + menu, the thread, the concept)
export async function newDocument({ go, project = '', items = [], title = '', general = false } = {}) {
  const name = title || await promptDialog(t('doc.new'), { label: t('doc.new.title'), validate: (v) => (v.trim() ? '' : t('doc.new.need')) });
  if (!name || !name.trim()) return null;
  const proj = project || (general ? '' : focusProject()?.path || '');
  const path = await createDoc({ title: name.trim(), project: proj, items });
  go?.(nodeHref(path));
  return path;
}

// ------------------------------------------------------------------ the page
export async function renderDocument(main, path, ctx) {
  main.dataset.view = 'document';
  const node = await getNode(path);
  if (!ctx.isCurrent() || !node || node.error) return;
  const lang = getLang();
  let doc = readDoc(node);
  const proj = () => projects().find((p) => p.path === doc.project) || projects().find((p) => p.links.includes(doc.slug)) || null;

  // ---- saving: the page keeps the document; only what changed is written, read fresh each time
  const dirty = new Set();
  const keepFields = () => { if (dirty.size) writeDraft(path, { text: Object.fromEntries([...dirty].map((k) => [k, doc[k]])) }); else dropDraft(path); };
  const back = readFields(path, doc);
  if (back) { doc = { ...doc, ...back }; Object.keys(back).forEach((k) => dirty.add(k)); }
  const flush = debounce(async () => {
    if (!dirty.size) return;
    const keys = [...dirty]; dirty.clear();
    try {
      const { changed } = await editNode(path, (text) => { let x = text; for (const k of keys) x = k === 'items' ? withItems(x, doc.items) : k === 'layout' ? withLayout(x, doc.layout) : setField(x, 'title', JSON.stringify(doc.title)); return x; });
      if (changed) { await refreshNode(path); await noteChange(path, 'edited'); announce([path]); }
      keepFields();
    } catch (e) { keys.forEach((k) => dirty.add(k)); toast(String(e.message || e), 'error', 5000); }
  }, 600);
  // 0.49.1: every key is kept as a draft until it is in the file (drafts.js)
  const change = (patch, { list = false } = {}) => {
    doc = { ...doc, ...patch };
    Object.keys(patch).forEach((k) => dirty.add(k));
    keepFields();
    if (list) drawList();
    redraw();
    flush();
  };
  window.addEventListener('hashchange', () => flush.flush(), { once: true });

  // ---- head
  const pdfBtn = h('button', { type: 'button', class: 'btn primary', id: 'doc-pdf' }, iconEl('download'), h('span', { text: t('doc.pdf') }));
  const copyBtn = h('button', { type: 'button', class: 'btn' }, iconEl('copy'), h('span', { text: t('doc.copy') }));
  const renameBtn = h('button', { type: 'button', class: 'btn' }, iconEl('edit'), h('span', { text: t('doc.rename') }));
  renameBtn.addEventListener('click', async () => {
    const v = await promptDialog(t('doc.rename'), { label: t('doc.new.title'), value: doc.title });
    if (v && v.trim()) { change({ title: v.trim() }); main.querySelector('.view-title').textContent = v.trim(); }
  });
  const p0 = proj();
  main.append(pageHead({ kicker: `${t('doc.kicker')}${p0 ? ` · ${p0.title}` : ''}`, title: doc.title, actions: [renameBtn, copyBtn, pdfBtn] }));
  if (offered(path)) main.append(draftLine(() => { change(offered(path).filed, { list: true }); withdraw(path); main.querySelector('.view-title').textContent = doc.title; }));
  if (back) flush();

  // ---- left: the list
  const list = h('ol', { class: 'dv-list' });
  const addRow = h('div', { class: 'dv-add' });
  const settings = h('div', { class: 'dv-settings' });
  const edit = h('section', { class: 'card dv-edit' }, h('h2', { class: 'ws-h', text: t('doc.content') }), h('p', { class: 'muted small', text: t('doc.content.hint') }), list, addRow,
    h('h2', { class: 'ws-h dv-h-set', text: t('doc.page') }), settings);
  // ---- right: the pages
  const pagesHost = h('div', { class: 'ds-pages' });
  const scaler = h('div', { class: 'ds-scale' }, pagesHost);
  const sizer = h('div', { class: 'ds-sizer' }, scaler);
  const status = h('p', { class: 'muted small dv-status', 'aria-live': 'polite' });
  const from = h('input', { class: 'field ws-small', id: 'doc-from', type: 'number', min: '1', value: '1', 'aria-label': t('doc.from') });
  const to = h('input', { class: 'field ws-small', id: 'doc-to', type: 'number', min: '1', value: '1', 'aria-label': t('doc.to') });
  const range = h('div', { class: 'dv-range' }, h('span', { class: 'small', text: t('doc.range') }), from, h('span', { text: '–' }), to);
  const preview = h('section', { class: 'card dv-preview' }, h('div', { class: 'dv-prev-head' }, h('h2', { class: 'ws-h', text: t('doc.pages') }), status, range), sizer);
  // phone: one of the two at a time
  const tabs = h('div', { class: 'dv-tabs', role: 'tablist' });
  const wrap = h('div', { class: 'dv-wrap show-edit' }, edit, preview);
  const setTab = (which) => { wrap.className = `dv-wrap show-${which}`; tabs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === which))); if (which === 'pages') fitScale(); };
  for (const which of ['edit', 'pages']) { const b = h('button', { type: 'button', class: 'chip', role: 'tab', dataset: { tab: which }, 'aria-selected': String(which === 'edit'), text: t(`doc.tab.${which}`) }); b.addEventListener('click', () => setTab(which)); tabs.append(b); }
  main.append(tabs, wrap);

  // ---- the list
  const cardLabel = (slug) => { const d = nodeBySlug(slug); return d ? { title: nodeTitle(d, lang), type: d.type, d } : { title: slug, type: '', d: null }; };
  function move(i, by) {
    const j = i + by;
    if (j < 0 || j >= doc.items.length) return;
    const items = [...doc.items]; [items[i], items[j]] = [items[j], items[i]];
    change({ items }, { list: true });
    list.children[j]?.querySelector(by < 0 ? '.dv-up' : '.dv-down')?.focus();
  }
  function drawList() {
    list.replaceChildren(...(doc.items.length ? doc.items.map((it, i) => {
      const up = h('button', { type: 'button', class: 'icon-btn small dv-up', title: t('doc.up'), 'aria-label': t('doc.up'), html: icon('redo') });
      up.style.transform = 'rotate(-90deg)';
      up.addEventListener('click', () => move(i, -1));
      const down = h('button', { type: 'button', class: 'icon-btn small dv-down', title: t('doc.down'), 'aria-label': t('doc.down'), html: icon('redo') });
      down.style.transform = 'rotate(90deg)';
      down.addEventListener('click', () => move(i, 1));
      const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
      rm.addEventListener('click', () => change({ items: doc.items.filter((_, j) => j !== i) }, { list: true }));
      let body;
      if (it.kind === 'h1' || it.kind === 'h2') {
        const inp = h('input', { class: `field dv-head-in ${it.kind}`, value: it.text, 'aria-label': t(`doc.${it.kind}`) });
        inp.addEventListener('input', () => change({ items: doc.items.map((x, j) => (j === i ? { ...x, text: inp.value } : x)) }));
        body = h('div', { class: 'dv-item-body' }, h('span', { class: 'muted small', text: t(`doc.${it.kind}`) }), inp);
      } else if (it.kind === 'text') {
        const ta = h('textarea', { class: 'field dv-text-in', rows: '3', 'aria-label': t('doc.text') });
        ta.value = it.text;
        ta.addEventListener('input', () => change({ items: doc.items.map((x, j) => (j === i ? { ...x, text: ta.value.replace(/\n+/g, ' ') } : x)) }));
        body = h('div', { class: 'dv-item-body' }, h('span', { class: 'muted small', text: t('doc.text') }), ta);
      } else {
        const c = cardLabel(it.slug);
        const shown = new Set(it.show || defaultShow(c.d));
        const chips = h('div', { class: 'dv-chips' }, ...SHOW.map((k) => {
          const b = h('button', { type: 'button', class: `chip small${shown.has(k) ? ' on' : ''}`, 'aria-pressed': String(shown.has(k)), text: t(`doc.show.${k}`) });
          b.addEventListener('click', () => {
            const next = new Set(shown); if (next.has(k)) next.delete(k); else next.add(k);
            const arr = SHOW.filter((x) => next.has(x));
            const same = arr.join() === defaultShow(c.d).join();
            change({ items: doc.items.map((x, j) => (j === i ? { ...x, show: same || !arr.length ? null : arr } : x)) }, { list: true });
          });
          return b;
        }));
        body = h('div', { class: 'dv-item-body' },
          h('div', { class: 'dv-card-head' }, c.d ? typeTile(c.type, 'small') : iconEl('warn'), c.d ? h('a', { href: nodeHref(c.d.path), text: c.title }) : h('span', { class: 'muted', text: t('doc.missing', { slug: it.slug }) }), c.d ? h('span', { class: 'muted small', text: ` · ${typeLabel(c.type)}` }) : null),
          chips);
      }
      return h('li', { class: `dv-item k-${it.kind}` }, body, h('div', { class: 'dv-item-actions' }, up, down, rm));
    }) : [h('li', { class: 'muted dv-empty', text: t('doc.empty') })]));
  }
  // ---- adding
  const addBtn = (ic, label, fn, id) => { const b = h('button', { type: 'button', class: 'btn small', id }, iconEl(ic), h('span', { text: label })); b.addEventListener('click', fn); return b; };
  const insertItems = (more) => { if (more.length) change({ items: [...doc.items, ...more] }, { list: true }); };
  addRow.append(
    addBtn('vars', t('doc.addCards'), () => pickCards(), 'doc-add-cards'),
    addBtn('search', t('doc.findCard'), async () => { const d = await pickNode({ title: t('doc.findCard') }); if (d) insertItems([{ kind: 'card', slug: d.slug, show: null }]); }, 'doc-find'),
    addBtn('format', t('doc.h1'), () => insertItems([{ kind: 'h1', text: t('doc.h1.new') }]), 'doc-add-h1'),
    addBtn('format', t('doc.h2'), () => insertItems([{ kind: 'h2', text: t('doc.h2.new') }]), 'doc-add-h2'),
    addBtn('edit', t('doc.text'), () => insertItems([{ kind: 'text', text: '' }]), 'doc-add-text'));
  async function pickCards() {
    const p = proj();
    const here = new Set(doc.items.filter((x) => x.kind === 'card').map((x) => x.slug));
    const thread = p?.thread || [];
    const members = p ? projectNodes(p.links).filter((d) => !['library', 'project', 'document'].includes(d.type)) : [];
    const order = [...thread.map((s) => members.find((d) => d.slug === s)).filter(Boolean), ...members.filter((d) => !thread.includes(d.slug))];
    if (!order.length) { const d = await pickNode({ title: t('doc.findCard') }); if (d) insertItems([{ kind: 'card', slug: d.slug, show: null }]); return; }
    const boxes = order.map((d) => {
      const cb = h('input', { type: 'checkbox', id: `doc-pick-${d.slug}`, disabled: here.has(d.slug) ? true : null, dataset: { slug: d.slug } });
      const n = thread.indexOf(d.slug);
      return h('label', { class: 'set-check dv-pick', for: `doc-pick-${d.slug}` }, cb, typeTile(d.type, 'small'),
        h('span', {}, h('span', { text: nodeTitle(d, lang) }), h('span', { class: 'muted small', text: ` · ${typeLabel(d.type)}${n >= 0 ? ` · ${t('doc.threadN', { n: n + 1 })}` : ''}${here.has(d.slug) ? ` · ${t('doc.already')}` : ''}` })));
    });
    const allThread = h('button', { type: 'button', class: 'btn small' }, iconEl('thread'), h('span', { text: t('doc.pickThread') }));
    allThread.addEventListener('click', () => boxes.forEach((b) => { const cb = b.querySelector('input'); if (!cb.disabled && thread.includes(cb.dataset.slug)) cb.checked = true; }));
    const allBtn = h('button', { type: 'button', class: 'btn small' }, iconEl('check'), h('span', { text: t('doc.pickAll') }));
    allBtn.addEventListener('click', () => boxes.forEach((b) => { const cb = b.querySelector('input'); if (!cb.disabled) cb.checked = true; }));
    const ok = await modal({ title: t('doc.addCards'), body: h('div', { class: 'dv-pickbox' }, h('p', { class: 'muted small', text: p ? t('doc.pick.hint', { project: p.title }) : '' }), h('div', { class: 'btn-row' }, thread.length ? allThread : null, allBtn), h('div', { class: 'dv-picklist' }, ...boxes)),
      actions: [{ label: t('action.cancel'), value: null }, { label: t('doc.pick.take'), value: 'ok', kind: 'primary' }] });
    if (ok !== 'ok') return;
    insertItems(boxes.map((b) => b.querySelector('input')).filter((cb) => cb.checked && !cb.disabled).map((cb) => ({ kind: 'card', slug: cb.dataset.slug, show: null })));
  }

  // ---- page settings: the style panel every PDF shares (pdf-pages.js, 0.45)
  function drawSettings() {
    settings.replaceChildren(styleForm(doc.layout, (st) => change({ layout: st })));
  }

  // ---- the pages: blocks from the list, set by the shared engine
  let pages = [];
  let building = 0;
  async function paginate() {
    const run = ++building;
    status.textContent = t('doc.setting');
    const built = await buildDoc(doc, { lang });
    if (run !== building || !main.isConnected) return;
    // one count of formulas, tables and pictures through the whole document (0.56.0)
    const whole = built.blocks.map((b) => b.md).join('\n\n');
    const named = { refs: hasRefs(whole) ? localRefs(whole, { lang }) : null, named: new Set() };
    const blocks = built.blocks.map((b) => {
      const head = b.kind === 'h1' || b.kind === 'h2';
      const el = h('div', { class: `k-${b.kind}` }, renderMarkdown(b.md, named));
      el.dataset.kind = b.kind; if (b.num) el.dataset.num = b.num;
      return { el, kind: head ? b.kind : 'body', num: b.num, text: head ? b.text : '' };
    });
    const p = proj();
    const r = await layPages(pagesHost, { blocks, style: doc.layout, cover: { title: doc.title, project: p?.title || '' }, refs: built.refs, lang, isCurrent: () => run === building && main.isConnected });
    if (run !== building) return;
    pages = r.pages;
    const N = r.n;
    from.max = String(N); to.max = String(N);
    if (Number(to.value) > N || Number(to.value) < 1 || to.dataset.touched !== '1') to.value = String(N);
    if (Number(from.value) > N) from.value = '1';
    status.textContent = t('doc.pagesN', { n: N }) + (built.missing.length ? ` · ${t('doc.missingN', { n: built.missing.length })}` : '');
    fitScale();
  }
  to.addEventListener('input', () => { to.dataset.touched = '1'; });
  const fitScale = () => fitPages(sizer, scaler, pagesHost);
  new ResizeObserver(() => fitScale()).observe(sizer);
  const redraw = debounce(() => paginate().catch((e) => { console.warn('document', e); status.textContent = t('doc.failed'); }), 350);

  // ---- PDF: the chosen pages through the print dialog
  pdfBtn.addEventListener('click', () => printPages(pagesHost, pages, from.value, to.value, { title: doc.title }));
  copyBtn.addEventListener('click', async () => {
    const built = await buildDoc(doc, { lang });
    const ok = await copyText(docMarkdown(doc, built));
    toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error');
  });

  drawList(); drawSettings();
  paginate().catch((e) => { console.warn('document', e); status.textContent = t('doc.failed'); });
}

// The documents of a project (for the concept view and the project).
export const docsOf = (p) => allNodes().filter((d) => d.type === 'document' && !d.conflict && (p.links.includes(d.slug)));
