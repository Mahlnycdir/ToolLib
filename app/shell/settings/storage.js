// Settings › Offline & storage (0.39.4): what this device keeps, how much space it takes and how much is left,
// which packs you want here (kept up to date, only what is missing is fetched), and deleting exactly what you pick.
import { h, toast, confirmDialog, formatBytes } from '../../services/ui.js';
import { t } from '../../i18n/i18n.js';
import { PACKS, appBytes, keepWanted, knowledgeBytes, leftovers, removeLeftovers, requestPersist, setWanted, space, wanted } from '../../services/offline.js';
import { explainSyncError, pendingChanges, removeLocalCopy } from '../../services/sync.js';
import { card, iconEl } from './parts.js';

const size = (n) => formatBytes(Math.round(n || 0));
const meter = (part, whole, label) => {
  const pct = whole ? Math.min(100, Math.round((part / whole) * 100)) : 0;
  return h('span', { class: 'meter', role: 'progressbar', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, h('span', { style: { width: `${pct}%` } }));
};

export function storageCards({ onChange }) {
  const spaceBox = card(t('storage.space'));
  spaceBox.id = 'settings-storage-space';
  const packBox = card(t('storage.offline'));
  packBox.id = 'settings-storage-offline';
  const delBox = card(t('storage.delete'));
  delBox.id = 'settings-storage-delete';
  const spaceBody = h('div', { class: 'st-body' });
  const packBody = h('div', { class: 'st-body' });
  const delBody = h('div', { class: 'st-body' });
  spaceBox.append(spaceBody);
  packBox.append(h('p', { class: 'muted small', text: t('storage.offline.hint') }), packBody);
  delBox.append(h('p', { class: 'muted small', text: t('storage.delete.hint') }), delBody);
  let sp = null;
  const busy = new Set();

  async function drawSpace() {
    sp = await space();
    const rows = [];
    if (sp.quota) {
      rows.push(h('div', { class: 'st-space' }, meter(sp.usage, sp.quota, t('storage.space')),
        h('span', { class: 'small', text: t('storage.space.line', { used: size(sp.usage), free: size(sp.free) }) })));
      rows.push(h('p', { class: 'muted small', text: t('storage.space.note') }));
    } else rows.push(h('p', { class: 'muted small', text: t('storage.space.unknown') }));
    const keep = sp.persisted ? null : h('button', { type: 'button', class: 'btn small' }, iconEl('shield'), h('span', { text: t('storage.persist') }));
    keep?.addEventListener('click', async () => { const ok = await requestPersist(); toast(t(ok ? 'storage.persist.ok' : 'storage.persist.no'), ok ? 'ok' : 'info', 5000); drawSpace(); });
    rows.push(h('p', { class: 'muted small st-persist' }, h('span', { text: t(sp.persisted ? 'storage.persisted' : 'storage.notPersisted') }), keep ? ' ' : null, keep));
    spaceBody.replaceChildren(...rows);
  }

  function statusOf(s, on) {
    if (s.complete) return { cls: 'ok', text: t('storage.st.here', { size: size(s.bytes) }) };
    if (s.bytes) return { cls: 'part', text: t('storage.st.part', { stored: size(s.bytes), total: size(s.total) }) };
    return { cls: '', text: t(on ? 'storage.st.missingWanted' : 'storage.st.missing', { total: size(s.total) }) };
  }

  async function drawPacks() {
    const want = await wanted();
    const rows = [];
    for (const p of PACKS) {
      let s;
      try { s = await p.state(); } catch { s = { bytes: 0, total: p.approx || 0, complete: false, broken: true }; }
      const on = want.includes(p.id);
      const box = h('input', { type: 'checkbox', id: `st-want-${p.id}`, checked: on ? true : null, disabled: busy.size ? true : null });
      const st = statusOf(s, on);
      const line = h('span', { class: `small st-state ${st.cls}` }, s.complete ? iconEl('check') : null, h('span', { text: st.text }));
      const bar = meter(s.bytes, s.total, t(`storage.pack.${p.id}`));
      if (s.complete || !s.bytes) bar.style.display = 'none';
      box.addEventListener('change', async () => {
        await setWanted(p.id, box.checked);
        if (!box.checked) { toast(t('storage.unwanted', { name: t(`storage.pack.${p.id}`) }), 'info', 5000); drawPacks(); return; }
        if (s.complete) { drawPacks(); return; }
        if (!navigator.serviceWorker?.controller) { toast(t('settings.python.noWorker'), 'error', 5000); return; }
        busy.add(p.id);
        drawPacksDisabled();
        bar.style.display = '';
        try {
          await p.store((frac) => {
            const pct = Math.round(Math.min(1, frac || 0) * 100);
            bar.firstChild.style.width = `${pct}%`;
            line.replaceChildren(h('span', { text: t('storage.st.loading', { pct }) }));
          });
          toast(t('storage.stored', { name: t(`storage.pack.${p.id}`) }), 'ok');
        } catch (e) {
          toast(t('settings.python.storeFailed', { error: e.message || String(e) }), 'error', 6000);
        }
        busy.delete(p.id);
        redraw();
      });
      rows.push(h('label', { class: 'set-check st-pack', for: `st-want-${p.id}` }, box,
        h('span', { class: 'st-pack-text' }, h('b', {}, iconEl(p.icon), h('span', { text: ` ${t(`storage.pack.${p.id}`)}` })),
          h('span', { class: 'field-hint', text: t(`storage.pack.${p.id}.hint`) }), h('span', { class: 'st-line' }, bar, line))));
    }
    // knowledge and the app itself: always here, no choice
    let kb = null;
    try { kb = await knowledgeBytes(); } catch { /* no copy */ }
    const groups = kb?.groups.slice(0, 10).map(([g, n]) => h('li', {}, h('span', { text: g }), h('span', { class: 'muted', text: size(n) })));
    const more = kb && kb.groups.length > 10 ? h('li', { class: 'muted', text: t('storage.knowledge.more', { count: kb.groups.length - 10 }) }) : null;
    rows.push(h('div', { class: 'st-fixed' },
      h('b', {}, iconEl('git'), h('span', { text: ` ${t('storage.knowledge')}` })),
      h('span', { class: 'field-hint', text: t('storage.knowledge.hint') }),
      h('span', { class: 'small st-state ok' }, kb?.total ? iconEl('check') : null, h('span', { text: kb?.total ? t('storage.knowledge.size', { size: size(kb.total), history: size(kb.history) }) : t('storage.knowledge.none') })),
      kb?.groups.length ? h('details', { class: 'st-groups' }, h('summary', { class: 'small', text: t('storage.knowledge.groups') }), h('ul', {}, ...groups, more)) : null));
    const ab = await appBytes().catch(() => 0);
    rows.push(h('div', { class: 'st-fixed' }, h('b', {}, iconEl('device'), h('span', { text: ` ${t('storage.app')}` })),
      h('span', { class: 'field-hint', text: t('storage.app.hint') }), h('span', { class: 'small st-state', text: ab ? size(ab) : '–' })));
    const check = h('button', { type: 'button', class: 'btn', disabled: busy.size ? true : null }, iconEl('refresh'), h('span', { text: t('storage.check') }));
    check.addEventListener('click', async () => {
      if (!navigator.serviceWorker?.controller) { toast(t('settings.python.noWorker'), 'error', 5000); return; }
      check.disabled = true;
      busy.add('check');
      drawPacksDisabled();
      const got = await keepWanted();
      busy.delete('check');
      toast(got.length ? t('storage.checked.got', { names: got.map((id) => t(`storage.pack.${id}`)).join(', ') }) : t('storage.checked.ok'), 'ok');
      redraw();
    });
    rows.push(h('div', { class: 'btn-row' }, check));
    packBody.replaceChildren(...rows);
  }
  const drawPacksDisabled = () => packBody.querySelectorAll('input, button').forEach((el) => { el.disabled = true; });

  // ---------------------------------------------------------------- deleting
  async function drawDelete() {
    const items = [];
    for (const p of PACKS) {
      try { const s = await p.state(); if (s.bytes) items.push({ id: p.id, name: t(`storage.pack.${p.id}`), bytes: s.bytes, run: async () => { await p.remove(); await setWanted(p.id, false); } }); } catch { /* skip */ }
    }
    const left = await leftovers().catch(() => ({ names: [], bytes: 0 }));
    if (left.names.length) items.push({ id: 'old', name: t('storage.old'), hint: t('storage.old.hint'), bytes: left.bytes, run: removeLeftovers });
    let kb = null;
    try { kb = await knowledgeBytes(); } catch { /* none */ }
    if (kb?.total) {
      items.push({ id: 'knowledge', name: t('storage.knowledge'), hint: t('storage.knowledge.delHint'), bytes: kb.total, danger: true,
        run: async () => { await removeLocalCopy(); onChange?.(); } });
    }
    if (!items.length) { delBody.replaceChildren(h('p', { class: 'muted small', text: t('storage.delete.nothing') })); return; }
    const picked = new Set();
    const sum = h('span', { class: 'small st-sum' });
    const go = h('button', { type: 'button', class: 'btn danger', disabled: true }, iconEl('trash'), h('span', { text: t('storage.delete.go') }));
    const update = () => {
      const bytes = items.filter((i) => picked.has(i.id)).reduce((a, i) => a + i.bytes, 0);
      sum.textContent = picked.size ? t(sp?.free != null ? 'storage.delete.sum' : 'storage.delete.sumOnly', { size: size(bytes), free: size((sp?.free || 0) + bytes) }) : t('storage.delete.none');
      go.disabled = !picked.size;
    };
    const rows = items.map((i) => {
      const box = h('input', { type: 'checkbox', id: `st-del-${i.id}` });
      box.addEventListener('change', () => { if (box.checked) picked.add(i.id); else picked.delete(i.id); update(); });
      return h('label', { class: `set-check st-del${i.danger ? ' danger' : ''}`, for: `st-del-${i.id}` }, box,
        h('span', { class: 'st-pack-text' }, h('b', {}, h('span', { text: i.name }), h('span', { class: 'muted st-size', text: ` · ${size(i.bytes)}` })),
          i.hint ? h('span', { class: 'field-hint', text: i.hint }) : null));
    });
    go.addEventListener('click', async () => {
      const chosen = items.filter((i) => picked.has(i.id));
      const bytes = chosen.reduce((a, i) => a + i.bytes, 0);
      let msg = t('storage.delete.confirm', { names: chosen.map((i) => i.name).join(', '), size: size(bytes) });
      if (picked.has('knowledge')) {
        const pending = await pendingChanges().catch(() => 0);
        msg += ` ${pending ? t('settings.device.remove.pending', { count: pending }) : t('settings.device.remove.confirm')}`;
      }
      if (!(await confirmDialog(t('storage.delete'), msg, { okLabel: t('action.remove'), danger: true }))) return;
      go.disabled = true;
      for (const i of chosen) {
        try { await i.run(); } catch (e) { toast(i.id === 'knowledge' ? explainSyncError(e) : `${i.name}: ${e.message || e}`, 'error', 6000); }
      }
      toast(t('storage.deleted', { size: size(bytes) }), 'ok');
      redraw();
    });
    update();
    delBody.replaceChildren(...rows, h('div', { class: 'st-del-foot' }, sum, go));
  }

  async function redraw() { await drawSpace(); await Promise.all([drawPacks(), drawDelete()]); }
  redraw().catch((e) => console.warn('storage', e));
  return [spaceBox, packBox, delBox];
}
