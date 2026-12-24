// Storage service: files on this device in IndexedDB through LightningFS. Taken from Kobra's storage.js.
// Changes for Toollib: one file system "toollib" with two areas, /knowledge (the knowledge repository)
// and /projects (code projects, later from Kobra). Kobra keeps its own file system "kobra".
import { LightningFS } from '../../vendor/git.js';

export const fs = new LightningFS('toollib');
export const pfs = fs.promises;
export const KNOWLEDGE = '/knowledge';
export const PROJECTS = '/projects';

const enc = new TextEncoder();
const dec = new TextDecoder();

export const join = (...p) => p.filter(Boolean).join('/').replace(/\/+/g, '/');
export const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const basename = (p) => p.slice(p.lastIndexOf('/') + 1);

// LightningFS writes its table of contents lazily. Save it right after every change,
// so nothing is lost when iOS closes the app.
let flushing = null;
let flushAgain = false;
export function flush() {
  if (flushing) { flushAgain = true; return flushing; }
  flushing = (async () => {
    do {
      flushAgain = false;
      try { await pfs.flush(); } catch { /* next attempt */ }
    } while (flushAgain);
    flushing = null;
  })();
  return flushing;
}

export async function exists(p) {
  try { await pfs.stat(p); return true; } catch { return false; }
}

export async function mkdirp(p) {
  const parts = p.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += '/' + part;
    try { await pfs.mkdir(cur); } catch (e) { if (e.code !== 'EEXIST' && !(await exists(cur))) throw e; }
  }
}

export async function readText(p) {
  const data = await pfs.readFile(p);
  return typeof data === 'string' ? data : dec.decode(data);
}

export async function readBytes(p) {
  const data = await pfs.readFile(p);
  return typeof data === 'string' ? enc.encode(data) : data;
}

// ------------------------------------------------------------------ one queue per file (0.49.1)
// Two changes of the same file at the same moment (a timer that books, a card that joins, you ticking a step) used to
// read the same text, and the later write dropped the earlier one. Now everything that writes a file waits in line:
//   editFile(p, fn)   reads, asks fn for the new text and writes it, with nobody in between
//   writeFile, removeFile   wait in the same line
// With navigator.locks the line is shared by all windows of Loom (Safari 15.4+); without it, it holds in this window.
// For Python readers: a dict of asyncio.Lock, one per path. Inside inLine/editFile never call writeFile, removeFile or
// editFile for the same path (it would wait for itself): use put and drop there.
const tails = new Map();
export function inLine(p, fn) {
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (locks) return locks.request(`toollib-file:${p}`, () => fn());
  const next = (tails.get(p) || Promise.resolve()).then(() => fn());
  const tail = next.catch(() => {}).then(() => { if (tails.get(p) === tail) tails.delete(p); });
  tails.set(p, tail);
  return next;
}

// The bare writes, only for code that already stands first in the line of p.
export async function put(p, data, { noFlush = false } = {}) {
  await mkdirp(dirname(p));
  await pfs.writeFile(p, typeof data === 'string' ? enc.encode(data) : data, { mode: 0o644 });
  if (!noFlush) await flush();
}
export async function drop(p, { noFlush = false } = {}) {
  try { await pfs.unlink(p); } catch { /* already gone */ }
  if (!noFlush) await flush();
}

export const writeFile = (p, data, opts) => inLine(p, () => put(p, data, opts));
export const removeFile = (p, opts) => inLine(p, () => drop(p, opts));

// fn(text) gets the text as it is now (null: there is no such file) and returns the new text, or null when there is
// nothing to do. Resolves to { changed, had, before, text }: text is what the file holds afterwards.
export function editFile(p, fn, opts) {
  return inLine(p, async () => {
    const had = await exists(p);
    const before = had ? await readText(p) : null;
    const next = await fn(before);
    if (next == null || next === before) return { changed: false, had, before, text: before };
    await put(p, next, opts);
    return { changed: true, had, before, text: next };
  });
}

export async function rmrf(p) {
  await rmrfInner(p);
  await flush();
}

async function rmrfInner(p) {
  let st;
  try { st = await pfs.stat(p); } catch { return; }
  if (st.isDirectory()) {
    for (const name of await pfs.readdir(p)) await rmrfInner(`${p}/${name}`);
    await pfs.rmdir(p);
  } else {
    await pfs.unlink(p);
  }
}

// All files below dir (without .git), relative to dir.
export async function listTree(dir, { includeGit = false } = {}) {
  const out = [];
  async function walk(rel) {
    const full = rel ? `${dir}/${rel}` : dir;
    let names;
    try { names = await pfs.readdir(full); } catch { return; }
    names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const name of names) {
      if (!includeGit && name === '.git') continue;
      const r = rel ? `${rel}/${name}` : name;
      const st = await pfs.stat(`${dir}/${r}`);
      if (st.isDirectory()) {
        out.push({ path: r, type: 'dir' });
        await walk(r);
      } else {
        out.push({ path: r, type: 'file', size: st.size, mtime: st.mtimeMs });
      }
    }
  }
  await walk('');
  return out;
}

export async function storageInfo() {
  const info = { persisted: false, usage: 0, quota: 0 };
  try {
    if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      info.usage = e.usage || 0;
      info.quota = e.quota || 0;
    }
  } catch { /* not available */ }
  return info;
}

// Asks the browser to keep the files even when space runs low.
export async function requestPersist() {
  try { return (await navigator.storage?.persist?.()) || false; } catch { return false; }
}
