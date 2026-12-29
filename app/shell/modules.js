// Modules of the shell and their accent colours. Each module brings its own icon and default accent;
// the user can change every accent in the settings.
import { loadPref, savePref } from '../services/prefs.js';

// 0.32.0 (Loom): the accents are the colours of the one colour system (styles.css, --c-*), so they follow night and
// mist by themselves; the shell's own accent is the warm light (amber).
export const ACCENTS = [
  { id: 'amber', color: 'var(--light)', ink: 'var(--light-ink)' },
  { id: 'blue', color: 'var(--c-blue)', ink: 'var(--on-accent)' },
  { id: 'sky', color: 'var(--c-sky)', ink: 'var(--on-accent)' },
  { id: 'teal', color: 'var(--c-teal)', ink: 'var(--on-accent)' },
  { id: 'green', color: 'var(--c-green)', ink: 'var(--on-accent)' },
  { id: 'orange', color: 'var(--c-orange)', ink: 'var(--on-accent)' },
  { id: 'violet', color: 'var(--c-violet)', ink: 'var(--on-accent)' },
  { id: 'rose', color: 'var(--c-rose)', ink: 'var(--on-accent)' },
  { id: 'yellow', color: 'var(--c-yellow)', ink: 'var(--on-accent)' },
];

// The tools of the shell, in the order of the module bar: projects hold everything together (also the pages you
// write, since 0.16.0), research finds and collects,
// formulary and cheatsheet keep, Kobra applies. planned: true = not built yet; such a tool is named on Start under
// "Planned" and stays out of the module bar. A new tool is one line here, its texts in strings.json
// (module.<id>.name, module.<id>.desc), its view in VIEWS of shell.js and, if it creates something, an entry in
// CREATORS of create.js; types: the kinds of nodes it shows, which take its colour.
export const MODULES = [
  { id: 'inbox', icon: 'inbox', accent: 'amber', types: [], keys: 'inbox eingang notizen notes zettel' },   // 0.58.0: notes without a project (inbox-view.js)
  { id: 'projects', icon: 'target', accent: 'violet', types: ['project', 'note', 'library', 'page', 'path', 'document'] },   // 0.15.0; pages since 0.16.0; paths (0.30.0) lead to projects
  // 0.29.0: the library to browse, four shelves: go on reading, your texts, documentations, papers and finds (shelf-view.js).
  // Its route is #/m/shelf: #/m/library stays the writing of a project (shell.js).
  { id: 'shelf', icon: 'shelf', accent: 'green', types: [], keys: 'library bibliothek bücherregal regal bücher books shelf lesen read weiterlesen dokumentation docs papers funde' },
  { id: 'net', icon: 'net', accent: 'teal', types: [], keys: 'netz netzwerk network graph mindmap 3d verknüpfungen links' },   // 0.26.0: the network of your knowledge (net-view.js)
  { id: 'scraper', icon: 'globe', accent: 'blue', types: ['clip', 'research'] },                    // research window (0.14.0)
  // 0.39.0: the archive, one place for every collection (archive-view.js); entries, collections and skills take its colour
  { id: 'archive', icon: 'cube', accent: 'orange', types: ['item', 'collection', 'skill'], keys: 'archiv archive sammlung sammlungen collection collections fähigkeit skill fundus drucklibrary' },
  { id: 'formulary', icon: 'vars', accent: 'rose', inArchive: true, types: ['formula', 'convention', 'definition', 'theorem', 'term', 'topic', 'calc', 'stuck'] },   // stage 3 (0.12.0); calc, stuck 0.47 (own archive Rechnungen in 0.48)
  { id: 'cheatsheet', icon: 'book', accent: 'sky', inArchive: true, types: ['snippet', 'recipe'] },
  { id: 'kobra', icon: 'code', accent: 'yellow', types: [] },   // Kobra, since 0.22.0 a view inside Toollib (before: its own page kobra/)
  { id: 'parts', icon: 'chip', accent: 'green', planned: true, types: ['part', 'device'] },
  { id: 'pins', icon: 'board', accent: 'sky', planned: true, types: ['rule', 'pin_map'] },
  { id: 'kladde', icon: 'edit', accent: 'orange', types: [] },
  // 0.40: the workshop, a build calculator for every project in which something is built (workshop-view.js)
  // 0.40.5: focus with a garden (grow-ui.js): a time, a plant that grows, rewards
  { id: 'garden', icon: 'leaf', accent: 'green', types: [], keys: 'fokus focus timer pomodoro garten garden forest pflanze baum konzentration konzentrieren zeit' },
  { id: 'workshop', icon: 'hammer', accent: 'sky', types: ['build'], keys: 'werkstatt workshop bau bauen bau-rechner zuschnitt zuschnittliste stückliste einkaufszettel holz möbel regal gehäuse 3d-druck cut list' },   // handwritten notes (0.21.0); they are notes, so projects show them too
  // 0.50.0: programs on the web, Tinkercad first (online-view.js)
  { id: 'online', icon: 'external', accent: 'teal', types: [], keys: 'online tools werkzeuge tinkercad onshape printables wokwi easyeda cad 3d drucker web' },
  { id: 'workmode', icon: 'chalkboard', accent: 'violet', planned: true, types: ['card'] },
];
export const READY = MODULES.filter((m) => !m.planned);
export const PLANNED = MODULES.filter((m) => m.planned);
// the module whose colour a kind of node takes
export const moduleOfType = (type) => MODULES.find((m) => m.types.includes(type))?.id || 'shell';

export const SHELL = { id: 'shell', icon: 'home', accent: 'amber' };

export const moduleById = (id) => MODULES.find((m) => m.id === id) || null;

export function accentOf(id) {
  const fallback = (id === 'shell' ? SHELL : moduleById(id))?.accent ?? 'blue';
  const chosen = loadPref(`accent.${id}`, fallback);
  return ACCENTS.find((a) => a.id === chosen) || ACCENTS.find((a) => a.id === fallback) || ACCENTS[0];
}

export function setAccent(id, accentId) {
  savePref(`accent.${id}`, accentId);
}

// Sets --accent and --accent-ink on an element; lighter and darker shades follow in CSS via color-mix.
export function paintAccent(el, id) {
  const a = accentOf(id);
  el.style.setProperty('--accent', a.color);
  el.style.setProperty('--accent-ink', a.ink);
}
