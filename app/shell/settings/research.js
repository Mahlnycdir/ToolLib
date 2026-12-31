// Settings › Research and Mac helper: the fetcher (Cloudflare worker), the Mac helper at home, API keys, which
// paper sources are asked and what the search learns from.
import { h, toast } from '../../services/ui.js';
import { t, getLang } from '../../i18n/i18n.js';
import { loadPref, savePref } from '../../services/prefs.js';
import { helperState, researchSettings, saveResearchSetting, setSourceOn, sourceOn, testResearch } from '../../services/research.js';
import { SOURCE_LIST } from '../../services/source-list.js';
import { errorText } from '../research-view.js';
import { crawlDefaults } from '../../services/crawl.js';
import { learnOn, setLearnOn } from '../../services/learn.js';
import { iconEl, secretField } from './parts.js';
import { addressSpace } from '../../services/helper-link.js';

// Research (0.14.0): your fetcher for the sites the browser may not read directly, the free keys, the sources.
// One field of the research settings, saved when it loses the focus; secret ones get a "Show" button.
function researchField(s, key, label, attrs, hint, link) {
  const input = h('input', { class: 'field', id: `research-${key}`, value: s[key] || '', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...attrs });
  input.addEventListener('change', () => saveResearchSetting(key, input.value));
  const hintEl = hint ? h('span', { class: 'field-hint' }, h('span', { text: hint }), link ? ' ' : null,
    link ? h('a', { href: link.href, target: '_blank', rel: 'noopener noreferrer', text: link.text }) : null) : null;
  const row = h('label', { class: 'set-field', for: `research-${key}` }, h('span', { class: 'field-label', text: label }), input, hintEl);
  return { input, row: attrs.type === 'password' ? secretField(row) : row };
}

// The lines of a connection test: ok, warning, failure, still running.
function testLines() {
  const result = h('ul', { class: 'checks', role: 'status' });
  const line = (l) => h('li', { class: `check ${l.status}` },
    iconEl({ ok: 'check', warn: 'warn', fail: 'close', info: 'info', busy: 'refresh' }[l.status] || 'info', l.status === 'busy' ? 'spin' : ''),
    h('span', { text: l.key.startsWith('research.err.') ? `${l.vars.name}: ${errorText(l.vars.id, l.key.slice(13), l.vars.status)}` : t(l.key, l.vars) }));
  return { result, show: (lines) => result.replaceChildren(...lines.map(line)) };
}
function testButton(fields, run) {
  const test = h('button', { type: 'button', class: 'btn' }, iconEl('link'), h('span', { text: t('settings.sync.test') }));
  test.addEventListener('click', async () => {
    for (const f of fields) saveResearchSetting(f.input.id.replace('research-', ''), f.input.value);
    test.disabled = true;
    try { await run(); } finally { test.disabled = false; }
  });
  return test;
}

// Settings › Research: the fetcher (a Cloudflare worker that fetches pages for the browser) and the API keys.
export function researchCard() {
  const s = researchSettings();
  const worker = researchField(s, 'worker', t('settings.research.worker'), { type: 'url', placeholder: 'https://toollib-fetch.yourname.workers.dev', inputmode: 'url' }, t('settings.research.worker.hint'));
  const token = researchField(s, 'token', t('settings.research.token'), { type: 'password', autocomplete: 'off' }, t('settings.research.token.hint'));
  const oa = researchField(s, 'openalexKey', t('settings.research.openalex'), { type: 'password', autocomplete: 'off' }, t('settings.research.openalex.hint'), { href: 'https://openalex.org/settings/api', text: 'openalex.org/settings/api' });
  const s2 = researchField(s, 's2Key', t('settings.research.s2'), { type: 'password', autocomplete: 'off' }, t('settings.research.s2.hint'), { href: 'https://www.semanticscholar.org/product/api', text: 'semanticscholar.org/product/api' });
  const tank = researchField(s, 'tankKey', t('settings.research.tank'), { type: 'password', autocomplete: 'off' }, t('settings.research.tank.hint'), { href: 'https://onboarding.tankerkoenig.de/', text: 'onboarding.tankerkoenig.de' });
  const lines = testLines();
  const test = testButton([worker, token, oa, s2, tank], () => testResearch(lines.show));
  return h('section', { class: 'card', id: 'settings-research' },
    h('h2', { text: t('settings.research') }),
    h('p', { class: 'muted', text: t('settings.research.hint') }),
    worker.row, token.row,
    h('h3', { class: 'set-sub', text: t('settings.research.keys') }),
    oa.row, s2.row, tank.row,
    h('div', { class: 'btn-row' }, test), lines.result);
}

// Settings › Mac helper (0.14.4, own page since 0.25.0): your Mac at home fetches pages with JavaScript, keeps the
// PDF folder, searches the web (SearXNG) and reads handwriting. Its address and token come from `install.sh`.
export function helperCard() {
  const s = researchSettings();
  const helper = researchField(s, 'helper', t('settings.research.helper'), { type: 'url', placeholder: 'https://localhost:8413', inputmode: 'url' }, t('settings.research.helper.hint'));
  const helperToken = researchField(s, 'helperToken', t('settings.research.helperToken'), { type: 'password', autocomplete: 'off' }, t('settings.research.helperToken.hint'));
  // the address in a tab of its own (0.19.0): a short answer with "error" means helper and certificate are fine
  const tryTab = h('button', { type: 'button', class: 'btn small', text: t('settings.research.helperTab') });
  tryTab.addEventListener('click', () => {
    const v = helper.input.value.trim().replace(/\/+$/, '');
    if (/^https:\/\/[^\s/]+$/.test(v)) window.open(`${v}/ping`, '_blank', 'noopener');
    else toast(t('settings.research.helperTabBad'), 'error');
  });
  const addrRow = h('div', { class: 'row-input' });
  helper.input.before(addrRow);
  addrRow.append(helper.input, tryTab);
  const lines = testLines();
  // Trust once and for all: going on past the certificate warning only holds for a while, then the warning is back.
  // Shown wherever the helper is another device, also while it answers: after such a warning everything looks fine.
  const trust = h('details', { class: 'helper-trust', id: 'helper-trust' }, h('summary', { text: t('helper.trust.title') }),
    h('p', { class: 'muted small', text: t('helper.trust.why') }),
    h('ol', {}, ...[1, 2, 3, 4].map((n) => h('li', { text: t(`helper.trust.${n}`) }))));
  const drawTrust = () => { trust.hidden = !helper.input.value.trim() || addressSpace(helper.input.value.trim()) === 'loopback'; };
  helper.input.addEventListener('input', drawTrust);
  drawTrust();
  const test = testButton([helper, helperToken], async () => {
    await testResearch(lines.show, { only: 'helper' });
    if (helperState().why === 'refused') trust.open = true;
  });
  return h('section', { class: 'card', id: 'settings-helper' },
    h('h2', { text: t('settings.research.helperTitle') }),
    h('p', { class: 'muted', text: t('settings.research.helperIntro') }),
    helper.row, helperToken.row,
    h('div', { class: 'btn-row' }, test), lines.result, trust);
}

// One list of all sources (0.57.0): a row per source, a tick for "Learn" and one for "Papers"; no box where it has
// nothing to give. Below, what a run through a website starts with.
function sourceList() {
  const s = researchSettings();
  const lang = getLang();
  const cell = (row, mode) => {
    const src = row[mode];
    if (!src) return h('span', { class: 'rsrc-cell' });
    const learn = mode === 'learn';
    const box = h('input', { type: 'checkbox', id: `${learn ? 'learn' : 'research'}-src-${src}`, 'aria-label': `${row.name}: ${t(`research.mode.${mode}`)}`, checked: (learn ? learnOn(src) : sourceOn(src, s)) ? true : null });
    box.addEventListener('change', () => (learn ? setLearnOn : setSourceOn)(src, box.checked));
    return h('label', { class: 'rsrc-cell' }, box);
  };
  const via = { fetcher: 'settings.research.viaWorker', helper: 'settings.learn.helper' };
  return h('div', { class: 'rsrc-list' }, ...SOURCE_LIST.map((g) => h('section', { 'aria-label': t(`sources.${g.id}`) },
    h('div', { class: 'rsrc-row rsrc-head' }, h('h3', { text: t(`sources.${g.id}`) }), ...['learn', 'papers'].map((m) => h('span', { class: 'rsrc-col', text: t(`research.mode.${m}`) }))),
    ...g.rows.map((r) => h('div', { class: 'rsrc-row' },
      h('span', { class: 'rsrc-name' }, h('strong', { text: r.name }), h('span', { class: 'muted small', text: `${r.what[lang] || r.what.en}${r.via ? ` · ${t(via[r.via])}` : ''}` })),
      cell(r, 'learn'), cell(r, 'papers'))))));
}
function startMode() {
  const mode = loadPref('research.mode', 'learn');
  const seg = h('div', { class: 'segmented', role: 'group', 'aria-label': t('settings.learn.mode') });
  for (const m of ['learn', 'papers']) seg.append(h('button', { type: 'button', class: m === mode ? 'on' : '', 'aria-pressed': String(m === mode), text: t(`research.mode.${m}`), onclick: (e) => { savePref('research.mode', m); for (const b of seg.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } } }));
  return h('div', { class: 'set-field' }, h('span', { class: 'field-label', text: t('settings.learn.mode') }), seg);
}
export function researchSourcesCard() {
  // going through a website (0.14.3): what a new run starts with
  const cd = crawlDefaults();
  const crawlNum = (key, label, value, attrs, hint) => {
    const input = h('input', { class: 'field', type: 'number', id: `crawl-set-${key}`, value: String(value), ...attrs });
    input.addEventListener('change', () => { const n = Number(input.value); if (Number.isFinite(n)) savePref(`crawl.${key}`, key === 'gap' ? Math.max(0.5, n) : n); input.value = String(crawlDefaults()[key]); });
    return h('label', { class: 'set-field', for: `crawl-set-${key}` }, h('span', { class: 'field-label', text: label }), input, h('span', { class: 'field-hint', text: hint }));
  };
  const pdfs = h('label', { class: 'set-check' }, h('input', { type: 'checkbox', id: 'crawl-set-pdfs', checked: cd.pdfs ? true : null }),
    h('span', {}, h('b', { text: t('crawl.pdfs') }), h('span', { class: 'field-hint', text: t('crawl.pdfs.hint') })));
  pdfs.firstChild.addEventListener('change', (e) => savePref('crawl.pdfs', e.target.checked));
  return h('section', { class: 'card', id: 'settings-research-sources' },
    h('h2', { text: t('settings.research.sources') }), h('p', { class: 'muted small', text: t('settings.research.sources.hint') }), startMode(), sourceList(),
    h('h3', { class: 'set-sub', text: t('settings.crawl') }),
    h('p', { class: 'muted small', text: t('settings.crawl.hint') }),
    h('div', { class: 'cr-row' }, crawlNum('depth', t('crawl.depth'), cd.depth, { min: '0', max: '10', step: '1' }, t('crawl.depth.hint')),
      crawlNum('max', t('crawl.max'), cd.max, { min: '1', max: '5000', step: '1' }, t('crawl.max.hint'))),
    crawlNum('gap', t('settings.crawl.gap'), cd.gap, { min: '0.5', max: '120', step: '0.5' }, t('settings.crawl.gap.hint')),
    pdfs);
}
