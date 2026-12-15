// A4 pages (as they are drawn on screen) to a PDF file, without the print dialog (0.48.1.1).
// ENTE 15.12.: "Faden-PDF herunterladen tut am iPhone nichts". On the iPhone window.print() does nothing in the app on
// the home screen, and in Safari only right inside the tap. So there each page is drawn into a picture (an SVG image
// with the page inside, the app's CSS and the math fonts carried along), the pictures become a PDF, and the share
// sheet offers it: save to Files, print, send.
import { jpegPdf, canvasJpeg } from './pdf-lite.js';

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const asDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
async function fetchData(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return asDataUrl(await r.blob());
}

// The app's CSS once per session; fonts (KaTeX) go along as data, because a picture loads nothing from outside.
let cssOnce = null;
function pageCss() {
  cssOnce = cssOnce || (async () => {
    const parts = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      const base = sheet.href || location.href;
      for (const r of rules) {
        let text = r.cssText;
        if (r.constructor.name === 'CSSFontFaceRule' || /^@font-face/.test(text)) {
          const m = text.match(/url\(["']?([^"')]+)["']?\)\s*format\(["']?woff2/);
          if (!m) continue;
          try { text = text.replace(/src:[^;]+;/, `src: url("${await fetchData(new URL(m[1], base).href)}") format("woff2");`); } catch { continue; }
        }
        parts.push(text);
      }
    }
    return parts.join('\n');
  })();
  return cssOnce;
}
const xmlText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function pageImage(host, page, css) {
  const w = page.offsetWidth, hh = page.offsetHeight;
  const wrap = document.createElement('div');
  wrap.className = host.className;
  wrap.style.cssText = host.style.cssText;
  Object.assign(wrap.style, { transform: 'none', margin: '0', padding: '0', gap: '0', width: `${w}px` });
  const clone = page.cloneNode(true);
  Object.assign(clone.style, { margin: '0', boxShadow: 'none' });
  wrap.append(clone);
  // drawings (plots) and pictures go along as data
  const live = page.querySelectorAll('canvas');
  clone.querySelectorAll('canvas').forEach((cv, i) => {
    const img = document.createElement('img');
    try { img.src = live[i].toDataURL('image/png'); } catch { /* a foreign drawing stays out */ }
    img.style.cssText = `width:${live[i].offsetWidth}px;height:${live[i].offsetHeight}px;${cv.style.cssText}`;
    img.className = cv.className;
    cv.replaceWith(img);
  });
  for (const img of clone.querySelectorAll('img')) {
    if (!img.src || img.src.startsWith('data:')) continue;
    try { img.src = await fetchData(img.src); } catch { img.removeAttribute('src'); }
  }
  const body = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}"><foreignObject x="0" y="0" width="${w}" height="${hh}">`
    + `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${hh}px;background:#fff"><style>${xmlText(css)}</style>${body}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  return { img, w, hh };
}

// pages: the .ds-page elements to put into the PDF. Returns a Blob (application/pdf).
export async function pagesToPdf(host, pages, { title = '', scale = 2 } = {}) {
  const css = await pageCss();
  const cv = document.createElement('canvas');
  const out = [];
  for (const page of pages) {
    const { img, w, hh } = await pageImage(host, page, css);
    cv.width = Math.round(w * scale); cv.height = Math.round(hh * scale);
    const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    // Safari draws an SVG with HTML in it only once it has laid it out: a first draw, a moment, then the real one
    c.drawImage(img, 0, 0, cv.width, cv.height);
    await new Promise((r) => setTimeout(r, 30));
    c.fillRect(0, 0, cv.width, cv.height);
    c.drawImage(img, 0, 0, cv.width, cv.height);
    out.push({ jpeg: await canvasJpeg(cv, 0.92), px: cv.width, py: cv.height });
  }
  return jpegPdf(out, { title });
}
