// 0.48.1.1 (ENTE 15.12.: "so mäßig im Hintergrund, aber man sieht den ganzen Wald, vielleicht noch eine Sonne, die sich
// mit dem Theme anpasst"): the forest behind the head of a page. Sky, stars and moon at night, sun by day (the theme's
// colours, styles.css --sky1 …), three ridges of pines, fireflies; in front the trees your focus rounds grew, and a
// sapling that grows while a round of this project runs. Drawn once as one SVG; quiet (no motion with reduced motion).
//   forestScene({ trees, growing })  → element; .update({ trees, growing }) draws the trees anew
import { h } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { focusNow, progressOf, onFocus, loadGarden } from '../services/grow.js';

const W = 1200;
const H = 320;
const f1 = (n) => n.toFixed(1);
function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pine(cx, base, ht, w) {
  const n = 4;
  const top = base - ht;
  const R = [];
  for (let i = 1; i <= n; i++) { const y = top + ht * 0.82 * i / n; const hw = w / 2 * (0.3 + 0.7 * i / n); R.push([cx + hw, y]); if (i < n) R.push([cx + hw * 0.45, y]); }
  const tw = Math.max(1.5, w * 0.06);
  const yb = top + ht * 0.82;
  const pts = [[cx, top], ...R, [cx + tw, yb], [cx + tw, base + 6], [cx - tw, base + 6], [cx - tw, yb], ...R.slice().reverse().map(([x, y]) => [2 * cx - x, y])];
  return `M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')}Z`;
}
const hillY = (x, base, amp, ph) => base + Math.sin(x / 140 + ph) * amp + Math.sin(x / 53 + ph * 2) * amp * 0.35;
function ridge(r, base, amp, ph, n, hmin, hmax, skip) {
  let g = `M0 ${H}L0 ${f1(hillY(0, base, amp, ph))}`;
  for (let x = 20; x <= W; x += 20) g += `L${x} ${f1(hillY(x, base, amp, ph))}`;
  g += `L${W} ${H}Z`;
  let t = '';
  for (let i = 0; i < n; i++) { const x = (i + r() * 0.8) * W / n; const ht = hmin + r() * (hmax - hmin); if (!skip?.(x)) t += pine(x, hillY(x, base, amp, ph) + 2, ht, ht * (0.42 + r() * 0.12)); }
  return { ground: g, trees: t };
}
// where planted trees stand: the clearing in front, nearest the middle first
const SLOTS = [600, 556, 648, 528, 676, 492, 712, 466, 744, 620, 580, 690, 510, 730];
let made = 0;

export function forestScene({ trees = 0, growing = null, seed = 11 } = {}) {
  const id = `fs${++made}`;
  const r = rng(seed);
  const far = ridge(r, 236, 8, 0.4, 64, 34, 78);
  const mid = ridge(r, 266, 10, 2.1, 40, 56, 116);
  const near = ridge(r, 300, 6, 4.2, 20, 80, 150, (x) => x > 450 && x < 780);
  let stars = '';
  for (let i = 0; i < 60; i++) stars += `<circle cx="${f1(r() * W)}" cy="${f1(r() * 150)}" r="${(0.5 + r() * 0.9).toFixed(2)}" opacity="${(0.25 + r() * 0.55).toFixed(2)}"/>`;
  let flies = '';
  for (let i = 0; i < 8; i++) flies += `<circle class="fs-fly" cx="${f1(380 + r() * 460)}" cy="${f1(200 + r() * 80)}" r="1.6" style="--dx:${f1((r() - 0.5) * 40)}px;--dy:${f1(-10 - r() * 24)}px;animation-duration:${(7 + r() * 6).toFixed(1)}s;animation-delay:${(-r() * 10).toFixed(1)}s"/>`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
<defs><linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--sky1)"/><stop offset=".65" style="stop-color:var(--sky2)"/><stop offset="1" style="stop-color:var(--sky3)"/></linearGradient>
<radialGradient id="${id}-haze" cx=".5" cy="1" r=".6"><stop offset="0" style="stop-color:var(--haze);stop-opacity:var(--haze-op)"/><stop offset="1" style="stop-color:var(--haze);stop-opacity:0"/></radialGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#${id}-sky)"/><rect width="${W}" height="${H}" fill="url(#${id}-haze)"/>
<g class="fs-stars">${stars}</g>
<path class="fs-far" d="${far.ground}${far.trees}"/><path class="fs-mid" d="${mid.ground}${mid.trees}"/>
<g class="fs-flies">${flies}</g>
<path class="fs-near-tree" d="${near.trees}"/><path class="fs-near" d="${near.ground}"/>
<g class="fs-planted"></g><g class="fs-sapling"></g></svg>`;
  // 0.48.1.1: sun and moon in their own layer, pinned to the top right of the stage (on the Mac in the row of the
  // bar, beside the line), so the slice of the landscape never cuts them off
  const orb = `<svg class="fs-orb" viewBox="0 0 160 160" aria-hidden="true" focusable="false"><defs>
<radialGradient id="${id}-sun"><stop offset="0" stop-color="#fff3d6" stop-opacity=".9"/><stop offset=".35" stop-color="#f6d38a" stop-opacity=".45"/><stop offset="1" stop-color="#f6d38a" stop-opacity="0"/></radialGradient>
<mask id="${id}-moon"><rect width="160" height="160" fill="#fff"/><circle cx="89" cy="75" r="13" fill="#000"/></mask></defs>
<circle class="fs-moon" cx="80" cy="80" r="14" mask="url(#${id}-moon)"/>
<g class="fs-sun"><circle cx="80" cy="80" r="64" fill="url(#${id}-sun)"/><circle cx="80" cy="80" r="16" fill="#fbe2a6"/></g></svg>`;
  const el = h('div', { class: 'forest-scene', html: svg + orb });
  el.update = ({ trees: n = 0, growing: g = null } = {}) => {
    const planted = el.querySelector('.fs-planted');
    let d = '';
    for (let i = 0; i < Math.min(n, SLOTS.length); i++) { const x = SLOTS[i]; const ht = 26 + (i * 7 % 18); d += pine(x, hillY(x, 300, 6, 4.2) + 1, ht, ht * 0.5); }
    planted.innerHTML = d ? `<path d="${d}"/>` : '';
    const sap = el.querySelector('.fs-sapling');
    if (g == null) { sap.innerHTML = ''; return; }
    const x = SLOTS[Math.min(n, SLOTS.length - 1)];
    const base = hillY(x, 300, 6, 4.2) + 1;
    const ht = 8 + 36 * Math.max(0, Math.min(1, g));
    sap.innerHTML = `<path d="${pine(x, base, ht, ht * 0.5)}"/>`;
  };
  el.update({ trees, growing });
  return el;
}

// A head standing on the forest (0.48.1.1): Heute (path '': all your rounds) and a project (only its rounds). The trees
// are the rounds that went well in the last seven days, like the focus garden; the line at the bottom starts a round.
export function forestStage(head, { path = '', go, seed = 11, cls = '' } = {}) {
  const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const weekAgo = day(new Date(Date.now() - 6 * 864e5));
  const scene = forestScene({ seed });
  const capText = h('span', {});
  const cap = h('button', { type: 'button', class: 'forest-cap', title: t('grow.start') }, h('span', { class: 'icon', html: icon('leaf') }), capText);
  cap.addEventListener('click', async () => { (await import('./grow-ui.js')).openGrowSheet({ path, go }); });
  const stage = h('section', { class: `forest-stage ${cls}`.trim() }, scene, head, cap);
  let trees = 0;
  let minutes = 0;
  const draw = () => {
    const x = focusNow();
    const mine = x && (!path || x.path === path);
    scene.update({ trees, growing: mine ? progressOf(x) : null });
    capText.textContent = mine ? t('stage.growing') : t('stage.week', { n: trees, min: minutes });
  };
  loadGarden().then((g) => {
    const week = g.filter((r) => (!path || r.path === path) && r.day >= weekAgo);
    trees = week.filter((r) => r.ok !== false).length;
    minutes = week.reduce((a, r) => a + (r.minutes || 0), 0);
    draw();
  }).catch(() => draw());
  draw();
  const off = onFocus(() => { if (!stage.isConnected) { off(); clearInterval(tick); return; } draw(); });
  const tick = setInterval(() => { if (!stage.isConnected) { clearInterval(tick); off(); return; } if (focusNow()) draw(); }, 15000);
  return stage;
}
