// Conversations with Loom (0.37.0, ENTE 19.11.: "mehrere Chats, themenspezifisch, übergreifend nur auf Wunsch",
// "Chat nach einer Sitzung als Dokument oder Karte speichern", "Chats löschen und archivieren").
//
// A chat has a topic: a project (then Loom answers from that project's knowledge, and from everything only when you
// say so: `wide`) or "Allgemein" (all your knowledge). Several chats per topic are fine; one is the current one.
// Kept on this device like the conversation before (pref loom.chats), at most 40 open chats and 200 lines each;
// archived chats stay until you delete them (at most 120). The conversation of 0.33 (pref loom.talk) becomes chats
// once, one per project it touched (loom.talk itself stays as it is).
//
//   { v: 1, current: id, list: [{ id, title, topic: '' | 'projects/x.md', wide, at, made, archived, msgs: [...] }] }
//
// For Python readers: a small in-memory list of dicts, saved as JSON after every change (like json.dump to a file).
import { loadPref } from './prefs.js';
import { nodeByPath } from './search.js';
import { toast } from './ui.js';
import { t } from '../i18n/i18n.js';

const KEY = 'loom.chats';
const MAX_OPEN = 40;
const MAX_ARCHIVED = 120;
const MAX_MSGS = 200;
const newId = (p = 'c') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const clean = (s, n = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const isTopic = (x) => x === '' || /^projects\/[\w.-]+\.md$/.test(String(x));

let state = null;
let full = false;   // said once that nothing can be stored
const listeners = new Set();
export function onChatsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function tell() { for (const f of [...listeners]) { try { f(); } catch (e) { console.warn('chats', e); } } }

function sane(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string') return null;
  return {
    id: c.id.slice(0, 40),
    title: clean(c.title),
    topic: isTopic(c.topic) ? c.topic : '',
    wide: !!c.wide,
    at: Number(c.at) || Date.now(),
    made: Number(c.made) || Number(c.at) || Date.now(),
    archived: !!c.archived,
    saved: typeof c.saved === 'string' ? c.saved.slice(0, 200) : '',
    msgs: Array.isArray(c.msgs) ? c.msgs.filter((m) => m && typeof m === 'object' && typeof m.text === 'string').slice(-MAX_MSGS) : [],
  };
}

function load() {
  if (state) return state;
  const raw = loadPref(KEY, null);
  if (raw && Array.isArray(raw.list)) {
    const list = raw.list.map(sane).filter(Boolean);
    state = { v: 1, current: list.some((c) => c.id === raw.current) ? raw.current : (list.find((c) => !c.archived)?.id || ''), list };
    return state;
  }
  // the conversation before 0.37: one chat per project it touched, the rest "Allgemein"
  const old = loadPref('loom.talk', []);
  const groups = new Map();
  for (const m of Array.isArray(old) ? old : []) {
    if (!m || typeof m.text !== 'string') continue;
    const topic = isTopic(m.project) ? m.project : '';
    if (!groups.has(topic)) groups.set(topic, []);
    groups.get(topic).push(m);
  }
  const list = [...groups].map(([topic, msgs]) => ({ id: newId(), title: '', topic, wide: false, at: msgs[msgs.length - 1]?.at || Date.now(), made: msgs[0]?.at || Date.now(), archived: false, saved: '', msgs: msgs.slice(-MAX_MSGS) }));
  list.sort((a, b) => b.at - a.at);
  state = { v: 1, current: list[0]?.id || '', list };
  if (list.length) save(false);
  return state;
}
function save(notify = true) {
  const s = state;
  // too many open: the oldest go into the archive (0.37.2: before, they were dropped); too many archived: the oldest go
  const open = s.list.filter((c) => !c.archived).sort((a, b) => b.at - a.at);
  for (const c of open.slice(MAX_OPEN)) if (c.id !== s.current) c.archived = true;
  const kept = open.filter((c) => !c.archived);
  const arch = s.list.filter((c) => c.archived).sort((a, b) => b.at - a.at).slice(0, MAX_ARCHIVED);
  s.list = [...kept, ...arch];
  // the device's storage is small (about 5 MB for everything): when it is full, the archive is shortened, oldest first
  // and if that is not enough, the oldest open chats keep only their last lines, then go (never the current one nor the
  // one you used last). 0.56.0: only what is stored gets shorter; until you close Loom every chat is still here.
  const last = [...s.list].sort((a, b) => b.at - a.at)[0]?.id;
  let list = s.list;
  for (let tries = 0; tries < 24; tries++) {
    try { localStorage.setItem(`toollib.${KEY}`, JSON.stringify({ v: 1, current: s.current, list })); full = false; break; } catch (e) {
      const old = list.filter((c) => c.archived);
      const others = list.filter((c) => !c.archived && c.id !== s.current && c.id !== last).sort((a, b) => a.at - b.at);
      const long = others.find((c) => c.msgs.length > 10);
      const less = (from, x) => { const drop = new Set(x.map((c) => c.id)); return from.filter((c) => !drop.has(c.id)); };
      if (old.length) list = less(list, old.slice(-Math.max(1, Math.ceil(old.length / 3))));
      else if (long) list = list.map((c) => (c === long ? { ...c, msgs: c.msgs.slice(-10) } : c));
      else if (others.length) list = less(list, others.slice(0, Math.max(1, Math.ceil(others.length / 3))));
      else { console.warn('chats: storage full', e); if (!full) toast(t('loom.chats.full'), 'error', 8000); full = true; break; }
    }
  }
  if (notify) tell();
}
// another window changed the chats: read again
export function reloadChats() { state = null; load(); tell(); }
// 0.53.0: by itself; before, two windows wrote over each other's chats
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === `toollib.${KEY}`) reloadChats(); });

// ------------------------------------------------------------------ reading
export const allChats = () => load().list;
export const chatById = (id) => load().list.find((c) => c.id === id) || null;
export function openChats(topic = null) {
  return load().list.filter((c) => !c.archived && (topic == null || c.topic === topic)).sort((a, b) => b.at - a.at);
}
export const archivedChats = () => load().list.filter((c) => c.archived).sort((a, b) => b.at - a.at);
// a chat's name: its own, else what its first line says, else its topic
export function chatTitle(c, { topicName = (p) => nodeByPath(p)?.title || '', general = 'General' } = {}) {
  if (!c) return '';
  if (c.title) return c.title;
  const first = c.msgs.find((m) => m.who === 'me' && m.text && !m.spoken?.startsWith?.('wait'));
  if (first) return shortTitle(first.text);
  return c.topic ? topicName(c.topic) || c.topic : general;
}

// 0.37.1 (ENTE: "automatische Titel kürzer fassen"): a few words, at most about 28 characters, cut at a word;
// fill words at the start ("notiere", "was ist", "kannst du") go
const LEAD = /^(?:(?:bitte|hey|loom|also|ok(?:ay)?|und|so)[,\s]+)*(?:notier(?:e)?|schreib(?:e)?|merk dir|kannst du( mir)?|könntest du|wie (?:war|ist)|was (?:war|ist|sind)|what(?:'s| is| are)|note|please)\b[:,\s]*/i;
export function shortTitle(text, max = 28) {
  // 0.37.3: an article left at the start goes too ("Was ist die Bosonisierung?" → "Bosonisierung", not "Die Bosoni…")
  let s = clean(text, 200).replace(LEAD, '').replace(/^(?:der|die|das|den|dem|des|ein|eine|einen|the|a|an)\s+(?=\S)/i, '').replace(/[?!.…:]+$/, '').trim();
  if (!s) s = clean(text, 200);
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s.length <= max) return s;
  const words = s.split(' ');
  let out = '';
  for (const w of words) { if ((out ? `${out} ${w}` : w).length > max) break; out = out ? `${out} ${w}` : w; }
  return `${(out || s.slice(0, max)).replace(/[,;:–-]+$/, '')}…`;
}

// The current chat for a topic: the one open last with that topic (a project's page), or the current one overall
// (the docked conversation). Made when there is none.
export function currentChat(topic = null) {
  const s = load();
  if (topic == null) {
    let c = s.list.find((x) => x.id === s.current && !x.archived);
    if (!c) c = openChats()[0] || newChat('', { quiet: true });
    if (s.current !== c.id) { s.current = c.id; save(false); }
    return c;
  }
  const c = s.current && s.list.find((x) => x.id === s.current && x.topic === topic && !x.archived);
  return c || openChats(topic)[0] || newChat(topic, { quiet: true, select: false });
}

// ------------------------------------------------------------------ changing
export function newChat(topic = '', { title = '', quiet = false, select = true } = {}) {
  const s = load();
  const c = { id: newId(), title: clean(title), topic: isTopic(topic) ? topic : '', wide: false, at: Date.now(), made: Date.now(), archived: false, saved: '', msgs: [] };
  s.list.unshift(c);
  if (select) s.current = c.id;
  save(!quiet);
  return c;
}
export function selectChat(id) {
  const s = load();
  const c = s.list.find((x) => x.id === id);
  if (!c) return null;
  if (c.archived) c.archived = false;
  s.current = id;
  c.at = Math.max(c.at, Date.now() - 1);
  save();
  return c;
}
export function addMessage(chatId, msg) {
  const c = chatById(chatId);
  if (!c) return '';
  const id = newId('m');
  c.msgs = [...c.msgs, { id, at: Date.now(), ...msg }].slice(-MAX_MSGS);
  c.at = Date.now();
  save();
  return id;
}
// a message in any chat (a voice message written down later finds its line wherever it is)
export function editMessage(msgId, patch) {
  for (const c of load().list) {
    const m = c.msgs.find((x) => x.id === msgId);
    if (m) { Object.assign(m, patch); save(); return true; }
  }
  return false;
}
export const messageById = (id) => { for (const c of load().list) { const m = c.msgs.find((x) => x.id === id); if (m) return m; } return null; };
export function renameChat(id, title) { const c = chatById(id); if (!c) return false; c.title = clean(title); save(); return true; }
export function setWide(id, wide) { const c = chatById(id); if (!c) return false; c.wide = !!wide; save(); return true; }
export function markSaved(id, path) { const c = chatById(id); if (!c) return false; c.saved = String(path || '').slice(0, 200); save(); return true; }
export function archiveChat(id, on = true) {
  const s = load();
  const c = chatById(id);
  if (!c) return false;
  c.archived = !!on;
  if (on && s.current === id) s.current = openChats().find((x) => x.id !== id)?.id || '';
  save();
  return true;
}
// → a function that brings it back (Undo)
export function deleteChat(id) {
  const s = load();
  const i = s.list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [gone] = s.list.splice(i, 1);
  const wasCurrent = s.current === id;
  if (wasCurrent) s.current = openChats().find((x) => x.topic === gone.topic)?.id || openChats()[0]?.id || '';
  save();
  return () => { const st = load(); if (!st.list.some((x) => x.id === gone.id)) st.list.splice(Math.min(i, st.list.length), 0, gone); if (wasCurrent) st.current = gone.id; save(); };
}

// ------------------------------------------------------------------ a chat as text
// Markdown of a conversation: who said what, Loom's sources as links ([[slug]]), what Loom made. For a note, a card
// or a page (loom-talk.js saves it).
export function chatMarkdown(c, { me = 'Ich', loom = 'Loom', ai = 'KI', unsure = 'Unsicher:', memory = 'ungeprüft', slugOf = (p) => p.replace(/^.*\//, '').replace(/\.md$/, '') } = {}) {
  const lines = [];
  for (const m of c.msgs) {
    const who = m.who === 'me' ? me : m.ai ? `${m.by?.model || 'Claude'} (${ai})` : loom;   // 0.54: AI stays marked in what you save
    const text = String(m.text || '').trim();
    if (!text && !m.items?.length) continue;
    lines.push(`**${who}:** ${text}`);
    for (const it of m.items || []) lines.push(`- [[${slugOf(it.path)}]]${it.quote ? `: ${String(it.quote).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
    if (m.unsure) lines.push('', `*${unsure}* ${m.unsure}`);
    for (const s of m.sources || []) lines.push(`- ${s.url ? `[${s.title.replace(/[[\]]/g, '')}](${s.url})` : s.title}${s.seen && s.url ? '' : ` (${memory})`}`);
    if (m.made?.href) { const p = decodeURIComponent(String(m.made.href).replace(/^#\/n\//, '')); lines.push(`- → [[${slugOf(p)}]]`); }
    lines.push('');
  }
  return lines.join('\n').trim();
}
