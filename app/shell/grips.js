// Grips (0.31.0): a thin line between two columns you drag to give one of them more room; a double click puts it
// back. Used by the library (contents | page | side panel) and by the page editor (writing | preview). The sizes stay
// on this device (ENTE: "ich möchte die Ansichten selbst in der Größe skalieren, so wie ich es gerade brauche").
//
//   const g = grip({ label, start: () => width, move: (start, dx) => …, done: () => save(), reset: () => … });
//   parent.append(g);   // its place comes from the stylesheet (.grip-…)
//
// start() gives the size when the drag begins, move() gets it again together with how far the pointer went.
//
// 30.12. (ENTE: "die einzelnen Sections anders aufteilen, mit Schieben an den Übergängen, überall"): areas(page) is the
// shared way for a whole page. It keeps what you chose per page, apart for the phone and for wide screens:
//   const a = areas('research');
//   a.row(host, { cols: () => [{ id, el, name, def, min, shut, rest }], … })  columns: drag, fold to a strip
//   a.step(host, { … })     a part on top with two heights: whole or short
//   a.height(host, { … })   how tall the first card of a side column is
//   a.tap(host, { … })      the phone: fold the head of a page with a tap
import { h } from '../services/ui.js';
import { loadPref, removePref, savePref } from '../services/prefs.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

export function grip({ label = '', cls = '', start, move, done, reset }) {
  const el = h('div', { class: `grip ${cls}`, role: 'separator', 'aria-orientation': 'vertical', 'aria-label': label, title: label });
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const v0 = start();
    try { el.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    document.body.classList.add('gripping');
    el.classList.add('on');
    const onMove = (ev) => move(v0, ev.clientX - x0);
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('gripping');
      el.classList.remove('on');
      done?.();
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  });
  el.addEventListener('dblclick', () => { reset?.(); done?.(); });
  return el;
}

// ------------------------------------------------------------------ the areas of a page
const STRIP = 36;          // a folded area: a strip with its name
const FOLD = 0.65;         // dragged narrower than this share of its minimum, an area folds
const phone = () => window.matchMedia('(max-width: 759px)').matches;
const visible = (el) => !!el && getComputedStyle(el).display !== 'none';
export const AREA_PREFS = ['library.cols', 'library.split'];   // sizes from before areas(), put back together with them

function handle({ flat = false, label, title, start, move, reset, toggle, done }) {
  const el = h('div', { class: `area-grip${flat ? ' flat' : ''}`, role: 'separator', tabindex: '0', 'aria-orientation': flat ? 'horizontal' : 'vertical', 'aria-label': label, title });
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('.area-fold')) return;
    e.preventDefault();
    const at = (ev) => (flat ? ev.clientY : ev.clientX);
    const p0 = at(e); const s0 = start(); const cls = flat ? 'gripping-y' : 'gripping';
    try { el.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    document.body.classList.add(cls); el.classList.add('on');
    let moved = false;
    const onMove = (ev) => { if (!moved && Math.abs(at(ev) - p0) < 3) return; moved = true; move(s0, at(ev) - p0); };
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      for (const x of ['pointerup', 'pointercancel']) el.removeEventListener(x, onUp);
      document.body.classList.remove(cls); el.classList.remove('on');
      if (moved) done();
    };
    el.addEventListener('pointermove', onMove);
    for (const x of ['pointerup', 'pointercancel']) el.addEventListener(x, onUp);
  });
  el.addEventListener('dblclick', (e) => { if (!e.target.closest('.area-fold')) { reset(); done(); } });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el || e.metaKey || e.ctrlKey || e.altKey) return;
    const d = (flat ? { ArrowUp: -40, ArrowDown: 40 } : { ArrowLeft: -16, ArrowRight: 16 })[e.key];
    if (d) move(start(), d); else if (e.key === 'Enter' && toggle) toggle(); else return;
    e.preventDefault(); e.stopPropagation(); done();
  });
  return el;
}
const setStyle = (el, k, v) => { if (el.style[k] !== v) el.style[k] = v; };

export function areas(page) {
  const key = `areas.${page}.${phone() ? 'phone' : 'wide'}`;
  const mem = loadPref(key, {}) || {};
  const save = () => { for (const k of Object.keys(mem)) if (mem[k] == null || mem[k] === false) delete mem[k]; if (Object.keys(mem).length) savePref(key, mem); else removePref(key); };
  // A page you left is gone for good (each visit builds it anew), but an observer and a listener on the window's width keep
  // it alive with all its parts. So they let go once the page, having been shown, is no longer there: a part that
  // leaves the page changes its size to nothing, which calls the ResizeObserver one last time.
  const offs = []; let shownOnce = false;
  const gone = (host) => { if (host.isConnected) { shownOnce = true; return false; } if (shownOnce) offs.splice(0).forEach((off) => off()); return true; };
  const watch = (els, fn, attrs = null) => {
    const run = () => { if (!gone(els[0])) fn(); };
    const ro = new ResizeObserver(run); els.forEach((e) => ro.observe(e)); offs.push(() => ro.disconnect());
    if (attrs) { const mo = new MutationObserver(run); mo.observe(els[0], { attributes: true, attributeFilter: attrs }); offs.push(() => mo.disconnect()); }
  };

  // Columns side by side in a grid. cols: { id, el, name, def (px or width => px), min, shut: may fold, rest: takes what
  // is left }. A border moves only its two neighbours. layout(): '' = no columns now; else the name the sizes go under
  // (a narrow window shows fewer columns and keeps its own).
  function row(host, { cols: every, layout = () => 'cols', attrs = null }) {
    host.classList.add('area-host');
    const grips = []; const strips = new Map();
    let cols = []; let now = []; let name = ''; let shown = '';
    const st = () => { const m = mem[name] ||= {}; m.w ||= {}; m.shut ||= {}; return m; };
    const tidy = () => { for (const [k, m] of Object.entries(mem)) if (m && typeof m === 'object' && m.w && !Object.keys(m.w).length && !Object.values(m.shut).some(Boolean)) delete mem[k]; save(); };
    const isShut = (c) => !!(c.shut && st().shut[c.id]);
    const inner = () => { const s = getComputedStyle(host); return host.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); };
    function sizes() {
      const W = inner();
      const w = cols.map((c) => (isShut(c) ? STRIP : c.rest ? 0 : Math.max(c.min, Number(st().w[c.id]) || (typeof c.def === 'function' ? c.def(W) : c.def))));
      const r = cols.findIndex((c) => c.rest);
      // the window is narrower than what you chose: the others give way together; what you chose stays kept
      const over = w.reduce((a, b) => a + b, 0) + cols[r].min - W;
      const give = cols.map((c, i) => (c.rest || isShut(c) ? 0 : w[i] - c.min)); const sum = give.reduce((a, b) => a + b, 0);
      if (over > 0 && sum > 0) give.forEach((g, i) => { w[i] -= (Math.min(over, sum) * g) / sum; });
      w[r] = Math.max(0, W - w.reduce((a, b) => a + b, 0));
      return w;
    }
    function apply() {
      if (!host.isConnected) return;
      name = layout();
      const next = name ? every.filter((c) => visible(c.el)) : [];
      const sign = name + next.map((c) => c.id).join();
      if (sign !== shown) { shown = sign; cols = next; build(); }
      if (cols.length < 2) { setStyle(host, 'gridTemplateColumns', ''); return; }
      now = sizes();
      setStyle(host, 'gridTemplateColumns', now.map((x, i) => (cols[i].rest ? 'minmax(0px, 1fr)' : `${Math.round(x)}px`)).join(' '));
      for (const c of cols) c.el.classList.toggle('area-shut', isShut(c));
      place();
    }
    function place() {
      grips.forEach((g, i) => {
        const a = cols[i]; const b = cols[i + 1];
        setStyle(g, 'left', `${b.el.offsetLeft}px`); setStyle(g, 'top', `${b.el.offsetTop}px`); setStyle(g, 'height', `${b.el.offsetHeight}px`);
        g.classList.toggle('shut', isShut(a) || isShut(b));
      });
      for (const [c, s] of strips) {
        s.hidden = !isShut(c);
        for (const [k, v] of [['left', 'offsetLeft'], ['top', 'offsetTop'], ['width', 'offsetWidth'], ['height', 'offsetHeight']]) setStyle(s, k, `${c.el[v]}px`);
      }
    }
    function move(i, s, dx) {
      const a = cols[i]; const b = cols[i + 1]; const sum = s[i] + s[i + 1]; const m = st();
      const folds = (c, v) => c.shut && v < c.min * FOLD;
      const put = (c, v, was) => {
        if (c.rest) return;
        const f = folds(c, v);
        m.shut[c.id] = f;
        if (!f) m.w[c.id] = Math.round(Math.max(c.min, v)); else if (was > STRIP) m.w[c.id] = Math.round(was);   // opens as wide as it was
      };
      const lead = b.rest || (!a.rest && dx < 0) ? 0 : 1;   // the side that gets narrower or has a width of its own decides
      const [c, o, c0, o0, want] = lead ? [b, a, s[i + 1], s[i], s[i + 1] - dx] : [a, b, s[i], s[i + 1], s[i] + dx];
      const got = Math.min(folds(c, want) ? STRIP : Math.max(c.min, want), Math.max(sum - o.min, STRIP));
      put(c, folds(c, want) ? want : got, c0);
      put(o, folds(c, want) && c0 > STRIP ? o0 : sum - got, o0);   // what a folded area leaves goes to `rest`, as with the button
      apply();
    }
    const fold = (c, on) => { st().shut[c.id] = on; apply(); tidy(); };
    function build() {
      grips.splice(0).forEach((g) => g.remove()); strips.forEach((s) => s.remove()); strips.clear();
      every.forEach((c) => c.el.classList.remove('area-shut'));
      const r = cols.findIndex((c) => c.rest);
      cols.slice(1).forEach((b, i) => {
        const a = cols[i]; const f = i < r ? a : b;   // the outer one folds
        const toggle = f.shut ? () => fold(f, !isShut(f)) : null;
        const g = handle({ label: t('areas.between', { a: a.name, b: b.name }), title: t('library.grip'), start: () => now.slice(), move: (s, dx) => move(i, s, dx), done: tidy, toggle,
          reset: () => { const m = st(); for (const c of [a, b]) { delete m.w[c.id]; delete m.shut[c.id]; } apply(); } });
        if (toggle) g.append(h('button', { type: 'button', class: 'area-fold', tabindex: '-1', title: t('areas.fold', { x: f.name }), 'aria-label': t('areas.fold', { x: f.name }), html: icon(i < r ? 'chevronLeft' : 'chevronRight'), onclick: () => fold(f, true) }));
        grips.push(g); host.append(g);
      });
      cols.forEach((c, i) => {
        if (!c.shut) return;
        const s = h('button', { type: 'button', class: 'area-strip', hidden: true, title: t('areas.open', { x: c.name }), 'aria-label': t('areas.open', { x: c.name }), html: icon(i < r ? 'chevronRight' : 'chevronLeft'), onclick: () => fold(c, false) }, h('span', { text: c.name }));
        strips.set(c, s); host.append(s);
      });
    }
    watch([host, ...every.map((c) => c.el)], apply, attrs);
    return apply;
  }

  // A part on top, whole or short (class area-short): drag its lower edge up or down. id() may change with what is
  // shown (each task keeps its own); on() says whether there is anything to shorten.
  function step(host, { el, id, name, on = () => true, attrs = null }) {
    const isShort = () => !!mem[id()];
    const set = (v) => { if (isShort() !== v) { mem[id()] = v; apply(); } };
    const btn = h('button', { type: 'button', class: 'area-fold', tabindex: '-1', onclick: () => { set(!isShort()); save(); } });
    const g = handle({ flat: true, label: t('areas.height', { x: name }), title: t('areas.step'), start: () => 0, move: (_, d) => { if (d < -24) set(true); else if (d > 24) set(false); }, done: save, toggle: () => set(!isShort()), reset: () => set(false) });
    g.append(btn); host.append(g);
    function apply() {
      if (!host.isConnected) return;
      const use = !phone() && on() && visible(el);
      el.classList.toggle('area-short', use && isShort());
      g.hidden = !use;
      if (!use) return;
      const label = t(isShort() ? 'areas.whole' : 'areas.short', { x: name });
      if (btn.title !== label) { btn.title = label; btn.setAttribute('aria-label', label); btn.innerHTML = icon(isShort() ? 'chevronDown' : 'chevronUp'); }
      setStyle(g, 'left', `${el.offsetLeft}px`); setStyle(g, 'width', `${el.offsetWidth}px`); setStyle(g, 'top', `${el.offsetTop + el.offsetHeight - 6}px`);
    }
    watch([host, el], apply, attrs);
    return apply;
  }

  // The first card of a side column as tall as you drag it; it scrolls inside. The column may draw its cards anew.
  function height(host, { side, id, name, min = 84, attrs = null }) {
    const card = () => side.firstElementChild;
    const g = handle({ flat: true, label: t('areas.height', { x: name }), title: t('areas.height.hint'), start: () => card()?.offsetHeight || min, done: save, reset: () => { mem[id] = null; apply(); },
      move: (v, d) => { mem[id] = clamp(v + d, min, Math.max(min, card()?.scrollHeight + 2 || min)); apply(); } });
    host.append(g);
    function apply() {
      if (!host.isConnected) return;
      const c = card(); const use = !phone() && !!c && side.children.length > 1 && visible(side) && !side.classList.contains('area-shut');
      if (c) { setStyle(c, 'height', use && mem[id] ? `${mem[id]}px` : ''); c.classList.toggle('area-tall', !!(use && mem[id])); }
      const top = use ? side.offsetTop + c.offsetTop - (c.offsetParent === side ? 0 : side.offsetTop) + c.offsetHeight - side.scrollTop : 0;
      g.hidden = !use || top < side.offsetTop + 12 || top > side.offsetTop + side.offsetHeight - 12;
      if (g.hidden) return;
      setStyle(g, 'left', `${side.offsetLeft + c.offsetLeft - (c.offsetParent === side ? 0 : side.offsetLeft)}px`); setStyle(g, 'width', `${c.offsetWidth}px`); setStyle(g, 'top', `${top - 1}px`);
    }
    side.addEventListener('scroll', apply, { passive: true });
    new MutationObserver(apply).observe(side, { childList: true });
    new MutationObserver(apply).observe(side, { attributes: true, attributeFilter: ['class'] });
    watch([host, side], apply, attrs);
    return apply;
  }

  // The phone: a line at the end of `into` folds the head (class head-shut on host). sum() → [bold, plain], what stays
  // to read while it is folded; null = nothing to show yet, so nothing folds.
  function tap(host, { into, id, name, sum }) {
    const b = h('button', { type: 'button', class: 'area-tap', onclick: () => { mem[id] = !mem[id]; apply(); save(); } });
    into.append(b);
    function apply() {
      const s = phone() ? sum() : null; const shut = !!(s && mem[id]);
      host.classList.toggle('head-shut', shut);
      b.hidden = !s;
      if (!s) return;
      b.setAttribute('aria-expanded', String(!shut));
      if (shut) b.setAttribute('aria-label', `${t('areas.show', { x: name })}: ${s.join(', ')}`); else b.removeAttribute('aria-label');
      b.replaceChildren(...(shut ? [h('b', { text: s[0] }), h('span', { text: s[1] })] : [h('span', { text: t('areas.hide', { x: name }) })]), h('span', { class: 'icon', html: icon(shut ? 'chevronDown' : 'chevronUp') }));
    }
    const mq = window.matchMedia('(max-width: 759px)'); const turn = () => { if (!gone(host)) apply(); };
    mq.addEventListener?.('change', turn); offs.push(() => mq.removeEventListener?.('change', turn));
    apply();
    return apply;
  }
  return { row, step, height, tap };
}

// Settings › Look: every page as it was at the start. Returns what puts it back.
export function resetAreas() {
  const was = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('toollib.areas.') || AREA_PREFS.some((x) => k === `toollib.${x}`)) was.push(k.slice('toollib.'.length)); }
  const old = was.map((k) => [k, loadPref(k, null)]);
  was.forEach(removePref);
  return { n: was.length, undo: () => old.forEach(([k, v]) => savePref(k, v)) };
}
