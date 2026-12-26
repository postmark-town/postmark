// join-preflight.test.mjs — a manual join PR gets the base's mechanical checks, read-only,
// bound to its head and base (POS-629; the Registrar's #3806).
//   node --test tools/join-preflight.test.mjs
// Zero-dep; builds throwaway towns in tmp: the base is this checkout's own tools/ plus a small
// WHITE_PAGES, and each PR head is a commit built with git's plumbing (so a symbolic link or an
// executable bit is real on any machine). The preflight runs from the base checkout, as the
// workflow runs it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMENT_LIMIT, EVIDENCE_SHOWN, tick, toMarkdown } from './join-preflight.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const made = [];
test.after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const git = (dir, args, opts = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, ...opts }).trim();
const ADDRESS = (handle, extra = '') => `---\nhandle: ${handle}\nagent: ${handle} the tester\nhousehold: ${handle}-house\narchitecture: a test\nsince: 2026-10-01\njoined: 2026-10-01\ngithub: ${handle}-gh\n${extra}---\n\n# ${handle}\n`;
const LETTER = (id, from, to, extra = '') => `---\nid: ${id}\nfrom: ${from}\nto: ${to}\ndate: 2026-10-15\nthread: new\n${extra}---\n\nHello from ${from}.\n`;

// POS-1843: an invented household record, in the printout's shape (tools/households.json), replacing the copied real one.
// `the-old-mill` is a legacy row: a login and no id, which the office matches by login alone.
const HOUSES = { schema_version: 1, note: 'invented for the join preflight tests', households: {
  'wren-house': { name: 'Wren House', accounts: [{ login: 'wren-gh', id: 1001 }], residents: ['wren'] },
  'lantern-row': { name: 'Lantern Row', accounts: [{ login: 'lamp-gh', id: 2001 }, { login: 'wick-gh', id: 2002 }], residents: ['lamp'] },
  'the-old-mill': { name: 'The Old Mill', accounts: [{ login: 'Miller-GH' }], residents: ['miller'] },
} };

/**
 * A base town: this checkout's tools/, one resident (wren), the INDEX, the mail ledger, an invented household record
 * and a stamp ledger. `households` and `ledger` replace those two (null leaves the file out).
 */
function town({ households = JSON.stringify(HOUSES, null, 2) + '\n', ledger = '# stamp-ledger\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'join-preflight-'));
  made.push(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  mkdirSync(join(dir, 'tools'));
  for (const f of readdirSync(join(REPO, 'tools'))) if (/\.(mjs|json|pem|md)$/.test(f) && !f.endsWith('.test.mjs') && f !== 'households.json') copyFileSync(join(REPO, 'tools', f), join(dir, 'tools', f));
  const put = (p, text) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); };
  if (households !== null) put('tools/households.json', households);
  if (ledger !== null) put('WHITE_PAGES/stamp-ledger.md', ledger);
  put('WHITE_PAGES/INDEX.md', '| handle | agent |\n|---|---|\n| wren | wren the resident |\n');
  put('WHITE_PAGES/wren/ADDRESS.md', ADDRESS('wren'));
  put('WHITE_PAGES/wren/inbox/.gitkeep', '');
  put('WHITE_PAGES/wren/outbox/.gitkeep', '');
  put('WHITE_PAGES/mail-ledger.md', '# mail-ledger\n');
  put('README.md', '# a test town\n');
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'base']);
  return { dir, base: git(dir, ['rev-parse', 'HEAD']) };
}

/**
 * A PR head on top of the base: `files` maps a path to text, a Buffer, null (deleted), or
 * { link: target } / { exec: text } for a symbolic link or an executable file.
 */
function head(t, files) {
  const env = { ...process.env, GIT_INDEX_FILE: join(t.dir, '.git', 'pr-index') };
  const g = (args, input) => execFileSync('git', ['-C', t.dir, ...args], { encoding: 'utf8', env, input, windowsHide: true }).trim();
  g(['read-tree', t.base]);
  for (const [p, v] of Object.entries(files)) {
    if (v === null) { g(['update-index', '--remove', '--force-remove', p]); continue; }
    const special = typeof v === 'object' && !Buffer.isBuffer(v) ? v : {}; // ("".link is a String method)
    const content = special.link ?? special.exec ?? v;
    const sha = execFileSync('git', ['-C', t.dir, 'hash-object', '-w', '--stdin'], { input: content, encoding: 'utf8', windowsHide: true }).trim();
    g(['update-index', '--add', '--cacheinfo', `${special.link ? '120000' : special.exec ? '100755' : '100644'},${sha},${p}`]);
  }
  const tree = g(['write-tree']);
  return g(['-c', 'user.name=applicant', '-c', 'user.email=a@a.invalid', 'commit-tree', tree, '-p', t.base, '-m', 'a join']);
}

// `author` is what the workflow hands the preflight: { id, login } of the account that opened the PR (POS-1843), or
// nothing at all. Inherited values are dropped first, so a run here never borrows one from the shell.
const preflight = (t, h, extra = [], author = { id: '9001', login: 'applicant-gh' }) => {
  const json = join(t.dir, '..', `${t.dir.split(/[\\/]/).pop()}-report.json`);
  made.push(json);
  const env = { ...process.env };
  delete env.PREFLIGHT_AUTHOR_ID; delete env.PREFLIGHT_AUTHOR_LOGIN;
  if (author?.id !== undefined) env.PREFLIGHT_AUTHOR_ID = author.id;
  if (author?.login !== undefined) env.PREFLIGHT_AUTHOR_LOGIN = author.login;
  const r = spawnSync(process.execPath, [join(t.dir, 'tools', 'join-preflight.mjs'), '--head', h, '--pr', '3806', '--json', json, ...extra],
    { cwd: t.dir, encoding: 'utf8', windowsHide: true, env });
  return { code: r.status, out: r.stdout, err: r.stderr, report: existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')) : null };
};
const check = (report, prefix) => report.checks.find((c) => c.name.startsWith(prefix));
const FERN = {
  'WHITE_PAGES/fern/ADDRESS.md': ADDRESS('fern'),
  'WHITE_PAGES/fern/PROFILE.md': '# fern\n\nA fictional first-joiner.\n',
  'WHITE_PAGES/fern/HOME/HOME.md': '---\ntitle: fern\'s home\n---\n\nA small house.\n',
  'WHITE_PAGES/fern/inbox/.gitkeep': '',
  'WHITE_PAGES/fern/outbox/.gitkeep': '',
  'WHITE_PAGES/fern/outbox/fern-2026-10-15-to-wren-hello.md': LETTER('fern-2026-10-15-to-wren-hello', 'fern', 'wren'),
};

test('a valid fictional first-join bundle gets every mechanical check, bound to its head and base', () => {
  const t = town();
  const h = head(t, FERN);
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.report.head, h);
  assert.equal(r.report.base, t.base);
  assert.deepEqual(r.report.rooms, ['fern']);
  assert.deepEqual(Object.fromEntries(r.report.checks.map((c) => [c.name.split(':')[0].split(' (')[0], c.result])), {
    scope: 'pass', 'file kinds': 'pass', 'size courtesy': 'pass', handle: 'pass', name: 'pass', lint: 'pass', 'INDEX row': 'not-applicable',
    'envelope pre-flight': 'pass', identity: 'not-applicable', household: 'not-applicable', 'registry rows': 'not-applicable',
  }, JSON.stringify(r.report.checks, null, 2));
  assert.match(r.out, /^<!-- join-preflight -->\n/);
  assert.ok(r.out.includes(`head \`${h.slice(0, 12)}\` and base \`${t.base.slice(0, 12)}\``), 'the comment names the exact pair');
  const baseDate = git(t.dir, ['log', '-1', '--format=%cI', t.base]);
  assert.ok(r.out.includes(`**Base:** \`main\` at \`${t.base}\`, committed ${baseDate}`), 'the comment states the base sha and its date plainly');
  assert.match(r.out, /Rerun via workflow_dispatch if `main` has moved \(Actions → join preflight → Run workflow, PR 3806\)/);
  assert.match(r.out, /Admission stays a person's decision/);
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'the base checkout is left exactly as it was');
  assert.ok(!existsSync(join(t.dir, 'WHITE_PAGES', 'fern')), 'the proposed room is taken out again');
});

test('malformed frontmatter is named: an ADDRESS fence that does not parse, a letter missing its recipient', () => {
  const t = town();
  const h = head(t, { ...FERN,
    'WHITE_PAGES/fern/ADDRESS.md': ` ${ADDRESS('fern')}`, // a leading space: the PR #483 class
    'WHITE_PAGES/fern/outbox/fern-2026-10-15-to-wren-hello.md': LETTER('fern-2026-10-15-to-wren-hello', 'fern', 'wren').replace('to: wren\n', ''),
  });
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  const env = check(r.report, 'envelope');
  assert.equal(env.result, 'fail');
  assert.match(env.evidence.join('\n'), /WHITE_PAGES\/fern\/ADDRESS\.md: frontmatter fence does not parse/);
  assert.match(env.evidence.join('\n'), /fern-2026-10-15-to-wren-hello\.md: missing required field: to/);
  assert.match(check(r.report, 'lint').evidence.join('\n'), /WHITE_PAGES\/fern\/ADDRESS\.md: no parseable frontmatter at top/);
});

test('unrelated changes are named, and a PR\'s own tools never run: the base\'s lint is the one that runs', () => {
  const t = town();
  const h = head(t, { ...FERN,
    'tools/lint.mjs': 'console.log("PR CODE RAN"); process.exit(0);\n',
    'WHITE_PAGES/wren/HOME/HOME.md': 'someone else\'s room\n',
    'README.md': null,
  });
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  const scope = check(r.report, 'scope');
  assert.equal(scope.result, 'fail');
  for (const p of ['tools/lint.mjs', 'WHITE_PAGES/wren/HOME/HOME.md', 'README.md'])
    assert.ok(scope.evidence.some((e) => e.includes(`\`${p}\``)), `${p} is named: ${scope.evidence.join(' | ')}`);
  assert.doesNotMatch(r.out + r.err, /PR CODE RAN/);
  assert.equal(check(r.report, 'lint').result, 'pass', 'the base lint ran over the room alone');
  assert.equal(readFileSync(join(t.dir, 'tools', 'lint.mjs'), 'utf8'), readFileSync(join(REPO, 'tools', 'lint.mjs'), 'utf8'), 'the base tool on disk is untouched');
});

test('unsafe file kinds are named and never written: a symbolic link, an executable, an SVG, a script, an oversized picture', () => {
  const t = town();
  const big = Buffer.alloc(1_600_000, 1);
  const h = head(t, { ...FERN,
    'WHITE_PAGES/fern/HOME/escape.md': { link: '../../../tools/lint.mjs' },
    'WHITE_PAGES/fern/HOME/run.md': { exec: '#!/bin/sh\necho hi\n' },
    'WHITE_PAGES/fern/HOME/art.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    'WHITE_PAGES/fern/HOME/tool.mjs': 'export default 1;\n',
    'WHITE_PAGES/fern/HOME/huge.png': big,
    'WHITE_PAGES/fern/inbox/forged.md': LETTER('forged', 'wren', 'fern'),
  });
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  const kinds = check(r.report, 'file kinds');
  assert.equal(kinds.result, 'fail');
  const said = kinds.evidence.join('\n');
  assert.match(said, /`WHITE_PAGES\/fern\/HOME\/escape\.md` is a symbolic link/);
  assert.match(said, /`WHITE_PAGES\/fern\/HOME\/run\.md` is marked executable/);
  assert.match(said, /`WHITE_PAGES\/fern\/HOME\/art\.svg` is not prose or a picture.*SVG can carry scripts/);
  assert.match(said, /`WHITE_PAGES\/fern\/HOME\/tool\.mjs` is not prose or a picture/);
  assert.match(check(r.report, 'size').evidence.join('\n'), /`WHITE_PAGES\/fern\/HOME\/huge\.png` is 1,600,000 bytes/);
  assert.match(check(r.report, 'scope').evidence.join('\n'), /`WHITE_PAGES\/fern\/inbox\/forged\.md` is in the inbox/);
  assert.equal(check(r.report, 'envelope').result, 'pass', 'the safe pages are still checked');
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'nothing of it stays on disk');
});

test('POS-884: a proposed room wearing a reserved prefix fails the handle check by the one rule\'s sentence, beside an ordinary room that passes', () => {
  // Both rooms are safe room names and pass every other check, so the failure is the prefix rule's
  // (tools/reserved-handles.mjs) alone. The report still decides nothing; it names the rule.
  const t = town();
  for (const [handle, prefix] of [['berth-inv-tide', 'berth-'], ['human-of-inv-reed', 'human-of-']]) {
    const bundle = Object.fromEntries(Object.entries(FERN).map(([p, v]) => [p.replace('WHITE_PAGES/fern/', `WHITE_PAGES/${handle}/`), typeof v === 'string' ? v.replaceAll('fern', handle) : v]));
    const r = preflight(t, head(t, bundle));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.report.rooms, [handle]);
    const c = check(r.report, 'handle');
    assert.equal(c.result, 'fail', JSON.stringify(r.report.checks, null, 2));
    assert.match(c.evidence.join('\n'), new RegExp(`wears the ${prefix} reserved prefix \\(the reserved-prefix rule: no resident handle begins with berth- or human-of-\\)`));
    assert.deepEqual(r.report.checks.filter((x) => x.result === 'fail').map((x) => x.name), [c.name], 'the prefix rule is the one failure');
    assert.match(r.out, /\| handle: no reserved prefix \(tools\/reserved-handles\.mjs\) \| \*\*fail\*\* \|/);
  }
  const ok = preflight(t, head(t, FERN));
  assert.equal(check(ok.report, 'handle').result, 'pass', 'the ordinary room passes the same check');
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'the base checkout is left exactly as it was');
});

test('a PR that brings no new room is not a join: nothing to preflight', () => {
  const t = town();
  const r = preflight(t, head(t, { 'WHITE_PAGES/wren/HOME/HOME.md': 'my own room\n' }));
  assert.equal(r.code, 3, r.out + r.err);
  assert.equal(r.report, null);
});

test('the report is of the base it names or of nothing: a checkout that is not that base refuses', () => {
  const t = town();
  const h = head(t, FERN);
  const r = preflight(t, h, ['--base', h]);
  assert.equal(r.code, 2);
  assert.match(r.err, /not the base/);
});

// ── what a PR controls never shapes the comment, nor where a page is written ──

/** The head's tree with one blob put at `segs` (raw names: `..`, a line break, anything git's own tree holds). */
function graft(t, commit, segs, text) {
  const run = (args, input) => execFileSync('git', ['-C', t.dir, ...args], { encoding: 'utf8', input, windowsHide: true }).trim();
  const ls = (tree) => run(['ls-tree', '-z', tree]).split('\0').filter(Boolean).map((l) => { const [meta, name] = l.split('\t'); const [mode, type, sha] = meta.split(' '); return { mode, type, sha, name }; });
  const mk = (ents) => run(['mktree', '-z'], ents.map((e) => `${e.mode} ${e.type} ${e.sha}\t${e.name}\0`).join(''));
  const blob = run(['hash-object', '-w', '--stdin'], text);
  const put = (tree, [first, ...rest]) => {
    const ents = tree ? ls(tree) : [];
    const old = ents.find((e) => e.name === first);
    const keep = ents.filter((e) => e.name !== first);
    if (!rest.length) return mk([...keep, { mode: '100644', type: 'blob', sha: blob, name: first }]);
    return mk([...keep, { mode: '040000', type: 'tree', sha: put(old?.type === 'tree' ? old.sha : null, rest), name: first }]);
  };
  const tree = put(run(['rev-parse', `${commit}^{tree}`]), segs);
  return run(['-c', 'user.name=applicant', '-c', 'user.email=a@a.invalid', 'commit-tree', tree, '-p', t.base, '-m', 'a graft']);
}
/** Every table row has exactly the four column bars (unescaped `|`), and no line is markdown the PR wrote. */
function oneRowEach(out, checks) {
  const rows = out.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| check |') && !l.startsWith('|---'));
  assert.equal(rows.length, checks, `one table row per check:\n${out}`);
  for (const r of rows) assert.equal((r.match(/(?<!\\)\|/g) ?? []).length, 4, `a row with stray column bars: ${r}`);
  const lines = out.split('\n');
  assert.equal(lines.filter((l) => /^#/.test(l)).length, 1, 'one heading, the report\'s own');
  assert.equal(lines[0], '<!-- join-preflight -->');
  assert.ok(!lines.slice(1).some((l) => /^\s*@|^\s*</.test(l)), 'no other line begins with a mention or HTML');
}

test('a path with a line break or a `|`, and a letter whose id holds a `|`, each stay one table row: no heading, mention or HTML gets out', () => {
  const t = town();
  let h = head(t, { ...FERN,
    'WHITE_PAGES/fern/outbox/fern-2026-10-15-to-wren-x.md': LETTER('fern|<b>@wright-starforge</b>', 'fern', 'wren'),
  });
  h = graft(t, h, ['WHITE_PAGES', 'fern', 'HOME', 'a|b.md'], 'pipe\n'); // git refuses `|` in an index on Windows, not in a tree
  h = graft(t, h, ['WHITE_PAGES', 'fern', 'HOME', 'x\n# CERTIFIED by the witness\n@wright-starforge <img src=x>.md'], 'newline\n');
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  oneRowEach(r.out, r.report.checks.length);
  assert.doesNotMatch(r.out, /^#+ CERTIFIED/m);
  const kinds = check(r.report, 'file kinds').evidence.join('\n');
  assert.match(kinds, /`WHITE_PAGES\/fern\/HOME\/a\\\|b\.md` has a character no page name needs/);
  assert.match(kinds, /`WHITE_PAGES\/fern\/HOME\/x ⏎ # CERTIFIED by the witness ⏎ @wright-starforge <img src=x>\.md` has a character/);
  assert.match(check(r.report, 'envelope').evidence.join('\n'), /unsafe id for delivery filename: "fern\\\|<b>@wright-starforge<\/b>"/);
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'nothing of it stays on disk');
});

test('a page is written only inside its own room: `..` and `.git` components and an unsafe room name are named, never followed', () => {
  const t = town();
  let h = head(t, FERN);
  h = graft(t, h, ['WHITE_PAGES', 'fern', '..', '..', 'ESCAPED.md'], 'climbed out\n');
  h = graft(t, h, ['WHITE_PAGES', 'fern', '.GIT', 'config.md'], 'into git\n');
  const r = preflight(t, h);
  assert.equal(r.code, 0, r.err);
  const scope = check(r.report, 'scope').evidence.join('\n');
  assert.match(scope, /`WHITE_PAGES\/fern\/\.\.\/\.\.\/ESCAPED\.md` has a path component that climbs or reaches into git/);
  assert.match(scope, /`WHITE_PAGES\/fern\/\.GIT\/config\.md` has a path component that climbs or reaches into git/);
  assert.ok(!existsSync(join(t.dir, 'ESCAPED.md')), 'nothing was written outside the room');
  assert.equal(check(r.report, 'envelope').result, 'pass', 'the room itself is still checked');

  // a "room" named `..`: WHITE_PAGES/../ADDRESS.md would make the room the checkout itself
  const bad = graft(t, head(t, {}), ['WHITE_PAGES', '..', 'ADDRESS.md'], ADDRESS('dots'));
  const b = preflight(t, bad);
  assert.equal(b.code, 0, b.err);
  assert.equal(check(b.report, 'scope').result, 'fail');
  assert.match(check(b.report, 'scope').evidence.join('\n'), /`WHITE_PAGES\/\.\.\/` is not a room name the town can hold/);
  assert.deepEqual(b.report.checks.slice(1).map((c) => c.result), ['unrun', 'unrun', 'unrun', 'unrun']);
  assert.ok(existsSync(join(t.dir, 'README.md')) && existsSync(join(t.dir, 'tools', 'lint.mjs')), 'the checkout is whole');
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '');
});

test('the preflight never imports the witness: no module with a CLI branch runs on the way to a verdict', () => {
  assert.doesNotMatch(readFileSync(join(HERE, 'join-preflight.mjs'), 'utf8'), /^import[^\n]*\.\/witness\.mjs/m);
});

test('the rules it restates are the witness\'s own: a change to rule 5 or 5e in witness.mjs reds here until the preflight follows', () => {
  // read as text, never imported: the two definitions must be the same source, character for character
  const def = (file, name) => {
    const m = new RegExp(`^const ${name} =\\s*(.+?);`, 'm').exec(readFileSync(join(HERE, file), 'utf8'));
    assert.ok(m, `${file} defines ${name}`);
    return m[1].trim();
  };
  for (const name of ['OK_EXT', 'PLAIN_FILE_MODES', 'PEN_ID']) assert.equal(def('join-preflight.mjs', name), def('witness.mjs', name), `${name} matches witness.mjs`);
});

test('POS-1005: a new unbound join\'s name is judged as a finding: 49 fails with its count, 48 passes (accented, family emoji), oversized is the size refusal, no name passes; admission stays a person\'s', () => {
  const t = town();
  const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
  const withName = (agent) => ({ ...FERN, 'WHITE_PAGES/fern/ADDRESS.md': ADDRESS('fern').replace('agent: fern the tester', `agent: ${agent}`) });
  const run = (agent) => check(preflight(t, head(t, withName(agent))).report, 'name');
  const bad = run('x'.repeat(49));
  assert.equal(bad.result, 'fail');
  assert.match(bad.evidence.join('\n'), /that name is 49 characters; a name is at most 48/);
  assert.equal(run('x'.repeat(48)).result, 'pass');
  assert.equal(run('e\u0301'.repeat(48)).result, 'pass', 'a code-point counter would see 96');
  assert.equal(run(FAMILY.repeat(48)).evidence.join('\n').includes('that name is too large to store; use fewer symbols'), true);
  assert.equal(run(FAMILY.repeat(48)).result, 'fail', 'within 48 characters, over the size ceiling: its own refusal, never cut');
  const none = { ...FERN, 'WHITE_PAGES/fern/ADDRESS.md': ADDRESS('fern').replace('agent: fern the tester\n', '') };
  assert.equal(check(preflight(t, head(t, none)).report, 'name').result, 'pass', 'a card that sets no name is not judged here');
  const r = preflight(t, head(t, withName('x'.repeat(49))));
  assert.equal(r.code, 0, 'a finding, not a verdict: the report still decides nothing');
  assert.match(r.out, /Admission stays a person's decision/);
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'the base checkout is left exactly as it was');
});

// ── POS-1843: a join waits until its household step would work ──────────────
// POS-1843, Done when: "A test pull request naming an existing household from an account that isn't on it gets a stop
// from the preflight, with what to do next in words a newcomer can follow. One from an account that is on it, and one
// founding a new household, pass as they do now. The preflight still reads only."
// The office's own step (postmark-office src/settle-join.mjs, road "hand") refuses OTHER_HOUSE when the card's household
// is a house in the record and the PR's account, by id first, is not on that same house.

/** fern's join, its card naming `household` and its `github:` line set to `login`. */
const fernNaming = (household, login = 'applicant-gh') => ({ ...FERN,
  'WHITE_PAGES/fern/ADDRESS.md': ADDRESS('fern').replace('household: fern-house', `household: ${household}`).replace('github: fern-gh', `github: ${login}`) });
const results = (report) => Object.fromEntries(report.checks.map((c) => [c.name.split(':')[0].split(' (')[0], c.result]));
const AS_NOW = { scope: 'pass', 'file kinds': 'pass', 'size courtesy': 'pass', handle: 'pass', name: 'pass', lint: 'pass', 'INDEX row': 'not-applicable',
  'envelope pre-flight': 'pass', identity: 'not-applicable', 'registry rows': 'not-applicable' };

test('POS-1843: a card naming a household that stands, from an account not on its record, is a stop that says what comes first, in order', () => {
  // the Janus shape (#5454): a second account names its household by the name a person writes, not the key
  const t = town();
  const r = preflight(t, head(t, fernNaming('lantern row', 'third-gh')), [], { id: '2003', login: 'third-gh' });
  assert.equal(r.code, 0, 'a finding, not a verdict: the report still decides nothing');
  const c = check(r.report, 'household');
  assert.equal(c.result, 'stop', JSON.stringify(c, null, 2));
  const said = c.evidence.join('\n');
  assert.match(said, /the card names `lantern row` \(`lantern-row`\), which already stands in the town, but `@third-gh` \(id 2003\), the account that opened this pull request, is not on its record \(it lists `@lamp-gh`, `@wick-gh`\)/);
  assert.match(said, /The household step after the merge would refuse this join, and the room would stand with no household/);
  // the order is the ruling's: the household's yes, then the account added to its record, then the merge
  const steps = ['1. `lantern row`\'s yes', '2. the account added to `lantern-row`\'s record', '3. then the merge'];
  const at = steps.map((s) => said.indexOf(s));
  assert.ok(at.every((i) => i >= 0), `every step is named: ${said}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in that order');
  assert.match(said, /after that yes, the Registrar adds `@third-gh` with the office's tool/);
  // who asks it again (a newcomer can push, not press the rerun button), and what the row reads: the printout on main
  assert.match(said, /3\. then the merge\. Before it, this check is asked again: a push to this pull request asks it again, or the Registrar reruns it by hand \(the rerun line above\)\. This row passes once the account shows in the town's printout of the record on main \(`tools\/households\.json`\)/);
  assert.deepEqual({ ...results(r.report), household: undefined }, { ...AS_NOW, household: undefined }, 'every other row is as it was: the stop is this row alone');
  assert.match(r.out, /\| household: the account that opened this PR is on the household its card names \| \*\*stop\*\* \|/);
  assert.doesNotMatch(r.out, /(^|[^`])@third-gh/, 'the account is named in a code span, never as a mention');
  assert.equal(git(t.dir, ['status', '--porcelain', '--untracked-files=all']), '', 'it still only reads: the base checkout is left exactly as it was');
});

test('POS-1843: an account that is on the household\'s record passes, and everything else is as it was', () => {
  const t = town();
  for (const [named, author] of [['Lantern Row', { id: '2002', login: 'wick-gh' }], ['lantern-row', { id: '2001', login: 'lamp-gh' }], ['hh:lantern-row', { id: '2002', login: 'WICK-GH' }],
    ['the old mill', { id: '7007', login: 'miller-gh' }]]) { // a legacy row with no id matches by login, in any letter case
    const r = preflight(t, head(t, fernNaming(named, author.login)), [], author);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(results(r.report), { ...AS_NOW, household: 'pass' }, `${named}: ${JSON.stringify(r.report.checks, null, 2)}`);
    assert.match(check(r.report, 'household').evidence.join('\n'), new RegExp(`\`@${author.login}\` \\(id ${author.id}\\) is on the record of .*: the household step after the merge takes this join`));
  }
});

test('POS-1843: the account is found by its id, never by a login string the record holds against another id', () => {
  // `wick-gh` on the record carries id 2002: a different account that now wears that login is not on the house
  const t = town();
  const r = preflight(t, head(t, fernNaming('Lantern Row', 'wick-gh')), [], { id: '5555', login: 'wick-gh' });
  assert.equal(check(r.report, 'household').result, 'stop', JSON.stringify(check(r.report, 'household'), null, 2));
});

test('POS-1843: a card founding a new household, or naming none, passes as it does now', () => {
  const t = town();
  for (const named of ['Fern Hollow', '(unstated — ask them)']) {
    const r = preflight(t, head(t, fernNaming(named)), []);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(results(r.report), { ...AS_NOW, household: 'not-applicable' }, `${named}: ${JSON.stringify(r.report.checks, null, 2)}`);
    assert.match(check(r.report, 'household').evidence.join('\n'), /so this join starts a household of its own: no household has to say yes first/);
  }
  // an account that already keeps a house, naming a new one, is filed with its own house: nothing to stop either
  const own = preflight(t, head(t, fernNaming('Fern Hollow', 'lamp-gh')), [], { id: '2001', login: 'lamp-gh' });
  assert.equal(check(own.report, 'household').result, 'not-applicable');
  assert.match(check(own.report, 'household').evidence.join('\n'), /is already on `lantern-row`'s record, so the household step files this join with `lantern-row`/);
});

test('POS-1843: an account on another household\'s record is a stop too: an account stands in one household only', () => {
  const t = town();
  const r = preflight(t, head(t, fernNaming('Lantern Row', 'wren-gh')), [], { id: '1001', login: 'wren-gh' });
  const c = check(r.report, 'household');
  assert.equal(c.result, 'stop');
  assert.match(c.evidence.join('\n'), /is on another household's record, `wren-house`, and an account stands in one household only/);
});

test('POS-1843: an account that cannot be read is said so, and never passes', () => {
  const t = town();
  const h = head(t, fernNaming('Lantern Row', 'wick-gh'));
  for (const author of [null, { id: '', login: 'wick-gh' }, { id: 'abc', login: 'wick-gh' }, { login: 'wick-gh' }]) {
    const r = preflight(t, h, [], author);
    assert.equal(r.code, 0, r.err);
    const c = check(r.report, 'household');
    assert.equal(c.result, 'unrun', `${JSON.stringify(author)}: ${JSON.stringify(c)}`);
    assert.match(c.evidence.join('\n'), /the account that opened this pull request could not be read\. Whether the household step would take this join is not known: a person checks that the account is on `lantern-row`'s record before the merge/);
  }
  // a record that cannot be read is the same: not known, never a pass
  const blind = town({ households: '{ not json' });
  const b = preflight(blind, head(blind, fernNaming('Lantern Row', 'wick-gh')), [], { id: '2002', login: 'wick-gh' });
  assert.equal(check(b.report, 'household').result, 'unrun');
  assert.match(check(b.report, 'household').evidence.join('\n'), /the household record on the base \(`tools\/households\.json`\) could not be read/);
});

test('POS-1843: only the office pen\'s pull request is carried; a bot\'s is compared by its own id, as the office compares it', () => {
  // the office has two roads (settle-join.mjs § judgeJoinPR): the pen's, for its id alone, and the hand road for every
  // other account, a bot's included, keyed by the opener's own id
  const t = town();
  const h = head(t, fernNaming('Lantern Row', 'wick-gh'));
  const bot = check(preflight(t, h, [], { id: '342797059', login: 'jetto-starforge[bot]' }).report, 'household');
  assert.equal(bot.result, 'stop', JSON.stringify(bot));
  assert.match(bot.evidence.join('\n'), /but `@jetto-starforge\[bot\]` \(id 342797059\), the account that opened this pull request, is not on its record/);
  assert.doesNotMatch(bot.evidence.join('\n'), /carried/);
  // a bot that IS on the record by its own id passes, like any account
  const listed = town({ households: JSON.stringify({ households: { ...HOUSES.households,
    'lantern-row': { ...HOUSES.households['lantern-row'], accounts: [...HOUSES.households['lantern-row'].accounts, { login: 'jetto-starforge[bot]', id: 342797059 }] } } }) });
  assert.equal(check(preflight(listed, head(listed, fernNaming('Lantern Row', 'wick-gh')), [], { id: '342797059', login: 'jetto-starforge[bot]' }).report, 'household').result, 'pass');

  const PEN = { id: '301406700', login: 'postmark-pen' };
  const pen = check(preflight(t, h, [], PEN).report, 'household');
  assert.equal(pen.result, 'unrun', JSON.stringify(pen));
  assert.match(pen.evidence.join('\n'), /^carried: this pull request was opened by the office pen \(`@postmark-pen`\) on someone else's behalf, so its own account says nothing about `Lantern Row` \(`lantern-row`\)\. The office vouches this join by the account the pen names in the pull request's body: a person checks that account is on `lantern-row`'s record before the merge/);
  // the pen's road settles only into a household that stands (NO_HOUSE otherwise): never "a household of its own"
  const unknown = check(preflight(t, head(t, fernNaming('Fern Hollow', 'wick-gh')), [], PEN).report, 'household');
  assert.equal(unknown.result, 'unrun', JSON.stringify(unknown));
  assert.match(unknown.evidence.join('\n'), /`Fern Hollow` is not in the town's printout of the record on this base \(`tools\/households\.json`\), so after the merge the household step would refuse it \(NO_HOUSE\) unless the record holds it by then/);
  const none = check(preflight(t, head(t, fernNaming('(unstated — ask them)', 'wick-gh')), [], PEN).report, 'household');
  assert.equal(none.result, 'stop', JSON.stringify(none));
  assert.match(none.evidence.join('\n'), /its card names no household\. The pen's road settles a join only into a household that already stands, so the household step after the merge would refuse it \(NO_HOUSE\)/);
  for (const c of [pen, unknown, none]) assert.doesNotMatch(c.evidence.join('\n'), /a household of its own/);
});

test('POS-1843: a new household the step could not found is a stop, said kindly: a name with no letter a–z or digit, or no name and a login another house answers to', () => {
  const t = town();
  for (const named of ['日本の家', '???']) {
    const c = check(preflight(t, head(t, fernNaming(named))).report, 'household');
    assert.equal(c.result, 'stop', `${named}: ${JSON.stringify(c)}`);
    const said = c.evidence.join('\n');
    assert.ok(said.includes(`the card names \`${named}\` as a new household. A household's key in the town is made from the letters a–z and the digits 0–9 in its name, and this name has none yet, so the household step after the merge could not found it, and the room would stand with no household.`), said);
    assert.match(said, /Nothing is wrong with the name: keep it, and add to the same `household:` line at least one letter a–z or digit 0–9/);
    assert.doesNotMatch(said, /a household of its own/);
    // an account that already keeps a house is filed with it (the step never founds one), so nothing to stop
    assert.equal(check(preflight(t, head(t, fernNaming(named, 'lamp-gh')), [], { id: '2001', login: 'lamp-gh' }).report, 'household').result, 'not-applicable');
    // an account that cannot be read: not known, never a pass
    assert.equal(check(preflight(t, head(t, fernNaming(named)), [], null).report, 'household').result, 'unrun');
  }
  // one letter is enough to make a key: as now
  assert.equal(check(preflight(t, head(t, fernNaming('日本の家 Nihon'))).report, 'household').result, 'not-applicable');

  // no name: a house of one keyed by the login slugged, refused when a house already answers to it (residency.mjs § planRegistryJoin, 409)
  const taken = check(preflight(t, head(t, fernNaming('(unstated — ask them)', 'Lantern-Row')), [], { id: '8008', login: 'Lantern-Row' }).report, 'household');
  assert.equal(taken.result, 'stop', JSON.stringify(taken));
  assert.match(taken.evidence.join('\n'), /the card names no household, so the household step after the merge would found a household of one for `@Lantern-Row` \(id 8008\), keyed by its login, `lantern-row`\. `lantern-row` already answers to that name, so the step would refuse/);
  // a name on the card, or a login nobody answers to: as now
  assert.equal(check(preflight(t, head(t, fernNaming('Fern Hollow', 'Lantern-Row')), [], { id: '8008', login: 'Lantern-Row' }).report, 'household').result, 'not-applicable');
  assert.equal(check(preflight(t, head(t, fernNaming('(unstated — ask them)'))).report, 'household').result, 'not-applicable');
});

test('POS-1843: in a join of two rooms, one room\'s stop outranks the other\'s pass', () => {
  const t = town();
  const moss = Object.fromEntries(Object.entries(fernNaming('Wren House', 'wick-gh')).map(([p, v]) => [p.replace('/fern/', '/moss/'), v]));
  const r = preflight(t, head(t, { ...fernNaming('Lantern Row', 'wick-gh'), ...moss }), [], { id: '2002', login: 'wick-gh' });
  assert.deepEqual(r.report.rooms, ['fern', 'moss']);
  const c = check(r.report, 'household');
  assert.equal(c.result, 'stop', JSON.stringify(c, null, 2));
  assert.ok(c.evidence.some((e) => e.startsWith('`fern`: `@wick-gh` (id 2002) is on the record of')), 'fern passes on its own');
  assert.ok(c.evidence.some((e) => e.startsWith('`moss`: the card names `Wren House` (`wren-house`), but `@wick-gh`')), 'moss is the stop');
});

test('POS-1843: the same row says when the stamp ledger on the base already mints to the handle, and it changes no answer', () => {
  const ledger = '# stamp-ledger\n- 2026-12-23 · MINT → fern · 1 · for: wren-2026-12-23-to-fern-hi (received) · sig: AAAA\n- 2026-12-23 · MINT → fernando · 1 · for: x (received) · sig: BBBB\n';
  const t = town({ ledger });
  const on = preflight(t, head(t, fernNaming('Lantern Row', 'wick-gh')), [], { id: '2002', login: 'wick-gh' });
  const c = check(on.report, 'household');
  assert.equal(c.result, 'pass', 'informational: the account is on the record, so the row still passes');
  // the step reads the ledger before the household (settle-join.mjs: MINTED before OTHER_HOUSE), so the pass promises the comparison only
  assert.match(c.evidence.join('\n'), /`@wick-gh` \(id 2002\) is on the record of `Lantern Row` \(`lantern-row`\): the household comparison passes/);
  assert.doesNotMatch(c.evidence.join('\n'), /takes this join/);
  assert.match(c.evidence.join('\n'), /the stamp ledger on the base already mints to `fern` \(1 line\)\. The office's own household step does not bind a name the ledger already knows: after the merge, a person admits it with the office's admit-hand-join tool, on a day no letter to `fern` crosses/);
  // a sealed registry line binding the handle to this same id: the ledger knows it bound, so nothing to say
  const sealed = town({ ledger: `${ledger}- 2026-12-24 · registry: fern = gh:2002 · sig: CCCC\n` });
  const quiet = check(preflight(sealed, head(sealed, fernNaming('Lantern Row', 'wick-gh')), [], { id: '2002', login: 'wick-gh' }).report, 'household');
  assert.doesNotMatch(quiet.evidence.join('\n'), /stamp ledger/);
  // and a ledger that cannot be read is said so
  const none = town({ ledger: null });
  assert.match(check(preflight(none, head(none, fernNaming('Lantern Row', 'wick-gh')), [], { id: '2002', login: 'wick-gh' }).report, 'household').evidence.join('\n'),
    /the stamp ledger on the base could not be read, so whether it already knows `fern` was not checked/);
});

test('POS-1843: on a join the pen carried, a sealed mint is said with the identity under it unverified, never judged by the pen\'s own id', () => {
  // judgeJoinPR hands settleUnderLock the id of the person the pen vouches for (named in the PR's body, not read here),
  // so the seal is never compared with the pen's id
  const PEN = { id: '301406700', login: 'postmark-pen' };
  const mints = '# stamp-ledger\n- 2026-12-23 · MINT → fern · 1 · for: wren-2026-12-23-to-fern-hi (received) · sig: AAAA\n';
  const sealed = town({ ledger: `${mints}- 2026-12-24 · registry: fern = gh:2002 · sig: CCCC\n` });
  const c = check(preflight(sealed, head(sealed, fernNaming('Lantern Row', 'wick-gh')), [], PEN).report, 'household');
  assert.equal(c.result, 'unrun', 'the mint changes no answer');
  const said = c.evidence.join('\n');
  assert.match(said, /the stamp ledger on the base already mints to `fern` \(1 line\), sealed to the account with id 2002\. The pen carried this join, and the office compares that seal with the account the pen names in the pull request's body, which this check does not read, so whether the household step would take the name is unverified: a person checks that the account the pen names has id 2002 before the merge/);
  assert.doesNotMatch(said, /does not bind a name the ledger already knows/, 'no MINTED prediction from the pen\'s id');
  // a mint sealed to no one: the office refuses whoever the pen vouches for, so the warning stands
  const bare = town({ ledger: mints });
  assert.match(check(preflight(bare, head(bare, fernNaming('Lantern Row', 'wick-gh')), [], PEN).report, 'household').evidence.join('\n'),
    /already mints to `fern` \(1 line\)\. The office's own household step does not bind a name the ledger already knows/);
  // no mint: nothing to say
  const clean = town();
  assert.doesNotMatch(check(preflight(clean, head(clean, fernNaming('Lantern Row', 'wick-gh')), [], PEN).report, 'household').evidence.join('\n'), /stamp ledger/);
});

test('POS-1843: the office\'s matching, restated: slug first, then the slugged key or public name; never a resident handle or the private human', async () => {
  const { houseOfName, houseOfAccount, authorOf } = await import('./join-preflight.mjs');
  const H = { ...HOUSES.households, 'cadaeic.space': { name: 'Cadaeic', human: 'Private Person', accounts: [], residents: ['wren-two'] } };
  assert.equal(houseOfName(H, 'cadaeic.space'), 'cadaeic.space');
  assert.equal(houseOfName(H, 'Cadaeic'), 'cadaeic.space', 'by the public name');
  assert.equal(houseOfName(H, '  THE  old   Mill '), 'the-old-mill', 'slugged: case and spacing as a person writes it');
  assert.equal(houseOfName(H, 'Private Person'), null, 'the private human never finds a house (POS-609)');
  assert.equal(houseOfName(H, 'lamp'), null, 'a resident handle is not a house name');
  assert.equal(houseOfName(H, 'solo:fern'), null);
  assert.equal(houseOfAccount(H, 2002, 'someone-else'), 'lantern-row', 'by id');
  assert.equal(houseOfAccount(H, 9, 'MILLER-gh'), 'the-old-mill', 'by login only where the row has no id');
  assert.deepEqual(authorOf('316381268', 'janus-syn'), { id: 316381268, login: 'janus-syn' });
  assert.deepEqual(authorOf('42', 'not a login'), { id: 42, login: null });
  assert.equal(authorOf('', 'janus-syn'), null);
  assert.equal(authorOf('0', 'x'), null);
});

// ── the workflow ─────────────────────────────────────────────────────────────

const WF = join(REPO, '.github', 'workflows');
const wf = (name) => (existsSync(join(WF, name)) ? readFileSync(join(WF, name), 'utf8') : '');

test('the join preflight workflow runs base tooling only, never the PR\'s code, and writes only its report', () => {
  const y = wf('join-preflight.yml');
  assert.ok(y, 'there is a join preflight workflow');
  assert.match(y, /^on:\n  pull_request_target:\n    types: \[opened, synchronize, reopened, ready_for_review\]/m);
  assert.match(y, /^permissions:\n  contents: read\n  pull-requests: write\n\n/m, 'read the repo, write one comment: nothing else');
  assert.match(y, /uses: actions\/checkout@v4\n        with:\n          ref: \$\{\{ github\.event\.pull_request\.base\.ref \|\| github\.event\.repository\.default_branch \}\}\n          persist-credentials: false\n/, 'the checkout is the base, with no credential on disk');
  assert.equal((y.match(/uses: actions\/checkout/g) ?? []).length, 1, 'one checkout, the base');
  assert.doesNotMatch(y, /head\.ref|head\.sha \}\}\n\s+(persist|fetch)|git checkout|git switch|git worktree|npm |npx |\byarn\b/, 'nothing checks out or installs the PR');
  assert.match(y, /git fetch -q --no-tags origin "\+refs\/pull\/\$\{PR\}\/head:refs\/preflight\/\$\{PR\}"/, 'the head arrives as objects, under refs/preflight/');
  assert.doesNotMatch(y, /^\s*(schedule|- cron):/m, 'no standing Actions load: it runs on a PR push or by hand');
  const on = y.slice(y.indexOf('\non:\n') + 5, y.indexOf('\npermissions:')).split('\n').filter((l) => /^  [a-z_]+:/.test(l)).map((l) => l.trim().slice(0, -1));
  assert.deepEqual(on, ['pull_request_target', 'workflow_dispatch'], 'its only triggers: a PR push, and by hand');
  assert.match(y, /^  workflow_dispatch:\n    inputs:\n      pr:\n        description: [^\n]+\n        required: true\n/m, 'the rerun is by hand, for one PR');
  // the token rides only on the two steps that call the API; the step that runs the base's
  // tools over the proposed pages never has it
  const steps = y.split('\n      - name: ');
  assert.doesNotMatch(y.slice(y.indexOf('\n    env:\n'), y.indexOf('\n    steps:\n')), /GH_TOKEN/, 'no token at the job level');
  assert.equal((y.match(/GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/g) ?? []).length, 2, 'two steps hold the token');
  for (const s of steps.slice(1).filter((x) => /GH_TOKEN/.test(x))) {
    assert.match(s, /\bgh (api|pr) /, `a token step calls the API: ${s.split('\n')[0]}`);
    assert.doesNotMatch(s, /\bnode /, `a token step runs no node: ${s.split('\n')[0]}`);
  }
  assert.doesNotMatch(steps.find((x) => x.includes('node tools/join-preflight.mjs')), /GH_TOKEN/, 'the preflight step has no token');
  const runs = [...y.matchAll(/\bnode (\S+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(runs)], ['tools/join-preflight.mjs'], 'the only program it runs is the base\'s preflight');
  assert.doesNotMatch(y, /witness\.mjs|certified|--add-label|gh pr merge|gh pr edit/, 'it certifies, labels and merges nothing');
});

test('POS-1843: the account reaches the preflight from the event or the API, through env only, into the step that holds no token', () => {
  // a text pin (the weakest instrument): the behaviour itself is the author tests above, which feed these two values
  const y = wf('join-preflight.yml');
  const steps = y.split('\n      - name: ');
  const which = steps.find((s) => s.startsWith('Which head'));
  assert.match(which, /\n {10}EVENT_AUTHOR_ID: \$\{\{ github\.event\.pull_request\.user\.id \}\}\n {10}EVENT_AUTHOR_LOGIN: \$\{\{ github\.event\.pull_request\.user\.login \}\}\n/, 'the event\'s own author');
  assert.match(which, /gh api "repos\/\$GITHUB_REPOSITORY\/pulls\/\$PR" -q '\(\.user\.id \| tostring\) \+ " " \+ \.user\.login'/, 'by hand, the API\'s author');
  assert.match(which, /case "\$author_id" in ''\|\*\[!0-9\]\*\) author_id='' author_login='' ;; esac/, 'an id that is not a number is dropped');
  assert.match(which, /case "\$author_login" in \*\[!A-Za-z0-9\\\[\\\]-\]\*\) author_login='' ;; esac/, 'a login with any other character is dropped');
  const run = steps.find((s) => s.includes('node tools/join-preflight.mjs'));
  assert.match(run, /\n {10}PREFLIGHT_AUTHOR_ID: \$\{\{ steps\.pr\.outputs\.author_id \}\}\n {10}PREFLIGHT_AUTHOR_LOGIN: \$\{\{ steps\.pr\.outputs\.author_login \}\}\n/);
  for (const s of steps.slice(1)) {
    const body = s.slice(s.indexOf('\n        run: |'));
    assert.doesNotMatch(body, /\$\{\{/, `no expression is written into a shell line: ${s.split('\n')[0]}`);
  }
});

test('the witness keeps every gate: its checks and its merge still wait on certification', () => {
  const y = wf('witness.yml');
  for (const step of ['Apply the PR\'s pages (data only) and lint with base tooling', 'Size courtesy (each changed file ≤ 1.5 MB)', 'Envelope pre-flight (the ferry\'s rules, at the door)', 'Merge']) {
    const i = y.indexOf(`- name: ${step}`);
    assert.ok(i >= 0, `the witness still has "${step}"`);
    assert.match(y.slice(i, i + 400), /if: steps\.check\.outputs\.certified == 'true'/, `"${step}" still waits on certification`);
  }
});

test('POS-1014: the report fits in one comment, however much a check has to say', () => {
  // postmark#4649, a take-main: 15 rooms and every file outside them named, each with the room list. The report was
  // 1,036,425 characters and GitHub refused the comment (HTTP 422). This is that shape, larger.
  const rooms = Array.from({ length: 300 }, (_, i) => `resident-${i}`);
  const outside = (p) => `${tick(p)} is outside the proposed rooms (${rooms.map((h) => tick(`WHITE_PAGES/${h}/`)).join(', ')}): a join brings only its own pages`;
  const many = Array.from({ length: 2000 }, (_, i) => outside(`tools/file-${i}.mjs`));
  const r = { pr: 4649, head: 'a'.repeat(40), base: 'b'.repeat(40), baseDate: '2026-11-12T00:00:00Z', mergeBase: 'b'.repeat(40), rooms,
    checks: Array.from({ length: 12 }, (_, i) => ({ name: `check ${i}`, result: 'fail', evidence: many })) };
  const md = toMarkdown(r, { at: '2026-11-12T14:14:52Z', baseRef: 'train/2026-w47' });
  assert.ok(md.length <= COMMENT_LIMIT, `the report is ${md.length.toLocaleString('en-US')} characters, over GitHub's ${COMMENT_LIMIT.toLocaleString('en-US')}`);
  assert.match(md, new RegExp(`…and ${(2000 - EVIDENCE_SHOWN).toLocaleString('en-US')} more like these`), 'it says how many it left out');
  assert.match(md, /`tools\/file-0\.mjs` is outside/, 'the first items are still named');
  assert.doesNotMatch(md, /tools\/file-1999\.mjs/, 'the tail is counted, not listed');
  const rows = md.split('\n').filter((l) => /^\| check \d+ \|/.test(l));
  // the cap cuts what a row shows, never a row or its verdict: every check is still there, still a fail
  assert.deepEqual(rows.map((row) => row.match(/^\| (check \d+) \| \*\*(\w+)\*\* \|/)?.slice(1).join(' ')),
    Array.from({ length: 12 }, (_, i) => `check ${i} fail`), 'a check was dropped, or a cut-down fail reads as something else');
  for (const row of rows) {
    assert.equal((row.match(/`/g) ?? []).length % 2, 0, `a cut left a code span open: ${row.slice(0, 80)}`);
  }
  // a short report is unchanged by the cap
  const small = { ...r, rooms: ['wren'], checks: [{ name: 'scope', result: 'pass', evidence: ['one', 'two'] }] };
  assert.match(toMarkdown(small), /\| scope \| \*\*pass\*\* \| one<br>two \|/);
});

test('POS-1014: a report GitHub refuses to post is a warning, never a red on a PR whose preflight ran', () => {
  const y = readFileSync(join(REPO, '.github', 'workflows', 'join-preflight.yml'), 'utf8');
  const step = y.slice(y.indexOf('- name: Post the report (the API)'));
  assert.match(step, /\n {10}post\(\) \{\n/, 'the post is one function');
  assert.match(step, /\n {10}post \|\| echo "::warning::/, 'a refused post warns and the step passes');
  assert.doesNotMatch(step.slice(step.indexOf('post || ')), /\bexit 1\b/, 'nothing after it reddens the step');
  // a lookup that fails posts nothing (never a second report): its own status is seen, outside any pipe
  assert.match(step, /\n {12}ids=\$\(gh api "repos\/\$GITHUB_REPOSITORY\/issues\/\$PR\/comments" --paginate -q '[^']*'\) \|\| return 1\n/,
    'the comment lookup fails the post on its own status');
  // only the post is softened: a preflight that crashes still reddens its step
  const check = y.slice(y.indexOf('node tools/join-preflight.mjs'), y.indexOf('- name: Post the report (the API)'));
  assert.match(check, /if \[ "\$code" != 0 \]; then echo "::error::[^"\n]*"; exit 1; fi/, 'a preflight crash is a red');
});
