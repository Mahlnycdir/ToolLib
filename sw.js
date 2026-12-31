// Service worker: keeps the whole app in a cache so Toollib starts without a network, keeps Python in a cache of
// its own and carries input() from the Python worker to the page (the synchronous channel, from Kobra's sw.js).
// Raise VERSION with every release; the shell then offers "Reload" for the update.
const VERSION = '0.60.6';
const CACHE = `toollib-${VERSION}`;
// Python (vendor/pyodide) is big and changes only with a new Pyodide version, so its cache survives app updates.
// Keep PYODIDE equal to "pyodide" in vendor/pyodide/toollib-bundle.json.
const PYODIDE = '314.0.7';
const PY_CACHE = `toollib-python-${PYODIDE}`;
// pdf.js (vendor/pdfjs, 1.8 MB, the reader reads PDFs with it) likewise has a cache of its own that survives app updates.
// Keep PDFJS equal to "pdfjs-dist" in tools/build-vendor/package.json.
const PDFJS = '6.4.299';
const PDF_CACHE = `toollib-pdfjs-${PDFJS}`;
// Transformers.js and ONNX Runtime (vendor/speech, 27 MB, only fetched when the iPhone writes down speech itself, 0.33.4)
// likewise. Keep SPEECH equal to "@huggingface/transformers" in tools/build-vendor/package.json.
const SPEECH = '4.3.2';
const SPEECH_CACHE = `toollib-speech-${SPEECH}`;

const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-64.png',
  './app/main.js',
  './app/boot-theme.js',
  './app/i18n/i18n.js',
  './app/i18n/strings.json',
  './app/services/prefs.js',
  './app/services/theme.js',
  './app/services/synonyms.js',
  './app/services/ui.js',
  './app/services/icons.js',
  './app/services/pwa.js',
  './app/services/storage.js',
  './app/services/sync.js',
  './app/services/merge.js',
  './app/services/drafts.js',
  './app/services/nlab.js',
  './app/services/reader-nlab.js',
  './app/services/nodes.js',
  './app/services/search.js',
  './app/services/search-filter.js',
  './app/services/python.js',
  './app/services/python-host.js',
  './app/services/toollib_snippets.py',
  './app/shell/shell.js',
  './app/shell/views.js',
  './app/shell/inbox-view.js',
  './app/shell/capture-bar.js',
  './app/shell/colors.js',
  './app/shell/link-ui.js',
  './app/services/relations.js',
  './app/services/canvas-store.js',
  './app/services/md-parts.js',
  './app/services/widget-store.js',
  './app/services/start-store.js',
  './app/services/graph-layout.js',
  './app/shell/net-canvas.js',
  './app/shell/net-view.js',
  './app/shell/fog-view.js',
  './app/services/net-map.js',
  './app/shell/settings/index.js',
  './app/shell/settings/status.js',
  './app/shell/helper-why.js',
  './app/shell/settings/parts.js',
  './app/shell/settings/general.js',
  './app/shell/settings/look.js',
  './app/shell/settings/loom.js',
  './app/shell/settings/write.js',
  './app/shell/settings/keys.js',
  './app/shell/settings/knowledge.js',
  './app/shell/settings/research.js',
  './app/shell/settings/kobra.js',
  './app/shell/settings/python.js',
  './app/services/offline.js',
  './app/services/workshop.js',
  './app/shell/workshop-view.js',
  './app/shell/online-view.js',
  './app/shell/sketch.js',
  './app/services/doc-store.js',
  './app/shell/doc-view.js',
  './app/services/grow.js',
  './app/shell/grow-ui.js',
  './app/services/ai.js',
  './app/shell/ai-ui.js',
  './app/shell/settings/storage.js',
  './app/shell/settings/device.js',
  './app/shell/settings/backup.js',
  './app/shell/settings/trash.js',
  './app/shell/modules.js',
  './app/shell/node-view.js',
  './app/shell/console.js',
  './app/shell/run-panel.js',
  './app/shell/snippet-form.js',
  './app/shell/markdown.js',
  './app/shell/math.js',
  './app/shell/formulary.js',
  './app/shell/choice-box.js',
  './app/services/choices.js',
  './app/services/channel.js',
  './app/services/research.js',
  './app/services/helper-link.js',
  './app/services/research-sources.js',
  './app/services/research-merge.js',
  './app/services/research-store.js',
  './app/services/pdf-inbox.js',
  './app/services/settings-file.js',
  './app/services/background.js',
  './app/services/projects.js',
  './app/services/notes.js',
  './app/services/trash.js',
  './app/services/net-data.js',
  './app/services/trail.js',
  './app/services/learn.js',
  './app/services/openstax.js',
  './app/services/source-list.js',
  './app/services/keys.js',
  './app/services/assets.js',
  './app/services/remove.js',
  './app/shell/start.js',
  './app/shell/deadlines.js',
  './app/shell/forest-scene.js',
  './app/shell/loom.js',
  './app/shell/loom-talk.js',
  './app/shell/loom-place.js',
  './app/shell/claude-ui.js',
  './app/services/claude-asks.js',
  './app/shell/project-focus.js',
  './app/shell/photo.js',
  './app/services/loom-mind.js',
  './app/services/loom-roles.js',
  './app/services/claude.js',
  './app/services/next-cards.js',
  './app/services/together.js',
  './app/services/proposals.js',
  './app/services/listen-note.js',
  './app/services/dive.js',
  './app/services/punctuate.js',
  './app/services/speech.js',
  './app/services/awake.js',
  './app/services/takes.js',
  './app/services/speech-worker.js',
  './app/shell/projects-view.js',
  './app/shell/project-board.js',
  './app/shell/project-canvas.js',
  './app/shell/canvas-arrange.js',
  './app/shell/chart-touch.js',
  './app/shell/collect-view.js',
  './app/shell/fuel-view.js',
  './app/shell/collect-export.js',
  './app/shell/data-widget.js',
  './app/shell/library-places.js',
  './app/shell/loop-diagram.js',
  './app/services/collect.js',
  './app/services/fuel.js',
  './app/services/collect-export.js',
  './app/services/data-view.js',
  './app/services/data-backup.js',
  './app/services/collect-match.js',
  './app/services/collect-offers.js',
  './app/services/collect-worker.js',
  './app/services/cite.js',
  './app/services/cite-text.js',
  './app/services/bib-in.js',
  './app/services/follow.js',
  './app/shell/source-import.js',
  './app/services/refs.js',
  './app/services/chats.js',
  './app/shell/dictate.js',
  './app/services/concept.js',
  './app/shell/thread-sheet.js',
  './app/shell/thread-pick.js',
  './app/shell/widget-frame.js',
  './app/shell/widget-blocks.js',
  './app/shell/steps-ui.js',
  './app/shell/pult.js',
  './app/shell/focus-ui.js',
  './app/services/shelf.js',
  './app/shell/shelf-view.js',
  './app/services/paths.js',
  './app/shell/path-view.js',
  './app/shell/problem-ui.js',
  './app/shell/search-note.js',
  './app/shell/filter-bar.js',
  './app/shell/pdf-pages.js',
  './app/shell/book-pdf.js',
  './app/shell/note-pdf.js',
  './app/shell/ai-fields.js',
  './app/services/pdf-style.js',
  './app/shell/create.js',
  './app/shell/context.js',
  './app/shell/source-editor.js',
  './app/shell/md-editor.js',
  './app/shell/draft-line.js',
  './app/shell/tap-place.js',
  './app/shell/tex-copy.js',
  './app/shell/grips.js',
  './app/shell/tex-catalog.js',
  './app/shell/tex-palette.js',
  './app/shell/plot.js',
  './app/shell/drag.js',
  './app/shell/delete-node.js',
  './app/shell/library-home.js',
  './app/services/autosync.js',
  './app/services/conflicts.js',
  './app/shell/research-view.js',
  // reader (0.14.1)
  './app/services/reader.js',
  './app/services/reader-latex.js',
  './app/services/reader-html.js',
  './app/services/reader-pdf.js',
  './app/services/reader-cards.js',
  './app/services/library-store.js',
  './app/services/crawl.js',
  './app/services/day.js',
  './app/shell/reader-marks.js',
  './app/shell/conflict-actions.js',
  './app/shell/reader-view.js',
  './app/shell/card-dialog.js',
  './app/shell/page-editor.js',
  './app/shell/library-view.js',
  './app/shell/crawl-view.js',
  './vendor/reader.js',
  './app/shell/styles.css',
  './vendor/git.js',
  './vendor/search.js',
  './vendor/editor/editor.js',
  './vendor/editor/editor-shared.js',
  './vendor/editor/editor-langs.js',
  './vendor/py-bundle.json',
  // KaTeX (0.12.0): formulas, offline
  './vendor/katex/katex.js',
  './vendor/katex/katex.min.css',
  './vendor/katex/fonts/KaTeX_AMS-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Main-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Italic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Math-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size1-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size2-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size3-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size4-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2',
  // Kladde (0.21.0): handwritten notes
  './app/services/ink.js',
  './app/services/kladde-store.js',
  './app/services/archive.js',
  './app/services/net-views.js',
  './app/services/ink-read.js',
  './app/services/pdf-lite.js',
  './app/services/page-raster.js',
  './app/shell/kladde-view.js',
  './app/shell/kladde-share.js',
  './app/shell/archive-view.js',
  './app/shell/back.js',
  './app/shell/calc-book.js',
  // Kobra (0.11.0): fast unverändert in kobra/, läuft unter Toollibs Service Worker
  './kobra/index.html',
  './kobra/styles.css',
  './kobra/worker.js',
  './kobra/vendor/vendor.js',
  './kobra/js/app.js',
  './kobra/js/editor.js',
  './kobra/js/git.js',
  './kobra/js/accounts.js',
  './kobra/js/markup.js',
  './app/shell/kobra-view.js',
  './kobra/js/gui.js',
  './kobra/js/icons.js',
  './kobra/js/packages.js',
  './kobra/js/runner.js',
  './kobra/js/snippets.js',
  './kobra/js/spickzettel.js',
  './kobra/js/storage.js',
  './kobra/js/ui.js',
];

// 0.39.2: every file is fetched past the browser's own HTTP cache (cache: 'reload'). Before, a new version filled its
// cache with what the browser still kept from the last one (GitHub Pages allows keeping files for ten minutes): the
// version number was new, the app looked as before, and a fresh window without the service worker looked right.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Only Toollib's own old caches are removed; Kobra's caches on the same domain stay untouched.
    for (const key of await caches.keys()) {
      // 0.39.4: an older Python stays until the app has carried its unchanged files over (services/offline.js).
      if (key.startsWith('toollib-python-')) continue;
      if (key.startsWith('toollib-') && key !== CACHE && key !== PDF_CACHE && key !== SPEECH_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// ------------------------------------------------------------------ synchronous channel (Kobra)
// The Python worker waits for input() with a synchronous request to __toollib__/sync/<token>/<id>; the page
// answers with a "sync-reply" message. Animations wait for events the same way at __toollib__/events/<token>.
const waiting = new Map();      // token/id -> { resolve, timer }
const values = new Map();       // token/id -> value (when the answer came before the request)
const queues = new Map();       // token -> [events]
const eventWaiters = new Map(); // token -> { resolve, timer }

const respondJson = (text, status = 200) => new Response(text, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function waitForValue(key) {
  if (values.has(key)) {
    const v = values.get(key);
    values.delete(key);
    return Promise.resolve(respondJson(v));
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waiting.get(key)?.resolve === resolve) waiting.delete(key);
      resolve(new Response(null, { status: 204 }));
    }, 25000);
    waiting.set(key, { resolve, timer });
  });
}

function waitForEvents(token, waitMs) {
  const q = queues.get(token);
  if (q && q.length) {
    queues.set(token, []);
    return Promise.resolve(respondJson(JSON.stringify(q)));
  }
  const prev = eventWaiters.get(token);
  if (prev) { clearTimeout(prev.timer); prev.resolve(respondJson('[]')); eventWaiters.delete(token); }
  if (!waitMs) return Promise.resolve(respondJson('[]'));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (eventWaiters.get(token)?.resolve === resolve) eventWaiters.delete(token);
      resolve(respondJson('[]'));
    }, Math.min(waitMs, 25000));
    eventWaiters.set(token, { resolve, timer });
  });
}

function pushEvents(token, events) {
  const q = queues.get(token) || [];
  q.push(...events);
  queues.set(token, q);
  const w = eventWaiters.get(token);
  if (w) {
    eventWaiters.delete(token);
    clearTimeout(w.timer);
    setTimeout(() => {   // gather events that belong together
      const items = queues.get(token) || [];
      queues.set(token, []);
      w.resolve(respondJson(JSON.stringify(items)));
    }, 0);
  }
}

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'skipWaiting') self.skipWaiting();
  else if (msg.type === 'version') event.source?.postMessage({ type: 'version', version: VERSION });
  else if (msg.type === 'caches') event.ports?.[0]?.postMessage({ app: CACHE, python: PY_CACHE, pdf: PDF_CACHE, speech: SPEECH_CACHE });
  else if (msg.type === 'sync-reply') {
    const key = `${msg.token}/${msg.id}`;
    const w = waiting.get(key);
    if (w) { waiting.delete(key); clearTimeout(w.timer); w.resolve(respondJson(msg.value)); } else values.set(key, msg.value);
  } else if (msg.type === 'gui-events') pushEvents(msg.token, msg.events || []);
  else if (msg.type === 'clear-events') queues.set(msg.token, []);
});

// ------------------------------------------------------------------ requests
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname;

  // Kobra (kobra/) uses the same channel under its own name, kobra/__kobra__/
  const channel = url.pathname.startsWith(`${scope}__toollib__/`) ? `${scope}__toollib__/`
    : url.pathname.startsWith(`${scope}kobra/__kobra__/`) ? `${scope}kobra/__kobra__/` : null;
  if (channel) {
    const parts = url.pathname.slice(channel.length).split('/');
    if (parts[0] === 'ping') event.respondWith(new Response('pong', { headers: { 'Cache-Control': 'no-store' } }));
    else if (parts[0] === 'sync') event.respondWith(waitForValue(`${parts[1]}/${parts[2]}`));
    else if (parts[0] === 'events') event.respondWith(waitForEvents(parts[1], parseInt(url.searchParams.get('wait') || '0', 10)));
    else event.respondWith(new Response('not found', { status: 404 }));
    return;
  }
  if (req.method !== 'GET') return;

  // Python, pdf.js and the speech runtime: from their own cache, otherwise from the server, and then into the cache.
  const big = url.pathname.startsWith(`${scope}vendor/pyodide/`) ? PY_CACHE : url.pathname.startsWith(`${scope}vendor/pdfjs/`) ? PDF_CACHE
    : url.pathname.startsWith(`${scope}vendor/speech/`) ? SPEECH_CACHE : null;
  if (big) {
    event.respondWith((async () => {
      const cache = await caches.open(big);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      const page = url.pathname.startsWith(`${scope}kobra/`) ? './kobra/index.html' : './index.html';
      return (await cache.match(page)) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch {
      return Response.error();
    }
  })());
});
