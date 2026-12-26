// Thinking aloud (0.53.0, ENTE 07.12.: a shopping list ended as six notes in the Master Thesis): while Loom listens,
// everything you say goes into one running note. Before, every sentence became a note of its own in the project in focus.
//
//   listening() / setListening(on)      the switch (pref loom.aloud); off ends the running note
//   runningNote()                       { path, project, n } while one runs, else null
//   addLine(text, { project })          the first line starts the note, every further one is a point below it
//   continueNote(path)                  go on in a note that is there already
//   newNote()                           the next line starts a new one
//   fileRunning(project)                the running note belongs to this project from now on ('' = inbox)
//   heardAs(text)                       what a line means while Loom listens: a line, an order to Loom, or the end
//
// The note is an ordinary note: open it, edit it while you speak (both texts are merged, notes.js saveNote), make a
// card of it. It lies in the inbox unless you speak on a project's page. After three quiet hours a new one begins.
// For Python readers: a small append-only log around one file, with a queue so two lines never overtake each other.
import { loadPref, savePref, removePref } from './prefs.js';
import { capture, loadNote, saveNote } from './notes.js';
import { nodeByPath } from './search.js';
import { addToProject, removeFromProject } from './projects.js';
import { understand } from './loom-mind.js';

const KEY = 'loom.run';
const QUIET_MS = 3 * 3600 * 1000;
const slugOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
const listeners = new Set();
export function onListenChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const tell = () => { for (const f of [...listeners]) { try { f(); } catch (e) { console.warn('listen', e); } } };
// another window switched it or wrote a line
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === `toollib.${KEY}` || e.key === 'toollib.loom.aloud') tell(); });

// 0.53.1: after three quiet hours it is off by itself, so a question tomorrow is not written into yesterday's list
export const listening = () => loadPref('loom.aloud', false) === true && Date.now() - Math.max(Number(loadPref(KEY, null)?.at) || 0, Number(loadPref('loom.aloud.at', 0)) || 0) < QUIET_MS;
// 0.54.1: it runs out by time alone, so somebody has to look: the dot on the Loom button and the field on Heute follow
let wasOn = listening();
if (typeof window !== 'undefined') {
  const look = () => { const on = listening(); if (on !== wasOn) { wasOn = on; tell(); } };
  listeners.add(() => { wasOn = listening(); });
  setInterval(look, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
}
export function setListening(on) {
  savePref('loom.aloud', !!on);
  savePref('loom.aloud.at', on ? Date.now() : 0);
  if (!on) removePref(KEY);
  tell();
}

const kept = () => { const r = loadPref(KEY, null); return r && typeof r.path === 'string' && Date.now() - Number(r.at) < QUIET_MS ? r : null; };
export function runningNote() {
  const r = kept();
  return r && nodeByPath(r.path) ? { path: r.path, project: r.project || '', n: Number(r.n) || 1 } : null;
}
export function newNote() { removePref(KEY); tell(); }
export function continueNote(path, project = '') {
  savePref(KEY, { path, project, at: Date.now(), n: 0 });
  setListening(true);
}
export async function fileRunning(project = '') {
  const r = kept();
  if (!r || (r.project || '') === project) return;
  if (r.project) await removeFromProject(r.project, slugOf(r.path));
  if (project) await addToProject(project, [slugOf(r.path)]);
  savePref(KEY, { ...r, project });
  tell();
}

// The note with one more line: a point like the ones above it (a task under tasks), a longer piece as a paragraph.
export function withLine(text, said) {
  // typed as a point already ("- Holzleim"): the point is added here
  const line = /\n/.test(said) ? said : said.replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?(?=\S)/, '');
  const before = String(text).replace(/\s+$/, '');
  if (!before) return said;
  if (/\n/.test(line)) return `${before}\n\n${line}`;
  const last = before.slice(before.lastIndexOf('\n') + 1).match(/^(\s*)(?:([-*+])|(\d{1,4})([.)]))\s+(\[[ xX]\]\s+)?/);
  if (!last) return `${before}\n\n- ${line}`;
  return `${before}\n${last[1]}${last[2] || `${Number(last[3]) + 1}${last[4]}`} ${last[5] ? '[ ] ' : ''}${line}`;
}

let queue = Promise.resolve();
// → { path, started }: the note, and whether this line began it
export function addLine(text, { project = '' } = {}) {
  const run = async () => {
    const line = String(text || '').trim();
    if (!line) throw new Error('Nothing to note');
    const r = kept();
    if (r) {
      const note = await loadNote(r.path).catch(() => null);   // gone (deleted): a new one begins
      if (note) {
        await saveNote(r.path, withLine(note.text, line), note.text);
        savePref(KEY, { ...r, at: Date.now(), n: (Number(r.n) || 0) + 1 });
        // an editor open on this note takes the line in (projects-view.js)
        window.dispatchEvent(new CustomEvent('toollib:nodes', { detail: [r.path] }));
        tell();
        return { path: r.path, started: false };
      }
    }
    const path = await capture(line, { project, inbox: !project });
    savePref(KEY, { path, project, at: Date.now(), n: 1 });
    tell();
    return { path, started: true };
  };
  const mine = queue.then(run);
  queue = mine.catch(() => {});
  return mine;
}

// While Loom listens a sentence is a thought, even when it sounds like an order ("finde ich gut"). An order begins with
// "Loom"; "fertig" ends the note, "neue Notiz" begins the next one.
const DONE = /^(?:loom[,:]?\s+)?(?:fertig|das war'?s|das wars|notiz (?:fertig|ende)|ende der notiz|done|that'?s it|end of note)[.!]?$/i;
const NEXT = /^(?:loom[,:]?\s+)?(?:neue notiz|nächste notiz|new note|next note)[.!]?$/i;
export function heardAs(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (DONE.test(text)) return { kind: 'done' };
  if (NEXT.test(text)) return { kind: 'next' };
  const m = text.match(/^(?:hey |hallo |ok(?:ay)? )?loom([,:!]?)\s+(.+)$/i);
  // speech recognition often leaves the comma out: then only what is clearly an order or a question counts
  if (m && (m[1] || understand(m[2]).intent !== 'say')) return { kind: 'order', text: m[2] };
  return { kind: 'line', text: String(raw || '').trim() };
}
