// The steps of a project with their lights (0.28.0), for the project's "Next steps" widget and the control panel on
// Start. Every step has a light in front: grey = open, red = next, yellow = handed in / waiting for someone,
// green = done. Tap the light to change it; the box ticks a step off (green) or opens it again. When a step turns
// green or yellow, the board says what you could go on with (the first red step, else the first open one).
// 0.28.1: steps can be dragged into another order (by the dots at the left, or anywhere on the row; on a phone after
// a short press), on the project's board and in the control panel.
//
//   stepsEditor(p, { path, redraw, fields, refocus, compact, skip, after })
//     p        the loaded project (projects.js loadProject: steps with status)
//     compact  done steps fold into one line (the control panel)
//     skip     the index of a step shown elsewhere (the control panel shows the next step on its own)
//   lightButton(p, i, { path, redraw, after })  the light of one step as a button that changes it
//     after    after a step turned green or yellow: (project, status) → shows a hint; default: the next step here
//
// 0.47.1 (ENTE 10.12.): long texts show two lines (a tap shows all), a step is edited in place (double-click or ⋯),
// copied (as text, below as a new step, into another project), removed with Undo; the buttons appear with the
// mouse, ⋯ has everything (on a phone only ⋯). The field for a new sub-step no longer depends on a :has() rule.
//
// For Python readers: the lights are stored in the Markdown itself ("- [!]", "- [>]", "- [x]", "- [ ]"); the
// functions only change one line of the file (projects.js setStepStatus, toggleStep).
import { h, toast, actionSheet, copyText } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { stepJob } from '../services/ai.js';
import { t } from '../i18n/i18n.js';
import { addStep, loadProject, moveStep, nextUp, removeStep, setStepStatus, toggleStep, addSubStep, toggleSubStep, setSubStepStatus, removeSubStep, moveSubStep, renameStep, renameSubStep, copyStep, stepPlain, relocateStep, projects } from '../services/projects.js';
import { draggable, dropZone, half } from './drag.js';

const iconEl = (name, cls = '') => h('span', { class: `icon ${cls}`, html: icon(name) });
// the colours of the lights, also for the menu (which wants hex values)
export const LIGHT_HEX = { open: '#94a3b8', next: '#e5484d', wait: '#d9a406', done: '#1e9e48' };
export const LIGHTS = ['next', 'wait', 'done', 'open'];

// A small round light, also used on Start for the other projects.
export const light = (status, title = '') => h('span', { class: `light s-${status}`, title: title || t(`steps.light.${status}`), 'aria-hidden': title ? null : 'true' });

// After a step turned green or yellow: what to go on with in this project.
export async function hintNext(p) {
  const fresh = await loadProject(p.path).catch(() => null);
  const step = fresh && nextUp(fresh.steps);
  toast(step ? t('steps.goOn', { step: step.text }) : t('steps.allDone'), 'ok', 6000);
}

// 0.47.3 (ENTE 10.12.: on Today a yellow light stood beside an open step): the light in a project's line is the light
// of the step shown there; only when no step is left, the project's (green: all done). What waits is a chip beside it.
export function rowLight(p) {
  const s = p.steps || {};
  const st = s.next ? (s.nextStatus || 'open') : s.wait ? 'wait' : s.done && !s.open ? 'done' : 'open';
  return light(st);
}

// The light of step i as a button: a tap offers the four lights.
export function lightButton(p, i, { path, redraw, after = hintNext }) {
  const s = p.steps[i];
  const dot = h('button', { type: 'button', class: 'light-btn no-drag', title: t('steps.light.change'), 'aria-label': `${t('steps.light.change')}: ${s.text} (${t(`steps.light.${s.status}`)})` }, light(s.status));
  dot.addEventListener('click', async () => {
    const pick = await actionSheet(s.text, LIGHTS.map((st) => ({ label: t(`steps.light.${st}`), value: st, icon: 'dot', color: LIGHT_HEX[st], detail: t(`steps.light.${st}.hint`) })));
    if (!pick || pick === s.status) return;
    await setStepStatus(path, i, pick);
    if (pick === 'done' || pick === 'wait') await after(p, pick);
    redraw();
  });
  return dot;
}

// 0.40.4: which steps have their sub-steps folded away (this device, while the app runs; done steps start folded)
const unfolded = new Set();
const folded = new Set();
const foldKey = (path, s) => `${path}#${s.text}`;
const adding = new Set();   // steps whose "sub-step …" field stays open after Enter (to type several)
const opened = new Set();   // 0.47.1: long texts shown in full (otherwise two lines)
const isFolded = (path, s) => folded.has(foldKey(path, s)) || (s.status === 'done' && !unfolded.has(foldKey(path, s)));

// 0.47.1 (ENTE 10.12.: "steps sollen bearbeitet werden können"): the text of a step in place. A long text shows two
// lines; a tap shows all of it (and folds it again). Double-click, or "Edit" in the menu, edits it right there:
// Enter keeps, Escape cancels, leaving the field keeps.
function stepText(text, key, { onEdit }) {
  const el = h('span', { class: `step-text${opened.has(key) ? ' open' : ''}`, text, title: text });
  // 0.47.2: the second click of a double-click is caught here (the dblclick event did not always come once the first
  // click had folded a long text: the list moved under the pointer). So a single click folds a moment later, once it is
  // clear that no second click follows.
  let wait = 0;
  el.addEventListener('click', () => {
    if (wait) { clearTimeout(wait); wait = 0; if (el.isConnected) onEdit(); return; }
    wait = setTimeout(() => {
      wait = 0;
      if (el.classList.contains('open')) { el.classList.remove('open'); opened.delete(key); return; }
      if (el.scrollHeight > el.clientHeight + 2) { el.classList.add('open'); opened.add(key); }
    }, 300);
  });
  el.addEventListener('dblclick', (e) => e.preventDefault());
  return el;
}
export function editInPlace(el, value, save) {
  const area = h('textarea', { class: 'field step-edit', rows: '1', enterkeyhint: 'done', 'aria-label': t('steps.edit') });
  area.value = value;
  const fit = () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 2}px`; };
  let done = false;
  const finish = async (keepIt) => {
    if (done) return;
    done = true;
    const v = area.value.replace(/\s+/g, ' ').trim();
    if (keepIt && v && v !== value) await save(v);
    else area.replaceWith(el);
  };
  area.addEventListener('input', fit);
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  area.addEventListener('blur', () => finish(true));
  // a drag must not start from the field
  area.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.replaceWith(area);
  fit();
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
  return area;
}

const copied = (ok) => toast(t(ok ? 'steps.copied' : 'node.copyFailed'), ok ? 'ok' : 'error');
// 0.47.1 (ENTE 10.12.: "möchte steps kopieren können"): copy a step (with its sub-steps) as text, right below as a
// new step, or into another project. Copies start open.
async function copyMenu(p, step, { path, redraw, after }) {
  const others = projects().filter((x) => x.path !== path && !x.conflict && x.state !== 'done');
  const pick = await actionSheet(t('steps.copy.title', { step: step.text }), [
    { label: t('steps.copy.text'), detail: t('steps.copy.text.hint'), value: 'text', icon: 'copy' },
    { label: t('steps.copy.here'), detail: t('steps.copy.here.hint'), value: 'here', icon: 'plus' },
    ...(others.length ? ['-', ...others.map((x) => ({ label: t('steps.copy.to', { project: x.title }), value: x.path, icon: 'target' }))] : []),
  ]);
  if (!pick) return;
  if (pick === 'text') { copied(await copyText(stepPlain(step))); return; }
  if (pick === 'here') { await copyStep(path, step, { after, fresh: true }); toast(t('steps.copy.done.here'), 'ok'); redraw(); return; }
  const target = others.find((x) => x.path === pick);
  await copyStep(pick, step, { fresh: true });
  toast(t('steps.copy.done.to', { project: target?.title || '' }), 'ok', 5000, { label: t('steps.copy.open'), run: () => { location.hash = `#/n/${pick.split('/').map(encodeURIComponent).join('/')}`; } });
}

// Removing a step (with its sub-steps) can be undone: it comes back where it was, with its lights.
async function removeWithUndo(path, i, step, redraw) {
  await removeStep(path, i);
  redraw();
  toast(t('steps.removed', { step: step.text.slice(0, 60) }), 'ok', 8000, { label: t('delete.undo'), run: async () => {
    const at = await copyStep(path, step, { after: i - 1 });
    if (i === 0 && at > 0) await moveStep(path, at, 0, 'before');
    redraw();
  } });
}

const moreBtn = (label, cls = '') => h('button', { type: 'button', class: `icon-btn small step-more no-drag ${cls}`, title: t('steps.more'), 'aria-label': `${t('steps.more')}: ${label}`, 'aria-haspopup': 'menu', html: icon('more') });

// The sub-steps of step i: a smaller list under it, with a line on the left; tick, light, ⋯ (edit, copy, up, down,
// remove), add.
function subList(p, i, { path, redraw }) {
  const s = p.steps[i];
  const ul = h('ul', { class: 'steps-subs', 'aria-label': t('steps.subs', { step: s.text }) });
  const subs = s.subs || [];
  subs.forEach((x, j) => {
    const box = h('input', { type: 'checkbox', checked: x.status === 'done' ? true : null, 'aria-label': x.text });
    box.addEventListener('change', async () => { await toggleSubStep(path, i, j); redraw(); });
    const dot = h('button', { type: 'button', class: 'light-btn small no-drag', title: t('steps.light.change'), 'aria-label': `${t('steps.light.change')}: ${x.text}` }, light(x.status));
    dot.addEventListener('click', async () => {
      const pick = await actionSheet(x.text, LIGHTS.map((st) => ({ label: t(`steps.light.${st}`), value: st, icon: 'dot', color: LIGHT_HEX[st] })));
      if (pick && pick !== x.status) { await setSubStepStatus(path, i, j, pick); redraw(); }
    });
    const edit = () => editInPlace(text, x.text, async (v) => { await renameSubStep(path, i, j, v); redraw(); });
    const text = stepText(x.text, `${path}#${i}.${j}#${x.text}`, { onEdit: edit });
    const more = moreBtn(x.text);
    more.addEventListener('click', async () => {
      const pick = await actionSheet(x.text, [
        { label: t('steps.edit'), value: 'edit', icon: 'edit' },
        { label: t('steps.copy.text'), value: 'copy', icon: 'copy' },
        { label: t('steps.sub.outdent'), detail: t('steps.sub.outdent.hint'), value: 'out', icon: 'chevronLeft' },
        { label: t('steps.sub.toStep'), detail: t('steps.sub.toStep.hint'), value: 'step', icon: 'plus' },
        { label: t('doc.up'), value: 'up', icon: 'chevronUp', disabled: j === 0 },
        { label: t('doc.down'), value: 'down', icon: 'chevronDown', disabled: j === subs.length - 1 },
        '-',
        { label: t('action.remove'), value: 'remove', icon: 'trash', danger: true },
      ]);
      if (pick === 'edit') edit();
      else if (pick === 'copy') copied(await copyText(x.text));
      else if (pick === 'step') { await copyStep(path, { text: x.text, status: 'open' }, { after: i }); toast(t('steps.copy.done.here'), 'ok'); redraw(); }
      else if (pick === 'out') { if (await relocateStep(path, { i, j }, { i, place: 'after' })) redraw(); }
      else if (pick === 'up' || pick === 'down') { if (await moveSubStep(path, i, j, pick === 'up' ? -1 : 1)) redraw(); }
      else if (pick === 'remove') {
        await removeSubStep(path, i, j); redraw();
        toast(t('steps.removed', { step: x.text.slice(0, 60) }), 'ok', 8000, { label: t('delete.undo'), run: async () => { await addSubStep(path, i, x.text); for (let k = subs.length - 1; k > j; k--) await moveSubStep(path, i, k, -1); if (x.status !== 'open') await setSubStepStatus(path, i, j, x.status); redraw(); } });
      }
    });
    const li = h('li', { class: `step-sub s-${x.status}${x.status === 'done' ? ' done' : ''}` }, dot, h('label', { class: 'step-check' }, box), text, more);
    // 0.47.2: a sub-step can be dragged: beside another sub-step (also of another step) or onto a step (see below)
    draggable(li, { data: { kind: 'sub', path, i, j }, label: x.text });
    dropZone(li, {
      accept: (d) => (d.kind === 'sub' || d.kind === 'step') && d.path === path && !(d.kind === 'sub' && d.i === i && d.j === j) && !(d.kind === 'step' && d.i === i),
      place: (d, e, el) => half(e, el),
      drop: async (d, place) => { if (await relocateStep(path, { i: d.i, j: d.kind === 'sub' ? d.j : undefined }, { i, j, place })) redraw(); },
    });
    ul.append(li);
  });
  const input = h('input', { class: 'field step-sub-input', type: 'text', placeholder: t('steps.sub.add'), 'aria-label': t('steps.sub.addTo', { step: s.text }), enterkeyhint: 'done' });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { adding.delete(foldKey(path, s)); const box = input.closest('.steps-sub-add'); box?.setAttribute('hidden', ''); const wrap = box?.closest('.steps-sub-wrap'); if (wrap && !subs.length) wrap.hidden = true; return; }
    if (e.key !== 'Enter' || e.isComposing || !input.value.trim()) return;
    e.preventDefault();
    const v = input.value;
    input.value = '';
    adding.add(foldKey(path, s));
    await addSubStep(path, i, v);
    unfolded.add(foldKey(path, s)); folded.delete(foldKey(path, s));
    redraw();
    setTimeout(() => document.querySelector(`.steps-list li[data-step="${i}"] + .steps-sub-wrap .step-sub-input`)?.focus(), 60);
  });
  // 0.47.2 (ENTE 10.12.: "soll sich auch wieder schließen, wenn der Fokus verloren geht, ohne dass etwas geschrieben
  // wurde"): an empty field closes when you leave it
  input.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === input || input.value.trim() || !input.isConnected) return;
    adding.delete(foldKey(path, s));
    const box = input.closest('.steps-sub-add');
    box?.setAttribute('hidden', '');
    const wrap = box?.closest('.steps-sub-wrap');
    if (wrap && !subs.length) wrap.hidden = true;
  }, 250));
  return { ul, input };
}

export function stepsEditor(p, { path, redraw, fields = {}, refocus = { set() {} }, compact = false, skip = -1, after = hintNext }) {
  const list = h('ul', { class: 'steps-list' });
  const done = p.steps.filter((s) => s.status === 'done').length;
  let showDone = !compact;
  const changed = async (status) => { if (status === 'done' || status === 'wait') await after(p, status); };
  const draw = () => {
    list.replaceChildren();
    p.steps.forEach((s, i) => {
      if ((s.status === 'done' && !showDone) || i === skip) return;
      const dot = lightButton(p, i, { path, redraw, after });
      const box = h('input', { type: 'checkbox', checked: s.status === 'done' ? true : null, 'aria-label': s.text });
      box.addEventListener('change', async () => {
        await toggleStep(path, i);
        await changed(s.status === 'done' ? 'open' : 'done');
        redraw();
      });
      const grip = h('span', { class: 'step-grip', title: t('steps.drag'), 'aria-hidden': 'true', html: icon('grip') });
      // sub-steps (0.40.4): a count to fold them, "+" to add one
      const subs = s.subs || [];
      const doneSubs = subs.filter((x) => x.status === 'done').length;
      const fold = isFolded(path, s);
      const count = subs.length ? h('button', { type: 'button', class: 'chip small step-subcount no-drag', 'aria-expanded': String(!fold), title: t(fold ? 'steps.sub.show' : 'steps.sub.hide'), text: `${doneSubs}/${subs.length}` }) : null;
      count?.addEventListener('click', () => { const k = foldKey(path, s); if (isFolded(path, s)) { folded.delete(k); unfolded.add(k); } else { folded.add(k); unfolded.delete(k); } draw(); });
      const addSub = h('button', { type: 'button', class: 'icon-btn small step-addsub no-drag', title: t('steps.sub.add'), 'aria-label': t('steps.sub.addTo', { step: s.text }), html: icon('plus') });
      // 0.42 "Claude macht diesen Schritt": a sparkle on open steps; it glows while a job of Claude waits for this step
      const aiBusy = s.status !== 'done' && !!stepJob(path, s.text);
      const openAi = async () => { (await import('./ai-ui.js')).openStepWork({ path, index: i, go: (x) => { location.hash = x; }, redraw }); };
      const ai = s.status === 'done' ? null : h('button', { type: 'button', class: `icon-btn small step-ai no-drag${aiBusy ? ' on' : ''}`, title: t(aiBusy ? 'ai.step.pending' : 'ai.step.btn'), 'aria-label': `${t('ai.step.btn')}: ${s.text}`, html: icon('sparkle') });
      ai?.addEventListener('click', openAi);
      const del = h('button', { type: 'button', class: 'icon-btn small step-del no-drag', 'aria-label': `${t('action.remove')}: ${s.text}`, title: t('action.remove'), html: icon('close') });
      del.addEventListener('click', () => removeWithUndo(path, i, s, redraw));
      // 0.47.1: the text wraps beside the light (two lines, a tap shows all); the buttons come with the mouse (or ⋯)
      const edit = () => editInPlace(text, s.text, async (v) => {
        const k = foldKey(path, s);
        if (unfolded.delete(k)) unfolded.add(`${path}#${v}`);
        if (folded.delete(k)) folded.add(`${path}#${v}`);
        await renameStep(path, i, v); redraw();
      });
      const text = stepText(s.text, `${path}#${s.text}`, { onEdit: edit });
      const more = moreBtn(s.text);
      const wrap = h('li', { class: 'steps-sub-wrap' });
      const openAdd = () => { adding.add(foldKey(path, s)); wrap.hidden = false; addBox.hidden = false; subInput.focus(); };
      more.addEventListener('click', async () => {
        const pick = await actionSheet(s.text, [
          { label: t('steps.edit'), value: 'edit', icon: 'edit' },
          { label: t('steps.sub.add.menu'), value: 'sub', icon: 'plus' },
          { label: t('steps.copy'), detail: t('steps.copy.hint'), value: 'copy', icon: 'copy' },
          ...(i > 0 ? [{ label: t('steps.indent'), detail: t('steps.indent.hint', { step: p.steps[i - 1].text.slice(0, 50) }), value: 'indent', icon: 'chevronRight' }] : []),
          ...(s.status === 'done' ? [] : [{ label: t('ai.step.btn'), value: 'ai', icon: 'sparkle' }]),
          '-',
          { label: t('action.remove'), detail: subs.length ? t('steps.remove.subs', { n: subs.length }) : '', value: 'remove', icon: 'trash', danger: true },
        ]);
        if (pick === 'edit') edit();
        else if (pick === 'sub') openAdd();
        else if (pick === 'copy') copyMenu(p, s, { path, redraw, after: i });
        else if (pick === 'ai') openAi();
        else if (pick === 'indent') { if (await relocateStep(path, { i }, { i: i - 1, place: 'into' })) { const k = foldKey(path, p.steps[i - 1]); unfolded.add(k); folded.delete(k); redraw(); } }
        else if (pick === 'remove') removeWithUndo(path, i, s, redraw);
      });
      const tools = h('span', { class: 'step-tools' }, ai, addSub, del);
      const row = h('li', { class: `step-main s-${s.status}${s.status === 'done' ? ' done' : ''}${subs.length ? ' has-subs' : ''}${aiBusy ? ' ai-busy' : ''}`, dataset: { step: String(i) } }, grip, dot, h('label', { class: 'step-check' }, box), text, count, tools, more);
      // drag a step onto another: it goes in front of or behind it (the upper or lower half)
      draggable(row, { data: { kind: 'step', path, i }, label: s.text });
      // 0.47.2: onto the middle of a step: it becomes its sub-step (a sub-step dragged here, or a whole step); upper or
      // lower part: a step of its own in front of or behind it
      dropZone(row, {
        accept: (x) => (x.kind === 'step' || x.kind === 'sub') && x.path === path && !(x.kind === 'step' && x.i === i),
        place: (x, e, el) => { const r = el.getBoundingClientRect(); const y = (e.clientY - r.top) / r.height; return y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'into'; },
        drop: async (x, place) => {
          const ok = x.kind === 'step' && place !== 'into' ? await moveStep(path, x.i, i, place) : await relocateStep(path, { i: x.i, j: x.kind === 'sub' ? x.j : undefined }, { i, place });
          if (ok) { if (place === 'into') { unfolded.add(foldKey(path, s)); folded.delete(foldKey(path, s)); } redraw(); }
        },
      });
      list.append(row);
      const { ul, input: subInput } = subList(p, i, { path, redraw });
      const isAdding = adding.has(foldKey(path, s));
      const addBox = h('div', { class: 'steps-sub-add', hidden: isAdding ? null : true }, subInput);
      // 0.47.1: shown or not is decided here, not by a :has() rule (Safari did not show the field: ENTE 10.12.)
      wrap.hidden = !((subs.length && !fold) || isAdding);
      wrap.append(...(subs.length ? [ul] : []), addBox);
      addSub.addEventListener('click', openAdd);
      list.append(wrap);
    });
    if (compact && done) {
      const fold = h('button', { type: 'button', class: 'link-btn steps-fold small' }, iconEl('check'), h('span', { text: t(showDone ? 'steps.hideDone' : 'steps.showDone', { n: done }) }));
      fold.addEventListener('click', () => { showDone = !showDone; draw(); });
      list.append(h('li', { class: 'steps-fold-row' }, fold));
    }
  };
  draw();
  const input = h('input', { class: 'field step-input', type: 'text', placeholder: t('project.step.add'), 'aria-label': t('project.step.add'), enterkeyhint: 'done' });
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    e.preventDefault();
    await addStep(path, input.value);
    refocus.set('step');
    redraw();
  });
  fields.step = input;
  return h('div', { class: 'project-steps' }, list, input);
}
