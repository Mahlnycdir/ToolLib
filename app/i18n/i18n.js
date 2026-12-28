// Texts of the interface. strings.json holds every sentence in English and German, like a .resx file.
// t('key', { name: 'value' }) returns the sentence in the current language; missing German falls back to English.
import { loadPref, savePref } from '../services/prefs.js';

let strings = {};
let lang = 'en';
const listeners = new Set();

export async function initI18n() {
  const res = await fetch(new URL('./strings.json', import.meta.url));
  strings = await res.json();
  lang = loadPref('lang', 'en') === 'de' ? 'de' : 'en';
  document.documentElement.lang = lang;
}

export function t(key, vars = {}) {
  const entry = strings[key];
  const text = plural(entry ? (entry[lang] ?? entry.en ?? key) : key, vars);
  return text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

// 0.37.3: "{n} Notiz(en)" becomes "1 Notiz" or "3 Notizen": a word with a short ending in brackets takes the number
// written before it in the sentence (the nearest {name} with a number)
// 0.56.2: "{n} [Karte fehlt|Karten fehlen]" says one or many, whatever changes with the number (verbs, "Baum/Bäume")
function plural(raw, vars) {
  const numberBefore = (all, at) => { const b = [...all.slice(0, at).matchAll(/\{(\w+)\}/g)].pop(); return b ? Number(vars[b[1]]) : NaN; };
  const text = raw.replace(/\[([^[\]|]*)\|([^[\]|]*)\]/g, (_, one, many, at) => (numberBefore(raw, at) === 1 ? one : many));
  if (!/\p{L}\(\p{L}{1,2}\)/u.test(text)) return text;
  return text.replace(/(\p{L}+)\((\p{L}{1,2})\)/gu, (all, word, end, at) => {
    const n = numberBefore(text, at);
    if (!Number.isFinite(n)) return all;
    return n === 1 ? word : word + end;
  });
}

export const getLang = () => lang;

export function setLang(next) {
  if (next !== 'en' && next !== 'de') return;
  lang = next;
  savePref('lang', next);
  document.documentElement.lang = next;
  for (const fn of listeners) fn(next);
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
