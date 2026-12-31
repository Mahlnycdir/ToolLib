// Why the Mac helper cannot be reached right now, in one or two sentences, the same everywhere in Loom.
import { t } from '../i18n/i18n.js';
import { helperState, researchSettings } from '../services/research.js';
import { addressSpace, lastReached } from '../services/helper-link.js';
import { formatTime } from './views.js';

const onThisMac = () => addressSpace(researchSettings().helper) === 'loopback';
const key = (long) => {
  const why = helperState().why || 'silent';
  const here = onThisMac() && ['silent', 'refused'].includes(why) ? '.here' : '';
  return `helper.why.${why}${here}${long ? '' : '.short'}`;
};
export const helperWhyShort = () => t(key(false));
export function helperWhy() {
  const at = lastReached(researchSettings().helper);
  return `${t(key(true))} ${at ? t('helper.why.last', { when: formatTime(at) }) : t('helper.why.never')}`;
}
