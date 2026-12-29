// Sync by itself (0.14.1.1): a few seconds after you changed something, right after opening and when you come back to
// the app, when the network returns, and as soon as GitHub has news (looked at every minute, 0.44.0). It only starts after a first sync you did yourself, never while you
// are typing, and after an error it waits five minutes (the status bar shows the error; the Sync button still works).
// The setting "sync.auto" (default on) is in Settings › Sync.
import { loadPref } from './prefs.js';
import { isConfigured, onNoteChange, onSyncChange, remoteHasNews, syncKnowledge, syncState } from './sync.js';

const AFTER_CHANGE = 12000;    // so long nothing may have changed here before a sync starts (0.56.5: also for the look every minute)
const AT_MOST = 120000;        // but while changes keep coming (a timer, a run) it waits no longer than this
const EVERY = 600000;          // a whole sync at least this often while the app is open
const LOOK = 60000;            // 0.44.0: this often a cheap look whether GitHub has news (remoteHasNews)
const MIN_GAP = 45000;
const BACKOFF = 300000;
const TYPING = 6000;

export const autoOn = () => loadPref('sync.auto', true) !== false;

// While something writes many files (a run through a website, 0.14.3), Sync by itself waits: at most one sync in
// HELD_EVERY, and one right after it ends.
let HELD_EVERY = 300000;
const holds = new Set();
// The Toollib in the Mac helper (0.14.4) syncs more often during a run, so other devices see its progress sooner.
export function setHeldEvery(ms) { HELD_EVERY = Math.max(60000, Number(ms) || 300000); }
let kick = null;
export function holdAutoSync(reason, on) {
  if (on) holds.add(reason); else if (holds.delete(reason)) kick?.(AFTER_CHANGE);
}

export function startAutoSync({ onDone } = {}) {
  let timer = 0;
  let lastTry = 0;
  let failedAt = 0;
  let lastInput = 0;
  let changedAt = 0;             // the last change on this device
  let waitingSince = 0;          // the first one no sync has taken up yet
  let lastPending = syncState().pending;
  document.addEventListener('input', () => { lastInput = Date.now(); }, true);

  const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(attempt, ms); };
  kick = schedule;

  async function attempt() {
    if (!autoOn() || !isConfigured() || !navigator.onLine || document.hidden) return;
    const s = syncState();
    if (s.busy || !s.last) return;                                       // not while one runs; the first sync is yours
    if (failedAt && Date.now() - failedAt < BACKOFF) return;
    if (Date.now() - lastInput < TYPING) { schedule(TYPING); return; }   // do not move files under your hands
    // ticking off a list is one go: it is uploaded once, after the last tap, and nothing is fetched in between (0.56.5)
    const quiet = Date.now() - changedAt;
    if (waitingSince && quiet < AFTER_CHANGE && Date.now() - waitingSince < AT_MOST) { schedule(AFTER_CHANGE - quiet); return; }
    if (holds.size && Date.now() - lastTry < HELD_EVERY) { schedule(HELD_EVERY - (Date.now() - lastTry)); return; }
    lastTry = Date.now();
    waitingSince = 0;
    try {
      const r = await syncKnowledge({ auto: true });
      failedAt = 0;
      if (r && !r.skipped) onDone?.(r);
    } catch {
      failedAt = Date.now();
    }
  }

  onNoteChange(() => {
    changedAt = Date.now();
    if (!waitingSince) waitingSince = changedAt;
    if (!holds.size) schedule(AFTER_CHANGE);
  });
  onSyncChange((s) => {
    if (!s.busy && s.pending > lastPending) schedule(AFTER_CHANGE);
    lastPending = s.pending;
  });
  // Coming back to the app (0.44.0: also when Safari brings the page back from its cache or the window gets the focus)
  const back = () => { if (!document.hidden && Date.now() - lastTry > MIN_GAP) schedule(1500); };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', back);
  window.addEventListener('focus', back);
  window.addEventListener('online', () => { failedAt = 0; schedule(2000); });
  // Every minute while the app is open: a whole sync when something here waits for GitHub or GitHub has news
  // (one small request decides), otherwise one every ten minutes. So notes from the phone arrive within about a
  // minute without the cost of a whole sync each time.
  let looking = false;
  setInterval(async () => {
    if (document.hidden || looking || !autoOn() || !isConfigured() || !navigator.onLine) return;
    const s = syncState();
    if (s.busy || !s.last) return;
    if (failedAt && Date.now() - failedAt < BACKOFF) return;
    if (s.pending > 0 || Date.now() - lastTry > EVERY) { attempt(); return; }
    looking = true;
    try { if (await remoteHasNews()) attempt(); } catch { /* no network or GitHub busy: the next minute tries again */ }
    looking = false;
  }, LOOK);
  schedule(2500);   // right after opening the app (the index is built first)
}
