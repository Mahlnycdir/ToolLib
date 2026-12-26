// The workshop (0.40): the build calculator for every project in which something gets built. The rules and the file
// format live in services/workshop.js; this file draws and saves.
//
//   #/m/workshop                 your builds (picture, cost, what is bought), templates, build paths; the online tools
//                                have their own place since 0.50.0 (online-view.js)
//   #/m/workshop/new?template=…&project=…   a new build from a template, for a project (or none)
//   #/n/nodes/builds/<slug>.md   one build: picture and cost on top, below in four tabs (0.50.0) Plan (values, parts,
//                                materials with "Get price"), Cut (per board and bar, drawing with measures), Sketch,
//                                Shopping (list, links, online tools)
//   buildBlockBody(cfg, api)     the widget "Build" on a project or on Start: cost, what is bought, what is still open
//
// Everything typed by you is drawn with textContent or as SVG text nodes, never as HTML.
import { h, toast, confirmDialog, debounce, copyText, modal, promptDialog } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { allNodes, nodeByPath, refreshNode, onNodesChange } from '../services/search.js';
import { createNode, editNode, getNode, setField, removeField, yamlValue, slugify } from '../services/nodes.js';
import { KNOWLEDGE, exists } from '../services/storage.js';
import { dropDraft, offered, readFields, withdraw, writeDraft } from '../services/drafts.js';
import { draftLine } from './draft-line.js';
import { noteChange } from '../services/sync.js';
import { announce } from '../services/channel.js';
import { projects, addToProject, removeFromProject, addProjectBlock, skipAutoLink } from '../services/projects.js';
import { newBlockId } from '../services/widget-store.js';
import { pathsOf } from '../services/paths.js';
import {
  DIR, KINDS, KIND_ICON, FORMS, TEMPLATES, WORKSHOP_TOOLS, templateById, readBuild, planBuild, shoppingLines,
  fromTemplate, buildText, withParts, withMaterials, withShopping, withLinks, withSketch, num, fileNum,
  asMade, withValues, pictureOf, cutLines,
} from '../services/workshop.js';
import { pageHead } from './views.js';
import { nodeHref } from './node-view.js';
import { sketchEditor } from './sketch.js';
import { extLink, pickProject, toolCard, toolName, toolWhat } from './online-view.js';
import { loadPref, savePref } from '../services/prefs.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, text) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); if (text != null) el.textContent = String(text); return el; };
const money = (n) => (n == null ? '–' : new Intl.NumberFormat(getLang() === 'de' ? 'de-DE' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(n));
const mm = (n) => (n == null ? '' : `${Number(n).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 })}`);
const subOf = () => { try { return decodeURIComponent((location.hash.split('/')[3] || '').split('?')[0]); } catch { return ''; } };
const query = () => new URLSearchParams(location.hash.split('?')[1] || '');
const builds = () => allNodes().filter((d) => d.type === 'build' && !d.conflict).sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')) || a.title.localeCompare(b.title));
const projectOf = (b) => (b.project ? projects().find((p) => p.path === b.project || p.slug === b.project) : null) || projects().find((p) => p.links.includes(b.slug)) || null;
const nameOf = (x) => (getLang() === 'de' ? x.name_de || x.name : x.name);
const labelOf = (x) => (getLang() === 'de' ? x.label_de || x.label : x.label);
// 0.50.0: a number field you may fill in as you write numbers ("1.299,00", "1.800"): a text field with the number pad,
// read by num(); when you leave it, it shows what was understood
const numText = (n) => (getLang() === 'de' ? fileNum(n).replace(/(\.\d{3})0$/, '$1').replace('.', ',') : fileNum(n));
function numField(attrs, value, onNum) {
  const inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', ...attrs, value: value == null ? '' : numText(value) });
  const check = () => { const bad = inp.value.trim() !== '' && num(inp.value) == null; inp.classList.toggle('ws-bad', bad); if (bad) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid'); return !bad; };
  inp.addEventListener('input', () => { check(); onNum(num(inp.value), false); });
  inp.addEventListener('change', () => { if (check()) inp.value = numText(num(inp.value)); onNum(num(inp.value), true); });
  return inp;
}
// The values of a template as fields and switches; onValue(done): done = you left the field or used a switch
function valueFields(tpl, values, prefix, onValue) {
  return tpl.params.map((p) => {
    const id = `${prefix}-${p.key}`;
    if (p.yes) {
      const box = h('input', { type: 'checkbox', id, checked: Number(values[p.key] ?? p.value) > 0 ? true : null });
      box.addEventListener('change', () => { values[p.key] = box.checked ? 1 : 0; onValue(true); });
      return h('label', { class: 'set-check ws-param ws-switch', for: id }, box, h('span', { text: labelOf(p) }));
    }
    const inp = numField({ class: 'field', id }, values[p.key] ?? p.value, (n, done) => {
      values[p.key] = n ?? undefined;
      if (done && n == null) inp.value = numText(p.value);
      onValue(done);
    });
    return h('label', { class: 'set-field ws-param', for: id }, h('span', { class: 'field-label', text: labelOf(p) + (p.unit ? ` (${p.unit})` : '') }), inp);
  });
}
const meter = (done, n) => h('span', { class: 'ws-meter', role: 'img', 'aria-label': t('ws.bought', { done, n }) }, h('span', { style: { width: `${n ? Math.round((done / n) * 100) : 0}%` } }));
const priceText = (plan) => (plan.items && plan.missingPrices.length < plan.items ? money(plan.total) : t('ws.noPrice'));

async function saved(path, kind = 'edited') { await refreshNode(path); await noteChange(path, kind); announce([path]); }
async function freePath(title) {
  const base = slugify(title) || 'build';
  for (let i = 1; i < 200; i++) { const p = `${DIR}/${i === 1 ? base : `${base}-${i}`}.md`; if (!(await exists(`${KNOWLEDGE}/${p}`))) return p; }
  return `${DIR}/${base}-${Date.now()}.md`;
}

// A new build: from a template (or free), for a project; the project gets the build as a member. → the new path
export async function createBuild({ title, kind, template = 'free', values = {}, project = '' }) {
  const tpl = templateById(template) || templateById('free');
  const r = fromTemplate(tpl, values, getLang());
  const path = await createNode(() => freePath(title), buildText({ title, kind: kind || tpl.kind, project, template: tpl.id === 'free' ? '' : tpl.id, params: r.params, parts: r.parts, materials: r.materials }));
  skipAutoLink(path);   // a build joins the project you chose, not the one in focus
  await saved(path, 'added');
  if (project) { const slug = path.split('/').pop().replace(/\.md$/, ''); await addToProject(project, [slug]).catch(() => {}); }
  return path;
}

// ------------------------------------------------------------------ overview
export async function renderWorkshop(main, mod, { go }) {
  main.dataset.view = 'workshop';
  if (subOf() === 'new') return renderNew(main, go);
  const list = builds();
  const newBtn = h('a', { class: 'btn primary', href: '#/m/workshop/new' }, iconEl('plus'), h('span', { text: t('ws.new') }));
  main.append(pageHead({ kicker: t('ws.count', { n: list.length }), title: t('module.workshop.name'), lead: t('ws.lead'), actions: [newBtn] }));

  // your builds, with their picture, cost and how much is bought (each read once)
  const grid = h('div', { class: 'ws-builds' });
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.builds') }),
    list.length ? grid : h('p', { class: 'muted', text: t('ws.none') })));
  for (const d of list) {
    const pic = h('span', { class: 'ws-pic' }, iconEl(KIND_ICON[d.kind] || 'hammer', 'tile'));
    const meta = h('span', { class: 'muted small ws-build-meta', text: t(`ws.kind.${d.kind || 'other'}`) });
    const foot = h('span', { class: 'ws-build-foot' });
    grid.append(h('a', { class: 'card ws-build', href: nodeHref(d.path) }, pic, h('span', { class: 'ws-build-text' }, h('b', { text: d.title }), meta, foot)));
    getNode(d.path).then((node) => {
      if (!node || node.error) return;
      const b = readBuild(node);
      const p = planBuild(b);
      const svg = pictureSvg(templateById(b.template), b.params);
      if (svg) pic.replaceChildren(svg);
      meta.textContent = [t(`ws.kind.${b.kind}`), projectOf(b)?.title].filter(Boolean).join(' · ');
      if (p.items) foot.replaceChildren(h('span', { class: 'ws-build-sum small' }, h('span', { text: priceText(p) }), h('span', { class: 'muted', text: t('ws.bought', { done: p.done, n: p.items }) })), meter(p.done, p.items));
    }).catch(() => {});
  }

  // templates
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.templates') }), h('p', { class: 'muted small', text: t('ws.templates.hint') }),
    h('div', { class: 'ws-tpls' }, ...TEMPLATES.map((x) => h('a', { class: 'card ws-tpl', href: `#/m/workshop/new?template=${x.id}` }, h('span', { class: 'ws-pic' }, pictureSvg(x) || iconEl(x.icon, 'tile')),
      h('span', { class: 'ws-tpl-text' }, h('b', { text: nameOf(x) }), h('span', { class: 'muted small', text: t(`ws.kind.${x.kind}`) })))))));

  // the online tools live in their own place
  main.append(h('a', { class: 'card ws-online', href: '#/m/online' }, iconEl('external', 'tile'), h('span', { class: 'ws-tpl-text' }, h('b', { text: t('module.online.name') }),
    h('span', { class: 'muted small', text: t('ws.online.hint', { list: WORKSHOP_TOOLS.filter((x) => x.use).map((x) => x.name).join(', ') }) }))));

  // build paths
  const ways = [...new Set([...pathsOf('craft'), ...pathsOf('printing'), ...pathsOf().filter((d) => (d.tags || []).includes('workshop'))])];
  if (ways.length) {
    main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.paths') }), h('p', { class: 'muted small', text: t('ws.paths.hint') }),
      h('ul', { class: 'ws-paths' }, ...ways.map((d) => h('li', {}, h('a', { href: nodeHref(d.path) }, iconEl('route'), h('span', { text: d.title_de && getLang() === 'de' ? d.title_de : d.title })))))));
  }
}

// 0.47.1: title, kind and project of a build → { title, kind, project } or null
async function editBuildDialog(b, proj) {
  const title = h('input', { class: 'field', id: 'ws-edit-title', type: 'text', maxlength: '120', value: b.title });
  const kind = h('select', { class: 'field', id: 'ws-edit-kind' }, ...KINDS.map((k) => h('option', { value: k, text: t(`ws.kind.${k}`) })));
  kind.value = b.kind;
  const list = projects().filter((p) => (p.state !== 'done' || p.path === proj?.path) && !p.conflict);
  const project = h('select', { class: 'field', id: 'ws-edit-project' }, h('option', { value: '', text: t('ws.project.none') }), ...list.map((p) => h('option', { value: p.path, text: p.title })));
  project.value = proj?.path || '';
  const read = () => (title.value.trim() ? { title: title.value.trim(), kind: kind.value, project: project.value } : undefined);
  return modal({
    title: t('ws.edit.title'),
    body: h('div', { class: 'form ws-edit-form' },
      h('label', { class: 'set-field', for: 'ws-edit-title' }, h('span', { class: 'field-label', text: t('ws.title') }), title),
      h('div', { class: 'ws-row2' },
        h('label', { class: 'set-field', for: 'ws-edit-kind' }, h('span', { class: 'field-label', text: t('ws.kind') }), kind),
        h('label', { class: 'set-field', for: 'ws-edit-project' }, h('span', { class: 'field-label', text: t('ws.project') }), project))),
    actions: [{ label: t('action.cancel'), value: null }, { label: t('action.save'), kind: 'primary', value: read }],
    onOpen: (content, close) => {
      title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && read()) { e.preventDefault(); close(read()); } });
      setTimeout(() => { title.focus(); title.select(); }, 60);
    },
  });
}

// ------------------------------------------------------------------ new build
function renderNew(main, go) {
  const q = query();
  let tpl = templateById(q.get('template')) || TEMPLATES[0];
  main.append(pageHead({ kicker: t('module.workshop.name'), title: t('ws.new'), lead: t('ws.new.lead') }));
  const title = h('input', { class: 'field', id: 'ws-title', type: 'text', maxlength: '120', placeholder: t('ws.title.hint') });
  const kind = h('select', { class: 'field', id: 'ws-kind' }, ...KINDS.map((k) => h('option', { value: k, text: t(`ws.kind.${k}`) })));
  const list = projects().filter((p) => p.state !== 'done');
  const project = h('select', { class: 'field', id: 'ws-project' }, h('option', { value: '', text: t('ws.project.none') }), ...list.map((p) => h('option', { value: p.path, text: p.title })));
  const wanted = q.get('project');
  if (wanted) project.value = list.find((p) => p.path === wanted || p.slug === wanted)?.path || '';
  const tiles = h('div', { class: 'ws-tpls ws-tpl-pick', role: 'radiogroup', 'aria-label': t('ws.template') });
  const params = h('div', { class: 'ws-params' });
  const preview = h('p', { class: 'muted small ws-preview' });
  const picture = h('div', { class: 'ws-stage' });
  const values = {};
  const showPreview = () => {
    const svg = pictureSvg(tpl, values, true);
    picture.hidden = !svg;
    picture.replaceChildren(...(svg ? [svg] : []));
    try {
      const r = fromTemplate(tpl, values, getLang());
      preview.textContent = r.parts.length ? t('ws.new.preview', { parts: r.parts.reduce((a, p) => a + p.qty, 0), list: r.parts.slice(0, 6).map((p) => `${p.qty}× ${p.part}`).join(', ') }) : t('ws.new.free');
    } catch { preview.textContent = ''; }
  };
  const drawParams = () => {
    params.replaceChildren(...valueFields(tpl, values, 'ws-p', showPreview));
    showPreview();
  };
  const drawTiles = () => {
    tiles.replaceChildren(...TEMPLATES.map((x) => {
      const b = h('button', { type: 'button', class: `card ws-tpl${x.id === tpl.id ? ' on' : ''}`, role: 'radio', 'aria-checked': String(x.id === tpl.id) }, iconEl(x.icon, 'tile'), h('span', {}, h('b', { text: nameOf(x) })));
      b.addEventListener('click', () => { tpl = x; for (const k of Object.keys(values)) delete values[k]; kind.value = x.kind; drawTiles(); drawParams(); });
      return b;
    }));
  };
  kind.value = tpl.kind;
  drawTiles(); drawParams();
  const create = h('button', { type: 'button', class: 'btn primary', id: 'ws-create' }, iconEl('hammer'), h('span', { text: t('ws.create') }));
  create.addEventListener('click', async () => {
    const name = title.value.trim() || nameOf(tpl);
    create.disabled = true;
    try {
      const path = await createBuild({ title: name, kind: kind.value, template: tpl.id, values, project: project.value });
      go(nodeHref(path));
    } catch (e) { create.disabled = false; toast(String(e.message || e), 'error', 5000); }
  });
  main.append(h('div', { class: 'card ws-form form' },
    h('label', { class: 'set-field', for: 'ws-title' }, h('span', { class: 'field-label', text: t('ws.title') }), title),
    h('span', { class: 'field-label ws-tpl-label', text: t('ws.template') }), tiles,
    h('div', { class: 'ws-try' }, h('div', { class: 'ws-try-values' }, params, preview), picture),
    h('div', { class: 'ws-row2' },
      h('label', { class: 'set-field', for: 'ws-kind' }, h('span', { class: 'field-label', text: t('ws.kind') }), kind),
      h('label', { class: 'set-field', for: 'ws-project' }, h('span', { class: 'field-label', text: t('ws.project') }), project)),
    h('div', { class: 'btn-row' }, create)));
}

// ------------------------------------------------------------------ one build
export async function renderBuild(main, path, ctx) {
  main.dataset.view = 'build';
  const node = await getNode(path);
  if (!ctx.isCurrent() || !node || node.error) return;
  let b = readBuild(node);
  const lang = getLang();
  const proj = projectOf(b);
  const tpl = templateById(b.template);

  // ---- saving (0.40.1): the page keeps the build itself (b) and writes only the parts that changed, read fresh
  // from the file each time. Before, the page read its state back from the text after every save; typing while a
  // save was under way then went on from the old state and wrote it back, so earlier entries were lost.
  const dirty = new Set();
  // 0.49.1: every key is kept as a draft until it is in the file (drafts.js)
  const keepFields = () => { if (dirty.size) writeDraft(path, { text: Object.fromEntries([...dirty].map((k) => [k, b[k]])) }); else dropDraft(path); };
  const back = readFields(path, b);
  if (back) { b = { ...b, ...back }; Object.keys(back).forEach((k) => dirty.add(k)); }
  const META = { kerf: (v) => String(v ?? 0), rotate: (v) => (v ? 'true' : 'false'), tools: (v) => yamlValue(v), bought: (v) => yamlValue(v), params: (v) => JSON.stringify(v || {}), project: (v) => JSON.stringify(v || '') };
  const SECTION = { parts: withParts, materials: withMaterials, shopping: withShopping, links: withLinks, sketch: withSketch };
  const flush = debounce(async () => {
    if (!dirty.size) return;
    const keys = [...dirty];
    dirty.clear();
    try {
      const { changed } = await editNode(path, (text) => { let x = text; for (const k of keys) x = SECTION[k] ? SECTION[k](x, b[k]) : setField(x, k, META[k](b[k])); return x; });
      if (changed) await saved(path);
      keepFields();
    } catch (e) { for (const k of keys) dirty.add(k); toast(String(e.message || e), 'error', 5000); }
  }, 700);
  const change = (patch, now = false) => {
    b = { ...b, ...patch };
    for (const k of Object.keys(patch)) if (SECTION[k] || META[k]) dirty.add(k);
    keepFields();
    if (patch.parts && sketch) sketch.setParts(b.parts);
    if (patch.parts) markValues?.();
    redrawResults();
    flush();
    if (now) flush.flush();
  };
  // leaving the page saves what is still waiting
  const leave = () => flush.flush();
  window.addEventListener('pagehide', leave);
  window.addEventListener('hashchange', leave, { once: true });

  // ---- head
  const copyBtn = h('button', { type: 'button', class: 'btn small' }, iconEl('copy'), h('span', { text: t('ws.copyList') }));
  copyBtn.addEventListener('click', async () => {
    const lines = shoppingLines(b).filter((x) => !x.done).map((x) => `- ${qtyText(x)} ${x.text}${x.stock && x.form !== 'piece' ? ` (${x.stock})` : ''}${x.cost != null ? ` · ${money(x.cost)}` : ''}${x.url ? ` · ${x.url}` : ''}`);
    const ok = await copyText(`${b.title}\n${lines.join('\n')}\n${t('ws.total')}: ${money(planBuild(b).totalOpen)}`);
    toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error');
  });
  const widgetBtn = h('button', { type: 'button', class: 'btn' }, iconEl('blocks'), h('span', { text: t('ws.toWidget') }));
  widgetBtn.addEventListener('click', async () => {
    const p = proj || await pickProject(t('ws.toWidget'));
    if (!p) return;
    await addProjectBlock(p.path, newBlockId(), { kind: 'build', title: b.title, build: path });
    if (!p.links.includes(b.slug)) await addToProject(p.path, [b.slug]).catch(() => {});
    toast(t('ws.widgetAdded', { project: p.title }), 'ok', 4000, { label: t('ws.openProject'), run: () => location.assign(nodeHref(p.path)) });
  });
  const projBtn = proj ? h('a', { class: 'btn', href: nodeHref(proj.path) }, iconEl('target'), h('span', { text: proj.title })) : h('button', { type: 'button', class: 'btn' }, iconEl('target'), h('span', { text: t('ws.attach') }));
  if (!proj) projBtn.addEventListener('click', async () => {
    const p = await pickProject(t('ws.attach'));
    if (!p) return;
    await addToProject(p.path, [b.slug]);
    change({ project: p.path }, true);
    toast(t('ws.attached', { project: p.title }), 'ok');
    setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 900);
  });
  // 0.47.1 (ENTE 10.12.: "not possible to delete builds … Also to edit certain properties of the build project"):
  // title, kind and project in one dialog; delete goes to the trash with Undo, like every node
  const editBtn = h('button', { type: 'button', class: 'btn ws-edit', title: t('ws.edit.title') }, iconEl('edit'), h('span', { text: t('ws.edit') }));
  editBtn.addEventListener('click', async () => {
    await flush.flush();
    const v = await editBuildDialog(b, proj);
    if (!v) return;
    try {
      const was = proj?.path || '';
      await editNode(path, (text) => {
        const x = setField(setField(text, 'title', JSON.stringify(v.title)), 'kind', v.kind);
        return v.project ? setField(x, 'project', JSON.stringify(v.project)) : removeField(x, 'project');
      });
      await saved(path);
      if (v.project !== was) {
        if (was) await removeFromProject(was, b.slug).catch(() => {});
        if (v.project) await addToProject(v.project, [b.slug]).catch(() => {});
      }
      toast(t('ws.edited'), 'ok');
      if (ctx.isCurrent()) window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) { toast(String(e.message || e), 'error', 5000); }
  });
  const delBtn = h('button', { type: 'button', class: 'btn ws-delete', title: t('ws.delete'), 'aria-label': t('ws.delete') }, iconEl('trash'));
  delBtn.addEventListener('click', async () => {
    await flush.flush();
    const { askDelete } = await import('./delete-node.js');
    await askDelete(path, { go: ctx.go, title: b.title });
  });
  main.append(pageHead({ kicker: `${t('module.workshop.name')} · ${t(`ws.kind.${b.kind}`)}${tpl ? ` · ${nameOf(tpl)}` : ''}`, title: b.title, actions: [projBtn, widgetBtn, editBtn, delBtn] }));
  if (offered(path)) main.append(draftLine(async () => { change(offered(path).filed); withdraw(path); await flush.flush(); window.dispatchEvent(new HashChangeEvent('hashchange')); }));
  if (back) flush();

  const sumBox = h('section', { class: 'card ws-sum', 'aria-live': 'polite' });
  const cutBox = h('section', { class: 'card ws-cut' });
  const drawBox = h('section', { class: 'card ws-draw' });
  const shopBox = h('section', { class: 'card ws-shop' });
  main.append(sumBox);

  // ---- four tabs instead of one long page (0.50.0); the last one of this build is kept on the device
  const TABS = ['plan', 'cut', 'sketch', 'buy'];
  const panels = Object.fromEntries(TABS.map((k) => [k, h('div', { class: `ws-panel ws-panel-${k}`, role: 'tabpanel', id: `ws-panel-${k}`, 'aria-labelledby': `ws-tab-${k}`, hidden: true })]));
  const tabBtns = Object.fromEntries(TABS.map((k) => [k, h('button', { type: 'button', role: 'tab', id: `ws-tab-${k}`, 'aria-controls': `ws-panel-${k}`, onclick: () => showTab(k) }, h('span', { text: t(`ws.tab.${k}`) }), h('span', { class: 'ws-tab-n muted' }))]));
  const tabBar = h('div', { class: 'segmented ws-tabs', role: 'tablist', 'aria-label': b.title }, ...TABS.map((k) => tabBtns[k]));
  tabBar.addEventListener('keydown', (e) => {
    const at = TABS.findIndex((k) => tabBtns[k] === document.activeElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (at < 0 || to == null) return;
    e.preventDefault();
    const k = TABS[(to + TABS.length) % TABS.length];
    showTab(k); tabBtns[k].focus();
  });
  function showTab(k) {
    for (const x of TABS) { const on = x === k; panels[x].hidden = !on; tabBtns[x].classList.toggle('on', on); tabBtns[x].setAttribute('aria-selected', String(on)); tabBtns[x].tabIndex = on ? 0 : -1; }
    if (k === 'sketch') openSketch();
    savePref('ws.tab', { path, tab: k });
  }
  main.append(tabBar, ...TABS.map((k) => panels[k]));
  let sketch = null;
  const planMain = h('div', { class: 'ws-plan-main' });

  // ---- template values
  let markValues = null;
  if (tpl && tpl.params.length) {
    // As long as the parts are as the template made them, a new value goes straight in; parts you changed by hand
    // are only made again after you say so. What you added yourself stays either way.
    const vals = { ...b.params };   // the fields write into this object, so it stays the same one
    const again = h('button', { type: 'button', class: 'btn', id: 'ws-recalc' }, iconEl('refresh'), h('span', { text: t('ws.recalc') }));
    const note = h('p', { class: 'muted small ws-values-note' });
    const work = () => { change(withValues(b, tpl, vals, lang), true); Object.assign(vals, b.params); drawParts(); drawMats(); mark(); };
    const differs = () => tpl.params.some((p) => (num(vals[p.key]) ?? p.value) !== (num(b.params[p.key]) ?? p.value));
    const mark = () => { const free = asMade(b, tpl); again.hidden = free || !differs(); note.textContent = t(free ? 'ws.values.live' : 'ws.values.edited'); };
    const grid = h('div', { class: 'ws-params' }, ...valueFields(tpl, vals, 'wsb-p', (done) => {
      if (done && differs() && asMade(b, tpl)) work(); else mark();
    }));
    again.addEventListener('click', async () => {
      if (await confirmDialog(t('ws.recalc'), t('ws.recalc.confirm'), { okLabel: t('ws.recalc') })) work();
    });
    markValues = mark;
    panels.plan.classList.add('two');
    panels.plan.append(h('section', { class: 'card ws-tplbox' }, h('h2', { class: 'ws-h', text: t('ws.values', { name: nameOf(tpl) }) }), grid, note, again));
  }
  panels.plan.append(planMain);

  // ---- parts
  const partsBox = h('section', { class: 'card ws-parts' });
  const matList = h('datalist', { id: 'ws-mats' });
  const drawParts = () => {
    matList.replaceChildren(...b.materials.map((m) => h('option', { value: m.material })));
    const head = h('tr', {}, ...['part', 'qty', 'length', 'width', 'thickness', 'material', 'note'].map((c) => h('th', { scope: 'col', text: t(`ws.col.${c}`) })), h('th', { 'aria-label': t('action.remove') }));
    const rows = b.parts.map((p, i) => partRow(p, i));
    const add = h('button', { type: 'button', class: 'btn small', id: 'ws-add-part' }, iconEl('plus'), h('span', { text: t('ws.addPart') }));
    add.addEventListener('click', () => {
      const parts = [...b.parts, { part: '', qty: 1, length: null, width: null, thickness: null, material: b.materials[0]?.material || '', note: '' }];
      change({ parts });
      drawParts();
      partsBox.querySelector('tbody tr:last-child input')?.focus();
    });
    partsBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.parts') }), h('p', { class: 'muted small', text: t('ws.parts.hint') }),
      h('div', { class: 'ws-table-wrap' }, h('table', { class: 'ws-table' }, h('thead', {}, head), h('tbody', {}, ...rows))), matList, h('div', { class: 'btn-row' }, add));
  };
  const ensureMaterial = (i) => {
    const p = b.parts[i];
    const name = String(p?.material || '').trim();
    if (!name || b.materials.some((m) => m.material.trim().toLowerCase() === name.toLowerCase())) return;
    const form = p.length > 0 && p.width > 0 && p.thickness > 0 && b.kind === 'print' ? 'print' : p.length > 0 && p.width > 0 ? 'sheet' : p.length > 0 ? 'bar' : 'piece';
    const stock = { sheet: '2500x1250', bar: '2400', print: '1000', piece: '' }[form];
    change({ materials: [...b.materials, { material: name, form, stock, price: null, source: '' }] });
    drawMats();
    toast(t('ws.matAdded', { name, form: t(`ws.form.${form}`) }), 'ok', 4000);
  };
  const partRow = (p, i) => {
    const cellIn = (key, type = 'text') => {
      const put = (v) => { if ((b.parts[i]?.[key] ?? null) !== v) change({ parts: b.parts.map((x, j) => (j === i ? { ...x, [key]: v } : x)) }); };
      const inp = type === 'number' ? numField({ class: 'ws-cell', 'aria-label': t(`ws.col.${key}`) }, p[key], put)
        : h('input', { class: 'ws-cell', type, value: p[key] == null ? '' : String(p[key]), 'aria-label': t(`ws.col.${key}`), list: key === 'material' ? 'ws-mats' : null });
      if (type !== 'number') inp.addEventListener('input', () => put(inp.value));
      // 0.40.1: a material named here that the table does not know yet gets its row by itself, its form guessed from
      // the measures (length and width: board; only length: batten; neither: piece)
      if (key === 'material') inp.addEventListener('change', () => ensureMaterial(i));
      return h('td', { class: `ws-c-${key}`, 'data-label': t(`ws.col.${key}`) }, inp);
    };
    const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
    rm.addEventListener('click', () => { const parts = b.parts.filter((_, j) => j !== i); change({ parts }); drawParts(); });
    return h('tr', {}, cellIn('part'), cellIn('qty', 'number'), cellIn('length', 'number'), cellIn('width', 'number'), cellIn('thickness', 'number'), cellIn('material'), cellIn('note'), h('td', { class: 'ws-c-rm' }, rm));
  };
  planMain.append(partsBox);

  // ---- materials
  const matsBox = h('section', { class: 'card ws-mats' });
  const drawMats = () => {
    const head = h('tr', {}, ...['material', 'form', 'stock', 'price', 'source', 'need'].map((c) => h('th', { scope: 'col', text: t(`ws.col.${c}`) })), h('th', { 'aria-label': t('action.remove') }));
    const rows = b.materials.map((m, i) => {
      const upd = (key, v) => { const mats = b.materials.map((x, j) => (j === i ? { ...x, [key]: v } : x)); change({ materials: mats }); };
      const name = h('input', { class: 'ws-cell', value: m.material, 'aria-label': t('ws.col.material') });
      name.addEventListener('input', () => upd('material', name.value));
      // renamed: the parts made of it go along
      let was = m.material;
      name.addEventListener('focus', () => { was = b.materials[i]?.material || ''; });
      name.addEventListener('change', () => {
        const now = name.value.trim();
        if (!was || !now || was === now) return;
        const hit = b.parts.filter((p) => p.material.trim().toLowerCase() === was.trim().toLowerCase()).length;
        if (!hit) return;
        change({ parts: b.parts.map((p) => (p.material.trim().toLowerCase() === was.trim().toLowerCase() ? { ...p, material: now } : p)) });
        drawParts();
        toast(t('ws.matRenamed', { n: hit, name: now }), 'ok', 3000);
        was = now;
      });
      const form = h('select', { class: 'ws-cell', 'aria-label': t('ws.col.form') }, ...FORMS.map((f) => h('option', { value: f, selected: f === m.form ? true : null, text: t(`ws.form.${f}`) })));
      form.addEventListener('change', () => upd('form', form.value));
      const stock = h('input', { class: 'ws-cell', value: m.stock, placeholder: t(`ws.stock.${m.form}`), 'aria-label': t('ws.col.stock') });
      stock.addEventListener('input', () => upd('stock', stock.value));
      const price = numField({ class: 'ws-cell', placeholder: t(`ws.per.${m.form}`), 'aria-label': t('ws.col.price') }, m.price, (n) => { if ((b.materials[i]?.price ?? null) !== n) upd('price', n); });
      const src = h('input', { class: 'ws-cell', type: 'url', value: m.source, placeholder: 'https://…', 'aria-label': t('ws.col.source') });
      src.addEventListener('change', () => { const v = src.value.trim(); if (v && !/^https:\/\//.test(v)) { toast(t('ws.httpsOnly'), 'error'); return; } upd('source', v); });
      const get = h('button', { type: 'button', class: 'icon-btn small ws-getprice', title: t('ws.getPrice'), 'aria-label': t('ws.getPrice'), html: icon('download') });
      get.addEventListener('click', async () => {
        const url = src.value.trim();
        if (!/^https:\/\//.test(url)) { toast(t('ws.getPrice.noUrl'), 'info', 4000); src.focus(); return; }
        get.disabled = true;
        try {
          const n = await fetchPrice(url);
          if (n == null) toast(t('ws.getPrice.none'), 'info', 5000);
          else { price.value = numText(n); upd('price', n); toast(t('ws.getPrice.ok', { price: money(n) }), 'ok'); }
        } catch (e) { toast(t('ws.getPrice.failed', { error: e.message || String(e) }), 'error', 5000); }
        get.disabled = false;
      });
      const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
      rm.addEventListener('click', () => { const mats = b.materials.filter((_, j) => j !== i); change({ materials: mats }); drawMats(); drawParts(); });
      const td = (key, ...c) => h('td', { class: `ws-m-${key}`, 'data-label': t(`ws.col.${key}`) }, ...c);
      return h('tr', {}, td('material', name), td('form', form), td('stock', stock), td('price', price), h('td', { class: 'ws-c-source', 'data-label': t('ws.col.source') }, src, get), h('td', { class: 'ws-need small', 'data-i': String(i), 'data-label': t('ws.col.need') }), h('td', { class: 'ws-c-rm' }, rm));
    });
    const add = h('button', { type: 'button', class: 'btn small', id: 'ws-add-mat' }, iconEl('plus'), h('span', { text: t('ws.addMat') }));
    add.addEventListener('click', () => { const mats = [...b.materials, { material: t('ws.newMat'), form: 'sheet', stock: '2500x1250', price: null, source: '' }]; change({ materials: mats }); drawMats(); drawParts(); });
    const kerf = numField({ class: 'field ws-small', id: 'ws-kerf' }, b.kerf, (n) => change({ kerf: Math.max(0, n ?? 0) }));
    const rot = h('input', { type: 'checkbox', id: 'ws-rotate', checked: b.rotate ? true : null });
    rot.addEventListener('change', () => change({ rotate: rot.checked }));
    matsBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.materials') }), h('p', { class: 'muted small', text: t('ws.materials.hint') }),
      h('div', { class: 'ws-table-wrap' }, h('table', { class: 'ws-table' }, h('thead', {}, head), h('tbody', {}, ...rows))),
      h('div', { class: 'ws-opts' }, h('label', { class: 'ws-opt', for: 'ws-kerf' }, h('span', { text: t('ws.kerf') }), kerf), h('label', { class: 'set-check ws-opt', for: 'ws-rotate' }, rot, h('span', { text: t('ws.rotate') }))),
      h('div', { class: 'btn-row' }, add));
  };
  // ---- the sketch with ruler (0.40.2): parts at true size, a drawn board becomes a part; made when its tab opens
  const sketchBox = h('section', { class: 'card ws-sketch' });
  function openSketch() {
    if (sketch) return;
    sketch = sketchEditor({
      sketch: b.sketch, parts: b.parts,
      onChange: (sk) => change({ sketch: sk }),
      onNewPart: async ({ w, h: hh }) => {
        const name = await promptDialog(t('sk.asPart'), { label: t('sk.partName'), value: t('sk.partDefault') });
        if (!name || !name.trim()) return null;
        const sheet = b.materials.find((m) => m.form === 'sheet');
        const thick = Number(String(sheet?.material || '').match(/(\d+(?:[.,]\d+)?)\s*mm/)?.[1]?.replace(',', '.')) || null;
        const part = { part: name.trim(), qty: 1, length: Math.max(w, hh), width: Math.min(w, hh), thickness: thick, material: sheet?.material || '', note: '' };
        change({ parts: [...b.parts, part] });
        drawParts();
        toast(t('sk.partAdded', { name: part.part }), 'ok', 4000);
        return part.part;
      },
    });
    sketchBox.append(h('h2', { class: 'ws-h', text: t('sk.title') }), h('p', { class: 'muted small', text: t('sk.lead') }), sketch.el);
  }
  planMain.append(matsBox);
  panels.cut.append(cutBox, drawBox);
  panels.sketch.append(sketchBox);
  panels.buy.append(shopBox);

  // ---- tools and links
  const toolBox = h('section', { class: 'card ws-toolbox' });
  const drawTools = () => {
    const mine = b.tools.map((id) => WORKSHOP_TOOLS.find((x) => x.id === id)).filter(Boolean);
    const offer = WORKSHOP_TOOLS.filter((x) => !b.tools.includes(x.id)).sort((x, y) => Number(y.kinds.includes(b.kind)) - Number(x.kinds.includes(b.kind)));
    const sel = h('select', { class: 'field', id: 'ws-add-tool', 'aria-label': t('ws.addTool') }, h('option', { value: '', text: t('ws.addTool') }),
      ...offer.map((x) => h('option', { value: x.id, text: `${toolName(x)} – ${toolWhat(x)}` })));
    sel.addEventListener('change', () => { if (!sel.value) return; const list = [...b.tools, sel.value]; change({ tools: list }); drawTools(); });
    const linkTitle = h('input', { class: 'field', id: 'ws-link-title', placeholder: t('ws.link.title') });
    const linkUrl = h('input', { class: 'field', id: 'ws-link-url', type: 'url', placeholder: 'https://…' });
    const addLinkBtn = h('button', { type: 'button', class: 'btn small' }, iconEl('plus'), h('span', { text: t('ws.link.add') }));
    addLinkBtn.addEventListener('click', () => {
      const url = linkUrl.value.trim();
      if (!/^https:\/\/[^\s]+$/.test(url)) { toast(t('ws.httpsOnly'), 'error'); return; }
      const links = [...b.links, { title: linkTitle.value.trim() || url.replace(/^https:\/\/(www\.)?/, '').split('/')[0], url }];
      change({ links }, true); drawTools();
    });
    toolBox.replaceChildren(...[h('h2', { class: 'ws-h', text: t('ws.tools.here') }), h('p', { class: 'muted small', text: t('ws.tools.login') }),
      h('div', { class: 'ws-tools' }, ...mine.map((x) => toolCard(x, { onRemove: () => { const list = b.tools.filter((id) => id !== x.id); change({ tools: list }); drawTools(); } }))),
      sel,
      b.links.length ? h('ul', { class: 'ws-links' }, ...b.links.map((l, i) => {
        const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
        rm.addEventListener('click', () => { const links = b.links.filter((_, j) => j !== i); change({ links }, true); drawTools(); });
        return h('li', {}, extLink(l.url, [iconEl('external'), h('span', { text: l.title })]), rm);
      })) : null,
      h('div', { class: 'ws-linkadd' }, linkTitle, linkUrl, addLinkBtn)].filter(Boolean));
  };
  panels.buy.append(toolBox);

  // ---- what is worked out from the tables
  function redrawResults() {
    const plan = planBuild(b);
    drawSummary(plan); drawCut(plan); drawDrawing(plan); drawShop(plan);
    for (const [k, n] of [['plan', b.parts.length], ['cut', plan.groups.reduce((a, g) => a + (g.sheets?.length || 0) + (g.bars?.length || 0), 0)], ['buy', plan.items - plan.done]]) tabBtns[k].querySelector('.ws-tab-n').textContent = n ? String(n) : '';
    // screws and the like have no measures, battens no board: those cells step back (on the phone they are left out)
    partsBox.querySelectorAll('tbody tr').forEach((tr, i) => { const form = b.materials.find((m) => m.material.trim().toLowerCase() === String(b.parts[i]?.material || '').trim().toLowerCase())?.form || ''; tr.dataset.form = form; });
    // what each material is needed for, in its row
    matsBox.querySelectorAll('.ws-need').forEach((td) => {
      const m = b.materials[Number(td.dataset.i)];
      const g = m && plan.groups.find((x) => x.material === m.material);
      td.textContent = !g ? t('ws.need.none') : g.form === 'print' ? `${g.grams} g` : g.form === 'piece' ? t('ws.need.pieces', { n: g.buy }) : t(`ws.need.${g.form}`, { n: g.buy || 0 });
      td.classList.toggle('muted', !g);
    });
  }
  function drawSummary(plan) {
    const problems = plan.groups.flatMap((g) => g.problems.map((p) => t(`ws.problem.${p.code}`, { material: g.material, parts: (p.parts || []).join(', ') })));
    const svg = tpl ? pictureSvg(tpl, b.params, true) : null;
    if (plan.loose.length) problems.push(t('ws.problem.loose', { parts: [...new Set(plan.loose.map((p) => p.part || '?'))].join(', ') }));
    sumBox.classList.toggle('with-pic', !!svg);
    sumBox.replaceChildren(...[svg ? h('div', { class: 'ws-stage' }, svg) : null,
      h('div', { class: 'ws-sum-text' },
        h('div', { class: 'ws-sum-row' },
          h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t('ws.total') }), h('b', { text: plan.items ? priceText(plan) : '–' })),
          plan.done ? h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t('ws.open') }), h('b', { text: money(plan.totalOpen) })) : null),
        plan.items ? h('div', { class: 'ws-sum-bought' }, h('span', { class: 'small muted', text: t('ws.bought', { done: plan.done, n: plan.items }) }), meter(plan.done, plan.items)) : h('p', { class: 'muted small', text: t('ws.sum.empty') }),
        plan.missingPrices.length ? h('p', { class: 'small muted', text: t('ws.missingPrices', { list: plan.missingPrices.join(', ') }) }) : null,
        ...problems.map((p) => h('p', { class: 'small ws-warn' }, iconEl('warn'), h('span', { text: p }))))].filter(Boolean));
  }
  function drawCut(plan) {
    const parts = [];
    const put = (wide, ...els) => parts.push(h('div', { class: `ws-cutgroup${wide ? ' wide' : ''}` }, ...els));
    for (const g of plan.groups) {
      if (g.form === 'sheet' && g.sheets) {
        const waste = g.sheets.length ? Math.round((1 - g.area / (g.sheets.length * g.W * g.H)) * 100) : 0;
        put(g.sheets.length > 1, h('h3', { class: 'ws-h3', text: t('ws.cut.sheets', { material: g.material, n: g.sheets.length, size: `${mm(g.W)} × ${mm(g.H)}`, waste }) }),
          h('div', { class: 'ws-sheets' }, ...g.sheets.map((sh, i) => sheetSvg(sh, g.W, g.H, i + 1))));
      } else if (g.form === 'bar' && g.bars) {
        put(true, h('h3', { class: 'ws-h3', text: t('ws.cut.bars', { material: g.material, n: g.bars.length, len: mm(g.L) }) }), barsSvg(g.bars, g.L));
      } else if (g.form === 'print') {
        put(false, h('h3', { class: 'ws-h3', text: t('ws.cut.print', { material: g.material, grams: g.grams, spool: g.spool }) }));
      }
    }
    const lines = cutLines(plan);
    const copyCut = h('button', { type: 'button', class: 'btn small', id: 'ws-copy-cut' }, iconEl('copy'), h('span', { text: t('ws.copyCut') }));
    copyCut.addEventListener('click', async () => {
      const text = lines.map((g) => `${g.material}${g.stock ? ` (${g.stock})` : ''}\n${g.parts.map((p) => `- ${p.qty} × ${mmPlain(p.length)}${p.width ? ` × ${mmPlain(p.width)}` : ''} mm  ${p.part}`).join('\n')}`).join('\n\n');
      const ok = await copyText(`${b.title}\n\n${text}`);
      toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error');
    });
    cutBox.replaceChildren(h('div', { class: 'ws-headrow' }, h('h2', { class: 'ws-h', text: t('ws.cut') }), lines.length ? copyCut : ''), h('p', { class: 'muted small', text: t('ws.cut.hint', { kerf: mm(b.kerf) }) }),
      ...(parts.length ? [h('div', { class: 'ws-cuts' }, ...parts)] : [h('p', { class: 'muted', text: t('ws.cut.none') })]));
  }
  function drawDrawing(plan) {
    const seen = new Set();
    const items = [];
    for (const g of plan.groups) {
      for (const p of g.parts) {
        if (g.form === 'piece' || !(p.length > 0)) continue;
        const key = `${p.part}|${p.length}|${p.width}|${p.thickness}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(partSvg(p, g.form));
      }
    }
    drawBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.drawing') }), h('p', { class: 'muted small', text: t('ws.drawing.hint') }),
      items.length ? h('div', { class: 'ws-parts-draw' }, ...items) : h('p', { class: 'muted', text: t('ws.cut.none') }));
  }
  function drawShop(plan) {
    const lines = shoppingLines(b, plan);
    const list = h('ul', { class: 'ws-shoplist' }, ...lines.map((x, i) => {
      const box = h('input', { type: 'checkbox', id: `ws-buy-${i}`, checked: x.done ? true : null });
      box.addEventListener('change', () => {
        if (x.extra != null) {
          const items = b.shopping.map((y, j) => (j === x.extra ? { ...y, done: box.checked } : y));
          change({ shopping: items });
        } else {
          const set = new Set(b.bought);
          if (box.checked) set.add(x.key); else set.delete(x.key);
          change({ bought: [...set] });
        }
      });
      const rm = x.extra != null ? h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') }) : null;
      rm?.addEventListener('click', () => { const items = b.shopping.filter((_, j) => j !== x.extra); change({ shopping: items }, true); });
      return h('li', { class: x.done ? 'done' : '' }, h('label', { class: 'set-check', for: `ws-buy-${i}` }, box,
        h('span', { class: 'ws-shop-text' }, h('b', { text: `${qtyText(x)} ${x.text}` }), x.stock && x.form !== 'piece' ? h('span', { class: 'muted small', text: ` ${x.stock}` }) : null)),
        h('span', { class: 'ws-shop-cost', text: money(x.cost) }), x.url ? extLink(x.url, [iconEl('external')], 'icon-btn small') : null, rm);
    }));
    const what = h('input', { class: 'field', id: 'ws-extra', placeholder: t('ws.extra.hint') });
    const qty = numField({ class: 'field ws-small', id: 'ws-extra-qty', 'aria-label': t('ws.col.qty') }, 1, () => {});
    const price = numField({ class: 'field ws-small', id: 'ws-extra-price', placeholder: '€', 'aria-label': t('ws.col.price') }, null, () => {});
    const add = h('button', { type: 'button', class: 'btn small', id: 'ws-extra-add' }, iconEl('plus'), h('span', { text: t('ws.extra.add') }));
    add.addEventListener('click', () => {
      if (!what.value.trim()) { what.focus(); return; }
      const items = [...b.shopping, { done: false, text: what.value.trim(), qty: num(qty.value) ?? 1, price: num(price.value), url: '' }];
      change({ shopping: items }, true);
    });
    what.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click(); shopBox.querySelector('#ws-extra')?.focus(); } });
    shopBox.replaceChildren(h('div', { class: 'ws-headrow' }, h('h2', { class: 'ws-h', text: t('ws.shopping') }), lines.length ? copyBtn : ''), list,
      h('p', { class: 'ws-total' }, h('span', { text: t('ws.total') }), h('b', { text: lines.length ? priceText(plan) : '–' })),
      h('div', { class: 'ws-extra' }, what, qty, price, add));
  }
  const qtyText = (x) => (x.form === 'print' ? `${x.qty} g` : `${x.qty} ×`);

  drawParts(); drawMats(); drawTools(); redrawResults(); markValues?.();
  const kept = loadPref('ws.tab', null);
  showTab(kept?.path === path && TABS.includes(kept.tab) ? kept.tab : 'plan');
  const off = onNodesChange(() => { if (!main.isConnected) off?.(); });
}

// ------------------------------------------------------------------ drawings (SVG, text as text nodes)
const mmPlain = (n) => numText(Math.round(Number(n) * 10) / 10);   // without a dot for thousands, for a list others read
// The build of a template as a picture (0.50.0): every box with its front, top and right side; measures on request.
function pictureSvg(tpl, values = {}, measures = false) {
  const pic = pictureOf(tpl, values);
  if (!pic) return null;
  const KX = 0.42; const KY = 0.27;   // how far one mm to the back goes right and up
  const at = (x, y, z) => `${(x + y * KX).toFixed(1)},${(-z - y * KY).toFixed(1)}`;
  const top = Math.max(...pic.boxes.map((q) => q.z + q.h + (q.y + q.d) * KY));
  const right = Math.max(...pic.boxes.map((q) => q.x + q.w + (q.y + q.d) * KX));
  const fs = Math.max(right, top) / 15;
  const pad = measures ? fs * 0.6 : Math.max(right, top) * 0.03;
  const label = (n) => mm(Math.round(n));
  const left = measures ? fs * (label(pic.h).length * 0.6 + 1.2) : pad;
  const under = measures ? fs * 1.9 : pad;
  const svg = s('svg', { viewBox: `${-left} ${-top - pad} ${left + right + pad + (measures ? fs * 1.5 : 0)} ${top + pad + under}`, class: 'ws-picture', role: 'img', 'aria-label': `${nameOf(tpl)} ${label(pic.w)} × ${label(pic.d)} × ${label(pic.h)} mm` });
  for (const q of pic.boxes) {
    const [x0, x1, y0, y1, z0, z1] = [q.x, q.x + q.w, q.y, q.y + q.d, q.z, q.z + q.h];
    const g = s('g', q.glass ? { class: 'glass' } : {});
    g.append(s('polygon', { class: 'pf', points: [at(x0, y0, z0), at(x1, y0, z0), at(x1, y0, z1), at(x0, y0, z1)].join(' ') }),
      s('polygon', { class: 'pt', points: [at(x0, y0, z1), at(x1, y0, z1), at(x1, y1, z1), at(x0, y1, z1)].join(' ') }),
      s('polygon', { class: 'ps', points: [at(x1, y0, z0), at(x1, y1, z0), at(x1, y1, z1), at(x1, y0, z1)].join(' ') }));
    svg.append(g);
  }
  if (measures) {
    const text = (x, y, anchor, n) => s('text', { x, y, 'font-size': fs, 'text-anchor': anchor, class: 'ws-dim-label' }, label(n));
    svg.append(s('line', { x1: 0, y1: fs * 0.5, x2: pic.w, y2: fs * 0.5, class: 'ws-dim' }), text(pic.w / 2, fs * 1.55, 'middle', pic.w),
      s('line', { x1: -fs * 0.5, y1: 0, x2: -fs * 0.5, y2: -pic.h, class: 'ws-dim' }), text(-fs * 0.8, -pic.h / 2 + fs * 0.35, 'end', pic.h),
      s('line', { x1: pic.w + fs * 0.4, y1: fs * 0.25, x2: pic.w + pic.d * KX + fs * 0.4, y2: -pic.d * KY + fs * 0.25, class: 'ws-dim' }), text(pic.w + pic.d * KX * 0.5 + fs * 0.7, -pic.d * KY * 0.5 + fs * 0.95, 'start', pic.d));
  }
  return svg;
}
function sheetSvg(sh, W, H, n) {
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'ws-sheet', role: 'img', 'aria-label': t('ws.cut.sheetN', { n }) });
  svg.append(s('rect', { x: 0, y: 0, width: W, height: H, class: 'ws-sheet-bg' }));
  const fs = Math.max(W, H) / 24;
  for (const it of sh.items) {
    const g = s('g', {});
    g.append(s('rect', { x: it.x, y: it.y, width: it.w, height: it.h, class: 'ws-piece' }));
    const label = `${it.name} ${mm(it.rot ? it.h : it.w)}×${mm(it.rot ? it.w : it.h)}`;
    if (it.w > fs * 2.5 && it.h > fs * 0.9) g.append(s('text', { x: it.x + it.w / 2, y: it.y + it.h / 2, 'font-size': Math.min(fs, it.h / 2.2, it.w / (label.length * 0.62)), 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'ws-piece-label' }, label));
    g.append(s('title', {}, label));
    svg.append(g);
  }
  return h('figure', { class: 'ws-fig' }, svg, h('figcaption', { class: 'muted small', text: t('ws.cut.sheetN', { n }) + ` · ${Math.round(sh.waste * 100)} % ${t('ws.waste')}` }));
}
function barsSvg(bars, L) {
  const rowH = 46;
  const svg = s('svg', { viewBox: `0 0 ${L} ${bars.length * rowH}`, class: 'ws-bars', role: 'img', 'aria-label': t('ws.cut.barsAll') });
  bars.forEach((bar, r) => {
    const y = r * rowH + 6;
    svg.append(s('rect', { x: 0, y, width: L, height: 30, class: 'ws-sheet-bg' }));
    for (const it of bar.items) {
      svg.append(s('rect', { x: it.at, y, width: it.len, height: 30, class: 'ws-piece' }));
      const label = `${it.name} ${mm(it.len)}`;
      if (it.len > L / 9) svg.append(s('text', { x: it.at + it.len / 2, y: y + 15, 'font-size': Math.min(L / 45, 22), 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'ws-piece-label' }, label));
      svg.append(s('title', {}, label));
    }
  });
  return h('figure', { class: 'ws-fig ws-fig-bars' }, svg, h('figcaption', { class: 'muted small', text: bars.map((x, i) => t('ws.cut.barRest', { n: i + 1, rest: mm(x.rest) })).join(' · ') }));
}
function partSvg(p, form) {
  const Lp = p.length || 0;
  const Wp = form === 'bar' ? Math.max(p.width || 0, Lp / 12) : p.width || Lp / 6;
  const big = Math.max(Lp, Wp);
  const fs = big / 10;
  const top = fs * 2.2;
  const right = p.width ? fs * (String(mm(p.width)).length * 0.62 + 1.6) : fs * 0.5;
  const left = fs * 0.5;
  const svg = s('svg', { viewBox: `${-left} ${-top} ${Lp + left + right} ${Wp + top + fs * 0.5}`, class: 'ws-part', role: 'img', 'aria-label': `${p.part} ${mm(p.length)} × ${mm(p.width)}` });
  svg.append(s('rect', { x: 0, y: 0, width: Lp, height: Wp, class: 'ws-piece' }));
  const tick = fs / 3;
  // length above: line with end marks, the number over it
  const yl = -fs * 0.7;
  svg.append(s('line', { x1: 0, y1: yl, x2: Lp, y2: yl, class: 'ws-dim' }), s('line', { x1: 0, y1: yl - tick, x2: 0, y2: yl + tick, class: 'ws-dim' }), s('line', { x1: Lp, y1: yl - tick, x2: Lp, y2: yl + tick, class: 'ws-dim' }));
  svg.append(s('text', { x: Lp / 2, y: yl - fs * 0.35, 'font-size': fs, 'text-anchor': 'middle', class: 'ws-dim-label' }, mm(p.length)));
  // width to the right
  if (p.width) {
    const xl = Lp + fs * 0.7;
    svg.append(s('line', { x1: xl, y1: 0, x2: xl, y2: Wp, class: 'ws-dim' }), s('line', { x1: xl - tick, y1: 0, x2: xl + tick, y2: 0, class: 'ws-dim' }), s('line', { x1: xl - tick, y1: Wp, x2: xl + tick, y2: Wp, class: 'ws-dim' }));
    svg.append(s('text', { x: xl + fs * 0.45, y: Wp / 2, 'font-size': fs, 'dominant-baseline': 'middle', class: 'ws-dim-label' }, mm(p.width)));
  }
  return h('figure', { class: 'ws-fig ws-fig-part' }, svg,
    h('figcaption', { class: 'small' }, h('b', { text: `${p.qty}× ${p.part}` }), h('span', { class: 'muted', text: [p.thickness ? t('ws.thick', { t: mm(p.thickness) }) : '', p.material, p.note].filter(Boolean).join(' · ') ? ` · ${[p.thickness ? t('ws.thick', { t: mm(p.thickness) }) : '', p.material, p.note].filter(Boolean).join(' · ')}` : '' })));
}

// ------------------------------------------------------------------ prices
// The price a shop page states: its data for machines first (as Daten sammeln reads it), else the first "12,99 €".
export async function fetchPrice(url) {
  const { fetchPage } = await import('../services/research.js');
  const { decodeHtml } = await import('../services/reader-html.js');
  const { offeredPrices, toNumber } = await import('../services/collect.js');
  const page = await fetchPage(url);
  const html = decodeHtml(page.bytes, page.contentType || '');
  const offered = offeredPrices(html);
  if (offered.length) return offered[0];
  const textOf = new DOMParser().parseFromString(html, 'text/html').body?.textContent || '';
  const m = textOf.match(/(\d{1,5}(?:[.,]\d{3})*[.,]\d{2})\s?(?:€|EUR)/) || textOf.match(/(?:€|EUR)\s?(\d{1,5}(?:[.,]\d{3})*[.,]\d{2})/);
  return m ? toNumber(m[1]) : null;
}

// ------------------------------------------------------------------ the widget
export function buildBlockBody(cfg) {
  const box = h('div', { class: 'ws-block' });
  const d = cfg.build ? nodeByPath(cfg.build) : null;
  if (!d) { box.append(h('p', { class: 'muted small', text: t('ws.block.gone') })); return box; }
  box.append(h('p', { class: 'muted small', text: t('ws.block.loading') }));
  getNode(cfg.build).then((node) => {
    if (!node || node.error) return;
    const b = readBuild(node);
    const plan = planBuild(b);
    const open = shoppingLines(b, plan).filter((x) => !x.done);
    box.replaceChildren(...[
      h('a', { class: 'ws-block-head', href: nodeHref(cfg.build) }, iconEl(KIND_ICON[b.kind] || 'hammer'), h('b', { text: b.title })),
      h('div', { class: 'ws-block-sum' }, h('span', { text: `${t('ws.total')} ${money(plan.total)}` }), h('span', { class: 'muted', text: t('ws.bought', { done: plan.done, n: plan.items }) })),
      open.length ? h('ul', { class: 'ws-block-list' }, ...open.slice(0, 5).map((x) => h('li', {}, h('span', { text: `${x.form === 'print' ? `${x.qty} g` : `${x.qty} ×`} ${x.text}` }), h('span', { class: 'muted', text: money(x.cost) })))) : h('p', { class: 'small', text: t('ws.block.allBought') }),
      open.length > 5 ? h('p', { class: 'muted small', text: t('ws.block.more', { n: open.length - 5 }) }) : null].filter(Boolean));
  }).catch(() => {});
  return box;
}
