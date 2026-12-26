// A tap on a set formula copies its LaTeX (0.51.1, ENTE 24.12.: "Jedes Latex soll auch kopierbar sein (im Text halt
// wenn man normal drauftippt, ohne viel getöse)"). One listener for the whole app: every formula drawn by typeset()
// carries its LaTeX in data-tex, so views need nothing of their own.
//
// Left alone: links and buttons (they keep their own tap), highlights in the reader, the editor, and the cards on the
// canvas, where a tap picks the card. A drag, a scroll or selected text copies nothing.
import { copyText, toast } from '../services/ui.js';
import { t } from '../i18n/i18n.js';

const TAKEN = 'a, button:not(.block-note-view), summary, label, mark, [contenteditable="true"], .cm-editor, .pc-card, .cmd-row';
const MOVED = 8;   // px: more than this between press and release is a drag

export function wireTexCopy() {
  let down = null;
  document.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; }, true);
  // capture: the note around the formula must not open its editor as well
  document.addEventListener('click', async (e) => {
    const el = e.target.closest?.('[data-tex]');
    if (!el || e.button || e.target.closest(TAKEN) || String(window.getSelection() || '')) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVED) return;
    e.stopPropagation();
    e.preventDefault();
    if (!await copyText(el.dataset.tex)) { toast(t('node.copyFailed'), 'error'); return; }
    el.classList.remove('tex-copied');
    void el.offsetWidth;   // so that a second tap starts the glow again
    el.classList.add('tex-copied');
    setTimeout(() => el.classList.remove('tex-copied'), 900);
    toast(t('reader.texCopied'), 'ok', 1200);
  }, true);
}
