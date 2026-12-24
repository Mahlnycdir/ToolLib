// The workshop (0.40): the build calculator for every project in which something gets built. The rules and the file
// format live in services/workshop.js; this file draws and saves.
//
//   #/m/workshop                 your builds (cost, what is bought), templates, online tools by kind, build paths
//   #/m/workshop/new?template=…&project=…   a new build from a template, for a project (or none)
//   #/n/nodes/builds/<slug>.md   one build: values of its template, parts, materials (with "Get price"), cutting plan
//                                drawn per board and bar, drawing with measures, shopping list, tools and links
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
import { projects, addToProject, removeFromProject, addLink, addProjectBlock, skipAutoLink } from '../services/projects.js';
import { newBlockId } from '../services/widget-store.js';
import { pathsOf } from '../services/paths.js';
import {
  DIR, KINDS, KIND_ICON, FORMS, TEMPLATES, WORKSHOP_TOOLS, templateById, toolsFor, readBuild, planBuild, shoppingLines,
  fromTemplate, buildText, withParts, withMaterials, withShopping, withLinks, withSketch, num,
} from '../services/workshop.js';
import { pageHead } from './views.js';
import { nodeHref } from './node-view.js';
import { sketchEditor } from './sketch.js';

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
const toolWhat = (x) => (getLang() === 'de' ? x.what_de || x.what : x.what);
const extLink = (url, children, cls = '') => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls }, ...children);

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

  // your builds, with cost and how much is bought (each read once)
  const grid = h('div', { class: 'ws-builds' });
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.builds') }),
    list.length ? grid : h('p', { class: 'muted', text: t('ws.none') })));
  for (const d of list) {
    const tile = h('a', { class: 'card ws-build', href: nodeHref(d.path) }, iconEl(KIND_ICON[d.kind] || 'hammer', 'tile'),
      h('span', { class: 'ws-build-text' }, h('b', { text: d.title }), h('span', { class: 'muted small ws-build-meta', text: t(`ws.kind.${d.kind || 'other'}`) })));
    grid.append(tile);
    getNode(d.path).then((node) => {
      if (!node || node.error) return;
      const b = readBuild(node);
      const p = planBuild(b);
      const proj = projectOf(b);
      tile.querySelector('.ws-build-meta').textContent = [t(`ws.kind.${b.kind}`), proj?.title, money(p.total), t('ws.bought', { done: p.done, n: p.items })].filter(Boolean).join(' · ');
    }).catch(() => {});
  }

  // templates
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.templates') }), h('p', { class: 'muted small', text: t('ws.templates.hint') }),
    h('div', { class: 'ws-tpls' }, ...TEMPLATES.map((x) => h('a', { class: 'card ws-tpl', href: `#/m/workshop/new?template=${x.id}` }, iconEl(x.icon, 'tile'),
      h('span', {}, h('b', { text: nameOf(x) }), h('span', { class: 'muted small', text: t(`ws.kind.${x.kind}`) })))))));

  // online tools by kind
  main.append(toolsSection(go));

  // build paths
  const ways = [...new Set([...pathsOf('craft'), ...pathsOf('printing'), ...pathsOf().filter((d) => (d.tags || []).includes('workshop'))])];
  if (ways.length) {
    main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.paths') }), h('p', { class: 'muted small', text: t('ws.paths.hint') }),
      h('ul', { class: 'ws-paths' }, ...ways.map((d) => h('li', {}, h('a', { href: nodeHref(d.path) }, iconEl('route'), h('span', { text: d.title_de && getLang() === 'de' ? d.title_de : d.title })))))));
  }
}

function toolsSection() {
  let kind = 'wood';
  const chips = h('div', { class: 'ws-kinds', role: 'tablist', 'aria-label': t('ws.tools') });
  const box = h('div', { class: 'ws-tools' });
  const draw = () => {
    chips.replaceChildren(...KINDS.map((k) => {
      const b = h('button', { type: 'button', class: `chip${k === kind ? ' on' : ''}`, role: 'tab', 'aria-selected': String(k === kind) }, iconEl(KIND_ICON[k]), h('span', { text: t(`ws.kind.${k}`) }));
      b.addEventListener('click', () => { kind = k; draw(); });
      return b;
    }));
    box.replaceChildren(...toolsFor(kind).map((x) => toolCard(x)));
  };
  draw();
  return h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('ws.tools') }), h('p', { class: 'muted small', text: t('ws.tools.hint') }), chips, box);
}
function toolCard(x, { onRemove } = {}) {
  const hang = h('button', { type: 'button', class: 'btn small' }, iconEl('target'), h('span', { text: t('ws.tool.toProject') }));
  hang.addEventListener('click', async () => {
    const p = await pickProject(t('ws.tool.toProject'));
    if (!p) return;
    await addLink(p.path, x.name, x.url);
    toast(t('ws.tool.added', { tool: x.name, project: p.title }), 'ok');
  });
  const rm = onRemove ? h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') }) : null;
  rm?.addEventListener('click', onRemove);
  return h('div', { class: 'card ws-tool' },
    extLink(x.url, [iconEl('external'), h('b', { text: x.name })], 'ws-tool-name'),
    h('span', { class: 'muted small', text: toolWhat(x) }), h('div', { class: 'btn-row' }, hang, rm));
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

async function pickProject(title, { none = false } = {}) {
  const list = projects().filter((p) => p.state !== 'done');
  if (!list.length) { toast(t('ws.noProjects'), 'info', 4000); return null; }
  const sel = h('select', { class: 'field', id: 'ws-pick-project' }, ...(none ? [h('option', { value: '', text: t('ws.project.none') })] : []), ...list.map((p) => h('option', { value: p.path, text: p.title })));
  const ok = await modal({ title, body: h('div', { class: 'form' }, h('label', { class: 'field-label', for: 'ws-pick-project', text: t('ws.project') }), sel),
    actions: [{ label: t('action.cancel'), value: null }, { label: t('action.ok'), value: 'ok', kind: 'primary' }] });
  return ok === 'ok' ? list.find((p) => p.path === sel.value) || null : null;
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
  const values = {};
  const showPreview = () => {
    try {
      const r = fromTemplate(tpl, values, getLang());
      preview.textContent = r.parts.length ? t('ws.new.preview', { parts: r.parts.reduce((a, p) => a + p.qty, 0), list: r.parts.slice(0, 6).map((p) => `${p.qty}× ${p.part}`).join(', ') }) : t('ws.new.free');
    } catch { preview.textContent = ''; }
  };
  const drawParams = () => {
    params.replaceChildren(...tpl.params.map((p) => {
      const inp = h('input', { class: 'field', id: `ws-p-${p.key}`, type: 'number', step: 'any', inputmode: 'decimal', value: String(values[p.key] ?? p.value) });
      inp.addEventListener('input', () => { values[p.key] = num(inp.value); showPreview(); });
      return h('label', { class: 'set-field ws-param', for: `ws-p-${p.key}` }, h('span', { class: 'field-label', text: labelOf(p) + (p.unit ? ` (${p.unit})` : '') }), inp);
    }));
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
    h('span', { class: 'field-label', text: t('ws.template') }), tiles,
    params, preview,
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
    redrawResults();
    flush();
    if (now) flush.flush();
  };
  // leaving the page saves what is still waiting
  const leave = () => flush.flush();
  window.addEventListener('pagehide', leave);
  window.addEventListener('hashchange', leave, { once: true });

  // ---- head
  const copyBtn = h('button', { type: 'button', class: 'btn' }, iconEl('copy'), h('span', { text: t('ws.copyList') }));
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
  main.append(pageHead({ kicker: `${t('module.workshop.name')} · ${t(`ws.kind.${b.kind}`)}${tpl ? ` · ${nameOf(tpl)}` : ''}`, title: b.title, actions: [projBtn, widgetBtn, copyBtn, editBtn, delBtn] }));
  if (offered(path)) main.append(draftLine(async () => { change(offered(path).filed); withdraw(path); await flush.flush(); window.dispatchEvent(new HashChangeEvent('hashchange')); }));
  if (back) flush();

  const sumBox = h('section', { class: 'card ws-sum', 'aria-live': 'polite' });
  const cutBox = h('section', { class: 'card ws-cut' });
  const drawBox = h('section', { class: 'card ws-draw' });
  const shopBox = h('section', { class: 'card ws-shop' });
  main.append(sumBox);

  // ---- template values
  if (tpl && tpl.params.length) {
    const vals = { ...b.params };
    const grid = h('div', { class: 'ws-params' }, ...tpl.params.map((p) => {
      const inp = h('input', { class: 'field', id: `wsb-p-${p.key}`, type: 'number', step: 'any', inputmode: 'decimal', value: String(vals[p.key] ?? p.value) });
      inp.addEventListener('input', () => { vals[p.key] = num(inp.value); });
      return h('label', { class: 'set-field ws-param', for: `wsb-p-${p.key}` }, h('span', { class: 'field-label', text: labelOf(p) + (p.unit ? ` (${p.unit})` : '') }), inp);
    }));
    const again = h('button', { type: 'button', class: 'btn', id: 'ws-recalc' }, iconEl('refresh'), h('span', { text: t('ws.recalc') }));
    again.addEventListener('click', async () => {
      if (!(await confirmDialog(t('ws.recalc'), t('ws.recalc.confirm'), { okLabel: t('ws.recalc') }))) return;
      const r = fromTemplate(tpl, vals, lang);
      // prices and sources you set stay with materials of the same name
      const mats = r.materials.map((m) => { const old = b.materials.find((x) => x.material.toLowerCase() === m.material.toLowerCase()); return old ? { ...m, price: old.price, source: old.source, stock: old.stock || m.stock } : m; });
      change({ params: r.params, parts: r.parts, materials: mats }, true);
      drawParts(); drawMats();
    });
    main.append(h('section', { class: 'card ws-tplbox' }, h('h2', { class: 'ws-h', text: t('ws.values', { name: nameOf(tpl) }) }), grid, h('div', { class: 'btn-row' }, again)));
  }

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
      const inp = h('input', { class: 'ws-cell', type, step: type === 'number' ? 'any' : null, inputmode: type === 'number' ? 'decimal' : null, value: p[key] == null ? '' : String(p[key]), 'aria-label': t(`ws.col.${key}`), list: key === 'material' ? 'ws-mats' : null });
      inp.addEventListener('input', () => {
        const parts = b.parts.map((x, j) => (j === i ? { ...x, [key]: type === 'number' ? num(inp.value) : inp.value } : x));
        change({ parts });
      });
      // 0.40.1: a material named here that the table does not know yet gets its row by itself, its form guessed from
      // the measures (length and width: board; only length: batten; neither: piece)
      if (key === 'material') inp.addEventListener('change', () => ensureMaterial(i));
      return h('td', { class: `ws-c-${key}` }, inp);
    };
    const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
    rm.addEventListener('click', () => { const parts = b.parts.filter((_, j) => j !== i); change({ parts }); drawParts(); });
    return h('tr', {}, cellIn('part'), cellIn('qty', 'number'), cellIn('length', 'number'), cellIn('width', 'number'), cellIn('thickness', 'number'), cellIn('material'), cellIn('note'), h('td', {}, rm));
  };
  main.append(partsBox);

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
      const price = h('input', { class: 'ws-cell', type: 'number', step: 'any', inputmode: 'decimal', value: m.price == null ? '' : String(m.price), placeholder: t(`ws.per.${m.form}`), 'aria-label': t('ws.col.price') });
      price.addEventListener('input', () => upd('price', num(price.value)));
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
          else { price.value = String(n); upd('price', n); toast(t('ws.getPrice.ok', { price: money(n) }), 'ok'); }
        } catch (e) { toast(t('ws.getPrice.failed', { error: e.message || String(e) }), 'error', 5000); }
        get.disabled = false;
      });
      const rm = h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') });
      rm.addEventListener('click', () => { const mats = b.materials.filter((_, j) => j !== i); change({ materials: mats }); drawMats(); drawParts(); });
      return h('tr', {}, h('td', {}, name), h('td', {}, form), h('td', {}, stock), h('td', {}, price), h('td', { class: 'ws-c-source' }, src, get), h('td', { class: 'ws-need small', 'data-i': String(i) }), h('td', {}, rm));
    });
    const add = h('button', { type: 'button', class: 'btn small', id: 'ws-add-mat' }, iconEl('plus'), h('span', { text: t('ws.addMat') }));
    add.addEventListener('click', () => { const mats = [...b.materials, { material: t('ws.newMat'), form: 'sheet', stock: '2500x1250', price: null, source: '' }]; change({ materials: mats }); drawMats(); drawParts(); });
    const kerf = h('input', { class: 'field ws-small', id: 'ws-kerf', type: 'number', step: '0.5', min: '0', value: String(b.kerf) });
    kerf.addEventListener('input', () => change({ kerf: num(kerf.value) ?? 0 }));
    const rot = h('input', { type: 'checkbox', id: 'ws-rotate', checked: b.rotate ? true : null });
    rot.addEventListener('change', () => change({ rotate: rot.checked }));
    matsBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.materials') }), h('p', { class: 'muted small', text: t('ws.materials.hint') }),
      h('div', { class: 'ws-table-wrap' }, h('table', { class: 'ws-table' }, h('thead', {}, head), h('tbody', {}, ...rows))),
      h('div', { class: 'ws-opts' }, h('label', { class: 'ws-opt', for: 'ws-kerf' }, h('span', { text: t('ws.kerf') }), kerf), h('label', { class: 'set-check ws-opt', for: 'ws-rotate' }, rot, h('span', { text: t('ws.rotate') }))),
      h('div', { class: 'btn-row' }, add));
  };
  // ---- the sketch with ruler (0.40.2): parts at true size, a drawn board becomes a part
  let sketch = null;
  const sketchBox = h('section', { class: 'card ws-sketch' });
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
  main.append(matsBox, sketchBox, cutBox, drawBox, shopBox);

  // ---- tools and links
  const toolBox = h('section', { class: 'card ws-toolbox' });
  const drawTools = () => {
    const mine = b.tools.map((id) => WORKSHOP_TOOLS.find((x) => x.id === id)).filter(Boolean);
    const offer = WORKSHOP_TOOLS.filter((x) => !b.tools.includes(x.id)).sort((x, y) => Number(y.kinds.includes(b.kind)) - Number(x.kinds.includes(b.kind)));
    const sel = h('select', { class: 'field', id: 'ws-add-tool', 'aria-label': t('ws.addTool') }, h('option', { value: '', text: t('ws.addTool') }),
      ...offer.map((x) => h('option', { value: x.id, text: `${x.name} – ${toolWhat(x)}` })));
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
  main.append(toolBox);

  // ---- what is worked out from the tables
  function redrawResults() {
    const plan = planBuild(b);
    drawSummary(plan); drawCut(plan); drawDrawing(plan); drawShop(plan);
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
    const priced = plan.missingPrices.length < plan.items;
    if (plan.loose.length) problems.push(t('ws.problem.loose', { parts: [...new Set(plan.loose.map((p) => p.part || '?'))].join(', ') }));
    sumBox.replaceChildren(...[
      h('div', { class: 'ws-sum-row' },
        h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t('ws.total') }), h('b', { text: priced ? money(plan.total) : '–' })),
        h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t('ws.open') }), h('b', { text: priced ? money(plan.totalOpen) : '–' })),
        h('div', { class: 'ws-big' }, h('span', { class: 'muted small', text: t('ws.shopping') }), h('b', { text: t('ws.bought', { done: plan.done, n: plan.items }) }))),
      plan.missingPrices.length ? h('p', { class: 'small ws-warn', text: t('ws.missingPrices', { list: plan.missingPrices.join(', ') }) }) : null,
      ...problems.map((p) => h('p', { class: 'small ws-warn' }, iconEl('warn'), h('span', { text: p })))].filter(Boolean));
  }
  function drawCut(plan) {
    const parts = [];
    for (const g of plan.groups) {
      if (g.form === 'sheet' && g.sheets) {
        const waste = g.sheets.length ? Math.round((1 - g.area / (g.sheets.length * g.W * g.H)) * 100) : 0;
        parts.push(h('h3', { class: 'ws-h3', text: t('ws.cut.sheets', { material: g.material, n: g.sheets.length, size: `${mm(g.W)} × ${mm(g.H)}`, waste }) }),
          h('div', { class: 'ws-sheets' }, ...g.sheets.map((sh, i) => sheetSvg(sh, g.W, g.H, i + 1))));
      } else if (g.form === 'bar' && g.bars) {
        parts.push(h('h3', { class: 'ws-h3', text: t('ws.cut.bars', { material: g.material, n: g.bars.length, len: mm(g.L) }) }), barsSvg(g.bars, g.L));
      } else if (g.form === 'print') {
        parts.push(h('h3', { class: 'ws-h3', text: t('ws.cut.print', { material: g.material, grams: g.grams, spool: g.spool }) }));
      }
    }
    cutBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.cut') }), h('p', { class: 'muted small', text: t('ws.cut.hint', { kerf: mm(b.kerf) }) }),
      ...(parts.length ? parts : [h('p', { class: 'muted', text: t('ws.cut.none') })]));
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
    const qty = h('input', { class: 'field ws-small', id: 'ws-extra-qty', type: 'number', min: '1', step: 'any', value: '1', 'aria-label': t('ws.col.qty') });
    const price = h('input', { class: 'field ws-small', id: 'ws-extra-price', type: 'number', step: 'any', placeholder: '€', 'aria-label': t('ws.col.price') });
    const add = h('button', { type: 'button', class: 'btn small', id: 'ws-extra-add' }, iconEl('plus'), h('span', { text: t('ws.extra.add') }));
    add.addEventListener('click', () => {
      if (!what.value.trim()) { what.focus(); return; }
      const items = [...b.shopping, { done: false, text: what.value.trim(), qty: num(qty.value) ?? 1, price: num(price.value), url: '' }];
      change({ shopping: items }, true);
    });
    shopBox.replaceChildren(h('h2', { class: 'ws-h', text: t('ws.shopping') }), list,
      h('p', { class: 'ws-total' }, h('span', { text: t('ws.total') }), h('b', { text: money(plan.total) })),
      h('div', { class: 'ws-extra' }, what, qty, price, add));
  }
  const qtyText = (x) => (x.form === 'print' ? `${x.qty} g` : `${x.qty} ×`);

  drawParts(); drawMats(); drawTools(); redrawResults();
  const off = onNodesChange(() => { if (!main.isConnected) off?.(); });
}

// ------------------------------------------------------------------ drawings (SVG, text as text nodes)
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
