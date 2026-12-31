// The bar for a quick note (0.58.0, ENTE 29.12.: "wenn ich jetzt diktiere sehe ich ja den Rest des Textes nicht … das
// hätte ich dann gerne, dass das dann größer wird … aber man muss auch aufpassen, dass das nicht über die gesamte Seite
// geht"). The same bar stands on Heute (widget "Schnelle Notiz") and on the page Inbox. Empty it is one line; it grows
// with the text up to a limit (6 lines with a finger, 8 with a mouse, never more than a third of what you see), from
// there on the text scrolls inside and the last words stay in sight.
//
//   captureBar({ onSaved })   → element; onSaved(path) once a note is in the inbox
//
// Dictating: "Stop" ends it and leaves the text in the field, "Save" ends it and saves. A tap on the text ends it too
// and puts the cursor there. What stands in the field is kept with every key (drafts.js) until it is a note.
//
// For Python readers: a small class written as a function; the variables at the top of captureBar are its attributes.
import { h, toast } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { capture } from '../services/notes.js';
import { dropDraft, readDraft, writeDraft } from '../services/drafts.js';
import { nodeHref } from './node-view.js';
import { dictateButton, offerWords } from './dictate.js';

const KEY = 'inbox#new';
const LINE = 24;
const iconEl = (name) => h('span', { class: 'icon', html: icon(name) });
const finger = () => window.matchMedia('(pointer: coarse)').matches;
const together = (...parts) => parts.map((x) => String(x || '').trim()).filter(Boolean).join(' ');

export function captureBar({ onSaved } = {}) {
  const area = h('textarea', { class: 'cb-text', rows: 1, 'aria-label': t('capture.label'), placeholder: t(finger() ? 'capture.placeholder.short' : 'capture.placeholder'), enterkeyhint: finger() ? 'enter' : 'done' });
  const live = h('div', { class: 'cb-live', hidden: true });
  const hint = h('span', { class: 'cb-hint muted small' });
  const save = h('button', { type: 'button', class: 'cb-btn cb-save' }, iconEl('check'), h('span', { text: t('action.save') }));
  let on = false;          // a take is running
  let storing = false;     // the note is being written
  let saveAfter = false;   // "Save" was tapped during the take: save once its last words are there
  let said = '';           // the field as the last take left it (0.59.4: words you put right can be kept)
  let ended = false;       // the take was ended by you (not thrown away with Esc)

  const mic = dictateButton({ cls: 'cb-btn cb-mic', session: () => {
    const before = area.value.trim();
    if (said) offerWords(said, before);
    said = '';
    let heard = before;      // what the field shows of the take
    on = true; ended = false; saveAfter = false;
    area.hidden = true; live.hidden = false;
    el.classList.add('on');
    live.replaceChildren(h('span', { text: before }));
    fit();
    const show = (text) => { live.hidden = true; area.hidden = false; area.value = text; el.classList.remove('on'); };
    // the last words may differ from what you saw meanwhile; what you typed since then stays
    const finish = (text) => {
      on = false;
      if (live.hidden) { if (area.value === heard) area.value = text; } else show(text);
      said = area.value.trim();
      keep();
      fit(true);
      if (saveAfter) { saveAfter = false; store(); }
    };
    halt = () => { ended = true; show(heard); fit(true); };
    return {
      time: (clock) => { hint.replaceChildren(h('i', { class: 'cb-dot', 'aria-hidden': 'true' }), h('span', { text: clock })); },
      stopping: () => { if (!live.hidden) halt(); },
      show: (firm, moving) => {
        heard = together(before, firm, moving);
        live.replaceChildren(h('span', { text: together(before, firm) }), ' ', h('span', { class: 'moving', text: String(moving || '').trim() }));
        writeDraft(KEY, { text: heard });
        fit();
      },
      end: (text) => finish(together(before, text)),
      // Nachlesen: the whole take read once more takes the place, unless you typed, saved or speak again
      again: () => {
        const shown = area.value;
        return (text) => {
          if (!text || !el.isConnected || on || storing || !shown || area.value !== shown) return;
          area.value = together(before, text);
          said = area.value.trim();
          keep();
          fit();
        };
      },
      // the page went away: the draft keeps what you said. Esc: back to what stood there. Ended, but nothing came back
      // from the recognition: what you saw stays
      cancel: () => { if (!el.isConnected && !ended) { on = false; return; } finish(ended ? heard : before); },
    };
  } });
  let halt = () => {};

  const el = h('div', { class: 'cb' }, h('div', { class: 'cb-box' }, area, live), h('div', { class: 'cb-foot' }, hint, mic, save));

  const keep = () => { if (area.value.trim()) writeDraft(KEY, { text: area.value }); else dropDraft(KEY); };
  function limit() {
    const seen = window.visualViewport?.height || window.innerHeight;
    return Math.max(2 * LINE + 8, Math.min((finger() ? 6 : 8) * LINE + 8, Math.round(seen / 3)));
  }
  // The height follows the text. toEnd: the last line comes into sight (after dictating).
  function fit(toEnd = false) {
    const has = !live.hidden || !!area.value;
    const at = area.scrollTop;
    el.style.minHeight = `${el.offsetHeight}px`;   // the page below must not jump while it is measured
    el.classList.toggle('has', has);
    if (!has) el.classList.remove('tall');
    const max = limit();
    area.style.height = 'auto';
    if (has && (!live.hidden || area.scrollHeight > LINE + 12 || area.value.includes('\n'))) { el.classList.add('tall'); area.style.height = 'auto'; }
    const all = live.hidden ? area.scrollHeight : live.scrollHeight;
    area.style.height = `${Math.min(area.scrollHeight, max)}px`;
    live.style.maxHeight = `${max}px`;
    el.classList.toggle('full', all > max + 2);
    el.style.minHeight = '';
    if (live.hidden) area.scrollTop = toEnd ? area.scrollHeight : at; else live.scrollTop = live.scrollHeight;
    if (!on) hint.textContent = finger() ? '' : t('capture.keys');
  }

  async function store() {
    const text = area.value.trim();
    if (!text || storing) return;
    storing = true;
    save.disabled = true;
    try {
      const path = await capture(text, { inbox: true });
      if (area.value.trim() === text) area.value = '';
      keep();
      fit();
      const words = said;
      said = '';
      if (!(words && offerWords(words, text))) toast(t('start.inbox.dictated'), 'ok', 6000, { label: t('note.card.open'), run: () => { location.hash = nodeHref(path); } });
      onSaved?.(path);
    } catch (e) { console.warn('Quick note', e); toast(t('create.failed'), 'error', 5000); }
    storing = false;
    save.disabled = false;
  }

  area.addEventListener('input', () => { keep(); fit(); });
  area.addEventListener('keydown', (e) => {
    // with a keyboard Enter saves (Shift+Enter: a new line), with a finger Return is a new line
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || (finger() && !e.metaKey && !e.ctrlKey)) return;
    e.preventDefault();
    if (!e.repeat) store();
  });
  save.addEventListener('mousedown', (e) => e.preventDefault());   // the keyboard stays for the next note
  save.addEventListener('click', () => { if (on) { saveAfter = true; if (!ended) mic.click(); } else store(); });
  live.addEventListener('click', () => { if (!on || ended) return; mic.click(); area.focus(); area.setSelectionRange(area.value.length, area.value.length); });

  let width = 0;
  if (window.ResizeObserver) new ResizeObserver(() => { if (el.offsetWidth !== width) { width = el.offsetWidth; fit(); } }).observe(el);
  // the keyboard of the phone takes room: the limit follows
  const seen = () => { if (width && !el.isConnected) { window.visualViewport?.removeEventListener('resize', seen); return; } if (el.isConnected) fit(); };
  window.visualViewport?.addEventListener('resize', seen);

  const draft = readDraft(KEY);
  if (typeof draft?.text === 'string') area.value = draft.text;
  fit();
  return el;
}
