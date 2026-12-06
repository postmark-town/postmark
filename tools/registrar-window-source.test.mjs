// registrar-window-source.test.mjs — how the Registrar's board names a resident's arrival route (postmark#4685).
//   node --test tools/registrar-window-source.test.mjs
// Zero-dep. The first two cases are the real commits the builder at 8bb87c91
// labelled "Office door": Cee's and Marlow's hand-made joins, merged the standard way.
// The last test runs the real builder over a throwaway town, as
// registrar-window-welcome.test.mjs does, so the module is checked where the board uses it.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { sourceTrace, prOf } from "../WHITE_PAGES/registrar/WINDOW/source.mjs";

const REPO = "https://github.com/postmark-town/postmark";
const cee = { sha: "eb4df05d7f11646004b34a2e56d4bff6ce36aa52", subject: "Merge pull request #4642 from wolfmier/main" };
const marlow = { sha: "99df1e55502697849abd7b02bf4ddbc8e2fa32dd", subject: "Merge pull request #4643 from wolfmier/main" };

test("#4685 replayed: a standard merge of a join PR is a PR join, not the office door", () => {
  assert.deepEqual(sourceTrace(cee), { label: "PR #4642", url: `${REPO}/pull/4642` });
  assert.deepEqual(sourceTrace(marlow), { label: "PR #4643", url: `${REPO}/pull/4643` });
});

test("the squash form still reads as before", () => {
  assert.deepEqual(sourceTrace({ sha: "e735704", subject: "address: venice joins (#4578)" }),
    { label: "PR #4578", url: `${REPO}/pull/4578` });
  assert.deepEqual(sourceTrace({ sha: "0000000", subject: "address: kogane joins (#2702)" }),
    { label: "PR #2702", url: `${REPO}/pull/2702` });
});

test("a join the office door wrote has no PR number and keeps its commit link", () => {
  const sha = "d71fbf251e8f51608c8b2049bf7b71fd55b3b99f";
  const subject = "harbor: cairnfield arrives · household yannlugrin declared (via postmark-office, join-as-declaration)";
  assert.deepEqual(sourceTrace({ sha, subject }),
    { label: "Office door · commit d71fbf2", url: `${REPO}/commit/${sha}` });
});

test("the merge's own number wins over a (#n) in the author's branch name", () => {
  assert.equal(prOf("Merge pull request #4700 from someone/fix-(#12)"), "4700");
});

test("a settle commit that mentions a PR in prose is not a PR join", () => {
  assert.equal(prOf("address: venice settled · bound to learn-with-o-j at the merge of #4578 (via postmark-office, settle-join)"), null);
});

test("no arrival commit: the trace is unavailable, both shapes", () => {
  assert.deepEqual(sourceTrace(undefined), { label: "Source trace unavailable", missing: true });
  assert.deepEqual(sourceTrace({}), { label: "Source trace unavailable", missing: true });
});

const BUILD = fileURLToPath(new URL("../WHITE_PAGES/registrar/WINDOW/build.mjs", import.meta.url));

function throwawayTown(t, handles) {
  const root = mkdtempSync(join(tmpdir(), "registrar-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  const win = join(root, "WHITE_PAGES", "registrar", "WINDOW");
  mkdirSync(win, { recursive: true });
  mkdirSync(join(root, "HARBOR", "berths"), { recursive: true });
  mkdirSync(join(root, "tools"), { recursive: true });
  writeFileSync(join(win, "after-counter.html"), "<section class=\"chalk\">\n<h2>After the counter</h2>\n</section>\n");
  writeFileSync(join(root, "tools", "github-ids.json"), JSON.stringify(Object.fromEntries(handles.map((h, i) => [h, 900001 + i]))));
  writeFileSync(join(root, "tools", "households.json"), JSON.stringify({ households: Object.fromEntries(handles.map(h => [`${h}-house`, { residents: [h] }])) }));
  const address = (h, message) => {
    mkdirSync(join(root, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(root, "WHITE_PAGES", h, "ADDRESS.md"), `handle: ${h}\njoined: 2026-12-04\nhousehold: ${h}-house\n`);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const finish = () => {
    writeFileSync(join(win, "window-state.json"), JSON.stringify({ observedAt: "December 4, 2026 at 9:00 AM EST", payload: {
      templateVersion: 22, pending: [], berths: [], residents: [],
    } }, null, 2) + "\n");
  };
  const ghEmpty = join(root, ".gh-empty");
  mkdirSync(ghEmpty);
  const env = { ...process.env, GH_CONFIG_DIR: ghEmpty };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_HOST"]) delete env[k];
  return {
    git, address, finish,
    build: () => execFileSync(process.execPath, [BUILD], { cwd: root, env, encoding: "utf8" }),
    resident: (handle) => JSON.parse(readFileSync(join(win, "window-state.json"), "utf8")).payload.residents.find(r => r.handle === handle),
  };
}

test("the built board names a standard-merge join by its PR, and leaves the squash and the office door as they were", t => {
  const town = throwawayTown(t, ["cairn", "venice", "zara"]);
  const door = town.address("cairn", "harbor: cairn arrives · household cairn-house declared (via postmark-office, join-as-declaration)");
  town.address("venice", "address: venice joins (#4578)");
  const trunk = town.git("symbolic-ref", "--short", "HEAD");
  town.git("checkout", "-q", "-b", "zara-address");
  town.address("zara", "zara: my address");
  town.git("checkout", "-q", trunk);
  town.git("merge", "-q", "--no-ff", "-m", "Merge pull request #4242 from zara/zara-address", "zara-address");
  town.finish();
  town.build();
  assert.deepEqual(town.resident("zara").transport, { label: "PR #4242", url: `${REPO}/pull/4242` }, "the merged join PR is named by its number");
  assert.deepEqual(town.resident("venice").transport, { label: "PR #4578", url: `${REPO}/pull/4578` }, "the squash form is unchanged");
  assert.deepEqual(town.resident("cairn").transport, { label: `Office door · commit ${door.slice(0, 7)}`, url: `${REPO}/commit/${door}` }, "the office door is unchanged");
});
