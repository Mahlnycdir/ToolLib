// 0.39.4 Offline and storage: what this device keeps for use without network, how big it is, what you want here.
// Packs are the big parts Loom loads only when asked (Python, the PDF reader, speech here). Your knowledge
// (formulas, cheat sheets, every collection) is not a pack: the sync keeps all of it on the device.
// What you want here stays in this device's preferences ("offline.want"); on start Loom brings those packs up
// to date and fetches only what is missing. A new Python version takes over every file that did not change.
import { loadPref, savePref } from './prefs.js';
import { KNOWLEDGE, listTree, storageInfo, requestPersist } from './storage.js';
import { pythonBundle, pythonCacheName, pythonStorage, removePython, storePython } from './python.js';
import { pyUrl } from './python-host.js';
import { loadHere, forgetHere } from './speech.js';

const WANT = 'offline.want';
const PDF_FILES = ['vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs'];
const SPEECH_MODEL = 'transformers-cache';
const base = () => new URL('../../', import.meta.url).href;
const abs = (p) => new URL(p, base()).href;

// The cache names the service worker uses now ({ app, python, pdf, speech }), asked once.
let names = null;
export function cacheNames() {
  if (names) return names;
  names = new Promise((resolve) => {
    const sw = navigator.serviceWorker?.controller;
    if (!sw) { resolve(null); return; }
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 3000);
    ch.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data || null); };
    sw.postMessage({ type: 'caches' }, [ch.port2]);
  }).then((v) => { if (!v) names = null; return v; });
  return names;
}

const hasCaches = () => typeof caches !== 'undefined';
async function cacheBytes(name) {
  if (!hasCaches() || !(await caches.has(name))) return 0;
  const cache = await caches.open(name);
  let n = 0;
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    const len = Number(res?.headers.get('content-length'));
    n += len > 0 ? len : (await res?.blob())?.size || 0;
  }
  return n;
}
async function cacheHas(name, urls) {
  if (!name || !hasCaches() || !(await caches.has(name))) return false;
  const cache = await caches.open(name);
  for (const u of urls) if (!(await cache.match(u, { ignoreSearch: true }))) return false;
  return true;
}

// Is the speech model in its cache? Read straight from the cache, so no speech worker (and no runtime) starts for it.
async function modelHere() {
  if (!hasCaches() || !(await caches.has(SPEECH_MODEL))) return false;
  const keys = await (await caches.open(SPEECH_MODEL)).keys();
  return keys.some((k) => /encoder_model/.test(k.url));
}

// ------------------------------------------------------------------ packs
// state() → { bytes: on the device now, total: full size (approximate where marked), complete }
export const PACKS = [
  {
    id: 'python', icon: 'py',
    async state() {
      const s = await pythonStorage();
      return { bytes: s.stored, total: s.total, complete: s.complete };
    },
    store: (onProgress) => storePython((done, total) => onProgress?.(done / total)),
    remove: () => removePython(),
  },
  {
    id: 'pdf', icon: 'book', approx: 1.9e6,
    async state() {
      const n = await cacheNames();
      const bytes = n ? await cacheBytes(n.pdf) : 0;
      const complete = n ? await cacheHas(n.pdf, PDF_FILES.map(abs)) : false;
      return { bytes, total: complete ? bytes : this.approx, complete };
    },
    async store(onProgress) {
      let i = 0;
      for (const f of PDF_FILES) {
        const res = await fetch(abs(f));
        if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`);
        await res.arrayBuffer();
        onProgress?.(++i / PDF_FILES.length);
      }
      await new Promise((r) => setTimeout(r, 400));   // the service worker writes after answering
    },
    async remove() { const n = await cacheNames(); if (n) await caches.delete(n.pdf); },
  },
  {
    id: 'speech', icon: 'mic', approx: 2.6e8,
    async state() {
      const n = await cacheNames();
      const bytes = (await cacheBytes(SPEECH_MODEL)) + (n ? await cacheBytes(n.speech) : 0);
      const complete = await modelHere();
      return { bytes, total: complete ? bytes : Math.max(bytes, this.approx), complete };
    },
    store: (onProgress) => loadHere((p) => onProgress?.(typeof p === 'number' ? p : 0)),
    async remove() { await forgetHere(); const n = await cacheNames(); if (n) await caches.delete(n.speech); },
  },
];
export const packById = (id) => PACKS.find((p) => p.id === id);

// What you want on this device. Never set before: what is complete here now counts as wanted.
export async function wanted() {
  const v = loadPref(WANT, null);
  if (Array.isArray(v)) return v.filter((id) => packById(id));
  const here = [];
  for (const p of PACKS) { try { if ((await p.state()).complete) here.push(p.id); } catch { /* not here */ } }
  savePref(WANT, here);
  return here;
}
export async function setWanted(id, on) {
  const now = new Set(await wanted());
  if (on) now.add(id); else now.delete(id);
  savePref(WANT, [...now]);
}

// ------------------------------------------------------------------ knowledge and leftovers
// Your knowledge on this device: bytes in all (with the Git history) and per folder (nodes/<folder>, else top folder).
export async function knowledgeBytes() {
  const groups = new Map();
  let total = 0;
  let history = 0;
  for (const f of await listTree(KNOWLEDGE, { includeGit: true })) {
    if (f.type !== 'file') continue;
    total += f.size || 0;
    if (f.path.startsWith('.git/')) { history += f.size || 0; continue; }
    if (!f.path.includes('/')) continue;
    const parts = f.path.split('/');
    const g = parts[0] === 'nodes' && parts.length > 2 ? parts[1] : parts[0];
    groups.set(g, (groups.get(g) || 0) + (f.size || 0));
  }
  return { total, history, groups: [...groups].sort((a, b) => b[1] - a[1]) };
}

// Caches of older versions that nothing uses any more (Loom's own only; Kobra's stay).
export async function leftovers() {
  const n = await cacheNames();
  if (!n || !hasCaches()) return { names: [], bytes: 0 };
  const keep = new Set([n.app, n.python, n.pdf, n.speech, SPEECH_MODEL]);
  const out = (await caches.keys()).filter((k) => k.startsWith('toollib-') && !keep.has(k));
  let bytes = 0;
  for (const k of out) bytes += await cacheBytes(k);
  return { names: out, bytes };
}
export async function removeLeftovers() {
  for (const k of (await leftovers()).names) await caches.delete(k);
}

export async function appBytes() { const n = await cacheNames(); return n ? cacheBytes(n.app) : 0; }

// { usage, quota, free, persisted }: the browser's estimate for Loom's address (not the whole disk).
export async function space() {
  const s = await storageInfo();
  return { ...s, free: s.quota ? Math.max(0, s.quota - s.usage) : null };
}
export { requestPersist };

// ------------------------------------------------------------------ updates
// A new Python version: every file whose checksum stayed the same moves over from the old cache, then the old one goes.
export async function carryPython() {
  if (!hasCaches()) return 0;
  const info = await pythonBundle();
  const now = pythonCacheName(info);
  const olds = (await caches.keys()).filter((k) => k.startsWith('toollib-python-') && k !== now);
  if (!olds.length) return 0;
  const target = await caches.open(now);
  const sums = new Map(info.files.map((f) => [f.name, f.sha256]));
  let moved = 0;
  for (const k of olds) {
    const old = await caches.open(k);
    let oldInfo = null;
    try { oldInfo = await (await old.match(pyUrl('toollib-bundle.json')))?.json(); } catch { /* none */ }
    for (const f of oldInfo?.files || []) {
      if (!f.sha256 || sums.get(f.name) !== f.sha256 || (await target.match(pyUrl(f.name)))) continue;
      const res = await old.match(pyUrl(f.name));
      if (res) { await target.put(pyUrl(f.name), res); moved++; }
    }
    await caches.delete(k);
  }
  return moved;
}

// On start: old versions out (Python's unchanged files carried over), then the packs you want here brought up to
// date — only what is missing is fetched. Returns the ids that were fetched.
let running = null;
export function keepWanted({ onDone } = {}) {
  if (running) return running;
  running = (async () => {
    if (!navigator.serviceWorker?.controller || !(await cacheNames())) return [];
    try { await carryPython(); } catch (e) { console.warn('offline: carry', e); }
    const want = await wanted();
    const fetched = [];
    const online = navigator.onLine !== false && !navigator.connection?.saveData;
    for (const p of PACKS) {
      if (!want.includes(p.id) || !online) continue;
      try {
        const s = await p.state();
        if (s.complete) continue;
        await p.store();
        fetched.push(p.id);
      } catch (e) { console.warn('offline: keep', p.id, e); }
    }
    try { await removeLeftovers(); } catch { /* next time */ }
    onDone?.(fetched);
    return fetched;
  })().finally(() => { running = null; });
  return running;
}
