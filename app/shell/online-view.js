// Online tools (0.50.0): programs on the web you work with, in their own place in the bar (#/m/online). ENTE (06.12.):
// "online Tool Tinkercad hinzufügen … einen neuen Abschnitt Online Tools in der Bar. Die anderen Programme können wir
// noch als offen lassen." The list is WORKSHOP_TOOLS in services/workshop.js: use: true stands on top, the rest is
// "still open", by kind. A tool opens in a new tab and can hang on a project as a link; a build of the workshop uses
// the same cards (toolCard) and the same question for a project (pickProject).
import { h, toast, modal } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { projects, addLink } from '../services/projects.js';
import { KINDS, KIND_ICON, WORKSHOP_TOOLS } from '../services/workshop.js';
import { pageHead } from './views.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
export const toolWhat = (x) => (getLang() === 'de' ? x.what_de || x.what : x.what);
export const toolName = (x) => (getLang() === 'de' ? x.name_de || x.name : x.name);
export const extLink = (url, children, cls = '') => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls }, ...children);

export async function pickProject(title) {
  const list = projects().filter((p) => p.state !== 'done');
  if (!list.length) { toast(t('ws.noProjects'), 'info', 4000); return null; }
  const sel = h('select', { class: 'field', id: 'ws-pick-project' }, ...list.map((p) => h('option', { value: p.path, text: p.title })));
  const ok = await modal({ title, body: h('div', { class: 'form' }, h('label', { class: 'field-label', for: 'ws-pick-project', text: t('ws.project') }), sel),
    actions: [{ label: t('action.cancel'), value: null }, { label: t('action.ok'), value: 'ok', kind: 'primary' }] });
  return ok === 'ok' ? list.find((p) => p.path === sel.value) || null : null;
}

// One tool: the whole upper part opens it, below it hangs on a project; big: one you work with
export function toolCard(x, { onRemove, big = false } = {}) {
  const hang = h('button', { type: 'button', class: 'btn small' }, iconEl('target'), h('span', { text: t('ws.tool.toProject') }));
  hang.addEventListener('click', async () => {
    const p = await pickProject(t('ws.tool.toProject'));
    if (!p) return;
    await addLink(p.path, toolName(x), x.url);
    toast(t('ws.tool.added', { tool: toolName(x), project: p.title }), 'ok');
  });
  const rm = onRemove ? h('button', { type: 'button', class: 'icon-btn small', title: t('action.remove'), 'aria-label': t('action.remove'), html: icon('close') }) : null;
  rm?.addEventListener('click', onRemove);
  const open = big ? extLink(x.url, [iconEl('external'), h('span', { text: t('online.open', { tool: toolName(x) }) })], 'btn primary ws-tool-open') : null;
  return h('div', { class: `card ws-tool${big ? ' big' : ''}` },
    extLink(x.url, [iconEl(KIND_ICON[x.kinds[0]], 'tile'), h('span', { class: 'ws-tool-text' }, h('b', { text: toolName(x) }), h('span', { class: 'muted small', text: toolWhat(x) })), big ? null : iconEl('external', 'ws-tool-ext')].filter(Boolean), 'ws-tool-name'),
    h('div', { class: 'btn-row' }, open, hang, rm));
}

export function renderOnline(main) {
  main.dataset.view = 'online';
  main.append(pageHead({ title: t('module.online.name'), lead: t('online.lead') }));
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('online.mine') }),
    h('div', { class: 'ws-tools' }, ...WORKSHOP_TOOLS.filter((x) => x.use).map((x) => toolCard(x, { big: true })))));
  const rest = WORKSHOP_TOOLS.filter((x) => !x.use);
  main.append(h('section', { class: 'ws-sec' }, h('h2', { class: 'ws-h', text: t('online.rest') }), h('p', { class: 'muted small', text: t('online.rest.hint') }),
    ...['print', 'electronics', 'metal', 'repair', ...KINDS].filter((k, i, a) => a.indexOf(k) === i).map((k) => {
      const list = rest.filter((x) => x.kinds[0] === k);
      return list.length ? h('div', { class: 'ws-toolgroup' }, h('h3', { class: 'ws-h3', text: t(`ws.kind.${k}`) }), h('div', { class: 'ws-tools' }, ...list.map((x) => toolCard(x)))) : null;
    }).filter(Boolean)));
}
