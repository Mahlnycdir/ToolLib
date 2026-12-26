---
name: loom
description: Work with ENTE's Loom knowledge (cards, notes, book pages, project steps) through loom.py — use when he mentions Loom, his cards or a Loom project (e.g. Master Thesis), or asks to add or update cards, notes, pages or steps.
---

# Loom: cards, notes, pages and steps from Claude

Loom is ENTE's own knowledge and project tool. Its knowledge is a git repo of Markdown files (a clone, usually
`~/Knowledge`); Loom on his devices syncs it with GitHub. `loom.py` (in his ToolLib repo) reads that clone and writes
into it in exactly Loom's format, checks what it wrote and commits it. **It never pushes**: ENTE pushes, then Loom
pulls it with Sync. Everything you write is marked as yours (`source: claude`, `verified: false`, `ai: claude`); he
checks it in Loom.

## Where things are

| You run in | loom.py | Knowledge |
| --- | --- | --- |
| Claude Code on his Mac | `python3 ~/ToolLib/tools/loom/loom.py` | `~/Knowledge` (found by itself) |
| A Claude chat with his Mac folders connected (device bash) | `python3 $HOME/mnt/ToolLib/tools/loom/loom.py` | `$HOME/mnt/Knowledge` (found by itself) |

If neither exists, ask him to connect the folders `ToolLib` and `Knowledge` (or pass `--knowledge PATH`).
In a chat, git in a connected folder can only clean up its own `.lock` files when deletion is allowed there: before
`loom commit`, ask for delete permission on the Knowledge folder once (`device_request_delete_permission`). If he
declines, leave the commit to him (`loom commit "…"` in his terminal). `git pull` does not work from a chat (no
GitHub login there); ask him to pull first when Loom changed since.
Below, `loom` means `python3 <path>/loom.py`.

## Propose or write (since 0.54)

- **In a normal chat you only propose**, with `loom propose`, and only when he says explicitly that something should go
  **into Loom** and names the project ("in Loom, Master Thesis"). If one of the two is missing, ask; do not guess.
  Loom shows each proposal on Heute; nothing exists until he accepts it there. Say "I have proposed", never "I have added".
- **Write directly** (`card`, `note`, `page`, `edit`, `step`, `link`, `source`) only when he asks for exactly that, as
  in the card reviews he runs in Claude Code.
- Be honest about what you do not know, in the text and in the answer. Never invent a result, a number or a source.

```
loom propose <project|-> proposals.json --from "Schwinger model, mass term"
```

One JSON list; `kind` and what it needs (`why`: one short line, on any of them):

| kind | fields |
| --- | --- |
| `card` | `type` (formula, definition, theorem, term), `title`, `title_de`, `text`, `text_de`, `topic` (slug), `problems` and `problems_de` (at least 4 each), `needs`, `gives`, `use_when`, `pitfalls`, `links`, `derived_from`, `sources` |
| `calc` | `art` (proof, derivation, solution, calc), `title`, `text` (steps name cards as `[[slug]]`), `uses`, `proves` |
| `note` / `append` | `title`, `text` / `target` (note slug), `text` |
| `step` | `title`, `subs` |
| `attach` / `section` | `cards`, `section` / `title`, `parent` (section id), `cards` |
| `thread` / `merge` | `title`, `cards` in order, `thread` (id, to order it anew), `text` (a document) / `threads` (ids), `title` |
| `link` | `target`, `links` |
| `works` | sources he can cite: `works` (a list with `title`, `authors`, `year`, `venue`, `doi`, `arxiv`) or `text` (BibTeX, or a DOI, an arXiv number or "author, title" per line). Loom looks each one up and he ticks what is right; leave out a number you are not sure of |
| `query` | `title`, `query`: `search` or `pages`, `name`, `vars` (`name`, `kind`, `expr`), `fixed`, `rows` |

`text` here is plain Markdown without `:::` blocks. In `sources`, set `"seen": true` only for a page you opened in this
session; Loom opens it again before he accepts.

## Every time

1. `loom status` — where the knowledge is and whether it is clean. In Claude Code run `loom pull` too (fast-forward
   only). If pull fails or you run in a chat, tell him in one line to pull the Knowledge repo if Loom changed since.
2. Look before you write: `loom project master-thesis` (steps with their index, board sections, linked nodes, the
   book's chapters), `loom find <words>` (existing cards: do not make a second one), `loom show <slug>`.
3. Write with the commands below; `loom check`; then `loom commit "<what you did, short>"`. The commit takes only
   what loom.py wrote **in this session** and only while the file still holds what loom.py wrote; everything else
   stays untouched and is named (other sessions' files, files changed afterwards, his own changes). Another Claude
   session may work in the same folder at the same time: never commit its files (`--all` only when he asks).
   If loom.py refuses because git cannot remove its lock files, ask for delete permission (see above).
4. Tell him in plain words what you added (titles), that it is committed and not pushed: "push the Knowledge repo,
   then Sync in Loom".

## Commands

```
loom projects                         loom project <slug>
loom find <words> [--type formula]    loom show <slug>       loom topics      loom collections
loom card <spec.json | - | 'JSON'>    one card or a list of cards (see below)
loom note <project|-> --title T --body FILE|-            progress, research notes, ideas
loom page <project> --title T --body FILE|- [--chapter "1. The model"]   a page of the project's book
loom edit <slug> --body FILE|- [--mark]                  replace a node's text (front matter stays)
loom step <project> add TEXT [--sub N | --before N] [--status open|next|wait|done]
loom step <project> set N[.M] open|next|wait|done        loom step <project> rename N[.M] TEXT
loom link <project> <slug>... [--section <board id>]     loom source <project> TITLE URL
loom propose <project|-> <proposals.json|-> [--from TOPIC]   what he accepts in Loom (see above)
loom sources <project|-> <file.bib|-> [--from TOPIC]         a list of works to cite, as one proposal (since 0.56)
loom check            loom commit "message"
```

Pass longer text through stdin (`--body -` with a heredoc) so nothing gets lost in quoting.

## Cards

A card holds **one** thing: one formula, one definition, one theorem, one term. A derivation is a link
(`derived_from`), not a longer card. Cards go into collections: formulary (`formula`, `definition`, `theorem`,
`convention`, `topic`), terms (`term`), cheatsheet (`snippet`, `recipe`).

**Rechnung and Hänger (since 0.47).** What is too long for a card goes into a Rechnung (`"type": "calc"`) with a
`"kind"`: `proof` (with `"proves": [statement]`), `derivation`, `solution` (a solved problem: start the body with the
task) or `calc`. Its steps name the cards they use with `[[slug]]` in the text (counted as "uses") or `"uses": [...]`.
A Hänger (`"type": "stuck"`) is where he is stuck: situation, goal, tried, stuck at, hunch; once solved,
`"solved_by": [calc]`. A topic can sit in a topic above it: `"parent": [topic]`.

**For the AI (since 0.47), on any card:** `"needs"` (assumptions, structures), `"gives"` (what you get), `"use_when"`
(situations where it helps): lists of short phrases in words, not LaTeX; pitfalls as `## Pitfalls` with one `::: en` /
`::: de` block of `- ` lines in the body.

- **His conventions.** Before writing physics cards read the conventions (`loom topics`, then e.g. `loom show model-3450`,
  `gamma-matrices-2d`, `metric`, `chirality-2d`) and write in them. Name the ones a card relies on in `conventions`.
- **Both languages**, short: a `::: en` and a `::: de` block around one or two sentences; the formulas themselves in
  `$$ … $$` between the blocks (inline `$…$` in text). `title` English, `title_de` German.
- **Findable:** `aliases` (other names, symbols), `problems` / `problems_de` (what he would search for): more than 3 in
  each language, each a real situation, not the title in other words.
- **Always LaTeX** for math, also a single symbol: `$\gamma^5$`, never γ⁵ or gamma^5.
- **Placed:** `topic` = an existing topic card (`loom topics`), `links` = related cards, `derived_from` = what it
  follows from. Unknown slugs are refused — find them first.
- **Sources** only real ones, checked twice: open the page, and compare a claim that matters with a second, independent
  source. For definitions in mathematics nLab (ncatlab.org) is a good source. A `url` only when you opened it; `at` = where in it (section, equation).
- Optional `## Check` with a Python block that verifies the formula numerically (`# needs: py-gamma-2d` brings the
  gamma matrices etc.), like the existing cards. Only when you ran it.
- Never set `verified: true`; he checks cards himself.
- `"project": "master-thesis"` links the card to the project, `"section": "<board id>"` also puts it on that part of
  the board (ids from `loom project`).

```json
{"type": "formula", "title": "Chiral projectors", "title_de": "Chirale Projektoren", "area": ["physics"],
 "topic": ["dirac-2d"], "aliases": ["P plus", "P minus"], "problems": ["project a spinor onto one chirality"],
 "problems_de": ["Spinor auf eine Chiralität projizieren"], "conventions": ["gamma-matrices-2d"],
 "derived_from": ["gamma-ch-from-eps"], "links": ["chirality-2d"],
 "sources": [{"title": "Paper draft (2026-10-20)", "at": "Sec. II B"}],
 "body": "::: en\nP± project onto γ^ch = ±1.\n:::\n\n::: de\nP± projizieren auf γ^ch = ±1.\n:::\n\n$$P_\\pm = \\tfrac12(\\mathbb 1 \\pm \\gamma^{\\mathrm{ch}})$$",
 "project": "master-thesis", "section": "clifford-algebra-weyl-algebra-2"}
```

## Notes, pages, steps

- **Notes** (`loom note`): progress, what was decided, research findings, open questions — dated, linked to the
  project. Good after a working session.
- **Pages** (`loom page`): text that belongs in the project's book, e.g. a draft section of the thesis. Markdown with
  LaTeX math (`$…$`, `$$…$$`, `\label`, `\parencite{…}` may stay raw). `--chapter` picks the chapter by its title.
- **Steps** (`loom step`): the project's plan. Indices come from `loom project`. Set a step `done` when he says so or
  the work is clearly finished; `next` for what comes next; add sub-steps where a step has parts.

## The master's thesis

The thesis text lives in his thesis repo (`~/chiral-gauge-theories-in-2d/Master Thesis/`, LaTeX); that stays the
source of the thesis. Loom is around it: when a part is written or a result is reached, update the project — the
step, a card per key result (formula, definition, theorem), a short note of what was done and what is open. A full
two-way match of book pages and .tex files comes later; until then do not mirror whole chapters into pages unless he
asks.

## Don't

- Don't rewrite git history (`reset`, `rebase`, `commit --amend`) in his Knowledge folder: another session or Loom
  may have committed or pulled meanwhile. A wrong commit is undone with `git revert`, if he wants that.

- Don't push, don't delete files, don't write outside `nodes/`, `notes/`, `libraries/`, `projects/`, `proposals/` (loom.py refuses).
- Don't change what a card of his (`source: you`) says without asking; add a new card or a note instead.
- Don't touch other projects than the one at hand unless he asks.
