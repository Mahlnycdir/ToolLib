// Settings that stay on this device. Every key gets the prefix "toollib." so Kobra's keys stay apart.
const PREFIX = 'toollib.';

export function loadPref(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function savePref(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // private mode or storage full: the setting just won't survive a reload
  }
}

export function removePref(key) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // nothing stored
  }
}

// ------------------------------------------------------------------ defaults (0.44.2)
// Everything you switch somewhere (how a view looks, how search and Loom behave) is kept, and can go back to how it
// came: Settings › General › Defaults lists these settings, shows which ones you changed and resets them one by one
// or all at once. Only view and behaviour settings are here: no tokens, no data, nothing from your knowledge.
// [key, default, group]; a reset removes the key, so the code falls back to its own default (the same value).
export const DEFAULTS = [
  ['search.scope', [], 'search'],
  ['editor.fontSize', 16, 'write'], ['editor.mode', 'split', 'write'], ['editor.lists', true, 'write'], ['editor.brackets', true, 'write'],
  ['editor.shorthand', true, 'write'], ['editor.spellcheck', true, 'write'],
  ['reader.size', 'm', 'read'], ['cheatsheet.show', 'all', 'read'], ['shelf.tab', 'all', 'read'],
  ['library.src.style', 'physics', 'read'], ['library.src.sort', 'text', 'read'], ['library.src.filter', 'all', 'read'],
  ['research.mode', 'learn', 'research'], ['research.sort', 'relevance', 'research'], ['research.kind', 'all', 'research'], ['research.onlyFree', false, 'research'],
  ['loom.live', true, 'loom'], ['loom.autoSend', true, 'loom'], ['loom.instant', true, 'loom'], ['loom.punct', true, 'loom'], ['loom.suggest', 'quiet', 'loom'], ['loom.attach', true, 'loom'], ['loom.aloud', false, 'loom'],
  ['net.maxNodes', 400, 'net'], ['net.maxDepth', 4, 'net'], ['net.spin', false, 'net'],
  ['appearance', 'dark', 'look'], ['look.motion', true, 'look'],
  ['sync.auto', true, 'sync'],
  ['grow.minutes', 25, 'focus'], ['grow.strict', true, 'focus'],
];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// the settings you changed: [{ key, value, def, group }]
export function changedDefaults() {
  const out = [];
  for (const [key, def, group] of DEFAULTS) {
    let raw = null;
    try { raw = localStorage.getItem(PREFIX + key); } catch { raw = null; }
    if (raw == null) continue;
    let value;
    try { value = JSON.parse(raw); } catch { value = raw; }
    if (!same(value, def)) out.push({ key, value, def, group });
  }
  return out;
}
export const resetDefault = (key) => { if (DEFAULTS.some(([k]) => k === key)) removePref(key); };
export const resetAllDefaults = () => { for (const [key] of DEFAULTS) removePref(key); };
