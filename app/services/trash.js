// The trash (0.46): what you delete is kept until you empty it. ENTE (07.12.): "Wenn etwas gelöscht wird (zum Beispiel
// Karte, Note oder ähnliches) soll es einen Papierkorb geben (in den Settings sortiert nach Hinzufügungsdatum) wo man
// das Löschen rückgängig machen kann, mit einem Button daneben, der endgültig löscht, oben ein Button delete all".
//
//   trash/<id>.json   { v: 1, id, at, title, type, files: [{ path, text }], places }
//
// One entry per deletion: a card is one file, a handwritten note its .md and .ink, a library all its sections, a
// project its file and canvas. The entry is a .json, not a .md, so the search, the network and Claude's loom.py do
// not see it; it syncs like every other file, so the trash is the same on every device.
// places says where the thing stood, so it goes back there: the projects and research folders that named it, its
// place in a library, its rank in the focus list, a whole chapter of a library.
//
// "Endgültig löschen" removes the entry from the knowledge. Git keeps every older commit, so the text still sits in
// the history on GitHub; only a rewrite of that history would remove it from there.
import { KNOWLEDGE, exists, listTree, readText, removeFile, writeFile } from './storage.js';
import { isNodeFile, parseNode, titleOf } from './nodes.js';
import { forgetNode, refreshNode } from './search.js';
import { noteChange, noteChanges } from './sync.js';
import { announce } from './channel.js';

const DIR = 'trash';
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const ID = /^[0-9TZ-]{15,24}-[a-z0-9]{4,8}$/;
// Only these files go into the trash and come back from it: a node, a handwritten page, a project canvas.
// An entry that arrives by sync with any other path (or "..") is not written back.
const OK_FILE = /^[a-z0-9_-]+(\/[A-Za-z0-9_.-]+)+\.(md|ink|canvas)$/;
export const okFile = (p) => typeof p === 'string' && OK_FILE.test(p) && !p.includes('..') && (isNodeFile(p) || /\.(ink|canvas)$/.test(p));
const entryPath = (id) => `${DIR}/${id}.json`;

let listeners = new Set();
export const onTrashChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.warn(e); } } };

// Reads the files (paths in the knowledge) and keeps them as one entry. Returns its id; null when nothing was there.
// title/type: what the list shows; places: where it stood (see restore).
export async function keep(paths, { title = '', type = '', places = {} } = {}) {
  const files = [];
  for (const p of paths) {
    if (!okFile(p) || !(await exists(`${KNOWLEDGE}/${p}`))) continue;
    files.push({ path: p, text: await readText(`${KNOWLEDGE}/${p}`) });
  }
  if (!files.length) return null;
  const first = files.find((f) => f.path.endsWith('.md'));
  let name = title; let kind = type;
  if (first && (!name || !kind)) {
    try { const n = parseNode(first.text, first.path); name ||= titleOf({ ...n.meta, slug: n.slug }, 'de', n.slug); kind ||= String(n.meta.type || ''); } catch { /* the path will do */ }
  }
  const at = stamp();
  const id = `${at.replace(/:/g, '-')}-${Math.random().toString(36).slice(2, 8).padEnd(4, '0')}`;
  const entry = { v: 1, id, at, title: String(name || first?.path || files[0].path), type: String(kind || ''), files, places };
  await writeFile(`${KNOWLEDGE}/${entryPath(id)}`, `${JSON.stringify(entry, null, 1)}\n`);
  await noteChange(entryPath(id), 'added');
  changed();
  return id;
}

const valid = (e) => e && e.v === 1 && ID.test(String(e.id)) && Array.isArray(e.files) && e.files.length && e.files.every((f) => okFile(f.path) && typeof f.text === 'string');

async function read(id) {
  if (!ID.test(String(id))) return null;
  try { const e = JSON.parse(await readText(`${KNOWLEDGE}/${entryPath(id)}`)); return valid(e) ? e : null; } catch { return null; }
}

// Everything in the trash, the latest first: [{ id, at, title, type, n (files), paths }].
export async function trashed() {
  if (!(await exists(`${KNOWLEDGE}/${DIR}`))) return [];
  const out = [];
  for (const f of await listTree(`${KNOWLEDGE}/${DIR}`)) {
    if (f.type !== 'file' || !f.path.endsWith('.json')) continue;
    const e = await read(f.path.replace(/^.*\//, '').replace(/\.json$/, ''));
    if (e) out.push({ id: e.id, at: e.at, title: e.title, type: e.type, n: e.files.length, paths: e.files.map((x) => x.path) });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export class RestoreError extends Error { constructor(code, path = '') { super(code); this.code = code; this.path = path; } }

// Writes the files back and puts them where they stood; the entry leaves the trash. A file that exists again under
// the same name (made anew since) is not overwritten: nothing is restored then (RestoreError 'taken').
export async function restore(id) {
  const e = await read(id);
  if (!e) throw new RestoreError('gone');
  for (const f of e.files) if (await exists(`${KNOWLEDGE}/${f.path}`)) throw new RestoreError('taken', f.path);
  for (const f of e.files) await writeFile(`${KNOWLEDGE}/${f.path}`, f.text);
  const nodes = e.files.filter((f) => isNodeFile(f.path)).map((f) => f.path);
  // 0.58.0: back where it stood, not into the project in focus (a note of the inbox ended up there)
  const { skipAutoLink } = await import('./projects.js');
  for (const p of nodes) { skipAutoLink(p); await refreshNode(p); }
  await noteChanges(e.files.map((f) => [f.path, 'added']));
  await putBack(e.places || {}, e.files);
  await removeFile(`${KNOWLEDGE}/${entryPath(e.id)}`);
  await noteChange(entryPath(e.id), 'removed');
  announce(nodes);
  changed();
  return e;
}

// Back where it stood. The stores are loaded when needed (they import this file for their own deletions).
async function putBack(places, files) {
  const slugOf = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '');
  const main = files.find((f) => isNodeFile(f.path));
  const slug = main ? slugOf(main.path) : '';
  const projects = await import('./projects.js');
  if (slug) {
    for (const p of places.projects || []) await projects.addToProject(p, [slug]).catch(() => {});
    if (places.folders?.length) { const r = await import('./research-store.js'); for (const f of places.folders) await r.addToFolder(f, slug).catch(() => {}); }
    if (places.rank) projects.addToFocus(main.path, places.rank - 1);
    if (places.wasFocus) projects.setFocus(main.path);
  }
  const lib = places.page || places.chapter ? await import('./library-store.js') : null;
  if (places.page && slug) await lib.placePage(places.page.lib, slug, places.page.chapter, places.page.index).catch(() => {});
  if (places.chapter) await lib.restoreChapter(places.chapter.lib, places.chapter.index, places.chapter.chapter).catch(() => {});
}

// Gone for good: one entry, or all.
export async function purge(id) {
  if (!ID.test(String(id)) || !(await exists(`${KNOWLEDGE}/${entryPath(id)}`))) return false;
  await removeFile(`${KNOWLEDGE}/${entryPath(id)}`);
  await noteChange(entryPath(id), 'removed');
  changed();
  return true;
}
export async function purgeAll() {
  const all = await trashed();
  for (const e of all) await removeFile(`${KNOWLEDGE}/${entryPath(e.id)}`).catch(() => {});
  if (all.length) await noteChanges(all.map((e) => [entryPath(e.id), 'removed']));
  changed();
  return all.length;
}

// For the stores: keep the files, then delete them as before. Returns the id of the entry.
export async function trashFiles(paths, meta = {}) {
  const id = await keep(paths, meta);
  for (const p of paths) {
    if (!okFile(p) || !(await exists(`${KNOWLEDGE}/${p}`))) continue;
    await removeFile(`${KNOWLEDGE}/${p}`);
    if (isNodeFile(p)) forgetNode(p);
  }
  await noteChanges(paths.map((p) => [p, 'removed']));
  return id;
}
