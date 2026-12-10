// The AI aspect of a card (0.47, hub-gehirn.md H3): what it needs, what it gives, when it helps, where it goes wrong.
// One form for every card (the card dialog when you make one, "AI fields" on a card you have), one section that
// shows them. Written in words, one item per line: the search model behind the second brain reads words better
// than LaTeX. Nothing here is required; an empty field is not written.
import { h, modal, toast } from '../services/ui.js';
import { t, getLang } from '../i18n/i18n.js';
import { pitfallsOf, readNodeText, setAiFields, writeNode } from '../services/nodes.js';
import { refreshNode } from '../services/search.js';
import { noteChange } from '../services/sync.js';
import { announce } from '../services/channel.js';

const FIELDS = ['needs', 'gives', 'useWhen', 'pitfalls'];
const lines = (s) => String(s || '').split('\n').map((x) => x.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);

// The form: { el, read() → { needs, gives, useWhen, pitfalls } }. open: start unfolded.
export function aiFieldsForm(values = {}, { open = false } = {}) {
  const boxes = {};
  const rows = FIELDS.map((f) => {
    const ta = h('textarea', { class: 'field ai-field', rows: '2', id: `ai-${f}`, placeholder: t(`ai.${f}.ph`) });
    ta.value = (values[f] || []).join('\n');
    boxes[f] = ta;
    return h('label', { class: 'ai-row' }, h('span', { class: 'ai-label', text: t(`ai.${f}`) }), ta);
  });
  const filled = FIELDS.some((f) => (values[f] || []).length);
  const el = h('details', { class: 'ai-form', open: open || filled ? true : null },
    h('summary', {}, h('span', { text: t('ai.title') }), h('span', { class: 'muted small', text: ` · ${t('ai.hint')}` })),
    ...rows);
  return { el, read: () => Object.fromEntries(FIELDS.map((f) => [f, lines(boxes[f].value)])) };
}

// What a card says about itself for the AI, in the language shown; null when it says nothing.
export function aiValues(d, node, lang = getLang()) {
  return { needs: d.needs || [], gives: d.gives || [], useWhen: d.useWhen || [], pitfalls: pitfallsOf(node.body || '', lang) };
}

// The section on a card. onEdit: shows "Edit" (a card you may change).
export function aiSection(d, node, { lang = getLang(), onEdit = null } = {}) {
  const v = aiValues(d, node, lang);
  // pitfalls already stand in the text of the card (## Pitfalls): here only the three head fields
  const shown = ['needs', 'gives', 'useWhen'].filter((f) => v[f].length);
  if (!shown.length && !onEdit) return null;
  const box = h('section', { class: 'ai-section' },
    h('div', { class: 'ai-head' }, h('h2', { text: t('ai.title') }),
      onEdit ? h('button', { type: 'button', class: 'btn small ai-edit', onclick: onEdit, text: shown.length ? t('ai.edit') : t('ai.add') }) : null));
  if (shown.length) box.append(h('dl', { class: 'ai-list' }, ...shown.flatMap((f) => [h('dt', { text: t(`ai.${f}`) }), h('dd', {}, h('ul', {}, ...v[f].map((x) => h('li', { text: x }))))])));
  else box.append(h('p', { class: 'muted small', text: t('ai.none') }));
  return box;
}

// The dialog on a card you have: writes the fields (and the pitfalls of the language shown) and nothing else.
export async function editAiFields(path, d, node, lang = getLang()) {
  const form = aiFieldsForm(aiValues(d, node, lang), { open: true });
  const values = await modal({
    title: t('ai.title'), body: h('div', {}, h('p', { class: 'muted small', text: t('ai.dialog.hint') }), form.el), wide: true,
    actions: [{ label: t('action.cancel'), value: null }, { label: t('action.save'), kind: 'primary', value: () => form.read() }],
  });
  if (!values) return false;
  const text = await readNodeText(path);
  const next = setAiFields(text, lang, values);
  if (next === text) return false;
  await writeNode(path, next);
  await refreshNode(path);
  await noteChange(path, 'edited');
  announce([path]);
  toast(t('ai.saved'), 'ok');
  return true;
}
