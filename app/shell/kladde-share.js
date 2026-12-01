// Kladde → notes and projects (0.38.0): what you wrote by hand goes on without a detour.
//
//   snipCanvas(strokes, rect, { paper, lines })  a canvas of the part of the page in rect (page units): white paper,
//                                                dark ink, readable in light and dark and in the printed concept
//   openSnip({ note, rect, go })                  the sheet after a snip: the picture, "with paper lines", where it
//                                                goes (project and section), and four ways on: as a note, into a
//                                                note you have, copy, share
//   whereChooser({ project, section })            two small selects (project, section) with the projects in focus
//                                                first; { el, value() } → { project, section }
//   defaultWhere(notePath)                        where a note or a snip of it goes when you just tap: the project
//                                                the note hangs on, else project 1 of your focus, with the section
//                                                you used last for that project
import { h, toast, openSheet, shareOrDownload, loadPref } from '../services/ui.js';
import { t } from '../i18n/i18n.js';
import { PAGE_W, hit, drawStroke, drawPaper, contentTop, contentBottom, bboxOf } from '../services/ink.js';
import { snipNote, addImageToNote, projectsOfNote } from '../services/kladde-store.js';
import { saveImage } from '../services/assets.js';
import { focusList, projects, loadProject, sectionsOf } from '../services/projects.js';
import { notes } from '../services/notes.js';
import { nodeByPath } from '../services/search.js';
import { loadArchive, fieldsOf, nameOf, target, createEntry } from '../services/archive.js';
import { getLang } from '../i18n/i18n.js';

const PAPER = { paper: '#ffffff', rule: 'rgba(46,96,176,0.22)', dot: 'rgba(46,96,176,0.45)', ink: { ink: '#15171b', blue: '#1f4fd1', red: '#d02b2b', green: '#178a4c' } };
const MAX_SIDE = 1600;   // what assets.js keeps; larger pictures would be made smaller there anyway

// The part of the page that holds strokes, with a margin (for "everything" and for a tap without dragging).
export function contentRect(strokes) {
  if (!strokes.length) return null;
  let x0 = Infinity, x1 = -Infinity;
  for (const s of strokes) { x0 = Math.min(x0, s.b.x0); x1 = Math.max(x1, s.b.x1); }
  return { x0: Math.max(0, x0 - 16), y0: Math.max(0, contentTop(strokes) - 16), x1: Math.min(PAGE_W, x1 + 16), y1: contentBottom(strokes) + 16 };
}

// Only the strokes that lie in the rectangle count; the picture is cut to them (with a small margin), so a loose
// rectangle around a formula gives a tight picture of the formula.
export function snipCanvas(strokes, rect, { lines = false, paper = 'grid' } = {}) {
  const inside = strokes.filter((s) => hit(s.b, rect));
  if (!inside.length) return null;
  const pts = inside.flatMap((s) => [s.b.x0, s.b.y0, s.b.x1, s.b.y1]);
  const b = bboxOf(pts, 0);
  const m = 12;
  const r = lines ? rect : { x0: Math.max(rect.x0, b.x0 - m), y0: Math.max(rect.y0, b.y0 - m), x1: Math.min(rect.x1, b.x1 + m), y1: Math.min(rect.y1, b.y1 + m) };
  const w = r.x1 - r.x0, hh = r.y1 - r.y0;
  const k = Math.min(3, MAX_SIDE / Math.max(w, hh));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(hh * k));
  const c = cv.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, cv.width, cv.height);
  c.setTransform(k, 0, 0, k, -r.x0 * k, -r.y0 * k);
  if (lines) drawPaper(c, paper, r, r.y1, 0.8, PAPER);
  for (const s of inside) drawStroke(c, s, PAPER.ink);
  return cv;
}

const toBlob = (cv) => new Promise((res) => cv.toBlob(res, 'image/png'));

// Projects in focus first (in their order), then the other open ones.
function projectList() {
  const focus = focusList();
  const seen = new Set(focus.map((d) => d.path));
  return [...focus, ...projects().filter((d) => d.state !== 'done' && !seen.has(d.path))];
}

export function defaultWhere(notePath = '', pending = null, { exclude = [] } = {}) {
  const kept = loadPref('card.section', {});
  const free = (p) => p && !exclude.includes(p);
  const project = [pending?.project, notePath && projectsOfNote(notePath)[0]?.path, ...focusList().map((d) => d.path), ...(exclude.length ? projectList().map((d) => d.path) : [])].find(free) || '';
  return { project, section: pending?.section || (project ? kept[project] || '' : '') };
}

export function whereChooser(start, { exclude = [] } = {}) {
  let cur = { ...start };
  const projSel = h('select', { class: 'field small kl-where-proj', 'aria-label': t('kladde.where.project') });
  const secSel = h('select', { class: 'field small kl-where-sec', 'aria-label': t('kladde.where.section') });
  const list = projectList().filter((d) => !exclude.includes(d.path));
  projSel.append(h('option', { value: '', text: t('kladde.where.inbox') }), ...list.map((d) => h('option', { value: d.path, text: d.title })));
  projSel.value = list.some((d) => d.path === cur.project) ? cur.project : '';
  cur.project = projSel.value;
  const fillSections = async () => {
    secSel.replaceChildren();
    secSel.hidden = !cur.project;
    if (!cur.project) { cur.section = ''; return; }
    const p = await loadProject(cur.project).catch(() => null);
    const secs = p ? sectionsOf(p) : [];
    secSel.append(h('option', { value: '', text: t('kladde.where.noSection') }), ...secs.map((s) => h('option', { value: s.id, text: s.title || s.id })));
    const kept = loadPref('card.section', {})[cur.project];
    const want = secs.some((s) => s.id === cur.section) ? cur.section : (secs.some((s) => s.id === kept) ? kept : '');
    secSel.value = want;
    cur.section = want;
  };
  projSel.addEventListener('change', () => { cur = { project: projSel.value, section: '' }; fillSections(); });
  secSel.addEventListener('change', () => { cur.section = secSel.value; });
  const ready = fillSections();
  return { el: h('div', { class: 'kl-where' }, projSel, secSel), value: () => ({ ...cur }), ready };
}

const titleOf = (path) => nodeByPath(path)?.title || '';

// ------------------------------------------------------------------ the sheet after a snip
export async function openSnip({ note, rect, go, paper = 'grid' }) {
  let lines = false;
  let cv = snipCanvas(note.strokes, rect, { lines, paper });
  if (!cv) { toast(t('kladde.snip.nothing'), 'info', 3500); return null; }
  const img = h('img', { class: 'kl-snip-img', alt: t('kladde.snip.title') });
  let url = '';
  const show = async () => {
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(await toBlob(cv));
    img.src = url;
  };
  await show();
  const linesBox = h('input', { type: 'checkbox', id: 'kl-snip-lines' });
  linesBox.addEventListener('change', async () => { lines = linesBox.checked; cv = snipCanvas(note.strokes, rect, { lines, paper }) || cv; await show(); });
  const where = whereChooser(defaultWhere(note.path));
  await where.ready;
  const asNote = h('button', { type: 'button', class: 'btn primary kl-snip-note', text: t('kladde.snip.asNote') });
  const intoNote = h('button', { type: 'button', class: 'btn kl-snip-into', text: t('kladde.snip.intoNote') });
  const copy = h('button', { type: 'button', class: 'btn kl-snip-copy', text: t('kladde.snip.copy') });
  const share = h('button', { type: 'button', class: 'btn kl-snip-share', text: t('kladde.snip.share') });
  // 0.39.0: into a collection of the archive that keeps pictures (Photo)
  const arc = await loadArchive().catch(() => null);
  const picCols = arc ? arc.collections.filter((c) => !c.builtin && c.state !== 'proposed' && fieldsOf(arc, c).some((f) => f.kind === 'image')) : [];
  const toArchive = picCols.length ? h('button', { type: 'button', class: 'btn kl-snip-archive', text: t('kladde.snip.toArchive') }) : null;
  const actions = h('div', { class: 'btn-row kl-snip-actions' }, ...[asNote, intoNote, toArchive, copy, share].filter(Boolean));
  const body = h('div', { class: 'kl-snip' },
    h('div', { class: 'kl-snip-pic' }, img),
    h('label', { class: 'kl-snip-lines', for: 'kl-snip-lines' }, linesBox, h('span', { text: t('kladde.snip.lines') })),
    h('div', { class: 'kl-snip-where' }, h('span', { class: 'muted small', text: t('kladde.snip.where') }), where.el),
    actions);
  const sheet = openSheet(t('kladde.snip.title'), body, { onClose: () => { if (url) setTimeout(() => URL.revokeObjectURL(url), 1000); } });

  // the picture is stored once, whatever you do with it
  let stored = '';
  const store = async () => {
    if (stored) return stored;
    const blob = await toBlob(cv);
    const base = (note.path || 'kladde').slice((note.path || '').lastIndexOf('/') + 1).replace(/\.md$/, '');
    stored = await saveImage(new File([blob], `${base}.png`, { type: 'image/png' }));
    return stored;
  };
  const busy = (on) => { for (const b of actions.querySelectorAll('button')) b.disabled = on; };
  const fail = (e) => { console.warn('Kladde:', e); busy(false); toast(t(String(e?.message) === 'no-knowledge' ? 'create.noKnowledge' : 'kladde.snip.failed'), 'error', 5000); };

  asNote.addEventListener('click', async () => {
    busy(true);
    try {
      const w = where.value();
      const path = await snipNote({ image: await store(), title: t('kladde.snip.noteTitle', { title: note.title }), fromPath: note.path, fromTitle: note.title, fromLabel: t('module.kladde.name'), project: w.project, section: w.section });
      sheet.close();
      const place = w.project ? titleOf(w.project) : t('kladde.where.inbox');
      toast(t('kladde.snip.saved', { where: place }), 'ok', 6000, { label: t('kladde.snip.open'), run: () => go(`#/n/${path}`) });
    } catch (e) { fail(e); }
  });

  intoNote.addEventListener('click', () => {
    const w = where.value();
    const inProject = new Set(w.project ? (nodeByPath(w.project)?.links || []) : []);
    const all = notes().filter((d) => d.path !== note.path);
    const list = [...all.filter((d) => inProject.has(d.slug)), ...all.filter((d) => !inProject.has(d.slug))].slice(0, 24);
    const ul = h('ul', { class: 'kl-snip-list' });
    for (const d of list) {
      const b = h('button', { type: 'button', class: 'kl-snip-pick' }, h('span', { class: 'kl-snip-pick-title', text: d.title || t('type.note') }),
        h('span', { class: 'muted small', text: [inProject.has(d.slug) ? titleOf(w.project) : '', String(d.at || '').slice(0, 10)].filter(Boolean).join(' · ') }));
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await addImageToNote(d.path, await store());
          sheet.close();
          toast(t('kladde.snip.added', { title: d.title || t('type.note') }), 'ok', 6000, { label: t('kladde.snip.open'), run: () => go(`#/n/${d.path}`) });
        } catch (e) { b.disabled = false; fail(e); }
      });
      ul.append(h('li', {}, b));
    }
    const back = h('button', { type: 'button', class: 'btn small', text: t('kladde.back') });
    back.addEventListener('click', () => sheet.body.replaceChildren(body));
    sheet.body.replaceChildren(h('div', { class: 'kl-snip' }, h('p', { class: 'muted small', text: t('kladde.snip.pickNote') }),
      list.length ? ul : h('p', { class: 'muted', text: t('kladde.snip.noNotes') }), h('div', { class: 'btn-row' }, back)));
  });

  toArchive?.addEventListener('click', () => {
    const want = target();
    const list = [...picCols.filter((c) => c.id === want), ...picCols.filter((c) => c.id !== want)];
    const ul = h('ul', { class: 'kl-snip-list' });
    for (const c of list) {
      const b = h('button', { type: 'button', class: 'kl-snip-pick', dataset: { id: c.id } }, h('span', { class: 'kl-snip-pick-title', text: nameOf(c, getLang()) }),
        h('span', { class: 'muted small', text: c.id === want ? t('kladde.snip.archiveGoal') : t('module.archive.name') }));
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          const img = await store();
          const key = fieldsOf(arc, c).find((f) => f.kind === 'image').key;
          const path = await createEntry(arc, c, t('kladde.snip.noteTitle', { title: note.title }), { [key]: img, links: note.path ? note.path.split('/').pop().replace(/\.md$/, '') : '' }, { fromTool: 'kladde', lang: getLang() });
          sheet.close();
          toast(t('kladde.snip.archived', { title: nameOf(c, getLang()) }), 'ok', 6000, { label: t('kladde.snip.open'), run: () => go(`#/n/${path}`) });
        } catch (e) { b.disabled = false; fail(e); }
      });
      ul.append(h('li', {}, b));
    }
    const back = h('button', { type: 'button', class: 'btn small', text: t('kladde.back') });
    back.addEventListener('click', () => sheet.body.replaceChildren(body));
    sheet.body.replaceChildren(h('div', { class: 'kl-snip' }, h('p', { class: 'muted small', text: t('kladde.snip.pickCollection') }), ul, h('div', { class: 'btn-row' }, back)));
  });

  copy.addEventListener('click', async () => {
    try {
      const blob = await toBlob(cv);
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('no-clipboard');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast(t('kladde.snip.copied'), 'ok');
    } catch { toast(t('kladde.snip.noCopy'), 'info', 4000); }
  });
  share.addEventListener('click', async () => {
    const safe = (note.title || 'Kladde').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Kladde';
    await shareOrDownload(await toBlob(cv), `${safe}.png`);
  });
  return sheet;
}
