import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { linkTarget } from './edition-check.mjs';

// Scope, from Rei on POS-1940 (27 December 2026): "Check that the rendered page matches its Markdown source,
// the edition's own link targets resolve, and the outgoing change contains only the explicitly named files".
// Every town here is invented. Only the renderer is the real one, copied from this checkout.
const cli = fileURLToPath(new URL('./edition-check.mjs', import.meta.url));
const renderer = resolve(dirname(cli), '../../../tools/board-html.mjs');
const PAPER = 'TOWN_BULLETIN/ferrys-daily.md', PAGE = 'TOWN_BULLETIN/ferrys-daily.html';
const DIARY = 'MEEPS/postmaster/memory/daily/2026-01-02.md', LOOPS = 'MEEPS/postmaster/memory/open-loops.md';
const POSTING = 'TOWN_BULLETIN/marketplace.md', LEDGER = 'WHITE_PAGES/mail-ledger.md';
const EDITION = ['--paper', PAPER, '--page', PAGE, '--diary', DIARY, '--loops', LOOPS];

let root, env, template, serial = 0;

const put = (repo, path, text) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
const get = (repo, path) => readFileSync(join(repo, path), 'utf8');
function git(repo, ...args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env, windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function commit(repo, message, ...paths) { git(repo, 'add', '--', ...paths); git(repo, 'commit', '-q', '-m', message); return git(repo, 'rev-parse', 'HEAD'); }
function render(repo) {
  const r = spawnSync(process.execPath, [join(repo, 'tools/board-html.mjs')], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
}
const paper = (body = 'See [the board](marketplace.md) and [the mail](../MAIL.md), or [the calendar](https://town.invalid/calendar/).') => `# Crossing 2\n\n*Friday.*\n\n${body}\n`;

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'edition-check-test-')));
  writeFileSync(join(root, 'gitconfig'), '[user]\n\tname = Fixture\n\temail = fixture@town.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
  // The check leaves its folder in the system's temporary place; here that place is inside this test's own.
  const temp = join(root, 'temp'); mkdirSync(temp);
  env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), TMPDIR: temp, TEMP: temp, TMP: temp };
  template = join(root, 'template');
  put(template, 'tools/board-html.mjs', readFileSync(renderer));
  put(template, 'MAIL.md', '# Mail\n');
  put(template, 'TOWN-RULES.md', '# Rules\n');
  put(template, LEDGER, 'line 1\n');
  put(template, 'WHITE_PAGES/INDEX.md', '| alice |\n');
  put(template, 'WHITE_PAGES/alice/HOME.md', 'home\n');
  put(template, POSTING, '# Board\n\nAn [old dead link](long-gone.md).\n');
  put(template, 'MEEPS/postmaster/memory/daily/2026-01-01.md', 'yesterday\n');
  put(template, LOOPS, 'loops one\n');
  put(template, PAPER, '# Crossing 1\n\nOld news.\n');
  render(template);
  git(template, 'init', '-q');
  commit(template, 'the town', '.');
  git(template, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

function town() { const repo = join(root, `town-${++serial}`); cpSync(template, repo, { recursive: true }); return repo; }
/** An edition written, rendered and committed as Ferry does it; `more` changes the working files first. */
function edition(body, more = () => {}) {
  const repo = town();
  put(repo, PAPER, paper(body)); render(repo);
  put(repo, DIARY, 'today\n'); put(repo, LOOPS, 'loops two\n');
  more(repo);
  commit(repo, 'the edition', '.');
  return repo;
}
/** Main moves by other people's hands: a commit on top of the last fetched main, and the fetch that brings it. */
function mainMoves(repo, changes) {
  const branch = git(repo, 'symbolic-ref', '--short', 'HEAD');
  git(repo, 'checkout', '-q', '--detach', 'refs/remotes/origin/main');
  for (const [path, text] of Object.entries(changes)) put(repo, path, text);
  commit(repo, 'other people', '.');
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(repo, 'checkout', '-q', branch);
}
function check(repo, names = EDITION, options = {}) {
  const r = spawnSync(process.execPath, [cli, '--repo', repo, ...names], { encoding: 'utf8', env, windowsHide: true, ...options });
  const lines = Object.fromEntries([...r.stdout.matchAll(/^(PASS|FAIL|UNCHECKED) (\w+): (.*)$/gm)].map((m) => [m[2], { verdict: m[1], line: m[3] }]));
  return { ...r, lines, verdicts: ['page', 'links', 'files'].map((n) => lines[n]?.verdict).join(' ') };
}
/** The whole verdict map, so a break reddens its own check and no other. */
function expect(repo, verdicts, status, names) {
  const r = check(repo, names);
  assert.equal(r.verdicts, verdicts, r.stdout + r.stderr); assert.equal(r.status, status, r.stdout + r.stderr);
  assert.equal(/PUSH EXACTLY THIS/.test(r.stdout), status === 0, 'only a pass says what to push');
  return r;
}
function snapshot(dir) {
  const all = {};
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) {
    const path = join(e.parentPath, e.name); all[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return all;
}

test('a sound edition passes: one line per check, exit 0, the commit named, and nothing written but its own temporary folder', () => {
  const repo = edition(); utimesSync(join(repo, PAPER), 1, 1); // a stale index, which git would otherwise rewrite
  const was = snapshot(root), r = expect(repo, 'PASS PASS PASS', 0), now = snapshot(root);
  const added = Object.keys(now).filter((p) => !Object.hasOwn(was, p)), kept = readdirSync(env.TEMP);
  assert.equal(kept.length, 1); assert.match(kept[0], /^postmark-edition-/);
  assert.deepEqual(added.sort(), ['tools/board-html.mjs', PAPER, PAGE].map((p) => join(env.TEMP, kept[0], p)).sort(), 'the renderer, one paper and one page, and they stay');
  for (const p of added) delete now[p];
  assert.deepEqual(now, was, 'nothing in the clone, or anywhere else here, was written, changed or removed');
  assert.equal(r.stdout.trimEnd().split('\n').length, 5);
  assert.match(r.lines.links.line, /^2 links to the town's own files, all found; 1 web link not opened$/);
  assert.match(r.lines.files.line, /^4 files would go out/);
  const head = git(repo, 'rev-parse', 'HEAD');
  assert.ok(r.stdout.endsWith(`EDITION CHECK PASSED for commit ${head}\nPUSH EXACTLY THIS: git push origin ${head}:main\n`));
  assert.doesNotMatch(r.stdout, /mail|stamp|ledger|registry|whole town/i, 'the output claims nothing about the rest of the town');
});
test('the push it prints sends the commit it checked, not a branch that has moved', () => {
  const repo = edition(), origin = join(root, 'origin.git'), checked = git(repo, 'rev-parse', 'HEAD');
  git(root, 'init', '-q', '--bare', origin); git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'refs/remotes/origin/main:refs/heads/main');
  put(repo, LEDGER, 'line 1\nline 2\n'); commit(repo, 'the branch moves on', LEDGER); git(repo, 'checkout', '-q', '--detach', checked);
  const push = /^PUSH EXACTLY THIS: git (.*)$/m.exec(expect(repo, 'PASS PASS PASS', 0).stdout)[1];
  git(repo, ...push.split(' '));
  assert.equal(git(origin, 'rev-parse', 'refs/heads/main'), checked); assert.notEqual(git(repo, 'rev-parse', 'refs/heads/main'), checked);
});
test('started through a junction or a symlink it still checks: a bad edition is not a silent exit 0', () => {
  // The link leads to a copy in this test's own folder, so cleaning up can never reach the checkout.
  const real = join(root, 'real-tools'), linked = join(root, 'linked-tools');
  cpSync(cli, join(real, 'edition-check.mjs')); symlinkSync(real, linked, 'junction');
  const repo = edition('A [bad one](no-such-page.md).', (r) => put(r, LEDGER, 'line 1\nline 2\n'));
  const r = spawnSync(process.execPath, [join(linked, 'edition-check.mjs'), '--repo', repo, ...EDITION], { encoding: 'utf8', env, windowsHide: true });
  assert.equal(r.status, 1, 'exit code'); assert.match(r.stdout, /^FAIL links: .*no-such-page\.md$/m); assert.match(r.stdout, /^FAIL files: .*mail-ledger\.md$/m);
});

// --- page ---
test('page: rendered from an older paper fails; rendering again passes', () => {
  const repo = edition(undefined, (r) => put(r, PAPER, paper('A line added after rendering.')));
  assert.match(expect(repo, 'FAIL PASS PASS', 1).lines.page.line, /is not what the renderer makes/);
  render(repo); commit(repo, 'render again', PAGE);
  expect(repo, 'PASS PASS PASS', 0);
});
test('page: a page edited by hand fails', () => {
  expect(edition(undefined, (r) => put(r, PAGE, get(r, PAGE).replace('Friday', 'Saturday'))), 'FAIL PASS PASS', 1);
});
test('page: main brings a new renderer, so the page must be rendered again', () => {
  const repo = edition();
  mainMoves(repo, { 'tools/board-html.mjs': get(repo, 'tools/board-html.mjs').replace('<!doctype html>', '<!DOCTYPE html>') });
  git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  expect(repo, 'FAIL PASS PASS', 1);
  render(repo); commit(repo, 'render again', PAGE);
  expect(repo, 'PASS PASS PASS', 0);
});
test('page: a renderer that breaks is a check not made, never a pass', () => {
  const repo = edition();
  mainMoves(repo, { 'tools/board-html.mjs': 'throw new Error("broken renderer");\n' });
  git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  const r = expect(repo, 'UNCHECKED UNCHECKED PASS', 2);
  assert.match(r.lines.page.line, /broken renderer/); assert.match(r.stdout, /EDITION CHECK NOT COMPLETED/);
});

// --- links ---
test('links: a dead link in the edition fails and is named; dead links elsewhere in the town do not', () => {
  const r = expect(edition('A [good one](marketplace.md) and a [bad one](no-such-page.md).'), 'PASS FAIL PASS', 1);
  assert.match(r.lines.links.line, /^1 of 2 links to the town's own files lead nowhere: no-such-page\.md$/);
  const repo = edition(); mainMoves(repo, { 'WHITE_PAGES/alice/HOME.md': 'A [dead link](nowhere.md)\n' });
  git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  assert.match(get(repo, 'WHITE_PAGES/alice/HOME.md') + get(repo, POSTING), /nowhere\.md[\s\S]*long-gone\.md/);
  expect(repo, 'PASS PASS PASS', 0);
});
test('links: a target present on disk but not in the commit is dead', () => {
  const repo = edition('The [draft](draft.md).'); put(repo, 'TOWN_BULLETIN/draft.md', 'not committed\n');
  expect(repo, 'PASS FAIL PASS', 1);
});
test('links: the wrong case is dead, as it is for a reader', () => { expect(edition('The [mail](../mail.md).'), 'PASS FAIL PASS', 1); });
test('links: folders, sections, encoded names and the town\'s GitHub addresses are followed; code is not a link', () => {
  const gh = 'https://github.com/postmark-town/postmark/blob/main';
  const good = edition(`[a](../WHITE_PAGES/) [b](../MAIL.md#times) [c](two%20words.md) [d](${gh}/WHITE_PAGES/alice/HOME.md) \`[e](gone.md)\``, (r) => put(r, 'TOWN_BULLETIN/two words.md', 'x\n'));
  assert.match(expect(good, 'PASS PASS PASS', 0, [...EDITION, '--posting', 'TOWN_BULLETIN/two words.md']).lines.links.line, /^4 links/);
  for (const bad of [`${gh}/WHITE_PAGES/bob/HOME.md`, '../MAIL.md/', '../../MAIL.md', '/MAIL.md', 'G:/town/MAIL.md']) {
    assert.match(expect(edition(`[x](${bad})`), 'PASS FAIL PASS', 1).lines.links.line, /^1 of 1 link /, bad);
  }
});
test('links: a renderer that writes links another way, or drops them, is a check not made, never "0 links, all found"', () => {
  const was = '<a href="${u}">${t}</a>';
  const some = '<a ${/^https?:/.test(u) ? "" : "class=town "}href="${u}">${t}</a>'; // only the town's links change
  for (const now of ['<a class="town" href="${u}">${t}</a>', some, '${t}']) {
    const repo = edition(), source = get(repo, 'tools/board-html.mjs');
    assert.equal(source.split(was).length, 2, 'the renderer line this test changes');
    mainMoves(repo, { 'tools/board-html.mjs': source.split(was).join(now) });
    git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main'); render(repo); commit(repo, 'render again', PAGE);
    assert.match(expect(repo, 'PASS UNCHECKED PASS', 2).lines.links.line, /links this check cannot read/, now);
  }
  assert.match(expect(edition('Write it as `[words](page.md)`.'), 'PASS PASS PASS', 0).lines.links.line, /^0 links/, 'a link shown as code is not one');
});
test('linkTarget: a path, the web, or nowhere', () => {
  for (const [href, path] of [['a.md', 'TOWN_BULLETIN/a.md'], ['../MAIL.md?x#y', 'MAIL.md'], ['#top', PAPER], ['%zz.md', 'TOWN_BULLETIN/%zz.md'],
    ['https://town.invalid/x', null], ['mailto:a@town.invalid', null], ['https://github.com/postmark-town/postmark/issues/1', null], ['../../x', undefined], ['/x', undefined]]) assert.equal(linkTarget(href), path, href);
});

// --- files ---
test('files: any path not named fails: a page, a ledger, the registry, a letter, a tool, a rule, an unnamed posting', () => {
  for (const path of ['WHITE_PAGES/alice/HOME.md', LEDGER, 'WHITE_PAGES/INDEX.md', 'WHITE_PAGES/postmaster/outbox/letter.md', 'tools/new.mjs', 'TOWN-RULES.md', POSTING]) {
    const r = expect(edition(undefined, (repo) => put(repo, path, 'changed\n')), 'PASS PASS FAIL', 1);
    assert.equal(r.lines.files.line, `would go out, but not named: ${path}`);
  }
});
test('files: a removed or renamed file counts, both names', () => {
  const repo = edition(); git(repo, 'mv', 'MAIL.md', 'POST.md'); git(repo, 'commit', '-q', '-m', 'move');
  assert.match(check(repo).lines.files.line, /not named: MAIL\.md, POST\.md$/);
});
test('files: a ledger change taken back by a later commit still goes out, so it fails', () => {
  const repo = edition(undefined, (r) => put(r, LEDGER, 'line 1\nline 2\n'));
  put(repo, LEDGER, 'line 1\n'); commit(repo, 'take it back', LEDGER);
  assert.equal(git(repo, 'diff', '--name-only', 'refs/remotes/origin/main', 'HEAD', '--', LEDGER), '', 'the end state does not show it');
  assert.match(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, /not named: WHITE_PAGES\/mail-ledger\.md$/);
});
test('files: a merge of main brings other people\'s files, and they do not count', () => {
  const repo = edition();
  mainMoves(repo, { [LEDGER]: 'line 1\nline 2\n', 'WHITE_PAGES/alice/HOME.md': 'new home\n', 'tools/other.mjs': '1;\n' });
  assert.match(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, /is not in this commit; merge it in first$/);
  git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  mainMoves(repo, { 'WHITE_PAGES/alice/HOME.md': 'newer home\n' });
  git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  assert.match(expect(repo, 'PASS PASS PASS', 0).lines.files.line, /^4 files/);
});
test('crossing 397, 27 December 2026: 34 broken links in another room\'s file, brought by the merge of main, do not hold the paper', () => {
  // The held attempt in small: the old bundle's three checks passed, and lint's 34 new warnings held it.
  const room = 'MEEPS/bugcatcher/memory/daily', theirs = `${room}/2026-01-02.md`, own = `${room}/2026-01-01.md`;
  const merged = (body, more) => {
    const repo = edition(body, more);
    mainMoves(repo, { [theirs]: '- [moved](memory/daily/2026-01-01.md#full-evidence)\n'.repeat(34), [LEDGER]: 'line 1\nline 2\n' });
    git(repo, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
    assert.equal(git(repo, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3, 'a real merge commit, with two parents');
    assert.equal(git(repo, 'diff', '--name-only', 'HEAD^1', 'HEAD'), `${theirs}\n${LEDGER}`, 'both came in through the merge');
    return repo;
  };
  const held = expect(merged(), 'PASS PASS PASS', 0);
  assert.match(held.lines.links.line, /^2 links/); assert.match(held.lines.files.line, /^4 files/);
  // The opposite, over the same merge: a broken link in the paper itself, and an unnamed path of the edition's own.
  assert.match(expect(merged('A [bad one](memory/daily/2026-01-01.md).'), 'PASS FAIL PASS', 1).lines.links.line, /^1 of 1 link .*: memory\/daily\/2026-01-01\.md$/);
  assert.equal(expect(merged(undefined, (r) => put(r, own, 'not the edition\'s\n')), 'PASS PASS FAIL', 1).lines.files.line, `would go out, but not named: ${own}`);
});
test('files: a merge that drops what main brought, or slips in a file of its own, fails', () => {
  const drop = edition(); mainMoves(drop, { [LEDGER]: 'line 1\nline 2\n' });
  git(drop, 'merge', '-q', '--no-edit', '-s', 'ours', 'refs/remotes/origin/main');
  assert.match(expect(drop, 'PASS PASS FAIL', 1).lines.files.line, /mail-ledger/);
  const slip = edition(); mainMoves(slip, { 'WHITE_PAGES/alice/HOME.md': 'new home\n' });
  git(slip, 'merge', '-q', '--no-commit', 'refs/remotes/origin/main'); put(slip, 'MAIL.md', 'slipped\n'); commit(slip, 'merge', 'MAIL.md');
  // Taken back inside the next merge, so only reading the merges themselves shows it was ever there.
  mainMoves(slip, { 'WHITE_PAGES/alice/HOME.md': 'newer home\n' });
  git(slip, 'merge', '-q', '--no-commit', 'refs/remotes/origin/main'); put(slip, 'MAIL.md', '# Mail\n'); commit(slip, 'merge', 'MAIL.md');
  assert.match(expect(slip, 'PASS PASS FAIL', 1).lines.files.line, /not named: MAIL\.md$/);
});
test('files: a submodule that .gitmodules says to ignore still counts, also when a later commit takes it back', () => {
  const repo = edition(), ignore = () => put(repo, '.gitmodules', '[submodule "s"]\n\tpath = extra/sub\n\turl = https://town.invalid/s\n\tignore = all\n');
  git(repo, 'update-index', '--add', '--cacheinfo', `160000,${git(repo, 'rev-parse', 'HEAD')},extra/sub`); git(repo, 'commit', '-q', '-m', 'a submodule');
  const added = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'update-index', '--force-remove', 'extra/sub'); git(repo, 'commit', '-q', '-m', 'take it back'); ignore();
  assert.equal(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, 'would go out, but not named: extra/sub');
  git(repo, 'reset', '-q', '--soft', added);
  assert.equal(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, 'would go out, but not named: extra/sub');
});
test('files: a git replace ref cannot stand in for the commit a push would send', () => {
  const repo = edition(), sound = git(repo, 'rev-parse', 'HEAD');
  put(repo, LEDGER, 'line 1\nline 2\n'); const sent = commit(repo, 'a ledger change', LEDGER);
  git(repo, 'replace', sent, sound);
  assert.equal(git(repo, 'rev-parse', `${sent}^{tree}`), git(repo, 'rev-parse', `${sound}^{tree}`), 'git shows the sound commit in its place');
  assert.match(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, /not named: WHITE_PAGES\/mail-ledger\.md$/);
});
test('files: a named posting that changed passes; one that did not, or a name left out or wrong, fails', () => {
  const posted = (r) => put(r, POSTING, '# Board\n\nA new row.\n');
  assert.match(expect(edition(undefined, posted), 'PASS PASS PASS', 0, [...EDITION, '--posting', POSTING]).lines.files.line, /^5 files/);
  assert.equal(expect(edition(), 'PASS PASS FAIL', 1, [...EDITION, '--posting', POSTING]).lines.files.line, `named, but no change to it would go out: ${POSTING}`);
  assert.equal(expect(edition(), 'PASS PASS FAIL', 1, EDITION.filter((a) => a !== '--diary' && a !== DIARY)).lines.files.line, `would go out, but not named: ${DIARY}`);
  const wrong = expect(edition(), 'PASS PASS FAIL', 1, EDITION.map((a) => (a === DIARY ? 'MEEPS/postmaster/memory/daily/2026-01-01.md' : a)));
  assert.match(wrong.lines.files.line, /not named: .*2026-01-02\.md; named, but no change .*2026-01-01\.md$/);
});
test('files: an edition not committed, or edited since, fails', () => {
  const repo = town(); put(repo, PAPER, paper()); render(repo); put(repo, DIARY, 'today\n'); put(repo, LOOPS, 'loops two\n');
  assert.match(expect(repo, 'PASS PASS FAIL', 1).lines.files.line, /named, but no change to it would go out/);
  const later = edition(); put(later, PAPER, paper('Second thoughts.'));
  assert.equal(expect(later, 'PASS PASS FAIL', 1).lines.files.line, `edited since the commit: ${PAPER}`);
});
test('files: a named file that was removed fails', () => {
  assert.match(expect(edition('No links.', (r) => rmSync(join(r, POSTING))), 'PASS PASS FAIL', 1, [...EDITION, '--posting', POSTING]).lines.files.line, /removed, or no longer an ordinary file/);
});
test('files: a long list says how many it leaves out', () => {
  const r = check(edition(undefined, (repo) => { for (let i = 10; i < 23; i++) put(repo, `extra/${i}.md`, 'x\n'); }));
  assert.match(r.lines.files.line, /extra\/19\.md and 3 more$/);
});

// --- names, and what cannot be read ---
test('names: none is guessed and none excuses a file no edition may change; exit 2 and nothing checked', () => {
  const repo = edition(undefined, (r) => put(r, LEDGER, 'line 1\nline 2\n'));
  const refused = [
    [], ['--paper', PAPER], ['--page', PAGE], [...EDITION, '--posting'], [...EDITION, '--force', 'yes'], [...EDITION, '--loops', LOOPS],
    [...EDITION, '--posting', LEDGER], [...EDITION, '--posting', 'TOWN_BULLETIN/../WHITE_PAGES/mail-ledger.md'], [...EDITION, '--posting', PAPER],
    [...EDITION, '--posting', 'tools/lint.mjs'], [...EDITION, '--posting', POSTING, '--posting', POSTING], ['--paper', POSTING, '--page', PAGE],
    ['--paper', PAPER, '--page', PAGE, '--diary', LEDGER], ['--paper', PAPER, '--page', PAGE, '--loops', DIARY], ['--paper', PAPER.replaceAll('/', '\\'), '--page', PAGE],
  ];
  for (const names of refused) {
    const r = check(repo, names);
    assert.equal(r.status, 2, names.join(' ')); assert.equal(r.stdout, ''); assert.match(r.stderr, /^edition-check: .*; nothing was checked\r?\n$/);
  }
});
test('what cannot be read is never a pass: no such folder, not the top of a clone, no fetched main', () => {
  const repo = edition();
  for (const where of [join(root, 'nowhere'), join(repo, 'TOWN_BULLETIN'), root]) assert.equal(check(where).status, 2, where);
  git(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  const r = check(repo); assert.equal(r.status, 2); assert.equal(r.stdout, '');
});
test('--help says what each exit code means', () => {
  const r = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0); for (const code of [0, 1, 2]) assert.match(r.stdout, new RegExp(`Exit ${code}:`));
});

// --- line endings on Windows, where Ferry runs ---
test('line endings: a clone that checks out CRLF passes, and still sees a stale page', () => {
  for (const stale of [false, true]) {
    const repo = town(); git(repo, 'config', 'core.autocrlf', 'true');
    put(repo, PAPER, paper().replaceAll('\n', '\r\n')); render(repo);
    put(repo, PAGE, get(repo, PAGE).replaceAll('\n', '\r\n'));
    if (stale) put(repo, PAPER, paper('Later words.').replaceAll('\n', '\r\n'));
    put(repo, DIARY, 'today\r\n'); put(repo, LOOPS, 'loops two\r\n');
    commit(repo, 'the edition', '.');
    assert.ok(get(repo, PAGE).includes('\r\n')); assert.ok(!git(repo, 'cat-file', 'blob', `HEAD:${PAGE}`).includes('\r'));
    expect(repo, stale ? 'FAIL PASS PASS' : 'PASS PASS PASS', stale ? 1 : 0);
  }
});
test('line endings: CRLF committed as it is still matches', () => {
  const repo = edition(undefined, (r) => { for (const p of [PAPER, PAGE]) put(r, p, get(r, p).replaceAll('\n', '\r\n')); });
  assert.ok(git(repo, 'cat-file', 'blob', `HEAD:${PAGE}`).includes('\r'));
  expect(repo, 'PASS PASS PASS', 0);
});
