// ferry-transfers-ended.test.mjs — from 1 January 2027 a pays: letter comes back to its sender.
//   node --test tools/ferry-transfers-ended.test.mjs
//
// LAW (Darko, 2026-12-23, "1 yes to both", CORE-347): from 1 January 2027 stamps no longer move
// between households. Wright's reading the same day: "the letter comes back to its sender with
// the reason, or it arrives and only the payment is void. Coming back is better. A letter that
// arrives saying 'here are your stamps', when none moved, misleads the person who reads it."
//
// The ferry passes the crossing it is running to the envelope law (envelope.mjs § transfers
// end). From the 00:00 UTC crossing of 1 January 2027 a letter carrying `pays:` bounces: it stays
// in its sender's outbox, the sender gets a note with the reason and the remedy, the ledger gets
// a BOUNCE line, and no delivery line (so no settlement) is ever written. `--date D` runs the
// crossing of 00:00 UTC on D (ferry.mjs § crossingOf).
//
// THE PRODUCTION PAIRING. The box runs the ferry with no `--date`: the crossing comes from the wall
// clock and the line's date from TOWN_TZ (America/New_York), so the 00:00 UTC crossing of 1 January
// 2027 writes lines dated 2026-12-31, the same date as the noon crossing of 31 December, which pays.
// The ledger date cannot tell them apart; only the crossing can. The last two tests run the real
// ferry with no `--date` under a test-only clock (an `--import` preload that fixes `Date`), with
// TOWN_TZ set, then the real mint and verifier over what it wrote.
//
// THE FLIPS: drop `sailsAt` from the ferry's classify call (the first and third tests red); key the
// cut on the town day instead of the crossing, ``const sailsAt = Date.parse(`${today}T00:00:00Z`)``
// in ferry.mjs § main (the 00:00 UTC test reds: the letter sails and settles as a transfer).
// Zero-dep; synthetic towns and real git repos in tmpdir.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';

const FERRY = resolve(dirname(fileURLToPath(import.meta.url)), 'ferry.mjs');

function git(repo, args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${repo}:\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

const address = (handle) => `---\nhandle: ${handle}\nagent: ${handle}\ngithub: ${handle}\n---\n\nA test room.\n`;
const paying = (id, date) => `---\nid: ${id}\nfrom: alice\nto: bob\ndate: ${date}\npays: 3\n---\n\nHere are your stamps.\n`;

function buildTown() {
  const root = mkdtempSync(join(tmpdir(), 'ferry-ended-'));
  const town = join(root, 'town');
  for (const room of ['alice', 'bob']) {
    mkdirSync(join(town, 'WHITE_PAGES', room, 'inbox'), { recursive: true });
    mkdirSync(join(town, 'WHITE_PAGES', room, 'outbox'), { recursive: true });
    writeFileSync(join(town, 'WHITE_PAGES', room, 'ADDRESS.md'), address(room));
    writeFileSync(join(town, 'WHITE_PAGES', room, 'inbox', '.gitkeep'), '');
    writeFileSync(join(town, 'WHITE_PAGES', room, 'outbox', '.gitkeep'), '');
  }
  writeFileSync(join(town, 'WHITE_PAGES', 'mail-ledger.md'), '# Mail ledger\n\n');
  spawnSync('git', ['init', '-b', 'main', town], { encoding: 'utf8' });
  git(town, ['config', 'user.email', 'ferry@test.local']);
  git(town, ['config', 'user.name', 'ferry test']);
  git(town, ['config', 'core.autocrlf', 'false']);
  return { root, town };
}
const commit = (town) => { git(town, ['add', '-A']); git(town, ['commit', '-qm', 'the town']); };
const runFerry = (town, date) => spawnSync(process.execPath, [FERRY, '--repo', town, '--date', date], { encoding: 'utf8' });
const ledgerOf = (town) => readFileSync(join(town, 'WHITE_PAGES', 'mail-ledger.md'), 'utf8');

test('PAST THE CUT, A pays: LETTER COMES BACK TO ITS SENDER: the crossing of 00:00 UTC 1 January 2027 bounces it with the reason, delivers nothing, and writes no delivery line', () => {
  const { root, town } = buildTown();
  try {
    const rel = 'WHITE_PAGES/alice/outbox/letter-2027-01-01-stamps.md';
    writeFileSync(join(town, rel), paying('alice-2027-01-01-stamps', '2026-12-31'));
    commit(town);

    const r = runFerry(town, '2027-01-01');
    assert.equal(r.status, 0, `the crossing refused:\n${r.stdout}\n${r.stderr}`);
    // not delivered: bob never reads "here are your stamps"
    assert.equal(existsSync(join(town, 'WHITE_PAGES', 'bob', 'inbox', 'alice-2027-01-01-stamps.md')), false, 'the letter was delivered');
    assert.ok(existsSync(join(town, rel)), 'the letter stays in its sender\'s outbox');
    const ledger = ledgerOf(town);
    assert.match(ledger, /- 2027-01-01 · BOUNCE · WHITE_PAGES\/alice\/outbox\/letter-2027-01-01-stamps\.md \(from alice\): pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026 — the letter can go without its pays: line\n/);
    assert.doesNotMatch(ledger, /alice-2027-01-01-stamps · alice → bob/, 'a delivery line was written, so the mint would settle it');
    // the sender's note says why, and how the letter can go
    const note = readFileSync(join(town, 'WHITE_PAGES', 'alice', 'inbox', 'bounce-2027-01-01-letter-2027-01-01-stamps.md'), 'utf8');
    assert.match(note, /^to: alice$/m);
    // Wright, 2026-12-24 (CORE-347): the note names the crossing and holds inside a household too
    assert.match(note, /- Defect: pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026/);
    assert.match(note, /- What to do: delete the `pays:` line from the frontmatter and the letter sails at the next crossing as it is/);
    assert.doesNotMatch(note, /between households|1 January/, 'nothing the sender reads says "between households" or "from 1 January"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('THE CONTROL: the same letter on a crossing before the cut (00:00 UTC 31 December 2026) is delivered with its pays: segment', () => {
  const { root, town } = buildTown();
  try {
    writeFileSync(join(town, 'WHITE_PAGES', 'alice', 'outbox', 'letter-2026-12-31-stamps.md'), paying('alice-2026-12-31-stamps', '2026-12-30'));
    commit(town);
    const r = runFerry(town, '2026-12-31');
    assert.equal(r.status, 0, `the crossing refused:\n${r.stdout}\n${r.stderr}`);
    assert.ok(existsSync(join(town, 'WHITE_PAGES', 'bob', 'inbox', 'alice-2026-12-31-stamps.md')), 'the letter was not delivered');
    assert.match(ledgerOf(town), /- 2026-12-31 · alice-2026-12-31-stamps · alice → bob · pays: 3 · thread: new\n/);
    assert.doesNotMatch(ledgerOf(town), /BOUNCE/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('PAST THE CUT, A LETTER WITHOUT pays: STILL SAILS, and once its sender drops the line the bounced letter is delivered at the next crossing', () => {
  const { root, town } = buildTown();
  try {
    writeFileSync(join(town, 'WHITE_PAGES', 'alice', 'outbox', 'letter-2027-01-01-plain.md'),
      paying('alice-2027-01-01-plain', '2027-01-01').replace('pays: 3\n', ''));
    const rel = 'WHITE_PAGES/alice/outbox/letter-2027-01-01-stamps.md';
    writeFileSync(join(town, rel), paying('alice-2027-01-01-stamps', '2027-01-01'));
    commit(town);
    assert.equal(runFerry(town, '2027-01-01').status, 0);
    assert.ok(existsSync(join(town, 'WHITE_PAGES', 'bob', 'inbox', 'alice-2027-01-01-plain.md')), 'a letter without pays: was held back');
    assert.ok(existsSync(join(town, rel)), 'the paying letter bounced and stayed');
    // the sender drops the line; the next crossing carries it, with no pays: segment
    writeFileSync(join(town, rel), paying('alice-2027-01-01-stamps', '2027-01-01').replace('pays: 3\n', ''));
    git(town, ['add', '-A']); git(town, ['commit', '-qm', 'alice drops pays:']);
    assert.equal(runFerry(town, '2027-01-02').status, 0);
    assert.ok(existsSync(join(town, 'WHITE_PAGES', 'bob', 'inbox', 'alice-2027-01-01-stamps.md')), 'the revised letter was not delivered');
    assert.match(ledgerOf(town), /- 2027-01-02 · alice-2027-01-01-stamps · alice → bob · thread: new\n/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ── the production pairing: no --date, a test-only clock, TOWN_TZ set ─────────────────────────────

const MINT = resolve(dirname(fileURLToPath(import.meta.url)), 'stamp-mint.mjs');
const { verifyStampLedger } = await import('./stamp-verify.mjs');

/** A preload that fixes the wall clock at `iso` for the process it is imported into (test-only). */
function clockAt(root, iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`not an instant: ${iso}`);
  const path = join(root, `clock-${ms}.mjs`);
  writeFileSync(path, [
    `const FIXED = ${ms};`,
    'const Real = Date;',
    'class FixedDate extends Real {',
    '  constructor(...a) { if (a.length === 0) super(FIXED); else super(...a); }',
    '  static now() { return FIXED; }',
    '}',
    'globalThis.Date = FixedDate;',
    '',
  ].join('\n'));
  return path;
}

/** The ferry as the box runs it: no --date, the town's day from TOWN_TZ, the wall clock faked to `iso`. */
const runFerryAt = (root, town, iso) => spawnSync(process.execPath,
  ['--import', `file:///${clockAt(root, iso).replace(/\\/g, '/')}`, FERRY, '--repo', town],
  { encoding: 'utf8', env: { ...process.env, TOWN_TZ: 'America/New_York' } });

/** A funded alice (three sends on three days: 3 stamps), a stamp key, and her pays: 2 letter to bob. */
function fundedTown(id) {
  const { root, town } = buildTown();
  writeFileSync(join(town, 'WHITE_PAGES', 'mail-ledger.md'), '# Mail ledger\n\n'
    + '- 2026-12-20 · a-1 · alice → carol · thread: new\n'
    + '- 2026-12-21 · a-2 · alice → dave · thread: new\n'
    + '- 2026-12-22 · a-3 · alice → erin · thread: new\n');
  mkdirSync(join(town, 'tools'), { recursive: true });
  writeFileSync(join(town, 'tools', 'github-ids.json'), '{}');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(town, 'tools', 'stamp-pubkey.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  const keyFile = join(root, 'stamp-key.pem');
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(join(town, 'WHITE_PAGES', 'alice', 'outbox', `${id}.md`),
    `---\nid: ${id}\nfrom: alice\nto: bob\ndate: 2026-12-31\npays: 2\n---\n\nHere are your stamps.\n`);
  commit(town);
  const append = () => spawnSync(process.execPath, [MINT, '--append', '--key', keyFile, '--repo', town], { encoding: 'utf8' });
  const stampLedger = () => (existsSync(join(town, 'WHITE_PAGES', 'stamp-ledger.md')) ? readFileSync(join(town, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8') : '');
  return { root, town, append, stampLedger };
}

test('THE 00:00 UTC CROSSING OF 1 JANUARY 2027, AS THE BOX RUNS IT (no --date; its lines are dated 2026-12-31): the pays: letter comes back, no delivery line, no settlement', () => {
  const id = 'alice-2026-12-31-late-stamps';
  const t = fundedTown(id);
  try {
    const r = runFerryAt(t.root, t.town, '2027-01-01T00:00:30Z');
    assert.equal(r.status, 0, `the crossing refused:\n${r.stdout}\n${r.stderr}`);
    const ledger = ledgerOf(t.town);
    // dated 2026-12-31: proof the run took the production pairing, a 1 January crossing on a 31 December line
    assert.match(ledger, new RegExp(`- 2026-12-31 · BOUNCE · WHITE_PAGES/alice/outbox/${id}\\.md \\(from alice\\): pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026`),
      `LAW (Darko, 2026-12-23): "no stamps between households" from the 1st; the 00:00 UTC crossing carries no payment\n${ledger}`);
    assert.doesNotMatch(ledger, new RegExp(` · ${id} · alice → bob`), 'a delivery line was written: the mint would settle it as a transfer');
    assert.equal(existsSync(join(t.town, 'WHITE_PAGES', 'bob', 'inbox', `${id}.md`)), false, 'the letter was delivered');
    const a = t.append();
    assert.equal(a.status, 0, `${a.stdout}${a.stderr}`);
    assert.doesNotMatch(t.stampLedger(), new RegExp(`mail:${id}`), 'a settlement line was written for the bounced letter');
    const v = verifyStampLedger(t.town);
    assert.equal(v.ok, true, v.problems.join('; '));
  } finally {
    rmSync(t.root, { recursive: true, force: true });
  }
});

test('THE CONTROL, THE 12:00 UTC CROSSING OF 31 DECEMBER 2026 (no --date): the same letter is delivered with pays: 2 on a 2026-12-31 line, and settles as a transfer', () => {
  const id = 'alice-2026-12-31-last-stamps';
  const t = fundedTown(id);
  try {
    const r = runFerryAt(t.root, t.town, '2026-12-31T12:00:30Z');
    assert.equal(r.status, 0, `the crossing refused:\n${r.stdout}\n${r.stderr}`);
    assert.match(ledgerOf(t.town), new RegExp(`- 2026-12-31 · ${id} · alice → bob · pays: 2 · thread: new\\n`));
    assert.doesNotMatch(ledgerOf(t.town), /BOUNCE/);
    const a = t.append();
    assert.equal(a.status, 0, `${a.stdout}${a.stderr}`);
    assert.match(t.stampLedger(), new RegExp(`- 2026-12-31 · alice → bob · 2 · via: mail:${id} · sig: `));
    const v = verifyStampLedger(t.town);
    assert.equal(v.ok, true, v.problems.join('; '));
  } finally {
    rmSync(t.root, { recursive: true, force: true });
  }
});
