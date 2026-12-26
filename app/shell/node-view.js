// Reading the knowledge: the view of one node and the Python cheatsheet with all snippets.
import { follow } from '../services/follow.js';
import { pageHead } from './views.js';
import { diagramFor, loopDiagramBox } from './loop-diagram.js';
import { h, toast, copyText, confirmDialog } from '../services/ui.js';
import { loadPref, savePref } from '../services/prefs.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { editNode, getNode, isOwn, languageName, localize, remoteOk, replaceBlock, runParts, setVerified, sourcesOf, summary, titleOf } from '../services/nodes.js';
import { allNodes, indexState, nodeByPath, nodeBySlug, onIndexChange, refreshNode, rememberPick } from '../services/search.js';
import { filterBar, whyLine } from './filter-bar.js';
import { searchNote } from './search-note.js';
import { githubRepo, isConfigured, noteChange, repoUrl } from '../services/sync.js';
import { moduleOfType, paintAccent } from './modules.js';
import { renderMarkdown, wantAnchor, showWanted } from './markdown.js';
import { bookContext } from '../services/cite-text.js';
import { bookStyle, citeOf } from '../services/pdf-style.js';
import { runControls } from './run-panel.js';
import { CARD_TYPES, cardSections, topicChips } from './formulary.js';
import { aiSection, editAiFields } from './ai-fields.js';
import { choiceBox, choiceState, decide, pickedNode } from './choice-box.js';
import { markSpots } from '../services/choices.js';
import { conflictActions } from './conflict-actions.js';
import { loadLibrary, ownNumbers } from '../services/library-store.js';
import { workFromClip } from '../services/research-store.js';
import { createFromWork } from './card-dialog.js';
import { openOriginal } from '../services/pdf-inbox.js';
import { contextBox } from './context.js';
import { askDelete } from './delete-node.js';
import { pathSection } from './path-view.js';
import { DELETED_ELSEWHERE } from '../services/remove.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });

// ------------------------------------------------------------------ kinds of nodes
const TYPE_ICON = {
  snippet: 'code', recipe: 'list', path: 'route', topic: 'outline', formula: 'vars', convention: 'outline', definition: 'book', term: 'book', theorem: 'book',
  rule: 'warn', part: 'chip', device: 'chip', pin_map: 'board', tool: 'wand', note: 'edit', project: 'target',
  calc: 'sigma', stuck: 'stuck',   // 0.47
  card: 'chalkboard', clip: 'globe', research: 'search', library: 'book', page: 'file', build: 'hammer', document: 'outline',
};
export const typeIcon = (type) => TYPE_ICON[type] || 'file';
export const typeAccent = (type) => moduleOfType(type);
const SOURCE_ELSEWHERE = new Set(['clip', 'research', 'library', 'page', 'project', 'note']);
export const sourceHref = (path) => `#/src/${path.split('/').map(encodeURIComponent).join('/')}`;
export const typeLabel = (type) => (t(`type.${type}`) === `type.${type}` ? type : t(`type.${type}`));
export const groupLabel = (group) => (t(`group.${group}`) === `group.${group}` ? group : t(`group.${group}`));
export const GROUP_ORDER = ['control-flow', 'functions-classes', 'errors-files', 'data', 'data-structures', 'numpy', 'scipy', 'fits', 'models', 'matplotlib', 'animation', 'lattice', 'sympy', 'debugging', 'logs', 'threading', 'gui', 'shell', 'git', 'github', 'science', 'imports'];
const inCheatsheet = (d) => d && (d.type === 'snippet' || d.type === 'recipe') && !d.conflict;
const problemsOf = (d, lang = getLang()) => (lang === 'de' && d.problems_de.length ? d.problems_de : d.problems.length ? d.problems : d.problems_de);

export const nodeHref = (path) => `#/n/${path.split('/').map(encodeURIComponent).join('/')}`;
export const nodeTitle = (d, lang = getLang()) => titleOf(d, lang, d.slug);
export const nodeLead = (d, lang = getLang()) => d.lead?.[lang] || d.lead?.en || '';

export function typeTile(type, cls = '') {
  const tile = iconEl(typeIcon(type), `tile ${cls}`);
  paintAccent(tile, typeAccent(type));
  return tile;
}

export async function copyWithToast(text) {
  const ok = await copyText(text);
  toast(t(ok ? 'node.copied' : 'node.copyFailed'), ok ? 'ok' : 'error');
}

// ------------------------------------------------------------------ recently opened
export const recentPaths = () => loadPref('recent', []);
function pushRecent(path) {
  savePref('recent', [path, ...recentPaths().filter((p) => p !== path)].slice(0, 10));
}

// ------------------------------------------------------------------ checking nodes
// Marks a node as verified (or unverified again) in its file on this device; Sync uploads it.
async function changeVerified(path, verified) {
  try {
    await setVerified(path, verified);
    await refreshNode(path);
    await noteChange(path, verified ? 'verified' : 'unverified');
  } catch (e) {
    console.warn('Could not change the node', e);
    toast(t('node.verify.failed'), 'error', 5000);
    return false;
  }
  toast(t(verified ? (isConfigured() ? 'node.verify.done' : 'node.verify.doneLocal') : 'node.unverify.done'), 'ok', 3500);
  return true;
}

// Your version of the code or the check goes into the node file; only that block changes. Sync uploads it.
async function takeOver(path, which, code) {
  if (!code.trim()) return false;
  const ok = await confirmDialog(t('run.takeOver.title'), t(which === 'code' ? 'run.takeOver.code' : 'run.takeOver.check'), { okLabel: t('run.takeOver.ok') });
  if (!ok) return false;
  try {
    const { changed } = await editNode(path, (text) => {
      const next = replaceBlock(text, which, code);
      if (next == null) throw new Error('no code block');
      return next;
    });
    if (changed) {
      await refreshNode(path);
      await noteChange(path, 'edited');
    }
  } catch (e) {
    console.warn('Could not change the node', e);
    toast(t('node.verify.failed'), 'error', 5000);
    return false;
  }
  toast(t(isConfigured() ? 'run.takeOver.done' : 'snippet.savedLocal'), 'ok', 3500);
  return true;
}

// ------------------------------------------------------------------ node view
export async function renderNode(main, path, ctx) {
  const { isCurrent, go, onSync } = ctx;
  // Draws the view again after a change. The shell keeps the row you were at (0.22.0; the plain distance it used to
  // set back here did not hold on the iPhone while parts above came later).
  const redraw = async () => {
    if (!isCurrent()) return;
    main.replaceChildren();
    await renderNode(main, path, ctx);
  };
  main.dataset.view = 'node';
  const box = h('article', { class: 'node' });
  const back = h('button', { type: 'button', class: 'btn small back-btn', onclick: () => (history.length > 1 ? history.back() : go('#/home')) },
    iconEl('chevronLeft'), h('span', { text: t('action.back') }));
  box.append(back);
  main.append(box);

  const node = await getNode(path);
  if (!isCurrent()) return;
  if (!node) {
    box.append(h('h1', { class: 'view-title', text: t('node.notFound') }), h('p', { class: 'muted', text: t('node.notFound.hint') }),
      h('code', { class: 'path', text: path }));
    if (onSync) box.append(h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', onclick: onSync }, iconEl('refresh'), h('span', { text: t('action.sync') }))));
    return;
  }
  pushRecent(path);
  const lang = getLang();
  const d = summary(node);
  const other = lang === 'de' ? (d.title_de && d.title !== d.title_de ? d.title : '') : d.title_de;

  // Head: kind, title, the title in the other language. A checked node looks like any other: no mark.
  const own = isOwn(node.meta);
  const chips = h('div', { class: 'node-chips' }, h('span', { class: 'chip', text: typeLabel(d.type) }));
  if (d.type === 'snippet' && d.language && d.language !== 'python') chips.append(h('span', { class: 'chip', text: languageName(d.language) }));
  if (d.group) chips.append(h('span', { class: 'chip', text: groupLabel(d.group) }));
  for (const a of d.area) chips.append(h('span', { class: 'chip', text: t(`area.${a}`) === `area.${a}` ? a : t(`area.${a}`) }));
  chips.append(...topicChips(d));
  if (own) chips.append(h('span', { class: 'chip chip-own' }, iconEl('edit'), h('span', { text: t('node.own') })));
  const editable = !node.conflict && !node.error;
  box.append(h('header', { class: 'node-head' },
    typeTile(d.type, 'big'),
    h('div', { class: 'node-titles' },
      h('h1', { class: 'view-title', text: nodeTitle(d, lang) }),
      other ? h('p', { class: 'muted other-title', text: other }) : null,
      chips),
    // Edit (0.15.1): every node opens as it is written, with a preview; works you kept, folders and pages have
    // their own places for that, your own snippets their form
    h('div', { class: 'node-head-actions' }, ...[
      // 0.41.3: every snippet (yours and Claude's) opens in the same form; it links to the text for the rest
      editable && d.type === 'snippet'
        ? h('a', { class: 'btn small edit-form', href: `#/edit/${path.split('/').map(encodeURIComponent).join('/')}` }, iconEl('edit'), h('span', { text: t('node.edit') })) : null,
      editable && !SOURCE_ELSEWHERE.has(d.type) && d.type !== 'snippet'
        ? h('a', { class: 'btn small edit-source', href: sourceHref(path) }, iconEl('edit'), h('span', { text: t('node.edit') })) : null,
      // Delete (0.15.2): every node, also one that does not read; a library is deleted in the library (its pages go too)
      !node.conflict && !DELETED_ELSEWHERE.has(d.type)
        ? h('button', { type: 'button', class: 'btn small delete-node', title: t('delete.ok'), 'aria-label': t('delete.ok'), onclick: () => askDelete(path, { go, title: nodeTitle(d, lang) }) }, iconEl('trash')) : null,
    ].filter(Boolean))));

  // An old research folder with nothing in it (0.31.0, ENTE: such pages "haben keinen Nutzen und wirken
  // irritierend"): since 0.16 what you keep goes into the project, so only this short note and a way to delete it.
  if (d.type === 'research' && !(d.clips || []).length) {
    box.append(h('div', { class: 'note empty-folder' }, h('div', { class: 'note-body' },
      h('p', { text: t('node.emptyFolder') }),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn small danger', onclick: () => askDelete(path, { go, title: nodeTitle(d, lang) }) }, iconEl('trash'), h('span', { text: t('delete.ok') }))))));
    return;
  }

  // The problems this node solves: what the search matches first.
  const problems = problemsOf(d, lang);
  if (problems.length > 3) {
    // 0.48: more than three fold, closed at first (ENTE 07.12., point 12); the summary names the first one
    box.append(h('details', { class: 'solves solves-fold' },
      h('summary', {}, h('span', { class: 'solves-label', text: t('node.solves') }), h('span', { class: 'count', text: String(problems.length) }), h('span', { class: 'muted small solves-first', text: problems[0] })),
      h('ul', {}, problems.map((p) => h('li', { text: p })))));
  } else if (problems.length) {
    box.append(h('div', { class: 'solves' }, h('span', { class: 'solves-label', text: t('node.solves') }),
      h('ul', {}, problems.map((p) => h('li', { text: p })))));
  }

  // An open convention (0.13.0): you pick and decide in its box; deciding also marks the card as checked.
  const choices = CARD_TYPES.has(d.type) ? choiceState(node) : null;
  if (!d.verified) {
    const who = t(`node.source.${d.source}`) === `node.source.${d.source}` ? d.source : t(`node.source.${d.source}`);
    const text = h('div', { class: 'note-body' }, h('p', { text: who ? t('node.unverifiedFrom', { who }) : t('node.unverified') }));
    if (editable && !choices) {
      const btn = h('button', { type: 'button', class: 'btn small verify-btn' }, iconEl('check'), h('span', { text: t('node.verify') }));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        if (await changeVerified(path, true)) await redraw();
        else btn.disabled = false;
      });
      text.append(h('p', { class: 'small', text: t('node.verify.hint') }), btn);
    }
    box.append(h('div', { class: 'note unverified' }, iconEl('info'), text));
  }
  if (node.error) box.append(h('div', { class: 'note warn' }, iconEl('warn'), h('p', { text: t('node.yamlError', { error: node.error }) })));
  if (node.conflict) {
    const original = path.replace(/\.conflict-[a-z0-9-]+(\.[^./]+)?$/, '$1');
    box.append(h('div', { class: 'note warn' }, iconEl('warn'), h('div', {},
      h('p', {}, t('node.conflictCopy'), ' ', h('a', { href: nodeHref(original), text: original })),
      conflictActions(path, (o) => go(nodeByPath(o) ? nodeHref(o) : '#/home')))));
  }

  const onNodeLink = (slug) => {
    const target = nodeBySlug(slug);
    return target ? { href: nodeHref(target.path), label: nodeTitle(target, lang) } : null;
  };

  // Copy, and run on this device: "Try it" with editable code, "Run check" with the node's check
  if (d.type === 'snippet' && d.code) {
    const row = h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn small primary copy-main', onclick: () => copyWithToast(d.code) }, iconEl('copy'), h('span', { text: t('node.copyCode') })));
    box.append(row);
    const run = runControls(node, {
      canVerify: () => editable && !d.verified,
      onVerify: async () => {
        if (!(await changeVerified(path, true))) return false;
        await redraw();
        return true;
      },
      nodeLink: onNodeLink,
      canChange: () => editable,
      onTakeOver: (which, text) => takeOver(path, which, text),
      onSaveAs: ({ code, check }) => {
        savePref('snippet.draft', { from: path, fromTitle: nodeTitle(d, lang), group: d.group, links: [d.slug], code, check: check || '' });
        go('#/new');
      },
      redraw,
    });
    if (run) {
      row.append(...run.buttons);
      box.append(run.panel);
    }
    // 0.41.3: the second Edit for your own snippets went; the one at the top opens the form for every snippet
  }

  // A kept work reads in the research window (0.14.1): it opens the stored text, or fetches it.
  if (d.type === 'clip') {
    const make = (kind) => async () => { const w = await workFromClip(path).catch(() => null); if (w) await createFromWork(kind, w, { go }); };
    box.append(h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn small primary clip-read', onclick: () => { savePref('research.read', path); go('#/m/scraper'); } }, iconEl('book'), h('span', { text: t('node.read') })),
      // the original in your PDF folder on the Mac (0.14.4)
      d.file ? h('button', { type: 'button', class: 'btn small clip-original', title: t('inbox.original.hint'), onclick: async () => { if (!(await openOriginal(d.file, d.fileSha1))) toast(t('inbox.originalFailed'), 'warn', 5000); } }, iconEl('file'), h('span', { text: t('inbox.original') })) : null,
      editable ? h('button', { type: 'button', class: 'btn small clip-card', onclick: make('card') }, iconEl('plus'), h('span', { text: t('reader.card') })) : null,
      editable ? h('button', { type: 'button', class: 'btn small clip-term', onclick: make('term') }, iconEl('plus'), h('span', { text: t('reader.card.kind.term') })) : null,
      editable ? h('button', { type: 'button', class: 'btn small clip-snippet', onclick: make('snippet') }, iconEl('code'), h('span', { text: t('reader.snippet') })) : null));
  }

  // Your libraries (0.14.2): a library shows its chapters, a page where it stands, with the pages before and after it.
  const writeIn = (libPath, pagePath = '') => { savePref('library.open', { path: libPath, page: pagePath, at: Date.now() }); go('#/m/library'); };
  let libInfo = null;
  if ((d.type === 'library' || d.type === 'page') && !node.conflict) {
    const libPath = d.type === 'library' ? path : allNodes().find((x) => x.type === 'library' && !x.conflict && x.slug === d.library)?.path;
    if (libPath) {
      libInfo = await loadLibrary(libPath).catch(() => null);
      if (!isCurrent()) return;
    }
    if (libInfo) {
      const flat = libInfo.chapters.flatMap((c, ci) => c.pages.map((sl) => ({ slug: sl, ci })));
      const k = flat.findIndex((x) => x.slug === d.slug);
      libInfo.prev = k > 0 ? flat[k - 1].slug : '';
      libInfo.next = k >= 0 && k < flat.length - 1 ? flat[k + 1].slug : '';
      if (d.type === 'page') {
        const ch = k >= 0 ? libInfo.chapters[flat[k].ci] : null;
        box.append(h('p', { class: 'lb-crumb small' }, h('a', { href: nodeHref(libPath), text: libInfo.title }), ch ? h('span', { class: 'muted', text: ` › ${ownNumbers(libInfo) ? '' : `${flat[k].ci + 1}. `}${ch.title}` }) : null));
      }
      if (editable) box.append(h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn small primary lb-write', onclick: () => writeIn(libPath, d.type === 'page' ? path : '') },
        iconEl('edit'), h('span', { text: t(d.type === 'page' ? 'library.editPage' : 'library.write') }))));
    }
  }

  const decideNow = async () => {
    if (!(await decide(node, d, lang))) return false;
    await redraw();
    return true;
  };
  if (choices) box.append(choiceBox(node, { lang, editable, onPick: () => redraw(), onDecide: decideNow }));

  // Cards of the formulary: run their check on this device, then mark them as verified (0.12.0). With an open
  // convention the check runs with what you picked, and "Mark as checked" becomes "Decide".
  if (CARD_TYPES.has(d.type) && d.type !== 'topic') {
    if (choices && !choices.complete) {
      if (runParts(node).check) {
        box.append(h('div', { class: 'btn-row card-run' },
          h('button', { type: 'button', class: 'btn small', disabled: true }, iconEl('check'), h('span', { text: t('run.check') })),
          h('span', { class: 'muted small', text: t('choice.pickToRun') })));
      }
    } else {
      const run = runControls(choices ? pickedNode(node, choices) : node, {
        canVerify: () => editable && (choices ? true : !d.verified),
        verifyText: choices ? t('choice.decide') : null,
        onVerify: choices ? decideNow : async () => {
          if (!(await changeVerified(path, true))) return false;
          await redraw();
          return true;
        },
        nodeLink: onNodeLink,
        canChange: () => editable && !choices,
        onTakeOver: (which, text) => takeOver(path, which, text),
        redraw,
      });
      if (run) box.append(h('div', { class: 'btn-row card-run' }, ...run.buttons), run.panel);
    }
  }

  // Body in the chosen language; the spots of an open convention show what you picked. A path (0.30.0) shows its
  // steps instead, each with its task and check (path-view.js).
  if (d.type === 'path' && !node.error) box.append(pathSection(node, { go }));
  else {
    // 0.56.0: a page of a book has the numbers and names its PDF has; texts of others keep their \\ref as it stands
    let more = d.type === 'clip' || d.type === 'research' ? { refs: null } : {};
    if (libInfo && d.type === 'page') {
      const libNode = await getNode(libInfo.path).catch(() => null);
      const book = await bookContext(libInfo, { style: citeOf(bookStyle(libNode?.meta)), lang }).catch(() => null);
      if (!isCurrent()) return;
      if (book) more = { ...book.options({ slug: d.slug, body: node.body }), onCite: (slug) => { const x = nodeBySlug(slug); return x ? { href: nodeHref(x.path), label: nodeTitle(x, lang) } : null; }, onRef: (e) => { wantAnchor(e); go(nodeHref(e.path)); } };
    }
    const text = renderMarkdown(localize(choices ? markSpots(node.body, choices.pick) : node.body, lang), { onCopy: (x) => copyWithToast(x), onNodeLink, remote: remoteOk(node), ...more });
    box.append(text);
    showWanted(path, text);
  }

  // 0.36: a loop integral shows its diagram, with the TikZ code to copy
  const diagram = CARD_TYPES.has(d.type) ? diagramFor(d.slug, node.meta) : null;
  if (diagram) box.append(loopDiagramBox(diagram, { lang, onCopy: (text) => copyWithToast(text) }));

  // Formulary: symbols, follows from, conventions; for a topic the cards its text does not name
  box.append(...cardSections(node, d, lang));
  // 0.47: what the card says about itself for the AI (needs, gives, when it helps)
  if (CARD_TYPES.has(d.type) || d.type === 'snippet' || d.type === 'recipe') {
    const ai = aiSection(d, node, { lang, onEdit: editable ? async () => { if (await editAiFields(path, d, node, lang)) redraw(); } : null });
    if (ai) box.append(ai);
  }


  if (libInfo && d.type === 'library') {
    const pageLink = (sl) => { const p = nodeBySlug(sl); return p ? h('a', { href: nodeHref(p.path), text: nodeTitle(p, lang) }) : h('span', { class: 'muted', text: sl }); };
    box.append(h('ol', { class: 'lb-contents' }, ...libInfo.chapters.map((c) => h('li', {}, h('strong', { text: c.title }),
      c.pages.length ? h('ol', {}, ...c.pages.map((sl) => h('li', {}, pageLink(sl)))) : h('p', { class: 'muted small', text: t('library.chapter.empty') })))));
  }
  if (libInfo && d.type === 'page' && (libInfo.prev || libInfo.next)) {
    const step = (sl, key, cls) => { const p = sl && nodeBySlug(sl); return p ? h('a', { class: `btn small ${cls}`, href: nodeHref(p.path) }, h('span', { text: `${t(key)}: ${nodeTitle(p, lang)}` })) : h('span'); };
    box.append(h('nav', { class: 'lb-steps' }, step(libInfo.prev, 'library.prev', 'lb-prev'), step(libInfo.next, 'library.next', 'lb-next')));
  }

  // Related nodes moved into the context panel beside the node (0.25.0, link-ui.js): both directions, live.

  // Sources with links and the exact place
  const sources = sourcesOf(node.meta);
  box.append(h('h2', { text: t('node.sources') }));
  if (sources.length) {
    box.append(h('ol', { class: 'sources' }, sources.map((s) => h('li', {},
      s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title }) : h('span', { text: s.title }),
      s.at ? h('span', { class: 'muted', text: ` · ${s.at}` }) : null))));
  } else {
    box.append(h('p', { class: 'muted small', text: t('node.noSources') }));
  }

  // Other names, file and GitHub
  const foot = h('footer', { class: 'node-foot' });
  if (d.aliases.length) foot.append(h('p', { class: 'muted small' }, h('span', { text: `${t('node.aliases')}: ` }), d.aliases.join(' · ')));
  if (d.tags.length) foot.append(h('p', { class: 'muted small' }, h('span', { text: `${t('node.tags')}: ` }), d.tags.join(' · ')));
  if (editable && node.meta.verified === true) {
    const undo = h('button', { type: 'button', class: 'link-btn unverify-btn', text: t('node.unverify') });
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      if (await changeVerified(path, false)) await redraw();
      else undo.disabled = false;
    });
    foot.append(h('p', { class: 'muted small' }, undo));
  }
  const gh = githubRepo(repoUrl());
  foot.append(h('p', { class: 'muted small' }, h('code', { class: 'path', text: path }),
    gh ? h('a', { class: 'gh-link', href: `https://github.com/${gh.owner}/${gh.name}/blob/HEAD/${path.split('/').map(encodeURIComponent).join('/')}`, target: '_blank', rel: 'noopener noreferrer', text: t('node.onGithub') }) : null));
  box.append(foot);
  // what the node belongs to (0.15.0): its projects, who links to it, what to do next
  if (!node.conflict) main.append(contextBox(d, { go, redraw, node }));
}

// ------------------------------------------------------------------ Python cheatsheet
export function renderCheatsheet(main, mod, { go }) {
  const head = pageHead({ kicker: t('rail.group.know'), title: t(`module.${mod.id}.name`), lead: t(`module.${mod.id}.desc`) });
  const input = h('input', { class: 'field', type: 'search', placeholder: t('cheatsheet.filter'), 'aria-label': t('cheatsheet.filter'), autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'snippets' });

  // Which snippets: all, the ones still to check, or the checked ones. Remembered on this device.
  let show = loadPref('cheatsheet.show', 'all');
  const seg = h('div', { class: 'segmented small', role: 'group', 'aria-label': t('cheatsheet.show') });
  const progress = h('div', { class: 'verify-progress' });
  for (const id of ['all', 'open', 'done']) {
    const b = h('button', { type: 'button', dataset: { show: id }, text: t(`cheatsheet.show.${id}`) });
    b.addEventListener('click', () => { show = id; savePref('cheatsheet.show', id); draw(); });
    seg.append(b);
  }
  // Languages (0.15.1): once there are snippets in more than one, chips pick one; a new snippet starts in it.
  let only = loadPref('cheatsheet.lang', '');
  const langs = h('div', { class: 'lang-chips', role: 'group', 'aria-label': t('snippet.field.language') });
  const newBtn = h('button', { type: 'button', class: 'btn small new-snippet', onclick: () => { if (only) savePref('snippet.language', only); go('#/new'); } }, iconEl('plus'), h('span', { text: t('cheatsheet.new') }));
  const tools = h('div', { class: 'cheat-tools' }, seg, progress);
  // groups (0.19.0): one tap shows only that group; remembered on this device, hidden while you search
  let only1 = loadPref('cheatsheet.group', '');
  const groupChips = h('div', { class: 'lang-chips group-chips', role: 'group', 'aria-label': t('cheatsheet.groups') });
  // 0.52.0: the filter of every search; language, group and checked have their own rows here
  const bar = filterBar({ place: 'cheatsheet', facets: ['source', 'has'], onChange: () => draw() });
  main.append(head, h('div', { class: 'filter-row' }, iconEl('search'), input), bar.el, langs, groupChips, h('div', { class: 'cheat-bar' }, tools, newBtn), list);
  let allGroups = false;   // 0.39.0: all groups shown, or the most used
  function drawGroups(all) {
    const count = {};
    for (const d of all) if (d.type === 'snippet' && inLang(d) && wanted(d)) count[d.group || 'other'] = (count[d.group || 'other'] || 0) + 1;
    const names = [...new Set([...GROUP_ORDER, ...Object.keys(count)])].filter((g) => count[g]);
    if (only1 && !count[only1]) only1 = '';
    groupChips.hidden = names.length < 4 || !!input.value.trim();
    // 0.39.0: folded to the most used groups (and the one you picked); "+ n more" shows all
    const FOLD = 8;
    const top = new Set([...names].sort((x, y) => count[y] - count[x]).slice(0, FOLD));
    if (only1) top.add(only1);
    const shown = allGroups || names.length <= FOLD + 1 ? names : names.filter((g) => top.has(g));
    groupChips.replaceChildren(...['', ...shown].map((g) => {
      const b = h('button', { type: 'button', class: `lang-chip${only1 === g ? ' on' : ''}`, 'aria-pressed': String(only1 === g), dataset: { group: g } },
        h('span', { text: g ? groupLabel(g) : t('cheatsheet.show.allGroups') }), g ? h('span', { class: 'count', text: String(count[g]) }) : null);
      b.addEventListener('click', () => { only1 = g; savePref('cheatsheet.group', g); draw(); });
      return b;
    }));
    if (shown.length < names.length || allGroups) {
      const more = h('button', { type: 'button', class: 'lang-chip group-more', 'aria-expanded': String(allGroups), text: allGroups ? t('cheatsheet.groups.less') : t('cheatsheet.groups.more', { n: names.length - shown.length }) });
      more.addEventListener('click', () => { allGroups = !allGroups; draw(); });
      if (names.length > FOLD + 1) groupChips.append(more);
    }
  }
  // recipes are built from Python snippets: they show with all languages and with Python
  const inLang = (d) => (d.type === 'snippet' ? !only || d.language === only : !only || only === 'python');
  function drawLangs(all) {
    const count = {};
    for (const d of all) if (d.type === 'snippet') count[d.language] = (count[d.language] || 0) + 1;
    const names = Object.keys(count).sort((a, b) => count[b] - count[a]);
    if (only && !count[only]) only = '';
    langs.hidden = names.length < 2;
    langs.replaceChildren(...['', ...names].map((l) => {
      const b = h('button', { type: 'button', class: `lang-chip${only === l ? ' on' : ''}`, 'aria-pressed': String(only === l), dataset: { lang: l } }, h('span', { text: l ? languageName(l) : t('cheatsheet.show.allLangs') }), l ? h('span', { class: 'count', text: String(count[l]) }) : null);
      b.addEventListener('click', () => { only = l; savePref('cheatsheet.lang', l); draw(); });
      return b;
    }));
  }

  // Checking is for drafts (by Claude or an import). Once none is left, the filter, the bar and the marks go away.
  let checking = true;
  const wanted = (d) => !checking || show === 'all' || (show === 'open' ? !d.verified : d.verified);
  const lead = (d) => {
    const q = input.value.trim();
    return (q && whyLine(d, q)) || nodeLead(d);
  };
  const row = (d) => h('div', { class: 'snip-row' },
    h('a', { class: 'snip-main', href: nodeHref(d.path), onclick: () => pick(d) },
      h('span', { class: 'snip-title' }, h('span', { text: nodeTitle(d) }),
        !only && d.type === 'snippet' && d.language !== 'python' ? h('span', { class: 'snip-lang', text: languageName(d.language) }) : null,
        !d.verified ? h('span', { class: 'snip-open', text: t('cheatsheet.unverified') }) : null,
        d.source === 'you' ? h('span', { class: 'snip-own', title: t('node.own'), 'aria-label': t('node.own'), html: icon('edit') }) : null),
      h('span', { class: 'snip-lead muted', text: lead(d) })),
    d.code ? h('button', { type: 'button', class: 'icon-btn', title: t('node.copyCode'), 'aria-label': `${t('node.copyCode')}: ${nodeTitle(d)}`, html: icon('copy'), onclick: () => { pick(d); copyWithToast(d.code); } }) : null);
  // opened or copied after a search: your words lead there next time (0.19.0)
  const pick = (d) => { const q = input.value.trim(); if (q) rememberPick(q, d.slug); };

  function drawTools(all) {
    const snippets = all.filter((d) => d.source !== 'you');
    checking = snippets.some((d) => !d.verified);
    tools.hidden = !checking;
    for (const b of seg.children) {
      const on = b.dataset.show === show;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const done = snippets.filter((d) => d.verified).length;
    const pct = snippets.length ? Math.round((done / snippets.length) * 100) : 0;
    progress.replaceChildren(
      h('span', { class: 'meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(snippets.length), 'aria-valuenow': String(done), 'aria-label': t('cheatsheet.progress', { done, total: snippets.length }) },
        h('span', { style: { width: `${pct}%` } })),
      h('span', { class: 'muted small', text: t('cheatsheet.progress', { done, total: snippets.length }) }));
  }

  function draw() {
    const s = indexState();
    list.replaceChildren();
    drawTools(s.ready ? allNodes().filter(inCheatsheet) : []);
    drawLangs(s.ready ? allNodes().filter(inCheatsheet) : []);
    drawGroups(s.ready ? allNodes().filter(inCheatsheet) : []);
    if (!s.ready) { list.append(h('p', { class: 'muted', text: t('commandbar.indexing') })); return; }
    if (!s.hasKnowledge) {
      list.append(h('div', { class: 'card' }, h('p', { class: 'muted', text: t('cheatsheet.noKnowledge') }),
        h('button', { type: 'button', class: 'btn primary', onclick: () => go('#/settings/sync') }, iconEl('settings'), h('span', { text: t('action.setup') }))));
      return;
    }
    const q = input.value.trim();
    const { hits, note, on } = bar.find(q, { limit: q ? 200 : Infinity, filter: (d) => inCheatsheet(d) && wanted(d) && inLang(d) && (q || !only1 || (d.group || 'other') === only1) });
    if (q || on) {
      const how = note && searchNote(note);
      if (how) list.append(how);
      list.append(hits.length ? h('div', { class: 'card snip-card' }, hits.map(row)) : bar.none(t('cheatsheet.none')));
      return;
    }
    const byTitle = (a, b) => nodeTitle(a).localeCompare(nodeTitle(b));
    const recipes = allNodes().filter((d) => d.type === 'recipe' && inCheatsheet(d) && wanted(d) && inLang(d)).sort(byTitle);
    if (recipes.length && !only1) {
      list.append(h('section', { class: 'card snip-card recipes' },
        h('h2', {}, h('span', { class: 'icon', html: icon('list') }), t('cheatsheet.recipes'), h('span', { class: 'count', text: String(recipes.length) })),
        h('p', { class: 'muted small recipes-hint', text: t('cheatsheet.recipes.hint') }),
        recipes.map(row)));
    }
    const snippets = allNodes().filter((d) => d.type === 'snippet' && inCheatsheet(d) && wanted(d) && inLang(d));
    const groups = [...new Set([...GROUP_ORDER, ...snippets.map((d) => d.group || 'other')])];
    for (const g of groups) {
      if (only1 && g !== only1) continue;
      const items = snippets.filter((d) => (d.group || 'other') === g).sort((a, b) => nodeTitle(a).localeCompare(nodeTitle(b)));
      if (!items.length) continue;
      list.append(h('section', { class: 'card snip-card' }, h('h2', {}, groupLabel(g), h('span', { class: 'count', text: String(items.length) })), items.map(row)));
    }
    const view = checking ? show : 'all';
    if (!snippets.length && !recipes.length) list.append(h('p', { class: 'muted', text: t(view === 'done' ? 'cheatsheet.noneDone' : view === 'open' ? 'cheatsheet.noneOpen' : 'cheatsheet.none') }));
  }
  // The filter belongs to this history entry: Back from a node brings it back, a new visit starts empty.
  input.value = history.state?.cheatFilter || '';
  input.addEventListener('input', () => {
    try { history.replaceState({ ...(history.state || {}), cheatFilter: input.value }, ''); } catch { /* ignore */ }
    draw();
  });
  follow(onIndexChange, list, (s) => { if (!s.building) draw(); });
  draw();
}

// ------------------------------------------------------------------ recently opened, for Home
export function recentList() {
  const items = recentPaths().map((p) => nodeByPath(p)).filter(Boolean).slice(0, 6);
  if (!items.length) return null;
  return h('div', { class: 'recent' }, items.map((d) => h('a', { class: 'related-link', href: nodeHref(d.path) }, typeTile(d.type, 'small'), h('span', { text: nodeTitle(d) }))));
}
