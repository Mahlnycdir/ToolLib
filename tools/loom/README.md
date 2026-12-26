# Loom-Brücke (0.43): Claude arbeitet mit deinem Loom-Wissen

`loom.py` lässt Claude Karten, Notizen, Buchseiten, Schritte, Quellen und Verknüpfungen in deinem Wissen anlegen, und
zwar in Claude Code (z. B. im Thesis-Repo) und in Claude-Chats, die mit deinen Mac-Ordnern verbunden sind. Es schreibt
genau im Loom-Format, prüft das Ergebnis und committet es mit `Loom-Update`/`Loom-Source: claude`. Pushen tust du.
Alles von Claude ist markiert: `source: claude`, `verified: false`, `ai: claude`.

`skill/SKILL.md` ist die Anleitung für Claude. Damit weiß jeder Claude, wie er loom.py benutzt und wie deine Karten
aussehen sollen.

## Einrichten

1. **Wissen aktuell halten:** `cd ~/Knowledge && git pull`. Das ist der Ordner, in den Claude schreibt; Loom selbst
   synchronisiert über GitHub.
2. **Claude Code** (alle Repos, auch die Thesis): einmal im Terminal
   ```bash
   mkdir -p ~/.claude/skills && ln -s ~/ToolLib/tools/loom/skill ~/.claude/skills/loom
   ```
   Der Link folgt jeder neuen Version aus ToolLib.
3. **Claude-Chats** (z. B. das Projekt „Advanced Quantum Field Theory“): den Skill „loom“ in deinem Konto speichern
   (Claude hat ihn vorgeschlagen) und im Chat die Ordner `ToolLib` und `Knowledge` verbinden.

## Ablauf

Claude führt `status` aus (und in Claude Code `pull`), sieht nach (`project`, `find`), schreibt (`card`, `note`,
`page`, `step`, `link`, `source`), dann `check` und `commit`. Danach machst du `cd ~/Knowledge && git push` und in Loom
„Sync“. Zurücknehmen geht über git: `git revert <commit>` macht einen Commit rückgängig, ohne Verlauf zu löschen.

**Mehrere Sitzungen zugleich (seit 0.43.2):** loom.py merkt sich zu jeder geschriebenen Datei, welche Sitzung sie mit welchem Inhalt geschrieben hat. `commit` nimmt nur die Dateien der eigenen Sitzung, die noch genau diesen Inhalt haben; alles andere bleibt liegen und wird genannt (`--all` nimmt auch die anderer Sitzungen). In Claude Code unterscheidet loom.py parallele Sitzungen nicht von selbst; wer dort zwei Sitzungen zugleich schreiben lässt, setzt je eine eigene `LOOM_SESSION`. Darf git im Ordner seine Sperrdateien nicht löschen (Chat ohne Löschrecht), committet loom.py gar nicht erst, statt das Repo blockiert zu hinterlassen.

## Befehle

`python3 ~/ToolLib/tools/loom/loom.py --help` zeigt alle Befehle.

**Quellen einlesen (seit 0.56):** `loom.py sources <projekt|-> liste.bib` macht aus einer .bib-Datei oder einer Liste (DOI, arXiv-Nummer oder „Autor, Titel“ je Zeile) einen Vorschlag. Loom schlägt jede Quelle nach, du kreuzt an.

**Vorschlagen statt schreiben (seit 0.54):** `propose` legt Vorschläge (Karten, Rechnungen, Schritte, Gruppen, rote Fäden …) in `proposals/` ab. Loom zeigt sie nach Push und Sync auf Heute, und angelegt wird erst, was du dort annimmst.

Nach einer neuen Version: Der Link aus Schritt 2 folgt von selbst. In deinem claude.ai-Konto musst du den Skill „loom“ neu speichern.
