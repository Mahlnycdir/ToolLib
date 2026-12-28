// The filter of every search in Loom (0.52.0), the same row everywhere: command bar, cheat sheet, formulary, archive,
// the pickers and "your knowledge" beside a text. Closed it is one line: Titel, Probleme and "Filter" with the number
// of choices made. Open it shows where to search and the facets, each choice with what it would leave.
//
// Where to search (nothing chosen = everywhere) is one setting for all places (pref search.scope); the facets belong
// to their place and last while the app runs.
//
// For Python readers: bar = filterBar({ place, onChange }); put bar.el into the page and ask bar.find(words, { filter,
// limit }) instead of searchNodes(words, …). It returns { hits, note, on } and redraws the row with fresh numbers.
import { h } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { savePref } from '../services/prefs.js';
import { WHERE, bestLine, searchScope } from '../services/search.js';
import { FACETS, IN_ARCHIVE, countsOf, facetCount, findNodes, noFacets } from '../services/search-filter.js';
import { knownCollections, loadArchive, nameOf } from '../services/archive.js';
import { groupLabel, typeLabel } from './node-view.js';
import { topicLabel } from './formulary.js';

const FOLD = 8;                    // choices of a facet before "+ n more"
const QUICK = ['title', 'problems'];
const places = new Map();          // place → { facets, open, more, left, top }
const fresh = () => ({ facets: noFacets(), open: false, more: new Set(), left: {}, top: 0 });

function labelOf(facet, v) {
  if (facet === 'type') return typeLabel(v);
  if (facet === 'topic') return v.startsWith('g:') ? groupLabel(v.slice(2)) : topicLabel(v.slice(2));
  if (facet === 'archive') { const c = knownCollections().find((x) => x.id === v); return v === IN_ARCHIVE ? t('filter.archive.all') : c ? nameOf(c, getLang()) : v; }
  const key = `filter.${facet}.${v}`;
  return t(key) === key ? v : t(key);
}

// facets: the ones this place offers; once: start empty each time (a dialog)
export function filterBar({ place, onChange, facets: offered = FACETS, once = false }) {
  if (once || !places.has(place)) places.set(place, fresh());
  const st = places.get(place);
  let pool = [];
  const el = h('div', { class: 'sf', role: 'group', 'aria-label': t('filter.title') });
  const changed = () => { draw(); onChange?.(); };
  // the collections of the archive are read from files: the open filter shows the built-in ones at once, then yours
  const readArchive = async () => {
    const names = () => knownCollections().map((c) => `${c.id}:${nameOf(c, getLang())}`).join('|');
    const before = names();
    await loadArchive().catch(() => null);
    if (st.open && el.isConnected && names() !== before) draw();
  };

  const chip = (text, on, run, data = {}, count = null) => {
    const b = h('button', { type: 'button', class: `lang-chip${on ? ' on' : ''}`, 'aria-pressed': String(on), dataset: data }, h('span', { text }), count == null ? null : h('span', { class: 'count', text: String(count) }));
    b.addEventListener('pointerdown', (e) => e.preventDefault());   // the search field keeps the focus (and the keyboard)
    b.addEventListener('click', run);
    return b;
  };
  const whereChip = (k) => {
    const s = searchScope();
    return chip(t(`filter.in.${k}`), s.includes(k), () => { savePref('search.scope', WHERE.filter((x) => (x === k ? !s.includes(k) : s.includes(x)))); changed(); }, { scope: k });
  };
  const group = (id, chips) => {
    const row = h('div', { class: 'sf-chips' }, chips);
    row.addEventListener('scroll', () => { st.left[id] = row.scrollLeft; }, { passive: true });
    return h('div', { class: 'sf-group', role: 'group', 'aria-label': t(`filter.${id}`), dataset: { facet: id } }, h('span', { class: 'sf-label', text: t(`filter.${id}`) }), row);
  };
  function facetGroup(f) {
    const chosen = st.facets[f];
    // "everything in the archive" says nothing where all of it is in the archive
    const all = [...countsOf(pool, st.facets, f)].filter(([v, n]) => v !== IN_ARCHIVE || chosen.includes(v) || n < pool.length);
    // a single choice that everything has says nothing
    if (!all.length || (all.length === 1 && !chosen.length && all[0][1] === pool.length)) return null;
    const open = st.more.has(f) || all.length <= FOLD + 1;
    const shown = open ? all : all.filter(([v], i) => i < FOLD || chosen.includes(v));
    const chips = shown.map(([v, n]) => chip(labelOf(f, v), chosen.includes(v), () => {
      st.facets[f] = chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v];
      changed();
    }, { value: v }, n));
    if (all.length > FOLD + 1) {
      const b = chip(open ? t('cheatsheet.groups.less') : t('cheatsheet.groups.more', { n: all.length - shown.length }), false, () => { if (open) st.more.delete(f); else st.more.add(f); changed(); });
      b.removeAttribute('aria-pressed');
      b.setAttribute('aria-expanded', String(open));
      chips.push(b);
    }
    return group(f, chips);
  }

  function draw() {
    const n = facetCount(st.facets);
    const scope = searchScope();
    const row = h('div', { class: 'sf-row' });
    if (!st.open) row.append(...WHERE.filter((k) => QUICK.includes(k) || scope.includes(k)).map(whereChip));
    const btn = chip(t('filter.title'), n > 0, () => { st.open = !st.open; st.top = 0; changed(); if (st.open && offered.includes('archive')) readArchive(); }, {}, n || null);
    btn.classList.add('sf-toggle');
    btn.removeAttribute('aria-pressed');
    btn.setAttribute('aria-expanded', String(st.open));
    btn.prepend(h('span', { class: 'icon', html: icon('filter') }));
    row.append(btn);
    if (n || (st.open && scope.length)) row.append(resetBtn());
    el.replaceChildren(row);
    if (!st.open) return;
    const panel = h('div', { class: 'sf-panel' }, group('in', WHERE.map(whereChip)), offered.map(facetGroup).filter(Boolean));
    const edge = () => panel.classList.toggle('more', panel.scrollHeight - panel.clientHeight - panel.scrollTop > 4);   // more below: it fades out
    panel.addEventListener('scroll', () => { if (panel.isConnected) { st.top = panel.scrollTop; edge(); } }, { passive: true });
    el.append(panel);
    // the box, and a row slid to the side, stay where they are after a tap (on the phone each facet is one sliding row)
    const top = st.top;
    requestAnimationFrame(() => { if (top && panel.isConnected) panel.scrollTop = top; edge(); for (const g of el.querySelectorAll('.sf-group')) if (st.left[g.dataset.facet]) g.lastElementChild.scrollLeft = st.left[g.dataset.facet]; });
  }
  const clear = () => { st.facets = noFacets(); st.left = {}; };
  const resetAll = () => { clear(); savePref('search.scope', []); changed(); };
  function resetBtn() {
    const b = h('button', { type: 'button', class: 'sf-reset', text: t('filter.reset') });
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', resetAll);
    return b;
  }

  draw();
  return {
    el,
    on: () => facetCount(st.facets) > 0,
    find(query, opts = {}) {
      const r = findNodes(query, { ...opts, facets: st.facets });
      pool = r.pool;
      draw();
      return r;
    },
    // nothing found: say so, and offer the way out if a filter could be the reason
    none: (text) => {
      const why = facetCount(st.facets) > 0 || searchScope().length > 0;
      return h('div', { class: 'sf-none' }, h('p', { class: 'muted', text: why ? t('filter.none') : text }), why ? resetBtn() : null);
    },
    // the search is over (command bar): the next one starts without facets
    clear: () => { clear(); st.open = false; st.top = 0; },
  };
}

// The line of a node that answers the search, as text: the problem it solves, or the AI field you search in.
export function whyLine(d, query) {
  const x = bestLine(d, query, getLang(), searchScope());
  return !x ? '' : x.where === 'problems' ? t('commandbar.solves', { problem: x.text }) : t(`filter.line.${x.where}`, { text: x.text });
}
