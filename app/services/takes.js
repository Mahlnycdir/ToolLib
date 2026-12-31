// A recording is safe while it runs (30.12.): every two seconds of it go into IndexedDB (database toollib-takes), and
// the rest as soon as Loom goes out of sight. When the phone closes Loom in the middle, the next start finds what is
// left (leftTakes) and has it written down (loom-talk.js). A take that ended well is taken out again: done().
//
//   openTake(rate)   → { about(meta), add(Float32Array), done() }
//   leftTakes()      → [{ id, at, rate, pcm, meta, drop() }], without the takes that still run in another window
//
// For Python readers: an append-only log per recording; rows (take, n) with 16-bit samples, row -1 holds the meta data.
const DB = 'toollib-takes';

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('parts', { keyPath: ['take', 'n'] });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const x = d.transaction('parts', mode);
    const out = fn(x.objectStore('parts'));
    x.oncomplete = () => { d.close(); resolve(out?.result); };
    x.onerror = x.onabort = () => { d.close(); reject(x.error); };
  });
}
const rowsOf = (id) => IDBKeyRange.bound([id, -1], [id, Infinity]);
const LOCK = 'toollib-take-';

export function openTake(rate) {
  const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let n = 0;
  let over = false;
  let release = null;
  // held as long as this window lives: another window then leaves the take alone
  navigator.locks?.request(LOCK + id, () => new Promise((r) => { if (over) r(); else release = r; })).catch(() => {});
  let line = Promise.resolve();
  const put = (row) => {
    line = line.then(() => (over ? null : tx('readwrite', (s) => s.put({ take: id, at: Date.now(), ...row })))).catch((e) => console.warn('take not kept', e));
    return line;
  };
  put({ n: -1, rate, meta: {} });
  return {
    id,
    about: (meta) => put({ n: -1, rate, meta }),
    add(data) {
      const pcm = new Int16Array(data.length);
      for (let i = 0; i < data.length; i++) pcm[i] = Math.max(-1, Math.min(1, data[i])) * 0x7fff;
      const k = n;
      n += 1;
      return put({ n: k, pcm });
    },
    done() {
      over = true;
      line = line.then(() => tx('readwrite', (s) => s.delete(rowsOf(id)))).catch((e) => console.warn('take not dropped', e)).then(() => release?.());
      return line;
    },
  };
}

export async function leftTakes() {
  let rows;
  try { rows = await tx('readonly', (s) => s.getAll()); } catch { return []; }
  const held = new Set(((await navigator.locks?.query?.().catch(() => null))?.held || []).map((x) => x.name));
  const by = new Map();
  for (const r of rows || []) by.set(r.take, [...(by.get(r.take) || []), r]);
  const out = [];
  for (const [id, list] of by) {
    if (held.has(LOCK + id) || Date.now() - Math.max(...list.map((r) => r.at)) < (navigator.locks ? 1000 : 30000)) continue;
    const head = list.find((r) => r.n === -1);
    const parts = list.filter((r) => r.n >= 0).sort((a, b) => a.n - b.n);
    const pcm = new Float32Array(parts.reduce((s, r) => s + r.pcm.length, 0));
    let at = 0;
    for (const p of parts) { for (let i = 0; i < p.pcm.length; i++) pcm[at + i] = p.pcm[i] / 0x7fff; at += p.pcm.length; }
    out.push({ id, at: list[0].at, rate: head?.rate || 48000, pcm, meta: head?.meta || {}, drop: () => tx('readwrite', (s) => s.delete(rowsOf(id))) });
  }
  return out.sort((a, b) => a.at - b.at);
}
