// Settings › Trash (0.46): what you deleted, the latest first. Each row: restore (back where it stood) or delete for
// good; above the list "Delete all". The entries live in trash/ of your knowledge (services/trash.js).
import { h, toast, confirmDialog } from '../../services/ui.js';
import { t, getLang } from '../../i18n/i18n.js';
import { onTrashChange, purge, purgeAll, restore, trashed } from '../../services/trash.js';
import { onNodesChange } from '../../services/search.js';
import { card, iconEl } from './parts.js';

const typeName = (type) => (type === 'chapter' ? t('trash.type.chapter') : type ? t(`type.${type}`) : '');
const when = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? at : d.toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }); };

export function trashCard() {
  const box = card(t('trash.title'));
  box.id = 'settings-trash';
  const all = h('button', { type: 'button', class: 'btn small danger trash-all', hidden: true }, iconEl('trash'), h('span', { text: t('trash.purgeAll') }));
  const list = h('ul', { class: 'trash-list' });
  box.append(h('p', { class: 'muted', text: t('trash.hint') }), h('div', { class: 'btn-row' }, all), list);
  let entries = [];
  const draw = async () => {
    entries = await trashed();
    all.hidden = !entries.length;
    if (!entries.length) { list.replaceChildren(h('li', { class: 'muted trash-none', text: t('trash.empty') })); return; }
    list.replaceChildren(...entries.map((e) => {
      const back = h('button', { type: 'button', class: 'btn small trash-restore' }, iconEl('undo'), h('span', { text: t('trash.restore') }));
      const gone = h('button', { type: 'button', class: 'btn small danger trash-purge' }, iconEl('trash'), h('span', { text: t('trash.purge') }));
      back.addEventListener('click', async () => {
        back.disabled = true;
        try { await restore(e.id); toast(t('trash.restored', { title: e.title }), 'ok'); }
        catch (err) { toast(err.code === 'taken' ? t('trash.taken', { path: err.path }) : err.code === 'gone' ? t('trash.gone') : String(err.message || err), 'error', 6000); back.disabled = false; }
        draw();
      });
      gone.addEventListener('click', async () => {
        if (!(await confirmDialog(t('trash.purge'), t('trash.purge.confirm', { title: e.title }), { okLabel: t('trash.purge'), danger: true }))) return;
        await purge(e.id); toast(t('trash.purged'), 'ok'); draw();
      });
      const meta = [typeName(e.type), when(e.at), e.n > 1 ? t('trash.files', { n: e.n }) : ''].filter(Boolean).join(' · ');
      return h('li', { class: 'trash-row', 'data-id': e.id },
        h('div', { class: 'trash-what' }, h('b', { class: 'trash-title', text: e.title }), h('span', { class: 'muted small', text: meta })),
        h('div', { class: 'trash-btns' }, back, gone));
    }));
  };
  all.addEventListener('click', async () => {
    if (!(await confirmDialog(t('trash.purgeAll'), t('trash.purgeAll.confirm', { n: entries.length }), { okLabel: t('trash.purgeAll'), danger: true }))) return;
    await purgeAll(); toast(t('trash.purged'), 'ok'); draw();
  });
  draw();
  // something deleted elsewhere (another tab, a sync from another device) shows up here too
  const offs = [onTrashChange(() => { if (box.isConnected) draw(); else offs.forEach((f) => f()); })];
  offs.push(onNodesChange((paths) => { if (!box.isConnected) offs.forEach((f) => f()); else if (!paths || paths.some((p) => p.startsWith('trash/'))) draw(); }));
  return box;
}
