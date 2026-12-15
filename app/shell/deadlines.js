// Deadlines (0.48.1.1, ENTE 15.12.: "dieses Kalender-Widget … wo dann alle Fristen angezeigt wurden, schön
// untereinander … auf der Startseite, und für jedes Projekt selber nochmal so eine Fristenleiste").
// Everything comes from what Loom already knows: a project's deadline (`due`, `due_what`) and the deadline at the end
// of a step line (📅 YYYY-MM-DD). Nothing new is stored, except how many weeks the strip shows.
//   deadlinesWidget({ go })        Heute: a strip of the coming weeks, one lane per project, and the list below it
//   projectDeadlines(p, { path, redraw })   the project page: the same strip for this project only, and what is next
import { h, toast, loadPref, savePref, actionSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { projects, setStepDue, setStepStatus } from '../services/projects.js';
import { nodeHref } from './node-view.js';
import { paintProject } from './projects-view.js';
import { daysTo, editProjectDue } from './steps-ui.js';

const iconEl = (name, cls = '') => h('span', { class: `ic-wrap ${cls}`, html: icon(name), 'aria-hidden': 'true' });
const locale = () => (getLang() === 'de' ? 'de-DE' : 'en-GB');
const day0 = () => new Date(new Date().toDateString());
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const dayName = (date, opts) => new Date(`${date}T00:00:00`).toLocaleDateString(locale(), opts);
const RANGES = [2, 5, 9];   // weeks the strip shows

// Every open deadline: projects that are not finished, steps that are not done.
export function collectDeadlines(only = null) {
  const out = [];
  for (const p of projects()) {
    if (p.state === 'done' || (only && p.path !== only)) continue;
    if (p.due) out.push({ kind: 'project', p, date: p.due, text: p.dueWhat || t('dl.project') });
    (p.steps?.list || []).forEach((s, i) => { if (s.due && s.status !== 'done') out.push({ kind: 'step', p, i, date: s.due, text: s.text, status: s.status }); });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'project' ? -1 : 1));
}

const relText = (date) => {
  const n = daysTo(date);
  if (n === 0) return t('dl.today');
  if (n === 1) return t('dl.tomorrow');
  if (n === -1) return t('dl.yesterday');
  return n < 0 ? t('dl.ago', { n: -n }) : t('dl.in', { n });
};
const groupOf = (date) => {
  const n = daysTo(date);
  if (n < 0) return 'over';
  if (n === 0) return 'today';
  // the rest of this week (to Sunday), then next week, then later
  const dow = (day0().getDay() + 6) % 7;   // Monday 0
  if (n <= 6 - dow) return 'week';
  if (n <= 13 - dow) return 'next';
  return 'later';
};

// ---------------------------------------------------------------- the strip
// Days as columns from today; week starts get a line and a label; today is marked; one lane per project with a diamond
// for the project's deadline and dots for its steps. Overdue things sit at the left edge, marked.
function strip(items, { weeks, lanes, go, onPick }) {
  const days = weeks * 7;
  const start = iso(day0());
  const box = h('div', { class: 'dl-strip', style: { '--days': days } });
  const axis = h('div', { class: 'dl-axis' });
  let ticks = 0;
  for (let k = 0; k < days; k++) {
    const date = addDays(start, k);
    const d = new Date(`${date}T00:00:00`);
    const monday = d.getDay() === 1;
    if (k === 0 || monday) {
      const at = k / days;
      ticks += 1;
      axis.append(h('span', { class: `dl-tick${k === 0 ? ' now' : ''}${ticks % 2 ? '' : ' odd'}${at > 0.85 ? ' end' : ''}`, style: { left: `${at * 100}%` },
        text: k === 0 ? t('dl.today') : dayName(date, { day: 'numeric', month: 'short' }) }));
    }
  }
  box.append(axis);
  const byLane = new Map(lanes.map((p) => [p.path, []]));
  for (const x of items) byLane.get(x.p.path)?.push(x);
  for (const p of lanes) {
    const list = byLane.get(p.path) || [];
    const lane = h('div', { class: 'dl-lane' });
    paintProject(lane, p.slug);
    const name = h('button', { type: 'button', class: 'dl-lane-name', title: p.title, onclick: () => go(nodeHref(p.path)) }, h('i', { class: 'dl-dot', 'aria-hidden': 'true' }), h('span', { text: p.title }));
    const track = h('div', { class: 'dl-track' });
    // week lines
    for (let k = 1; k < days; k++) if (new Date(`${addDays(start, k)}T00:00:00`).getDay() === 1) track.append(h('i', { class: 'dl-week', style: { left: `${(k / days) * 100}%` } }));
    for (const x of list) {
      const n = daysTo(x.date);
      if (n >= days) continue;
      const at = Math.max(0, n);
      const mark = h('button', {
        type: 'button',
        class: `dl-mark ${x.kind}${n < 0 ? ' over' : ''}`,
        style: { left: `${((at + 0.5) / days) * 100}%` },
        title: `${x.text} · ${p.title} · ${relText(x.date)}`,
        'aria-label': `${x.text}, ${p.title}, ${relText(x.date)}`,
      });
      mark.addEventListener('click', () => onPick(x));
      track.append(mark);
    }
    lane.append(name, track);
    box.append(lane);
  }
  const later = items.filter((x) => daysTo(x.date) >= days).length;
  if (later) box.append(h('p', { class: 'dl-later', text: t('dl.later', { n: later }) }));
  return box;
}

// ---------------------------------------------------------------- the list
function row(x, { go, refresh, showProject = true }) {
  const n = daysTo(x.date);
  const r = h('li', { class: `dl-row ${x.kind}${n < 0 ? ' over' : n <= 2 ? ' soon' : ''}`, dataset: { date: x.date } });
  paintProject(r, x.p.slug);
  const when = h('span', { class: 'dl-when' },
    h('b', { text: dayName(x.date, { weekday: 'short', day: 'numeric', month: 'numeric' }) }),
    h('span', { text: relText(x.date) }));
  const what = h('button', { type: 'button', class: 'dl-what', onclick: () => go(nodeHref(x.p.path)) },
    h('i', { class: `dl-sym ${x.kind}`, 'aria-hidden': 'true' }),
    h('span', { class: 'dl-text', text: x.text }),
    showProject ? h('span', { class: 'dl-proj', text: x.p.title }) : null);
  r.append(when, what);
  if (x.kind === 'step') {
    const act = (label, cls, run, ic) => {
      const b = h('button', { type: 'button', class: `dl-act ${cls}`, title: label, 'aria-label': `${label}: ${x.text}` }, ic ? iconEl(ic) : h('span', { text: cls === 'd1' ? '+1' : '+7' }));
      b.addEventListener('click', run);
      return b;
    };
    const undoDue = (was) => ({ label: t('delete.undo'), run: async () => { await setStepDue(x.p.path, x.i, null, was); refresh(); } });
    const done = async () => {
      await setStepStatus(x.p.path, x.i, 'done');
      toast(t('dl.doneToast', { step: x.text }), 'ok', 5000, { label: t('delete.undo'), run: async () => { await setStepStatus(x.p.path, x.i, x.status || 'open'); refresh(); } });
      refresh();
    };
    // later counts from today for what is overdue
    const later = async (n) => { await setStepDue(x.p.path, x.i, null, addDays(x.date < iso(day0()) ? iso(day0()) : x.date, n)); toast(t('dl.moved'), 'ok', 5000, undoDue(x.date)); refresh(); };
    // on the phone the three sit behind one button, so the row keeps its text
    const more = h('button', { type: 'button', class: 'dl-act dl-more-btn', title: t('dl.more'), 'aria-label': `${t('dl.more')}: ${x.text}`, html: icon('more') });
    more.addEventListener('click', async () => {
      const pick = await actionSheet(x.text, [
        { label: t('dl.done'), value: 'done', icon: 'check' },
        { label: t('dl.plusDay'), value: 'd1', icon: 'calendar' },
        { label: t('dl.plusWeek'), value: 'd7', icon: 'calendar' },
        { label: t('dl.open', { project: x.p.title }), value: 'open', icon: 'target' },
      ]);
      if (pick === 'done') done(); else if (pick === 'd1') later(1); else if (pick === 'd7') later(7); else if (pick === 'open') go(nodeHref(x.p.path));
    });
    r.append(h('span', { class: 'dl-acts' }, act(t('dl.done'), 'done', done, 'check'), act(t('dl.plusDay'), 'd1', () => later(1)), act(t('dl.plusWeek'), 'd7', () => later(7))), more);
  } else {
    const b = h('button', { type: 'button', class: 'dl-act edit', title: t('due.change'), 'aria-label': `${t('due.change')}: ${x.p.title}` }, iconEl('edit'));
    b.addEventListener('click', () => editProjectDue(x.p, x.p.path, refresh));
    r.append(h('span', { class: 'dl-acts' }, b));
  }
  return r;
}

function rangeSwitch(key, weeks, set) {
  return h('div', { class: 'segmented dl-range', role: 'group', 'aria-label': t('dl.range') }, ...RANGES.map((w) => {
    const b = h('button', { type: 'button', class: w === weeks ? 'on' : '', 'aria-pressed': String(w === weeks), text: t('dl.weeks', { n: w }) });
    b.addEventListener('click', () => { savePref(key, w); set(w); });
    return b;
  }));
}

// ---------------------------------------------------------------- Heute
export function deadlinesWidget({ go }) {
  const box = h('div', { class: 'dl-widget' });
  let weeks = RANGES.includes(loadPref('dl.weeks', 5)) ? loadPref('dl.weeks', 5) : 5;
  let showAll = false;
  const draw = () => {
    const items = collectDeadlines();
    box.replaceChildren();
    if (!items.length) {
      box.append(h('p', { class: 'muted small dl-empty', text: t('dl.none') }));
      return;
    }
    const lanes = [];
    for (const x of items) if (!lanes.some((p) => p.path === x.p.path)) lanes.push(x.p);
    const list = h('ul', { class: 'dl-list' });
    const flash = (x) => {
      const el = list.querySelector(`.dl-row[data-date="${x.date}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'nearest' });
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    };
    box.append(h('div', { class: 'dl-head' }, h('span', { class: 'small muted', text: t('dl.count', { n: items.length }) }), rangeSwitch('dl.weeks', weeks, (w) => { weeks = w; draw(); })),
      strip(items, { weeks, lanes, go, onPick: flash }));
    let group = null;
    const shown = showAll ? items : items.filter((x) => daysTo(x.date) < 14 || x.kind === 'project');
    for (const x of shown) {
      const g = groupOf(x.date);
      if (g !== group) { group = g; list.append(h('li', { class: `dl-group ${g}`, text: t(`dl.g.${g}`) })); }
      list.append(row(x, { go, refresh: () => setTimeout(draw, 50) }));
    }
    box.append(list);
    if (shown.length < items.length) {
      const more = h('button', { type: 'button', class: 'link-btn dl-more', text: t('dl.all', { n: items.length }) });
      more.addEventListener('click', () => { showAll = true; draw(); });
      box.append(more);
    }
  };
  draw();
  return box;
}

// ---------------------------------------------------------------- the project page
export function projectDeadlines(p, { path, redraw, go }) {
  const box = h('section', { class: 'dl-band', 'aria-label': t('dl.title') });
  let weeks = RANGES.includes(loadPref('dl.band.weeks', 5)) ? loadPref('dl.band.weeks', 5) : 5;
  const draw = () => {
    // the index may still have the project from before a change: the page's own project wins for its deadline
    const items = collectDeadlines(path).map((x) => (x.kind === 'project' ? { ...x, date: p.due || x.date, text: p.dueWhat || x.text } : x)).filter((x) => x.kind !== 'project' || p.due);
    if (p.due && !items.some((x) => x.kind === 'project')) {
      const me = projects().find((d) => d.path === path);
      if (me) items.unshift({ kind: 'project', p: me, date: p.due, text: p.dueWhat || t('dl.project') });
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    box.replaceChildren();
    const set = h('button', { type: 'button', class: 'btn small dl-set' }, iconEl('calendar'), h('span', { text: t(p.due ? 'dl.projectChange' : 'dl.projectSet') }));
    set.addEventListener('click', () => editProjectDue(p, path, redraw));
    // the project's own deadline always in view, also when it lies beyond the strip
    const own = p.due ? h('button', { type: 'button', class: `dl-own${daysTo(p.due) < 0 ? ' over' : ''}`, title: t('due.change'), onclick: () => editProjectDue(p, path, redraw) },
      h('i', { class: 'dl-sym project', 'aria-hidden': 'true' }), h('b', { text: p.dueWhat || t('dl.project') }),
      h('span', { text: `${dayName(p.due, { weekday: 'short', day: 'numeric', month: 'short' })} · ${relText(p.due)}` })) : null;
    if (own) paintProject(own, p.slug || path.split('/').pop().replace(/\.md$/, ''));
    const head = h('div', { class: 'dl-band-head' }, h('h3', { class: 'dl-band-title', text: t('dl.title') }), own,
      h('span', { class: 'small muted dl-count', text: items.length ? t('dl.count', { n: items.length }) : t('dl.noneHere') }), h('span', { class: 'grow' }),
      items.length ? rangeSwitch('dl.band.weeks', weeks, (w) => { weeks = w; draw(); }) : null, set);
    box.append(head);
    if (!items.length) return;
    const me = items[0].p;
    const list = h('ul', { class: 'dl-list dl-list-short' });
    const flash = (x) => { const el = list.querySelector(`.dl-row[data-date="${x.date}"]`); if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } };
    box.append(strip(items, { weeks, lanes: [me], go, onPick: flash }));
    for (const x of items.filter((y) => y.kind === 'step').slice(0, 3)) list.append(row(x, { go, refresh: () => redraw(), showProject: false }));
    box.append(list);
  };
  draw();
  return box;
}
