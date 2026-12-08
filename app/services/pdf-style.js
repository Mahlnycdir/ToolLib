// The look of every PDF Loom makes (0.45): documents from cards, whole books, the concept document and notes share
// one style. A style is a small dict, stored as JSON beside what it belongs to (a document: `layout:`, a book:
// `pdf:` in the library file); new things start from your own default (pref pdf.style, set under the style panel).
// For Python readers: STYLE is the default dict, cleanStyle(x) is the validator (like a pydantic model with defaults):
// it keeps only known keys with allowed values, so an old or hand-edited file never breaks the pages.
import { loadPref, savePref } from './prefs.js';

export const STYLE = {
  columns: 1, margin: 20, font: 11, serif: true,     // the four from 0.40.3 (documents), unchanged
  family: '',                                       // '' = from serif · 'sans' · 'serif' · 'book' (Palatino-like)
  line: 1.45,                                       // line spacing
  accent: 'forest',                                 // colour of headings and the cover line: none · forest · blue · wine · ink
  align: 'left',                                    // body text: left · justify
  cover: true, coverStyle: 'center',                // cover page: center · left · band
  subtitle: '', author: '', date: true,             // on the cover
  toc: true, numbers: true, numberPos: 'center',    // contents; page numbers center · outer
  header: false,                                    // the title as a running line on top of every page
  sources: true,                                    // the sources at the end
};
const ONE_OF = {
  columns: [1, 2], margin: [15, 20, 25, 30], font: [10, 11, 12, 13], family: ['', 'sans', 'serif', 'book'], line: [1.3, 1.45, 1.6],
  accent: ['none', 'forest', 'blue', 'wine', 'ink'], align: ['left', 'justify'], coverStyle: ['center', 'left', 'band'], numberPos: ['center', 'outer'],
};
const BOOL = ['serif', 'cover', 'date', 'toc', 'numbers', 'header', 'sources'];
const TEXT = ['subtitle', 'author'];
export const ACCENTS = { none: '#111111', forest: '#2f5d46', blue: '#1f4f8f', wine: '#7a2737', ink: '#2b2b44' };

export function cleanStyle(v, base = STYLE) {
  const x = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of Object.keys(STYLE)) {
    if (ONE_OF[k]) out[k] = ONE_OF[k].includes(x[k]) ? x[k] : base[k];
    else if (BOOL.includes(k)) out[k] = typeof x[k] === 'boolean' ? x[k] : base[k];
    else if (TEXT.includes(k)) out[k] = typeof x[k] === 'string' ? x[k].replace(/[\r\n]+/g, ' ').slice(0, 160) : base[k];
  }
  return out;
}
// the family that is really used ('' follows the old serif switch)
export const familyOf = (s) => s.family || (s.serif ? 'serif' : 'sans');
// only what differs from the default goes into a file, so a style stays one short line
export function styleDiff(s, base = STYLE) {
  const c = cleanStyle(s, base);
  return Object.fromEntries(Object.entries(c).filter(([k, v]) => v !== base[k]));
}
// your own default for new books and notes (0.45): starts as STYLE
export const myStyle = () => cleanStyle(loadPref('pdf.style', null));
export const saveMyStyle = (s) => savePref('pdf.style', styleDiff(s));
