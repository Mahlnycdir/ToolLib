// The archive (0.39.0): the overview of every collection, one collection, a new collection built from skills, an entry
// form, and the "In the archive" box on a node. The data and the rules live in services/archive.js; this file draws.
//
//   #/m/archive          overview: tiles (each with where its entries come from ← and go to →), how the tools
//                        work together, recently added, proposals to accept
//   #/m/archive/new      a new collection: name, colour, a template, skills as tiles, the fields they bring, your own
//                        fields, the tools it will work with
//   #/m/archive/<id>     one collection: "Fill from" (opens a tool with this collection as the goal), "Use in", its
//                        entries, "New entry"
//   archiveBox(node)     on every node in a collection: its collections (+ add), where it came from, where it is used,
//                        its fields, "Run in Kobra" for code
import { h, toast, modal, debounce } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { filterBar } from './filter-bar.js';
import { allNodes, indexState, nodeBySlug, onIndexChange } from '../services/search.js';
import { getNode } from '../services/nodes.js';
import { loadPref, savePref } from '../services/prefs.js';
import {
  TOOLS, TEMPLATES, COLORS, PARTS, loadArchive, skillById, collectionById, nameOf, labelOf, fieldsOf, flowsOf, entriesOf,
  collectionsOfNode, recentEntries, cameFrom, setTarget, createCollection, acceptCollection, createEntry,
  addToCollection, removeFromCollection, toolHere, sectionsOf, isEntryOf, setHave,
} from '../services/archive.js';
import { pageHead } from './views.js';
import { nodeHref, nodeTitle } from './node-view.js';
import { photoButton } from './photo.js';
import { showArchiveInNet } from './net-view.js';
import { typeset } from './math.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const toolName = (id) => t(`archive.tool.${id}`);
const colVar = (c) => `var(--c-${c || 'teal'})`;

// The tools as small icons with their names as titles: ← where entries come from, → where they go.
function flowRow(ids, dir) {
  if (!ids.length) return null;
  return h('span', { class: `ar-flow ar-flow-${dir}`, title: `${t(`archive.flow.${dir}`)}: ${ids.map(toolName).join(', ')}` },
    h('span', { class: 'ar-flow-arrow', 'aria-hidden': 'true', text: dir === 'from' ? '←' : '→' }),
    ...ids.slice(0, 6).map((id) => h('span', { class: 'ar-flow-tool', 'aria-label': toolName(id), html: icon(TOOLS[id].icon) })));
}

const skillChip = (arc, id, lang) => { const s = skillById(arc, id); return s ? h('span', { class: 'chip small ar-skill', text: nameOf(s, lang) }) : null; };

// ------------------------------------------------------------------ the view
export async function renderArchive(main, mod, { go }) {
  main.dataset.view = 'archive';
  const part = (i) => { try { return decodeURIComponent((location.hash.split('/')[i] || '').split('?')[0]); } catch { return ''; } };
  const sub = part(3);
  // 0.48: after a reload the index may still be filling; an empty "Nothing in it yet" was shown until you came again
  const st = indexState();
  if (!st.ready || st.building) {
    main.append(h('p', { class: 'muted', text: t('commandbar.indexing') }));
    await new Promise((res) => { const stop = onIndexChange((s) => { if (s.ready && !s.building) { stop(); res(); } }); setTimeout(res, 20000); });
    if (!main.isConnected) return;
    main.replaceChildren();
  }
  const arc = await loadArchive();
  if (!main.isConnected) return;
  if (sub === 'new') return renderNew(main, arc, go);
  const col = sub ? collectionById(arc, sub) : null;
  // 0.48: a collection to read like a section of a book (the Rechnungen)
  if (col?.book && part(4) === 'read') { const { renderCalcBook } = await import('./calc-book.js'); return renderCalcBook(main, arc, col, { go }); }
  if (col) return renderCollection(main, arc, col, go);
  return renderOverview(main, arc, go);
}

// ------------------------------------------------------------------ overview
function renderOverview(main, arc, go) {
  const lang = getLang();
  const nodes = allNodes();
  const active = arc.collections.filter((c) => c.state !== 'proposed');
  const proposed = arc.collections.filter((c) => c.state === 'proposed');
  const total = new Set(active.flatMap((c) => entriesOf(c, nodes).map((d) => d.path))).size;
  const newBtn = h('a', { class: 'btn primary ar-new', href: '#/m/archive/new' }, iconEl('plus'), h('span', { text: t('archive.new') }));
  // 0.39.1: everything of every collection in one network
  const netBtn = h('button', { type: 'button', class: 'btn ar-net' }, iconEl('net'), h('span', { text: t('archive.inNet') }));
  netBtn.addEventListener('click', () => { showArchiveInNet(); go('#/m/net'); });
  main.append(pageHead({ kicker: t('archive.count', { n: total, c: active.length }), title: t('module.archive.name'), lead: t('archive.lead'), actions: [newBtn, netBtn] }));

  if (proposed.length) {
    main.append(h('section', { class: 'ar-proposed' }, h('h2', { class: 'ar-h', text: t('archive.proposed') }),
      ...proposed.map((c) => {
        const ok = h('button', { type: 'button', class: 'btn small primary', text: t('archive.accept') });
        ok.addEventListener('click', async () => { ok.disabled = true; await acceptCollection(c.path); toast(t('archive.accepted', { title: nameOf(c, lang) }), 'ok'); go('#/m/archive'); });
        return h('div', { class: 'ar-prop-row' }, h('span', { class: 'ar-dot', style: { background: colVar(c.color) } }),
          h('a', { href: `#/m/archive/${encodeURIComponent(c.id)}`, text: nameOf(c, lang) }),
          h('span', { class: 'muted small', text: c.skills.map((s) => nameOf(skillById(arc, s) || { id: s }, lang)).join(' · ') }), ok);
      })));
  }

  // search over all entries of all collections
  const search = h('input', { class: 'field ar-search', type: 'search', placeholder: t('archive.search'), 'aria-label': t('archive.search') });
  const hits = h('div', { class: 'ar-hits', hidden: true });
  const bar = filterBar({ place: 'archive', onChange: () => find() });   // 0.52.0
  const find = () => {
    const q = search.value.trim();
    const { hits: found, on } = bar.find(q, { limit: q ? 12 : 60, filter: (d) => collectionsOfNode(arc, d).length > 0 });
    hits.hidden = !q && !on;
    if (hits.hidden) return;
    hits.replaceChildren(...(found.length ? found.map((d) => entryRow(arc, d, lang)) : [bar.none(t('archive.noHits'))]));
  };
  search.addEventListener('input', find);
  find();
  main.append(h('div', { class: 'ar-searchrow' }, search), bar.el, hits);

  // tiles
  main.append(h('div', { class: 'ar-tiles' }, ...active.map((c) => {
    const items = entriesOf(c, nodes);
    const flows = flowsOf(arc, c);
    return h('a', { class: 'ar-tile', href: `#/m/archive/${encodeURIComponent(c.id)}`, dataset: { id: c.id }, style: { '--col': colVar(c.color) } },
      h('div', { class: 'ar-tile-head' }, h('span', { class: 'ar-tile-name', text: nameOf(c, lang) }), h('span', { class: 'ar-tile-count', text: String(items.length) })),
      h('div', { class: 'ar-tile-sample' }, ...(items.length ? items.slice(0, 3).map((d) => h('span', { text: nodeTitle(d, lang) })) : [h('span', { class: 'muted', text: t('archive.emptyTile') })])),
      h('div', { class: 'ar-tile-skills' }, ...c.skills.map((s) => skillChip(arc, s, lang)).filter(Boolean)),
      h('div', { class: 'ar-tile-flows' }, flowRow(flows.from, 'from'), flowRow(flows.to, 'to')));
  }), h('a', { class: 'ar-tile ar-tile-new', href: '#/m/archive/new' }, iconEl('plus'), h('span', { text: t('archive.new') }))));

  // how the tools work together: each tool and the collections it fills
  const byTool = new Map();
  for (const c of active) for (const x of flowsOf(arc, c).from) { if (!byTool.has(x)) byTool.set(x, []); byTool.get(x).push(c); }
  const together = h('section', { class: 'ar-together' }, h('h2', { class: 'ar-h', text: t('archive.together') }), h('p', { class: 'muted small', text: t('archive.together.lead') }),
    h('div', { class: 'ar-together-grid' }, ...[...byTool.entries()].map(([tool, cols]) => {
      const head = TOOLS[tool].route
        ? h('a', { class: 'ar-tool', href: TOOLS[tool].route, onclick: () => { if (TOOLS[tool].task) savePref('research.task', TOOLS[tool].task); } }, iconEl(TOOLS[tool].icon), h('span', { text: toolName(tool) }))
        : h('span', { class: 'ar-tool' }, iconEl(TOOLS[tool].icon), h('span', { text: toolName(tool) }));
      return h('div', { class: 'ar-together-row' }, head, h('span', { class: 'ar-flow-arrow', 'aria-hidden': 'true', text: '→' }),
        h('span', { class: 'ar-together-cols' }, ...cols.map((c) => h('a', { class: 'chip small', href: `#/m/archive/${encodeURIComponent(c.id)}`, style: { '--col': colVar(c.color) } }, h('span', { class: 'ar-dot' }), h('span', { text: nameOf(c, lang) })))));
    })));
  main.append(together);

  const recent = recentEntries(arc, 8);
  if (recent.length) {
    main.append(h('section', { class: 'ar-recent' }, h('h2', { class: 'ar-h', text: t('archive.recent') }),
      h('div', { class: 'ar-recent-list' }, ...recent.map(({ d, col }) => entryRow(arc, d, lang, col)))));
  }
}

// One entry as a row: title, collection, where it came from.
function entryRow(arc, d, lang, col = collectionsOfNode(arc, d)[0]) {
  const from = cameFrom(d)[0];
  return h('a', { class: 'ar-entry-row', href: nodeHref(d.path), style: { '--col': colVar(col?.color) } },
    h('span', { class: 'ar-dot' }),
    h('span', { class: 'ar-entry-text' }, h('span', { class: 'ar-entry-title', text: nodeTitle(d, lang) }),
      h('span', { class: 'muted small', text: [col ? nameOf(col, lang) : '', from ? t('archive.from', { tool: toolName(from.tool) }) : ''].filter(Boolean).join(' · ') })));
}

// ------------------------------------------------------------------ one collection
async function renderCollection(main, arc, col, go) {
  const lang = getLang();
  const items = entriesOf(col);
  const flows = flowsOf(arc, col);
  const newEntry = h('button', { type: 'button', class: 'btn primary ar-new-entry' }, iconEl('plus'), h('span', { text: t('archive.newEntry') }));
  newEntry.addEventListener('click', async () => {
    if (col.id === 'calcs') { const { newCard } = await import('./create.js'); return newCard({ go, kind: 'calc' }); }   // 0.48: the card form, kind Rechnung
    return entryForm(arc, col, go);
  });
  // 0.48: the Rechnungen read like a section of a book, and print as PDF
  const readBtn = col.book && items.length ? h('a', { class: 'btn ar-read', href: `#/m/archive/${encodeURIComponent(col.id)}/read` }, iconEl('book'), h('span', { text: t('archive.read') })) : null;
  const openView = col.view ? h('a', { class: 'btn ar-open-view', href: col.view }, h('span', { text: t('archive.openIn', { tool: t(`module.${col.view.split('/').pop()}.name`) }) })) : null;
  main.append(h('p', { class: 'lb-crumb small ar-crumb' }, h('a', { href: '#/m/archive', text: t('module.archive.name') })));
  const netBtn = h('button', { type: 'button', class: 'btn ar-net' }, iconEl('net'), h('span', { text: t('archive.inNet') }));
  netBtn.addEventListener('click', () => { showArchiveInNet(col.id, arc.collections.map((c) => c.id)); go('#/m/net'); });
  main.append(pageHead({ kicker: t('archive.entries', { n: items.length }), title: nameOf(col, lang), lead: col.description || col.skills.map((s) => nameOf(skillById(arc, s) || { id: s }, lang)).join(' · '), actions: [(col.match?.length && col.id !== 'calcs') || col.id === 'data' || col.stock ? null : newEntry, readBtn, openView, items.length ? netBtn : null] }));
  main.querySelector('.page-head')?.style.setProperty('--col', colVar(col.color));
  main.querySelector('.page-head')?.classList.add('ar-head');

  if (col.state === 'proposed') {
    const ok = h('button', { type: 'button', class: 'btn small primary', text: t('archive.accept') });
    ok.addEventListener('click', async () => { ok.disabled = true; await acceptCollection(col.path); go(`#/m/archive/${encodeURIComponent(col.id)}?ok`); });
    main.append(h('div', { class: 'note ar-proposed-note' }, iconEl('info'), h('div', { class: 'note-body' }, h('p', { text: t('archive.proposedNote', { by: col.origin?.by || 'Claude' }) }), ok)));
  }

  // fill from / use in: the collaboration of the tools, as buttons
  const fill = h('div', { class: 'ar-bar ar-fill' }, h('span', { class: 'ar-bar-label', text: t('archive.fillFrom') }),
    ...flows.from.map((tool) => {
      const b = h('button', { type: 'button', class: 'chip ar-fill-tool', dataset: { tool }, title: t('archive.fillHint', { tool: toolName(tool) }) }, iconEl(TOOLS[tool].icon), h('span', { text: toolName(tool) }));
      b.addEventListener('click', () => {
        setTarget(col.id);
        if (TOOLS[tool].task) savePref('research.task', TOOLS[tool].task);
        if (TOOLS[tool].route) { toast(t('archive.target', { title: nameOf(col, lang) }), 'info', 4000); go(TOOLS[tool].route); }
        else entryForm(arc, col, go);
      });
      return b;
    }));
  const use = h('div', { class: 'ar-bar ar-use' }, h('span', { class: 'ar-bar-label', text: t('archive.useIn') }),
    ...flows.to.map((tool) => {
      const title = t(`archive.use.${tool}`) === `archive.use.${tool}` ? toolName(tool) : t(`archive.use.${tool}`);
      const kids = [iconEl(TOOLS[tool].icon), h('span', { text: toolName(tool) })];
      return TOOLS[tool].route ? h('a', { class: 'chip ar-use-tool', href: TOOLS[tool].route, title, dataset: { tool } }, ...kids) : h('span', { class: 'chip ar-use-tool is-static', title, dataset: { tool } }, ...kids);
    }));
  main.append(h('div', { class: 'ar-bars' }, flows.from.length ? fill : null, flows.to.length ? use : null));

  // the fields this collection's entries have
  const fields = fieldsOf(arc, col);
  if (fields.length) main.append(h('div', { class: 'ar-fields' }, h('span', { class: 'ar-bar-label', text: t('archive.fields') }),
    ...fields.map((f) => { const sk = f.skill ? nameOf(skillById(arc, f.skill) || { id: f.skill }, lang) : ''; return h('span', { class: 'chip small', text: labelOf(f, lang) }, sk && sk !== labelOf(f, lang) ? h('span', { class: 'muted', text: ` · ${sk}` }) : null); })));

  // 0.48: the entries in sections (Rechnungen by kind …), each one folds; a search of its own, pages of a size you choose
  if (!items.length) { main.append(h('div', { class: 'ar-entries' }, h('p', { class: 'muted ar-empty', text: t('archive.empty') }))); return; }
  main.append(entryList(arc, col, items, lang));
}

const PAGE_SIZES = [20, 50, 100, 0];   // 0 = all
const sectionName = (arc, sec, lang) => {
  if (!sec.key) return '';
  if (sec.kind === 'kind') return t(`archive.sec.${sec.key}`);
  if (sec.kind === 'col') { const c = collectionById(arc, sec.key); return c ? nameOf(c, lang) : t('archive.sec.other'); }
  if (sec.kind === 'type') return t(`type.${sec.key}`) === `type.${sec.key}` ? sec.key : t(`type.${sec.key}`);
  return sec.key === 'other' ? t('archive.sec.other') : sec.key;
};

// The list of one collection: search field, page size, the sections. Exported for the tests' sake only in spirit:
// it draws into a box and redraws itself when you type or page.
function entryList(arc, col, items, lang) {
  const box = h('div', { class: 'ar-entries-box' });
  const search = h('input', { class: 'field ar-col-search', type: 'search', placeholder: t('archive.searchIn', { title: nameOf(col, lang) }), 'aria-label': t('archive.searchIn', { title: nameOf(col, lang) }) });
  let size = Number(loadPref('archive.pageSize', 20));
  if (!PAGE_SIZES.includes(size)) size = 20;
  const sizeSel = h('select', { class: 'field small ar-page-size', 'aria-label': t('archive.pageSize') },
    ...PAGE_SIZES.map((n) => h('option', { value: String(n), text: n ? t('archive.perPage', { n }) : t('archive.allPage'), selected: n === size })));
  const closedKey = `archive.closed.${col.id}`;
  const closed = new Set(loadPref(closedKey, null) || []);
  const opened = new Set();          // sections opened in this visit (they win over the default)
  const page = new Map();            // section key → page index
  const list = h('div', { class: 'ar-entries' });
  const bar = filterBar({ place: `archive.${col.id}`, onChange: () => { page.clear(); draw(); } });   // 0.52.0
  const lines = new Map();           // path → first line of text, read once
  box.append(h('div', { class: 'ar-list-tools' }, h('span', { class: 'ar-col-search-wrap' }, iconEl('search'), search), sizeSel), bar.el, list);

  const fillLines = async (shown) => {
    for (const d of shown) {
      if (!lines.has(d.path)) {
        const n = await getNode(d.path).catch(() => null);
        lines.set(d.path, ((n?.body || '').split('\n').map((l) => l.trim()).find((l) => l && !/^(#|:::|```|!\[|\$\$|---|\|)/.test(l)) || '').replace(/[*_`]/g, '').slice(0, 140));
      }
      if (!box.isConnected) return;
      const el = list.querySelector(`.ar-entry[data-path="${CSS.escape(d.path)}"] .ar-entry-line`);
      if (el) el.textContent = lines.get(d.path);
    }
  };
  const card = (d) => {
    const el = h('a', { class: 'ar-entry', href: nodeHref(d.path), dataset: { path: d.path } },
      h('span', { class: 'ar-entry-title', text: nodeTitle(d, lang) }), h('span', { class: 'ar-entry-line muted small', text: lines.get(d.path) || '' }));
    if (d.have > 0) el.append(h('span', { class: 'chip small ar-have', title: t('archive.have'), text: `${d.have}×` }));
    const from = cameFrom(d)[0];
    if (from) el.append(h('span', { class: 'ar-entry-from small', title: t('archive.from', { tool: toolName(from.tool) }), html: icon(TOOLS[from.tool].icon) }));
    return el;
  };
  const draw = () => {
    const q = search.value.trim();
    const { hits: pool, on } = q ? bar.find(q, { limit: 2000, filter: (d) => isEntryOf(col, d) }) : bar.find('', { list: items });
    const secs = sectionsOf(arc, col, pool);
    const shown = [];
    list.replaceChildren();
    if (!pool.length) { const none = bar.none(t('archive.noHits')); none.classList.add('ar-empty'); list.append(none); return; }
    for (const sec of secs) {
      const p = Math.min(page.get(sec.key) || 0, size ? Math.max(0, Math.ceil(sec.items.length / size) - 1) : 0);
      const slice = size ? sec.items.slice(p * size, (p + 1) * size) : sec.items;
      const grid = h('div', { class: 'ar-entry-grid' }, ...slice.map(card));
      const pager = size && sec.items.length > size ? pagerEl(sec, p) : null;
      if (!sec.key) { list.append(grid, pager || ''); shown.push(...slice); continue; }
      // open: while searching always; else what you opened, else not what you closed, else the first few
      const open = !!q || on || opened.has(sec.key) || (!closed.has(sec.key) && (secs.length <= 4 || secs.indexOf(sec) === 0));
      const det = h('details', { class: 'ar-sec', dataset: { sec: sec.key }, open },
        h('summary', { class: 'ar-sec-head' }, h('span', { class: 'ar-sec-name', text: sectionName(arc, sec, lang) }), h('span', { class: 'count', text: String(sec.items.length) })),
        grid, pager || '');
      det.addEventListener('toggle', () => {
        if (q || on) return;
        if (det.open) { closed.delete(sec.key); opened.add(sec.key); } else { closed.add(sec.key); opened.delete(sec.key); }
        savePref(closedKey, [...closed]);
        if (det.open) fillLines(slice);
      });
      list.append(det);
      if (open) shown.push(...slice);
    }
    fillLines(shown);
  };
  function pagerEl(sec, p) {
    const n = Math.ceil(sec.items.length / size);
    const go = (k) => { page.set(sec.key, k); draw(); };
    const prev = h('button', { type: 'button', class: 'btn small ar-prev', disabled: p === 0, 'aria-label': t('archive.prevPage'), text: '‹' });
    const next = h('button', { type: 'button', class: 'btn small ar-next', disabled: p >= n - 1, 'aria-label': t('archive.nextPage'), text: '›' });
    prev.addEventListener('click', () => go(p - 1));
    next.addEventListener('click', () => go(p + 1));
    return h('div', { class: 'ar-pager' }, prev, h('span', { class: 'muted small ar-page-of', text: t('archive.pageOf', { a: p * size + 1, b: Math.min(sec.items.length, (p + 1) * size), n: sec.items.length }) }), next);
  }
  search.addEventListener('input', debounce(() => { page.clear(); draw(); }, 150));
  sizeSel.addEventListener('change', () => { size = Number(sizeSel.value); savePref('archive.pageSize', size); page.clear(); draw(); });
  draw();
  return box;
}

// ------------------------------------------------------------------ a new collection
function renderNew(main, arc, go) {
  const lang = getLang();
  let color = 'teal';
  const chosen = new Set(['text']);
  const own = [];
  main.append(h('p', { class: 'lb-crumb small ar-crumb' }, h('a', { href: '#/m/archive', text: t('module.archive.name') })));
  main.append(pageHead({ title: t('archive.new'), lead: t('archive.newLead') }));
  const name = h('input', { class: 'field ar-name', type: 'text', placeholder: t('archive.name'), 'aria-label': t('archive.name') });
  const colors = h('div', { class: 'ar-colors', role: 'radiogroup', 'aria-label': t('archive.color') });
  const drawColors = () => colors.replaceChildren(...COLORS.map((c) => {
    const b = h('button', { type: 'button', role: 'radio', class: `ar-color${c === color ? ' on' : ''}`, 'aria-checked': String(c === color), 'aria-label': t(`archive.color.${c}`), style: { background: colVar(c) } });
    b.addEventListener('click', () => { color = c; drawColors(); });
    return b;
  }));
  drawColors();
  const templates = h('div', { class: 'ar-templates' }, h('span', { class: 'ar-bar-label', text: t('archive.template') }), ...TEMPLATES.map((tp) => {
    const b = h('button', { type: 'button', class: 'chip ar-template', dataset: { id: tp.id }, text: nameOf(tp, lang) });
    b.addEventListener('click', () => {
      if (!name.value.trim()) name.value = nameOf(tp, lang);
      color = tp.color; drawColors();
      chosen.clear(); for (const s of tp.skills) chosen.add(s);
      own.splice(0, own.length, ...tp.fields.map((f) => ({ ...f, where: f.kind === 'text' ? 'section' : PARTS[f.kind].where })));
      drawSkills(); drawFields();
    });
    return b;
  }));
  const skills = h('div', { class: 'ar-skill-tiles' });
  const drawSkills = () => skills.replaceChildren(...arc.skills.map((s) => {
    const on = chosen.has(s.id);
    const b = h('button', { type: 'button', class: `ar-skill-tile${on ? ' on' : ''}`, 'aria-pressed': String(on), dataset: { id: s.id } },
      h('span', { class: 'ar-skill-icon', html: icon(s.icon) || icon('blocks') }),
      h('span', { class: 'ar-skill-name', text: nameOf(s, lang) }),
      h('span', { class: 'ar-skill-what', text: lang === 'de' ? s.what_de || s.what : s.what }),
      h('span', { class: 'ar-skill-flows' }, flowRow(s.from, 'from'), flowRow(s.to, 'to')));
    b.addEventListener('click', () => { if (chosen.has(s.id)) chosen.delete(s.id); else chosen.add(s.id); drawSkills(); drawFields(); });
    return b;
  }));
  const fields = h('div', { class: 'ar-fields ar-fields-new' });
  const together = h('div', { class: 'ar-together-new' });
  const draw = () => ({ skills: [...chosen], fields: own });
  const drawFields = () => {
    const col = { id: '_new', ...draw() };
    fields.replaceChildren(h('span', { class: 'ar-bar-label', text: t('archive.fieldsNew') }),
      ...fieldsOf(arc, col).map((f) => {
        const by = f.skill ? nameOf(skillById(arc, f.skill) || { id: f.skill }, lang) : t('archive.ownField');
        const chip = h('span', { class: 'chip small', text: labelOf(f, lang) }, by !== labelOf(f, lang) ? h('span', { class: 'muted', text: ` · ${by}` }) : null);
        if (!f.skill) {
          const x = h('button', { type: 'button', class: 'chip-x', 'aria-label': t('action.remove'), html: icon('close') });
          x.addEventListener('click', () => { own.splice(own.findIndex((o) => o.key === f.key), 1); drawFields(); });
          chip.append(x);
        }
        return chip;
      }), addField);
    const flows = flowsOf(arc, col);
    together.replaceChildren(h('span', { class: 'ar-bar-label', text: t('archive.worksWith') }),
      flows.from.length || flows.to.length ? h('span', { class: 'ar-tile-flows' }, flowRow(flows.from, 'from'), flowRow(flows.to, 'to')) : h('span', { class: 'muted small', text: '–' }),
      h('span', { class: 'muted small', text: [...flows.from, ...flows.to].filter((x, i, a) => a.indexOf(x) === i).map(toolName).join(', ') }));
  };
  // a field of your own: a name and a kind
  const fName = h('input', { class: 'field small ar-own-name', type: 'text', placeholder: t('archive.ownField.name'), 'aria-label': t('archive.ownField.name') });
  const fKind = h('select', { class: 'field small ar-own-kind', 'aria-label': t('archive.ownField.kind') }, ...Object.keys(PARTS).map((k) => h('option', { value: k, text: t(`archive.part.${k}`) })));
  const fAdd = h('button', { type: 'button', class: 'btn small ar-own-add', text: t('archive.ownField.add') });
  const addField = h('span', { class: 'ar-own' }, fName, fKind, fAdd);
  fAdd.addEventListener('click', () => {
    const label = fName.value.trim();
    if (!label) { fName.focus(); return; }
    const key = label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'field';
    own.push({ key, kind: fKind.value, label, label_de: label, where: PARTS[fKind.value].where });
    fName.value = '';
    drawFields();
  });
  drawSkills(); drawFields();
  const create = h('button', { type: 'button', class: 'btn primary ar-create', text: t('archive.create') });
  create.addEventListener('click', async () => {
    const title = name.value.trim();
    if (!title) { toast(t('archive.needName'), 'error'); name.focus(); return; }
    if (!chosen.size) { toast(t('archive.needSkill'), 'error'); return; }
    create.disabled = true;
    try {
      const path = await createCollection({ title, color, skills: [...chosen], fields: own });
      const id = path.split('/').pop().replace(/\.md$/, '');
      toast(t('archive.created', { title }), 'ok');
      go(`#/m/archive/${encodeURIComponent(id)}`);
    } catch (e) { console.warn(e); create.disabled = false; toast(t(String(e?.message) === 'no-knowledge' ? 'create.noKnowledge' : 'archive.failed'), 'error'); }
  });
  main.append(h('div', { class: 'ar-newform' },
    h('div', { class: 'ar-namerow' }, name, colors),
    templates,
    h('h2', { class: 'ar-h', text: t('archive.skills') }), h('p', { class: 'muted small', text: t('archive.skillsLead') }),
    skills, fields, together,
    h('div', { class: 'btn-row ar-create-row' }, create)));
  setTimeout(() => name.focus({ preventScroll: true }), 50);
}

// ------------------------------------------------------------------ an entry
// One input per field of the collection; pictures with the camera; what you type in a link field are titles or names
// of nodes (one per line), found in your knowledge.
export async function entryForm(arc, col, go) {
  const lang = getLang();
  const fields = fieldsOf(arc, col);
  const title = h('input', { class: 'field ar-entry-name', type: 'text', placeholder: t('archive.entryTitle'), 'aria-label': t('archive.entryTitle') });
  const inputs = new Map();
  const rows = fields.map((f) => {
    const label = labelOf(f, lang);
    let el;
    if (f.kind === 'number') el = h('input', { class: 'field small', type: 'text', inputmode: 'decimal', placeholder: f.unit || '' });
    else if (f.kind === 'date') el = h('input', { class: 'field small', type: 'date' });
    else if (f.kind === 'place') el = h('input', { class: 'field small', type: 'text' });
    else if (f.kind === 'image') {
      const list = h('div', { class: 'ar-pics' });
      const paths = [];
      el = h('div', { class: 'ar-pic-field' }, photoButton({ cls: 'small', onPath: (p) => { paths.push(p); list.append(h('span', { class: 'chip small', text: p.split('/').pop() })); } }), list);
      el.value = () => paths.join('\n');
      inputs.set(f.key, { get: () => paths.join('\n') });
      return h('label', { class: 'ar-form-row' }, h('span', { class: 'ar-form-label', text: label }), el);
    } else {
      const mono = f.kind === 'code' || f.kind === 'latex' || f.kind === 'table';
      el = h('textarea', { class: `field${mono ? ' mono' : ''}`, rows: f.kind === 'text' && f.where === 'body' ? '4' : '3', placeholder: t(`archive.hint.${f.kind}`) === `archive.hint.${f.kind}` ? '' : t(`archive.hint.${f.kind}`) });
    }
    el.dataset.key = f.key;
    inputs.set(f.key, { get: () => el.value });
    const extra = [];
    if (f.kind === 'latex') {
      const pv = h('div', { class: 'cd-preview ar-latex-pv', hidden: true });
      el.addEventListener('input', () => { pv.hidden = !el.value.trim(); if (el.value.trim()) { pv.replaceChildren(); typeset(pv, el.value.replace(/^\$\$|\$\$$/g, '').trim(), true); } });
      extra.push(pv);
    }
    return h('label', { class: 'ar-form-row' }, h('span', { class: 'ar-form-label', text: f.unit ? `${label} (${f.unit})` : label }), el, ...extra);
  });
  const body = h('div', { class: 'ar-form' }, title, ...rows);
  const ok = await modal({
    title: t('archive.newEntryIn', { title: nameOf(col, lang) }), body, wide: true,
    actions: [{ label: t('action.cancel'), value: null }, { label: t('archive.save'), kind: 'primary', value: () => { if (!title.value.trim()) { toast(t('archive.needTitle'), 'error'); title.focus(); return undefined; } return true; } }],
    onOpen: () => setTimeout(() => title.focus(), 60),
  });
  if (!ok) return null;
  const values = {};
  for (const f of fields) {
    let v = inputs.get(f.key)?.get() || '';
    if (f.kind === 'link') v = v.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => nodeBySlug(l)?.slug || allNodes().find((d) => d.title.toLowerCase() === l.toLowerCase() || (d.title_de || '').toLowerCase() === l.toLowerCase())?.slug || '').filter(Boolean).join('\n');
    values[f.key] = v;
  }
  try {
    const path = await createEntry(arc, col, title.value, values, { fromTool: toolHere() === 'project' ? 'project' : '', lang });
    toast(t('archive.saved', { title: title.value.trim() }), 'ok', 5000, { label: t('archive.open'), run: () => go(nodeHref(path)) });
    if (location.hash.startsWith('#/m/archive')) go(`#/m/archive/${encodeURIComponent(col.id)}?${Date.now().toString(36)}`);
    return path;
  } catch (e) {
    console.warn(e);
    toast(t(String(e?.message) === 'no-knowledge' ? 'create.noKnowledge' : 'archive.failed'), 'error');
    return null;
  }
}

// ------------------------------------------------------------------ on a node
// Its collections (and one of yours to add it to), where it came from, where it is used, the values of its fields,
// and for code "Run in Kobra". Shown for every node that is in a collection.
export function archiveBox(node, d, { go }) {
  const box = h('section', { class: 'ar-box', hidden: true });
  const lang = getLang();
  loadArchive().then((arc) => {
    const cols = collectionsOfNode(arc, d);
    if (!cols.length && d.type !== 'item') { box.remove(); return; }
    const parts = [];
    // collections, with "+ into a collection" for your own collections
    const own = arc.collections.filter((c) => !c.builtin && c.state !== 'proposed' && !cols.includes(c));
    const chips = h('div', { class: 'ar-box-cols' }, ...cols.map((c) => {
      const chip = h('a', { class: 'chip small ar-col-chip', href: `#/m/archive/${encodeURIComponent(c.id)}`, style: { '--col': colVar(c.color) } }, h('span', { class: 'ar-dot' }), h('span', { text: nameOf(c, lang) }));
      if (!c.builtin && (d.collection || []).includes(c.id) && d.type !== 'item') {
        const x = h('button', { type: 'button', class: 'chip-x', 'aria-label': t('archive.takeOut', { title: nameOf(c, lang) }), html: icon('close') });
        x.addEventListener('click', async (e) => { e.preventDefault(); await removeFromCollection(d.path, c.id); toast(t('archive.takenOut', { title: nameOf(c, lang) }), 'ok'); go(`${nodeHref(d.path)}`); });
        chip.append(x);
      }
      return chip;
    }));
    if (own.length) {
      const sel = h('select', { class: 'field small ar-add-col', 'aria-label': t('archive.addTo') }, h('option', { value: '', text: t('archive.addTo') }), ...own.map((c) => h('option', { value: c.id, text: nameOf(c, lang) })));
      sel.addEventListener('change', async () => {
        if (!sel.value) return;
        const c = collectionById(arc, sel.value);
        await addToCollection(d.path, sel.value);
        toast(t('archive.added', { title: nameOf(c, lang) }), 'ok');
        go(nodeHref(d.path));
      });
      chips.append(sel);
    }
    parts.push(h('div', { class: 'ar-box-row' }, h('span', { class: 'ar-box-label', text: t('archive.inArchive') }), chips));
    // values of head fields (measures, place, date, price)
    const vals = [];
    for (const c of cols) for (const f of fieldsOf(arc, c)) if (f.where === 'field' && node.meta[f.key] != null && node.meta[f.key] !== '' && !vals.some((v) => v.key === f.key)) vals.push({ key: f.key, label: labelOf(f, lang), value: String(node.meta[f.key]) });
    const stockable = cols.some((c) => c.id === 'parts' || c.id === 'hardware');
    const shownVals = stockable ? vals.filter((v) => v.key !== 'have') : vals;
    if (shownVals.length) parts.push(h('dl', { class: 'ar-box-vals' }, ...shownVals.flatMap((v) => [h('dt', { text: v.label }), h('dd', { text: v.value })])));
    // 0.48: the stock: how many you have at home, − and +; above 0 the thing is in "At home"
    if (stockable && !node.conflict) {
      let have = Number(node.meta.have) || 0;
      const num = h('span', { class: 'ar-have-n', text: String(have) });
      const step = (k) => async () => { have = await setHave(d.path, have + k); num.textContent = String(have); };
      parts.push(h('div', { class: 'ar-box-row ar-stock' }, h('span', { class: 'ar-box-label', text: t('archive.have') }),
        h('button', { type: 'button', class: 'btn small ar-have-minus', 'aria-label': t('archive.have.less'), text: '−', onclick: step(-1) }), num,
        h('button', { type: 'button', class: 'btn small ar-have-plus', 'aria-label': t('archive.have.more'), text: '+', onclick: step(1) })));
    }
    // came from
    const from = cameFrom(d);
    if (from.length) parts.push(h('div', { class: 'ar-box-row ar-came' }, h('span', { class: 'ar-box-label', text: t('archive.cameFrom') }),
      ...from.map((x) => (x.node ? h('a', { class: 'chip small', href: nodeHref(x.node.path) }, iconEl(TOOLS[x.tool].icon), h('span', { text: nodeTitle(x.node, lang) }))
        : h('span', { class: 'chip small' }, iconEl(TOOLS[x.tool].icon), h('span', { text: toolName(x.tool) }))))));
    // code runs in Kobra
    const code = ['item', 'note'].includes(d.type) ? ((node.body || '').match(/```(?:python|py)?\n([\s\S]*?)```/) || [])[1] : '';
    if (code) {
      const run = h('button', { type: 'button', class: 'btn small ar-kobra' }, iconEl('play'), h('span', { text: t('archive.runKobra') }));
      run.addEventListener('click', () => { localStorage.setItem('kobra.open', JSON.stringify({ run: { name: d.slug, code } })); go('#/m/kobra'); });
      parts.push(h('div', { class: 'btn-row' }, run));
    }
    box.replaceChildren(h('h3', { class: 'ar-box-h', text: t('archive.title') }), ...parts);
    box.hidden = false;
  }).catch((e) => { console.warn(e); box.remove(); });
  return box;
}
