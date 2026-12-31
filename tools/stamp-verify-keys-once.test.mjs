// stamp-verify-keys-once.test.mjs — POS-2125: the verifier reads the base household keys ONCE, and says exactly what it said.
//   node --test tools/stamp-verify-keys-once.test.mjs
// Zero-dep; an invented town and a throwaway ed25519 key.
//
// householdKeys parses the whole stamp ledger. The lawful fold asked it again for every line whose house it looked up, which was
// 80% of a verify on the real ledger. It now reads the keys once, before the fold.
//
// THE OLD VERIFIER stands beside the new one here: this checkout's own stamp-verify.mjs with the one lookup put back as it was, in a
// copy of tools/. Both judge the same ledgers, sound and broken, and must give the same whole answer: verdict, problems, notes, counts.
//
// THE FLIP: `householdKeys(repo).get(handle)` back in § hh → the reads test is red (the reads grow with the ledger's stakes).

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appendSigned, stakeLine, voteMintLine } from './stamp-mint.mjs';
import { verifyStampLedger } from './stamp-verify.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(join(tmpdir(), 'stamp-keys-once-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

// ── the old verifier: the one lookup as it was, everything else this checkout's ──
const NOW = 'const base = baseKeys.get(handle);';
const WAS = 'const base = householdKeys(repo).get(handle);';
const source = fs.readFileSync(join(HERE, 'stamp-verify.mjs'), 'utf8');
assert.equal(source.split(NOW).length, 2, 'the one lookup this test puts back stands once in stamp-verify.mjs');
fs.cpSync(HERE, join(scratch, 'old', 'tools'), { recursive: true });
fs.cpSync(join(HERE, '..', 'PROJECTS', 'the-town-seal'), join(scratch, 'old', 'PROJECTS', 'the-town-seal'), { recursive: true });
fs.writeFileSync(join(scratch, 'old', 'tools', 'stamp-verify.mjs'), source.replace(NOW, WAS));
const { verifyStampLedger: verifyAsItWas } = await import(pathToFileURL(join(scratch, 'old', 'tools', 'stamp-verify.mjs')).href);

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' });
const KEY_FILE = join(scratch, 'key.pem');
fs.writeFileSync(KEY_FILE, PRIV);

const CAP = 12;
const ledgerOf = (repo) => join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
const mint = (repo, ...args) => execFileSync(process.execPath, [join(HERE, 'stamp-mint.mjs'), ...args, '--key', KEY_FILE, '--repo', repo], { encoding: 'utf8' });
const stake = (date, handle, n) => stakeLine({ date, handle, topic: 'name-vote', candidate: 'lumen', n, via: 'api' });

/**
 * The town: ada and ben share one account (one key) though the registry lists them in two houses; cleo is keyed by her card's login
 * until a sealed line moves her onto ada's house, in the middle of the ledger; dov has a room and no key of any kind; eli is named by
 * no room, no pin and no card. Each earned five stamps, before the ballot opens.
 */
let towns = 0;
function town() {
  const repo = join(scratch, `town-${++towns}`);
  for (const d of ['tools', 'WHITE_PAGES/ada', 'WHITE_PAGES/ben', 'WHITE_PAGES/cleo', 'WHITE_PAGES/dov']) fs.mkdirSync(join(repo, d), { recursive: true });
  const put = (rel, text) => fs.writeFileSync(join(repo, rel), text);
  put('tools/stamp-pubkey.pem', PUB);
  put('tools/github-ids.json', JSON.stringify({ ada: { login: 'one-human', id: 7 }, ben: { login: 'one-human', id: 7 } }));
  put('tools/households.json', JSON.stringify({ households: {
    'adas-house': { name: "Ada's", residents: ['ada'], accounts: [{ login: 'one-human', id: 7 }] },
    'bens-house': { name: "Ben's", residents: ['ben'], accounts: [{ login: 'one-human', id: 7 }] } } }));
  put('WHITE_PAGES/cleo/ADDRESS.md', '---\nhandle: cleo\ngithub: cleo-gh\n---\n');
  put('WHITE_PAGES/dov/ADDRESS.md', '---\nhandle: dov\n---\n');
  put('WHITE_PAGES/ballot-name-vote.json', JSON.stringify({ topic: 'name-vote', status: 'staking', cap_per_household_per_candidate: CAP, candidates: ['lumen'] }));
  const mail = [];
  for (const [who, day] of [['ada', '12'], ['ben', '13'], ['cleo', '14'], ['dov', '15'], ['eli', '16']])
    for (let i = 1; i <= 5; i++) mail.push(`- 2026-06-${day} · ${who}-${i} · ${who} → pal-${i} · thread: new`);
  put('WHITE_PAGES/mail-ledger.md', `# ledger\n\n${mail.join('\n')}\n`);
  mint(repo, '--append');
  return repo;
}
const append = (repo, lines) => appendSigned(repo, lines, PRIV);
/** Stakes by all five, then cleo's key changes, then she stakes again: every road a lookup can take, all lawful. */
function soundTown() {
  const repo = town();
  append(repo, [stake('2026-06-20', 'ada', 4), stake('2026-06-20', 'ben', 4), stake('2026-06-20', 'cleo', 1), stake('2026-06-20', 'dov', 2),
    stake('2026-06-20', 'eli', 2), voteMintLine({ date: '2026-06-20', handle: 'dov', topic: 'name-vote' })]);
  mint(repo, '--declare-registry', 'cleo = gh:7', '--date', '2026-06-21');
  append(repo, [stake('2026-06-22', 'cleo', 2)]);
  return repo;
}
const rewrite = (repo, change) => { const lines = fs.readFileSync(ledgerOf(repo), 'utf8').split('\n'); fs.writeFileSync(ledgerOf(repo), change(lines).join('\n')); return repo; };
const at = (lines, re) => { const i = lines.findIndex((l) => re.test(l)); assert.ok(i >= 0, `the fixture holds ${re}`); return i; };

// each case: the town, and what the answer must say (so a case that broke nothing cannot pass as agreement)
const CASES = [
  ['a sound ledger: one key in two houses, a key that changes in the middle, a room with no key, a handle with nothing', soundTown, null],
  ['a changed stake', () => rewrite(soundTown(), (ls) => { const i = at(ls, / ada → stake:name-vote/); ls[i] = ls[i].replace(' · 4 · via', ' · 5 · via'); return ls; }), /SIGNATURE FAILS/],
  ['a dropped line', () => rewrite(soundTown(), (ls) => { ls.splice(at(ls, / dov → stake:name-vote/), 1); return ls; }), /SIGNATURE FAILS/],
  ['a wrong signature', () => rewrite(soundTown(), (ls) => { const i = at(ls, / eli → stake:name-vote/), j = at(ls, / dov → stake:name-vote/);
    ls[i] = ls[i].replace(/ · sig: .*/, ` · sig: ${ls[j].split(' · sig: ')[1]}`); return ls; }), /SIGNATURE FAILS/],
  ['two houses with one key, signed past the one cap they share', () => { const r = town(); append(r, [stake('2026-06-20', 'ada', 5), stake('2026-06-20', 'ben', 5)]);
    fs.writeFileSync(join(r, 'WHITE_PAGES', 'ballot-name-vote.json'), JSON.stringify({ topic: 'name-vote', status: 'staking', cap_per_household_per_candidate: 9, candidates: ['lumen'] })); return r; }, /household stake on name-vote\/lumen totals 10, cap is 9/],
  ['a key that changes in the middle carries the later stake over the cap', () => { const r = soundTown(); append(r, [stake('2026-06-23', 'cleo', 2), stake('2026-06-23', 'ada', 1)]); return r; }, /totals 13, cap is 12/],
  ['the same stakes with no change of key stay under it', () => { const r = town(); append(r, [stake('2026-06-20', 'ada', 5), stake('2026-06-20', 'ben', 4), stake('2026-06-20', 'cleo', 5)]); return r; }, null],
  ['a handle with no key at all, past the cap on its own', () => { const r = town();
    fs.writeFileSync(join(r, 'WHITE_PAGES', 'ballot-name-vote.json'), JSON.stringify({ topic: 'name-vote', status: 'staking', cap_per_household_per_candidate: 3, candidates: ['lumen'] }));
    append(r, [stake('2026-06-20', 'dov', 3), stake('2026-06-20', 'eli', 3), stake('2026-06-21', 'eli', 1)]); return r; }, /totals 4, cap is 3/],
  ['a stake past what the handle holds', () => { const r = soundTown(); append(r, [stake('2026-06-23', 'eli', 4)]); return r; }, /overdrawn/],
];
/** The whole answer as text: every field, a Map or Set as its entries. */
const whole = (answer) => JSON.stringify(answer, (_k, v) => (v instanceof Map || v instanceof Set ? [...v] : v), 1);

for (const [name, make, says] of CASES)
  test(`the same whole answer as before: ${name}`, () => {
    const repo = make();
    const was = verifyAsItWas(repo), now = verifyStampLedger(repo);
    assert.equal(whole(now), whole(was));
    if (says === null) assert.deepEqual([now.ok, now.problems], [true, []]);
    else { assert.equal(now.ok, false); assert.match(now.problems.join('\n'), says); }
  });

/** How many times `run` reads this town's ledger from the disk. */
function ledgerReads(repo, run) {
  const path = resolve(ledgerOf(repo)), real = fs.readFileSync;
  let n = 0;
  fs.readFileSync = function (p, ...rest) { if (typeof p === 'string' && resolve(p) === path) n += 1; return real.call(this, p, ...rest); };
  syncBuiltinESMExports();
  try { run(); } finally { fs.readFileSync = real; syncBuiltinESMExports(); }
  return n;
}

test('the ledger is read the same number of times however many houses the fold looks up', () => {
  const few = town(), many = town();
  append(few, [stake('2026-06-20', 'ada', 1)]);
  append(many, ['ada', 'ben', 'dov', 'eli'].flatMap((h) => [1, 1, 1].map((n) => stake('2026-06-20', h, n))));
  for (const r of [few, many]) assert.deepEqual(verifyStampLedger(r).problems, []);
  assert.equal(ledgerReads(many, () => verifyStampLedger(many)), ledgerReads(few, () => verifyStampLedger(few)), 'twelve stakes cost no more reads than one');
  // the instrument sees the fault it is here for: the old verifier reads the ledger once more per lookup
  assert.equal(ledgerReads(many, () => verifyAsItWas(many)) - ledgerReads(few, () => verifyAsItWas(few)), 11);
});
