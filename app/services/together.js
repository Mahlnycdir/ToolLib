// Going through a card together (0.55.1, "gemeinsam lernen auf Augenhöhe"): Loom takes a card and what comes before and
// after it (next-cards.js), asks what you think, and then shows what the card says. It gives no marks: the card may be
// wrong as well. Works without Claude; Claude can be asked to compare (loom-talk.js).
//
//   startLearn(chat, slug)   → the first card (slug) of the route
//   learning(chat)           → { route, i } while a round is on in this chat, else null
//   goLearn(chat, slug)      to that card of the route;  nextLearn(chat) → the slug after this one, or ''
//   endLearn(chat)           → how many cards you went through
//   questionFor(d, lang)     what Loom asks about a card: { key, args } for t()
//
// For Python readers: a small state machine kept in the prefs of this device.
import { loadPref, savePref, removePref } from './prefs.js';
import { nodeBySlug } from './search.js';
import { routeOf } from './next-cards.js';

const KEY = 'loom.learn';
const KEEP_MS = 12 * 3600 * 1000;   // tomorrow a new round begins, an old one does not catch your first sentence
export function learning(chat) {
  const s = loadPref(KEY, null);
  if (!s || s.chat !== chat || !Array.isArray(s.route) || Date.now() - Number(s.at) > KEEP_MS) return null;
  return nodeBySlug(s.route[s.i]) ? { route: s.route, i: s.i } : null;
}
const keep = (chat, route, i, top) => savePref(KEY, { chat, route, i, top, at: Date.now() });
export function startLearn(chat, slug) {
  const d = nodeBySlug(slug);
  if (!d) return '';
  const route = routeOf(d);
  keep(chat, route, 0, 0);
  return route[0];
}
export function goLearn(chat, slug) {
  const s = loadPref(KEY, null);
  const i = s?.chat === chat ? s.route.indexOf(slug) : -1;
  if (i < 0) return startLearn(chat, slug);
  keep(chat, s.route, i, Math.max(i, s.top || 0));
  return slug;
}
export function nextLearn(chat) { const s = learning(chat); return (s && s.route.slice(s.i + 1).find((x) => nodeBySlug(x))) || ''; }
export function endLearn(chat) { const s = loadPref(KEY, null); if (s?.chat !== chat) return 0; removePref(KEY); return (s.top || 0) + 1; }

export function questionFor(d, lang = 'en') {
  const p = (lang === 'de' && d.problems_de?.length ? d.problems_de : lang === 'de' ? [] : d.problems) || [];
  if (p.length) return { key: 'learn.q.problem', args: { p: p[0] } };
  if (d.type === 'definition' || d.type === 'term') return { key: 'learn.q.def', args: {} };
  return { key: 'learn.q.any', args: {} };
}
