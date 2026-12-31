// "Daten sammeln" (0.35.0, P17, design board R2): one surface of the research window. Left: where (pages, a search on
// the web, how deep, how many), what (variables with kind and expression) and fixed values and formulas, with "Neu
// holen" and how often by itself. Middle: the result as a table, a chart or cards, each row with its page and
// unchecked until you confirm it; "Als Sammlung" (a note with the table, in the project you work on) and "Als Widget
// auf Heute". Right: what Loom counted along (cheapest, best, where an expression found nothing) and your queries.
// The arithmetic and the fetching live in services/collect.js; this file draws and saves.
// For Python readers: `q` is the query as a dict you edit in place; save() writes it after a short pause (debounce).
import { h, toast, debounce, confirmDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import {
  EVERY, KINDS, ROWS, cleanQuery, collectRunning, emptyQuery, exprOf, fixedFor, hostOf, listQueries, onQueries, recompute,
  removeQuery, runQuery, saveQuery, stopQuery, tableMarkdown, confirmRows, isHidden, visibleRows, hideRow, deleteRow, restoreRow,
  nameRegex, spellings, findIn, mendExample, dropPage, oddRows, takePage, wantedOf,
} from '../services/collect.js';
import { canWebSearch, hasFetcher, hasHelper } from '../services/research.js';
import { keepCollected } from '../services/archive.js';
import { focusPath } from '../services/projects.js';
import { cardDialog } from './card-dialog.js';
import { fuelView } from './fuel-view.js';
import { exportData } from './collect-export.js';
import { queryToStart } from './data-widget.js';
import { createCard } from '../services/reader-cards.js';
import { readout } from './chart-touch.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const fmt = (v, kind = '') => (v == null ? '–' : typeof v === 'number' ? v.toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', kind === 'price' ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 4 }) : String(v));
// 0.37.5: a price with its cents ("9,90", not "9,9")
const kindOf = (q, name) => q.vars.find((v) => v.name === name)?.kind || '';
export function ago(iso) {
  const ms = Date.now() - (Date.parse(iso || '') || 0);
  if (!iso || ms < 0) return '';
  const min = Math.round(ms / 60000);
  if (min < 1) return t('collect.ago.now');
  if (min < 60) return t('collect.ago.min', { n: min });
  if (min < 1440) return t('collect.ago.h', { n: Math.round(min / 60) });
  return t('collect.ago.d', { n: Math.round(min / 1440) });
}
// the time of a row in a history: "1. Dez., 10:27"
export const when = (iso) => { const d = new Date(iso || ''); return Number.isFinite(d.getTime()) ? d.toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
const cols = (q) => [...q.vars.map((v) => ({ name: v.name, kind: v.kind, fixed: false })), ...q.fixed.map((f) => ({ name: f.name, kind: 'number', fixed: true }))];
const numericCols = (q) => cols(q).filter((c) => c.kind === 'number' || c.kind === 'price' || c.fixed);

// 0.60.x: what a price was read from (the shop's name for the product and where it stood), and the pages left out with the reason
const LEFT = ['other', 'variant', 'set', 'accessory', 'used', 'noprice', 'money'];
const leftOut = (r) => r.errors.filter((e) => LEFT.includes(e.code));
const cash = (n, cur) => `${fmt(n, 'price')} ${!cur || cur === 'EUR' ? '€' : cur}`;
function readLine(read) {
  if (!read) return null;
  const more = [t(`collect.read.${read.src || 'data'}`), read.high ? t('collect.read.from', { high: cash(read.high, read.cur) }) : '', read.net ? t('collect.read.net') : '', read.out ? t('collect.read.out') : '', read.cur && read.cur !== 'EUR' ? read.cur : ''].filter(Boolean).join(' · ');
  return h('span', { class: 'cl-read' }, read.name ? h('span', { class: 'cl-read-n', text: read.name, title: read.name }) : null, h('span', { class: 'muted', text: more }));
}
const oddChip = (f) => (f ? h('span', { class: 'cl-odd', title: t('collect.odd.how'), text: t(f > 1 ? 'collect.odd.high' : 'collect.odd.low', { x: (f > 1 ? f : f * 100).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: f > 1 && f < 10 ? 1 : 0 }) }) }) : null);

// opts: { id (a query to open, '' for a new one), title, onOpen(id) }
export function collectView({ id = '', title = '', preset = null, fetch = false, onOpen = () => {} } = {}) {
  const root = h('section', { class: 'cl', 'aria-label': t('research.task.collect') });
  // 0.37.4: an example brings a whole query (where, what, rows, how often)
  let q = preset ? { ...cleanQuery(preset), id: '' } : emptyQuery(title);
  let trySample = '';   // the text you try name and variables on (not saved)
  let view = 'table';
  let progress = null;
  let chartX = ''; let chartY = '';
  let showHidden = false;   // 0.37.5: the hidden rows dimmed, to take one back
  // the working copy keeps rows you are still filling in; the file gets the clean query (and only once there is
  // something to keep: a page, a search or a named variable)
  const worth = () => q.where.pages.length || q.where.search.trim() || q.vars.some((v) => v.name.trim());
  // one save at a time: a second one waits for the first (else a new query got two files, one from the pause and one
  // from "Neu holen", both still without an id)
  let saving = Promise.resolve();
  const saveNow = () => { saving = saving.then(async () => { if (!worth()) return; try { const saved = await saveQuery(q); if (!q.id) { q.id = saved.id; onOpen(q.id); } drawQueries(); } catch (e) { console.warn(e); } }); return saving; };
  const save = debounce(saveNow, 700);
  // 0.54.0: Claude only sets the query up (a proposal); Loom fetches the pages and reads the values itself
  const claudeBtn = () => h('button', { type: 'button', class: 'btn small cl-claude', onclick: async () => { const { askClaudeHere } = await import('./loom-talk.js'); await askClaudeHere({ go: (x) => { location.hash = x; }, question: t('claude.task.query.say', { title: q.title || '…' }), want: ['query'] }); } }, h('span', { class: 'icon', html: icon('sparkle') }), h('span', { text: t('claude.query.btn') }));
  // a query that is there: a follow-up to Claude about it (it still does not work, do more); what Claude brings changes this one
  const followBtn = () => h('button', { type: 'button', class: 'btn small cl-claude cl-follow', onclick: async () => {
    save.cancel();
    await saveNow();
    if (!q.id) { toast(t('collect.needWhere'), 'info'); return; }
    const { followHere } = await import('./loom-talk.js');
    await followHere({ go: (x) => { location.hash = x; }, thing: { kind: 'query', query: q.id, title: q.title } });
  } }, h('span', { class: 'icon', html: icon('sparkle') }), h('span', { text: t('claude.query.follow') }));
  const changed = (redrawResult = false) => { if (redrawResult && q.result) { q.result = recompute(cleanQuery(q)).result; drawResult(); drawLoom(); } save(); };

  // ---------------------------------------------------------------- head
  const head = h('header', { class: 'cl-head' });
  const left = h('div', { class: 'cl-left' });
  const mid = h('div', { class: 'cl-mid' });
  const right = h('aside', { class: 'cl-right' });
  const mendAt = h('div', { class: 'cl-mend-at' });   // 0.59.4: at the top, on the iPhone the result is far below
  const body = h('div', { class: 'cl-body' }, left, mid, right);
  root.append(head, body);

  function drawHead() {
    const name = h('input', { class: 'cl-title', type: 'text', value: q.title, placeholder: t('collect.title.placeholder'), 'aria-label': t('collect.title.placeholder'), maxlength: '100' });
    name.addEventListener('input', () => { q.title = name.value; changed(); });
    const r = q.result;
    const meta = r ? t('collect.meta', { ago: ago(r.fetched), pages: r.pages, rows: r.rows.length }) + (r.without ? ` · ${t(leftOut(r).length ? 'collect.left.meta' : 'collect.without', { n: leftOut(r).length || r.without })}` : '') : t('collect.meta.none');
    head.replaceChildren(
      h('div', { class: 'cl-kicker small', text: t('research.task.collect') }),
      name,
      h('div', { class: 'cl-sub' }, h('span', { class: 'muted', text: t('collect.sub') }), h('span', { class: 'muted small cl-meta', text: meta })), mendAt);
  }

  // ---------------------------------------------------------------- left: where, what, fixed
  function card(titleKey, ...kids) { return h('section', { class: 'cl-card' }, h('h3', { class: 'cl-card-t small', text: t(titleKey) }), ...kids); }
  function drawLeft() {
    // where
    const pages = h('div', { class: 'cl-chips' }, ...q.where.pages.map((u, i) => {
      const rm = h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('action.remove'), html: icon('close') });
      rm.addEventListener('click', () => { q.where.pages.splice(i, 1); drawLeft(); changed(); });
      return h('span', { class: 'cl-chip', title: u }, h('span', { text: hostOf(u) + (new URL(u).pathname.length > 1 ? new URL(u).pathname.slice(0, 24) : '') }), rm);
    }));
    const add = h('input', { class: 'field small cl-add-page', type: 'text', placeholder: t('collect.where.add'), 'aria-label': t('collect.where.add'), inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
    const addPage = () => {
      const urls = add.value.split(/\s+/).map((x) => x.trim()).filter(Boolean).map((x) => (/^https?:\/\//i.test(x) ? x : `https://${x}`)).filter((x) => { try { return !!new URL(x).hostname.includes('.'); } catch { return false; } });
      if (!urls.length) { if (add.value.trim()) toast(t('links.bad'), 'error'); return; }
      q.where.pages = [...new Set([...q.where.pages, ...urls])];
      add.value = '';
      drawLeft(); changed();
      left.querySelector('.cl-add-page')?.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPage(); } });
    add.addEventListener('paste', () => setTimeout(() => { if (/\s/.test(add.value.trim())) addPage(); }, 0));
    const search = h('input', { class: 'field small cl-search', type: 'search', value: q.where.search, placeholder: t('collect.where.search'), 'aria-label': t('collect.where.search') });
    search.addEventListener('input', () => { q.where.search = search.value; left.querySelector('.cl-name')?.dispatchEvent(new Event('look')); changed(); });
    const depth = h('div', { class: 'segmented small cl-depth', role: 'group', 'aria-label': t('collect.where.depth') }, ...[0, 1].map((d) => {
      const b = h('button', { type: 'button', class: q.where.depth === d ? 'on' : '', 'aria-pressed': String(q.where.depth === d), text: t(`collect.depth.${d}`) });
      b.addEventListener('click', () => { q.where.depth = d; drawLeft(); changed(); });
      return b;
    }));
    const max = h('input', { class: 'field small cl-max', type: 'number', min: '1', max: '60', value: String(q.where.max), 'aria-label': t('collect.where.max') });
    max.addEventListener('change', () => { q.where.max = Math.max(1, Math.min(60, Number(max.value) || 20)); changed(); });
    const searchHint = q.where.search && !canWebSearch() ? h('p', { class: 'muted small', text: t('collect.where.searchHelper') }) : null;
    const where = card('collect.where', hasHelper() && !q.where.pages.length && !q.where.search ? claudeBtn() : hasHelper() ? followBtn() : null, pages, add, search, searchHint,
      h('div', { class: 'cl-row' }, depth, h('label', { class: 'cl-max-l small' }, h('span', { class: 'muted', text: t('collect.where.max') }), max)));

    // 0.40.4: the name a page must have (a product), its spellings found by themselves; values near it if you like
    if (!q.name) q.name = { text: '', near: false };
    const nm = h('input', { class: 'field small cl-name', type: 'text', value: q.name.text, placeholder: t('collect.name.placeholder'), 'aria-label': t('collect.name'), spellcheck: 'false', autocapitalize: 'off' });
    const nmInfo = h('p', { class: 'muted small cl-name-info' });
    const showName = () => {
      const re = nameRegex(q.name.text);
      nmInfo.replaceChildren();
      nm.classList.toggle('bad', re instanceof Error);
      if (!q.name.text.trim()) {
        const w = wantedOf(cleanQuery(q));   // a price without a name: what Loom goes by, taken from the search
        nmInfo.textContent = w ? t('collect.name.price', { words: w.text }) : t('collect.name.hint');
        return;
      }
      if (re instanceof Error) { nmInfo.textContent = t('collect.name.bad', { error: re.message }); return; }
      nmInfo.append(h('span', { text: `${t('collect.name.pattern')} ` }), h('code', { class: 'cl-re', text: spellings(q.name.text) }));
      if (!q.where.search && q.name.text.trim()) nmInfo.append(h('span', { text: ` · ${t('collect.name.searches')}` }));
    };
    nm.addEventListener('input', () => { q.name.text = nm.value; showName(); changed(); tryIt(); });
    const near = h('input', { type: 'checkbox', class: 'cl-near', checked: q.name.near ? true : null });
    near.addEventListener('change', () => { q.name.near = near.checked; changed(); tryIt(); });
    nm.addEventListener('look', showName);
    showName();
    const nameCard = card('collect.name', nm, nmInfo, h('label', { class: 'cl-check small' }, near, h('span', { text: t('collect.name.near') })));
    // a sample to try name and variables on, right here (pasted text of a page)
    const sample = h('textarea', { class: 'field small cl-sample', rows: '3', placeholder: t('collect.try.placeholder'), 'aria-label': t('collect.try') });
    sample.value = trySample;
    const tryOut = h('div', { class: 'cl-try-out small', 'aria-live': 'polite' });
    let tries = 0;
    async function tryIt() {
      trySample = sample.value;
      const mine = ++tries;
      if (!sample.value.trim()) { tryOut.replaceChildren(); return; }
      const { name, vars } = cleanQuery(q);
      let r;
      // 0.56.1: your own expression may run into minutes; it is stopped, and you read why
      try { r = await findIn({ name, vars }, '', sample.value, { ms: 1500 }); } catch (e) { if (mine === tries) tryOut.replaceChildren(h('p', { class: 'warn', text: t(e?.code === 'slow' ? 'collect.try.slow' : 'collect.err.expr') })); return; }
      if (mine !== tries) return;
      tryOut.replaceChildren();
      if (name?.text && !(nameRegex(name.text) instanceof Error)) {
        const hits = r?.names || [];
        tryOut.append(h('p', { class: hits.length ? 'ok' : 'warn', text: hits.length ? t('collect.try.name', { n: hits.length, list: [...new Set(hits)].slice(0, 5).join(', ') }) : t('collect.try.noName') }));
      }
      if (!r) return;
      for (const v of vars) tryOut.append(h('p', {}, h('b', { text: `${v.name}: ` }), h('span', { class: r.found[v.name].length ? '' : 'muted', text: r.found[v.name].length ? r.found[v.name].slice(0, 5).join(' · ') : t('collect.try.none') })));
    }
    sample.addEventListener('input', tryIt);
    const tryCard = card('collect.try', sample, tryOut);
    tryCard.querySelector('.cl-card-t').after(h('p', { class: 'muted small cl-hint', text: t('collect.try.hint') }));
    tryIt();

    // what: variables
    const vars = h('div', { class: 'cl-vars' }, ...q.vars.map((v, i) => varRow(v, i)));
    const addVar = h('button', { type: 'button', class: 'link-btn small cl-add-var' }, iconEl('plus'), h('span', { text: t('collect.var.add') }));
    addVar.addEventListener('click', () => { q.vars.push({ name: '', kind: 'text', expr: '' }); drawLeft(); left.querySelector('.cl-var:last-child .cl-var-name')?.focus(); });
    const rowsSel = h('div', { class: 'segmented small cl-rows', role: 'group', 'aria-label': t('collect.rows') }, ...ROWS.map((m) => {
      const b = h('button', { type: 'button', class: q.rows === m ? 'on' : '', 'aria-pressed': String(q.rows === m), text: t(`collect.rows.${m}`) });
      b.addEventListener('click', () => { q.rows = m; drawLeft(); changed(); });
      return b;
    }));
    const what = card('collect.what', vars, h('div', { class: 'cl-row' }, addVar, rowsSel), q.rows === 'history' ? h('p', { class: 'muted small cl-hint cl-history-hint', text: t('collect.history.hint') }) : null);
    what.querySelector('.cl-card-t').after(h('p', { class: 'muted small cl-hint', text: t('collect.what.hint') }));

    // fixed values and formulas
    const errs = fixedFor(cleanQuery(q)).errors;
    const fixed = h('div', { class: 'cl-fixed' }, ...q.fixed.map((f, i) => {
      const n = h('input', { class: 'field small cl-fx-name', type: 'text', value: f.name, placeholder: t('collect.fixed.name'), 'aria-label': t('collect.fixed.name') });
      const v = h('input', { class: 'field small cl-fx-value', type: 'text', value: f.value, placeholder: t('collect.fixed.value'), 'aria-label': t('collect.fixed.value'), spellcheck: 'false' });
      const rm = h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('action.remove'), html: icon('close') });
      n.addEventListener('input', () => { f.name = n.value; changed(true); });
      v.addEventListener('input', () => { f.value = v.value; changed(true); });
      rm.addEventListener('click', () => { q.fixed.splice(i, 1); drawLeft(); changed(true); });
      return h('div', { class: `cl-fx${errs[f.name] ? ' bad' : ''}` }, n, h('span', { class: 'muted', text: '=' }), v, rm);
    }));
    const addFx = h('button', { type: 'button', class: 'link-btn small cl-add-fx' }, iconEl('plus'), h('span', { text: t('collect.fixed.add') }));
    addFx.addEventListener('click', () => { q.fixed.push({ name: '', value: '' }); drawLeft(); left.querySelector('.cl-fx:last-child .cl-fx-name')?.focus(); });
    const fx = card('collect.fixed', fixed, addFx);
    fx.querySelector('.cl-card-t').after(h('p', { class: 'muted small cl-hint', text: t('collect.fixed.hint') }));

    // fetch now, and how often
    const busy = collectRunning();
    const go = h('button', { type: 'button', class: 'btn primary cl-go', disabled: busy && busy.id !== q.id ? true : null }, iconEl(busy?.id === q.id ? 'stop' : 'refresh'), h('span', { text: busy?.id === q.id ? t('collect.stop') : t('collect.go') }));
    go.addEventListener('click', () => (collectRunning()?.id === q.id ? stopQuery() : fetchNow()));
    const every = h('select', { class: 'field small cl-every', 'aria-label': t('collect.every') }, ...EVERY.map((x) => h('option', { value: x, selected: q.every === x ? true : null, text: t(`collect.every.${x}`) })));
    every.addEventListener('change', () => { q.every = every.value; changed(); drawQueries(); });
    const prog = progress ? h('p', { class: 'muted small cl-progress', role: 'status' }, iconEl('refresh', 'spin'), h('span', { text: t('collect.progress', progress) })) : null;
    const noFetch = !hasFetcher() ? h('p', { class: 'muted small cl-hint', text: t('collect.noFetcher') }) : null;
    left.replaceChildren(...[where, nameCard, what, fx, tryCard, h('div', { class: 'cl-go-row' }, go, every), prog, noFetch].filter(Boolean));
  }
  function varRow(v, i) {
    const name = h('input', { class: 'field small cl-var-name', type: 'text', value: v.name, placeholder: t('collect.var.name'), 'aria-label': t('collect.var.name') });
    const kind = h('select', { class: 'field small cl-var-kind', 'aria-label': t('collect.var.kind') }, ...KINDS.map((k) => h('option', { value: k, selected: v.kind === k ? true : null, text: t(`collect.kind.${k}`) })));
    const expr = h('input', { class: 'field small cl-var-expr', type: 'text', value: v.expr, placeholder: t('collect.var.auto'), 'aria-label': t('collect.var.expr'), spellcheck: 'false', autocapitalize: 'off' });
    const rm = h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('action.remove'), html: icon('close') });
    const bad = () => { const re = exprOf({ ...v, name: v.name || 'x' }); row.classList.toggle('bad', re instanceof Error); expr.title = re instanceof Error ? String(re.message) : ''; };
    name.addEventListener('input', () => { v.name = name.value; changed(); });
    kind.addEventListener('change', () => { v.kind = kind.value; changed(); });
    expr.addEventListener('input', () => { v.expr = expr.value; bad(); changed(); });
    rm.addEventListener('click', () => { q.vars.splice(i, 1); drawLeft(); changed(true); });
    const miss = q.result?.missing?.[v.name];
    const row = h('div', { class: 'cl-var', dataset: { i: String(i) } }, name, kind, rm, expr,
      miss ? h('span', { class: 'cl-var-miss small', text: t('collect.var.missing', { n: miss }) }) : null);
    bad();
    return row;
  }

  async function fetchNow() {
    const clean = cleanQuery(q);
    if (!clean.vars.length) { toast(t('collect.needVar'), 'error'); return; }
    if (!clean.where.pages.length && !clean.where.search) { toast(t('collect.needWhere'), 'error'); return; }
    progress = { done: 0, total: q.where.pages.length || q.where.max, host: '' };
    drawLeft();
    save.cancel();
    await saveNow();
    try {
      const plan = (x) => JSON.stringify({ ...cleanQuery(x), id: '', result: null, hidden: [] });
      const before = plan(q);
      const { id } = q;
      const got = await runQuery({ ...cleanQuery(q), id }, { onProgress: (p) => { progress = { done: p.done, total: p.total, host: hostOf(p.url) }; drawLeft(); } });
      // 0.56.1: what you typed meanwhile stays; deleted meanwhile, or another one open now: nothing comes back
      if (!got || q.id !== id) { progress = null; drawAll(); return; }
      if (plan(q) === before) q = got; else { q = { ...q, result: got.result, hidden: got.hidden }; save(); }
      onOpen(q.id);
      const r = q.result;
      toast(r.rows.length ? t('collect.done', { n: r.rows.length, pages: r.pages }) : noneText(r), r.rows.length ? 'ok' : 'warn', 6000);
    } catch (e) {
      if (String(e?.message) === 'busy') toast(t('collect.busy'), 'info');
      else { console.warn(e); toast(t('collect.failed'), 'error', 5000); }
    }
    progress = null;
    drawAll();
  }

  // ---------------------------------------------------------------- middle: the result
  // 0.59.4: your query from an example that can find nothing any more: Loom offers to set it up again, it never does by itself
  function mendBox() {
    const mended = q.id && !progress ? mendExample(cleanQuery(q)) : null;
    if (!mended) return null;
    const better = !!mended.name.text && !q.name.text;   // it finds something, but not only the product
    const b = h('button', { type: 'button', class: 'btn small primary cl-mend-go', text: t(better ? 'collect.mend.better.go' : 'collect.mend.go') });
    b.addEventListener('click', () => { q = mended; drawAll(); fetchNow(); });
    const old = !better && visibleRows(q).length ? ` ${t('collect.mend.keep')}` : '';
    return h('div', { class: 'cl-mend', role: 'status' }, h('p', { class: 'small', text: t(better ? 'collect.mend.better' : 'collect.mend') + old }), b);
  }
  function drawResult() { drawRows(); mendAt.replaceChildren(...[mendBox()].filter(Boolean)); }
  function drawRows() {
    const r = q.result;
    const sw = h('div', { class: 'segmented small cl-view', role: 'group' }, ...['table', 'chart', 'cards'].map((v) => {
      const b = h('button', { type: 'button', class: view === v ? 'on' : '', 'aria-pressed': String(view === v), dataset: { view: v }, text: t(`collect.view.${v}`) });
      b.addEventListener('click', () => { view = v; drawResult(); });
      return b;
    }));
    const keep = h('button', { type: 'button', class: 'btn small cl-keep', disabled: r?.rows.length ? null : true }, iconEl('bookmark'), h('span', { text: t('collect.keep') }));
    keep.addEventListener('click', keepAsNote);
    const out = h('button', { type: 'button', class: 'btn small cl-export', disabled: r?.rows.length ? null : true }, iconEl('download'), h('span', { text: t('collect.export') }));   // 0.60.0
    out.addEventListener('click', () => exportData(cleanQuery(q)));
    const widget = h('button', { type: 'button', class: 'btn small cl-widget', disabled: q.id ? null : true }, iconEl('blocks'), h('span', { text: t('collect.widget') }));
    widget.addEventListener('click', toWidget);
    const nHidden = r ? r.rows.length - visibleRows(q).length : 0;
    if (!nHidden) showHidden = false;   // nothing hidden any more: the next hiding hides again
    const hiddenBtn = nHidden ? h('button', { type: 'button', class: `link-btn small cl-hidden-toggle${showHidden ? ' on' : ''}`, text: showHidden ? t('collect.hidden.hide') : t('collect.hidden.show', { n: nHidden }) }) : null;
    hiddenBtn?.addEventListener('click', () => { showHidden = !showHidden; drawResult(); });
    const bar = h('div', { class: 'cl-bar' }, sw, hiddenBtn, h('span', { class: 'grow' }), out, keep, widget);
    if (!r) { mid.replaceChildren(bar, h('div', { class: 'cl-empty' }, iconEl('vars', 'tile'), h('p', { text: t('collect.empty') }), h('p', { class: 'muted small', text: t('collect.example') }))); return; }
    if (!r.rows.length) { mid.replaceChildren(bar, h('div', { class: 'cl-empty' }, h('p', { text: noneText(r) })), leftBox(r), errorsLine(r)); return; }
    if (!visibleRows(q).length && !showHidden) { mid.replaceChildren(bar, h('div', { class: 'cl-empty' }, h('p', { text: t('collect.hidden.all') }))); return; }
    const body = view === 'chart' ? chart() : view === 'cards' ? cards() : table();
    mid.replaceChildren(bar, body, leftBox(r), errorsLine(r));
  }
  // 0.59.4: no page answered: the reason, not "check the expressions"
  const errText = (code) => (t(`collect.err.${code}`) === `collect.err.${code}` ? code : t(`collect.err.${code}`));
  const noneText = (r) => (!r.pages && r.errors.length ? t('collect.unread', { why: errText(r.errors[0].code) }) : t(leftOut(r).length ? 'collect.left.none' : 'collect.none', { pages: r.pages }));
  // 0.60.x: the pages whose price Loom does not count, each with the reason; take one all the same, or never fetch it again
  let leftOpen = false;
  function leftBox(r) {
    const list = leftOut(r).filter((e) => !(q.hidden || []).includes(e.url));
    if (!list.length) return h('span');
    const box = h('details', { class: 'cl-left-out small', open: leftOpen || !r.rows.length ? true : null }, h('summary', { text: t('collect.left', { n: list.length }) }), h('ul', {}, ...list.map((e) => {
      const act = (cls, key, run) => { const b = h('button', { type: 'button', class: `link-btn small ${cls}`, text: t(key) }); b.addEventListener('click', async () => { const next = await run(); if (next) { q.take = next.take; q.hidden = next.hidden; q.result = next.result; drawResult(); drawLoom(); } }); return b; };
      return h('li', {}, h('div', { class: 'cl-lo-t' }, h('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', text: hostOf(e.url) }), e.read?.price ? h('span', { class: 'cl-lo-p', text: cash(e.read.price, e.read.cur) }) : null, h('span', { class: 'cl-lo-why', text: t(`collect.left.${e.code}`) })),
        e.read?.name ? h('div', { class: 'muted cl-lo-n', text: e.read.name }) : null,
        h('div', { class: 'cl-lo-acts' }, e.read?.price && q.id ? act('cl-lo-take', 'collect.left.take', () => takePage(q.id, e.url)) : null, q.id ? act('cl-lo-drop', 'collect.left.drop', () => dropPage(q.id, e.url)) : null));
    })));
    box.addEventListener('toggle', () => { leftOpen = box.open; });
    return box;
  }
  const unread = (r) => r.errors.filter((e) => !LEFT.includes(e.code));
  const errorsLine = (r) => (unread(r).length ? h('details', { class: 'cl-errors small' }, h('summary', { text: t('collect.errors', { n: unread(r).length }) }), h('ul', {}, ...unread(r).slice(0, 20).map((e) => h('li', { class: 'muted', text: [hostOf(e.url), errText(e.code)].filter(Boolean).join(' · ') })))) : h('span'));

  // the rows to show with their index in the result (hidden ones only while you look at them)
  const shown = () => q.result.rows.map((row, i) => [row, i]).filter(([row]) => showHidden || !isHidden(q, row));
  // hide (stays away, also later) and delete (this row now, with Undo)
  function rowActions(row, i) {
    const hidden = isHidden(q, row);
    const hide = h('button', { type: 'button', class: 'icon-btn small cl-hide', title: t(hidden ? 'collect.unhide' : 'collect.hide'), 'aria-label': t(hidden ? 'collect.unhide' : 'collect.hide'), html: icon(hidden ? 'undo' : 'eye-off') });
    hide.addEventListener('click', async () => {
      const next = await hideRow(q.id, row, !hidden);
      if (!next) return;
      q.hidden = next.hidden; drawResult(); drawLoom();
      if (!hidden) toast(t('collect.hidden.done', { name: label(row) }), 'ok', 5000, { label: t('delete.undo'), run: async () => { const back = await hideRow(q.id, row, false); if (back) { q.hidden = back.hidden; drawResult(); drawLoom(); } } });
    });
    const del = h('button', { type: 'button', class: 'icon-btn small cl-del-row', title: t('collect.deleteRow'), 'aria-label': t('collect.deleteRow'), html: icon('trash') });
    del.addEventListener('click', async () => {
      const out = await deleteRow(q.id, i);
      if (!out) return;
      q.result = out.q.result; drawResult(); drawLoom();
      toast(t('collect.deleted', { name: label(row) }), 'ok', 6000, { label: t('delete.undo'), run: async () => { const back = await restoreRow(q.id, out.index, out.gone); if (back) { q.result = back.result; drawResult(); drawLoom(); } } });
    });
    return h('span', { class: 'cl-row-acts' }, hide, del);
  }
  const label = (row) => { const l = q.vars.find((v) => v.kind === 'text')?.name; return String((l && row.values[l]) || row.title || hostOf(row.page)).slice(0, 60); };

  function table() {
    const c = cols(q);
    const hist = q.rows === 'history';
    // a history: the newest first, with its time
    const order = shown();
    if (hist) order.reverse();
    const odd = oddRows(q);
    const priceName = q.vars.find((v) => v.kind === 'price')?.name;
    const allOk = visibleRows(q).every((r) => r.ok);
    const all = h('button', { type: 'button', class: 'link-btn small cl-ok-all', text: allOk ? t('collect.ok.allDone') : t('collect.ok.all'), disabled: allOk ? true : null });
    all.addEventListener('click', async () => { const next = await confirmRows(q.id, -1, true); if (next) { q.result = next.result; drawResult(); drawLoom(); } });
    const told = order.some(([row]) => row.read);   // prices with what they were read from: on the iPhone a row becomes a small block
    const tbl = h('table', { class: `cl-table${told ? ' cl-told' : ''}` },
      h('thead', {}, h('tr', {}, hist ? h('th', { text: t('collect.when') }) : null, ...c.map((x) => h('th', { class: x.fixed ? 'fx' : '', text: x.name })), h('th', { text: t('collect.page') }), h('th', {}, all))),
      h('tbody', {}, ...order.map(([row, i]) => {
        const ok = h('button', { type: 'button', class: `icon-btn small cl-ok${row.ok ? ' on' : ''}`, 'aria-pressed': String(row.ok), title: t(row.ok ? 'collect.ok.done' : 'collect.ok.one'), 'aria-label': t(row.ok ? 'collect.ok.done' : 'collect.ok.one'), html: icon('check') });
        ok.addEventListener('click', async () => { const next = await confirmRows(q.id, i, !row.ok); if (next) { q.result = next.result; drawResult(); drawLoom(); } });
        return h('tr', { class: `${row.ok ? 'ok' : 'unchecked'}${isHidden(q, row) ? ' is-hidden' : ''}` }, hist ? h('td', { class: 'cl-when', text: when(row.at) }) : null, ...c.map((x) => h('td', { class: `${x.fixed ? 'fx' : ''}${row.values[x.name] == null ? ' none' : ''}${x.name === priceName ? ' cl-price' : ''}`, dataset: { l: x.name }, text: fmt(row.values[x.name], x.kind) }, x.name === priceName ? oddChip(odd.get(row)) : null)),
          h('td', { class: 'cl-page' }, h('a', { href: row.page, target: '_blank', rel: 'noopener noreferrer', text: hostOf(row.page), title: row.title }), readLine(row.read)), h('td', { class: 'cl-acts' }, ok, rowActions(row, i)));
      })));
    return h('div', { class: 'cl-table-wrap' }, tbl, h('p', { class: 'muted small cl-unchecked', text: t('collect.unchecked') }));
  }

  // a chart with its row of choices; a finger or the mouse on it reads the values (chart-touch.js)
  const TONES = ['light', 'accent', 'blue', 'ok', 'warn', 'danger'];   // the colours of .cl-time .series in styles.css
  function readable(svg, near, ...row) {
    const box = h('div', { class: 'cl-chart-box' }, h('div', { class: 'cl-row small' }, ...row), svg);
    if (near) readout(svg, box, near);
    return box;
  }
  // a scatter of two numeric columns: each row a point with its first text value as name
  function chart() {
    const nc = numericCols(q);
    if (nc.length < 1) return h('p', { class: 'muted cl-empty', text: t('collect.chart.none') });
    if (q.rows === 'history') return timeChart(nc);
    if (!nc.some((c) => c.name === chartX)) chartX = nc[0].name;
    if (!nc.some((c) => c.name === chartY)) chartY = (nc[1] || nc[0]).name;
    const pick = (val, set) => { const s = h('select', { class: 'field small' }, ...nc.map((c) => h('option', { value: c.name, selected: c.name === val ? true : null, text: c.name }))); s.addEventListener('change', () => { set(s.value); drawResult(); }); return s; };
    const label = q.vars.find((v) => v.kind === 'text')?.name;
    const pts = visibleRows(q).map((r) => ({ x: r.values[chartX], y: r.values[chartY], name: label ? r.values[label] : hostOf(r.page), ok: r.ok })).filter((p) => typeof p.x === 'number' && typeof p.y === 'number');
    const W = 560; const H = 300; const P = 44;
    const ns = 'http://www.w3.org/2000/svg';
    const el = (n, a = {}, text = '') => { const e = document.createElementNS(ns, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text) e.textContent = text; return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cl-chart', role: 'img', 'aria-label': `${chartY} / ${chartX}` });
    let near = null;
    if (pts.length) {
      const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)]; const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
      const sx = (v) => P + ((v - x0) / (x1 - x0 || 1)) * (W - 2 * P); const sy = (v) => H - P - ((v - y0) / (y1 - y0 || 1)) * (H - 2 * P);
      svg.append(el('line', { x1: P, y1: H - P, x2: W - P, y2: H - P, class: 'axis' }), el('line', { x1: P, y1: P, x2: P, y2: H - P, class: 'axis' }),
        el('text', { x: P, y: H - P + 18, class: 'tick' }, fmt(x0)), el('text', { x: W - P, y: H - P + 18, class: 'tick end' }, fmt(x1)),
        el('text', { x: P - 6, y: H - P, class: 'tick end' }, fmt(y0)), el('text', { x: P - 6, y: P + 4, class: 'tick end' }, fmt(y1)),
        el('text', { x: W / 2, y: H - 6, class: 'lab' }, chartX), el('text', { x: 10, y: P - 14, class: 'lab start' }, chartY));
      for (const p of pts) {
        const g = el('g', { class: `pt${p.ok ? ' ok' : ''}` });
        g.append(el('circle', { cx: sx(p.x).toFixed(1), cy: sy(p.y).toFixed(1), r: 5 }), el('text', { x: (sx(p.x) + 8).toFixed(1), y: (sy(p.y) - 7).toFixed(1), class: 'name' }, String(p.name ?? '').slice(0, 22)));
        svg.append(g);
      }
      near = (x, y) => {
        const p = pts.reduce((a, b) => (Math.hypot(sx(b.x) - x, sy(b.y) - y) < Math.hypot(sx(a.x) - x, sy(a.y) - y) ? b : a));
        const at = { x: sx(p.x), y: sy(p.y), colour: 'var(--light)' };
        return { x: null, label: String(p.name ?? ''), items: [{ ...at, name: chartX, value: fmt(p.x, kindOf(q, chartX)) }, ...(chartY === chartX ? [] : [{ ...at, name: chartY, value: fmt(p.y, kindOf(q, chartY)) }])] };
      };
    } else svg.append(el('text', { x: W / 2, y: H / 2, class: 'lab' }, t('collect.chart.empty')));
    return readable(svg, near, h('span', { class: 'muted', text: 'x' }), pick(chartX, (v) => { chartX = v; }), h('span', { class: 'muted', text: 'y' }), pick(chartY, (v) => { chartY = v; }));
  }

  // a history over time (0.37.4): x the time, y one value, a line for every page (a shop, a station)
  function timeChart(nc) {
    if (!nc.some((c) => c.name === chartY)) chartY = nc[0].name;
    const s = h('select', { class: 'field small' }, ...nc.map((c) => h('option', { value: c.name, selected: c.name === chartY ? true : null, text: c.name })));
    s.addEventListener('change', () => { chartY = s.value; drawResult(); });
    const pts = visibleRows(q).map((r) => ({ x: Date.parse(r.at || ''), y: r.values[chartY], page: r.page })).filter((p) => Number.isFinite(p.x) && typeof p.y === 'number');
    const W = 560; const H = 300; const P = 48;
    const ns = 'http://www.w3.org/2000/svg';
    const el = (n, a = {}, text = '') => { const e = document.createElementNS(ns, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text) e.textContent = text; return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cl-chart cl-time', role: 'img', 'aria-label': `${chartY} / ${t('collect.when')}` });
    const lines = new Map();
    let near = null;
    for (const p of pts) lines.set(p.page, [...(lines.get(p.page) || []), p]);
    if (pts.length) {
      const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)]; let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
      if (y0 === y1) { y0 -= 1; y1 += 1; }
      const sx = (v) => P + ((v - x0) / (x1 - x0 || 1)) * (W - 2 * P); const sy = (v) => H - P - ((v - y0) / (y1 - y0)) * (H - 2 * P);
      svg.append(el('line', { x1: P, y1: H - P, x2: W - P, y2: H - P, class: 'axis' }), el('line', { x1: P, y1: P, x2: P, y2: H - P, class: 'axis' }),
        el('text', { x: P, y: H - P + 18, class: 'tick' }, when(new Date(x0).toISOString())), el('text', { x: W - P, y: H - P + 18, class: 'tick end' }, when(new Date(x1).toISOString())),
        el('text', { x: P - 6, y: H - P, class: 'tick end' }, fmt(y0)), el('text', { x: P - 6, y: P + 4, class: 'tick end' }, fmt(y1)),
        el('text', { x: 10, y: P - 14, class: 'lab start' }, chartY));
      let k = 0;
      const used = [];   // the heights of the names so far: equal prices do not write over each other
      for (const [page, list] of lines) {
        const g = el('g', { class: `series s${k % 6}` });
        list.sort((a, b) => a.x - b.x);
        if (list.length > 1) g.append(el('polyline', { points: list.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' '), class: 'line' }));
        for (const p of list) g.append(el('circle', { cx: sx(p.x).toFixed(1), cy: sy(p.y).toFixed(1), r: list.length > 40 ? 2 : 3.5 }));
        const last = list[list.length - 1];
        let ly = sy(last.y) - 8;
        while (used.some((u) => Math.abs(u - ly) < 13)) ly -= 14;
        used.push(ly);
        g.append(el('text', { x: Math.max(P + 60, Math.min(W - 4, sx(last.x))).toFixed(1), y: ly.toFixed(1), class: 'name' }, `${hostOf(page)} ${fmt(last.y, kindOf(q, chartY))}`));
        svg.append(g);
        k++;
      }
      // the pages of one fetch stand at the same time; a page without a value then is left out
      near = (x) => {
        const at = pts.reduce((a, b) => (Math.abs(sx(b.x) - x) < Math.abs(sx(a.x) - x) ? b : a)).x;
        const items = [...lines].flatMap(([page, list], i) => list.filter((p) => p.x === at).map((p) => ({ x: sx(at), y: sy(p.y), name: lines.size > 1 ? hostOf(page) : '', value: fmt(p.y, kindOf(q, chartY)), colour: `var(--${TONES[i % 6]})` })));
        return { x: sx(at), top: P, bottom: H - P, label: when(new Date(at).toISOString()), items };
      };
    } else svg.append(el('text', { x: W / 2, y: H / 2, class: 'lab' }, t('collect.chart.empty')));
    const first = pts.length ? when(new Date(Math.min(...pts.map((p) => p.x))).toISOString()) : '';
    return readable(svg, near, h('span', { class: 'muted', text: 'y' }), s, h('span', { class: 'grow' }), pts.length ? h('span', { class: 'muted', text: t('collect.history.since', { n: new Set(pts.map((p) => p.x)).size, date: first }) }) : null);
  }

  // every row as a card; "Karte daraus" makes a card of your knowledge from it
  function cards() {
    const c = cols(q);
    const odd = oddRows(q);
    const priceName = q.vars.find((v) => v.kind === 'price')?.name;
    const label = q.vars.find((v) => v.kind === 'text')?.name;
    return h('div', { class: 'cl-cards' }, ...shown().map(([row, i]) => {
      const make = h('button', { type: 'button', class: 'btn small cl-card-make' }, iconEl('vars'), h('span', { text: t('research.cardFrom') }));
      make.addEventListener('click', () => cardFromRow(row));
      return h('article', { class: `cl-rowcard${row.ok ? ' ok' : ''}${isHidden(q, row) ? ' is-hidden' : ''}` },
        h('h4', { text: String((label && row.values[label]) || row.title || hostOf(row.page)) }),
        h('dl', {}, ...c.filter((x) => x.name !== label).flatMap((x) => [h('dt', { class: 'muted small', text: x.name }), h('dd', { text: fmt(row.values[x.name], x.kind) }, x.name === priceName ? oddChip(odd.get(row)) : null)])), readLine(row.read),
        h('div', { class: 'cl-row' }, h('a', { class: 'small muted', href: row.page, target: '_blank', rel: 'noopener noreferrer', text: hostOf(row.page) }), h('span', { class: 'grow' }), rowActions(row, i), make));
    }));
  }
  async function cardFromRow(row) {
    const label = q.vars.find((v) => v.kind === 'text')?.name;
    const lines = cols(q).map((x) => `- **${x.name}:** ${fmt(row.values[x.name], x.kind)}`).join('\n');
    const name = String((label && row.values[label]) || row.title || hostOf(row.page));
    const values = await cardDialog({ kind: 'term', title: name, text: `${name}\n\n${lines}`, workTitle: q.title });
    if (!values) return;
    try {
      await createCard({ ...values, section: '', work: { title: row.title || hostOf(row.page), url: row.page }, clipSlug: '' });
      toast(t('reader.card.made', { title: values.title }), 'ok');
    } catch { toast(t('reader.card.failed'), 'error', 5000); }
  }

  // 0.39.0: "Als Sammlung" goes into the archive (Collected data), one entry per query, with the pages as sources;
  // it also hangs on the project you work on, as the note did before
  async function keepAsNote() {
    try {
      const pages = [...new Set((q.result?.rows || []).filter((r) => !isHidden(q, r)).map((r) => r.page).filter(Boolean))];
      const r = await keepCollected({ id: q.id, title: q.title, table: `${tableMarkdown(q)}\n\n${t('collect.note.from', { date: (q.result?.fetched || '').slice(0, 10) })}`, pages, project: focusPath() || '' });
      toast(t(r.again ? 'collect.keptAgain' : 'collect.kept'), 'ok', 5000, { label: t('archive.open'), run: () => { location.hash = `#/n/${r.path}`; } });
    } catch (e) { console.warn(e); toast(t('create.failed'), 'error', 5000); }
  }
  async function toWidget() {
    if (!q.id) return;
    try {
      save.cancel(); await saveNow();
      if (!(await queryToStart(q))) return;
      q.widget = true;
      await saveQuery(q);
      drawResult(); drawQueries();
      toast(t('collect.widget.done'), 'ok', 5000, { label: t('nav.home'), run: () => { location.hash = '#/home'; } });
    } catch (e) { console.warn(e); toast(t('create.failed'), 'error', 5000); }
  }

  // ---------------------------------------------------------------- right: Loom counted along, your queries
  const loomBox = h('section', { class: 'cl-card cl-loom' });
  const listBox = h('section', { class: 'cl-card cl-list' });
  const noteBox = h('section', { class: 'cl-card cl-note small', text: t('collect.note') });
  right.append(loomBox, listBox, noteBox);
  function drawLoom() {
    const r = q.result ? { ...q.result, rows: visibleRows(q) } : null;
    const says = [];
    const chips = [];
    if (r?.rows.length) {
      const label = q.vars.find((v) => v.kind === 'text')?.name;
      const name = (row) => String((label && row.values[label]) || hostOf(row.page));
      const price = q.vars.find((v) => v.kind === 'price') || q.fixed[q.fixed.length - 1];
      const hist = q.rows === 'history';
      if (hist) {
        // 0.37.4: a history: the latest value, how it moved since the first, and its low with the date
        const col = (price || q.vars.find((v) => v.kind === 'number'))?.name;
        const pts = col ? r.rows.filter((x) => typeof x.values[col] === 'number' && x.at) : [];
        if (pts.length) {
          const lastAt = pts[pts.length - 1].at;
          const latest = pts.filter((x) => x.at === lastAt);
          const now = latest.reduce((a, b) => (b.values[col] < a.values[col] ? b : a));
          const first = pts.filter((x) => x.at === pts[0].at).reduce((a, b) => (b.values[col] < a.values[col] ? b : a));
          const low = pts.reduce((a, b) => (b.values[col] < a.values[col] ? b : a));
          says.push(t('collect.loom.now', { col, value: fmt(now.values[col], kindOf(q, col)), name: name(now) }));
          if (pts[0].at !== lastAt) {
            const d = now.values[col] - first.values[col];
            says.push(d === 0 ? t('collect.loom.same', { date: when(first.at) }) : t(d < 0 ? 'collect.loom.down' : 'collect.loom.up', { diff: fmt(Math.abs(Math.round(d * 100) / 100), kindOf(q, col)), date: when(first.at) }));
            says.push(t('collect.loom.lowest', { value: fmt(low.values[col], kindOf(q, col)), date: when(low.at), name: name(low) }));
          } else says.push(t('collect.loom.grows'));
        }
      } else if (price) {
        const odd = oddRows(q); const withP = r.rows.filter((x) => typeof x.values[price.name] === 'number' && !odd.has(x) && !x.read?.out);
        if (withP.length > 1) { const best = withP.reduce((a, b) => (b.values[price.name] < a.values[price.name] ? b : a)); says.push(t('collect.loom.low', { name: name(best), col: price.name, value: fmt(best.values[price.name], price.kind) })); }
        if (odd.size) says.push(t('collect.loom.odd', { n: odd.size }));
      }
      const miss = Object.entries(r.missing || {}).filter(([, n]) => n > 0);
      if (miss.length) {
        const [col, n] = miss.sort((a, b) => b[1] - a[1])[0];
        says.push(t('collect.loom.missing', { n, col }));
        chips.push({ label: t('collect.loom.fix', { col }), run: () => { const i = q.vars.findIndex((v) => v.name === col); const input = left.querySelector(`.cl-var[data-i="${i}"] .cl-var-expr`); input?.focus(); input?.scrollIntoView({ block: 'center' }); } });
      }
      const open = r.rows.filter((x) => !x.ok).length;
      if (open && !hist) says.push(t('collect.loom.open', { n: open }));
    } else says.push(t('collect.loom.idle'));
    loomBox.replaceChildren(h('div', { class: 'cl-loom-head small' }, h('span', { text: 'Loom' }), h('span', { class: 'cl-loom-state', text: t('collect.loom.state') })),
      h('p', { class: 'cl-loom-say', text: says.join(' ') }),
      ...chips.map((c) => { const b = h('button', { type: 'button', class: 'loom-chip cl-loom-chip', text: c.label }); b.addEventListener('click', c.run); return b; }));
  }
  async function drawQueries() {
    const list = await listQueries();
    const row = (x) => {
      const b = h('button', { type: 'button', class: `cl-q${x.id === q.id ? ' on' : ''}`, dataset: { id: x.id } }, h('span', { class: 'cl-q-t', text: x.title || x.id }),
        h('span', { class: 'muted small', text: [x.id === q.id ? t('collect.q.now') : x.result ? ago(x.result.fetched) : '', x.every !== 'off' ? t(`collect.every.${x.every}`) : '', x.widget ? t('collect.q.widget') : ''].filter(Boolean).join(' · ') }));
      b.addEventListener('click', () => open(x.id));
      return b;
    };
    const fresh = h('button', { type: 'button', class: 'link-btn small cl-new' }, iconEl('plus'), h('span', { text: t('collect.new') }));
    fresh.addEventListener('click', () => { q = emptyQuery(); view = 'table'; onOpen(''); drawAll(); left.querySelector('.cl-add-page')?.focus(); });
    const del = q.id ? h('button', { type: 'button', class: 'link-btn small cl-del', text: t('collect.delete') }) : null;
    del?.addEventListener('click', async () => {
      if (!(await confirmDialog(t('collect.delete'), t('collect.delete.confirm', { title: q.title }), { okLabel: t('delete.ok'), danger: true }))) return;
      await removeQuery(q.id); q = emptyQuery(); onOpen(''); drawAll();
    });
    listBox.replaceChildren(h('div', { class: 'cl-list-head small' }, h('span', { text: t('collect.queries') }), fresh),
      ...(list.length ? list.map(row) : [h('p', { class: 'muted small', text: t('collect.queries.none') })]),
      list.some((x) => x.result) ? h('button', { type: 'button', class: 'link-btn small cl-export-all', onclick: () => exportData(null) }, iconEl('download'), h('span', { text: t('collect.export.all') })) : h('span'), del || h('span'));
  }
  async function open(qid, again = false) {
    const x = (await listQueries()).find((y) => y.id === qid);
    if (!x) return;
    q = JSON.parse(JSON.stringify(x));
    onOpen(q.id);
    drawAll();
    // 0.59.4: a tap on an example whose query has nothing to show fetches again
    if (again && !mendExample(q) && !visibleRows(q).length && !collectRunning()) fetchNow();
  }

  // 0.59.0: fuel prices have a window of their own; your queries stay below it
  let fuelEl = null;
  function drawFuel() {
    fuelEl = fuelView(q, { onOpen: (qid) => { q.id = qid; onOpen(qid); drawQueries(); }, onCopy: (next) => { q = { ...cleanQuery(next), id: '' }; onOpen(''); drawAll(); } });
    root.replaceChildren(fuelEl, listBox);
    drawQueries();
  }
  function drawAll() {
    if (q.fuel) { drawFuel(); return; }
    if (fuelEl) { fuelEl = null; loomBox.after(listBox); root.replaceChildren(head, body); }
    drawHead(); drawLeft(); drawResult(); drawLoom(); drawQueries();
  }
  const stop = onQueries(() => { if (!root.isConnected) { stop(); return; } if (!progress) drawQueries(); });
  drawAll();
  if (id) open(id).then(() => { if (fetch && q.id === id && hasFetcher() && !collectRunning()) fetchNow(); });
  else if (preset && !q.fuel) {
    // an example: the same query again opens it, else it is kept and fetched once
    listQueries().then((list) => {
      const there = list.find((x) => x.title === q.title);
      if (there) { open(there.id, true); return; }
      saveNow().then(() => { if (q.id) fetchNow(); });
    });
  }
  return root;
}
