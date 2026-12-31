// Sync by itself (0.14.1.1): right after you changed something, right after opening and when you come back to
// the app, when the network returns, and as soon as GitHub has news (looked at every minute, 0.44.0). It only starts after a first sync you did yourself, never while you
// are typing, and after an error it waits five minutes (the status bar shows the error; the Sync button still works).
// The setting "sync.auto" (default on) is in Settings › Sync.
import { loadPref } from './prefs.js';
import { changesWait, isConfigured, onNoteChange, onSyncChange, refreshPending, remoteHasNews, syncFree, syncKnowledge, syncState } from './sync.js';

// The line: while a sync runs, no other one starts. What changes meanwhile waits, and as soon as that sync has ended all
// of it goes up together. The two times below only keep the number of commits small; nothing is safe because of them.
const AFTER_CHANGE = 2000;     // taps in quick succession become one commit
const AT_MOST = 10000;         // but while changes keep coming (a timer, a run) it waits no longer than this
const GAP = 15000;             // from one upload to the next: GitHub recommends at most 6 a minute for a repository, from all devices together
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
  let uploadAt = 0;              // when the last sync that uploaded something began
  let leftAt = 0;                // when the app last went to the background
  let wasBusy = false;
  let lastPending = syncState().pending;
  // writing, that is; a tick in a checkbox is done at once
  document.addEventListener('input', (e) => { if (!/^(checkbox|radio)$/.test(e.target?.type)) lastInput = Date.now(); }, true);

  const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(() => attempt(), ms); };
  kick = schedule;

  // leaving: the app goes to the background just now, so nothing is put off
  async function attempt(leaving = false) {
    if (!autoOn() || !isConfigured() || !navigator.onLine || (document.hidden && !waitingSince)) return;
    const s = syncState();
    if (s.busy || !s.last) return;                                       // one runs: its end looks at what waits (below); the first sync is yours
    if (failedAt && Date.now() - failedAt < BACKOFF) return;
    if (!leaving) {
      if (Date.now() - lastInput < TYPING) { schedule(TYPING); return; }   // do not move files under your hands
      const quiet = Date.now() - changedAt;
      if (waitingSince && quiet < AFTER_CHANGE && Date.now() - waitingSince < AT_MOST) { schedule(AFTER_CHANGE - quiet); return; }
      if (waitingSince && Date.now() - uploadAt < GAP) { schedule(GAP - (Date.now() - uploadAt)); return; }
    }
    if (holds.size && Date.now() - lastTry < HELD_EVERY) { schedule(HELD_EVERY - (Date.now() - lastTry)); return; }
    const began = Date.now();
    const before = { lastTry, waitingSince };
    lastTry = began;
    waitingSince = 0;
    try {
      const r = await syncKnowledge({ auto: true });
      if (r?.skipped) {                                                  // another window syncs: this one's turn comes when that is done
        lastTry = before.lastTry;
        waitingSince ||= before.waitingSince;
        await syncFree();
        await refreshPending();
        if (changesWait()) schedule(AFTER_CHANGE); else waitingSince = 0;
        return;
      }
      failedAt = 0;
      if (r?.uploaded) uploadAt = began;
      if (r) onDone?.(r);
    } catch {
      waitingSince ||= before.waitingSince;
      // cut off because the app went to the background: that is no error to wait five minutes for
      if (leftAt >= began) { if (!document.hidden) schedule(AFTER_CHANGE); } else failedAt = Date.now();
    }
  }

  onNoteChange(() => {
    changedAt = Date.now();
    if (!waitingSince) waitingSince = changedAt;
    if (!holds.size) schedule(Math.max(0, Math.min(AFTER_CHANGE, waitingSince + AT_MOST - changedAt)));
  });
  onSyncChange((s) => {
    // a sync has just ended, and something changed while it ran: that is next
    const ended = wasBusy && !s.busy;
    wasBusy = s.busy;
    if (ended && !s.error && !holds.size && changesWait()) { waitingSince ||= Date.now(); schedule(AFTER_CHANGE); }
    else if (!s.busy && s.pending > lastPending) schedule(AFTER_CHANGE);
    lastPending = s.pending;
  });
  // Coming back to the app (0.44.0: also when Safari brings the page back from its cache or the window gets the focus)
  const back = () => { if (!document.hidden && (waitingSince || Date.now() - lastTry > MIN_GAP)) schedule(1500); };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { back(); return; }
    leftAt = Date.now();
    if (waitingSince) attempt(true);                                     // you put the phone away: what waits goes up now, not when you return
  });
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
    if (s.pending > 0 || changesWait() || Date.now() - lastTry > EVERY) { attempt(); return; }
    looking = true;
    try { if (await remoteHasNews()) attempt(); } catch { /* no network or GitHub busy: the next minute tries again */ }
    looking = false;
  }, LOOK);
  schedule(2500);   // right after opening the app (the index is built first)
}
