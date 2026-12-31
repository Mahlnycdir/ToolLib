// Deadlines (0.48.1.1, ENTE 15.12.: "dieses Kalender-Widget … wo dann alle Fristen angezeigt wurden, schön
// untereinander … auf der Startseite, und für jedes Projekt selber nochmal so eine Fristenleiste").
// Everything comes from what Loom already knows: a project's deadline (`due`, `due_what`) and the deadline at the end
// of a step line (📅 YYYY-MM-DD). Nothing new is stored, except how many weeks the strip shows.
//   deadlinesWidget({ go })        Heute: a calendar (closed: this week), open: today / week / month / all, day by day
//   projectDeadlines(p, { path, redraw })   the project page: the same strip for this project only, and what is next
import { h, toast, loadPref, savePref, actionSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { t, getLang } from '../i18n/i18n.js';
import { projects, setStepDue, setStepStatus, setSubStepStatus } from '../services/projects.js';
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

// 0.59.9 (ENTE 30.12.: "+7 … alles auf den 6. Januar"): a row you just moved with +1 or +7 keeps its place in the list
// until you leave it. Before, it jumped away at once and the next tap on the same spot moved another deadline.
// held: which row → the date it had, and so its place (`slot`); `date` is always the real one.
const held = new Map();
const hosts = new Map();   // box on the page → its draw
const keyOf = (x) => JSON.stringify([x.p.path, x.i?.text ?? '', x.j ? x.j.text : null, x.i?.i ?? -1, x.j?.i ?? -1]);
const inOrder = (a, b) => a.slot.localeCompare(b.slot) || (a.kind === b.kind ? 0 : a.kind === 'project' ? -1 : 1);
function letGo(e) {
  // a finger that lifts is not a leave; the sheet and the undo button belong to the row
  if ((e.type === 'pointermove' && e.pointerType !== 'mouse') || e.target?.closest?.('.dl-widget, .dl-band, .modal-backdrop, .sheet-backdrop, #toast')) return;
  const live = [...hosts].filter(([box]) => box.isConnected);
  if (!live.length && e.type === 'pointermove') return;   // the page is just being drawn again
  release();
  setTimeout(() => { for (const [, draw] of live) draw(); }, 0);
}
function release() {
  held.clear();
  document.removeEventListener('pointermove', letGo, true);
  document.removeEventListener('click', letGo, true);
}
function hold(x) {
  if (!held.has(keyOf(x))) held.set(keyOf(x), x.slot);
  document.addEventListener('pointermove', letGo, true);
  document.addEventListener('click', letGo, true);
}
function host(box, draw) {
  for (const b of hosts.keys()) if (!b.isConnected) hosts.delete(b);
  hosts.set(box, draw);
}

// Every open deadline: projects that are not finished, steps that are not done.
export function collectDeadlines(only = null) {
  const out = [];
  for (const p of projects()) {
    if (p.state === 'done' || (only && p.path !== only)) continue;
    if (p.due) out.push({ kind: 'project', p, date: p.due, text: p.dueWhat || t('dl.project') });
    // 0.56.1: sub-steps too (j), unless their step is done
    (p.steps?.list || []).forEach((s, i) => {
      if (s.status === 'done') return;
      if (s.due) out.push({ kind: 'step', p, i: { i, text: s.text }, j: null, date: s.due, text: s.text, status: s.status });
      s.subs.forEach((x, j) => { if (x.due && x.status !== 'done') out.push({ kind: 'step', p, i: { i, text: s.text }, j: { i: j, text: x.text }, date: x.due, text: x.text, status: x.status }); });
    });
  }
  for (const x of out) x.slot = held.get(keyOf(x)) || x.date;
  return out.sort(inOrder);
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
function row(x, { go, refresh, showProject = true, compact = false }) {
  const n = daysTo(x.date);
  const r = h('li', { class: `dl-row ${x.kind}${n < 0 ? ' over' : n <= 2 ? ' soon' : ''}${compact ? ' compact' : ''}`, dataset: { date: x.date } });
  paintProject(r, x.p.slug);
  const when = h('span', { class: 'dl-when' },
    h('b', { text: dayName(x.date, { weekday: 'short', day: 'numeric', month: 'numeric' }) }),
    h('span', { text: relText(x.date) }));
  const what = h('button', { type: 'button', class: 'dl-what', onclick: () => go(nodeHref(x.p.path)) },
    h('i', { class: `dl-sym ${x.kind}`, 'aria-hidden': 'true' }),
    h('span', { class: 'dl-text', text: x.text }),
    showProject ? h('span', { class: 'dl-proj', text: x.p.title }) : null);
  if (compact && (n < 0 || x.slot !== x.date)) what.append(h('span', { class: `dl-late${n < 0 ? '' : ' moved'}`, text: relText(x.date) }));
  r.append(...(compact ? [what] : [when, what]));
  if (x.kind === 'step') {
    const act = (label, cls, run, ic) => {
      const b = h('button', { type: 'button', class: `dl-act ${cls}`, title: label, 'aria-label': `${label}: ${x.text}` }, ic ? iconEl(ic) : h('span', { text: cls === 'd1' ? '+1' : '+7' }));
      b.addEventListener('click', run);
      return b;
    };
    const undoDue = (was) => ({ label: t('delete.undo'), run: async () => { await setStepDue(x.p.path, x.i, x.j, was); refresh(); } });
    const light = (st) => (x.j == null ? setStepStatus(x.p.path, x.i, st) : setSubStepStatus(x.p.path, x.i, x.j, st));
    const done = async () => {
      await light('done');
      toast(t('dl.doneToast', { step: x.text }), 'ok', 5000, { label: t('delete.undo'), run: async () => { await light(x.status || 'open'); refresh(); } });
      refresh();
    };
    // 0.59.9: later counts from the deadline's own date, also when it is overdue (14 days over, +7: still 7 days over)
    const later = async (n) => {
      let was = ''; let now = '';
      hold(x);
      const ok = await setStepDue(x.p.path, x.i, x.j, (due) => { was = due; now = addDays(due || x.date, n); return now; });
      if (ok) toast(t('dl.moved', { day: dayName(now, { weekday: 'short', day: 'numeric', month: 'numeric' }), rel: daysTo(now) < 0 ? t('dl.still', { n: -daysTo(now) }) : relText(now) }), 'ok', 5000, undoDue(was));
      refresh();
    };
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
// 0.48.1.2 (ENTE 16.12.): the long list made Heute unreadable. Now a calendar first: closed it is one week with a dot
// per deadline ("oh, heute sind einige Punkte da"); open it shows today, the week, the month or everything, the
// calendar for that span and the deadlines of it, day by day. Tap a day: only that day.
const SPANS = ['today', 'week', 'month', 'all'];
const ROWS_AT_ONCE = 8;

const monday = (date) => { const d = new Date(`${date}T00:00:00`); return addDays(date, -((d.getDay() + 6) % 7)); };
const monthStart = (date) => `${date.slice(0, 8)}01`;
const monthEnd = (date) => { const d = new Date(`${date.slice(0, 8)}01T00:00:00`); d.setMonth(d.getMonth() + 1); d.setDate(0); return iso(d); };

// which deadlines a span shows; overdue ones always come along, they are not done
function inSpan(items, span, picked) {
  const today = iso(day0());
  if (picked) return items.filter((x) => x.slot === picked);
  const until = span === 'today' ? today : span === 'week' ? addDays(monday(today), 6) : span === 'month' ? monthEnd(today) : null;
  return items.filter((x) => x.slot < today || !until || x.slot <= until);
}

// a calendar: one week (closed, today, week) or the month; each day a number and dots in the colours of its projects
function calendar(items, { span, picked, onDay }) {
  const today = iso(day0());
  const byDay = new Map();
  for (const x of items) { const l = byDay.get(x.date) || []; l.push(x); byDay.set(x.date, l); }
  const month = span === 'month';
  const from = month ? monday(monthStart(today)) : monday(today);
  const to = month ? addDays(monday(monthEnd(today)), 6) : addDays(from, 6);
  const grid = h('div', { class: `dl-cal${month ? ' month' : ''}`, role: 'grid', 'aria-label': t('dl.title') });
  for (let k = 0; k < 7; k++) grid.append(h('span', { class: 'dl-wd', 'aria-hidden': 'true', text: dayName(addDays(from, k), { weekday: 'short' }).replace('.', '') }));
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const list = byDay.get(date) || [];
    const other = month && date.slice(0, 7) !== today.slice(0, 7);
    const cls = ['dl-day', date === today && 'today', date === picked && 'sel', date < today && 'past', other && 'other', list.length && 'has',
      list.some(() => date < today) && 'over'].filter(Boolean).join(' ');
    const dots = h('span', { class: 'dl-pts', 'aria-hidden': 'true' });
    for (const x of list.slice(0, 3)) { const i = h('i', { class: `dl-pt ${x.kind}` }); paintProject(i, x.p.slug); dots.append(i); }
    if (list.length > 3) dots.append(h('em', { text: `+${list.length - 3}` }));
    const label = `${dayName(date, { weekday: 'long', day: 'numeric', month: 'long' })}: ${list.length ? t('dl.count', { n: list.length }) : t('dl.noneHere')}`;
    const b = h('button', { type: 'button', class: cls, 'aria-label': label, 'aria-pressed': String(date === picked) },
      h('b', { text: String(Number(date.slice(8))) }), dots);
    b.addEventListener('click', () => onDay(date === picked ? null : date));
    grid.append(b);
  }
  return grid;
}

// the list, day by day; overdue first under one heading
function dayList(items, { go, refresh, limit }) {
  const list = h('ul', { class: 'dl-list dl-days' });
  const today = iso(day0());
  let head = null;
  for (const x of items.slice(0, limit)) {
    const key = x.slot < today ? 'over' : x.slot;
    if (key !== head) {
      head = key;
      const text = key === 'over' ? t('dl.g.over') : `${dayName(x.slot, { weekday: 'short', day: 'numeric', month: 'numeric' })} · ${relText(x.slot)}`;
      list.append(h('li', { class: `dl-group${key === 'over' ? ' over' : key === today ? ' now' : ''}`, text }));
    }
    list.append(row(x, { go, refresh, compact: true }));
  }
  return list;
}

export function deadlinesWidget({ go }) {
  const box = h('div', { class: 'dl-widget' });
  let open = loadPref('dl.open', false) === true;
  let span = SPANS.includes(loadPref('dl.span', 'week')) ? loadPref('dl.span', 'week') : 'week';
  let picked = null;
  let all = false;
  const draw = () => {
    const items = collectDeadlines();
    box.replaceChildren();
    box.classList.toggle('open', open);
    if (!items.length) {
      box.append(h('p', { class: 'muted small dl-empty', text: t('dl.none') }));
      return;
    }
    const today = iso(day0());
    const over = items.filter((x) => x.date < today).length;
    const now = items.filter((x) => x.date === today).length;
    const week = items.filter((x) => x.date >= today && x.date <= addDays(monday(today), 6)).length;
    const toggle = h('button', { type: 'button', class: 'dl-toggle', 'aria-expanded': String(open) },
      h('span', { class: 'dl-sum' },
        over ? h('span', { class: 'dl-chip over', text: t('dl.sum.over', { n: over }) }) : null,
        h('span', { class: `dl-chip${now ? ' now' : ''}`, text: t('dl.sum.today', { n: now }) }),
        h('span', { class: 'dl-chip', text: t('dl.sum.week', { n: week }) })),
      h('span', { class: 'dl-fold' }, h('span', { text: t(open ? 'dl.collapse' : 'dl.expandShort') }), h('span', { class: 'dl-chev', html: icon('chevronDown') })));
    toggle.addEventListener('click', () => { open = !open; picked = null; release(); all = false; savePref('dl.open', open); draw(); });
    box.append(toggle);
    const onDay = (d) => { release(); picked = d; all = false; if (d && !open) { open = true; savePref('dl.open', true); } draw(); };
    if (!open) { box.append(calendar(items, { span: 'week', picked, onDay })); return; }
    const sw = h('div', { class: 'segmented dl-range dl-spans', role: 'group', 'aria-label': t('dl.span') }, ...SPANS.map((s) => {
      const b = h('button', { type: 'button', class: s === span && !picked ? 'on' : '', 'aria-pressed': String(s === span && !picked), text: t(`dl.span.${s}`) });
      b.addEventListener('click', () => { span = s; picked = null; release(); all = false; savePref('dl.span', s); draw(); });
      return b;
    }));
    box.append(sw);
    if (span !== 'all' || picked) box.append(calendar(items, { span: span === 'month' ? 'month' : 'week', picked, onDay }));
    const shown = inSpan(items, span, picked);
    if (picked) {
      const clear = h('button', { type: 'button', class: 'dl-picked', title: t('dl.dayAll') },
        h('span', { text: dayName(picked, { weekday: 'long', day: 'numeric', month: 'long' }) }), h('span', { class: 'ic-wrap', html: icon('close'), 'aria-hidden': 'true' }));
      clear.addEventListener('click', () => onDay(null));
      box.append(clear);
    }
    if (!shown.length) { box.append(h('p', { class: 'muted small dl-empty', text: t(picked ? 'dl.dayEmpty' : 'dl.spanEmpty') })); }
    else box.append(dayList(shown, { go, refresh: () => setTimeout(draw, 50), limit: all ? shown.length : ROWS_AT_ONCE }));
    const foot = h('div', { class: 'dl-foot' });
    if (!all && shown.length > ROWS_AT_ONCE) {
      const more = h('button', { type: 'button', class: 'link-btn', text: t('dl.all', { n: shown.length }) });
      more.addEventListener('click', () => { all = true; draw(); });
      foot.append(more);
    }
    const close = h('button', { type: 'button', class: 'link-btn dl-close', text: t('dl.collapse') });
    close.addEventListener('click', () => { open = false; picked = null; release(); all = false; savePref('dl.open', false); draw(); box.scrollIntoView?.({ block: 'nearest' }); });
    foot.append(close);
    box.append(foot);
  };
  draw();
  host(box, draw);
  return box;
}

// ---------------------------------------------------------------- the project page
export function projectDeadlines(p, { path, redraw, go }) {
  const box = h('section', { class: 'dl-band', 'aria-label': t('dl.title') });
  let weeks = RANGES.includes(loadPref('dl.band.weeks', 5)) ? loadPref('dl.band.weeks', 5) : 5;
  const draw = () => {
    // the index may still have the project from before a change: the page's own project wins for its deadline
    const items = collectDeadlines(path).map((x) => (x.kind === 'project' ? { ...x, date: p.due || x.date, slot: p.due || x.date, text: p.dueWhat || x.text } : x)).filter((x) => x.kind !== 'project' || p.due);
    if (p.due && !items.some((x) => x.kind === 'project')) {
      const me = projects().find((d) => d.path === path);
      if (me) items.unshift({ kind: 'project', p: me, date: p.due, slot: p.due, text: p.dueWhat || t('dl.project') });
    }
    items.sort(inOrder);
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
  host(box, draw);
  return box;
}
