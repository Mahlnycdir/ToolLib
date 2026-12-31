// Loom listens (0.33.4, ENTE: "ein Speech-to-Text … wie eine Sprachnachricht", "nicht meine Tastatur", "richtig,
// richtig gut"). A tap on the microphone records like a voice message; a second tap ends it. Then, in this order:
//
//   1. The Mac writes it down: the Mac helper with a large German Whisper (whisper-large-v3-turbo-german, MLX, on the
//      Mac only; about 3 words in 100 wrong on German test sets). Loom gives it words from your knowledge (titles of
//      cards, the project you are in), so "chirale Anomalie" stays "chirale Anomalie".
//   2. Out of reach of the Mac (on the go): a small German Whisper on this device (speech-worker.js, loaded once
//      after asking) writes it down at once, a little less exact; the recording waits on this device and the Mac
//      writes it down again as soon as it can be reached; the precise text then replaces the quick one.
//   3. Neither: the recording waits for the Mac as a voice message and becomes a note when written down.
//
// Nothing goes to any server but your own Mac. Recordings wait in IndexedDB on this device (database toollib-speech),
// at most two weeks, and are gone once written down.
//
// For Python readers: record() is like sounddevice.rec(); writeDown() tries the engines in order; the queue is a
// small persistent list (like a sqlite table) that drain() works off when the Mac answers.
import { loadPref, savePref } from './prefs.js';
import { getLang } from '../i18n/i18n.js';
import { helperFetch, helperReady, hasHelper, researchSettings } from './research.js';
import { allNodes, nodeByPath } from './search.js';
import { punctuate, PAUSE } from './punctuate.js';
import { keepAwake } from './awake.js';
import { openTake } from './takes.js';

export const RATE = 16000;
export const MAX_SECONDS = 300;            // a recording (it stays in memory whole)
export const INSTANT_SECONDS = 3600;       // only the device's own recognition: nothing but text

// ------------------------------------------------------------------ the language Loom listens in
// Its own, not the language of the surface (0.33.2): ENTE reads Loom in English and speaks German. First the pref,
// then the languages of the device (German if it has German at all), then the surface.
export const SPEECH_LANGS = ['de-DE', 'en-US'];
export function speechLang() {
  const v = loadPref('loom.speechLang', '');
  if (SPEECH_LANGS.includes(v)) return v;
  const device = (navigator.languages?.length ? navigator.languages : [navigator.language || '']).map((x) => String(x).toLowerCase());
  if (device.some((x) => x.startsWith('de'))) return 'de-DE';
  if (device.some((x) => x.startsWith('en'))) return 'en-US';
  return getLang() === 'de' ? 'de-DE' : 'en-US';
}
export const setSpeechLang = (v) => { if (SPEECH_LANGS.includes(v)) savePref('loom.speechLang', v); };
// 0.33.7 (ENTE: "ich will mir das aussuchen und genau wissen, welches Model gerade da ist"): who writes down —
// 'auto' (the Mac when it is in reach, else this device), 'mac' (only the Mac; on the go it waits for it) or 'here'
// (only the small model on this device, even when the Mac is in reach)
export const SPEECH_ENGINES = ['auto', 'mac', 'here'];
export const MODEL_NAMES = { mac: 'Whisper large-v3-turbo · Deutsch · 1,6 GB', here: 'Whisper tiny · Deutsch · 230 MB' };
export function speechEngine() { const v = loadPref('loom.speechEngine', 'auto'); return SPEECH_ENGINES.includes(v) ? v : 'auto'; }
export const setSpeechEngine = (v) => { if (SPEECH_ENGINES.includes(v)) savePref('loom.speechEngine', v); };

// ------------------------------------------------------------------ recording
// → { seconds(), stop() → Float32Array (16 kHz mono), cancel(), and for writing along while you speak (0.33.5):
//     rate, samples(), silence() (seconds since your voice was last heard), voiced(from, to), slice(from, to) }.
// onLevel(0…1) about ten times a second (the wave). Your voice is told from silence by its loudness against the
// quietest the room has been (like a simple noise gate).
// 30.12.: the screen stays on meanwhile (awake.js), and the recording is kept on this device while it runs (takes.js),
// until done() says that its text is in place. keep: false (a recording beside the device's own recognition, which has
// the text already) keeps nothing before keep() is called. After another app or a call the microphone goes on by
// itself; where it does not come back, `lost` says why and what was recorded is written down.
const AUDIO = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
export async function record(opts = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no microphone'), { name: 'NotSupportedError' });
  const release = keepAwake();
  try { return await recordAwake(opts, release); } catch (e) { release(); throw e; }
}
// needed: false while the device's own recognition beside it hears you (then the microphone is not opened again)
async function recordAwake({ onLevel, keep = true, needed = () => true }, release) {
  let stream = await navigator.mediaDevices.getUserMedia(AUDIO);
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try { await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 1500))]); } catch { /* already running */ }
  let src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const rate = ctx.sampleRate;
  const chunks = [];   // [start, Float32Array]
  const spans = [];    // [from, to]: where your voice was heard
  let n = 0;
  let floor = null;
  let lastVoice = -1;
  let sound = false;         // anything at all came from the microphone (a room is never quite silent)
  let soundAt = Date.now();
  let reopened = 0;
  proc.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0);
    chunks.push([n, new Float32Array(d)]);
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] * d[i];
    const rms = Math.sqrt(s / (d.length / 4));
    if (rms > NO_SOUND) { sound = true; soundAt = Date.now(); }
    floor = floor == null ? rms : rms < floor ? rms : floor * 0.995 + rms * 0.005;
    if (rms > Math.max(0.012, floor * 3)) {
      const last = spans[spans.length - 1];
      if (last && last[1] >= n) last[1] = n + d.length; else spans.push([n, n + d.length]);
      lastVoice = n + d.length;
    }
    n += d.length;
    if (take && n - kept >= rate * 2) store();
    if (onLevel) onLevel(Math.min(1, rms * 5));
  };
  src.connect(proc);
  proc.connect(ctx.destination);   // the processor only runs when it leads somewhere; it writes silence
  let closed = false;
  let lost = '';
  let mending = false;
  // the chunks not yet kept on this device
  let take = null;
  let kept = 0;
  const store = () => { if (!take || n <= kept) return; const from = kept; kept = n; take.add(copy(from, n)); };
  const startKeeping = () => { if (take || closed) return; take = openTake(rate); store(); };
  // another app or a call took the microphone: on again when Loom is back
  const mend = async (anew = false) => {
    if (closed || mending || document.visibilityState !== 'visible') return;
    mending = true;
    try {
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 1500))]);
      if (!closed && (anew === true || stream.getTracks().every((x) => x.readyState === 'ended'))) {
        const fresh = await navigator.mediaDevices.getUserMedia(AUDIO);
        if (closed) { for (const x of fresh.getTracks()) x.stop(); return; }
        try { src.disconnect(); } catch { /* gone */ }
        for (const x of stream.getTracks()) x.stop();
        stream = fresh;
        src = ctx.createMediaStreamSource(stream);
        src.connect(proc);
        watch();
      }
    } catch (e) { console.warn('speech: microphone gone', e); lost = e?.name || 'microphone'; } finally { mending = false; }
  };
  const watch = () => { for (const x of stream.getTracks()) x.addEventListener('ended', () => mend()); };
  watch();
  // 31.12.: the microphone is open but nothing comes (Safari gives it to one tab only and mutes the others): opened
  // again, twice at most; `dead` says so when that did not help
  const ears = setInterval(() => {
    if (closed || mending || reopened >= 2 || !needed() || document.visibilityState !== 'visible' || Date.now() - soundAt < 2000) return;
    if (sound && !stream.getTracks().some((x) => x.muted)) return;
    reopened += 1;
    soundAt = Date.now();
    mend(true);
  }, 500);
  const onSight = () => { if (document.visibilityState === 'visible') mend(); else store(); };
  document.addEventListener('visibilitychange', onSight);
  window.addEventListener('pagehide', store);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(ears);
    document.removeEventListener('visibilitychange', onSight);
    window.removeEventListener('pagehide', store);
    release();
    try { proc.disconnect(); src.disconnect(); } catch { /* gone */ }
    for (const tr of stream.getTracks()) tr.stop();
    try { ctx.close(); } catch { /* gone */ }
  };
  const copy = (from, to) => {
    const out = new Float32Array(Math.max(0, to - from));
    for (const [at, c] of chunks) {
      if (at + c.length <= from || at >= to) continue;
      const a = Math.max(from, at); const b = Math.min(to, at + c.length);
      out.set(c.subarray(a - at, b - at), a - from);
    }
    return out;
  };
  if (keep) startKeeping();
  return {
    rate,
    get lost() { return lost; },
    get dead() { return !closed && !sound && reopened >= 2 && Date.now() - soundAt > 2000; },
    seconds: () => n / rate,   // what was recorded; the time in another app does not count
    samples: () => n,
    silence: () => (n - Math.max(0, lastVoice)) / rate,
    voiced: (from, to = n) => spans.some(([a, b]) => b > from && a < to),
    voicedSeconds: () => spans.reduce((s, [a, b]) => s + b - a, 0) / rate,
    slice: (from, to = n) => resample(copy(from, to), rate),
    keep: startKeeping,
    about: (meta) => take?.about(meta),
    done: () => take?.done(),
    async stop() { close(); store(); return resample(copy(0, n), rate); },
    cancel() { close(); take?.done(); },
  };
}

export async function resample(data, rate) {
  if (!data.length || rate === RATE) return data;
  try {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const off = new OAC(1, Math.ceil((data.length * RATE) / rate), RATE);
    const buf = off.createBuffer(1, data.length, rate);
    buf.getChannelData(0).set(data);
    const s = off.createBufferSource();
    s.buffer = buf;
    s.connect(off.destination);
    s.start();
    return (await off.startRendering()).getChannelData(0).slice();
  } catch {
    // by hand (linear), should the browser refuse
    const out = new Float32Array(Math.floor((data.length * RATE) / rate));
    const k = rate / RATE;
    for (let i = 0; i < out.length; i++) { const x = i * k; const j = Math.floor(x); out[i] = data[j] + ((data[j + 1] ?? data[j]) - data[j]) * (x - j); }
    return out;
  }
}

// nothing to write down: too short or only silence
export function isSilent(pcm) {
  if (!pcm || pcm.length < RATE * 0.4) return true;
  let s = 0;
  for (let i = 0; i < pcm.length; i += 4) s += pcm[i] * pcm[i];
  return Math.sqrt(s / (pcm.length / 4)) < 0.003;
}

// not even the noise of a room: the microphone gave nothing (another tab or program has it). Then "closer to the
// microphone" would be wrong.
const NO_SOUND = 1e-5;
export const silentKey = (pcm) => (pcm && pcm.length >= RATE && pcm.every((x) => Math.abs(x) < NO_SOUND * 4) ? 'loom.mic.dead' : 'loom.mic.silent');

// 16-bit WAV, the way the Mac helper reads it (Python's wave module, no ffmpeg needed)
export function wavOf(pcm, rate = RATE) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return buf;
}
export function pcmOf(wav) {
  const v = new DataView(wav);
  const n = (wav.byteLength - 44) >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = v.getInt16(44 + i * 2, true) / 0x7fff;
  return out;
}

// ------------------------------------------------------------------ your words
// Titles from your knowledge as a hint for the model (Whisper's "prompt"): the project you are in and what hangs on it
// first, then cards, formulas and the rest (no notes, no papers). At most about 600 characters.
export function vocabulary({ project = '', lang = 'de', max = 600 } = {}) {
  const out = [];
  const seen = new Set();
  const add = (s) => {
    const w = String(s || '').replace(/\s+/g, ' ').replace(/[,;]+/g, ' ').trim();
    const k = w.toLowerCase();
    if (!w || w.length > 48 || seen.has(k)) return;
    seen.add(k);
    out.push(w);
  };
  const titles = (d) => { if (lang === 'de' && d.title_de) add(d.title_de); add(d.title); for (const a of (d.aliases || []).slice(0, 2)) add(a); };
  for (const right of Object.values(myWords()).slice(-40)) add(right);
  const p = project ? nodeByPath(project) : null;
  if (p) {
    add(p.title_de || p.title);
    for (const slug of [...(p.links || []), ...(p.pins || [])].slice(0, 60)) { const d = allNodes().find((x) => x.slug === slug); if (d && d.type !== 'clip') titles(d); }
  }
  const rank = { formula: 0, card: 0, concept: 0, convention: 1, project: 1, path: 2, snippet: 3 };
  const rest = allNodes().filter((d) => !d.conflict && d.type !== 'note' && d.type !== 'clip' && d.type !== 'page')
    .sort((a, b) => (rank[a.type] ?? 2) - (rank[b.type] ?? 2));
  for (const d of rest) { titles(d); for (const tg of (d.tags || []).slice(0, 2)) add(tg); if (out.join(', ').length > max) break; }
  let text = '';
  for (const w of out) { if (text.length + w.length + 2 > max) break; text += (text ? ', ' : '') + w; }
  return text;
}

// Whisper, given silence or noise, sometimes "hears" the end of a TV programme; those lines are dropped.
const PHANTOMS = [/untertitel(ung)?( im auftrag)? (des|der) (zdf|ard|wdr|swr|ndr|br|amara\S*)[^.]*\.?/gi, /untertitel von \S+[^.]*\.?/gi,
  /vielen dank f(ü|ue)r'?s? zuschauen[.!]?/gi, /(copyright|©) (wdr|swr|zdf|ard)\s*\d*/gi, /thanks? (you )?for watching[.!]?/gi, /\[musik\]|\(musik\)|\*musik\*/gi];
// fillers go, everything else stays as said ("äh", "ähm"; no lookbehind: Safari 15)
const FILLERS = /(^|[\s,;])(?:äh|ähm|öhm|ehm|hm+)[,.]?(?=\s|$)/gi;
// Whisper sometimes gets stuck and writes the same few words again and again ("the same as the same as …", seen
// 02.12., 0.44.0). A run of 3 or more repeats of 2–12 words, or 5 or more of one word, becomes one copy; a piece of
// the same words right after the run goes too. Like collapse_repeats in mac-helper/helper.py.
export function collapseRepeats(text) {
  const w = tokens(text);
  if (w.length < 6) return String(text || '');
  const key = w.map((x) => bare(x) || x);
  const same = (a, b, n) => { for (let m = 0; m < n; m++) if (key[a + m] !== key[b + m]) return false; return true; };
  const out = [];
  let i = 0;
  while (i < w.length) {
    let best = null;
    for (let n = 1; n <= 12 && i + n * 3 <= w.length; n++) {
      let k = 1;
      while (i + (k + 1) * n <= w.length && same(i, i + k * n, n)) k++;
      if (k >= (n === 1 ? 5 : 3) && (!best || k * n > best.k * best.n)) best = { n, k };
    }
    if (!best) { out.push(w[i]); i++; continue; }
    out.push(...w.slice(i, i + best.n));
    let j = i + best.n * best.k;
    for (let m = 0; m < best.n && j < w.length && key[j] === key[i + m]; m++) j++;
    i = j;
  }
  return out.join(' ');
}

export function clean(text) {
  let s = collapseRepeats(String(text || '').replace(/[\uFFFC\u200B\u2060\uFEFF]/g, ''));
  for (const r of PHANTOMS) s = s.replace(r, ' ');
  s = s.replace(FILLERS, '$1').replace(FILLERS, '$1');
  return applyWords(s.replace(/\s+/g, ' ').replace(/\s+([,.;!?])/g, '$1').trim());
}

// ------------------------------------------------------------------ your dictionary
// What you corrected in a spoken text before sending it (0.33.4): "Normal" → "Anomalie". From then on Loom puts it
// right by itself, and the right word goes to Whisper as a hint. Pref loom.words { wrong (lower case): right }.
const WORDS = 'loom.words';
export const myWords = () => { const v = loadPref(WORDS, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
const tokens = (s) => String(s || '').split(/\s+/).filter(Boolean);
const bare = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
export function applyWords(text) {
  const words = myWords();
  const keys = Object.keys(words).sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  let s = ` ${text} `;
  for (const k of keys) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`(^|[\\s„"(])${esc}(?=[\\s,.;:!?“")]|$)`, 'giu'), (m, pre) => pre + words[k]);
  }
  return s.trim();
}
// spoken → sent: the words you replaced (spans of up to three words on both sides), via the longest common
// subsequence of the two word lists (like difflib.SequenceMatcher)
// 0.59.4: findWords only looks ([[wrong, right], …]), keepWords puts them into the dictionary; learnWords does both
export function findWords(spoken, sent) {
  const a = tokens(spoken); const b = tokens(sent);
  if (!a.length || !b.length || a.join(' ') === b.join(' ')) return [];
  const n = a.length; const m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = bare(a[i]) === bare(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  // a text you rewrote rather than corrected teaches nothing
  if (L[0][0] < Math.max(n, m) * 0.5) return [];
  const found = [];
  let i = 0; let j = 0; let gi = 0; let gj = 0;
  // one word alone keeps a neighbour as context ("chirale normal" → "chirale Anomalie"), so a word that is right
  // elsewhere ("normal") is not changed everywhere
  const flush = () => {
    if (i - gi < 1 || j - gj < 1 || i - gi > 3 || j - gj > 3) return;
    let wa = a.slice(gi, i); let wb = b.slice(gj, j);
    if (wa.length === 1) {
      if (gi > 0) { wa = [a[gi - 1], ...wa]; wb = [b[gj - 1], ...wb]; } else if (i < n) { wa = [...wa, a[i]]; wb = [...wb, b[j]]; } else return;
    }
    const wrong = wa.map(bare).filter(Boolean).join(' ');
    const right = wb.join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (wrong && right && wrong !== right.toLowerCase()) found.push([wrong, right]);
  };
  while (i < n && j < m) {
    if (bare(a[i]) === bare(b[j])) { flush(); i += 1; j += 1; gi = i; gj = j; continue; }
    if (L[i + 1][j] >= L[i][j + 1]) i += 1; else j += 1;
  }
  i = n; j = m; flush();
  return found;
}
export const learnWords = (spoken, sent) => keepWords(findWords(spoken, sent));
export function keepWords(found) {
  if (!found.length) return 0;
  const words = myWords();
  for (const [w, r] of found) { delete words[w]; words[w] = r; }   // the newest last: the oldest go first when it is full
  savePref(WORDS, Object.fromEntries(Object.entries(words).slice(-300)));
  return found.length;
}
export function forgetWord(wrong) { const w = myWords(); delete w[wrong]; savePref(WORDS, w); }

// ------------------------------------------------------------------ the engines
// Tests (and nothing else) may put their own engines in: setEngines({ mac: async (pcm, o) => text, here: … }).
const engines = { mac: null, here: null, hereState: null, loadHere: null };
export function setEngines(e) { Object.assign(engines, e); macCache = null; }

let macCache = null;   // { ok, reason, at }
// Can the Mac write it down right now? { ok, reason: 'no-helper' | 'unreachable' | 'not-installed' }
export async function macState({ fresh = false } = {}) {
  if (engines.mac) return { ok: true };
  const s = researchSettings();
  if (!hasHelper(s)) return { ok: false, reason: 'no-helper' };
  if (!fresh && macCache?.ok && Date.now() - macCache.at < 60000) return macCache;   // a no is asked again: helperReady knows how often
  let r;
  if (!(await helperReady(s, { fresh }))) r = { ok: false, reason: 'unreachable' };
  else {
    try {
      const j = await (await helperFetch('/speech/state', { settings: s })).json();
      r = j.installed ? { ok: true, loaded: !!j.loaded } : { ok: false, reason: 'not-installed' };
    } catch (e) { r = { ok: false, reason: e?.code === 'not-found' ? 'not-installed' : 'unreachable' }; }   // 404: a helper before 0.33.4
  }
  macCache = { ...r, at: Date.now() };
  return r;
}
async function onMac(pcm, { lang, prompt, quick = false }) {
  if (engines.mac) return engines.mac(pcm, { lang, prompt, quick });
  // quick (0.33.7): a preview while you still speak, one try without the slower second and third passes
  const q = `lang=${encodeURIComponent(lang)}&prompt=${encodeURIComponent(String(prompt || '').slice(0, 800))}${quick ? '&quick=1' : ''}`;
  const res = await helperFetch(`/speech/text?${q}`, { method: 'POST', body: wavOf(pcm), type: 'audio/wav', repeat: !quick });
  const j = await res.json();
  return String(j.text || '');
}

// this device: the worker with the small model
let worker = null;
let seq = 0;
const waitingFor = new Map();
let progressFn = null;
function speechWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./speech-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.kind === 'progress') { progressFn?.(m.total ? m.loaded / m.total : 0, m.total); return; }
    const key = m.kind === 'text' || (m.kind === 'error' && m.id) ? m.id : m.kind === 'error' ? 'load' : m.kind === 'ready' ? 'load' : m.kind;
    const w = waitingFor.get(key);
    if (!w) return;
    waitingFor.delete(key);
    if (m.kind === 'error') w.reject(new Error(m.error)); else w.resolve(m);
  };
  worker.onerror = (e) => { for (const w of waitingFor.values()) w.reject(new Error(e.message || 'worker')); waitingFor.clear(); worker = null; };
  return worker;
}
const ask = (key, msg) => new Promise((resolve, reject) => { waitingFor.set(key, { resolve, reject }); speechWorker().postMessage(msg); });

// { cached, ready }: is the small model on this device?
export async function hereState() {
  if (engines.hereState) return engines.hereState();
  try { return await Promise.race([ask('state', { kind: 'state' }), new Promise((r) => setTimeout(() => r({ cached: false, ready: false }), 4000))]); } catch { return { cached: false, ready: false }; }
}
// fetch the small model (about 230 MB, once); onProgress(0…1, bytes)
export async function loadHere(onProgress) {
  if (engines.loadHere) return engines.loadHere(onProgress);
  progressFn = onProgress;
  try { return await ask('load', { kind: 'load' }); } finally { progressFn = null; }
}
// 0.33.7: take the small model off this device again (the browser's cache of it)
export async function forgetHere() {
  try { worker?.terminate(); } catch { /* gone already */ }
  worker = null;
  waitingFor.clear();
  try { await caches.delete('transformers-cache'); } catch (e) { console.warn('speech: forget', e); }
}
// 0.33.7: the model wakes while you start speaking, so the first words do not wait for it to load (Mac: a few
// seconds the first time after a pause of five minutes; device: into memory from its cache)
export async function warmUp(engine) {
  try {
    if (engine === 'mac' && !engines.mac) await helperFetch('/speech/warm', { method: 'POST' });
    else if (engine === 'here' && !engines.here) { const hs = await hereState(); if (hs.cached && !hs.ready) await ask('load', { kind: 'load' }); }
  } catch { /* an older Mac helper has no /speech/warm: then it loads with the first piece */ }
}
// which one writes down right now: 'mac', 'here' or '' (nobody: it waits for the Mac or is not set up)
export async function activeEngine() {
  const want = speechEngine();
  if (want !== 'here' && (await macState()).ok) return 'mac';
  if (want === 'mac') return '';
  const hs = await hereState();
  if (hs.cached || hs.ready) return 'here';
  return '';
}
async function onHere(pcm, { lang }) {
  if (engines.here) return engines.here(pcm, { lang });
  const id = `t${++seq}`;
  const m = await ask(id, { kind: 'text', id, pcm, lang });
  return m.text || '';
}

// ------------------------------------------------------------------ writing it down
// → { text, precise, later }: precise = from the Mac; later = the Mac should write it down again (or at all).
// mayLoad() is asked before the small model is fetched the first time (it costs about 230 MB).
export async function writeDown(pcm, { lang = speechLang().slice(0, 2), prompt = '', mayLoad = null } = {}) {
  const want = speechEngine();
  const mac = want === 'here' ? { ok: false } : await macState();
  if (mac.ok) {
    try { return { text: clean(await onMac(pcm, { lang, prompt })), precise: true, later: false }; } catch (e) { console.warn('speech: Mac', e); macCache = null; }
  }
  const canLater = engines.mac ? true : hasHelper();
  if (want === 'mac') return { text: '', precise: false, later: canLater };
  const here = await hereState();
  if (here.cached || here.ready || (mayLoad && (await mayLoad()))) {
    try { return { text: clean(await onHere(pcm, { lang })), precise: false, later: canLater }; } catch (e) { console.warn('speech: here', e); }
  }
  return { text: '', precise: false, later: canLater };
}

// ------------------------------------------------------------------ writing along while you speak (0.33.5)
// ENTE: "Text in Echtzeit, dann sieht man, wo man ist". The recording is cut where you pause (0.7 s); each piece is
// written down once you paused (final) and, while you still speak, again and again as it stands. Each piece gets your
// words and the end of what you said before as a hint, so the pieces join up.
// 0.37.0 (Abschreiben im Strom, ENTE 19.11.: "Text erst nach erneutem Tippen statt als Vorschau"): the open piece is
// written down about every half second while you speak; a word stands (stable) as soon as two passes in a row agree
// on it from the start (LocalAgreement-2, like whisper-streaming); the rest is shown as still moving (tentative).
// At a pause the piece is written down once more, whole, and that text counts.
// "warte" at the end of a piece holds: the text keeps it out, and nothing is sent until you speak again.
// For Python readers: a small loop (every 0.15 s) over a growing buffer, one request at a time.
export const AUTO_SECONDS = 10;
export const STREAM_MS = 500;
const WAIT_WORD = { de: /(^|[\s,.;:!?…–-])warte(\s+mal)?[\s.,!?…]*$/i, en: /(^|[\s,.;:!?…–-])(wait|hold on)[\s.,!?…]*$/i };
export function waitWord(text, lang = 'de') {
  const m = String(text || '').match(WAIT_WORD[lang] || WAIT_WORD.de);
  if (!m) return { text: String(text || ''), hold: false };
  return { text: text.slice(0, m.index + m[1].length).replace(/[\s,;:–-]+$/, '').trim(), hold: true };
}
// The words two passes agree on from the start (compared without case and punctuation; the newer pass's spelling).
export function agreed(prev, next) {
  const a = String(prev || '').split(/\s+/).filter(Boolean);
  const b = String(next || '').split(/\s+/).filter(Boolean);
  const key = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  let i = 0;
  while (i < a.length && i < b.length && key(a[i]) === key(b[i]) && key(b[i])) i += 1;
  return b.slice(0, i).join(' ');
}
// which engine writes along: 'mac', 'here' or '' (none: the recording is written down when it ends)
export async function liveEngine() { return activeEngine(); }
// holdWord: false for dictation (0.37.0), where "warte" is just a word you say
export function liveWriter(rec, { engine, lang = speechLang().slice(0, 2), prompt = '', onText = () => {}, every = STREAM_MS, holdWord = true }) {
  const R = rec.rate;
  const run = engine === 'mac' ? onMac : onHere;
  const finals = [];
  let seg = 0;
  let interim = '';
  let stable = '';   // the words of the open piece two passes agreed on
  let lastPass = '';
  let busy = false;
  let broken = false;
  let hold = false;
  let held = false;   // a "warte" was taken out of the text
  let lastInterim = 0;
  let pace = 0;        // how long the last pass took (ms)
  let voicedAt = 0;    // when you began to speak, as long as no word is there (0.59.5)
  // the device's small model is slower: it writes along about once a second
  const gap = engine === 'mac' ? every : Math.max(every, 900);
  // the hint: what you said before this piece (not the piece itself, that would be its own answer)
  const hint = () => { const tail = finals.join(' ').slice(-240); return (tail ? `${prompt}${prompt ? '. ' : ''}${tail}` : prompt).slice(-800); };
  const show = () => {
    const done = finals.join(' ');
    // the words of the newest pass beyond those that stand
    const tentative = (interim ? interim.split(' ') : []).slice(stable ? stable.split(' ').length : 0).join(' ');
    onText({ text: [done, stable, tentative].filter(Boolean).join(' '), stable: [done, stable].filter(Boolean).join(' '), tentative, hold });
  };
  const write = async (from, to, quick = false) => {
    const t0 = Date.now();
    try { return clean(await run(await rec.slice(from, to), { lang, prompt: hint(), quick })); } finally { pace = Date.now() - t0; }
  };
  async function finalize(cut) {
    const from = seg;
    seg = cut;
    stable = ''; lastPass = '';
    if (!rec.voiced(from, cut) || cut - from < R * 0.3) { interim = ''; show(); return; }
    const said = await write(from, cut);
    const w = holdWord ? waitWord(said, lang) : { text: said.trim(), hold: false };
    if (w.hold) { hold = true; held = true; } else if (w.text) hold = false;
    if (w.text) finals.push(w.text);
    interim = '';
    show();
  }
  async function step() {
    if (busy || broken) return;
    busy = true;
    try {
      const now = rec.samples();
      const quiet = rec.silence();
      const open = (now - seg) / R;
      const voiced = rec.voiced(seg, now);
      if (voiced && (quiet >= 0.7 || open >= 25)) await finalize(quiet >= 0.7 ? Math.max(seg, now - Math.floor((quiet - 0.25) * R)) : now);
      else if (voiced && open >= 0.6 && Date.now() - lastInterim > Math.max(gap, pace > 4000 ? pace * 2 : 0)) {   // a slow Mac gets fewer previews, so the pieces that count come sooner
        lastInterim = Date.now();
        const raw = await write(seg, now, true);
        const pass = (holdWord ? raw.replace(WAIT_WORD[lang] || WAIT_WORD.de, '$1') : raw).trim();
        // what this pass and the one before agree on stands; it never shrinks within a piece
        const ok = agreed(lastPass, pass);
        const words = (x) => x.split(' ').filter(Boolean).length;
        if (words(ok) >= words(stable)) stable = ok;
        lastPass = pass;
        interim = pass.replace(/\s+/g, ' ');
        show();
      } else if (!voiced && open > 2) seg = now - Math.floor(0.3 * R);
    } catch (e) { console.warn('speech: live', e); broken = true; } finally { busy = false; }
  }
  const timer = setInterval(() => {
    if (finals.length || interim) voicedAt = 0;
    else if (!voicedAt && rec.voiced(0, rec.samples())) voicedAt = Date.now();
    step();
  }, 150);
  return {
    engine,
    get hold() { return hold; },
    get said() { return finals.length > 0 || !!stable; },
    // you speak and no word is there yet, for this long (s)
    get late() { return voicedAt ? (Date.now() - voicedAt) / 1000 : 0; },
    get busy() { return busy; },
    get broken() { return broken; },
    async finish() {
      clearInterval(timer);
      while (busy) await new Promise((r) => setTimeout(r, 40));
      if (!broken) { try { await finalize(rec.samples()); } catch (e) { console.warn('speech: live end', e); broken = true; } }
      return { text: finals.join(' '), broken, pieces: finals.length, held };
    },
    cancel() { clearInterval(timer); broken = true; },
  };
}

// ------------------------------------------------------------------ at once: the device's own recognition (0.37.1)
// ENTE (30.11.): "Es soll so funktionieren wie in Claude. Ich spreche und sofort wird transkribiert, egal ob ich auf dem
// Mac oder am Handy bin." The recognition built into Safari and Chrome (SpeechRecognition) writes while you speak,
// word by word, on the Mac and the iPhone, also without the Mac helper. Your dictionary (loom.words) and the clean-up
// apply to it as to Whisper; where the Mac is in reach, Whisper may still write the recording down precisely at the
// end (loom-talk.js, dictate.js). Off in Settings › Loom (loom.instant): then the recording as before.
// It must be started inside the tap (Safari's rule), so instantWriter() is called before anything is awaited.
// Same face as liveWriter: { engine, hold, said, busy, broken, reason, seconds(), silence(), finish(), cancel() }.
const Recognition = () => (typeof window === 'undefined' ? null : window.SpeechRecognition || window.webkitSpeechRecognition || null);
export const instantAvailable = () => !!Recognition();
// a browser that has the recognition but where it does not work (Vivaldi, Brave: no service behind it) is remembered
// for two weeks, so the next tap records at once (pref loom.instant.broken { at, reason, n, ok }).
// 0.59.5: one stumble (no network for a moment) must not switch it off: only three failures in a row do, and never
// where it has worked before (ok). A mark from before 0.59.5 has no n and no longer counts.
const FAILS = 3;
export function instantFailed(reason) {
  const b = loadPref('loom.instant.broken', null) || {};
  savePref('loom.instant.broken', { at: Date.now(), reason: String(reason || '').slice(0, 40), n: (Number(b.n) || 0) + 1, ok: !!b.ok });
}
export function instantWorked() {
  const b = loadPref('loom.instant.broken', null);
  if (!b || b.n || !b.ok) savePref('loom.instant.broken', { at: Date.now(), reason: '', n: 0, ok: true });
}
// 31.12. (ENTE, Safari on the Mac: the first dictation works, after it Loom hears nothing until it is loaded again): Safari
// can start its recognition a second time and give it no sound, without an error (bugs.webkit.org 321436). Told by the
// recording beside it: your voice for two seconds, and not a sign from the recognition. Then the take goes on with the
// recording and Whisper, and so do the next ones, until Loom is loaded again or you tap "try again".
let deafHere = false;
export const recognitionDeaf = () => { deafHere = true; };
export const goneDeaf = (lw, rec) => !!(lw?.engine === 'browser' && lw.deaf && rec?.voicedSeconds() >= 2);
export const instantAgain = () => { deafHere = false; const b = loadPref('loom.instant.broken', null); savePref('loom.instant.broken', b?.ok ? { at: Date.now(), reason: '', n: 0, ok: true } : null); };
// it has worked here before: then silence is silence, not a fault
export const instantProven = () => !!loadPref('loom.instant.broken', null)?.ok;
export const instantOff = () => { const b = loadPref('loom.instant.broken', null); return !!(b && !b.ok && Number(b.n) >= FAILS && Date.now() - Number(b.at) < 14 * 24 * 3600 * 1000 && b.reason !== 'not-allowed'); };
export const instantOn = () => loadPref('loom.instant', true) !== false && instantAvailable() && !instantOff() && !deafHere;
export function instantWriter({ lang = speechLang(), onText = () => {}, holdWord = true, onSound = () => {} } = {}) {
  const R = Recognition();
  const release = keepAwake();
  let started = Date.now();
  let heard = Date.now();
  let done = [];        // what earlier rounds made final (Safari ends a round after a pause; it starts again)
  let firm = '';        // final in this round
  let moving = '';      // still moving in this round
  let active = true;
  let broken = false;
  let reason = '';
  let hold = false;
  let rec = null;
  let worked = false;
  let opened = 0;       // when the recognition began to listen (the question for permission is over)
  let sign = false;     // it heard anything of you
  let ended = null;     // resolves when the last round ended
  let restarts = 0;
  let stumbles = 0;     // failures in a row without a word (0.59.5: tried again within the take)
  const short = String(lang).slice(0, 2);
  const low = (x) => String(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // 0.59.4: Safari gives bare words; where you paused and how the sentence is built sets the marks (punctuate.js).
  // A pause: no new word for PAUSE_MS, or a round that ended. pauses = [how many words of this round came before it]
  const PAUSE_MS = 1100;
  const marks = loadPref('loom.punct', true) !== false;
  const count = (x) => String(x || '').split(/\s+/).filter((w) => w && w !== PAUSE).length;
  let pauses = [];
  let words = 0;
  let grown = Date.now();
  const paused = () => {
    const n = count(firm) + count(moving);
    if (n > words) { if (words && Date.now() - grown >= PAUSE_MS) pauses.push(words); grown = Date.now(); }
    words = n;
    pauses = pauses.filter((p) => p < n);   // the recognition took words back
  };
  // the round's words with the pauses between them; skip = the words that stand before these
  const spaced = (text, skip = 0) => (marks ? String(text).split(/\s+/).filter(Boolean).map((w, i) => (pauses.includes(skip + i) && skip + i ? `${PAUSE} ${w}` : w)).join(' ') : text);
  const joined = (list) => list.filter(Boolean).join(marks ? ` ${PAUSE} ` : ' ');
  // all: the moving words count as said
  const show = (all = false) => {
    if (all) {
      let text = clean(joined([...done, spaced([firm, moving].filter(Boolean).join(' '))]));
      if (holdWord) { const w = waitWord(text, short); if (w.hold) text = w.text; }
      if (marks) text = punctuate(text, { lang: short, open: true });
      onText({ text, stable: text, tentative: '', hold });
      return;
    }
    let stable = clean(joined([...done, spaced(firm)]));
    if (holdWord) { const w = waitWord(stable, short); hold = w.hold && !moving; if (w.hold) stable = w.text; }
    let tentative = moving ? clean(firm ? spaced(moving, count(firm)) : joined([done.length ? ' ' : '', spaced(moving)])) : '';
    if (marks) {
      // set over the whole text, then parted again where the moving words begin (word n stays word n)
      const n = count(stable);
      const all = punctuate(`${stable} ${tentative}`, { lang: short, open: true }).split(' ').filter(Boolean);
      stable = all.slice(0, n).join(' ');
      tentative = all.slice(n).join(' ');
    }
    onText({ text: [stable, tentative].filter(Boolean).join(' '), stable, tentative, hold });
  };
  // 30.12.: the iPhone ends the recognition when the screen goes off or another app comes up. What was said stands at
  // once (the moving words count as said, so the text is safe should Loom be closed there), and it goes on as soon as
  // Loom is in sight again. Chrome on a Mac listens on in the background; nothing changes there.
  let sleeps = 0;
  let asleep = false;     // ended out of sight: the next round begins when Loom is back
  let backAt = 0;
  let heardWord = 0;
  let hiddenAt = 0;
  let asked = Date.now();
  const away = () => document.visibilityState !== 'visible' || Date.now() - backAt < 3000;
  const again = (ms) => setTimeout(() => {
    if (!active) return;
    if (asleep && document.visibilityState !== 'visible') return;
    asleep = false;
    try { round(); } catch (err) { console.warn('speech: instant again', err); broken = true; reason = err?.name || 'start'; }
  }, ms);
  const settleRound = () => {
    const last = spaced([firm, moving].filter(Boolean).join(' ').trim());
    if (last) done.push(last);
    firm = ''; moving = ''; pauses = []; words = 0;
  };
  const onSight = () => {
    if (!active) return;
    if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); show(true); return; }
    if (!hiddenAt) return;
    backAt = Date.now();
    heard = Date.now();
    if (asleep) { started += Date.now() - hiddenAt; again(300); return; }
    // the round may have died in the background without a word about it: a new one, unless it ended or spoke meanwhile
    const was = rec; const since = hiddenAt;
    setTimeout(() => {
      if (!active || rec !== was || asleep || heardWord > since) return;
      settleRound();
      show();
      rec = null;
      try { was.abort(); } catch { /* over */ }
      again(200);
    }, 900);
  };
  document.addEventListener('visibilitychange', onSight);
  const over = () => { active = false; document.removeEventListener('visibilitychange', onSight); release(); };
  function round() {
    const mine = new R();
    rec = mine;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    ended = new Promise((resolve) => {
      rec.onstart = () => { opened ||= Date.now(); };
      rec.onresult = (e) => {
        if (rec !== mine) return;
        sign = true;
        const finals = []; let m = '';
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          const text = String(r[0]?.transcript || '').trim();
          if (!text) continue;
          if (!r.isFinal) { m = m ? `${m} ${text}` : text; continue; }
          // Safari on the iPhone repeats what came before at the start of a new final result: keep the longer one
          const prev = finals[finals.length - 1];
          if (prev && low(text).startsWith(low(prev))) finals[finals.length - 1] = text;
          else if (!prev || !low(prev).endsWith(low(text))) finals.push(text);
        }
        firm = finals.join(' ');
        // … and an unfinished result may repeat the final ones as well
        moving = firm && low(m).startsWith(low(firm)) ? m.slice(firm.length).trim() : m;
        paused();
        if (firm || moving) { stumbles = 0; restarts = 0; sleeps = 0; heardWord = Date.now(); if (!worked) { worked = true; instantWorked(); } }
        heard = Date.now();
        onSound();
        show();
      };
      rec.onsoundstart = () => { sign = true; heard = Date.now(); onSound(); };
      rec.onspeechstart = () => { sign = true; heard = Date.now(); };
      rec.onerror = (e) => {
        if (rec !== mine) return;
        if (e.error === 'aborted' && active && document.visibilityState !== 'visible') asleep = true;
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        // refused because Loom is out of sight, or was a moment ago: tried again, not given up
        if (worked && away() && sleeps < 5) { sleeps += 1; asleep = document.visibilityState !== 'visible'; return; }
        reason = e.error || 'error';
        // a moment without network or microphone in the middle of a take: the next round tries again, twice
        if (worked && ['network', 'audio-capture'].includes(reason) && stumbles < 2) { stumbles += 1; return; }
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'].includes(reason)) { broken = true; active = false; }
      };
      rec.onend = () => {
        if (rec !== mine) { resolve(); return; }
        // the round is over: what was still moving counts as said
        settleRound();
        show();
        resolve();
        if (active && !broken && !asleep) {
          // 400 rounds without a single word: something is wrong, and it is said instead of listening on for nothing
          if (restarts >= 400) { broken = true; reason = 'silent'; return; }
          restarts += 1;
          again(stumbles || away() ? 400 : 60);
        }
      };
    });
    rec.start();
  }
  try { round(); } catch (e) { over(); throw e; }   // throws when the browser refuses at once (the caller falls back to recording)
  return {
    engine: 'browser',
    get hold() { return hold; },
    get said() { return done.length > 0 || !!firm || !!moving; },
    get busy() { return false; },
    get broken() { return broken; },
    get reason() { return reason; },
    // it listens and has heard nothing at all, for this long (s)
    get deaf() { return sign || !opened ? 0 : (Date.now() - opened) / 1000; },
    seconds: () => (Date.now() - started) / 1000,
    // the phone stood still meanwhile (screen off, another app): that was no silence
    silence: () => { const now = Date.now(); if (now - asked > 3000 && asked > heard) heard = now; asked = now; return (now - heard) / 1000; },
    async finish() {
      over();
      try { rec?.stop(); } catch { /* already over */ }
      await Promise.race([asleep || !rec ? null : ended, new Promise((r) => setTimeout(r, 1500))]);
      try { rec?.abort(); } catch { /* over */ }   // 31.12.: one that never ended would keep the microphone
      if (firm || moving) { done.push(spaced([firm, moving].filter(Boolean).join(' '))); firm = ''; moving = ''; }
      let text = clean(joined(done));
      if (holdWord) text = waitWord(text, short).text;
      if (marks) text = punctuate(text, { lang: short });
      return { text, broken: broken && !text, reason };
    },
    cancel() { over(); try { rec?.abort(); } catch { /* over */ } },
  };
}
// 0.59.5: the text is there already; it waits for the Mac's better one only this long
export const LATE_SECONDS = 5;
export const soon = (promise, ms = 3000) => Promise.race([promise, new Promise((r) => setTimeout(() => r(''), ms))]);
// The precise text of a recording from the Mac, or '' (not in reach, nothing said). For the end of an instant take.
export async function preciseOnMac(pcm, { lang = speechLang().slice(0, 2), prompt = '' } = {}) {
  if (!pcm || isSilent(pcm)) return '';
  if (speechEngine() === 'here' || !(await macState()).ok) return '';
  try { return clean(await onMac(pcm, { lang, prompt })); } catch (e) { console.warn('speech: precise', e); return ''; }
}

// Reading the whole take again. Writing along, the Mac hears each piece between two pauses alone, with the
// language fixed: a piece all in English inside a German take came out translated ("why this is not working" → "Warum
// das nicht …"), while the whole recording is right. So after a take of two or more pieces the Mac reads it once more,
// in the background: the text that stands is usable at once. A short take is one piece, heard whole already.
// At most two minutes: the helper writes down one thing at a time, and the next take must not wait long.
export const AGAIN_SECONDS = 120;
export const worthAgain = (engine, out, pcm) => engine === 'mac' && !!out && !out.broken && !out.held && out.pieces > 1 && !!out.text && !!pcm && pcm.length <= AGAIN_SECONDS * RATE;
// → the better text, or '' (the Mac is gone, nothing new, or so much shorter or longer that a part got lost or invented)
export async function readAgain(pcm, said, { lang, prompt } = {}) {
  const text = await preciseOnMac(pcm, { lang, prompt });
  const n = tokens(text).length;
  const was = tokens(said).length;
  return n && text !== said && n >= was * 0.7 && n <= was * 1.5 + 2 ? text : '';
}

// ------------------------------------------------------------------ recordings that wait for the Mac
// { id, at, wav, lang, prompt, rough, msg, note, project, seconds } in IndexedDB.
const DB = 'toollib-speech';
const KEEP_MS = 14 * 24 * 3600 * 1000;
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('waiting', { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('waiting', mode);
    const out = fn(t.objectStore('waiting'));
    t.oncomplete = () => { d.close(); resolve(out?.result ?? out); };
    t.onerror = () => { d.close(); reject(t.error); };
  });
}
export async function keepForMac(item) {
  const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await tx('readwrite', (s) => s.put({ id, at: Date.now(), ...item }));
  notify();
  return id;
}
export async function waiting() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => a.at - b.at);
  } catch { return []; }
}
const forget = (id) => tx('readwrite', (s) => s.delete(id)).catch(() => {});
const listeners = new Set();
export function onWaitingChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { for (const f of listeners) { try { f(); } catch { /* one listener does not stop the others */ } } }

// Works off the recordings that wait, oldest first, while the Mac answers. apply(item, text) puts the precise text in
// place (Loom's conversation does that, loom-talk.js). → how many were written down.
let draining = null;
export function drain(apply) {
  if (draining) return draining;
  draining = (async () => {
    let done = 0;
    try {
      const list = await waiting();
      if (!list.length) return 0;
      for (const item of list) {
        if (Date.now() - item.at > KEEP_MS) { await forget(item.id); continue; }
        const mac = await macState({ fresh: done === 0 });
        if (!mac.ok) break;
        let text;
        try { text = clean(await onMac(pcmOf(item.wav), { lang: item.lang, prompt: item.prompt })); } catch (e) { console.warn('speech: drain', e); macCache = null; break; }
        try { await apply(item, text); } catch (e) { console.warn('speech: apply', e); }
        await forget(item.id);
        done += 1;
      }
    } finally { draining = null; notify(); }
    return done;
  })();
  return draining;
}
