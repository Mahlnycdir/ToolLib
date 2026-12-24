// Loom's roles (0.53.0, the idea of hub-gehirn.md: "Rollen statt Modellnamen"): the conversation asks a role, never a
// model. Who plays the role is decided here, so Claude (the next stage) and your own models later only have to
// register; nothing in the conversation changes for them.
//
//   guide    { text, place }                    → { intent, arg, target }        what you want (the Führer)
//   search   { question, lang, within, place }  → { found, query, outside }      the places in your knowledge
//   voice    { question, found, lang, place }   → { text }                       a sentence of its own about them; nobody
//                                                 plays it yet: without a voice Loom shows the places as they are
//
//   ask(role, request)      → the answer with `by: { provider, model }`, or null when nobody has one
//   registerProvider(p)     p = { id, model?: (role) => name, ready?: async (role) => bool, roles: { role: async fn } }
//                           0.54: `later: true` = takes long; the conversation answers at once and adds it when it comes
//   ask(role, request, id)  that provider, also when it is not the chosen one (you tapped "Claude fragen")
//   answersLater()          whether the chosen provider is such a one
//
// The order: the provider you chose (pref loom.model), then 'own' (loom-mind.js: your knowledge, no language model),
// which is always there, also offline. A provider that is not ready, fails or answers null is passed over.
// The rule of the plan: a provider only answers; it never writes into your knowledge. What a model wants to make has
// to come back as a proposal that you accept.
//
// For Python readers: like a dict of handlers per role with a fallback chain (try the first, else the next).
import { loadPref } from './prefs.js';
import { answerFrom, understand } from './loom-mind.js';

export const ROLES = ['guide', 'search', 'voice'];

const own = {
  id: 'own',
  roles: {
    guide: async ({ text }) => understand(text),
    search: async ({ question, ...rest }) => answerFrom(question, rest),
  },
};
const providers = new Map([[own.id, own]]);

// → a function that takes the provider out again
export function registerProvider(p) {
  if (!p?.id || p.id === own.id || !p.roles) throw new Error('A provider needs an id of its own and roles');
  providers.set(p.id, p);
  return () => { if (providers.get(p.id) === p) providers.delete(p.id); };
}

export const answersLater = () => !!providers.get(loadPref('loom.model', 'none'))?.later;

export async function ask(role, request = {}, id = '') {
  if (!ROLES.includes(role)) throw new Error(`Unknown role: ${role}`);
  const chosen = providers.get(id || loadPref('loom.model', 'none'));
  for (const p of new Set([chosen, own])) {
    const play = p?.roles[role];
    if (!play) continue;
    try {
      if (p.ready && !(await p.ready(role))) continue;
      const answer = await play(request);
      if (answer) return { ...answer, by: { provider: p.id, model: answer.model || p.model?.(role) || '' } };
    } catch (e) { console.warn('Loom role', role, p.id, e); }
  }
  return null;
}
