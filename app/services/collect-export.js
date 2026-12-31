// Data out of "Daten sammeln" (0.60.0, ENTE: "Ich will auch die Daten rausziehen können aus allen Collect Data"): one
// query, or all of them at once, as a file other programs read.
//
//   excel     CSV as a German or an English spreadsheet expects it (semicolon and decimal comma, or comma and point),
//             times in your own time zone
//   python    CSV with comma, decimal point and ISO times in UTC: pandas.read_csv(name, parse_dates=['time'])
//   json      the same rows as objects, with the title of the query and where the values came from
//   table     tab-separated, for the clipboard: pasted into a spreadsheet it falls into cells
//
// Rows you hid stay out. Fuel prices come from their weekly files, all of them, one row per station and measurement.
// A page decides what stands in a text: one that begins like a formula (=, +, -, @) gets an apostrophe in front where a
// spreadsheet would run it.
//
// For Python readers: tableOf returns { cols, rows }, like a list of dicts with a fixed order of the keys.
import { getLang } from '../i18n/i18n.js';
import { today } from './day.js';
import { hostOf, listQueries, visibleRows } from './collect.js';
import { historyOf, keyOf } from './fuel.js';

const pad = (n) => String(n).padStart(2, '0');
const localTime = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''; };
export const decimalComma = () => getLang() === 'de' || (typeof navigator !== 'undefined' && (navigator.languages || []).some((l) => /^de\b/i.test(l)));

// { cols: [{ key, time }], rows: [{ key → value }] }; a value of yours never collides with the columns Loom adds
export async function tableOf(q) {
  if (q.fuel) {
    const known = new Map(q.fuel.stations.map((s) => [keyOf(s.id), s]));
    const rows = [];
    // a station you took out again keeps its measurements; only its name is gone, so its number stands there
    for (const m of await historyOf(q.id)) {
      for (const [id, p] of Object.entries(m.prices)) {
        const s = known.get(id) || { brand: id, street: '', place: '' };
        rows.push({ time: new Date(m.time).toISOString(), station: s.brand, street: s.street, place: s.place, e5: p?.e5 ?? null, e10: p?.e10 ?? null, diesel: p?.diesel ?? null, open: p !== null });
      }
    }
    return { cols: ['time', 'station', 'street', 'place', 'e5', 'e10', 'diesel', 'open'].map((key) => ({ key, time: key === 'time' })), rows };
  }
  const names = [...new Set([...q.vars, ...q.fixed].map((x) => x.name))];
  const own = (key) => { let k = key; while (names.includes(k)) k = `loom_${k}`; return k; };
  const [time, site, title, page, checked] = ['time', 'site', 'title', 'page', 'checked'].map(own);
  const list = visibleRows(q);
  const hist = q.rows === 'history' || list.some((r) => r.at);
  return {
    cols: [...(hist ? [{ key: time, time: true }] : []), ...[...names, site, title, page, checked].map((key) => ({ key, time: false }))],
    rows: list.map((r) => ({ ...(hist ? { [time]: r.at || '' } : {}), ...Object.fromEntries(names.map((n) => [n, r.values[n] ?? null])), [site]: hostOf(r.page), [title]: r.title, [page]: r.page, [checked]: r.ok })),
  };
}

const quiet = (s) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
function lines({ cols, rows }, { sep, comma, local, sheet }) {
  const cell = (v, c) => {
    if (v == null) return '';
    if (typeof v === 'number') return comma ? String(v).replace('.', ',') : String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    let s = c?.time && local ? localTime(v) : String(v);
    if (sheet && !c?.time) s = quiet(s);
    if (sep === '\t') return s.replace(/[\t\r\n]+/g, ' ');
    return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map((c) => cell(c.key)).join(sep), ...rows.map((r) => cols.map((c) => cell(r[c.key], c)).join(sep))];
}
const csvText = (tab, how, comma = decimalComma()) => (how === 'python'
  ? `${lines(tab, { sep: ',', comma: false, local: false, sheet: false }).join('\n')}\n`
  : `\ufeff${lines(tab, { sep: comma ? ';' : ',', comma, local: true, sheet: true }).join('\r\n')}\r\n`);   // the mark in front: Excel reads umlauts
export const clipText = (tab) => lines(tab, { sep: '\t', comma: decimalComma(), local: true, sheet: true }).join('\n');
const jsonOf = (q, tab) => ({ title: q.title, id: q.id, fetched: q.result?.fetched || '', rows: tab.rows });

// one query → { name, blob, rows }
export async function exportOne(q, how) {
  const tab = await tableOf(q);
  const name = `loom-${q.id || 'daten'}-${today()}`;
  const out = how === 'json' ? [`${JSON.stringify(jsonOf(q, tab), null, 1)}\n`, 'application/json', 'json'] : [csvText(tab, how), 'text/csv', 'csv'];
  return { name: `${name}.${out[2]}`, blob: new Blob([out[0]], { type: `${out[1]};charset=utf-8` }), rows: tab.rows.length };
}
// every query that has data: one JSON, or a ZIP with a table each
export async function exportAll(how) {
  const all = [];
  for (const q of await listQueries({ fresh: true })) { const tab = await tableOf(q); if (tab.rows.length) all.push([q, tab]); }
  const name = `loom-daten-${today()}`;
  const count = { rows: all.reduce((n, [, tab]) => n + tab.rows.length, 0), queries: all.length };
  if (how === 'json') return { ...count, name: `${name}.json`, blob: new Blob([`${JSON.stringify(all.map(([q, tab]) => jsonOf(q, tab)), null, 1)}\n`], { type: 'application/json;charset=utf-8' }) };
  return { ...count, name: `${name}.zip`, blob: zip(all.map(([q, tab]) => [`${q.id}.csv`, csvText(tab, how)])) };
}

// ------------------------------------------------------------------ a ZIP without compression
let table = null;
function crc32(bytes) {
  table ||= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function zip(files, now = new Date()) {
  const enc = new TextEncoder();
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const pack = (parts) => { const v = new DataView(new ArrayBuffer(parts.reduce((n, [size]) => n + size, 0))); let at = 0; for (const [size, x] of parts) { if (size === 2) v.setUint16(at, x, true); else v.setUint32(at, x, true); at += size; } return new Uint8Array(v.buffer); };
  const body = []; const dir = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name); const d = enc.encode(text);
    const same = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    dir.push(pack([[4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), n);
    const head = pack([[4, 0x04034b50], ...same]);
    body.push(head, n, d);
    at += head.length + n.length + d.length;
  }
  const size = dir.reduce((n, x) => n + x.length, 0);
  return new Blob([...body, ...dir, pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: 'application/zip' });
}
