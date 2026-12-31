// Research (0.14.0): searches the open interfaces in research-sources.js at the same time, merges what they find
// (research-merge.js) and reports after every answer, so the first hits show while arXiv still thinks.
// Answers come directly where the browser may read them, otherwise through your Mac helper (mac-helper/, 0.14.4; your
// address at home, pages with JavaScript, the PDF folder) when it answers, otherwise through your fetcher
// (fetch-proxy/worker.js). Settings live on this device: research.worker, research.token, research.helper,
// research.helperToken, research.openalexKey, research.s2Key, research.off.
// fetchPage() (0.14.1) brings pages, PDFs and arXiv sources to the reader the same way; renderPage() (0.14.4) asks the
// helper for a page as Chromium shows it after its scripts ran.
import { loadPref, savePref } from './prefs.js';
import { LEARN_ONLY, SOURCES, sourceById } from './research-sources.js';
import { NLAB_TEST, nlabCopyUrl, nlabFind, nlabFullText, nlabList, nlabNewer, nlabTitle, nlabUrl } from './nlab.js';
import { addressSpace, firstAnswer, lastReached, rememberWay, waysTo } from './helper-link.js';
import { absorb, mergeRecords, parseQuery } from './research-merge.js';

const LIMIT = 15;
const TIMEOUT_MS = 75 * 1000;
const CACHE_MS = 15 * 60 * 1000;

// ------------------------------------------------------------------ settings
export function researchSettings() {
  return {
    worker: String(loadPref('research.worker', '') || '').trim().replace(/\/+$/, ''),
    token: String(loadPref('research.token', '') || '').trim(),
    helper: String(loadPref('research.helper', '') || '').trim().replace(/\/+$/, ''),
    helperToken: String(loadPref('research.helperToken', '') || '').trim(),
    openalexKey: String(loadPref('research.openalexKey', '') || '').trim(),
    s2Key: String(loadPref('research.s2Key', '') || '').trim(),
    tankKey: String(loadPref('research.tankKey', '') || '').trim(),   // fuel.js
    off: loadPref('research.off', []),
    on: loadPref('research.on', []),
  };
}
export const saveResearchSetting = (key, value) => savePref(`research.${key}`, typeof value === 'string' ? value.trim() : value);
export const hasWorker = (s = researchSettings()) => !!(s.worker && s.token);
export const hasHelper = (s = researchSettings()) => !!(s.helper && s.helperToken);
// a way to fetch what the browser may not read itself: the helper or the worker
export const hasFetcher = (s = researchSettings()) => hasWorker(s) || hasHelper(s);
// research.off lists what you switched off. A source that came later and starts off (startsOff, 0.57.0) counts as on
// only when you switched it on: research.on. So an update never asks a new place about your papers by itself.
export const sourceOn = (id, s = researchSettings()) => !(s.off || []).includes(id) && (!sourceById(id)?.startsOff || (s.on || []).includes(id));
export function setSourceOn(id, on) {
  const s = researchSettings();
  const off = new Set(s.off || []);
  if (on) off.delete(id); else off.add(id);
  saveResearchSetting('off', [...off]);
  if (sourceById(id)?.startsOff) saveResearchSetting('on', [...new Set([...(s.on || []).filter((x) => x !== id), ...(on ? [id] : [])])]);
}

// ------------------------------------------------------------------ fetching
export class ResearchError extends Error {
  constructor(code, { status = 0, detail = '' } = {}) {
    super(`${code}${status ? ` ${status}` : ''}${detail ? `: ${detail}` : ''}`);
    this.code = code;   // offline, no-worker, worker-token, worker-origin, worker, helper-token, helper-origin, helper, no-helper, no-render, blocked, rate, key, not-found, http, network, timeout, parse
    this.status = status;
    this.detail = detail;
  }
}

// Requests to the same site keep a distance (arXiv asks for three seconds).
// 0.56.1: a search you broke off gives its place back. Before, eight searches typed quickly made the last one wait for the
// other seven.
const turns = new Map();   // site → { last: when the last one went out, waiting: Set of { at } }
async function wait(src, signal) {
  if (signal?.aborted) throw new ResearchError('aborted');
  const gap = src.gap || 150;
  if (!turns.has(src.id)) turns.set(src.id, { last: -Infinity, waiting: new Set() });
  const turn = turns.get(src.id);
  const now = Date.now();
  const me = { at: Math.max(now, turn.last + gap, ...[...turn.waiting].map((x) => x.at + gap)) };
  turn.waiting.add(me);
  try {
    if (me.at > now) await sleep(me.at - now, signal);
    turn.last = Math.max(turn.last, me.at);
  } finally { turn.waiting.delete(me); }
}
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(id); reject(new ResearchError('aborted')); };
  const id = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

// One signal for "you stopped it" and "it took too long".
function timed(signal, ms) {
  const c = new AbortController();
  const id = setTimeout(() => c.abort(new ResearchError('timeout')), ms);
  const stop = () => c.abort(new ResearchError('aborted'));
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  return { signal: c.signal, done: () => { clearTimeout(id); signal?.removeEventListener('abort', stop); } };
}

// ------------------------------------------------------------------ the Mac helper (0.14.4)
// Chromium browsers (Chrome, Vivaldi, Edge, Brave) and Firefox let a web page reach this computer (localhost) or
// the home network only after you allowed it (0.19.0). The request says which it is, so the browser asks properly
// instead of failing quietly; the permission is checked first, and the connection test tells what to do.
// 'granted' | 'prompt' | 'denied' | 'unknown' (Safari asks nothing; then it is 'unknown')
export async function networkPermission(url) {
  const space = addressSpace(url);
  if (!space || !navigator.permissions?.query) return { space, state: 'unknown' };
  try {
    // the two names of today's Chromium; the old combined name is not asked, it can crash older versions
    const st = await navigator.permissions.query({ name: space === 'loopback' ? 'loopback-network' : 'local-network' });
    return { space, state: st.state };
  } catch { return { space, state: 'unknown' }; }
}
const spaceOpt = (url) => { const space = addressSpace(url); return space ? { targetAddressSpace: space } : {}; };

// Asked first when it answers. A Mac that sleeps or a phone away from home costs one short /ping now and then: soon
// again after the first miss (a phone that just woke up often misses once), every two minutes when it stays silent.
const HELPER_OK_MS = 5 * 60 * 1000;
const HELPER_DOWN_MS = [15, 30, 60, 120].map((s) => s * 1000);
const noHelperYet = (key = '') => ({ key, ok: null, at: 0, info: null, pending: null, base: '', fails: 0, why: '' });
let helper = noHelperYet();
// why (when ok is false): offline, network (the browser's permission), token, origin, error, refused, silent
export const helperState = () => ({ ok: helper.ok, info: helper.info, why: helper.ok ? '' : helper.why });
// the address that answers: yours, or another one of the same helper (helper-link.js)
const helperBase = (s) => (helper.key === `${s.helper}|${s.helperToken}` && helper.base) || s.helper;
export async function helperReady(settings = researchSettings(), { fresh = false } = {}) {
  if (!hasHelper(settings)) return false;
  const key = `${settings.helper}|${settings.helperToken}`;
  if (helper.key !== key) helper = noHelperYet(key);
  const age = Date.now() - helper.at;
  if (!fresh && helper.ok === true && age < HELPER_OK_MS) return true;
  if (!fresh && helper.ok === false && age < HELPER_DOWN_MS[Math.min(helper.fails, HELPER_DOWN_MS.length) - 1]) return false;
  if (helper.pending) return helper.pending;
  const mine = helper;
  mine.pending = (async () => {
    let r = {};
    const perm = await networkPermission(settings.helper);
    const ping = async (base, signal) => {
      const res = await fetch(`${base}/ping`, { headers: { 'X-Toollib-Token': settings.helperToken }, credentials: 'omit', cache: 'no-store', signal, ...spaceOpt(base) });
      const body = await res.json().catch(() => ({}));
      return { ok: res.ok && body.ok === true, status: res.status, body };
    };
    const offline = () => navigator.onLine === false && addressSpace(settings.helper) !== 'loopback';
    if (perm.state !== 'denied' && !offline()) {
      const ways = waysTo(settings.helper);
      r = await firstAnswer(ways, ping, { ms: fresh ? 7000 : 4000 });
      // broken off at once, for the first time: the Wi-Fi of a phone that just woke up is often not there yet
      if (r.refused && r.ms < 1500 && !mine.fails) {
        await sleep(900);
        r = await firstAnswer(ways, ping, { ms: 4000 });
      }
    }
    mine.ok = r.ok === true;
    if (mine.ok) {
      mine.info = r.body;
      mine.base = r.base;
      mine.fails = 0;
      mine.why = '';
      rememberWay(settings.helper, r.base, r.body);
    } else {
      // why, as far as the browser tells: an answer that says no, the permission for the local network, or nothing
      const after = r.status || perm.state === 'unknown' ? perm : await networkPermission(settings.helper);
      const asks = !r.status && (after.state === 'denied' || after.state === 'prompt');
      mine.info = r.status ? { status: r.status, error: r.body.error || '' } : asks ? { network: after.state, space: after.space } : null;
      mine.why = r.status === 401 ? 'token' : r.body?.error === 'origin-not-allowed' ? 'origin' : r.status ? 'error'
        : asks ? 'network' : offline() ? 'offline' : r.refused ? 'refused' : 'silent';
      mine.base = '';
      mine.fails += 1;
    }
    mine.at = Date.now();
    mine.pending = null;
    return mine.ok;
  })();
  return mine.pending;
}
// One request broke off: ask again before the next one. (Until 0.59 the helper then counted as away for two minutes,
// although often only this one request was lost, e.g. because the phone went to sleep.)
const helperDown = () => { helper.ok = null; helper.at = 0; };
// Back in Loom after a while, or in a network again: what was true before says nothing now. Where the helper has
// answered before, Loom asks in advance, so the first dictation does not wait for it.
if (typeof document !== 'undefined') {
  let hiddenAt = 0;
  const again = () => {
    const s = researchSettings();
    if (document.visibilityState === 'hidden' || !hasHelper(s)) return;
    Object.assign(helper, { ok: null, at: 0, fails: 0 });
    if (lastReached(s.helper)) networkPermission(s.helper).then((p) => (p.state === 'granted' || p.state === 'unknown') && helperReady(s)).catch(() => {});
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (helper.ok !== true || Date.now() - hiddenAt > 60000) again();
  });
  window.addEventListener('online', again);
}
const helperHeaders = (s, more = {}) => ({ ...more, 'X-Toollib-Token': s.helperToken });

// The helper or the worker answered itself (no X-Final-URL): its own error, not the site's.
async function ownError(res, via) {
  let err = '';
  try { err = (await res.json()).error || ''; } catch { /* no details */ }
  if (res.status === 401) return new ResearchError(`${via}-token`);
  if (err === 'origin-not-allowed') return new ResearchError(`${via}-origin`);
  if (res.status === 413) return new ResearchError('too-large', { status: 413, detail: err });
  if (res.status === 403) return new ResearchError('blocked', { status: 403, detail: err });
  if (err === 'not-html') return new ResearchError('type', { status: res.status });
  if (err === 'no-render') return new ResearchError('no-render');
  // the helper is there, only the site did not answer it (0.56.1: one such page ended a whole run as "helper away")
  if (via === 'helper' && err === 'unreachable') return new ResearchError('network', { status: res.status });
  if (via === 'helper' && res.status === 404) return new ResearchError('not-found', { status: 404, detail: err });
  if (via === 'helper' && res.status === 504) return new ResearchError('timeout', { status: 504 });
  return new ResearchError(via, { status: res.status, detail: err });
}

// via: '' (directly), 'helper' or 'worker'
async function readAnswer(res, req, via, src) {
  if (via && !res.headers.get('X-Final-URL')) {
    const e = await ownError(res, via);
    throw e.code === 'too-large' ? new ResearchError('blocked', { status: 413, detail: 'too-large' }) : e;
  }
  if (res.status === 404 && req.one) return null;
  if (res.status === 429) throw new ResearchError('rate', { status: 429 });
  // A refusal means a wrong key where a key is used; elsewhere the site refuses this address (DOAB refuses servers).
  if (res.status === 401 || res.status === 403) throw new ResearchError(src?.keyed ? 'key' : 'blocked', { status: res.status });
  if (!res.ok) throw new ResearchError('http', { status: res.status });
  try {
    return req.as === 'text' ? await res.text() : await res.json();
  } catch {
    throw new ResearchError('parse');
  }
}

const cache = new Map();   // url -> { time, data }

// Sources that refused this device or your fetcher (403): not asked again until the app reloads or the test works.
const blocked = new Set();
export const isBlocked = (id) => blocked.has(id);

// GET an address for a source: directly, or through the fetcher.
export async function getFor(src, req, { settings = researchSettings(), signal, fresh = false } = {}) {
  const hit = cache.get(req.url);
  if (!fresh && hit && Date.now() - hit.time < CACHE_MS) return hit.data;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ResearchError('offline');
  await wait(src, signal);
  const remember = (data) => { if (!req.once) cache.set(req.url, { time: Date.now(), data }); };   // once: who asked keeps it
  const headers = { Accept: req.as === 'text' ? 'application/atom+xml, application/xml, text/xml, */*' : 'application/json', ...(req.headers || {}) };
  const t = timed(signal, TIMEOUT_MS);
  try {
    let data;
    let directFailed = null;
    if (src.cors !== 'no') {
      try {
        const res = await fetch(req.url, { headers, signal: t.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
        data = await readAnswer(res, req, '', src);
        remember(data);
        return data;
      } catch (e) {
        if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
        if (e instanceof ResearchError && !(e.code === 'rate' && src.cors === 'try')) throw e;
        directFailed = e;   // the browser refused (CORS) or the site is not reachable from here
      }
    }
    if (await helperReady(settings)) {
      let res = null;
      try {
        res = await fetch(`${helperBase(settings)}/fetch?url=${encodeURIComponent(req.url)}`, { headers: helperHeaders(settings, headers), signal: t.signal, credentials: 'omit', cache: 'no-store', ...spaceOpt(helperBase(settings)) });
      } catch {
        if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
        helperDown();   // the Mac sleeps or you are away: the worker takes over
      }
      if (res) {
        data = await readAnswer(res, req, 'helper', src);
        blocked.delete(src.id);
        remember(data);
        return data;
      }
    }
    if (!hasWorker(settings)) {
      if (hasHelper(settings)) throw new ResearchError('helper', { detail: 'unreachable' });
      throw new ResearchError(src.cors === 'no' ? 'no-worker' : directFailed instanceof ResearchError ? directFailed.code : 'network');
    }
    const via = `${settings.worker}/fetch?url=${encodeURIComponent(req.url)}${src.ttl ? `&ttl=${src.ttl}` : ''}`;
    let res;
    try {
      res = await fetch(via, { headers: { ...headers, 'X-Toollib-Token': settings.token }, signal: t.signal, credentials: 'omit', cache: 'no-store' });
    } catch {
      if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
      throw new ResearchError('worker', { detail: 'unreachable' });
    }
    data = await readAnswer(res, req, 'worker', src);
    remember(data);
    return data;
  } finally {
    t.done();
  }
}

// What a source says in an answer. One that does not read is not kept, so the next search asks again (0.56.1).
function readRecords(src, data, req) {
  try { return src.parse(data, req); } catch (e) { cache.delete(req.url); console.warn(src.id, e); throw new ResearchError('parse'); }
}

// ------------------------------------------------------------------ pages and files for the reader
const PAGE_TIMEOUT_MS = 120 * 1000;
const hostGap = (host) => (/(^|\.)arxiv\.org$/.test(host) ? 3100 : /(^|\.)ncatlab\.org$/.test(host) ? 2000 : 400);
// 0.51.0: pages of the nLab you just read stay for a while: going from page to page and back asks each one once
const pages = new Map();   // url -> { time, page }
const PAGES_MS = 30 * 60 * 1000;

// A page, a PDF or an arXiv source: { bytes, finalUrl, contentType, via, savedAs, sha1 }. Through your Mac helper when
// it answers, else your fetcher; without either only sites that allow it (CORS) answer. keep: the helper keeps a PDF
// in your PDF folder (savedAs: its path there). onProgress(received, total) while the body comes in.
// fresh: ask again, also when the page is still here.
export async function fetchPage(url, { fresh = false, ...opts } = {}) {
  const key = nlabTitle(url) ? url.replace(/#.*$/, '') : '';
  const hit = key && pages.get(key);
  if (hit && !fresh && Date.now() - hit.time < PAGES_MS) return hit.page;
  const page = key ? await fetchNlab(url, { ...opts, fresh }) : await fetchOne(url, opts);
  if (key) {
    pages.delete(key);
    pages.set(key, { time: Date.now(), page });
    if (pages.size > 20) pages.delete(pages.keys().next().value);
  }
  return page;
}
// A page of the nLab from the copy the nLab publishes for programs (see nlab.js): no helper, no fetcher. Only a page the
// copy does not have is asked for at the site. When that fails too, the error says why (detail), whatever stood in the way.
async function fetchNlab(url, { signal, onProgress, fresh = false, ...opts } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ResearchError('offline');
  const t = timed(signal, PAGE_TIMEOUT_MS);
  const ask = (u) => fetch(u, { signal: t.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: fresh ? 'reload' : 'default' });
  let why = 'nlab-missing';
  try {
    const name = nlabTitle(url);
    const list = await nlabList();
    let page = nlabFind(list, name);
    if (!page) {
      await nlabNewer(async (u) => {
        const r = await ask(u);
        if (!r.ok && r.status !== 404) throw new Error(`nLab copy ${r.status}`);
        return r.ok ? r.text() : null;
      });
      page = nlabFind(list, name);
    }
    if (page) {
      const r = await ask(nlabCopyUrl(page.id));
      if (r.ok) {
        const bytes = new Uint8Array(await r.arrayBuffer());
        onProgress?.(bytes.length, bytes.length);
        return { bytes, finalUrl: nlabUrl(page.title), contentType: 'text/html; charset=utf-8', via: 'direct', savedAs: '', sha1: '' };
      }
      if (r.status !== 404) why = 'nlab-away';
    }
  } catch (e) {
    if (t.signal.aborted && signal?.aborted) throw new ResearchError('aborted');
    console.warn('nLab copy', e);
    why = 'nlab-away';
  } finally {
    t.done();
  }
  try {
    const page = await fetchOne(url, { signal, onProgress, ...opts });
    // the question for robots is no page
    if (/id="revision"/.test(new TextDecoder().decode(page.bytes))) return page;
  } catch (e) {
    if (e.code === 'aborted' || e.code === 'offline') throw e;
    if (e.code === 'not-found') throw e;
  }
  throw new ResearchError('blocked', { detail: why });
}
async function fetchOne(url, { signal, settings = researchSettings(), onProgress, keep = false } = {}) {
  let host = '';
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('scheme');
    host = u.hostname;
  } catch { throw new ResearchError('bad-url'); }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ResearchError('offline');
  await wait({ id: `host:${host}`, gap: hostGap(host) }, signal);
  const t = timed(signal, PAGE_TIMEOUT_MS);
  try {
    let res = null;
    let via = '';
    // Wikipedia, Wikibooks, Wikiversity (0.15.1): their page API allows any site, so they read without a fetcher
    // 0.35.0: also the mobile pages the iPhone shares (en.m.wikipedia.org) and subpages (Wikibooks "Calculus/Limits":
    // the API wants the slash as %2F); before, both fell through to a plain fetch the site refuses
    const wm = url.match(/^https?:\/\/([a-z-]+)(?:\.m)?\.(wikipedia|wikibooks|wikiversity|wiktionary)\.org\/wiki\/([^?#]+)/);
    if (wm) {   // HTML only: keep (a PDF for your folder) does not apply
      let title = wm[3];
      try { title = decodeURIComponent(title); } catch { /* as written */ }
      try {
        const r = await fetch(`https://${wm[1]}.${wm[2]}.org/api/rest_v1/page/html/${encodeURIComponent(title)}`, { headers: { Accept: 'text/html' }, signal: t.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (r.ok) {
          const bytes = new Uint8Array(await r.arrayBuffer());
          return { bytes, finalUrl: url, contentType: 'text/html; charset=utf-8', via: 'direct', savedAs: '', sha1: '' };
        }
      } catch { if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted'); }
    }
    if (await helperReady(settings)) {
      try {
        res = await fetch(`${helperBase(settings)}/fetch?url=${encodeURIComponent(url)}${keep ? '&keep=1' : ''}`, { headers: helperHeaders(settings, { Accept: '*/*' }), signal: t.signal, credentials: 'omit', cache: 'no-store', ...spaceOpt(helperBase(settings)) });
        via = 'helper';
      } catch {
        if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
        helperDown();
        res = null;
      }
    }
    if (res) {
      // the helper answered
    } else if (hasWorker(settings)) {
      via = 'worker';
      try {
        res = await fetch(`${settings.worker}/fetch?url=${encodeURIComponent(url)}${nlabTitle(url) ? '&ttl=3600' : ''}`, { headers: { Accept: '*/*', 'X-Toollib-Token': settings.token }, signal: t.signal, credentials: 'omit', cache: 'no-store' });
      } catch {
        if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
        throw new ResearchError('worker', { detail: 'unreachable' });
      }
    } else {
      try {
        res = await fetch(url, { headers: { Accept: '*/*' }, signal: t.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      } catch {
        if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
        throw hasHelper(settings) ? new ResearchError('helper', { detail: 'unreachable' }) : new ResearchError('no-worker');
      }
    }
    if (via && !res.headers.get('X-Final-URL')) throw await ownError(res, via);
    if (res.status === 404 || res.status === 410) throw new ResearchError('not-found', { status: res.status });
    if (res.status === 429) throw new ResearchError('rate', { status: 429 });
    if (res.status === 401 || res.status === 402 || res.status === 403) throw new ResearchError('blocked', { status: res.status });
    if (!res.ok) throw new ResearchError('http', { status: res.status });
    const total = Number(res.headers.get('content-length')) || 0;
    let bytes;
    if (res.body && onProgress) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        onProgress(got, total);
      }
      bytes = new Uint8Array(got);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.length; }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    const saved = res.headers.get('X-Saved-As');
    return {
      bytes, finalUrl: res.headers.get('X-Final-URL') || res.url || url, contentType: (res.headers.get('content-type') || '').toLowerCase(),
      via: via || 'direct', savedAs: saved ? decodeURIComponent(saved) : '', sha1: res.headers.get('X-Saved-Sha1') || '',
    };
  } catch (e) {
    if (t.signal.aborted && !(e instanceof ResearchError)) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
    if (e instanceof ResearchError) throw e;
    throw new ResearchError('network');
  } finally {
    t.done();
  }
}

// A request to the helper itself (0.14.4, the PDF folder): the answer, or a ResearchError ('helper' when it does not answer).
// body + type (0.33.4): raw bytes, e.g. a recording as audio/wav for /speech/text
// repeat: a request that broke off goes out once more, over another address if need be
export async function helperFetch(path, { method = 'GET', json = null, body = null, type = '', signal, settings = researchSettings(), repeat = method === 'GET' } = {}) {
  if (!(await helperReady(settings))) throw new ResearchError(hasHelper(settings) ? 'helper' : 'no-helper', { detail: 'unreachable' });
  const send = () => fetch(`${helperBase(settings)}${path}`, {
    method, body: json ? JSON.stringify(json) : body, headers: helperHeaders(settings, json ? { 'Content-Type': 'application/json' } : type ? { 'Content-Type': type } : {}),
    signal, credentials: 'omit', cache: 'no-store', ...spaceOpt(helperBase(settings)),
  });
  let res;
  try {
    res = await send();
  } catch {
    if (signal?.aborted) throw new ResearchError('aborted');
    helperDown();
    // asked for again only where a second time does no harm: reading, or writing down a recording (repeat)
    if (repeat && await helperReady(settings)) {
      try { res = await send(); } catch { if (signal?.aborted) throw new ResearchError('aborted'); helperDown(); }
    }
    if (!res) throw new ResearchError('helper', { detail: 'unreachable' });
  }
  if (!res.ok) throw await ownError(res, 'helper');
  return res;
}

// The web through SearXNG in the Mac helper (0.14.4 part 2), without a profile anywhere: { results: [{ title, url,
// content, engines, published }], suggestions, unresponsive }. canWebSearch() once the helper said it has SearXNG.
export const canWebSearch = () => helper.ok === true && !!helper.info?.search;
export async function webSearch(q, { signal, page = 1, settings = researchSettings() } = {}) {
  const res = await helperFetch(`/search?q=${encodeURIComponent(String(q || '').slice(0, 400))}&page=${page}`, { signal, settings });
  const data = await res.json();
  return {
    // 0.37.4: an engine of SearXNG gave links of its own ("http:///go/v1/…", no host); they were all "blocked"
    results: (data.results || []).filter((r) => { try { return /^https?:$/.test(new URL(r.url).protocol) && new URL(r.url).hostname.includes('.'); } catch { return false; } }),
    suggestions: data.suggestions || [], unresponsive: data.unresponsive || [],
  };
}

// A page as Chromium on your Mac shows it after its scripts ran (0.14.4): { bytes, finalUrl, contentType, via: 'render' }.
// Needs the Mac helper; for pages that build their text with JavaScript (the reader and going through ask by themselves).
export async function renderPage(url, { signal, settings = researchSettings() } = {}) {
  if (!(await helperReady(settings))) throw new ResearchError(hasHelper(settings) ? 'helper' : 'no-helper', { detail: 'unreachable' });
  const t = timed(signal, PAGE_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(`${helperBase(settings)}/render?url=${encodeURIComponent(url)}`, { headers: helperHeaders(settings), signal: t.signal, credentials: 'omit', cache: 'no-store', ...spaceOpt(helperBase(settings)) });
    } catch {
      if (t.signal.aborted) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
      helperDown();
      throw new ResearchError('helper', { detail: 'unreachable' });
    }
    if (!res.headers.get('X-Final-URL')) throw await ownError(res, 'helper');
    if (res.status === 404 || res.status === 410) throw new ResearchError('not-found', { status: res.status });
    if (res.status === 429) throw new ResearchError('rate', { status: 429 });
    if (res.status === 401 || res.status === 402 || res.status === 403) throw new ResearchError('blocked', { status: res.status });
    if (!res.ok) throw new ResearchError('http', { status: res.status });
    return { bytes: new Uint8Array(await res.arrayBuffer()), finalUrl: res.headers.get('X-Final-URL'), contentType: 'text/html; charset=utf-8', via: 'render', savedAs: '', sha1: '' };
  } catch (e) {
    if (t.signal.aborted && !(e instanceof ResearchError)) throw t.signal.reason instanceof ResearchError ? t.signal.reason : new ResearchError('aborted');
    if (e instanceof ResearchError) throw e;
    throw new ResearchError('network');
  } finally {
    t.done();
  }
}

// A page that builds its text with JavaScript: little text, but scripts. Then the helper shows it as Chromium does.
export function wantsRender(html, markdown) {
  const plain = String(markdown || '').replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, '').replace(/[#*_>`\-\s]+/g, ' ').trim();
  return plain.length < 200 && /<script[\s>]/i.test(String(html || ''));
}

// ------------------------------------------------------------------ searching
// Starts a search. onUpdate({ query, works, status, finished }) runs after every answer; status per source:
// { state: 'busy'|'ok'|'none'|'skip'|'error', n, error }. Returns { query, cancel(), done }.
export function startSearch(raw, { onUpdate, only } = {}) {
  const query = parseQuery(raw);
  const settings = researchSettings();
  const ctrl = new AbortController();
  // 0.56.1: a source that does not answer held the whole search for 75 seconds; enough() goes on without it
  const late = new AbortController();
  ctrl.signal.addEventListener('abort', () => late.abort(), { once: true });
  const records = [];
  const status = {};
  let works = [];
  let finished = false;
  let versions = null;   // { key, state: 'busy' | 'done', added, failed } for a DOI, an arXiv id or a PMID
  const emit = () => onUpdate?.({ query, works, status: { ...status }, finished, versions });
  const active = SOURCES.filter((s) => (only ? only.includes(s.id) : sourceOn(s.id, settings)));
  for (const s of SOURCES) status[s.id] = active.includes(s) ? { state: 'busy', n: 0 } : { state: 'off', n: 0 };

  const runOne = async (src) => {
    const reqs = src.requests(query, settings, src.id === 'doab' ? 10 : LIMIT);
    if (!reqs.length) { status[src.id] = { state: 'skip', n: 0 }; return; }
    if (blocked.has(src.id) && !(await helperReady(settings))) { status[src.id] = { state: 'error', n: 0, error: 'blocked', status: 403 }; return; }
    try {
      let n = 0;
      if (src.find) {
        const found = await src.find(query, (req) => getFor(src, req, { settings, signal: late.signal }), LIMIT);
        n = found.length;
        records.push(...found);
      } else for (const req of reqs) {
        const data = await getFor(src, req, { settings, signal: late.signal });
        const found = readRecords(src, data, req);
        n += found.length;
        records.push(...found);
      }
      status[src.id] = { state: n ? 'ok' : 'none', n };
      works = mergeRecords(records);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      if (e instanceof ResearchError && e.code === 'blocked') blocked.add(src.id);
      if (late.signal.aborted) { status[src.id] = { state: 'error', n: 0, error: 'timeout', status: 0 }; emit(); return; }
      status[src.id] = { state: 'error', n: 0, error: e instanceof ResearchError ? e.code : 'network', status: e.status || 0 };
    }
    emit();
  };

  const done = (async () => {
    await null;   // the caller has its handle before the first report
    emit();
    await Promise.all(active.map(runOne));
    if (ctrl.signal.aborted) return { query, works, status };
    // A DOI, an arXiv id or a PMID: look for the other versions of what it names.
    if (query.kind !== 'text' && works.length) {
      const main = works.find((w) => w.ids[query.kind] === query.value || (query.kind === 'isbn' && w.ids.isbn?.includes(query.value))) || works[0];
      versions = { key: main.key, state: 'busy' };
      emit();
      const r = await findVersions(main, {
        signal: ctrl.signal,
        settings,
        onUpdate: (w) => { works = works.map((x) => (x.key === main.key ? w : x)); emit(); },
      });
      versions = { key: main.key, state: 'done', added: r.added, failed: r.failed };
    }
    finished = true;
    emit();
    return { query, works, status };
  })();
  return { query, cancel: () => ctrl.abort(), enough: () => late.abort(), done };
}

// Looks for more versions of one work by its title (an arXiv preprint of a paid article, the published version of
// a preprint, a copy in PubMed Central). onUpdate(work) runs when a source added something; resolves to the work
// and how many versions came in.
export async function findVersions(work, { onUpdate, signal, settings = researchSettings() } = {}) {
  let current = work;
  let added = 0;
  const failed = [];
  const home = await helperReady(settings);
  await Promise.all(SOURCES.filter((s) => sourceOn(s.id, settings) && s.versionRequests && (home || !blocked.has(s.id))).map(async (src) => {
    for (const req of src.versionRequests(current, settings)) {
      try {
        const data = await getFor(src, req, { settings, signal });
        const r = absorb(current, readRecords(src, data, req));
        if (r.added || r.work !== current) {
          current = r.work;
          added += r.added;
          onUpdate?.(current);
        }
      } catch (e) {
        if (signal?.aborted) return;
        failed.push({ source: src.id, error: e instanceof ResearchError ? e.code : 'network' });
      }
    }
  }));
  return { work: current, added, failed };
}

// ------------------------------------------------------------------ the nLab (0.51.0)
const askNlab = (signal) => (req) => getFor(sourceById('nlab'), req, { signal });
export const nlabPages = (q, { signal, limit = 5 } = {}) => sourceById('nlab').find({ kind: 'text', value: q }, askNlab(signal), limit);
// Its full text: only on a press of yours, see nlab.js.
export const searchNlabText = (q, { signal } = {}) => nlabFullText(q, askNlab(signal));

// ------------------------------------------------------------------ settings test
// One line per check: { id, status: 'ok'|'warn'|'fail'|'info', key, vars }. onLine(lines) after every answer.
// only: 'helper' checks just the Mac helper (its own settings page since 0.25.0).
export async function testResearch(onLine, { only = '' } = {}) {
  const s = researchSettings();
  const lines = [];
  const set = (id, status, key, vars = {}) => {
    const i = lines.findIndex((l) => l.id === id);
    const line = { id, status, key, vars };
    if (i >= 0) lines[i] = line; else lines.push(line);
    onLine?.([...lines]);
  };
  const checks = [];
  if (hasHelper(s)) {
    set('helper', 'busy', 'research.test.busy', { name: 'Mac helper' });
    checks.push((async () => {
      await helperReady(s, { fresh: true });
      const st = helperState();
      if (st.ok) set('helper', 'ok', st.info.render ? 'research.test.helper' : 'research.test.helperNoRender', { version: st.info.version || '?', folder: st.info.pdfDir || '', n: st.info.inbox || 0 });
      else if (st.info?.network === 'denied') set('helper', 'fail', st.info.space === 'loopback' ? 'research.test.helperLoopbackDenied' : 'research.test.helperLocalDenied', { origin: location.origin });
      else if (st.info?.network === 'prompt') set('helper', 'warn', 'research.test.helperAsk');
      else if (st.info?.status === 401) set('helper', 'fail', 'research.test.helperToken');
      else if (st.info?.error === 'origin-not-allowed') set('helper', 'fail', 'research.test.helperOrigin', { origin: location.origin });
      else if (st.info) set('helper', 'fail', 'research.test.workerError', { status: st.info.status });
      else set('helper', 'fail', `research.test.helper.${st.why}${addressSpace(s.helper) === 'loopback' ? '.here' : ''}`, { url: `${s.helper}/ping` });
    })());
    await checks[0];   // the sources below then know whether the helper answers
  }
  if (only === 'helper') {
    if (!hasHelper(s)) set('helper', 'info', 'research.test.noHelper');
    return lines;
  }
  set('worker', hasWorker(s) ? 'busy' : 'info', hasWorker(s) ? 'research.test.busy' : 'research.test.noWorker', { name: 'Fetcher' });
  if (hasWorker(s)) {
    checks.push((async () => {
      try {
        const res = await fetch(`${s.worker}/ping`, { headers: { 'X-Toollib-Token': s.token }, credentials: 'omit', cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.ok) set('worker', 'ok', 'research.test.worker', { version: body.version || '?' });
        else if (res.status === 401) set('worker', 'fail', 'research.test.workerToken');
        else if (body.error === 'origin-not-allowed') set('worker', 'fail', 'research.test.workerOrigin', { origin: location.origin });
        else set('worker', 'fail', 'research.test.workerError', { status: res.status });
      } catch {
        set('worker', 'fail', 'research.test.workerUnreachable');
      }
    })());
  }
  // the key for the fuel prices: loaded here only, fuel.js itself needs this file
  set('tank', 'busy', 'research.test.busy', { name: 'Tankerkönig' });
  checks.push((async () => {
    const { testFuelKey } = await import('./fuel.js');
    const { code, secs } = await testFuelKey();
    const [status, key] = { ok: ['ok', 'ok'], none: ['info', 'none'], format: ['fail', 'format'], badkey: ['fail', 'bad'], wait: ['warn', 'wait'] }[code] || ['warn', 'away'];
    set('tank', status, `research.test.tank.${key}`, { n: secs });
  })().catch(() => set('tank', 'warn', 'research.test.tank.away')));
  const learnOff = loadPref('learn.off', []);
  const probe = (id, req, ok, extra) => {
    const own = LEARN_ONLY.find((x) => x.id === id);
    const src = own || sourceById(id);
    if (own ? learnOff.includes(id) : !sourceOn(id, s)) return;
    set(id, 'busy', 'research.test.busy', { name: src.name });
    checks.push((async () => {
      try {
        await getFor(src, req, { settings: s, fresh: true });
        blocked.delete(id);
        set(id, 'ok', ok, { name: src.name, ...extra });
      } catch (e) {
        const code = e instanceof ResearchError ? e.code : 'network';
        if (code === 'blocked') blocked.add(id);
        set(id, code === 'no-worker' ? 'info' : code === 'rate' ? 'warn' : 'fail', `research.err.${code}`, { name: src.name, id, status: e.status || '' });
      }
    })());
  };
  probe('openalex', { url: `https://api.openalex.org/works/W2741809807?select=id${s.openalexKey ? `&api_key=${encodeURIComponent(s.openalexKey)}` : ''}`, as: 'json', one: true }, s.openalexKey ? 'research.test.keyOk' : 'research.test.noKey');
  probe('crossref', { url: 'https://api.crossref.org/works?rows=0', as: 'json' }, 'research.test.ok');
  probe('arxiv', { url: 'https://export.arxiv.org/api/query?id_list=1810.04414&max_results=1', as: 'text' }, 'research.test.ok');
  probe('s2', { url: 'https://api.semanticscholar.org/graph/v1/paper/search?query=bosonization&limit=1&fields=title', as: 'json', headers: s.s2Key ? { 'x-api-key': s.s2Key } : {} }, s.s2Key ? 'research.test.keyOk' : 'research.test.ok');
  probe('europepmc', { url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=nursing&format=json&pageSize=1', as: 'json' }, 'research.test.ok');
  probe('inspire', { url: 'https://inspirehep.net/api/literature?q=a%20coleman&size=1&fields=titles', as: 'json' }, 'research.test.ok');
  probe('doaj', { url: 'https://doaj.org/api/search/articles/physics?pageSize=1', as: 'json' }, 'research.test.ok');
  probe('doab', { url: 'https://directory.doabooks.org/rest/search?query=physics&expand=metadata&limit=1', as: 'json' }, 'research.test.ok');
  probe('nlab', { url: NLAB_TEST, as: 'text' }, 'research.test.ok');
  probe('dnb', { url: 'https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&recordSchema=oai_dc&maximumRecords=1&query=TIT%3DPhysik', as: 'text' }, 'research.test.ok');
  probe('physicsse', { url: 'https://api.stackexchange.com/2.3/info?site=physics', as: 'json' }, 'research.test.ok');
  probe('oersi', { url: 'https://oersi.org/api/search/oer_data/_search?q=physik&size=1&_source_includes=name', as: 'json' }, 'research.test.ok');
  probe('openstax', { url: 'https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title&limit=1', as: 'json' }, 'research.test.ok');
  await Promise.all(checks);
  return lines;
}
