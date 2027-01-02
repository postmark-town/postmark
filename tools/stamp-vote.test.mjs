// stamp-vote.test.mjs — a household's first vote on a ballot that pays earns one stamp (CORE-355).
//   node --test tools/stamp-vote.test.mjs
// Zero-dep; throwaway repos in tmp; throwaway ed25519 keys; every name is invented.
//
//   - <date> · MINT → <handle> · 1 · for: vote:<topic>/hh:<slug> · by: the-town
//
//   1. the grammar: its own shape, no sibling takes it, where the topic ends, and every fold counts it as it counts July 2026's;
//   2. the door (ballot.mjs § clipApply): who earns it and who doesn't, each ledger green;
//   3. the verifier reds each line that isn't lawful, and never one that was;
//   4. closed until a first day is named, and no past vote earns anything;
//   5. the readers of the meeps (Rei's list on CORE-355, 2027-01-01).

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clipApply, closeTopic, voteStamp } from './ballot.mjs';
import {
  appendSigned, classifyEntry, foldBalances, foldMintCount, foldPrimaryMint, parseStampLedger, stakeLine, voteMintLine, voteStampLine,
  questPayLine, welcomeLine, giftLine, VOTE_STAMP, voteState, foldVote, judgeVoteStamp,
} from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LEDGER = join(HERE, '..', 'WHITE_PAGES', 'stamp-ledger.md');
const TERMS = { ...VOTE_STAMP, from: '2026-08-01' }, AT = '2026-08-02';
const keys = (() => { const { publicKey, privateKey } = generateKeyPairSync('ed25519'); return { pub: publicKey.export({ type: 'spki', format: 'pem' }), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) }; })();

// four houses: wren and lark in one, finch and moss alone, and a meep. Everybody has a few stamps from letters, and the law is today's (v3).
const HOUSES = { reed: { residents: ['wren', 'lark'], accounts: [{ id: 1 }] }, dune: { residents: ['finch'], accounts: [{ id: 2 }] }, fern: { residents: ['moss'], accounts: [{ id: 3 }] } };
const PINS = { wren: { login: 'a', id: 1 }, lark: { login: 'a', id: 1 }, finch: { login: 'b', id: 2 }, moss: { login: 'c', id: 3 } };
const D = (date, id, from, to) => `- ${date} · ${id} · ${from} → ${to} · thread: new`;
function town(ballots = { 'the-bell': { first_vote_pays: 1 } }, { rules = 'stamps-v3', law = '2026-07-20' } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'stamp-vote-'));
  for (const d of ['tools', 'WHITE_PAGES']) mkdirSync(join(repo, d));
  const mail = ['wren', 'lark', 'finch', 'moss'].flatMap((h, i) => [1, 2, 3].map((n) => D(`2026-06-1${n + 1}`, `${h}-${n}`, h, `away-${i}${n}`)));
  mail.sort((a, b) => (a.slice(2, 12) < b.slice(2, 12) ? -1 : 1));
  writeFileSync(join(repo, 'WHITE_PAGES', 'mail-ledger.md'), `# ledger\n\n${mail.join('\n')}\n`);
  writeFileSync(join(repo, 'tools', 'github-ids.json'), JSON.stringify(PINS));
  writeFileSync(join(repo, 'tools', 'stamp-pubkey.pem'), keys.pub);
  writeFileSync(join(repo, 'stamp-key.pem'), keys.priv);
  register(repo, HOUSES);
  for (const [topic, more] of Object.entries(ballots)) ballot(repo, topic, more);
  const mint = (...a) => execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), ...a, '--key', join(repo, 'stamp-key.pem'), '--repo', repo], { encoding: 'utf8' });
  mint('--append');
  mint('--declare-rules', rules, '--meeps', 'the-post', ...(rules === 'stamps-v3' ? ['--friendship', '5:5,10:10'] : []), '--date', law);
  return repo;
}
const register = (repo, households) => writeFileSync(join(repo, 'tools', 'households.json'), JSON.stringify({ households }));
const ballot = (repo, topic, more = {}) => writeFileSync(join(repo, 'WHITE_PAGES', `ballot-${topic}.json`), JSON.stringify({ topic, status: 'staking', cap_per_household_per_candidate: 9, candidates: ['yes', 'no'], ...more }));
const entries = (repo) => parseStampLedger(readFileSync(join(repo, 'WHITE_PAGES', 'stamp-ledger.md'), 'utf8'));
const lines = (repo) => entries(repo).map((e) => e.canonical);
const vote = (repo, handle, { topic = 'the-bell', candidate = 'yes', n = 1, via = 'api', date = AT, terms = TERMS } = {}) => clipApply(repo, { handle, topic, candidate, n, via, date }, keys.priv, { voteTerms: terms });
const write = (repo, ...canonicals) => appendSigned(repo, canonicals, keys.priv);
const verify = (repo, terms = TERMS) => verifyStampLedger(repo, { voteTerms: terms });
const green = (repo, terms) => { const v = verify(repo, terms); assert.equal(v.ok, true, v.problems.join('; ')); };
const red = (repo, why, terms) => { const v = verify(repo, terms); assert.equal(v.ok, false, `expected red: ${why}`); assert.match(v.problems.join('; '), why); };
const S = (handle, more = {}) => stakeLine({ date: AT, handle, topic: 'the-bell', candidate: 'yes', n: 1, via: 'api', ...more });
const V = (handle, house, { date = AT, topic = 'the-bell', by = 'the-town', n = 1 } = {}) => `- ${date} · MINT → ${handle} · ${n} · for: vote:${topic}/${house} · by: ${by}`;
const over = (fn) => { const made = []; try { fn((...a) => { const r = town(...a); made.push(r); return r; }); } finally { for (const r of made) rmSync(r, { recursive: true, force: true }); } };

// ── 1 · the grammar ─────────────────────────────────────────────────────────

test('1 · the line is a vote-mint that names its house, and no sibling grammar takes it or is taken for it', () => {
  const line = voteStampLine({ date: AT, handle: 'wren', topic: 'the-bell', household: 'hh:reed' });
  assert.equal(line, '- 2026-08-02 · MINT → wren · 1 · for: vote:the-bell/hh:reed · by: the-town');
  assert.deepEqual(classifyEntry(line), { kind: 'vote-mint', date: AT, handle: 'wren', topic: 'the-bell', household: 'hh:reed', by: 'the-town' });
  const july = voteMintLine({ date: AT, handle: 'wren', topic: 'the-bell' });
  assert.deepEqual(classifyEntry(july), { kind: 'vote-mint', date: AT, handle: 'wren', topic: 'the-bell' }, 'July 2026\'s own form reads as it always has');
  for (const [kind, other] of [['quest-pay', questPayLine({ date: '2026-10-16', handle: 'wren', quest: 'read-v2-feedback', household: 'hh:reed' })], ['welcome', welcomeLine({ date: AT, handle: 'wren', household: 'hh:reed' })], ['gift', giftLine({ date: AT, handle: 'wren', n: 1, slug: 'vote', by: 'keemin' })]])
    assert.equal(classifyEntry(other).kind, kind);
  for (const wrong of [V('wren', 'hh:reed', { n: 2 }), V('wren', 'hh:reed').replace(' · by: the-town', ''), V('wren', 'reed'), V('wren', 'hh:reed', { topic: 'The Bell' })])
    assert.equal(classifyEntry(wrong).kind, 'unknown', wrong);
});

test('1 · where the topic ends: a topic holds no slash, so the first one ends it, and a ballot named as a post is refused', () => {
  const name = 'postmark-pen/ballot-the-bell';
  assert.throws(() => voteStampLine({ date: AT, handle: 'wren', topic: name, household: 'hh:reed' }), /no "\/"/);
  assert.equal(classifyEntry(V('wren', 'hh:reed', { topic: name })).kind, 'unknown', 'written by hand it is no line of the ledger');
  for (const reserved of ['world-mark', 'pot', 'post']) assert.equal(classifyEntry(V('wren', 'hh:reed', { topic: reserved })).kind, 'unknown', reserved);
  for (const key of ['hh:a/b', 'hh:reed · by: the-town', 'reed', null]) assert.throws(() => voteStampLine({ date: AT, handle: 'wren', topic: 'the-bell', household: key }), /a household a key/, String(key));
  assert.equal(classifyEntry(V('wren', 'hh:cadaeic.space')).household, 'hh:cadaeic.space', 'a slug with a dot, as one house has');
});

test('1 · every fold counts it as it counts July 2026\'s: the balance, both mint counts, and nothing else moves', () => {
  const both = [voteMintLine({ date: AT, handle: 'wren', topic: 'the-bell' }), voteStampLine({ date: AT, handle: 'wren', topic: 'the-bell', household: 'hh:reed' })].map((canonical) => [{ canonical, sig: 'x' }]);
  for (const fold of [foldBalances, foldMintCount, foldPrimaryMint]) assert.deepEqual(fold(both[1]), fold(both[0]), fold.name);
  assert.equal(foldPrimaryMint(both[1]).get('wren'), 1);
});

// ── 2 · the door ────────────────────────────────────────────────────────────

test('2 · a house\'s first vote earns one stamp, directly under it; its second choice, its housemate and its next day earn none; another house earns its own', () => over((town) => {
  const repo = town(), before = foldBalances(entries(repo)).get('wren');
  const r = vote(repo, 'wren', { n: 2 });
  assert.deepEqual([r.applied, r.vote_minted, r.vote_household, r.balance_after], [2, true, 'hh:reed', before - 1]);
  assert.deepEqual(lines(repo).slice(-2), [S('wren', { n: 2 }), V('wren', 'hh:reed')]);
  assert.deepEqual([vote(repo, 'wren', { candidate: 'no' }), vote(repo, 'lark'), vote(repo, 'wren', { date: '2026-08-03' })].map((x) => [x.applied, x.vote_minted, x.vote_household]), [[1, false, undefined], [1, false, undefined], [1, false, undefined]]);
  assert.equal(vote(repo, 'finch', { date: '2026-08-03' }).vote_household, 'hh:dune');
  green(repo);
  writeFileSync(join(repo, 'WHITE_PAGES', 'ballot-the-bell.json'), JSON.stringify({ topic: 'the-bell', status: 'closed', candidates: ['yes', 'no'], cap_per_household_per_candidate: 9, first_vote_pays: 1 }));
  closeTopic(repo, 'the-bell', '2026-08-04', keys.priv);
  assert.equal(foldBalances(entries(repo)).get('wren'), before + 1, 'every stake comes home, and the stamp stays');
  green(repo);
}));

test('2 · each ballot for itself; one that doesn\'t say it pays earns nobody anything; a vote of no stamps earns none', () => over((town) => {
  const repo = town({ 'the-bell': { first_vote_pays: 1 }, 'the-gate': { first_vote_pays: 1 }, 'the-well': {}, 'the-wall': { first_vote_pays: true } });
  assert.deepEqual(['the-bell', 'the-gate', 'the-well', 'the-wall'].map((topic) => vote(repo, 'wren', { topic }).vote_minted), [true, true, false, false]);
  for (let i = 0; i < 9; i++) vote(repo, 'moss', { topic: 'the-well' });
  const empty = vote(repo, 'moss', { n: 5 });
  assert.deepEqual([empty.applied, empty.vote_minted], [0, false], 'no free stamp, no vote, no stamp');
  green(repo);
}));

test('2 · who moves house: a paid voter earns no second stamp in the new one; somebody who wasn\'t paid does, for the new house', () => over((town) => {
  const repo = town(); vote(repo, 'wren');
  const move = (handle, slug) => write(repo, `- ${AT} · registry: ${handle} = hh:${slug}`);
  register(repo, { ...HOUSES, reed: { ...HOUSES.reed, residents: [] }, loft: { residents: ['wren'], accounts: [] }, barn: { residents: ['lark'], accounts: [] } });
  move('wren', 'loft'); move('lark', 'barn');
  assert.deepEqual([vote(repo, 'wren').vote_minted, vote(repo, 'lark').vote_household], [false, 'hh:barn']);
  green(repo);
}));

test('2 · one name for a house: its account\'s key is written as hh:, and a house that changed its name isn\'t paid again under the new one', () => over((town) => {
  const repo = town();
  assert.match(voteStamp(repo, { date: AT, handle: 'finch', topic: 'the-bell', candidate: 'yes', n: 1, via: 'api' }, { terms: TERMS }).line, /vote:the-bell\/hh:dune · /, 'the ledger knows finch only as gh:2');
  write(repo, `- ${AT} · registry: wren = hh:reed`); vote(repo, 'wren');
  register(repo, { ...HOUSES, reed: undefined, 'reed-and-rush': { ...HOUSES.reed, formerly: ['reed'] } });
  write(repo, `- ${AT} · registry: lark = hh:reed-and-rush`);
  assert.deepEqual([vote(repo, 'lark').vote_minted, vote(repo, 'wren', { candidate: 'no' }).vote_minted], [false, false]);
  green(repo);
  // a register that can't be read pays nobody: two names of one house could not be told from two houses
  for (const broken of ['{', '{}', null]) {
    if (broken === null) renameSync(join(repo, 'tools', 'households.json'), join(repo, 'tools', 'households.away')); else writeFileSync(join(repo, 'tools', 'households.json'), broken);
    const none = voteStamp(repo, { date: AT, handle: 'finch', topic: 'the-bell', candidate: 'yes', n: 1, via: 'api' }, { terms: TERMS });
    assert.deepEqual([none.pays, /could not be read/.test(none.why)], [false, true], String(broken));
  }
  register(repo, {});
  const stray = voteStamp(repo, { date: AT, handle: 'finch', topic: 'the-bell', candidate: 'yes', n: 1, via: 'api' }, { terms: TERMS });
  assert.deepEqual([stray.pays, /of no household on the register/.test(stray.why)], [false, true]);
}));

// ── 3 · the verifier ────────────────────────────────────────────────────────

test('3 · it reds every line that isn\'t lawful, each for its own reason', () => over((town) => {
  for (const [what, why, ...add] of [
    ['no vote above it', /does not stand directly under that vote/, V('wren', 'hh:reed')],
    ['another vote between the vote and its stamp', /directly under/, S('wren'), S('finch'), V('wren', 'hh:reed')],
    ['a register line between them', /directly under/, S('wren'), `- ${AT} · registry: moss = hh:fern`, V('wren', 'hh:reed')],
    ['another\'s vote above it', /directly under/, S('finch'), V('wren', 'hh:reed')],
    ['the vote of another day', /directly under/, S('wren', { date: '2026-08-01' }), V('wren', 'hh:reed')],
    ['a second for the house', /household hh:reed already holds its stamp/, S('wren'), V('wren', 'hh:reed'), S('lark'), V('lark', 'hh:reed')],
    ['a second for the resident', /"wren" was already paid/, S('wren'), V('wren', 'hh:reed'), S('wren'), V('wren', 'hh:dune')],
    ['a house by its account', /by its one name, hh:<slug>/, S('wren'), V('wren', 'gh:1')],
    ['another house than the ledger sealed', /names household "hh:dune" but "wren" is hh:reed/, `- ${AT} · registry: wren = hh:reed`, S('wren'), V('wren', 'hh:dune')],
    ['a hand\'s by:', /must be the-town/, S('wren'), V('wren', 'hh:reed', { by: 'keemin' })],
    ['a meep', /cannot stake|stay outside the currency/, S('the-post'), V('the-post', 'hh:reed')],
    ['two stamps', /REPLAY DIVERGES — unrecognized grammar/, S('wren'), V('wren', 'hh:reed', { n: 2 })],
    ['before the first day', /earns a stamp from 2026-08-01/, S('wren', { date: '2026-07-31' }), V('wren', 'hh:reed', { date: '2026-07-31' })],
    ['July 2026\'s form under today\'s law', /it ended with stamps-v2/, S('wren'), voteMintLine({ date: AT, handle: 'wren', topic: 'the-bell' })],
    ['its house by the name it has today, where the ledger sealed the former one', /names household "hh:willow" but "wren" is hh:reed/, `- ${AT} · registry: wren = hh:reed`, S('wren'), V('wren', 'hh:willow')],
  ]) { const repo = town(); if (/former/.test(what)) register(repo, { ...HOUSES, reed: undefined, willow: { ...HOUSES.reed, formerly: ['reed'] } }); write(repo, ...add); try { red(repo, why); } catch (e) { e.message = `${what}: ${e.message}`; throw e; } }
  const quiet = town({ 'the-bell': {} }); write(quiet, S('wren'), V('wren', 'hh:reed')); red(quiet, /does not pay a first vote/);
  const running = town(); write(running, S('finch', { date: '2026-07-30' }), S('wren'), V('wren', 'hh:reed')); red(running, /was running before 2026-08-01, so it pays nobody/);
  assert.equal(vote(running, 'moss').vote_minted, false, 'and the door says the same');
}));

test('3 · what was lawful stays green whatever the register says later: two paid houses become one, one is renamed, one leaves, an account changes hands', () => over((town) => {
  const repo = town(); for (const h of ['wren', 'finch', 'moss']) assert.equal(vote(repo, h).vote_minted, true); green(repo);
  const later = '2026-08-05', move = (h, slug) => write(repo, `- ${later} · registry: ${h} = hh:${slug}`);
  move('finch', 'reed'); register(repo, { ...HOUSES, reed: { residents: ['wren', 'lark', 'finch'], accounts: [{ id: 1 }, { id: 2 }] }, dune: { residents: [], accounts: [] } }); green(repo);
  register(repo, { willow: { residents: ['wren', 'lark', 'finch'], accounts: [{ id: 1 }, { id: 2 }, { id: 3 }], formerly: ['reed', 'dune'] } }); green(repo);
  register(repo, {}); green(repo);
  // and the same town day: a register line sealed AFTER the stamp says nothing about it
  const day = town(); vote(day, 'wren'); write(day, `- ${AT} · registry: wren = hh:dune`); green(day);
}));

test('3 · a voter sealed under their house\'s former name: the line says that name, and stays green when somebody else takes it and leaves it again', () => over((town) => {
  const repo = town(), willow = { ...HOUSES.reed, formerly: ['reed'] };
  write(repo, `- ${AT} · registry: wren = hh:reed`, `- ${AT} · registry: lark = hh:willow`);
  register(repo, { ...HOUSES, reed: undefined, willow });
  assert.equal(vote(repo, 'wren').vote_household, 'hh:reed', 'as the ledger sealed it');
  assert.equal(vote(repo, 'lark').vote_minted, false, 'one house under two names, paid once');
  green(repo);
  for (const more of [{ reed: HOUSES.fern }, { rush: { ...HOUSES.fern, formerly: ['reed'] } }, { willow: HOUSES.reed }]) { register(repo, { dune: HOUSES.dune, willow, ...more }); green(repo); }
  renameSync(join(repo, 'tools', 'households.json'), join(repo, 'tools', 'households.away')); green(repo);
}));

// ── 4 · closed until a day is named; no past vote earns anything ────────────

test('4 · no first day is named yet: the door pays nobody and the verifier reds any such line', () => over((town) => {
  assert.equal(VOTE_STAMP.from, null, 'Darko names the day; change this test with it');
  const repo = town(); assert.equal(vote(repo, 'wren', { terms: VOTE_STAMP }).vote_minted, false); green(repo, VOTE_STAMP);
  write(repo, S('finch'), V('finch', 'hh:dune')); red(repo, /earns no stamp yet/, VOTE_STAMP);
}));

test('4 · July 2026\'s ledger is as it was: one for each resident under stamps-v2, whatever the ballot\'s file says now', () => over((town) => {
  const repo = town({ 'the-bell': {} }, { rules: 'stamps-v2' });
  for (const h of ['wren', 'lark']) assert.equal(vote(repo, h, { date: '2026-07-21' }).vote_minted, true);
  green(repo); ballot(repo, 'the-bell', { first_vote_pays: 1 }); green(repo);
  assert.equal(lines(repo).filter((l) => / · for: vote:the-bell \(stake\)$/.test(l)).length, 2);
}));

test('4 · forward only, over the town\'s own ledger: not one vote cast before the first day earns a stamp, even if every old ballot\'s file were made to say it pays', { skip: !existsSync(LEDGER) && 'no ledger here' }, () => {
  const all = parseStampLedger(readFileSync(LEDGER, 'utf8')).map((e) => classifyEntry(e.canonical));
  const from = VOTE_STAMP.from ?? '2027-02-01', state = voteState(), cast = { votes: 0, topics: new Set(), why: new Set() };
  for (const cls of all) {
    foldVote(state, cls);
    if (cls.kind !== 'stake' || cls.date >= from) continue;
    cast.votes += 1; cast.topics.add(cls.topic);
    // on its own day; and on the first day itself, by a vote that comes then on the same old ballot
    for (const date of [cls.date, from]) {
      const then = { ...state, last: { ...cls, date } };
      const why = judgeVoteStamp(then, { ...cls, kind: 'vote-mint', date, household: 'hh:anybody', by: 'the-town' }, { ballot: { first_vote_pays: 1 }, isMeep: () => false, terms: { ...VOTE_STAMP, from } });
      assert.ok(why, `${cls.handle} on ${cls.topic}, ${date}`); cast.why.add(why.replace(/"[^"]+"/, '"…"').replace(/not on .*/, 'not on …'));
    }
  }
  assert.ok(cast.votes >= 117 && cast.topics.has('illuminator-name') && cast.topics.has('hearth-default'), JSON.stringify([cast.votes, [...cast.topics]]));
  assert.deepEqual([...cast.why].sort(), [`a first vote earns a stamp from ${from}, not on …`, `ballot "…" was running before ${from}, so it pays nobody`].sort());
});

// ── 5 · the meeps' readers ──────────────────────────────────────────────────

test('5 · the Gazette\'s notebook counts it under its kind, and nothing in it is unrecognized', async () => {
  const { stampsPart } = await import('./lib/gazette-wire.mjs');
  const text = (...l) => `# stamp-ledger\n\n${l.map((c) => `${c} · sig: x`).join('\n')}\n`, first = S('finch');
  const part = stampsPart({ before: text(first), after: text(first, S('wren'), V('wren', 'hh:reed')), afterText: text(first, S('wren'), V('wren', 'hh:reed')), beforeCommit: 'a', afterCommit: 'b', cfg: { townSlug: 'x/y' } });
  assert.deepEqual([part.primary_mint, part.by_kind, part.unrecognized_entries], [1, { 'vote-mint': 1 }, undefined]);
});

test('5 · it is none of what the other rounds look for: no withdrawal from a mark, no bug\'s payment', () => {
  const line = V('wren', 'hh:reed');
  assert.doesNotMatch(line, /stake:world-mark\/|for: unstake/, 'the Worldkeeper\'s evidence');
  assert.doesNotMatch(line, /for: post:|for: gift:bug-/, 'the Bug Catcher\'s notices');
});
