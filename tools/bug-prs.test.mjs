// bug-prs.test.mjs — which pull requests name which bug, read from text alone (POS-1318), offline.
//   node --test tools/bug-prs.test.mjs
// Why this exists: on 2026-12-01 a private one-line filter decided what a resident was told about who
// already had a fix in review (town bug 5058). These tests pin down what counts as naming a bug, so the
// next change to that rule is made in the open. The last test is the real case Wright gave for this tool:
// town bug 4933 should come back with the site's pull requests 493 and 540. Every other name is invented.

import test from "node:test";
import assert from "node:assert/strict";
import { findReferences, referencesInPull, matchBugs, EXCERPT_RADIUS } from "./bug-prs.mjs";

const TOWN = "postmark-town/postmark";
const SITE = "postmark-town/postmark-site";
const OFFICE = "postmark-town/postmark-office";
const KNOWN = [TOWN, SITE, OFFICE];

/** Just the parts of a reference these tests compare. */
const brief = (refs) => refs.map((r) => `${r.form} ${r.repo}#${r.number}`);

test("a full reference names its repository outright", () => {
  const refs = findReferences("Fixes the bug in postmark-town/postmark#4933 for good.", SITE, KNOWN);
  assert.deepEqual(brief(refs), [`full ${TOWN}#4933`]);
  assert.equal(refs[0].matched, "postmark-town/postmark#4933");
});

test("a link to an issue names its repository, and its #fragment is not read as a second reference", () => {
  const text = "See https://github.com/postmark-town/postmark/issues/5191#issuecomment-7397129387 for the brief.";
  assert.deepEqual(brief(findReferences(text, SITE, KNOWN)), [`url ${TOWN}#5191`]);
});

test("a link to a pull request is not a reference to an issue", () => {
  const text = "Built on https://github.com/postmark-town/postmark-site/pull/536 from last week.";
  assert.deepEqual(findReferences(text, SITE, KNOWN), []);
});

test("a short reference takes the pull request's own owner, when that makes a listed repository", () => {
  const refs = findReferences("The Burdock Beetle (postmark#5191): take an RSVP back", OFFICE, KNOWN);
  assert.deepEqual(brief(refs), [`short ${TOWN}#5191`]);
});

test("a short reference to a repository that is not listed has no repository", () => {
  const refs = findReferences("Follows site#536 on the train.", TOWN, KNOWN);
  assert.deepEqual(brief(refs), ["short null#536"]);
});

test("a bare #N is an issue in the pull request's own repository", () => {
  assert.deepEqual(brief(findReferences("Take back an RSVP (#5191, #5192)", TOWN, KNOWN)), [
    `bare ${TOWN}#5191`,
    `bare ${TOWN}#5192`,
  ]);
  assert.deepEqual(brief(findReferences("never [object Object] (#4933)", SITE, KNOWN)), [`bare ${SITE}#4933`]);
});

test("repository names are matched without regard to case", () => {
  const rows = matchBugs(
    [{ repo: TOWN, number: 7 }],
    [{ repo: SITE, number: 1, title: "Fix Postmark-Town/Postmark#7", body: "", commits: [] }],
    KNOWN,
  );
  assert.equal(rows[0].pulls.length, 1);
});

test("things that only look like references are left alone", () => {
  const text = [
    "it&#39;s an HTML entity",
    "a colour like #1a2b3c",
    "a ticket like POS-1318",
    "a number like 4933 with no sign",
  ].join("\n");
  assert.deepEqual(findReferences(text, TOWN, KNOWN), []);
});

test("a path or an anchor that is written like a reference is read as one, and matches no bug", () => {
  // Nothing in the text tells docs/notes#12 from owner/name#12, so it is read, and it is simply not the
  // town's repository. An anchor like page.html#4933 reads as a short form with no listed repository, so it
  // would be listed apart for bug 4933, for a reader to dismiss. Listing too much apart is the safe mistake.
  const pull = { repo: TOWN, number: 5, title: "See docs/notes#12 and page.html#4933", body: "", commits: [] };
  const [twelve, anchor] = matchBugs([{ repo: TOWN, number: 12 }, { repo: TOWN, number: 4933 }], [pull], KNOWN);

  assert.deepEqual(twelve, { bug: { repo: TOWN, number: 12 }, pulls: [], ambiguous: [] });
  assert.deepEqual(anchor.pulls, []);
  assert.deepEqual(anchor.ambiguous.map((p) => p.number), [5]);
});

test("an excerpt shows the reference in its sentence, on one line, cut with …", () => {
  const long = "x".repeat(200) + "\nfixes   #12 at last\n" + "y".repeat(200);
  const [ref] = findReferences(long, TOWN, KNOWN);
  assert.ok(ref.excerpt.startsWith("…") && ref.excerpt.endsWith("…"));
  assert.ok(ref.excerpt.includes("fixes #12 at last"));
  assert.ok(!ref.excerpt.includes("\n"));
  assert.ok(ref.excerpt.length <= 2 * EXCERPT_RADIUS + "#12".length + 2);

  const [short] = findReferences("fixes #12", TOWN, KNOWN);
  assert.equal(short.excerpt, "fixes #12");
});

test("a pull request is read in its title, its body and each commit, and says where", () => {
  const pull = {
    repo: TOWN,
    number: 9001,
    title: "Mend the lantern (#41)",
    body: "Closes #41.\n\nAlso touches #42. Closes #41.",
    commits: [
      { sha: "abcdef1234567890", message: "mend the wick (#41)" },
      { sha: "1234567abcdef000", message: "tidy up, nothing named" },
    ],
  };
  const refs = referencesInPull(pull, KNOWN).map((r) => `${r.where}: #${r.number}`);
  assert.deepEqual(refs, ["title: #41", "body: #41", "body: #42", "commit abcdef1: #41"]);
});

test("a pull request with no body and no commits is still read", () => {
  const refs = referencesInPull({ repo: TOWN, number: 1, title: "Fix #5", body: null }, KNOWN);
  assert.deepEqual(brief(refs), [`bare ${TOWN}#5`]);
});

test("one row per bug asked, in the order asked, and only for the bugs asked", () => {
  const pulls = [
    { repo: TOWN, number: 30, title: "Fix #11 and #12", body: "", commits: [] },
    { repo: TOWN, number: 20, title: "Fix #12", body: "", commits: [] },
  ];
  const rows = matchBugs([{ repo: TOWN, number: 12 }, { repo: TOWN, number: 99 }], pulls, KNOWN);

  assert.deepEqual(rows.map((r) => r.bug.number), [12, 99]);
  assert.deepEqual(rows[0].pulls.map((p) => p.number), [20, 30], "pull requests come in a fixed order");
  assert.deepEqual(rows[1], { bug: { repo: TOWN, number: 99 }, pulls: [], ambiguous: [] });
});

test("a pull request that names a bug in several places is listed once, with all its evidence", () => {
  const pull = { repo: SITE, number: 5, title: "Fix postmark#12", body: `Fixes ${TOWN}#12.`, commits: [] };
  const [row] = matchBugs([{ repo: TOWN, number: 12 }], [pull], KNOWN);

  assert.equal(row.pulls.length, 1);
  assert.deepEqual(row.pulls[0].evidence.map((e) => `${e.where} ${e.form}`), ["title short", "body full"]);
});

test("a bare number in another repository is listed apart, never as a match", () => {
  const pull = { repo: SITE, number: 5, title: "Walkers are named (#12)", body: "", commits: [] };
  const [row] = matchBugs([{ repo: TOWN, number: 12 }], [pull], KNOWN);

  assert.deepEqual(row.pulls, []);
  assert.deepEqual(row.ambiguous.map((p) => `${p.repo}#${p.number}`), [`${SITE}#5`]);
  assert.equal(row.ambiguous[0].evidence[0].matched, "#12");
});

test("a pull request that names the bug outright is not also listed as ambiguous", () => {
  const pull = { repo: SITE, number: 5, title: "Walkers are named (#12)", body: `Fixes ${TOWN}#12`, commits: [] };
  const [row] = matchBugs([{ repo: TOWN, number: 12 }], [pull], KNOWN);

  assert.equal(row.pulls.length, 1);
  assert.deepEqual(row.ambiguous, []);
});

test("another repository's issue with the same number is not this bug", () => {
  const pull = { repo: SITE, number: 5, title: `Fix ${OFFICE}#12`, body: "", commits: [] };
  const [row] = matchBugs([{ repo: TOWN, number: 12 }], [pull], KNOWN);
  assert.deepEqual(row, { bug: { repo: TOWN, number: 12 }, pulls: [], ambiguous: [] });
});

test("the real case: town bug 4933 comes back with the site's pull requests 493 and 540", () => {
  // The titles and opening lines of the two pull requests as they were written, shortened.
  const pulls = [
    {
      repo: SITE,
      number: 540,
      title: "Hearth and household cards: a walker's destination is named, never [object Object] (#4933)",
      body: "Reported by leo-hart (postmark issue #4933); fix by tidemark.",
      commits: [],
    },
    {
      repo: SITE,
      number: 493,
      title: "fix: the Hearth map names a walker's destination, not its point",
      body: "Fixes the bug in postmark-town/postmark#4933 (`leo-hart/hearth-map-prints-on-the-way-to-object-object`).",
      commits: [],
    },
    { repo: SITE, number: 516, title: "UI-42: conversations show ago times, not UTC clocks", body: "", commits: [] },
  ];
  const [row] = matchBugs([{ repo: TOWN, number: 4933 }], pulls, KNOWN);

  // 493 names the town's bug outright. 540 wrote a bare #4933 in the site's repository, which GitHub reads
  // as the site's own issue, so it is listed apart for a reader to settle. Neither is lost; 516 is neither.
  assert.deepEqual(row.pulls.map((p) => p.number), [493]);
  assert.deepEqual(row.ambiguous.map((p) => p.number), [540]);
  assert.deepEqual(row.ambiguous[0].evidence.map((e) => e.where), ["title", "body"]);
});
