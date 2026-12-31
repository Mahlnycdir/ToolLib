// Where you are, for Loom (0.53.0: "folgt in jedes Fenster mit Erweiterungen je Modus"): the conversation is the same
// everywhere, and next to it stands what fits the page: on a card a note on it, in a note going on speaking, in a
// project the next step, in the reader what you know about the paper already.
//
//   placeHere()   → { key, kind, path, title, icon, actions: [{ id, act, arg, icon }] }
//
// kind: home | project | note | card | reader | page | kladde | tool. The actions are done in loom-talk.js (runPlace);
// here is only what is on offer. One more view: one more line in placeHere, and its actions in ACTIONS.
import { t } from '../i18n/i18n.js';
import { loadPref } from '../services/prefs.js';
import { nodeByPath } from '../services/search.js';
import { degree } from '../services/relations.js';
import { nodeTitle, typeIcon } from './node-view.js';
import { clipFor } from '../services/research-store.js';
import { moduleById } from './modules.js';

const pathOf = (hash, from) => { try { return hash.slice(from).split('/').map(decodeURIComponent).join('/'); } catch { return ''; } };
export function pageProject(hash = location.hash) {
  if (!hash.startsWith('#/n/projects/')) return '';
  const path = pathOf(hash, 4);
  return nodeByPath(path)?.type === 'project' ? path : '';
}

// 0.55.1: a card that says what it needs, gives or follows from
const ofKnowledge = (p) => { const d = nodeByPath(p.path); return !!d && !['library', 'research', 'clip', 'topic', 'path', 'proof'].includes(d.type) && !!(d.needs?.length || d.gives?.length || d.derived?.length || d.problems?.length); };
const ACTIONS = {
  home: () => [{ id: 'next', act: 'say', arg: t('loom.place.next.say'), icon: 'arrowRight' }, { id: 'aloud', act: 'aloud', icon: 'wave' }],
  project: () => [{ id: 'next', act: 'say', arg: t('loom.place.next.say'), icon: 'arrowRight' }, { id: 'aloud', act: 'aloud', icon: 'wave' }],
  note: (p) => [{ id: 'continue', act: 'continue', arg: p.path, icon: 'mic' }, { id: 'card', act: 'card', arg: p.path, icon: 'blocks' }, { id: 'known', act: 'known', arg: p.title, icon: 'search' }],
  card: (p) => [{ id: 'noteOn', act: 'noteOn', arg: p.path, icon: 'edit' }, degree(nodeByPath(p.path).slug) ? { id: 'linked', act: 'linked', arg: p.path, icon: 'link' } : null,
    ...(ofKnowledge(p) ? [{ id: 'around', act: 'around', arg: p.path, icon: 'route' }, { id: 'learn', act: 'learn', arg: p.path, icon: 'book' }] : [])],
  reader: (p) => [p.path ? { id: 'noteOn', act: 'noteOn', arg: p.path, icon: 'edit' } : null, { id: 'known', act: 'known', arg: p.title, icon: 'search' }],
  page: (p) => [{ id: 'noteOn', act: 'noteOn', arg: p.path, icon: 'edit' }, { id: 'known', act: 'known', arg: p.title, icon: 'search' }],
  kladde: (p) => [{ id: 'noteOn', act: 'noteOn', arg: p.path, icon: 'edit' }],
  tool: () => [],
};

function find() {
  const { hash } = location;
  const node = (kind, d) => ({ kind, path: d.path, title: nodeTitle(d), icon: typeIcon(d.type) });
  if (/^#\/(n|edit)\//.test(hash)) {
    const d = nodeByPath(pathOf(hash, hash.startsWith('#/n/') ? 4 : 7));
    if (!d || d.conflict) return { kind: 'tool', path: '', title: '', icon: 'file' };
    return node(d.type === 'project' ? 'project' : d.type === 'note' ? 'note' : 'card', d);
  }
  const [, m, id] = hash.split('/');
  if (m === 'm' && id === 'library') {
    const d = nodeByPath(loadPref('library.open', null)?.page || '');
    if (d) return node('page', d);
    return { kind: 'tool', path: '', title: t('loom.place.write'), icon: 'edit' };
  }
  if (m === 'm' && id === 'scraper') {
    // the work open in the reader (research-view.js keeps it in research.reading)
    const w = loadPref('research.reading', null)?.work;
    if (w?.title) return { kind: 'reader', path: nodeByPath(w.clip?.path || clipFor(w)?.path || '')?.path || '', title: String(w.title), icon: 'book' };
  }
  if (m === 'm' && id === 'kladde') {
    const d = nodeByPath(loadPref('kladde.last', ''));
    if (d) return node('kladde', d);
  }
  const mod = m === 'm' ? moduleById(id) : null;
  if (mod) return { kind: 'tool', path: '', title: t(`module.${mod.id}.name`), icon: mod.icon };
  if (m === 'settings') return { kind: 'tool', path: '', title: t('nav.settings'), icon: 'settings' };
  return { kind: 'home', path: '', title: t('nav.home'), icon: 'home' };
}

export function placeHere() {
  const p = find();
  return { ...p, key: `${p.kind}|${p.path}|${p.title}`, actions: ACTIONS[p.kind](p).filter(Boolean) };
}
