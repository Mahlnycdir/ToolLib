// Focus with a garden (0.40.5) — "grow", not to be mixed up with the project in focus (projects.js focus). ENTE (02.12.): "Bei Projekten der Timer mit Go On werden nirgendwo angezeigt.
// Manchmal hätte ich gerne sowas wie Forest, wo man eine Zeit einstellt und dafür Belohnungen erhält." Forest has no
// public API, so Loom grows its own garden. Chosen: strict like Forest — leaving Loom for more than 10 seconds while a
// session runs makes the plant wither; the minutes still count for the project.
//
//   focusNow()                    the running session or null: { id, path, step, minutes, start, species, strict,
//                                 awayAt, withered, lost }  (this device only, survives a reload)
//   startFocus({ path, step, minutes, species, strict })
//   giveUp()                      ends early: the plant withers, the minutes so far count (from 1 minute on)
//   tickFocus()                   called every second by the shell: ends a session whose time is up, wherever you are
//   onFocus(fn)                   listeners (start, tick, away, end, break)
//   takeBreak() / endBreak()      0.40.6 "Kurz raus": in a strict session, up to BREAK_MS away without withering,
//                                 BREAKS times a session (for emergencies: a call, a door, a lookup elsewhere)
//   loadGarden() → [{ day, at, minutes, species, path, step, ok }]   from focus/garden.md (synced, one line a session)
//   rewards(garden) → { seeds, unlocked: [species], next: { species, need }, streak, today, week }
//
// The garden file: "- 2026-12-02 10:40 · 25 min · oak · ok · projects/master.md · Write chapter 2" (the step last).
// For Python readers: a tiny state machine (idle → running → done/withered) kept in localStorage, plus an append-only
// log file in the knowledge; rewards are a fold over the log.
import { loadPref, savePref } from './prefs.js';
import { KNOWLEDGE, exists, readText, writeFile, mkdirp } from './storage.js';
import { noteChange } from './sync.js';
import { addTime } from './projects.js';

export const GARDEN = 'focus/garden.md';
const NOW = 'grow.now';
export const GRACE_MS = 10_000;
// 0.40.6 ENTE: "Ich muss ja Loom verlassen, wenn ich Programme oder andere Websiten benutze." Loom cannot see which app
// or site you use, so the kind of session is chosen at the start: "phone away" (strict, as before) or "at the computer"
// (strict false: leaving is allowed, the plant grows on). In a strict session "Kurz raus" gives a short break.
export const BREAK_MS = 120_000;
export const BREAKS = 3;
export const LENGTHS = [10, 15, 25, 45, 60, 90];
// plants and the healthy focus minutes that unlock them (seeds = minutes of plants that grew)
export const SPECIES = [
  { id: 'sprout', need: 0 }, { id: 'fern', need: 60 }, { id: 'oak', need: 240 }, { id: 'cherry', need: 600 },
  { id: 'pine', need: 1200 }, { id: 'cactus', need: 2000 }, { id: 'birch', need: 3000 }, { id: 'baobab', need: 5000 },
];
const listeners = new Set();
export const onFocus = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = (what, s) => { for (const fn of listeners) { try { fn(what, s); } catch (e) { console.warn(e); } } };
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ------------------------------------------------------------------ the running session
export function focusNow() {
  const s = loadPref(NOW, null);
  if (s && typeof s === 'object' && Number.isFinite(s.start) && Number.isFinite(s.minutes)) return s;
  // the timer before 0.40.5 ({ path, start, minutes }) goes on as a session
  const old = loadPref('timer', null);
  if (old && Number.isFinite(old.start) && Number.isFinite(old.minutes)) {
    const s2 = { id: `f${old.start}`, path: old.path || '', step: '', minutes: old.minutes, start: old.start, species: 'sprout', strict: true, awayAt: 0, withered: false };
    savePref(NOW, s2); savePref('timer', null);
    return s2;
  }
  return null;
}
export const leftMs = (s, now = Date.now()) => s.start + s.minutes * 60000 - now;
export const progressOf = (s, now = Date.now()) => Math.max(0, Math.min(1, (now - s.start) / (s.minutes * 60000)));

export function startFocus({ path = '', step = '', minutes = 25, species = 'sprout', strict = true } = {}) {
  const m = Math.max(1, Math.min(240, Math.round(Number(minutes) || 25)));
  const s = { id: `f${Date.now()}`, path, step: String(step || '').slice(0, 200), minutes: m, start: Date.now(), species, strict: strict !== false, awayAt: 0, withered: false, breaks: 0, breakUntil: 0 };
  savePref(NOW, s);
  tell('start', s);
  return s;
}

// done (time up) or given up: the garden gets the plant, the project its minutes; the session is gone
async function end(s, { ok }) {
  savePref(NOW, null);
  const minutes = ok ? s.minutes : Math.floor((Date.now() - s.start) / 60000);
  const rec = { day: dayOf(new Date(s.start)), at: `${pad(new Date(s.start).getHours())}:${pad(new Date(s.start).getMinutes())}`, minutes, species: s.species, path: s.path, step: s.step, ok: ok && !s.withered };
  if (minutes >= 1) {
    await addToGarden(rec).catch((e) => console.warn('garden', e));
    if (s.path) await addTime(s.path, minutes, new Date(s.start)).catch((e) => console.warn('time', e));
  }
  tell('end', { ...s, ...rec, counted: minutes >= 1 });
  return rec;
}
export const giveUp = async () => { const s = focusNow(); if (!s) return null; s.withered = true; return end(s, { ok: false }); };

let ending = false;
export async function tickFocus() {
  const s = focusNow();
  if (!s || ending) return;
  if (s.breakUntil && Date.now() >= s.breakUntil && !s.awayAt) { s.breakUntil = 0; savePref(NOW, s); tell('break', s); }
  // a hidden tab may still tick (slowly): a session that ends while you are away is judged on that time first
  if (leftMs(s) <= 0 && s.awayAt) { settleAway(s, Date.now()); savePref(NOW, s); }
  if (leftMs(s) <= 0) { ending = true; try { await end(s, { ok: true }); } finally { ending = false; } return; }
  tell('tick', s);
}

// strict: leaving Loom (another app, the tab hidden, the phone locked) longer than GRACE_MS withers the plant. The
// time you left is kept, so a reload while away or the app frozen in the background still counts.
export function noteAway(hidden, now = Date.now()) {
  const s = focusNow();
  if (!s || !s.strict) return null;
  if (hidden) { if (!s.awayAt) { s.awayAt = now; savePref(NOW, s); } return s; }
  if (s.awayAt) {
    settleAway(s, now);
    if (s.breakUntil) { s.breakUntil = 0; tell('break', s); }   // back from "Kurz raus": the break is over
    savePref(NOW, s);
  }
  return s;
}
// how long you were really gone: time inside a break does not count, the grace starts when the break ends
function settleAway(s, now) {
  const endAt = Math.min(now, s.start + s.minutes * 60000);
  const from = s.breakUntil && s.awayAt < s.breakUntil ? Math.max(s.awayAt, s.breakUntil) : s.awayAt;
  const gone = endAt - from;
  s.awayAt = 0;
  if (gone > GRACE_MS && !s.withered) { s.withered = true; s.lost = Math.round(gone / 1000); tell('wither', s); }
}
export const breaksLeft = (s) => (s && s.strict ? Math.max(0, BREAKS - (s.breaks || 0)) : 0);
export const onBreak = (s, now = Date.now()) => !!(s && s.breakUntil && now < s.breakUntil);
export function takeBreak(now = Date.now()) {
  const s = focusNow();
  if (!s || !s.strict || s.withered || onBreak(s, now) || breaksLeft(s) < 1) return null;
  s.breaks = (s.breaks || 0) + 1;
  s.breakUntil = Math.min(now + BREAK_MS, s.start + s.minutes * 60000);
  savePref(NOW, s);
  tell('break', s);
  return s;
}
export function endBreak() {
  const s = focusNow();
  if (!s || !s.breakUntil) return s;
  s.breakUntil = 0;
  savePref(NOW, s);
  tell('break', s);
  return s;
}

// ------------------------------------------------------------------ the garden (focus/garden.md)
export function parseGarden(text) {
  return String(text || '').split('\n').map((l) => l.match(/^- (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))? · (\d+) min · ([a-z]+) · (ok|withered)(?: · ([^·]*?))?(?: · (.*))?$/)).filter(Boolean)
    .map((m) => ({ day: m[1], at: m[2] || '', minutes: Number(m[3]), species: SPECIES.some((x) => x.id === m[4]) ? m[4] : 'sprout', ok: m[5] === 'ok', path: (m[6] || '').trim(), step: (m[7] || '').trim() }));
}
const lineOf = (r) => `- ${r.day} ${r.at} · ${r.minutes} min · ${r.species} · ${r.ok ? 'ok' : 'withered'}${r.path || r.step ? ` · ${r.path || ''}` : ''}${r.step ? ` · ${String(r.step).replace(/[\r\n]+/g, ' ')}` : ''}`;
export async function loadGarden() {
  const f = `${KNOWLEDGE}/${GARDEN}`;
  if (!(await exists(f))) return [];
  return parseGarden(await readText(f).catch(() => ''));
}
async function addToGarden(rec) {
  const f = `${KNOWLEDGE}/${GARDEN}`;
  const had = await exists(f);
  const head = '# Focus garden\n\nOne line per focus session (written by Loom): day, time, minutes, plant, ok or withered, project, step.\n\n';
  const text = had ? await readText(f) : head;
  await mkdirp(`${KNOWLEDGE}/focus`).catch(() => {});
  await writeFile(f, `${text.replace(/\n*$/, '\n')}${lineOf(rec)}\n`);
  await noteChange(GARDEN, had ? 'edited' : 'added');
}

// seeds = minutes of plants that grew; plants unlock at their need; a streak counts days in a row with a grown plant
export function rewards(garden, today = new Date()) {
  const seeds = garden.filter((r) => r.ok).reduce((a, r) => a + r.minutes, 0);
  const unlocked = SPECIES.filter((x) => seeds >= x.need).map((x) => x.id);
  const nextSp = SPECIES.find((x) => seeds < x.need) || null;
  const days = new Set(garden.filter((r) => r.ok).map((r) => r.day));
  let streak = 0;
  const d = new Date(today);
  if (!days.has(dayOf(d))) d.setDate(d.getDate() - 1);   // today not yet: the streak up to yesterday still holds
  while (days.has(dayOf(d))) { streak += 1; d.setDate(d.getDate() - 1); }
  const t0 = dayOf(today);
  const weekAgo = dayOf(new Date(today.getTime() - 6 * 864e5));
  const sum = (f) => garden.filter(f).reduce((a, r) => a + r.minutes, 0);
  return { seeds, unlocked, next: nextSp ? { species: nextSp.id, need: nextSp.need - seeds } : null, streak, today: sum((r) => r.day === t0), week: sum((r) => r.day >= weekAgo), grown: garden.filter((r) => r.ok).length, withered: garden.filter((r) => !r.ok).length };
}
