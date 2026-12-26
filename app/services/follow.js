// A part of a page that draws itself again when something changes (0.56.0): follow(onNodesChange, box, draw).
// Before, each part was a listener of its own that signed off at the next change after it had left the page. Until then
// every page you had left stayed in memory. Here one listener per source looks after all parts and holds them only weakly
// (like Python's weakref.WeakSet), so the browser can drop a page as soon as you leave it.
//   on: a function that takes a listener (onNodesChange, onFocusChange …) · fn: gets what the source tells
const sources = new Map();       // on → Set of WeakRef(el)
const jobs = new WeakMap();      // el → [{ on, fn }]
// on its own, so that the listener does not hold the first part it was made for
function listen(on) {
  const refs = new Set();
  sources.set(on, refs);
  on((...args) => {
    for (const ref of [...refs]) {
      const x = ref.deref();
      if (!x?.isConnected) { refs.delete(ref); if (x) jobs.set(x, (jobs.get(x) || []).filter((j) => j.on !== on)); continue; }
      for (const j of [...(jobs.get(x) || [])]) if (j.on === on) { try { j.fn(...args); } catch (e) { console.warn('follow', e); } }
    }
  });
}
export function follow(on, el, fn) {
  if (!sources.has(on)) listen(on);
  const mine = jobs.get(el) || [];
  if (!mine.some((j) => j.on === on)) {
    const refs = sources.get(on);
    if (refs.size > 60) for (const r of [...refs]) if (!r.deref()) refs.delete(r);   // empty ones go now and then
    refs.add(new WeakRef(el));
  }
  const job = { on, fn };
  jobs.set(el, [...mine, job]);
  return () => jobs.set(el, (jobs.get(el) || []).filter((j) => j !== job));
}
// the same for the whole window
export const onKeyDown = (fn) => document.addEventListener('keydown', fn);
export const onPointerDown = (fn) => document.addEventListener('pointerdown', fn, true);
export const onWheel = (fn) => window.addEventListener('wheel', fn, { passive: true });
export const onTick = (fn) => setInterval(fn, 15000);
export const onKeyFirst = (fn) => document.addEventListener('keydown', fn, true);
export const onSurface = (fn) => window.addEventListener('loom:surface', fn);
