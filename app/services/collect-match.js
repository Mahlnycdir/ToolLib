// What "Daten sammeln" finds in a text: numbers, prices, names in their spellings, your own expressions. Only text in and
// text out, no page and no storage, so it also runs in collect-worker.js, where an expression that never ends can be
// stopped (0.56.1). Before, this was part of collect.js.
// For Python readers: everything here is `re` on a string.
const MONEY = '€|EUR|\\$|USD|£|GBP|CHF';
const AMOUNT = "\\d{1,3}(?:[.,\\s\\u202f'’]\\d{3})+(?:[.,]\\d{1,2})?(?![\\d])|\\d{1,9}(?:[.,]\\d{1,2})?";
const GROUPS = "\\d{1,3}(?:[.\\u00a0\\u202f\\u2009'’]\\d{3})+(?:,\\d+)?(?![\\d])|\\d{1,3}(?:[,'’]\\d{3})+(?:\\.\\d+)?(?![\\d])";
const POWER = '(?:[eE][-+−]?\\d+|\\s?[×x·⋅*]\\s?10(?:\\^\\{?[-+−]?\\d+\\}?|[-+−]\\d+|[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]+))?';
export const VALUE = {
  number: `((?:[-+±−]|–(?=\\d))?(?:${GROUPS}|\\d+(?:[.,]\\d+)?)${POWER})`,
  // 0.37.4: "549,00 €", "1.199,00 €", "€ 523,36" (price comparisons write the sign first), "€749.00 EUR", "$ 99"
  // 0.56.1: also pounds and francs, "519,- €", "$1,199.00", "CHF 1'199.-"
  price: `(?:(?:${MONEY})\\s?(${AMOUNT})(?![\\d])|\\b(${AMOUNT})(?:[.,][-–—]+)?\\s?(?:${MONEY}))`,
  link: '(https?:\\/\\/[^\\s)\\]]+)',
  text: '([^\\n|]{1,80})',
};
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 0.40.4: the spellings of a name: "ESP32-S3" also finds "esp32 s3", "ESP32S3"; "Größe" also "Groesse", "GROSSE";
// "A | B" are alternatives. With regex signs (\ [ ] ( ) ? * + { } ^ $) it is taken as a regular expression as it is.
const LOOKS_RE = /[\\[\](){}?*+^$]/;
const UMLAUT = { ä: '(?:ä|ae)', ö: '(?:ö|oe)', ü: '(?:ü|ue)', ß: '(?:ß|ss)', Ä: '(?:Ä|Ae)', Ö: '(?:Ö|Oe)', Ü: '(?:Ü|Ue)' };
export function spellings(text) {
  const src = String(text || '').trim();
  if (!src) return '';
  if (LOOKS_RE.test(src)) return src;
  return src.split('|').map((alt) => alt.trim()).filter(Boolean).map((alt) => {
    // tokens: letter runs and digit runs; between them any of nothing, space, hyphen, underscore, dot, slash
    const parts = alt.normalize('NFC').match(/[A-Za-zÀ-ÖØ-öø-ÿß]+|\d+(?:[.,]\d+)?|[^\sA-Za-zÀ-ÖØ-öø-ÿß\d_\-./]+/g) || [];
    return parts.map((p) => [...p].map((c) => UMLAUT[c] || escapeRe(c)).join('')).join('[\\s\\-_./]*');
  }).join('|');
}
export function nameRegex(text, flags = 'gi') {
  const src = spellings(text);
  if (!src) return null;
  try { return new RegExp(src, flags); } catch (e) { return e; }
}
// The text around every place the name stands (±radius characters), joined; '' when the name is not there
export function nearName(text, re, radius = 400) {
  if (!re || re instanceof Error) return text;
  const spans = [];
  re.lastIndex = 0;
  for (const m of String(text).matchAll(re)) {
    const a = Math.max(0, m.index - radius); const b = Math.min(text.length, m.index + m[0].length + radius);
    if (spans.length && a <= spans.at(-1)[1]) spans.at(-1)[1] = b; else spans.push([a, b]);
    if (spans.length > 50) break;
  }
  return spans.map(([a, b]) => text.slice(a, b)).join('\n…\n');
}
// The expression of a variable: yours, else its name followed by a value of its kind. Returns a RegExp or an Error.
export function exprOf(v) {
  let src = v.expr;
  if (!src) {
    if (v.kind === 'price' && !v.name) src = VALUE.price;
    else if (v.kind === 'link') src = VALUE.link;
    else src = `(?:${spellings(v.name)})\\s*(?:[:=]|ist|is)?[^\\S\\n]*${v.kind === 'text' ? VALUE.text : `[^\\d\\n±+-]{0,30}?${VALUE[v.kind]}`}`;

  }
  try { return new RegExp(src, 'gi'); } catch (e) { return e; }
}
// "12,34" → 12.34, "1.234,5" → 1234.5, "±0,3" → 0.3, "9,1×10−31" → 9.1e-31
// 0.56.1: a single separator before three digits means two things: "7.874" is 7874 on a German page and 7.874 on an
// English one. lang (of the page) decides; without it it is a group, as in prices ("1.199 €"). "0.511" is never one.
const UP = { '⁰': 0, '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5, '⁶': 6, '⁷': 7, '⁸': 8, '⁹': 9, '⁻': '-', '⁺': '+' };
const pointLang = (lang) => /^(en|zh|ja|ko|th|he|hi)\b/i.test(lang) || /-(ch|li)$/i.test(lang);
export function toNumber(s, { lang = '' } = {}) {
  if (typeof s === 'number') return s;
  const t = String(s ?? '').replace(/[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (x) => `^${[...x].map((c) => UP[c]).join('')}`).replace(/[−–]/g, '-')
    .replace(/[±\s\u202f'’€$£]|EUR|USD|GBP|CHF/gi, '');
  const m = t.match(/^([-+]?)(\d[\d.,]*|[.,]\d+)(?:e([-+]?\d+)|[×x·⋅*]10(?:\^\{?([-+]?\d+)|([-+]\d+)))?/i);
  if (!m) return null;
  let d = m[2].replace(/[.,]+$/, '');
  const power = m[3] ?? m[4] ?? m[5];
  const signs = d.match(/[.,]/g) || [];
  const last = signs[signs.length - 1];
  if (new Set(signs).size === 2) d = d.split(last === '.' ? ',' : '.').join('');   // both: the last one is the decimal sign
  else if (signs.length > 1) { if (/^\d{1,3}([.,]\d{3})+$/.test(d)) d = d.replace(/[.,]/g, ''); } else if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(d) && power == null && (!lang || (last === ',') === pointLang(lang))) d = d.replace(/[.,]/, '');
  const n = Number.parseFloat(`${m[1]}${d.replace(',', '.').match(/^[\d.]*/)[0]}`) * 1;
  if (!Number.isFinite(n)) return null;
  return power == null ? n : Number(`${n}e${Number(power)}`);
}
// 0.59.4: data for programs (JSON) without an expression of your own: the name is a key, its value the hit. In the text
// "temperature_2m" gave the 2 of its own name. The key itself first, else the first one that begins with the name
// ("Temperatur" → "temperature_2m"). A unit under the same key ("°C") is no number. null: no such key, look in the text.
// For Python readers: json.loads, then a walk through dicts and lists.
const jsonOf = (text) => { if (!/^\s*[[{]/.test(text)) return null; try { return JSON.parse(text); } catch { return null; } };
function keyValues(data, v) {
  const src = spellings(v.name);
  if (!src) return null;
  let whole; let begin;
  try { whole = new RegExp(`^(?:${src})$`, 'i'); begin = new RegExp(`^(?:${src})`, 'i'); } catch { return null; }
  const hits = new Map();   // key → its values
  const fits = (x) => (v.kind === 'number' || v.kind === 'price' ? typeof x === 'number' || (typeof x === 'string' && /^\s*[-+−€$£]?\s*\d/.test(x) && toNumber(x, { lang: 'en' }) != null)
    : v.kind === 'link' ? /^https?:\/\//.test(x) : typeof x === 'string' || typeof x === 'number');
  const walk = (x, key, depth) => {
    if (depth > 30) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, key, depth + 1); return; }
    if (x && typeof x === 'object') { for (const [k, y] of Object.entries(x)) walk(y, k, depth + 1); return; }
    if (!begin.test(key) || !fits(x)) return;
    const list = hits.get(key) || [];
    if (list.length < 200) list.push(v.kind === 'text' || v.kind === 'link' ? String(x) : typeof x === 'number' ? x : toNumber(x, { lang: 'en' }));
    hits.set(key, list);
  };
  walk(data, '', 0);
  const key = [...hits.keys()].find((k) => whole.test(k)) ?? [...hits.keys()][0];
  return key == null ? null : hits.get(key);
}
export function findValues(text, vars) {
  const out = {};
  const data = vars.some((v) => !v.expr) ? jsonOf(text) : null;
  for (const v of vars) {
    const direct = data && !v.expr ? keyValues(data, v) : null;
    if (direct) { out[v.name] = direct; continue; }
    let re = exprOf(v);
    out[v.name] = [];
    if (re instanceof Error) continue;
    // 0.37.4: a price without its own expression: its name if it stands there ("Preis: 519 €"), else any price (shops
    // do not write "Price" in front of the number; the P2S query found nothing on 20 pages)
    if (v.kind === 'price' && !v.expr && v.name) { re.lastIndex = 0; if (!re.test(text)) re = new RegExp(VALUE.price, 'gi'); re.lastIndex = 0; }
    for (const m of text.matchAll(re)) {
      // the first group that matched (the price has several ways to be written)
      const raw = (m.slice(1).find((x) => x != null) ?? m[0] ?? '').trim();
      if (raw) out[v.name].push(raw);
      if (out[v.name].length >= 200) break;
    }
  }
  return out;
}

// Has this query expressions of its own? Only those can take forever; Loom's own ones are checked.
export const hasOwnExpr = ({ name, vars }) => vars.some((v) => v.expr) || LOOKS_RE.test(name?.text || '') || vars.some((v) => LOOKS_RE.test(v.name || ''));

// 0.40.4: a page must name what you look for (in its text or title); "near": only the text around the name counts.
// → { found: { name of the variable: [texts] } } or null
export function lookIn(q, title, text) {
  const re = q.name?.text ? nameRegex(q.name.text) : null;
  let part = text;
  let names = [];
  if (re && !(re instanceof Error)) {
    for (const m of String(text).matchAll(re)) { if (m[0]) names.push(m[0]); if (names.length >= 200) break; }
    const inText = names.length > 0;
    re.lastIndex = 0;
    if (!inText && !re.test(String(title || ''))) return null;
    if (q.name.near && inText) part = nearName(text, re);
  }
  return { found: findValues(part, q.vars), names };
}
