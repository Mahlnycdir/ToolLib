#!/usr/bin/env python3
"""loom — Claude works with your Loom knowledge from Claude Code or a Claude chat (Loom 0.43, "Loom-Brücke").

ENTE (03.12.): "ich will halt endlich meine Masterarbeit weiterschreiben, neue Karten erstellen und dementsprechend
Loom und Claude frei interagieren lassen." This tool reads your knowledge folder (a git clone of the Knowledge repo,
e.g. ~/Knowledge), writes cards, notes, pages, steps and links in exactly Loom's format, checks them, and commits
("Loom-Update", never pushes: you push, then Loom pulls it with Sync). Everything Claude writes is marked
`source: claude`, `verified: false` (cards, pages) or `ai: claude`, so you see it and check it in Loom.

Only the Python standard library. Usage (python3 loom.py --help for all):
  status | pull | find <text> | show <slug> | projects | project <slug> | collections | topics
  card <spec.json|->            new card (formula, definition, theorem, convention, term, topic, snippet, recipe,
                                calc = Rechnung: proof, derivation, solution, calc; stuck = Hänger)
  note <project> --title T --body FILE|-
  page <project> --title T --body FILE|- [--chapter TITLE]       a page in the project's book
  edit <slug> --body FILE|-      replace the text of a node (front matter stays)
  step <project> add TEXT [--sub N | --before N] [--status open|next|wait|done]
  step <project> set N[.M] STATUS        step <project> rename N[.M] TEXT
  link <project> <slug>... [--section ID]        source <project> TITLE URL
  check [paths…]                 checks what changed (or the given files)
  propose <project|-> <file.json|->   proposals ENTE accepts in Loom (0.54): writes proposals/<id>.json, nothing else
  sources <project|-> <file.bib|->    a list of works to cite as one proposal (0.56): Loom looks each one up, he ticks
  commit MESSAGE [--all]         commits what this session's loom.py wrote, with Loom-Update trailers (no push)
"""
import argparse, datetime, hashlib, json, os, re, socket, subprocess, sys, unicodedata
from pathlib import Path

VERSION = '0.54.0'
CARD_DIRS = {'formula': 'formulas', 'definition': 'formulas', 'theorem': 'formulas', 'convention': 'conventions',
             'topic': 'topics', 'term': 'terms', 'snippet': 'snippets', 'recipe': 'recipes',
             'calc': 'calcs', 'stuck': 'stuck'}   # 0.47: Rechnung, Hänger (the app's reader-cards.js uses the same folders)
COLLECTION_OF = {'formula': 'formulary', 'definition': 'formulary', 'theorem': 'formulary', 'convention': 'formulary',
                 'topic': 'formulary', 'term': 'terms', 'snippet': 'cheatsheet', 'recipe': 'cheatsheet',
                 'calc': 'formulary', 'stuck': 'formulary'}
CALC_KINDS = ('proof', 'derivation', 'solution', 'calc')
AI_FIELDS = ('needs', 'gives', 'use_when')   # 0.47, hub-gehirn.md H3: in words, one item each
AREAS = ('physics', 'math', 'numerics', 'electronics')
STATUS_MARK = {'open': ' ', 'next': '!', 'wait': '>', 'done': 'x'}
MARK_STATUS = {' ': 'open', '!': 'next', '>': 'wait', 'x': 'done', 'X': 'done'}
STEP_LINE = re.compile(r'^- \[([ xX!>])\] (.*)$')
SUB_LINE = re.compile(r'^[ \t]{2,}- \[([ xX!>])\] (.*)$')
WRITABLE = ('nodes/', 'notes/', 'libraries/', 'projects/', 'proposals/')
# 0.54: what each kind of proposal needs (Loom checks the rest; app/services/proposals.js knows the same kinds)
PROPOSALS = {'card': ('title', 'text'), 'calc': ('title', 'text'), 'note': ('text',), 'append': ('target', 'text'), 'step': ('title',),
             'attach': ('cards',), 'section': ('title',), 'thread': ('cards',), 'merge': ('threads',), 'link': ('target', 'links'), 'query': ('title', 'query'), 'works': ()}
TODAY = datetime.date.today().isoformat()


class LoomError(Exception):
    pass


# ---------------------------------------------------------------------------------------------- where the knowledge is
def knowledge_dir(given=None):
    cands = [given, os.environ.get('LOOM_KNOWLEDGE'), '~/Knowledge', '~/mnt/Knowledge']
    for c in cands:
        if c and (Path(c).expanduser() / 'nodes').is_dir():
            return Path(c).expanduser().resolve()
    raise LoomError('No knowledge folder found. Pass --knowledge PATH or set LOOM_KNOWLEDGE (a clone of the Knowledge repo with nodes/).')


def git(k, *args, check=True):
    r = subprocess.run(['git', '-C', str(k), *args], capture_output=True, text=True)
    if check and r.returncode != 0:
        raise LoomError(f'git {" ".join(args)}: {r.stderr.strip() or r.stdout.strip()}')
    return r.stdout


# ---------------------------------------------------------------------------------------------- front matter
def q(v):
    return json.dumps(str(v), ensure_ascii=False)


def qlist(v):
    return '[' + ', '.join(q(x) for x in v) + ']'


GREEK = {'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ζ': 'zeta', 'η': 'eta', 'θ': 'theta',
         'ι': 'iota', 'κ': 'kappa', 'λ': 'lambda', 'μ': 'mu', 'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma',
         'τ': 'tau', 'υ': 'upsilon', 'φ': 'phi', 'χ': 'chi', 'ψ': 'psi', 'ω': 'omega'}


def slugify(title):
    s = str(title).lower().replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue').replace('ß', 'ss')
    s = ''.join(f' {GREEK[c]} ' if c in GREEK else c for c in s)   # θ-term → theta-term (Loom's own slugify drops them)
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')[:48].rstrip('-')
    return s or 'node'


def split_front(text):
    t = text.lstrip('﻿')
    m = re.match(r'^---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)', t, re.S)
    if not m:
        return None, t
    return m.group(1), t[m.end():]


def parse_value(raw):
    raw = raw.strip()
    if raw == '':
        return None
    if raw[0] in '["{' or raw in ('true', 'false') or re.fullmatch(r'-?\d+(\.\d+)?', raw):
        try:
            return json.loads(raw)
        except ValueError:
            pass
    return raw


def parse_front(text):
    head, body = split_front(text)
    if head is None:
        return {}, body
    meta, key, block = {}, None, None
    for line in head.split('\n'):
        m = re.match(r'^([A-Za-z_][\w-]*):(.*)$', line)
        if m and not line.startswith(' '):
            key = m.group(1)
            v = parse_value(m.group(2))
            meta[key] = v if v is not None else []
            block = None if v is not None else meta[key]
            continue
        if block is None or not line.strip():
            continue
        item = re.match(r'^\s+-\s+(.*)$', line)
        if item:
            raw = item.group(1).strip()
            if raw.startswith('{'):
                block.append(parse_value(raw))
            else:
                kv = re.match(r'^([\w-]+):\s*(.*)$', raw)
                block.append({kv.group(1): parse_value(kv.group(2))} if kv else parse_value(raw))
        else:
            kv = re.match(r'^\s+([\w-]+):\s*(.*)$', line)
            if kv and block and isinstance(block[-1], dict):
                block[-1][kv.group(1)] = parse_value(kv.group(2))
    return meta, body


def set_field(text, key, value, after=('source',)):
    """Like Loom's setField: replaces `key:` (and a block below it) or inserts it after the first key of `after`."""
    head, body = split_front(text)
    line = f'{key}:{value}' if str(value).startswith('\n') else f'{key}: {value}'
    if head is None:
        return f'---\n{line}\n---\n{text}'
    lines = head.split('\n')
    is_key = lambda k: (lambda l: l.startswith(f'{k}:') and (len(l) == len(k) + 1 or l[len(k) + 1] in ' \t'))
    idx = next((i for i, l in enumerate(lines) if is_key(key)(l)), -1)
    if idx >= 0:
        end = idx + 1
        while end < len(lines) and re.match(r'^(\s+\S|-\s)', lines[end]):
            end += 1
        lines[idx:end] = [line]
    else:
        at = -1
        for k in after:
            at = next((i for i, l in enumerate(lines) if is_key(k)(l)), -1)
            if at >= 0:
                break
        while 0 <= at < len(lines) - 1 and re.match(r'^(\s+\S|-\s)', lines[at + 1]):
            at += 1
        lines.insert(at + 1 if at >= 0 else len(lines), line)
    return '---\n' + '\n'.join(lines) + '\n---\n' + body


def sources_block(sources):
    out = []
    for s in sources or []:
        if isinstance(s, str):
            s = {'title': s}
        title = str(s.get('title') or s.get('url') or '').strip()
        if not title:
            continue
        url = str(s.get('url') or '').strip()
        if url and not re.fullmatch(r'https?://\S+', url):
            raise LoomError(f'source link must be http(s): {url}')
        out.append(f'\n  - title: {q(title)}' + (f'\n    url: {q(url)}' if url else '') + (f'\n    at: {q(s["at"])}' if s.get('at') else ''))
    return ''.join(out)


# ---------------------------------------------------------------------------------------------- the index
class Index:
    def __init__(self, k):
        self.k = k
        self.nodes = {}
        for d in ('nodes', 'notes', 'libraries', 'projects', 'research', 'clips'):
            base = k / d
            if not base.is_dir():
                continue
            for p in base.rglob('*.md'):
                if any(part.startswith('.') for part in p.relative_to(k).parts):
                    continue
                try:
                    meta, body = parse_front(p.read_text('utf-8'))
                except (OSError, UnicodeDecodeError):
                    continue
                slug = p.stem
                rel = p.relative_to(k).as_posix()
                self.nodes.setdefault(slug, {'slug': slug, 'path': rel, 'meta': meta, 'type': str(meta.get('type') or ''), 'title': str(meta.get('title') or slug)})

    def get(self, ref):
        ref = str(ref).strip()
        if ref in self.nodes:
            return self.nodes[ref]
        stem = Path(ref).stem
        if ref.endswith('.md') and stem in self.nodes:
            return self.nodes[stem]
        hits = [n for n in self.nodes.values() if n['title'].lower() == ref.lower() or str(n['meta'].get('title_de') or '').lower() == ref.lower()]
        if len(hits) == 1:
            return hits[0]
        raise LoomError(f'not found: {ref}' + (f' (several: {", ".join(h["slug"] for h in hits)})' if hits else ''))

    def project(self, ref):
        n = self.get(ref)
        if n['type'] != 'project':
            raise LoomError(f'{ref} is a {n["type"] or "node"}, not a project')
        return n

    def find(self, query, kind=None, limit=20):
        words = [w for w in re.split(r'\s+', query.lower()) if w]
        scored = []
        for n in self.nodes.values():
            if kind and n['type'] != kind:
                continue
            m = n['meta']
            hay = ' '.join([n['slug'], n['title'], str(m.get('title_de') or '')] + [str(x) for f in ('aliases', 'problems', 'problems_de', 'tags') for x in (m.get(f) or []) if isinstance(m.get(f), list)]).lower()
            if all(w in hay for w in words):
                score = sum(3 if w in n['title'].lower() else 1 for w in words)
                scored.append((-score, n['title'], n))
        return [x[2] for x in sorted(scored, key=lambda x: (x[0], x[1]))[:limit]]


# ---------------------------------------------------------------------------------------------- writing helpers
def read(k, rel):
    return (k / rel).read_text('utf-8')


def write(k, rel, text):
    if not rel.startswith(WRITABLE) or '..' in rel:
        raise LoomError(f'not a place Loom keeps nodes: {rel}')
    p = k / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text if text.endswith('\n') else text + '\n', 'utf-8')
    t = touched_file(k)
    if t:
        rest = [e for e in touched_entries(k) if not (e['rel'] == rel and e['session'] == SESSION)]
        rest.append({'rel': rel, 'sha': file_sha(p), 'session': SESSION})
        save_touched(k, rest)
    return rel


def touched_file(k):
    """What loom.py wrote since the last commit (kept inside .git, so it is never committed itself)."""
    g = k / '.git'
    return g / 'loom-touched' if g.is_dir() else None


# 0.43.2 (05.12.): every entry names the session that wrote it and the content it wrote. A commit takes only
# this session's files that still hold exactly that content, so a second Claude session working in the same
# folder (or an earlier one whose list was never cleared) cannot slip its files into this commit. The list is
# rewritten in place, never deleted: a Claude chat may not be allowed to delete files.
SESSION = os.environ.get('LOOM_SESSION') or f"{socket.gethostname()}:{Path.home()}"


def file_sha(p):
    return hashlib.sha1(p.read_bytes()).hexdigest() if p.exists() else ''


def touched_entries(k):
    """[{rel, sha, session}]; a line from before 0.43.2 (path only) belongs to no known session."""
    t = touched_file(k)
    out = []
    for line in (t.read_text('utf-8').splitlines() if t and t.exists() else []):
        if not line.strip():
            continue
        rel, sha, session = (line.split('\t') + ['', ''])[:3]
        out.append({'rel': rel, 'sha': sha, 'session': session or '(before 0.43.2)'})
    return out


def save_touched(k, entries):
    t = touched_file(k)
    if t:
        t.write_text(''.join(f"{e['rel']}\t{e['sha']}\t{e['session']}\n" for e in entries), 'utf-8')


def touched(k):
    return list(dict.fromkeys(e['rel'] for e in touched_entries(k)))


def can_delete_in_git(k):
    """git removes its own .lock files; where deleting is not allowed (a Claude chat without delete permission)
    a commit leaves HEAD.lock / index.lock behind and blocks the repo. Probe once with a harmless file."""
    probe = k / '.git' / 'loom-probe'
    try:
        probe.write_text('', 'utf-8')
        probe.unlink()
        return True
    except OSError:
        return False


def free_slug(idx, k, base):
    for n in range(1, 200):
        s = base if n == 1 else f'{base}-{n}'
        if s not in idx.nodes and not any((k / d / f'{s}.md').exists() for d in ('nodes', 'notes')):
            return s
    raise LoomError('no free name')


def body_arg(v):
    if v is None:
        return ''
    if v == '-':
        return sys.stdin.read()
    try:
        p = Path(v).expanduser()
        if p.exists():
            raw = p.read_bytes()
            try:
                return raw.decode('utf-8-sig')
            except UnicodeDecodeError:
                return raw.decode('cp1252', 'replace')   # 0.56.1: an old .bib file (Latin-1)
    except (OSError, RuntimeError):
        pass   # 0.54: too long for a file name, so it is the text
    return v   # the text itself


def part(text, name):
    lines = text.split('\n')
    fm_end = 0
    if lines and lines[0].lstrip('﻿') == '---':
        fm_end = lines.index('---', 1) + 1
    at = next((i for i, l in enumerate(lines) if i >= fm_end and l.strip() == f'## {name}'), -1)
    end = len(lines)
    if at >= 0:
        end = next((i for i in range(at + 1, len(lines)) if lines[i].startswith('## ')), len(lines))
    return lines, at, end


def set_part(text, name, body):
    lines, at, end = part(text, name)
    b = body.rstrip()
    if at < 0:
        return (text.rstrip('\n') + f'\n\n## {name}\n\n{b}\n') if b else text
    new = lines[:at + 1] + [''] + (b.split('\n') if b else []) + ([''] if end < len(lines) else []) + lines[end:]
    return '\n'.join(new).rstrip('\n') + '\n'


def add_to_project(k, idx, proj, slugs, section=None):
    rel = proj['path']
    text = read(k, rel)
    meta, _ = parse_front(text)
    links = [str(x) for x in (meta.get('links') or []) if isinstance(meta.get('links'), list)]
    new = [s for s in slugs if s not in links]
    if new:
        text = set_field(text, 'links', qlist(links + new), ('state', 'goal', 'title'))
    if section:
        ids = [str(s).split('|')[0] for s in (meta.get('sections') or [])]
        if section not in ids:
            raise LoomError(f'no board section "{section}" in {proj["slug"]}: {", ".join(ids)}')
        cur = [str(x) for x in (meta.get(f'board_{section}') or [])]
        text = set_field(text, f'board_{section}', qlist(cur + [s for s in slugs if s not in cur]), ('links',))
    write(k, rel, text)


# ---------------------------------------------------------------------------------------------- commands
def cmd_status(a):
    k = knowledge_dir(a.knowledge)
    print(f'knowledge: {k}')
    print(git(k, 'status', '-sb', check=False).rstrip())
    print(f'loom.py {VERSION}')


def cmd_pull(a):
    k = knowledge_dir(a.knowledge)
    print(git(k, 'pull', '--ff-only').rstrip() or 'up to date')


def cmd_find(a):
    idx = Index(knowledge_dir(a.knowledge))
    for n in idx.find(' '.join(a.query), a.type, a.limit):
        print(f'{n["slug"]:<44} {n["type"]:<11} {n["title"]}')


def cmd_show(a):
    k = knowledge_dir(a.knowledge)
    n = Index(k).get(a.slug)
    print(f'# {n["path"]}\n')
    print(read(k, n['path']))


def cmd_projects(a):
    idx = Index(knowledge_dir(a.knowledge))
    for n in sorted((n for n in idx.nodes.values() if n['type'] == 'project'), key=lambda n: n['title']):
        print(f'{n["slug"]:<28} {str(n["meta"].get("state") or "active"):<9} {n["title"]}')


def steps_of(text):
    lines, at, end = part(text, 'Next')
    steps = []
    for i in range(at + 1 if at >= 0 else 0, end if at >= 0 else 0):
        m = STEP_LINE.match(lines[i])
        if m:
            steps.append({'line': i, 'status': MARK_STATUS[m.group(1)], 'text': m.group(2).strip(), 'subs': []})
            continue
        s = SUB_LINE.match(lines[i])
        if s and steps:
            steps[-1]['subs'].append({'line': i, 'status': MARK_STATUS[s.group(1)], 'text': s.group(2).strip()})
    return lines, steps


def cmd_project(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    p = idx.project(a.slug)
    text = read(k, p['path'])
    m = p['meta']
    print(f'{p["title"]}  ({p["path"]}, {m.get("state") or "active"}{", due " + str(m["due"]) if m.get("due") else ""})')
    if m.get('goal'):
        print(f'goal: {m["goal"]}')
    if m.get('mac_repo'):
        print(f'folder on the Mac: {m["mac_repo"]}')
    print('\nsteps (index: status text):')
    for i, s in enumerate(steps_of(text)[1]):
        print(f'  {i}: [{s["status"]}] {s["text"]}')
        for j, x in enumerate(s['subs']):
            print(f'     {i}.{j}: [{x["status"]}] {x["text"]}')
    secs = [str(s).split('|') for s in (m.get('sections') or [])]
    if secs:
        print('\nboard sections (id: title):')
        for s in secs:
            print(f'  {s[0]}: {s[1] if len(s) > 1 else s[0]}' + (f'  (in {s[3]})' if len(s) > 3 and s[3] else ''))
    links = [str(x) for x in (m.get('links') or [])]
    print(f'\nlinked ({len(links)}):')
    for s in links:
        n = idx.nodes.get(s)
        print(f'  {s:<44} {(n or {}).get("type", "?"):<10} {(n or {}).get("title", "(missing)")}')
    for s in links:
        n = idx.nodes.get(s)
        if n and n['type'] == 'library':
            print(f'\nbook "{n["title"]}" ({s}):')
            for c in n['meta'].get('chapters') or []:
                if isinstance(c, dict):
                    print(f'  {c.get("title")}: {", ".join(c.get("pages") or []) or "-"}')


def cmd_collections(a):
    print('formulary  (formula, definition, theorem, convention, topic)  nodes/formulas, nodes/conventions, nodes/topics')
    print('           (calc: proof, derivation, solution, calc; stuck)      nodes/calcs, nodes/stuck')
    print('terms      (term)                                             nodes/terms')
    print('cheatsheet (snippet, recipe)                                  nodes/snippets, nodes/recipes')


def cmd_topics(a):
    idx = Index(knowledge_dir(a.knowledge))
    for n in sorted((n for n in idx.nodes.values() if n['type'] in ('topic', 'convention')), key=lambda n: (n['type'], n['title'])):
        print(f'{n["slug"]:<32} {n["type"]:<10} {n["title"]}')


def build_card(spec, idx, k):
    kind = str(spec.get('type') or '').strip()
    if kind not in CARD_DIRS:
        raise LoomError(f'type must be one of {", ".join(CARD_DIRS)}')
    title = str(spec.get('title') or '').strip()
    if not title:
        raise LoomError('a card needs a title')
    slug = str(spec.get('slug') or '').strip() or slugify(title)
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', slug):
        raise LoomError(f'bad slug: {slug}')
    if slug in idx.nodes:
        raise LoomError(f'"{slug}" exists already ({idx.nodes[slug]["path"]}): edit it, or give another slug')
    missing = []
    for f in ('topic', 'links', 'derived_from', 'conventions', 'uses', 'proves', 'solved_by', 'parent'):
        for s in spec.get(f) or []:
            if s not in idx.nodes:
                missing.append(f'{f}: {s}')
    if missing and not spec.get('allow_missing'):
        raise LoomError('unknown slugs (find them with `find`, or set "allow_missing": true): ' + '; '.join(missing))
    area = [x for x in spec.get('area') or [] if x in AREAS]
    head = [f'type: {kind}', f'title: {q(title)}']
    if spec.get('title_de'):
        head.append(f'title_de: {q(spec["title_de"])}')
    if kind in ('formula', 'definition', 'theorem', 'convention', 'topic', 'term', 'calc', 'stuck') and area:
        head.append(f'area: {qlist(area)}')
    if kind == 'calc':
        art = str(spec.get('kind') or 'calc')
        if art not in CALC_KINDS:
            raise LoomError(f'a calc has a kind: {", ".join(CALC_KINDS)}')
        head.append(f'kind: {art}')
    if kind == 'topic' and spec.get('order') is not None:
        head.append(f'order: {int(spec["order"])}')
    if kind in ('snippet', 'recipe'):
        head.append(f'group: {q(spec.get("group") or "other")}')
        head.append(f'language: {spec.get("language") or "python"}')
    for f in ('topic', 'aliases', 'problems', 'problems_de', 'tags', 'derived_from', 'conventions', 'links'):
        if spec.get(f):
            head.append(f'{f}: {qlist(spec[f])}')
    # 0.47: what it uses, the statement a proof proves, the Rechnung that solved a Hänger, the topic above a topic
    for f, ok in (('uses', True), ('proves', kind == 'calc'), ('solved_by', kind == 'stuck'), ('parent', kind == 'topic')):
        if spec.get(f):
            if not ok:
                raise LoomError(f'"{f}" belongs to a ' + {'proves': 'calc', 'solved_by': 'stuck', 'parent': 'topic'}[f])
            head.append(f'{f}: {qlist(spec[f])}')
    for f in AI_FIELDS:
        if spec.get(f):
            head.append(f'{f}: {qlist([str(x) for x in spec[f]])}')
    src = sources_block(spec.get('sources'))
    if src:
        head.append(f'sources:{src}')
    head += ['source: claude', 'verified: false', f'created: {q(TODAY)}']
    body = str(spec.get('body') or '').strip()
    if not body:
        raise LoomError('a card needs a body (the text: ::: en / ::: de blocks, formulas in $$ … $$)')
    return slug, f'{CARD_DIRS[kind]}', '---\n' + '\n'.join(head) + '\n---\n\n' + body + '\n'


def cmd_card(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    spec = json.loads(body_arg(a.spec))
    specs = spec if isinstance(spec, list) else [spec]
    made = []
    for s in specs:
        slug, folder, text = build_card(s, idx, k)
        rel = write(k, f'nodes/{folder}/{slug}.md', text)
        idx.nodes[slug] = {'slug': slug, 'path': rel, 'meta': parse_front(text)[0], 'type': s['type'], 'title': s['title']}
        made.append((slug, rel, s))
        print(f'+ {rel}')
    by_project = {}
    for slug, _, s in made:
        if s.get('project'):
            by_project.setdefault((s['project'], s.get('section')), []).append(slug)
    for (proj, section), slugs in by_project.items():
        add_to_project(k, idx, idx.project(proj), slugs, section)
        print(f'~ linked to {proj}: {", ".join(slugs)}')


def cmd_note(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    proj = idx.project(a.project) if a.project != '-' else None
    body = body_arg(a.body).strip()
    now = datetime.datetime.now()
    slug = free_slug(idx, k, f'note-{TODAY}-{slugify(a.title)[:32]}'.rstrip('-'))
    text = '---\n' + '\n'.join(['type: note', f'title: {q(a.title)}', f'at: {q(now.strftime("%Y-%m-%dT%H:%M:%S"))}', f'created: {q(TODAY)}', 'source: claude', 'ai: claude']) + '\n---\n\n' + body + '\n'
    rel = write(k, f'notes/{slug}.md', text)
    print(f'+ {rel}')
    if proj:
        add_to_project(k, idx, proj, [slug], a.section)
        print(f'~ linked to {proj["slug"]}')


def library_of(idx, proj):
    for s in proj['meta'].get('links') or []:
        n = idx.nodes.get(str(s))
        if n and n['type'] == 'library':
            return n
    raise LoomError(f'{proj["slug"]} has no book yet: create one in Loom (Pages › new page) first')


def cmd_page(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    proj = idx.project(a.project)
    lib = library_of(idx, proj)
    lib_slug = lib['slug']
    lib_dir = str(Path(lib['path']).parent.as_posix())
    base = slugify(a.title)
    slug = base if base not in idx.nodes else free_slug(idx, k, f'{lib_slug}-{base}')
    lang = str(lib['meta'].get('lang') or 'en')
    body = body_arg(a.body).strip()
    text = '---\n' + '\n'.join(['type: page', f'title: {q(a.title)}', f'library: {q(lib_slug)}', f'lang: {q(lang)}', f'created: {q(TODAY)}', 'source: claude', 'ai: claude', 'verified: false']) + '\n---\n\n' + body + '\n'
    rel = write(k, f'{lib_dir}/{slug}.md', text)
    lt = read(k, lib['path'])
    chapters = [c for c in (parse_front(lt)[0].get('chapters') or []) if isinstance(c, dict)]
    target = None
    if a.chapter:
        target = next((c for c in chapters if str(c.get('title', '')).lower() == a.chapter.lower()), None) or next((c for c in chapters if a.chapter.lower() in str(c.get('title', '')).lower()), None)
        if target is None:
            target = {'title': a.chapter, 'pages': []}
            chapters.append(target)
    elif chapters:
        target = chapters[-1]
    else:
        target = {'title': 'Pages', 'pages': []}
        chapters.append(target)
    target.setdefault('pages', []).append(slug)
    block = '\n' + '\n'.join(f'  - {json.dumps({"title": c.get("title", ""), "pages": c.get("pages") or []}, ensure_ascii=False, separators=(",", ":"))}' for c in chapters)
    write(k, lib['path'], set_field(lt, 'chapters', block, ('lang', 'title_de', 'title')))
    print(f'+ {rel}  (chapter "{target["title"]}" of {lib_slug})')


def cmd_edit(a):
    k = knowledge_dir(a.knowledge)
    n = Index(k).get(a.slug)
    text = read(k, n['path'])
    head, _ = split_front(text)
    body = body_arg(a.body).strip()
    out = ('---\n' + head + '\n---\n\n' if head is not None else '') + body + '\n'
    if a.mark:
        out = set_field(out, 'ai', 'claude', ('source',))
    write(k, n['path'], out)
    print(f'~ {n["path"]}')


def step_ref(ref):
    m = re.fullmatch(r'(\d+)(?:\.(\d+))?', ref)
    if not m:
        raise LoomError(f'step index like 3 or 3.1: {ref}')
    return int(m.group(1)), (int(m.group(2)) if m.group(2) is not None else None)


def cmd_step(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    proj = idx.project(a.project)
    text = read(k, proj['path'])
    lines, steps = steps_of(text)
    if a.action == 'add':
        txt = ' '.join(a.args).strip()
        if not txt:
            raise LoomError('step text missing')
        mark = STATUS_MARK[a.status]
        if a.sub is not None:
            if a.sub >= len(steps):
                raise LoomError(f'no step {a.sub}')
            s = steps[a.sub]
            at = (s['subs'][-1]['line'] if s['subs'] else s['line']) + 1
            lines.insert(at, f'  - [{mark}] {txt}')
        elif a.before is not None:
            if a.before >= len(steps):
                raise LoomError(f'no step {a.before}')
            lines.insert(steps[a.before]['line'], f'- [{mark}] {txt}')
        elif steps:
            lines.insert(steps[-1]['subs'][-1]['line'] + 1 if steps[-1]['subs'] else steps[-1]['line'] + 1, f'- [{mark}] {txt}')
        else:
            text2 = set_part(text, 'Next', f'- [{mark}] {txt}')
            write(k, proj['path'], text2)
            print(f'~ {proj["path"]}: step added')
            return
    else:
        if not a.args:
            raise LoomError('step index missing')
        i, j = step_ref(a.args[0])
        if i >= len(steps) or (j is not None and j >= len(steps[i]['subs'])):
            raise LoomError(f'no step {a.args[0]}')
        target = steps[i] if j is None else steps[i]['subs'][j]
        indent = '' if j is None else '  '
        if a.action == 'set':
            st = (a.args[1] if len(a.args) > 1 else '').strip()
            if st not in STATUS_MARK:
                raise LoomError(f'status: {", ".join(STATUS_MARK)}')
            lines[target['line']] = f'{indent}- [{STATUS_MARK[st]}] {target["text"]}'
        elif a.action == 'rename':
            txt = ' '.join(a.args[1:]).strip()
            if not txt:
                raise LoomError('new text missing')
            mark = STATUS_MARK[target['status']]
            lines[target['line']] = f'{indent}- [{mark}] {txt}'
        else:
            raise LoomError('step add | set | rename')
    write(k, proj['path'], '\n'.join(lines))
    print(f'~ {proj["path"]}: step {a.action}')


def cmd_link(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    proj = idx.project(a.project)
    slugs = []
    for s in a.slugs:
        slugs.append(idx.get(s)['slug'])
    add_to_project(k, idx, proj, slugs, a.section)
    print(f'~ {proj["path"]}: linked {", ".join(slugs)}')


def cmd_source(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    proj = idx.project(a.project)
    url = a.url.strip().replace('(', '%28').replace(')', '%29')
    if not re.fullmatch(r'https?://\S+', url):
        raise LoomError('the link must start with https:// or http://')
    text = read(k, proj['path'])
    lines, at, end = part(text, 'Links')
    cur = '\n'.join(lines[at + 1:end]).strip() if at >= 0 else ''
    title = re.sub(r'[\[\]]', '', a.title).strip() or url
    write(k, proj['path'], set_part(text, 'Links', (cur + '\n' if cur else '') + f'- [{title}]({url})'))
    print(f'~ {proj["path"]}: source added')


def proposal_problems(items, idx):
    if not isinstance(items, list) or not items:
        return ['no proposals']
    out = []
    for i, p in enumerate(items, 1):
        kind = p.get('kind') if isinstance(p, dict) else None
        if kind not in PROPOSALS:
            out.append(f'{i}: kind must be one of {", ".join(PROPOSALS)}')
            continue
        out += [f'{i} ({kind}): "{f}" is missing' for f in PROPOSALS[kind] if not p.get(f)]
        for f in ('links', 'derived_from', 'uses', 'proves', 'cards'):
            out += [f'{i} ({kind}): {f}: unknown "{s}"' for s in p.get(f) or [] if s not in idx.nodes]
        for f in ('topic', 'target'):
            if p.get(f) and p[f] not in idx.nodes:
                out.append(f'{i} ({kind}): {f}: unknown "{p[f]}"')
        if kind == 'works':
            works = p.get('works')
            if not str(p.get('text') or '').strip() and not (isinstance(works, list) and works):
                out.append(f'{i} (works): "works" (a list) or "text" (BibTeX, DOIs, lines) is missing')
            for w in works if isinstance(works, list) else []:
                if not isinstance(w, dict) or not (w.get('title') or w.get('doi') or w.get('arxiv')):
                    out.append(f'{i} (works): each work needs a title, a doi or an arxiv number')
        if kind in ('card', 'calc'):
            for f in ('text', 'text_de'):
                if str(p.get(f) or '').count('$$') % 2:
                    out.append(f'{i} ({kind}): a formula in {f} is not closed ($$)')
        if kind == 'card':
            if p.get('type') not in ('formula', 'definition', 'theorem', 'term'):
                out.append(f'{i} (card): type must be formula, definition, theorem or term')
            if not p.get('title_de') or not p.get('text_de'):
                out.append(f'{i} (card): title_de and text_de are missing')
            for f in ('problems', 'problems_de'):
                if len(p.get(f) or []) < 4:
                    out.append(f'{i} (card): at least 4 {f}')
    return out


def cmd_sources(a):
    """A .bib file or a list of works as one proposal: Loom looks them up and ENTE ticks which ones to keep."""
    text = body_arg(a.list).strip()
    if not text:
        raise LoomError('the list is empty')
    if '\n' not in text and re.search(r'\.(bib|bbl|tex|txt)$', text, re.I):
        raise LoomError(f'no such file: {text}')
    if len(text) > 200000:
        raise LoomError('the list is too long (200 000 characters at most): split it')
    a.spec = json.dumps({'kind': 'works', 'title': a.title, 'text': text})
    cmd_propose(a)


def cmd_propose(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    spec = json.loads(body_arg(a.spec))
    items = spec if isinstance(spec, list) else [spec]
    project = '' if a.project == '-' else idx.project(a.project)['slug']
    problems = proposal_problems(items, idx)
    if problems:
        raise LoomError('not written: ' + '; '.join(problems))
    now = datetime.datetime.now()
    name = f'proposals/{now:%Y%m%d-%H%M%S}-{hashlib.sha1(json.dumps(items).encode()).hexdigest()[:6]}.json'
    write(k, name, json.dumps({'at': f'{now:%Y-%m-%d %H:%M}', 'from': a.origin[:80], 'project': project, 'proposals': items}, ensure_ascii=False, indent=1))
    print(f'+ {name}: {len(items)} proposal(s); nothing is made until ENTE accepts them in Loom (Heute)')


def changed_files(k):
    out = git(k, 'status', '--porcelain=v1', '--untracked-files=all', check=False)
    files = []
    for line in out.splitlines():
        p = line[3:].strip().strip('"')
        if ' -> ' in p:
            p = p.split(' -> ')[1]
        if p.startswith(WRITABLE) and p.endswith('.json' if p.startswith('proposals/') else '.md'):
            files.append(p)
    return files


def check_file(k, idx, rel):
    problems = []
    try:
        text = read(k, rel)
    except OSError:
        return []   # deleted
    if rel.startswith('proposals/'):
        try:
            return [f'{rel}: {x}' for x in proposal_problems(json.loads(text).get('proposals'), idx)]
        except (ValueError, AttributeError) as e:
            return [f'{rel}: not readable: {e}']
    head, body = split_front(text)
    if head is None:
        return [f'{rel}: no front matter']
    meta, _ = parse_front(text)
    kind = str(meta.get('type') or '')
    if not kind:
        problems.append(f'{rel}: no type')
    if not meta.get('title'):
        problems.append(f'{rel}: no title')
    for f in ('topic', 'links', 'derived_from', 'conventions', 'aliases', 'problems', 'problems_de', 'tags'):
        if f in meta and not isinstance(meta[f], list):
            problems.append(f'{rel}: {f} must be a list like ["a", "b"]')
    for f in ('topic', 'derived_from', 'conventions'):
        for s in meta.get(f) or []:
            if isinstance(meta.get(f), list) and str(s) not in idx.nodes:
                problems.append(f'{rel}: {f} → unknown "{s}"')
    if kind in CARD_DIRS and meta.get('source') == 'claude' and meta.get('verified') is True:
        last = git(k, 'log', '-1', '--format=%H', '--', rel, check=False).strip()
        if not last:
            problems.append(f'{rel}: a new card from Claude must be verified: false')
    if body.count('$$') % 2:
        problems.append(f'{rel}: an odd number of $$ (a display formula is not closed)')
    if len(re.findall(r'^::: ?\w+\s*$', body, re.M)) != len(re.findall(r'^:::\s*$', body, re.M)):
        problems.append(f'{rel}: ::: blocks are not closed')
    if re.search(r'^<{7} ', text, re.M) and re.search(r'^>{7} ', text, re.M):
        problems.append(f'{rel}: git conflict marks (<<<<<<< … >>>>>>>) from a merge are still in the file')
    if kind == 'project':
        lines, at, end = part(text, 'Next')
        for i in range(at + 1, end) if at >= 0 else []:
            l = lines[i]
            if re.match(r'^\s*- \[[^\]]*\]\s', l) and not (STEP_LINE.match(l) or SUB_LINE.match(l)):
                problems.append(f'{rel}: line {i + 1} is not a step: {l[:40]}')
    return problems


def cmd_check(a):
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    files = a.paths or [f for f in touched(k) if f in set(changed_files(k))] or changed_files(k)
    problems = [p for f in files for p in check_file(k, idx, f)]
    for p in problems:
        print(f'! {p}')
    print(f'{len(files)} file(s) checked, {len(problems)} problem(s)')
    if problems:
        sys.exit(1)


def cmd_commit(a):
    """Commits only what loom.py wrote; other changes in the folder (yours) stay as they are, and are named."""
    k = knowledge_dir(a.knowledge)
    idx = Index(k)
    changed = set(changed_files(k))
    entries = [e for e in touched_entries(k) if e['rel'] in changed]
    files, foreign, edited = [], [], []
    for e in entries:
        if e['session'] != SESSION and not a.all:
            foreign.append(e['rel'])
        elif e['sha'] and e['sha'] != file_sha(k / e['rel']):
            edited.append(e['rel'])
        else:
            files.append(e['rel'])
    files = list(dict.fromkeys(files))
    foreign = sorted(set(foreign) - set(files))
    edited = sorted(set(edited) - set(files))
    others = sorted(changed - set(files) - set(foreign) - set(edited))
    if foreign:
        print('not included (written by another loom.py session; commit there, or here with --all): ' + ', '.join(foreign))
    if edited:
        print('not included (changed after loom.py wrote it): ' + ', '.join(edited))
    if others:
        print('not included (changed before, not by loom.py): ' + ', '.join(others))
    if not files:
        print('nothing of loom.py to commit')
        return
    if not can_delete_in_git(k):
        raise LoomError('git could not remove its lock files in this folder and would block the repo. '
                        'In a Claude chat: allow deleting files in the Knowledge folder, then commit again.')
    problems = [p for f in files for p in check_file(k, idx, f)]
    if problems:
        for p in problems:
            print(f'! {p}')
        raise LoomError('fix these first (loom.py check)')
    git(k, 'add', '--', *files)
    msg = f'{a.message.strip()}\n\nLoom-Update: {a.message.strip()}\nLoom-Source: {a.source}'
    who = []
    if not git(k, 'config', 'user.email', check=False).strip():
        # a machine without a git identity (e.g. the VM of a Claude chat): commit as the repo's last author
        name, mail = (git(k, 'log', '-1', '--format=%an%n%ae', check=False).strip().split('\n') + ['Loom', 'loom@localhost'])[:2]
        who = ['-c', f'user.name={name or "Loom"}', '-c', f'user.email={mail or "loom@localhost"}']
    r = subprocess.run(['git', '-C', str(k), *who, 'commit', '-q', '-m', msg, '--', *files], capture_output=True, text=True)
    if r.returncode != 0:
        raise LoomError(f'git commit: {r.stderr.strip()[:400]}')
    still = set(changed_files(k))
    save_touched(k, [e for e in touched_entries(k) if e['rel'] not in files and e['rel'] in still])
    print(git(k, 'log', '-1', '--stat', '--format=%h %s').rstrip())
    print('\nnot pushed: push the Knowledge repo yourself (git -C', str(k), 'push), then Sync in Loom.')


def main(argv=None):
    ap = argparse.ArgumentParser(prog='loom.py', description='Work with your Loom knowledge (cards, notes, pages, steps).')
    ap.add_argument('--knowledge', help='the knowledge folder (default: $LOOM_KNOWLEDGE, ~/Knowledge, ~/mnt/Knowledge)')
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('status').set_defaults(fn=cmd_status)
    sub.add_parser('pull').set_defaults(fn=cmd_pull)
    p = sub.add_parser('find'); p.add_argument('query', nargs='+'); p.add_argument('--type'); p.add_argument('--limit', type=int, default=20); p.set_defaults(fn=cmd_find)
    p = sub.add_parser('show'); p.add_argument('slug'); p.set_defaults(fn=cmd_show)
    sub.add_parser('projects').set_defaults(fn=cmd_projects)
    p = sub.add_parser('project'); p.add_argument('slug'); p.set_defaults(fn=cmd_project)
    sub.add_parser('collections').set_defaults(fn=cmd_collections)
    sub.add_parser('topics').set_defaults(fn=cmd_topics)
    p = sub.add_parser('card'); p.add_argument('spec', help='JSON file, JSON text or - for stdin (one card or a list)'); p.set_defaults(fn=cmd_card)
    p = sub.add_parser('note'); p.add_argument('project', help='project slug, or - for none'); p.add_argument('--title', required=True); p.add_argument('--body', default=''); p.add_argument('--section'); p.set_defaults(fn=cmd_note)
    p = sub.add_parser('page'); p.add_argument('project'); p.add_argument('--title', required=True); p.add_argument('--body', default=''); p.add_argument('--chapter'); p.set_defaults(fn=cmd_page)
    p = sub.add_parser('edit'); p.add_argument('slug'); p.add_argument('--body', required=True); p.add_argument('--mark', action='store_true', help='also mark it ai: claude'); p.set_defaults(fn=cmd_edit)
    p = sub.add_parser('step'); p.add_argument('project'); p.add_argument('action', choices=['add', 'set', 'rename']); p.add_argument('args', nargs='*')
    p.add_argument('--sub', type=int, help='add as a sub-step of step N'); p.add_argument('--before', type=int, help='add in front of step N'); p.add_argument('--status', default='open', choices=list(STATUS_MARK)); p.set_defaults(fn=cmd_step)
    p = sub.add_parser('link'); p.add_argument('project'); p.add_argument('slugs', nargs='+'); p.add_argument('--section'); p.set_defaults(fn=cmd_link)
    p = sub.add_parser('source'); p.add_argument('project'); p.add_argument('title'); p.add_argument('url'); p.set_defaults(fn=cmd_source)
    p = sub.add_parser('propose'); p.add_argument('project', help='project slug, or - for none'); p.add_argument('spec', help='JSON file, JSON text or - for stdin (one proposal or a list)'); p.add_argument('--from', dest='origin', default='', help='what the chat was about, a few words'); p.set_defaults(fn=cmd_propose)
    p = sub.add_parser('sources'); p.add_argument('project', help='project slug, or - for none'); p.add_argument('list', help='.bib file, a list (DOI, arXiv number or "author, title" per line) or - for stdin'); p.add_argument('--title', default=''); p.add_argument('--from', dest='origin', default='', help='what the chat was about, a few words'); p.set_defaults(fn=cmd_sources)
    p = sub.add_parser('check'); p.add_argument('paths', nargs='*'); p.set_defaults(fn=cmd_check)
    p = sub.add_parser('commit'); p.add_argument('message'); p.add_argument('--source', default='claude')
    p.add_argument('--all', action='store_true', help="also what other loom.py sessions wrote (still only loom.py's files)"); p.set_defaults(fn=cmd_commit)
    a = ap.parse_args(argv)
    try:
        a.fn(a)
    except LoomError as e:
        print(f'loom: {e}', file=sys.stderr)
        sys.exit(2)


if __name__ == '__main__':
    main()
