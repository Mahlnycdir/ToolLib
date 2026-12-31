// Builds vendor/nlab/pages.txt: the names of all pages of the nLab with their numbers. Loom reads the pages from the
// copy the nLab publishes itself; its folders are called by number, so a name needs this list. See README.md here.
//   node build.mjs <nlab-content-html> <nlab-content> <pages.txt>
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [html, source, out] = process.argv.slice(2);
if (!out) { console.error('node build.mjs <nlab-content-html> <nlab-content> <pages.txt>'); process.exit(1); }
const flat = (s) => s.replace(/\s+/g, ' ').trim();

// pages/<last digit>/<the one before>/<…>/<…>/<number>/
const folders = (root) => {
  let dirs = [join(root, 'pages')];
  for (let i = 0; i < 5; i++) dirs = dirs.flatMap((d) => readdirSync(d).map((x) => join(d, x)));
  return dirs;
};
const names = new Map();
for (const d of folders(html)) names.set(Number(d.split('/').pop()), flat(readFileSync(join(d, 'name'), 'utf8')));
const own = new Set(names.values());
const others = new Map();
const taken = new Set();
// two pages can claim a name: old versions and the pages about the wiki itself come last, then the older page wins
const id = (d) => Number(d.split('/').pop());
const late = (d) => (/ > history$|^\d{4} \w+ changes$|^(HowTo|FAQ|Sandbox)$/.test(names.get(id(d)) || '') ? 1 : 0);
for (const d of folders(source).sort((a, b) => late(a) - late(b) || id(a) - id(b))) {
  // examples of how to write a redirect are none
  const text = readFileSync(join(d, 'content.md'), 'utf8').replace(/<nowiki>[\s\S]*?<\/nowiki>/g, '').replace(/`[^`\n]*`/g, '');
  const list = [...text.matchAll(/\[\[!redirects\s+([^\]|]*?)\s*\]\]/g)].map((m) => flat(m[1])).filter((x) => x && !own.has(x) && !taken.has(x));
  for (const x of list) taken.add(x);
  others.set(id(d), [...new Set(list)]);
}
const at = execFileSync('git', ['-C', html, 'log', '-1', '--format=%cs'], { encoding: 'utf8' }).trim();
const lines = [...names].sort((a, b) => a[0] - b[0]).map(([id, name]) => [id, name, ...(others.get(id) || [])].join('\t'));
writeFileSync(out, `# Pages of the nLab (https://ncatlab.org), from github.com/ncatlab/nlab-content-html and nlab-content, ${at}: number, name, other names\n${lines.join('\n')}\n`);
console.log(`${lines.length} pages, ${taken.size} other names, state ${at}. Set NLAB_AT in app/services/nlab.js to '${at}'.`);
