// Dictation (0.37.0, ENTE: "Diktiermodus in Notizen"): a microphone beside the text; what you say is written in where
// the cursor stands, while you speak. The words that stand go into the text, those still moving follow lighter (the
// Mac writes along about every half second, services/speech.js liveWriter); a second tap ends it, and the last pass
// counts. Where nothing can write along, the recording is written down when it ends (the Mac, or the small model on
// this device after asking once). Escape throws it away.
//
//   dictateButton({ session, project })   session() → { show(firm, moving), end(text), cancel() } (md-editor dictate)
//   0.58.0, for the bar of a quick note: time(clock) shows the time itself (the button then only says "Stop"), stopping()
//   is told as soon as you end the take, before its last words are there
//   Nachlesen: again() → put(text): the Mac read the whole take once more; put() writes it in place of the dictated words if
//   they still stand as they were, put('') leaves them
//
// For Python readers: one button with a small state machine (idle → recording → writing → idle).
import { h, toast, confirmDialog, loadPref, savePref } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t } from '../i18n/i18n.js';
import { RATE, record, liveEngine, liveWriter, writeDown, vocabulary, speechLang, warmUp, loadHere, MAX_SECONDS, INSTANT_SECONDS, isSilent, keepForMac, wavOf, instantOn, instantWriter, instantFailed, instantAgain, instantAvailable, instantProven, LATE_SECONDS, soon, preciseOnMac, worthAgain, readAgain, silentKey, goneDeaf, recognitionDeaf, speechEngine, findWords, keepWords, myWords } from '../services/speech.js';
import { hasHelper } from '../services/research.js';
import { capture } from '../services/notes.js';
import { nodeHref } from './node-view.js';

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

// 0.59.4 (ENTE: "dann sage ich das in der anderen Sprache und das erkennt dann Whisper nicht so gut"): a word you put
// right in a dictated text can be kept, and is right by itself from then on. Asked, not done silently as in the Loom
// chat: in a note you also change what you mean ("Montag" → "Dienstag"), and that must not be learned.
// spoken: the text as it was dictated, now: the same place after you worked on it. → true when something was offered
export function offerWords(spoken, now) {
  // what you wrote on behind the dictated words is not a correction
  const kept = String(now || '').split(/\s+/).filter(Boolean).slice(0, String(spoken || '').split(/\s+/).filter(Boolean).length).join(' ');
  const known = myWords();
  const found = findWords(spoken, kept).filter(([w, r]) => known[w] !== r && !/\d/.test(r)).slice(0, 3);
  if (!found.length) return false;
  toast(t('dictate.learn', { words: found.map(([w, r]) => `„${w}“ → „${r}“`).join(', ') }), 'info', 12000, { label: t('dictate.learn.yes'), run: () => { keepWords(found); toast(t('dictate.learned'), 'ok'); } });
  return true;
}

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
  let instantBroken = false;   // the recognition failed just now and nothing was recorded: the next tap records
  let last = { all: '', moving: '' };   // what the take shows right now
  let told = false;            // this take already said why no word is there
  // 0.59.5: the button on such a message: the device's recognition once more, at once (it must start inside a tap)
  const retry = { label: t('loom.mic.retry'), run: () => { instantAgain(); instantBroken = false; if (!rec && !busy) btn.click(); else toast(t('settings.loom.speech.instant.again'), 'info', 4000); } };
  // nothing appears while you speak: say why, here and now
  const late = () => {
    if (told || !live || !(live.late > LATE_SECONDS)) return;
    told = true;
    toast(t(live.engine === 'mac' ? 'loom.mic.late.mac' : 'loom.mic.late.here'), 'info', 12000, instantAvailable() ? retry : null);
  };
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
  const waitForMac = (pcm, r) => keepForMac({ wav: wavOf(pcm), lang: speechLang().slice(0, 2), prompt: r.prompt, rough: '', msg: '', note: '', project, seconds: pcm.length / RATE });
  // 30.12.: the note or page is gone while you speak (a swipe back is enough): the microphone stops, but what you said
  // stays. The words that stood are in the text already (and in its draft); those still moving follow, or, where the
  // text is closed, become a note in the inbox. A recording without words waits for the Mac.
  async function leave() {
    const r = rec; const lw = live; const s = ses; const seen = last;
    rec = null; live = null; ses = null;
    idle();
    try {
      if (seen.all) {
        if (s.open?.() === false) {
          if (seen.moving) {
            const path = await capture(seen.moving, { project, inbox: true });
            toast(t('dictate.left'), 'info', 10000, { label: t('note.card.open'), run: () => { location.hash = nodeHref(path); } });
          }
        } else s.show(seen.all, '');
        lw?.cancel();
        r.cancel();
      } else {
        lw?.cancel();
        const pcm = await r.stop();
        if (pcm && !isSilent(pcm)) { await waitForMac(pcm, r); toast(t('dictate.kept'), 'info', 10000); }
        r.done?.();
      }
    } catch (e) { console.warn('dictate: left', e); }
  }
  async function stop() {
    const r = rec;
    const lw = live;
    const s = ses;
    rec = null; live = null; ses = null;
    idle();
    s?.stopping?.();
    busy = true;
    btn.classList.add('writing');
    btn.disabled = true;
    label.textContent = t('loom.writing');
    let pcm = null;
    try {
      pcm = await r.stop();
      const out = lw ? await lw.finish() : null;
      let text = out && !out.broken ? out.text : '';
      // 0.37.1: an instant take: the Mac's precise text where it heard it too
      if (lw?.engine === 'browser') {
        if (text && pcm) { label.textContent = t('loom.writing'); text = (await soon(preciseOnMac(pcm, { lang: speechLang().slice(0, 2), prompt: r.prompt }))) || text; }
        if (!text && out.broken) { instantFailed(out.reason); instantBroken = out.reason !== 'not-allowed' && !pcm; if (!pcm) toast(t('loom.mic.instantFailed', { error: out.reason || '?' }), 'info', 10000, retry); }
      }
      // 31.12.: or it gave no word while your voice is in the recording
      if ((!out || out.broken || (!text && r.pcmRec?.voicedSeconds() >= 0.5)) && pcm) {
        if (goneDeaf(lw, r.pcmRec)) recognitionDeaf();
        const res = await writeDown(pcm, { lang: speechLang().slice(0, 2), prompt: r.prompt, mayLoad });
        text = res.text;
        // 30.12.: nobody can write it down now: the recording waits on this device and becomes a note in the inbox
        if (!text) { if (isSilent(pcm)) toast(t(silentKey(pcm)), 'info', 8000); else { await waitForMac(pcm, r); toast(t('dictate.kept'), 'info', 10000); } }
      } else if (!text && lw && !lw.broken) {
        if (!pcm && lw.deaf > 1.5) toast(t('loom.mic.deaf.end'), 'info', 12000, retry); else toast(t(silentKey(pcm)), 'info', 8000);
      }
      // it gave up in the middle: what stands is kept, and you are told
      if (text && lw?.engine === 'browser' && lw.broken) toast(t('loom.mic.cut', { error: lw.reason || '?' }), 'info', 10000, retry);
      if (text) {
        s.end(text);
        const lang = speechLang().slice(0, 2);
        const put = worthAgain(lw?.engine, out, pcm) ? s.again?.() : null;
        // a new take has begun meanwhile: the old text stays as it is
        if (put) readAgain(pcm, text, { lang, prompt: r.prompt }).then((x) => { put(rec ? '' : x); s.corrected?.(offerWords); }).catch((e) => console.warn('dictate: again', e));
        else s.corrected?.(offerWords);
      } else s.cancel();
      r.done?.();
    } catch (e) {
      console.warn('dictate', e);
      s?.cancel();
      // the recording is not lost with it; where even that fails, the next start finds it (takes.js)
      const safe = pcm && !isSilent(pcm) ? await waitForMac(pcm, r).then(() => { r.done?.(); return true; }, () => false) : false;
      if (safe) toast(t('dictate.kept'), 'info', 10000); else toast(t('loom.mic.failed', { error: e?.name || 'stop' }), 'error', 5000);
    }
    busy = false;
    btn.classList.remove('writing');
    btn.disabled = false;
    label.textContent = t('dictate');
  }
  btn.addEventListener('mousedown', (e) => e.preventDefault());   // the cursor stays in the text
  // the take starts: the button shows it, Esc throws it away, the time runs
  function begin(r, s) {
    rec = r;
    ses = s;
    told = !!r.goesOn;
    r.prompt = vocabulary({ project, lang: speechLang().slice(0, 2) });
    r.about?.({ project, prompt: r.prompt, lang: speechLang().slice(0, 2) });
    if (!r.goesOn) last = { all: '', moving: '' };
    btn.classList.add('on');
    btn.setAttribute('aria-pressed', 'true');
    btn.querySelector('.icon').innerHTML = icon('stop');
    document.addEventListener('keydown', onKey, true);
    tick = setInterval(() => {
      if (rec !== r) return;
      // 0.37.2: the note or page closed while you dictate: the microphone stops (30.12.: what you said stays)
      if (!btn.isConnected) { leave(); return; }
      if (s.time) { label.textContent = t('dictate.stop'); s.time(clock(r.seconds())); } else label.textContent = t('dictate.on', { time: clock(r.seconds()) });
      if (r.instant) btn.style.setProperty('--level', String(Math.max(0, 0.8 - r.silence() * 0.8).toFixed(2)));
      late();
      // 31.12.: neither the recording nor the recognition gets a sound
      if ((r.dead || (r.pcmRec?.dead && live?.deaf)) && !r.saidDead) { r.saidDead = true; toast(t('loom.mic.dead'), 'info', 15000); }
      // 0.59.5: the recognition gave up, or hears nothing while you speak: the same take goes on with the recording
      if (r.instant && r.pcmRec && !live?.said && (live?.broken || deaf(r))) { goOn(r, s); return; }
      // the recording beside the recognition is full: the words go on without it (then without the Mac's last pass)
      if (r.instant && r.pcmRec && live?.said && r.pcmRec.seconds() >= MAX_SECONDS) { r.pcmRec.cancel(); r.pcmRec = null; }
      const full = r.seconds() >= (r.instant && !r.pcmRec ? INSTANT_SECONDS : MAX_SECONDS);
      if (full || r.lost || (r.instant && live?.broken && !r.recording)) {
        if (full) toast(t('dictate.full', { n: Math.round(r.seconds() / 60) }), 'info', 12000);
        else if (r.lost) toast(t('dictate.lost', { error: r.lost }), 'info', 12000);
        stop();
      }
    }, 250);
  }
  // your voice is in the recording for some seconds, but the recognition has not given a word (nor an error)
  const deaf = (r) => { const p = r.pcmRec; if (goneDeaf(live, p)) { recognitionDeaf(); return true; } if (instantProven() || !p.voiced(0, p.samples())) return false; r.voiceAt ||= Date.now(); return Date.now() - r.voiceAt > LATE_SECONDS * 1000; };
  function goOn(r, s) {
    if (live?.broken || !live?.deaf) instantFailed(live?.reason || 'silent'); else toast(t('loom.mic.deaf'), 'info', 12000, retry);
    live?.cancel();
    live = null;
    clearInterval(tick);
    document.removeEventListener('keydown', onKey, true);
    const pr = r.pcmRec;
    pr.goesOn = true;
    pr.keep();
    begin(pr, s);
    told = false;
    writeAlong(pr, s);
  }
  const write = (s, { text, stable, tentative }) => { last = { all: text, moving: tentative }; s.show(stable, tentative); };
  // who writes along is found out while you already speak (the recording keeps everything from the start)
  function writeAlong(r, s) {
    const lang = speechLang().slice(0, 2);
    liveEngine().then((engine) => {
      if (rec !== r) return;
      if (!engine) { toast(t('loom.mic.late.none'), 'info', 10000, instantAvailable() ? retry : null); return; }
      warmUp(engine);
      if (loadPref('loom.live', true) === false) return;
      live = liveWriter(r, { engine, lang, prompt: r.prompt, holdWord: false, onText: (x) => { if (rec === r) write(s, x); } });
    }).catch(() => {});
  }
  // 0.37.1: at once with the device's own recognition (started inside the tap); on the Mac with the helper the
  // recording beside it, for Whisper's precise text at the end
  function atOnce(s) {
    const r = { instant: true, pcmRec: null };
    let iw;
    try { iw = instantWriter({ lang: speechLang(), holdWord: false, onText: (x) => { if (rec === r) write(s, x); } }); } catch (e) { console.warn('dictate: instant', e); instantBroken = true; return false; }
    r.seconds = iw.seconds;
    r.silence = iw.silence;
    r.stop = async () => (r.pcmRec ? r.pcmRec.stop() : null);
    r.done = () => r.pcmRec?.done();
    r.cancel = () => { iw.cancel(); r.pcmRec?.cancel(); };
    live = iw;
    begin(r, s);
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && hasHelper() && speechEngine() !== 'here') {
      r.recording = true;   // the microphone is still opening
      record({ keep: false, needed: () => iw.deaf > 0 }).then((pr) => { if (rec === r) r.pcmRec = pr; else pr.cancel(); }).catch(() => {}).finally(() => { r.recording = false; });
    }
    return true;
  }
  btn.addEventListener('click', async () => {
    if (busy) return;
    if (rec) { stop(); return; }
    const s = session?.();
    if (!s) return;
    if (instantOn() && !instantBroken && atOnce(s)) return;
    let r;
    try { r = await record({ onLevel: (v) => btn.style.setProperty('--level', v.toFixed(2)) }); } catch (e) {
      toast(t(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'loom.mic.denied' : e?.name === 'NotSupportedError' ? 'loom.mic.none' : 'loom.mic.failed', { error: e?.name || '?' }), 'error', 6000);
      return;
    }
    begin(r, s);
    writeAlong(r, s);
  });
  return btn;
}
