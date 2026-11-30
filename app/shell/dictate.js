// Dictation (0.37.0, ENTE: "Diktiermodus in Notizen"): a microphone beside the text; what you say is written in where
// the cursor stands, while you speak. The words that stand go into the text, those still moving follow lighter (the
// Mac writes along about every half second, services/speech.js liveWriter); a second tap ends it, and the last pass
// counts. Where nothing can write along, the recording is written down when it ends (the Mac, or the small model on
// this device after asking once). Escape throws it away.
//
//   dictateButton({ session, project })   session() → { show(firm, moving), end(text), cancel() } (md-editor dictate)
//
// For Python readers: one button with a small state machine (idle → recording → writing → idle).
import { h, toast, confirmDialog, loadPref, savePref } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { record, liveEngine, liveWriter, writeDown, vocabulary, speechLang, warmUp, loadHere, MAX_SECONDS } from '../services/speech.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

// the small model on this device: asked once a day at most before it is fetched (about 230 MB), like in Loom
async function mayLoad() {
  if (Date.now() - Number(loadPref('loom.speech.declined', 0)) < 24 * 3600 * 1000) return false;
  if (!(await confirmDialog(t('loom.model.title'), t('loom.model.ask'), { okLabel: t('loom.model.load') }))) { savePref('loom.speech.declined', Date.now()); return false; }
  try { await loadHere(() => {}); return true; } catch (e) { console.warn('speech model', e); toast(t('loom.model.failed'), 'error', 5000); return false; }
}

export function dictateButton({ session, project = '', cls = 'btn small' } = {}) {
  const label = h('span', { text: t('dictate') });
  const btn = h('button', { type: 'button', class: `${cls} dictate-btn`, 'aria-pressed': 'false', title: t('dictate.hint') }, h('span', { class: 'icon', html: icon('mic') }), label);
  let rec = null;
  let live = null;
  let ses = null;
  let tick = 0;
  let busy = false;
  const idle = () => {
    btn.classList.remove('on');
    btn.setAttribute('aria-pressed', 'false');
    btn.querySelector('.icon').innerHTML = icon('mic');
    label.textContent = t('dictate');
    btn.style.removeProperty('--level');
    clearInterval(tick);
    document.removeEventListener('keydown', onKey, true);
  };
  function onKey(e) {
    if (e.key !== 'Escape' || !rec) return;
    e.preventDefault();
    e.stopPropagation();
    live?.cancel();
    rec.cancel();
    ses?.cancel();
    rec = null; live = null; ses = null;
    idle();
  }
  async function stop() {
    const r = rec;
    const lw = live;
    const s = ses;
    rec = null; live = null; ses = null;
    idle();
    busy = true;
    btn.disabled = true;
    label.textContent = t('loom.writing');
    try {
      const pcm = await r.stop();
      const out = lw ? await lw.finish() : null;
      let text = out && !out.broken ? out.text : '';
      if (!out || out.broken) {
        const res = await writeDown(pcm, { lang: speechLang().slice(0, 2), prompt: r.prompt, mayLoad });
        text = res.text;
        if (!text) toast(t(res.later ? 'dictate.nobody' : 'loom.mic.nothing'), 'info', 6000);
      }
      if (text) s.end(text); else s.cancel();
    } catch (e) { console.warn('dictate', e); s?.cancel(); toast(t('loom.mic.failed', { error: e?.name || 'stop' }), 'error', 5000); }
    busy = false;
    btn.disabled = false;
    label.textContent = t('dictate');
  }
  btn.addEventListener('mousedown', (e) => e.preventDefault());   // the cursor stays in the text
  btn.addEventListener('click', async () => {
    if (busy) return;
    if (rec) { stop(); return; }
    const s = session?.();
    if (!s) return;
    let r;
    try { r = await record({ onLevel: (v) => btn.style.setProperty('--level', v.toFixed(2)) }); } catch (e) {
      toast(t(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'loom.mic.denied' : e?.name === 'NotSupportedError' ? 'loom.mic.none' : 'loom.mic.failed', { error: e?.name || '?' }), 'error', 6000);
      return;
    }
    rec = r;
    ses = s;
    const lang = speechLang().slice(0, 2);
    r.prompt = vocabulary({ project, lang });
    btn.classList.add('on');
    btn.setAttribute('aria-pressed', 'true');
    btn.querySelector('.icon').innerHTML = icon('stop');
    document.addEventListener('keydown', onKey, true);
    tick = setInterval(() => {
      if (rec !== r) return;
      label.textContent = t('dictate.on', { time: clock(r.seconds()) });
      if (r.seconds() >= MAX_SECONDS) stop();
    }, 250);
    liveEngine().then((engine) => {
      if (rec !== r || !engine) return;
      warmUp(engine);
      if (loadPref('loom.live', true) === false) return;
      live = liveWriter(r, { engine, lang, prompt: r.prompt, holdWord: false, onText: ({ stable, tentative }) => { if (rec === r) s.show(stable, tentative); } });
    }).catch(() => {});
  });
  return btn;
}
