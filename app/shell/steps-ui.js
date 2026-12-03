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
// For Python readers: the lights are stored in the Markdown itself ("- [!]", "- [>]", "- [x]", "- [ ]"); the
// functions only change one line of the file (projects.js setStepStatus, toggleStep).
import { h, toast, actionSheet } from '../services/ui.js';
import { icon } from '../services/icons.js';
import { stepJob } from '../services/ai.js';
import { t } from '../i18n/i18n.js';
import { addStep, loadProject, moveStep, nextUp, removeStep, setStepStatus, toggleStep, addSubStep, toggleSubStep, setSubStepStatus, removeSubStep, moveSubStep } from '../services/projects.js';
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
const isFolded = (path, s) => folded.has(foldKey(path, s)) || (s.status === 'done' && !unfolded.has(foldKey(path, s)));

// The sub-steps of step i: a smaller list under it, with a line on the left; tick, light, up/down, remove, add.
function subList(p, i, { path, redraw }) {
  const s = p.steps[i];
  const ul = h('ul', { class: 'steps-subs', 'aria-label': t('steps.subs', { step: s.text }) });
  (s.subs || []).forEach((x, j) => {
    const box = h('input', { type: 'checkbox', checked: x.status === 'done' ? true : null, 'aria-label': x.text });
    box.addEventListener('change', async () => { await toggleSubStep(path, i, j); redraw(); });
    const dot = h('button', { type: 'button', class: 'light-btn small no-drag', title: t('steps.light.change'), 'aria-label': `${t('steps.light.change')}: ${x.text}` }, light(x.status));
    dot.addEventListener('click', async () => {
      const pick = await actionSheet(x.text, LIGHTS.map((st) => ({ label: t(`steps.light.${st}`), value: st, icon: 'dot', color: LIGHT_HEX[st] })));
      if (pick && pick !== x.status) { await setSubStepStatus(path, i, j, pick); redraw(); }
    });
    const up = h('button', { type: 'button', class: 'icon-btn small step-sub-up', title: t('doc.up'), 'aria-label': `${t('doc.up')}: ${x.text}`, html: icon('chevronUp') });
    up.addEventListener('click', async () => { if (await moveSubStep(path, i, j, -1)) redraw(); });
    up.disabled = j === 0;
    const del = h('button', { type: 'button', class: 'icon-btn small step-del', 'aria-label': `${t('action.remove')}: ${x.text}`, title: t('action.remove'), html: icon('close') });
    del.addEventListener('click', async () => { await removeSubStep(path, i, j); redraw(); });
    ul.append(h('li', { class: `step-sub s-${x.status}${x.status === 'done' ? ' done' : ''}` }, dot, h('label', {}, box, h('span', { text: x.text })), up, del));
  });
  const input = h('input', { class: 'field step-sub-input', type: 'text', placeholder: t('steps.sub.add'), 'aria-label': t('steps.sub.addTo', { step: s.text }), enterkeyhint: 'done' });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') { adding.delete(foldKey(path, s)); input.closest('.steps-sub-add')?.setAttribute('hidden', ''); return; }
    if (e.key !== 'Enter' || !input.value.trim()) return;
    e.preventDefault();
    const v = input.value;
    input.value = '';
    adding.add(foldKey(path, s));
    await addSubStep(path, i, v);
    unfolded.add(foldKey(path, s)); folded.delete(foldKey(path, s));
    redraw();
    setTimeout(() => document.querySelector(`.steps-list li[data-step="${i}"] + .steps-sub-wrap .step-sub-input`)?.focus(), 60);
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input && !input.value.trim()) adding.delete(foldKey(path, s)); }, 300));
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
      const del = h('button', { type: 'button', class: 'icon-btn small step-del', 'aria-label': `${t('action.remove')}: ${s.text}`, title: t('action.remove'), html: icon('close') });
      del.addEventListener('click', async () => { await removeStep(path, i); redraw(); });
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
      const ai = s.status === 'done' ? null : h('button', { type: 'button', class: `icon-btn small step-ai no-drag${aiBusy ? ' on' : ''}`, title: t(aiBusy ? 'ai.step.pending' : 'ai.step.btn'), 'aria-label': `${t('ai.step.btn')}: ${s.text}`, html: icon('sparkle') });
      ai?.addEventListener('click', async () => { (await import('./ai-ui.js')).openStepWork({ path, index: i, go: (x) => { location.hash = x; }, redraw }); });
      const row = h('li', { class: `step-main s-${s.status}${s.status === 'done' ? ' done' : ''}${subs.length ? ' has-subs' : ''}`, dataset: { step: String(i) } }, grip, dot, h('label', {}, box, h('span', { text: s.text })), count, ai, addSub, del);
      // drag a step onto another: it goes in front of or behind it (the upper or lower half)
      draggable(row, { data: { kind: 'step', path, i }, label: s.text });
      dropZone(row, {
        accept: (x) => x.kind === 'step' && x.path === path && x.i !== i,
        place: (x, e, el) => half(e, el),
        drop: async (x, place) => { if (await moveStep(path, x.i, i, place)) redraw(); },
      });
      list.append(row);
      const { ul, input: subInput } = subList(p, i, { path, redraw });
      const addBox = h('div', { class: 'steps-sub-add', hidden: adding.has(foldKey(path, s)) ? null : true }, subInput);
      const wrap = h('li', { class: 'steps-sub-wrap', hidden: fold && subs.length ? true : null }, subs.length ? ul : null, addBox);
      addSub.addEventListener('click', () => { adding.add(foldKey(path, s)); wrap.hidden = false; addBox.hidden = false; subInput.focus(); });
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
