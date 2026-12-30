// The screen stays on while Loom listens (ENTE, 30.12.: "geht immer mein Handy aus … dann wird das ja immer
// abgebrochen"). The iPhone ends microphone and speech recognition when the screen goes off, so as long as a take runs
// Loom asks the browser for a screen wake lock. The browser takes it back whenever Loom is out of sight (another app);
// it is asked for again as soon as Loom is back, and with the next tap should that be refused.
//
//   const release = keepAwake()   call it inside the tap (Safari's rule); release() when the take is over
//
// Where it cannot be had, a phone is told so once (a Mac records on with its display off). An app on the home screen
// of an iPhone before iOS 18.4 gets a lock that does nothing (bugs.webkit.org/show_bug.cgi?id=254545): told as well.
//
// For Python readers: like a context manager with a counter; the lock is held while the counter is above zero.
import { toast } from './ui.js';
import { t } from '../i18n/i18n.js';

let holders = 0;
let lock = null;
let asking = false;
let told = false;

const phone = () => window.matchMedia('(hover: none), (pointer: coarse)').matches;
// the lock is there but without effect
export function lockIsEmpty(ua = navigator.userAgent, standalone = !!navigator.standalone) {
  const m = standalone && ua.match(/(?:iPhone|CPU) OS (\d+)[_.](\d+)/);
  return !!m && (Number(m[1]) < 18 || (Number(m[1]) === 18 && Number(m[2]) < 4));
}
function tell(key) {
  if (told || !phone()) return;
  told = true;
  toast(t(key), 'info', 12000);
}

async function take() {
  if (!holders || lock || asking || document.visibilityState !== 'visible') return;
  if (!navigator.wakeLock?.request) { tell('awake.none'); return; }
  asking = true;
  try {
    const got = await navigator.wakeLock.request('screen');
    if (!holders) got.release().catch(() => {});
    else {
      lock = got;
      got.addEventListener('release', () => { if (lock === got) lock = null; });
      if (lockIsEmpty()) tell('awake.none');
    }
  } catch (e) {
    console.warn('awake', e);
    // out of sight at this very moment: asked again when Loom is back
    if (document.visibilityState === 'visible') tell('awake.refused');
  } finally { asking = false; }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { take(); });
  document.addEventListener('click', () => { take(); }, true);
}

export function keepAwake() {
  let held = true;
  holders += 1;
  take();
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
    if (!holders && lock) { const l = lock; lock = null; l.release().catch(() => {}); }
  };
}
export const awake = () => !!lock;
