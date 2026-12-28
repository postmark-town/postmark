// rename-handle.test.mjs — the town's rename entry hands the call to the Office and writes nothing itself (POS-1909).
//
// THE FALSIFIER: any path that writes a printout or a page, makes or swaps a
// plan, hides a refusal, retries, or gives the caller something the Office did
// not (an environment, a binding, a power). Every case below runs the real
// tools/rename-handle.mjs as a child process against a STAND-IN for the Office's
// tools/rename-resident.mjs: a small script, written fresh per case, that records
// the argv and environment it was given and answers with a scripted stdout,
// stderr and exit status. Nothing here reaches an Office, a store or a pen, and
// the children run with a stripped environment (PATH and one marker), never the
// test runner's own.

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { officeCall } from "./rename-handle.mjs";

const TOOL = join(dirname(fileURLToPath(import.meta.url)), "rename-handle.mjs");
const ENV = Object.freeze({ PATH: process.env.PATH ?? "", RENAME_TEST_MARK: "the-caller's-own" });
const PLAN_A = "a".repeat(64), PLAN_B = "b".repeat(64), PLAN_R = "c".repeat(64);
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A stand-in Office CLI that plays `plays` in order (the last one repeats), recording every call. */
function office(plays) {
  const dir = mkdtempSync(join(tmpdir(), "rename-handle-office-"));
  dirs.push(dir);
  mkdirSync(join(dir, "tools"));
  writeFileSync(join(dir, "plays.json"), JSON.stringify(plays));
  const cli = join(dir, "tools", "rename-resident.mjs");
  writeFileSync(cli, `
import { appendFileSync, readFileSync, existsSync } from "node:fs";
const root = ${JSON.stringify(dir)};
const log = root + "/calls.jsonl";
appendFileSync(log, JSON.stringify({ argv: process.argv.slice(2), env: process.env }) + "\\n");
const n = readFileSync(log, "utf8").trim().split("\\n").length;
const plays = JSON.parse(readFileSync(root + "/plays.json", "utf8"));
const p = plays[Math.min(n, plays.length) - 1];
if (p.stdout) process.stdout.write(p.stdout);
if (p.stderr) process.stderr.write(p.stderr);
process.exit(p.status);
`);
  const calls = () => existsSync(join(dir, "calls.jsonl"))
    ? readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { dir, cli, calls };
}

const run = (args, { cwd = tmpdir() } = {}) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd, env: { ...ENV }, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

const plan = (over = {}) => ({ act: "rename-resident", from: "the-quill", to: "wanderer", date: "2026-12-27", resume: false,
  store: { pins: {}, household: { slug: "inv-house" } }, holds: { kept: { "acts.say": 3 }, unread: [] }, ...over });
const dryJson = (id, over) => JSON.stringify({ dry_run: true, plan_id: id, plan: plan(over), commit: null }) + "\n";
const refusedJson = (code, defect, detail) => JSON.stringify({ refused: { code, defect, detail } }) + "\n";
const refusedWords = (defect, detail) => `rename-resident: REFUSED — ${defect}${detail ? ` (${detail})` : ""}\n`;

test("the dry run: the Office's tool gets exactly --from and --to (and --json), and its answer comes back byte for byte", () => {
  const o = office([{ stdout: dryJson(PLAN_A), status: 0 }]);
  const r = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--json"]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, dryJson(PLAN_A), "the plan and its id, as the Office printed them");
  assert.equal(r.stderr, "");
  assert.deepEqual(o.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer", "--json"]]);

  const words = office([{ stdout: `DRY RUN — nothing written.\nplan: ${PLAN_A}\n`, status: 0 }]);
  const w = run(["--office-cli", words.cli, "--from", "the-quill", "--to", "wanderer"]);
  assert.equal(w.stdout, `DRY RUN — nothing written.\nplan: ${PLAN_A}\n`, "without --json, the Office's words");
  assert.deepEqual(words.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer"]]);
});

test("the real run: exactly --apply --plan <the id the caller gave>, once, and never a plan of the tool's own", () => {
  // the stand-in would print PLAN_B if asked for a dry run; the tool must not ask, and must not use it
  const o = office([{ stdout: JSON.stringify({ dry_run: false, plan_id: PLAN_A, plan: plan(), commit: "abc123" }) + "\n", status: 0 }]);
  const r = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A, "--json"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /"dry_run":false/);
  assert.deepEqual(o.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A, "--json"]]);
  // the flags may come in any order; what reaches the Office is the same call
  const o2 = office([{ stdout: "RENAMED.\n", status: 0 }]);
  run(["--plan", PLAN_B, "--apply", "--to", "wanderer", "--office-cli", o2.cli, "--from", "the-quill"]);
  assert.deepEqual(o2.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_B]]);
});

test("an --apply without --plan, or a --plan without --apply, refuses and runs nothing", () => {
  const o = office([{ stdout: dryJson(PLAN_A), status: 0 }]);
  const noPlan = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply"]);
  assert.equal(noPlan.status, 2);
  assert.match(noPlan.stderr, /--apply runs one plan: pass --plan <id>, the id the dry run printed\. Nothing ran\./);
  const noApply = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--plan", PLAN_A]);
  assert.equal(noApply.status, 2);
  assert.match(noApply.stderr, /without --apply there is nothing to run it/);
  const emptyPlan = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan"]);
  assert.equal(emptyPlan.status, 2);
  assert.deepEqual(o.calls(), [], "the Office's tool was never started: no dry run was made to fill the gap");
  assert.equal(noPlan.stdout + noApply.stdout + emptyPlan.stdout, "");
});

test("a refusal in JSON and in words, a trip with no JSON at all, and a usage error keep the Office's stdout, stderr and status", () => {
  const taken = office([{ stdout: refusedJson(409, "\"wanderer\" is taken", "a pin already holds it"),
    stderr: refusedWords("\"wanderer\" is taken", "a pin already holds it"), status: 1 }]);
  const t = run(["--office-cli", taken.cli, "--from", "the-quill", "--to", "wanderer", "--json"]);
  assert.deepEqual(t, { status: 1, stdout: refusedJson(409, "\"wanderer\" is taken", "a pin already holds it"),
    stderr: refusedWords("\"wanderer\" is taken", "a pin already holds it") });

  const tripped = office([{ stderr: "rename-resident: tripped — Error: connect ECONNREFUSED 127.0.0.1:5432\n", status: 1 }]);
  const k = run(["--office-cli", tripped.cli, "--from", "the-quill", "--to", "wanderer", "--json"]);
  assert.deepEqual(k, { status: 1, stdout: "", stderr: "rename-resident: tripped — Error: connect ECONNREFUSED 127.0.0.1:5432\n" },
    "no JSON is invented for a trip, and it is not read as success");

  const usage = office([{ stderr: "rename-resident: --from <old> --to <new> are required\n", status: 2 }]);
  assert.equal(run(["--office-cli", usage.cli, "--from", "x", "--to", "y"]).status, 2);

  const odd = office([{ stdout: "something\n", status: 7 }]);
  assert.equal(run(["--office-cli", odd.cli, "--from", "x", "--to", "y"]).status, 7, "any status, not flattened");
});

test("an Office tool that isn't there refuses; no --office-cli, a relative path or a directory runs nothing", () => {
  const o = office([{ stdout: dryJson(PLAN_A), status: 0 }]);
  const missing = run(["--office-cli", join(o.dir, "tools", "no-such.mjs"), "--from", "the-quill", "--to", "wanderer"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /REFUSED — the Office's tool is not at .*no-such\.mjs\. Nothing ran\./);
  const dir = run(["--office-cli", join(o.dir, "tools"), "--from", "the-quill", "--to", "wanderer"]);
  assert.equal(dir.status, 1);
  const none = run(["--from", "the-quill", "--to", "wanderer"]);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--office-cli is required/);
  const relative = run(["--office-cli", "tools/rename-resident.mjs", "--from", "the-quill", "--to", "wanderer"], { cwd: o.dir });
  assert.equal(relative.status, 2, "a relative path is not followed, even where it would resolve");
  assert.match(relative.stderr, /takes an absolute path/);
  assert.deepEqual(o.calls(), []);
});

test("the old modes are refused by name, and so is anything else the tool does not take", () => {
  const o = office([{ stdout: dryJson(PLAN_A), status: 0 }]);
  for (const [args, said] of [
    [["--check"], /--check was this tool's own money-gate replay/],
    [["--office-cli", o.cli, "--from", "a", "--to", "b", "--repo", "/tmp"], /--repo named a checkout this tool wrote into/],
    [["--office-cli", o.cli, "--from", "a", "--to", "b", "--force"], /unknown argument "--force"/],
    [["--office-cli", o.cli, "--from", "a", "--from", "c", "--to", "b"], /--from is given twice/],
    [["--office-cli", o.cli, "--from", "--to", "b"], /--from takes a value/],
  ]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, said);
  }
  assert.deepEqual(o.calls(), []);
});

test("a stale plan: PLAN_CHANGED comes back as the Office said it, once; no fresh dry run, no second apply", () => {
  const o = office([
    { stdout: refusedJson(409, "the plan changed since the dry run", "run the dry run again"),
      stderr: refusedWords("the plan changed since the dry run", "run the dry run again"), status: 1 },
    { stdout: dryJson(PLAN_B), status: 0 }, // a dry run the tool must NOT take
  ]);
  const r = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A, "--json"]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, refusedJson(409, "the plan changed since the dry run", "run the dry run again"));
  assert.deepEqual(o.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A, "--json"]]);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(PLAN_B), "the newer plan was never fetched, let alone applied");
});

test("a publication that couldn't land: its refusal passes once; the next dry run's resume plan publishes only by its own id", () => {
  const notLanded = { stdout: refusedJson(503, "the push could not land", "the store is renamed and the town is not: run the dry run again, and --apply its plan to publish"),
    stderr: refusedWords("the push could not land", "the store is renamed and the town is not: run the dry run again, and --apply its plan to publish"), status: 1 };
  const o = office([notLanded]);
  const first = run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A, "--json"]);
  assert.equal(first.status, 1);
  assert.match(first.stdout, /"code":503/);
  assert.match(first.stderr, /the store is renamed and the town is not/);
  assert.equal(o.calls().length, 1, "no retry of the push, and no publication on its own");

  const resume = office([{ stdout: dryJson(PLAN_R, { resume: true, store: null }), status: 0 }]);
  const dry = run(["--office-cli", resume.cli, "--from", "the-quill", "--to", "wanderer", "--json"]);
  assert.equal(JSON.parse(dry.stdout).plan.resume, true);
  assert.equal(JSON.parse(dry.stdout).plan.store, null, "the publication alone");
  const publish = office([{ stdout: JSON.stringify({ dry_run: false, plan_id: PLAN_R, plan: plan({ resume: true, store: null }), commit: "def456" }) + "\n", status: 0 }]);
  const p = run(["--office-cli", publish.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_R, "--json"]);
  assert.equal(p.status, 0);
  assert.deepEqual(publish.calls().map((c) => c.argv), [["--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_R, "--json"]]);
});

test("it writes nothing: no printout, no page and no git, whatever the Office answers", () => {
  const repo = mkdtempSync(join(tmpdir(), "rename-handle-town-"));
  dirs.push(repo);
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: { ...ENV, GIT_CONFIG_NOSYSTEM: "1", HOME: repo } });
  git("init", "-q");
  mkdirSync(join(repo, "tools"));
  mkdirSync(join(repo, "WHITE_PAGES", "the-quill"), { recursive: true });
  const pins = JSON.stringify({ "the-quill": { login: "inv-gh", id: 900001909 } }, null, 2) + "\n";
  writeFileSync(join(repo, "tools", "github-ids.json"), pins);
  writeFileSync(join(repo, "WHITE_PAGES", "the-quill", "ADDRESS.md"), "---\nhandle: the-quill\n---\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "fixture");
  const head = git("rev-parse", "HEAD");
  for (const plays of [[{ stdout: dryJson(PLAN_A), status: 0 }], [{ stdout: "RENAMED.\ncommit: abc\n", status: 0 }],
    [{ stderr: refusedWords("refused"), status: 1 }]]) {
    const o = office(plays);
    run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer"], { cwd: repo });
    run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--apply", "--plan", PLAN_A], { cwd: repo });
  }
  run(["--check"], { cwd: repo });
  assert.equal(git("status", "--porcelain"), "", "nothing staged, changed or left behind");
  assert.equal(git("rev-parse", "HEAD"), head, "no commit, no reset");
  assert.equal(readFileSync(join(repo, "tools", "github-ids.json"), "utf8"), pins, "the printout is the drain's alone");
  assert.ok(existsSync(join(repo, "WHITE_PAGES", "the-quill", "ADDRESS.md")) && !existsSync(join(repo, "WHITE_PAGES", "wanderer")), "no page moved");
  // and nothing in the tool could: its only imports are a child process and two reads
  const imports = readFileSync(TOOL, "utf8").split("\n").filter((l) => /^import /.test(l));
  assert.deepEqual(imports, [
    'import { spawnSync } from "node:child_process";',
    'import { existsSync, statSync } from "node:fs";',
    'import { isAbsolute } from "node:path";',
  ]);
});

test("the caller's environment reaches the Office's tool as it is: the town's entry adds none and binds nothing", () => {
  const o = office([{ stdout: dryJson(PLAN_A), status: 0 }]);
  run(["--office-cli", o.cli, "--from", "the-quill", "--to", "wanderer", "--json"]);
  const [call] = o.calls();
  assert.deepEqual(Object.keys(call.env).sort(), Object.keys(ENV).sort(), "no PG*, TOWN_*, key or token appears that the caller didn't have");
  assert.equal(call.env.RENAME_TEST_MARK, "the-caller's-own");
});

test("officeCall: the one call it composes, and each refusal's code", () => {
  const o = office([{ status: 0 }]);
  assert.deepEqual(officeCall(["--office-cli", o.cli, "--from", "a", "--to", "b"]), { cli: o.cli, args: ["--from", "a", "--to", "b"] });
  assert.deepEqual(officeCall(["--json", "--office-cli", o.cli, "--to", "b", "--plan", PLAN_A, "--from", "a", "--apply"]),
    { cli: o.cli, args: ["--from", "a", "--to", "b", "--apply", "--plan", PLAN_A, "--json"] });
  assert.equal(officeCall(["--office-cli", o.cli, "--from", "a"]).code, 2);
  assert.equal(officeCall(["--office-cli", join(o.dir, "gone.mjs"), "--from", "a", "--to", "b"]).code, 1);
  assert.equal(officeCall(["--repo", "x"]).code, 2);
});
