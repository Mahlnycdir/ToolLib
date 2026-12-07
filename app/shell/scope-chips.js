// Where the search looks (0.44.2): two chips, "Namen" and "Probleme", both on at first. Names are titles, other
// names, tags and slugs; problems are what a node solves and its text. The choice is kept on this device
// (pref search.scope) and goes back to "both" under Settings › General › Defaults.
// For Python readers: scopeChips(onChange, cls) returns a row with two toggle buttons; each tap saves and calls onChange.
import { h } from '../services/ui.js';
import { t } from '../i18n/i18n.js';
import { savePref } from '../services/prefs.js';
import { searchScope } from '../services/search.js';

export function scopeChips(onChange, cls = 'cmd-scope') {
  const row = h('div', { class: cls, role: 'group', 'aria-label': t('search.scope.hint'), title: t('search.scope.hint') });
  const draw = () => {
    const s = searchScope();
    row.replaceChildren(...['names', 'problems'].map((k) => {
      const b = h('button', { type: 'button', class: 'chip small', 'aria-pressed': String(s[k]), dataset: { scope: k }, text: t(`search.scope.${k}`) });
      b.addEventListener('pointerdown', (e) => e.preventDefault());   // the search field keeps the focus (and the keyboard)
      b.addEventListener('click', () => {
        const next = { ...searchScope(), [k]: !s[k] };
        if (!next.names && !next.problems) next[k === 'names' ? 'problems' : 'names'] = true;   // never both off
        savePref('search.scope', next);
        draw();
        onChange?.(next);
      });
      return b;
    }));
  };
  draw();
  return row;
}
