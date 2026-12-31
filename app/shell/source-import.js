// "Quellen einlesen" (0.56.0): a list of sources in, works you can cite out. You paste the list or choose a .bib file,
// Loom looks each one up (services/bib-in.js) and shows what it found; what is certain is ticked, the rest you decide.
// Nothing is made before the button at the end. The same dialog shows the sources Claude proposes.
//   openSourceImport({ text, entries, project, claude, why }) → null (closed) | 'drop' (a proposal) | { picks, project }
import { h, modal, toast, pickFiles } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { MAX, parseSources, lookUp, ownWork, haveWork } from '../services/bib-in.js';
import { formatRef, workOf } from '../services/cite.js';
import { nodeByPath } from '../services/search.js';
import { nodeHref } from './node-view.js';

const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });
const say = (w) => formatRef(workOf({ title: w.title, authors: w.authors, year: w.year, venue: w.venue, volume: w.volume, pages: w.pages, doi: w.ids.doi, arxiv: w.ids.arxiv, url: w.versions?.[0]?.url }), 'physics', { lang: getLang() });

export async function openSourceImport({ text = '', entries = null, project = '', claude = false, why = '' } = {}) {
  const stop = new AbortController();
  const rows = [];
  let step = entries ? 'find' : 'read';
  let go; let cancel;
  const area = h('textarea', { class: 'field si-text', rows: '9', spellcheck: 'false', placeholder: t('srcin.ph'), 'aria-label': t('srcin.text') });
  area.value = text;
  const file = h('button', { type: 'button', class: 'btn small si-file' }, iconEl('upload'), h('span', { text: t('srcin.file') }));
  const take = async (f) => { area.value = await f.text(); label(); };
  file.addEventListener('click', async () => { const [f] = await pickFiles({ accept: '.bib,.txt,.tex,.bbl,text/plain', multiple: false }); if (f) await take(f); });
  area.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  area.addEventListener('drop', async (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); await take(f); });
  const seen = h('span', { class: 'muted small si-count', 'aria-live': 'polite' });
  const list = h('div', { class: 'si-list' });
  const all = h('button', { type: 'button', class: 'loom-chip si-all' });
  const status = h('div', { class: 'si-status' }, seen, all);
  const over = h('p', { class: 'warn small si-over', hidden: true, 'aria-live': 'polite' });
  const read = h('div', { class: 'si-read' }, h('p', { class: 'muted small', text: t('srcin.what') }), area, over, h('div', { class: 'btn-row' }, file));
  const leaves = h('p', { class: 'cd-goes' }, iconEl('upload'), h('span', { text: t('srcin.goes') }));
  const body = h('div', { class: 'si' }, claude ? h('p', { class: 'ai-badge' }, iconEl('sparkle'), h('span', { text: t('claude.review.badge') })) : null, why ? h('p', { class: 'muted', text: why }) : null, read, leaves, status, list);

  const ticked = () => rows.filter((r) => r.on && r.pick);
  // what the button does now, and how far it is
  function label() {
    if (!go) return;
    const found = step === 'read' ? parseSources(area.value) : null;
    const n = found ? found.length : ticked().length;
    if (found) { over.hidden = !found.over; over.textContent = found.over ? t(found.over === 1 ? 'srcin.over1' : 'srcin.over', { n: found.over, max: MAX }) : ''; }
    go.disabled = !n;
    go.textContent = step === 'read' ? (n ? t(n === 1 ? 'srcin.find1' : 'srcin.find', { n }) : t('srcin.find0')) : n ? t(n === 1 ? 'srcin.make1' : 'srcin.make', { n }) : t('srcin.make0');
    read.hidden = step !== 'read'; status.hidden = list.hidden = step === 'read';
    if (step === 'read') return;
    const open = rows.filter((r) => r.state === 'busy').length;
    const maybe = rows.filter((r) => r.state === 'maybe').length;
    seen.textContent = open ? t('srcin.busy', { n: rows.length - open, all: rows.length }) : [t(rows.length === 1 ? 'srcin.n1' : 'srcin.n', { n: rows.length }), maybe ? t(maybe === 1 ? 'srcin.look1' : 'srcin.look', { n: maybe }) : ''].filter(Boolean).join(' · ');
    const can = rows.filter((r) => r.pick);
    all.hidden = can.length < 2;
    all.textContent = t(can.every((r) => r.on) ? 'srcin.none' : 'srcin.all');
  }
  all.addEventListener('click', () => { const can = rows.filter((r) => r.pick); const on = !can.every((r) => r.on); for (const r of can) { r.on = on; r.touched = true; r.draw(); } label(); });

  // one source of the list: what you gave, what was found, and which one it is
  function row(e) {
    const r = { e, state: 'busy', hits: [], pick: null, on: false, touched: false, el: h('div', { class: 'si-row' }) };
    const choose = (i) => {
      r.at = i;
      r.pick = i >= 0 ? r.hits[i].work : e.given || (e.doi || e.arxiv) ? ownWork(e) : null;
      r.have = r.pick ? haveWork(r.pick) : null;
    };
    r.settle = (res) => {
      r.hits = res.hits;
      choose(r.hits.length ? 0 : -1);
      r.state = r.have ? 'have' : r.hits.length ? (r.hits[0].sure ? 'sure' : 'maybe') : r.pick ? 'own' : res.state === 'away' ? 'away' : 'none';
      r.away = res.state === 'away';
      r.on = r.state === 'sure' || (r.state === 'have' && !!project && !nodeByPath(project)?.links?.includes(r.have.slug));
      // a number nobody knows could be a slip: you decide
      if (r.state === 'own') r.on = e.given && !e.doi && !e.arxiv;
      r.draw(); label();
    };
    r.draw = () => {
      const box = h('input', { type: 'checkbox', checked: r.on ? true : null, disabled: r.pick ? null : true, 'aria-label': r.pick?.title || e.raw });
      box.addEventListener('change', () => { r.on = box.checked; r.touched = true; label(); });
      const options = [...r.hits.map((x, i) => [i, say(x.work)]), ...(r.hits.length && e.given ? [[-1, `${t('srcin.asGiven')}: ${say(ownWork(e))}`]] : [])];
      const pick = options.length > 1 ? h('select', { class: 'field si-pick', 'aria-label': t('srcin.which') }, ...options.map(([i, s]) => h('option', { value: String(i), selected: i === r.at ? true : null, text: s }))) : null;
      pick?.addEventListener('change', () => { choose(Number(pick.value)); r.on = true; r.touched = true; r.state = r.have ? 'have' : 'chosen'; r.draw(); label(); });
      const key = r.away && r.state === 'own' ? 'srcin.s.awayOwn' : `srcin.s.${r.state}`;
      r.el.dataset.state = r.state;
      r.el.replaceChildren(box, h('div', { class: 'si-main' },
        h('p', { class: 'si-ref', text: r.pick ? say(r.pick) : e.title || e.raw, onclick: () => box.click() }),
        r.state === 'maybe' || (r.pick && !e.given && r.state !== 'busy') ? h('p', { class: 'muted small si-raw', text: `${t('srcin.yours')} ${e.title ? say(ownWork(e)) : e.raw}` }) : null,
        h('div', { class: 'si-meta' }, h('span', { class: `chip small si-state ${r.state}`, text: t(key) }), r.have ? h('a', { class: 'small', href: nodeHref(r.have.path), target: '_blank', text: `[@${r.have.slug}]` }) : null, e.key ? h('code', { class: 'small', text: e.key }) : null), pick));
    };
    r.draw();
    return r;
  }
  async function find(found) {
    step = 'find';
    rows.push(...found.map(row));
    list.replaceChildren(...rows.map((r) => r.el));
    label();
    let next = 0;
    const work = async () => {
      while (next < rows.length && !stop.signal.aborted) {
        const r = rows[next++];
        let res;
        try { res = await lookUp(r.e, { signal: stop.signal }); } catch (err) { if (stop.signal.aborted) return; console.warn('lookup', err); res = { state: 'away', hits: [] }; }
        if (stop.signal.aborted) return;
        r.settle(res);
      }
    };
    await Promise.all([work(), work(), work()]);
  }

  const v = await modal({
    title: t(claude ? 'srcin.titleClaude' : 'srcin.title'), wide: true, body,
    actions: [{ label: t(claude ? 'claude.drop' : 'action.cancel'), value: claude ? 'drop' : null }, { label: ' ', kind: 'primary', value: () => {
      if (step === 'read') { const found = parseSources(area.value); if (found.length) find(found); return undefined; }
      return ticked().length ? 'take' : undefined;
    } }],
    onOpen: (content) => {
      [cancel, go] = content.parentElement.querySelectorAll('.modal-actions .btn');
      cancel.classList.add('si-cancel'); go.classList.add('si-go');
      area.addEventListener('input', label);
      label();
      if (entries) find(entries); else if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) area.focus();
    },
  });
  stop.abort();
  return v === 'take' ? { picks: ticked().map((r) => ({ work: r.pick, key: r.e.key })), project } : v;
}

// what came of it, in one line
export function sayKept(r) {
  const n = r.made.length;
  const parts = [n || !r.had.length ? t(n === 1 ? 'srcin.done1' : 'srcin.done', { n }) : '', r.had.length ? t(r.had.length === 1 ? 'srcin.had1' : 'srcin.had', { n: r.had.length }) : '', r.failed ? t(r.failed === 1 ? 'srcin.failed1' : 'srcin.failed', { n: r.failed }) : ''];
  toast(parts.filter(Boolean).join(' · '), r.failed ? 'error' : 'ok', 6000);
}
