// Small UI helpers from Kobra: elements, dialogs, toasts, action sheets.
// Changes for Toollib: texts come from strings.json via t(), settings live in prefs.js.
import { icon } from './icons.js';
import { t } from '../i18n/i18n.js';
export { loadPref, savePref } from './prefs.js';

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }   // custom properties too (0.21.0)
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

// Button that keeps the focus (and so the on-screen keyboard) in the editor
export function tapKeepFocus(el, fn) {
  let touched = false;
  el.addEventListener('touchstart', (e) => { touched = true; e.preventDefault(); el.classList.add('pressed'); }, { passive: false });
  el.addEventListener('touchend', (e) => { e.preventDefault(); el.classList.remove('pressed'); fn(e); setTimeout(() => (touched = false), 400); }, { passive: false });
  el.addEventListener('touchcancel', () => el.classList.remove('pressed'));
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (!touched) fn(e); });
}

let toastTimer = null;
// action (0.15.2): { label, run } puts a button into the toast, e.g. "Undo"; the toast then stays longer.
export function toast(msg, kind = 'info', ms = 2600, action = null) {
  let el = document.getElementById('toast');
  if (!el) { el = h('div', { id: 'toast', role: 'status' }); document.body.append(el); }
  el.className = `toast show ${kind}${action ? ' with-action' : ''}`;
  el.innerHTML = `${icon(kind === 'error' ? 'warn' : kind === 'ok' ? 'check' : 'info')}<span></span>`;
  el.querySelector('span').textContent = msg;
  if (action) {
    el.append(h('button', { type: 'button', class: 'toast-action', text: action.label, onclick: () => { el.classList.remove('show'); action.run(); } }));
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? Math.max(ms, 8000) : ms);
}

// ------------------------------------------------------------- Dialogs
const stack = [];
export function modal({ title, body, actions = [{ label: t('action.ok'), value: true, kind: 'primary' }], dismissValue = null, wide = false, onOpen }) {
  return new Promise((resolve) => {
    const backdrop = h('div', { class: 'modal-backdrop' });
    const box = h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true' });
    if (title) box.append(h('div', { class: 'modal-title', text: title }));
    // 0.44.1: every dialog has its ×; one without buttons that fills the phone (the "+" menu) could not be closed
    const content = h('div', { class: 'modal-body' });
    if (typeof body === 'string') content.innerHTML = body; else if (body) content.append(body);
    box.append(content);
    const bar = h('div', { class: 'modal-actions' });
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      backdrop.classList.remove('show');
      setTimeout(() => backdrop.remove(), 180);
      stack.splice(stack.indexOf(close), 1);
      resolve(v);
    };
    for (const a of actions) {
      const b = h('button', { class: `btn ${a.kind || ''}`, type: 'button', text: a.label });
      // a tap on OK keeps the focus in the field: on the iPhone the keyboard then does not close first and shift the
      // dialog, which made the tap land beside it and cancel (0.19.0)
      b.addEventListener('pointerdown', (e) => { if (content.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) e.preventDefault(); });
      b.addEventListener('click', () => {
        const v = typeof a.value === 'function' ? a.value(content) : a.value;
        if (v === undefined) return; // validation failed
        close(v);
      });
      bar.append(b);
    }
    if (actions.length) box.append(bar);
    const x = h('button', { class: 'icon-btn modal-x', type: 'button', 'aria-label': t('action.close'), html: icon('close') });
    x.addEventListener('click', () => close(dismissValue));
    box.append(x);
    backdrop.append(box);
    outsideCloses(backdrop, () => close(dismissValue));
    document.body.append(backdrop);
    stack.push(close);
    requestAnimationFrame(() => backdrop.classList.add('show'));
    onOpen?.(content, close);
  });
}

export function closeTopModal() {
  const c = stack[stack.length - 1];
  if (c) { c(null); return true; }
  return false;
}

export function promptDialog(title, { label = '', value = '', placeholder = '', okLabel = t('action.ok'), validate, type = 'text', hint = '' } = {}) {
  // 0.37.3: an address field stays type text with the URL keyboard (type url refuses "docs.python.org" without https://)
  const input = h('input', { class: 'field', type: type === 'url' ? 'text' : type, ...(type === 'url' ? { inputmode: 'url' } : {}), value, placeholder, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const err = h('div', { class: 'field-error' });
  const body = h('div', { class: 'form' }, label ? h('label', { class: 'field-label', text: label }) : null, input, hint ? h('div', { class: 'field-hint', text: hint }) : null, err);
  let submit;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit?.(); } });
  return modal({
    title,
    body,
    actions: [
      { label: t('action.cancel'), value: null },
      { label: okLabel, kind: 'primary', value: () => {
        const v = input.value;
        const problem = validate?.(v);
        if (problem) { err.textContent = problem; return undefined; }
        return v;
      } },
    ],
    onOpen: (content, close) => {
      submit = () => {
        const v = input.value;
        const problem = validate?.(v);
        if (problem) { err.textContent = problem; return; }
        close(v);
      };
      setTimeout(() => { input.focus(); input.select(); }, 60);
    },
  });
}

export function confirmDialog(title, message, { okLabel = t('action.ok'), danger = false, cancelLabel = t('action.cancel') } = {}) {
  return modal({
    title,
    body: h('p', { text: message }),
    actions: [
      { label: cancelLabel, value: false },
      { label: okLabel, kind: danger ? 'danger' : 'primary', value: true },
    ],
    dismissValue: false,
  });
}

export function actionSheet(title, items) {
  return new Promise((resolve) => {
    const backdrop = h('div', { class: 'sheet-backdrop' });
    const sheet = h('div', { class: 'action-sheet', role: 'menu' });
    if (title) sheet.append(h('div', { class: 'sheet-title', text: title }));
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      backdrop.classList.remove('show');
      setTimeout(() => backdrop.remove(), 200);
      stack.splice(stack.indexOf(close), 1);
      resolve(v);
    };
    for (const it of items) {
      if (it === '-') { sheet.append(h('div', { class: 'sheet-sep' })); continue; }
      const b = h('button', { class: `sheet-item${it.danger ? ' danger' : ''}`, type: 'button', disabled: it.disabled || null });
      b.innerHTML = `${it.icon ? icon(it.icon) : ''}<span></span>${it.detail ? '<small></small>' : ''}`;
      b.querySelector('span').textContent = it.label;
      if (it.detail) b.querySelector('small').textContent = it.detail;
      if (it.color && /^#[0-9a-f]{3,8}$/i.test(it.color)) { b.style.setProperty('--item', it.color); b.classList.add('tinted'); }
      b.addEventListener('click', () => close(it.value));
      sheet.append(b);
    }
    sheet.append(h('button', { class: 'sheet-item cancel', type: 'button', text: t('action.cancel'), onclick: () => close(null) }));
    backdrop.append(sheet);
    outsideCloses(backdrop, () => close(null));
    document.body.append(backdrop);
    stack.push(close);
    requestAnimationFrame(() => backdrop.classList.add('show'));
  });
}

// A tap beside a dialog closes it, but only when the press began there too: when the keyboard closes and the
// dialog moves under the finger, the tap that was meant for a button does not count as "beside" (0.19.0).
function outsideCloses(backdrop, close) {
  let downHere = false;
  backdrop.addEventListener('pointerdown', (e) => { downHere = e.target === backdrop; });
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop && downHere) close(); downHere = false; });
}

// Full sheet, e.g. for snippets, diffs or settings
export function openSheet(title, content, { onClose, full = false, actions } = {}) {
  const backdrop = h('div', { class: 'sheet-backdrop' });
  const sheet = h('div', { class: `panel-sheet${full ? ' full' : ''}` });
  const head = h('div', { class: 'panel-sheet-head' });
  head.append(h('div', { class: 'panel-sheet-title', text: title }));
  if (actions) head.append(actions);
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('action.close'), html: icon('close') });
  head.append(closeBtn);
  const body = h('div', { class: 'panel-sheet-body' });
  body.append(content);
  sheet.append(head, body);
  backdrop.append(sheet);
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    backdrop.classList.remove('show');
    setTimeout(() => backdrop.remove(), 200);
    stack.splice(stack.indexOf(close), 1);
    onClose?.();
  };
  closeBtn.addEventListener('click', close);
  outsideCloses(backdrop, close);
  pullToClose(head, sheet, close);
  document.body.append(backdrop);
  stack.push(close);
  requestAnimationFrame(() => backdrop.classList.add('show'));
  return { close, body, sheet };
}

// Pull the head of a sheet down to close it (0.26.1, for the finger): it follows the finger, more than 80 px down or
// a quick flick closes, less springs back. Buttons in the head (×, actions) work as before.
function pullToClose(head, sheet, close) {
  let start = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input, select') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    start = { y: e.clientY, t: performance.now(), id: e.pointerId };
    try { head.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer knows: follow it anyway */ }
    sheet.classList.add('dragging');
  });
  head.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dy = Math.max(0, e.clientY - start.y);
    sheet.style.transform = dy ? `translateY(${dy}px)` : '';
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dy = Math.max(0, e.clientY - start.y);
    const fast = dy > 30 && dy / Math.max(1, performance.now() - start.t) > 0.6;
    start = null;
    sheet.classList.remove('dragging');
    if (dy > 80 || fast) { close(); return; }
    sheet.classList.add('settle');
    sheet.style.transform = '';
    setTimeout(() => sheet.classList.remove('settle'), 200);
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}

// Copies text to the clipboard; falls back to a hidden text field for older browsers. Returns true on success.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* fall back below */ }
  const ta = h('textarea', { readonly: '', style: { position: 'fixed', top: '-1000px', left: '0', opacity: '0' } });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// Like a timer you restart on every call: fn runs ms after the last call. flush() runs a waiting call now (0.31.0).
export function debounce(fn, ms) {
  let t;
  let waiting = null;
  const d = (...a) => { clearTimeout(t); waiting = a; t = setTimeout(() => { waiting = null; fn(...a); }, ms); };
  d.cancel = () => { clearTimeout(t); waiting = null; };
  d.flush = () => { if (!waiting) return undefined; clearTimeout(t); const a = waiting; waiting = null; return fn(...a); };
  return d;
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
}

export async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadBlob(blob, name);
}

export function pickFiles({ accept = '', multiple = true, directory = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple: multiple || null, style: { display: 'none' } });
    if (directory) input.setAttribute('webkitdirectory', '');
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// 0.48.0.1 (ENTE 11.12., phone: "wenn man bei der Liste etwas abhakt … wird man immer wieder nach oben gebracht"): draw a
// part anew where it is. While its children are swapped it keeps its height, and the box that scrolls keeps its place.
export function redrawInPlace(el, fn) {
  let sc = el.parentElement;
  while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  sc = sc || document.scrollingElement;
  const top = sc ? sc.scrollTop : 0;
  const hold = el.offsetHeight;
  if (hold) el.style.minHeight = `${hold}px`;
  const out = fn();
  if (sc && Math.abs(sc.scrollTop - top) > 1) sc.scrollTop = top;
  // the height is let go once the new content stands; the place is not set again then (the shell may be putting back
  // where you were after Back, and that must win)
  // (a masonry grid gets its height a few frames later: wait until the new content has a height that holds still)
  let last = -1, frames = 0;
  const release = () => {
    const now = [...el.children].reduce((m, c) => Math.max(m, c.offsetTop + c.offsetHeight), 0);
    if ((now > 0 && now === last) || ++frames > 90 || !el.isConnected) { el.style.minHeight = ''; return; }
    last = now;
    requestAnimationFrame(release);
  };
  requestAnimationFrame(release);
  return out;
}

// A box that scrolls and is hidden now and then (a pane on the phone): when it shows again it is where you left it.
// Browsers forget the place of a box that was display:none (0.22.0).
export function keepScroll(el) {
  let y = 0;
  el.addEventListener('scroll', () => { if (el.clientHeight) y = el.scrollTop; }, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(() => { if (el.clientHeight && y && Math.abs(el.scrollTop - y) > 1) el.scrollTop = y; }).observe(el);
  return el;
}
