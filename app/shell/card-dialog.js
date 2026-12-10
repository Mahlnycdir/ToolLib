// The card window (0.14.1.2, shared since 0.14.2): kind, title, topic, text and language, filled in from what you
// selected, or empty for a card from a whole work. Used by the reader, the research window and the node of a clip.
import { h, loadPref, modal, savePref, toast } from '../services/ui.js';
import { getLang, t } from '../i18n/i18n.js';
import { CARD_KINDS, createCard, guessKind, guessLang, guessTitle, knownTopics } from '../services/reader-cards.js';
import { keepWork } from '../services/research-store.js';
import { photoButton, imageLine } from './photo.js';
import { renderMarkdown } from './markdown.js';
import { aiFieldsForm } from './ai-fields.js';
import { CALC_KINDS } from './formulary.js';
import { pickNode } from './link-ui.js';
import { nodeBySlug } from '../services/search.js';
import { focusProject, loadProject, sectionsOf, stationOf } from '../services/projects.js';
import { loadArchive, nameOf, target, toolHere } from '../services/archive.js';

// opts: { text, section, kind, workTitle, lang } → { kind, title, topic, text, lang, attach } or null
// 0.35.0 (P24, "auch das Erstellen neuer Karten überarbeiten"): one tap. The kind as buttons, the title and the topic
// filled in (your last topics as chips), the formula of the text shown as it will look, a photo, and what the card
// hangs on: the work it comes from and the project you work on, in the section you pick (kept per project).
// Enter in the title creates it. attach: { project, section } or null.
export async function cardDialog({ text = '', section = '', kind = '', workTitle = '', lang = '', title: title0 = '' } = {}) {
  let k = kind || (text ? guessKind(text, section) : 'formula');
  const kinds = h('div', { class: 'segmented small cd-kinds', role: 'group', 'aria-label': t('reader.card.type') });
  const drawKinds = () => kinds.replaceChildren(...CARD_KINDS.map((x) => {
    const b = h('button', { type: 'button', class: x === k ? 'on' : '', 'aria-pressed': String(x === k), dataset: { kind: x }, text: t(`reader.card.kind.${x}`) });
    b.addEventListener('click', () => { k = x; drawKinds(); });
    return b;
  }));
  // 0.47: a Rechnung says what it is and, as a proof, which statement it proves
  let art = /^(proof|beweis)\b/i.test(String(text).trim()) ? 'proof' : 'derivation';
  let proves = [];
  const arts = h('div', { class: 'segmented small cd-arts', role: 'group', 'aria-label': t('calc.kind') });
  const drawArts = () => arts.replaceChildren(...CALC_KINDS.map((x) => {
    const b = h('button', { type: 'button', class: x === art ? 'on' : '', 'aria-pressed': String(x === art), dataset: { art: x }, text: t(`calc.kind.${x}`) });
    b.addEventListener('click', () => { art = x; drawArts(); calcRow.querySelector('.cd-proves').hidden = art !== 'proof'; });
    return b;
  }));
  drawArts();
  const provesBtn = h('button', { type: 'button', class: 'chip cd-proves', hidden: art !== 'proof' ? true : null });
  const drawProves = () => { const d = proves[0] && nodeBySlug(proves[0]); provesBtn.replaceChildren(h('span', { text: d ? `${t('calc.proves')} ${getLang() === 'de' && d.title_de ? d.title_de : d.title}` : `${t('calc.proves')} ${t('calc.proves.none')}` })); provesBtn.classList.toggle('on', !!d); };
  drawProves();
  provesBtn.addEventListener('click', async () => { const d = await pickNode({ title: t('calc.proves.pick'), query: '' }); if (d) { proves = [d.slug]; drawProves(); } });
  const calcRow = h('div', { class: 'cd-row cd-calc' }, arts, provesBtn);
  const ai = aiFieldsForm({});
  const drawKind = () => { calcRow.hidden = k !== 'calc'; };
  kinds.addEventListener('click', () => setTimeout(drawKind));
  drawKinds();
  const title = h('input', { class: 'field cd-title', type: 'text', value: title0 || (text ? guessTitle(text, section) : ''), 'aria-label': t('reader.card.title'), placeholder: t('reader.card.title') });
  const recent = loadPref('reader.topics', []).filter((x) => typeof x === 'string').slice(0, 5);
  const topic = h('input', { class: 'field cd-topic', type: 'text', list: 'rd-topics', value: loadPref('reader.topic', ''), 'aria-label': t('reader.card.topic'), placeholder: t('reader.card.topic'), autocomplete: 'off' });
  const topicChips = h('div', { class: 'cd-chips' }, ...recent.map((x) => { const c = h('button', { type: 'button', class: 'chip small', text: x }); c.addEventListener('click', () => { topic.value = x; }); return c; }));
  const body = h('textarea', { class: 'field rd-card-text', rows: '4', 'aria-label': t('reader.card.text') });
  body.value = text;
  // the text as the card will show it, when it holds formulas. 0.46.1: before, only the first $…$ stood here, large,
  // as if it were the formula of the card; a definition with "$(\cdot,\cdot)$" in it looked odd (ENTE 08.12.)
  const preview = h('div', { class: 'cd-preview', hidden: true });
  const drawPreview = () => {
    const has = /\$[^$\n]+\$|\$\$[\s\S]+?\$\$/.test(body.value);
    preview.hidden = !has;
    if (has) preview.replaceChildren(renderMarkdown(body.value));
  };
  let pending = 0;
  body.addEventListener('input', () => { clearTimeout(pending); pending = setTimeout(drawPreview, 250); });
  drawPreview();
  let ln = lang || (text ? guessLang(text) : (getLang() === 'de' ? 'de' : 'en'));
  const langs = h('div', { class: 'segmented small cd-lang', role: 'group', 'aria-label': t('reader.card.lang') });
  const drawLangs = () => langs.replaceChildren(...['de', 'en'].map((x) => { const b = h('button', { type: 'button', class: x === ln ? 'on' : '', 'aria-pressed': String(x === ln), text: x.toUpperCase() }); b.addEventListener('click', () => { ln = x; drawLangs(); }); return b; }));
  drawLangs();
  // what it hangs on: the work, and the project you work on with its section
  const proj = focusProject();
  let attachOn = !!proj;
  let sec = '';
  const hangs = h('div', { class: 'cd-hangs' });
  if (proj) {
    const p = await loadProject(proj.path).catch(() => null);
    const secs = p ? sectionsOf(p) : [];
    const kept = loadPref('card.section', {})[proj.path];
    sec = secs.some((x) => x.id === kept) ? kept : (secs.find((x) => x.id === stationOf(k)) || secs[0] || {}).id || '';
    const toggle = h('button', { type: 'button', class: `chip cd-proj${attachOn ? ' on' : ''}`, 'aria-pressed': String(attachOn) }, h('span', { text: proj.title }));
    toggle.addEventListener('click', () => { attachOn = !attachOn; toggle.classList.toggle('on', attachOn); toggle.setAttribute('aria-pressed', String(attachOn)); pick.disabled = !attachOn; });
    const pick = h('select', { class: 'field small cd-sec', 'aria-label': t('reader.card.section') }, ...secs.map((x) => h('option', { value: x.id, selected: x.id === sec ? true : null, text: x.title || x.id })));
    pick.addEventListener('change', () => { sec = pick.value; });
    hangs.append(...[h('span', { class: 'muted small', text: t('reader.card.hangs') }), workTitle ? h('span', { class: 'chip on cd-work', text: workTitle.slice(0, 60) }) : null, toggle, secs.length ? pick : null].filter(Boolean));
  } else if (workTitle) hangs.append(h('span', { class: 'muted small', text: t('reader.card.hangs') }), h('span', { class: 'chip on cd-work', text: workTitle.slice(0, 60) }));
  // 0.39.0: into the archive: a card goes into the collection of its kind by itself (Formulary, Terms, Cheatsheet);
  // here it can go into one of your own collections too (the one you came from with "Fill from" is chosen)
  const arc = await loadArchive().catch(() => null);
  const ownCols = arc ? arc.collections.filter((c) => !c.builtin && c.state !== 'proposed') : [];
  const colSel = ownCols.length ? h('select', { class: 'field small cd-col', 'aria-label': t('archive.cardInto') },
    h('option', { value: '', text: t('archive.cardKind') }), ...ownCols.map((c) => h('option', { value: c.id, selected: c.id === target() ? true : null, text: nameOf(c, getLang()) }))) : null;
  const intoRow = colSel ? h('div', { class: 'cd-hangs cd-into' }, h('span', { class: 'muted small', text: t('archive.cardInto') }), colSel) : null;
  drawKind();
  const form = h('div', { class: 'rd-card-form cd-form' },
    kinds, calcRow, title,
    h('div', { class: 'cd-topicrow' }, topic, topicChips),
    h('datalist', { id: 'rd-topics' }, ...knownTopics().slice(0, 40).map((x) => h('option', { value: x }))),
    preview, body, ai.el,
    h('div', { class: 'cd-row' }, photoButton({ cls: 'small', onPath: (img) => { body.value = `${body.value.trim()}\n\n${imageLine(img)}`.trim(); } }), h('span', { class: 'grow' }), langs),
    hangs.childNodes.length ? hangs : null,
    intoRow,
    section ? h('p', { class: 'muted small', text: t('reader.card.from', { work: workTitle, section }) }) : null);
  const done = () => {
    if (!title.value.trim() || !body.value.trim()) { toast(t('reader.card.empty'), 'error'); (title.value.trim() ? body : title).focus(); return undefined; }
    const v = { kind: k, art: k === 'calc' ? art : '', proves: k === 'calc' && art === 'proof' ? proves : [], ai: ai.read(), title: title.value.trim(), topic: topic.value.trim(), text: body.value.trim(), lang: ln, attach: attachOn && proj ? { project: proj.path, section: sec } : null, collection: colSel?.value || '', fromTool: toolHere() };
    if (v.topic) savePref('reader.topics', [v.topic, ...recent.filter((x) => x !== v.topic)].slice(0, 8));
    if (v.attach?.section) savePref('card.section', { ...loadPref('card.section', {}), [proj.path]: v.attach.section });
    return v;
  };
  return modal({
    title: t('reader.card.new'), body: form, wide: true,
    actions: [{ label: t('action.cancel'), value: null }, { label: t('reader.card.create'), kind: 'primary', value: done }],
    onOpen: (m) => setTimeout(() => {
      title.focus();
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const btn = [...(title.closest('.modal')?.querySelectorAll('.modal-actions button') || [])].pop(); btn?.click(); } });
    }, 60),
  });
}

// The link of a work for sources: its DOI, its arXiv page, else its best address.
export const workUrl = (w) => (w.ids?.doi ? `https://doi.org/${w.ids.doi}` : w.ids?.arxiv ? `https://arxiv.org/abs/${w.ids.arxiv}` : w.url || w.versions?.[0]?.url || '');

// A card, a term or a snippet from a whole work (0.14.2): the work is kept first, the new node names it and links its clip.
// kind: 'card' | 'term' | 'snippet'. Returns the path of the new card, true for a snippet draft, or null.
export async function createFromWork(kind, work, { folderPath = '', query = '', go = (h2) => { location.hash = h2; } } = {}) {
  try {
    const clipPath = work.clip?.path || (await keepWork(work, { folderPath, query })).clipPath;
    const clipSlug = clipPath.slice(clipPath.lastIndexOf('/') + 1).replace(/\.md$/, '');
    if (kind === 'snippet') {
      savePref('snippet.draft', { from: clipPath, fromTitle: work.title, group: '', links: [clipSlug], code: '', check: '' });
      go('#/new');
      return true;
    }
    const values = await cardDialog({ kind: kind === 'term' ? 'term' : 'formula', workTitle: work.title });
    if (!values) return null;
    const path = await createCard({ ...values, section: '', work: { title: work.title, url: workUrl(work) }, clipSlug });
    if (values.topic) savePref('reader.topic', values.topic);
    toast(t('reader.card.made', { title: values.title }), 'ok');
    return path;
  } catch (e) {
    console.warn('Could not create from the work', e);
    toast(t('reader.card.failed'), 'error', 5000);
    return null;
  }
}
