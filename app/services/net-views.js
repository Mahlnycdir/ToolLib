// Views of the network (0.39.1, ENTE: "ich will ja eine manuelle Ansicht für jeden Purpose"): a view is a name and
// the settings of the picture (which collections, kinds, areas and links, around which node, colours and planes).
// All views live in one small file of the knowledge, net/views.json, so they come along to every device with the sync.
//   loadViews()               → [{ id, name, state }]
//   saveView(name, state)     a new view, or the one with that name again
//   deleteView(id)
import { KNOWLEDGE, exists, readText, writeFile } from './storage.js';
import { noteChange } from './sync.js';
import { slugify } from './nodes.js';

const FILE = 'net/views.json';
// the settings a view keeps (nothing of the device: no positions, no zoom)
const KEYS = ['mode', 'focus', 'depth', 'kinds', 'hideTypes', 'hideAreas', 'hideCols', 'project', 'colourBy', 'lonely', 'planes'];
const pick = (state) => Object.fromEntries(KEYS.filter((k) => state[k] !== undefined).map((k) => [k, Array.isArray(state[k]) ? [...state[k]].map(String) : state[k]]));

export async function loadViews() {
  try {
    const list = JSON.parse(await readText(`${KNOWLEDGE}/${FILE}`));
    return (Array.isArray(list) ? list : []).filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string' && v.state && typeof v.state === 'object')
      .map((v) => ({ id: v.id, name: v.name.slice(0, 60), state: pick(v.state) }));
  } catch { return []; }
}

async function store(list) {
  const had = await exists(`${KNOWLEDGE}/${FILE}`);
  await writeFile(`${KNOWLEDGE}/${FILE}`, `${JSON.stringify(list, null, 2)}\n`);
  await noteChange(FILE, had ? 'edited' : 'added');
}

export async function saveView(name, state) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) throw new Error('no-name');
  const list = await loadViews();
  const same = list.find((v) => v.name.toLowerCase() === n.toLowerCase());
  const view = { id: same?.id || `${slugify(n) || 'view'}-${Date.now().toString(36)}`, name: n, state: pick(state) };
  await store(same ? list.map((v) => (v.id === same.id ? view : v)) : [...list, view]);
  return view;
}

export async function deleteView(id) {
  const list = await loadViews();
  await store(list.filter((v) => v.id !== id));
}
