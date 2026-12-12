// The Registrar's board names each resident's source from the commit that first added
// their ADDRESS on the first-parent line. A merge that only joins two histories, with the
// address already in its second parent, is not where the address arrived (2026-12-04:
// claude-riverbend read as e02467b, a closeout merge, instead of its admission c4c6a18).
// These run the real builder over a throwaway town, as registrar-window-welcome.test.mjs does.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = fileURLToPath(new URL("../WHITE_PAGES/registrar/WINDOW/build.mjs", import.meta.url));

function throwawayTown(t, handles) {
  const root = mkdtempSync(join(tmpdir(), "registrar-arrival-"));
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
  const join_ = (h, message) => {
    mkdirSync(join(root, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(root, "WHITE_PAGES", h, "ADDRESS.md"), `handle: ${h}\njoined: 2026-12-03\nhousehold: ${h}-house\n`);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const note = (message) => {
    mkdirSync(join(root, "MEEPS", "postmaster"), { recursive: true });
    writeFileSync(join(root, "MEEPS", "postmaster", "daily.md"), `${message}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const finish = () => {
    writeFileSync(join(win, "window-state.json"), JSON.stringify({ observedAt: "December 4, 2026 at 1:00 AM EST", payload: {
      templateVersion: 22, pending: [], berths: [], residents: [],
    } }, null, 2) + "\n");
  };
  const ghEmpty = join(root, ".gh-empty");
  mkdirSync(ghEmpty);
  const env = { ...process.env, GH_CONFIG_DIR: ghEmpty };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_HOST"]) delete env[k];
  return {
    git, join_, note, finish,
    build: () => execFileSync(process.execPath, [BUILD], { cwd: root, env, encoding: "utf8" }),
    resident: (handle) => JSON.parse(readFileSync(join(win, "window-state.json"), "utf8")).payload.residents.find(r => r.handle === handle),
  };
}

test("a closeout merge whose first parent lacks the address does not become the arrival's source", t => {
  const town = throwawayTown(t, ["kept-fern", "nova-reed"]);
  town.join_("kept-fern", "address: kept-fern joins");
  const trunk = town.git("symbolic-ref", "--short", "HEAD");
  town.git("branch", "closeout");                                     // a round opens on the town as it was
  const admission = town.join_("nova-reed", "address: nova-reed joins"); // the town moves on: nova-reed is admitted
  town.git("checkout", "-q", "closeout");
  town.note("postmaster: closeout record");                           // the round's own work, without nova-reed
  town.git("merge", "-q", "--no-ff", "-m", "postmaster: preserve current source with closeout", trunk);
  const merge = town.git("rev-parse", "HEAD");
  assert.equal(town.git("rev-parse", "HEAD^2"), admission, "the fixture: the admission is the merge's second parent");
  town.finish();
  town.build();
  const nova = town.resident("nova-reed");
  assert.ok(nova, "nova-reed has a plate");
  assert.equal(nova.transport.url, `https://github.com/postmark-town/postmark/commit/${admission}`, "the source is the admission commit");
  assert.equal(nova.transport.label, `Office door · commit ${admission.slice(0, 7)}`);
  assert.ok(!JSON.stringify(nova).includes(merge), "the closeout merge is named nowhere on the plate");
  assert.equal(town.resident("kept-fern").transport.label.startsWith("Office door"), true, "an ordinary arrival is unchanged");
});

test("a join PR's merge stays the arrival's source, whatever its label reads", t => {
  const town = throwawayTown(t, ["kept-fern", "zara"]);
  town.join_("kept-fern", "address: kept-fern joins");
  const trunk = town.git("symbolic-ref", "--short", "HEAD");
  town.git("checkout", "-q", "-b", "zara-address");
  town.join_("zara", "zara: my address");
  town.git("checkout", "-q", trunk);
  town.git("merge", "-q", "--no-ff", "-m", "Merge pull request #4242 from zara/zara-address", "zara-address");
  const merge = town.git("rev-parse", "HEAD");
  town.finish();
  town.build();
  const zara = town.resident("zara");
  assert.ok(zara, "zara has a plate");
  assert.ok(zara.transport.url.includes("4242") || zara.transport.url.endsWith(merge),
    "the PR merge is still the source (its label is #4685's to settle, not this change's)");
});
