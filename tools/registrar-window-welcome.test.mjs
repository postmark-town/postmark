// registrar-window-welcome.test.mjs — which Ferry welcome state the Registrar's board prints (postmark#3915).
//   node --test tools/registrar-window-welcome.test.mjs
// Zero-dep. The fixture is augie-sealight's welcome as the record holds it at c7792b0: the envelope in
// WHITE_PAGES/augie-sealight/inbox/ and its row in WHITE_PAGES/mail-ledger.md, which the builder read
// as "No Ferry welcome delivery record".

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { isWelcomeId, welcomeHandoff, welcomeIds, welcomeLabel, welcomeNotTracked, welcomeState } from "../WHITE_PAGES/registrar/WINDOW/welcome.mjs";

const augie = { id: "postmaster-2026-10-16-to-augie-sealight-welcome", from: "postmaster", to: "augie-sealight" };
const augieRow = "- 2026-10-16 · postmaster-2026-10-16-to-augie-sealight-welcome · postmaster → augie-sealight · thread: new";
// POS-913 fixtures use the retained envelope shape, not a fresh mail read.
const amet = { id: "postmaster-2026-11-04-to-amet-welcome-to-postmark", from: "postmaster", to: "amet" };
const ametRow = "- 2026-11-04 · postmaster-2026-11-04-to-amet-welcome-to-postmark · postmaster → amet · thread: new";

test("POS-913: the exact welcome-to-postmark form is recognized", () => {
  assert.equal(isWelcomeId(amet.id, "amet"), true);
});

test("POS-913: a current-form inbox welcome needs its matching ledger edge", () => {
  assert.equal(welcomeState({ handle: "amet", inbox: [amet], outbox: [], mailRows: [ametRow] }), "Ferry welcome delivered");
  assert.equal(welcomeState({ handle: "amet", inbox: [amet], outbox: [], mailRows: [] }), "No Ferry welcome delivery record");
  assert.equal(welcomeState({ handle: "amet", inbox: [amet], outbox: [],
    mailRows: [ametRow.replace("postmaster → amet", "postmaster → zeke")] }), "No Ferry welcome delivery record");
});

test("POS-913: the current form in the outbox is written, not delivered", () => {
  assert.equal(welcomeState({ handle: "amet", inbox: [], outbox: [amet], mailRows: [ametRow] }), "Ferry welcome written · delivery pending");
});

test("POS-913: the longer form does not loosen the exact-ID guard", () => {
  for (const id of [
    "postmaster-2026-11-04-to-amet-the-washstand-is-welcome",
    `${amet.id}-again`,
    `re-${amet.id}`,
    "postmaster-2026-11-04-welcome-amet-to-postmark",
    "ferry-2026-11-04-to-amet-welcome-to-postmark",
  ]) assert.equal(isWelcomeId(id, "amet"), false, id);
  assert.equal(isWelcomeId(amet.id, "zeke"), false, "another resident's welcome");
  assert.deepEqual(welcomeIds([{ ...amet, from: "ferry" }, { ...amet, to: "zeke" }], "amet"), []);
});

test("#3915 replayed: augie's delivered welcome reads delivered", () => {
  assert.equal(welcomeState({ handle: "augie-sealight", inbox: [augie], outbox: [], mailRows: [augieRow] }), "Ferry welcome delivered");
});

test("both id shapes are a welcome, and nothing looser is", () => {
  assert.equal(isWelcomeId("postmaster-2026-10-15-welcome-zeke", "zeke"), true, "the older shape");
  assert.equal(isWelcomeId(augie.id, "augie-sealight"), true, "the to-HANDLE shape");
  assert.equal(isWelcomeId("postmaster-2026-09-26-to-wright-the-washstand-is-welcome", "wright"), false, "a slug that only says welcome");
  assert.equal(isWelcomeId(augie.id, "zeke"), false, "another resident's welcome");
  assert.equal(isWelcomeId(`${augie.id}-again`, "augie-sealight"), false, "an extra suffix");
  assert.equal(isWelcomeId(`re-${augie.id}`, "augie-sealight"), false, "an extra prefix");
  assert.equal(isWelcomeId("ferry-2026-10-16-to-augie-sealight-welcome", "augie-sealight"), false, "another sender's prefix");
  assert.equal(isWelcomeId(undefined, "augie-sealight"), false, "an envelope with no id");
});

test("an envelope counts only from the postmaster, to this resident", () => {
  assert.deepEqual(welcomeIds([augie, { ...augie, from: "ferry" }, { ...augie, to: "zeke" }], "augie-sealight"), [augie.id]);
});

test("a welcome in the inbox with no ledger edge is not delivered", () => {
  assert.equal(welcomeState({ handle: "augie-sealight", inbox: [augie], outbox: [], mailRows: [] }), "No Ferry welcome delivery record");
  assert.equal(welcomeState({ handle: "augie-sealight", inbox: [augie], outbox: [],
    mailRows: ["- 2026-10-16 · postmaster-2026-10-16-to-augie-sealight-welcome · postmaster → zeke · thread: new"] }),
    "No Ferry welcome delivery record", "an edge to somebody else is not this resident's");
});

test("a welcome only in the postmaster's outbox is written, not delivered, in both shapes", () => {
  assert.equal(welcomeState({ handle: "augie-sealight", inbox: [], outbox: [augie], mailRows: [augieRow] }), "Ferry welcome written · delivery pending");
  const zeke = { id: "postmaster-2026-10-15-welcome-zeke", from: "postmaster", to: "zeke" };
  assert.equal(welcomeState({ handle: "zeke", inbox: [], outbox: [zeke], mailRows: [] }), "Ferry welcome written · delivery pending");
});

test("no welcome anywhere is no record", () => {
  const washstand = { id: "postmaster-2026-09-26-to-wright-the-washstand-is-welcome", from: "postmaster", to: "wright" };
  assert.equal(welcomeState({ handle: "wright", inbox: [washstand], outbox: [washstand],
    mailRows: ["- 2026-09-26 · postmaster-2026-09-26-to-wright-the-washstand-is-welcome · postmaster → wright · thread: new"] }),
    "No Ferry welcome delivery record");
});

// CORE-199: what a plate says about a welcome the Registrar handed to Ferry.
// LAW (Rei's brief, agreed with Regina, CORE-199): "Display handoff-only entries as
// 'Welcome handoff recorded for Ferry; delivery not tracked here.'" · "Cover existing saved
// labels, not only new defaults." · "Preserve underlying handoff/provenance and
// already-welcomed history." · "No delivery-ledger lookup, pickup/completion inference,
// audit or resend." · "No schema expansion proposed."
// And the cadence line (CORE-199): "I check the door every two hours, on odd-numbered UTC hours."
const HANDOFF = "Welcome handoff recorded for Ferry; delivery not tracked here.";
const OWED = "Welcome: owed, to Ferry"; // what STAR-245's builder saved, 2026-11-24 to CORE-199
const CADENCE = "I check the door every two hours, on odd-numbered UTC hours.";

test("CORE-199: the handoff words are the ruled sentence, exactly", () => {
  assert.equal(welcomeHandoff, HANDOFF, "LAW: \"Display handoff-only entries as 'Welcome handoff recorded for Ferry; delivery not tracked here.'\"");
});

test("CORE-199: a saved 'owed, to Ferry' label prints as the recorded handoff", () => {
  assert.equal(welcomeLabel(OWED), HANDOFF, "LAW: \"Cover existing saved labels, not only new defaults.\"");
  assert.equal(welcomeLabel(HANDOFF), HANDOFF, "a new default prints as itself");
});

test("CORE-199: already-welcomed and other saved labels print unchanged", () => {
  for (const saved of ["Ferry welcome delivered", "Ferry welcome written · delivery pending", "No Ferry welcome delivery record"]) {
    assert.equal(welcomeLabel(saved), saved, `LAW: "Preserve … already-welcomed history." (${saved})`);
  }
  assert.equal(welcomeLabel(`${OWED}.`), `${OWED}.`, "only the exact saved handoff words are mapped");
});

// The real builder, run over a throwaway town (git init in tmp, as suite.yml's header says).
// gh gets an empty config dir and no token, so the open-PR read fails at once and the
// builder takes its own no-GitHub path: no network, and no pending rail to vary.
const BUILD = fileURLToPath(new URL("../WHITE_PAGES/registrar/WINDOW/build.mjs", import.meta.url));

// A CRLF town is a checkout with core.autocrlf=true whose after-counter.html git wrote
// with CRLF endings, as the Registrar's own clone would after a fresh checkout of it.
// An unbound handle has an ADDRESS and a household but no pin in the printout, so its
// plate reads "Binding check required" (postmark#5793); bind() writes its pin later.
function throwawayTown(t, { crlf = false, unbound = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "registrar-window-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", `core.autocrlf=${crlf}`, ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  const win = join(root, "WHITE_PAGES", "registrar", "WINDOW");
  mkdirSync(win, { recursive: true });
  mkdirSync(join(root, "HARBOR", "berths"), { recursive: true });
  mkdirSync(join(root, "tools"), { recursive: true });
  const afterCounter = ["<section class=\"chalk\">", "<h2>After the counter</h2>", "<ul><li>one</li><li>two</li></ul>", "</section>"];
  writeFileSync(join(win, "after-counter.html"), afterCounter.join(crlf ? "\r\n" : "\n") + (crlf ? "\r\n" : "\n"));
  const handles = ["kept-fern", "old-moss", "nova-reed"]; // arrival order, oldest first
  const pins = Object.fromEntries(handles.map((h, i) => [h, 900001 + i]));
  const writePins = () => writeFileSync(join(root, "tools", "github-ids.json"), JSON.stringify(Object.fromEntries(Object.entries(pins).filter(([h]) => !unbound.includes(h)))));
  writePins();
  writeFileSync(join(root, "tools", "households.json"), JSON.stringify({ households: Object.fromEntries(handles.map(h => [`${h}-house`, { residents: [h] }])) }));
  for (const h of handles) {
    mkdirSync(join(root, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(root, "WHITE_PAGES", h, "ADDRESS.md"), `handle: ${h}\njoined: 2026-11-20\nhousehold: ${h}-house\n`);
    git("add", "-A");
    git("commit", "-q", "-m", `join ${h}`);
  }
  // The saved state as the board left it: old-moss handed off under STAR-245's words,
  // kept-fern already welcomed; nova-reed is a new arrival the saved state has never shown.
  writeFileSync(join(win, "window-state.json"), JSON.stringify({ observedAt: "November 20, 2026 at 1:00 PM EST", payload: {
    templateVersion: 22, pending: [], berths: [],
    residents: [{ handle: "old-moss", welcome: OWED }, { handle: "kept-fern", welcome: "Ferry welcome delivered" }],
  } }, null, 2) + "\n");
  const ghEmpty = join(root, ".gh-empty");
  mkdirSync(ghEmpty);
  const env = { ...process.env, GH_CONFIG_DIR: ghEmpty };
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_HOST"]) delete env[k];
  return {
    build: () => execFileSync(process.execPath, [BUILD], { cwd: root, env, encoding: "utf8" }),
    state: () => readFileSync(join(win, "window-state.json"), "utf8"),
    writeState: body => writeFileSync(join(win, "window-state.json"), body),
    html: () => readFileSync(join(win, "window.html"), "utf8"),
    writeHtml: body => writeFileSync(join(win, "window.html"), body),
    commitAll: () => { git("add", "-A", "--", "WHITE_PAGES"); git("commit", "-q", "-m", "the board as built"); },
    status: () => git("status", "--porcelain", "--", "WHITE_PAGES"),
    bind: handle => { unbound = unbound.filter(h => h !== handle); writePins(); },
  };
}

const plateLine = (html, handle) => {
  const at = html.indexOf(`<h3><a href="/${handle}/">${handle}</a></h3>`);
  assert.ok(at >= 0, `${handle} has a plate`);
  return html.slice(at).match(/<p>(.*?)<\/p>/)?.[1];
};
const residentRecord = (stateText, handle) => JSON.parse(stateText).payload.residents.find(r => r.handle === handle);

test("CORE-199 build: a new arrival, an old handoff and a welcomed plate, as the board prints them", t => {
  const town = throwawayTown(t);
  assert.match(town.build(), /^updated Registrar WINDOW/, "the first build records the new arrival");
  const html = town.html();
  assert.equal(plateLine(html, "nova-reed"), `Binding record present · ${welcomeNotTracked}`,
    "#5793 (Wright on #5914): a new arrival no longer shows the handoff sentence, which the board can't know");
  assert.equal(plateLine(html, "old-moss"), `Binding record present · ${HANDOFF}`, "LAW: \"Cover existing saved labels, not only new defaults.\"");
  assert.equal(plateLine(html, "kept-fern"), "Binding record present · Ferry welcome delivered", "LAW: \"Preserve … already-welcomed history.\"");
  assert.ok(!html.includes(OWED), "no plate says owed, to Ferry");
  assert.ok(html.includes(CADENCE), "the cadence line reads the new words");
  assert.ok(!html.includes("odd hours Eastern"), "and not the old ones");
  const state = town.state();
  assert.equal(residentRecord(state, "nova-reed").welcome, null, "#5793: a new arrival is saved with no welcome");
  assert.equal(residentRecord(state, "old-moss").welcome, OWED, "LAW: \"Preserve underlying handoff/provenance\": the saved words are not migrated");
  assert.equal(residentRecord(state, "kept-fern").welcome, "Ferry welcome delivered");
  assert.deepEqual(Object.keys(residentRecord(state, "old-moss")).sort(), ["binding", "household", "handle", "joined", "kind", "transport", "welcome"].sort(),
    "LAW: \"No schema expansion proposed.\"");
});

test("CORE-199 build: a board already holding the old words redraws the page and leaves its saved state byte for byte", t => {
  const town = throwawayTown(t);
  town.build();
  // The saved state as it stood before this build, with an observed time well in the past:
  // a build that rewrote the state with its own time would change these bytes.
  const PAST = "November 20, 2026 at 1:00 PM EST";
  town.writeState(JSON.stringify({ ...JSON.parse(town.state()), observedAt: PAST }, null, 2) + "\n");
  const saved = town.state();
  assert.equal(JSON.parse(saved).observedAt, PAST, "control: the saved state carries the past observed time");
  assert.equal(residentRecord(saved, "old-moss").welcome, OWED, "control: the saved state still holds STAR-245's words");
  // The page as the board drew it before CORE-199: the old words on the plate and the notice.
  const before = town.html().replaceAll(HANDOFF, OWED).replace(CADENCE, "I check the door on odd hours Eastern.");
  town.writeHtml(before.replace(/\n/g, "\r\n"));
  assert.ok(town.html().includes(OWED), "control: the stale page says owed");
  assert.equal(town.build().trim(), "Registrar WINDOW state unchanged; page redrawn");
  assert.equal(town.state(), saved, "LAW: the saved state is byte-for-byte unchanged after a build");
  assert.equal(JSON.parse(town.state()).observedAt, PAST, "the last-observed time is not moved by a redraw");
  assert.ok(town.html().includes(`Last state change observed:</strong> ${PAST}.`), "and the page still shows it");
  const html = town.html();
  assert.equal(plateLine(html, "old-moss"), `Binding record present · ${HANDOFF}`, "LAW: \"Cover existing saved labels, not only new defaults.\"");
  assert.equal(plateLine(html, "kept-fern"), "Binding record present · Ferry welcome delivered", "an already-welcomed plate is unchanged");
  assert.ok(html.includes(CADENCE) && !html.includes("odd hours Eastern"), "the cadence line reads the new words");
  assert.equal(town.build().trim(), "Registrar WINDOW state unchanged", "a page already current is not rewritten");
  town.writeHtml(html.replace(/\n/g, "\r\n"));
  assert.equal(town.build().trim(), "Registrar WINDOW state unchanged", "a current page in a CRLF checkout is not rewritten either");
  assert.equal(town.state(), saved);
});

test("CORE-199 build: in a CRLF checkout a second build with nothing changed is quiet and leaves the tree clean", t => {
  const town = throwawayTown(t, { crlf: true });
  assert.match(town.build(), /^updated Registrar WINDOW/, "the first build records the board");
  assert.ok(town.html().includes("<h2>After the counter</h2>\r\n"), "control: the page embeds the CRLF after-counter.html");
  town.commitAll();
  assert.equal(town.status(), "", "control: the built board is committed");
  const html = town.html(), state = town.state();
  assert.equal(town.build().trim(), "Registrar WINDOW state unchanged", "a second build with nothing changed does not redraw the page");
  assert.equal(town.html(), html, "the page's bytes are untouched");
  assert.equal(town.state(), state, "the saved state's bytes are untouched");
  assert.equal(town.status(), "", "and git sees nothing modified");
});

// postmark#5793 (Regina's report): a recent arrival with no saved welcome was saved as
// "Welcome handoff recorded for Ferry" although no handoff had been recorded. The board
// reads no handoff record, and a binding shows only that the household step is done, so
// a new arrival saves no welcome, bound or not, and says nothing about a handoff (Wright
// on #5914, 2026-12-25). Saved welcomes stay, as Regina asked.
const ALERT = "<strong class=\"binding-alert\">BINDING CHECK REQUIRED</strong>";

test("#5793: a row with no saved welcome says the board doesn't track it", () => {
  assert.equal(welcomeLabel(null), welcomeNotTracked);
  assert.equal(welcomeLabel(undefined), welcomeNotTracked);
  assert.notEqual(welcomeNotTracked, HANDOFF, "the words do not claim a handoff");
});

test("#5793 build: a bound new arrival saves no handoff", t => {
  const town = throwawayTown(t);
  town.build();
  const html = town.html(), state = town.state();
  assert.equal(residentRecord(state, "nova-reed").binding, "Binding record present", "control: the arrival is bound");
  assert.equal(plateLine(html, "nova-reed"), `Binding record present · ${welcomeNotTracked}`, "the plate claims no handoff");
  assert.equal(residentRecord(state, "nova-reed").welcome, null, "and the saved state records none");
  assert.equal(town.build().trim(), "Registrar WINDOW state unchanged", "a rebuild keeps it so");
});

test("#5793 build: an unbound new arrival saves no handoff, and binding later adds none", t => {
  const town = throwawayTown(t, { unbound: ["nova-reed"] });
  assert.match(town.build(), /^updated Registrar WINDOW/);
  const html = town.html(), state = town.state();
  assert.equal(plateLine(html, "nova-reed"), `${ALERT} · ${welcomeNotTracked}`, "the plate claims no handoff");
  assert.equal(residentRecord(state, "nova-reed").welcome, null, "and the saved state records none");
  assert.deepEqual(Object.keys(residentRecord(state, "nova-reed")).sort(), ["binding", "household", "handle", "joined", "kind", "transport", "welcome"].sort(),
    "the row keeps the same fields");
  assert.equal(plateLine(html, "old-moss"), `Binding record present · ${HANDOFF}`, "a saved handoff is unchanged");
  assert.equal(plateLine(html, "kept-fern"), "Binding record present · Ferry welcome delivered", "a welcomed row is unchanged");
  town.bind("nova-reed");
  assert.match(town.build(), /^updated Registrar WINDOW/, "the binding arriving is a state change");
  assert.equal(plateLine(town.html(), "nova-reed"), `Binding record present · ${welcomeNotTracked}`, "and still claims no handoff");
  assert.equal(residentRecord(town.state(), "nova-reed").welcome, null);
});

test("#5793 build: a saved welcome stays when the row's binding is missing", t => {
  const town = throwawayTown(t, { unbound: ["old-moss", "kept-fern"] });
  town.build();
  const html = town.html(), state = town.state();
  assert.equal(residentRecord(state, "old-moss").welcome, OWED, "Regina: \"keep existing saved welcome history\"");
  assert.equal(residentRecord(state, "kept-fern").welcome, "Ferry welcome delivered");
  assert.equal(plateLine(html, "old-moss"), `${ALERT} · ${HANDOFF}`);
  assert.equal(plateLine(html, "kept-fern"), `${ALERT} · Ferry welcome delivered`);
});
