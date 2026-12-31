// Drafts (0.49.1): what you type is safe with every key, not only a second later when the file is written.
// Every editor puts its text into localStorage at once (synchronously, so it holds even when the window closes in the
// next moment) under toollib.draft.<path>, and takes it out again when the file holds it. Opened again, the draft wins;
// the editor then says so ("Entwurf wiederhergestellt · verwerfen", shell/draft-line.js).
//   writeDraft, readDraft, dropDraft   one draft
//   keepText(…)                        a text field with its draft, its saving and its merging, all in one
//
// For Python readers: a draft is like the .swp file of an editor. keepText is a small object per file: `text` is what
// you see, `base` what the file held when both were last the same.
import { mergeLines } from './merge.js';

const PREFIX = 'toollib.draft.';
// drafts of this page load: opened again without a reload, the text simply goes on, without a word about it
const mine = new Set();

// What the file held when a draft from before came back: as long as you stay there, also when the page is drawn anew or
// the text is saved meanwhile, "verwerfen" brings this back. { filed, saved (what the file held once the draft was in) }
const offers = new Map();
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => offers.clear(), true);
export const offer = (key, filed) => { offers.set(key, { filed }); };
export const offered = (key) => offers.get(key) || null;
export const withdraw = (key) => { offers.delete(key); };

// base: the file's text the draft began from. sent: the text on its way into the file; when the window closed right
// after it was written, readDraft sees that the draft goes on from there.
export function writeDraft(key, { text, base = null, sent = null }) {
  mine.add(key);
  try { localStorage.setItem(PREFIX + key, JSON.stringify({ v: 1, at: Date.now(), text, base, sent })); return true; } catch (e) { console.warn('No room for a draft', e); return false; }
}

// The draft of a file whose text is `now`: { text, base, at, own (written since this page was loaded) } or null.
export function readDraft(key, now = null) {
  try {
    const d = JSON.parse(localStorage.getItem(PREFIX + key) || 'null');
    if (!d || d.v !== 1 || d.text == null) return null;
    return { text: d.text, base: d.sent != null && d.sent === now ? now : d.base, at: Number(d.at) || 0, own: mine.has(key) };
  } catch { return null; }
}

// The same for a page with fields (a document, a build): the fields of the draft that differ from the file, or null.
// values: the fields as read from the file.
export function readFields(key, values) {
  const d = readDraft(key);
  if (!d || typeof d.text !== 'object') return null;
  const ks = Object.keys(d.text).filter((k) => JSON.stringify(d.text[k]) !== JSON.stringify(values[k]));
  if (!ks.length) { dropDraft(key); return null; }
  const pick = (from) => Object.fromEntries(ks.map((k) => [k, from[k]]));
  if (!d.own) offer(key, pick(values));
  return pick(d.text);
}

export function dropDraft(key) { mine.delete(key); try { localStorage.removeItem(PREFIX + key); } catch { /* nothing kept */ } }

// ------------------------------------------------------------------ a text with its draft
const open = new Map();   // key → what is known of a text in this window

// One text field over one text of a file.
//   key      the name of the draft: the path, for a part of a file "<path>#<part>"
//   file     the text the file holds now
//   store    (text, base) → { text, changed, merged }: writes it, merging what changed elsewhere (saveNote, savePart)
//   set      (text): shows a text that came from elsewhere, or the old one after "verwerfen"
//   clean    how the file keeps a text (without spaces at the end …)
// Returns { text (to show first), restored (it is a draft from before), input(text) with every key, save(), discard() }.
// save() resolves to { changed, failed }; called without anything typed it only takes in what came from elsewhere.
export function keepText({ key, file, store, set, clean = (s) => String(s).trimEnd() }) {
  const now = clean(file);
  let s = open.get(key);
  // the same text drawn anew while the last words are still on their way into the file: it goes on where it was
  if (!s || (!s.saving && clean(s.text) === s.base)) {
    s = { text: file, base: now, line: Promise.resolve(), saving: 0 };
    const d = readDraft(key, now);
    if (d && typeof d.text === 'string') {
      if (clean(d.text) === now) dropDraft(key);
      else { s.text = d.text; s.base = typeof d.base === 'string' ? d.base : now; if (!d.own) offer(key, now); mine.add(key); }
    }
    open.set(key, s);
  }
  s.set = set;
  s.store = store;
  // a draft another window is writing is left alone (mine)
  const keep = (sent = null) => { if (clean(s.text) !== s.base) writeDraft(key, { text: s.text, base: s.base, sent }); else if (mine.has(key)) dropDraft(key); };

  async function write() {
    const sent = s.text;
    const body = clean(sent);
    if (body !== s.base) keep(body);
    const r = await s.store(sent, s.base);
    if (r.merged) {
      // the spaces and lines you just typed at the end are not in the file yet: they stay in front of the cursor
      const theirs = r.text + sent.slice(sent.trimEnd().length);
      const next = s.text === sent ? theirs : mergeLines(sent, s.text, theirs);
      if (next == null) s.base = body;   // you go on in the very line that changed: the next save brings both together
      else { s.base = r.text; s.text = next; s.set(next); }
    } else s.base = r.text;
    const back = offered(key);
    if (back && back.saved == null) back.saved = r.text;
    keep();
    return r;
  }
  const save = () => {
    s.saving++;
    const p = s.line.then(write).then((r) => ({ changed: r.changed, failed: false }), (e) => { console.warn('Not saved', key, e); return { changed: false, failed: true }; });
    s.line = p.then(() => { s.saving--; });
    return p;
  };
  return {
    get text() { return s.text; },
    restored: !!offered(key),
    input(text) { s.text = text; keep(); },
    save,
    // back to the text from before the draft; what came from elsewhere since then stays
    discard() {
      const back = offered(key);
      withdraw(key);
      if (!back) return save();
      const seen = back.saved == null ? null : clean(s.text);
      s.text = (seen == null ? null : mergeLines(back.saved, back.filed, seen)) ?? back.filed;
      if (back.saved == null) s.base = back.filed;
      s.set(s.text);
      keep();
      return save();
    },
  };
}
