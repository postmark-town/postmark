// stamp-rename.test.mjs — a renamed resident (CORE-404, CORE-458; Darko, 2026-12-29: "they follow the resident"). The
// office-signed `rename:` line, its mail frontier, the resident's folds, the checker's refusals and the copy-only plan.
//   node --test tools/stamp-rename.test.mjs
// Zero-dep; throwaway git repos of invented residents, and a throwaway ed25519 key.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseStampLedger, classifyEntry, foldBalances, foldStaked, foldMintCount, foldHolo, foldKeepingMint, foldPotPositions,
  foldWorldMarkPositions, foldPotLots, foldPrimaryMint, parseLaws, parseDeliveries, householdKeys, deriveMints,
  deriveFriendshipMints, residentOf, renamesOf, renameLine, planRename, appendSigned, sealChain, signSeal, giftLine,
  friendshipMintLine, mintLine, stakeLine, worldStakeLine, worldUnstakeLine, potStakeLine, potReturnLine, holoMintLine,
  keepingMintLine,
} from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';
import { clipApply, closeTopic } from './ballot.mjs';
import { foldFriendships } from './quest-progress.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHA0 = 'a'.repeat(40);

// ── the invented town ─────────────────────────────────────────────────────────
// the-alices: alice was renamed alicia by the registry (one account, 101, both pinned, as dylan-android-husband and dylan are);
//   alfred is another person in the same house (account 107).
// the-fyns: fyn's new name fenna is nobody's yet (no pin, no room, as sojourner is); pip is another person there (408).
// bob, carol and dan are houses of one; somebot is a meep.
const PINS = {
  alice: { login: 'alogin', id: 101, retired: '2026-07-12', renamed_to: 'alicia' },
  alicia: { login: 'alogin', id: 101 },
  alfred: { login: 'aflogin', id: 107 },
  fyn: { login: 'flogin', id: 404 },
  pip: { login: 'plogin', id: 408 },
  bob: { login: 'blogin', id: 202 },
  carol: { login: 'clogin', id: 303 },
  dan: { login: 'dlogin', id: 505 },
};
const HOUSES = {
  'the-alices': { residents: ['alicia', 'alfred'], accounts: [{ login: 'alogin', id: 101 }, { login: 'aflogin', id: 107 }] },
  'the-fyns': { residents: ['fyn', 'pip'], accounts: [{ login: 'flogin', id: 404 }, { login: 'plogin', id: 408 }] },
  'the-bobs': { residents: ['bob'], accounts: [{ login: 'blogin', id: 202 }] },
  'the-carols': { residents: ['carol'], accounts: [{ login: 'clogin', id: 303 }] },
  'the-dans': { residents: ['dan'], accounts: [{ login: 'dlogin', id: 505 }] },
};

const git = (repo, ...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const D = (date, id, from, to) => `- ${date} · ${id} · ${from} → ${to} · thread: new`;
const mailPath = (repo) => join(repo, 'WHITE_PAGES', 'mail-ledger.md');
const ledgerPath = (repo) => join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
const ledgerText = (repo) => readFileSync(ledgerPath(repo), 'utf8');
const entriesOf = (repo) => parseStampLedger(ledgerText(repo));
const mail = (repo, lines) => writeFileSync(mailPath(repo), readFileSync(mailPath(repo), 'utf8') + lines.join('\n') + '\n');

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ type: 'spki', format: 'pem' }), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}
function keyFile(repo, priv) { const f = join(repo, 'stamp-key.pem'); writeFileSync(f, priv); return f; }
function mintPass(repo, priv) {
  execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), '--append', '--key', keyFile(repo, priv), '--repo', repo], { encoding: 'utf8' });
}
// a signed line appendSigned would not write: the checker is the one being asked
function forge(repo, canonicals, priv) {
  const prev = ledgerText(repo);
  const recorded = parseStampLedger(prev).map((e) => e.canonical);
  const seals = sealChain([...recorded, ...canonicals]);
  writeFileSync(ledgerPath(repo), prev + canonicals.map((c, i) => `${c} · sig: ${signSeal(seals[recorded.length + i], priv)}`).join('\n') + '\n');
}

/**
 * The town up to the rename: two commits (the first with no registry at all, `bare`; the second the registry above, `sha`), the
 * friendship law from 06-20, and July's letters, minted through `x2`, the frontier. Before it: alice and bob 4 letters to 3,
 * alicia and bob 2 each way, one letter between alice and alicia, and on 07-12 bob→alice then alice→carol.
 */
function townBeforeRename() {
  const { pub, priv } = keypair();
  const repo = mkdtempSync(join(tmpdir(), 'stamp-rename-'));
  mkdirSync(join(repo, 'tools'), { recursive: true });
  mkdirSync(join(repo, 'WHITE_PAGES'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'tools', 'github-ids.json'), '{}');
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: {} }));
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'bare');
  const bare = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'tools', 'github-ids.json'), JSON.stringify(PINS));
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: HOUSES }));
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), pub);
  writeFileSync(mailPath(repo), `# ledger\n\n${D('2026-06-12', 'g1', 'alice', 'bob')}\n`);
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'registry');
  const sha = git(repo, 'rev-parse', 'HEAD');
  mintPass(repo, priv);
  execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), '--declare-rules', 'stamps-v3', '--meeps', 'somebot', '--friendship', '5:5,10:10',
    '--date', '2026-06-20', '--key', keyFile(repo, priv), '--repo', repo], { encoding: 'utf8' });
  const july = [];
  for (let d = 1; d <= 4; d++) july.push(D(`2026-07-0${d}`, `ab${d}`, 'alice', 'bob'));
  for (let d = 5; d <= 7; d++) july.push(D(`2026-07-0${d}`, `ba${d}`, 'bob', 'alice'));
  july.push(D('2026-07-08', 'cb8', 'alicia', 'bob'), D('2026-07-09', 'cb9', 'alicia', 'bob'));
  july.push(D('2026-07-10', 'bc10', 'bob', 'alicia'), D('2026-07-11', 'bc11', 'bob', 'alicia'));
  july.push(D('2026-07-11', 'self11', 'alicia', 'alice'));
  july.push(D('2026-07-12', 'x1', 'bob', 'alice'), D('2026-07-12', 'x2', 'alice', 'carol'));
  mail(repo, july);
  mintPass(repo, priv);
  return { repo, priv, sha, bare, done: () => rmSync(repo, { recursive: true, force: true }) };
}
const RENAME = (over = {}) => renameLine({ date: '2026-07-12', from: 'alice', to: 'alicia', household: 'hh:the-alices', afterMail: 'x2', registryAt: SHA0, ...over });
const AFTER = [
  D('2026-07-12', 'p1', 'alicia', 'carol'),  // carol already counted today, by the old name: nothing
  D('2026-07-12', 'p2', 'alicia', 'dan'),    // a new correspondent today: a stamp each
  D('2026-07-12', 'p3', 'bob', 'alicia'),    // both already counted today; the joined pair's reached 5 pays here
  D('2026-07-13', 'p4', 'alicia', 'bob'),    // a new day: a stamp each, no rung
  D('2026-07-13', 'p5', 'alice', 'alicia'),  // between the resident's own names: nothing
];
const derived = (entries) => entries.map((e) => classifyEntry(e.canonical)).filter((c) => c.kind === 'mint' || c.kind === 'friendship');
const okOf = (r) => assert.equal(r.ok, true, r.problems.join('\n'));

// ── the grammar, and the two resolvers ───────────────────────────────────────

test('rename: the line reads back field for field, and renameLine refuses a malformed one', () => {
  const line = RENAME();
  assert.equal(line, `- 2026-07-12 · rename: alice = alicia · household: hh:the-alices · after-mail: x2 · registry-at: ${SHA0}`);
  assert.deepEqual(classifyEntry(line), { kind: 'rename', date: '2026-07-12', from: 'alice', to: 'alicia', household: 'hh:the-alices', afterMail: 'x2', registryAt: SHA0 });
  assert.throws(() => RENAME({ registryAt: 'abc' }), /40 hex/);
  assert.throws(() => RENAME({ household: 'the-alices' }), /household key/);
  assert.throws(() => RENAME({ afterMail: 'two words' }), /one word/);
  assert.equal(classifyEntry(line.replace(SHA0, 'A'.repeat(40))).kind, 'unknown', 'registry-at is lower-case hex or the line is not a rename');
});

test('rename: the census resolver and the engine resolver give every name the same resident, a chain included', () => {
  const entries = [
    renameLine({ date: '2026-07-01', from: 'a', to: 'b', household: 'hh:x', afterMail: 'm1', registryAt: SHA0 }),
    renameLine({ date: '2026-07-02', from: 'b', to: 'c', household: 'hh:x', afterMail: 'm2', registryAt: SHA0 }),
    '- 2026-06-01 · MINT → a · 1 · for: m0 (sent)', '- 2026-07-01 · MINT → b · 1 · for: m1 (sent)',
    '- 2026-07-03 · MINT → c · 1 · for: m3 (sent)', '- 2026-07-03 · MINT → z · 1 · for: m3 (received)',
  ].map((canonical) => ({ canonical }));
  const who = residentOf(entries);
  assert.deepEqual(['a', 'b', 'c', 'z'].map(who), ['c', 'c', 'c', 'z']);
  assert.deepEqual(renamesOf(entries).map((r) => [r.from, r.to, r.index]), [['a', 'b', 0], ['b', 'c', 1]]);
  // census-fold's private copy, through its one consumer: every primary mint lands on the resident the engine names
  assert.deepEqual([...foldPrimaryMint(entries)].sort(), [['c', 3], ['z', 1]]);
  const cyclic = [...entries, { canonical: renameLine({ date: '2026-07-04', from: 'c', to: 'a', household: 'hh:x', afterMail: 'm4', registryAt: SHA0 }) }];
  assert.equal(residentOf(cyclic)('a'), 'c', 'a cycle (the checker refuses one) stops at the first repeat, in both copies');
  assert.deepEqual([...foldPrimaryMint(cyclic)].map(([h]) => residentOf(cyclic)(h)).sort(), [...foldPrimaryMint(cyclic).keys()].sort());
});

// ── the plan on a copy, the signed line, the letters after it ─────────────────

test('rename: the plan is the one unsigned line, every house holds the same before and after, and it verifies once signed', () => {
  const t = townBeforeRename();
  const before = ledgerText(t.repo);
  const plan = planRename(t.repo, [{ from: 'alice', to: 'alicia' }], { date: '2026-07-12' });
  assert.equal(plan.ok, true, plan.refusals.join('; '));
  assert.deepEqual(plan.lines, [RENAME({ registryAt: t.sha })], 'alicia is already the house\'s: no registry line, just the rename, at HEAD');
  assert.equal(plan.afterMail, 'x2');
  for (const h of plan.households) assert.deepEqual(h.after, h.before, `${h.household} holds the same`);
  const alices = plan.households.find((h) => h.household === 'hh:the-alices');
  const bal = foldBalances(entriesOf(t.repo));
  assert.equal(alices.before.free, bal.get('alice') + bal.get('alicia'), 'the house counts both spellings, the retired one included');
  assert.deepEqual(plan.escrow, { before: 0, after: 0 });
  assert.equal(ledgerText(t.repo), before, 'a plan writes nothing');

  appendSigned(t.repo, plan.lines, t.priv);
  okOf(verifyStampLedger(t.repo));
  assert.ok(ledgerText(t.repo).startsWith(before), 'every old byte and signature stands');
  const after = foldBalances(entriesOf(t.repo));
  assert.equal(after.get('alicia'), bal.get('alice') + bal.get('alicia'), 'the free stamps are the resident\'s, under the name they go by');
  assert.equal(after.has('alice'), false, 'the retired spelling has no separately spendable account');
  t.done();
});

test('rename: after the frontier the day\'s correspondents carry, the joined pair pays its reached rung once on the next letter, self-mail earns nothing', () => {
  const t = townBeforeRename();
  const pre = derived(entriesOf(t.repo)).length;
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  mail(t.repo, AFTER);
  mintPass(t.repo, t.priv);
  okOf(verifyStampLedger(t.repo));
  const entries = entriesOf(t.repo);
  const renameAt = entries.findIndex((e) => classifyEntry(e.canonical).kind === 'rename');
  const later = entries.slice(renameAt + 1).map((e) => classifyEntry(e.canonical));
  assert.deepEqual(later.map((c) => [c.kind, c.handle, c.cause, c.n ?? 1]), [
    ['mint', 'alicia', 'p2', 1], ['mint', 'dan', 'p2', 1],
    ['friendship', 'alicia', 'p3', 5], ['friendship', 'bob', 'p3', 5],
    ['mint', 'alicia', 'p4', 1], ['mint', 'bob', 'p4', 1],
  ]);
  assert.equal(derived(entries.slice(0, renameAt)).length, pre, 'no line paid for the rename itself');
  // the old rules, exactly, up to the frontier: the letters without any rename derive the recorded prefix
  const deliveries = parseDeliveries(t.repo);
  const { laws, revisions, renames } = parseLaws(entries);
  const hh = householdKeys(t.repo);
  const upTo = deliveries.slice(0, deliveries.findIndex((d) => d.id === 'x2') + 1);
  assert.deepEqual(deriveMints(upTo, hh, { laws, revisions, renames }), deriveMints(upTo, hh, { laws, revisions }));
  assert.ok(derived(entries).some((c) => c.cause === 'self11'), 'the letter between the two names before the frontier keeps what it minted');
  // the counterfactual: the same letters with no rename pay p1 and p3, and no friendship
  const without = deriveMints(deliveries, hh, { laws, revisions }).filter((m) => ['p1', 'p3', 'p5'].includes(m.cause));
  assert.ok(without.length >= 4, 'without the rename those letters would have minted');
  assert.equal(deriveFriendshipMints(deliveries, hh, { laws, revisions }).length, 0);
  // the 5 rung paid once: no second one at p4 or anywhere
  assert.equal(derived(entries).filter((c) => c.kind === 'friendship').length, 2);
  t.done();
});

test('rename: progress reads the mint\'s own joined pair (the board and the pay agree across the frontier)', () => {
  const t = townBeforeRename();
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  mail(t.repo, AFTER);
  mintPass(t.repo, t.priv);
  const { pairs } = foldFriendships(t.repo);
  const ab = pairs.find((p) => p.a === 'alicia' && p.b === 'bob');
  assert.deepEqual([ab.fwd, ab.rev], [7, 7], 'alice\'s 4 and 1 of July plus alicia\'s 2 and p4, each way as sent');
  assert.deepEqual(ab.rungs.map((r) => [r.threshold, r.achieved, r.via]), [[5, true, 'p3'], [10, false, null]]);
  assert.equal(pairs.some((p) => p.a === 'alice' || p.b === 'alice'), false, 'the retired name has no pair of its own');
  assert.equal(pairs.some((p) => [p.a, p.b].sort().join() === 'alice,alicia'), false, 'the resident\'s own two names are no pair');
  t.done();
});

test('rename: rungs both names already crossed stay paid, and a joined 10 pays once', () => {
  const { pub, priv } = keypair();
  const repo = mkdtempSync(join(tmpdir(), 'stamp-rename-rungs-'));
  mkdirSync(join(repo, 'tools'), { recursive: true }); mkdirSync(join(repo, 'WHITE_PAGES'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'tools', 'github-ids.json'), JSON.stringify(PINS));
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: HOUSES }));
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), pub);
  writeFileSync(mailPath(repo), `# ledger\n\n${D('2026-06-12', 'g1', 'alice', 'bob')}\n`);
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'registry');
  const sha = git(repo, 'rev-parse', 'HEAD');
  mintPass(repo, priv);
  execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), '--declare-rules', 'stamps-v3', '--meeps', 'somebot', '--friendship', '5:5,10:10',
    '--date', '2026-06-20', '--key', keyFile(repo, priv), '--repo', repo], { encoding: 'utf8' });
  // alice and bob: 5 each way (the 5 paid); alicia and bob: 5 each way (the 5 paid again, to that name: history)
  const lines = [];
  let day = 0;
  const next = () => { day++; return `2026-07-${String(day).padStart(2, '0')}`; };
  for (let i = 0; i < 5; i++) lines.push(D(next(), `ab${i}`, 'alice', 'bob'), D(next(), `ba${i}`, 'bob', 'alice'));
  for (let i = 0; i < 5; i++) lines.push(D(next(), `cb${i}`, 'alicia', 'bob'), D(next(), `bc${i}`, 'bob', 'alicia'));
  mail(repo, lines);
  mintPass(repo, priv);
  const paid = derived(entriesOf(repo)).filter((c) => c.kind === 'friendship');
  assert.deepEqual(paid.map((c) => [c.handle, c.friendWith, c.n]).sort(), [['alice', 'bob', 5], ['alicia', 'bob', 5], ['bob', 'alice', 5], ['bob', 'alicia', 5]]);
  appendSigned(repo, [renameLine({ date: '2026-07-20', from: 'alice', to: 'alicia', household: 'hh:the-alices', afterMail: 'bc4', registryAt: sha })], priv);
  mail(repo, [D('2026-08-01', 'n1', 'bob', 'alicia'), D('2026-08-02', 'n2', 'alicia', 'bob'), D('2026-08-03', 'n3', 'bob', 'alicia')]);
  mintPass(repo, priv);
  okOf(verifyStampLedger(repo));
  const now = derived(entriesOf(repo)).filter((c) => c.kind === 'friendship').slice(4);
  assert.deepEqual(now.map((c) => [c.handle, c.friendWith, c.n, c.cause]), [['alicia', 'bob', 10, 'n1'], ['bob', 'alicia', 10, 'n1']],
    'the joined 10 each way pays its 10 at the next letter, once; the 5 is never paid again');
  rmSync(repo, { recursive: true, force: true });
});

// ── the holdings follow the resident ──────────────────────────────────────────

test('rename: an open ballot position under both names is one position, and the close returns it whole to the current name', () => {
  const t = townBeforeRename();
  const ballot = (status) => writeFileSync(join(t.repo, 'WHITE_PAGES', 'ballot-t1.json'),
    JSON.stringify({ topic: 't1', status, cap_per_household_per_candidate: 20, candidates: ['red', 'blue'] }));
  ballot('staking');
  assert.equal(clipApply(t.repo, { handle: 'alice', topic: 't1', candidate: 'red', n: 3, via: 'api', date: '2026-07-12' }, t.priv).applied, 3);
  assert.equal(clipApply(t.repo, { handle: 'alicia', topic: 't1', candidate: 'red', n: 2, via: 'api', date: '2026-07-12' }, t.priv).applied, 2);
  const held = foldBalances(entriesOf(t.repo));
  const plan = planRename(t.repo, [{ from: 'alice', to: 'alicia' }], { date: '2026-07-12' });
  assert.equal(plan.ok, true, plan.refusals.join('; '));
  const alices = plan.households.find((h) => h.household === 'hh:the-alices');
  assert.deepEqual(alices.before, alices.after);
  assert.equal(alices.before.staked, 5);
  assert.deepEqual(plan.escrow, { before: 5, after: 5 });
  appendSigned(t.repo, plan.lines, t.priv);
  assert.equal(foldStaked(entriesOf(t.repo)).get('alicia'), 5, 'one position, the resident\'s');
  assert.equal(foldStaked(entriesOf(t.repo)).has('alice'), false);
  // the household cap still counts the house: 15 more fit on red, not 16 (a gift first, so the balance is not what clips)
  appendSigned(t.repo, [giftLine({ date: '2026-07-13', handle: 'alicia', n: 20, slug: 'x', by: 'keemin' })], t.priv);
  assert.equal(clipApply(t.repo, { handle: 'alicia', topic: 't1', candidate: 'red', n: 16, via: 'api', date: '2026-07-13' }, t.priv).applied, 15);
  ballot('closed');
  closeTopic(t.repo, 't1', '2026-07-14', t.priv);
  okOf(verifyStampLedger(t.repo));
  const returns = entriesOf(t.repo).map((e) => classifyEntry(e.canonical)).filter((c) => c.kind === 'return');
  assert.deepEqual(returns.map((c) => [c.handle, c.candidate, c.n]), [['alicia', 'red', 20]], 'returned once, whole, to the name they go by');
  const end = foldBalances(entriesOf(t.repo));
  assert.equal(end.get('alicia'), held.get('alice') + held.get('alicia') + 5 + 20, 'nothing lost, nothing doubled (the gift beside)');
  assert.equal(end.get('stake:t1/red') ?? 0, 0);
  t.done();
});

test('rename: the checker carries the old name\'s running balance: the new name may spend all the resident holds, and no more', () => {
  const t = townBeforeRename();
  writeFileSync(join(t.repo, 'WHITE_PAGES', 'ballot-t1.json'), JSON.stringify({ topic: 't1', status: 'staking', cap_per_household_per_candidate: 100, candidates: ['red'] }));
  const bal = foldBalances(entriesOf(t.repo));
  const all = bal.get('alice') + bal.get('alicia');
  assert.ok(bal.get('alice') > 0 && bal.get('alicia') < all);
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  const spend = (n) => stakeLine({ date: '2026-07-13', handle: 'alicia', topic: 't1', candidate: 'red', n, via: 'api' });
  const over = mkdtempSync(join(tmpdir(), 'stamp-rename-over-'));
  cpSync(t.repo, over, { recursive: true });
  forge(t.repo, [spend(all)], t.priv);
  okOf(verifyStampLedger(t.repo));
  forge(over, [spend(all + 1)], t.priv);
  assert.equal(verifyStampLedger(over).ok, false, 'one stamp past the resident\'s whole balance overdraws');
  rmSync(over, { recursive: true, force: true });
  t.done();
});

test('rename: minted, holo, keeping, world-mark and keeping positions and lots are the resident\'s under every spelling', () => {
  const L = (canonical) => ({ canonical });
  const entries = [
    L('- 2026-07-01 · MINT → alice · 1 · for: m1 (sent)'),
    L(worldStakeLine({ date: '2026-07-02', handle: 'alice', mark: 'bob/idea', n: 4, via: 'api' })),
    L(potStakeLine({ date: '2026-07-02', handle: 'alice', pot: 'well', n: 6, via: 'api', keep: 'stay', lot: 'lot-1' })),
    L(potStakeLine({ date: '2026-07-02', handle: 'alicia', pot: 'well', n: 2, via: 'api', keep: 'back', lot: 'lot-2' })),
    L(holoMintLine({ date: '2026-07-03', handle: 'alice', n: 3, pot: 'well', epoch: '2026-06', ref: 'r1' })),
    L(keepingMintLine({ date: '2026-07-03', handle: 'alice', n: 2, pot: 'well', epoch: '2026-06' })),
    L(renameLine({ date: '2026-07-04', from: 'alice', to: 'alicia', household: 'hh:the-alices', afterMail: 'm1', registryAt: SHA0 })),
    L(worldUnstakeLine({ date: '2026-07-05', mark: 'bob/idea', handle: 'alicia', n: 1 })),
    L(potReturnLine({ date: '2026-07-05', pot: 'well', handle: 'alicia', n: 6, epoch: '2026-07', lot: 'lot-1' })),
  ];
  assert.equal(foldMintCount(entries).get('alicia'), 4, 'primary 1 + holo 3');
  assert.equal(foldHolo(entries).get('alicia'), 3);
  assert.equal(foldKeepingMint(entries).get('alicia'), 2);
  assert.deepEqual([...foldWorldMarkPositions(entries)], [['bob/idea|alicia', 3]], 'the position staked as alice, partly unstaked as alicia');
  assert.deepEqual([...foldPotPositions(entries)], [['well|alicia', 2]]);
  const lots = foldPotLots(entries);
  assert.deepEqual([...lots.keys()], ['well|alicia']);
  assert.deepEqual(lots.get('well|alicia').lots.map((l) => [l.lot, l.n, l.keep]), [['lot-2', 2, 'back']], 'lot-1 came home to the current name, whole');
  assert.equal(foldStaked(entries).get('alicia'), 3 + 2);
  for (const f of [foldMintCount, foldHolo, foldKeepingMint, foldStaked]) assert.equal(f(entries).has('alice'), false, `${f.name} keeps no retired key`);
});

// ── the new name the house has no key for yet ─────────────────────────────────

test('rename: a new name nobody holds gets its house first (the registry line), then the rename, and both verify', () => {
  const t = townBeforeRename();
  mail(t.repo, [D('2026-07-13', 'f1', 'fyn', 'bob')]);
  mintPass(t.repo, t.priv);
  const plan = planRename(t.repo, [{ from: 'fyn', to: 'fenna' }], { date: '2026-07-14' });
  assert.equal(plan.ok, true, plan.refusals.join('; '));
  assert.deepEqual(plan.lines, [
    '- 2026-07-14 · registry: fenna = hh:the-fyns',
    renameLine({ date: '2026-07-14', from: 'fyn', to: 'fenna', household: 'hh:the-fyns', afterMail: 'f1', registryAt: t.sha }),
  ]);
  for (const h of plan.households) assert.deepEqual(h.after, h.before, h.household);
  appendSigned(t.repo, plan.lines, t.priv);
  okOf(verifyStampLedger(t.repo));
  assert.equal(foldBalances(entriesOf(t.repo)).get('fenna'), 1);
  t.done();
});

test('rename: the CLI prints the plan and exits 1 on a refusal', () => {
  const t = townBeforeRename();
  const out = execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), '--rename-plan', 'alice=alicia', '--date', '2026-07-12', '--repo', t.repo], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out).lines, [RENAME({ registryAt: t.sha })]);
  assert.throws(() => execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), '--rename-plan', 'alice=bob', '--date', '2026-07-12', '--repo', t.repo],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), (e) => e.status === 1 && /renamed \\"alice\\" to \\"alicia\\", not \\"bob\\"/.test(e.stdout));
  t.done();
});

// ── the refusals ──────────────────────────────────────────────────────────────

test('rename: the planner refuses each named wrong, and plans nothing', () => {
  const t = townBeforeRename();
  const plan = (renames, opts = {}) => planRename(t.repo, renames, { date: '2026-07-12', ...opts });
  const refusedWith = (p, re) => { assert.equal(p.ok, false); assert.deepEqual(p.lines, []); assert.match(p.refusals.join('\n'), re); };
  refusedWith(plan([{ from: 'alice', to: 'alice' }]), /the same/);
  refusedWith(plan([{ from: 'alice', to: 'bob' }]), /renamed "alice" to "alicia", not "bob"/);
  refusedWith(plan([{ from: 'fyn', to: 'bob' }]), /"bob" is another person's name/);
  refusedWith(plan([{ from: 'alfred', to: 'alicia' }]), /another person's name/);
  refusedWith(plan([{ from: 'alice', to: 'alfred' }]), /renamed "alice" to "alicia", not "alfred"/);
  refusedWith(plan([{ from: 'nobody', to: 'somebody' }]), /puts neither "nobody" nor "somebody" in a household/);
  refusedWith(plan([{ from: 'nobody', to: 'somebody', household: 'hh:the-bobs' }]), /no account for "nobody"/);
  refusedWith(plan([{ from: 'alice', to: 'alicia', household: 'hh:the-bobs' }]), /puts them in hh:the-alices, not hh:the-bobs/);
  refusedWith(plan([{ from: 'alice', to: 'alicia', afterMail: 'nope' }]), /no delivered letter/);
  refusedWith(plan([{ from: 'alice', to: 'alicia', afterMail: 'x1' }]), /behind the ledger's mints/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }], { date: '2026-07-11' }), /after the plan's day/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }], { registryAt: t.bare }), /puts neither "alice" nor "alicia" in a household/);
  refusedWith(plan([{ from: 'alice', to: 'alicia', household: 'hh:the-alices' }], { registryAt: t.bare }), /no account for "alice"/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }], { registryAt: 'f'.repeat(40) }), /cannot be read/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }], { date: null }), /needs its day/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }, { from: 'alice', to: 'alicia' }]), /already renamed/);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }, { from: 'alicia', to: 'alice' }]), /retired name/);
  mail(t.repo, [D('2026-07-13', 'owe', 'bob', 'carol')]);
  refusedWith(plan([{ from: 'alice', to: 'alicia' }], { date: '2026-07-13' }), /behind the mail/);
  t.done();
});

test('rename: the checker refuses each wrong line an office pen could still sign', () => {
  const cases = [
    ['the same two names', (t) => [RENAME({ to: 'alice', registryAt: t.sha })], /the two names are the same/],
    ['a duplicate operation', (t) => [RENAME({ registryAt: t.sha }), RENAME({ registryAt: t.sha })], /already renamed/],
    ['a rename back to the retired name', (t) => [RENAME({ registryAt: t.sha }), RENAME({ from: 'alicia', to: 'alice', registryAt: t.sha })], /retired name/],
    ['the wrong household', (t) => [RENAME({ household: 'hh:the-bobs', registryAt: t.sha })], /not hh:the-bobs/],
    ['another household\'s name', (t) => [RENAME({ to: 'bob', registryAt: t.sha })], /another household's name/],
    ['another person\'s name in the same house', (t) => [RENAME({ from: 'alfred', registryAt: t.sha })], /another person's name/],
    ['a meep', (t) => [RENAME({ from: 'somebot', to: 'somebot-2', registryAt: t.sha })], /meep/],
    ['an after-mail that is no letter', (t) => [RENAME({ afterMail: 'nope', registryAt: t.sha })], /no delivered letter/],
    ['an after-mail behind the mints', (t) => [RENAME({ afterMail: 'x1', registryAt: t.sha })], /not where the ledger's mints stand/],
    ['an after-mail after the rename\'s day', (t) => [RENAME({ date: '2026-07-11', registryAt: t.sha })], /after the rename's own day/],
    ['no identity evidence at that revision', (t) => [RENAME({ registryAt: t.bare })], /no account for "alice"/],
    ['a registry-at that is no commit of this town', () => [RENAME({ registryAt: 'f'.repeat(40) })], /no commit of this town/],
    ['a retired name acting', (t) => [RENAME({ registryAt: t.sha }), giftLine({ date: '2026-07-13', handle: 'alice', n: 5, slug: 'x', by: 'keemin' })], /a retired name never acts again/],
    ['a stamp paid for the rename itself', (t) => [RENAME({ registryAt: t.sha }), friendshipMintLine({ date: '2026-07-12', handle: 'alicia', n: 5, friendWith: 'bob', cause: 'x2' })], /mint beyond the derivation/],
  ];
  for (const [what, lines, re] of cases) {
    const t = townBeforeRename();
    forge(t.repo, lines(t), t.priv);
    const r = verifyStampLedger(t.repo);
    assert.equal(r.ok, false, `${what}: accepted`);
    assert.match(r.problems.join('\n'), re, what);
    t.done();
  }
});

test('rename: appendSigned will not sign a line for a retired name, in the same batch or after', () => {
  const t = townBeforeRename();
  const gift = giftLine({ date: '2026-07-13', handle: 'alice', n: 5, slug: 'x', by: 'keemin' });
  assert.throws(() => appendSigned(t.repo, [RENAME({ registryAt: t.sha }), gift], t.priv), /retired name/);
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  const before = ledgerText(t.repo);
  assert.throws(() => appendSigned(t.repo, [gift], t.priv), /retired name/);
  assert.throws(() => appendSigned(t.repo, [stakeLine({ date: '2026-07-13', handle: 'alice', topic: 't1', candidate: 'red', n: 1, via: 'api' })], t.priv), /retired name/);
  assert.equal(ledgerText(t.repo), before, 'nothing written');
  appendSigned(t.repo, [giftLine({ date: '2026-07-13', handle: 'alicia', n: 5, slug: 'x', by: 'keemin' })], t.priv);
  okOf(verifyStampLedger(t.repo));
  t.done();
});

test('rename: a checkout that cannot look at registry-at says UNCHECKED, and still holds every other rule', () => {
  const t = townBeforeRename();
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  const copy = mkdtempSync(join(tmpdir(), 'stamp-rename-nogit-'));
  cpSync(t.repo, copy, { recursive: true, filter: (p) => !p.includes(`${join(t.repo, '.git')}`) });
  const r = verifyStampLedger(copy);
  okOf(r);
  assert.match(r.notes.join('\n'), /identity evidence UNCHECKED/);
  forge(copy, [giftLine({ date: '2026-07-13', handle: 'alice', n: 5, slug: 'x', by: 'keemin' })], t.priv);
  assert.equal(verifyStampLedger(copy).ok, false, 'a retired name acting is refused with or without the evidence');
  rmSync(copy, { recursive: true, force: true });
  t.done();
});

test('rename: falsifier — with the frontier dropped, the same ledger no longer replays', () => {
  // the rename changes the pay; a ledger holding the new pay under a line that says nothing must fail, or the test above proves nothing
  const t = townBeforeRename();
  appendSigned(t.repo, [RENAME({ registryAt: t.sha })], t.priv);
  mail(t.repo, AFTER);
  mintPass(t.repo, t.priv);
  okOf(verifyStampLedger(t.repo));
  const text = ledgerText(t.repo);
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.includes(' · rename: '));
  // rebuild the chain without the rename line, every other canonical re-signed in place
  const kept = parseStampLedger(text).map((e) => e.canonical).filter((c) => !c.includes(' · rename: '));
  const head = lines.slice(0, lines.findIndex((l) => l.startsWith('- ')));
  const seals = sealChain(kept);
  writeFileSync(ledgerPath(t.repo), [...head, ...kept.map((c, i) => `${c} · sig: ${signSeal(seals[i], t.priv)}`)].join('\n') + '\n');
  assert.ok(at > 0);
  assert.equal(verifyStampLedger(t.repo).ok, false, 'the joined pay without its rename is a forgery');
  t.done();
});

test('rename: mintLine is untouched by the resolver (old lines keep their bytes)', () => {
  assert.equal(mintLine({ date: '2026-07-01', handle: 'alice', side: 'sent', cause: 'm1' }), '- 2026-07-01 · MINT → alice · 1 · for: m1 (sent)');
});
