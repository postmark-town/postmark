// witness-verify.test.mjs — POS-907: the resident's check of the witness chain.
//   node --test tools/witness-verify.test.mjs
//
// LAW (Darko, 2026-11-06, POS-907/b, "Check the chain"): "a resident can confirm
//   that nothing before the newest record was changed, dropped or reordered,
//   and that each record's files match."
// LAW (NOMOS II.3.1.2): "anyone can check from the public record that nothing
//   before the newest record was changed, dropped or reordered."
//
// Each case builds a chain that is wrong in ONE way and asserts the verifier
// names it; the control is the same chain built right, which passes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { GENESIS, keyIdOf, mailDecided, makeRecord, owe, owePending, publish, recordPath, recordText } from './witness-chain.mjs';
import { KNOWN_GAP, commonBase, incompleteWords, verifyChain } from './witness-verify.mjs';
import { GIT_ENV, ferryReportOf, keypair, scratchTown } from './witness-test-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, 'witness-verify.mjs');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const deadPid = () => Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout.trim());

const ferryReport = (crossing) => ({ ran: true, crossing, delivered: 1, bounced: 0, committed: true, pushed: true, files: ['WHITE_PAGES/mail-ledger.md'] });

/** A town with three published mail records, one per crossing. */
function publishedTown(t, opts) {
  const town = scratchTown(t, opts);
  for (const [i, n] of [[1, 3], [2, 4], [3, 5]]) {
    town.crossing(n);
    owe(town.owed, mailDecided(town.repo, { attempt: `run-${i}`, decidedAt: `2026-11-0${i}T12:00:30.000Z`, exit: 0, stage: 'done', ferryReport: ferryReport(290 + i) }));
    const r = publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem });
    assert.equal(r.status, 'published', r.why);
  }
  town.git(town.repo, 'pull', '-q', '--rebase', 'origin', 'main');
  return town;
}

/** Rewrite the chain on a side branch: `edit` gets the record texts by seq and returns the new map. */
function sideChain(town, name, edit) {
  const g = (...a) => execFileSync('git', ['-C', town.repo, ...a], { env: GIT_ENV, encoding: 'utf8' });
  g('switch', '-q', '-c', name, 'origin/main');
  const files = Object.fromEntries([1, 2, 3].map((s) => [s, JSON.parse(g('show', `HEAD:${recordPath(s)}`))]));
  const next = edit(files);
  g('rm', '-q', '-r', 'WITNESS/records');
  for (const [seq, rec] of Object.entries(next)) {
    mkdirSync(dirname(join(town.repo, recordPath(Number(seq)))), { recursive: true });
    writeFileSync(join(town.repo, recordPath(Number(seq))), recordText(rec));
  }
  g('add', '-A');
  g('commit', '-q', '-m', `side: ${name}`);
  g('switch', '-q', 'main');
  return name;
}

const verify = (town, at, extra = {}) => verifyChain({ repo: town.repo, at, publicKeyPem: town.witnessKey.publicPem, ...extra });

test('THE CONTROL: a chain built right checks — links, hashes, key, files and ledgers', (t) => {
  const town = publishedTown(t);
  const r = verify(town, 'origin/main');
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
  assert.equal(r.count, 3);
});

test('CHANGED: a record whose body was edited fails on its hash', (t) => {
  const town = publishedTown(t);
  const at = sideChain(town, 'changed', (f) => { f[2].body.decided.outcome.status = 'quiet'; return f; });
  const r = verify(town, at);
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures.join('\n'), /record #2: .*the body was changed/);
});

test('REORDERED: two records swapped fail on their links', (t) => {
  const town = publishedTown(t);
  const at = sideChain(town, 'reordered', (f) => ({ 1: f[2], 2: f[1], 3: f[3] }));
  const r = verify(town, at);
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures[0], /record #1: seq is 2, expected 1/);
});

test('DROPPED: a record removed from the middle fails, and one removed from the end needs your checkpoint', (t) => {
  const town = publishedTown(t);
  const middle = sideChain(town, 'dropped-middle', (f) => ({ 1: f[1], 2: f[3] }));
  assert.match(verify(town, middle).failures[0], /record #2: seq is 3, expected 2/);

  const tail = sideChain(town, 'dropped-tail', (f) => ({ 1: f[1], 2: f[2] }));
  const blind = verify(town, tail);
  assert.equal(blind.verdict, 'pass', 'a withheld newest record is invisible to the chain alone — the documented limit');
  const full = verify(town, 'origin/main');
  const checkpoint = { seq: 3, hash: full.latest.hash };
  const r = verify(town, tail, { checkpoint });
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures[0], /does not reach your checkpoint/);
});

test('SPLICED: a validly signed record from another history, at the right number, fails on its link', (t) => {
  const town = publishedTown(t);
  const keyId = keyIdOf(town.witnessKey.publicPem);
  const at = sideChain(town, 'spliced', (f) => {
    const other1 = makeRecord({ seq: 1, prev: GENESIS, decided: { ...f[1].body.decided, attempt: 'elsewhere' }, privateKeyPem: town.witnessKey.privatePem, keyId });
    const other2 = makeRecord({ seq: 2, prev: other1.hash, decided: f[2].body.decided, privateKeyPem: town.witnessKey.privatePem, keyId });
    return { 1: f[1], 2: other2, 3: f[3] };
  });
  const r = verify(town, at);
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures[0], /record #2: prev is .*the link to the record before is broken/);
});

test('ANOTHER HISTORY: a whole chain re-signed by the same key fails against a checkpoint taken from the real one', (t) => {
  const town = publishedTown(t);
  const real = verify(town, 'origin/main');
  const forged = sideChain(town, 'forged', (f) => {
    const out = {};
    let prev = GENESIS;
    for (const seq of [1, 2, 3]) {
      const decided = { ...f[seq].body.decided, attempt: `forged-${seq}` };
      const rec = makeRecord({ seq, prev, decided, privateKeyPem: town.witnessKey.privatePem, keyId: keyIdOf(town.witnessKey.publicPem) });
      out[seq] = rec;
      prev = rec.hash;
    }
    return out;
  });
  assert.equal(verify(town, forged).verdict, 'pass', 'on its own a re-signed history is a valid chain');
  const r = verify(town, forged, { checkpoint: { seq: 2, hash: real.latest.body.prev } });
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures[0], /checkpoint #2: .*not the history you trusted/);
});

test('THE WRONG KEY: a chain checked against a key you did not trust fails on every record it reaches', (t) => {
  const town = publishedTown(t);
  const r = verifyChain({ repo: town.repo, at: 'origin/main', publicKeyPem: keypair().publicPem });
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures[0], /record #1: signed by key sha256:[0-9a-f]+, not the trusted key/);
});

test('THE FILES: wrong bytes fail; bytes you do not have are INCOMPLETE, never green', (t) => {
  const town = publishedTown(t);
  const at = sideChain(town, 'files', (f) => {
    const keyId = keyIdOf(town.witnessKey.publicPem);
    const d1 = structuredClone(f[1].body.decided);
    d1.artifacts[0].sha256 = sha256('not the ledger');
    const r1 = makeRecord({ seq: 1, prev: GENESIS, decided: d1, privateKeyPem: town.witnessKey.privatePem, keyId });
    const d2 = structuredClone(f[2].body.decided);
    d2.artifacts.push({ repo: 'town', commit: 'e'.repeat(40), path: 'WHITE_PAGES/mail-ledger.md', sha256: sha256('x') });
    const r2 = makeRecord({ seq: 2, prev: r1.hash, decided: d2, privateKeyPem: town.witnessKey.privatePem, keyId });
    const d3 = structuredClone(f[3].body.decided);
    d3.artifacts.push({ repo: 'world', commit: 'f'.repeat(40), path: 'STATE/log/1.jsonl', sha256: sha256('y') });
    const r3 = makeRecord({ seq: 3, prev: r2.hash, decided: d3, privateKeyPem: town.witnessKey.privatePem, keyId });
    return { 1: r1, 2: r2, 3: r3 };
  });
  const r = verify(town, at);
  assert.equal(r.verdict, 'fail');
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0], /record #1 town:[0-9a-f]{8}:WHITE_PAGES\/mail-ledger\.md: the record says/);
  assert.match(r.incomplete.join('\n'), /record #2 .*that commit is not in your town checkout/);
  assert.match(r.incomplete.join('\n'), /record #3 .*no --world checkout was given/);
});

test('INCOMPLETE ALONE: a chain whose only gap is bytes you do not have is incomplete (exit 3), not a pass', (t) => {
  const town = publishedTown(t);
  const at = sideChain(town, 'only-missing', (f) => {
    const keyId = keyIdOf(town.witnessKey.publicPem);
    let prev = GENESIS;
    const out = {};
    for (const seq of [1, 2, 3]) {
      const d = structuredClone(f[seq].body.decided);
      if (seq === 2) d.artifacts.push({ repo: 'world', commit: 'f'.repeat(40), path: 'STATE/log/1.jsonl', sha256: sha256('y') });
      out[seq] = makeRecord({ seq, prev, decided: d, privateKeyPem: town.witnessKey.privatePem, keyId });
      prev = out[seq].hash;
    }
    return out;
  });
  const r = verify(town, at);
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  const keyFile = join(town.root, 'pub.pem');
  writeFileSync(keyFile, town.witnessKey.publicPem);
  const cli = spawnSync(process.execPath, [CLI, '--repo', town.repo, '--at', at, '--key', keyFile], { encoding: 'utf8' });
  assert.equal(cli.status, 3, cli.stdout);
  assert.match(cli.stdout, /INCOMPLETE .*not a pass/);
});

test('THE LEDGERS: an earlier mail line rewritten after its record was published fails every record that bound it', (t) => {
  const town = publishedTown(t);
  town.ledgers.mail[0] = '- 2026-11-01 · rewritten-2026-11-01-note · writer-1 → reader-1 · thread: t1';
  town.writeLedgers();
  town.commit('rewrite an old line');
  town.git(town.repo, 'push', '-q', 'origin', 'HEAD:main');
  owe(town.owed, mailDecided(town.repo, { attempt: 'run-4', decidedAt: '2026-11-04T12:00:30.000Z', exit: 0, stage: 'done', ferryReport: ferryReportOf(294) }));
  assert.equal(publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem }).status, 'published');
  const r = verify(town, 'origin/main');
  assert.equal(r.verdict, 'fail');
  assert.equal(r.failures.length, 3);
  for (const f of r.failures) assert.match(f, /the mail ledger at the newest record's commit \(#4\) no longer begins with/);
});

// ── gaps inside a valid chain are never green (Rivet's FIX, 2026-11-06) ─────
//
// LAW (POS-907/c): "the record is owed … before the next one counts as complete".

/** A scratch World: c0 → c1 (settlement A) → c2 (a photograph) → c3 (settlement S, unrecorded) → c4 (settlement B). */
function scratchWorld(t, town) {
  const world = join(town.root, 'world');
  const g = (...a) => execFileSync('git', ['-C', world, ...a], { env: GIT_ENV, encoding: 'utf8' });
  execFileSync('git', ['init', '-q', '-b', 'main', world]);
  const commit = (path, body, subject) => {
    mkdirSync(dirname(join(world, path)), { recursive: true });
    writeFileSync(join(world, path), body);
    g('add', '-A'); g('commit', '-q', '-m', subject);
    return g('rev-parse', 'HEAD').trim();
  };
  const c0 = commit('WORLD/base.md', 'base\n', 'the world');
  const c1 = commit('WORLD/a.md', 'a\n', 'settlement: sweep 1 published');
  const c2 = commit('STATE/log/1.jsonl', '{}\n', 'photograph: windows 1');
  const c3 = commit('WORLD/s.md', 's\n', 'settlement: sweep 2 published');
  const c4 = commit('WORLD/b.md', 'b\n', 'settlement: sweep 3 published');
  const inventory = (from, to) => g('diff', '--name-only', '--no-renames', from, to).split('\n').filter(Boolean)
    .map((path) => ({ repo: 'world', commit: to, path, sha256: sha256(execFileSync('git', ['-C', world, 'cat-file', 'blob', `${to}:${path}`])) }));
  return { world, c0, c1, c2, c3, c4, inventory };
}
const settled = (event, at, from, to, artifacts, inventory = { complete: true }) => ({
  v: 1, kind: 'settlement', event, attempt: `${event}#1`, decided_at: at,
  outcome: { status: 'published', detail: 'invented' }, inputs: { world_from: from }, results: { world_to: to },
  heads: {}, artifacts, inventory,
});
function chainOf(t, decideds) {
  const town = scratchTown(t);
  for (const d of decideds(town)) owe(town.owed, d);
  assert.equal(publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem }).status, 'published');
  town.git(town.repo, 'fetch', '-q', 'origin');
  return town;
}

test('AN INCOMPLETE RECORD is a gap the chain admits: incomplete, never a pass', (t) => {
  const town = chainOf(t, (tw) => [mailDecided(tw.repo, { attempt: 'a', decidedAt: '2026-11-06T00:00:30.000Z', exit: 0, stage: 'done', ferryReport: ferryReportOf(291) })]);
  owePending(town.owed, { kind: 'mail-crossing', event: 'crossing:292', attempt: 'b', openedAt: '2026-11-06T12:00:00.000Z', pid: deadPid() });
  publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem });
  const r = verify(town, 'origin/main');
  assert.equal(r.verdict, 'incomplete');
  assert.match(r.incomplete.join('\n'), /record #2: crossing:292 \(attempt b\) never recorded its outcome/);
});

test('A MISSING CROSSING between two records is incomplete, named by number', (t) => {
  const town = chainOf(t, (tw) => [291, 293].map((n) => mailDecided(tw.repo, { attempt: `r${n}`, decidedAt: `2026-11-0${n - 290}T00:00:30.000Z`, exit: 0, stage: 'done', ferryReport: ferryReportOf(n) })));
  const r = verify(town, 'origin/main');
  assert.equal(r.verdict, 'incomplete');
  assert.match(r.incomplete.join('\n'), /crossing 292 between 291 and 293 has no record/);
});

test('A SETTLEMENT\'S INVENTORY: unread is incomplete, a record with none is incomplete, a wrong one fails (the whole one is WORLD CONTINUITY\'s control)', (t) => {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [
      settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, [], { complete: false, why: 'no sweep clone was given' }),
      settled('settlement:S', '2026-11-06T12:00:00.000Z', w.c2, w.c3, w.inventory(w.c2, w.c3).slice(1)),
      { ...settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4)), inventory: undefined },
    ].map((d) => JSON.parse(JSON.stringify(d)));
  });
  const r = verify(town, 'origin/main', { world: w.world });
  assert.equal(r.verdict, 'fail');
  assert.match(r.incomplete.join('\n'), /record #1 \(settlement:A\): its World inventory was not read — no sweep clone was given/);
  assert.match(r.incomplete.join('\n'), /record #3 \(settlement:B\): its World inventory was not read — the record carries no inventory/);
  assert.match(r.failures.join('\n'), /record #2 \(settlement:S\): its World inventory is not the change it names — 1 file\(s\) changed and not bound/);
});

test('WORLD CONTINUITY: a settlement commit no record binds is incomplete; without --world it is unchecked, not green; recorded whole, it passes', (t) => {
  let w;
  const gap = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4))];
  });
  const r = verify(gap, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`World commit ${w.c3.slice(0, 8)} \\("settlement: sweep 2 published"\\) is a settlement's, and no record lists what it changed`));
  assert.ok(!r.incomplete.join('\n').includes(w.c2.slice(0, 8)), 'a photograph is not a settlement');
  assert.match(verify(gap, 'origin/main').incomplete.join('\n'), /World continuity unchecked/);

  let w2;
  const whole = chainOf(t, (tw) => {
    w2 = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w2.c0, w2.c1, w2.inventory(w2.c0, w2.c1)),
      settled('settlement:S', '2026-11-06T12:00:00.000Z', w2.c2, w2.c3, w2.inventory(w2.c2, w2.c3)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w2.c3, w2.c4, w2.inventory(w2.c3, w2.c4))];
  });
  const ok = verify(whole, 'origin/main', { world: w2.world });
  assert.deepEqual([ok.verdict, ok.failures, ok.incomplete], ['pass', [], []], 'the control: every settlement recorded, every inventory whole');
});

// ── whatever the order the records were added in (POS-1984) ─────────────────
//
// LAW (Rivet on POS-1979, 28 December 2026): "coverage independent of append order, the meaning of ancestry anchors, and a
//   permanent notice for late entries. No late entry may hide another gap."

/**
 * A World with five settlements, each after a change of somebody's: `s[i]` is { from, to, decided }, decided being its honest record.
 * `records` are published one call each, in the order given, as a late one would be.
 */
function inOrderOf(t, records) {
  const town = scratchTown(t);
  const world = join(town.root, 'world');
  execFileSync('git', ['init', '-q', '-b', 'main', world]);
  const g = gitIn(world);
  const commit = (path, subject) => {
    mkdirSync(dirname(join(world, path)), { recursive: true });
    writeFileSync(join(world, path), `${subject}\n`);
    g('add', '-A'); g('commit', '-q', '-m', subject);
    return g('rev-parse', 'HEAD');
  };
  const bytes = (from, to) => g('diff', '--name-only', '--no-renames', from, to).split('\n').filter(Boolean)
    .map((path) => ({ repo: 'world', commit: to, path, sha256: sha256(execFileSync('git', ['-C', world, 'cat-file', 'blob', `${to}:${path}`])) }));
  const s = [1, 2, 3, 4, 5].map((n) => {
    const from = commit(`WORLD/somebody-${n}.md`, `somebody's change ${n}`);
    const to = commit(`WORLD/s${n}.md`, `settlement: sweep ${n} published`);
    const at = `2026-11-0${n}T06:00:00.000Z`;
    return { from, to, decided: settled(`settlement:${at}`, at, from, to, bytes(from, to)) };
  });
  const add = (decided) => {
    owe(town.owed, decided);
    assert.equal(publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem }).status, 'published');
  };
  for (const r of records(s, bytes)) add(r);
  town.git(town.repo, 'fetch', '-q', 'origin');
  return { town, world, s, add, check: (extra = {}) => verify(town, 'origin/main', { world, ...extra }) };
}
const short = (sha) => sha.slice(0, 8);

test('A LATE RECORD PLACED LAST hides no other gap: the second unrecorded settlement is still shown, and the late one prints a note', (t) => {
  // 2 and 4 have no record; then 2's is added, after 5's
  const { s, check, add } = inOrderOf(t, (x) => [x[0], x[2], x[4]].map((y) => y.decided));
  const both = check();
  assert.deepEqual([both.verdict, both.incomplete.length, both.notes], ['incomplete', 2, []]);
  add(s[1].decided);
  const r = check();
  assert.deepEqual([r.verdict, r.failures, r.incomplete.length], ['incomplete', [], 1], JSON.stringify(r.incomplete));
  assert.match(r.incomplete[0], new RegExp(`^World commit ${short(s[3].to)} `));
  assert.deepEqual(r.notes, [`record #4 (settlement:2026-11-02T06:00:00.000Z) comes late in the chain: record #2, before it, is about something later (settlement:2026-11-03T06:00:00.000Z). What World commit ${short(s[1].to)} changed is listed only there`]);
  // for good: a later settlement, recorded in its place, takes neither away
  add(s[3].decided);
  const later = check();
  assert.deepEqual([later.verdict, later.incomplete, later.notes.length], ['pass', [], 2], 'every gap filled: the notes stay, and a note is no gap');
});

test('THE SAME RECORDS IN ANOTHER ORDER give the same gaps, the earliest settlement placed last too', (t) => {
  const gaps = (order) => {
    const { s, check } = inOrderOf(t, (x) => order.map((i) => x[i].decided));
    const r = check();
    assert.deepEqual(r.failures, []);
    return s.flatMap(({ to }, i) => (r.incomplete.some((l) => l.startsWith(`World commit ${short(to)} `)) ? [i] : []));
  };
  for (const order of [[0, 2, 4], [2, 4, 0], [4, 0, 2], [0, 4, 2]]) assert.deepEqual(gaps(order), [1, 3], `in the order ${order}`);
});

test('A LATE RECORD WITH A WIDE RANGE cannot quietly take in another gap: its note names every settlement that only it lists', (t) => {
  const { s, check } = inOrderOf(t, (x, bytes) => [x[0].decided, x[2].decided, x[4].decided,
    settled('settlement:2026-11-02T06:00:00.000Z', '2026-11-02T06:00:00.000Z', x[1].from, x[3].to, bytes(x[1].from, x[3].to))]);
  const r = check();
  assert.deepEqual(r.failures, []);
  assert.match(r.notes.join('\n'), new RegExp(`^record #4 .* What World commits ${short(s[3].to)}, ${short(s[1].to)} changed is listed only there$`));
});

test('A LATE RECORD IS TOLD BY WORLD\'S HISTORY when its event says nothing of the time', (t) => {
  const { check } = inOrderOf(t, (x) => [x[0].decided, x[2].decided, { ...x[1].decided, event: 'settlement:unnamed' }]);
  assert.match(check().notes.join('\n'), /^record #3 \(settlement:unnamed\) comes late in the chain: record #2, before it, is about something later/);
  const { check: inPlace } = inOrderOf(t, (x) => [0, 1, 2].map((i) => x[i].decided));
  assert.deepEqual([inPlace().verdict, inPlace().notes], ['pass', []], 'the control: every record in its place, one beginning where nothing later stands');
});

test('ANCHORED IS NOT LISTED: an unlisted settlement says which record protects it, by its own id or by what stands on it', (t) => {
  // 2, 3 and 4 have no record of their own; the next one began from 4 itself
  const { s, check } = inOrderOf(t, (x, bytes) => [x[0].decided,
    settled('settlement:2026-11-05T06:00:00.000Z', '2026-11-05T06:00:00.000Z', x[3].to, x[4].to, bytes(x[3].to, x[4].to))]);
  const r = check();
  assert.deepEqual([r.verdict, r.failures, r.incomplete.length], ['incomplete', [], 3]);
  const line = (i) => r.incomplete.find((l) => l.startsWith(`World commit ${short(s[i].to)} `));
  for (const i of [1, 2, 3]) assert.match(line(i), /is a settlement's, and no record lists what it changed\. It is anchored: record #2 names /);
  assert.match(line(3), /record #2 names it by its id, so a change to it, or to anything before it, would still show$/);
  assert.match(line(1), new RegExp(`record #2 names World commit ${short(s[3].to)}, which stands on it, so`));
});

test('AN ANCHORED SETTLEMENT THAT WAS CHANGED still fails, by the commit that stands on it', (t) => {
  const { world, s, check } = inOrderOf(t, (x, bytes) => [x[0].decided,
    settled('settlement:2026-11-05T06:00:00.000Z', '2026-11-05T06:00:00.000Z', x[3].to, x[4].to, bytes(x[3].to, x[4].to))]);
  gitIn(world)('update-ref', 'refs/heads/main', split(world, s[1].to, 'WORLD/s2.md'));
  const r = check();
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures.join('\n'), new RegExp(`^record #2 names World commit ${short(s[3].to)} .*which is no longer part of World's main`));
});

test('A LATE MAIL RECORD fails nothing: the ledgers are read at the newest commit, not at the last record', (t) => {
  const town = scratchTown(t);
  const decided = Object.fromEntries([291, 292, 293].map((n) => {
    town.crossing(n);
    return [n, mailDecided(town.repo, { attempt: `r${n}`, decidedAt: `2026-11-0${n - 290}T00:00:30.000Z`, exit: 0, stage: 'done', ferryReport: ferryReport(n) })];
  }));
  for (const n of [291, 293, 292]) {
    owe(town.owed, decided[n]);
    assert.equal(publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem }).status, 'published');
  }
  const r = verify(town, 'origin/main');
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
  assert.deepEqual(r.notes, ['record #3 (crossing:292) comes late in the chain: record #2, before it, is about something later (crossing:293)']);
});

test('WHERE THE RANGES BEGIN is asked a lot at a time, with the same answer in lots of any size and in any order', (t) => {
  const { world, s } = inOrderOf(t, () => []);
  const at = s.map((x) => x.from);
  for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [2, 0, 4, 1, 3]]) for (const lot of [1, 2, 3, 100]) {
    assert.deepEqual(commonBase(world, order.map((i) => at[i]), undefined, lot), { ok: true, sha: at[0] }, `${order} in lots of ${lot}`);
  }
});

test('A CROSSING IS LATE BY ITS NUMBER, whatever day its record bears', (t) => {
  const town = scratchTown(t);
  for (const [n, at] of [[334, '2026-11-26T00:04:00.000Z'], [336, '2026-11-27T00:04:00.000Z'], [335, '2026-12-05T09:00:00.000Z']]) {
    owe(town.owed, mailDecided(town.repo, { attempt: `r${n}`, decidedAt: at, exit: 0, stage: 'done', ferryReport: ferryReportOf(n) }));
    publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem });
  }
  town.git(town.repo, 'fetch', '-q', 'origin');
  assert.deepEqual(verify(town, 'origin/main').notes, ['record #3 (crossing:335) comes late in the chain: record #2, before it, is about something later (crossing:336)']);
});

test('A NAME THAT IS NO WHOLE UTC TIME says nothing of the time: an honest record in its place gets no note', (t) => {
  // Date.parse alone reads "unnamed-5" as a day in May 2001, before every other record
  const { check } = inOrderOf(t, (x) => [x[0].decided, x[1].decided, { ...x[2].decided, event: 'settlement:unnamed-5' }]);
  assert.deepEqual([check().verdict, check().notes], ['pass', []]);
});

test('TWO LATE RECORDS OF ONE SETTLEMENT both name it: neither counts as the record in its place', (t) => {
  const { s, check } = inOrderOf(t, (x) => [x[0].decided, x[2].decided, x[1].decided, { ...x[1].decided, attempt: 'again' }]);
  const { notes } = check();
  assert.equal(notes.length, 2);
  for (const [i, n] of notes.entries()) assert.match(n, new RegExp(`^record #${i + 3} .* What World commit ${short(s[1].to)} changed is listed only there$`));
});

test('A MAIL RECORD ADDED AFTER A LATER SETTLEMENT is late too, and one of the same hours in its place is not', (t) => {
  const quiet = (repo, n, at) => mailDecided(repo, { attempt: `r${n}`, decidedAt: at, exit: 0, stage: 'done', ferryReport: ferryReportOf(n) });
  const town = scratchTown(t);
  // crossing 334 was due on 26 November 2026 at 00:00 UTC
  const late = quiet(town.repo, 334, '2026-11-26T00:04:00.000Z');
  const settlement = { ...settled('settlement:2026-11-26T06:00:00Z', '2026-11-26T06:00:00.000Z', undefined, undefined, []), outcome: { status: 'refused', detail: 'invented' }, inputs: {}, results: {} };
  for (const d of [settlement, late, quiet(town.repo, 335, '2026-11-26T12:04:00.000Z')]) {
    owe(town.owed, d);
    publish({ repo: town.repo, owedDir: town.owed, privateKeyPem: town.witnessKey.privatePem });
  }
  town.git(town.repo, 'fetch', '-q', 'origin');
  assert.deepEqual(verify(town, 'origin/main').notes, ['record #2 (crossing:334) comes late in the chain: record #1, before it, is about something later (settlement:2026-11-26T06:00:00Z)']);
});

test('A LATE RECORD makes no honest older copy fail: when it was decided says nothing of where World\'s main had got to', (t) => {
  const { town, world, s, check } = inOrderOf(t, (x) => [x[0].decided, x[2].decided, x[3].decided, { ...x[1].decided, decided_at: '2026-11-20T06:00:00.000Z' }]);
  gitIn(world)('branch', 'back-then', s[1].to);
  const r = check({ world: copyOf(town, world, 'old.git', '--branch', 'back-then'), worldAt: 'back-then' });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
});

// ── the one known gap, and nothing else ─────────────────────────────────────

test('THE KNOWN GAP is known by its records\' own hashes and its commits\' whole ids, and only that: the last word says so, and never "pass"', (t) => {
  const dead = (n) => ({ v: 1, kind: 'settlement', event: `settlement:2026-11-02T0${n}:00:00Z`, attempt: `a${n}`, decided_at: `2026-11-02T0${n}:00:00.000Z`,
    outcome: { status: 'incomplete', stage: 'unknown', why: 'it was stopped' }, inputs: {}, results: {}, heads: {}, artifacts: [] });
  const { town, s, check, add } = inOrderOf(t, (x, bytes) => [x[0].decided, dead(6), dead(7),
    settled('settlement:2026-11-03T06:00:00.000Z', '2026-11-03T06:00:00.000Z', x[1].to, x[2].to, bytes(x[1].to, x[2].to))]);
  const hash = (seq) => JSON.parse(town.git(town.repo, 'show', `origin/main:${recordPath(seq)}`)).hash;
  const gap = { when: 'a day', records: [hash(2), hash(3)], commits: [s[1].to], anchor: hash(4) };

  const r = check({ knownGap: gap });
  assert.deepEqual([r.verdict, r.incomplete.length, r.known.length], ['incomplete', 3, 3]);
  assert.equal(incompleteWords(r, gap), '? INCOMPLETE — only the 3 known lines above (a day, WITNESS.md), and nothing else. This is not a pass: what that settlement changed is still listed nowhere.');
  assert.match(incompleteWords({ ...r, notes: ['a note'] }, gap), /and nothing else but the note\. This is not a pass/);

  // the same gap, not declared; another's anchor; and a new gap beside it
  const undeclared = check();
  assert.deepEqual([undeclared.known, incompleteWords(undeclared)], [[], '? INCOMPLETE — 3 thing(s) above could not be checked, so this is not a pass.'], 'the real gap\'s ids are in no other chain');
  assert.equal(check({ knownGap: { ...gap, anchor: hash(1) } }).known.length, 2, 'a commit is known only while the same record anchors it');
  add(s[4].decided);
  const more = check({ knownGap: gap });
  assert.deepEqual([more.incomplete.length, more.known.length], [4, 3]);
  assert.equal(incompleteWords(more, gap), '? INCOMPLETE — 4 thing(s) above could not be checked, so this is not a pass. 3 of them are known (a day, WITNESS.md); 1 is not.');
});

test('[pin] THE KNOWN GAP is the town\'s own: records 82, 83 and 84 as they are published', (t) => {
  const at = (seq) => join(HERE, '..', recordPath(seq));
  if (!existsSync(at(84))) return t.skip('this checkout has no WITNESS/records');
  const [a, b, anchor] = [82, 83, 84].map((seq) => JSON.parse(readFileSync(at(seq), 'utf8')));
  assert.deepEqual([KNOWN_GAP.records, KNOWN_GAP.anchor], [[a.hash, b.hash], anchor.hash]);
  assert.deepEqual([a, b].map((r) => r.body.decided.outcome.status), ['incomplete', 'incomplete']);
  assert.equal(anchor.body.decided.inputs.world_from, KNOWN_GAP.commits[1]);
});

// ── a git read that FAILED is not evidence (the delta review of 2026-11-07) ──
//
// Commit objects existing does not make the trees, the history or the output
// readable. A required read that failed, or was cut off at its buffer, is
// incomplete; a read that succeeded and found nothing is the control.

const objectPath = (repo, sha) => join(repo, '.git', 'objects', sha.slice(0, 2), sha.slice(2));

test('A DIFF THAT CANNOT BE READ (its tree object is gone, the commits are there) is incomplete, even under an empty inventory', (t) => {
  let w;
  const town = chainOf(t, (tw) => { w = scratchWorld(t, tw); return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, [])]; });
  const tree = execFileSync('git', ['-C', w.world, 'rev-parse', `${w.c1}^{tree}`], { encoding: 'utf8' }).trim();
  rmSync(objectPath(w.world, tree));
  const r = verify(town, 'origin/main', { world: w.world });
  assert.notEqual(r.verdict, 'pass', 'a diff git could not produce must not read as "nothing changed"');
  assert.match(r.incomplete.join('\n'), /record #1 \(settlement:A\): the World change could not be read, so its inventory was not measured — git diff exited/);
});

test('THE CONTROL: a settlement whose change is genuinely empty (an empty commit) binds an empty inventory and passes', (t) => {
  let w;
  let empty;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    execFileSync('git', ['-C', w.world, 'commit', '-q', '--allow-empty', '-m', 'settlement: sweep 0 published'], { env: GIT_ENV });
    empty = execFileSync('git', ['-C', w.world, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    return [settled('settlement:E', '2026-11-06T19:00:00.000Z', w.c4, empty, [])];
  });
  const r = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
});

test('A READ CUT OFF AT ITS BUFFER is incomplete, never a pass: the same whole chain, read through a tiny buffer', (t) => {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:S', '2026-11-06T12:00:00.000Z', w.c2, w.c3, w.inventory(w.c2, w.c3)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4))];
  });
  assert.equal(verify(town, 'origin/main', { world: w.world }).verdict, 'pass', 'the control: read whole, it passes');
  const r = verify(town, 'origin/main', { world: w.world, maxBuffer: 8 });
  assert.equal(r.verdict, 'incomplete');
  assert.deepEqual(r.failures, [], 'a read that was cut off proves nothing either way');
  assert.match(r.incomplete.join('\n'), /could not be read.*ENOBUFS/);
  assert.match(r.incomplete.join('\n'), /World continuity unchecked: .*ENOBUFS/);
});

test('A CONTINUITY READ THAT FAILS (a commit between the records is missing) is unchecked continuity, not "no settlement missing"', (t) => {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4))];
  });
  rmSync(objectPath(w.world, w.c2));
  const r = verify(town, 'origin/main', { world: w.world });
  assert.notEqual(r.verdict, 'pass');
  assert.match(r.incomplete.join('\n'), /World continuity unchecked: .*git (merge-base|rev-list|log) exited/);
});

// ── EVERY READ: "couldn't read" is never "not there" (Wright, 2026-11-07 00:51Z) ──

function dropObject(repo, sha) {
  const p = join(repo, '.git', 'objects', sha.slice(0, 2), sha.slice(2));
  assert.ok(existsSync(p), `the object ${sha.slice(0, 8)} is loose in the scratch repo`);
  rmSync(p);
}

test('UNREADABLE BYTES, three ways — a record, a ledger at a record\'s commit, an artifact — each incomplete, never a pass or a false "absent"', (t) => {
  const town = publishedTown(t);
  assert.equal(verify(town, 'origin/main').verdict, 'pass', 'the control: the same town, read whole');
  const g = (...a) => execFileSync('git', ['-C', town.repo, ...a], { encoding: 'utf8' }).trim();

  // an artifact: the crossing ledger as it stood at record #1's commit
  const rec1 = JSON.parse(g('show', `origin/main:${recordPath(1)}`));
  const artifact = rec1.body.decided.artifacts.find((a) => a.path === 'WHITE_PAGES/crossing-ledger.md');
  dropObject(town.repo, g('rev-parse', `${artifact.commit}:${artifact.path}`));
  let r = verify(town, 'origin/main');
  assert.equal(r.verdict, 'incomplete', `${JSON.stringify(r.failures)}`);
  assert.match(r.incomplete.join('\n'), /WHITE_PAGES\/crossing-ledger\.md: could not be read, so it was not checked/);

  // a ledger at a record's commit
  const town2 = publishedTown(t);
  const g2 = (...a) => execFileSync('git', ['-C', town2.repo, ...a], { encoding: 'utf8' }).trim();
  const rec2 = JSON.parse(g2('show', `origin/main:${recordPath(2)}`));
  dropObject(town2.repo, g2('rev-parse', `${rec2.body.decided.results.town_head}:WHITE_PAGES/stamp-ledger.md`));
  r = verify(town2, 'origin/main');
  assert.notEqual(r.verdict, 'pass');
  assert.match(r.incomplete.join('\n'), /record #2: its stamps ledger at [0-9a-f]{8} could not be read, so it was not checked/);
  assert.doesNotMatch(r.failures.join('\n'), /ledger is not at/, 'an unread ledger is not an absent one');

  // a record
  const town3 = publishedTown(t);
  const g3 = (...a) => execFileSync('git', ['-C', town3.repo, ...a], { encoding: 'utf8' }).trim();
  dropObject(town3.repo, g3('rev-parse', `origin/main:${recordPath(2)}`));
  r = verify(town3, 'origin/main');
  assert.deepEqual([r.verdict, r.count], ['incomplete', 0]);
  assert.match(r.incomplete[0], /the records at origin\/main could not be read, so nothing was checked/);
});

test('THE CLI: --key is required, exit codes name the verdict, and the freshness limit is always said', (t) => {
  const town = publishedTown(t);
  const keyFile = join(town.root, 'pub.pem');
  writeFileSync(keyFile, town.witnessKey.publicPem);
  const none = spawnSync(process.execPath, [CLI, '--repo', town.repo], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--key <pem> is required/);
  const ok = spawnSync(process.execPath, [CLI, '--repo', town.repo, '--at', 'origin/main', '--key', keyFile], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /✓ every record checks/);
  assert.match(ok.stdout, /says nothing about records after it/);
  const bad = spawnSync(process.execPath, [CLI, '--repo', town.repo, '--at', 'origin/main', '--key', keyFile, '--checkpoint', `1:${'0'.repeat(64)}`], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✗ FAILED/);
});

// ── 6: MAIN. Every commit a record names is still part of main (POS-1984) ────

const gitIn = (dir) => (...a) => execFileSync('git', ['-C', dir, ...a], { env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** The scratch World with all three of its settlements recorded, so everything but main's own history checks. */
function wholeWorld(t) {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:S', '2026-11-06T12:00:00.000Z', w.c2, w.c3, w.inventory(w.c2, w.c3)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4))];
  });
  return { town, w };
}

/** A main where one file of <target> differs and the later commits stand on top. The first history keeps a branch and a tag. */
function split(repo, target, path, main = 'main') {
  const g = gitIn(repo);
  const tip = g('rev-parse', main);
  g('branch', 'first-history', tip);
  g('tag', 'first-history-tag', tip);
  g('checkout', '-q', '--detach', target);
  writeFileSync(join(repo, path), 'another text\n');
  g('add', '-A');
  g('commit', '-q', '--amend', '--no-edit');
  g('cherry-pick', '--allow-empty', `${target}..${tip}`);
  return g('rev-parse', 'HEAD');
}

test('MAIN, THE CONTROL: a World main that holds every named commit passes, and still does once it has moved on', (t) => {
  const { town, w } = wholeWorld(t);
  let r = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
  gitIn(w.world)('commit', '-q', '--allow-empty', '-m', 'a later change');
  r = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
});

for (const [commit, path, first] of [['c1', 'WORLD/a.md', 1], ['c2', 'STATE/log/1.jsonl', 2], ['c3', 'WORLD/s.md', 2]]) {
  test(`MAIN, WORLD SPLIT at ${commit}: a main that is not the history the records were made from fails, and names the record and the commit`, (t) => {
    const { town, w } = wholeWorld(t);
    const g = gitIn(w.world);
    const tip = split(w.world, w[commit], path);
    g('update-ref', 'refs/heads/main', tip);
    for (const c of ['c1', 'c2', 'c3', 'c4']) assert.equal(g('cat-file', '-t', w[c]), 'commit', 'the copy still has every named commit, so its absence is not what is measured');
    const r = verify(town, 'origin/main', { world: w.world });
    assert.deepEqual([r.verdict, r.failures.length, r.incomplete], ['fail', 1, []], JSON.stringify(r.failures));
    assert.match(r.failures[0], new RegExp(`^record #${first} names World commit ${w[commit].slice(0, 8)} \\(and \\d more named commits?, up to record #3\\), which is no longer part of World's main \\(read at main\\)`));
  });
}

test('MAIN, OUT OF DATE: a copy whose main has not reached the newest records is incomplete, never a failure', (t) => {
  const { town, w } = wholeWorld(t);
  // the newer commits are here, and main is behind them
  gitIn(w.world)('update-ref', 'refs/heads/main', w.c2);
  let r = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #2 names World commit ${w.c3.slice(0, 8)} \\(and 1 more named commit, up to record #3\\), which is newer than World's main \\(read at main\\): your copy is out of date`));
  // a clone made back then: the newer commits are not here at all
  const old = join(town.root, 'old-world.git');
  execFileSync('git', ['clone', '-q', '--bare', '--single-branch', '--no-local', pathToFileURL(w.world).href, old]);
  r = verify(town, 'origin/main', { world: old });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #2 names World commit ${w.c3.slice(0, 8)} .*which is not in your copy, so not in World's main`));
});

test('MAIN, SHALLOW: a copy that holds only recent history is incomplete, never a failure', (t) => {
  const { town, w } = wholeWorld(t);
  const shallow = join(town.root, 'shallow-world.git');
  execFileSync('git', ['clone', '-q', '--bare', '--depth', '1', pathToFileURL(w.world).href, shallow]);
  // one older commit is here too, cut off from main: still not a different history
  gitIn(shallow)('fetch', '-q', '--depth', '1', pathToFileURL(w.world).href, `${w.c1}:refs/heads/older`);
  assert.equal(gitIn(shallow)('cat-file', '-t', w.c1), 'commit');
  const r = verify(town, 'origin/main', { world: shallow });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #1 names World commit ${w.c0.slice(0, 8)} .*could not be looked for in World's main \\(read at main\\): your copy is shallow`));
});

test('MAIN, TOWN SPLIT: the town\'s own main is asked the same question', (t) => {
  const town = publishedTown(t);
  const g = gitIn(town.repo);
  assert.equal(verify(town, 'origin/main').verdict, 'pass', 'the control: the same records, on the history they were made from');
  const first = JSON.parse(g('show', `origin/main:${recordPath(1)}`)).body.decided.results.town_head;
  g('branch', 'another-main', split(town.repo, first, 'WHITE_PAGES/crossing-ledger.md', 'origin/main'));
  assert.equal(g('cat-file', '-t', first), 'commit');
  const r = verify(town, 'another-main');
  assert.deepEqual([r.verdict, r.failures.length, r.incomplete], ['fail', 1, []], JSON.stringify(r));
  assert.match(r.failures[0], new RegExp(`^record #1 names town commit ${first.slice(0, 8)} .*which is no longer part of the town's main \\(read at another-main\\)`));
});

test('MAIN, A COMMIT THE RECORD SAYS WAS NOT PUBLIC (`local_head`) is not looked for', (t) => {
  const town = chainOf(t, (tw) => {
    const d = mailDecided(tw.repo, { attempt: 'a', decidedAt: '2026-11-06T00:00:30.000Z', exit: 0, stage: 'done', ferryReport: ferryReportOf(291) });
    return [{ ...d, results: { ...d.results, local_head: 'd'.repeat(40) } }];
  });
  const r = verify(town, 'origin/main');
  assert.deepEqual([r.verdict, r.failures, r.incomplete], ['pass', [], []]);
});

test('MAIN, WHICH ONE: origin/main before a local main; none at all is incomplete; --world-at names another', (t) => {
  const { town, w } = wholeWorld(t);
  const clone = join(town.root, 'world-clone');
  execFileSync('git', ['clone', '-q', pathToFileURL(w.world).href, clone]);
  gitIn(clone)('update-ref', 'refs/heads/main', w.c1);
  assert.equal(verify(town, 'origin/main', { world: clone }).verdict, 'pass', 'the local main is behind, and origin/main is not');

  gitIn(w.world)('branch', '-m', 'main', 'trunk');
  const none = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([none.verdict, none.failures], ['incomplete', []]);
  assert.match(none.incomplete.join('\n'), /World's main was not found in your --world checkout/);

  const keyFile = join(town.root, 'pub.pem');
  writeFileSync(keyFile, town.witnessKey.publicPem);
  const cli = spawnSync(process.execPath, [CLI, '--repo', town.repo, '--at', 'origin/main', '--key', keyFile, '--world', w.world, '--world-at', 'trunk'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /every commit the records name is part of main/);
  assert.ok(cli.stdout.includes(`the town's main was read at origin/main: ${gitIn(town.repo)('rev-parse', 'origin/main')}`), cli.stdout);
  assert.ok(cli.stdout.includes(`World's main was read at trunk: ${w.c4}`), cli.stdout);
  assert.ok(!cli.stdout.includes(town.root), 'the output, which a reader may send us, never shows where their copy is');
});

/** A copy of one branch, as a reader clones it: only what that branch holds. */
function copyOf(town, repo, name, ...options) {
  const dir = join(town.root, name);
  execFileSync('git', ['clone', '-q', '--bare', '--no-local', '--single-branch', '--no-tags', ...options, pathToFileURL(repo).href, dir], { env: GIT_ENV });
  return dir;
}

/** World settlements A and B, then a main that went another way after A, with settlement D recorded on it at <at>. */
function anotherWay(t, at) {
  let w;
  let d;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    const g = gitIn(w.world);
    g('checkout', '-q', '--detach', w.c1);
    const commit = (path, subject) => { writeFileSync(join(w.world, path), `${subject}\n`); g('add', '-A'); g('commit', '-q', '-m', subject); return g('rev-parse', 'HEAD'); };
    d = { from: commit('WORLD/d1.md', 'another change'), to: commit('WORLD/d2.md', 'settlement: sweep 4 published') };
    g('update-ref', 'refs/heads/main', d.to);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4)),
      settled('settlement:D', at, d.from, d.to, w.inventory(d.from, d.to))];
  });
  return { town, w, copy: copyOf(town, w.world, 'copy.git') };
}

test('MAIN, WORLD, A COMMIT NOT IN THE COPY: it fails when main holds what a record made a day or more later names', (t) => {
  const { town, w, copy } = anotherWay(t, '2026-11-08T06:00:00.000Z');
  assert.equal(spawnSync('git', ['-C', copy, 'cat-file', '-e', w.c4]).status !== 0, true, 'the commit is not in the copy');
  const r = verify(town, 'origin/main', { world: copy });
  assert.deepEqual([r.verdict, r.failures.length], ['fail', 1], JSON.stringify(r.failures));
  assert.match(r.failures[0], new RegExp(`^record #2 names World commit ${w.c3.slice(0, 8)} \\(and 1 more named commit, up to record #2\\), which is no longer part of World's main .*check against the town's own main with --world-at\\. If it still fails, tell us$`));
});

test('MAIN, WORLD, A COMMIT NOT IN THE COPY: records made within a day of each other settle nothing', (t) => {
  const { town, w, copy } = anotherWay(t, '2026-11-06T19:00:00.000Z');
  const r = verify(town, 'origin/main', { world: copy });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #2 names World commit ${w.c3.slice(0, 8)} .*which is not in your copy, .*tell us`));
});

test('MAIN, AN HONEST OLDER COPY stays incomplete when a record that follows an earlier one names an older commit again', (t) => {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4)),
      { ...settled('settlement:A', '2026-11-09T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)), attempt: 'settlement:A#2' }];
  });
  gitIn(w.world)('branch', 'back-then', w.c1);
  const r = verify(town, 'origin/main', { world: copyOf(town, w.world, 'old.git', '--branch', 'back-then'), worldAt: 'back-then' });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
});

test('MAIN, AN HONEST OLDER COPY stays incomplete when two runs overlapped, and the later one began from the older commit', (t) => {
  let w;
  const town = chainOf(t, (tw) => {
    w = scratchWorld(t, tw);
    return [settled('settlement:A', '2026-11-06T06:00:00.000Z', w.c0, w.c1, w.inventory(w.c0, w.c1)),
      settled('settlement:B', '2026-11-06T18:00:00.000Z', w.c3, w.c4, w.inventory(w.c3, w.c4)),
      { ...settled('settlement:C', '2026-11-06T18:20:00.000Z', w.c2, undefined, []), outcome: { status: 'refused', detail: 'invented' }, results: {} }];
  });
  gitIn(w.world)('branch', 'back-then', w.c2);
  const r = verify(town, 'origin/main', { world: copyOf(town, w.world, 'old.git', '--branch', 'back-then'), worldAt: 'back-then' });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #2 names World commit ${w.c3.slice(0, 8)} .*which is not in your copy`));
});

test('MAIN, HONEST COPIES: partial, partial and older, one old branch, shallow — none of them fails', (t) => {
  const { town, w } = wholeWorld(t);
  const g = gitIn(w.world);
  g('config', 'uploadpack.allowFilter', 'true');
  g('branch', 'back-then', w.c1);
  const partial = verify(town, 'origin/main', { world: copyOf(town, w.world, 'partial.git', '--filter=blob:none') });
  assert.deepEqual([partial.verdict, partial.failures, partial.incomplete], ['pass', [], []], 'a partial copy that is up to date');
  const old = copyOf(town, w.world, 'old.git', '--branch', 'back-then');
  const olderPartial = copyOf(town, w.world, 'older-partial.git', '--branch', 'back-then', '--filter=blob:none');
  const shallow = copyOf(town, w.world, 'shallow.git', '--depth', '2');
  for (const [name, world, worldAt] of [['one old branch, no main', old], ['one old branch, named', old, 'back-then'], ['partial and older', olderPartial, 'back-then'], ['shallow', shallow]]) {
    const r = verify(town, 'origin/main', { world, worldAt });
    assert.deepEqual([r.verdict, r.failures], ['incomplete', []], name);
  }
});

test('MAIN, TOWN, A COMMIT NOT IN THE COPY: a whole copy fails, and a shallow one is incomplete', (t) => {
  const town = publishedTown(t);
  const g = gitIn(town.repo);
  const key = { publicKeyPem: town.witnessKey.publicPem };
  const honest = verifyChain({ repo: copyOf(town, town.origin, 'town-copy.git'), at: 'main', ...key });
  assert.deepEqual([honest.verdict, honest.failures, honest.incomplete], ['pass', [], []]);
  const cut = verifyChain({ repo: copyOf(town, town.origin, 'town-shallow.git', '--depth', '1'), at: 'main', ...key });
  assert.deepEqual([cut.verdict, cut.failures], ['incomplete', []]);
  const first = JSON.parse(g('show', `origin/main:${recordPath(1)}`)).body.decided.results.town_head;
  g('branch', 'another-main', split(town.repo, first, 'WHITE_PAGES/crossing-ledger.md', 'origin/main'));
  const copy = copyOf(town, town.repo, 'town-other.git', '--branch', 'another-main');
  assert.notEqual(spawnSync('git', ['-C', copy, 'cat-file', '-e', first]).status, 0, 'the commit is not in the copy');
  const r = verifyChain({ repo: copy, at: 'another-main', ...key });
  assert.equal(r.verdict, 'fail');
  assert.match(r.failures.join('\n'), new RegExp(`record #1 names town commit ${first.slice(0, 8)} .*which is no longer part of the town's main .*check against the town's own main with --at\\.`));
});

test('MAIN, A FILTERED COPY: a commit that is not in it is incomplete, never a failure', (t) => {
  const town = publishedTown(t);
  const g = gitIn(town.repo);
  const first = JSON.parse(g('show', `origin/main:${recordPath(1)}`)).body.decided.results.town_head;
  g('branch', 'another-main', split(town.repo, first, 'WHITE_PAGES/crossing-ledger.md', 'origin/main'));
  const whole = copyOf(town, town.repo, 'whole.git', '--branch', 'another-main');
  gitIn(whole)('config', 'uploadpack.allowFilter', 'true');
  const filtered = copyOf(town, whole, 'filtered.git', '--branch', 'another-main', '--filter=blob:none');
  assert.notEqual(spawnSync('git', ['-C', filtered, 'cat-file', '-e', first]).status, 0, 'the commit is not in the copy, nor where it came from');
  const r = verifyChain({ repo: filtered, at: 'another-main', publicKeyPem: town.witnessKey.publicPem });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #1 names town commit ${first.slice(0, 8)} .*which is not in your copy`));
});

test('MAIN, A RECORD\'S town_sha: a settlement\'s was the town\'s main, so its absence fails; a ferry\'s own is read before it pushes, so its absence is incomplete', (t) => {
  const gone = 'd'.repeat(40);
  const settlement = chainOf(t, () => [{ ...settled('settlement:A', '2026-11-06T06:00:00.000Z', null, null, []), outcome: { status: 'quiet', detail: 'invented' }, inputs: { town_sha: gone }, results: {} }]);
  let r = verify(settlement, 'origin/main');
  assert.deepEqual([r.verdict, r.failures.length], ['fail', 1]);
  assert.match(r.failures[0], /^record #1 names town commit dddddddd, which is no longer part of the town's main/);
  const ferry = chainOf(t, (tw) => [mailDecided(tw.repo, { attempt: 'a', decidedAt: '2026-11-06T00:00:30.000Z', exit: 0, stage: 'done', ferryReport: ferryReportOf(291, { town_sha: gone }) })]);
  r = verify(ferry, 'origin/main');
  assert.deepEqual([r.verdict, r.failures, r.incomplete.length], ['incomplete', [], 1]);
  assert.match(r.incomplete[0], /^record #1 names town commit dddddddd, which is not in your copy/);
});

test('MAIN THAT CANNOT BE READ is incomplete: a name that is not there, and a history with a commit missing from it', (t) => {
  const { town, w } = wholeWorld(t);
  let r = verify(town, 'origin/main', { world: w.world, worldAt: 'no-such-branch' });
  assert.deepEqual([r.verdict, r.failures, r.incomplete.length], ['incomplete', [], 1]);
  assert.match(r.incomplete[0], /^World's main \(read at no-such-branch\) could not be read, so whether it still holds the commits the records name was not checked/);
  gitIn(w.world)('update-ref', 'refs/heads/main', w.c1);
  dropObject(w.world, w.c3);
  r = verify(town, 'origin/main', { world: w.world });
  assert.deepEqual([r.verdict, r.failures], ['incomplete', []]);
  assert.match(r.incomplete.join('\n'), new RegExp(`record #2 names World commit ${w.c2.slice(0, 8)} .*and git could not say whether it is part of World's main`));
});

test('MAIN, AS ITS COMMITS WERE MADE: a checkout\'s replace refs and grafts do not change the answer', (t) => {
  const plainEnv = { ...GIT_ENV };
  delete plainEnv.GIT_NO_REPLACE_OBJECTS;
  delete plainEnv.GIT_GRAFT_FILE;
  const seen = (world) => spawnSync('git', ['-C', world, 'rev-list', 'main'], { env: plainEnv, encoding: 'utf8' }).stdout;
  for (const way of ['replace', 'graft']) {
    const { town, w } = wholeWorld(t);
    const g = gitIn(w.world);
    const tip = split(w.world, w.c1, 'WORLD/a.md');
    g('update-ref', 'refs/heads/main', tip);
    if (way === 'replace') {
      g('update-ref', `refs/replace/${tip}`, g('commit-tree', `${w.c4}^{tree}`, '-p', w.c4, '-m', 'stands in'));
    } else {
      mkdirSync(join(w.world, '.git', 'info'), { recursive: true });
      writeFileSync(join(w.world, '.git', 'info', 'grafts'), `${tip} ${w.c4}\n`);
    }
    assert.ok(seen(w.world).includes(w.c4), `the control: with the ${way} in force, git shows the commit under main`);
    const r = verify(town, 'origin/main', { world: w.world });
    assert.deepEqual([r.verdict, r.failures.length], ['fail', 1], way);
  }
});

test('MAIN, BY ITS SHORT NAME: a branch, or a fetched one, is read before a tag of the same name', (t) => {
  const { town, w } = wholeWorld(t);
  const g = gitIn(w.world);
  const tip = split(w.world, w.c1, 'WORLD/a.md');
  g('update-ref', 'refs/heads/main', tip);
  g('update-ref', 'refs/remotes/origin/main', tip);
  g('update-ref', 'refs/tags/main', w.c4);
  g('update-ref', 'refs/tags/origin/main', w.c4);
  for (const worldAt of ['main', 'origin/main']) {
    const r = verify(town, 'origin/main', { world: w.world, worldAt });
    assert.deepEqual([r.verdict, r.failures.length], ['fail', 1], worldAt);
    assert.equal(r.mains[1].commit, tip);
  }
  assert.equal(verify(town, 'origin/main', { world: w.world, worldAt: 'first-history-tag' }).verdict, 'pass', 'a tag whose name no branch has is still read');

  const other = publishedTown(t);
  const h = gitIn(other.repo);
  const first = JSON.parse(h('show', `origin/main:${recordPath(1)}`)).body.decided.results.town_head;
  h('branch', 'another-main', split(other.repo, first, 'WHITE_PAGES/crossing-ledger.md', 'origin/main'));
  h('update-ref', 'refs/tags/another-main', h('rev-parse', 'origin/main'));
  assert.equal(verify(other, 'another-main').verdict, 'fail');
});
