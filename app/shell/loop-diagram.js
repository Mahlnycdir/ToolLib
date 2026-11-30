// Loop diagrams beside the loop integrals (0.36.0, P34, ENTE: "Bei den Bubble-Diagrammen möchte ich die jeweiligen
// Loop-Diagramme auch sehen. Das heißt, die LaTeX-Zeichnung, Code ebenfalls kopierbar. Das hilft, die
// Integral-Ausdrücke zuzuordnen."). A card shows its diagram as a drawing, labelled with the momenta of its integral,
// and the same diagram as TikZ-Feynman code to copy. Which diagram: `diagram: bubble` in the head of a card, else the
// known cards of the formulary. Only the names below are drawn; the drawing is made here, nothing of a card's text
// goes into it.
import { h } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';

const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });

// the cards of the formulary that are one-loop integrals
const BY_SLUG = {
  'tadpole-2d': 'tadpole',
  'bubble-2d': 'bubble',
  'feynman-parameters': 'bubble',
  'vacuum-polarization-2d': 'polarization',
  'ward-identity-polarization': 'polarization',
  'minkowski-master-integral': 'master',
  'euclidean-master-integral': 'master',
  'schwinger-parameters': 'bubble',
  'branch-cuts': 'cut',
};

const W = 320;
const HEIGHT = 170;
// an arrow head at (x, y) pointing along angle a (degrees)
const head = (x, y, a, size = 6) => {
  const r = (d) => ((a + d) * Math.PI) / 180;
  return `<path class="ld-head" d="M${x},${y} L${(x - size * Math.cos(r(-28))).toFixed(1)},${(y - size * Math.sin(r(-28))).toFixed(1)} L${(x - size * Math.cos(r(28))).toFixed(1)},${(y - size * Math.sin(r(28))).toFixed(1)} Z"/>`;
};
// a momentum arrow beside a straight line from (x1, y) to (x2, y), drawn above it
const momentum = (x1, x2, y, label, below = false) => {
  const yy = below ? y + 14 : y - 14;
  const a = x1 + (x2 - x1) * 0.3;
  const b = x1 + (x2 - x1) * 0.7;
  return `<path class="ld-mom" d="M${a},${yy} L${b},${yy}"/>${head(b, yy, x2 > x1 ? 0 : 180, 5)}<text class="ld-label" x="${(a + b) / 2}" y="${below ? yy + 15 : yy - 6}" text-anchor="middle">${label}</text>`;
};
const wavy = (x1, x2, y) => {
  const n = Math.max(3, Math.round(Math.abs(x2 - x1) / 12));
  const step = (x2 - x1) / n;
  let d = `M${x1},${y}`;
  for (let i = 0; i < n; i++) d += ` q${step / 4},${i % 2 ? 7 : -7} ${step / 2},0 t${step / 2},0`;
  return `<path class="ld-line" d="${d}"/>`;
};
const dot = (x, y) => `<circle class="ld-dot" cx="${x}" cy="${y}" r="3.5"/>`;
const text = (x, y, s, anchor = 'middle', cls = 'ld-label') => `<text class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${s}</text>`;

// the drawings: only fixed text from here (labels of the momenta), no text of a card
const DIAGRAMS = {
  tadpole: {
    title: { en: 'Tadpole: one propagator closed on itself', de: 'Tadpol: ein Propagator, in sich geschlossen' },
    svg: () => {
      const cx = W / 2; const cy = 118; const r = 44;
      return `<path class="ld-line ld-ext" d="M40,${cy} L${cx},${cy} M${cx},${cy} L${W - 40},${cy}"/>`
        + `<circle class="ld-line" cx="${cx}" cy="${cy - r}" r="${r}"/>`
        + `${head(cx + 2, cy - 2 * r, 0, 7)}${text(cx, cy - 2 * r - 10, '<tspan font-style="italic">ℓ</tspan>, <tspan font-style="italic">m</tspan>')}`
        + `${dot(cx, cy)}${text(cx, cy + 22, 'd²ℓ / (ℓ² + m²)', 'middle', 'ld-label ld-small')}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex (i);
    \vertex [right=1.6cm of i, dot] (a) {};
    \vertex [right=1.6cm of a] (o);
    \diagram* {
      (i) -- [scalar] (a) -- [scalar] (o),
      (a) -- [out=135, in=45, loop, min distance=2.4cm, momentum'=\(\ell\), edge label=\(m\)] a,
    };
  \end{feynman}
\end{tikzpicture}`,
  },
  master: {
    title: { en: 'One loop, n equal propagators (master integral)', de: 'Eine Schleife, n gleiche Propagatoren (Masterintegral)' },
    svg: () => {
      const cx = W / 2; const cy = 86; const r = 52;
      let marks = '';
      for (const a of [30, 150, 270]) { const x = cx + r * Math.cos((a * Math.PI) / 180); const y = cy + r * Math.sin((a * Math.PI) / 180); marks += dot(x.toFixed(1), y.toFixed(1)); }
      return `<circle class="ld-line" cx="${cx}" cy="${cy}" r="${r}"/>${marks}${head(cx + 2, cy - r, 0, 7)}`
        + `${text(cx, cy - r - 10, '<tspan font-style="italic">ℓ</tspan>')}${text(cx, cy + 5, '(ℓ² − Δ)<tspan baseline-shift="super" font-size="70%">−n</tspan>', 'middle', 'ld-label')}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex [dot] (a) {};
    \vertex [dot, right=2cm of a] (b) {};
    \diagram* {
      (a) -- [half left, momentum=\(\ell\)] (b),
      (b) -- [half left, edge label=\((\ell^2-\Delta)^{-n}\)] (a),
    };
  \end{feynman}
\end{tikzpicture}`,
  },
  bubble: {
    title: { en: 'Bubble: two propagators between two vertices', de: 'Blase: zwei Propagatoren zwischen zwei Vertizes' },
    svg: () => {
      const a = 112; const b = 208; const y = 92; const r = (b - a) / 2; const cx = (a + b) / 2;
      return `<path class="ld-line" d="M30,${y} L${a},${y} M${b},${y} L${W - 30},${y}"/>`
        + `<path class="ld-line" d="M${a},${y} A${r},${r} 0 0 1 ${b},${y} A${r},${r} 0 0 1 ${a},${y}"/>`
        + `${momentum(30, a, y, '<tspan font-style="italic">p</tspan>')}${momentum(b, W - 30, y, '<tspan font-style="italic">p</tspan>')}`
        + `${head(cx + 3, y - r, 0, 7)}${text(cx, y - r - 10, '<tspan font-style="italic">ℓ</tspan> + <tspan font-style="italic">p</tspan>')}`
        + `${head(cx - 3, y + r, 180, 7)}${text(cx, y + r + 20, '<tspan font-style="italic">ℓ</tspan>')}${dot(a, y)}${dot(b, y)}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex (i);
    \vertex [right=1.5cm of i, dot] (a) {};
    \vertex [right=2cm of a, dot] (b) {};
    \vertex [right=1.5cm of b] (f);
    \diagram* {
      (i) -- [momentum=\(p\)] (a),
      (a) -- [half left, momentum=\(\ell+p\)] (b),
      (b) -- [half left, momentum=\(\ell\)] (a),
      (b) -- [momentum=\(p\)] (f),
    };
  \end{feynman}
\end{tikzpicture}`,
  },
  polarization: {
    title: { en: 'Vacuum polarization: a fermion loop between two photons', de: 'Vakuumpolarisation: eine Fermionschleife zwischen zwei Photonen' },
    svg: () => {
      const a = 112; const b = 208; const y = 92; const r = (b - a) / 2; const cx = (a + b) / 2;
      return `${wavy(30, a, y)}${wavy(b, W - 30, y)}`
        + `<path class="ld-line" d="M${a},${y} A${r},${r} 0 0 1 ${b},${y} A${r},${r} 0 0 1 ${a},${y}"/>`
        + `${momentum(30, a, y, '<tspan font-style="italic">q</tspan>')}${momentum(b, W - 30, y, '<tspan font-style="italic">q</tspan>')}`
        + `${head(cx + 3, y - r, 0, 8)}${text(cx, y - r - 10, '<tspan font-style="italic">ℓ</tspan> + <tspan font-style="italic">q</tspan>')}`
        + `${head(cx - 3, y + r, 180, 8)}${text(cx, y + r + 20, '<tspan font-style="italic">ℓ</tspan>')}`
        + `${dot(a, y)}${dot(b, y)}${text(a - 8, y + 22, 'γ<tspan baseline-shift="super" font-size="70%">μ</tspan>', 'end')}${text(b + 8, y + 22, 'γ<tspan baseline-shift="super" font-size="70%">ν</tspan>', 'start')}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex (i) {\(A_\mu\)};
    \vertex [right=1.5cm of i, dot, label=below left:\(\gamma^\mu\)] (a) {};
    \vertex [right=2cm of a, dot, label=below right:\(\gamma^\nu\)] (b) {};
    \vertex [right=1.5cm of b] (f) {\(A_\nu\)};
    \diagram* {
      (i) -- [photon, momentum=\(q\)] (a),
      (a) -- [fermion, half left, edge label=\(\ell+q\)] (b),
      (b) -- [fermion, half left, edge label=\(\ell\)] (a),
      (b) -- [photon, momentum=\(q\)] (f),
    };
  \end{feynman}
\end{tikzpicture}`,
  },
  cut: {
    title: { en: 'The bubble cut: both propagators on shell', de: 'Der Schnitt der Blase: beide Propagatoren auf der Schale' },
    svg: () => {
      const a = 112; const b = 208; const y = 92; const r = (b - a) / 2; const cx = (a + b) / 2;
      return `<path class="ld-line" d="M30,${y} L${a},${y} M${b},${y} L${W - 30},${y}"/>`
        + `<path class="ld-line" d="M${a},${y} A${r},${r} 0 0 1 ${b},${y} A${r},${r} 0 0 1 ${a},${y}"/>`
        + `<path class="ld-cut" d="M${cx},${y - r - 22} L${cx},${y + r + 22}"/>`
        + `${momentum(30, a, y, '<tspan font-style="italic">p</tspan>')}${text(cx + 10, y - r - 8, 'p² &lt; −4m²', 'start', 'ld-label ld-small')}${dot(a, y)}${dot(b, y)}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex (i);
    \vertex [right=1.5cm of i, dot] (a) {};
    \vertex [right=2cm of a, dot] (b) {};
    \vertex [right=1.5cm of b] (f);
    \diagram* {
      (i) -- [momentum=\(p\)] (a),
      (a) -- [half left] (b) -- [half left] (a),
      (b) -- (f),
    };
  \end{feynman}
  \draw [dashed, red] ($(a)!0.5!(b) + (0,1.4cm)$) -- ($(a)!0.5!(b) - (0,1.4cm)$);
\end{tikzpicture}`,
  },
  triangle: {
    title: { en: 'Triangle: three propagators', de: 'Dreieck: drei Propagatoren' },
    svg: () => {
      const p1 = [110, 125]; const p2 = [210, 125]; const p3 = [160, 45];
      return `<path class="ld-line" d="M${p1} L${p2} L${p3} Z M40,140 L${p1} M${W - 40},140 L${p2} M${p3} L160,10"/>`
        + `${text(160, 145, '<tspan font-style="italic">ℓ</tspan>')}${text(118, 80, '<tspan font-style="italic">ℓ</tspan> + <tspan font-style="italic">p</tspan><tspan baseline-shift="sub" font-size="70%">1</tspan>', 'end')}${text(202, 80, '<tspan font-style="italic">ℓ</tspan> − <tspan font-style="italic">p</tspan><tspan baseline-shift="sub" font-size="70%">2</tspan>', 'start')}${dot(...p1)}${dot(...p2)}${dot(...p3)}`;
    },
    tikz: String.raw`% \usepackage{tikz-feynman}
\begin{tikzpicture}
  \begin{feynman}
    \vertex [dot] (a) at (0,0) {};
    \vertex [dot] (b) at (2,0) {};
    \vertex [dot] (c) at (1,1.6) {};
    \vertex (pa) at (-1,-0.6);
    \vertex (pb) at (3,-0.6);
    \vertex (pc) at (1,2.6);
    \diagram* {
      (pa) -- [momentum=\(p_1\)] (a), (pb) -- [momentum'=\(p_2\)] (b), (c) -- (pc),
      (a) -- [edge label'=\(\ell\)] (b) -- [edge label'=\(\ell-p_2\)] (c) -- [edge label'=\(\ell+p_1\)] (a),
    };
  \end{feynman}
\end{tikzpicture}`,
  },
};

export const DIAGRAM_NAMES = Object.keys(DIAGRAMS);

// The diagram of a card: its own choice in the head (`diagram: bubble`, only known names), else the formulary's.
export function diagramFor(slug, meta = {}) {
  const own = String(meta.diagram || '').trim().toLowerCase();
  if (own === 'none') return null;
  if (DIAGRAMS[own]) return own;
  return BY_SLUG[slug] || null;
}

// The box below a card's formula: the drawing, and the TikZ code with Copy.
export function loopDiagramBox(name, { lang = 'en', onCopy } = {}) {
  const d = DIAGRAMS[name];
  if (!d) return null;
  const pic = h('div', { class: 'ld-pic', role: 'img', 'aria-label': d.title[lang] || d.title.en, html: `<svg viewBox="0 0 ${W} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg">${d.svg()}</svg>` });
  const code = h('pre', { class: 'ld-code', hidden: true }, h('code', { text: d.tikz }));
  const show = h('button', { type: 'button', class: 'btn small ld-show', 'aria-expanded': 'false' }, iconEl('code'), h('span', { text: t('loop.tikz.show') }));
  show.addEventListener('click', () => {
    code.hidden = !code.hidden;
    show.setAttribute('aria-expanded', String(!code.hidden));
    show.lastChild.textContent = t(code.hidden ? 'loop.tikz.show' : 'loop.tikz.hide');
  });
  const copy = h('button', { type: 'button', class: 'btn small primary ld-copy', onclick: () => onCopy?.(d.tikz) }, iconEl('copy'), h('span', { text: t('loop.tikz.copy') }));
  return h('section', { class: 'loop-diagram', dataset: { diagram: name } },
    h('div', { class: 'ld-head-row' }, h('h3', { class: 'ld-title', text: t('loop.title') }), h('span', { class: 'muted small', text: d.title[lang] || d.title.en })),
    pic,
    h('div', { class: 'btn-row' }, copy, show),
    code,
    h('p', { class: 'muted small ld-hint', text: t('loop.hint') }));
}
