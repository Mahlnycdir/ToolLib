// The way to your Mac helper: which addresses lead to it, which one answers first, and why none does.
//
// You enter one address (on the iPhone usually https://<mac>.local:8413). A name in the home network is sometimes not
// found, and an address with numbers changes with the router. So Loom remembers what the helper itself says about its
// names and addresses (GET /ping, only with your token) and tries those too. Nothing is softened by that: every
// address is https with the helper's own certificate, which the browser checks as always, and only addresses in a
// home network are taken.
//
// This memory belongs to the device and builds itself up again, so it is not part of the settings backup.
import { loadPref, savePref } from './prefs.js';

const KEY = 'helper.reach';   // { for: the address you entered, good: what answered last, urls: […], at: when }
const MOST = 8;

export function addressSpace(url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return null; }
  if (host === 'localhost' || host === '::1' || /^127\./.test(host)) return 'loopback';
  if (/\.local$/.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) || /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe80:/.test(host)) return 'local';
  return null;
}

const memory = (entered) => {
  const m = loadPref(KEY, null);
  return m && m.for === entered && Array.isArray(m.urls) ? m : { for: entered, good: '', urls: [], at: 0 };
};
const atHome = (url) => /^https:\/\//.test(url) && addressSpace(url) === 'local';
// The router's name (….fritz.box) may be yours, but Loom never adds one by itself: outside your home that name can
// belong to somebody else, the ones above cannot.
const yoursAtHome = (url) => atHome(url) || /^https:\/\/[a-z0-9-]+\.fritz\.box(:\d+)?$/i.test(url);

// The addresses to try, best first. On the Mac itself (localhost) and for an address outside there is only yours.
export function waysTo(entered) {
  if (!yoursAtHome(entered)) return [entered];
  const m = memory(entered);
  return [...new Set([m.good, entered, ...m.urls].filter((u) => u && (u === entered || atHome(u))))];
}
export const lastReached = (entered) => memory(entered).at || 0;

// After an answer with your token: what the helper says about itself.
export function rememberWay(entered, used, info = {}) {
  const urls = [];
  if (yoursAtHome(entered)) {
    const port = Number.isInteger(info.port) && info.port > 0 && info.port < 65536 ? info.port : 8413;
    for (const n of [...(Array.isArray(info.names) ? info.names : []), ...(Array.isArray(info.ips) ? info.ips : [])]) {
      if (typeof n !== 'string' || !/^[a-z0-9.-]{1,120}$/i.test(n)) continue;
      const url = `https://${n.toLowerCase()}:${port}`;
      if (atHome(url)) urls.push(url);
    }
  }
  savePref(KEY, { for: entered, good: used === entered ? '' : used, urls: [...new Set(urls)].slice(0, MOST), at: Date.now() });
}

// Asks the addresses one after the other, the next one a moment later or as soon as one failed; the first good answer
// counts and stops the rest. ask(base, signal) → { ok, … } or it throws.
// → { base, ok, … } | { silent: true } (nobody said anything in time) | { refused: true, ms } (every way broke off)
export function firstAnswer(bases, ask, { ms = 4000, step = 600 } = {}) {
  return new Promise((resolve) => {
    const rest = new AbortController();
    const started = Date.now();
    let next = 0;
    let open = bases.length;
    let answer = null;   // an answer that is not a yes (token refused): kept in case nobody says yes
    let timer = 0;
    let over = false;
    const finish = (r) => { if (over) return; over = true; clearTimeout(timer); clearTimeout(limit); resolve(r); rest.abort(); };
    const limit = setTimeout(() => finish(answer || { silent: true }), ms);
    const lost = () => { open -= 1; if (!open) finish(answer || { refused: true, ms: Date.now() - started }); else start(); };
    function start() {
      if (over || next >= bases.length) return;
      const base = bases[next++];
      clearTimeout(timer);
      if (next < bases.length) timer = setTimeout(start, step);
      ask(base, rest.signal).then((r) => { if (r.ok) finish({ ...r, base }); else { answer ||= { ...r, base }; lost(); } }, lost);
    }
    start();
  });
}
