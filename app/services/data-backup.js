// The data widgets of Heute in the settings file (0.60.0, ENTE 29.12.: every setting must be in the backup, "alles exakt wie
// vorher"). They live in start.md, which the sync carries; the backup takes them along too, with place and size.
//   readDataWidgets()             hands what is on Heute now to settings-file.js, before a file is written or compared
//   putDataWidgets(list, came)    writes them back; `came`: what a load brought, taken away again by "Undo"
//   finishDataWidgets()           on a device without knowledge yet the list waits here until the first sync is through
import { KNOWLEDGE, exists, flush } from './storage.js';
import { onSyncChange, syncState } from './sync.js';
import { loadPref, savePref } from './prefs.js';
import { START_DATA, setOutside } from './settings-file.js';
import { cleanConfig, isBlockId } from './widget-store.js';
import { loadStart, putStartBlocks } from './start-store.js';

const WAIT = 'start.data.waiting';
const clean = (list) => (Array.isArray(list) ? list : []).map((x) => ({ id: String(x?.id || ''), index: Number.isInteger(x?.index) ? x.index : 999, size: typeof x?.size === 'string' ? x.size : '', col: Number.isInteger(x?.col) ? x.col : null, cfg: cleanConfig(x?.cfg) }))
  .filter((x) => isBlockId(x.id) && x.cfg?.kind === 'data' && x.cfg.query).slice(0, 60);

export async function readDataWidgets() {
  const s = await loadStart();
  const list = clean([...s.blocks].filter(([, b]) => b.kind === 'data').map(([id, cfg]) => ({ id, index: s.widgets.indexOf(id), size: s.size[id] || '', col: s.col[id] ?? null, cfg })));
  setOutside(START_DATA, list.length ? list : undefined);
}
// the first copy from GitHub replaces the whole folder, so nothing is written before or while it comes
const ready = async () => !syncState().busy && (!syncState().configured || (await exists(`${KNOWLEDGE}/.git`)));
export async function putDataWidgets(list, came = []) {
  const want = clean(list);
  if (!(await ready())) { savePref(WAIT, { want, came }); return; }
  const stay = new Set(want.map((x) => x.id));
  await putStartBlocks(want, clean(came).map((x) => x.id).filter((id) => !stay.has(id)));
  await flush();
}
let watching = false;
export async function finishDataWidgets() {
  const w = loadPref(WAIT, null);
  if (!w) return;
  if (await ready()) { await putDataWidgets(w.want, w.came); savePref(WAIT, null); return; }   // cleared last: closed in between, it runs again
  if (watching) return;
  watching = true;
  const stop = onSyncChange(() => { if (syncState().busy) return; stop(); watching = false; finishDataWidgets().catch((e) => console.warn(e)); });
}
