// Reading a chart with the finger or the mouse (ENTE 30.12.: "wenn ich gedrückt halte, dann wird das ausgewählt, als ob
// das ein Text wäre … dass ich durchswitchen kann"). Every chart goes through here, so all of them feel the same:
//   slide(svg, { at, off })      at(x, y) while the pointer is on the chart (CSS pixels from its corner), off() at the end
//   readout(svg, box, pick)      the same with a cross, dots and a small sign with the values
// The finger: sideways or resting reads the chart, up and down scrolls the page as always. Once it has rested, the page
// holds still until it lifts. The value stays after lifting, until you tap elsewhere or scroll.
import { h } from '../services/ui.js';

const REST = 220;   // ms a finger rests before the page holds still

export function slide(svg, { at, off }) {
  svg.classList.add('chart-slide');   // styles.css: nothing in it can be selected; widget-frame.js: no arranging from here
  let timer = 0; let held = false; let from = null; let on = false;
  const outside = (e) => { if (!svg.contains(e.target)) end(); };
  const show = (e) => {
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    if (!on) { on = true; document.addEventListener('pointerdown', outside, true); }
    at(e.clientX - r.left, e.clientY - r.top);
  };
  function end() {
    clearTimeout(timer); held = false; from = null;
    if (!on) return;
    on = false;
    document.removeEventListener('pointerdown', outside, true);
    off();
  }
  svg.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') {
      from = [e.clientX, e.clientY]; held = false;
      clearTimeout(timer); timer = setTimeout(() => { held = true; }, REST);
    }
    show(e);
  });
  svg.addEventListener('pointermove', (e) => {
    if (from && !held && Math.abs(e.clientX - from[0]) > 8) held = true;
    show(e);
  });
  svg.addEventListener('pointerup', () => { clearTimeout(timer); held = false; from = null; });
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') end(); });
  // the drawer of the phone opens with a swipe from the edge: not from a chart
  svg.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  svg.addEventListener('touchmove', (e) => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
  svg.addEventListener('contextmenu', (e) => { if (from) e.preventDefault(); });
}

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

// pick(x, y) in the units of the viewBox gives { x, top, bottom, label, items: [{ x, y, name, value, colour }] } or null
// (x null: no cross, only the dots)
export function readout(svg, box, pick) {
  box.classList.add('chart-read');
  let mark = null; let tip = null;
  slide(svg, {
    at(px, py) {
      const vb = svg.viewBox.baseVal; const r = svg.getBoundingClientRect();
      const k = vb.width / r.width;
      const got = pick(px * k, py * k);
      if (!got) return;
      if (!tip) { mark = el('g', { class: 'chart-mark' }); tip = h('div', { class: 'chart-tip small', role: 'status' }); svg.append(mark); box.append(tip); }
      mark.replaceChildren(...(got.x == null ? [] : [el('line', { x1: got.x, x2: got.x, y1: got.top, y2: got.bottom, 'stroke-width': k })]),
        ...got.items.filter((i) => i.y != null).map((i) => el('circle', { cx: i.x, cy: i.y, r: 5 * k, 'stroke-width': 2 * k, style: `fill: ${i.colour}` })));
      tip.replaceChildren(got.label ? h('b', { text: got.label }) : '', ...got.items.map((i) => h('span', { style: { '--c': i.colour } }, i.name ? h('i', { text: i.name }) : null, h('strong', { text: i.value }))));
      // beside the finger, on the side with more room, never outside the chart
      const b = box.getBoundingClientRect(); const x = (got.x ?? got.items[0].x) / k; const w = tip.offsetWidth;
      const left = Math.min(r.width - w, Math.max(0, x > r.width / 2 ? x - w - 14 : x + 14));
      tip.style.left = `${r.left - b.left - box.clientLeft + left}px`;
      tip.style.top = `${r.top - b.top - box.clientTop + 4}px`;
    },
    off() { mark?.remove(); tip?.remove(); mark = null; tip = null; },
  });
}
