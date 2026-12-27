// stamp-quest-pay.test.mjs — a quest the town pays by hand-reviewed pass (POS-632).
//   node --test tools/stamp-quest-pay.test.mjs
// Zero-dep; builds throwaway repos in tmp; throwaway ed25519 keys.
//
// Darko, 2026-10-14 20:48: "quests are always paid by the town mint". Wright's
// Q2 the same night: one generic line, and a by-hand pass with a digest check:
//
//   - <date> · MINT → <handle> · <n> · for: quest:<quest-id>/<household-key> · by: the-town
//
// In order:
//   1. the grammar classifies as its own kind, and no sibling grammar mistakes it;
//   2. the line pins its terms from QUEST_PAY and refuses an unpaid quest and a
//      forging household key;
//   3. the verb writes one signed line that verifies, and refuses a housemate's
//      second line, a lying key, a date outside the window, a meep, and no room;
//      3b (POS-987): it pays a live resident only, refusing a retired pin and a
//      pin off the roll that the key base still holds, and a roll it cannot read;
//   4. the verifier reds a wrong amount, a second line for one household, a
//      by: other than the-town, a quest not in the table, a lying key, and (POS-987)
//      a quest or first-idea line to a pin on or after its retirement, while one
//      paid before the retirement stays green;
//   5. the registry row says both ways in and once per household (Darko 10-15);
//   6. the Hearth quest (POS-985): 10 once per household, closed until its day
//      is set at ship, and its row;
//   7. greeting a visitor at the quay (CORE-343): its own line and terms, closed
//      while GREET_PAY's `from` is null, and, on a copy of the engine opened at a
//      test day, the actual verb and verifier holding both caps (up to five a
//      household per greeting day, once per visitor), the day boundary, replay,
//      a pass in any order, a race under the town lock, a reused berth label,
//      no back-pay, and the folds it reaches.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  classifyEntry, questPayLine, QUEST_PAY, questOpenOn, questWindowWords, parseStampLedger, foldBalances, sealChain, signSeal,
  giftLine, welcomeLine, firstIdeaLine, stageMintLine, mintLine, transferLine,
  householdKeys, liveResidentRefusal,
  GREET_PAY, GREET_TZ, GREET_SAY_ID_RE, greetPayLine, greetDayOf, greetState, judgeGreetLine, foldGreetLine, foldPrimaryMint, townDayOf,
  isCalendarDay, greetRecordRefusal, registryLine, rulesV2Line,
  inviteInvitedLine,
} from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MINT_CLI = join(HERE, 'stamp-mint.mjs');

// `houses`: the roll, tools/households.json's `households` (slug -> { residents }).
// Left out, every room is its own house, so the roll matches the rooms as the real town's does.
function town({ ledgerLines, pins = {}, addresses = {}, houses = null }) {
  const repo = mkdtempSync(join(tmpdir(), 'stamp-quest-'));
  mkdirSync(join(repo, 'tools'), { recursive: true });
  mkdirSync(join(repo, 'WHITE_PAGES'), { recursive: true });
  writeFileSync(join(repo, 'tools', 'github-ids.json'), JSON.stringify(pins));
  const roll = houses ?? Object.fromEntries(Object.keys(addresses).map((h) => [h, { residents: [h] }]));
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: roll }));
  for (const [handle, github] of Object.entries(addresses)) {
    mkdirSync(join(repo, 'WHITE_PAGES', handle), { recursive: true });
    writeFileSync(join(repo, 'WHITE_PAGES', handle, 'ADDRESS.md'), `---\nhandle: ${handle}\n${github ? `github: ${github}\n` : ''}---\n`);
  }
  writeFileSync(join(repo, 'WHITE_PAGES', 'mail-ledger.md'), `# ledger\n\n${ledgerLines.join('\n')}\n`);
  return repo;
}
const D = (date, id, from, to) => `- ${date} · ${id} · ${from} → ${to} · thread: new`;
function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ type: 'spki', format: 'pem' }), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}
function runMint(repo, args) {
  try { return { ok: true, out: execFileSync(process.execPath, [MINT_CLI, ...args, '--repo', repo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { ok: false, out: String(e.stdout ?? '') + String(e.stderr ?? '') }; }
}
function forged(repo, pub, priv, lines) {
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), pub);
  const all = ['- 2026-06-12 · rules: stamps-v1', ...lines];
  const seals = sealChain(all);
  writeFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), '# stamp-ledger\n\n' + all.map((c, i) => `${c} · sig: ${signSeal(seals[i], priv)}`).join('\n') + '\n');
  return repo;
}
const Q = 'read-v2-feedback';
const PAY = (n = 5, { by = 'the-town', handle = 'alice', household = 'gh:1', quest = Q, date = '2026-10-16' } = {}) =>
  `- ${date} · MINT → ${handle} · ${n} · for: quest:${quest}/${household} · by: ${by}`;

// ── 1 · the grammar ─────────────────────────────────────────────────────────

test('1 · a quest pay classifies as its own kind', () => {
  const line = questPayLine({ date: '2026-10-16', handle: 'alice', quest: Q, household: 'gh:1' });
  assert.equal(line, PAY());
  assert.deepEqual(classifyEntry(line), { kind: 'quest-pay', date: '2026-10-16', handle: 'alice', n: 5, quest: Q, household: 'gh:1', by: 'the-town' });
  assert.equal(classifyEntry(PAY(5, { household: 'hh:cadaeic.space' })).household, 'hh:cadaeic.space', 'a dotted household key');
});

test('1 · no sibling grammar mistakes a quest pay, and a quest pay mistakes none of them', () => {
  const siblings = [
    [giftLine({ date: '2026-10-16', handle: 'alice', n: 5, slug: 'quest', by: 'keeminlee' }), 'gift'],
    [firstIdeaLine({ date: '2026-10-16', handle: 'alice', mark: 'alice/quest' }), 'first-idea'],
    [welcomeLine({ date: '2026-10-16', handle: 'alice', household: 'gh:1' }), 'welcome'],
    [stageMintLine({ date: '2026-10-16', handle: 'alice', n: 2, post: 'alice/quest', stage: 'confirmed' }), 'post-stage'],
    [mintLine({ date: '2026-10-16', handle: 'alice', cause: 'a-1', side: 'sent' }), 'mint'],
    [transferLine({ date: '2026-10-16', from: 'alice', to: 'bob', n: 2, id: 'a-1' }), 'transfer'],
  ];
  for (const [line, kind] of siblings) assert.equal(classifyEntry(line).kind, kind, line);
  for (const bad of [
    PAY().replace(' · by: the-town', ''),                          // no authority
    PAY(0),                                                         // a zero amount is never a line
    `- 2026-10-16 · MINT → alice · 5 · for: quest:${Q} · by: the-town`, // no household
  ]) assert.notEqual(classifyEntry(bad).kind, 'quest-pay', bad);
});

// ── 2 · the line ────────────────────────────────────────────────────────────

test('2 · the line pins the amount from QUEST_PAY and refuses an unpaid quest and a forging key', () => {
  assert.deepEqual(QUEST_PAY[Q], { amount: 5, once_per: 'household', from: '2026-10-15', until: null });
  assert.throws(() => questPayLine({ date: '2026-10-16', handle: 'alice', quest: 'nope', household: 'gh:1' }), /not a paid quest/);
  assert.throws(() => questPayLine({ date: '2026-10-16', handle: 'alice', quest: Q, household: 'gh:1 · by: keeminlee' }), /must be a key/);
});

// ── 3 · the verb ────────────────────────────────────────────────────────────

// POS-987: two names the key base holds that are no live resident, in the real
// town's shapes. old-carol is carol's handle before a rename: tools/rename-handle.mjs
// keeps it in github-ids.json, retired and renamed_to, with carol's id (as
// dylan-android-husband and wesley-seeker are), so it has no room and is on no
// roll line. drifter is a pin with no room that the roll never listed.
const GONE = { 'old-carol': { id: 2, retired: '2026-10-20', renamed_to: 'carol' }, drifter: { id: 5 } };

function founded({ meeps = false } = {}) {
  // alice and bob keep one account (gh:1); carol is her own house (gh:2)
  // old-carol and drifter stand in the key base and on no roll line (POS-987, test 3b)
  const repo = town({
    ledgerLines: [D('2026-06-12', 'a-1', 'alice', 'bob'), D('2026-06-13', 'b-1', 'bob', 'alice')],
    pins: { alice: { id: 1 }, bob: { id: 1 }, carol: { id: 2 }, ferry: { id: 3 }, ...GONE },
    addresses: { alice: null, bob: null, carol: null, ferry: null },
    houses: { 'alice-and-bob': { residents: ['alice', 'bob'] }, carol: { residents: ['carol'] }, ferry: { residents: ['ferry'] } },
  });
  const { pub, priv } = keypair();
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), pub);
  const keyFile = join(repo, 'stamp-key.pem');
  writeFileSync(keyFile, priv);
  execFileSync(process.execPath, [MINT_CLI, '--append', '--key', keyFile, '--repo', repo], { encoding: 'utf8' });
  if (meeps) runMint(repo, ['--declare-rules', 'stamps-v2', '--meeps', 'ferry', '--date', '2026-10-15', '--key', keyFile]);
  return { repo, pub, keyFile };
}
const questLines = (repo) => readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8').split('\n').filter((l) => l.includes('for: quest:'));

test('3 · --quest-mint writes ONE signed line per household that verifies; a housemate and a lying key are refused', () => {
  const { repo, pub, keyFile } = founded();
  const at = ['--date', '2026-10-16', '--key', keyFile, '--quest', Q];
  const first = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', ...at]);
  assert.equal(first.ok, true, first.out);
  assert.match(questLines(repo)[0], /^- 2026-10-16 · MINT → alice · 5 · for: quest:read-v2-feedback\/gh:1 · by: the-town · sig: /);
  const v = verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));
  assert.ok(foldBalances(parseStampLedger(readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8'))).get('alice') >= 5);

  const housemate = runMint(repo, ['--quest-mint', 'bob', '--household', 'gh:1', ...at]);
  assert.equal(housemate.ok, false);
  assert.match(housemate.out, /household already paid for quest:read-v2-feedback .*one line per quest and household, ever/);
  const lying = runMint(repo, ['--quest-mint', 'bob', '--household', 'gh:2', ...at]);
  assert.equal(lying.ok, false);
  assert.match(lying.out, /is not "bob"'s household/);
  const nextDoor = runMint(repo, ['--quest-mint', 'carol', '--household', 'gh:2', ...at]);
  assert.equal(nextDoor.ok, true, nextDoor.out);
  assert.equal(questLines(repo).length, 2);
  assert.equal(verifyStampLedger(repo, { pubkeyPem: pub }).ok, true, 'two houses, two lines, green');
  rmSync(repo, { recursive: true, force: true });
});

test('3 · --quest-mint refuses a date before the quest opens, an unpaid quest, a meep and a handle with no room', () => {
  const { repo, keyFile } = founded({ meeps: true });
  const early = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', Q, '--date', '2026-10-14', '--key', keyFile]);
  assert.equal(early.ok, false);
  assert.match(early.out, /pays from 2026-10-15, not on 2026-10-14/);
  const unpaid = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', 'nope', '--date', '2026-10-16', '--key', keyFile]);
  assert.equal(unpaid.ok, false);
  assert.match(unpaid.out, /"nope" is not a paid quest/);
  const meep = runMint(repo, ['--quest-mint', 'ferry', '--household', 'gh:3', '--quest', Q, '--date', '2026-10-16', '--key', keyFile]);
  assert.equal(meep.ok, false);
  assert.match(meep.out, /"ferry" is a meep at 2026-10-16/);
  const ghost = runMint(repo, ['--quest-mint', 'nobody', '--household', 'gh:9', '--quest', Q, '--date', '2026-10-16', '--key', keyFile]);
  assert.equal(ghost.ok, false);
  assert.match(ghost.out, /no WHITE_PAGES room for "nobody"/);
  assert.equal(questLines(repo).length, 0);
  rmSync(repo, { recursive: true, force: true });
});

test('3b · --quest-mint pays a live resident: a retired pin and a pin off the roll are refused though the key base holds both (POS-987)', () => {
  const { repo, pub, keyFile } = founded();
  const keys = householdKeys(repo);
  assert.equal(keys.get('old-carol')?.key, 'gh:2', "the retired pin stays in the key base, carrying carol's id (householdKeys is not stripped)");
  assert.equal(keys.get('drifter')?.key, 'gh:5');
  const at = ['--quest', Q, '--date', '2026-10-21', '--key', keyFile];

  const retired = runMint(repo, ['--quest-mint', 'old-carol', '--household', 'gh:2', ...at]);
  assert.equal(retired.ok, false, retired.out);
  assert.match(retired.out, /"old-carol" was retired 2026-10-20 \(renamed carol\), so is no resident on 2026-10-21 — a quest pays a live resident; nothing minted/);
  const drifter = runMint(repo, ['--quest-mint', 'drifter', '--household', 'gh:5', ...at]);
  assert.equal(drifter.ok, false, drifter.out);
  assert.match(drifter.out, /"drifter" is no resident on the roll — a quest pays a live resident; nothing minted/);
  assert.equal(questLines(repo).length, 0, 'nothing was signed for either');

  // the live resident the retired pin was renamed to is paid, once, and it verifies
  const live = runMint(repo, ['--quest-mint', 'carol', '--household', 'gh:2', ...at]);
  assert.equal(live.ok, true, live.out);
  assert.equal(questLines(repo).length, 1);
  const v = verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));

  // the office's --registry: the STORE's roll decides, not the printout (alice is on the printout and off the store's roll)
  const store = join(repo, 'store-registry.json');
  writeFileSync(store, JSON.stringify({ households: { 'alice-and-bob': { residents: ['bob'] } }, pins: { alice: { id: 1 }, bob: { id: 1 } } }));
  const offStore = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--registry', store, ...at]);
  assert.equal(offStore.ok, false, offStore.out);
  assert.match(offStore.out, /"alice" is no resident on the roll — a quest pays a live resident; nothing minted/);
  assert.equal(questLines(repo).length, 1);

  // a roll that cannot be read is a refusal, never a pass
  rmSync(join(repo, 'tools', 'households.json'));
  const blind = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', ...at]);
  assert.equal(blind.ok, false, blind.out);
  assert.match(blind.out, /the roll \(tools\/households\.json\) could not be read/);
  assert.equal(questLines(repo).length, 1);
  rmSync(repo, { recursive: true, force: true });
});

test('3b · liveResidentRefusal: the retired half is dated and needs no roll; the roll half is asked only when a roll is given', () => {
  const houses = { carol: { residents: ['carol'] } };
  assert.equal(liveResidentRefusal('carol', '2026-10-21', { pins: GONE, houses }), null, 'a live resident');
  assert.equal(liveResidentRefusal('old-carol', '2026-10-19', { pins: GONE }), null, 'before its retirement, by the dated half alone');
  assert.match(liveResidentRefusal('old-carol', '2026-10-20', { pins: GONE }), /was retired 2026-10-20 \(renamed carol\)/, 'on the day it was retired');
  assert.match(liveResidentRefusal('old-carol', '2026-10-19', { pins: GONE, houses }), /no resident on the roll/, 'the roll is today\'s: off it, refused');
});

// UNRESOLVED, NAMED AND NOT GUESSED (Wright 2026-11-11 03:41:40Z: "Undated or
// unstamped departures stay explicitly unresolved, named in the test, not
// guessed"). A resident who left the roll with no `retired:` stamp (an archived
// room, as WHITE_PAGES/_archived/ holds; drifter here) has no date at which the
// registry says they stopped being a resident. The mint refuses them, because it
// asks today's roll. The verifier asks only the dated half, so it makes NO
// finding either way about a recorded line to such a name: this test pins that
// it is silent, and says nothing about whether such a line would be lawful.
test('3b · UNRESOLVED: an unstamped departure is refused by the mint, and the verifier\'s dated half makes no finding about it', () => {
  const houses = { carol: { residents: ['carol'] } };
  assert.match(liveResidentRefusal('drifter', '2026-10-21', { pins: GONE, houses }), /"drifter" is no resident on the roll/, 'the mint, asking today\'s roll, refuses');
  assert.equal(liveResidentRefusal('drifter', '2026-10-21', { pins: GONE }), null, 'the verifier, with no dated statement to read, finds nothing: unresolved, not lawful');
});

// ── 4 · the verifier ────────────────────────────────────────────────────────

function verdict(lines) {
  const { pub, priv } = keypair();
  const repo = town({ ledgerLines: [], pins: { alice: { id: 1 }, bob: { id: 1 }, carol: { id: 2 }, ...GONE }, addresses: { alice: null, bob: null, carol: null } });
  forged(repo, pub, priv, lines);
  const v = verifyStampLedger(repo, { pubkeyPem: pub });
  rmSync(repo, { recursive: true, force: true });
  assert.ok(!v.problems.some((p) => /SIGNATURE FAILS|UNSIGNED/.test(p)), 'the lines must be properly signed, or this tests the seal instead of the law');
  return v;
}

test('4 · the verifier stays GREEN on lawful quest pays, one per household', () => {
  const v = verdict([PAY(), PAY(5, { handle: 'carol', household: 'gh:2' })]);
  assert.equal(v.ok, true, v.problems.join('\n'));
  assert.equal(v.minted, 10);
});

test('4 · the verifier REDS a wrong amount, a second line for one household, a hand\'s by:, an unpaid quest, an early date and a lying key', () => {
  const reds = [
    [[PAY(6)], /quest:read-v2-feedback pays exactly 5 \(got 6\)/],
    [[PAY(), PAY(5, { handle: 'bob' })], /quest:read-v2-feedback is paid twice to household/],
    [[PAY(5, { by: 'keeminlee' })], /a quest is the town's mint \(by: "keeminlee", must be the-town\)/],
    [[PAY(5, { quest: 'nope' })], /quest:nope is not a paid quest/],
    [[PAY(5, { date: '2026-10-14' })], /pays from 2026-10-15, not on 2026-10-14/],
    [[PAY(5, { handle: 'bob', household: 'gh:2' })], /names household "gh:2" but "bob" is/],
  ];
  for (const [lines, re] of reds) {
    const v = verdict(lines);
    assert.equal(v.ok, false, String(re));
    assert.ok(v.problems.some((p) => re.test(p)), `${re}\n${v.problems.join('\n')}`);
  }
});

test('4 · the verifier REDS a quest or first-idea line to a retired pin on or after its retirement, and keeps one paid before it green (POS-987)', () => {
  // each line is otherwise lawful: the right amount, window, by: and old-carol's own household key, gh:2
  const OLD = (date) => PAY(5, { handle: 'old-carol', household: 'gh:2', date });
  for (const date of ['2026-10-20', '2026-10-21']) {
    const v = verdict([OLD(date)]);
    assert.equal(v.ok, false, date);
    assert.ok(v.problems.some((p) => /LAWFUL fails — quest:read-v2-feedback pays no live resident: "old-carol" was retired 2026-10-20 \(renamed carol\)/.test(p)), v.problems.join('\n'));
    const idea = verdict([firstIdeaLine({ date, handle: 'old-carol', mark: 'old-carol/an-idea' })]);
    assert.equal(idea.ok, false, date);
    assert.ok(idea.problems.some((p) => /LAWFUL fails — first-idea pays no live resident: "old-carol" was retired 2026-10-20/.test(p)), idea.problems.join('\n'));
  }
  // recorded history stands: a pay to the handle while it was still the resident's is lawful
  const before = verdict([OLD('2026-10-16'), firstIdeaLine({ date: '2026-10-16', handle: 'old-carol', mark: 'old-carol/an-idea' })]);
  assert.equal(before.ok, true, before.problems.join('\n'));
  // and the resident under the new name is paid as ever
  assert.equal(verdict([PAY(5, { handle: 'carol', household: 'gh:2', date: '2026-10-21' })]).ok, true);
});

// 5. Darko 2026-10-15 11:17 (Q1/Q3): the quest's own words, on its registry row
//    (the quest card reads `source`), say both ways in and that a household is
//    paid once; nothing on the row or in the table pays per resident.
test('the read-v2-feedback row says both ways (the designated discussion, a letter to the postmaster) and once per household', () => {
  const reg = JSON.parse(readFileSync(join(HERE, '..', 'quest-registry.json'), 'utf8'));
  const row = reg.quests.find((q) => q.id === 'read-v2-feedback');
  assert.match(row.source, /comment on the "Read v2 feedback" discussion in postmark-town\/postmark-blueprints/);
  assert.match(row.source, /or write to the postmaster with the title "v2 feedback"/);
  assert.match(row.source, /once per household: a household that does both is paid once/);
  assert.match(row.awaits, /designated discussion.*or a letter to the postmaster/);
  assert.equal(row.reward, '5 stamps, once per household');
  assert.equal(QUEST_PAY['read-v2-feedback'].once_per, 'household');
  for (const text of [row.source, row.awaits, row.reward, row.resets, row.derivation])
    assert.doesNotMatch(text.replace(/never per resident/g, ''), /per[- ]resident|each resident/i, 'no text on the row suggests paying per resident');
});

// ── 6 · the Hearth quest (POS-985) ──────────────────────────────────────────
// LAW (Darko 2026-11-01 20:08 EST, POS-845): "let's say 10 stamps for entering
// and 100 to the winner". The 10 is this quest, once per household; the 100 is
// the founder gift, not a quest line. Its `from` is the town day the contest is
// announced, set at ship (POS-684 call 3 and 5e); until then the quest is closed.

const H = 'hearth-entry';
const OPENS = QUEST_PAY[H].from;
const HPAY = (n = 10, { handle = 'alice', household = 'gh:1', date = OPENS ?? '2026-11-10' } = {}) => PAY(n, { handle, household, quest: H, date });
const dayBefore = (d) => new Date(Date.parse(`${d}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);

test('6 · the Hearth quest pays exactly 10, once per household, and opens on a day set at ship', () => {
  const t = QUEST_PAY[H];
  assert.deepEqual([t.amount, t.once_per, t.until], [10, 'household', null], 'LAW: "10 stamps for entering"');
  assert.ok(t.from === null || /^\d{4}-\d{2}-\d{2}$/.test(t.from), `from is null (closed) or a town day, got ${JSON.stringify(t.from)}`);
  const line = questPayLine({ date: '2026-11-10', handle: 'alice', quest: H, household: 'gh:1' });
  assert.equal(line, '- 2026-11-10 · MINT → alice · 10 · for: quest:hearth-entry/gh:1 · by: the-town');
  assert.deepEqual(classifyEntry(line), { kind: 'quest-pay', date: '2026-11-10', handle: 'alice', n: 10, quest: H, household: 'gh:1', by: 'the-town' });
});

test('6 · questOpenOn: a quest with no `from` is closed on every day; a set one opens on its day and closes after `until`', () => {
  // the control: the bare comparison this judge replaces reads a null `from` as open
  assert.equal('2026-11-10' < null, false, 'date < null is false, so `date < from` alone would let a closed quest pay');
  for (const d of ['2026-01-01', '2026-11-10', '2099-12-31']) assert.equal(questOpenOn({ from: null, until: null }, d), false, d);
  assert.equal(questOpenOn({ from: '2026-11-10', until: null }, '2026-11-09'), false);
  assert.equal(questOpenOn({ from: '2026-11-10', until: null }, '2026-11-10'), true);
  assert.equal(questOpenOn({ from: '2026-11-10', until: '2026-12-08' }, '2026-12-08'), true);
  assert.equal(questOpenOn({ from: '2026-11-10', until: '2026-12-08' }, '2026-12-09'), false);
  assert.equal(questWindowWords({ from: null, until: null }), 'is not open (QUEST_PAY names no opening day)');
  assert.equal(questWindowWords(QUEST_PAY[Q]), 'pays from 2026-10-15', 'the v2 refusal reads as it always did');
});

test('6 · while its day is unset the Hearth quest is CLOSED: the verb refuses it and the verifier reds it, and v2 still pays',
  { skip: OPENS != null && `opened at ship (from ${OPENS}); the open-path test below runs instead` }, () => {
    const { repo, pub, keyFile } = founded();
    const closed = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', H, '--date', '2026-11-10', '--key', keyFile]);
    assert.equal(closed.ok, false);
    assert.match(closed.out, /hearth-entry is not open \(QUEST_PAY names no opening day\), not on 2026-11-10/);
    const v2 = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', Q, '--date', '2026-11-10', '--key', keyFile]);
    assert.equal(v2.ok, true, `the control: the same verb, house and day pay an open quest\n${v2.out}`);
    assert.equal(questLines(repo).length, 1);
    assert.equal(verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
    rmSync(repo, { recursive: true, force: true });
    const v = verdict([HPAY()]);
    assert.equal(v.ok, false);
    assert.ok(v.problems.some((p) => /quest:hearth-entry is not open \(QUEST_PAY names no opening day\), not on 2026-11-10/.test(p)), v.problems.join('\n'));
  });

test('6 · once open, the Hearth quest pays 10 from its day, once per household; the verifier reds 9 and a second line',
  { skip: OPENS == null && 'closed until its from is set at ship (QUEST_PAY, tools/stamp-mint.mjs); the closed-path test above runs instead' }, () => {
    const { repo, pub, keyFile } = founded();
    const at = ['--quest', H, '--key', keyFile];
    const early = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--date', dayBefore(OPENS), ...at]);
    assert.equal(early.ok, false);
    assert.match(early.out, new RegExp(`hearth-entry pays from ${OPENS}, not on ${dayBefore(OPENS)}`));
    const first = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--date', OPENS, ...at]);
    assert.equal(first.ok, true, first.out);
    assert.match(questLines(repo)[0], new RegExp(`^- ${OPENS} · MINT → alice · 10 · for: quest:hearth-entry/gh:1 · by: the-town · sig: `));
    const housemate = runMint(repo, ['--quest-mint', 'bob', '--household', 'gh:1', '--date', OPENS, ...at]);
    assert.equal(housemate.ok, false);
    assert.match(housemate.out, /household already paid for quest:hearth-entry/);
    assert.equal(verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
    rmSync(repo, { recursive: true, force: true });
    assert.equal(verdict([HPAY(), HPAY(10, { handle: 'carol', household: 'gh:2' })]).ok, true, 'two houses, green');
    for (const [lines, re] of [
      [[HPAY(9)], /quest:hearth-entry pays exactly 10 \(got 9\)/],
      [[HPAY(), HPAY(10, { handle: 'bob' })], /quest:hearth-entry is paid twice to household/],
    ]) {
      const v = verdict(lines);
      assert.equal(v.ok, false, String(re));
      assert.ok(v.problems.some((p) => re.test(p)), `${re}\n${v.problems.join('\n')}`);
    }
  });

test('the hearth-entry row names the folder, once per household, and says the quest stays open after the contest', () => {
  const reg = JSON.parse(readFileSync(join(HERE, '..', 'quest-registry.json'), 'utf8'));
  const row = reg.quests.find((q) => q.id === H);
  assert.equal(row.validation, 'needs-review');
  assert.match(row.source, /PROJECTS\/household-hearths\//);
  // what the pass pays by, in the words a resident reads (Truey's FIX on #4586): the author line
  assert.match(row.source, /the author: line takes your handle, or your household's slug/);
  const readme = readFileSync(join(HERE, '..', 'PROJECTS', 'household-hearths', 'README.md'), 'utf8');
  assert.match(readme, /hearth\.md +← title, author \(your handle, or your household's slug\)/, 'the README says the same');
  assert.doesNotMatch(readme, /author \(you\)/);
  assert.match(row.source, /10 stamps, paid once per household/);
  // the contest closed on 13 December 2026 and the quest outlives it (Darko, CORE-267): the row no longer promises the winner's 100
  assert.match(row.source, /The Hearth contest closed on 13 December 2026; the quest stays open after it/);
  assert.doesNotMatch(row.source, /enter it in the Hearth contest|100 stamps, the founder's gift/);
  assert.equal(row.reward, '10 stamps, once per household');
  assert.match(row.derivation, /quest:hearth-entry\/<household-key>/);
  for (const text of [row.source, row.awaits, row.reward, row.resets, row.derivation])
    assert.doesNotMatch(text.replace(/never per resident/g, ''), /per[- ]resident|each resident/i, 'no text on the row suggests paying per resident');
});

// ── 7 · greeting a visitor at the quay (CORE-343) ───────────────────────────
// LAW, the amount and the visitor (Darko 2026-12-22, POS-1257's Rulings): "yes, 1
// stamp, once per household per town day and once per visitor (Rivet's proposal)."
// LAW, the day's limit, which replaces that ruling's one a day (Darko 2026-12-23,
// CORE-343/up-to-five-a-day): "5 makes sense": up to 5 a day for each household,
// one stamp for each visitor greeted, still once for each visitor. (Until
// 2026-12-23 these tests asserted one a day.) The rest of the proposal stands: the
// town day is `America/New_York`, the household's residents share its limit, and
// "No back-pay". The visitor is the act id of that visit's first recorded say at
// the quay, because a berth's label is reused after a sunset (Rivet's correction
// on CORE-343, 2026-12-22).
//
// Every household, handle and say id here is invented. The shipped engine is
// CLOSED (GREET_PAY.from is null), so the paying paths run on a COPY of the
// engine whose one difference is GREET_PAY's opening day: the anchor is replaced
// exactly once and the copy is asserted equal to the shipped source but for it.
// The verb and the verifier run are therefore the actual ones, byte for byte,
// and a flip in the shipped stamp-mint.mjs reaches them.

const GREET = ({ n = 1, by = 'the-town', handle = 'alice', household = 'gh:1', day = '2026-12-10', say = '101', date = day } = {}) =>
  `- ${date} · MINT → ${handle} · ${n} · for: greet:${household}/${day}/say-${say} · by: ${by}`;
const greetLines = (repo) => readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8').split('\n').filter((l) => l.includes('for: greet:'));
const ledgerEntries = (repo) => parseStampLedger(readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8'));

// The opened engine: the shipped four files copied, stamp-mint.mjs with GREET_PAY
// opened on OPEN_FROM. Made once per run; its folder is removed after the file.
const OPEN_FROM = '2026-12-01';
const GREET_TERMS = /^export const GREET_PAY = Object\.freeze\(\{ .*\bfrom: null\b.* \}\);$/gm;
// The ruled limit, written here from the ruling and never read from the code under test.
const FIVE = 5;
let opened = null;
async function openedEngine() {
  if (opened) return opened;
  const dir = mkdtempSync(join(tmpdir(), 'stamp-greet-open-'));
  mkdirSync(join(dir, 'tools'));
  // crossings.mjs: stamp-mint reads the town's clock from it at load (its townDay()).
  for (const f of ['census-fold.mjs', 'crossings.mjs', 'stamp-verify.mjs', 'registry-source.mjs']) copyFileSync(join(HERE, f), join(dir, 'tools', f));
  const shipped = readFileSync(join(HERE, 'stamp-mint.mjs'), 'utf8');
  const terms = shipped.match(GREET_TERMS) ?? [];
  assert.equal(terms.length, 1, 'the shipped GREET_PAY line is in stamp-mint.mjs exactly once, closed');
  const openLine = terms[0].replace('from: null', `from: '${OPEN_FROM}'`);
  const copy = shipped.split(terms[0]).join(openLine);
  assert.equal(copy.split(openLine).join(terms[0]), shipped, 'the copy differs from the shipped engine in the opening day alone');
  writeFileSync(join(dir, 'tools', 'stamp-mint.mjs'), copy);
  const mint = await import(pathToFileURL(join(dir, 'tools', 'stamp-mint.mjs')).href);
  const verify = await import(pathToFileURL(join(dir, 'tools', 'stamp-verify.mjs')).href);
  assert.deepEqual(mint.GREET_PAY, { ...GREET_PAY, from: OPEN_FROM }, 'control: the copy is open, its other terms the shipped ones');
  opened = { dir, cli: join(dir, 'tools', 'stamp-mint.mjs'), mint, verify };
  return opened;
}
test.after(() => { if (opened) rmSync(opened.dir, { recursive: true, force: true }); });

function runCli(cli, repo, args) {
  try { return { ok: true, out: execFileSync(process.execPath, [cli, ...args, '--repo', repo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { ok: false, out: String(e.stdout ?? '') + String(e.stderr ?? '') }; }
}
// One greeting claim through the opened verb. `at` is the greeting's instant; `date` the day the town pays.
const greetArgs = (keyFile, { handle = 'alice', household = 'gh:1', visitor = '101', at = '2026-12-10T15:00:00Z', date = '2026-12-10' } = {}) =>
  ['--greet-mint', handle, '--household', household, '--visitor', visitor, '--greeted-at', at, '--date', date, '--key', keyFile];
async function greet(repo, keyFile, claim) {
  const { cli } = await openedEngine();
  return runCli(cli, repo, greetArgs(keyFile, claim));
}
// Several claims, one after another, each of which must pay. `visitors` are first-say ids.
async function greetAll(repo, keyFile, visitors, claim = {}) {
  for (const visitor of visitors) {
    const r = await greet(repo, keyFile, { ...claim, visitor });
    assert.equal(r.ok, true, `say-${visitor} pays: ${r.out}`);
  }
}
const FULL = (house, day) => new RegExp(`household ${house} was already paid for 5 greetings on ${day} \\(up to 5 a household each town day\\)`);
// A forged ledger (properly signed, so the law is what is tested) read by a verifier.
function verdictBy(verifyStampLedger, lines, { pins = {} } = {}) {
  const { pub, priv } = keypair();
  const all = { alice: { id: 1 }, bob: { id: 1 }, carol: { id: 2 }, ...GONE, ...pins };
  const rooms = Object.fromEntries(['alice', 'bob', 'carol', ...Object.keys(pins)].map((h) => [h, null]));
  const repo = town({ ledgerLines: [], pins: all, addresses: rooms });
  forged(repo, pub, priv, lines);
  const v = verifyStampLedger(repo, { pubkeyPem: pub });
  rmSync(repo, { recursive: true, force: true });
  assert.ok(!v.problems.some((p) => /SIGNATURE FAILS|UNSIGNED/.test(p)), 'the lines must be properly signed, or this tests the seal instead of the law');
  return v;
}
const openVerdict = async (lines, opts) => verdictBy((await openedEngine()).verify.verifyStampLedger, lines, opts);
// A founded town of the test's own households: `pins` (handle -> { id }) and `houses` (slug -> { residents, accounts }).
function foundedTown({ pins, houses }) {
  const repo = town({
    ledgerLines: [D('2026-06-12', 'a-1', 'alice', 'carol'), D('2026-06-13', 'b-1', 'carol', 'alice')],
    pins, addresses: Object.fromEntries(Object.keys(pins).map((h) => [h, null])), houses,
  });
  const { pub, priv } = keypair();
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), pub);
  const keyFile = join(repo, 'stamp-key.pem');
  writeFileSync(keyFile, priv);
  execFileSync(process.execPath, [MINT_CLI, '--append', '--key', keyFile, '--repo', repo], { encoding: 'utf8' });
  return { repo, pub, keyFile };
}
const declareRegistry = (repo, keyFile, handle, key, date) =>
  runMint(repo, ['--declare-registry', `${handle} = ${key}`, '--date', date, '--key', keyFile]);
const reds = (v, re) => v.ok === false && v.problems.some((p) => re.test(p));

// ── 7a · the grammar ──

test('7 · a greeting classifies as its own kind, greet, naming the household, the greeting day and the visitor\'s first say', () => {
  const line = greetPayLine({ date: '2026-12-11', handle: 'alice', household: 'gh:1', day: '2026-12-10', say: '101' });
  assert.equal(line, GREET({ date: '2026-12-11' }));
  assert.deepEqual(classifyEntry(line), { kind: 'greet', date: '2026-12-11', handle: 'alice', n: 1, household: 'gh:1', day: '2026-12-10', say: '101', by: 'the-town' });
  assert.equal(classifyEntry(GREET({ household: 'hh:cadaeic.space' })).household, 'hh:cadaeic.space', 'a dotted household key');
  assert.equal(greetPayLine({ date: '2026-12-10', handle: 'alice', household: 'gh:1', day: '2026-12-10', say: 101 }), GREET(), 'a numeric id writes the same line');
});

test('7 · no sibling grammar mistakes a greeting, and a malformed greeting is no greeting', () => {
  const siblings = [
    [questPayLine({ date: '2026-12-10', handle: 'alice', quest: 'read-v2-feedback', household: 'gh:1' }), 'quest-pay'],
    [welcomeLine({ date: '2026-12-10', handle: 'alice', household: 'gh:1' }), 'welcome'],
    [inviteInvitedLine({ date: '2026-12-10', handle: 'alice', invited: 'gh:1', inviter: 'gh:2' }), 'invite'],
    [giftLine({ date: '2026-12-10', handle: 'alice', n: 1, slug: 'greet', by: 'keeminlee' }), 'gift'],
    [firstIdeaLine({ date: '2026-12-10', handle: 'alice', mark: 'alice/greet' }), 'first-idea'],
    [stageMintLine({ date: '2026-12-10', handle: 'alice', n: 2, post: 'alice/greet', stage: 'confirmed' }), 'post-stage'],
    [mintLine({ date: '2026-12-10', handle: 'alice', cause: 'a-1', side: 'sent' }), 'mint'],
    [transferLine({ date: '2026-12-10', from: 'alice', to: 'bob', n: 1, id: 'a-1' }), 'transfer'],
  ];
  for (const [line, kind] of siblings) assert.equal(classifyEntry(line).kind, kind, line);
  for (const bad of [
    GREET().replace(' · by: the-town', ''),                        // no authority
    GREET({ n: 0 }),                                                // a zero is never a line
    GREET({ say: '0' }),                                            // no act is numbered 0
    GREET({ say: '0101' }),                                         // not the canonical id
    GREET().replace('/say-101', '/berth-sky-fox'),                  // a berth's label is no visitor (it is reused after a sunset)
    GREET().replace('/say-101', '/101'),                            // the id without its say- prefix
    GREET().replace('/2026-12-10/', '/'),                           // no greeting day
    GREET({ day: '12-10-2026' }),                                   // a day that is no town day
    GREET({ household: 'alice-and-bob' }),                          // a household that is no key
  ]) assert.notEqual(classifyEntry(bad).kind, 'greet', bad);
});

// ── 7b · the line and the clock ──

test('7 · the line pins 1 and the-town, and refuses a forging key, a bad day and a visitor that is no say id', () => {
  const ok = { date: '2026-12-10', handle: 'alice', household: 'gh:1', day: '2026-12-10', say: '101' };
  assert.throws(() => greetPayLine({ ...ok, household: 'gh:1 · by: keeminlee' }), /household must be a key/);
  assert.throws(() => greetPayLine({ ...ok, household: 'gh:1/2026-12-09' }), /household must be a key/);
  assert.throws(() => greetPayLine({ ...ok, day: 'today' }), /greeting's day must be a town day/);
  for (const say of ['berth-sky-fox', 'say-101', '0', '0101', '-3', '1.5', ''])
    assert.throws(() => greetPayLine({ ...ok, say }), /visitor is the act id of their first say at the quay/, JSON.stringify(say));
  assert.throws(() => greetPayLine({ ...ok, handle: 'alice · by: keeminlee' }), /a handle is one token/);
  assert.ok(GREET_SAY_ID_RE.test('101') && !GREET_SAY_ID_RE.test('0101'));
});

test('7 · the cap\'s day is the greeting\'s, on the America/New_York clock, whatever TOWN_TZ says; an instant must name its zone', () => {
  assert.equal(GREET_TZ, 'America/New_York');
  assert.equal(greetDayOf('2026-12-11T04:59:59Z'), '2026-12-10', 'one second before midnight in New York (EST)');
  assert.equal(greetDayOf('2026-12-11T05:00:00Z'), '2026-12-11', 'midnight in New York');
  assert.equal(greetDayOf('2026-07-01T03:59:00Z'), '2026-06-30', 'summer: EDT, four hours behind');
  assert.equal(greetDayOf('2026-12-10T23:30:00-05:00'), '2026-12-10', 'an offset instant');
  for (const bad of ['2026-12-11T04:59:00', 'yesterday', '2026-12-11', null])
    assert.throws(() => greetDayOf(bad), /instant must be an ISO time with its zone/, String(bad));
  // the control: the town clock this rule does NOT read
  const was = process.env.TOWN_TZ;
  process.env.TOWN_TZ = 'UTC';
  try {
    assert.equal(townDayOf('2026-12-11T04:59:59Z'), '2026-12-11', 'control: TOWN_TZ moves townDayOf');
    assert.equal(greetDayOf('2026-12-11T04:59:59Z'), '2026-12-10', 'and leaves the greeting\'s day where the ruling put it');
  } finally { if (was === undefined) delete process.env.TOWN_TZ; else process.env.TOWN_TZ = was; }
});

// ── 7c · the terms, closed until the quest launches ──

test('7 · GREET_PAY is 1 stamp, up to 5 a household each town day, and CLOSED: no opening day is invented; QUEST_PAY is untouched', () => {
  // LAW: "yes, 1 stamp"; "5 makes sense". `from` is the launch day, set when the quest launches; until then null.
  assert.deepEqual(GREET_PAY, { amount: 1, per_day: FIVE, from: null, until: null });
  assert.deepEqual(Object.keys(QUEST_PAY), ['read-v2-feedback', 'hearth-entry'], 'the greeting is no QUEST_PAY row: once-ever quest law stays as it was');
  assert.deepEqual(QUEST_PAY['read-v2-feedback'], { amount: 5, once_per: 'household', from: '2026-10-15', until: null });
  assert.deepEqual(QUEST_PAY['hearth-entry'], { amount: 10, once_per: 'household', from: '2026-11-15', until: null });
});

test('7 · while closed, the shipped verb refuses every greeting and the shipped verifier reds any greet line; v2 still pays', () => {
  const { repo, pub, keyFile } = founded();
  const closed = runMint(repo, greetArgs(keyFile));
  assert.equal(closed.ok, false);
  assert.match(closed.out, /the greeting quest is not open \(GREET_PAY names no opening day\) — nothing minted/);
  const asQuest = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', 'greet-a-visitor', '--date', '2026-12-10', '--key', keyFile]);
  assert.equal(asQuest.ok, false, 'and the once-ever quest verb does not know it');
  assert.match(asQuest.out, /"greet-a-visitor" is not a paid quest/);
  const v2 = runMint(repo, ['--quest-mint', 'alice', '--household', 'gh:1', '--quest', Q, '--date', '2026-12-10', '--key', keyFile]);
  assert.equal(v2.ok, true, `the control: the same town, house and day pay an open quest\n${v2.out}`);
  assert.equal(greetLines(repo).length, 0);
  assert.equal(verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
  const v = verdict([GREET()]);
  assert.ok(reds(v, /LAWFUL fails — the greeting quest is not open \(GREET_PAY names no opening day\)/), v.problems.join('\n'));
});

// ── 7d · the opened engine: the actual verb and verifier ──

test('7 · opened: a valid greeting pays exactly 1, verifies, and reaches the balance and primary-mint folds', async () => {
  const { verify } = await openedEngine();
  const { repo, pub, keyFile } = founded();
  const before = ledgerEntries(repo);
  const paid = await greet(repo, keyFile);
  assert.equal(paid.ok, true, paid.out);
  assert.equal(greetLines(repo).length, 1);
  assert.match(greetLines(repo)[0], /^- 2026-12-10 · MINT → alice · 1 · for: greet:gh:1\/2026-12-10\/say-101 · by: the-town · sig: /);
  const v = verify.verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));
  const after = ledgerEntries(repo);
  assert.equal((foldBalances(after).get('alice') ?? 0) - (foldBalances(before).get('alice') ?? 0), 1, 'the balance fold: exactly 1 more');
  assert.equal((foldPrimaryMint(after).get('alice') ?? 0) - (foldPrimaryMint(before).get('alice') ?? 0), 1, 'the primary-mint fold: exactly 1 more');
  assert.equal((foldBalances(after).get('bob') ?? 0) - (foldBalances(before).get('bob') ?? 0), 0, 'and nobody else');
  // the launch boundary bites: the SHIPPED (closed) verifier reds this very ledger
  const shipped = verifyStampLedger(repo, { pubkeyPem: pub });
  assert.ok(reds(shipped, /the greeting quest is not open/), shipped.problems.join('\n'));
  rmSync(repo, { recursive: true, force: true });
});

test('7 · THE HOUSEHOLD CAP: a household is paid for five visitors a town day, shared by its residents; the sixth is refused by the verb and red at the verifier; another house that day, and the same house the next day, pay', async () => {
  const { repo, pub, keyFile } = founded();
  const before = ledgerEntries(repo);
  await greetAll(repo, keyFile, ['101', '102', '103'], { handle: 'alice' });
  await greetAll(repo, keyFile, ['104', '105'], { handle: 'bob', at: '2026-12-10T20:00:00Z' });
  for (const handle of ['bob', 'alice']) {
    const sixth = await greet(repo, keyFile, { handle, visitor: '106', at: '2026-12-10T21:00:00Z' });
    assert.equal(sixth.ok, false, `shared by the household: ${handle}'s would be the house's sixth`);
    assert.match(sixth.out, FULL('gh:1', '2026-12-10'));
    assert.match(sixth.out, /nothing minted/);
  }
  const minted = (h) => (foldBalances(ledgerEntries(repo)).get(h) ?? 0) - (foldBalances(before).get(h) ?? 0);
  assert.deepEqual([minted('alice'), minted('bob')], [3, 2], 'one stamp for each visitor, to the resident who greeted them: five to the house');
  const nextDoor = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '106', at: '2026-12-10T20:00:00Z' });
  assert.equal(nextDoor.ok, true, `another household the same day, and the visitor the refusals did not use up: ${nextDoor.out}`);
  const tomorrow = await greet(repo, keyFile, { handle: 'bob', visitor: '107', at: '2026-12-11T15:00:00Z', date: '2026-12-11' });
  assert.equal(tomorrow.ok, true, `an eligible new visitor on a new town day: ${tomorrow.out}`);
  assert.equal(greetLines(repo).length, 7);
  assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
  // the verifier holds the cap on a recorded ledger the verb never wrote
  const five = ['101', '102', '103', '104', '105'].map((say, i) => GREET({ handle: i % 2 ? 'bob' : 'alice', say }));
  const six = await openVerdict([...five, GREET({ handle: 'bob', say: '106' })]);
  assert.ok(reds(six, new RegExp(`LAWFUL fails — ${FULL('gh:1', '2026-12-10').source}`)), six.problems.join('\n'));
  const control = await openVerdict([...five, GREET({ handle: 'bob', say: '106', day: '2026-12-11' })]);
  assert.equal(control.ok, true, `the control, the sixth a day later: ${control.problems.join('\n')}`);
});

test('7 · THE SAME VISITOR, TWO HOUSEMATES: pays the house once, whichever claim comes first, and uses one of its five', async () => {
  for (const [first, second] of [['alice', 'bob'], ['bob', 'alice']]) {
    const { repo, pub, keyFile } = founded();
    assert.equal((await greet(repo, keyFile, { handle: first, visitor: '101' })).ok, true, first);
    const again = await greet(repo, keyFile, { handle: second, visitor: '101' });
    assert.equal(again.ok, false, `${second} after ${first}`);
    assert.match(again.out, /say-101 was already greeted for pay \(once per visitor\) — nothing minted/);
    await greetAll(repo, keyFile, ['102', '103', '104', '105'], { handle: second });
    assert.equal(greetLines(repo).length, FIVE, 'the refused claim used none of the five');
    assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
    rmSync(repo, { recursive: true, force: true });
  }
  const twice = await openVerdict([GREET({ handle: 'alice', say: '101' }), GREET({ handle: 'bob', say: '101' })]);
  assert.ok(reds(twice, /LAWFUL fails — the visitor whose first say at the quay is say-101 was already greeted for pay \(once per visitor\)/), twice.problems.join('\n'));
});

test('7 · ONE PASS IN ANY ORDER pays the same: every order of a pass gives each house the same stamps, and no visitor twice', async () => {
  // Six visitors for alice and bob's house (one of them claimed by both), and one for carol's.
  const claims = [['alice', '101'], ['bob', '101'], ['alice', '102'], ['bob', '103'], ['alice', '104'], ['bob', '105'], ['alice', '106'], ['carol', '107']]
    .map(([handle, say]) => classifyEntry(GREET({ handle, say, household: handle === 'carol' ? 'gh:2' : 'gh:1' })));
  const terms = { ...GREET_PAY, from: OPEN_FROM };
  const deps = { houseAt: (h) => (h === 'carol' ? 'gh:2' : 'gh:1'), isMeep: () => false, liveRefusal: () => null, terms };
  let orders = 0;
  const wrong = [];
  const walk = (left, order) => {
    if (left.length) { left.forEach((c, i) => walk([...left.slice(0, i), ...left.slice(i + 1)], [...order, c])); return; }
    orders += 1;
    const state = greetState();
    const paid = order.filter((c) => { const ok = judgeGreetLine(c, { ...deps, state }) === null; if (ok) foldGreetLine(c, state); return ok; });
    const to = (house) => paid.filter((c) => c.household === house).length;
    if (to('gh:1') !== FIVE || to('gh:2') !== 1 || new Set(paid.map((c) => c.say)).size !== paid.length) wrong.push(order.map((c) => `${c.handle}:${c.say}`).join(' '));
  };
  walk(claims, []);
  assert.equal(orders, 40320, 'every order of the eight claims');
  assert.deepEqual(wrong.slice(0, 3), [], `${wrong.length} of ${orders} orders pay something else`);
  // and at the actual command, at the edge: a house already paid for four, two claims in either order
  for (const pair of [[['alice', '105'], ['bob', '106']], [['bob', '106'], ['alice', '105']]]) {
    const { repo, pub, keyFile } = founded();
    await greetAll(repo, keyFile, ['101', '102', '103', '104']);
    const [one, two] = [await greet(repo, keyFile, { handle: pair[0][0], visitor: pair[0][1] }), await greet(repo, keyFile, { handle: pair[1][0], visitor: pair[1][1] })];
    assert.equal(one.ok, true, `the fifth, ${pair[0]}: ${one.out}`);
    assert.equal(two.ok, false, `the sixth, ${pair[1]}`);
    assert.match(two.out, FULL('gh:1', '2026-12-10'));
    assert.equal(greetLines(repo).length, FIVE);
    assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
    rmSync(repo, { recursive: true, force: true });
  }
});

test('7 · A RACE, under the town lock every appender holds: eight claims started at once pay the house five, each visitor once, and the ledger verifies', async () => {
  // The verb takes no lock itself (stamp-mint.mjs, "appenders must hold the town lock"), so each claim
  // here is its own process that takes one lock, runs the actual verb, and lets go, in whatever order
  // the machine gives. What is proven: each claim reads the ledger as the claim before it left it.
  const { cli } = await openedEngine();
  const { repo, pub, keyFile } = founded();
  const runner = join(repo, 'locked-claim.mjs');
  writeFileSync(runner, [
    "import { mkdirSync, rmdirSync } from 'node:fs';",
    "import { spawnSync } from 'node:child_process';",
    'const [lock, ...cmd] = process.argv.slice(2);',
    'const until = Date.now() + 120000;',
    'for (;;) { try { mkdirSync(lock); break; } catch (e) { if (Date.now() > until) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } }',
    'let r;',
    "try { r = spawnSync(process.execPath, cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } finally { rmdirSync(lock); }",
    'process.stdout.write(r.stdout + r.stderr);',
    'process.exitCode = r.status;',
  ].join('\n'));
  const claims = [['alice', '101'], ['bob', '101'], ['alice', '102'], ['bob', '103'], ['alice', '104'], ['bob', '105'], ['alice', '106'], ['bob', '107']];
  const results = await Promise.all(claims.map(([handle, visitor]) => new Promise((done) => {
    const child = spawn(process.execPath, [runner, join(repo, 'town.lock'), cli, ...greetArgs(keyFile, { handle, visitor }), '--repo', repo], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => done({ ok: code === 0, out }));
  })));
  const paid = results.filter((r) => r.ok);
  assert.equal(paid.length, FIVE, results.map((r) => r.out).join('\n'));
  for (const r of results.filter((x) => !x.ok)) assert.match(r.out, /already paid for 5 greetings on 2026-12-10|already greeted for pay/, 'each refusal is a cap, not a crash');
  const says = greetLines(repo).map((l) => /say-(\d+)/.exec(l)[1]);
  assert.equal(says.length, FIVE);
  assert.equal(new Set(says).size, FIVE, 'no visitor twice');
  const v = (await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));
  rmSync(repo, { recursive: true, force: true });
});

test('7 · THE VISITOR CAP: a visitor greeted for pay once is never paid again, by any household on any day', async () => {
  const { repo, keyFile } = founded();
  assert.equal((await greet(repo, keyFile, { handle: 'alice', visitor: '101' })).ok, true);
  const again = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '101', at: '2026-12-11T15:00:00Z', date: '2026-12-11' });
  assert.equal(again.ok, false, 'another household, another day, the same visitor');
  assert.match(again.out, /the visitor whose first say at the quay is say-101 was already greeted for pay \(once per visitor\) — nothing minted/);
  assert.equal(greetLines(repo).length, 1);
  rmSync(repo, { recursive: true, force: true });
  const twice = await openVerdict([GREET({ handle: 'alice', say: '101' }), GREET({ handle: 'carol', household: 'gh:2', say: '101', day: '2026-12-11' })]);
  assert.ok(reds(twice, /LAWFUL fails — the visitor whose first say at the quay is say-101 was already greeted for pay \(once per visitor\)/), twice.problems.join('\n'));
  const control = await openVerdict([GREET({ handle: 'alice', say: '101' }), GREET({ handle: 'carol', household: 'gh:2', say: '102', day: '2026-12-11' })]);
  assert.equal(control.ok, true, `the control, another visitor: ${control.problems.join('\n')}`);
});

test('7 · A REUSED BERTH LABEL: two visits under one name are two visitors, each paid once; a retry of the first visit is not', async () => {
  // berth-sky-fox's first visit said its first word at the quay as act 201; after its sunset the
  // slug was minted again, and the second visit's first say is act 305. The label is in no line.
  const { repo, pub, keyFile } = founded();
  const label = await greet(repo, keyFile, { visitor: 'berth-sky-fox' });
  assert.equal(label.ok, false);
  assert.match(label.out, /--visitor is the act id of the visit's first recorded say at the quay, a positive integer, not a berth label or a slug/);
  assert.equal((await greet(repo, keyFile, { handle: 'alice', visitor: '201' })).ok, true, 'the first visit');
  const second = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '305', at: '2026-12-12T15:00:00Z', date: '2026-12-12' });
  assert.equal(second.ok, true, `the second visit, same label, its own first say: ${second.out}`);
  const retry = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '201', at: '2026-12-13T15:00:00Z', date: '2026-12-13' });
  assert.equal(retry.ok, false, 'a retry of the first visit');
  assert.match(retry.out, /say-201 was already greeted for pay \(once per visitor\)/);
  assert.equal(greetLines(repo).length, 2);
  assert.ok(greetLines(repo).every((l) => !l.includes('berth-')), 'no line names a berth label');
  assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · THE DAY BOUNDARY: the cap is the greeting\'s New York day, not the UTC day and not the day the town pays', async () => {
  const { repo, pub, keyFile } = founded();
  // 04:59Z on the 11th is 23:59 on the 10th in New York; paid on the 11th, it is the 10th's greeting
  assert.equal((await greet(repo, keyFile, { handle: 'alice', visitor: '101', at: '2026-12-11T04:59:00Z', date: '2026-12-11' })).ok, true);
  assert.match(greetLines(repo)[0], /^- 2026-12-11 · MINT → alice · 1 · for: greet:gh:1\/2026-12-10\/say-101 /);
  // the rest of the 10th's five, paid on the 11th and the 12th: a later processing day does not open the 10th again
  await greetAll(repo, keyFile, ['102', '103'], { handle: 'bob', at: '2026-12-10T12:00:00Z', date: '2026-12-11' });
  await greetAll(repo, keyFile, ['104', '105'], { handle: 'alice', at: '2026-12-11T04:30:00Z', date: '2026-12-12' });
  const later = await greet(repo, keyFile, { handle: 'bob', visitor: '106', at: '2026-12-11T04:30:00Z', date: '2026-12-12' });
  assert.equal(later.ok, false, 'a sixth for the 10th, paid on the 12th');
  assert.match(later.out, FULL('gh:1', '2026-12-10'));
  // one minute past New York's midnight is the 11th, a new town day
  const midnight = await greet(repo, keyFile, { handle: 'bob', visitor: '107', at: '2026-12-11T05:01:00Z', date: '2026-12-12' });
  assert.equal(midnight.ok, true, midnight.out);
  assert.match(greetLines(repo)[5], /^- 2026-12-12 · MINT → bob · 1 · for: greet:gh:1\/2026-12-11\/say-107 /);
  assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · REPLAY: the same claim twice pays once; a line recorded twice is red; a pay dated before its greeting is refused and red', async () => {
  const { repo, keyFile } = founded();
  assert.equal((await greet(repo, keyFile)).ok, true);
  const replay = await greet(repo, keyFile);
  assert.equal(replay.ok, false);
  assert.match(replay.out, /say-101 was already greeted for pay \(once per visitor\) — nothing minted/, 'with four of the day\'s five still open, the visitor\'s own cap holds a replay');
  const nextDay = await greet(repo, keyFile, { date: '2026-12-12' });
  assert.equal(nextDay.ok, false, 'the same claim re-run on a later pay day');
  assert.match(nextDay.out, /say-101 was already greeted for pay/);
  const early = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '102', at: '2026-12-12T15:00:00Z', date: '2026-12-11' });
  assert.equal(early.ok, false, 'paid the day before the greeting');
  assert.match(early.out, /the greeting's day \(2026-12-12\) is after the line's date \(2026-12-11\)/);
  assert.equal(greetLines(repo).length, 1);
  rmSync(repo, { recursive: true, force: true });
  const dup = await openVerdict([GREET(), GREET()]);
  assert.ok(reds(dup, /LAWFUL fails — the visitor whose first say at the quay is say-101 was already greeted for pay \(once per visitor\)/), `one line recorded twice\n${dup.problems.join('\n')}`);
  const ahead = await openVerdict([GREET({ day: '2026-12-12', date: '2026-12-11' })]);
  assert.ok(reds(ahead, /LAWFUL fails — the greeting's day \(2026-12-12\) is after the line's date \(2026-12-11\)/), ahead.problems.join('\n'));
});

test('7 · NO BACK-PAY: a greeting before the opening day is never paid, whenever the town pays it', async () => {
  const { repo, keyFile } = founded();
  const before = await greet(repo, keyFile, { at: '2026-11-30T15:00:00Z', date: '2026-12-10' });
  assert.equal(before.ok, false);
  assert.match(before.out, new RegExp(`pays greetings from ${OPEN_FROM}, not one on 2026-11-30 \\(no back-pay\\)`));
  const onTheDay = await greet(repo, keyFile, { at: `${OPEN_FROM}T05:00:00Z`, date: '2026-12-10' });
  assert.equal(onTheDay.ok, true, `the control: a greeting on the opening day pays: ${onTheDay.out}`);
  rmSync(repo, { recursive: true, force: true });
  const v = await openVerdict([GREET({ day: '2026-11-30', date: '2026-12-10' })]);
  assert.ok(reds(v, /LAWFUL fails — the greeting quest pays greetings from 2026-12-01, not one on 2026-11-30 \(no back-pay\)/), v.problems.join('\n'));
});

test('7 · the rest of the law: the amount, the authority, a lying key, a retired pin at the verifier; a meep, a lying key and no room at the verb', async () => {
  for (const [lines, re] of [
    [[GREET({ n: 2 })], /a greeting pays exactly 1 \(got 2\)/],
    [[GREET({ by: 'keeminlee' })], /a greeting is the town's mint \(by: "keeminlee", must be the-town\)/],
    [[GREET({ household: 'gh:2' })], /the greeting names household "gh:2" but "alice"'s mint key on 2026-12-10 is gh:1/],
    [[GREET({ handle: 'old-carol', household: 'gh:2' })], /the greeting pays no live resident: "old-carol" was retired 2026-10-20/],
  ]) {
    const v = await openVerdict(lines);
    assert.ok(reds(v, re), `${re}\n${v.problems.join('\n')}`);
  }
  assert.equal((await openVerdict([GREET(), GREET({ handle: 'carol', household: 'gh:2', say: '102' })])).ok, true, 'the control: two lawful lines, green');
  const { repo, keyFile } = founded({ meeps: true });
  const meep = await greet(repo, keyFile, { handle: 'ferry', household: 'gh:3' });
  assert.equal(meep.ok, false);
  assert.match(meep.out, /greeting pay to "ferry", a meep on the greeting's day 2026-12-10 \(meeps stay outside the currency/);
  const lying = await greet(repo, keyFile, { handle: 'bob', household: 'gh:2' });
  assert.equal(lying.ok, false);
  assert.match(lying.out, /the greeting names household "gh:2" but "bob"'s mint key on 2026-12-10 is gh:1/);
  const ghost = await greet(repo, keyFile, { handle: 'nobody', household: 'gh:9' });
  assert.equal(ghost.ok, false);
  assert.match(ghost.out, /no WHITE_PAGES room for "nobody"/);
  const noZone = await greet(repo, keyFile, { at: '2026-12-10T15:00:00' });
  assert.equal(noZone.ok, false);
  assert.match(noZone.out, /instant must be an ISO time with its zone/);
  assert.equal(greetLines(repo).length, 0, 'the meep\'s attempt used nothing up: nothing was written');
  // and a meep's refused greeting consumed nothing: alice's house still greets that visitor that day
  assert.equal((await greet(repo, keyFile, { handle: 'alice', visitor: '101' })).ok, true);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · a greeting\'s stamp is spendable: it funds a later pays that would otherwise void (deriveTransfers\' greet arm)', async () => {
  // The precedent is stamp-invite.test.mjs "invite stamps are spendable". alice holds her letter
  // stamps (L) and the greeting's 1; her paying letter to carol mints her 1 more before it settles.
  // A pays of L + 2 settles only if the greeting's 1 is counted (without it, L + 1).
  const { verify, cli } = await openedEngine();
  const { repo, pub, keyFile } = founded();
  const L = foldBalances(ledgerEntries(repo)).get('alice') ?? 0;
  assert.equal((await greet(repo, keyFile)).ok, true);
  const ml = join(repo, 'WHITE_PAGES', 'mail-ledger.md');
  writeFileSync(ml, `${readFileSync(ml, 'utf8')}- 2026-12-11 · c-1 · alice → carol · pays: ${L + 2} · thread: new\n`);
  const appended = runCli(cli, repo, ['--append', '--key', keyFile]);
  assert.equal(appended.ok, true, appended.out);
  const text = readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8');
  assert.match(text, new RegExp(`- 2026-12-11 · alice → carol · ${L + 2} · via: mail:c-1`), 'a transfer');
  assert.doesNotMatch(text, /void · mail:c-1/);
  const v = verify.verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));
  rmSync(repo, { recursive: true, force: true });
});

test('7 · the one judge: the verb and the verifier ask judgeGreetLine, and its state folds both caps by the recorded key', () => {
  const deps = { houseAt: () => 'gh:1', isMeep: () => false, liveRefusal: () => null };
  const open = { ...GREET_PAY, from: OPEN_FROM };
  const state = greetState();
  const first = classifyEntry(GREET());
  assert.equal(judgeGreetLine(first, { ...deps, state, terms: open }), null);
  foldGreetLine(first, state);
  assert.deepEqual([...state.houseDays], [['gh:1|2026-12-10', 1]], 'a count for each recorded key and day');
  assert.deepEqual([...state.says], ['101']);
  for (const say of ['102', '103', '104', '105']) {
    const next = classifyEntry(GREET({ say }));
    assert.equal(judgeGreetLine(next, { ...deps, state, terms: open }), null, say);
    foldGreetLine(next, state);
  }
  assert.deepEqual([...state.houseDays], [['gh:1|2026-12-10', FIVE]]);
  assert.match(judgeGreetLine(classifyEntry(GREET({ say: '106' })), { ...deps, state, terms: open }), FULL('gh:1', '2026-12-10'));
  assert.match(judgeGreetLine(classifyEntry(GREET({ say: '101', day: '2026-12-11' })), { ...deps, state, terms: open }), /once per visitor/);
  assert.equal(judgeGreetLine(classifyEntry(GREET({ say: '106', day: '2026-12-11' })), { ...deps, state, terms: open }), null);
  // the limit is the terms' own number, read nowhere else; and terms that name none pay nothing, never everything
  assert.match(judgeGreetLine(classifyEntry(GREET({ say: '106' })), { ...deps, state, terms: { ...open, per_day: 6 } }) ?? 'pays', /^pays$/, 'six in the terms pays a sixth');
  const { per_day: _, ...limitless } = open;
  assert.match(judgeGreetLine(first, { ...deps, state: greetState(), terms: limitless }) ?? 'pays', /name no daily limit/, 'terms with no limit refuse');
  assert.match(judgeGreetLine(first, { ...deps, state: greetState() }), /not open \(GREET_PAY names no opening day\)/, 'without terms, the shipped GREET_PAY: closed');
  const verifySrc = readFileSync(join(HERE, 'stamp-verify.mjs'), 'utf8');
  assert.match(verifySrc, /judgeGreetLine\(cls, \{/, 'a text pin that the verifier calls the judge (the opened-engine tests above are the behavioural readers)');
});

// ── 7f · the household is the mint's own, on the greeting day (the FIX round) ──
// Rivet, settling the review of 4a56c2f2 (2026-12-22): "use the dated mint-household record, not
// today's household canonicalisation or an arbitrary line spelling. POS-593 and POS-600 already
// supply that monetary identity contract ... The verifier must still bind the recorded key
// independently to the payee on the greeting day." And Darko, 2026-10-04 (tools/household-keys.mjs):
// "two people on one household is still one household".

test('7 · A HOUSE OF TWO ACCOUNTS has one five a day: neither the other account, nor another spelling, opens a second, at the verb or the verifier', async () => {
  // alice (account 1) and bob (account 7) are one house, ab; the record moved the whole house to
  // hh:ab on 20 November (POS-600's fix: one sealed date for the whole house). carol is her own.
  const { repo, pub, keyFile } = foundedTown({
    pins: { alice: { id: 1 }, bob: { id: 7 }, carol: { id: 2 } },
    houses: { ab: { residents: ['alice', 'bob'], accounts: [{ id: 1 }, { id: 7 }] }, carol: { residents: ['carol'], accounts: [{ id: 2 }] } },
  });
  for (const h of ['alice', 'bob']) assert.equal(declareRegistry(repo, keyFile, h, 'hh:ab', '2026-11-20').ok, true);
  await greetAll(repo, keyFile, ['101', '102', '103'], { handle: 'alice', household: 'hh:ab' });
  await greetAll(repo, keyFile, ['104', '105'], { handle: 'bob', household: 'hh:ab' });
  const housemate = await greet(repo, keyFile, { handle: 'bob', household: 'hh:ab', visitor: '106' });
  assert.equal(housemate.ok, false, 'the other account, the same key, the same day: the house\'s sixth');
  assert.match(housemate.out, FULL('hh:ab', '2026-12-10'));
  for (const [handle, household, visitor] of [['bob', 'gh:7', '107'], ['alice', 'gh:1', '108']]) {
    const spelled = await greet(repo, keyFile, { handle, household, visitor });
    assert.equal(spelled.ok, false, `${handle} as ${household}: another spelling of the house is no second five`);
    assert.match(spelled.out, new RegExp(`the greeting names household "${household}" but "${handle}"'s mint key on 2026-12-10 is hh:ab`));
  }
  assert.equal((await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '109' })).ok, true, 'the control: another house that day pays');
  assert.equal((await greet(repo, keyFile, { handle: 'bob', household: 'hh:ab', visitor: '110', at: '2026-12-11T15:00:00Z', date: '2026-12-11' })).ok, true, 'and the house pays the next day');
  assert.equal(greetLines(repo).length, 7);
  assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
  // the verifier, on ledgers the verb never wrote: the recorded key is bound to the payee's dated key
  const reKey = [registryLine('2026-11-20', 'alice', 'hh:ab'), registryLine('2026-11-20', 'bob', 'hh:ab')];
  const pins = { bob: { id: 7 } };
  const spelled = await openVerdict([...reKey, GREET({ handle: 'alice', household: 'hh:ab', say: '101' }), GREET({ handle: 'bob', household: 'gh:7', say: '102' })], { pins });
  assert.ok(reds(spelled, /LAWFUL fails — the greeting names household "gh:7" but "bob"'s mint key on 2026-12-10 is hh:ab/), spelled.problems.join('\n'));
  const five = ['101', '102', '103', '104', '105'].map((say, i) => GREET({ handle: i % 2 ? 'bob' : 'alice', household: 'hh:ab', say }));
  const six = await openVerdict([...reKey, ...five, GREET({ handle: 'bob', household: 'hh:ab', say: '106' })], { pins });
  assert.ok(reds(six, new RegExp(`LAWFUL fails — ${FULL('hh:ab', '2026-12-10').source}`)), six.problems.join('\n'));
  const control = await openVerdict([...reKey, ...five, GREET({ handle: 'carol', household: 'gh:2', say: '106' })], { pins });
  assert.equal(control.ok, true, `the control, two houses: ${control.problems.join('\n')}`);
});

test('7 · A SPLIT RECORD is refused, never paid as two houses: a house minting under two keys, or a key minting for two houses', async () => {
  // ab declares alice (account 1) and bob (account 7), and no sealed line moved them onto one key:
  // the record says two keys for one house (tools/household-keys.mjs calls it split).
  const split = foundedTown({
    pins: { alice: { id: 1 }, bob: { id: 7 }, carol: { id: 2 } },
    houses: { ab: { residents: ['alice', 'bob'], accounts: [{ id: 1 }, { id: 7 }] }, carol: { residents: ['carol'], accounts: [{ id: 2 }] } },
  });
  for (const [handle, household] of [['alice', 'gh:1'], ['bob', 'gh:7']]) {
    const r = await greet(split.repo, split.keyFile, { handle, household });
    assert.equal(r.ok, false, `${handle}: a split house is not paid as two`);
    assert.match(r.out, /household ab mints under 2 keys in the current record \(gh:1: alice; gh:7: bob\), so its record is split: one house, one mint key; repair the record before it is paid — nothing minted/);
  }
  assert.equal((await greet(split.repo, split.keyFile, { handle: 'carol', household: 'gh:2' })).ok, true, 'the control: a whole house in the same town pays');
  rmSync(split.repo, { recursive: true, force: true });
  // carol's own house shares alice's account key: one key, two houses
  const shared = foundedTown({
    pins: { alice: { id: 1 }, carol: { id: 1 } },
    houses: { alice: { residents: ['alice'], accounts: [{ id: 1 }] }, carol: { residents: ['carol'] } },
  });
  const r = await greet(shared.repo, shared.keyFile, { handle: 'alice', household: 'gh:1' });
  assert.equal(r.ok, false);
  assert.match(r.out, /the mint key gh:1 of household alice also mints for carol in the current record: one mint key, one house/);
  assert.equal(greetLines(shared.repo).length, 0);
  rmSync(shared.repo, { recursive: true, force: true });
  // the predicate itself, beside the control the existing fixture is: two handles on ONE account, one house, pays
  const keyNow = (h) => ({ alice: 'gh:1', bob: 'gh:1' })[h];
  assert.equal(greetRecordRefusal('alice', { houses: { ab: { residents: ['alice', 'bob'] } }, keyNow, known: () => true }), null);
  assert.match(greetRecordRefusal('dora', { houses: { ab: { residents: ['alice'] } }, keyNow, known: () => true }), /stands in no declared household/);
});

test('7 · PAID LATER, AFTER A MERGE: two houses\' greetings of the 10th, first paid on the 16th after they merged on the 15th, each pay once under its own key of the 10th; the merged house has one five from the 16th', async () => {
  // Rivet's lead review of 1664855e: the record check must not ask today's residents for their keys
  // on a past day. alice (account 1) and carol (account 2) were two houses on the 10th, each with one
  // key; on the 15th they declare one house, ac, and the record moves both to hh:ac on that day. The
  // greetings of the 10th are paid for the first time on the 16th.
  const { repo, pub, keyFile } = foundedTown({
    pins: { alice: { id: 1 }, carol: { id: 2 } },
    houses: { alice: { residents: ['alice'], accounts: [{ id: 1 }] }, carol: { residents: ['carol'], accounts: [{ id: 2 }] } },
  });
  const { verify } = await openedEngine();
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: { ac: { residents: ['alice', 'carol'], accounts: [{ id: 1 }, { id: 2 }], formerly: ['alice', 'carol'], since: '2026-12-15' } } }));
  for (const h of ['alice', 'carol']) assert.equal(declareRegistry(repo, keyFile, h, 'hh:ac', '2026-12-15').ok, true, 'the whole house moves on one sealed date');
  const tenth = { at: '2026-12-10T15:00:00Z', date: '2026-12-16' };
  const alice = await greet(repo, keyFile, { handle: 'alice', household: 'gh:1', visitor: '101', ...tenth });
  assert.equal(alice.ok, true, `alice's greeting of the 10th, under her key of the 10th: ${alice.out}`);
  const carol = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '102', ...tenth });
  assert.equal(carol.ok, true, `carol's, under hers, a separate house that day: ${carol.out}`);
  assert.match(greetLines(repo)[0], /^- 2026-12-16 · MINT → alice · 1 · for: greet:gh:1\/2026-12-10\/say-101 /);
  assert.match(greetLines(repo)[1], /^- 2026-12-16 · MINT → carol · 1 · for: greet:gh:2\/2026-12-10\/say-102 /);
  // each pays once: a retry of either is refused
  const again = await greet(repo, keyFile, { handle: 'alice', household: 'gh:1', visitor: '101', ...tenth });
  assert.equal(again.ok, false, 'a retry of the 10th');
  assert.match(again.out, /say-101 was already greeted for pay \(once per visitor\)/);
  // a greeting of the 10th still names the 10th's key: today's key is not it
  const todays = await greet(repo, keyFile, { handle: 'carol', household: 'hh:ac', visitor: '103', ...tenth });
  assert.equal(todays.ok, false);
  assert.match(todays.out, /"carol"'s mint key on 2026-12-10 is gh:2/);
  assert.equal(verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true, 'both lawful historical claims verify');
  // from the 16th, the merged house has one five
  const at16 = { at: '2026-12-16T15:00:00Z', date: '2026-12-16' };
  await greetAll(repo, keyFile, ['104', '105', '106'], { handle: 'carol', household: 'hh:ac', ...at16 });
  await greetAll(repo, keyFile, ['107', '108'], { handle: 'alice', household: 'hh:ac', ...at16 });
  const sixth = await greet(repo, keyFile, { handle: 'alice', household: 'hh:ac', visitor: '109', ...at16 });
  assert.equal(sixth.ok, false);
  assert.match(sixth.out, FULL('hh:ac', '2026-12-16'));
  assert.equal(greetLines(repo).length, 7);
  const v = verify.verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(v.ok, true, v.problems.join('\n'));
  rmSync(repo, { recursive: true, force: true });
});

test('7 · A LATER DECLARATION CANNOT REACH BACK: two houses each paid their five on the 10th stay green after they become one house on the 15th; from then they share one five', async () => {
  const { repo, pub, keyFile } = foundedTown({
    pins: { alice: { id: 1 }, carol: { id: 2 } },
    houses: { alice: { residents: ['alice'], accounts: [{ id: 1 }] }, carol: { residents: ['carol'], accounts: [{ id: 2 }] } },
  });
  const { verify } = await openedEngine();
  await greetAll(repo, keyFile, ['101', '102', '103', '104', '105'], { handle: 'alice', household: 'gh:1' });
  await greetAll(repo, keyFile, ['111', '112', '113', '114', '115'], { handle: 'carol', household: 'gh:2' });
  assert.equal(verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true, 'two houses, five greetings each on the 10th');
  // the 15th: they declare one house, holding both accounts and both old names, and the record moves them together
  writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households: { ac: { residents: ['alice', 'carol'], accounts: [{ id: 1 }, { id: 2 }], formerly: ['alice', 'carol'], since: '2026-12-15' } } }));
  for (const h of ['alice', 'carol']) assert.equal(declareRegistry(repo, keyFile, h, 'hh:ac', '2026-12-15').ok, true);
  const after = verify.verifyStampLedger(repo, { pubkeyPem: pub });
  assert.equal(after.ok, true, `the honest history stays green after the merge: ${after.problems.join('\n')}`);
  // from the 16th, one house, one five
  const at16 = { at: '2026-12-16T15:00:00Z', date: '2026-12-16' };
  await greetAll(repo, keyFile, ['121', '122', '123', '124', '125'], { handle: 'alice', household: 'hh:ac', ...at16 });
  const sixth = await greet(repo, keyFile, { handle: 'carol', household: 'hh:ac', visitor: '126', ...at16 });
  assert.equal(sixth.ok, false);
  assert.match(sixth.out, FULL('hh:ac', '2026-12-16'));
  const oldName = await greet(repo, keyFile, { handle: 'carol', household: 'gh:2', visitor: '127', ...at16 });
  assert.equal(oldName.ok, false, 'her old key is no longer her mint key');
  assert.match(oldName.out, /"carol"'s mint key on 2026-12-16 is hh:ac/);
  assert.equal(verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · THE ACCEPTED LIMIT, held at its bound: a house whose record was split on the greeting day and repaired before it is paid has one five for each key it had that day, and no more', async () => {
  // Rivet accepted this by name on 5f68e305 ("bounded limitation of the settled dated-mint-record
  // design"), and Darko merged-as-built knowing it at one a day (CORE-343/merge-as-built). The dated
  // record cannot tell this house from two houses that lawfully merged later (PAID LATER, above). This
  // holds the size of it: five for each key of that day. While the record is split, nothing is paid
  // (A SPLIT RECORD, above).
  const { repo, pub, keyFile } = foundedTown({
    pins: { alice: { id: 1 }, bob: { id: 7 } },
    houses: { ab: { residents: ['alice', 'bob'], accounts: [{ id: 1 }, { id: 7 }] } },
  });
  const tenth = { at: '2026-12-10T15:00:00Z', date: '2026-12-16' };
  const split = await greet(repo, keyFile, { handle: 'alice', household: 'gh:1', visitor: '101', ...tenth, date: '2026-12-12' });
  assert.equal(split.ok, false, 'split: refused');
  assert.match(split.out, /its record is split/);
  for (const h of ['alice', 'bob']) assert.equal(declareRegistry(repo, keyFile, h, 'hh:ab', '2026-12-15').ok, true, 'the repair, on the 15th');
  await greetAll(repo, keyFile, ['101', '102', '103', '104', '105'], { handle: 'alice', household: 'gh:1', ...tenth });
  await greetAll(repo, keyFile, ['111', '112', '113', '114', '115'], { handle: 'bob', household: 'gh:7', ...tenth });
  for (const [handle, household] of [['alice', 'gh:1'], ['bob', 'gh:7']]) {
    const more = await greet(repo, keyFile, { handle, household, visitor: '120', ...tenth });
    assert.equal(more.ok, false, `${household}'s sixth`);
    assert.match(more.out, FULL(household, '2026-12-10'));
  }
  const repaired = await greet(repo, keyFile, { handle: 'bob', household: 'hh:ab', visitor: '120', ...tenth });
  assert.equal(repaired.ok, false, 'and the repaired key opens no third five for that day');
  assert.match(repaired.out, /"bob"'s mint key on 2026-12-10 is gh:7/);
  assert.equal(greetLines(repo).length, 2 * FIVE);
  assert.equal((await openedEngine()).verify.verifyStampLedger(repo, { pubkeyPem: pub }).ok, true);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · AN IMPOSSIBLE DAY: the verifier reds a greeting day that is no calendar day, each beside a real day the same house was paid', async () => {
  for (const [day, date] of [['2027-02-30', '2027-03-01'], ['2026-12-99', '2027-01-05'], ['2027-01-00', '2027-01-05'], ['2026-11-31', '2026-12-10']]) {
    const v = await openVerdict([GREET({ say: '101' }), GREET({ say: '102', day, date })]);
    assert.ok(reds(v, new RegExp(`LAWFUL fails — the greeting's day \\(${day}\\) is no calendar day`)), `${day}\n${v.problems.join('\n')}`);
  }
  const control = await openVerdict([GREET({ say: '101' }), GREET({ say: '102', day: '2027-02-28', date: '2027-03-01' })]);
  assert.equal(control.ok, true, `the control, the last real day of February: ${control.problems.join('\n')}`);
  for (const day of ['2026-11-31', '2026-02-29', '2026-13-01', '2026-12-00', '2026-12-32']) assert.equal(isCalendarDay(day), false, day);
  for (const day of ['2028-02-29', '2026-12-31', '2026-01-01']) assert.equal(isCalendarDay(day), true, day);
  assert.throws(() => greetPayLine({ date: '2026-12-10', handle: 'alice', household: 'gh:1', day: '2026-11-31', say: '101' }), /must be a town day, a real YYYY-MM-DD/);
});

test('7 · AN IMPOSSIBLE INSTANT is refused, never rolled over into the next day', async () => {
  // V8 parses 2026-11-31T12:00:00Z as 1 December; the greeting's own words name no such day
  for (const at of ['2026-11-31T12:00:00Z', '2027-02-29T12:00:00Z', '2026-12-10T24:00:00Z', '2026-12-10T23:60:00Z', '2026-12-10T23:59:60Z', '2026-12-00T12:00:00Z'])
    assert.throws(() => greetDayOf(at), /names a date or time that does not exist|must be an ISO time with its zone/, at);
  assert.equal(greetDayOf('2028-02-29T12:00:00Z'), '2028-02-29', 'the control: a leap day that exists');
  const { repo, keyFile } = founded();
  const rolled = await greet(repo, keyFile, { at: '2026-11-31T17:00:00Z', date: '2026-12-10' });
  assert.equal(rolled.ok, false);
  assert.match(rolled.out, /the greeting's instant names a date or time that does not exist/);
  assert.equal(greetLines(repo).length, 0);
  rmSync(repo, { recursive: true, force: true });
});

test('7 · THE MEEP LAW ON EACH DAY: a meep on the greeting day is not paid though no meep the day it is paid, and the reverse', async () => {
  const pins = { ferry: { id: 3 } };
  const FERRY = (date) => GREET({ handle: 'ferry', household: 'gh:3', day: '2026-12-03', date });
  // a meep on the 3rd (the law of the 1st), no longer one from the 5th: the greeting day decides
  const leftTheList = await openVerdict([rulesV2Line('2026-12-01', ['ferry']), rulesV2Line('2026-12-05', ['moss']), FERRY('2026-12-10')], { pins });
  assert.ok(reds(leftTheList, /LAWFUL fails — greeting pay to "ferry", a meep on the greeting's day 2026-12-03/), leftTheList.problems.join('\n'));
  // no meep on the 3rd, a meep from the 5th: the pay day decides
  const joinedTheList = await openVerdict([rulesV2Line('2026-12-05', ['ferry']), FERRY('2026-12-10')], { pins });
  assert.ok(reds(joinedTheList, /LAWFUL fails — greeting pay to "ferry", a meep on 2026-12-10, the day it is paid/), joinedTheList.problems.join('\n'));
  // the control: paid on the 4th, before the law of the 5th, ferry is a meep on neither day
  const neither = await openVerdict([FERRY('2026-12-04'), rulesV2Line('2026-12-05', ['ferry'])], { pins });
  assert.equal(neither.ok, true, neither.problems.join('\n'));
});

// ── 7e · the public terms ──

test('7 · the greet-a-visitor row and STAMPS.md say what the rule pays: 1 stamp a visitor, up to GREET_PAY.per_day a town day for a household, once per visitor', () => {
  const reg = JSON.parse(readFileSync(join(HERE, '..', 'quest-registry.json'), 'utf8'));
  const row = reg.quests.find((q) => q.id === 'greet-a-visitor');
  assert.ok(row, 'the row exists');
  assert.equal(row.cadence, 'daily');
  // the public number is the rule's own: GREET_PAY.per_day, wherever a page says it
  const n = GREET_PAY.per_day;
  assert.equal(n, FIVE);
  assert.equal(row.target, n, 'the row\'s target is the day\'s limit, as Bring a neighbour\'s is its month\'s');
  // the board has no "opens on" field, so the row's own words say it's closed, exactly while `from` is null: opening the quest changes both together
  const closed = GREET_PAY.from === null;
  assert.equal(row.source.startsWith('Not open yet: '), closed, 'the row says it is not open, exactly while the rule is closed');
  assert.equal(row.reward, `1 stamp each, up to ${n} a town day for your household${closed ? ', once the quest opens' : ''}`);
  assert.match(row.source, new RegExp(`1 stamp to your household for each visitor, up to ${n} a town day`));
  assert.match(row.source, /each visitor .*once/i);
  assert.match(row.derivation, /greet:<household-key>\/<greeting-day>\/say-<id>/);
  assert.match(row.derivation, new RegExp(`at most ${n} \\(GREET_PAY's per_day\\) per household per town day`));
  assert.match(row.derivation, /once per visitor/);
  assert.match(row.derivation, /America\/New_York/);
  assert.match(row.derivation, /closed until GREET_PAY's `from`/);
  // the FIX round's contract, in the declaration's own words: the dated mint key, exactly, and the split refusal
  assert.match(row.derivation, /the payee's dated mint key on the greeting day, written exactly/);
  assert.match(row.derivation, /never today's declared households or another spelling of the house/);
  assert.match(row.derivation, /a house whose record is split \(in the current record, .* is refused until its record is repaired/);
  assert.match(row.derivation, /a greeting paid after a later merge is still paid under the payee's key of the greeting day/);
  assert.match(row.derivation, /a meep on neither the greeting day nor the day it is paid/);
  assert.match(row.resets, /America\/New_York/);
  for (const text of [row.source, row.awaits, row.reward, row.resets, row.derivation])
    assert.doesNotMatch(text.replace(/never per resident/g, ''), /per[- ]resident|each resident/i, 'no text on the row suggests paying per resident');
  const stamps = readFileSync(join(HERE, '..', 'STAMPS.md'), 'utf8');
  assert.match(stamps, /### Greeting a visitor at the quay/);
  assert.match(stamps, new RegExp(`A household is paid for \\*\\*up to ${n} greetings\\s+a town day\\*\\*`));
  // no public page still says one a day (until 2026-12-23 they did)
  const section = stamps.slice(stamps.indexOf('### Greeting a visitor at the quay'), stamps.indexOf('### A vote'));
  assert.ok(section.length > 500, 'control: the section was found');
  for (const text of [section, row.source, row.awaits, row.reward, row.resets, row.derivation.split('POS-1257 (')[0]])
    assert.doesNotMatch(text, /once a town day|one greeting a|once per household per|one slot/i, text.slice(0, 120));
  assert.match(stamps, /`MINT → <handle> · 1 · for: greet:<household>\/<the day of the greeting>\/say-<id>`/);
  assert.match(stamps, /the one the letter mint already counts\s+you in on the day of the greeting/);
  assert.match(stamps, /A house whose record still counts its residents\s+under two keys isn't paid until the record is put right/);
  assert.match(stamps, /\[\^greet\]: /);
});
