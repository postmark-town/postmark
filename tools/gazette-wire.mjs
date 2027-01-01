#!/usr/bin/env node
// gazette-wire.mjs — THE WIRE: one read-only notebook file per mail crossing (POS-1323; Darko 2026-12-02, "Yes, set up a one-week trial", "UAT, one folder opened", "Ferry's line").
//
//   node tools/gazette-wire.mjs --crossing N --out DIR --api URL --town PATH --reader PATH [--town-ref REF] [--world PATH]
//                               [--town-slug OWNER/REPO] [--world-slug OWNER/REPO] [--print]
//
// It reads only what anyone can read without a key: the public API (anonymous GETs under --api) and public Git repositories (local clones of the town, and optionally the
// world, that the operator keeps fetched). It holds no credential, inherits no service's environment beyond the process's own, runs no write against any repository or
// service, and writes exactly one file: DIR/N.json, never over an existing one (a retry preserves the first file). The present Daily and the ferry are untouched.
// tools/lib/gazette-wire.mjs is the composer; tools/gazette-wire.md says what the file holds and what the operator supplies.
//
// OPERATOR INPUTS (nothing is guessed or defaulted but the ref):
//   --crossing   the mail crossing number the file is for (the town clock: 12h crossings since 2026-06-12; tools/crossings.mjs)
//   --out        the directory the file is written into (the folder the test site serves as /gazette-trial/wire/)
//   --api        the public API's base URL, anonymous reads only (e.g. https://postmark.town/api)
//   --town       a full-history Git clone of the public town repository, fetched up to the crossing's delivery commit; read-only here
//   --reader     a checkout of the town AT the pinned commit READER_PIN, clean: the Postmaster's immutable reader (MEEPS/postmaster/tools/read-crossing.mjs) and the code it imports
//   --town-ref   the ref in --town whose first-parent history is searched for the delivery commits (default origin/main); its resolved SHA is recorded in the file
//   --world      (optional) a full clone of the public world repository with its settlement/S<n> tags, fetched (branch and tags) before EACH run; a window is complete only when
//                the clone is shown to reach past the interval, else marks/spark are partial or unavailable, never zero; without it they say unavailable
//
// WHY --reader IS A CHECKOUT AND NOT A DOWNLOAD: the reader exists on town main only, and a mutable-main fetch would let the wire's mail change under it. The binding is explicit
// instead: the checkout's HEAD must be the pinned commit and its tracked files unmodified, or the run stops before reading anything.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeWire, READER_PIN, READER_REL, PARTS } from './lib/gazette-wire.mjs';

const USAGE = `Usage: node tools/gazette-wire.mjs --crossing N --out DIR --api URL --town PATH --reader PATH
         [--town-ref REF] [--world PATH] [--town-slug OWNER/REPO] [--world-slug OWNER/REPO] [--print]

One read-only notebook file per mail crossing: DIR/N.json. Keyless: anonymous public API reads and public Git repositories only. Never overwrites an existing file.
--reader must be a clean checkout of the town at ${READER_PIN}. See tools/gazette-wire.md.
`;

const FLAGS = new Map([
  ['--crossing', 'crossing'], ['--out', 'out'], ['--api', 'api'], ['--town', 'town'], ['--reader', 'reader'],
  ['--town-ref', 'townRef'], ['--world', 'world'], ['--town-slug', 'townSlug'], ['--world-slug', 'worldSlug'],
]);

export function parseArgs(argv) {
  const o = { townRef: 'origin/main', townSlug: 'postmark-town/postmark', worldSlug: 'postmark-town/postmark-world', print: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--print') { o.print = true; continue; }
    if (a === '--help' || a === '-h') { o.help = true; continue; }
    const key = FLAGS.get(a);
    if (!key) throw new Error(`unknown argument: ${a}`);
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
    o[key] = argv[++i];
  }
  if (o.help) return o;
  for (const need of ['crossing', 'out', 'api', 'town', 'reader']) if (!o[need]) throw new Error(`--${need === 'townRef' ? 'town-ref' : need} is required`);
  if (!/^[1-9]\d*$/.test(o.crossing)) throw new Error('--crossing must be a whole number from 1');
  o.crossing = Number(o.crossing);
  if (!/^https?:\/\/[^\s/]+/.test(o.api)) throw new Error('--api must be an http(s) base URL');
  if (!/^[\w.-]+\/[\w.-]+$/.test(o.townSlug) || !/^[\w.-]+\/[\w.-]+$/.test(o.worldSlug)) throw new Error('a repository slug is OWNER/REPO');
  return o;
}

/** git with no inherited GIT_* selectors, no lazy fetch (a missing object fails, never fetches), no optional locks, no write command in this file. */
export function git(repo, args, { binary = false, maxBuffer = 256 * 1024 * 1024 } = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  env.GIT_NO_LAZY_FETCH = '1';
  const r = spawnSync('git', ['--no-optional-locks', '-C', repo, ...args], { encoding: binary ? undefined : 'utf8', maxBuffer, timeout: 120000, env, windowsHide: true });
  return { status: r.status, stdout: r.stdout, stderr: String(r.stderr ?? '').trim(), error: r.error };
}
const must = (repo, args, opts) => {
  const r = git(repo, args, opts);
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed${r.stderr ? `: ${r.stderr.split('\n')[0]}` : r.error ? `: ${r.error.message}` : ''}`);
  return r.stdout;
};
const lines = (s) => s.split('\n').filter(Boolean);

/** A settlement's own commit, under either title it has carried (CORE-361): the retired sweep's "settlement: sweep …" and, since 13 December, the Office printout's
 *  "settlement: S<n> printout — …" (Office world2/tools/settlement-printout.mjs § printoutMessage). Any other "settlement:" commit (the household registry) is not one. */
const SETTLEMENT_COMMIT = /^settlement: (?:sweep |S[1-9]\d* printout(?: |$))/;

/** A read-only view of one local Git repository, in the shape the composer's readers take. */
export function gitRepo(repo) {
  return {
    resolve: (ref) => must(repo, ['rev-parse', '--verify', `${ref}^{commit}`]).trim(),
    log: async (head, path) => lines(must(repo, ['rev-list', '--first-parent', head, '--', path])),
    show: async (commit, path) => {
      if (git(repo, ['cat-file', '-e', `${commit}:${path}`]).status !== 0) return null;
      return must(repo, ['show', `${commit}:${path}`]);
    },
    list: async (commit, dir) => lines(must(repo, ['ls-tree', '--name-only', commit, `${dir}/`])),
    diff: async (a, b, dir, filter) => must(repo, ['diff', '--name-only', '-z', `--diff-filter=${filter}`, a, b, '--', dir]).split('\0').filter(Boolean),
    tags: async () => lines(must(repo, ['for-each-ref', '--format=%(refname:short)%09%(creatordate:unix)%09%(*objectname)%09%(objectname)', 'refs/tags/settlement/']))
      .map((l) => { const [tag, unix, peeled, own] = l.split('\t'); return { tag, instant: Number(unix) * 1000, commit: peeled || own }; })
      .filter((t) => Number.isFinite(t.instant) && /^[0-9a-f]{40}$/.test(t.commit)),
    head: async () => { const [commit, ct] = must(repo, ['log', '-1', '--format=%H%x09%ct', 'HEAD']).trim().split('\t'); return { commit, instant: Number(ct) * 1000 }; },
    settlementCommits: async (head, sinceMs, untilMs) => lines(must(repo, ['log', '--first-parent', '--format=%H%x09%ct%x09%s', head, '--since', String(Math.floor(sinceMs / 1000)), '--until', String(Math.ceil(untilMs / 1000))]))
      .map((l) => { const [commit, ct, ...subject] = l.split('\t'); return { commit, instant: Number(ct) * 1000, subject: subject.join('\t') }; })
      .filter((c) => c.instant > sinceMs && c.instant <= untilMs && SETTLEMENT_COMMIT.test(c.subject)).map((c) => c.commit),
    sparks: async (commit) => {
      const r = git(repo, ['grep', '-l', '-e', '^kind: spark', commit, '--', 'WORLD/marks']);
      if (r.status === 1) return [];
      if (r.status !== 0) return null;
      return lines(r.stdout).map((l) => l.slice(commit.length + 1)).filter((p) => /\/mark\.md$/.test(p));
    },
  };
}

/** The reader checkout must BE the pinned commit, with tracked files unmodified, before anything is read. */
export function verifyReader(reader) {
  const head = must(reader, ['rev-parse', 'HEAD']).trim();
  if (head !== READER_PIN) throw new Error(`--reader is at ${head}, not the pinned ${READER_PIN}: check out the pin (the reader is immutable code, never mutable main)`);
  if (must(reader, ['status', '--porcelain', '--untracked-files=no']).trim()) throw new Error('--reader has modified tracked files: it must be the pinned commit exactly');
  if (!existsSync(join(reader, READER_REL))) throw new Error(`--reader holds no ${READER_REL}`);
  return head;
}

/** The anonymous public API: GET only, no credentials, a redirect (a sign-in gate) is an error, never followed. */
export function publicHttp(api) {
  const base = api.replace(/\/+$/, '');
  return async (path) => {
    const res = await fetch(`${base}${path}`, { method: 'GET', redirect: 'manual', headers: { accept: 'application/json', 'user-agent': 'postmark-gazette-wire/1' }, signal: AbortSignal.timeout(30000) });
    if (res.status >= 300 && res.status < 400) throw new Error(`GET ${path} was redirected (${res.status}); the wire reads only what is public without a sign-in`);
    if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
    try { return await res.json(); } catch { throw new Error(`GET ${path} answered something that is not JSON`); }
  };
}

/** The Postmaster's immutable reader, run from the pinned checkout over the town repository, read-only, no network. */
export function runReader({ reader, town }) {
  return ({ after, through }) => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
    const r = spawnSync(process.execPath, [join(reader, READER_REL), '--repo', town, '--after', after, '--through', through], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: 300000, env, windowsHide: true });
    if (r.error || r.status !== 0) throw new Error(`the reader failed: ${String(r.stderr || r.error?.message || 'no output').trim().split('\n')[0]}`);
    return JSON.parse(r.stdout);
  };
}

/** Write DIR/N.json, never over an existing one. Returns 'written' or 'preserved'. A hard link makes "exists" an atomic answer, not a check-then-write. */
export function writeNoClobber(dir, crossing, text) {
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, `${crossing}.json`);
  const tmp = join(dir, `.${crossing}.json.tmp-${process.pid}`);
  writeFileSync(tmp, text, { flag: 'wx' });
  try { linkSync(tmp, dest); return 'written'; }
  catch (e) { if (e.code === 'EEXIST') return 'preserved'; throw e; }
  finally { try { unlinkSync(tmp); } catch { /* the temp is ours alone */ } }
}

export async function run(argv, { out = process.stdout, err = process.stderr } = {}) {
  const o = parseArgs(argv);
  if (o.help) { out.write(USAGE); return 0; }
  const dest = join(resolve(o.out), `${o.crossing}.json`);
  // A retry preserves the first file and reads nothing at all: a crossing's artifact is written once.
  if (!o.print && existsSync(dest)) { err.write(`gazette-wire: crossing ${o.crossing}: preserved ${dest} (already written; nothing was read)\n`); return 0; }
  const town = resolve(o.town), reader = resolve(o.reader);
  const readerCommit = verifyReader(reader);
  const townRepo = gitRepo(town);
  const townHead = townRepo.resolve(o.townRef);
  const worldRepo = o.world ? gitRepo(resolve(o.world)) : null;
  const wire = await composeWire({
    crossing: o.crossing,
    readers: { now: () => Date.now(), http: publicHttp(o.api), town: townRepo, readCrossing: runReader({ reader, town }), ...(worldRepo ? { world: worldRepo } : {}) },
    cfg: { api: o.api, townSlug: o.townSlug, worldSlug: o.worldSlug, townHead, readerCommit, worldHead: worldRepo ? worldRepo.resolve('HEAD') : null },
  });
  const text = `${JSON.stringify(wire, null, 2)}\n`;
  const gaps = PARTS.filter((k) => wire.parts[k].precision === 'unavailable' || wire.parts[k].coverage === 'unavailable');
  if (o.print) { out.write(text); return 0; }
  const how = writeNoClobber(resolve(o.out), o.crossing, text);
  err.write(`gazette-wire: crossing ${o.crossing}: ${how} ${join(resolve(o.out), `${o.crossing}.json`)}${gaps.length ? ` (unavailable: ${gaps.join(', ')})` : ''}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`gazette-wire: ${e.message}\n`); process.exitCode = 1; });
}
