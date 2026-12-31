// The choice "Export" in "Daten sammeln" (0.60.0): one query, or with null all of them. The files are made in
// services/collect-export.js. On the iPhone the share sheet opens (Files, AirDrop, Mail), on the Mac the file is saved.
import { actionSheet, copyText, downloadBlob, shareOrDownload, toast } from '../services/ui.js';
import { t } from '../i18n/i18n.js';
import { clipText, exportAll, exportOne, tableOf } from '../services/collect-export.js';

export async function exportData(q) {
  const how = await actionSheet(q ? t('collect.export.of', { title: q.title }) : t('collect.export.all'), [
    ...['excel', 'python', 'json'].map((x) => ({ value: x, icon: 'download', label: t(`collect.export.${x}`), detail: t(q || x === 'json' ? `collect.export.${x}.s` : 'collect.export.zip') })),
    ...(q ? [{ value: 'copy', icon: 'copy', label: t('collect.export.copy'), detail: t('collect.export.copy.s') }] : []),
  ]);
  if (!how) return;
  try {
    if (how === 'copy') {
      const tab = await tableOf(q);
      if (!tab.rows.length) { toast(t('collect.export.none'), 'info'); return; }
      const ok = await copyText(clipText(tab));
      toast(t(ok === false ? 'collect.export.failed' : 'collect.export.copied', { n: tab.rows.length }), ok === false ? 'error' : 'ok');
      return;
    }
    const out = q ? await exportOne(q, how) : await exportAll(how);
    if (!out.rows) { toast(t('collect.export.none'), 'info'); return; }
    if (window.matchMedia('(pointer: coarse)').matches) await shareOrDownload(out.blob, out.name);
    else { downloadBlob(out.blob, out.name); toast(t('collect.export.done', { n: out.rows, name: out.name }), 'ok', 5000); }
  } catch (e) { console.warn(e); toast(t('collect.export.failed'), 'error', 5000); }
}
