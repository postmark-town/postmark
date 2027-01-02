#!/usr/bin/env node
// witness-verify.mjs — check the town's witness chain from a checkout, against a
// key or checkpoint YOU chose (POS-907; NOMOS II.3.1.2; WITNESS.md).
//
//   node tools/witness-verify.mjs --key <witness public key pem> [--checkpoint <seq>:<hash>]
//                                 [--at <ref>] [--world <World checkout>] [--world-at <ref>]
//
// Read-only: it reads git objects and writes nothing. It checks, for every
// record in WITNESS/records at <ref> (default HEAD):
//
//   1. THE LINKS    records 1..N, none missing or extra; each names the hash of
//                   the one before (record 1 names the genesis hash).
//   2. THE HASHES   each record's hash is the hash of its own body.
//   3. THE KEY      each record is signed by the key you supplied, and the
//                   signature verifies. With --checkpoint, the record at that
//                   seq must have that hash: a replaced history fails here.
//   4. THE FILES    every file a record names is in the named commit with the
//                   named sha256 (or absent where it says absent). A World file
//                   needs --world; without it, or with a commit you don't have,
//                   the answer is INCOMPLETE, never green.
//   5. THE LEDGERS  a mail record's mail and stamp heads recompute from the
//                   ledgers at its commit, and the newest town tip's ledgers
//                   still begin with every head an older record bound: nothing
//                   before the newest record was changed, dropped or reordered.
//   6. MAIN         every commit a record names is still part of main: the
//                   town's at <ref>, World's at --world-at (default: its
//                   origin/main, or main). A checkout that shows main has split
//                   from the records' history fails. Otherwise a commit that is
//                   not there is INCOMPLETE: the checkout may only be out of
//                   date, or shallow. The one commit it does not ask about is a
//                   `local_head`, which its record says was not public.
//
// It also says, whatever the order the records were added in:
//
//   WHAT IS ONLY ANCHORED   a settlement commit whose change no record lists, and
//                   the record that still protects it by naming it, or a commit
//                   that stands on it. Anchored is not listed: incomplete.
//   WHAT CAME LATE  a record placed after one about something later, for good,
//                   with the commits that only it lists. A note: it changes no
//                   verdict, and no gap is hidden behind it.
//   WHAT IS KNOWN   the lines of 9 December 2026 (KNOWN_GAP, WITNESS.md), and
//                   whether there is anything beside them. Still incomplete.
//
// What it cannot tell you: whether this checkout holds the NEWEST record. A
// chain that checks is a prefix; a newer record could exist and be withheld.
// Compare the latest hash it prints with one you got somewhere else.
//
// Exit: 0 every check passed · 1 a check failed · 3 incomplete (something
// needed to check was missing) · 2 usage.

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { devNull } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  GENESIS, KINDS, checkRecord, hasCommit, keyIdOf, readAt, readChain,
} from './witness-chain.mjs';
import { parseLedger as parseMailLedger, sealLedger } from '../PROJECTS/the-town-seal/seal.mjs';
import { parseStampLedger, sealChain } from './stamp-mint.mjs';
import { CROSSING_EPOCH_UTC, CROSSING_MS } from './crossings.mjs';

// Every git read below, witness-chain.mjs's included, sees each commit as it was
// made: this checkout's replace refs and grafts do not apply.
process.env.GIT_NO_REPLACE_OBJECTS = '1';
process.env.GIT_GRAFT_FILE = devNull;

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const HEX40 = /^[0-9a-f]{40}$/;
// Every commit a settlement makes on World main begins with this subject (the
// settlement sweep and its registry refresh; office world2/tools/marks-ingest.mjs
// names the same pens). A settlement commit outside every recorded range is a
// settlement the chain does not witness.
export const SETTLEMENT_SUBJECT = 'settlement: ';

/**
 * THE ONE KNOWN GAP (WITNESS.md § One known gap). A settlement was cut short, its
 * two runs never recorded how they ended, and what it changed is listed nowhere.
 * Each line is known by a record's own hash or a commit's whole id, so nothing
 * else can pass for it, and the commits only as long as the same record anchors
 * them. A new gap is never added here to quiet a line: it is a thing to find out.
 */
export const KNOWN_GAP = Object.freeze({
  when: '9 December 2026',
  records: Object.freeze([
    '33b5ebdce4a920ee7820efd86c95fd78d95728378e2dcab296d1b8b19baa57da', // #82
    '01fff329f8c4b3db5901d103dea3d831672c2098415adaa82f311cabc7f27f90', // #83
  ]),
  commits: Object.freeze(['ca4b6ddc6dbf438cde5bd307fcfd9752b81f8fa8', '438ebe74a90bf7b87d9db2bacce972dc0c8821cf']),
  anchor: 'd6c2af6fbc69df8c0d121d4eda125f0c77a467e4a33fee5ea37be8e264ddbc20', // #84
});

/**
 * A ledger's running seals at <commit> (index i = seal after i+1 lines), read
 * three ways (witness-chain.mjs § readAt): `{ state: 'present', seals }`,
 * `{ state: 'absent' }` or `{ state: 'unreadable', why }`. "Couldn't read" is
 * never "not there" (Wright, 2026-11-07).
 */
function ledgerSeals(repo, commit, which) {
  const f = readAt(repo, commit, which === 'mail' ? 'WHITE_PAGES/mail-ledger.md' : 'WHITE_PAGES/stamp-ledger.md');
  if (f.state !== 'present') return f;
  const text = f.bytes.toString('utf8');
  const seals = which === 'mail'
    ? sealLedger(parseMailLedger(text)).entries.map((e) => e.seal)
    : sealChain(parseStampLedger(text).map((e) => e.canonical));
  return { state: 'present', seals };
}
const MAIL_GENESIS = sha256(Buffer.from('postmark-ledger-v1', 'utf8'));
const STAMP_GENESIS = sha256(Buffer.from('postmark-stamps-v1', 'utf8'));
const sealAt = (seals, genesis, lines) => (lines === 0 ? genesis : seals[lines - 1]);

// A git read is evidence only when git SUCCEEDED: no spawn error, no signal, exit
// 0, and its output not cut off at the buffer (Node then sets `error`, ENOBUFS).
// A read that failed answers `{ ok: false, why }`, which the checks below turn
// into incomplete; an empty answer from a read that succeeded is a real "none".
export const GIT_READ_MAX_BUFFER = 256 * 1024 * 1024;
function gitRead(repo, args, maxBuffer, input = undefined) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer, input });
  if (r.error) return { ok: false, why: `git ${args[0]} failed: ${r.error.code ?? r.error.message}` };
  if (r.status !== 0 || r.signal) return { ok: false, why: `git ${args[0]} exited ${r.status ?? r.signal}: ${String(r.stderr ?? '').trim().slice(0, 160)}` };
  return { ok: true, out: r.stdout };
}

const shortRef = (ref) => ref.replace(/^refs\/(remotes|heads)\//, '');

/** Does <ref> name a commit in this checkout? */
const isCommit = (repo, ref) => gitRead(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok;

/** The ref a short name means here: a branch, then a fetched branch, before anything else of that name. HEAD, a full name and a commit id stay as given. */
function refOf(repo, name) {
  const [, base, rest] = /^([^~^@:]*)(.*)$/s.exec(name);
  if (!base || base === 'HEAD' || base.startsWith('refs/') || HEX40.test(base)) return name;
  const full = [`refs/heads/${base}`, `refs/remotes/${base}`].find((ref) => isCommit(repo, ref));
  return full ? full + rest : name;
}

/** World's main in a checkout: what it last fetched as origin/main, or its own main. Null when it has neither. */
const mainRefOf = (repo) => ['refs/remotes/origin/main', 'refs/heads/main'].find((ref) => isCommit(repo, ref)) ?? null;

const DAY_MS = 24 * 3600 * 1000;

/** When a record's event can have begun: [no earlier than, no later than], or null when its event names no time. */
function began(r) {
  const { kind, event, decided_at } = r.body.decided;
  const n = kind === 'mail-crossing' ? Number(/^crossing:(\d+)$/.exec(event)?.[1]) : NaN;
  const t = kind === 'mail-crossing' ? CROSSING_EPOCH_UTC + n * CROSSING_MS : Date.parse(/^settlement:(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)$/.exec(event)?.[1]); // a whole UTC time, or none: Date.parse makes a year of many a name
  return Number.isFinite(t) ? { n, from: t, to: kind === 'mail-crossing' ? Math.max(t, Date.parse(decided_at)) : t } : null;
}

/**
 * The records placed after one that is about something later, by their events
 * alone: Map(record → the first such record before it). A crossing is told by its
 * number, and across the two kinds only what is certain counts: one had ended, or
 * begun, before the other can have begun.
 */
function lateByEvent(records) {
  const late = new Map();
  const before = [];
  for (const r of records) {
    const b = began(r);
    if (!b) continue;
    const later = before.find((x) => b.to < x.b.from || b.n < x.b.n);
    if (later) late.set(r, later.r);
    before.push({ r, b });
  }
  return late;
}

/**
 * The commits the records name in one repo, each once: `seq` and `first` are the
 * first record that names it and its instant, `began` the latest instant at
 * which a settlement began from it, World's main at that moment (a record that
 * follows an earlier one, or comes late, may name an older commit, so it does not
 * count), and `public` whether it was main itself.
 * A ferry's own `town_sha` is read before it pushes, and a file's commit is only
 * where its bytes are, so neither is `public`. A mail record's `local_head` is
 * not here at all: the record itself says that commit was not public
 * (witness-chain.mjs § mailDecided).
 */
function namedCommits(records, which, late) {
  const named = new Map();
  const add = (sha, r, isPublic, isStart = false) => {
    if (!HEX40.test(sha ?? '')) return;
    const t = Date.parse(r.body.decided.decided_at);
    if (!named.has(sha)) named.set(sha, { sha, seq: r.body.seq, first: t, began: -Infinity, public: false });
    const n = named.get(sha);
    if (isPublic) n.public = true;
    if (isStart && !r.body.follows && !late.has(r)) n.began = Math.max(n.began, t);
  };
  for (const r of records) {
    const { kind, inputs, results, artifacts } = r.body.decided;
    if (which === 'town') {
      add(inputs?.town_sha, r, kind !== 'mail-crossing');
      add(results?.town_head, r, true);
    } else {
      add(inputs?.world_from, r, true, true);
      add(results?.world_to, r, true);
    }
    for (const a of artifacts) if (a.repo === which) add(a.commit, r, false);
  }
  return [...named.values()];
}

/**
 * Is every commit the records name still part of main? A named commit was on
 * main when its record was made, and main only moves forward. So:
 *
 *   main leads to it                            an older copy: incomplete
 *   it is here, and main does not lead to it    a different history: a failure
 *   it is not here at all                       a failure where that is certain
 *                                               (below), otherwise incomplete
 *   a shallow checkout, or a failed read        settles nothing: incomplete
 *
 * It is certain only in a full checkout, neither shallow nor filtered. There, for
 * the town, the records are read from the same main, and each was added on top
 * of the commits it names. For World, main must hold the commit that a later
 * settlement began from. Later means at least a day after the earlier record: a
 * settlement's `decided_at` is when it started, and two runs can overlap. The
 * instants are the records' own, which are signed; a commit's date decides nothing.
 */
function checkMain({ repo, ref, which, records, late, maxBuffer }) {
  const failures = [];
  const incomplete = [];
  const named = namedCommits(records, which, late);
  if (!named.length) return { failures, incomplete };
  const main = `${which === 'town' ? 'the town' : 'World'}'s main (read at ${shortRef(ref)})`;
  const list = gitRead(repo, ['rev-list', ref], maxBuffer);
  if (!list.ok) {
    incomplete.push(`${main} could not be read, so whether it still holds the commits the records name was not checked — ${list.why}`);
    return { failures, incomplete };
  }
  const held = new Set(list.out.split('\n').filter(Boolean));
  const off = named.filter((n) => !held.has(n.sha));
  if (!off.length) return { failures, incomplete };
  const shallow = gitRead(repo, ['rev-parse', '--is-shallow-repository'], maxBuffer);
  const whole = shallow.ok && shallow.out.trim() === 'false';
  const lastBegan = named.reduce((t, n) => (held.has(n.sha) ? Math.max(t, n.began) : t), -Infinity);
  const config = gitRead(repo, ['config', '--list', '--name-only'], maxBuffer);
  const full = whole && config.ok && !/^(extensions\.partialclone|remote\..*\.(promisor|partialclonefilter))$/im.test(config.out);
  const certain = (n) => full && (which === 'town' ? n.public : n.first + DAY_MS <= lastBegan);
  // Two reads for all of them: which are here, and which of those main leads to.
  const types = gitRead(repo, ['cat-file', '--batch-check=%(objecttype)'], maxBuffer, off.map((n) => `${n.sha}\n`).join(''));
  const type = types.ok ? types.out.split('\n') : [];
  const here = off.filter((_, i) => type[i] === 'commit');
  const later = here.length ? gitRead(repo, ['rev-list', '--ancestry-path', '--stdin'], maxBuffer, [`^${ref}`, ...here.map((n) => n.sha), ''].join('\n')) : { ok: true, out: '' };
  const ahead = new Set(later.ok ? later.out.split('\n') : []);
  const found = { split: [], older: [], cut: [], missing: [], unread: [] };
  off.forEach((n, i) => {
    const isHere = type[i] === 'commit';
    const kind = !types.ok || (isHere && !later.ok) ? 'unread'
      : ahead.has(n.sha) ? 'older'
      : !whole ? 'cut'
      : isHere || certain(n) ? 'split' : 'missing';
    found[kind].push(n);
  });
  // One line per kind: the first record and commit, and how many more.
  const name = (xs) => {
    const more = xs.length - 1;
    return `record #${xs[0].seq} names ${which === 'town' ? 'town' : 'World'} commit ${xs[0].sha.slice(0, 8)}${more ? ` (and ${more} more named commit${more > 1 ? 's' : ''}, up to record #${xs.at(-1).seq})` : ''}`;
  };
  const option = which === 'town' ? '--at' : '--world-at';
  if (found.split.length) failures.push(`${name(found.split)}, which is no longer part of ${main}: that main is not the history the records were made from. If this copy came from your own fork, that may be why: check against the town's own main with ${option}. If it still fails, tell us`);
  if (found.older.length) incomplete.push(`${name(found.older)}, which is newer than ${main}: your copy is out of date. Update it and check again; if it says the same, tell us`);
  if (found.cut.length) incomplete.push(`${name(found.cut)}, which could not be looked for in ${main}: your copy is shallow, or git could not say whether it is. Fetch its whole history (git fetch --unshallow) and check again`);
  if (found.missing.length) incomplete.push(`${name(found.missing)}, which is not in your copy, so not in ${main}. Update your copy and check again; if it is still missing from an up-to-date copy, tell us`);
  if (found.unread.length) incomplete.push(`${name(found.unread)}, and git could not say whether it is part of ${main}, so it was not checked`);
  return { failures, incomplete };
}

/**
 * The newest commit that all of <commits> stand on: `{ ok: true, sha }`, or why git couldn't say. Asked a lot at a time, each
 * with the answer so far: git takes these only in the command itself, and on Windows some 800 would be too long for one.
 */
export function commonBase(repo, commits, maxBuffer = GIT_READ_MAX_BUFFER, lot = 100) {
  let sha = null;
  for (let i = 0; i < commits.length; i += lot) {
    const b = gitRead(repo, ['merge-base', '--octopus', ...(sha ? [sha] : []), ...commits.slice(i, i + lot)], maxBuffer);
    if (!b.ok) return b;
    sha = b.out.trim();
  }
  return { ok: true, sha };
}

/**
 * World, between the records: every settlement commit from the first place a
 * record's settlement began to the last that any record names, by World's own
 * history and never by the order of the records.
 *   { unread }                     why it could not be told
 *   { listed: [{ sha, by: [] }]    the records whose range holds it
 *     unlisted: [{ sha, subject, by, at }]   no range holds it. `by` names `at`, the nearest commit that is it or stands on it
 *     late }                       records whose settlement an earlier-placed record began from
 */
function continuity(repo, { settlements, moved, late, maxBuffer }) {
  const from = (r) => r.body.decided.inputs?.world_from;
  const to = (r) => r.body.decided.results?.world_to;
  const ranged = moved.filter((r) => HEX40.test(from(r) ?? ''));
  const names = new Map(); // a commit → the record that names it, one that isn't late before one that is
  for (const r of [...settlements].sort((a, b) => late.has(a) - late.has(b))) {
    for (const sha of [from(r), to(r)]) if (HEX40.test(sha ?? '') && !names.has(sha) && hasCommit(repo, sha)) names.set(sha, r);
  }
  if (!ranged.length || moved.some((r) => !names.has(to(r))) || ranged.some((r) => !names.has(from(r)))) return { unread: 'the settlement records\' World range is not in your --world checkout' };
  const base = commonBase(repo, [...new Set(ranged.map(from))], maxBuffer);
  if (!base.ok) return { unread: `where the records' World ranges begin: ${base.why}` };
  const span = ['--stdin'], tips = [`^${base.sha}`, ...names.keys(), ''].join('\n');
  const order = gitRead(repo, ['rev-list', '--topo-order', ...span], maxBuffer, tips); // newest first: a commit always before what it stands on
  const log = order.ok ? gitRead(repo, ['log', '--format=%H%x09%s', `--grep=^${SETTLEMENT_SUBJECT}`, ...span], maxBuffer, tips) : order;
  if (!log.ok) return { unread: `World's settlement commits: ${log.why}` };
  const place = new Map(order.out.split('\n').filter(Boolean).map((sha, i) => [sha, i]));
  const placeOf = (sha) => place.get(sha) ?? Infinity;

  const lists = new Map();
  for (const r of ranged) {
    const list = gitRead(repo, ['rev-list', to(r), `^${from(r)}`], maxBuffer);
    if (!list.ok) return { unread: `record #${r.body.seq}'s range: ${list.why}` };
    for (const sha of list.out.split('\n').filter(Boolean)) lists.set(sha, [...(lists.get(sha) ?? []), r]);
  }
  const listed = [];
  const unlisted = [];
  for (const line of log.out.split('\n').filter(Boolean)) {
    const [sha, ...subject] = line.split('\t');
    if (lists.has(sha)) { listed.push({ sha, by: lists.get(sha) }); continue; }
    const on = gitRead(repo, ['rev-list', '--ancestry-path', ...span], maxBuffer, [`^${sha}`, ...names.keys(), ''].join('\n'));
    if (!on.ok) return { unread: `what stands on World commit ${sha.slice(0, 8)}: ${on.why}` };
    const at = [sha, ...on.out.split('\n')].filter((x) => names.has(x)).sort((a, b) => placeOf(b) - placeOf(a))[0];
    unlisted.push({ sha, subject: subject.join('\t'), at, by: names.get(at) });
  }

  const after = new Map();
  let newest = null; // of the places where the settlements so far began
  for (const r of ranged) {
    if (newest && placeOf(to(r)) >= placeOf(from(newest)) && gitRead(repo, ['merge-base', '--is-ancestor', to(r), from(newest)], maxBuffer).ok) after.set(r, newest);
    if (!newest || placeOf(from(r)) < placeOf(from(newest))) newest = r;
  }
  return { listed, unlisted, late: after };
}

/**
 * The whole verification, pure over git reads.
 *   { verdict: 'pass' | 'fail' | 'incomplete', failures: [], incomplete: [], known: [], notes: [], count, latest, mains }
 * `known` holds the lines of `incomplete` that are the known gap's, and `notes`
 * what a reader should know that is no gap: neither changes the verdict.
 * `mains` says which main was read in each repo: { which, repo, ref, commit }. The
 * command prints the ref and the commit, never the reader's own path.
 */
export function verifyChain({ repo, at = 'HEAD', publicKeyPem, checkpoint = null, world = null, worldAt = null, knownGap = KNOWN_GAP, maxBuffer = GIT_READ_MAX_BUFFER }) {
  const failures = [];
  const incomplete = [];
  const known = [];
  const notes = [];
  const keyId = keyIdOf(publicKeyPem);
  const atRef = refOf(repo, at);
  const chain = readChain(repo, atRef);
  if (!chain.ok) {
    incomplete.push(`the records at ${at} could not be read, so nothing was checked — ${chain.why}`);
    return { verdict: 'incomplete', failures, incomplete, known, notes, count: 0, latest: null };
  }
  const { records, names } = chain;
  if (!records.length) {
    incomplete.push(`no records under WITNESS/records at ${at}: there is nothing to check`);
    return { verdict: 'incomplete', failures, incomplete, known, notes, count: 0, latest: null };
  }

  // 1–3: links, hashes, key.
  let prev = GENESIS;
  const good = [];
  for (let i = 0; i < records.length; i++) {
    const seq = i + 1;
    const expectedName = `${String(seq).padStart(8, '0')}.json`;
    if (names[i] !== expectedName) {
      failures.push(`record #${seq}: expected file ${expectedName}, found ${names[i]} (a record is missing, extra or misnamed)`);
      break;
    }
    const { record } = records[i];
    const problems = checkRecord(record, { seq, prev, publicKeyPem, keyId });
    if (problems.length) { failures.push(`record #${seq}: ${problems.join('; ')}`); break; }
    good.push(record);
    prev = record.hash;
  }
  if (checkpoint) {
    const r = good[checkpoint.seq - 1];
    if (!r) {
      if (!failures.length) failures.push(`checkpoint #${checkpoint.seq}: this chain has only ${good.length} record(s), so it does not reach your checkpoint`);
    } else if (r.hash !== checkpoint.hash) {
      failures.push(`checkpoint #${checkpoint.seq}: your checkpoint is ${checkpoint.hash.slice(0, 16)}…, this chain has ${r.hash.slice(0, 16)}… — this is not the history you trusted`);
    }
  }
  if (failures.length) return { verdict: 'fail', failures, incomplete, known, notes, count: good.length, latest: good.at(-1) ?? null };

  const late = lateByEvent(good);
  const onlyIt = new Map(); // a late record → the settlement commits that no other record lists

  // 4: the files.
  const worldRepo = world ? resolve(world) : null;
  for (const r of good) {
    const d = r.body.decided;
    for (const a of d.artifacts) {
      const where = a.repo === 'town' ? repo : worldRepo;
      const label = `record #${r.body.seq} ${a.repo}:${a.commit.slice(0, 8)}:${a.path}`;
      if (!where) { incomplete.push(`${label}: a World file, and no --world checkout was given`); continue; }
      if (!hasCommit(where, a.commit)) { incomplete.push(`${label}: that commit is not in your ${a.repo} checkout (fetch it, or the record names bytes nobody published)`); continue; }
      const f = readAt(where, a.commit, a.path);
      if (f.state === 'unreadable') { incomplete.push(`${label}: could not be read, so it was not checked — ${f.why}`); continue; }
      const got = f.state === 'present' ? sha256(f.bytes) : null;
      if (got !== a.sha256) {
        failures.push(`${label}: the record says ${a.sha256 ? a.sha256.slice(0, 16) + '…' : 'absent'}, the commit has ${got ? got.slice(0, 16) + '…' : 'nothing there'}`);
      }
    }
  }

  // 4b: GAPS INSIDE THE CHAIN. A valid chain of records can still leave events
  // out, and a gap is never a pass (Rivet's FIX of 2026-11-06 on POS-907).
  const settlements = good.filter((r) => r.body.decided.kind === 'settlement');
  for (const r of good) {
    const d = r.body.decided;
    if (d.outcome.status === 'incomplete') {
      incomplete.push(`record #${r.body.seq}: ${d.event} (attempt ${d.attempt}) never recorded its outcome — ${d.outcome.why ?? 'no reason given'}`);
      if (knownGap.records.includes(r.hash)) known.push(incomplete.at(-1));
    }
  }
  //   every crossing between the first and the last mail record has a record
  const crossings = new Set(good.filter((r) => r.body.decided.kind === 'mail-crossing')
    .map((r) => Number(/^crossing:(\d+)$/.exec(r.body.decided.event)?.[1])).filter(Number.isSafeInteger));
  if (crossings.size) {
    const lo = Math.min(...crossings);
    const hi = Math.max(...crossings);
    const missing = [];
    for (let n = lo; n <= hi; n++) if (!crossings.has(n)) missing.push(n);
    if (missing.length) incomplete.push(`crossing${missing.length > 1 ? 's' : ''} ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ` (+${missing.length - 20})` : ''} between ${lo} and ${hi} ha${missing.length > 1 ? 've' : 's'} no record: the ferry did not run, or its record is missing`);
  }
  //   a settlement that moved World says what it changed, all of it
  const moved = settlements.filter((r) => {
    const d = r.body.decided;
    return HEX40.test(d.results?.world_to ?? '') && d.results.world_to !== d.inputs?.world_from;
  });
  for (const r of settlements) {
    const d = r.body.decided;
    if (d.outcome.status === 'published' && !HEX40.test(d.results?.world_to ?? '')) {
      incomplete.push(`record #${r.body.seq}: a published settlement that names no world_to`);
    }
  }
  for (const r of moved) {
    const d = r.body.decided;
    const label = `record #${r.body.seq} (${d.event})`;
    if (d.inventory?.complete !== true) {
      incomplete.push(`${label}: its World inventory was not read — ${d.inventory?.why ?? 'the record carries no inventory'}`);
      continue;
    }
    if (!worldRepo) continue; // its World artifacts are already incomplete above
    if (!HEX40.test(d.inputs?.world_from ?? '') || !hasCommit(worldRepo, d.inputs.world_from) || !hasCommit(worldRepo, d.results.world_to)) {
      incomplete.push(`${label}: its World range is not in your --world checkout`);
      continue;
    }
    const diff = gitRead(worldRepo, ['diff', '--name-only', '--no-renames', '-z', d.inputs.world_from, d.results.world_to], maxBuffer);
    if (!diff.ok) {
      incomplete.push(`${label}: the World change could not be read, so its inventory was not measured — ${diff.why}`);
      continue;
    }
    const changed = new Set(diff.out.split('\0').filter(Boolean));
    const bound = new Set(d.artifacts.filter((a) => a.repo === 'world').map((a) => a.path));
    const omitted = [...changed].filter((p) => !bound.has(p));
    const extra = [...bound].filter((p) => !changed.has(p));
    if (omitted.length || extra.length) {
      failures.push(`${label}: its World inventory is not the change it names — ${omitted.length} file(s) changed and not bound${omitted.length ? ` (${omitted.slice(0, 3).join(', ')}…)` : ''}, ${extra.length} bound and not changed`);
    }
  }
  //   no settlement commit on World falls between the records
  if (moved.length) {
    if (!worldRepo) {
      incomplete.push('World continuity unchecked: settlement records name World commits, and no --world checkout was given');
    } else {
      const c = continuity(worldRepo, { settlements, moved, late, maxBuffer });
      if (c.unread) incomplete.push(`World continuity unchecked: ${c.unread}`);
      for (const [r, before] of c.late ?? []) if (!late.has(r)) late.set(r, before);
      for (const u of c.unlisted ?? []) {
        incomplete.push(`World commit ${u.sha.slice(0, 8)} ("${u.subject.slice(0, 60)}") is a settlement's, and no record lists what it changed. It is anchored: record #${u.by.body.seq} names ${u.at === u.sha ? 'it by its id' : `World commit ${u.at.slice(0, 8)}, which stands on it`}, so a change to it, or to anything before it, would still show`);
        if (knownGap.commits.includes(u.sha) && u.by.hash === knownGap.anchor) known.push(incomplete.at(-1));
      }
      for (const { sha, by } of c.listed ?? []) if (by.every((r) => late.has(r))) for (const r of by) onlyIt.set(r, [...(onlyIt.get(r) ?? []), sha]);
    }
  }
  for (const r of good.filter((x) => late.has(x))) {
    const { body: { seq, decided: { event } } } = late.get(r);
    const own = (onlyIt.get(r) ?? []).map((sha) => sha.slice(0, 8));
    notes.push(`record #${r.body.seq} (${r.body.decided.event}) comes late in the chain: record #${seq}, before it, is about something later (${event})${own.length ? `. What World commit${own.length > 1 ? 's' : ''} ${own.join(', ')} changed is listed only there` : ''}`);
  }

  // 5: the ledgers. Each mail record's heads at its own commit, then every
  // head against the newest town tip any mail record names.
  const mails = good.filter((r) => r.body.decided.kind === 'mail-crossing');
  for (const r of mails) {
    const d = r.body.decided;
    const commit = d.results?.town_head;
    if (d.outcome?.status === 'incomplete') continue; // binds no heads, and is already incomplete above
    if (!commit || !hasCommit(repo, commit)) { incomplete.push(`record #${r.body.seq}: its town head ${String(commit).slice(0, 8)} is not in your checkout`); continue; }
    for (const [name, genesis] of [['mail', MAIL_GENESIS], ['stamps', STAMP_GENESIS]]) {
      const head = d.heads?.[name];
      // A record that binds no head is not checked, and an unchecked record is never a pass.
      if (!head) { incomplete.push(`record #${r.body.seq}: binds no ${name} head, so its ${name} ledger was not checked`); continue; }
      const l = ledgerSeals(repo, commit, name);
      if (l.state === 'unreadable') { incomplete.push(`record #${r.body.seq}: its ${name} ledger at ${commit.slice(0, 8)} could not be read, so it was not checked — ${l.why}`); continue; }
      if (head.absent === true) {
        if (l.state !== 'absent') failures.push(`record #${r.body.seq}: says there is no ${name} ledger at ${commit.slice(0, 8)}, and there is one`);
        continue;
      }
      if (l.state === 'absent') { failures.push(`record #${r.body.seq}: binds a ${name} head, but the ${name} ledger is not at ${commit.slice(0, 8)}`); continue; }
      const { seals } = l;
      if (seals.length !== head.lines || sealAt(seals, genesis, head.lines) !== head.seal) {
        failures.push(`record #${r.body.seq}: its ${name} head (${head.lines} lines, ${String(head.seal).slice(0, 12)}…) does not recompute at ${commit.slice(0, 8)} (${seals.length} lines, ${sealAt(seals, genesis, seals.length).slice(0, 12)}…)`);
      }
    }
  }
  const decidedMails = mails.filter((r) => r.body.decided.outcome?.status !== 'incomplete');
  // The newest by the town's history: a record that comes late is not, unless its own commit is the later one.
  const headOf = (r) => r.body.decided.results?.town_head;
  const inOrder = decidedMails.filter((r) => !late.has(r)).at(-1) ?? decidedMails.at(-1);
  const newest = decidedMails.findLast((r) => r === inOrder || !gitRead(repo, ['merge-base', '--is-ancestor', String(headOf(r)), String(headOf(inOrder))], maxBuffer).ok);
  const tip = newest?.body.decided.results?.town_head;
  if (tip && hasCommit(repo, tip)) {
    for (const [name, genesis] of [['mail', MAIL_GENESIS], ['stamps', STAMP_GENESIS]]) {
      const l = ledgerSeals(repo, tip, name);
      if (l.state === 'unreadable') { incomplete.push(`the ${name} ledger at the newest record's commit (#${newest.body.seq}) could not be read, so no earlier ${name} head was checked against it — ${l.why}`); continue; }
      for (const r of decidedMails) {
        const head = r.body.decided.heads?.[name];
        if (!head || head.absent === true) continue; // checked per record above
        if (l.state === 'absent') {
          failures.push(`record #${r.body.seq}: bound a ${name} head, and the newest record's commit (#${newest.body.seq}) has no ${name} ledger at all`);
          continue;
        }
        if (head.lines > l.seals.length || sealAt(l.seals, genesis, head.lines) !== head.seal) {
          failures.push(`record #${r.body.seq}: the ${name} ledger at the newest record's commit (#${newest.body.seq}) no longer begins with the ${head.lines} lines record #${r.body.seq} bound — an earlier line was changed, dropped or reordered`);
        }
      }
    }
  } else if (tip) {
    incomplete.push(`the newest mail record's town head ${tip.slice(0, 8)} is not in your checkout, so no earlier head was checked against it`);
  }

  // 6: main. Every commit a record names is still part of it.
  const mains = [{ which: 'town', repo, ref: atRef }];
  if (worldRepo) {
    const ref = worldAt ? refOf(worldRepo, worldAt) : mainRefOf(worldRepo);
    if (ref) mains.push({ which: 'world', repo: worldRepo, ref });
    else incomplete.push('World\'s main was not found in your --world checkout, so whether it still holds the commits the records name was not checked. Name it with --world-at');
  }
  for (const m of mains) {
    const tipOf = gitRead(m.repo, ['rev-parse', '--verify', '--quiet', `${m.ref}^{commit}`]);
    m.commit = tipOf.ok ? tipOf.out.trim() : null;
    const r = checkMain({ ...m, records: good, late, maxBuffer });
    failures.push(...r.failures);
    incomplete.push(...r.incomplete);
  }

  const verdict = failures.length ? 'fail' : incomplete.length ? 'incomplete' : 'pass';
  return { verdict, failures, incomplete, known, notes, count: good.length, latest: good.at(-1) ?? null, mains };
}

/** The last word on an incomplete check: whether anything stands beside the known gap's own lines. Never a pass. */
export function incompleteWords({ incomplete, known, notes }, { when } = KNOWN_GAP) {
  const rest = incomplete.length - known.length;
  const are = (n) => (n > 1 ? 'are' : 'is');
  if (!rest) return `? INCOMPLETE — only the ${known.length} known line${known.length > 1 ? 's' : ''} above (${when}, WITNESS.md), and nothing else${notes.length ? ` but the note${notes.length > 1 ? 's' : ''}` : ''}. This is not a pass: what that settlement changed is still listed nowhere.`;
  return `? INCOMPLETE — ${incomplete.length} thing(s) above could not be checked, so this is not a pass.${known.length ? ` ${known.length} of them ${are(known.length)} known (${when}, WITNESS.md); ${rest} ${are(rest)} not.` : ''}`;
}

function main(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
  if (!o.key) {
    console.error('witness-verify: --key <pem> is required. Choose the key you trust (the town publishes one at WITNESS/witness-pubkey.pem; trusting it means trusting this checkout). See WITNESS.md.');
    return 2;
  }
  let checkpoint = null;
  if (o.checkpoint) {
    const m = /^(\d+):([0-9a-f]{64})$/.exec(o.checkpoint);
    if (!m) { console.error('witness-verify: --checkpoint is <seq>:<64-hex hash>'); return 2; }
    checkpoint = { seq: Number(m[1]), hash: m[2] };
  }
  const repo = resolve(o.repo ?? '.');
  const pem = readFileSync(o.key, 'utf8');
  const r = verifyChain({ repo, at: o.at ?? 'HEAD', publicKeyPem: pem, checkpoint, world: o.world ?? null, worldAt: o['world-at'] ?? null });

  console.log(`witness chain at ${o.at ?? 'HEAD'}: ${r.count} record(s) checked against key ${keyIdOf(pem)}`);
  for (const m of r.mains ?? []) console.log(`${m.which === 'town' ? "the town's" : "World's"} main was read at ${shortRef(m.ref)}: ${m.commit ?? 'not a commit in your copy'}`);
  const kinds = r.latest ? KINDS.map((k) => `${k}`).join(' + ') : '';
  for (const f of r.failures) console.log(`  ✗ ${f}`);
  for (const i of r.incomplete) console.log(`  ? ${r.known.includes(i) ? '(known) ' : ''}${i}`);
  for (const n of r.notes) console.log(`  · note: ${n}`);
  if (r.verdict === 'pass') {
    console.log(`✓ every record checks: links, hashes, signatures, files and ledgers (${kinds}), and every commit the records name is part of main.`);
  } else if (r.verdict === 'incomplete') {
    console.log(incompleteWords(r));
  } else {
    console.log(`✗ FAILED — ${r.failures.length} check(s) above.`);
  }
  if (r.latest) {
    console.log(`latest record checked: #${r.latest.body.seq} ${r.latest.hash}`);
    console.log('This says nothing about records after it: a chain that checks can still be missing its newest records. Compare that hash with one from elsewhere.');
  }
  return r.verdict === 'pass' ? 0 : r.verdict === 'incomplete' ? 3 : 1;
}

// Entered through a symlink, argv[1] is the link and import.meta.url the
// target: compare real paths, or the check does nothing and exits 0.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return pathToFileURL(process.argv[1]).href === import.meta.url; }
})();

if (isMain) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    console.error(`witness-verify: ${e.message}`);
    process.exitCode = 1;
  }
}
