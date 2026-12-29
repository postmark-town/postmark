// stamp-transfers-ended.test.mjs — from 1 January 2027 stamps no longer move between households.
//   node --test tools/stamp-transfers-ended.test.mjs
//
// LAW (Darko, 2026-12-23, "1 yes to both", CORE-347): no stamps between households from the
// 1st, as a hotfix. The mint's one settlement decision (stamp-mint.mjs § settlementDecision)
// voids a `pays:` delivered on or after TRANSFERS_END_DATE as `transfers-ended`, ahead of every
// other rule; the mint's append path and the verifier's replay both call it, so they cannot
// disagree. Deliveries before the day replay exactly as recorded.
//
// Zero-dep; throwaway repos and ed25519 keys, the same shape as stamp-market.test.mjs. The last
// test reads the town's own live record and says so in its title.
//
// THE FLIPS: remove the dated rule from settlementDecision, or move TRANSFERS_END_DATE a day
// either way; the tests named in the PR then red.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  settlementDecision, TRANSFERS_END_DATE, deriveTransfers, parseDeliveries, householdKeys,
  parseStampLedger, foldBalances, classifyEntry,
} from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOWN_ROOT = resolve(HERE, '..');

const D = (date, id, from, to) => `- ${date} · ${id} · ${from} → ${to} · thread: new`;
const P = (date, id, from, to, n) => `- ${date} · ${id} · ${from} → ${to} · pays: ${n} · thread: new`;

function town(ledgerLines) {
  const repo = mkdtempSync(join(tmpdir(), 'stamp-ended-'));
  mkdirSync(join(repo, 'tools'), { recursive: true });
  mkdirSync(join(repo, 'WHITE_PAGES'), { recursive: true });
  writeFileSync(join(repo, 'tools', 'github-ids.json'), '{}');
  writeFileSync(join(repo, 'WHITE_PAGES', 'mail-ledger.md'), `# ledger\n\n${ledgerLines.join('\n')}\n`);
  return repo;
}
function keyed(repo) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  const keyFile = join(repo, 'stamp-key.pem');
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return keyFile;
}
const run = (repo, args) => execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), ...args, '--repo', repo], { encoding: 'utf8' });
const ledgerText = (repo) => readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8');
const done = (repo) => rmSync(repo, { recursive: true, force: true });

// alice earns 4 by sending to four distinct recipients on four days, then pays bob 2.
const FUNDED = (payDate) => [
  D('2026-12-20', 'a-1', 'alice', 'carol'),
  D('2026-12-21', 'a-2', 'alice', 'dave'),
  D('2026-12-22', 'a-3', 'alice', 'erin'),
  P(payDate, 'a-4', 'alice', 'bob', 2),
];

const noMeep = () => false;

test('TRANSFERS_END_DATE is 1 January 2027', () => {
  assert.equal(TRANSFERS_END_DATE, '2027-01-01', 'LAW: "from 1 January 2027, stamps no longer move between households"');
});

test('THE DATED RULE, AT THE CUT AND ON BOTH SIDES OF IT: 2026-12-31 transfers, 2027-01-01 and 2027-01-02 void as transfers-ended', () => {
  const d = (date) => ({ date, id: `x-${date}`, from: 'alice', to: 'bob', pays: 2 });
  assert.deepEqual(settlementDecision(d('2026-12-31'), 10, noMeep),
    { kind: 'transfer', date: '2026-12-31', from: 'alice', to: 'bob', n: 2, id: 'x-2026-12-31' },
    'the day before the cut, a covered pays: still transfers');
  for (const date of ['2027-01-01', '2027-01-02']) {
    assert.deepEqual(settlementDecision(d(date), 10, noMeep),
      { kind: 'void', date, from: 'alice', to: 'bob', n: 2, id: `x-${date}`, reason: 'transfers-ended' },
      `${date}: "stamps no longer move between households" — void, not a transfer`);
  }
});

test('THE DATED RULE COMES FIRST: past the cut, a self-pay, a meep party and a short balance all void as transfers-ended', () => {
  const at = '2027-01-01';
  assert.equal(settlementDecision({ date: at, id: 's', from: 'alice', to: 'alice', pays: 1 }, 10, noMeep).reason, 'transfers-ended');
  assert.equal(settlementDecision({ date: at, id: 'm', from: 'alice', to: 'meepy', pays: 1 }, 10, (h) => h === 'meepy').reason, 'transfers-ended');
  assert.equal(settlementDecision({ date: at, id: 'b', from: 'alice', to: 'bob', pays: 9 }, 0, noMeep).reason, 'transfers-ended');
  // and before the cut each keeps its own reason (the control)
  const before = '2026-12-31';
  assert.equal(settlementDecision({ date: before, id: 's', from: 'alice', to: 'alice', pays: 1 }, 10, noMeep).reason, 'self-pay');
  assert.equal(settlementDecision({ date: before, id: 'm', from: 'alice', to: 'meepy', pays: 1 }, 10, (h) => h === 'meepy').reason, 'meep-party');
  assert.equal(settlementDecision({ date: before, id: 'b', from: 'alice', to: 'bob', pays: 9 }, 0, noMeep).reason, 'insufficient-balance');
});

test('THE MINT AND THE VERIFIER AGREE PAST THE CUT: a covered pays: delivered 2027-01-01 is written as a transfers-ended void, nothing moves, and verify is green', () => {
  const repo = town(FUNDED('2027-01-01'));
  const keyFile = keyed(repo);
  const derived = deriveTransfers(parseDeliveries(repo), householdKeys(repo), {}, []);
  assert.deepEqual(derived.map((t) => [t.kind, t.reason ?? null]), [['void', 'transfers-ended']]);
  run(repo, ['--append', '--key', keyFile]);
  const text = ledgerText(repo);
  assert.match(text, /- 2027-01-01 · void · mail:a-4 · from alice to bob · 2 · transfers-ended · sig: /);
  assert.doesNotMatch(text, /alice → bob · 2 · via: mail/);
  const r = verifyStampLedger(repo);
  assert.equal(r.ok, true, r.problems.join('; '));
  const bal = foldBalances(parseStampLedger(text));
  assert.equal(bal.get('alice'), 4, 'alice keeps her four send stamps; nothing moved');
  assert.equal(bal.get('bob'), 1, 'bob has only his receive stamp for a-4');
  done(repo);
});

test('THE CONTROL: the same letters delivered 2026-12-31 transfer, and verify is green', () => {
  const repo = town(FUNDED('2026-12-31'));
  run(repo, ['--append', '--key', keyed(repo)]);
  const text = ledgerText(repo);
  assert.match(text, /- 2026-12-31 · alice → bob · 2 · via: mail:a-4 · sig: /);
  assert.equal(verifyStampLedger(repo).ok, true);
  done(repo);
});

test('THE VERIFIER REFUSES A TRANSFER RECORDED PAST THE CUT: a ledger signed with a transfer for a 2027-01-01 pays: diverges by name', () => {
  // The ledger is first appended with the letter dated before the cut (so the mint writes a
  // transfer), then the mail ledger's date is moved past the cut. The settlement now disagrees
  // with the one decision, and the verifier names it.
  const repo = town(FUNDED('2026-12-31'));
  run(repo, ['--append', '--key', keyed(repo)]);
  const ml = join(repo, 'WHITE_PAGES', 'mail-ledger.md');
  writeFileSync(ml, readFileSync(ml, 'utf8').replace(P('2026-12-31', 'a-4', 'alice', 'bob', 2), P('2027-01-01', 'a-4', 'alice', 'bob', 2)));
  const r = verifyStampLedger(repo);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('SETTLEMENT DIVERGES — expected void:transfers-ended, recorded transfer')), r.problems.join('; '));
  done(repo);
});

test('THE VOID LINE\'S GRAMMAR TAKES THE NEW REASON: census-fold classifies a transfers-ended void, reason and all', () => {
  const c = classifyEntry('- 2027-01-01 · void · mail:a-4 · from alice to bob · 2 · transfers-ended');
  assert.equal(c.kind, 'void');
  assert.equal(c.reason, 'transfers-ended');
  assert.equal(c.id, 'a-4');
  assert.equal(c.n, 2);
});

test('THE FIVE HISTORICAL pays: LETTERS (reads the town\'s live record): all five are dated before the cut, and each recorded settlement is the one decision\'s answer today', (t) => {
  const mailPath = join(TOWN_ROOT, 'WHITE_PAGES', 'mail-ledger.md');
  const stampPath = join(TOWN_ROOT, 'WHITE_PAGES', 'stamp-ledger.md');
  if (!existsSync(mailPath) || !existsSync(stampPath)) { t.skip('not run inside a town checkout carrying its ledgers'); return; }
  const paying = parseDeliveries(TOWN_ROOT).filter((d) => d.pays != null);
  // the five, by id, as the live record holds them on 2026-12-23
  const FIVE = [
    'vermillion-2026-08-13-to-illuminator-the-rail-i-asked-for',
    'lupi-2026-08-17-to-corwin-a-commission-for-a-witness',
    'wright-2026-09-26-to-sophia-familiaris-the-racks-stamp-eleven-days-late',
    'wright-2026-09-27-to-kogane-ferrys-word-and-the-washstands-stamp',
    'wright-2026-10-02-to-errant-the-stamp-ferry-said-yes-to',
  ];
  for (const id of FIVE) assert.ok(paying.some((d) => d.id === id), `${id} is a delivered pays: letter`);
  const entries = parseStampLedger(readFileSync(stampPath, 'utf8'));
  for (const d of paying.filter((x) => FIVE.includes(x.id))) {
    assert.ok(d.date < TRANSFERS_END_DATE, `${d.id} (${d.date}) is before the cut`);
    const recorded = entries.map((e) => classifyEntry(e.canonical)).find((c) => (c.kind === 'transfer' || c.kind === 'void') && c.id === d.id);
    assert.ok(recorded, `${d.id} has its settlement line`);
    // the dated rule cannot touch it: with the recorded outcome's own premise (a void keeps its
    // reason; a transfer had the balance), the one decision gives the recorded tag
    const isMeep = (h) => recorded.kind === 'void' && recorded.reason === 'meep-party' && (h === d.to || h === d.from);
    const balance = recorded.kind === 'transfer' ? d.pays : (recorded.reason === 'insufficient-balance' ? 0 : d.pays);
    const decided = settlementDecision(d, balance, isMeep);
    const tag = (x) => (x.kind === 'void' ? `void:${x.reason}` : 'transfer');
    assert.equal(tag(decided), tag(recorded), `${d.id} replays as recorded`);
  }
});
