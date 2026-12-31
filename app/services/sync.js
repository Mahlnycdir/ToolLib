// Sync service: brings the private knowledge repository onto this device and back.
// Built from Kobra's GitService (git.js). One button does everything: save the changes made on this device,
// fetch from GitHub, combine both sides and upload. When the same file changed here and on GitHub and the
// changes cannot be combined (merge.js), both versions stay: GitHub's at the original path, this device's
// next to it as "<name>.conflict-<device>-<date>.md". You decide which one stays.
import { git, http } from '../../vendor/git.js';
import { mergeFile } from './merge.js';
import { fs, KNOWLEDGE, drop, exists, flush, inLine, listTree, put, readBytes, requestPersist, rmrf, writeFile } from './storage.js';
import { loadPref, savePref } from './prefs.js';
import { t } from '../i18n/i18n.js';

const dir = KNOWLEDGE;

// ------------------------------------------------------------------ settings
export function syncSettings() {
  return {
    repo: loadPref('sync.repo', ''),
    branch: loadPref('sync.branch', ''),
    token: loadPref('sync.token', ''),
    proxy: loadPref('sync.proxy', ''),
    name: loadPref('sync.name', ''),
    email: loadPref('sync.email', ''),
    device: loadPref('sync.device', '') || defaultDevice(),
  };
}

export function saveSyncSetting(key, value) {
  savePref(`sync.${key}`, String(value ?? '').trim());
  emit();
}

export function defaultDevice() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Browser';
}

// "ente/knowledge", "github.com/ente/knowledge" and the address of the GitHub page all become
// https://github.com/ente/knowledge.git; other full addresses stay as they are.
export function repoUrl(repo = syncSettings().repo) {
  const r = String(repo || '').trim().replace(/\/+$/, '');
  const gh = r.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i);
  if (gh) return `https://github.com/${gh[1]}/${gh[2]}.git`;
  if (/^[\w.-]+\/[\w.-]+$/.test(r)) return `https://github.com/${r.replace(/\.git$/, '')}.git`;
  if (/^https?:\/\/\S+$/.test(r)) return r;
  return '';
}

// { owner, name } for repositories on github.com, otherwise null.
export function githubRepo(url = repoUrl()) {
  const m = String(url).match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)\.git$/);
  return m ? { owner: m[1], name: m[2] } : null;
}

export const isConfigured = () => !!repoUrl();

// Kobra keeps its settings on the same address with the prefix "kobra.". The installed apps on the iPhone
// each have their own storage, so this only finds something in the browser.
export function kobraSettings() {
  const read = (k) => {
    try { const v = localStorage.getItem(`kobra.git.${k}`); return v ? String(JSON.parse(v)) : ''; } catch { return ''; }
  };
  return { proxy: read('proxy'), name: read('name'), email: read('email') };
}

// ------------------------------------------------------------------ state
const state = { busy: false, phase: '', percent: null, error: '', last: loadPref('sync.last', null), pending: 0 };
const listeners = new Set();

export const syncState = () => ({ ...state, configured: isConfigured() });

export function onSyncChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  const s = syncState();
  for (const fn of listeners) fn(s);
}

function setPhase(phase, loaded, total) {
  const percent = total ? Math.min(100, Math.round((loaded / total) * 100)) : null;
  if (phase === state.phase && percent === state.percent) return;
  state.phase = phase;
  state.percent = percent;
  emit();
}

// Text for the current step, e.g. "Receiving objects 45 %".
export function phaseText(s = state) {
  if (!s.phase) return '';
  const key = `sync.phase.${s.phase.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  const label = t(key) === key ? s.phase : t(key);
  return s.percent == null ? label : `${label} ${s.percent} %`;
}

export class SyncError extends Error {
  constructor(code) {
    super(code);
    this.syncCode = code;
  }
}

export function explainSyncError(e) {
  if (e?.syncCode) return t(`sync.err.${e.syncCode}`);
  const s = syncSettings();
  const m = `${e?.code || ''} ${e?.message || e}`;
  if (!navigator.onLine) return t('sync.err.offline');
  if (/UserCanceledError|HttpError.*\b40[13]\b|\b401\b|\b403\b/.test(m)) return t(s.token ? 'sync.err.auth' : 'sync.err.noToken');
  if (/Failed to fetch|NetworkError|Load failed|CORS|network connection/i.test(m)) {
    if (s.proxy) return t('sync.err.proxy');
    return /github\.com/.test(repoUrl(s.repo)) ? t('sync.err.noProxy') : t('sync.err.network');
  }
  if (/\b404\b/.test(m)) return t('sync.err.notFound');
  if (/PushRejected|fast-forward/i.test(m)) return t('sync.err.pushRejected');
  if (/NotFoundError/.test(m)) return t('sync.err.branch');
  return m.trim().split('\n')[0];
}

// ------------------------------------------------------------------ git options
function remoteOpts(s) {
  const o = { http, onProgress: (p) => setPhase(p.phase, p.loaded, p.total) };
  if (s.proxy) o.corsProxy = s.proxy.replace(/\/+$/, '');
  // The token goes along with every request. For a private repository GitHub may answer "not found"
  // to a request without credentials instead of asking for them, so waiting for onAuth is not enough.
  if (s.token) o.headers = { Authorization: `Basic ${btoa(`x-access-token:${s.token}`)}` };
  o.onAuth = () => (s.token ? { username: 'x-access-token', password: s.token } : { cancel: true });
  o.onAuthFailure = () => ({ cancel: true });
  return o;
}

const author = (s) => ({ name: s.name || `Toollib (${s.device})`, email: s.email || 'toollib@example.invalid' });

// ------------------------------------------------------------------ sync
let running = null;
let after = null;   // the one sync that waits behind it

// Two windows of the app share one local copy: only one may sync at a time (Web Locks, Safari 15.4+).
// A sync that starts by itself (auto) gives way; one you start waits its turn.
// While one runs here, no second one starts. One you ask for then lines up behind it, once for everyone who asks: what
// changed in the meantime goes up together. It does not run at all when the first one already took everything.
export function syncKnowledge({ auto = false } = {}) {
  if (!running) {
    const go = () => run();
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    running = (locks
      ? locks.request('toollib-sync', { ifAvailable: auto }, (lock) => (lock ? go() : { skipped: true }))
      : go()
    ).finally(() => { running = null; });
    return running;
  }
  if (auto) return running;
  after ??= running.finally(() => { after = null; }).then((r) => (r?.skipped || changesWait() ? syncKnowledge() : r));
  return after;
}

// Resolves as soon as no window of the app is syncing.
export async function syncFree() {
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (locks) await locks.request('toollib-sync', () => {});
}

export const isSyncing = () => !!running;

// A cheap look at GitHub (0.44.0): only the newest commit of the branch (one small request, no files). True when
// GitHub has something this device does not have yet. Sync by itself asks this every minute and syncs only then,
// so other devices' notes arrive soon without a whole sync each time.
export async function remoteHasNews() {
  const s = syncSettings();
  const url = repoUrl(s.repo);
  if (!url || !navigator.onLine || !(await exists(`${dir}/.git`))) return false;
  const branch = (await git.currentBranch({ fs, dir })) || s.branch || 'main';
  const { onProgress, ...o } = remoteOpts(s);
  const refs = await git.listServerRefs({ ...o, url, prefix: `refs/heads/${branch}`, protocolVersion: 1 });
  const remote = refs.find((r) => r.ref === `refs/heads/${branch}`)?.oid;
  if (!remote) return false;
  const at = async (ref) => { try { return await git.resolveRef({ fs, dir, ref }); } catch { return null; } };
  return remote !== (await at(`refs/heads/${branch}`)) && remote !== (await at(`refs/remotes/origin/${branch}`));
}

async function run() {
  const s = syncSettings();
  const url = repoUrl(s.repo);
  state.busy = true;
  state.error = '';
  setPhase('start');
  const cache = {};
  try {
    if (!url) throw new SyncError('notConfigured');
    if (!navigator.onLine) throw new SyncError('offline');
    const noted = loadPref('sync.notes', {});
    const marked = loadPref('sync.marks', {});
    const result = (await exists(`${dir}/.git`)) ? await update(s, url, cache) : await cloneRepo(s, url, cache);
    // Everything noted before this sync is on GitHub now; a change made while it ran waits for the next one.
    const notes = loadPref('sync.notes', {});
    const marks = loadPref('sync.marks', {});
    for (const [p, what] of Object.entries(noted)) if (notes[p] === what && marks[p] === marked[p]) delete notes[p];
    for (const p of Object.keys(marks)) if (!notes[p]) delete marks[p];
    savePref('sync.notes', notes);
    savePref('sync.marks', marks);
    const stats = await knowledgeStats();
    state.last = {
      time: Date.now(),
      kind: result.kind,
      head: stats?.head || '',
      nodes: stats?.total || 0,
      uploaded: result.uploaded || 0,
      conflicts: result.conflicts || [],
      kept: result.kept || [],
      // what came from elsewhere; a long list counts as "everything" (null), like a first copy
      incoming: Array.isArray(result.incoming) && result.incoming.length <= 300 ? result.incoming : null,
    };
    savePref('sync.last', { ...state.last, incoming: undefined });
    requestPersist();
    return state.last;
  } catch (e) {
    console.warn('Sync failed', e);
    state.error = explainSyncError(e);
    throw e;
  } finally {
    state.busy = false;
    state.phase = '';
    state.percent = null;
    try { state.pending = await pendingChanges(); } catch { /* keep the old number */ }
    emit();
  }
}

// ------------------------------------------------------------------ changes made in Toollib
// What changed on this device and why, e.g. { "nodes/snippets/py-for-in.md": "verified" }. The next sync
// names it in the commit message ("Sync from Mac: verified py-for-in"), so GitHub's history stays readable.
// Parts of the app that want to know about every change (0.15.0: what is new joins the project in focus).
const changeListeners = new Set();
export function onNoteChange(fn) { changeListeners.add(fn); return () => changeListeners.delete(fn); }
const tellChange = (entries) => { for (const fn of changeListeners) { try { fn(entries); } catch (e) { console.warn(e); } } };

// Every change gives its file a new mark. A sync compares the marks from its start and its end: a file with another mark
// was changed meanwhile, and its note stays for the next sync. In localStorage, so it also counts for a change made in
// another window than the one that syncs.
function mark(paths) {
  const marks = loadPref('sync.marks', {});
  for (const p of paths) marks[p] = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  savePref('sync.marks', marks);
}

// Is there a change no finished sync has taken along? pending alone can miss one: a tick made in the second in which a
// sync ends leaves the file as long as it was, and git then sees no difference.
export const changesWait = () => Object.keys(loadPref('sync.notes', {})).length > 0;

export function noteChange(path, what) {
  mark([path]);
  const notes = loadPref('sync.notes', {});
  const before = notes[path];
  if (before === 'added' && what === 'removed') delete notes[path];   // it never reached GitHub
  else notes[path] = before === 'added' && what === 'edited' ? 'added' : what;
  savePref('sync.notes', notes);
  tellChange([[path, what]]);
  return refreshPending();
}

// Several changes at once (0.14.3: a run through a website writes many clips), with one look at the status afterwards.
export function noteChanges(entries) {
  mark(entries.map(([path]) => path));
  const notes = loadPref('sync.notes', {});
  for (const [path, what] of entries) {
    const before = notes[path];
    if (before === 'added' && what === 'removed') delete notes[path];
    else notes[path] = before === 'added' && what === 'edited' ? 'added' : what;
  }
  savePref('sync.notes', notes);
  tellChange(entries);
  return refreshPending();
}

// Number of changes on this device that GitHub does not have yet, for the status bar.
export async function refreshPending() {
  try { state.pending = await pendingChanges(); } catch { state.pending = 0; }
  emit();
  return state.pending;
}

function describeChanges(paths) {
  const notes = loadPref('sync.notes', {});
  const byWhat = new Map();
  for (const p of paths) {
    if (!notes[p]) continue;
    const slug = p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '');
    byWhat.set(notes[p], [...(byWhat.get(notes[p]) || []), slug]);
  }
  const parts = [...byWhat].map(([what, slugs]) => [what, slugs.sort()]).map(([what, slugs]) => `${what}${what.startsWith('decided ') ? ':' : ''} ${slugs.length > 5 ? `${slugs.slice(0, 5).join(', ')} and ${slugs.length - 5} more` : slugs.join(', ')}`);
  return parts.join('; ');
}

async function cloneRepo(s, url, cache) {
  await rmrf(dir); // leftovers of an interrupted first sync
  const opts = { fs, dir, url, singleBranch: true, cache, ...remoteOpts(s) };
  if (s.branch) opts.ref = s.branch;
  try {
    await git.clone(opts);
  } catch (e) {
    await rmrf(dir);
    throw e;
  }
  await flush();
  return { kind: 'cloned' };
}

async function update(s, url, cache) {
  // The address in the settings wins over the one stored in the local copy.
  const origin = (await git.listRemotes({ fs, dir })).find((r) => r.remote === 'origin');
  if (!origin || origin.url !== url) await git.addRemote({ fs, dir, remote: 'origin', url, force: true });
  const branch = (await git.currentBranch({ fs, dir })) || s.branch || 'main';

  let uploaded = await commitChanges(s, `Sync from ${s.device}`, cache);
  let kind = 'upToDate';
  const conflicts = [];
  const kept = [];
  // the files that came from elsewhere (0.31.0): the open view is drawn again only when one of them is its own
  let incoming = [];

  // A second device may upload between our fetch and our push; then fetch and combine once more.
  for (let attempt = 0; attempt < 3; attempt++) {
    setPhase('fetch');
    await git.fetch({ fs, dir, remote: 'origin', ref: branch, singleBranch: true, tags: false, cache, ...remoteOpts(s) });
    // Something may have been written while the fetch ran; it must be in a commit before files are replaced.
    uploaded += await commitChanges(s, `Sync from ${s.device}`, cache);
    const local = await git.resolveRef({ fs, dir, ref: `refs/heads/${branch}` });
    let remote = null;
    try { remote = await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${branch}` }); } catch { /* branch not on GitHub yet */ }

    if (remote === local) break;
    if (remote) {
      const [base] = await git.findMergeBase({ fs, dir, oids: [local, remote], cache });
      if (!base) throw new SyncError('unrelated');
      if (base === local) { // only GitHub has news
        const news = await changedFiles(local, remote, cache);
        incoming = [...news.keys()];
        const copies = await moveTo(s, branch, remote, news, cache);
        conflicts.push(...copies);
        incoming.push(...copies.map((c) => c.copy));
        kind = 'pulled';
        break;
      }
      if (base !== remote) { // both sides have news
        const r = await combine(s, branch, base, local, remote, cache);
        incoming.push(...r.theirs);
        conflicts.push(...r.conflicts);
        kept.push(...r.kept);
        uploaded += r.uploaded;
        kind = 'merged';
      }
    }
    setPhase('push');
    try {
      const res = await git.push({ fs, dir, remote: 'origin', ref: branch, cache, ...remoteOpts(s) });
      if (res && res.ok === false) throw new Error(res.error || 'PushRejected');
    } catch (e) {
      if (/PushRejected|fast-forward|GitPushError/i.test(`${e?.code} ${e?.message}`) && attempt < 2) continue;
      throw e;
    }
    if (kind === 'upToDate') kind = 'pushed';
    break;
  }
  return { kind, uploaded, conflicts, kept, incoming: [...new Set(incoming)] };
}

// Saves everything that changed on this device as one commit. Returns the number of changed files.
async function commitChanges(s, message, cache) {
  // A change of the same size in the same second as the last sync looks unchanged by its file stats ("racy git"):
  // what this device noted is looked at by its content (0.14.4.2: "pause" after "again" right after a sync).
  for (const [p, what] of Object.entries(loadPref('sync.notes', {}))) {
    if (what !== 'removed' && await exists(`${dir}/${p}`)) await git.add({ fs, dir, filepath: p, cache }).catch(() => {});
  }
  const matrix = await git.statusMatrix({ fs, dir, cache });
  const paths = [];
  for (const [filepath, head, work, stage] of matrix) {
    if (head === 1 && work === 1 && stage === 1) continue;
    if (work === 0) await git.remove({ fs, dir, filepath, cache });
    else await git.add({ fs, dir, filepath, cache });
    paths.push(filepath);
  }
  if (!paths.length) return 0;
  setPhase('commit');
  const what = describeChanges(paths);
  // The notes stay until the upload worked: when both sides changed, this commit is redone on top of GitHub's.
  await git.commit({ fs, dir, message: what ? `${message}${message.includes(':') ? ';' : ':'} ${what}` : message, author: author(s), cache });
  await flush();
  return paths.length;
}

// Brings the files in line with a newer commit and then points the branch at it. In this order an interrupted sync
// (the app closed, a write that fails) loses nothing: the branch still stands at this device's commit, and what had
// already arrived from GitHub counts as a change that both sides made alike. news: what differs (changedFiles).
// Returns the conflict copies it had to make (only when you wrote in the same lines while this ran).
async function moveTo(s, branch, oid, news, cache) {
  const copies = [];
  const stamp = timestamp();
  let n = 0;
  for (const [path, other] of removedFirst(news)) {
    setPhase('Updating workdir', ++n, news.size);
    const copy = await takeIn(s, path, news.was.get(path), other, other && await blob(other, cache), stamp, cache);
    if (copy) copies.push({ path, copy });
  }
  await flush();
  await git.writeRef({ fs, dir, ref: `refs/heads/${branch}`, value: oid, force: true });
  await stage(news.keys(), cache);
  await flush();
  return copies;
}

// a file that makes room for a folder of the same name goes first
const removedFirst = (files) => [...files].sort(([, a], [, b]) => (a ? 1 : 0) - (b ? 1 : 0));

// What stands in these files is what the next commit compares with.
async function stage(paths, cache) {
  const add = [];
  for (const path of paths) {
    if (await exists(`${dir}/${path}`)) add.push(path);
    else await git.remove({ fs, dir, filepath: path, cache });
  }
  if (add.length) await git.add({ fs, dir, filepath: add, cache });
}

// Puts one file from GitHub (or a merged one) in its place. known: the blob id of what this device's last commit holds,
// which the new version was made from (null: no file). A sync takes seconds, and you may have written in between: what
// you wrote since is merged into the new version and goes up with the next sync (0.49.1; before, it was written over).
// next: the new content, nextOid its blob id if it has one; next null: the file goes. Returns the name of a conflict
// copy when there was no safe way, otherwise ''.
function takeIn(s, path, known, nextOid, next, stamp, cache) {
  const target = `${dir}/${path}`;
  return inLine(target, async () => {
    const now = await exists(target) ? await readBytes(target).catch(() => null) : null;
    const nowOid = now && (await git.hashBlob({ object: now })).oid;
    if (nowOid && nowOid === nextOid) return '';
    if (!nowOid || nowOid === known) {
      if (next == null) await drop(target, { noFlush: true });
      else await put(target, next, { noFlush: true });
      return '';
    }
    if (next == null) return '';   // gone on GitHub, but you wrote in it just now: it stays
    const merged = mergeText(known ? await blob(known, cache) : null, now, typeof next === 'string' ? new TextEncoder().encode(next) : next, path);
    if (merged != null) { await put(target, merged, { noFlush: true }); return ''; }
    const copy = conflictName(path, s.device, stamp);
    await writeFile(`${dir}/${copy}`, now, { noFlush: true });   // the copy first, then GitHub's in its place
    await put(target, next, { noFlush: true });
    return copy;
  });
}

// Both sides changed since the common base. The files here already hold this device's changes; GitHub's are put in
// file by file, combined where both changed the same one. Only when all of them are written does the branch move on to
// GitHub's commit, and what differs from it becomes one new commit (0.49.0: before, the branch moved first, and a sync
// interrupted there lost this device's changes).
async function combine(s, branch, base, local, remote, cache) {
  setPhase('combine');
  const mine = await changedFiles(base, local, cache);
  const theirs = await changedFiles(base, remote, cache);
  const conflicts = [];
  const kept = [];
  const stamp = timestamp();
  const take = async (path, known, oid, next) => {
    const copy = await takeIn(s, path, known, oid, next, stamp, cache);
    if (copy && !conflicts.some((c) => c.copy === copy)) conflicts.push({ path, copy });
  };
  for (const [path, other] of removedFirst(theirs)) {
    const oid = mine.get(path);
    if (mine.has(path) && oid === other) continue;
    if (!mine.has(path) || !oid) { // untouched here, or deleted here but changed on GitHub: GitHub's version
      await take(path, mine.has(path) ? null : theirs.was.get(path), other, other && await blob(other, cache));
      continue;
    }
    if (!other) { kept.push(path); continue; } // deleted on GitHub but changed here: this device's version stays
    const ours = await blob(oid, cache);
    const github = await blob(other, cache);
    const merged = mergeText(await blobAt(base, path, cache), ours, github, path);
    if (merged != null) {
      await take(path, oid, null, merged);
      continue;
    }
    const copy = conflictName(path, s.device, stamp);
    await writeFile(`${dir}/${copy}`, ours, { noFlush: true });   // the copy first, then GitHub's in its place
    conflicts.push({ path, copy });
    await take(path, oid, other, github);
  }
  await flush();
  await git.writeRef({ fs, dir, ref: `refs/heads/${branch}`, value: remote, force: true });
  // what came from GitHub is staged as it is, so the commit below holds only this device's changes
  await stage(theirs.keys(), cache);
  const message = conflicts.length
    ? `Sync from ${s.device}: kept both versions of ${conflicts.length} file(s)`
    : `Sync from ${s.device}`;
  await commitChanges(s, message, cache);
  return { conflicts, kept, uploaded: mine.size, theirs: [...theirs.keys(), ...conflicts.map((c) => c.copy)] };
}

// Files that differ between two commits: path -> blob id in the second commit, or null if deleted there. The ids in the
// first commit are in .was (null: not there yet).
async function changedFiles(fromOid, toOid, cache) {
  const out = new Map();
  out.was = new Map();
  await git.walk({
    fs, dir, cache,
    trees: [git.TREE({ ref: fromOid }), git.TREE({ ref: toOid })],
    map: async (path, [a, b]) => {
      if (path === '.') return true;
      const ta = a ? await a.type() : null;
      const tb = b ? await b.type() : null;
      if (ta === 'tree' || tb === 'tree') {
        if (ta === 'blob') { out.set(path, null); out.was.set(path, await a.oid()); }
        if (tb === 'blob') { out.set(path, await b.oid()); out.was.set(path, null); }
        return true;
      }
      const oa = a ? await a.oid() : null;
      const ob = b ? await b.oid() : null;
      if (oa !== ob) { out.set(path, ob); out.was.set(path, oa); }
      return true;
    },
  });
  return out;
}

async function blob(oid, cache) {
  return (await git.readBlob({ fs, dir, oid, cache })).blob;
}

async function blobAt(commit, filepath, cache) {
  try { return (await git.readBlob({ fs, dir, oid: commit, filepath, cache })).blob; } catch { return null; }
}

// Combines both sides of one file (merge.js knows what is in it: steps, lists, rows, strokes). Returns the merged
// text, or null if there is no safe way or a file is not text; then both versions are kept.
function mergeText(base, ours, theirs, path) {
  const dec = new TextDecoder('utf-8', { fatal: true });
  try {
    return mergeFile(path, base ? dec.decode(base) : '', dec.decode(ours), dec.decode(theirs));
  } catch (e) {
    console.warn('merge', path, e);
    return null;
  }
}

export function conflictName(path, device, stamp) {
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const dev = device.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'device';
  return `${path.slice(0, slash + 1)}${stem}.conflict-${dev}-${stamp}${ext}`;
}

function timestamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// ------------------------------------------------------------------ connection test and local copy
// Checks step by step where a connection fails and returns a list of { status: 'ok'|'warn'|'fail', text }.
// For GitHub it first asks GitHub's REST API directly (it allows requests from any web page): is the token valid,
// does it see the repository, may it read contents? Then it talks Git through the proxy, for reading and writing.
export async function testConnection() {
  const s = syncSettings();
  const url = repoUrl(s.repo);
  if (!url) throw new SyncError('notConfigured');
  if (!navigator.onLine) throw new SyncError('offline');
  const out = [];
  const add = (status, key, vars) => out.push({ status, text: t(key, vars) });
  const gh = githubRepo(url);
  let apiSeesRepo = false;

  if (gh) {
    const repo = `${gh.owner}/${gh.name}`;
    if (!s.token) {
      add('fail', 'check.token.none');
    } else {
      const api = async (path) => {
        const res = await fetch(`https://api.github.com${path}`, {
          headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/vnd.github+json' },
          cache: 'no-store',
        });
        let body = null;
        try { body = await res.json(); } catch { /* no body */ }
        return { status: res.status, body };
      };
      let user = null;
      try { user = await api('/user'); } catch { add('warn', 'check.api.skip'); }
      if (user) try {
        if (user.status === 401) { add('fail', 'check.token.bad'); return out; }
        if (user.status === 200) add('ok', 'check.token.ok', { login: user.body?.login || '?' });
        const info = await api(`/repos/${repo}`);
        if (info.status !== 200) {
          add('fail', 'check.repo.missing', { repo });
          try {
            const list = await api('/user/repos?per_page=100&sort=updated');
            const names = Array.isArray(list.body) ? list.body.map((r) => r.full_name).slice(0, 12) : [];
            out.push({ status: 'info', text: names.length ? t('check.repo.sees', { list: names.join(', ') }) : t('check.repo.seesNone') });
          } catch { /* no list */ }
          return out;
        }
        apiSeesRepo = true;
        add('ok', 'check.repo.ok', { repo: info.body?.full_name || repo });
        if (info.body && info.body.private === false) add('warn', 'check.repo.public', { repo });
        const commits = await api(`/repos/${repo}/commits?per_page=1`);
        if (commits.status === 409) add('warn', 'check.contents.empty');
        else if (commits.status !== 200) { add('fail', 'check.contents.bad'); return out; }
        else add('ok', 'check.contents.ok');
      } catch {
        add('warn', 'check.api.skip');
      }
    }
  }

  // Git itself, through the proxy for GitHub.
  if (gh && !s.proxy) { add('fail', 'check.git.noProxy'); return out; }
  const opts = { url, ...remoteOpts(s) };
  let info;
  try {
    info = await git.getRemoteInfo(opts);
  } catch (e) {
    const m = `${e?.code || ''} ${e?.message || e}`;
    if (/Failed to fetch|NetworkError|Load failed|CORS|network connection/i.test(m)) add('fail', gh ? 'check.git.unreachable' : 'sync.err.network');
    else if (/\b404\b/.test(m)) add('fail', apiSeesRepo ? 'check.git.notFound' : 'sync.err.notFound');
    else if (/UserCanceledError|\b401\b|\b403\b/.test(m)) add('fail', s.token ? 'sync.err.auth' : 'sync.err.noToken');
    else out.push({ status: 'fail', text: m.trim().split('\n')[0] });
    return out;
  }
  const branches = Object.keys(info.refs?.heads || {});
  const branch = s.branch || (info.HEAD || '').replace(/^refs\/heads\//, '') || branches[0] || '?';
  if (s.branch && !branches.includes(s.branch)) add('fail', 'sync.err.branch');
  else add('ok', gh ? 'check.git.ok' : 'check.git.okDirect', { branch });
  try { await git.getRemoteInfo({ ...opts, forPush: true }); add('ok', 'check.write.ok'); } catch { add('warn', 'check.write.bad'); }
  return out;
}

export const hasLocalCopy = () => exists(`${dir}/.git`);

// Changes on this device that GitHub does not have yet.
export async function pendingChanges() {
  if (!(await hasLocalCopy())) return 0;
  let n = 0;
  for (const [, head, work, stage] of await git.statusMatrix({ fs, dir })) if (!(head === 1 && work === 1 && stage === 1)) n++;
  try {
    const branch = await git.currentBranch({ fs, dir });
    const local = await git.resolveRef({ fs, dir, ref: `refs/heads/${branch}` });
    const remote = await git.resolveRef({ fs, dir, ref: `refs/remotes/origin/${branch}` });
    if (local !== remote) {
      const [base] = await git.findMergeBase({ fs, dir, oids: [local, remote] });
      if (base !== local) n++;
    }
  } catch { /* nothing to compare */ }
  return n;
}

export async function removeLocalCopy() {
  if (running) throw new SyncError('busy');
  await rmrf(dir);
  state.last = null;
  state.error = '';
  state.pending = 0;
  savePref('sync.last', null);
  savePref('sync.notes', {});
  savePref('sync.marks', {});
  emit();
}

// Counts the Markdown files per folder: nodes/<folder> for nodes, otherwise the top folder.
export async function knowledgeStats() {
  if (!(await hasLocalCopy())) return null;
  const groups = new Map();
  const conflicts = [];
  let total = 0;
  for (const f of await listTree(dir)) {
    if (f.type !== 'file' || !f.path.endsWith('.md') || !f.path.includes('/')) continue;
    const parts = f.path.split('/');
    const group = parts[0] === 'nodes' && parts.length > 2 ? parts[1] : parts[0];
    groups.set(group, (groups.get(group) || 0) + 1);
    total++;
    if (f.path.includes('.conflict-')) conflicts.push(f.path);
  }
  let head = '';
  try { head = await git.resolveRef({ fs, dir, ref: 'HEAD' }); } catch { /* empty */ }
  return { total, groups: [...groups].sort((a, b) => a[0].localeCompare(b[0])), conflicts, head };
}
