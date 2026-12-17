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

// `houses` replaces the registry's households (each handle in its own unnamed `<handle>-house` by default); `said(h)` is the text of
// h's ADDRESS `household:` line (its default house's key by default). `registry` also writes the same document as a --registry file.
function throwawayTown(t, handles, { houses = null, said = (h) => `${h}-house` } = {}) {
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
  const pins = Object.fromEntries(handles.map((h, i) => [h, 900001 + i]));
  const writeHouses = (h) => writeFileSync(join(root, "tools", "households.json"), JSON.stringify({ households: h }));
  writeHouses(houses ?? Object.fromEntries(handles.map(h => [`${h}-house`, { residents: [h] }])));
  const join_ = (h, message) => {
    mkdirSync(join(root, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(root, "WHITE_PAGES", h, "ADDRESS.md"), `handle: ${h}\njoined: 2026-12-03\nhousehold: ${said(h)}\n`);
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
  // the address's own `household:` line rewritten in place, as a resident's edit lands
  const rewordAddress = (h, text, message) => {
    writeFileSync(join(root, "WHITE_PAGES", h, "ADDRESS.md"), `handle: ${h}\njoined: 2026-12-03\nhousehold: ${text}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  // the store's registry, handed to the builder as the office hands it (--registry <file>, tools/registry-source.mjs)
  const registryFile = (h) => {
    const path = join(root, "registry.json");
    writeFileSync(path, JSON.stringify({ households: h, pins }));
    return path;
  };
  return {
    git, join_, note, finish, writeHouses, rewordAddress, registryFile,
    build: (...args) => execFileSync(process.execPath, [BUILD, ...args], { cwd: root, env, encoding: "utf8" }),
    resident: (handle) => JSON.parse(readFileSync(join(win, "window-state.json"), "utf8")).payload.residents.find(r => r.handle === handle),
    plate: (handle) => {
      const html = readFileSync(join(win, "window.html"), "utf8");
      const at = html.indexOf(`<h3><a href="/${handle}/">${handle}</a></h3>`);
      assert.ok(at >= 0, `${handle} has a plate`);
      return html.slice(html.lastIndexOf("<article class=\"plate\">", at), html.indexOf("</article>", at));
    },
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

// ── CORE-301: the household is the record's, by its key, with the record's name ──────────────────────────────────────────────────
// The Registrar's own `household:` line changed (Lunanoir → The Tower) and the board read it as another household, though the
// registry's record of her house did not move. The board keys a household by the record that lists the resident and shows the name
// that record holds; the address line decides neither. Invented towns: two named houses, and one resident no record lists.
const HOUSES = () => ({
  "tidepool": { name: "Tidepool", residents: ["mako"] },
  "harbour-house": { name: "Harbour House", residents: ["nori"] },
});

test("CORE-301 · the plate names the household the registry lists the resident under, by its key and its record's name, whatever the address line says", t => {
  // mako's address names the OTHER house, by its name: neither its identity nor its label
  const town = throwawayTown(t, ["mako", "nori"], { houses: HOUSES(), said: () => "Harbour House" });
  town.join_("nori", "address: nori joins");
  town.join_("mako", "address: mako joins");
  town.finish();
  town.build();
  assert.deepEqual(town.resident("mako").household, { key: "tidepool", name: "Tidepool" }, "the saved payload: the record's key and the record's name");
  assert.deepEqual(town.resident("nori").household, { key: "harbour-house", name: "Harbour House" });
  assert.match(town.plate("mako"), /<p class="house">Tidepool<\/p>/, "the plate shows the record's name");
  assert.doesNotMatch(town.plate("mako"), /Harbour House/, "and never the address's words");
  assert.equal(town.resident("mako").binding, "Binding record present", "membership still binds, from the same record");
});

test("CORE-301 · a changed address line leaves the household and its name; a changed record name changes only the label", t => {
  const town = throwawayTown(t, ["mako", "nori"], { houses: HOUSES(), said: (h) => (h === "mako" ? "Lunanoir" : "Harbour House") });
  town.join_("nori", "address: nori joins");
  town.join_("mako", "address: mako joins");
  town.finish();
  town.build();
  const first = town.resident("mako");
  assert.deepEqual(first.household, { key: "tidepool", name: "Tidepool" });
  // the Registrar's own edit: the address line says another name, the record is as it was
  town.rewordAddress("mako", "The Tower", "mako: my house's name");
  town.build();
  assert.deepEqual(town.resident("mako"), first, "the plate's whole record is unchanged: same household, same name, same kind and binding");
  assert.match(town.plate("mako"), /<p class="house">Tidepool<\/p>/);
  assert.doesNotMatch(town.plate("mako"), /The Tower|Lunanoir/, "neither address wording shows");
  // the record's own name amended (CORE-300's road): the label follows, the key does not move
  const renamed = HOUSES(); renamed.tidepool.name = "The Tower";
  town.writeHouses(renamed);
  town.build();
  assert.deepEqual(town.resident("mako").household, { key: "tidepool", name: "The Tower" }, "the same household, by its key, under its record's new name");
  assert.match(town.plate("mako"), /<p class="house">The Tower<\/p>/);
});

test("CORE-301 · a resident no record lists is unplaced, said plainly, even when the address names an existing household", t => {
  const houses = HOUSES();
  const town = throwawayTown(t, ["mako", "loose"], { houses, said: (h) => (h === "loose" ? "tidepool" : "Tidepool") });
  town.join_("mako", "address: mako joins");
  town.join_("loose", "address: loose joins");
  town.finish();
  town.build();
  assert.equal(town.resident("loose").household, null, "no record lists loose: unplaced, not a household made from address text");
  assert.match(town.plate("loose"), /<p class="house unplaced">Not yet placed in a household<\/p>/);
  assert.doesNotMatch(town.plate("loose"), /Tidepool|tidepool/, "the address's named household is not shown as loose's");
  assert.equal(town.resident("loose").binding, "Binding check required", "and its binding still asks for the check, as before");
});

test("CORE-301 · the store's registry (--registry) is read the same way: key and record name, address text ignored", t => {
  const town = throwawayTown(t, ["mako", "nori"], { houses: { "tidepool": { residents: ["mako"] } }, said: () => "Harbour House" });
  town.join_("nori", "address: nori joins");
  town.join_("mako", "address: mako joins");
  town.finish();
  // the printout says no names; the store's document is the record, and it names both houses
  town.build("--registry", town.registryFile(HOUSES()));
  assert.deepEqual(town.resident("mako").household, { key: "tidepool", name: "Tidepool" });
  assert.deepEqual(town.resident("nori").household, { key: "harbour-house", name: "Harbour House" });
  assert.match(town.plate("nori"), /<p class="house">Harbour House<\/p>/);
});

test("CORE-301 · a record with no name is labelled by its key, and a name is escaped as text", t => {
  const town = throwawayTown(t, ["mako", "nori"], { houses: { "tidepool": { residents: ["mako"] }, "harbour-house": { name: "<b>Harbour</b> & \"House\"", residents: ["nori"] } } });
  town.join_("nori", "address: nori joins");
  town.join_("mako", "address: mako joins");
  town.finish();
  town.build();
  assert.deepEqual(town.resident("mako").household, { key: "tidepool", name: null }, "no recorded name: null, never the key");
  assert.match(town.plate("mako"), /<p class="house">tidepool<\/p>/);
  assert.match(town.plate("nori"), /<p class="house">&lt;b&gt;Harbour&lt;\/b&gt; &amp; &quot;House&quot;<\/p>/, "escaped, never markup");
});
