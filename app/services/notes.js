// Notes (0.15.0): catch a thought in one step, sort it later. A note is a node in your knowledge:
//   notes/<name>.md   type: note; title (its first line), at (when you wrote it), your text below
// A note that belongs to no project waits in the inbox. From there it goes into a project, becomes a card or a
// snippet, starts a search, or is deleted.
import { KNOWLEDGE, exists, removeFile } from './storage.js';
import { createNode, deleteNode, editNode, parseNode, readNodeText, setField, slugify } from './nodes.js';
import { mergeText } from './merge.js';
import { allNodes, forgetNode, nodeBySlug, refreshNode } from './search.js';
import { noteChange } from './sync.js';
import { announce } from './channel.js';
import { addToProject, projects, skipAutoLink } from './projects.js';
import { trashFiles } from './trash.js';
import { t } from '../i18n/i18n.js';

const q = (v) => JSON.stringify(String(v));
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// The first line of a text as a title: without Markdown marks, at most 70 characters.
export function noteTitle(text) {
  // 0.53.1: a photo has no words: the first line that has some, else "Foto"
  const all = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const words = all.map((l) => l.replace(/!\[([^\]]*)\]\([^()\s]+(?:\s+"[^"]*")?\)/g, '$1').trim());
  const line = words.find(Boolean) || (all.length ? t('note.photo') : '');
  const plain = line.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (all, a, b) => b || a).replace(/^#+\s*/, '').replace(/^[-*+]\s+/, '').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
  return plain.length > 70 ? `${plain.slice(0, 69).trimEnd()}…` : plain;
}

export const notes = () => allNodes().filter((d) => d.type === 'note' && !d.conflict).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
// Notes that belong to no project yet, newest first.
export function inbox() {
  const filed = new Set(projects().flatMap((p) => p.links));
  return notes().filter((d) => !filed.has(d.slug));
}

async function freePath(base) {
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const path = `notes/${slug}.md`;
    if (!nodeBySlug(slug) && !(await exists(`${KNOWLEDGE}/${path}`))) return path;
  }
}

// 0.44.1: characters you cannot see (iOS dictation leaves U+FFFC, web text zero-width spaces) stay out of notes
const unseen = (s) => String(s).replace(/[\uFFFC\u200B\u2060\uFEFF\u00AD]/g, '').replace(/[\u2028\u2029]/g, '\n');
export function noteText({ text, at = stamp() }) {
  const body = unseen(text).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  return `---\ntype: note\ntitle: ${q(noteTitle(body) || at.slice(0, 10))}\nat: ${q(at)}\ncreated: ${q(at.slice(0, 10))}\nsource: you\n---\n\n${body}\n`;
}

// Writes a note. project: the path of a project it goes into right away (otherwise the project in focus takes it,
// or it waits in the inbox). inbox: true keeps it out of the project in focus. Returns its path.
export async function capture(text, { project = '', inbox: stay = false } = {}) {
  const body = String(text || '').trim();
  if (!body) throw new Error('Nothing to note');
  const at = stamp();
  const base = `note-${at.slice(0, 10)}-${slugify(noteTitle(body)).slice(0, 32) || 'note'}`.replace(/-+$/, '');
  const path = await createNode(() => freePath(base), noteText({ text: body, at }));
  if (project || stay) skipAutoLink(path);
  await refreshNode(path);
  await noteChange(path, 'added');
  announce([path]);
  if (project) await addToProject(project, [path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')]);
  return path;
}

export async function loadNote(path) {
  const node = parseNode(await readNodeText(path), path);
  return { path, slug: node.slug, title: String(node.meta.title || ''), at: String(node.meta.at || node.meta.created || ''), text: node.body.replace(/^\n+/, '').replace(/\s+$/, '') };
}

// The text of a note as the file keeps it: no invisible characters, no empty end.
export const cleanNote = (text) => unseen(text).replace(/\r\n?/g, '\n').replace(/\s+$/, '');

// Your text changed: the body and, with it, the title (its first line). base: the text you began with (loadNote, or
// what the last saveNote returned). When the file changed meanwhile (a sync, another window, Kladde), both are merged as
// in a sync: nothing of either side goes (0.49.1; before, the editor wrote over it). Without base your text replaces
// what is there. Returns { text, changed, merged }: the text the note has now, whether the file changed, and whether
// something from elsewhere is in it that your editor does not show yet.
export async function saveNote(path, text, base = null) {
  const body = cleanNote(text);
  let now = body;
  const { changed } = await editNode(path, (before) => {
    const m = before.match(/^(﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$))/);
    if (!m) return null;
    const there = cleanNote(before.slice(m[1].length).replace(/^\n+/, ''));
    if (base != null) now = mergeText(cleanNote(base), body, there);
    // nothing of the text changed: the file stays as it is, to the byte
    if (now === there) return null;
    // a handwritten note (0.21.0) keeps the title you gave it in Kladde
    const title = /^ink:\s*\S/m.test(m[1]) ? '' : noteTitle(now);
    const head = title ? setField(m[1], 'title', q(title)) : m[1];
    return `${head}\n${now}\n`;
  });
  if (changed) {
    await refreshNode(path);
    await noteChange(path, 'edited');
    announce([path]);
  }
  return { text: now, changed, merged: now !== body };
}

// 0.46: into the trash (with its handwritten page, extra), unless trash is false (an empty page Kladde throws away)
export async function deleteNote(path, { trash = true, extra = [] } = {}) {
  if (trash && await trashFiles([path, ...extra], { type: 'note' })) { announce([path]); return; }
  for (const p of extra) await removeFile(`${KNOWLEDGE}/${p}`).catch(() => {});
  await deleteNode(path);
  forgetNode(path);
  await noteChange(path, 'removed');
  announce([path]);
}
