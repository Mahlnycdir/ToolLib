# Toollib lesen, wenn man Python kann

Diese Anleitung ist für jemanden, der Python gut kennt und JavaScript kaum. Sie zeigt, wo was liegt, wie ein Klick durch den Code läuft und welche JavaScript-Wörter man zum Lesen braucht. Stand: 0.26.0.

## Das Wichtigste in einem Satz

Toollib ist eine Webseite, die im Browser läuft (Mac, iPhone, Linux). Dein Wissen sind Markdown-Dateien in einem privaten Git-Repository; die App holt sie auf das Gerät, baut einen Suchindex und ein Netz der Verknüpfungen und zeigt alles in Ansichten.

## Wo was liegt

| Ordner | Was drin ist | Vergleich mit Python |
| --- | --- | --- |
| `app/services/` | Logik ohne Oberfläche: Dateien, Sync, Suche, Knoten, Verknüpfungen, Projekte, Recherche, Python | ein Paket mit Modulen ohne GUI |
| `app/shell/` | alles Sichtbare: Rahmen, Start, Knoten, Projekte, Schreiben, Recherche, Kladde | die GUI-Schicht |
| `app/shell/settings/` | die Einstellungen, eine Datei pro Seite; `index.js` ist die Kontrollzentrale | ein Unterpaket |
| `app/i18n/strings.json` | jeder sichtbare Satz auf Englisch und Deutsch | eine Übersetzungstabelle |
| `kobra/` | Kobra, die IDE, als eigenes Programm in Toollib | ein eingebettetes Unterprogramm |
| `mac-helper/` | der Mac-Helfer, ein echtes Python-Programm | hier ist es Python |
| `vendor/` | fremde Bibliotheken (CodeMirror, KaTeX, Pyodide …) | wie `site-packages`, nicht anfassen |
| `sw.js` | Service Worker: hält die App offline bereit | ein Cache vor dem Webserver |

## Die Dateien, die man zuerst kennen sollte

1. `app/main.js`: der Start, wie `if __name__ == "__main__":`.
2. `app/shell/shell.js`: der Rahmen. Er liest die Adresse (`#/home`, `#/m/projects`, `#/n/<pfad>`, `#/settings/<seite>`) und ruft die passende Ansicht auf (`VIEWS`, `render()`).
3. `app/services/nodes.js`: liest einen Knoten (YAML-Kopf + Markdown) und macht daraus ein Wörterbuch (`summary`). Ändert einzelne Kopfzeilen (`setField`), damit Git nur eine Zeile Unterschied zeigt.
4. `app/services/search.js`: der Suchindex über alle Knoten; meldet jede Änderung (`onNodesChange`).
5. `app/services/relations.js`: das Netz der Verknüpfungen (seit 0.25.0). Hier steht, wie Knoten zusammenhängen.
6. `app/services/sync.js`: Abgleich mit GitHub (isomorphic-git im Browser). Was beim Zusammenführen einer Datei gilt, steht in `app/services/merge.js` (0.49.0).
7. Das Netz (0.26.0): `app/services/graph-layout.js` rechnet, wo die Punkte stehen (Kräfte wie bei networkx.spring_layout, in 3D, mit Ebenen); `app/shell/net-canvas.js` zeichnet und dreht; `app/shell/net-view.js` baut die Ansicht und rechnet die Spannung einer Linie aus (`tension`).
8. Die Leinwand eines Projekts (0.27.0): `app/services/canvas-store.js` liest und schreibt die Plätze als JSON (wie `json.load`/`json.dump`); `app/shell/project-canvas.js` zeichnet Karten, Gruppen und Fäden (ein SVG darüber) und rechnet zwischen Bildschirm und Fläche um (`toWorld`); `setThread` in `projects.js` speichert den roten Faden.
9. Start und Widgets (0.28.0): `app/services/start-store.js` liest und schreibt `start.md`; `widget-store.js` prüft die Bausteine (wie ein pydantic-Modell) und schreibt sie; `md-parts.js` die Abschnitte `## …`. In `app/shell/`: `widget-frame.js` ist der Rahmen aller Widgets (Menü, Breite, Ziehen), `widget-blocks.js` die Bausteine (eine Funktion pro Art, über ein dict gewählt), `steps-ui.js` die Schritte mit Ampel, `pult.js` das Kontrollpult, `start.js` der Start.
10. Die Library (0.29.0): `app/services/shelf.js` stellt die vier Regale aus den Knoten zusammen (Listen von dicts, nichts wird gespeichert außer wie weit du gelesen hast, `noteProgress`); `app/shell/shelf-view.js` zeichnet Regale, Buchkarten und eine offene Dokumentation (`pageTree` aus `crawl-view.js`). Der Reiter „Projekt“ beim Schreiben steht in `library-view.js` (`drawProject`) und nimmt die Widgets aus `project-board.js` (`projectWidgetView`).
11. Pfade (0.30.0): `app/services/paths.js` liest einen Pfad (Schritte im Kopf, Text, Anfang und Check unter `## Step <id>`), merkt den Fortschritt, beginnt ein Projekt daraus (`startProject`, die Datei nennt `from_path`) und findet Vorschläge (`suggest`, `suggestForProject`, `smallSteps`); `app/shell/path-view.js` zeichnet den Pfad im Knoten und führt den Check aus (`runPython` mit deiner Datei aus Kobra und dem Check); `app/shell/problem-ui.js` zeichnet die Vorschläge auf Start, im Projekt und in der Recherche. Kobra nimmt die Aufgabe in `openTask` (kobra/js/app.js) an. Seit 0.30.1 liest `parsePath` auch `level` (eine aus `LEVELS`) und `after` (Pfad-Slugs, nur `[a-z0-9-]`), `path-view.js` zeigt beides.

## Wie eine Verknüpfung durch den Code läuft

Du drückst an einem Knoten **Alt+L**, tippst „FuncAnimation“ und Enter:

1. `shell.js` → Taste `node.link` → `linkFrom(d)` in `app/shell/link-ui.js`.
2. `pickNode()` öffnet die Suche (`searchNodes` aus `search.js`) und gibt den gewählten Knoten zurück.
3. `connect(von, nach)` in `relations.js` liest die Datei, ändert genau eine Zeile (`links: [...]`) und schreibt sie.
4. `refreshNode()` in `search.js` erneuert den Eintrag im Index und ruft alle `onNodesChange`-Zuhörer.
5. `relations.js` verwirft sein zwischengespeichertes Netz und ruft seine Zuhörer (`onRelationsChange`).
6. Die Liste „Verknüpfungen“ neben jedem offenen Knoten zeichnet sich neu, auch in einem zweiten Fenster (`channel.js`) und nach einem Sync, der Änderungen vom iPhone bringt.
7. `noteChange()` merkt die Datei für den nächsten Sync vor; GitHub bekommt sie beim nächsten Abgleich.

Dasselbe Muster gilt überall: **Datei ändern → Index erneuern → Zuhörer zeichnen neu.**

## JavaScript-Wörter für Python-Leser

| JavaScript | Python |
| --- | --- |
| `const x = 1` / `let x = 1` | `x = 1` (const: wird nicht neu zugewiesen) |
| `function f(a, b = 2) { … }` | `def f(a, b=2): …` |
| `(x) => x * 2` | `lambda x: x * 2` |
| `async function f()` / `await g()` | `async def f()` / `await g()` |
| `export function f()` | eine öffentliche Funktion im Modul |
| `import { a, b } from './x.js'` | `from x import a, b` |
| `{ key: 'value' }` | `{'key': 'value'}` (ein Objekt ist wie ein dict) |
| `[1, 2, 3]` | `[1, 2, 3]` |
| `new Map()` / `new Set()` | `dict()` / `set()` |
| `for (const x of liste)` | `for x in liste:` |
| `liste.map((x) => …)` / `.filter(…)` | `[… for x in liste]` / `[x for x in liste if …]` |
| `a?.b` | `a.b if a is not None else None` |
| `a ?? b` | `a if a is not None else b` |
| `` `Text ${wert}` `` | `f"Text {wert}"` |
| `...liste` | `*liste` |
| `x === y` | `x == y` (immer drei Gleichheitszeichen) |
| `try { … } catch (e) { … }` | `try: … except Exception as e: …` |

Zwei Dinge, die es in Python so nicht gibt:

- `h('div', { class: 'x' }, kind1, kind2)` baut ein HTML-Element (definiert in `app/services/ui.js`). Die ganze Oberfläche entsteht so, ohne Vorlagen.
- `t('rel.title')` holt einen Text aus `strings.json` in der eingestellten Sprache.

## Selbst nachsehen, ob alles läuft

- **In der App:** Einstellungen → Kontrollzentrale zeigt, ob Wissen, Mac-Helfer, Recherche, Kobra und Python verbunden sind.
- **In der Entwicklerkonsole** des Browsers (Safari: Entwickler › Webinformationen; Chrome: ⌥⌘I) kann man Module direkt fragen, wie in einer Python-Shell:

```js
const R = await import('/app/services/relations.js');
R.relationsOf('spectral-flow-2d')          // was zeigt wohin
R.neighbourhood('spectral-flow-2d', { depth: 2 }).nodes.size
R.dump().missing                            // Verweise auf Knoten, die es (noch) nicht gibt
// im Netz (#/m/net): was gerade gezeichnet ist
__netIds().length; __netEdges().slice(0, 5); __netCamera()
```

## Ein neues Werkzeug einbauen

1. Eine Zeile in `MODULES` (`app/shell/modules.js`) mit Symbol, Farbe und den Knotentypen, die es zeigt.
2. Die Texte `module.<id>.name` und `module.<id>.desc` in `strings.json`.
3. Eine Ansicht in `VIEWS` (`app/shell/shell.js`); `main.cleanup` räumt auf, wenn die Ansicht geht.
4. Wenn es etwas anlegt: ein Eintrag in `CREATORS` (`app/shell/create.js`).
5. Seine Dateien in `FILES` von `sw.js`, `VERSION` erhöhen.

Farben kommen aus `app/shell/colors.js` (dieselben neun Farben für Werkzeuge, Knotentypen, Bereiche und Board-Abschnitte, hell und dunkel). Verknüpfungen kommen aus `relations.js`.

## Eine neue Einstellungsseite

Eine Zeile in `PAGES` (`app/shell/settings/index.js`), die Texte `settings.sec.<id>` und `settings.sec.<id>.hint`, und eine Funktion, die die Karte baut (Beispiel: `helperCard` in `settings/research.js`). Mit `savePref` gespeichert, ist eine Einstellung von selbst in der Sicherung.

## Sicherung der Einstellungen: alles ist von selbst dabei (30.12., ersetzt die Regel aus 0.59.1)

Tests: `60-sicherung.mjs` (Node, ohne Browser, liest alle Speichernamen aus dem Quelltext) und `61-sicherung-ui.cjs`.

- **Regel:** Was mit `savePref` gespeichert wird (Loom `toollib.*`, Kobra `kobra.*`), kommt in die Datei, auch Schlüssel. Eine neue Einstellung muss sich nirgends anmelden.
- **Ausnahmen** stehen in `STAYS` (settings-file.js), nach Grund geordnet: gehört zum Gerät, wo du gerade bist, Entwurf, läuft gerade, Inhalt. Wer so etwas neu speichert, trägt es dort ein. Vergessen schadet wenig: es wandert dann mit.
- **`KEYS`** prüft nur noch die Art bekannter Werte beim Laden. Eintragen ist freiwillig.
- **Schlüssel** heißen am Ende `…Key`, `…Token`, `…Secret` oder `…Password`, dann zeigt die Vorschau sie nie. Sie liegen nur im Browser und in der verschlüsselten Datei, nie im Wissen.
- **Name in der Vorschau:** `SETTING_LABEL` (backup.js) oder `DEFAULTS` (prefs.js). Ohne Namen steht die Einstellung in der Sammelzeile „Ansichten und weitere Einstellungen“.
- **Standard:** Die Datei merkt sich auch, was auf Standard stand (`unset`), und Laden stellt es dahin zurück. Adressen, Konten und Schlüssel, die nur dieses Gerät hat, bleiben. Alte Dateien haben kein `unset` und laden wie bisher.
- Nicht an `savePref` vorbei speichern (eigene `localStorage`-Namen, IndexedDB): der Test wird dann rot.

## Regeln, die man nicht brechen sollte

- Knoten nur zeilengenau ändern (`setField`, `removeField`), nie die ganze Datei neu schreiben.
- Inhalte aus dem Wissen nie über `innerHTML` einsetzen (Sicherheit).
- Schlüssel in `localStorage` nie umbenennen.
- Jeder sichtbare Satz steht in `strings.json`, auf Englisch und Deutsch.
- Neue Datei → in `FILES` von `sw.js`, `VERSION` erhöhen.

## 0.31.0 Stabil

- Sync und Ansichten: `sync.js` meldet in `state.last.incoming`, welche Dateien von anderswo kamen (`null` = alles). `shell.js` baut den Index nur nach einem Sync neu, der etwas gebracht hat, und zeichnet danach nur die Ansicht neu, deren Datei dabei war (`brought`, `busyInMain`).
- `app/shell/tap-place.js`: `offsetAtPoint(shown, source, x, y)` findet zu einem Tipp auf gezeichnetem Markdown die Stelle im Text (wie `str.find` mit den Wörtern um den Finger, bei mehreren Treffern der nächstgelegene).
- `app/shell/grips.js`: `grip({ start, move, done, reset })`, eine ziehbare Linie zwischen zwei Spalten (Library, Schreiben/Vorschau).
- `md-editor.js` `listKeys`: `emptyItemOut` (leerer Punkt eine Stufe aus) und `nextLetter` (a) → b)) vor `insertNewlineContinueMarkup`.
- `reader.js` `parseBody`: `~~~` in einer Formel ist kein Code-Block; doppelte Abschnitte werden zusammengefasst (Highlights: der letzte).

## 0.32.0 Loom: Rahmen und Heute

- `app/shell/styles.css`: oben die zwei Sätze der Variablen (Morgennebel in `:root`, Waldnacht in `[data-theme="dark"]`), neu `--light` (das warme Licht), `--glass`, `--line`, `--ground`, `--bench`, `--on-accent`; ganz unten der Abschnitt „Loom (0.32.0)“, der nur umfärbt: Klassennamen bleiben. Bewegung hält an mit `html.calm` oder `prefers-reduced-motion`.
- `app/shell/loom.js` (neu): `loomMark` (das Zeichen), `benchItems`/`benchStrip` (Werkbank aus `trail.js`), `openTabs` (Tabs der Projekte), `loomSay`/`loomVoice` (was Loom auf Heute sagt; heute nur aus deinen Projekten, eine spätere Quelle wie ein Modell kommt in `loomSay` dazu).
- `shell.js`: `renderTabs` (Tabs in der Leiste oben), `renderTabbar` (Leiste unten am iPhone), `renderStatus` mit der Werkbank vorn.
- `start.js`: Kopf mit Datum, Gruß und „Anordnen“ (Klasse `arranging` am Board), `focusCard`, `start-aside` mit Loom und (am iPhone) der Werkbank.
- `services/theme.js`: Waldnacht ist Voreinstellung (`appearance` fällt auf `dark`), `calm()`/`setMotion()` für „Licht atmet“ (`look.motion`); `boot-theme.js` setzt beides vor dem ersten Bild.
- `settings/loom.js` (neu): Seite Loom mit `loom.suggest`, `loom.attach`, `loom.model` (`none`). Ein Modell später: ein Wert mehr in `LOOM_MODELS` und eine Quelle in `loomSay`.
- `modules.js`: Akzente als `var(--c-*)`, neuer Akzent `amber` (das warme Licht) für den Rahmen. `colors.js`: PALETTE mit denselben Werten wie die Variablen.


## 0.33.0 Loom spricht · Projekt

- `app/shell/widget-frame.js`: der Rahmen kann jetzt anordnen (`arranging`, `onArrange`, `tray`): × mit Rückgängig (`remove` gibt eine Funktion zurück), Größe an der Ecke (`resizable`, rastet auf 1×1/2×1/1×2/2×2), Ziehen am ganzen Widget (`draggable` in `drag.js` hat dafür `when` und `hold`), langes Drücken (`longPress`). Spalten setzt ein ResizeObserver als `--cols`. Größen kommen als `sizes` (`sizesOf` liest auch das alte `wide`).
- `app/services/start-store.js`: `START_WIDGETS` mit focus, loom, problem, step, themes, bench; `size:` statt `wide:`; `migrated()` legt die neuen Widgets einmal vorn dazu (Merker `loom: 1`); `startSnapshot`/`restoreStartWidget` für „Rückgängig“. `projects.js` dasselbe für Projekte (`setProjectSizes`, `projectSnapshot`, `restoreProjectWidget`).
- `app/services/loom-mind.js`: versteht, was du sagst (`understand`: reguläre Ausdrücke je Absicht), findet Antworten in deinen Knoten (`answerFrom`: Suche, dann der beste Satz je Knoten, `near` vergleicht Wörter über Deutsch und Englisch) und Vorschläge mit Grund (`suggestions`). Kein Sprachmodell; ein Modell käme als weitere Quelle dazu (`loomModel` in settings/loom.js).
- `app/shell/loom-talk.js`: das Gespräch (`talkPanel`, `openTalk`, `toggleTalk`), `respond` handelt je Absicht, die Spracherkennung des Browsers (`webkitSpeechRecognition`) oder das Diktat. Verlauf in `loom.talk` (Gerät).
- `app/services/dive.js`: der Weg ins Rabbit Hole je Projekt (pref `dive`: trail, from, finds, since); `app/shell/project-focus.js` zeichnet die Ansicht Fokus.
- `app/shell/projects-view.js`: die Projektseite mit `projectStructure` (links) und `projectSide` (rechts); `project-board.js` die vier Ansichten (`PROJECT_VIEWS`, Vorgabe Fokus), das Board mit Untergruppen (`sectionEl` rekursiv).
- Abschnitte mit Elternteil: `"id|Titel|Farbe|parent"` (`parseSections`, `sectionTree`, `setSectionParent`; `moveSectionTo` nimmt Untergruppen mit). `project-canvas.js`: die Rahmen der Leinwand sind die Abschnitte (`rects()` rechnet sie aus den Karten und den gesetzten Rahmen `state.frames`); in der .canvas-Datei tragen von Loom gezeichnete Rahmen `"auto": true`.
- Nebeneinander: `shell.js` `openSide` lädt die App als `index.html?side=1#…` in einem iframe (`app.side-frame`: ohne Leisten, ohne Sync).
- `app/shell/photo.js`: ein Knopf für Fotos beim Anlegen (`saveImage` aus assets.js).

## 0.33.7 Bugs aus der Liste vom 19.11.

- Fokus mit Prioritäten: `app/services/projects.js` hält die Liste (`focusList`, `focusRank`, `addToFocus`, `removeFromFocus`, `moveFocus`, `setFocusOrder`; Kopie in pref `focus.order`). Sie steht in start.md als `focus: [Pfade]` (start-store.js `setFocusField`); Lesen schreibt nie (ein neues Gerät kann sonst nicht klonen), ohne `focus:` entsteht sie einmal aus dem alten Fokus und `pult:`. `focusPath()` ist das Projekt, an dem du auf diesem Gerät arbeitest (pref `focus`, immer eines der Liste, sonst Priorität 1); `setFocus(p)` hängt p hinten an, ohne die anderen zu verschieben.
- `app/shell/focus-ui.js`: das Blatt „Fokus & Prioritäten“ (`openFocusSheet`) und die Zeilen auf Heute (`focusRows`). Die Tabs oben (`loom.js` `openTabs`) sind genau die Liste, ein Projekt außerhalb bekommt einen vorübergehenden Tab (`visit`). Das Kontrollpult (`pult.js`) zeigt die Liste, beliebig lang.
- Projektübersicht als Kacheln (`projects-view.js` `projectTile`, `progressRing`).
- Leinwand: `adoptOldGroups` läuft je Projekt nur einmal zugleich (`adopting`), nimmt gleichnamige Abschnitte, macht innere Gruppen zu Untergruppen und speichert sofort. `repairCanvasSections` räumt einmal je Projekt und Gerät auf (leere Doppelte weg, Rahmen in Rahmen = Untergruppe; pref `canvas.repaired`); die Projektseite ruft es auch. Board und Leinwand bekommen die Breite (`.lp-wide`).
- Notiz: `.md-editor .cm-scroller` ohne `overscroll-behavior: contain` (das Mausrad über dem Text scrollt die Seite).
- Kladde: zweiter Tipp aufs aktive Werkzeug legt es ab (`tool = null`, `.kl-hand`), dann zieht die Maus die Seite; Rad/Trackpad verschiebt, Strg + Rad zoomt; Stärke per langem Drücken oder Rechtsklick. iPhone: die Leiste unten und der Loom-Knopf raus aus dem Raster.
- iPhone: kein Leerraum unter Kladde und Kobra und keiner über der Tastatur (`padding-bottom` 0).
- Sprache: `speech.js` `speechEngine` (pref `loom.speechEngine`: auto, mac, here), `activeEngine`, `warmUp` (Mac: `POST /speech/warm` lädt das Modell, sobald du zu sprechen beginnst), `forgetHere`; Vorschau beim Sprechen mit `quick=1` (ein Durchgang). Einstellungen › Loom zeigen beide Modelle mit Namen und Zustand und wer gerade abschreibt.

## 0.33.8 Bugs aus ENTEs Bildern (24.11.)

- iPhone: Der Platz für Looms runden Knopf ist kein `padding-bottom` mehr unter jeder Seite, sondern ein Abstandhalter `.main::after` nur nach fließenden Seiten; Werkzeuge mit voller Höhe (Recherche und Leser, Netz, Kobra, Kladde, offene Bibliotheksseite, Quelltext) enden direkt an der Leiste. `.main` am iPhone `overflow-x: hidden`; die Ansichtsumschaltung im Projekt scrollt in sich.
- Tastatur (`shell.js` `fitViewport`): Neuere iOS verkleinern `innerHeight` mit der Tastatur; gemessen wird jetzt gegen die größte Höhe ohne Textfeld im Fokus (`tallest`), und „Tastatur offen“ gilt nur mit einem Textfeld im Fokus (`typing`), neu geprüft bei focusin/focusout.
- Board: `.board-cards` mit `minmax(0, 1fr)` (Karten wuchsen über ihre Spalte); Spalten mit Unter-Untergruppen `deep` (doppelte Breite ab 900 px); die Leiste über dem Board als Band; die Linien (`boardThreads`) nur zu Karten, deren Mitte sichtbar ist, und per `clip-path` am sichtbaren Board abgeschnitten.
- Formeln (`math.js` `draw`): erst wie sie sind, dann ohne `\tag`, `\label`, `\nonumber` (und `\1` → `\mathbb{1}`, `\bf` → `\boldsymbol`), sonst ruhig als Quelltext (`.tex-error` gedämpft statt rot). Breite Formeln (`.katex-display`) scrollen in sich. Loom setzt Formeln in Zitaten (`inline` aus markdown.js).

## 0.34.0 Ordnen: Board, Leinwand, roter Faden

- Neu `app/shell/canvas-arrange.js`: die Rechnung hinter der Leinwand, ohne Zeichnen. `frameRects` (Rahmen jeder Gruppe aus ihren Karten, Untergruppen und dem selbst gesetzten Rahmen; vorher `rects()` in project-canvas.js), `layoutSection`/`tidyOne`/`tidyAll` („Ausrichten“: Karten im Raster ohne Überlapp, nach rotem Faden in Leserichtung, Untergruppen darunter; alle Gruppen in Reihen), `resizeGroup`/`settleGroup` (Gruppe auf jede Größe ziehen: eigene Karten nach innen, liegen sie danach aufeinander, werden sie auf die neue Breite ausgerichtet), `pushOthers` (Nachbargruppen nach rechts oder unten aus dem Weg, die schieben weiter; eine Untergruppe schiebt ihre Geschwister, ihr Elternteil wächst und schiebt seine). Zustand sind die Dicts `cards` und `frames`; `snapshot`/`restore` für das Ziehen (jede Bewegung rechnet vom Anfang) und für Rückgängig.
- Leinwand (`project-canvas.js`): „Ausrichten“ in der Leiste und im Menü jeder Gruppe, mit Rückgängig. Roter Faden: Einfügepunkt `state.insertAt` (Anfang, nach Karte n, Ende; Knopf „Neue Karten: …“ oder Tipp auf die rote Linie zwischen zwei Karten, `.pc-red-hit`), eine angetippte Karte kommt dorthin, die nächste dahinter; eine Notiz, die im Faden-Modus entsteht, auch. „Übersicht“ und „Vorschlagen“ öffnen das Faden-Blatt.
- Neu `app/shell/thread-sheet.js` (Faden-Übersicht, P5): jede Karte mit Nummer, ↑ ↓ ×, darunter „baut auf n auf“ und eine Warnung, wenn sie vor einer Karte steht, aus der sie folgt (`threadClashes`); Plätze dazwischen wählen, wohin Neues kommt; Karten außerhalb des Fadens mit „+“, „Neue Notiz hier“. „Vorschlagen“ zeigt die Reihenfolge entlang der Herleitungen mit Grund je Karte (`suggestThreadWhy`: baut auf der vorigen auf, folgt aus …, Definitionen vor Formeln vor Snippets, Board-Reihenfolge, Kreis aufgebrochen) und „Übernehmen“ mit Rückgängig. `threadWith(list, slug, at)` setzt eine Karte an eine Stelle.
- `projects.js`: `suggestThread` ist jetzt `suggestThreadWhy(…).map(slug)`; neu `threadClashes`, `orderByThread(path, ids)` (Karten der Abschnitte nach dem Faden, die übrigen dahinter wie sie standen).
- Board: oben „Roter Faden · n“ (Übersicht) und „Ausrichten“ (alle Abschnitte nach dem Faden, Rückgängig), im Menü jeder Gruppe „Nach rotem Faden ordnen“ (mit Untergruppen).
- iPhone (ENTE 24.11.: „das muss immer drüber sein“): `shell.js` `keepFabClear`: in Werkzeugen mit voller Höhe schaut Looms runder Knopf nach jeder Änderung, ob unter ihm etwas zum Tippen liegt, und steigt dann über die Leiste, die es hält (Kladde: Rückgängig, Wiederholen, Lupe). Fließende Seiten und der Mac rechnen nichts.

## 0.35.0 Recherche neu

- `research-view.js`: vier Aufträge oben (`TASKS`, Zustand `research.task` je Gerät, beim Öffnen frisch gelesen; `queueTask(task, { title, query })` für Loom und Widgets), je eine Fläche über `.rs[data-task]`: **Suchen** (wie bisher, dazu `.rs-srcbar` mit den sieben Quellen als Punkte samt Trefferzahl und „nur freie Volltexte“, Marken „zitiert n×“ und das Projekt, das einen Treffer hält; rechts im Werk „Karte daraus“ als Knopf und „hängt schon an“: Projekte und Karten aus dem Werk, `madeFrom`), ab 1280 px links Mappen (Projekte, Tipp = dorthin behalten) und Unterwegs (laufende Durchgänge, Abfragen), rechts „Loom liest mit“ (`knowledgeFor`, Treffer frei/behalten, Karten aus dem Werk) und „Zuletzt gelesen“. **Lesen** (`workForAddress`: arXiv-Nummer, DOI oder Adresse direkt in den Leser; zuletzt gelesen aus trail.js). **Durchgehen** (Startfeld über der Liste der Durchgänge, `drawRuns`; ein Durchgang öffnet seinen Seitenbaum wie bisher). **Daten sammeln** (`collect-view.js`).
- Neu `services/collect.js`: Abfragen als `data/<id>.json` im Wissen (synct; `noteChange`). Wo (Seiten, Suche über SearXNG, Tiefe 0/1 auf derselben Website, höchstens n Seiten), Was (Variablen: Name, Art text/number/price/link, Ausdruck; ohne Ausdruck Name + Wert seiner Art, `exprOf`), Feste Werte und Formeln (`fixedFor`: Namen werden zu v0, v1 …, `compile` aus plot.js; `·`/`×` und Dezimalkomma gehen), Zeilen je Seite oder je Treffer. `runQuery` hält robots.txt ein (Regeln je Host), wartet 1 s zwischen Seiten, merkt Fehler je Seite, behält Bestätigungen bei unveränderten Werten; `recompute` rechnet Formeln ohne Holen neu; `startCollectSchedule` holt stündlich/täglich/wöchentlich, solange Loom offen ist (shell.js). `tableMarkdown` für „Als Sammlung“ (Notiz mit Tabelle im Projekt, kommt mit 0.39 ins Archiv).
- Neu `shell/collect-view.js`: Fläche nach Entwurf R2 (links Wo/Was/Feste Werte mit „Neu holen“ und Zeitplan, Mitte Tabelle/Diagramm (Streuung zweier Zahlenspalten)/Karten mit „Karte daraus“, „Als Sammlung“, „Als Widget auf Heute“; rechts Loom „hat mitgezählt“ (Günstigstes, Ausdruck ohne Fund mit Knopf zum Anpassen, ungeprüfte Zeilen) und „Deine Abfragen“). Speichern einmal zur Zeit (`saving`-Kette), die Arbeitskopie behält leere Zeilen. `dataBlockBody`: neuer Baustein `data` (widget-store.js `BLOCKS`, nicht im „Widget hinzufügen“-Menü; entsteht aus Daten sammeln).
- Leser (`reader-html.js`): LaTeXMLs Gleichungstabellen (arXiv-HTML: equation, eqnarray, align) werden eine Formel, mehrzeilig als `aligned`, die Relation in eigener Zelle geht zur rechten Seite, Nummern fallen weg (`takeEquationTables`); Bilder bleiben (https, mit Bildunterschrift), Tabellen werden immer Pipe-Tabellen (`tableMd`, eine Spalte = Zeilen), Inhaltsverzeichnis und Adressen aus arXiv-HTML fallen weg. `reader.js planFor`: arXiv = LaTeX-Quelle, dann arXiv-HTML, dann PDF. `research.js fetchPage`: Wikipedia/Wikibooks auch mit mobilen Links (`en.m.`) und Unterseiten (Titel mit `%2F`) über die offene Seiten-API.
- Kartenfenster (`card-dialog.js`, P24): Art als Knöpfe, Titel (oder `title`-Vorgabe), Thema mit den letzten fünf als Chips (`reader.topics`), Formel-Vorschau, Foto, DE/EN, „hängt an“: Werk und Projekt im Fokus mit Abschnitt (gemerkt je Projekt in `card.section`); Enter im Titel legt an. `reader-cards.js createCard` hängt die Karte mit `attach` ans Projekt und in den Abschnitt.
- Loom: Absicht `collect` öffnet Daten sammeln mit dem Gesagten als Titel.

## 0.35.1 Großer Test, Unstimmigkeiten (24.11.)

- Rundgang durch alles (`explore.cjs`): 47 Stellen auf Mac und iPhone, jeder sichtbare Knopf einmal gedrückt; gefunden: `card-dialog.js` hängte `null` an, wenn kein Werk dabei war (jetzt `filter(Boolean)`).
- Löschen überall gleich: Notizen (`projects-view.js renderNote`) und eigene Snippets (`snippet-form.js remove`) gehen jetzt über `askDelete` (delete-node.js): eine Frage, raus aus Projekten/Mappen/Bibliothek, „Rückgängig“ im Hinweis. Vorher löschten beide ohne Rückgängig und ließen die Verweise in Projekten stehen. Eine handgeschriebene Notiz nimmt ihre .ink-Datei mit (`deleteInkNote`, ohne Rückgängig wie in der Kladde).
- Quelltext-Editor (`source-editor.js`): Weggehen ohne Speichern verlor das Getippte still. Jetzt bleibt es als Entwurf in `sessionStorage` (`toollib.source.draft`: Pfad, Ausgangstext, Text) und kommt beim nächsten Öffnen derselben unveränderten Datei einmal wieder (Hinweis `source.draftBack`); Schließen/Neuladen fragt vorher. Speichern oder Verwerfen löscht den Entwurf.
- Tests: `test-all.cjs` (neu, 46 Prüfungen: jedes Werkzeug, Befehlszeile auch mit Tippfehler, „+“, Löschen und Rückgängig, Projekt, Notiz schreiben, Quelltext-Entwurf, Bibliothek mit Formel, Formelsammlung, Snippet und Kobra in Python, Kladde-Strich, Netz, Sprache, Hell/Dunkel, Sync hin und zurück, Loom, Tasten, Neuladen, iPhone); `test-034` (Nachbarn nur prüfen, wenn einer im Weg liegt), `test-035` (wartet auf die Karte statt fester Zeit).

## 0.36.0 Bibliothek und Masterarbeit (28.11.)

- Fehler: `#/m/library` blieb leer, wenn keine Seiten offen waren (frisches Gerät, Seiten weg): `renderWrite` setzte `library.open` und rief `location.replace('#/m/library')` auf dieselbe Adresse, es kam kein `hashchange`. Jetzt zeichnet es gleich (library-home.js).
- Bibliothek (library-view.js): oben im Inhalt drei Orte (`.lb-places`): **Übersicht**, **Quellen** (Zahl der zitierten), **Konzeptdokument** (nur mit Projekt). Ohne offene Seite zeigt die Mitte den Ort (`state.place`, Pref `library.place`); eine Seite schließt beim Wechsel (vorher gespeichert). Am iPhone heißt der mittlere Reiter wie das, was er zeigt.
- Neu `shell/library-places.js`: `overviewView` (Kopf mit Kapiteln, Seiten, Wörtern, zitierten Quellen, „Weiterschreiben“; Kapitel als Karten, je Seite Wörter und Balken), `sourcesView` (Quellen-Regal: zitierte Werke in der Reihenfolge des ersten Zitats [n], dann die Werke des Projekts „–“; Filter Alle/Zitiert/Noch nicht, Reihenfolge Wie zitiert/Autor/Jahr, Stil Physik/APA (Prefs `library.src.*`), Suche; je Werk Angabe, Seiten, die es zitieren, BibTeX-Schlüssel, Zitieren (in die offene oder zuletzt beschriebene Seite), BibTeX, Angabe kopieren, Lesen, online; oben Literaturliste kopieren, BibTeX kopieren, `.bib` laden), `conceptView` (Konzeptdokument mit Gliederung, Mit Notizen, Als Markdown kopieren, PDF über `window.print` mit `html.printing-concept`, Als Seite behalten (Seite „Konzept: <Projekt>“ im letzten Kapitel, erneut = dieselbe Seite)).
- Neu `services/cite.js`: `workOf` (Kopf eines Clips → Werk), `splitName` (Teilchen beim Nachnamen, „Nachname, Vorname“, einzelner Anfangsbuchstabe dahinter fällt weg), `bibKey`/`bibKeys` (eindeutig mit a, b …), `toBibtex` (article/incollection/book/phdthesis/inproceedings/misc; TeX-Zeichen maskiert, `$…$` bleibt, doi/eprint/url wörtlich), `formatRef` (physics, apa), `sourceShelf`, `numberPerSection`.
- Neu `services/concept.js`: `conceptOutline` (Abschnitte des Boards mit Untergruppen, nummeriert 1, 1.1, 1.1.1; Karten nach dem roten Faden, dann wie im Board), `buildConcept` (Markdown: Formelkarten mit Kurztext und erster Formel, Notizen mit Text (Titelzeile nicht doppelt, `[@a; @b, S. 3]` → `[1; 2, S. 3]` je Abschnitt), Werke als „Quelle [n]“, am Ende „Quellen“ je Abschnitt ab 1).
- Neu `shell/loop-diagram.js` (P34): Schleifendiagramm unter der Formel von Schleifenintegralen (tadpole, bubble, polarization, master, cut, triangle; Zuordnung über Slug oder `diagram:` im Kopf, `none` blendet aus, nur bekannte Namen) als SVG mit Impulsen und als TikZ-Feynman zum Kopieren (node-view.js).
- Library (shelf-view.js): jedes Buch (Werk, Seiten eines Projekts, Dokumentation) hat ⋯ (auch Rechtsklick): Öffnen, in ein anderes Projekt verschieben (Seiten nur in ein Projekt ohne eigene Seiten), aus dem Projekt nehmen, löschen (Werk mit Rückgängig über `askDelete(…, { stay: true })`, Seiten mit Frage, Dokumentation mit oder ohne ihre Seiten).
- `askDelete` nimmt `stay` (bleibt auf der Seite, auch nach Rückgängig). Zitat aus dem Editor bekommt ein Leerzeichen vor `[@…]`, wenn davor ein Wort steht (md-editor.js).

## 0.36.1 Ordnung (30.11.)

ENTE (30.11.): „0.36.1 ist so genehmigt“ (Entwurf „Loom – Ordnung“, Regeln: jede Information einmal, ein Seitengerüst, weniger Rahmen, Gold nur für das Eine jetzt, Schrift 28/20/15/13, Leiste in Gruppen).

- Leiste (shell.js `RAIL_GROUPS`): Arbeit (Heute, Projekte, Library) · Wissen (Formeln, Spickzettel, Netz) · Werkzeuge (Recherche, Kobra, Kladde), je mit kleinem Namen (`.rail-group`, `.rail-sep`); was keiner Gruppe angehört, kommt zu Werkzeuge. Am iPhone unten: Heute, Projekte, Library, Recherche, Mehr.
- Seitenkopf (views.js `pageHead({ kicker, title, lead, actions })`, Klasse bleibt `module-head`): kleine Zeile, Titel, ein Satz (abgeschnitten, ganz im title), Aktionen rechts; ohne großes Symbol. Projekte, Library, Formeln, Spickzettel, geplante Werkzeuge.
- Heute (start.js, start-store.js): ohne Verb-Leiste („+“ und ⌘K). Neue Ordnung `focus (2×2), loom, inbox, resume`; der Rest in der Ablage. Ein start.md ohne `order: 2` zeigt sie einmal (eigene Bausteine dahinter, `col` weg), ohne zu schreiben; ein Hinweis mit Rückgängig (`restoreOldOrder`, schreibt das alte mit `order: 2`), einmal je Gerät (`start.order.told`). Jede Änderung schreibt `order: 2` (withMarker). Fokus-Widget: das Licht, darunter „Projekte im Fokus“ (Zeilen ohne Kästen). Widgets ohne Rahmen, Kopf als Überschrift.
- Projekt (projects-view.js): ein Kopf (zurück, Ring, kleine Zeile „Projekt · Im Fokus · n · noch x Tage“, Titel, Ziel, „Nächster Schritt · Weiter“, Fokus/Nebeneinander/Mehr); Struktur links ohne Ring/Titel, rechts Loom, dann „Schritte · n von m“; keine anderen Projekte mehr unten (die Reiter oben zeigen sie). Fokus-Ansicht ohne den nächsten Schritt (steht im Kopf, project-focus.js). Hinzufügen (project-board.js): eine Zeile Gedanke · Foto · „Hinzufügen“ (Blatt mit den sieben Wegen statt sieben Knöpfen). Ansichten als Reiter. „1 Abschnitt · 1 Karte“ statt „1 sections · 1 cards“.
- CSS (styles.css „0.36.1“): `.btn.primary` ruhig, Gold nur `.btn.now`, Antwort im Dialog und `.loom-go`; Reiter (Ansichten, Library) unterstrichen; Library-Regale ohne Kästen; Recherche-Auftrag gewählt ruhig; Toast nutzt die Breite (war am iPhone halb so breit); Abschnitte am iPhone/Tablet lesbare Chips (Text war auf null Breite); Fokuskarte am iPhone mit „Weiter“ über die ganze Breite.

## 0.37.0 Gespräche und Sprache (30.11.)

ENTE (19.11., Bugliste „0.37 Loom-Gespräche und Sprache“): mehrere Chats je Thema (übergreifend nur auf Wunsch), als Notiz/Karte/Seite speichern, archivieren, löschen; Abschreiben im Strom; Diktiermodus in Notizen.

- Gespräche (neu services/chats.js, pref `loom.chats`): `{ v: 1, current, list: [{ id, title, topic: '' | 'projects/x.md', wide, at, made, archived, saved, msgs }] }`, höchstens 40 offene (200 Zeilen je Chat) und 120 archivierte. Das Gespräch von 0.33 (`loom.talk`) wird einmal zu Chats (je Projekt einer, der Rest „Allgemein“); `loom.talk` bleibt unverändert. `currentChat(topic)`, `newChat`, `selectChat`, `addMessage`, `editMessage` (findet eine Zeile in jedem Chat, für das spätere genaue Abschreiben), `renameChat`, `setWide`, `markSaved`, `archiveChat`, `deleteChat` (→ Rückgängig), `chatMarkdown`.
- Loom (loom-talk.js): im Kopf der Chat (Name, „antwortet aus diesem Projekt / aus dem ganzen Wissen“) – ein Tipp zeigt die Chats (am Projekt die des Projekts, angedockt alle; neuer Chat hier / allgemein; Archiv). „⋯“: Umbenennen, als Notiz / Karte / Seite im Projekt speichern, aus dem ganzen Wissen antworten (ein/aus), archivieren, löschen (lange Chats mit Rückfrage, immer mit Rückgängig). Ein Projekt-Chat antwortet nur aus dem Projekt (`projectScope`: das Projekt, was es enthält, und deren Verbindungen, zwei Schritte, nicht weiter über Konventionen und andere Projekte); liegt mehr außerhalb, bietet ein Chip „Im ganzen Wissen (n weitere)“ diese eine Frage übergreifend an (loom-mind.js `answerFrom({ within })` → `outside`). Ein Projekt-Chat notiert in sein Projekt, auch angedockt anderswo.
- Abschreiben im Strom (speech.js `liveWriter`): das offene Stück wird etwa alle 0,5 s abgeschrieben (am Gerät etwa jede Sekunde); Wörter stehen, sobald zwei Durchgänge von vorn übereinstimmen (`agreed`, LocalAgreement-2), der Rest gilt als beweglich; an der Pause zählt der ganze Durchgang. `onText({ text, stable, tentative, hold })`. Der Hinweis eines Stücks ist nur, was davor gesagt wurde (nie das Stück selbst). Im Loom-Feld zeigt beim Sprechen eine Kopie (`.talk-live`) die stehenden Wörter, die beweglichen heller.
- Diktieren (neu shell/dictate.js, md-editor.js `dictate()`): „Diktieren“ neben „Bearbeiten“ in Notizen und in der Werkzeugleiste der Seiten; schreibt beim Sprechen dort, wo der Cursor steht (bewegliche Wörter als helles Bild, kein Text), am Ende ein Schritt für Rückgängig, Esc verwirft. Ohne Mitschreiben wird am Ende abgeschrieben (Mac, sonst das Modell am Gerät nach Rückfrage). „warte“ ist beim Diktieren ein Wort (`holdWord: false`).
- shell.js: eine Ansicht wird nicht neu gezeichnet, während du im Editor schreibst oder diktierst (vorher zeichnete „toollib:linked“ eine frisch angelegte Notiz unter dem Editor neu).
- Netz (net-canvas.js): ein Haufen hinter der Kamera bekommt keinen Schein mehr (der negative Radius warf einen Fehler; gefunden beim Klick-Durchlauf).
- CSS (styles.css „0.37.0“): `.talk-chat`, `.talk-live`, `.live-moving`, `.cm-dictate-moving`, `.dictate-btn.on`.

## 0.37.1 ENTEs Notizen zu 0.37 (30.11.)

ENTE: Bücher/Manuskripte löschen; „Die Spracherkennung funktioniert nicht. Es soll so funktionieren wie in Claude. Ich spreche und sofort wird transkribiert, egal ob Mac oder Handy“; automatische Titel kürzer; Library-Anzeige („nicht fixiert, verschiebt sich, wenn ich slide“, Handy); Beispiele in der Recherche; Klick in der Struktur scrollt zum Abschnitt (x und y); alles testen.

- Sprechen sofort (speech.js `instantWriter`, `instantOn`, `instantFailed`, `preciseOnMac`): die Erkennung von Safari/Chrome (`SpeechRecognition`, durchgehend, mit Zwischenwörtern), im Tipp gestartet (Safaris Regel), Runden nach Pausen startet sie neu. Wörterbuch und Aufräumen gelten wie bei Whisper; Safaris doppelte Ergebnisse am iPhone werden zusammengelegt. Gleiches Gesicht wie `liveWriter`. Loom (loom-talk.js `listenAtOnce`, `instantDone`, `fallBack`) und Diktieren (dictate.js `atOnce`): Wörter sofort, bewegliche heller; am Mac mit Helfer läuft die Aufnahme daneben und Whisper ersetzt am Ende den schnellen Text (solange du ihn nicht geändert hast; beim Selbst-Senden wird darauf gewartet). Hat der Browser die Erkennung, aber nichts dahinter (Vivaldi, Brave: `network`), geht dieselbe Aufnahme mit Whisper weiter und das Gerät nimmt zwei Wochen lang gleich auf (`loom.instant.broken`). Einstellungen › Loom › Sprechen: „Sofort mitschreiben“ (`loom.instant`, an; aus = alles bleibt auf den eigenen Geräten).
- Titel der Gespräche (chats.js `shortTitle`): höchstens etwa 28 Zeichen, an einem Wort geschnitten, Füllwörter vorn („notiere“, „was ist“, „kannst du“) fallen weg.
- Bücher löschen: „⋯“ immer sichtbar (vorher erst beim Darüberfahren), langes Drücken öffnet das Menü am Handy (das Menü erst nach dem Loslassen, sonst traf der Tipp das Menü), „Weiterlesen“-Bücher haben das Menü auch, im Leser ein Papierkorb (reader-view.js).
- Library am Handy: eine Seite scrollt als Ganzes (Titel, Werkzeuge, Text; Werkzeuge bleiben oben), vorher ein 265-px-Fenster für den Text unter festen Köpfen, und der Kopf sprang beim ersten Tastendruck weg. Leiste der Library in einer Zeile. Streifen, die seitlich gleiten (Reiter, Projekte, Bücherreihen, Werkzeugleisten), rutschen nicht um 1 px auf und ab und ziehen die Seite nicht mit (`overflow-y: hidden`, `overscroll-behavior-x: contain`); die App federt am iPhone nicht als Ganzes (`overscroll-behavior: none`). Listen im Editor nicht mehr fett türkis (`.tk-list`).
- Struktur → Board (projects-view.js `showSection`): das Board gleitet zur Spalte, die Seite zum Abschnitt, er leuchtet kurz auf; wartet, bis das Board neu gezeichnet ist (vorher bewegte `scrollIntoView` das Board nicht).
- Recherche (research-view.js): jede Aufgabe zeigt ein Beispiel, darunter Beispiele zum Antippen (Suchen: sucht sofort; Lesen, Durchgehen: ins Feld; Daten sammeln: neue Abfrage mit dem Titel) und ein Satz, wie es geht. Am Handy eine gleitende Reihe.
- CSS (styles.css „0.37.1“).

## 0.37.2 Fehler der neuen Teile (30.11.)

Plan von ENTE: „0.37.2 löst dann die Bugs der neuen Version“. Selbst gesucht in Gesprächen, Sprache und Diktieren:
- Mikrofon im Hintergrund (loom-talk.js, dictate.js): Loom schließen, während du sprichst, beendet die Aufnahme (das Gesagte bleibt im Feld); verlässt du die Seite (Projekt, Notiz), wird sie verworfen. Vorher hörte das Mikrofon unsichtbar weiter, bis zum Selbst-Senden.
- Diktieren (md-editor.js): tippst oder klickst du woanders, während du diktierst, bleibt das Diktat an seiner Stelle (`dictating`, die Stelle wandert mit den Änderungen); der Cursor folgt nur, wenn er am Ende des Diktats stand. Vorher landete der Text an der alten Stelle und überschrieb, was dazwischen kam.
- Gespräche (chats.js): mehr als 40 offene Gespräche wandern ins Archiv (vorher wurden die ältesten gelöscht); ist der Speicher des Geräts voll, weicht zuerst das Archiv, dann behalten alte Gespräche nur ihre letzten Zeilen (nie das aktuelle). Vorher ging die neue Zeile still verloren.
- Einstellungen › Loom › Sprechen: steht da, wenn die Erkennung in diesem Browser nicht ging (mit Grund), und „Nochmal versuchen“; ohne eigene Erkennung ein Satz dazu.
- 0.37.2.1 – Breite am Handy (ENTE 15:24, Bild: Einstellungen › Loom lief rechts über den Rand und ließ sich nicht verschieben): ein langer Chip („noch niemand – Aufnahmen warten auf den Mac“) machte die ganze Seite breiter. Zeilen der Einstellungen stellen ihr Bedienelement am Handy unter den Text, Chips brechen um. Dazu mit einem neuen Durchlauf (testumgebung/sweep-wide.cjs, sweep-wide2.cjs: jeder Ort und geöffnete Dialoge, iPhone 13 und SE, nichts über den rechten Rand außerhalb eines Streifens, der selbst gleitet) gefunden und behoben: die Leiste unten am iPhone SE („Mehr“ abgeschnitten), Kobras Leiste („Git“), Kladdes Werkzeuge (gleiten jetzt), Farbfelder (brechen um), „Neue Karte“ (eine lange Abschnittsliste machte den Dialog 463 px breit; Dialoge nie breiter als der Bildschirm).

## 0.37.3 Feinschliff (30.11.)

ENTE: „Stelle dir vor du bist ähnlich wie ich und willst das Tool für dich nutzen. Suche penibel nach Problemen … Gibt es Dopplungen? Unbrauchbare Widgets? Funktionen die fehlen? … Und natürlich Bugsuche.“ Rundgang über alle Seiten (Mac und iPhone, deutsch, echtes Wissen) und durch Abläufe (Eingang, Schritt, Loom fragen, Suche, „+“).

- Loom-Vorschläge vom Ort (loom-mind.js `suggestions({ project, skipNext })`): neben einem Projekt nur aus diesem Projekt (vorher sprach Loom bei „Building a shelf“ vom nächsten Schritt der Masterarbeit); der nächste Schritt fällt weg, wo die Seite ihn schon zeigt (Licht auf Heute, Kopf des Projekts, angedockt auf Heute).
- „+“ auf einer Projektseite (create.js `hereProject`, projects.js `routeNextTo`): Neues kommt in das offene Projekt („Kommt zu „Learn Rust“, dem Projekt, das hier offen ist“), nicht in das im Fokus; Notiz und Seite direkt, alles andere über das automatische Verknüpfen (einmal, höchstens zehn Minuten). Ein neues Projekt bleibt außen vor.
- Nichts doppelt: Projektkopf ohne „Im Fokus · 1“ in der kleinen Zeile (steht auf dem Knopf); Kacheln im Fokus nur mit dem Symbol des Fokus-Knopfs; Karten in „Wege hinein“ ohne ihren Titel als Vorschautext (project-focus.js `leadAfterTitle`); Kontrollzentrale am Mac ohne die Kacheln unter der Karte (das Menü links nennt sie); Heute ohne zweite Sync-Zeit (die Leiste unten hat sie); Recherche: die gewählte Aufgabe ohne „z. B.“ über ihren Beispiel-Chips; Spickzettel „Alle Sprachen“ / „Alle Themen“ statt zweimal „Alle“.
- Mehrzahl (i18n.js `plural`): „{n} Notiz(en)“ wird „1 Notiz“ / „3 Notizen“, für jeden Text mit kurzer Endung in Klammern (die Zahl davor zählt); „1 Quelle zitiert“.
- Frist (nodes.js `due` im Index): die Projektkachel zeigt „in n T.“, das Licht auf Heute „noch n Tage“; Kopf und Kachel zählen Kalendertage (vorher Kopf 14, Kachel 13).
- Ring (projects-view.js `ringText`): „12 %“ deutsch, „12%“ englisch, „100 %“ kleiner (berührte den Ring); eine Schreibweise für alle drei Ringe.
- Library: Kapitel mit eigenen Nummern („0. Introduction“) bekommen keine zweite (library-store.js `ownNumbers`, auch im Pfad über einer Seite); die Seitenleiste heißt „Material“ (statt „Übernehmen“, am Handy abgeschnitten); „⋯“ eines Buchs immer rechts in seiner Zeile; kürzerer Satz oben.
- Zitate (nodes.js `citesOf`): `[@https://…]` zählt als ganze Adresse (vorher als Werk „https“, das neben der Seite als „Genannt, noch nicht im Wissen“ stand); relations.js nimmt Adressen nicht als fehlende Knoten.
- Seite einer Bibliothek (context.js): zeigt ihr Projekt (über die Bibliothek) statt „Zu „Master Thesis““ anzubieten.
- Loom-Kopf: „Laut denken“ in einer Zeile, „bereit“ nur als Punkt (Wort im Tooltip), „aus diesem Projekt“; Gesprächstitel ohne Artikel vorn („Bosonisierung“ statt „Die Bosoni…“).
- Netz: die Legende nennt die häufigsten Arten zuerst (vorher fehlten die 160 Snippets).
- iPhone: Einstellungen › Loom ragte über den Rand (die Zeilen richtet 0.37.2.1, dazu das Raster der Seite `minmax(0, 1fr)`); Looms runder Knopf wird nicht mehr auf Knöpfe in Listen gehoben, die scrollen (shell.js `inScroller`), und nie höher als das untere Drittel; Inhalt der Library mit Platz unten; „Fokus & Prioritäten“ links; Legende des Netzes frei vom Knopf.
- Adressfelder: `promptDialog({ type: 'url' })` macht ein Textfeld mit URL-Tastatur (die Regel aus 0.35.0, „+“ › Website verletzte sie), ebenso Durchgehen, Quelle in der Library, Links im Projekt.
- Kleinigkeiten: Kladde „Notizen ›“ (las sich als „Notizen Notiz · …“); Installieren-Hinweis mit „Loom installieren:“ davor; Tabs oben breiter auf großem Schirm; Platzhalter „Gedanken festhalten …“; „noch kein nächster Schritt“ ruhig.
- CSS (styles.css „0.37.3 Feinschliff“).

## 0.37.4 Daten sammeln: Beispiele, Preise, Verlauf (01.12.)

ENTE: „In Research in collect data die Examples sind nicht ausgefüllt!!!! Wollte einen Preisverlauf vom Bambulab P2S haben, konnte nichts finden.“ Seine Abfrage (data/bambulab-ps2.json): 20 Seiten, kein Preis; 12 Treffer der Suche waren `http:///go/v1/…` (blocked), dazu Datenschutz und Impressum.

- Beispiele (collect.js `EXAMPLES`, research-view.js `useExample`): ein Tipp legt die ganze Abfrage an (Seiten oder Suche, Variablen, Formeln, Zeilen, Zeitplan) und holt sie einmal; dasselbe Beispiel öffnet wieder dieselbe Abfrage. Preisverlauf Bambu Lab P2S (Geizhals, billiger.de, Bambu-Shop; Verlauf, täglich), Preise von ESP32-Boards (Suche, Menge, Gesamt), Temperatur in Jena (Open-Meteo, JSON, stündlich).
- Preise (`VALUE.price`, `findValues`): „€ 523,36“ (Zeichen vorn, wie Preisvergleiche), „1.199,00 €“, „€749.00 EUR“; keine langen Nummern (EAN). Eine Preis-Variable ohne Ausdruck sucht erst ihren Namen („Preis: 519 €“), sonst jeden Preis (vorher brauchte sie das Wort „Price“ vor der Zahl). Zuerst kommt der Preis aus den Daten der Seite (`offeredPrices`: JSON-LD offers price/lowPrice, itemprop, product:price:amount): der Preis des Produkts, nicht Versand oder Zubehör.
- Verlauf (`rows: 'history'`): jedes Holen hängt je Seite eine Zeile mit `at` an, die alten bleiben (höchstens 1500). Tabelle mit „Wann“, neueste oben; Diagramm über der Zeit, eine Linie je Seite (Farben aus den Loom-Tokens), Namen gleicher Werte übereinander; Loom sagt jetzt, die Änderung seit der ersten Messung und den Tiefstwert mit Datum; das Widget auf Heute zeigt die letzten fünf mit Zeit.
- JSON und Text (Schnittstellen) werden gelesen, wie sie sind.
- Suche: Treffer ohne Host fallen weg (research.js `webSearch`, helper.py 0.37.4); bei einer Preis-Variable fragt die Suche nach „… Preis“. Eine Ebene tiefer gehen keine Seiten wie Datenschutz, Impressum, AGB, Login, Warenkorb, Kontakt mit (`NOT_DATA`).
- CSS (styles.css „0.37.4“).

## 0.37.5 Daten sammeln: ausblenden und löschen (01.12.)

ENTE: „Bei den Cards hätte ich gerne die Möglichkeit, gewisse Produkte auszublenden oder zu löschen, zum Beispiel wenn das gar nichts damit zu tun hatte.“

- An jeder Karte und jeder Tabellenzeile: **Ausblenden** (durchgestrichenes Auge) und **Löschen** (Papierkorb), beide mit Rückgängig.
- Ausblenden (collect.js `hideRow`, `rowKey`, `isHidden`, `visibleRows`; Feld `hidden` in data/<id>.json): bleibt weg, auch beim nächsten Holen; eine ausgeblendete Seite wird gar nicht mehr geholt, ihre alte Zeile bleibt im Ergebnis (nur unsichtbar). Schlüssel: die Seite (je Seite eine, Verlauf) oder Seite und Name des Treffers (je Treffer eine). Tabelle, Karten, Diagramm, Loom, Widget, „Als Sammlung“ lassen Ausgeblendetes weg. „n ausgeblendet · zeigen“ in der Leiste zeigt sie gedimmt mit „Wieder einblenden“.
- Löschen (`deleteRow`, `restoreRow`): nur diese Zeile jetzt (z. B. eine falsche Messung im Verlauf); beim nächsten Holen kann die Seite wiederkommen.
- Preise mit Cent („9,90“). Neues Symbol `eye-off` (icons.js).

## 0.38.0 Kladde und Notizen (01.12.)

Erste Etappe aus etappen-ab-038.md. Ziel: Handschrift fließt in Notizen und Projekte ohne Umweg.

- **Ausschnitt** (kladde-view.js: Knopf mit Zuschnitt-Symbol in der Werkzeugleiste, `snipSel`, Modus `snip` in `Surface.down/move/up`, `drawSnip`, `finishSnip`): einen Rahmen um einen Teil der Seite ziehen (auf der Seite oder durch die Lupe); ein Tipp ohne Ziehen nimmt alles (`contentRect`). Danach ist wieder der Stift dran.
- **kladde-share.js (neu):** `snipCanvas` zeichnet nur die Striche im Rahmen, auf den Inhalt zugeschnitten, weißes Papier und dunkle Tinte (lesbar hell, dunkel und im gedruckten Konzeptdokument), höchstens 1600 px; „Mit den Linien des Papiers“ nimmt den ganzen Rahmen mit Linien. `openSnip` öffnet das Blatt: Bild, Wohin (Projekt und Abschnitt, `whereChooser`), dann **Als Notiz** (neue Notiz „Ausschnitt · Titel“ mit dem Bild und `Kladde: [[kladde-…|Titel]]`, ins gewählte Projekt und in den Abschnitt, sonst in den Eingang), **In eine Notiz …** (die Notizen des Projekts oben; das Bild kommt ans Ende, der Titel bleibt), **Kopieren** (Zwischenablage, wo der Browser Bilder kann), **Teilen**. Das Bild liegt einmal in assets/ (assets.js `saveImage`). `defaultWhere`: das Projekt, an dem die Notiz hängt, sonst Priorität 1 des Fokus; Abschnitt wie zuletzt für dieses Projekt (pref `card.section`, dieselbe wie im Kartenfenster).
- **An ein Projekt** (Kopf der Kladde: Chip mit Stecknadel, `updateProj`, `openProjPop`): zeigt, woran die Notiz hängt; ein Tipp öffnet „Hängt an“ (mit × zum Lösen) und „Anhängen an“ / „Auch anhängen an“ (Projekt und Abschnitt; was sie schon hält, wird nicht nochmal angeboten). Noch nichts geschrieben: die Wahl merkt sich die Notiz (`note.attach`) und hängt sie beim ersten Sichern an, ohne dass sie zusätzlich ins Fokusprojekt geht (`createInkNote({ join: false })` → `skipAutoLink`). Eine neue Notiz ohne Wahl geht wie bisher ins Fokusprojekt; der Chip folgt (Ereignis `toollib:linked`).
- **Aus einem Projekt:** „Hinzufügen“ (project-board.js `ADD`) hat jetzt „Handschriftliche Notiz (Kladde)“: pref `kladde.attach` (zehn Minuten gültig) → die Kladde beginnt eine neue Notiz für genau dieses Projekt.
- **kladde-store.js:** `projectsOfNote`, `attachToProject` (links + Abschnitt im Board, merkt den Abschnitt), `detachFromProject`, `snipNote`, `addImageToNote`; `createInkNote` mit `join`.
- **Breite Schirme** (Klasse `kl-wide`, ab 1000 × 520 px, ResizeObserver): die Seite links, Werkzeuge, Lupenleiste und Schreibfeld rechts daneben (vorher ein flacher Streifen über einem flachen Feld). Ohne Lupe eine Spalte (`kl-nolupe`); dann ist die Seite höchstens etwa so breit, wie der Schirm hoch ist, mittig (`Surface.fit`, auch bei Höhenänderung neu).
- **Notizenliste** mit dem Seitenkopf (Werkzeuge · Kladde · ein Satz); jede Zeile nennt die Projekte, an denen die Notiz hängt.
- **iPhone:** Kopf ruhiger (Notizen-Knopf nur als Symbol, Projekt-Chip schmal, Status nur bei „nicht gespeichert“/„wartet auf den Mac“), Werkzeugleiste passt mit dem neuen Knopf in eine Zeile.
- Texte `kladde.snip*`, `kladde.where.*`, `kladde.proj.*`, `kladde.lead`, `create.kladde`; CSS styles.css „0.38.0“; sw.js 0.38.0 mit kladde-share.js.

## 0.39.0 Archiv (01.12.)

Zweite Etappe aus etappen-ab-038.md. Ziel: ein Ort für alle Sammlungen, neue Sammlungen aus Fähigkeiten, und sichtbar, wie die Werkzeuge zusammenarbeiten.

- **services/archive.js (neu)**, drei Schichten wie Dataclasses: `PARTS` (Grundbausteine: text, number, latex, code, image, list, steps, checklist, link, source, place, date, table; je mit `where`: Kopffeld, Haupttext, Abschnitt „## Label“, links, sources), **Fähigkeiten** (`BUILTIN_SKILLS`: Text, Foto, Maße, Ort, Sprache, Code, LaTeX, Pins, Datenblatt, Schritte, Einkauf, Verknüpfen, Quellen, Tabelle; je Teile und `from`/`to` = Werkzeuge aus `TOOLS`), **Sammlungen** (`BUILTIN_COLLECTIONS`: Formelsammlung, Spickzettel, Begriffe, Bauteile nehmen ihre Einträge nach Typ (`match`), Gesammelte Daten über `collection: [data]`). Eigene Fähigkeiten sind Dateien `archive/skills/<id>.md` (`type: skill`, `parts`, `from`, `to`), eigene Sammlungen `archive/<slug>.md` (`type: collection`, `color`, `skills`, `fields` = eigene Felder, `state: active|proposed`, `origin`); eine Datei mit derselben id ersetzt eine eingebaute. Einträge: jeder Knoten mit `collection: [<id>]`; neue Einträge `archive/<sammlung>/<titel>.md`, `type: item`. `from_tool` sagt, aus welchem Werkzeug etwas kam.
  - Lesen: `loadArchive` (liest die wenigen Dateien einmal je Stand des Index), `fieldsOf`, `flowsOf` (Zuflüsse/Abnehmer aus den Fähigkeiten), `entriesOf`, `collectionsOfNode`, `recentEntries`, `cameFrom` (from_tool, Fund, Kladde-Notiz), `usedIn`, `toolHere` (Werkzeug der Adresse), `target`/`setTarget` („Füllen aus“: die Sammlung als Ziel, 10 min), `suggestFor`.
  - Schreiben: `createCollection` (auch `state: 'proposed'`, `by: 'claude'` für später), `acceptCollection`, `entryText`/`createEntry`, `addToCollection`/`removeFromCollection` (eine Kopfzeile), `createSkill`, `keepCollected`.
- **shell/archive-view.js (neu):** `#/m/archive` Übersicht (Kopf mit Zahl, Vorschläge zum Annehmen, Suche über alle Sammlungen, Kacheln mit ← Zuflüssen und → Abnehmern als Werkzeug-Symbole, „Wie deine Werkzeuge zusammenarbeiten“: je Werkzeug die Sammlungen, die es füllt, „Zuletzt hinzugekommen“ mit „aus …“), `#/m/archive/new` (Name, Farbe, Vorlagen inkl. Drucklibrary, Fähigkeiten als Kacheln mit ihren Werkzeugen, „Felder, die daraus entstehen“, eigenes Feld mit Art, „Arbeitet zusammen mit“), `#/m/archive/<id>` (Kopf mit Farbe, „Füllen aus“ öffnet das Werkzeug mit der Sammlung als Ziel, „Benutzen in“ führt zu den Werkzeugen, Felder, Einträge mit erster Zeile und Herkunfts-Symbol, „Neuer Eintrag“; eingebaute mit „In … öffnen“), `entryForm` (ein Feld je Teil, Foto mit Kamera, LaTeX mit Vorschau, Verknüpfen löst Titel zu Knoten auf), `archiveBox` (im Kontext-Panel jedes Knotens einer Sammlung: Sammlungen mit „+ in eine Sammlung“ und ×, Werte der Kopffelder, „Kam aus“, „In Kobra ausführen“ für Code in Einträgen und Notizen; „Wird benutzt in“ sind die Projekte und „Verweisen hierher“ desselben Panels).
- **Werkzeuge ans Archiv:** Kartenfenster (card-dialog.js) mit „Ins Archiv“ (eigene Sammlungen; das Ziel aus „Füllen aus“ ist gewählt), Karten tragen `collection` und `from_tool` (reader-cards.js `cardText`; aus Loom `from_tool: loom`); Kladde-Ausschnitt „Ins Archiv …“ (nur Sammlungen mit Foto); „Daten sammeln › Als Sammlung“ → ein Eintrag je Abfrage in „Gesammelte Daten“ (Tabelle, Seiten als Quellen, `query:`), weiter auch im Projekt; „+“ › „Eintrag ins Archiv“ (create.js `newEntry`).
- **Leiste:** Gruppe „Wissen“ heißt „Archiv“, mit Übersicht, Formeln, Spickzettel, Netz (modules.js `archive`, shell.js `RAIL_GROUPS`, `VIEWS.archive`).
- **Spickzettel:** Gruppen-Chips auf die acht häufigsten eingeklappt (plus die gewählte), „+ n weitere“ / „weniger“.
- nodes.js `summary`: `collection`, `fromTool`. Texte `archive.*`, `create.entry*`, `cheatsheet.groups.*`, `collect.keptAgain`, `kladde.snip.*Archive*`; CSS styles.css „0.39.0“; sw.js 0.39.0 mit archive.js, archive-view.js.

## 0.39.1 Archiv in der Leiste, Netz nach Sammlungen, Ansichten (01.12.)

ENTE (14:17): „Die extra Shortcuts an der Seite für die Snippets und Formeln können weg … Deswegen wollte ich eine Overview und dann ein Network, wo man alles sieht (also von jeder Library)“; (14:19) „Also mit Filter, ich will ja eine manuelle Ansicht für jeden Purpose“; (14:23) den Knopf „Übersicht“ nennen, die Überschrift bleibt „Archiv“.

- **Leiste:** unter „Archiv“ nur „Übersicht“ (Knopf des Archivs, `rail.archive`) und „Netz“. Formelsammlung und Spickzettel haben `inArchive: true` (modules.js): nicht in der Leiste, sie öffnen aus der Übersicht („In … öffnen“), über ⌘K und Links; auf ihren Seiten und Knoten leuchtet „Übersicht“.
- **Netz nach Sammlungen** (net-view.js): Farben „Sammlung“ (Knopf Farben: Typ → Bereich → Sammlung), Ebenen „Sammlungen“ (eine je Sammlung), Filter-Gruppe „Sammlungen“ zuerst (mit Zahlen und „in keiner Sammlung“, `hideCols`), Einträge ohne Thema sammeln sich als Wolke ihrer Sammlung. Die Sammlungen kommen über `loadArchive` (einmal, dann wird neu gezeichnet).
- **Ansichten** (services/net-views.js, neu): eine Zeile „Ansichten“ unter den Knöpfen: „Alles“, „Nach Sammlungen“ und deine eigenen; „Ansicht speichern“ merkt Filter, Farben, Ebenen, Mitte, Tiefe, Projekt unter einem Namen in `net/views.json` im Wissen (synct), × löscht mit Rückgängig, die passende Ansicht ist markiert.
- **Archiv › „Im Netz“** (Übersicht: alles nach Sammlungen; Sammlung: nur diese, `showArchiveInNet`).
- Texte `net.byCollection*`, `net.planes.*collection`, `net.collections`, `net.noCollection`, `net.view*`, `archive.inNet`; CSS „0.39.1“; sw.js 0.39.1 mit net-views.js.

## 0.39.2 Neue Version kommt wirklich an (01.12.)

ENTE (14:33): „Beim Reload wurde die Version geupdated, sieht aber noch genauso aus (am Handy). Im neuen Fenster passt es.“ Ursache: sw.js füllte den Cache der neuen Version mit `cache.addAll(FILES)`, und der Browser lieferte dabei Dateien aus seinem eigenen HTTP-Cache (GitHub Pages erlaubt zehn Minuten). Die Versionsnummer kam aus dem neuen sw.js, die Dateien waren die alten. Jetzt holt die Installation jede Datei mit `cache: 'reload'` am HTTP-Cache vorbei. sw.js 0.39.2.

## 0.39.3 Gleichungsnummer neben breiten Formeln (01.12.)

ENTE (14:40, Bild vom Leser): „Die Nummer wird immer in die Gleichung geschrieben, wenn die Gleichung groß wird. Das Scrollen funktioniert.“ Ursache: KaTeX setzt `.katex-tag` absolut an den rechten Rand von `.katex-html`, und das ist so breit wie der Kasten, nicht wie die Formel. Jetzt (CSS „0.39.3“, nur wenn eine Nummer da ist): `.katex-html` ist eine Flex-Zeile, die Nummer steht in der Zeile mit `margin-left: auto` – rechts, solange Platz ist, sonst hinter der Formel und scrollt mit; die Formel bleibt mittig. Die Selektoren tragen ein `.katex` mehr, weil katex.min.css nach styles.css lädt und bei gleicher Spezifität gewinnen würde. Gilt überall, wo KaTeX Formeln mit Nummer setzt (Leser, Karten, Bücher). sw.js 0.39.3.

## 0.39.4 Offline & Speicher (01.12.)

ENTE (14:46): Loom neu eingerichtet, Python soll nochmal gespeichert werden; auch Formeln und andere Bibliotheken je nach Gerät speichern; prüfen, was schon auf dem Gerät liegt, und nur aktualisieren; Löschen mit Auswahl, Größe von allem und freiem Platz.

- **Warum Python neu verlangt wurde:** Jede Installation auf dem Home-Bildschirm (und Safari-Tab gegenüber Home-Bildschirm) hat ihren eigenen Speicher; mit dem alten Loom ging auch sein Speicher. Wissen ist kein Paket: Formeln, Spickzettel, Snippets, alle Sammlungen kommen mit dem Sync immer ganz aufs Gerät.
- **services/offline.js (neu):** `PACKS` python, pdf, speech (state/store/remove); `wanted()`/`setWanted()` in `offline.want` (nur dieses Gerät; nie gesetzt → was hier vollständig ist, gilt als gewollt); `knowledgeBytes()` (mit Verlauf, nach Ordnern), `leftovers()`/`removeLeftovers()` (alte `toollib-*`-Caches), `appBytes()`, `space()` (Schätzung des Browsers), `carryPython()` (neue Pyodide-Version: Dateien mit gleicher sha256 aus dem alten Cache übernehmen, alter Cache weg), `keepWanted()` (8 s nach dem Start aus main.js: übernehmen, gewollte Pakete nur um Fehlendes ergänzen, Reste weg; nicht bei saveData/offline). Sprachmodell-Prüfung direkt im Cache, ohne den Sprach-Worker zu starten.
- **sw.js:** alte `toollib-python-*` bleiben bei activate (die App übernimmt und löscht); Nachricht `caches` antwortet über einen MessageChannel mit den aktuellen Cache-Namen.
- **Einstellungen › Offline & Speicher (settings/storage.js, neu):** Platz (belegt, frei für Loom, dauerhaft behalten), Pakete zum Anhaken mit Stand und Größe, Wissen und Loom selbst als feste Zeilen, „Jetzt prüfen und aktualisieren“; „Von diesem Gerät löschen“: alles mit Größe einzeln wählbar, Summe und Platz danach, Wissen mit der Warnung zu nicht abgeglichenen Änderungen. Python-Seite verweist hierher.
- `formatBytes` kann GB. Texte `settings.sec.storage*`, `storage.*`, `settings.python.manage`; CSS „0.39.4“; sw.js 0.39.4 mit offline.js und settings/storage.js.

## 0.40 Werkstatt (01.12.)

ENTE: „Das Regal ist gebaut. Die Tools sind für zukünftige Projekte. Sie sollen aber das Gleiche können, nur überall anwendbar.“ Ziel aus etappen-ab-038.md: in jedem Projekt aus Teilen mit Maßen Zuschnitt-/Stückliste und Einkaufszettel mit Preisen, als Widget im Projekt; dasselbe Werkzeug für ein Holzmöbel und ein Elektronik-Gehäuse.

- **Ein Bau ist ein Knoten** `nodes/builds/<slug>.md` (`type: build`): Kopf `kind`, `project`, `template`, `params` (JSON), `kerf`, `rotate`, `tools`, `bought`; Körper `## Parts`, `## Materials` (Markdown-Tabellen, Überschriften englisch oder deutsch, beliebige Reihenfolge), `## Shopping` (`- [ ] Text · Anzahl · Preis · https://…`), `## Links`. Von Hand und später von Claude bearbeitbar.
- **services/workshop.js (neu, ohne Browser):** `readBuild`, `planBuild` (Platten: Regal-Packung „shelf“ mit Sägeschnitt, jeder Schnitt durchgehend; Stäbe: first fit decreasing; Stück: Anzahl; 3D-Druck: Volumen × 1,24 g/cm³, Anteil der Spule), `shoppingLines`, Vorlagen `TEMPLATES` (Möbel aus Platten, Rahmen aus Latten, Gehäuse für Elektronik gedruckt oder aus Platte, Halterung/Winkel, frei) mit kleinen Formeln (`evalExpr`: + − × / Klammern, Namen; kein eval), `WORKSHOP_TOOLS` (Online-Werkzeuge je Art), Schreiber `withParts/withMaterials/withShopping/withLinks` (nur der eine Abschnitt ändert sich).
- **shell/workshop-view.js (neu):** `#/m/workshop` (Bauten mit Kosten und Kaufstand, Vorlagen, Online-Werkzeuge je Art mit „An Projekt hängen“, Bau-Pfade), `#/m/workshop/new?template=&project=`, Bauseite über `#/n/nodes/builds/…` (renderAnyNode in shell.js): Werte der Vorlage + „Teile neu berechnen“ (Preise/Quellen gleichnamiger Materialien bleiben), Teile- und Materialtabelle zum Tippen (Speichern entprellt, Ergebnis sofort), „Preis holen“ (fetchPage + offeredPrices wie Daten sammeln, sonst erstes „12,99 €“), Zuschnitt als SVG je Platte und Stab, Zeichnung mit Maßen je Teil, Einkaufszettel zum Abhaken mit Extras und Summe, Werkzeuge und eigene Links (nur https, neuer Tab). Text immer als textContent/SVG-Textknoten.
- **Anschlüsse:** Modul `workshop` (Leiste unter Werkzeuge, Typ `build` bekommt seine Farbe, Symbol hammer), Widget-Baustein `build` (widget-store/widget-blocks; „Widget im Projekt“ auf der Bauseite), eingebaute Sammlung „Bauten“ im Archiv (`match: build`), Archiv-Werkzeug `workshop` mit Route, Bau hängt als Mitglied im Projekt (`addToProject`; `skipAutoLink`, damit er nicht zusätzlich am Fokus-Projekt landet), `summary.kind` auch für Bauten, Pfade mit `workshop: <vorlage>` und `workshop_step: <schritt>` zeigen am Schritt „Bau-Rechner öffnen“ (path-view.js). Neues Symbol `wrench`.
- **Wissen (Knowledge):** Pfade `path-workshop-setup` (Werkstatt einrichten, Rahmen-Vorlage an der Werkbank), `path-furniture-wood` (Möbel aus Holz, nach Werkstatt, Vorlage Möbel aus Platten am Zuschnitt), `path-electronics-enclosure` (nach Messplatz, Vorlage Gehäuse).
- Texte `ws.*`, `module.workshop.*`, `type.build`, `block.build*`, `path.workshop*`; CSS „0.40 Werkstatt“; sw.js 0.40.0 mit workshop.js und workshop-view.js. Test test-040.cjs.

## 0.40.1 Werkstatt: Material bleibt, Teile und Material greifen ineinander (01.12.)

ENTE (19:06): „beim Workshop funktioniert das mit den Materialien noch nicht, dort wird es immer wieder überschrieben … Materialien und Parts sollen im Allgemeinen sehr miteinander arbeiten.“

- **Ursache:** Die Bauseite las ihren Stand nach jeder Änderung aus dem Text zurück (`readTable` lässt Zeilen ohne Materialnamen weg). Wurde ein Name kurz geleert (alles markieren, neu tippen), verschwand die Zeile, die Zeilennummern rutschten, und die nächsten Tasten überschrieben die Zeile darunter, auch in der Datei. Dazu konnte Tippen während eines laufenden Speicherns vom alten Stand weitergehen.
- **Jetzt:** Die Seite hält den Bau selbst (`b`) und merkt sich, welche Teile sich geändert haben (`dirty`: parts, materials, shopping, links, kerf, rotate, tools, bought, params, project). Beim Speichern wird die Datei frisch gelesen und nur diese Teile werden geschrieben. Verlassen der Seite speichert, was noch wartet.
- **Teile ↔ Material:** Ein am Teil genanntes neues Material bekommt seine Zeile von selbst (Form aus den Maßen geraten: Länge und Breite → Platte, nur Länge → Latte, sonst Stück). Ein umbenanntes Material nimmt die Teile mit. Neue Spalte „Bedarf“ (2 Platten, 3 Latten, 24 Stk, 101 g, nicht benutzt).
- Texte `ws.matAdded`, `ws.matRenamed`, `ws.col.need`, `ws.need.*`; sw.js 0.40.1. Test test-0401.cjs (die Zeile darunter bleibt beim Umbenennen; mit 0.40.0 schlägt das fehl).

## 0.40.2 Werkstatt: Skizze mit Lineal (01.12.)

ENTE (19:06): „leichte Zeichnungen … Skizzen quasi, aber wirklich Lineal“; Teile und Material sollen mit der Zeichnung zusammenarbeiten. Abnahme (etappen-0401-0403.md): ein Regal in der Vorderansicht maßstäblich aus seinen Teilen gelegt und bemaßt; ein neu gezeichnetes Brett erscheint als Teil im Zuschnitt und auf dem Einkaufszettel.

- **Format (services/workshop.js):** `## Sketch` im Bau mit einem ```json-Block, eine Form pro Zeile (Git führt zwei Geräte zusammen): `{ grid, views: { front, top, side } }`, Formen `line`, `dim` (mit `off`), `rect`, `circle`, `text`, `part` (Name, `face` 0..2 = L×B, L×D, B×D, `rot` 0/90), alles in mm. `cleanShape` prüft jedes Feld, ein kaputter Block ergibt eine leere Skizze. `partFace(p, face, rot)` gibt die Größe eines Teils in der Skizze.
- **Editor (shell/sketch.js, neu):** SVG mit Kamera über die viewBox (mm). Raster in Weltmaßen (Muster, Haupt-Linien alle zehn Schritte, je nach Zoom ausgeblendet), Achsen bei 0. Fang: Ecken und Enden, dann x und y getrennt an Kanten in der Nähe, sonst Raster; Linien und Maße in 15°-Schritten. Werkzeuge Auswahl (Verschieben, Griffe an Linienenden, Rechteck-Ecke, Kreis), Linie, Rechteck, Kreis, Maßlinie, Text, Hand; Tasten V L R C D T H, Entf, Esc, ⌘Z/⇧⌘Z, Pfeile (Shift ×10). Beim Zeichnen Länge und Winkel am Zeiger; danach Länge/Winkel/Breite/Höhe/Ø eintippen. Teile aus der Tabelle in echter Größe hineinlegen, Seite wählen und drehen, „n von q gelegt“; ein Rechteck „Als Teil übernehmen“ (Länge/Breite aus dem Rechteck, Dicke und Material aus der ersten Platte). Drei Ansichten mit eigenem Rückgängig. Pointer-Events für Finger, Stift, Maus; zwei Finger verschieben und zoomen, Mausrad verschiebt, mit Strg/⌘ oder Pinch zoomt es. Export SVG und PNG (weißer Grund, ohne Griffe).
- **Bauseite:** Karte „Skizze“ zwischen Material und Zuschnitt; `change({ sketch })` schreibt nur den Abschnitt; neue Teile gehen sofort in Tabelle, Zuschnitt und Einkaufszettel, `setParts` hält die Skizze aktuell.
- Neue Symbole pointer, line, square, circle, ruler, type, hand, rotate. Texte `sk.*`; CSS „0.40.2 Skizze mit Lineal“; sw.js 0.40.2 mit sketch.js. Test test-0402.cjs.

## 0.40.3 Dokument aus Karten (01.12.)

ENTE (19:06): „Karten auswählen … anordnen … ein Dokument damit erstellen, zum Beispiel eine PDF … A4 … flexibel Range“. Entschieden: fließend auf A4. Abnahme: aus fünf ausgewählten Karten in eigener Reihenfolge mit zwei Überschriften ein A4-PDF mit Seitenzahlen und Quellen; gespeichert und später änderbar.

- **Format (services/doc-store.js, neu):** `nodes/docs/<slug>.md`, `type: document`, Kopf `project`, `layout` (JSON: columns 1|2, margin 15–30 mm, font 10–13 pt, serif, cover, toc, numbers, sources; `cleanLayout` prüft); Körper `## Items` als lesbare Zeilen: `- # Überschrift`, `- ## Unterüberschrift`, `- > eigener Text`, `- [[slug]]`, `- [[slug]] | title formula` (gezeigte Teile aus title text formula code source image; ohne Angabe je nach Art). `buildDoc` macht daraus Blöcke (nummerierte Überschriften 1, 1.1; Karten: Titel mit Quellenmarken [n], Lead oder Text, Formel, Code; Funde als Quelle) und die Quellenliste; `createDoc` legt an, Mitglied im Projekt (`skipAutoLink`).
- **Seite (shell/doc-view.js, neu, über renderAnyNode):** links die Liste (Überschriften und Texte direkt tippen, Karten mit Teile-Chips, ↑ ↓ ×; „Karten wählen“ aus dem Projekt mit „Roter Faden“/„Alle“, „Karte suchen“, Überschrift, Unterüberschrift, Text; Seiteneinstellungen), rechts echte A4-Seiten (210 × 297 mm, maßstäblich verkleinert): jeder Block wird auf der Seite gemessen und rutscht weiter, wenn sein Rand unter (oder bei zwei Spalten rechts neben) den Inhaltsbereich reicht; eine Überschrift unten wandert mit; Bilder werden vor dem Messen geladen, KaTeX vorher geladen. Titelblatt, Inhaltsverzeichnis mit Seitenzahlen (nach dem Setzen eingetragen), „n / N“ unten, Quellen am Ende. Speichern wie in der Werkstatt (Seite hält den Stand, nur geänderte Teile). Am Handy Reiter Inhalt/Seiten; die versteckte Hälfte bleibt gelayoutet (außerhalb des Bildes), damit gemessen werden kann.
- **PDF:** „PDF“ mit Seiten von–bis: Kopien der gewählten Seiten in `.ds-print-root`, `@page { size: A4; margin: 0 }` nur für diesen Druck, alles andere und der Hintergrund ausgeblendet, dann `window.print()` (Als PDF sichern; iPhone: Teilen › Drucken). Geprüft mit Chromium-PDF: genau die gewählten Seiten, MediaBox A4.
- **Wege hinein:** „+“ › Dokument (Taste D, ins Projekt hier oder im Fokus); Faden-Übersicht „Als Dokument“ (Karten des Fadens in Reihenfolge); Konzeptdokument „Eigenes Dokument“ (Abschnitte als Überschriften, Karten darunter). Typ `document` gehört zu Projekte (Farbe), Symbol outline.
- Achtung beim Benennen: Seitenarten heißen `dp-cover/dp-toc/dp-body` (nicht `ds-…`), weil `.ds-cover` der Inhalt der Titelseite ist. Texte `doc.*`, `create.document*`, `type.document`; CSS „0.40.3 Dokument aus Karten“; sw.js 0.40.3 mit doc-store.js und doc-view.js. Test test-0403.cjs.

## 0.40.4 ENTEs Liste vom 02.12.

- **Recherche, Quellen-Chips (Bild IMG_0282):** Eine Quelle, die bei der letzten Suche aus war, steht im Ergebnis als `off`; der Chip zeigte diesen alten Zustand auch nach dem Einschalten. Jetzt zählt `off` aus dem Ergebnis nicht, sobald die Quelle wieder an ist. Das „null“ unter den Chips war ein leerer Platzhalter in `replaceChildren` (jetzt `.filter(Boolean)`).
- **Bilder in Notizen:** markdown.js nimmt `assetUrl` als Standard für `assets/…`, wenn der Aufrufer kein `onAsset` mitgibt (Notizen, Karten, Dokumente zeigten nur „🖼 Name“).
- **Wohin Neues kommt:** Plus-Menü mit Auswahl „In: [Projekt]“, vorgewählt das Projekt hier oder im Fokus, dazu „Allgemein (kein Projekt)“. `routeNextTo(false)` (projects.js) lässt das nächste Neue in keinem Projekt landen, auch nicht im Fokus; `newNote`/`newPage`/`newDocument` kennen `general`. Gespräch: Chip im Kopf „→ Projekt“ (Automatisch / Allgemein / jedes Projekt), `setTalkTarget`; `placeNow` folgt der Wahl, allgemein heißt Eingang (`capture(…, { inbox: true })`).
- **Unterschritte:** eingerückte Aufgabenzeilen unter dem Schritt (`  - [ ] …`, wie verschachtelte Aufgaben in Obsidian). projects.js: `SUB_LINE`, `loadProject` gibt `steps[i].subs`, `addSubStep`, `toggleSubStep`, `setSubStepStatus`, `removeSubStep`, `moveSubStep`; Schritte verschieben und löschen nehmen ihre Unterschritte mit (`blockLength`); Indizes der Hauptschritte bleiben gleich. steps-ui.js: Zähler „1/3“ zum Ein-/Ausklappen (erledigte Schritte starten eingeklappt), „+“ am Schritt, Feld bleibt nach Enter offen, kleinere Zeilen mit Leitlinie, eigene Ampel, ↑, ×.
- **Dokument am roten Faden:** „Als Dokument“ im Board neben „Roter Faden · n“ und auf der Leinwand im Faden-Modus (bisher nur in der Faden-Übersicht).
- **Daten sammeln mit Namen:** Feld „Name (muss auf der Seite stehen)“: `spellings()` macht aus Wörtern einen Ausdruck mit Schreibweisen (Groß/klein, Leerzeichen/Bindestrich/Unterstrich/Punkt zwischen Buchstaben und Ziffern, ä/ae, ö/oe, ü/ue, ß/ss; `|` Alternativen; mit Regex-Zeichen unverändert). Seiten ohne den Namen fallen weg (`result.without`), „nur nahe am Namen“ nimmt Werte aus ±400 Zeichen um jede Fundstelle (`nearName`); ohne eigene Suche sucht die Websuche nach dem Namen. Variablen-Namen bekommen dieselben Schreibweisen. Karte „Ausprobieren“: eingefügter Text zeigt sofort, was Name und Variablen finden.
- **Notizen:** „Alles kopieren“ (der Text, wie geschrieben).
- Neues Symbol chevronUp. Texte `create.into/general`, `loom.into*`, `note.copyAll`, `steps.sub*`, `doc.fromThread.hint`, `collect.name*`, `collect.try*`, `collect.without`; CSS „0.40.4“; sw.js 0.40.4. Test test-0404.cjs.

## 0.40.5 Fokus-Garten (02.12.)

ENTE (10:39): „Bei Projekten der Timer mit Go On werden nirgendwo angezeigt. Manchmal hätte ich gerne sowas wie Forest, wo man eine Zeit einstellt und dafür Belohnungen erhält … Die Timer-Option ist cool, braucht aber dringend Überarbeitung.“ Forest hat keine öffentliche API; Loom pflanzt selbst. Entschieden: streng wie Forest, jetzt als 0.40.5.

- **Ursache „nirgendwo angezeigt“:** „Weiter“ schrieb nur `timer` in die Einstellungen; zu sehen und zu beenden war er nur im Timer-Widget, wenn das im Projekt stand. Lief die Zeit ab, ohne dass das Widget offen war, wurde nichts notiert.
- **services/grow.js (neu; „grow“, damit es nicht mit dem Projekt-Fokus verwechselt wird):** laufende Sitzung in `grow.now` (nur dieses Gerät, übersteht Neuladen; der alte `timer` geht als Sitzung weiter), `startFocus`, `giveUp` (welkt, Minuten bis jetzt zählen ab 1), `tickFocus` (jede Sekunde aus der Shell: beendet eine abgelaufene Sitzung überall), `noteAway` (streng: länger als 10 s weg → welkt; die Zeit des Weggehens wird gespeichert, also zählt auch Einfrieren der App im Hintergrund). Ende: Zeile in `focus/garden.md` (synct, eine Zeile je Sitzung: Tag, Uhrzeit, Minuten, Pflanze, ok/withered, Projekt, Schritt) und Minuten ins Projekt (`addTime`). `rewards`: Samen = Minuten gewachsener Pflanzen, acht Pflanzen ab 0/60/240/600/1200/2000/3000/5000 Samen, Serie in Tagen, heute, Woche.
- **shell/grow-ui.js (neu):** `plantSvg` (Pflanze aus Zahlen, wächst von Samen bis Krone, welk grau und gebeugt), `growPill` neben „+“ in der Befehlsleiste (Pflanze, Restzeit, Projekt; auf jeder Seite, am Handy unten), `openGrowSheet` (Starten: Minuten 10–90 und Regler bis 180, Projekt vorgewählt oder allgemein, Schritt vorgewählt, Pflanze aus den freigeschalteten, „Streng wie Forest“; Laufend: große Pflanze, Uhr, Aufgeben mit Rückfrage), `growWidget` (Projekt-Widget statt des alten Timers, auch in der Kontrollzentrale), `renderGarden` (#/m/garden: heute, Woche, Serie, Samen, Garten nach Wochen, Minuten nach Projekt, Pflanzen zum Freischalten), `wireGrow` (Uhr, Sichtbarkeit, Ende mit Hinweis, Klang und Vibration).
- **Anschlüsse:** „Weiter“ im Projekt öffnet das Fokus-Blatt mit Projekt und nächstem Schritt; „Kleiner Schritt“ auf Heute startet eine Sitzung; Modul `garden` in der Leiste unter Werkzeuge; Symbol leaf.
- Texte `grow.*`, `module.garden.*`; CSS „0.40.5 Fokus-Garten“; sw.js 0.40.5 mit grow.js und grow-ui.js. Test test-0405.cjs.
- Hinweis: `focus-ui.js` (Projekte im Fokus) habe ich beim Bauen versehentlich überschrieben und sofort aus Git wiederhergestellt; sie ist unverändert.

## 0.40.6 Fokus-Garten: Art der Sitzung, Kurz raus, Waldlandschaft

Loom ist eine Web-App und sieht nur, ob es selbst sichtbar ist (visibilitychange, pagehide), nicht welches Programm
oder welche Website du stattdessen benutzt. Deshalb wählt man die Art beim Start:

- **Handy weglegen** (`strict: true`, wie bisher): länger als `GRACE_MS` (10 s) außerhalb von Loom welkt die Pflanze.
- **Am Rechner arbeiten** (`strict: false`): Verlassen erlaubt, die Pflanze wächst weiter. Gespeichert im
  bestehenden Pref `grow.strict` (kein neuer Schlüssel).

**Kurz raus** (`services/grow.js`): `takeBreak()` setzt `breakUntil = now + BREAK_MS` (2 min), höchstens `BREAKS`
(3) je Sitzung, nur in strengen, nicht verwelkten Sitzungen. `settleAway(s, now)` rechnet die Abwesenheit: Zeit
innerhalb der Pause zählt nicht, die 10 s Kulanz beginnen erst am Pausenende. Zurück in Loom oder „Bin zurück“
(`endBreak()`) beendet die Pause. `tickFocus` beurteilt eine Abwesenheit zuerst, wenn die Zeit abläuft, während man
noch weg ist (ein verstecktes Tab tickt gedrosselt weiter).

**Waldlandschaft** (`shell/grow-ui.js`): `forestLandscape(list, { seed, onPick })` zeichnet eine Insel von schräg
oben (isometrisch, Zelle (i, j) bei x = (i − j)·w/2, y = (i + j)·h/2). Die Sitzungen werden in ihrer Reihenfolge von
der Mitte nach außen gepflanzt, hintere Reihen zuerst gezeichnet; leere Zellen bekommen Steine oder Blumen aus einem
Zufall mit festem Startwert (gleicher Zeitraum, gleiches Bild). Pflanzen sind fokussierbare `<g role=button>`;
Antippen zeigt Pflanze, Minuten, Zeit, Projekt, Schritt (alles textContent). `forestCard` schaltet Tag, Woche, Monat,
Jahr (`periodRange(kind, offset)`, Pref `grow.view`) und blättert mit ‹ ›. Die Wochenbeete von 0.40.5 sind durch die
Landschaft ersetzt.

## 0.40.7 Fokus-Garten auf Heute

ENTE: „Adde Forest widgets fuer die today ansicht“ — nur Heute (Start), die Projekt-Widgets bleiben wie sie sind.
Zwei neue Start-Widgets in `START_WIDGETS` (services/start-store.js), sie warten in der Ablage („Widget hinzufügen“):

- **Fokus jetzt** (`grow`, `growStartWidget` in shell/grow-ui.js): läuft eine Sitzung, wachsende Pflanze (antippen
  öffnet das Blatt), Uhr, Projekt und Schritt, „Kurz raus“ bzw. Pausenzeit und „Bin zurück“; sonst ein Keimling,
  heute und Serie, „Pflanzen und loslegen“. Jede Sekunde ändern sich nur Uhr, Pflanze und Pausenzeit; Knöpfe werden
  nur bei einem Zustandswechsel neu gebaut, damit ein Tipp nie auf einen gerade ersetzten Knopf fällt.
- **Mein Wald** (`forest`, `forestStartWidget`): die Insel dieser Woche (`forestLandscape`), heute, Woche, Serie, die
  nächste Pflanze; antippen öffnet #/m/garden. Bei 2×2 oder 1×2 wird die Insel größer.

## 0.41 Projekt aus Datei (Claude über den Mac-Helfer)

ENTE (02.12.): „Ki soll auch Projekte abarbeiten koennen … und mit mir zusammen (fragen stellt etc.)“, „am besten
gebe ich eine Datei und alles ist arrangiert“. Reihenfolge von ihm: erst Projekt aus Datei (0.41), dann Mitarbeit an
Schritten (0.41.1), dann die Gegenrichtung aus Claude Code (0.41.2); „Ordnung 2 und Verlauf“ wird 0.42.

- **mac-helper/helper.py `ClaudeWork`** (Helfer 0.41.0): `GET /ai`, `POST /ai/start`, `GET /ai/job/<id>`,
  `POST /ai/job/<id>/answer`, `POST /ai/job/<id>/cancel`. Je Auftrag ein Ordner `~/.toollib-helper/ai/<id>/` mit
  `input/<datei>` (Word zusätzlich als Text), `context.json` (nur Titel/Pfade aus Loom), `job.json`, `round-*.json`.
  Startet `claude -p <prompt> --output-format json --json-schema <PROPOSAL_SCHEMA>` im Auftragsordner, Werkzeuge nur
  `Read(./**)` und auf Wunsch `WebSearch`; `Bash, Edit, Write, NotebookEdit, WebFetch, Task` verboten,
  `--strict-mcp-config`. Rückfragen: Claude antwortet `status: "questions"`; Antworten (oder Rückmeldung auf einen
  Vorschlag) gehen mit `--resume <session_id>` in dieselbe Sitzung. Ältere Claude Code ohne `--json-schema`: zweiter
  Versuch ohne, JSON aus dem Text (`first_json`). Nur feste Aufgaben (`AI_TASKS`), kein freier Prompt; ein Auftrag
  zugleich; Zeitlimit `claude_timeout`. Test: `test_ai.py` (in der Testumgebung) mit einem falschen `claude`.
- **app/services/ai.js** (neu): `aiState`, `startFromFile` (Datei als base64, Kontext nur Titel), `loadJob`,
  `answerJob`, `cancelJob`, `pendingJob` (Pref `ai.job`, neu), `cleanProposal` (Längen, nur http(s)-Links, nur
  vorhandene Knoten und Sammlungen, jedes Teil `on`).
- **app/shell/ai-ui.js** (neu): `openFromFile` — Bereitschaft (Helfer da? Claude Code da? sonst Hinweis zur
  Einrichtung), Datei + Wunsch + „Im Netz nach Quellen suchen“, Warten (schließbar, der Auftrag wartet auf dem Mac),
  Rückfragen mit Optionen, Vorschlag zum Ändern und Weglassen (Titel, Ziel, Fällig, Schritte, Unterschritte, Seiten,
  Karten mit Sammlung, Quellen, Verknüpfungen), „Nochmal fragen“ mit Rückmeldung, „Projekt einrichten“.
  `applyProposal`: `createProject`, `ai: claude` und `from_file` (neu in `setProjectField`), Unterschritte, Fällig,
  Quellen als Links, Karten als Einträge ihrer Sammlung (`source: claude`, `verified: false`, `ai: claude`), Seiten in
  den Seiten des Projekts (ebenso markiert), alles verknüpft. Alles von Claude über textContent und Eingabefelder.
- **create.js**: Eintrag `fromfile` im „+“ (Taste F). Texte `ai.*`, `create.fromfile*`; CSS „0.41 Projekt aus Datei“;
  sw.js 0.41.0 mit ai.js und ai-ui.js; mac-helper/README.md Abschnitt „Claude Code“.

## 0.41.1 Kopf des Gesprächs überlappte

ENTE (02.12., Bild): „Ueberlapp im Projekt gefunden“. Im Projekt drückte der Projekt-Chip des Gesprächs (0.40.4,
`.talk-into`, schrumpfte nicht) den Namen des Gesprächs auf 12 px, dessen Pfeil lag unter dem Chip. Jetzt behält der
Name Platz (`flex: 1 1 auto; min-width: 7ch`), der Chip kürzt seinen Namen (`min-width: 0`, höchstens 150 px), und in
einem Kopf unter 460 px (Container-Abfrage auf `.talk-head`) zeigt „Laut denken“ nur die Welle; sein Name bleibt als
`aria-label`. loom-talk.js: eine Klasse am Text, ein aria-label. Test test-0411.cjs.

## 0.41.2 Editor leer bei Shell- und LaTeX-Blöcken

ENTE (03.12., Bild): „Das editieren von snippet cards geht ueberhaupt nicht!!!!“ — Edit auf „Save changes as a commit“
öffnete eine leere Seite. Ursache in md-editor.js: die Sprachen der Codeblöcke `shell` und `latex` wurden als bloße
`StreamLanguage` übergeben; `LanguageDescription` braucht eine `LanguageSupport`. CodeMirror stürzte beim ersten
```` ```bash ````/```` ```latex ````-Block ab (`.language.parser` von undefined), betroffen jeder Knoten mit so einem Block
(alle Shell-Snippets, 28 Knoten) im Text-Editor und ebenso Seiten im Seiten-Editor. Jetzt `new LanguageSupport(…)`.
Test test-0412.cjs: der Editor öffnet mit einem Block in jeder bekannten Sprache, git-commit lässt sich ändern und
speichern.

## 0.41.3 Ein Formular für alle Snippets

ENTE (03.12., Bild des Formulars): „wieso habe ich bei meinen karten diese ansicht (hier weiss ich nicht mal wie ich
quellen einfuegen kann) und bei deinen Karten eine richtige overview … passe dieses Fenster an, dass man alles
hinzufuegen kann wie bei deinen Karten und mache daraufhin alles einheitlich“.

- **snippet-form.js**: öffnet jedes Snippet (nicht nur `source: you`). Neu: Andere Namen (`aliases`), Stolperfallen
  (`## Pitfalls` mit `::: <sprache>`-Block), Quellen als Zeilen (Titel, Link nur http(s), wo darin → `sources:` als
  YAML-Block), verknüpfte Knoten als Chips mit Suche (`links`), die andere Sprache eingeklappt (Hilft bei,
  Beschreibung, Stolperfallen). Link „Stattdessen als Text bearbeiten“ (#/src/).
- **nodes.js**: `snippetFields` liefert aliases, links, sources, pitfalls, other; `updateSnippet` schreibt nur Felder,
  die sich geändert haben (alle 189 Snippets in beiden Sprachen bleiben bei Speichern ohne Änderung Byte für Byte
  gleich); `buildSnippet` schreibt die neuen Teile; neu `sourcesYaml`, `pitfallsOf`, `setPitfalls`. `setField`
  schreibt einen Block-Wert ohne Leerzeichen nach dem Doppelpunkt.
- **node-view.js**: bei Snippets ein Knopf „Bearbeiten“ oben, der das Formular öffnet (für alle); der zweite für
  eigene Snippets ist weg. Andere Knoten öffnen weiter den Text-Editor.
- Texte `snippet.*`, CSS „0.41.3“, sw.js 0.41.3. Test test-0413.cjs; test-0412 geht über den Text-Link.

## 0.42 Claude macht diesen Schritt

ENTE (02.12.): „Ki soll auch Projekte abarbeiten koennen, wenn ich einen step up plan erstellt habe und mit mir
zusammen (fragen stellt etc.)“; 03.12. gewählt: Repos direkt, nie committen; Annehmen = grün.

- **Helfer 0.42.0** (`ClaudeWork.start_step`, Aufgabe `step-work`): Auftragsordner mit `input/project.md`,
  `input/notes.md`, `input/linked/*.md`, `context.json`; `STEP_PROMPT`/`STEP_SCHEMA` (questions | result mit Seite,
  summary, subs, cards, sources, done, next). Projektordner über `safe_repo` (git-Repo im Benutzerordner, keine
  System-/Schlüsselordner), dann `--add-dir` und `Read/Edit/Write(//<ordner>/**)`, `Bash(git status|diff|log:*)`;
  mit Ordner kein WebFetch. `git_state` vor und nach jeder Runde → `changes` (was Claude geändert hat).
  `start()` nimmt nur noch `project-from-file`. Test test_ai.py (29).
- **ai.js**: `startStep(p, index, …)` (Projekt, Notizen, 20 verknüpfte Knoten), `stepJob`/`setStepJob` (Pref
  `ai.steps`, je Schritt über seinen Text), `cleanStepResult`.
- **ai-ui.js**: `openStepWork` — Blatt (Wunsch, Web, Unterschritte, Projektordner, gemerkt als `mac_repo` im
  Projekt), Warten/Fragen wie bei 0.41, Ergebnis (Seite mit Titel, geänderte Dateien mit git-diff-Hinweis,
  Unterschritte, Karten, Quellen, „als erledigt markieren“, „Seite öffnen“, Rückmeldung), `applyStep` (Seite im
  Projekt mit `ai: claude`, `verified: false`, Quellen, Karten, Unterschritte, Schritt grün; Schritt über seinen Text
  wiedergefunden).
- **steps-ui.js**: Funkeln `.step-ai` an offenen Schritten; leuchtet, solange ein Auftrag wartet.
- **projects.js**: `mac_repo` in `setProjectField` und `loadProject`.
- Texte `ai.step.*`, `ai.err.repo-*`; CSS „0.42“; sw.js 0.42.0. Test test-042.cjs (18).

## 0.43 Loom-Brücke (Claude ↔ Wissen)

ENTE (03.12.): „ich will halt endlich meine Masterarbeit weiterschreiben, neue Karten erstellen und dementsprechend
Loom und Claude frei interagieren lassen“. Er schreibt die Thesis in Claude Code im Thesis-Repo und Fortschritt und
Research in einem Claude-Chat-Projekt („Advanced Quantum Field Theory“). Gewählt: Claude committet, er pusht; erst
Karten, Seiten, Schritte, der Abgleich Buch ⇄ .tex später (0.43.1). Plan: claude/loom-bruecke.md.

- **tools/loom/loom.py** (nur Python-Standardbibliothek, ohne Loom-App): findet das Wissen (`--knowledge`,
  `$LOOM_KNOWLEDGE`, `~/Knowledge`, `~/mnt/Knowledge`). Befehle `status`, `pull` (ff-only), `find`, `show`,
  `projects`, `project`, `topics`, `collections`, `card` (JSON, eine oder viele; Ordner je Typ wie Loom; unbekannte
  topic/links/derived_from/conventions und doppelte Slugs werden abgelehnt; `source: claude`, `verified: false`;
  `project`/`section` verknüpft und legt auf den Abschnitt des Boards), `note`, `page` (ins Buch des Projekts, Kapitel
  per Titel, chapters wie Loom als JSON je Zeile), `edit`, `step add|set|rename` (Zeilen wie `STEP_LINE`/`SUB_LINE`,
  Marken ` `/`!`/`>`/`x`), `link`, `source` (Teil „## Links“ wie `addLink`), `check`, `commit` (nur was loom.py
  geschrieben hat, gemerkt in `.git/loom-touched`; seine eigenen Änderungen bleiben unberührt; Trailer `Loom-Update:`, `Loom-Source: claude`; nie push).
- **tools/loom/skill/SKILL.md**: die Anleitung für Claude (wo loom.py liegt, Ablauf, Kartenregeln in seinen
  Konventionen, zweisprachig, nie verified, nie push). Für Claude Code als Link nach ~/.claude/skills/loom, für Chats
  als Konto-Skill.
- **tools/loom/README.md**: Einrichtung.
- Test test-043.sh/.cjs: loom.py schreibt in eine Kopie des Wissens, Loom liest alles richtig (Karte, Begriff, Notiz,
  Seite im Kapitel, Schritte, Quelle, Verknüpfungen, Board), Ablehnungen (doppelt, unbekanntes Thema, schlechte URL).

## 0.44.0 Stabil und sicher (Bugliste 07.12.)

Plan aller Etappen: claude/etappen-0712.md im Projekt „Tool“.

- **Sync von selbst** (`autosync.js`): gleich nach dem Öffnen (2,5 s), beim Zurückkommen (auch `pageshow` und `focus`,
  Safari holt Seiten aus seinem Zwischenspeicher ohne `visibilitychange`), und jede Minute ein billiger Blick
  `remoteHasNews()` in `sync.js` (`git.listServerRefs`, Protokoll v1, nur der neueste Commit des Zweigs, keine
  Dateien). Ein ganzer Sync nur, wenn GitHub Neues hat oder hier etwas wartet, sonst alle zehn Minuten.
- **Index nach einem Sync** (`search.js` `updateIndex(paths)`): liest nur die Dateien, die kamen (bis 120), sonst
  `buildIndex()`. `changed(paths)` nennt alle gekommenen Dateien, auch Datendateien; deshalb horchen jetzt auf ihre
  Datei statt auf `null`: `start-store.js` (start.md), `collect.js` (data/), `archive.js` (Sammlungen, neu),
  `project-canvas.js` (die .canvas des Projekts). `isNodeFile` ist aus nodes.js exportiert.
- **Was kam, während du beschäftigt warst** (`shell.js`): `stale`/`staleWaiting` merken es, ein Blick alle 0,5 s
  (nur solange etwas wartet) zeichnet die Ansicht, sobald `busyInMain()` falsch ist (`redrawFor`). Vorher ging es
  verloren, und Heute zeigte die alte Inbox, bis man die Seite wechselte.
- **Kobra nach einem Neustart von Python** (`kobra/js/app.js`): `onRestart` wartet auf den neuen Worker
  (`startWorker()`), bevor die Dateien hineingehen; `syncedFor` (Worker-Token und Projekt) — vor jedem Start gehen die
  Dateien neu hinein, wenn der Worker inzwischen ein anderer ist. Vorher: `FileNotFoundError` bei `os.chdir`.
- **Spracherkennung** (`speech.js` `collapseRepeats`, in `clean`; `helper.py` `collapse_repeats` für Ergebnis und
  Hinweis an Whisper): 3+ Wiederholungen von 2–12 Wörtern oder 5+ eines Worts werden eine Kopie.
- **Sicherheit**: `kobra/js/gui.js` `sanitize` prüft Adressen ohne Leer- und Steuerzeichen, entfernt `srcdoc`,
  `formaction`, `data:` in Links. Prüfbericht in claude/stand-0440.md.
- sw.js und helper.py 0.44.0. Tests test-0440-sync (10), test-0440-kobra (7), test-0440-misc (4).

## 0.44.1 Schreiben und iPhone

- **Listen** (`md-editor.js` `continueItem`): Enter in einem Stichpunkt, einer Nummer oder einer Aufgabe gibt immer den nächsten Punkt direkt darunter (lang-markdown setzte in „lockeren“ Listen eine Leerzeile dazwischen); Nummern darunter zählen weiter. Kommt der Zeilenumbruch am iPhone als Text statt als Taste, nimmt ein `inputHandler` denselben Weg (`listKeys` gibt jetzt ein Array).
- **Unsichtbare Zeichen** (`invisibleOut`, `cleanInvisible`): U+FFFC (iOS-Diktat), Null-Breite-Leerzeichen, weiche Trennstriche bleiben draußen; ein `transactionFilter` säubert, `mapB` hält den Cursor an der richtigen Stelle. Auch in `notes.js` (`unseen`) und `speech.js` `clean`.
- **Cursor am iPhone** (`iosCaret`): Safari zeichnet dort den Cursor selbst. Nach jeder Änderung wird dieselbe Auswahl im nächsten Frame neu gesetzt, damit Safari ihn neu zeichnet (er stand nach dem Löschen neben der Überschrift oder quer über einem Buchstaben).
- **Notiztitel live** (`projects-view.js` `liveTitle`): die Überschrift der Notiz folgt der ersten Zeile beim Tippen.
- **Jeder Dialog hat ein ×** (`ui.js` `modal`, `.modal-x`): das „+“-Menü füllte das iPhone und ließ sich nicht schließen.
- **Loom-Gespräch** (`loom-talk.js`, CSS „0.44.1“): Text in eigenem Kasten über die ganze Breite (`.talk-field`, wächst bis 32 % der Höhe), Knöpfe in einer Reihe darunter (`.talk-tools`: Kamera und Sprache links, Senden und Mikrofon rechts).
- **Zahnrad** statt Sonne für die Einstellungen (`icons.js`, auch in Kobra).
- **Karte aus der Leseansicht** (`reader-marks.js` `fragMarkdown`, `guessCodeLang`): die Auswahl kommt als Markdown, Code- und Shell-Blöcke als eingezäunte Blöcke mit Sprache, Inline-Code als `code`, Absätze und Listen getrennt. `markdown.js` `codeBlock` merkt die Sprache am `<pre>` (`data-lang`).
- sw.js 0.44.1. Test test-0441.cjs (19).

## 0.44.2 Suche

- **Endungen** (`search.js` `groupsOf`, `ENDING`): ein Wort bekommt die Synonyme eines anderen nur, wenn sich beide bloß in einer Endung unterscheiden (fittest/fitten). Vorher landete „legendre“ in der Gruppe von „legende“ (Matplotlib) und die Legendre-Karte verschwand hinter den Plots.
- **Eigenes Wort zuerst**: Treffer, die dein Wort selbst (oder seinen Anfang) enthalten, zählen dreifach vor Treffern nur über andere Namen.
- **Zusammengeschrieben** (`correct`): „legendretrafo“ wird in zwei bekannte Namen geteilt, bevor korrigiert wird; `searchDetailed` ersetzt dann eine Einheit durch zwei.
- **Synonyme**: „Trafo“ = Transformation; eine Gruppe für Legendre.
- **Wo gesucht wird** (`scope`, `SCOPE_FIELDS`, `searchScope`; `app/shell/scope-chips.js`): Chips „Namen“ und „Probleme“ in der Befehlszeile und im Spickzettel, beide an; nie beide aus; gespeichert in `search.scope`.
- **Voreinstellungen** (`prefs.js` `DEFAULTS`, `changedDefaults`, `resetDefault`, `resetAllDefaults`; `settings/general.js` `defaultsCard`): Einstellungen › Allgemein zeigt, welche Ansichts- und Verhaltenseinstellungen du geändert hast, und setzt sie einzeln oder alle zurück (nie Tokens oder Daten). Neue umschaltbare Einstellungen gehören in `DEFAULTS` mit einem Text `settings.defaults.key.<key>`.
- sw.js 0.44.2 (neue Datei scope-chips.js in FILES). Test test-0442.cjs (20).

## 0.44.3 Bug aus 0.44.2

- Befehlszeile am iPhone (`shell.js`): ein Tipp auf einen Such-Chip nahm dem Feld den Fokus, und die Suche ging zu (`blur` → `hideResults`). Ein Tipp in die Chips setzt `keepUntil`; der `blur` innerhalb dieser Zeit holt den Fokus zurück, statt die Liste zu schließen. Test test-0443.cjs (6).

## 0.45 PDF für alles

- **Ein Stil für alle PDFs** (`app/services/pdf-style.js`): `STYLE` (Spalten, Rand, Größe, Schrift, Zeilenabstand, Farbe, Satz, Titelblatt mit Art/Untertitel/Autor/Datum, Inhalt, Seitenzahlen mittig/außen, laufender Titel, Quellen), `cleanStyle` prüft wie ein pydantic-Modell, `styleDiff` schreibt nur Abweichungen, `myStyle`/`saveMyStyle` die eigene Vorlage (pref `pdf.style`).
- **Eine Satz-Maschine** (`app/shell/pdf-pages.js`): `layPages` (aus doc-view herausgelöst), `printPages`, `fitPages`, `styleForm` (das Stil-Feld für alle), `openPdfStudio` (Vollbild: Seiten rechts, Stil links, am iPhone als Reiter). Zu große Tabellen und Listen werden über Seiten geteilt (`splitTall`). Ein alter Fehler in der Schleife, die Überschriften auf die nächste Seite mitnimmt (sie sah immer wieder dieselbe Überschrift an, die Seite fror ein), ist behoben.
- **Inhalt wie in LaTeX**: Kapitel fett und bündig, Abschnitt 1,5em, Unterabschnitt 3,9em eingerückt, Nummer in eigener Spalte (`.ds-toc-num`).
- **Buch als PDF** (`app/shell/book-pdf.js`): `bookBlocks` macht aus einer Bibliothek Blöcke (Kapitel 1, Abschnitt 1.1, Unterabschnitt 1.1.1 aus den Überschriften im Abschnitt; Kapitel ohne eigene Nummer in einem Buch mit eigenen Nummern bleiben ohne), `[@…]` im ganzen Buch durchnummeriert, Quellen am Ende. Der Stil des Buchs steht als `pdf:` in der Bibliotheksdatei. Knopf „Buch als PDF“ in der Leiste der Bibliothek und im Menü.
- **Dokument** (`doc-view.js`) nutzt Maschine und Stil-Feld; `doc-store.js` `LAYOUT` = `STYLE`, `layout:` schreibt nur Abweichungen. **Konzeptdokument** (`library-places.js`) öffnet die PDF-Ansicht statt des Druckdialogs (Stil in pref `concept.pdfStyle`).
- **Abschnitte statt Seiten**: Texte der Bibliothek sagen „Abschnitt“ (Dateien und Typ heißen weiter `page`).
- Papier ist immer hell: Tabellen, Formeln und Code auf den Seiten in dunkler Schrift.
- sw.js 0.45.0 (neue Dateien in FILES). Test test-045.cjs (16).

## 0.45.1 Bruchstriche

- In PDF-Seiten fehlten seit 0.40.3 die Bruchstriche: `.ds-block .code-block.math *` setzte `border: 0 !important` auf alles in der Formel, KaTeX zeichnet `\frac`, `\overline`, `\underline` aber als untere Kante. Die Kante fällt jetzt nur noch am Rahmen weg. sw.js 0.45.1, test-045 (17).

## 0.46 Notizen

- **Papierkorb** (`app/services/trash.js`): Was du löschst, liegt als `trash/<id>.json` im Wissen (Text der Dateien und wo es stand: Projekte, Mappen, Platz im Kapitel, Rang im Fokus, ganzes Kapitel). Eine Löschung = ein Eintrag (Bibliothek mit allen Abschnitten, Projekt mit Leinwand, handgeschriebene Notiz mit `.ink`). `.json`, damit Suche, Netz und loom.py ihn nicht sehen; er synchronisiert wie alles. `keep`, `trashFiles`, `trashed`, `restore` (schreibt nichts über eine Datei gleichen Namens: `RestoreError 'taken'`), `purge`, `purgeAll`. Nur Pfade im Wissen (`.md`, `.ink`, `.canvas`, kein `..`) werden zurückgeschrieben, auch wenn ein Eintrag per Sync kommt. Endgültig gelöscht bleibt der Text im Git-Verlauf auf GitHub.
- Alle Löschwege laufen darüber: `remove.js` `removeNode` (Undo = `restore`), `notes.js` `deleteNote`, `kladde-store.js` `deleteInkNote` (leere Kladde-Seite mit `trash: false`), `library-store.js` `deletePage`/`deleteChapter`/`deleteLibrary` (+ `restoreChapter`), `projects.js` `deleteProject` (ersetzt `removeCanvas`), `research-store.js` `deleteFolder` (beim Auflösen in ein Projekt ohne Papierkorb). Durchlauf-Seiten (`deleteClips`) bleiben endgültig: sie lassen sich neu holen und wären groß.
- **Einstellungen › Papierkorb** (`settings/trash.js`): Liste nach Datum, Wiederherstellen, Löschen, Alles löschen; zeichnet neu, wenn ein Eintrag per Sync kommt.
- **Listen** (`markdown.js`): nummerierte Liste beginnt bei ihrer ersten Nummer, eingerückte Punkte werden Unterlisten, Wechsel Punkt/Nummer beginnt eine neue Liste, `- [ ]`/`- [x]` als Kästchen (`listItem`, `setTask`); mit `onTask` zum Antippen (Notiz), sonst nur Anzeige (Abschnitte, PDF). Kästchen per CSS gezeichnet, damit sie auf Papier gleich aussehen.
- **Notiz**: Leiste beim Schreiben (Liste, Nummern, Aufgaben; `toolFace`/`applyTool` aus page-editor.js), Nummern-Knopf setzt unter einer nummerierten Liste fort, Kästchen im Lesemodus abhaken, Knopf „PDF“ (`note-pdf.js`, ohne Titelblatt und Inhalt als Voreinstellung, pref `note.pdfStyle`).
- `pdf-pages.js` `mdBlocks` (gerendertes Markdown → Blöcke; Konzeptdokument und Notiz), `book-pdf.js` `refsOf` (Quellen aus `[@…]`).
- **Inbox** (start.js): Diktier-Knopf neben dem Feld; das Gesagte erscheint im Feld und wird beim zweiten Tippen eine Notiz in der Inbox.
- **Karten-Dialog** (0.46.1): Vorschau zeigt den ganzen Text mit allen Formeln statt nur des ersten `$…$`.
- sw.js 0.46.0. Test test-046.cjs (27).

## 0.47 Netz- und Archiv-Daten

Entscheidungen (ENTE, 10.12.): ein Typ „Rechnung“ (gelöstes Problem = Rechnung mit Aufgabe; auch Beweise, Herleitungen), Cluster bauen auf den Themen auf, im Wissen stehen nur Regeln und Seeds, Designentwürfe zum Ausprobieren (gewählt: A „Nebel“).

- **Typen** `calc` (Rechnung, `kind: proof | derivation | solution | calc`, `proves: [Satz]`, Ordner nodes/calcs) und `stuck` (Hänger mit den Fragen aus hub-gehirn.md H0, `solved_by: [calc]`, Ordner nodes/stuck). Angemeldet in Icons, Farben, Station, Formelsammlung, Archiv, Netz-Gruppen, Kartenformular. `CALC_KINDS` in formulary.js.
- **Kanten** (relations.js `KINDS`): `uses` (Kopf `uses:`; `[[…]]` im Text einer Rechnung), `proves`, `solved`, `parent` (Thema in Thema). link-ui.js zeigt sie von beiden Enden („nutzt“/„genutzt in“, „beweist“/„Beweis“, „gelöst durch“/„löst“, „gehört zu“/„Unterthema“).
- **KI-Felder** (hub-gehirn.md H3): `needs`, `gives`, `use_when` als Listen im Kopf, Fallen als `## Pitfalls` (wie bei Snippets). nodes.js `setAiFields`, `AI_KEYS`; Suche liest die Felder mit. `app/shell/ai-fields.js`: ein Formular für Kartendialog und „Für die KI“ auf jeder Karte (`aiFieldsForm`, `aiSection`, `editAiFields`).
- **Netz-Daten** `app/services/net-data.js`: `clusters()` (Bereich → Thema → Unterthema über `parent`, Karten in mehreren Themen; Karten ohne Thema zum stärksten Thema gezogen oder in benannte Gruppen `auto:<n>`), `weightOf(edge)` aus Grundgewichten je Art × gegenseitig 1,25 × gleiches Thema 1,2 (≤ 1), `seedOf`, `homotopySeed`, `rng` (mulberry32). Gespeichert wird nur `net/net.json` (Seeds, geänderte Grundgewichte; geprüft beim Lesen). Lerngewichte später in der Hub-Datenbank (Entscheidung 05.12.).
- **Mehrere rote Fäden** (projects.js): `thread` bleibt der erste (id `main`), weitere in `thread_<id>`, Namen und Dokument in `threads: ["id|Name|dokument"]`. `threadsOf`, `setThread(path, list, id)`, `addThread`, `updateThread`, `removeThread` (der erste wird nur geleert), `mergeThreads`. Oberfläche in 0.48.1.
- **loom.py 0.47.0**: Karten `calc`/`stuck` mit `kind`, `proves`, `uses`, `solved_by`, `parent`, KI-Feldern; SKILL.md beschreibt sie.
- sw.js 0.47.0. Test test-047.cjs (19).

## 0.47.1 Bugfixes aus den Loom-Steps (10.12.)

ENTEs sechs Steps im Loom-Projekt „ToolLib“: Bauten löschen und bearbeiten, Step-Liste sieht kaputt aus, Unterschritt anlegen geht nicht (Mac), Neues direkt anpinnen, Steps kopieren, Steps bearbeiten.

- **Step-Liste** (steps-ui.js, styles.css Abschnitt 0.47.1, nur unter `.project-steps`): Licht, Häkchen und ⋯ stehen auf der ersten Zeile, der Text bekommt die Breite, lange Texte zeigen zwei Zeilen (`.step-text`, Tippen klappt auf, `opened`). Der Text liegt nicht mehr im Label des Häkchens (Tippen hakt nicht ab). Claude, „+“ und × liegen in `.step-tools` und erscheinen nur mit der Maus über dem Zeilenende; ⋯ (`.step-more`) hat alles, am Handy nur ⋯. Ein laufender Claude-Auftrag (`ai-busy`) hält sein Funkeln sichtbar.
- **Unterschritt-Feld:** Ob `.steps-sub-wrap` sichtbar ist, entscheidet jetzt der Code (`wrap.hidden`), nicht mehr eine `:has()`-Regel; die Zeile ist `display: block`, das Feld volle Breite. Vorher war das Feld in Safari ein winziges Flex-Kind (blauer Fokusrahmen, getippter Text unsichtbar).
- **Bearbeiten:** `editInPlace(el, value, save)` (Doppelklick oder ⋯ › Bearbeiten; Enter behält, Escape bricht ab, Verlassen behält). projects.js `renameStep`, `renameSubStep` ändern nur den Text, das Licht bleibt.
- **Kopieren:** ⋯ › Kopieren: als Text (`stepMarkdown`, Markdown-Liste mit Unterschritten und Lichtern), darunter verdoppeln oder in ein anderes Projekt (`copyStep(path, step, { after, fresh })`, Kopien starten offen). Unterschritt › „Als eigenen Schritt“.
- **Entfernen** mit Rückgängig (Schritt mit Unterschritten und Licht an seinen Platz; Unterschritt ebenso).
- **Pins:** „Neu, angepinnt“ im Pins-Widget (project-board.js `pinFresh`): Karte oder Notiz (man bleibt im Projekt) oder Snippet (`pinNext(path, ['snippet'])`: das nächste neue Snippet in zehn Minuten kommt ins Projekt und wird angepinnt). projects.js `pinNew`.
- **Bauten** (workshop-view.js): im Kopf „Bearbeiten“ (Titel, Art, Projekt; Projektwechsel nimmt den Bau aus dem alten und fügt ihn ins neue) und Löschen (delete-node.js `askDelete`: Papierkorb, Rückgängig). ui.js `debounce().flush()` gibt jetzt das Promise zurück, damit vorher alles gespeichert ist.
- sw.js 0.47.1. Test test-0471.cjs (30).

## 0.47.2 Bugfixes aus den Loom-Steps 2.0 bis 2.11 (10.12.)

- **Steps** (steps-ui.js, projects.js): „Als Text kopieren“ gibt nur den Text (`stepPlain`, Unterschritte als „- …“-Zeilen). Ein leeres Unterschritt-Feld schließt beim Verlassen. Zwischen den Ebenen: `relocateStep(path, from, to)` (`{i}` oder `{i, j}` nach `{i, place: before|after|into}` oder `{i, j, place}`); ein Schritt, der Unterschritt wird, nimmt seine Unterschritte als Unterschritte mit. Ziehen: Mitte eines Schritts = sein Unterschritt (`drop-into`), oberer/unterer Rand = Schritt davor/danach; Unterschritte sind ziehbar. Menü: „Unterschritt des Schritts darüber“, beim Unterschritt „Zum Schritt machen“.
- **Projektseite** (projects-view.js `fitBeside`, styles.css): die rechte Seite ist nie höher als der sichtbare Teil unter ihrem Anfang (`--side-max`) und scrollt für sich; die Struktur links ebenso.
- **Leser:** `findQuote` sucht eine Markierung ein zweites Mal ohne Leerraum (Auswahl und Seite brechen zwischen Blöcken und Formeln verschieden). `outlineOf` zeigt bei Überschriften, die Links sind, nur die Wörter (`headingText`).
- **Netz:** gesammelte Webseiten (`clip`) sind wie Recherche-Ordner aus, bis man sie im Filter einschaltet (einmalig auch für gespeicherte Zustände, `clips0472`).
- **Werkzeugleiste** (shell.js): pro Werkzeug die letzte Adresse (`rail.last`); ein Klick von woanders führt dorthin, ein Doppelklick ins Hauptfenster (`toolHome`, legt `research.read`, `collect.open`, `crawl.open`, `library.open`, `shelf.project` beiseite unter `<key>.aside`).
- **Daten sammeln** (collect.js): Adressen, die du selbst eingetragen hast, fragen robots.txt nicht (Open-Meteo sperrt Crawler); Suche und Links schon. `listedOffers(html, base, name)` liest Angebotslisten (Amazon `.a-price`, Geizhals `.gh_price`, Klassen mit „price“) je Produktkarte, ohne Streichpreise, mit Namensfilter; ohne Preis aus den Maschinendaten gilt die günstigste passende Karte, bei „eine Zeile je Treffer“ jede Karte mit eigener Adresse.
- sw.js 0.47.2. Test test-0472.cjs.

## 0.47.3 Nachtrag 2.10 und 2.11 (10.12.)

- **Kladde** (kladde-view.js `down`): mit Maus oder Trackpad schreibt man auf der Seite direkt, auch mit Lupe; nur der Rand des Lupenrahmens verschiebt sie dort, Trackpad und Mausrad schieben die Seite. Mit dem Finger bleibt die Seite zum Navigieren.
- **Lichter** (styles.css): kein Textcursor und keine Auswahl im Licht (`user-select: none`, `caret-color: transparent`); der Fokusring nur bei Tastatur.
- sw.js 0.47.3. Test in test-0472.cjs (2.10).

## 0.47.4 Licht in der Projektzeile auf Heute (10.12.)

- `projectSteps` liefert `nextStatus`; `rowLight(p)` (steps-ui.js) zeigt in den Zeilen von Heute (focus-ui.js) und im Pult das Licht des angezeigten Schritts, ohne Schritt Gelb (wartet) oder Grün (fertig). Was wartet, steht als Chip daneben (jetzt auch in den Fokus-Zeilen). Die doppelte `projectLight` und die `pult.light.*`-Texte sind weg.
- sw.js 0.47.4. Test in test-0472.cjs.

## 0.48 Archiv (10.12.)

- **Sammlungen übersichtlich** (archive-view.js `entryList`, archive.js `sectionsOf`): jede Sammlung hat eine eigene Suche, Abschnitte zum Auf- und Zuklappen (Rechnungen nach Art, Bestand nach Archiv, Spickzettel nach Gruppe, sonst nach Typ) und Seiten mit wählbarer Anzahl (20, 50, 100, alle; Pref `archive.pageSize`, zugeklappte Abschnitte `archive.closed.<id>`). Nach dem Neuladen wartet die Ansicht auf den Index (vorher kurz „Noch nichts drin“).
- **Rechnungen** als eigene eingebaute Sammlung `calcs` (nicht mehr in der Formelsammlung); „Neuer Eintrag“ öffnet das Kartenformular als Rechnung (`newCard({ kind: 'calc' })`). **calc-book.js**: `#/m/archive/calcs/read` liest alle wie einen Buchabschnitt (Inhalt, Arten, KaTeX mit Kopieren, `[[…]]` springt zur Karte, darunter „beweist“/„nutzt“); „PDF“ über `openPdfStudio` (Stil-Pref `calcs.pdfStyle`).
- **Teile**: `parts` heißt Elektronik-Bauteile, neu `hardware` (Holz und Beschläge) und `stock` (Bestand zu Hause: alles mit `have:` > 0). Fähigkeit `stock` (have, place); im Kasten „Im Archiv“ − und + (`setHave`). Index-Feld `have` (nodes.js `summary`).
- **Probleme**: mehr als drei klappen zu (node-view.js, `details.solves-fold`).
- **Verknüpfungen nach Art** (relations.js `CATEGORIES`, `categoryOf`, `groupRelations`; link-ui.js `relGroups`): Gruppen nach dem, wohin sie führen (Karten, Rechnungen, Hänger, Snippets, Pfade, Seiten, Notizen, Werke, Teile, Projekte), darin nach Art; lange Gruppen zu, ab zehn ein Filter. Ein Baustein für alle Listen.
- **linksOf** zählt `[[…]]` in Code nicht mehr (Scheinverknüpfungen wie `y[[10, 40, 70]]`).
- sw.js 0.48. Test test-048.cjs.

## 0.48.0.1 Bugfixes aus der Loom-Liste vom 11.12.

- **Heute bleibt, wo man ist** (ui.js `redrawInPlace(el, fn)`): beim Neuzeichnen behält der Teil seine Höhe und der scrollende Kasten seine Stelle; genutzt für das Brett auf Heute (start.js), Pult und Fokus-Zeilen.
- **Schritte frei verschieben** (steps-ui.js `moveMenu`): „Verschieben …“ im Menü jedes Schritts und Unterschritts: unter jeden Schritt, als Schritt nach jedem Schritt, als ersten Schritt (über `relocateStep`; geht auch am Handy ohne Ziehen).
- **Eingabe** (steps-ui.js `stepField`, `fitStepField`): neue Schritte, Unterschritte und das Bearbeiten sind Textfelder, die bis 168 px mitwachsen und dann scrollen; Enter legt an, ein Zeilenumbruch wird zum Leerzeichen.
- **Deadlines**: ein Schritt trägt seine am Zeilenende als `📅 2026-12-20` (nodes.js `splitDue`, projects.js `setStepDue`; Umbenennen und Kopieren behalten sie; `projectSteps` gibt `nextDue`). Ein Dialog für alle (`dueDialog`, `editProjectDue`, Widget „Termin“ nutzt ihn), Chip vor dem Text, Knopf „Deadline“ im Kopf des Projekts, auf Heute hinter dem nächsten Schritt.
- **Git-Merge-Reste**: `loadProject` meldet `merge`, die Projektseite sagt es; `loom check` meldet `<<<<<<< … >>>>>>>`.
- sw.js 0.48.0.1. Test test-0481.cjs.

## 0.48.0.2 Nachtrag (11.12.): Aufräumen und kein Springen mehr

- **„Erledigte entfernen (n)“** unter den Schritten (steps-ui.js; projects.js `clearDoneSteps`, `restoreSteps`): alle abgehakten Schritte samt Unterschritten und alle abgehakten Unterschritte auf einmal, Rückgängig im Hinweis.
- **Heute zeichnet nicht alles neu**, wenn ein Widget seinen Inhalt selbst speichert (Einkaufsliste, Notiz: start.js `saveOwnContent`).
- **Widget-Raster** (widget-frame.js `pack`): behält beim Vermessen seine Höhe, sonst fiel die Seite kurz zusammen und landete oben (Heute, Projekt-Widgets; Handy und Mac).
- **Zurück an die alte Stelle** (shell.js): steht derselbe Link mehrmals da und sind noch nicht alle gezeichnet, gilt der Abstand statt einer anderen Kopie (`of`); während die Stelle gesetzt wird, ist das Scroll-Anchoring des Browsers aus (`overflow-anchor: none`), sonst brach das Setzen auf halbem Weg ab. `redrawInPlace` setzt die Stelle nicht mehr nachträglich (das stritt mit dem Zurück).
- sw.js 0.48.0.2. Test test-0481.cjs (21).

## 0.48.0.3 Nachtrag (11.12.): die Spalten eines Projekts behalten ihre Stelle

- projects-view.js `keepSideScroll(el, key)`: die rechte Seite (Loom und Schritte) und die Struktur links scrollen für sich; nach dem Neuzeichnen (jeder Haken) kommt jede an ihre Stelle zurück, kurz lang, bis du selbst scrollst. sw.js 0.48.0.3. Test in test-0481.cjs.

## 0.48.1 Mehrere rote Fäden (11.12.)

- **thread-pick.js** (neu): welcher Faden bearbeitet wird (Pref `thread.active`, je Projekt), welche zu sehen sind (`thread.hidden`), Farben (der erste rot, die anderen Abschnittsfarben), `threadBar` (Chips: tippen = daran arbeiten, Auge = ein/aus, „+ Neuer Faden“, ⋯ mit Umbenennen, Zusammenführen mit Reihenfolge und Doppelten, Dokument, Löschen), `threadDocument` (Dokument aus dem Faden, im Faden gemerkt, danach „Dokument öffnen“), `threadPlaces`.
- **thread-sheet.js**: die Übersicht arbeitet am gewählten Faden, Chips oben. **project-board.js**: Knopf nennt den Faden, Chips bei mehreren Fäden, je Faden eine Nummer in seiner Farbe, Linien beim Zeigen je Faden. **project-canvas.js**: im Modus „Roter Faden“ Chips; andere sichtbare Fäden gestrichelt in ihrer Farbe; Nummern und Linie im Farbton des bearbeiteten Fadens. **context.js**: eine Faden-Zeile je Faden, in dem die Karte steht.
- `threadsOfMeta` liegt jetzt in nodes.js; die Index-Zusammenfassung eines Projekts trägt `threads`.
- Icons `eye`, `eyeOff`. sw.js 0.48.1. Test test-0481f.cjs.

## 0.48.1.1 Bugfixes aus der Loom-Liste und Feinschliff (15.12.)

- **Farben und Kontrast** (styles.css `:root`): Werte aus dem Design-Kit (tokens.css), kräftigere Flächen, Ränder und gedämpfter Text.
- **Schrift**: sechs Größen `--f1` … `--f6` (12/14/16/20/28/44) oben in styles.css, jede Schriftgröße nutzt eine davon; keine Großbuchstaben-Beschriftungen mehr. Mac-Leiste enger (Kacheln 32 px), damit Einstellungen auch bei 900 px Höhe passt.
- **Projektseite**: die Leinwand-Ansicht ist weg (project-canvas.js bleibt für `repairCanvasSections`); Menü Fokus | Board | Liste | Schritte, dahinter die Widget-Seiten und „+“ (project-board.js; Mausrad scrollt die Zeile, eine Drehung bleibt bei ihrem Scroller, Ränder blenden aus). Schritte sortieren nach Frist, A–Z, Nummer (steps-ui.js). Board kompakter. Löschen einer Notiz führt zur vorigen Seite zurück (delete-node.js).
- **Ein Loom**: der runde Knopf bzw. das angedockte Gespräch ist auf einer Projektseite das Projektgespräch; die eingebettete Spalte ist weg (loom-talk.js). Am Handy lässt sich der Knopf verschieben und rastet am Rand ein (Pref `loom.fab`).
- **Wald** (forest-scene.js, neu): Szene hinter dem Projektkopf und auf Heute (`forestStage`), Bäume aus den Fokus-Runden der Woche, Sonne hell / Mond dunkel in eigener Ebene `.fs-orb`. Am Mac reicht der Wald bis hinter die Befehlszeile (`--cmd-h` per ResizeObserver, Leiste fest ab dem Scrollen: `.cmd-solid`).
- **Befehlszeile** (shell.js): Glasfeld; „?“-Knopf, Taste „?“ oder „?“ tippen zeigt die echten Befehle mit Beispielen (`lineHelp`, Strings `cmdhelp.*`), Tippen auf ein Beispiel füllt die Zeile, „Alle Tastenkürzel“ öffnet die alte Liste.
- **Kladde mit Lupe am Mac**: Geradeziehen durch Halten nur noch bei Finger und Stift; mit der Maus/dem Trackpad zieht Shift eine Gerade, und das Weiterrücken wartet 1400 ms (kladde-view.js).
- **Roter Faden als PDF am iPhone**: `printPages` ruft `window.print` sofort auf; auf iOS entsteht ein echtes PDF über page-raster.js (neu: SVG foreignObject → Canvas → `jpegPdf`, KaTeX-Schriften eingebettet) und wird geteilt (pdf-pages.js).
- **Fristen** (deadlines.js, neu): Widget „Fristen“ auf Heute (einmal von selbst nach Loom/Fokus, Pref `dl.added`): Leiste über 2/5/9 Wochen mit einer Spur je Projekt, darunter alle Fristen gruppiert (überfällig, heute, diese Woche, nächste Woche, später) mit erledigt, +1 Tag, +1 Woche und Rückgängig. Auf jeder Projektseite eine Fristenleiste mit der eigenen Projektfrist, der Leiste und den nächsten drei Schritten. Der Index trägt `dueWhat`.
- sw.js 0.48.1.1.

## 0.48.1.2 Erste Bugs aus dem iPhone-Test (16.12.)

- **Wald auf dem Handy**: die Zeile „Bäume · Minuten · Runde starten“ liegt nicht mehr auf den Bäumen. Der Wald bekommt eigenen Platz, die Zeile steht darunter auf dem Boden (styles.css, nur unter 900 px).
- **Fristen auf Heute als Kalender** (deadlines.js `deadlinesWidget`): zugeklappt eine Woche mit Punkten in den Projektfarben und Zähler (überfällig, heute, diese Woche); aufgeklappt Heute | Woche | Monat | Alle (Pref `dl.span`, offen/zu `dl.open`), der Kalender dazu (Monat als Raster) und die Fristen Tag für Tag, Überfälliges immer oben, höchstens 8 auf einmal, „Alle n zeigen“. Ein Tag antippen zeigt nur ihn. Die Fristenleiste im Projekt bleibt und zeigt nur das Projekt.
- Datum in den Fristenzeilen am Handy in einer Zeile. sw.js 0.48.1.2. Test t6 (Testumgebung).

## 0.48.1.4 Bis zum Rand (22.12.)

- **Heute bis zum rechten Rand**: `.main[data-view="start"]` war auf 1360/1440 px begrenzt; auf breiten Bildschirmen endete die Fläche samt Scrollleiste mitten im Bild. Jetzt ohne Grenze (≥ 760 px), Widgets füllen die Breite; die Projektseite (`.project` 1480 px) ebenso.
- **Leiste wieder durchsichtig** (nimmt den 0.48.1.3-Grund zurück): auf Seiten mit Wald reicht `.main` hinter die Leiste (`grid-row: 1 / 3`, Abstand `--cmd-h`), die Leiste wird erst beim Scrollen milchig (`.cmd-solid`); die echte Ursache der Scrollleiste mitten im Bild war die Breitenbegrenzung.
- **Projektseite 900–1279 px**: die Arbeit bekommt die volle Breite (lief in die 220-px-Strukturspalte, „Gedanken festhalten“ war ein Stummel); „Nächster Schritt“ in eigener Zeile unter dem Kopf.
- **Reiterzeile**: rückt nur seitwärts zum gewählten Reiter (`scrollIntoView` zog die ganze Seite nach unten, der Projektkopf lag beim Öffnen unter der Leiste, auch am iPhone).
- sw.js 0.48.1.4.

## 0.48.1.3 Mac sauber (16.12.)

- **Fristen am Mac**: das Widget ist so hoch wie sein Inhalt (auch als 2×2; neu 2×1), zugeklappt also klein; „Aufklappen“/„Zuklappen“ steht als Text neben dem Pfeil. Die Fokus-Karte in einer Spalte ebenso (keine Leere darunter).
- **Leiste am Mac**: die Seite läuft nicht mehr unter die Suchzeile; die Leiste hat ihren eigenen Grund, Seite und Scrollleiste beginnen darunter (mit Maus zeigt der Mac eine echte Scrollleiste, die lief mitten durch die Leiste). Suchzeile bis 720 px breit. Der Wald beginnt unter der Leiste.
- **Kladde mit Maus**: verliert der Browser beim Loslassen den Zeiger vor `pointerup` (`lostpointercapture`/`pointercancel`), endet der Strich jetzt normal statt verworfen zu werden.
- sw.js 0.48.1.3; deadlines.js, forest-scene.js, page-raster.js stehen jetzt in der Offline-Liste.

## 0.49.0 Zusammenführen, das den Inhalt versteht (24.12.)

- **merge.js** (neu, reine Funktionen, läuft auch in Node): `mergeFile(pfad, vorfassung, hier, github)` gibt den gemeinsamen Text oder `null` (dann behält Sync beide Fassungen). Für Python-Leser: jede Datei wird zu einem dict (Schritt, Karte, Zeile → Inhalt), `pick()` entscheidet je Eintrag dreiseitig: Was nur eine Seite geändert hat, gilt.
  - **Schritte** (jeder Abschnitt mit `- [ ]`-Zeilen in Projekten, Notizen, `start.md`, auch Checklisten): `trace()` erkennt einen Schritt über seinen Text in der Vorfassung wieder, umbenannte über die Ähnlichkeit der Buchstabenpaare (`RENAMED`, verschiedene Zahlen sind verschiedene Schritte). Haken, Text, Frist und Platz einzeln. Haben beide dasselbe geändert: erledigt vor wartet vor als Nächstes vor offen, die frühere Frist, der längere Text. Gelöscht und nur abgehakt: weg. Gelöscht und umbenannt, neue Frist oder wieder geöffnet: bleibt.
  - **Kopf**: Eintrag für Eintrag; Listen als Menge (Entferntes kommt nicht wieder), `id|name|…` je Kennung, `{…}` je Schlüssel; ein einzelner Wert, den beide geändert haben: der dieses Geräts.
  - **data/*.json**: Zeilen nach Seite, Nummer und Zeit, Bestätigungen bleiben; bei einer Abfrage ohne Verlauf gilt der spätere Abruf. Definition vom neueren Stand.
  - **focus/garden.md, *.ink**: Zeilen als Menge, Ausradiertes bleibt weg. Derselbe Strich auf beiden Geräten verschoben ergibt zwei Striche. ***.canvas**: Karten über ihre Kennung, Fäden über ihre Enden.
  - Alles andere wie bisher zeilenweise. Passt eine `.json` danach nicht mehr zusammen, gibt es eine Konfliktdatei statt einer kaputten.
- **Abbruch mitten im Abgleich** (sync.js `combine`, `moveTo`): Der Zweig rückt erst auf GitHubs Stand, wenn alle Dateien geschrieben sind. Vorher rückte er zuerst; wurde Loom dazwischen geschlossen, fehlten die Änderungen dieses Geräts. Laden zwei Geräte im selben Augenblick hoch, holt das zweite noch einmal und versucht es erneut (`GitPushError`), statt einen Fehler zu zeigen.
- `mergeText`, `joinHunk` und `JOINABLE` sind aus sync.js nach merge.js gewandert. sw.js 0.49.0. Tests F16 bis F20 in `loom-pruefung/tests` (`zufall.mjs`, `faelle.mjs`).

## 0.49.1 Schreiben, ohne sich zu überholen (24.12.)

- **Schlange je Datei** (storage.js): `editFile(pfad, fn)` liest, ändert und schreibt am Stück; `writeFile` und `removeFile` stellen sich in dieselbe Schlange. Mit `navigator.locks` (Name `toollib-file:<pfad>`) gilt sie über alle Fenster, sonst im Fenster. Für Python-Leser: ein `asyncio.Lock` je Datei. In `fn` nie dieselbe Datei mit `writeFile`/`editFile` schreiben (sie wartet auf sich selbst), dafür gibt es `put` und `drop`.
- **Knoten** (nodes.js): `editNode(pfad, fn)` für jede Änderung, `createNode(freierName, text)` für jeden neuen Knoten (zwei gleichzeitige bekommen zwei Namen). Alle Dienste und Ansichten nutzen sie. Neu dazu: nie `readNodeText` und danach `writeNode`, wenn sich der Text aus dem alten ergibt.
- **Zusammenführen beim Speichern**: `saveNote(pfad, text, basis)`, `saveProjectNotes`, `saveCalc`, Textblöcke und Listen (`putPart` in md-parts.js), `saveInk`, `saveSource`. Die Basis ist der Text, mit dem der Editor begonnen hat. Rückgabe `{ text, changed, merged }`. `mergeText` in merge.js ist nie ein Zusammenstoß: Bei derselben Zeile bleiben beide.
- **Editor**: `textChanges(alt, neu)` in merge.js gibt die einzelnen Stellen, an denen sich zwei Texte unterscheiden; `setValue` (md-editor.js) ersetzt nur diese. Cursor bleibt am Wort, und Rückgängig nimmt nur Eigenes zurück.
- **Entwürfe** (drafts.js, draft-line.js, neu): jede Eingabe steht sofort in `localStorage` unter `toollib.draft.<pfad>` (Teile einer Datei: `<pfad>#notes`, `#calc`, `#<block>`, `#source`, `#form`, `#marks`; neue Notiz: `new-note`), nach dem Speichern verschwindet sie. `keepText` ist das Ganze für ein Textfeld: Entwurf, Speichern, Zusammenführen, Verwerfen. Beim Öffnen gewinnt der Entwurf, darüber steht „Entwurf wiederhergestellt · verwerfen“, bis man die Seite verlässt. Der Quelltext-Editor nutzt dasselbe statt `sessionStorage` (0.36).
- **Abgleich** (sync.js): `takeIn` schreibt eine Datei von GitHub nur, wenn sie hier noch so ist wie im letzten Stand; was du während des Abgleichs geschrieben hast, wird eingearbeitet. `moveTo` nutzt das auch, wenn nur GitHub Neues hat (früher `checkout` mit `force`).
- sw.js 0.49.1 mit drafts.js und draft-line.js. Tests F21 bis F27, N04 bis N09 in `loom-pruefung/tests`.

## 0.50.0 Werkstatt schöner, Online-Tools an einem eigenen Ort (24.12.)

ENTE (06.12.): „online Tool Tinkercad hinzufügen … einen neuen Abschnitt Online Tools in der Bar … lösche die weiteren Programme zum Woodwork und verbessere lieber den Workshop und mache ihn attraktiver zum nutzen“. Im Etappenplan war das 0.48.2 (Punkt 10); die Nummern 0.49.0 und 0.49.1 gingen an das Zusammenführen und die Entwürfe.

- **Online-Tools** (shell/online-view.js, neu, Modul `online`, `#/m/online`, in der Leiste „Online“): `WORKSHOP_TOOLS` in workshop.js, `use: true` steht oben unter „Damit arbeitest du“ (Tinkercad), der Rest unter „Noch offen“ nach der ersten Art. Hat sich ENTE entschieden, reicht `use: true` in der Zeile. CutList Optimizer, OptiCutter und SketchUp sind weg, `toolsFor` auch; nennt ein alter Bau eins davon, wird es beim Lesen übergangen. `toolCard`, `pickProject`, `extLink` liegen dort und werden von der Bauseite mitbenutzt.
- **Bild des Baus:** `pictureOf(vorlage, werte)` (workshop.js, ohne Browser) gibt Quader in mm in der Reihenfolge, in der sie gezeichnet werden (hinten zuerst), `pictureSvg` (workshop-view.js) zeichnet je Vorderseite, Oberseite, rechte Seite, auf Wunsch mit Maßen. Übersicht, Vorlagen, Neuer Bau (folgt beim Tippen), Bauseite. Eine neue Vorlage braucht dort ihren Zweig, sonst zeigt sie ihr Symbol. Das Bild kommt aus den Werten, nicht aus von Hand geänderten Teilen.
- **Bauseite in vier Reitern:** Planen, Zuschnitt, Skizze, Einkauf; der letzte Reiter des letzten Baus in `ws.tab` (nur dieses Gerät). Der Skizzen-Editor entsteht erst beim Öffnen seines Reiters. Teile und Material sind bis 760 px Karten statt Tabelle (nur CSS, Beschriftung aus `data-label`, `data-form` an der Zeile).
- **Werte und Teile:** `asMade` sagt, ob die Teile der Vorlage noch so sind, wie sie sie gemacht hat; dann wirkt ein neuer Wert sofort (beim Verlassen des Feldes). Sonst fragt „Teile neu berechnen“. `withValues` behält in beiden Fällen selbst ergänzte Teile und Materialien, Preise, Quellen, Lagermaße. Werte mit `yes: true` sind Schalter.
- **Zahlen:** `num` liest deutsch („1.299,00 €“, „1.800“ = 1800); `fileNum` schreibt eine Zahl mit genau drei Nachkommastellen mit einer Null dahinter (12.1250), damit sie nicht als Tausender zurückkommt. Zahlenfelder sind Textfelder mit Ziffernblock (`numField`), beim Verlassen zeigen sie, was verstanden wurde.
- **Rechnen:** `packSheets` legt mit und ohne Drehen und nimmt den Plan mit weniger Platten; Latte ohne Länge meldet `length`; `evalExpr` kennt das Dezimalkomma. „Zuschnittliste kopieren“ (`cutLines`) für den Baumarkt.
- **Leiste:** unter 980 px Fensterhöhe rückt sie zusammen, unter 820 px ohne Gruppennamen, damit die Einstellungen sichtbar bleiben.
- sw.js 0.50.0 mit online-view.js. Tests W07 bis W10 in `loom-pruefung/tests`; W02 bis W05 sind jetzt grün.

## 0.51.0 nLab in der Recherche (24.12.)

Im Etappenplan war das 0.48.3.

- **Quelle** (research-sources.js `nlab`): statt `parse()` hat sie `find(q, get, limit)`; `runOne` (research.js) kennt beides. Treffer haben `ids.nlab`, damit eine nLab-Seite nie mit einem gleichnamigen Paper zusammenfällt (research-merge.js).
- **nlab.js** (ohne Netz und ohne Browser, damit die Node-Tests es laden): Adressen (`nlabTitle`, `nlabUrl`), Titelsuche (`rankTitles`), Titelliste (`nlabTitles`: einmal in 14 Tagen `/nlab/all_pages`, liegt im Cache-Speicher `loom-nlab`), Volltext (`nlabFullText`).
- **Höflich:** 2 s Abstand, gelesene Seiten 30 Minuten im Speicher (`fetchPage`, „Neu laden“ fragt frisch). Die robots.txt des nLab schließt `/nlab/search` und `/nlab/source` für Programme. Darum läuft der Volltext nur auf Knopfdruck und darf nie von selbst laufen (nicht aus „Lernen“, nicht aus einem Helfer); die Rohquelle holt Loom nicht. Für Helfer ist `nlabPages` da (Titelsuche).
- **reader-nlab.js** (`prepareNlab`, vor reader-html.js): Das nLab schreibt itex, nicht LaTeX; `itexToTex` übersetzt (`\array`, `\underoverset`, Buchstabenfolgen aufrecht, nackte Argumente). Was die Seite sonst per Skript macht, passiert hier: Nummern der Abschnitte, Definitionen und Gleichungen, Texte der Verweise. Definitionen, Sätze, Beweise werden Zitate, die mit ihrem fetten Namen beginnen; `theoremBoxes` findet sie im Markdown wieder, `boxName` im Bild, daraus entsteht der Knopf „Karte“ (reader-view.js `boxButtons`). SVG-Diagramme sind nur ein Link.
- **Links:** `markLocal` und `goAnchor` (reader-view.js): eine andere Seite geht über `onOpenPage`, `st.readBack` in research-view.js ist der Weg zurück; ein Anker springt. Viele Namen führen zu einer Seite; nach dem Laden heißt das Werk wie die Seite, auf der es landete, und ein schon gemerkter Fund öffnet sich.
- **Wikipedia** (reader-html.js): Die Seiten-Schnittstelle schickt die Formeln ohne `annotation`; ihre Quelle steht jetzt in `data-mw` (`body.extsrc`). Vorher fehlten z. B. in „Dirac equation“ alle Formeln. `{{math}}` (`span.texhtml`) wird über `htmlToTex` zu `$…$`.
- sw.js 0.51.0 mit nlab.js und reader-nlab.js. Tests L01 bis L06 in `loom-pruefung/tests/07-nlab.mjs`.
- **Seit 31.12.2026 aus der Kopie auf GitHub** (ncatlab.org antwortet Programmen mit 403, die Abfrage umgeht Loom nicht). Titelliste, Seiten und Verbindungstest oben gelten so nicht mehr:
  - `vendor/nlab/pages.txt`: Nummer, Name, Weiterleitungen aller Seiten, gebaut mit `tools/nlab-index`. Nicht in `FILES`: `nlabList` lädt sie beim ersten Gebrauch in den Cache `loom-nlab`, neu nur mit neuem `NLAB_AT`.
  - `nlabFind(list, name)` folgt Weiterleitungen, Groß/Klein, Strichen und Akzenten; `nlabCopyUrl(id)` ist die Adresse in der Kopie. Der Browser darf sie direkt lesen, also auch am iPhone ohne Mac.
  - `nlabNewer(ask)`: unbekannter Name, dann höchstens einmal am Tag die Nummern nach der letzten bekannten fragen.
  - research.js `fetchNlab`: erst die Kopie, dann die Website über Helfer oder Holer. Geht beides nicht: Fehler `blocked` mit `detail` `nlab-missing` oder `nlab-away`, der Leser hat dazu eigene Texte. Als Seite gilt nur, was `id="revision"` enthält.
  - Bilder von ncatlab.org werden Links (reader-nlab.js). Kein `renderPage` für nLab-Seiten, das brächte die Roboter-Abfrage als Text. Test: 44-nlab.cjs.

## 0.51.1 Formeln kopieren beim Antippen (24.12.)

- **tex-copy.js** (`wireTexCopy`, einmal in shell.js): ein Lauscher am Dokument für alle Formeln. `typeset` (math.js) schreibt das LaTeX in `data-tex`, die Ansichten müssen nichts tun. Der eigene Lauscher im Leser ist weg.
- Er hört in der Fangphase (capture), damit in einer Notiz nicht zugleich der Editor aufgeht. Ausgenommen (`TAKEN`): Links, Knöpfe, Markierungen im Leser, der Editor und die Karten der Leinwand (dort wählt der Tipp die Karte). Ziehen und markierter Text kopieren nichts.
- **iPhone:** `[data-tex]` braucht `cursor: pointer`, sonst schickt iOS keinen Klick bis zum Dokument.
- sw.js 0.51.1 mit tex-copy.js. Tests M01 bis M05 in `loom-pruefung/tests/08-formeln.mjs`.

## 0.51.2 Abgesetzte Formeln ohne Kasten (24.12.)

- `mathBlock` (markdown.js) gibt nur noch `.math-display` zurück, ohne `.code-block`, Kopfzeile und Knopf. Codeblöcke behalten beides, auch solche in LaTeX.
- `.math-display` ist nur so breit wie die Formel: Ein Tipp daneben meint in einer Notiz weiter den Text. Mit Nummer (`\tag`) nimmt sie die ganze Zeile, damit die Nummer rechts steht.
- Zu breite Formeln blenden rechts aus, bis man am Ende ist (`tex-more`, reines CSS mit `animation-timeline`; ältere Browser zeigen nur die Kante).
- sw.js 0.51.2. Test M06.

## 0.52.0 Filter in jeder Suche (24.12.)

ENTE (24.12.): „Suche braucht diese Filterfunktion: Probleme, Titel (und was noch gute Kriterien sind, passt zum Design ein, muss überall passend sein)“.

- **Eine Leiste für alle** (`shell/filter-bar.js`, `filterBar({ place, onChange, facets, once })`, ersetzt scope-chips.js): `bar.el` in die Seite, `bar.find(wörter, { filter, limit })` statt `searchNodes`. Benutzt in Befehlszeile, Formelsammlung, Spickzettel, Archiv (Übersicht und jede Sammlung), „Verknüpfen“ (`pickNode`), „Aus deinem Wissen“ und „Anheften“ im Projekt, „Wissen“ neben Seite und Leser. Eine neue Suche über Knoten nimmt sie auch. Ausgenommen sind Vervollständigungen beim Schreiben und Listen mit eigenen Filtern (Netz, Library, Quellen, Recherche).
- **Suchen in** (`SCOPE_FIELDS`, `WHERE` in search.js): Titel (mit anderen Namen, Schlagwörtern), Probleme, Hilft wenn (`use_when`), Liefert (`gives`), Braucht (`needs`), Text. Nichts gewählt = überall. Eine Einstellung für alle Stellen (`search.scope`, jetzt eine Liste; die alte Form wird beim Lesen umgeschrieben). Die drei KI-Felder sind eigene Felder im Index, zählen bei einer Suche überall aber nur über `text` wie bisher: Die Reihenfolge ohne Filter ist unverändert.
- **Facetten** (`services/search-filter.js`, ohne Oberfläche): Art, Thema (Themen mit ihren Oberthemen, Gruppen der Snippets), Quelle, Geprüft, Enthält. In einer Facette gilt „eins davon“, nur bei Enthält „alles davon“. „fehlt“ gibt es nur bei Karten und Snippets (`WANTS`). `summary` hat dafür `checked` (yes/no/leer): Notizen und Projekte sind weder geprüft noch ungeprüft.
- **Zahlen:** `refine` in `searchDetailed` nimmt erst nach dem Suchen weg, `pool` ist die Menge davor; `countsOf` zählt, was jede Wahl übrig ließe.
- **Ohne Wörter** wählen die Facetten allein aus, nach Titel sortiert. Facetten gelten je Stelle, solange die App läuft; in Dialogen und nach dem Öffnen eines Treffers in der Befehlszeile beginnen sie leer.
- `whyLine` zeigt am Treffer die Zeile, die passt: das Problem oder das KI-Feld, in dem du suchst.
- sw.js 0.52.0 mit filter-bar.js und search-filter.js, ohne scope-chips.js. Tests Q01 bis Q11 in `loom-pruefung/tests/09-filter.mjs`.

## 0.52.1 Filter in Dialogen und Seitenleisten (24.12.)

- Das offene Filterfeld ist in Dialogen und neben Seite oder Leser höchstens 232 px hoch und scrollt, damit die Treffer sichtbar bleiben.
- „Wissen“ neben der Seite und im Leser merken sich ihre Filter getrennt (`know.page`, `know.read`).
- sw.js 0.52.1. Tests Q10 und Q11.

## 0.53.0 Loom-Helfer, Teil 1 (24.12.)

Plan (etappen-0712.md, dort „0.49“): neues Gespräch, Knöpfe neben dem Eingabefeld, folgt in jedes Fenster mit Erweiterungen je Modus, Zuhören schreibt in eine laufende Notiz, eine Schnittstelle für Rollen. Noch ohne Sprachmodell.

- **Rollen** (`services/loom-roles.js`): das Gespräch fragt `ask(rolle, anfrage)`, nie ein Modell. `guide` (was du willst), `search` (Stellen in deinem Wissen), `voice` (ein eigener Satz dazu; spielt noch niemand, dann stehen die Stellen für sich). Ein Anbieter meldet sich mit `registerProvider({ id, model, ready, roles })`; gefragt wird zuerst der gewählte (`loom.model`), dann immer `own` (loom-mind.js). Nicht bereit, Fehler oder `null` heißt: der nächste. Die Antwort trägt `by: { provider, model }`, der Modellname steht im Gespräch darunter. **Für die Claude-Schicht:** Id in `LOOM_MODELS` (settings/loom.js) aufnehmen, Anbieter anmelden. Ein Anbieter schreibt nie selbst; Absichten eines Modells, die etwas anlegen (`note`, `card`, `attach`), müssen in `respond` erst zum Vorschlag werden. Das ist noch nicht gebaut.
- **Laut denken** (`services/listen-note.js`): alles Gesagte kommt in eine laufende Notiz (`addLine`, Prefs `loom.aloud` und `loom.run`). Erste Zeile = Titel, danach Punkte; `withLine` setzt die Liste darüber fort (auch Aufgaben und Nummern). Eine Schlange hält die Reihenfolge, geschrieben wird mit `saveNote` samt Ausgangstext, also zusammengeführt mit dem, was du gerade im Editor tippst. Ort: gewähltes Projekt oder die Projektseite, sonst Eingang (`listenProject`), nie still das Projekt im Fokus. Nach drei stillen Stunden beginnt eine neue.
- Währenddessen ist jeder Satz ein Gedanke („finde ich gut“ sucht nicht mehr nach „ich gut“). `heardAs`: „Loom, …“ ist ein Auftrag, „fertig“ und „neue Notiz“ steuern die Notiz. Das Mikrofon hört nach dem Aufschreiben weiter zu und geht nach einer Minute ohne Wort aus (`PAUSE_SECONDS`).
- Wartet eine Aufnahme auf den Mac, steht ihre Zeile schon in der Notiz; der genaue Text ersetzt sie (`rough`).
- **Je Ort** (`shell/loom-place.js`, `placeHere`): Heute, Projekt, Notiz, Karte, Leser, Seite, Kladde, Werkzeug, jeweils mit den passenden Knöpfen (`ACTIONS`); getan werden sie in `runPlace` (loom-talk.js). Leser, Kladde und Seiten wechseln ohne neue Adresse, darum schaut das offene Gespräch einmal je Sekunde.
- **Gespräch** (loom-talk.js): `talkPanel` kennt nur noch das angedockte Gespräch (die eingebettete Spalte war seit 0.48.1.1 weg). Was Loom gerade tut, steht als Text über dem Feld (`.talk-state`; vorher nur ein Punkt, die Sekunden bis zum Senden waren unsichtbar). Quellen zeigen „ungeprüft“. Ein Gespräch aus der Liste bleibt offen, bis du die Seite wechselst (`pick`, `chatHere`). Der Griff am iPhone lässt sich ziehen.
- **Fenster:** `chats.js` liest neu, wenn ein anderes Fenster schreibt (vorher überschrieben sich zwei Fenster); das eigene Recherche-Fenster (`?solo=1`) hat den Loom-Knopf.
- CSS: alles zum Gespräch steht jetzt in einem Block („the conversation (0.53.0 …)“), vorher an elf Stellen.
- „Hier laut denken“ in der Ansicht Fokus öffnet das Gespräch und schaltet Laut denken ein (vorher tat der Knopf bei geschlossenem Gespräch nichts).
- sw.js 0.53.0 mit loom-roles.js, listen-note.js, loom-place.js. Tests H01 bis H13 in `loom-pruefung/tests/10-helfer.mjs`; A03 ist jetzt grün.

## 0.53.1 Funde der unabhängigen Prüfung (24.12.)

Bericht: `loom-pruefung/pruefer/bericht-0.53.0.md`. Behoben sind alle Punkte außer 8 (Safari überspringt Knöpfe mit Tab ab Werk).

- Filter in der Suchleiste: `.cmd-results .sf-panel` hat eine Höchsthöhe, die Treffer bleiben sichtbar.
- Foto bei „Notiz dazu“ geht über `noteOnto` und hängt an der Karte; `noteTitle` nennt eine reine Foto-Notiz „Foto“.
- Heute neben dem offenen Gespräch (`widget-frame.js`, `layout`): Eine gemerkte Spalte, die nicht mehr passt, sucht sich den tiefsten freien Platz. Die gespeicherte Anordnung bleibt.
- Formeln: `withFormulas` (markdown.js) setzt sie in den Suchtreffern, `inline` kennt `$$…$$` im Satz, `leadOf` schneidet nie durch eine Formel.
- Laut denken: Punkt am Loom-Knopf, eigener Text im Feld auf Heute, nach drei stillen Stunden aus (`loom.aloud.at`); „- Holzleim“ bekommt keinen zweiten Strich.
- Klein: Meldungen am iPhone oben, solange das Gespräch offen ist; der runde Knopf verschwindet bei offener Suche; `type.item`; Links in Loom-Farbe; Untertitel ohne 72-Zeichen-Grenze; `.sf .sf-label` nur noch im Filter; „warten“ hell kräftiger.
- Tests H14 bis H18.

## 0.54.0 Claude-Schicht (24.12.)

Plan (etappen-0712.md, dort „0.50“). Entscheidung: Der Aufruf läuft über den Mac-Helfer (`claude -p`, ENTEs Anmeldung), nicht aus dem Browser; so gibt es keinen Schlüssel in Loom.

- **Anbieter** (`services/claude.js`): meldet sich bei den Rollen als `claude` mit `later: true` (die Antwort kommt später). `modelFor(frage, wünsche)` schlägt Haiku, Sonnet oder Opus vor. `gather` sammelt die Karte der Seite samt `derived_from` und Konventionen, `contextOf` nur Namen (Themen, Gruppen, Fäden, verknüpfte Karten). `resumeTalk` nimmt eine wartende Antwort nach dem Neuladen wieder auf.
- **Vorschläge** (`services/proposals.js`, ohne Oberfläche): `cleanProposals` lässt nur bekannte Arten, vorhandene Karten und sichere Links durch; `problemsOf` nennt, was fehlt (weniger als vier Probleme, Formel ohne LaTeX, kein Link); `checkSource` ruft die Seite ab und vergleicht den Titel; `applyProposal` schreibt und gibt das Rückgängig zurück (nur, solange der Text noch der angelegte ist).
- **Oberfläche** (`shell/claude-ui.js`): `askSheet` (Frage, was mitgeht, Netz, Modell), `drawClaude` (Antwort), `review` (Vorschlag ansehen, ändern, annehmen), `filedRow` (Vorschläge aus `proposals/` auf Heute).
- **Helfer 0.54.0:** Aufgabe `talk` mit eigener Sperre (eine Frage wartet nicht auf einen langen Schritt), Modell je Auftrag, höchstens 420 s, nur Lesen des Auftragsordners und auf Wunsch Websuche.
- **loom.py 0.54.0:** `propose` legt eine Datei in `proposals/` ab; angenommen oder verworfen verschwindet sie.
- „Projekt aus Datei“ und „Claude macht einen Schritt“ haben dieselbe Modellwahl.
- Einstellungen: `loom.model` (`none` oder `claude`), `loom.claude.model`.
- sw.js 0.54.0 mit claude.js, proposals.js, claude-ui.js. Tests V01 bis V12 in `loom-pruefung/tests/11-claude.mjs` (nachgebauter Helfer).

## 0.54.1 Funde der Nachprüfung (24.12.)

Bericht: `loom-pruefung/pruefer/bericht-0.53.1.md`. Ein Klick auf eine Formel in einem Suchtreffer öffnet den Treffer (`.cmd-row` in `TAKEN`, tex-copy.js). Laut denken schaut einmal je Minute und beim Zurückkommen nach, ob die drei Stunden um sind. Untertitel (`.page-head .lead`) dürfen zwei Zeilen haben. Tests H19 bis H21.

## 0.54.2 Funde der Prüfung der Claude-Schicht (24.12.)

Bericht: `loom-pruefung/pruefer/bericht-0.54.0.md`.

- **Was vorher gesagt wurde** (`said`, `ownTo` in claude-ui.js): Notiertes, Aufträge, Fotos und Looms Antwort darauf gehen nie mit (`own` an der Nachricht). Von selbst fragt Claude nur bei einer Frage, wörtlich so, wie sie gestellt wurde. Titel von Notizen fehlen auch im Überblick des Projekts.
- **Bilder von fremden Adressen** lädt Loom in KI-Texten nicht (`remote: false` in markdown.js, `noRemotePictures` in proposals.js): Die Adresse könnte Kartentext nach außen tragen. Quellen prüft Loom von selbst nur bei nLab, arXiv und Wikipedia, sonst auf Tipp.
- Eine geänderte Frage steht im Gespräch; der Modellvorschlag folgt dem Tippen; nach „Annehmen“ bleibt die Stelle; „Rückgängig“ macht den Vorschlag wieder offen; Esc schließt das Blatt.
- Tests V14 bis V17, V09 über den ganzen Auftrag.

## 0.55.0 Netz „Nebel“ (24.12.)

Entwurf A, gewählt am 10.12. Das alte Netz bleibt als „Linien“ (`renderLines` in net-view.js; `net.look`, Projekt-Slug und „Im Netz zeigen“ aus dem Archiv wählen es).

- **Karte der Blasen** (`services/net-map.js`, ohne Oberfläche): `createMap(source)` legt Kreise in Kreise, und zwar erst, wenn man hineinsieht (`kidsOf`). Mehr als `PART` = 48 in einer Gruppe werden Teile („um …“), immer wieder; eine Million Karten kosten damit so viel wie die Handvoll, die man sieht (Test E08). `place` startet aus den Seeds und rechnet nur mit + − · / und `sqrt`, Startwerte gerundet: sonst sähe das Netz in Safari und Chrome verschieden aus. `knowledgeSource` gibt jeder Karte ein Zuhause (ihr erstes Thema).
- **Ansicht** (`shell/fog-view.js`): Leinwand plus eine runde HTML-Karte. `FOG` = 90 px (Nebel hebt sich), `CLEAR` = 150 px (Inhalt steht), `KEEP` = 60 Inhalte im Speicher, `CLOUD` für Themen. `whichOpen`: im Flug nur das Ziel, sonst gewählt, dann worauf man zoomt (`aim`), dann Mitte. Flug nach van Wijk und Nuij. Kleine Karten sind fertige Bilder (`mistDot`), sonst ruckelt Safari ab 150 Stück.
- **Inhalte** kommen aus den Dateien der Karten, die schon auf dem Gerät liegen, eine beim Aufgehen. Eine eigene Datei je Gruppe, wie im Plan, wäre eine Änderung am Wissen und lohnt erst, wenn nicht mehr alles auf das Gerät passt.
- `window.__fog` ist nur für Tests. Merkt sich die Stelle in `net.fog`.
- Tests E01 bis E11 in `loom-pruefung/tests/12-netz.mjs`. Die Maus des Test-WebKit trifft daneben, darum gemachte Ereignisse.

## 0.55.1 Loom-Helfer, Teil 2 (24.12.)

- **Davor und danach** (`services/next-cards.js`): `around(d)` aus `derived_from` und dem Vergleich von `needs` mit `gives`. Seltene Wörter zählen mehr; erst ab 60 % gemeinsamem Gewicht gilt es als passend, und was mehr als sechs Karten liefern, sagt nichts. `newTie` gibt den Vorschlag in `suggestions` (loom-mind.js).
- **Gemeinsam durchgehen** (`services/together.js`; `learn.js` gibt es schon, das sind die Suchen der Recherche): die Runde steht in `loom.learn`, zwölf Stunden lang, je Gespräch. `learnReply` in loom-talk.js lässt Fragen und Aufträge durch. Überlegungen tragen `own` und gehen nur über „Mit Claude vergleichen“ hinaus.
- **nLab** als Rückfall: `nlabFor`, nur auf Tipp, nur der Titelvergleich (`nlabPages`), nie die Volltextsuche.
- **Bilder:** `smaller` (assets.js) verkleinert, `askSheet` sammelt, der Helfer schreibt sie nach `input/images/` und nimmt nur echte Bilder (Anfangsbytes). `/ai` meldet `can: ['images']`; ein älterer Helfer bekommt keine.
- **Reste aus `bericht-0.54.2.md`:** Von selbst geht nur eine klare Frage an Claude (`plainQuestion` in loom-mind.js: Fragewort vorn, „?“ hinten, kein Doppelpunkt, nichts mit Notieren oder Merken); dasselbe gilt für „was vorher gesagt wurde“, außer du hast die Frage selbst geschickt (`own: false`). „Kannst du notieren: …?“ ist eine Notiz. Ungeprüfte Karten von Claude zeigen Bilder von fremden Adressen nur als Link (`remoteOk` in nodes.js, Kartenseite und Netz); `noRemotePictures` nimmt jedes „!“ und Umbrüche mit.
- **Netz, Funde aus `bericht-0.55.0.md`:** `areaOf` steht nur noch in net-data.js, Snippets und Rezepte liegen damit unter „Programmieren“. Die Tasten hören am Dokument (`onKey`), Pfeile und Enter gehören im Kartentext dem Text. Am iPhone sitzt die Mitte 15 px höher, kleine Wolken schreiben ihren Namen in zwei Zeilen.
- Tests E12, I01 bis I06 in `loom-pruefung/tests/13-teil2.mjs`.

## 0.56.0 Quellen und Verweise (26.12.)

- **`services/refs.js`** (neu, ohne Oberfläche): `scan(md)` zählt Formeln, Überschriften, Tabellen und Bilder eines Textes; `bookRefs(quelle, …)` macht daraus für ein ganzes Buch ein Objekt `{ get, list, dups }`: Name → `{ kind, num, title, slug, path }`. Für Python-Leser: ein dict, das einmal je Buch gebaut wird. `mathWithRefs` setzt Nummern als `\tag`, `refText` schreibt „Gl. (2.3)“, `writeRefs` schreibt Verweise als Text aus. `markdown.js`, `book-pdf.js` und `page-editor.js` benutzen dieselbe Zählung, deshalb können Vorschau, Leseansicht und PDF nicht auseinanderlaufen.
- **`services/cite-text.js`** (neu): `citing(slugs, stil, sprache)` und `bookContext(lib, …)`, die Marken im Text und die Liste dazu. `cite.js`: Stile `authoryear` und `alpha`, `citeNames` (eindeutig mit a, b). Ein Buch merkt sich `cite` in seinem `pdf:`.
- **`services/bib-in.js`** (neu): `parseSources(text)` liest BibTeX (eigener kleiner Leser: Klammern, `@string`, `#`, Akzente, kaputte Einträge), `\bibitem`, Nummern und Zeilen. `lookUp(eintrag)` fragt erst Crossref und INSPIRE, dann OpenAlex; `judge` sagt `sure`, `maybe` oder `no`; `keepSources` legt an. Der Dialog ist `shell/source-import.js`. Neues Feld `bibkey` in Clips.
- **INSPIRE** in `research-sources.js` (`inspire`): ohne Schlüssel, der Browser darf fragen, 15 Fragen in 5 Sekunden (geprüft am 26.12.2026).
- **Vorschlagsart `works`** in `proposals.js`, `claude-ui.js`, `helper.py` (Version 0.56.0) und `loom.py` (`sources`, `propose`).
- **merge.js**: `mergeBook` und `mergeChapters` für die Datei eines Buchs. Ein Kapitel erkennt es am Titel, ein umbenanntes an seinen Seiten; jede Seite steht danach in genau einem Kapitel.
- **`services/follow.js`** (neu): `follow(onNodesChange, box, draw)` statt eigener Lauscher je Kasten. Hält die Kästen nur schwach (`WeakRef`, wie `weakref` in Python), damit eine verlassene Seite aus dem Speicher verschwindet. Neue Teile, die sich bei Änderungen neu zeichnen, bitte so anmelden.
- **chats.js**: Ist der Speicher des Browsers voll, wird nur das Gespeicherte gekürzt; das Gespräch bleibt bis zum Schließen, und Loom sagt es einmal.
- **cite.js `tex`**: Ein Rückstrich im Titel wurde im BibTeX doppelt geschützt; behoben.
- sw.js 0.56.0 mit refs.js, cite-text.js, bib-in.js, follow.js, source-import.js. Tests U01 bis U13 in `loom-pruefung/tests/20-quellen.mjs`, J20 bis J27 und J50 bis J56 in den Dateien `14-*`.

## 0.56.1 Funde der Prüfung (26.12.)

Berichte in `loom-pruefung/pruefer/bericht-0.56.0-*.md`. Neue Tests: `21-funde.test.mjs` (ohne Browser), J30 bis J41 in `22-funde.mjs`, J70 bis J94 in `14-projekte.mjs`, `06-recherche.test.mjs` ist ganz grün.

- **collect-match.js** (neu, aus collect.js herausgelöst) hat alles, was nur Text liest: `VALUE`, `toNumber(s, { lang })`, `findValues`, `lookIn`. **collect-worker.js** führt eigene Suchausdrücke dort aus, `findIn` in collect.js beendet ihn nach 2 s (`code: 'slow'`). Für Python-Leser: ein Prozess mit `join(timeout)` und `terminate()`.
- **Zahlen:** Bei einem Trennzeichen vor drei Ziffern entscheidet die Sprache der Seite (`<html lang>`, JSON gilt als englisch); „0.125“ ist nie 125.
- **runQuery** lädt am Ende den Stand neu und setzt nur `result`. Zeilen von Seiten, die nicht geantwortet haben oder nicht dran waren, bleiben. Eine gelöschte Abfrage gibt `null` zurück.
- **research-merge.js:** `normText` behält alle Schriften, `mergeRecords` vergleicht nur Titel mit einem gemeinsamen seltenen Wort (2000 Treffer unter 1 s), `normDoi` liest auch Adressen. `keepWork` arbeitet der Reihe nach, `clipFor` erkennt Werke auch an PMID, PMCID, OpenAlex, ISBN oder Adresse und Titel.
- **research-view.js:** `drawList` gibt dem Treffer den Fokus zurück, wenn späte Antworten die Liste neu zeichnen, `st.unfolded` hält die Fassungen offen (J41).
- **research-sources.js:** `plainTitle` entfernt nur echte Marken, `each` lässt einen kaputten Eintrag aus, arXiv bekommt keine Füllwörter. `volume` und `pages` gehen von der Quelle bis in Karte, Literaturliste und BibTeX. `retracted` kommt von OpenAlex.
- **crawl.js:** Der Helfer meldet mit 502 `unreachable` eine kaputte Zielseite, das ist jetzt `network` und überspringt nur diese Seite. `s.home` ist der Rechner, auf dem die Startseite wirklich liegt, seine robots.txt gilt. `ruleLength` ohne regulären Ausdruck.
- **Projekte:** `keepTyped` (steps-ui.js) hält Halbgetipptes je Feld über ein Neuzeichnen. `projectSteps` gibt Unterschritte (`subs`) mit, `subLines` findet sie auch hinter einer Leerzeile, ein Tabulator genügt. `restoreBoard` nimmt „Ausrichten“ ganz zurück.
- **cite.js:** `splitName` gibt `group` (Kollaborationen) und `suffix` (Jr., III).
- **Helfer 0.56.1:** 413 mit CORS-Kopfzeilen, Abbrechen lässt einen fertigen Auftrag stehen, `tidy` löscht nach 30 Tagen die Kopien von Karten und Bildern in Frage-Aufträgen.

## 0.56.2 Funde vom 28.12., Etappe N1

Tests: `30-haertetest.mjs` (NT07, NT18, NT30 bis NT33, NT39, NT40, NT44), `31-n1.mjs` (N101 bis N109).

- **back.js** (neu): der Knopf „Zurück“ für Knoten und Notizen. Jeder Eintrag im Verlauf merkt sich in `history.state.from`, von welcher Adresse er geöffnet wurde (gesetzt in `entryId`, shell.js). `backButton` schreibt das Ziel auf den Knopf. Ohne Verlauf (Neustart, Link von außen) führt er nach `homeOf(path)`, der Übersicht des Werkzeugs. `onLongPress` führt immer dorthin, auch an den Werkzeugen.
- **openTool** (shell.js): Vor dem letzten Ort eines Werkzeugs kommt seine Übersicht in den Verlauf (`history.pushState`). „Zurück“ führt also dorthin und nicht nach Heute.
- **day.js** (neu): `today()` ist der Tag in Ortszeit. Nimm nie `toISOString().slice(0, 10)`, das ist der Tag in Greenwich. Für Python-Leser: `date.today()` statt `datetime.now(timezone.utc).date()`.
- **i18n.js:** `{n} [Karte fehlt|Karten fehlen]` in strings.json wählt Einzahl oder Mehrzahl nach der Zahl, die im Satz davor steht. `Notiz(en)` geht weiter.
- **loom-mind.js:** Ein Hauptwort am Anfang ist kein Auftrag. `openFor` öffnet nur, wenn der Titel passt, sonst gibt es Treffer zur Auswahl.
- **fog-view.js:** `readR` ist größer und `.fog-card` hat mehr Rand, damit der Text im Kreis bleibt.
- **styles.css:** `:where(a)` gibt jedem Link Looms Farbe (`--light`) und wiegt nichts, jede eigene Regel gewinnt. Nimm für Links nicht `--accent`: Das ist die Farbe des Werkzeugs, in Projekten lila und in der Recherche blau. Am iPhone steht der Titel einer Karte über seinen Knöpfen, Tippflächen sind mindestens 32 px hoch.

## 0.56.3 Filterkasten und Archiv (28.12.)

Tests: Q12 bis Q14 in `09-filter.mjs`.

- **styles.css:** `.cmd-results .sf-panel` hatte seit 0.53.1 eine Höchsthöhe, aber kein `overflow-y`. Mit vielen Themen lagen die Zeilen deshalb über den Treffern. Jetzt scrollt der Kasten, und `st.top` (filter-bar.js) hält die Stelle nach einem Tipp.
- **Filter „Archiv“:** `archive` in `FACETS` (search-filter.js). Die Wahl ist die id einer Sammlung oder `*` für alles im Archiv. `valuesOf` kann nicht warten, deshalb gibt `knownCollections()` (archive.js) die zuletzt gelesenen Sammlungen; Öffnen des Filters liest sie neu. Vorgeschlagene Sammlungen zählen nicht.

## 0.56.4 Listen abhaken (28.12.)

Tests: HK01 bis HK41 in `32-listen.mjs`.

- **styles.css:** Der Knopf ⋯ eines Widgets auf Heute war unsichtbar, bis die Maus darüber stand, auch am iPhone. Safari dort nimmt einen Tipp, der einen versteckten Knopf erscheinen lässt, als Zeigen statt als Klick, und der Haken kann verloren gehen. Verstecke Knöpfe deshalb nur unter `@media (hover: hover)`.
- **Kästchen in Notizen:** `.task-box::before` gibt dem Finger Platz um den Kasten.
- **widget-blocks.js:** Kästchen im Widget „Notiz“ haken jetzt ab (`onTask`), vorher waren sie nur gemalt.

## 0.56.5 Abgleich beim Abhaken und Löschen (29.12.)

Tests: SY01 bis SY60 in `33-abgleich.mjs`.

- **Ursache:** Der Inhalt eines Widgets hat keinen Kopf (`---`). `mergeText` (merge.js) mischte ihn deshalb nur Zeile für Zeile, und wo beide Seiten Nachbarzeilen geändert hatten, blieben beide Fassungen stehen: Gelöschtes kam wieder, Abgehaktes stand doppelt. Texte ohne Kopf gehen jetzt auch durch `mergeBody`, also Schritt für Schritt. Dazu reichte ein Gerät allein: Wurde Heute neu gezeichnet, während ein Tipp noch gespeichert wurde, ging die neue Liste vom alten Stand aus.
- **Checkliste** (widget-blocks.js `check`): läuft über `keepText` (drafts.js) wie jeder Text. Jeder Tipp steht sofort im Entwurf (localStorage), auch wenn die App gleich zugeht, und eine neu gezeichnete Liste geht von dem aus, was du siehst.
- **Heute:** `loadStart` liest in der Schlange der Datei (`inLine`). start.js merkt sich den Inhalt, den ein Widget selbst geschrieben hat (`onOwnSaved`), statt 0,6 Sekunden wegzusehen. `loadProject` liest ebenso in der Schlange.
- **Schritte:** Haken, Licht, Löschen, Umbenennen, Schieben und Frist meinen einen Schritt über `stepRef` (`{ i, text }`), nicht nur über seine Nummer. Neue Stellen bitte auch so. Ist der Schritt weg, passiert nichts. Ein Haken setzt den Zustand, den der Kasten zeigt.
- **autosync.js:** Nach der letzten Änderung hier vergehen 12 Sekunden, bevor von selbst abgeglichen wird (höchstens 2 Minuten, wenn immer weiter etwas kommt). Das gilt auch für den Blick jede Minute und beim Zurückkommen. Der Sync-Knopf wartet nicht.
- **shell.js** `busyInMain`: Was ein Abgleich bringt, wird frühestens 1,5 Sekunden nach dem letzten Tipp gezeichnet.

## 0.56.6 Textcursor in der Suchleiste am iPhone (29.12.)

Tests: TC01 bis TC03 in `34-cursor.mjs`.

- **Vermutete Ursache:** iOS zeichnet den Cursor selbst, an der Stelle, die Safari zuletzt gemeldet hat. Rutscht nur das Feld (Tastatur geht auf, die Leiste gleitet hoch), meldet Safari nichts neu, und der Cursor kann daneben stehen bleiben. Aus dem WebKit-Code gelesen, nicht am iPhone nachgestellt.
- **shell.js** `settleCaret`: Bei offener Tastatur läuft 120 ms nach der letzten Bewegung eine leere Animation auf dem Feld mit dem Fokus. An ihrem Ende meldet Safari die Stelle neu. Gilt für alle Textfelder, nicht am Mac.

## 0.57.0 Eine Liste für alle Quellen der Recherche (29.12.)

- **source-list.js** (neu): die Liste in Einstellungen › Recherche › Quellen, nach Fächern. Eine Zeile nennt ihre id in `LEARN_SOURCES` (`learn`) und in `SOURCES` (`papers`, `'web'` ist SearXNG). Neue Quelle: Adapter in research-sources.js oder Teil in learn.js, dann eine Zeile hier. Die frühere Karte „Lernquellen“ gibt es nicht mehr, `#/settings/learn` führt auf die Seite Recherche.
- **Häkchen:** `research.off` und `learn.off` merken sich nur, was aus ist. Eine neue Quelle ist deshalb von selbst an. Soll sie aus beginnen, bekommt ihr Adapter `startsOff: true`; an ist sie dann nur, wenn sie in `research.on` steht (bisher nur `dnb`). `sourceOn('web')` schaltet SearXNG unter „Paper“, Vorgabe an.
- **learn.js:** Alle Teile, die Werke liefern, legen sie in einen Topf (`records`), `teachingWorks` führt sie nach jeder Antwort neu zusammen und verteilt sie auf „Einführungen“ und „Bücher“. Eine Gruppe dreht sich, bis ihr letzter Teil da ist (`open`). `holds(title, q)`: Anteil der Suchwörter im Titel, für Quellen, die ungenau antworten.
- **INSPIRE:** Reviews `tc r`, Vorlesungen `tc l`. Die Titelwörter müssen vor `tc` stehen und auf beiden Seiten des `or`, sonst kommt nichts zurück.
- **NCBI Bookshelf** fragt Loom über Europe PMC (`HAS_BOOK:Y`), nicht bei der NCBI selbst. Kapitel aus Handbüchern (StatPearls) stehen vor einzelnen Berichten.
- **OERSI** will wissen, welches Programm fragt, das kann ein Browser nicht sagen: nur über Holer oder Mac-Helfer. Deutsches Material steht vorn.
- **openstax.js** (neu): OpenStax hat keine Suche. Die Bücherliste kommt alle 14 Tage und liegt im Cache `loom-openstax`, gesucht wird auf dem Gerät.
- **DNB:** SRU ohne Schlüssel, `location=onlinefree and catalog=dnb.hss`, erst im Titel (`TIT`), dann überall (`WOE`). Klammern in der Suche sind dort Syntax und werden entfernt.

## 0.58.0 Inbox als eigene Seite (29.12.)

Tests: IB01 bis IB44 in `35-inbox.cjs`.

- **capture-bar.js (neu):** die Leiste zum Schreiben und Diktieren, dieselbe auf der Inbox und im Widget „Schnelle Notiz“. Sie wächst mit dem Text bis 6 Zeilen (Finger) oder 8 (Maus), nie über ein Drittel der sichtbaren Höhe, danach rollt der Text. Angefangenes liegt als Entwurf `inbox#new` in drafts.js.
- **inbox-view.js (neu):** die Seite `#/m/inbox`: Offen und Alle Notizen, nach Tagen, Suche, Ablegen mit Rückgängig. Ab 1100 px steht die Notiz daneben (`renderNote` mit `embedded: true`), klebt oben und rollt selbst.
- **shell.js:** Inbox nach Heute, mit Zahl. Am iPhone Heute, Inbox, Projekte, Library, Mehr; die Recherche liegt unter Mehr. Alt+I führt hin, Alt+1 bis 9 zählen wie vorher.
- **back.js:** Eine Notiz ohne Projekt gehört zur Inbox, eine Notiz im Projekt wie bisher zu Projekte.
- **dictate.js:** Die Sitzung hat `time` (Knopf „Stopp“ mit Zeit daneben) und `stopping()`.
- **start.js:** Heute zeichnet nicht neu, solange du diktierst (`catchUp`), und holt es nach, sobald das Diktat zu Ende ist.
- **trash.js:** Rückgängig nach dem Löschen legte eine Inbox-Notiz ins Projekt im Fokus, weil sie als neu galt (schon vor dieser Version). `restore` ruft jetzt `skipAutoLink`.

## 0.59.1 Tankpreise in „Daten sammeln“, Sicherung der Einstellungen (30.12.)

Tests: TK01 bis TK20 in `36-tank.cjs` (Netz nachgestellt). Plan: Etappe 1 von 2; Etappe 2 lässt den Holer (fetch-proxy) rund um die Uhr messen.

- **Neu `services/fuel.js`:** fragt Tankerkönig direkt aus dem Browser (CORS erlaubt, kein Holer nötig): `nearby` (list.php, immer 25 km, Umkreis und Marke filtert die Oberfläche), `pricesNow` (prices.php, eine Anfrage für alle; ist die Liste jünger als 3 min, ohne Anfrage). Höchstens eine Anfrage pro Minute (`research.tankAsked`). Orte über Open-Meteo (`findPlace`, kein PLZ).
- **Schlüssel** `research.tankKey`: nur auf dem Gerät, in der Sicherung der Einstellungen als geheim. Nie im Wissen. Der Standort wird nicht gespeichert.
- **Abfrage** bleibt `data/<id>.json`, mit `fuel: { place, rad, type, stations }`; `result` steht nicht in der Datei, `listQueries` setzt `result.fetched` aus der letzten Messung.
- **Verlauf** `data/<id>/<Montag>.csv`: eine Zeile je Messung, eine Datei je Woche, damit jeder Abgleich klein bleibt. Zusammenführen als Menge (merge.js `mergeMeasured`). Löschen der Abfrage nimmt ihn mit.
- **collect.js:** `runQuery` geht bei `fuel` in `runFuel`; der Zeitplan meidet runde Minuten (`offRound`, Bitte von Tankerkönig); `dueAt` ist dort 5 min früher; ohne Schlüssel und ohne Holer holt der Zeitplan nichts. `COLLECTORS` (0.59.1) sind kleine Werkzeuge mit eigenem Fenster; research-view.js zeigt sie vor den Beispielen (`rs-own`, Texte `collect.own.<id>`), `is` findet die schon angelegte Abfrage. ‚Vorlage‘ bleibt frei für spätere echte Vorlagen je Datenart. `EVERY` kennt auch `2h`.
- **Neu `shell/fuel-view.js`:** eigene Fläche statt links/Mitte/rechts, `collect-view.js drawFuel` hängt sie ein, „Deine Abfragen“ bleibt darunter. Linien `--fu0` bis `--fu5`; ab 2,2 h ohne Messung (täglich: 37 h) eine Lücke statt einer Linie.
- **Sicherung der Einstellungen** (settings-file.js `KEYS`): dazu kamen alle aus `DEFAULTS` (prefs.js), Sprechen und PDF-Stile. Was neu in den Einstellungen steht, gehört auch dorthin; `37-einstellungen.cjs` wird sonst rot. Listen bis 500 Einträge.
- **Ohne Schlüssel (0.59.3):** `townStations` liest drei Stadtseiten von benzinpreis-aktuell.de (robots.txt wird vorher geprüft), `pricesNow` wählt die Quelle, `canFuel` sagt dem Zeitplan, ob es eine gibt. Stationen tragen dann `town`. `TOWNS` sind die Thüringer Städte mit Seite. Verläufe nur mit `historyOf` und `priceIn` lesen: die acht Zeichen je Station sind bei alten Kennungen eine Prüfsumme (`short`), nicht der Anfang.

## 0.59.4 Satzzeichen beim Diktieren (30.12.)

ENTE: „Satzzeichen und so erkennt es nicht … auch zu erkennen, was ich gerade frage“.

- Warum sie fehlten: beim sofortigen Mitschreiben am iPhone erkennt Safari (Apple), nicht Whisper. Safari liefert nackte Wörter; WebKit schaltet Apples Satzzeichen nicht ein, und eine Web-App kann das nicht ändern.
- Neu services/punctuate.js: `punctuate(text, { lang, open })` setzt Punkt, Komma, Fragezeichen und Großschreibung am Satzanfang aus Pausen (Marke `PAUSE`) und Satzbau, ohne Modell. Lieber zu wenige Zeichen als falsche; Wort n bleibt Wort n; Text mit eigenen Zeichen bleibt unberührt; Einträge unter 4 Wörtern bekommen keinen Punkt.
- speech.js `instantWriter` merkt sich Pausen ab 1,1 s ohne neues Wort und Rundenenden. Gilt überall, wo diktiert wird (dictate.js, loom-talk.js). Whisper (Mac, Gerät) setzt seine Zeichen selbst und läuft nicht hier durch.
- Schalter `loom.punct` (Einstellungen › Loom › Sprechen). Er und das gelernte Wörterbuch (`loom.words`) sind in der Sicherung der Einstellungen (settings-file.js, Texte in shell/settings/backup.js).
- loom-mind.js `understand`: Der Punkt am Ende eines Befehls („Öffne das Projekt Master Thesis.“) gehört nicht zum Namen oder zur Suche; Notizen behalten ihn. Test: `63-kommandos.cjs`.
- styles.css: „Wer schreibt ab“ schneidet „Gerät“ am Mac nicht mehr ab.

## 0.59.4 Verbesserte Wörter merken (30.12.)

- Wer in Inbox, Notiz oder Seite ein diktiertes Wort verbessert, wird beim Speichern bzw. Verlassen des Textes gefragt „Künftig so schreiben?“ (dictate.js `offerWords`). Nur nach „Merken“ kommt es ins Wörterbuch `loom.words`: in Notizen ändert man auch den Sinn („Montag“ → „Dienstag“). Der Loom-Chat lernt wie bisher ohne Frage.
- speech.js: `findWords` sucht, `keepWords` merkt, `learnWords` macht beides. md-editor.js: `dictate().corrected(fn)` verfolgt die diktierte Stelle, bis du den Text verlässt.
- Einstellungen › Loom › Sprechen zeigt die gelernten Wörter, ein Tipp nimmt eins heraus. Sie sind in der Sicherung der Einstellungen.

## 0.59.4 Beispiele in „Daten sammeln“ (30.12.)

Tests: `35-sammeln.cjs`.

- **collect.js:** `mendExample` bietet das Wiederherstellen an, wenn eine Abfrage aus einem Beispiel nichts mehr finden kann; geändert wird nie von selbst. `getPage` fragt selbst eingetragene Adressen einmal direkt, wenn Helfer oder Holer nichts bekommen. `startPages` fragt den Helfer erst, ob er suchen kann.
- **collect-match.js:** JSON ohne Ausdruck: Name = Schlüssel, erst ganz, dann Anfang (`keyValues`).

## 0.59.4 Befehle in der Suchleiste am iPhone (30.12.)

Tests: `62-befehle.cjs`.

- **Ursache:** War das Feld schon ausgewählt, nahm der Tipp auf „?“ ihm am iPhone kurz den Fokus. Der Klick gab ihn zurück und zeigte die Befehle, aber der Timer vom Fokusverlust (120 ms) schloss sie wieder. Schon seit 0.48.1.1, nicht durch die Cursor-Korrektur aus 0.56.6.
- **shell.js:** Der Timer schließt nicht mehr, wenn das Feld den Fokus wieder hat. `keepOpen` gilt beim Tippen mit dem Finger auch für „?“, die Beispiele der Hilfe und den Kopierknopf. Neue Knöpfe in der Liste, die sie offen lassen sollen, gehören dort hinein.

## 0.59.5: Mitschreiben hört nicht mehr einfach auf
- Anlass: In Vivaldi gibt es `SpeechRecognition`, aber keinen Dienst dahinter. Loom fiel auf Whisper am Mac zurück, der war langsam, und nichts stand da.
- speech.js: Merker `loom.instant.broken` { at, reason, n, ok }. Erst drei Fehler hintereinander schalten die Erkennung ab (`instantOff`), und nie dort, wo sie schon ging (`instantWorked`, `ok`). Alte Merker ohne `n` zählen nicht. `instantAgain` löscht. Netz weg mitten im Diktat: zwei neue Versuche in derselben Aufnahme.
- `liveWriter`: `late` = so lange (s) sprichst du schon ohne ein Wort; braucht ein Durchgang über 4 s, gibt es weniger Vorschauen.
- dictate.js `goOn`, loom-talk.js `fallBack`: gibt die Erkennung auf oder bleibt sie stumm (`deaf`, nur wo sie noch nie ging), geht dieselbe Aufnahme mit Whisper weiter. Nach 5 s ohne Wort steht der Grund da, mit Knopf. Auf den genauen Text vom Mac wird höchstens 3 s gewartet (`soon`).
- Test vor jeder Version: loom-pruefung/tests/62-mitschreiben.cjs.

## 0.59.6: Tankpreise und Zurück
- Tankpreise: `testFuelKey` prüft den Schlüssel für `testResearch` (eine Anfrage, zählt in `research.tankAsked`). `keepPrices` schreibt beim Ankreuzen die Preise der Liste; `keepMeasurement` ergänzt in einer Minute, die es schon gibt, nur fehlende Tankstellen.
- back.js: Eine Ansicht, die unter einer Adresse etwas offen hält (Leser in Research), merkt sich mit `setEntryWay` am Eintrag im Verlauf, ob sie von einer anderen Seite geöffnet wurde (`handed`) oder nicht (`own`). Wer ein Werk zum Lesen gibt, setzt nur `research.read`; `research.readFrom` und `library.open.from` gibt es nicht mehr.

## 0.59.7: Lange Aufnahmen: Bildschirm bleibt an, nichts geht verloren (30.12.)
- Neu services/awake.js: `keepAwake()` hält den Bildschirm wach, solange jemand es hält (Zähler), fragt nach App-Wechsel und beim nächsten Tippen wieder. `record` und `instantWriter` in speech.js rufen es selbst auf; neue Diktier-Stellen brauchen nichts weiter. Geht es nicht, sagt es ein Handy einmal (auch iOS vor 18.4 als Home-Bildschirm-App: Sperre ohne Wirkung, `lockIsEmpty`).
- Neu services/takes.js: Eine Tonaufnahme liegt schon beim Aufnehmen in IndexedDB `toollib-takes`, alle 2 s und beim Verlassen. Wer `record()` benutzt, ruft `about(meta)` und am Ende `done()`, wenn der Text sicher ist. Was liegen bleibt, holt `rescue` (loom-talk.js) beim nächsten Start: abschreiben und in die Inbox, sonst Warteliste für den Mac. Neben der Browser-Erkennung läuft `record({ keep: false })`; `keep()` schaltet es ein, wenn Whisper übernimmt.
- speech.js `instantWriter`: außer Sicht steht das Gesagte sofort fest (auch bewegliche Wörter), zurück in Loom hört es weiter. Ohne Tonaufnahme bis `INSTANT_SECONDS` (60 min), mit Tonaufnahme weiter 5 min. Läuft beides, fällt nach 5 min nur die Tonaufnahme weg, der Text geht weiter.
- dictate.js `leave`: Notiz oder Seite verlassen verwirft nichts mehr. Kann niemand abschreiben, wartet die Aufnahme auf den Mac, statt verloren zu gehen. Esc verwirft weiter.
- loom-talk.js: Das Feld hat einen Entwurf (`draft.loom.talk.field`).
- Test: 70-wach.cjs. 62-mitschreiben.cjs löscht jetzt auch diesen Entwurf zwischen den Schritten.

## Schreibansicht: Inhalt zuklappen, Diagramme mit Platz (30.12.)
- library-view.js `showToc`: Klasse `toc-closed` an `.lb`, Einstellung `library.tocOpen`. Knopf „Inhalt“ oben neben „Zurück“ und Pfeil in der Leiste. „Nur der Abschnitt“ (`focus`) bleibt für sich; „Inhalt“ beendet es. Am Handy ist der Inhalt weiter ein Reiter, dort gilt die Einstellung nicht.
- math.js `roomForLabels`: KaTeX hängt die Beschriftung senkrechter Pfeile (`\begin{CD}`) ohne eigenen Platz neben den Pfeil. Gemessen wird an einer unsichtbaren Kopie (`.cd-measure`), der fehlende Platz kommt als Rand in em an das Diagramm. Test: 71-schreiben.cjs.

## 0.59.9: Fristen richtig verschieben, Diagramme mit dem Finger, weiche Kanten (31.12.)
- Ursache Fristen: `later` in deadlines.js zählte bei Überfälligem ab heute. Und die Zeile sprang nach dem Tippen sofort weg, der nächste Tipp auf dieselbe Stelle traf die nächste Frist. So landeten nacheinander alle auf demselben Tag.
- `setStepDue(path, i, j, to)`: `to` darf eine Funktion des Datums in der Datei sein; zwei schnelle „+7“ sind 14 Tage.
- deadlines.js `held`: Eine mit +1/+7 verschobene Zeile behält ihren Platz (`slot`), bis die Maus die Fristen verlässt oder man woanders tippt. `date` ist immer das echte Datum: Listen ordnen und filtern nach `slot`, Kalender, Leiste und Zähler nach `date`. Test: 43-fristen.cjs.
- `shell/chart-touch.js`: `slide(svg, { at, off })` ist der einzige Weg, ein Diagramm mit Finger oder Maus zu lesen; `readout(svg, box, pick)` zeichnet dazu Strich, Punkte und Schild. Jedes neue Diagramm nimmt eines davon. Kinder des SVG haben `pointer-events: none`, weil neu gezeichnete Teile sonst die Berührung verlieren.
- `SOFT_TOP` in shell.js: Kästen, die unter einem stehenden Kopf scrollen und oben auslaufen (`.soft-top`). Kästen mit eigenen klebenden Werkzeugen oder Menüs darin gehören nicht hinein.
- `mendExample`: „findet nichts mehr“ heißt, beim letzten Holen fand keine Variable etwas, obwohl Seiten antworteten. Spalten mit Werten bleiben. Test: 41-anzeige.cjs.

## 0.60.0 Abgleich mit Warteschlange (30.12.)

Tests: SY32 bis SY39, SY42 und SY43 in `33-abgleich.mjs`. Ersetzt die 12 Sekunden aus 0.56.5.

- **Regel:** Ob abgeglichen werden darf, entscheidet der Zustand, nicht eine Uhr. Läuft ein Abgleich, startet kein zweiter. Was sich währenddessen ändert, wartet, und am Ende des ersten (`onSyncChange` in autosync.js) geht alles zusammen hoch. Vorher blieb so eine Änderung liegen, bis der Blick jede Minute sie fand, im schlechtesten Fall zehn Minuten.
- **sync.js** `changesWait()`: Gibt es eine Änderung, die noch kein fertiger Abgleich mitgenommen hat? `pending` allein reicht nicht: Ein Haken in derselben Sekunde ändert die Größe der Datei nicht, und git sieht keinen Unterschied. Jede Änderung setzt eine Marke in `sync.marks` (localStorage, gilt also auch für ein zweites Fenster). Eine Vormerkung verschwindet nur, wenn die Marke seit dem Start des Abgleichs dieselbe ist.
- **sync.js** `syncKnowledge()` während eines Abgleichs: Ein eigener Tipp auf Sync stellt sich einmal hinten an und läuft nur, wenn noch etwas wartet. `syncFree()` ist fertig, sobald kein Fenster mehr abgleicht.
- **autosync.js:** `AFTER_CHANGE` (2 s) und `GAP` (15 s zwischen zwei Uploads) halten nur die Zahl der Commits klein, GitHub empfiehlt höchstens 6 Pushes je Minute und Repo. Die Sicherheit hängt nicht an ihnen. Ein Haken zählt nicht mehr als Schreiben (`TYPING`). Geht die App in den Hintergrund, startet sofort, was wartet. Wird ein Abgleich dabei abgeschnitten, gilt das nicht als Fehler mit fünf Minuten Pause.

## 0.60.0 Automatischer Abruf ohne neuen Wert (30.12.)

Test: B9 in `06-recherche.test.mjs`.

- **collect.js** `runQuery(q, { auto: true })`: Holt die Uhr eine Abfrage und findet dasselbe wie vorher, schreibt Loom keine Datei, also kein Commit. Wann zuletzt nachgesehen wurde, steht in `collect.looked` nur auf dem Gerät, und `withLook` setzt es beim Lesen als `result.fetched` ein. Von Hand geholt wird immer gespeichert.

## 0.60.0 Daten-Widgets und Export (30.12.)

Tests: `36-export.cjs`, `37-widget.cjs`, `60-sicherung.mjs`.

- `services/data-view.js`: bringt jede Abfrage in eine Form (`dataOf`: Spalten, Linien mit Punkten, Zeilen), dazu Zeitraum, Zusammenfassen, Tagesgang. `shell/data-widget.js`: Ansichten (`VIEW`), Diagramm (`chart`, SVG), Fenster (`editData`). Einstellungen stehen im Baustein `w_<id>` in start.md oder in der Projektdatei, geprüft von `dataView` in widget-store.js; geschrieben wird nur, was vom Anfangswert abweicht.
- `services/data-backup.js`: Die Widgets auf Heute liegen in start.md und nicht im localStorage, `savePref` erfasst sie also nicht. backup.js reicht sie über `setOutside` in die Sicherung und schreibt sie beim Laden samt Platz und Größe zurück. Auf einem neuen Gerät warten sie unter `start.data.waiting`, bis die erste Kopie von GitHub da ist (die ersetzt den ganzen Ordner). Beim Laden wird kein Widget gelöscht, das nicht in der Datei steht.
- `services/collect-export.js`, `shell/collect-export.js`: Export, Tankstellen nur über `keyOf`/`historyOf`.

## 0.60.0 Mac-Helfer zuverlässig erreichen (30.12.)

Tests: `70-helfer.py` (echte Zertifikate) und `71-erreichbar.cjs` (Netz nachgestellt, Mac und iPhone).

- **Neu `services/helper-link.js`:** `waysTo` nennt die Adressen zum Helfer (die eingetragene, dazu Namen und Nummern, die er selbst in `/ping` nennt), `firstAnswer` fragt sie kurz nacheinander, die erste gute Antwort zählt. Nur https und nur Adressen im Heimnetz; das Zertifikat prüft der Browser wie immer. Gemerkt in `helper.reach`, nur auf diesem Gerät, baut sich von selbst wieder auf.
- **research.js `helperReady`:** Nach einem Fehlschlag wieder nach 15, 30, 60, dann 120 s (vorher immer 120). Eine einzelne verlorene Anfrage sperrt den Helfer nicht mehr. Zurück in Loom oder wieder online: neu gefragt. `helperState().why` nennt den Grund, `helperFetch` wiederholt Lesen und Aufnahmen einmal (`repeat`), Aufträge an Claude nie.
- **Neu `shell/helper-why.js`:** derselbe Satz überall. Schläft der Mac, kommt keine Antwort (`silent`). Fehlendes Vertrauen, falsche Adresse und ein Helfer, der nicht läuft, brechen sofort ab (`refused`); genauer sagt es der Browser einer Seite nicht.
- **helper.py:** Ein neues Serverzertifikat gibt es nur noch für einen neuen Namen, eine neue Adresse oder vor dem Ablauf, nicht wenn ein Name kurz fehlt. Neue Adressen bemerkt er nach 20 s statt 10 min. `/ping` nennt `ips`. Im Protokoll steht, ob eine Anfrage von diesem Mac kam und ob ein Gerät dem Zertifikat nicht traut.


## Diktat: wenn die Erkennung des Browsers taub bleibt (31.12.)

Tests: `45-safari.cjs`, `46-gesprochen.cjs`.

- **Ursache (sehr wahrscheinlich, in echtem Safari nicht nachgemessen):** Safaris Erkennung startet ab dem zweiten Diktat ohne Fehler und bekommt keinen Ton (verwandt: bugs.webkit.org 321436). Loom verließ sich auf sie, sobald sie einmal ging (`instantProven`), und warf die Aufnahme daneben weg.
- **speech.js:** `goneDeaf` = zwei Sekunden Stimme in der Aufnahme daneben, kein Zeichen der Erkennung. Dann geht dieselbe Aufnahme mit Whisper weiter (`fallBack`, `goOn`), und bis zum Neuladen beginnen alle Diktate gleich so (`recognitionDeaf`, „Nochmal versuchen“ hebt es auf). `finish` bricht eine Runde ab, die nicht von selbst endet.
- **record():** Kommt 2 s lang gar kein Ton, wird das Mikrofon neu geöffnet, höchstens zweimal, nicht solange die Erkennung etwas hört (`needed`). Hilft das nicht, meldet `dead`, dass kein Ton kommt. `silentKey` wählt die Meldung.
- **loom-mind.js `spokenOrder`:** Nur bei Diktiertem und nur am Anfang zählt „Note …“, „Notiz …“, „Karte …“ wie mit Doppelpunkt. „Notiz ist weg“ ist kein Befehl mehr.

## Bereiche verschieben (30.12.)
- grips.js `areas('<seite>')` ist der gemeinsame Weg für alle Grenzen einer Seite: `row` (Spalten, ziehen und zu einem Streifen zuklappen), `step` (oberer Teil ganz oder kurz), `height` (Höhe der ersten Karte einer Randspalte), `tap` (iPhone: Kopf einklappen). `grip()` bleibt, bis Schreiben umgestellt ist.
- Gemerkt mit savePref unter `areas.<seite>.wide` und `areas.<seite>.phone`, nur was vom Anfang abweicht. Dadurch von selbst in der Sicherung.
- `row`: genau eine Spalte hat `rest` und nimmt, was übrig bleibt. `layout()` nennt die Anordnung; Recherche hat ab 1280 px vier Spalten (`four`), darunter zwei (`two`), jede mit eigenen Breiten.
- Griffe und Streifen hängen am Rahmen, nicht in den Spalten, weil diese sich mit `replaceChildren` neu zeichnen.
- Zurücksetzen: Einstellungen, Aussehen (`resetAreas`). Bisher nur Recherche; als Nächstes Schreiben, Projekt und Board. Test: 73-bereiche.cjs.

## Nachlesen am Ende eines Diktats
- Anlass: Beim Mitschreiben hört Whisper am Mac jedes Stück zwischen zwei Pausen für sich, mit fester Sprache. Ein rein englisches Stück wurde so teils übersetzt; die ganze Aufnahme gelesen stimmt es.
- speech.js `worthAgain`, `readAgain`: Nach zwei oder mehr Stücken liest der Mac die ganze Aufnahme noch einmal, im Hintergrund. Nicht bei einem Stück, nach „warte“, über 2 Minuten, beim kleinen Modell und bei der Erkennung des Geräts. Ein Text, der viel kürzer oder länger ist, gilt nicht.
- Der neue Text ersetzt nur, was unverändert dasteht: `again()` in md-editor.js und capture-bar.js, `better` in loom-talk.js.
- Am iPhone nicht: Safari kann dort nicht zugleich erkennen und aufnehmen (WebKit 321436, die Aufnahme wird stumm). Keine Aufnahme neben `instantWriter` starten.
- theme.js `calm`: Die Seite im Mac-Helfer (`?helper=1`) zeigt keine Bewegung, das kostete dauernd etwa einen halben Prozessorkern.
- Tests: loom-pruefung/nachlesen/tests, 70 bis 72.
