#!/usr/bin/env node
// Edition check (POS-1940): is this one Daily edition, as committed, fit to push?
// Three questions and nothing about the rest of the town. It reads the commit at
// HEAD against the last fetched main. It never fetches, merges, commits or pushes,
// and writes nothing in the repository: the page is rendered in a temporary folder.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAPER = 'TOWN_BULLETIN/ferrys-daily.md';
const PAGE = 'TOWN_BULLETIN/ferrys-daily.html';
const LOOPS = 'MEEPS/postmaster/memory/open-loops.md';
const RENDERER = 'tools/board-html.mjs';
const MAIN = 'refs/remotes/origin/main';

const usage = `Usage: node MEEPS/postmaster/tools/edition-check.mjs --repo PATH
  --paper ${PAPER}
  --page ${PAGE}
  [--diary MEEPS/postmaster/memory/daily/YYYY-MM-DD.md]
  [--loops ${LOOPS}]
  [--posting TOWN_BULLETIN/NAME.md]...

Run it after the edition is committed, and again after every merge of main.
Name every file this edition changes, and no other. Three checks, one line each:
  page   the committed page is what the renderer makes from the committed paper
  links  every link in the paper to a file in the town leads to one; web links
         are counted, not opened
  files  what a push of this commit would add to the last fetched main is
         exactly the named files
Exit 0: all three passed, and the last line is the push to make: that commit by
its sha, never a branch that may have moved. Exit 1: a check failed; its line says why.
Exit 2: a check could not be made, or a name was refused. Only 0 is a pass.
`;

// A name can only be one of these, so naming a file never excuses changing it.
const SHAPES = {
  paper: (p) => p === PAPER,
  page: (p) => p === PAGE,
  diary: (p) => /^MEEPS\/postmaster\/memory\/daily\/\d{4}-\d{2}-\d{2}\.md$/.test(p),
  loops: (p) => p === LOOPS,
  posting: (p) => /^TOWN_BULLETIN\/.+\.md$/.test(p) && p !== PAPER && posix.normalize(p) === p,
};

export function parseArgs(argv) {
  let repo;
  const named = [], seen = new Set();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, ''), value = argv[i + 1];
    if (!argv[i].startsWith('--') || !(key === 'repo' || Object.hasOwn(SHAPES, key))) throw new Error(`unknown argument ${argv[i]}`);
    if (!value || value.startsWith('--')) throw new Error(`--${key} needs a value`);
    if (seen.has(key) && key !== 'posting') throw new Error(`--${key} is given twice`);
    seen.add(key);
    if (key === 'repo') { repo = value; continue; }
    if (!SHAPES[key](value)) throw new Error(`${value} cannot be named as --${key}`);
    if (named.includes(value)) throw new Error(`${value} is named twice`);
    named.push(value);
  }
  for (const key of ['repo', 'paper', 'page']) if (!seen.has(key)) throw new Error(`--${key} is missing`);
  return { repo, named };
}

function reader(repo) {
  // A push sends the original commits, so a git replace ref must not stand in for one here.
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  const git = (args, { input } = {}) => {
    const r = spawnSync('git', ['-C', repo, ...args], { input, env, windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: 60000 });
    if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.error?.message ?? r.stderr.toString().trim()}`);
    return r;
  };
  return {
    git,
    text: (...args) => git(args).stdout.toString().trim(),
    paths: (args, options) => git(args, options).stdout.toString().split('\0').filter(Boolean),
    blob: (commit, path) => git(['cat-file', 'blob', `${commit}:${path}`]).stdout,
  };
}

// The town's own renderer, as committed, run on the committed paper.
function render(repo, head) {
  const dir = mkdtempSync(join(tmpdir(), 'postmark-edition-'));
  try {
    for (const path of [RENDERER, PAPER]) {
      mkdirSync(join(dir, posix.dirname(path)), { recursive: true });
      writeFileSync(join(dir, path), repo.blob(head, path));
    }
    const r = spawnSync(process.execPath, [join(dir, RENDERER)], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (r.error || r.status !== 0) throw new Error(`the renderer failed: ${r.error?.message ?? r.stderr.trim()}`);
    return readFileSync(join(dir, PAGE));
  } finally {
    // A folder Windows will not release yet must not change the answer.
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left in the temp folder */ }
  }
}

const list = (items) => items.slice(0, 10).join(', ') + (items.length > 10 ? ` and ${items.length - 10} more` : '');
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function checkPage(repo, head, rendered) {
  const bytes = (b) => b.toString('latin1').replace(/\r\n/g, '\n');
  return bytes(repo.blob(head, PAGE)) === bytes(rendered())
    ? [true, `${PAGE} is what the renderer makes from ${PAPER}`]
    : [false, `${PAGE} is not what the renderer makes from ${PAPER}; run node ${RENDERER} and commit the page`];
}

// The repository path a link leads to; null for the web; undefined for nowhere.
export function linkTarget(href) {
  const own = /^https:\/\/github\.com\/postmark-town\/postmark\/(?:blob|tree)\/main\/(.*)$/.exec(href);
  if (!own && /^(https?|mailto):/i.test(href)) return null;
  let path = (own ? own[1] : href).replace(/[?#].*$/, '');
  try { path = decodeURIComponent(path); } catch { /* a malformed escape is looked up as written */ }
  if (path.startsWith('/')) return undefined;
  if (!own) path = path ? posix.join(posix.dirname(PAPER), path) : PAPER;
  path = posix.normalize(path);
  return path === '..' || path.startsWith('../') ? undefined : path;
}

function checkLinks(repo, head, rendered) {
  // Read from the rendered page, so a link is exactly what a reader can click.
  const page = rendered().toString('utf8');
  const hrefs = [...page.matchAll(/<a href="([^"]*)"/g)]
    .map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim());
  // A renderer that starts writing links another way must stop this check, not empty it.
  const written = /\[[^\]]+\]\([^)]+\)/.test(repo.blob(head, PAPER).toString('utf8').replace(/`[^`]+`/g, ''));
  if ([...page.matchAll(/<a\b/gi)].length !== hrefs.length || (written && !hrefs.length)) throw new Error('the rendered page has links this check cannot read');
  const links = hrefs.map((href) => ({ href, path: linkTarget(href) }));
  const town = links.filter((l) => l.path !== null), dead = town.filter((l) => l.path === undefined);
  const known = town.filter((l) => l.path !== undefined);
  if (known.length) {
    const input = known.map((l) => `${head}:${l.path.replace(/^\.?\/?$|\/$/, '')}\n`).join('');
    const answers = repo.git(['cat-file', '--batch-check=%(objecttype)'], { input }).stdout.toString().trimEnd().split('\n');
    if (answers.length !== known.length) throw new Error('git answered for a different number of links');
    known.forEach((l, i) => { if (!(answers[i] === 'tree' || (answers[i] === 'blob' && !l.path.endsWith('/')))) dead.push(l); });
  }
  const web = links.length - town.length, rest = web ? `; ${count(web, 'web link')} not opened` : '';
  return dead.length
    ? [false, `${dead.length} of ${count(town.length, 'link')} to the town's own files lead nowhere: ${list(dead.map((l) => l.href))}${rest}`]
    : [true, `${count(town.length, 'link')} to the town's own files, all found${rest}`];
}

function checkFiles(repo, head, base, named) {
  const short = base.slice(0, 10);
  if (repo.text('rev-list', '-n', '1', `${head}..${base}`)) return [false, `the last fetched main (${short}) is not in this commit; merge it in first`];
  const net = repo.paths(['diff-tree', '-r', '-z', '--no-renames', '--ignore-submodules=none', '--name-only', base, head]);
  // A push sends commits, so a change that a later commit takes back still counts.
  // For a merge, -c gives only what differs from every parent, never what main brought.
  const input = repo.text('rev-list', `${base}..${head}`);
  const sent = input ? repo.paths(['diff-tree', '--stdin', '--root', '-r', '-c', '-z', '--no-renames', '--ignore-submodules=none', '--name-only', '--no-commit-id'], { input: `${input}\n` }) : [];
  const out = [...new Set([...net, ...sent])].sort();
  const problems = [], say = (paths, what) => { if (paths.length) problems.push(`${what}: ${list(paths)}`); };
  say(out.filter((p) => !named.includes(p)), 'would go out, but not named');
  say(named.filter((p) => !net.includes(p)), 'named, but no change to it would go out');
  const ordinary = repo.paths(['ls-tree', '--full-tree', '-z', head, '--', ...named]).filter((e) => e.startsWith('100644 blob ')).map((e) => e.slice(e.indexOf('\t') + 1));
  say(named.filter((p) => net.includes(p) && !ordinary.includes(p)), 'removed, or no longer an ordinary file');
  // status, not diff: diff rewrites a stale index even when GIT_OPTIONAL_LOCKS is 0.
  say(repo.paths(['status', '--porcelain', '-z', '--untracked-files=no', '--no-renames', '--', ...named.map((p) => `:(top,literal)${p}`)]).map((e) => e.slice(3)), 'edited since the commit');
  return problems.length ? [false, problems.join('; ')] : [true, `${count(out.length, 'file')} would go out on top of main at ${short}, all named`];
}

export function checkEdition({ repo: path, named }) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error('--repo is not a folder');
  const repo = reader(realpathSync(resolve(path)));
  if (repo.text('rev-parse', '--show-cdup')) throw new Error('--repo is not the top of the repository');
  const head = repo.text('rev-parse', '--verify', 'HEAD^{commit}'), base = repo.text('rev-parse', '--verify', `${MAIN}^{commit}`);
  let page;
  const rendered = () => (page ??= render(repo, head));
  const checks = [
    ['page', () => checkPage(repo, head, rendered)],
    ['links', () => checkLinks(repo, head, rendered)],
    ['files', () => checkFiles(repo, head, base, named)],
  ].map(([name, check]) => {
    try { const [ok, line] = check(); return { name, verdict: ok ? 'PASS' : 'FAIL', line }; }
    catch (error) { return { name, verdict: 'UNCHECKED', line: error.message.replace(/\s+/g, ' ') }; }
  });
  const has = (verdict) => checks.some((c) => c.verdict === verdict);
  return { head, checks, exitCode: has('UNCHECKED') ? 2 : has('FAIL') ? 1 : 0 };
}

const ENDINGS = ['PASSED', 'FAILED', 'NOT COMPLETED'];

function main(argv) {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) { process.stdout.write(usage); return; }
  const { head, checks, exitCode } = checkEdition(parseArgs(argv));
  for (const c of checks) console.log(`${c.verdict} ${c.name}: ${c.line}`);
  console.log(`EDITION CHECK ${ENDINGS[exitCode]} for commit ${head}`);
  if (exitCode === 0) console.log(`PUSH EXACTLY THIS: git push origin ${head}:main`);
  process.exitCode = exitCode;
}

// Real paths on both sides: started through a junction, the two spellings differ, and nothing would run.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`edition-check: ${error.message}; nothing was checked`); process.exitCode = 2; }
}
