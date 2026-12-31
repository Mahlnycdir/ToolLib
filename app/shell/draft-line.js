// "Entwurf wiederhergestellt · verwerfen" (0.49.1): one line above a text that came back from a draft (drafts.js).
import { h } from '../services/ui.js';
import { t } from '../i18n/i18n.js';
import { textChanges } from '../services/merge.js';

export function draftLine(onDiscard) {
  const line = h('p', { class: 'draft-line small', role: 'status' }, h('span', { text: t('draft.back') }), h('span', { 'aria-hidden': 'true', text: ' · ' }),
    h('button', { type: 'button', class: 'link-btn draft-discard', text: t('draft.discard') }));
  line.querySelector('button').addEventListener('click', () => { line.remove(); onDiscard(); });
  return line;
}

// What a save came to, in the small line beside a text.
export function showSaved(el, r) { if (r.failed) el.textContent = t('research.saveFailed'); else if (r.changed) el.textContent = t('research.saved'); }

// A new text in a plain text field; the cursor stays at its place in the text around it.
export function setField(area, text) {
  if (area.value === text) return;
  const at = [area.selectionStart, area.selectionEnd];
  const moved = at.map((pos) => {
    let by = 0;
    for (const c of textChanges(area.value, text)) { if (c.to <= pos) by += c.insert.length - (c.to - c.from); else if (c.from < pos) by += c.from - pos; }
    return Math.max(0, pos + by);
  });
  area.value = text;
  if (document.activeElement === area) area.setSelectionRange(...moved);
}
