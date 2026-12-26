// Snippets: a form for a new one (empty, or from "Try it" of another snippet) and, since 0.41.3, for changing every
// snippet — yours and the ones from Claude (ENTE: "das sollte einheitlich sein … dass man alles hinzufuegen kann wie
// bei deinen Karten"). It has every part those have: title in both languages, language, group, helps with, other
// names, description, pitfalls, tags, code, check, sources (title, link, where) and links to other nodes, the other
// language folded away. A new one goes to nodes/snippets/<name>.md with source: you; Sync uploads it. Only the parts
// you change are written; "As text" opens the file itself.
import { dropDraft, readDraft, writeDraft } from '../services/drafts.js';
import { draftLine } from './draft-line.js';
import { askDelete } from './delete-node.js';
import { h, toast, promptDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { loadPref, removePref, savePref } from '../services/prefs.js';
import { t, getLang } from '../i18n/i18n.js';
import { LANGUAGES, buildSnippet, createNode, editNode, freeSnippetPath, getNode, languageName, snippetFields, updateSnippet } from '../services/nodes.js';
import { allNodes, indexState, nodeBySlug, refreshNode, searchNodes } from '../services/search.js';
import { isConfigured, noteChange } from '../services/sync.js';
import { GROUP_ORDER, groupLabel, nodeHref, nodeTitle, sourceHref } from './node-view.js';
import { enableCodeKeys, forgetEdits } from './run-panel.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const DRAFT = 'snippet.draft';
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const commaList = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const today = () => new Date().toISOString().slice(0, 10);

function field(labelKey, control, { hint, required } = {}) {
  return h('label', {},
    h('span', {}, t(labelKey), required ? h('span', { class: 'req', text: ' *' }) : null),
    control,
    hint ? h('span', { class: 'field-hint', text: hint }) : null);
}

// mode: 'new' or 'edit'; path: the snippet to edit
export async function renderSnippetForm(main, { mode, path, go, isCurrent }) {
  const lang = getLang();
  const editing = mode === 'edit';
  main.append(h('h1', { class: 'view-title', text: t(editing ? 'snippet.edit.title' : 'snippet.new.title') }));

  let node = null;
  let values;
  if (editing) {
    node = await getNode(path);
    if (!isCurrent()) return;
    if (!node || node.meta.type !== 'snippet' || node.conflict || node.error) {
      main.append(h('div', { class: 'note warn' }, iconEl('warn'), h('p', { text: t(node ? 'snippet.notOwn' : 'node.notFound') })));
      return;
    }
    values = snippetFields(node, lang);
    // 0.49.1: changes you typed and did not save are back
    const d = readDraft(`${path}#form`);
    if (d && typeof d.text === 'object') {
      values = { ...values, ...d.text };
      main.append(draftLine(() => { dropDraft(`${path}#form`); main.replaceChildren(); renderSnippetForm(main, { mode, path, go, isCurrent }); }));
    }
    // the file itself, for what the form does not cover
    main.querySelector('.view-title').after(h('p', { class: 'muted small snippet-astext' }, h('a', { href: sourceHref(path), text: t('snippet.asText') })));
  } else {
    if (indexState().hasKnowledge === false) {
      main.append(h('p', { class: 'muted', text: t('snippet.noKnowledge') }),
        h('button', { type: 'button', class: 'btn primary', onclick: () => go('#/settings/sync') }, iconEl('settings'), h('span', { text: t('action.setup') })));
      return;
    }
    const draft = loadPref(DRAFT, null) || {};
    values = {
      language: draft.language || loadPref('snippet.language', 'python'),
      title: draft.title || '', titleOther: draft.titleOther || '', group: draft.group || loadPref('snippet.group', 'data'),
      problems: draft.problems || [], description: draft.description || '', tags: draft.tags || [],
      code: draft.code || '', check: draft.check || '', from: draft.from || '', fromTitle: draft.fromTitle || '', links: draft.links || [],
      aliases: draft.aliases || [], pitfalls: draft.pitfalls || [], sources: draft.sources || [],
      other: draft.other || { lang: lang === 'de' ? 'en' : 'de', problems: [], description: '', pitfalls: [] },
    };
  }

  // ------------------------------------------------------------------ fields
  const title = h('input', { class: 'field', type: 'text', value: values.title, autocomplete: 'off' });
  const titleOther = h('input', { class: 'field', type: 'text', value: values.titleOther, autocomplete: 'off' });
  // Language (0.15.1): any language, not only Python. It is chosen once; the groups offered follow it.
  const snippets = allNodes().filter((d) => d.type === 'snippet' && !d.conflict);
  const language = h('select', { class: 'field snippet-language', disabled: editing ? true : null });
  const fillLanguages = (pick) => {
    const all = [...new Set([...LANGUAGES, ...snippets.map((d) => d.language), pick].filter(Boolean))];
    language.replaceChildren(...all.map((l) => h('option', { value: l, text: languageName(l), selected: l === pick || null })), h('option', { value: '+', text: t('snippet.language.other') }));
  };
  fillLanguages(values.language || 'python');
  const group = h('select', { class: 'field snippet-group' });
  const fillGroups = (pick) => {
    const lang0 = language.value;
    const used = snippets.filter((d) => d.language === lang0).map((d) => d.group).filter(Boolean);
    const all = [...new Set([...(lang0 === 'python' ? GROUP_ORDER : []), ...used, 'other', pick].filter(Boolean))];
    group.replaceChildren(...all.map((g) => h('option', { value: g, text: groupLabel(g), selected: g === pick || null })), h('option', { value: '+', text: t('snippet.group.new') }));
    if (!all.includes(pick)) group.value = all[0];
  };
  fillGroups(values.group);
  let lastLanguage = language.value;
  let lastGroup = group.value;
  language.addEventListener('change', async () => {
    if (language.value === '+') {
      const name = await promptDialog(t('snippet.language.other'), { label: t('snippet.field.language'), placeholder: 'julia', validate: (v) => (/^[a-z][a-z0-9+#-]{0,19}$/.test(v.trim().toLowerCase()) ? '' : t('snippet.language.bad')) });
      fillLanguages(name ? name.trim().toLowerCase() : lastLanguage);
    }
    lastLanguage = language.value;
    fillGroups(group.value === '+' ? lastGroup : group.value);
    lastGroup = group.value;
    showCheck();
    form.dispatchEvent(new Event('input'));
  });
  group.addEventListener('change', async () => {
    if (group.value === '+') {
      const name = await promptDialog(t('snippet.group.new'), { label: t('snippet.field.group'), validate: (v) => (v.trim() ? '' : t('snippet.group.need')) });
      fillGroups(name ? name.trim() : lastGroup);
    }
    lastGroup = group.value;
    form.dispatchEvent(new Event('input'));
  });
  const problems = h('textarea', { class: 'field', rows: '3' });
  problems.value = values.problems.join('\n');
  const description = h('textarea', { class: 'field', rows: '3' });
  description.value = values.description;
  const tags = h('input', { class: 'field', type: 'text', value: values.tags.join(', '), autocapitalize: 'off', autocomplete: 'off' });
  const code = h('textarea', { class: 'code-edit', rows: '8', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': t('snippet.field.code') });
  code.value = values.code;
  const check = h('textarea', { class: 'code-edit', rows: '4', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': t('snippet.field.check') });
  check.value = values.check;
  enableCodeKeys(code);
  enableCodeKeys(check);
  const grow = (ta, min) => { ta.rows = Math.max(min, Math.min(ta.value.split('\n').length + 1, 30)); };
  grow(code, 6);
  grow(check, 3);
  code.addEventListener('input', () => grow(code, 6));
  check.addEventListener('input', () => grow(check, 3));
  // 0.41.3: the parts the snippets from Claude have
  const aliases = h('input', { class: 'field', type: 'text', value: (values.aliases || []).join(', '), autocomplete: 'off', id: 'sf-aliases' });
  const pitfalls = h('textarea', { class: 'field', rows: '3', id: 'sf-pitfalls' });
  pitfalls.value = (values.pitfalls || []).join('\n');
  const other = values.other;
  const otherProblems = h('textarea', { class: 'field', rows: '2', id: 'sf-oproblems' });
  otherProblems.value = other.problems.join('\n');
  const otherDescription = h('textarea', { class: 'field', rows: '2', id: 'sf-odescription' });
  otherDescription.value = other.description;
  const otherPitfalls = h('textarea', { class: 'field', rows: '2', id: 'sf-opitfalls' });
  otherPitfalls.value = other.pitfalls.join('\n');
  // sources: title, link, where in it — one row each
  const srcRows = h('div', { class: 'sf-sources' });
  const addSource = (src = {}) => {
    const st = h('input', { class: 'field sf-src-title', type: 'text', value: src.title || '', placeholder: t('snippet.src.title'), 'aria-label': t('snippet.src.title') });
    const su = h('input', { class: 'field sf-src-url', type: 'url', value: src.url || '', placeholder: 'https://…', 'aria-label': t('snippet.src.url'), autocapitalize: 'off' });
    const sa = h('input', { class: 'field sf-src-at', type: 'text', value: src.at || '', placeholder: t('snippet.src.at'), 'aria-label': t('snippet.src.at') });
    const rm = h('button', { type: 'button', class: 'icon-btn small', 'aria-label': t('snippet.src.remove'), title: t('snippet.src.remove'), html: icon('close') });
    const row = h('div', { class: 'sf-src' }, st, su, sa, rm);
    rm.addEventListener('click', () => { row.remove(); form.dispatchEvent(new Event('input')); });
    srcRows.append(row);
    return st;
  };
  (values.sources || []).forEach((x) => addSource(x));
  const addSrcBtn = h('button', { type: 'button', class: 'btn small', id: 'sf-add-source' }, iconEl('plus'), h('span', { text: t('snippet.src.add') }));
  addSrcBtn.addEventListener('click', () => addSource().focus());
  // links to other nodes: chips, and a search to add one
  let links = [...(values.links || [])];
  const linkChips = h('div', { class: 'sf-links' });
  const drawLinks = () => linkChips.replaceChildren(...links.map((slug) => {
    const d = nodeBySlug(slug);
    const rm = h('button', { type: 'button', class: 'chip-x', 'aria-label': t('snippet.src.remove'), html: icon('close') });
    rm.addEventListener('click', () => { links = links.filter((x) => x !== slug); drawLinks(); form.dispatchEvent(new Event('input')); });
    return h('span', { class: `chip sf-link${d ? '' : ' missing'}`, dataset: { slug } }, h('span', { text: d ? nodeTitle(d, lang) : slug }), rm);
  }));
  drawLinks();
  const linkFind = h('input', { class: 'field', type: 'search', id: 'sf-link-find', placeholder: t('snippet.links.find'), autocomplete: 'off' });
  const linkHits = h('div', { class: 'sf-link-hits', role: 'listbox' });
  linkFind.addEventListener('input', () => {
    const q = linkFind.value.trim();
    const hits = q ? searchNodes(q, { limit: 6, filter: (d) => !d.conflict && d.path !== path && !links.includes(d.slug) }) : [];
    linkHits.replaceChildren(...hits.map((d) => {
      const b = h('button', { type: 'button', class: 'chip sf-hit', role: 'option', text: nodeTitle(d, lang) });
      b.addEventListener('click', () => { links.push(d.slug); linkFind.value = ''; linkHits.replaceChildren(); drawLinks(); form.dispatchEvent(new Event('input')); linkFind.focus(); });
      return b;
    }));
  });
  const otherName = t(`snippet.lang.${other.lang}`);
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });

  const form = h('form', { class: 'snippet-form', novalidate: true });
  const checkField = field('snippet.field.check', check, { hint: t('snippet.field.check.hint') });
  const showCheck = () => { checkField.hidden = language.value !== 'python'; };
  showCheck();
  if (!editing && values.from) form.append(h('p', { class: 'muted', text: t('snippet.from', { title: values.fromTitle || values.from }) }));
  form.append(
    h('section', { class: 'card' },
      field('snippet.field.title', title, { required: true }),
      field('snippet.field.titleOther', titleOther),
      h('div', { class: 'field-pair' }, field('snippet.field.language', language), field('snippet.field.group', group)),
      field('snippet.field.problems', problems, { hint: t('snippet.field.problems.hint') }),
      field('snippet.field.aliases', aliases, { hint: t('snippet.field.aliases.hint') }),
      field('snippet.field.description', description),
      field('snippet.field.pitfalls', pitfalls, { hint: t('snippet.field.pitfalls.hint') }),
      field('snippet.field.tags', tags)),
    h('section', { class: 'card' },
      field('snippet.field.code', code, { required: true }),
      checkField),
    h('section', { class: 'card sf-more' },
      h('span', { class: 'sf-label', text: t('snippet.field.sources') }), srcRows, h('div', {}, addSrcBtn),
      h('span', { class: 'sf-label', text: t('snippet.field.links') }), linkChips, linkFind, linkHits),
    h('details', { class: 'card sf-other', open: other.problems.length || other.description || other.pitfalls.length ? true : null },
      h('summary', { text: t('snippet.other', { lang: otherName }) }),
      field('snippet.field.problems', otherProblems),
      field('snippet.field.description', otherDescription),
      field('snippet.field.pitfalls', otherPitfalls)));

  const save = h('button', { type: 'submit', class: 'btn primary' }, iconEl('check'), h('span', { text: t('snippet.save') }));
  const cancel = h('button', { type: 'button', class: 'btn' }, h('span', { text: t('action.cancel') }));
  const actions = h('div', { class: 'form-actions' }, save, cancel);
  if (editing) {
    const del = h('button', { type: 'button', class: 'btn danger' }, iconEl('trash'), h('span', { text: t('snippet.delete') }));
    del.addEventListener('click', () => remove(del));
    actions.append(del);
  }
  form.append(error, actions);
  main.append(form);

  const collect = () => ({
    lang,
    language: language.value === '+' ? lastLanguage : language.value,
    title: title.value.trim(),
    titleOther: titleOther.value.trim(),
    group: group.value === '+' ? lastGroup : group.value,
    problems: lines(problems.value),
    description: description.value.trim(),
    tags: commaList(tags.value),
    code: code.value.replace(/\s+$/, ''),
    check: language.value === 'python' ? check.value.replace(/\s+$/, '') : '',
    aliases: commaList(aliases.value),
    pitfalls: lines(pitfalls.value),
    links: [...links],
    sources: [...srcRows.querySelectorAll('.sf-src')].map((r) => ({ title: r.querySelector('.sf-src-title').value.trim(), url: r.querySelector('.sf-src-url').value.trim(), at: r.querySelector('.sf-src-at').value.trim() })).filter((x) => x.title || x.url),
    other: { lang: other.lang, problems: lines(otherProblems.value), description: otherDescription.value.trim(), pitfalls: lines(otherPitfalls.value) },
  });

  // A new snippet is kept as a draft on this device until it is saved or cancelled.
  if (!editing) {
    form.addEventListener('input', () => savePref(DRAFT, { ...collect(), from: values.from, fromTitle: values.fromTitle }));
  } else form.addEventListener('input', () => writeDraft(`${path}#form`, { text: collect() }));

  const fail = (key, el) => {
    error.textContent = t(key);
    error.hidden = false;
    el?.focus();
    return false;
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = collect();
    if (!f.title) return fail('snippet.need.title', title);
    if (!f.code) return fail('snippet.need.code', code);
    const badUrl = f.sources.find((x) => x.url && !/^https?:\/\/\S+$/i.test(x.url));
    if (badUrl) return fail('snippet.src.bad', [...srcRows.querySelectorAll('.sf-src-url')].find((i) => i.value.trim() === badUrl.url));
    error.hidden = true;
    save.disabled = true;
    try {
      let target = path;
      if (editing) {
        const { changed } = await editNode(path, (text) => updateSnippet(text, f));
        if (changed) await noteChange(path, 'edited');
        dropDraft(`${path}#form`);
      } else {
        target = await createNode(() => freeSnippetPath(f.titleOther && lang === 'de' ? f.titleOther : f.title, (slug) => !!nodeBySlug(slug)), buildSnippet({ ...f, date: today() }));
        await noteChange(target, 'added');
        removePref(DRAFT);
        savePref('snippet.group', f.group);
        savePref('snippet.language', f.language);
        if (values.from) forgetEdits(values.from);   // what you tried there lives in your snippet now
      }
      forgetEdits(target);
      await refreshNode(target);
      toast(t(isConfigured() ? 'snippet.saved' : 'snippet.savedLocal'), 'ok', 3500);
      location.replace(nodeHref(target));
    } catch (err) {
      console.warn('Could not save the snippet', err);
      save.disabled = false;
      fail('snippet.failed');
      error.textContent = t('snippet.failed', { error: err.message || String(err) });
    }
  });

  cancel.addEventListener('click', () => {
    if (!editing) removePref(DRAFT); else dropDraft(`${path}#form`);
    if (history.length > 1) history.back();
    else go(editing ? nodeHref(path) : '#/m/cheatsheet');
  });

  // 0.35.1: like every other node (out of its projects too, "Undo" in the toast); this did neither
  async function remove(btn) {
    btn.disabled = true;
    const gone = await askDelete(path, { go, title: values.title || node.slug });
    if (!gone) btn.disabled = false;
  }

  if (!editing && !values.title) title.focus();
}
