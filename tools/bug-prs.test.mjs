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

test("a link is read however it is written: no https, www, capitals, or /pull/ where /issues/ was meant", () => {
  // A repository numbers its issues and its pull requests in one sequence, and GitHub sends /pull/4933
  // to the issue when 4933 is an issue. So the number names the same thing under either word.
  for (const link of [
    "github.com/postmark-town/postmark/issues/4933",
    "https://www.github.com/postmark-town/postmark/issues/4933",
    "https://GitHub.com/Postmark-Town/Postmark/issues/4933",
    "https://github.com/postmark-town/postmark/pull/4933",
    "http://github.com/postmark-town/postmark/issues/4933#issuecomment-1",
  ]) {
    const rows = matchBugs([{ repo: TOWN, number: 4933 }], [{ repo: SITE, number: 1, title: "", body: `Fixes ${link}.`, commits: [] }], KNOWN);
    assert.deepEqual(rows[0].pulls.map((p) => p.evidence[0].form), ["url"], link);
  }
});

test("another host that only ends in github.com is not GitHub", () => {
  const text = "https://api.github.com/repos/postmark-town/postmark/issues/5 and https://notgithub.com/a/b/issues/5";
  assert.deepEqual(findReferences(text, TOWN, KNOWN), []);
});

test("markdown italics around a reference do not hide it", () => {
  // The underscore counts as a letter to a pattern, and "_Fixes #4933_" was read as nothing at all.
  assert.deepEqual(brief(findReferences("_Fixes #4933_", TOWN, KNOWN)), [`bare ${TOWN}#4933`]);
  assert.deepEqual(brief(findReferences("__#4933__", TOWN, KNOWN)), [`bare ${TOWN}#4933`]);
  assert.deepEqual(brief(findReferences("_postmark-town/postmark#4933_", SITE, KNOWN)), [`full ${TOWN}#4933`]);
  assert.deepEqual(brief(findReferences("_postmark#4933_", SITE, KNOWN)), [`short ${TOWN}#4933`]);
});

test("GH-4933 is a bare reference, as GitHub reads it", () => {
  const refs = findReferences("Fixes GH-4933, and gh-12 too. Not POS-1318, high-5 or ugh-7.", SITE, KNOWN);
  assert.deepEqual(brief(refs), [`bare ${SITE}#4933`, `bare ${SITE}#12`]);
  assert.equal(refs[0].matched, "GH-4933");
});

test("in a markdown link to an issue, the target is the reference and the link's text is not read", () => {
  // Written in the town's repository, the text "#12" alone would be the town's 12. The link says the site's.
  const refs = findReferences("See [#12](https://github.com/postmark-town/postmark-site/issues/12) and [the brief](<https://github.com/postmark-town/postmark/issues/7#issuecomment-1>), then #8.", TOWN, KNOWN);
  assert.deepEqual(brief(refs), [`url ${SITE}#12`, `url ${TOWN}#7`, `bare ${TOWN}#8`]);
  assert.equal(refs[0].matched, "https://github.com/postmark-town/postmark-site/issues/12");
  // a markdown link to somewhere else leaves its text to be read as usual
  assert.deepEqual(brief(findReferences("[#12](https://example.com/twelve)", TOWN, KNOWN)), [`bare ${TOWN}#12`]);
});

test("a markdown link with a title is still read by its target alone, never also by its text", () => {
  // Written in the town's repository: the text "#12" read on its own would make the town's bug 12 a match.
  // The middle three hold their own delimiter behind a backslash, which markdown allows inside a title.
  // The last four end in a backslash, plain or doubled, and GitHub still reads each as a title.
  for (const title of [
    '"details"',
    "'details'",
    "(details)",
    String.raw`"the \"guest\" view"`,
    String.raw`'the \'guest\' view'`,
    String.raw`(the \(guest\) view)`,
    String.raw`"a\"`,
    String.raw`'a\'`,
    String.raw`"C:\dir\"`,
    String.raw`"a\\"`,
  ]) {
    const text = `See [#12](https://github.com/postmark-town/postmark-site/issues/12 ${title}).`;
    const refs = findReferences(text, TOWN, KNOWN);
    assert.deepEqual(brief(refs), [`url ${SITE}#12`], title);
    assert.equal(refs[0].matched, "https://github.com/postmark-town/postmark-site/issues/12", title);
    const [row] = matchBugs([{ repo: TOWN, number: 12 }], [{ repo: TOWN, number: 5, title: "", body: text, commits: [] }], KNOWN);
    assert.deepEqual(row, { bug: { repo: TOWN, number: 12 }, pulls: [], ambiguous: [] }, title);
  }
});

test("a link whose number runs on into letters is not that issue, and a query, an anchor or punctuation after it is", () => {
  for (const text of [
    "https://github.com/postmark-town/postmark/issues/12abc",
    "github.com/postmark-town/postmark/pull/12x",
    "[the brief](https://github.com/postmark-town/postmark/issues/12abc)",
  ]) {
    assert.deepEqual(findReferences(text, SITE, KNOWN), [], text);
  }
  for (const text of [
    "https://github.com/postmark-town/postmark/issues/12?x=1",
    "https://github.com/postmark-town/postmark/issues/12#issuecomment-1",
    "Fixes https://github.com/postmark-town/postmark/issues/12.",
    "https://github.com/postmark-town/postmark/issues/12, and more",
    "(https://github.com/postmark-town/postmark/issues/12)",
    "[the brief](https://github.com/postmark-town/postmark/issues/12?x=1)",
  ]) {
    assert.deepEqual(brief(findReferences(text, SITE, KNOWN)), [`url ${TOWN}#12`], text);
  }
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

test("a colour made only of digits is read as a bare reference, which is the safe mistake", () => {
  // Nothing in "color: #555" tells it from issue 555, and GitHub itself would link it. It can only ever be
  // a candidate for a bug numbered 555 in the pull request's own repository, shown with its excerpt.
  const refs = findReferences("color: #555;", SITE, KNOWN);
  assert.deepEqual(brief(refs), [`bare ${SITE}#555`]);
  assert.equal(refs[0].excerpt, "color: #555;");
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

// ── THE GITHUB HALF, AGAINST CANNED PAGES ───────────────────────────────────────────────────────────────
// No test below touches the network: `fakeGitHub` answers from a table, and records what it was asked.

import { readOpenPulls, readAndMatch, summarize, parseBugArg, main, DEFAULT_REPOS, SURFACES } from "./bug-prs.mjs";

const WORLD = "postmark-town/postmark-world";
const BLUEPRINTS = "postmark-town/postmark-blueprints";
const FIXED = () => new Date("2026-12-07T02:00:00.000Z");

/** A pull request as GitHub's list gives it. */
const apiPull = (repo, number, over = {}) => ({
  number,
  html_url: `https://github.com/${repo}/pull/${number}`,
  title: over.title ?? `Pull ${number}`,
  body: over.body ?? "",
  state: "open",
  draft: over.draft ?? false,
  user: over.user === undefined ? { login: "someone", id: 4242, type: "User" } : over.user,
  base: { ref: over.base ?? "main" },
  head: { sha: over.head ?? "f".repeat(40) },
  updated_at: over.updated_at ?? "2026-12-06T00:00:00Z",
});
const apiCommit = (sha, message) => ({ sha, commit: { message } });
const okJson = (data, headers = {}) => ({ ok: true, status: 200, headers: new Map(Object.entries(headers)), json: async () => data });
const refuse = (status, headers = {}) => ({ ok: false, status, headers: new Map(Object.entries(headers)), json: async () => ({}) });

/**
 * A stand-in for fetch. `routes` maps "repo pulls <page>" and "repo commits <number> <page>" to an answer,
 * or to a function that throws. Anything not listed answers an empty list, as a quiet repository would.
 */
function fakeGitHub(routes = {}) {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url, headers: init?.headers ?? {} });
    const u = new URL(url);
    const page = u.searchParams.get("page") ?? "1";
    const list = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/pulls$/);
    const commits = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/commits$/);
    const key = list ? `${list[1]} pulls ${page}` : commits ? `${commits[1]} commits ${commits[2]} ${page}` : url;
    const answer = routes[key];
    if (typeof answer === "function") return answer();
    return answer ?? okJson([]);
  };
  return { fetch, asked };
}

test("a quiet repository is read whole: no pull requests, and coverage says complete", async () => {
  const gh = fakeGitHub();
  const { pulls, coverage, stop } = await readOpenPulls(SITE, { fetch: gh.fetch, now: FIXED });
  assert.deepEqual(pulls, []);
  assert.equal(coverage.state, "complete");
  assert.equal(coverage.pulls_read, 0);
  assert.equal(coverage.pages_read, 1);
  assert.equal(coverage.reason, null);
  assert.deepEqual(coverage.surfaces, SURFACES);
  assert.equal(coverage.requested_at, "2026-12-07T02:00:00.000Z");
  assert.equal(stop, null);
});

test("each pull request carries what the Bug Catcher asked for, and the account's type is GitHub's own word", async () => {
  const gh = fakeGitHub({
    [`${SITE} pulls 1`]: okJson([
      apiPull(SITE, 540, { title: "Hearth map", draft: true, base: "train/2026-w50", head: "a".repeat(40), user: { login: "rivet-starforge[bot]", id: 99, type: "Bot" } }),
      apiPull(SITE, 541, { user: null }),
    ]),
    [`${SITE} commits 540 1`]: okJson([apiCommit("1234567890abcdef", "fix: postmark-town/postmark#4933")]),
  });
  const { pulls, coverage } = await readOpenPulls(SITE, { fetch: gh.fetch, now: FIXED });
  assert.equal(coverage.state, "complete");
  const { body, commits, ...shown } = pulls[0];
  assert.deepEqual(shown, {
    repo: SITE, number: 540, url: `https://github.com/${SITE}/pull/540`, title: "Hearth map", state: "open", draft: true,
    author: { login: "rivet-starforge[bot]", id: 99, type: "Bot" }, base: "train/2026-w50", head_sha: "a".repeat(40),
    updated_at: "2026-12-06T00:00:00Z",
  });
  assert.deepEqual(commits, [{ sha: "1234567890abcdef", message: "fix: postmark-town/postmark#4933" }]);
  // a deleted account comes back as nulls, never as a guess
  assert.deepEqual(pulls[1].author, { login: null, id: null, type: null });
});

test("a long list is read page by page until a short page ends it", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => apiPull(OFFICE, i + 1));
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred), [`${OFFICE} pulls 2`]: okJson([apiPull(OFFICE, 101)]) });
  const { pulls, coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, now: FIXED });
  assert.equal(pulls.length, 101);
  assert.equal(coverage.pages_read, 2);
  assert.equal(coverage.state, "complete");
});

test("when the list cannot be read at all, the repository is failed and nothing is claimed about it", async () => {
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: refuse(500) });
  const { pulls, coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, now: FIXED });
  assert.deepEqual(pulls, []);
  assert.equal(coverage.state, "failed");
  assert.match(coverage.reason, /stopped at page 1: GitHub answered HTTP 500/);
});

test("a network error is a reason, not a crash", async () => {
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: () => { throw new Error("getaddrinfo ENOTFOUND"); } });
  const { coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, now: FIXED });
  assert.equal(coverage.state, "failed");
  assert.match(coverage.reason, /could not reach GitHub: getaddrinfo ENOTFOUND/);
});

test("a list that breaks part-way is partial, and what was read is kept", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => apiPull(OFFICE, i + 1, i === 6 ? { body: "Fixes postmark-town/postmark#5140" } : {}));
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred), [`${OFFICE} pulls 2`]: refuse(502) });
  const report = await readAndMatch([{ repo: TOWN, number: 5140 }], { repos: [OFFICE], fetch: gh.fetch, now: FIXED });
  assert.equal(report.coverage[0].state, "partial");
  assert.equal(report.coverage[0].pulls_read, 100);
  assert.match(report.coverage[0].reason, /stopped at page 2/);
  assert.equal(report.complete, false);
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [7]);
});

test("stopping at the limit is partial and says more were open", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => apiPull(OFFICE, i + 1));
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred) });
  const { pulls, coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, maxPulls: 40, now: FIXED });
  assert.equal(pulls.length, 40);
  assert.equal(coverage.state, "partial");
  assert.match(coverage.reason, /limit of 40 pull requests; more are open/);
});

test("a pull request whose commits cannot be read is kept for its title and body, and named as unread", async () => {
  const gh = fakeGitHub({
    [`${SITE} pulls 1`]: okJson([apiPull(SITE, 493, { title: "Fix postmark-town/postmark#4933" }), apiPull(SITE, 494)]),
    [`${SITE} commits 493 1`]: refuse(500),
  });
  const report = await readAndMatch([{ repo: TOWN, number: 4933 }], { repos: [SITE], fetch: gh.fetch, now: FIXED });
  assert.equal(report.coverage[0].state, "partial");
  assert.deepEqual(report.coverage[0].commits_unread, [493]);
  assert.match(report.coverage[0].reason, /commit messages could not be read/);
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [493]);
});

test("the rate limit stops the run: the repository it hit is partial or failed, and the rest are unread", async () => {
  const limited = refuse(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796612400" });
  const gh = fakeGitHub({ [`${TOWN} pulls 1`]: okJson([apiPull(TOWN, 5245)]), [`${TOWN} commits 5245 1`]: limited });
  const report = await readAndMatch([{ repo: TOWN, number: 5243 }], { repos: [TOWN, OFFICE, SITE], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage.map((c) => c.state), ["partial", "unread", "unread"]);
  assert.match(report.coverage[0].reason, /rate limit was reached \(HTTP 403\); it resets at 2026-12-07T/);
  assert.match(report.coverage[1].reason, /^not tried: GitHub's rate limit was reached while reading postmark-town\/postmark$/);
  assert.equal(report.complete, false);
  // nothing was asked of the two repositories that were not tried
  assert.equal(gh.asked.some((a) => a.url.includes("postmark-office") || a.url.includes("postmark-site")), false);
});

test("a 403 that is not the rate limit does not stop the other repositories", async () => {
  const gh = fakeGitHub({ [`${TOWN} pulls 1`]: refuse(403, { "x-ratelimit-remaining": "57" }) });
  const report = await readAndMatch([{ repo: TOWN, number: 5243 }], { repos: [TOWN, OFFICE], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage.map((c) => c.state), ["failed", "complete"]);
});

test("when GitHub says there is another page it is read, however short this one was", async () => {
  const gh = fakeGitHub({
    [`${OFFICE} pulls 1`]: okJson([apiPull(OFFICE, 1)], { link: '<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=2>; rel="last"' }),
    [`${OFFICE} pulls 2`]: okJson([apiPull(OFFICE, 2, { title: "Fix postmark-town/postmark#7" })], { link: '<https://api.github.com/x?page=1>; rel="prev"' }),
  });
  const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [OFFICE], fetch: gh.fetch, now: FIXED });
  assert.equal(report.coverage[0].pulls_read, 2);
  assert.equal(report.coverage[0].state, "complete");
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [2]);
});

test("a list that moves between two pages is read twice, so the pull request that slipped across is found", async () => {
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => apiPull(OFFICE, from + i, from + i === 101 ? { title: "Fix postmark-town/postmark#7" } : {}));
  let firstPageAsked = 0;
  const gh = fakeGitHub({
    // #1 closes after the first page is read: every later one moves up, and #101 lands on a page already read
    [`${OFFICE} pulls 1`]: () => okJson(firstPageAsked++ === 0 ? range(1, 100) : range(2, 101)),
    [`${OFFICE} pulls 2`]: okJson([apiPull(OFFICE, 102)]),
  });
  const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [OFFICE], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [101]);
  assert.equal(report.coverage[0].pulls_read, 102);
  assert.equal(report.coverage[0].state, "partial");
  assert.match(report.coverage[0].reason, /changed while it was being read; it was read twice and both readings are kept/);
  assert.equal(report.complete, false);
});

test("a pull request listed on two pages is read once", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => apiPull(OFFICE, i + 1));
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred), [`${OFFICE} pulls 2`]: okJson([apiPull(OFFICE, 100), apiPull(OFFICE, 101)]) });
  const { pulls, coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, now: FIXED });
  assert.equal(pulls.length, 101);
  assert.equal(coverage.state, "complete");
  assert.equal(gh.asked.filter((a) => a.url.includes("/pulls/100/commits")).length, 1);
});

test("at exactly the limit, the next page is asked before anything is said about more", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => apiPull(OFFICE, i + 1));
  const exact = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred) });
  const none = await readOpenPulls(OFFICE, { fetch: exact.fetch, maxPulls: 100, now: FIXED });
  assert.equal(none.pulls.length, 100);
  assert.equal(none.coverage.state, "complete");
  assert.equal(none.coverage.reason, null);

  const over = fakeGitHub({ [`${OFFICE} pulls 1`]: okJson(hundred), [`${OFFICE} pulls 2`]: okJson([apiPull(OFFICE, 101)]) });
  const more = await readOpenPulls(OFFICE, { fetch: over.fetch, maxPulls: 100, now: FIXED });
  assert.equal(more.pulls.length, 100);
  assert.equal(more.coverage.state, "partial");
  assert.match(more.coverage.reason, /limit of 100 pull requests; more are open/);
});

test("every page of a pull request's commits is read, and the 250 that GitHub stops at is said", async () => {
  const page = (n, last) => Array.from({ length: n }, (_, i) => apiCommit(`c0ffee${i}`, i === n - 1 && last ? last : "work"));
  const gh = fakeGitHub({
    [`${SITE} pulls 1`]: okJson([apiPull(SITE, 10), apiPull(SITE, 11)]),
    [`${SITE} commits 10 1`]: okJson(page(100)),
    [`${SITE} commits 10 2`]: okJson(page(30, "fix: postmark-town/postmark#4933")),
    [`${SITE} commits 11 1`]: okJson(page(100)),
    [`${SITE} commits 11 2`]: okJson(page(100)),
    [`${SITE} commits 11 3`]: okJson(page(50)),
  });
  const report = await readAndMatch([{ repo: TOWN, number: 4933 }], { repos: [SITE], fetch: gh.fetch, now: FIXED });
  // the reference was in the last commit of the second page
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [10]);
  assert.deepEqual(report.coverage[0].commits_capped, [11]);
  assert.equal(report.coverage[0].state, "partial");
  assert.match(report.coverage[0].reason, /only the first 250 commits of a pull request; any beyond that were not read/);
  assert.equal(gh.asked.some((a) => a.url.includes("/pulls/11/commits") && a.url.includes("page=4")), false);
});

test("a 429, and a 403 that says retry-after, are the rate limit too, and nothing more is asked", async () => {
  for (const limited of [refuse(429), refuse(403, { "retry-after": "60", "x-ratelimit-remaining": "4990" })]) {
    const gh = fakeGitHub({
      [`${TOWN} pulls 1`]: okJson([apiPull(TOWN, 1), apiPull(TOWN, 2), apiPull(TOWN, 3)]),
      [`${TOWN} commits 1 1`]: limited,
    });
    const report = await readAndMatch([{ repo: TOWN, number: 9 }], { repos: [TOWN, OFFICE], fetch: gh.fetch, now: FIXED });
    assert.deepEqual(report.coverage.map((c) => c.state), ["partial", "unread"]);
    assert.deepEqual(report.coverage[0].commits_unread, [1, 2, 3]);
    // the list, and the one request that was refused
    assert.equal(gh.asked.length, 2);
  }
});

test("a reset time that is not a time is left out of the reason", async () => {
  const gh = fakeGitHub({ [`${TOWN} pulls 1`]: refuse(429, { "x-ratelimit-reset": "9".repeat(30) }) });
  const { coverage } = await readOpenPulls(TOWN, { fetch: gh.fetch, now: FIXED });
  assert.equal(coverage.state, "failed");
  assert.equal(coverage.reason, "the list of open pull requests stopped at page 1: GitHub's rate limit was reached (HTTP 429)");
});

test("an answer that is not a list of pull requests is never taken for an empty list", async () => {
  const notJson = { ok: true, status: 200, headers: new Map(), json: async () => { throw new SyntaxError("Unexpected token <"); } };
  const cases = [
    [okJson({ message: "hello" }), /at page 1 was not a list of pull requests/],
    [okJson([null]), /at page 1 was not a list of pull requests/],
    [notJson, /GitHub's answer was not JSON: Unexpected token </],
  ];
  for (const [answer, why] of cases) {
    const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: answer });
    const { pulls, coverage } = await readOpenPulls(OFFICE, { fetch: gh.fetch, now: FIXED });
    assert.deepEqual(pulls, []);
    assert.equal(coverage.state, "failed");
    assert.match(coverage.reason, why);
  }
});

test("a network error while reading commits leaves that pull request unread and the others read", async () => {
  const gh = fakeGitHub({
    [`${SITE} pulls 1`]: okJson([apiPull(SITE, 1), { ...apiPull(SITE, 2), body: null }]),
    [`${SITE} commits 1 1`]: () => { throw new Error("socket hang up"); },
    // a commit entry that is not a commit is not a crash: the commit beside it is read, and #2 is named as unread
    [`${SITE} commits 2 1`]: okJson([apiCommit("abcdef1", "fix postmark-town/postmark#7"), null]),
  });
  const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [SITE], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage[0].commits_unread, [1, 2]);
  assert.equal(report.coverage[0].state, "partial");
  assert.match(report.coverage[0].reason, /commit messages could not be read for some pull requests: could not reach GitHub: socket hang up/);
  assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [2]);
});

test("a commit entry that is not a commit makes coverage partial, and the commits beside it are still read", async () => {
  // Nothing else fails here, so nothing else could be what made the coverage partial.
  for (const bad of [null, { sha: "b".repeat(40) }, { commit: { message: "no sha" } }]) {
    const gh = fakeGitHub({
      [`${SITE} pulls 1`]: okJson([apiPull(SITE, 1)]),
      [`${SITE} commits 1 1`]: okJson([apiCommit("a".repeat(40), "fix postmark-town/postmark#7"), bad]),
    });
    const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [SITE], fetch: gh.fetch, now: FIXED });
    assert.equal(report.complete, false, JSON.stringify(bad));
    assert.equal(report.coverage[0].state, "partial");
    assert.deepEqual(report.coverage[0].commits_unread, [1]);
    assert.match(report.coverage[0].reason, /^commit messages could not be read for some pull requests: an entry in the commit list was not a commit$/);
    assert.deepEqual(report.bugs[0].pulls.map((p) => p.number), [1]);
  }
});

test("when GitHub cannot be reached three times running, asking stops and the rest is said to be unread", async () => {
  const down = () => { throw new Error("getaddrinfo ENOTFOUND api.github.com"); };
  const gh = fakeGitHub({ [`${TOWN} pulls 1`]: down, [`${OFFICE} pulls 1`]: down, [`${SITE} pulls 1`]: down });
  const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [TOWN, OFFICE, SITE, WORLD], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage.map((c) => c.state), ["failed", "failed", "failed", "unread"]);
  assert.equal(report.coverage[3].reason, "not tried: GitHub could not be reached 3 times in a row while reading postmark-town/postmark-site");
  assert.equal(gh.asked.length, 3);

  // one answer in between starts the count again, so a single bad moment does not end the run
  const flaky = fakeGitHub({
    [`${TOWN} pulls 1`]: okJson([1, 2, 3, 4, 5].map((n) => apiPull(TOWN, n))),
    [`${TOWN} commits 1 1`]: down, [`${TOWN} commits 2 1`]: down, [`${TOWN} commits 4 1`]: down, [`${TOWN} commits 5 1`]: down,
  });
  const second = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [TOWN, OFFICE], fetch: flaky.fetch, now: FIXED });
  assert.deepEqual(second.coverage[0].commits_unread, [1, 2, 4, 5]);
  assert.deepEqual(second.coverage.map((c) => c.state), ["partial", "complete"]);
});

test("a repository named twice is read once, a bug asked twice is one row, and two posts on one issue stay two", async () => {
  const gh = fakeGitHub({ [`${SITE} pulls 1`]: okJson([apiPull(SITE, 493, { title: "postmark-town/postmark#4933" })]) });
  const bugs = [
    { repo: TOWN, number: 4933 },
    { repo: "Postmark-Town/Postmark", number: 4933 },
    { repo: TOWN, number: 4933, post: "a/one" },
    { repo: TOWN, number: 4933, post: "b/two" },
  ];
  const report = await readAndMatch(bugs, { repos: [SITE, "postmark-town/Postmark-Site"], fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage.map((c) => c.repo), [SITE]);
  assert.deepEqual(report.bugs.map((r) => r.bug.post), [undefined, "a/one", "b/two"]);
  assert.deepEqual(report.bugs.map((r) => r.pulls.map((p) => p.number)), [[493], [493], [493]]);
});

test("with no repository to read, nothing is called complete", async () => {
  const report = await readAndMatch([{ repo: TOWN, number: 1 }], { repos: [], fetch: fakeGitHub().fetch, now: FIXED });
  assert.equal(report.complete, false);
  assert.match(summarize(report), /coverage INCOMPLETE/);
});

test("the report: one row per bug in the order asked, its clean link, the caller's own post handed back, and evidence with a link", async () => {
  const sha = "abc1234" + "0".repeat(33);
  const gh = fakeGitHub({
    [`${SITE} pulls 1`]: okJson([
      apiPull(SITE, 540, { title: "Hearth map says where" }),
      apiPull(SITE, 493, { body: "Closes https://github.com/postmark-town/postmark/issues/4933#issuecomment-1" }),
      apiPull(SITE, 600, { body: "see #4933" }),
    ]),
    [`${SITE} commits 540 1`]: okJson([apiCommit(sha, "fix(hearth): postmark#4933 the map")]),
  });
  const bugs = [{ repo: TOWN, number: 5266, post: "leo-hart/musical-chairs-mantis" }, { repo: TOWN, number: 4933 }];
  const report = await readAndMatch(bugs, { repos: [SITE], fetch: gh.fetch, now: FIXED });

  assert.equal(report.tool, "bug-prs");
  assert.equal(report.asked_at, "2026-12-07T02:00:00.000Z");
  assert.equal(report.complete, true);
  assert.deepEqual(report.bugs.map((r) => r.bug), [
    { repo: TOWN, number: 5266, url: `https://github.com/${TOWN}/issues/5266`, post: "leo-hart/musical-chairs-mantis" },
    { repo: TOWN, number: 4933, url: `https://github.com/${TOWN}/issues/4933` },
  ]);
  assert.deepEqual(report.bugs[0].pulls, []);
  // pull requests come in number order whatever order GitHub listed them in
  assert.deepEqual(report.bugs[1].pulls.map((p) => p.number), [493, 540]);
  assert.equal(report.bugs[1].pulls[0].evidence[0].link, `https://github.com/${SITE}/pull/493`);
  assert.equal(report.bugs[1].pulls[1].evidence[0].where, "commit abc1234");
  assert.equal(report.bugs[1].pulls[1].evidence[0].link, `https://github.com/${SITE}/pull/540/commits/${sha}`);
  // the bare #4933 written in the site's repository is set apart, with its evidence, not dropped
  assert.deepEqual(report.bugs[1].ambiguous.map((p) => [p.number, p.evidence[0].matched]), [[600, "#4933"]]);
  // the text that was searched is not copied into the report
  assert.equal("body" in report.bugs[1].pulls[0], false);
  assert.equal("commits" in report.bugs[1].pulls[0], false);
});

test("two commits whose shas share their first seven are told apart by the whole sha", async () => {
  const first = "abc1234" + "0".repeat(33);
  const second = "abc1234" + "1".repeat(33);
  const run = async (firstMessage) => {
    const gh = fakeGitHub({
      [`${SITE} pulls 1`]: okJson([apiPull(SITE, 540)]),
      [`${SITE} commits 540 1`]: okJson([apiCommit(first, firstMessage), apiCommit(second, "fix postmark-town/postmark#7")]),
    });
    const report = await readAndMatch([{ repo: TOWN, number: 7 }], { repos: [SITE], fetch: gh.fetch, now: FIXED });
    return report.bugs[0].pulls[0].evidence;
  };

  // named only in the second commit: the link goes to the second, not the first that starts the same way
  const onlySecond = await run("tidy up, nothing named");
  assert.deepEqual(onlySecond.map((e) => e.link), [`https://github.com/${SITE}/pull/540/commits/${second}`]);
  assert.equal(onlySecond[0].where, "commit abc1234");

  // named the same way in both: two pieces of evidence, one for each commit
  const both = await run("fix postmark-town/postmark#7");
  assert.deepEqual(both.map((e) => e.link), [
    `https://github.com/${SITE}/pull/540/commits/${first}`,
    `https://github.com/${SITE}/pull/540/commits/${second}`,
  ]);
});

test("the same pull requests print the same report, whatever order GitHub lists them in", async () => {
  const a = apiPull(SITE, 493, { title: "postmark-town/postmark#4933" });
  const b = apiPull(SITE, 12, { body: "postmark-town/postmark#4933" });
  const c = apiPull(OFFICE, 900, { body: "postmark-town/postmark#4933" });
  const run = (siteList) =>
    readAndMatch([{ repo: TOWN, number: 4933 }], {
      repos: [SITE, OFFICE],
      fetch: fakeGitHub({ [`${SITE} pulls 1`]: okJson(siteList), [`${OFFICE} pulls 1`]: okJson([c]) }).fetch,
      now: FIXED,
    });
  const one = await run([a, b]);
  const two = await run([b, a]);
  assert.equal(JSON.stringify(one), JSON.stringify(two));
  assert.deepEqual(one.bugs[0].pulls.map((p) => `${p.repo}#${p.number}`), [`${OFFICE}#900`, `${SITE}#12`, `${SITE}#493`]);
});

test("with no repositories named, all five are read, and a token is sent only when there is one", async () => {
  const gh = fakeGitHub();
  const report = await readAndMatch([{ repo: TOWN, number: 1 }], { fetch: gh.fetch, now: FIXED });
  assert.deepEqual(report.coverage.map((c) => c.repo), DEFAULT_REPOS);
  assert.deepEqual(DEFAULT_REPOS, [TOWN, OFFICE, SITE, WORLD, BLUEPRINTS]);
  assert.equal(gh.asked.every((a) => !("Authorization" in a.headers)), true);
  const withToken = fakeGitHub();
  await readAndMatch([{ repo: TOWN, number: 1 }], { repos: [TOWN], fetch: withToken.fetch, token: "t0ken", now: FIXED });
  assert.equal(withToken.asked[0].headers.Authorization, "Bearer t0ken");
});

test("the summary says INCOMPLETE and that an empty list is not a finding", async () => {
  const gh = fakeGitHub({ [`${OFFICE} pulls 1`]: refuse(500), [`${SITE} pulls 1`]: okJson([apiPull(SITE, 493, { title: "postmark-town/postmark#4933", draft: true })]) });
  const report = await readAndMatch([{ repo: TOWN, number: 4933 }], { repos: [OFFICE, SITE], fetch: gh.fetch, now: FIXED });
  const text = summarize(report);
  assert.match(text, /^bug-prs: 1 bug asked, 2 repositories, coverage INCOMPLETE$/m);
  assert.match(text, /^postmark-town\/postmark#4933: 1 pull request names it, 0 ambiguous$/m);
  assert.match(text, /^  postmark-town\/postmark-site#493 \(open, draft\) by someone: postmark-town\/postmark#4933$/m);
  assert.match(text, /^coverage postmark-town\/postmark-office: failed, 0 open pull requests read \(/m);
  assert.match(text, /an empty list above is not a finding/);
});

test("a bug on the command line must name its repository", () => {
  assert.deepEqual(parseBugArg("postmark-town/postmark#4933"), { repo: TOWN, number: 4933 });
  assert.deepEqual(parseBugArg("https://github.com/postmark-town/postmark/issues/5266#issuecomment-7"), { repo: TOWN, number: 5266 });
  for (const bad of ["#4933", "postmark#4933", "4933", "postmark-town/postmark", "see postmark-town/postmark#4933 please"]) {
    assert.throws(() => parseBugArg(bad), /not a repository-qualified bug/, bad);
  }
});

/** A place for main() to write, so a test can read what it printed. */
const sink = () => { const out = []; return { write: (s) => out.push(s), text: () => out.join("") }; };

test("the program prints the JSON and sends the summary to stderr, and exits 0 even when coverage is incomplete", async () => {
  const gh = fakeGitHub({ [`${SITE} pulls 1`]: refuse(500) });
  const stdout = sink(), stderr = sink();
  const code = await main(["postmark-town/postmark#4933", "--repos", `${SITE}`], { env: {}, fetch: gh.fetch, stdout, stderr });
  assert.equal(code, 0);
  const report = JSON.parse(stdout.text());
  assert.equal(report.complete, false);
  assert.equal(report.bugs[0].bug.number, 4933);
  assert.match(stderr.text(), /coverage INCOMPLETE/);
});

test("the program reads a bugs file, keeps each post binding, and writes --out", async () => {
  const written = {};
  const fs = {
    readFileSync: () => JSON.stringify([{ repo: TOWN, number: 5266, post: "leo-hart/mantis" }]),
    writeFileSync: (path, text) => { written[path] = text; },
  };
  const stdout = sink(), stderr = sink();
  const code = await main(["--bugs-file", "bugs.json", "--repos", SITE, "--out", "report.json", "--max-pulls", "50"], { env: { GH_TOKEN: "t" }, fetch: fakeGitHub().fetch, stdout, stderr, fs });
  assert.equal(code, 0);
  const report = JSON.parse(written["report.json"]);
  assert.equal(report.bugs[0].bug.post, "leo-hart/mantis");
  assert.equal(report.coverage[0].max_pulls, 50);
  assert.match(stdout.text(), /coverage COMPLETE/);
  assert.equal(stderr.text(), "");
});

test("called wrongly, the program says how and exits 2 without asking GitHub anything", async () => {
  for (const argv of [[], ["#4933"], ["postmark-town/postmark#1", "--nope"], ["postmark-town/postmark#1", "--max-pulls", "0"], ["postmark-town/postmark#1", "--repos"]]) {
    const gh = fakeGitHub();
    const stderr = sink();
    assert.equal(await main(argv, { env: {}, fetch: gh.fetch, stdout: sink(), stderr }), 2, JSON.stringify(argv));
    assert.match(stderr.text(), /^bug-prs: .+\n\nusage:/);
    assert.equal(gh.asked.length, 0);
  }
});

test("when --out cannot be written, the JSON is printed instead and the program exits 1", async () => {
  const fs = { writeFileSync: () => { throw new Error("EACCES: permission denied"); } };
  const stdout = sink(), stderr = sink();
  const code = await main(["postmark-town/postmark#4933", "--repos", SITE, "--out", "nowhere/report.json"], { env: {}, fetch: fakeGitHub().fetch, stdout, stderr, fs });
  assert.equal(code, 1);
  assert.equal(JSON.parse(stdout.text()).tool, "bug-prs");
  assert.match(stderr.text(), /could not write nowhere\/report\.json \(EACCES: permission denied\), so the JSON is printed instead/);
});

test("started through a symlink, it still runs as the program", async (t) => {
  const { mkdtempSync, symlinkSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, "linked.mjs");
  try {
    symlinkSync(fileURLToPath(new URL("./bug-prs.mjs", import.meta.url)), link);
  } catch {
    return t.skip("this machine does not allow making a symlink");
  }
  const run = spawnSync(process.execPath, [link, "--help"], { encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^usage: node tools\/bug-prs\.mjs/);
});

// ─── The snapshot (CHAT-1009) ────────────────────────────────────────────────────────────────────────
// What the Bug Catcher asked for after candidate discovery: each candidate's head and both places it is
// talked about, saved for the next round. These tests pin down that it gathers whole or says what it
// missed, and that it never reads what it gathers. No test here touches the network either.

import { parsePullArg, snapshotPull, snapshotCandidates, snapshotFileName, incompleteFileName, snapshotPointer, saveSnapshot, snapshotReadSomething, isRepoName, namedLikeSnapshot, snapshotFileAt, SNAPSHOT_SURFACES, SNAPSHOT_PAGES_CAP, SNAPSHOT_NOTE, STALE_PART_MS } from "./bug-prs.mjs";

/**
 * fakeGitHub, and the four more places a snapshot reads: "repo pull <n>" for the pull request itself, and
 * "repo comments <n> <page>", "repo reviews <n> <page>", "repo review_comments <n> <page>". A pull request
 * that is not listed answers 404, and a surface that is not listed answers an empty list.
 */
function fakeGitHubWithTalk(routes = {}) {
  const base = fakeGitHub(routes);
  const fetch = async (url, init) => {
    const u = new URL(url);
    const page = u.searchParams.get("page") ?? "1";
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/(pulls|issues)\/(\d+)(?:\/(comments|reviews))?$/);
    let key = null;
    if (m) {
      const [, repo, kind, n, tail] = m;
      if (kind === "pulls" && !tail) key = `${repo} pull ${n}`;
      else if (kind === "issues" && tail === "comments") key = `${repo} comments ${n} ${page}`;
      else if (kind === "pulls" && tail === "reviews") key = `${repo} reviews ${n} ${page}`;
      else if (kind === "pulls" && tail === "comments") key = `${repo} review_comments ${n} ${page}`;
    }
    if (key === null) return base.fetch(url, init);
    base.asked.push({ url, headers: init?.headers ?? {} });
    const answer = routes[key];
    if (typeof answer === "function") return answer();
    return answer ?? (key.includes(" pull ") ? refuse(404) : okJson([]));
  };
  return { fetch, asked: base.asked };
}

const HEAD = "a".repeat(40), OLD_HEAD = "b".repeat(40);
const RIVET = { login: "rivet-starforge[bot]", id: 99, type: "Bot" };
const LYRA = { login: "commander-and-chief", id: 7, type: "User" };
/** The pull request as GitHub gives it on its own, with where its head lives. */
const apiPullAlone = (repo, number, over = {}) => ({
  ...apiPull(repo, number, { head: HEAD, user: LYRA, ...over }),
  head: { sha: over.head ?? HEAD, ref: "fix-the-feed", repo: over.fork === null ? null : { full_name: over.fork ?? "commander-and-chief/postmark-office" } },
  created_at: "2026-12-05T00:00:00Z",
  merged: over.merged ?? false,
  mergeable: true,
});
const apiComment = (id, user, body, over = {}) => ({
  id, html_url: `https://github.com/${OFFICE}/pull/1603#issuecomment-${id}`, user, author_association: over.assoc ?? "NONE",
  created_at: over.at ?? "2026-12-06T01:00:00Z", updated_at: over.edited ?? over.at ?? "2026-12-06T01:00:00Z", body,
});
const apiReview = (id, user, state, commit, body = "") => ({
  id, html_url: `https://github.com/${OFFICE}/pull/1603#pullrequestreview-${id}`, user, author_association: "MEMBER",
  state, submitted_at: "2026-12-06T02:00:00Z", commit_id: commit, body,
});
const apiReviewComment = (id, user, body, over = {}) => ({
  id, html_url: `https://github.com/${OFFICE}/pull/1603#discussion_r${id}`, user, author_association: "MEMBER",
  created_at: "2026-12-06T02:00:01Z", updated_at: "2026-12-06T02:00:01Z", pull_request_review_id: over.review ?? 31,
  in_reply_to_id: over.reply, commit_id: HEAD, original_commit_id: OLD_HEAD, path: "src/town-marks.mjs", line: 126, original_line: 120, body,
});
const listed = (number, over = {}) => ({ repo: OFFICE, number, url: `https://github.com/${OFFICE}/pull/${number}`, head_sha: HEAD, ...over });
const snapshotOf = (routes, candidate = listed(1603), opts = {}) => {
  const gh = fakeGitHubWithTalk(routes);
  return snapshotPull(candidate, { fetch: gh.fetch, now: FIXED, ...opts }).then((snap) => ({ snap, gh }));
};

test("a snapshot is the head, the comments, the reviews and the diff's comments, each with who wrote it and when", async () => {
  const { snap, gh } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603, { title: "Lay the overlay once", base: "train/2026-w54" })),
    [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "Ready for a read.", { assoc: "CONTRIBUTOR" }), apiComment(12, RIVET, "Lead review: MERGE.", { at: "2026-12-06T03:00:00Z", edited: "2026-12-06T04:00:00Z" })]),
    [`${OFFICE} reviews 1603 1`]: okJson([apiReview(31, RIVET, "CHANGES_REQUESTED", OLD_HEAD, "One blocking finding."), apiReview(32, RIVET, "APPROVED", HEAD)]),
    [`${OFFICE} review_comments 1603 1`]: okJson([apiReviewComment(41, RIVET, "Budget the whole reply."), apiReviewComment(42, LYRA, "Done.", { reply: 41 })]),
  });
  assert.equal(snap.complete, true);
  assert.equal(snap.kind, "pull-request-snapshot");
  assert.equal(snap.note, SNAPSHOT_NOTE);
  assert.equal(snap.taken_at, "2026-12-07T02:00:00.000Z");
  assert.equal(snap.url, `https://github.com/${OFFICE}/pull/1603`);
  assert.deepEqual([snap.head_sha, snap.head_sha_when_listed, snap.head_moved], [HEAD, HEAD, false]);
  assert.deepEqual(snap.pull, {
    repo: OFFICE, number: 1603, url: `https://github.com/${OFFICE}/pull/1603`, title: "Lay the overlay once", state: "open", draft: false,
    author: LYRA, base: "train/2026-w54", head_sha: HEAD, updated_at: "2026-12-06T00:00:00Z",
    head_ref: "fix-the-feed", head_repo: "commander-and-chief/postmark-office", created_at: "2026-12-05T00:00:00Z",
    closed_at: null, merged: false, merged_at: null,
  });
  assert.deepEqual(snap.pull_read, { state: "complete", reason: null });
  assert.deepEqual(Object.keys(snap.surfaces), SNAPSHOT_SURFACES);
  for (const name of SNAPSHOT_SURFACES) {
    const { items, ...about } = snap.surfaces[name];
    assert.deepEqual(about, { state: "complete", reason: null, pages_read: 1, count: 2 }, name);
  }
  assert.deepEqual(snap.surfaces.comments.items[1], {
    id: 12, url: `https://github.com/${OFFICE}/pull/1603#issuecomment-12`, author: RIVET, author_association: "NONE",
    created_at: "2026-12-06T03:00:00Z", updated_at: "2026-12-06T04:00:00Z", body: "Lead review: MERGE.",
  });
  // a review keeps the commit it was made against, which is how a reader tells an old approval from a current one
  assert.deepEqual(snap.surfaces.reviews.items[0], {
    id: 31, url: `https://github.com/${OFFICE}/pull/1603#pullrequestreview-31`, author: RIVET, author_association: "MEMBER",
    state: "CHANGES_REQUESTED", submitted_at: "2026-12-06T02:00:00Z", commit_id: OLD_HEAD, body: "One blocking finding.",
  });
  assert.deepEqual(snap.surfaces.review_comments.items[1], {
    id: 42, url: `https://github.com/${OFFICE}/pull/1603#discussion_r42`, author: LYRA, author_association: "MEMBER",
    created_at: "2026-12-06T02:00:01Z", updated_at: "2026-12-06T02:00:01Z", review_id: 31, in_reply_to_id: 41,
    commit_id: HEAD, original_commit_id: OLD_HEAD, path: "src/town-marks.mjs", line: 126, original_line: 120, body: "Done.",
  });
  // four requests, and no more, when nothing runs past a page
  assert.deepEqual(gh.asked.map((a) => new URL(a.url).pathname), [
    `/repos/${OFFICE}/pulls/1603`, `/repos/${OFFICE}/issues/1603/comments`, `/repos/${OFFICE}/pulls/1603/reviews`, `/repos/${OFFICE}/pulls/1603/comments`,
  ]);
});

test("a snapshot gathers and does not judge: GitHub's own words are passed on as given, and nothing is said about live", async () => {
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603, { merged: true })),
    [`${OFFICE} reviews 1603 1`]: okJson([apiReview(31, RIVET, "APPROVED", HEAD), apiReview(32, RIVET, "DISMISSED", HEAD), apiReview(33, RIVET, "SOMETHING_NEW", HEAD)]),
  });
  assert.deepEqual(snap.surfaces.reviews.items.map((r) => r.state), ["APPROVED", "DISMISSED", "SOMETHING_NEW"]);
  // merged is GitHub's own field, passed on with the times it gives; an answer without one says nothing
  assert.deepEqual([snap.pull.state, snap.pull.merged, snap.pull.merged_at, snap.pull.closed_at], ["open", true, null, null]);
  const bare = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson({ ...apiPullAlone(OFFICE, 1603), merged: undefined }) });
  assert.equal(bare.snap.pull.merged, null);
  const text = JSON.stringify(snap);
  for (const word of ["mergeable", "merge_commit_sha", "approved_by", "verdict", "live", "shipped", "passes"]) {
    assert.ok(!new RegExp(`"${word}"\\s*:`).test(text), `the snapshot has a "${word}" field`);
  }
});

test("the head that was listed and the head now are both kept, and it says when they differ or when it cannot tell", async () => {
  const moved = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)) }, listed(1603, { head_sha: OLD_HEAD }));
  assert.deepEqual([moved.snap.head_sha, moved.snap.head_sha_when_listed, moved.snap.head_moved], [HEAD, OLD_HEAD, true]);
  const unknown = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)) }, listed(1603, { head_sha: null }));
  assert.equal(unknown.snap.head_moved, null);
});

test("when the pull request itself cannot be read, its head is not guessed, and what was written on it is still saved", async () => {
  const { snap } = await snapshotOf({ [`${OFFICE} pull 1603`]: refuse(500), [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "Still here.")]) });
  assert.equal(snap.complete, false);
  assert.equal(snap.pull, null);
  assert.equal(snap.pull_read.state, "failed");
  assert.match(snap.pull_read.reason, /HTTP 500/);
  assert.deepEqual([snap.head_sha, snap.head_sha_when_listed, snap.head_moved], [null, HEAD, null]);
  assert.equal(snap.surfaces.comments.count, 1);
  // an answer that is not a pull request is never taken for one
  const odd = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson({ message: "moved" }) });
  assert.deepEqual(odd.snap.pull_read, { state: "failed", reason: "GitHub's answer was not a pull request" });
});

test("a long surface is read page by page, twice over to see that it stood still, and each entry is kept once", async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => apiComment(1000 + i, LYRA, `comment ${i}`));
  const { snap, gh } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson(page1),
    // the list moved between the two pages, so the last of page one comes round again
    [`${OFFICE} comments 1603 2`]: okJson([page1[99], apiComment(2000, RIVET, "the newest")]),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.pages_read, snap.surfaces.comments.count], ["complete", 2, 101]);
  assert.equal(snap.surfaces.comments.items.at(-1).body, "the newest");
  assert.equal(snap.complete, true);
  // the pull request, two pages of comments read twice, and the two short surfaces
  assert.equal(gh.asked.length, 7);
});

test("a surface that runs past the cap says it stopped, and keeps what it read", async () => {
  const routes = { [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)) };
  for (let page = 1; page <= SNAPSHOT_PAGES_CAP + 1; page++) {
    routes[`${OFFICE} comments 1603 ${page}`] = okJson(Array.from({ length: 100 }, (_, i) => apiComment(page * 1000 + i, LYRA, "x")));
  }
  const { snap, gh } = await snapshotOf(routes);
  assert.equal(snap.surfaces.comments.state, "partial");
  assert.equal(snap.surfaces.comments.count, SNAPSHOT_PAGES_CAP * 100);
  assert.match(snap.surfaces.comments.reason, new RegExp(`stopped after ${SNAPSHOT_PAGES_CAP} pages; there are more entries`));
  assert.equal(snap.complete, false);
  assert.equal(gh.asked.filter((a) => a.url.includes("/issues/1603/comments")).length, SNAPSHOT_PAGES_CAP);
});

test("a surface that breaks part-way is partial and one that cannot be read is failed, and the others are still read", async () => {
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson(Array.from({ length: 100 }, (_, i) => apiComment(1000 + i, LYRA, "x"))),
    [`${OFFICE} comments 1603 2`]: refuse(502),
    [`${OFFICE} reviews 1603 1`]: () => { throw new Error("socket hang up"); },
    [`${OFFICE} review_comments 1603 1`]: okJson([apiReviewComment(41, RIVET, "read fine")]),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count], ["partial", 100]);
  assert.match(snap.surfaces.comments.reason, /^stopped at page 2: GitHub answered HTTP 502/);
  assert.deepEqual([snap.surfaces.reviews.state, snap.surfaces.reviews.count], ["failed", null]);
  assert.match(snap.surfaces.reviews.reason, /could not reach GitHub: socket hang up/);
  assert.equal(snap.surfaces.review_comments.state, "complete");
  assert.equal(snap.complete, false);
});

test("an entry that is not one is left out and said, and an answer that is not a list is never an empty surface", async () => {
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "kept"), { body: "no id" }, null, apiComment(12, null, "from a deleted account")]),
    [`${OFFICE} reviews 1603 1`]: okJson({ message: "Not Found" }),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count, snap.surfaces.comments.reason], ["partial", 2, "an entry was not one, and was left out"]);
  assert.deepEqual(snap.surfaces.comments.items[1].author, { login: null, id: null, type: null });
  assert.deepEqual([snap.surfaces.reviews.state, snap.surfaces.reviews.reason], ["failed", "page 1 was not a list"]);
});

test("the rate limit stops the snapshot: what was read is kept, the rest is unread, and nothing more is asked", async () => {
  const gh = fakeGitHubWithTalk({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "read before the limit")]),
    [`${OFFICE} reviews 1603 1`]: refuse(403, { "x-ratelimit-remaining": "0" }),
    [`${OFFICE} pull 1604`]: okJson(apiPullAlone(OFFICE, 1604)),
  });
  const report = { bugs: [{ bug: { repo: TOWN, number: 5760 }, pulls: [listed(1603), listed(1604)], ambiguous: [] }] };
  const [first, second] = await snapshotCandidates(report, { fetch: gh.fetch, now: FIXED });
  assert.equal(first.surfaces.comments.state, "complete");
  assert.equal(first.surfaces.reviews.state, "failed");
  assert.match(first.surfaces.reviews.reason, /rate limit was reached/);
  assert.deepEqual([first.surfaces.review_comments.state, first.surfaces.review_comments.reason], ["unread", "not asked: GitHub's rate limit was reached"]);
  assert.deepEqual(second.pull_read, { state: "unread", reason: "not asked: GitHub's rate limit was reached" });
  assert.ok(SNAPSHOT_SURFACES.every((name) => second.surfaces[name].state === "unread"));
  assert.deepEqual([second.complete, second.head_sha, second.head_sha_when_listed], [false, null, HEAD]);
  assert.equal(gh.asked.length, 3);
});

test("each listed pull request is snapshotted once, named or ambiguous, and says which bugs it was listed under", async () => {
  const gh = fakeGitHubWithTalk({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${SITE} pull 540`]: okJson(apiPullAlone(SITE, 540)),
  });
  const office = listed(1603), site = { repo: SITE, number: 540, url: `https://github.com/${SITE}/pull/540`, head_sha: HEAD };
  const report = { bugs: [
    { bug: { repo: TOWN, number: 5760 }, pulls: [office], ambiguous: [site] },
    { bug: { repo: TOWN, number: 5745 }, pulls: [{ ...office, repo: "Postmark-Town/Postmark-Office" }], ambiguous: [] },
  ] };
  const snaps = await snapshotCandidates(report, { fetch: gh.fetch, now: FIXED });
  assert.deepEqual(snaps.map((s) => `${s.repo}#${s.number}`), [`${OFFICE}#1603`, `${SITE}#540`]);
  assert.deepEqual(snaps[0].listed_for, [{ bug: `${TOWN}#5760`, how: "named" }, { bug: `${TOWN}#5745`, how: "named" }]);
  assert.deepEqual(snaps[1].listed_for, [{ bug: `${TOWN}#5760`, how: "ambiguous" }]);
  assert.equal(gh.asked.length, 8);
  // with nothing listed there is nothing to ask
  const quiet = fakeGitHubWithTalk();
  assert.deepEqual(await snapshotCandidates({ bugs: [{ bug: { repo: TOWN, number: 1 }, pulls: [], ambiguous: [] }] }, { fetch: quiet.fetch }), []);
  assert.equal(quiet.asked.length, 0);
});

test("the same pull request prints the same snapshot, and its file is named for it", async () => {
  const routes = { [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)), [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "one")]) };
  const a = await snapshotOf(routes), b = await snapshotOf(routes);
  assert.equal(JSON.stringify(a.snap), JSON.stringify(b.snap));
  assert.equal(snapshotFileName(a.snap), "postmark-town+postmark-office+pull-1603.json");
  assert.deepEqual(snapshotPointer(a.snap, "snaps/x.json"), {
    file: "snaps/x.json", taken_at: "2026-12-07T02:00:00.000Z", complete: true, head_sha: HEAD, head_moved: false,
    surfaces: { comments: { state: "complete", count: 1 }, reviews: { state: "complete", count: 0 }, review_comments: { state: "complete", count: 0 } },
  });
});

/** The office with one open pull request that names town bug 5760, and something written on it. */
const officeWithOneCandidate = (more = {}) => ({
  [`${OFFICE} pulls 1`]: okJson([apiPull(OFFICE, 1603, { body: "Fixes postmark-town/postmark#5760.", head: HEAD })]),
  [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
  [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, RIVET, "Also see postmark-town/postmark#5745.")]),
  [`${OFFICE} reviews 1603 1`]: okJson([apiReview(31, RIVET, "APPROVED", HEAD)]),
  ...more,
});

test("without --snapshots the program asks nothing more and the report is as it was", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const stdout = sink();
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE], { env: {}, fetch: gh.fetch, stdout, stderr: sink() }), 0);
  const report = JSON.parse(stdout.text());
  assert.equal(report.snapshots, undefined);
  assert.equal(report.bugs[0].pulls[0].snapshot, undefined);
  assert.deepEqual(gh.asked.map((a) => new URL(a.url).pathname), [`/repos/${OFFICE}/pulls`, `/repos/${OFFICE}/pulls/1603/commits`]);
});

test("with --snapshots the program saves one file per candidate, and the report says where and how much", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {}, made = [];
  const fs = { mkdirSync: (path, opts) => made.push([path, opts]), writeFileSync: (path, text) => { written[path] = text; } };
  const stdout = sink(), stderr = sink();
  const code = await main([`${TOWN}#5760`, `${TOWN}#5745`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "case-5760/snapshots/"], { env: {}, fetch: gh.fetch, stdout, stderr, fs });
  assert.equal(code, 0);
  const file = "case-5760/snapshots/postmark-town+postmark-office+pull-1603.json";
  assert.deepEqual(Object.keys(written), [file, "report.json"]);
  assert.deepEqual(made[0], ["case-5760/snapshots", { recursive: true }]);
  const snap = JSON.parse(written[file]);
  assert.equal(snap.complete, true);
  assert.deepEqual(snap.listed_for, [{ bug: `${TOWN}#5760`, how: "named" }]);
  assert.equal(snap.surfaces.reviews.items[0].state, "APPROVED");
  const report = JSON.parse(written["report.json"]);
  const pointer = report.bugs[0].pulls[0].snapshot;
  assert.deepEqual({ ...pointer, taken_at: null }, {
    file, taken_at: null, complete: true, head_sha: HEAD, head_moved: false,
    surfaces: { comments: { state: "complete", count: 1 }, reviews: { state: "complete", count: 1 }, review_comments: { state: "complete", count: 0 } },
  });
  assert.equal(pointer.taken_at, snap.taken_at);
  assert.deepEqual(report.snapshots, { folder: "case-5760/snapshots", saved: 1, incomplete: [], nothing_read: [], earlier_kept: [], not_saved: [], requests: 4 });
  // a snapshot is saved and never searched: the comment that names 5745 does not make this a candidate for it
  assert.deepEqual(report.bugs[1].pulls, []);
  assert.match(stdout.text(), /^snapshots: 1 pull request saved in case-5760\/snapshots\. 4 requests to GitHub\.$/m);
  assert.match(stdout.text(), /It is not a reading of it\.$/m);
});

test("an incomplete snapshot is saved under its own name, and the report and the summary name it", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate({ [`${OFFICE} reviews 1603 1`]: refuse(500) }));
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  const stdout = sink();
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr: sink(), fs }), 0);
  const report = JSON.parse(written["report.json"]);
  const pointer = report.bugs[0].pulls[0].snapshot;
  assert.equal(pointer.complete, false);
  assert.equal(pointer.file, "snaps/postmark-town+postmark-office+pull-1603.incomplete.json");
  assert.deepEqual(pointer.surfaces.reviews, { state: "failed", count: null });
  assert.deepEqual(report.snapshots.incomplete, [`${OFFICE}#1603`]);
  assert.equal(JSON.parse(written[pointer.file]).surfaces.reviews.state, "failed");
  assert.equal(written["snaps/postmark-town+postmark-office+pull-1603.json"], undefined);
  assert.match(stdout.text(), /; incomplete: postmark-town\/postmark-office#1603\./);
});

test("when a snapshot cannot be saved, the report says so and the program exits 1", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {};
  const fs = {
    mkdirSync: () => { throw new Error("EACCES: permission denied, mkdir 'nowhere'"); },
    writeFileSync: (path, text) => { written[path] = text; },
  };
  const stdout = sink(), stderr = sink();
  const code = await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "nowhere"], { env: {}, fetch: gh.fetch, stdout, stderr, fs });
  assert.equal(code, 1);
  const report = JSON.parse(written["report.json"]);
  assert.equal(report.bugs[0].pulls[0].snapshot.file, null);
  assert.match(report.bugs[0].pulls[0].snapshot.not_saved, /EACCES/);
  assert.deepEqual([report.snapshots.saved, report.snapshots.not_saved], [0, [`${OFFICE}#1603`]]);
  assert.match(stdout.text(), /NOT SAVED: postmark-town\/postmark-office#1603/);
});

test("a rate limit met while finding the candidates stops the snapshots too: nothing is asked, and nothing is saved", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate({ [`${OFFICE} commits 1603 1`]: refuse(429) }));
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs }), 0);
  const report = JSON.parse(written["report.json"]);
  assert.deepEqual(report.snapshots, { folder: "snaps", saved: 0, incomplete: [], nothing_read: [`${OFFICE}#1603`], earlier_kept: [], not_saved: [], requests: 0 });
  assert.deepEqual(Object.keys(written), ["report.json"]);
  const pointer = report.bugs[0].pulls[0].snapshot;
  assert.deepEqual([pointer.file, pointer.complete, pointer.head_sha, pointer.not_saved], [null, false, null, "nothing was read, so there was nothing to save"]);
  assert.deepEqual(pointer.surfaces.comments, { state: "unread", count: null });
  assert.equal(gh.asked.length, 2); // the list and the commits that met the limit, and nothing after
});

test("--snapshots needs a folder, and says so without asking GitHub anything", async () => {
  const gh = fakeGitHubWithTalk();
  const stderr = sink();
  assert.equal(await main([`${TOWN}#5760`, "--snapshots"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr, fs: noDisk() }), 2);
  assert.match(stderr.text(), /^bug-prs: --snapshots needs a value/);
  assert.equal(gh.asked.length, 0);
});

// ─── After the first read (the Opus reader's findings) ───────────────────────────────────────────────

/** A disk that refuses everything, for a test that must never write, even when the code under it is wrong. */
const noDisk = () => {
  const touched = [];
  const refuseIt = (what) => (path) => { touched.push(`${what} ${path}`); throw new Error(`a test wrote to the disk: ${what} ${path}`); };
  return { touched, existsSync: () => false, mkdirSync: refuseIt("mkdir"), writeFileSync: refuseIt("write"), renameSync: refuseIt("rename"), unlinkSync: refuseIt("unlink") };
};

/** Comments numbered from..to, as GitHub would list them. */
const commentsNumbered = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => apiComment(from + i, LYRA, `comment ${from + i}`));

test("a long surface that moves while it is read is read twice, joined in order, and called partial", async () => {
  // 150 comments, and the first is deleted between the two pages: the 101st moves up onto page one and
  // is never listed. One reading alone would call 149 entries complete.
  let firstPages = 0;
  const { snap, gh } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: () => (firstPages++ === 0 ? okJson(commentsNumbered(1, 100)) : okJson(commentsNumbered(2, 101))),
    [`${OFFICE} comments 1603 2`]: okJson(commentsNumbered(102, 150)),
  });
  const { comments } = snap.surfaces;
  assert.deepEqual([comments.state, comments.count, comments.pages_read], ["partial", 150, 2]);
  assert.equal(comments.reason, "the list changed while it was being read; it was read twice and both readings are kept, the later one where they differ");
  // every entry either reading saw is there, and the one that slipped across the page edge is back in its place
  assert.deepEqual(comments.items.map((c) => c.id), Array.from({ length: 150 }, (_, i) => i + 1));
  assert.equal(snap.complete, false);
  assert.equal(gh.asked.filter((a) => a.url.includes("/issues/1603/comments")).length, 4);
});

test("a second reading that has every entry but never reached the end of the list has not checked the first", async () => {
  // The second time, GitHub says there is a third page, and then will not give it.
  let secondPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson(commentsNumbered(1, 100)),
    [`${OFFICE} comments 1603 2`]: () => okJson(commentsNumbered(101, 105), secondPages++ === 0 ? {} : { link: '<https://api.github.com/x?page=3>; rel="next"' }),
    [`${OFFICE} comments 1603 3`]: refuse(502),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count], ["partial", 105]);
  assert.match(snap.surfaces.comments.reason, /^it was read a second time to check the first, and that reading did not finish \(stopped at page 3: GitHub answered HTTP 502/);
});

test("an entry only the first reading saw makes the surface partial, though the second found nothing new", async () => {
  // The last comment is deleted between the two readings. The second reading adds nothing, and is one short.
  let secondPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson(commentsNumbered(1, 100)),
    [`${OFFICE} comments 1603 2`]: () => (secondPages++ === 0 ? okJson(commentsNumbered(101, 102)) : okJson(commentsNumbered(101, 101))),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count], ["partial", 102]);
  assert.match(snap.surfaces.comments.reason, /^the list changed while it was being read/);
});

test("two readings that list the same entries but say different things are not called complete, and the later copy is kept", async () => {
  // 101 reviews, and the last goes from APPROVED to DISMISSED between the two readings.
  const reviewsNumbered = (state) => Array.from({ length: 101 }, (_, i) => apiReview(500 + i, RIVET, i === 100 ? state : "COMMENTED", HEAD));
  let secondPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} reviews 1603 1`]: okJson(reviewsNumbered("APPROVED").slice(0, 100)),
    [`${OFFICE} reviews 1603 2`]: () => okJson(reviewsNumbered(secondPages++ === 0 ? "APPROVED" : "DISMISSED").slice(100)),
  });
  const { reviews } = snap.surfaces;
  assert.deepEqual([reviews.state, reviews.count], ["partial", 101]);
  assert.equal(reviews.items.at(-1).state, "DISMISSED");
  assert.match(reviews.reason, /the later one where they differ$/);
});

test("when two readings differ, what the first reading had already said is still said", async () => {
  let firstPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    // the first reading meets an entry that is not one, and is otherwise whole
    [`${OFFICE} comments 1603 1`]: () => (firstPages++ === 0 ? okJson([...commentsNumbered(1, 99), { body: "no id" }]) : okJson(commentsNumbered(1, 100))),
    [`${OFFICE} comments 1603 2`]: okJson(commentsNumbered(101, 110)),
  }, listed(1603));
  assert.equal(snap.surfaces.comments.reason,
    "an entry was not one, and was left out; the list changed while it was being read; it was read twice and both readings are kept, the later one where they differ");
  assert.equal(snap.surfaces.comments.count, 110);
});

test("when the second reading of a long surface does not finish, the first is kept and the surface is partial", async () => {
  let firstPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: () => (firstPages++ === 0 ? okJson(commentsNumbered(1, 100)) : refuse(502)),
    [`${OFFICE} comments 1603 2`]: okJson(commentsNumbered(101, 120)),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count], ["partial", 120]);
  assert.match(snap.surfaces.comments.reason, /^it was read a second time to check the first, and that reading did not finish \(stopped at page 1: GitHub answered HTTP 502/);
});

test("a surface that was not read has no count, in the file and in the report's pointer, so it never reads as none", async () => {
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: refuse(403, { "x-ratelimit-remaining": "0" }),
  });
  assert.deepEqual(snapshotPointer(snap, "f.json").surfaces, {
    comments: { state: "failed", count: null },
    reviews: { state: "unread", count: null },
    review_comments: { state: "unread", count: null },
  });
  assert.deepEqual(SNAPSHOT_SURFACES.map((name) => snap.surfaces[name].count), [null, null, null]);
  // and a surface that was read and is empty says zero
  const quiet = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)) });
  assert.deepEqual(snapshotPointer(quiet.snap, "f.json").surfaces.reviews, { state: "complete", count: 0 });
});

test("no two pull requests share a snapshot's file name, and the name does not depend on how the caller spelled the repository", () => {
  const name = (repo, number = 7) => snapshotFileName({ repo, number });
  assert.equal(name("a-b/c"), "a-b+c+pull-7.json");
  assert.equal(name("a/b-c"), "a+b-c+pull-7.json");
  // an owner can hold an underscore (a managed account's short code), so an underscore cannot be the join
  assert.equal(name("mona_octo/repo"), "mona_octo+repo+pull-7.json");
  assert.notEqual(name("a_b/c"), name("a/b_c"));
  assert.notEqual(name("a/b__c"), name("a__b/c"));
  assert.equal(name("a/b-pull-7", 3), "a+b-pull-7+pull-3.json");
  // GitHub does not tell these apart, and a disk that does would keep two files for one pull request
  assert.equal(name("Postmark-Town/Postmark-Office", 1603), name("postmark-town/postmark-office", 1603));
  assert.equal(incompleteFileName({ repo: "Postmark-Town/Postmark-Office", number: 1603 }), "postmark-town+postmark-office+pull-1603.incomplete.json");
});

test("only a repository as GitHub allows one can name a file, so nothing can be saved outside the folder", async () => {
  for (const good of ["postmark-town/postmark", "a/b", "A1/b.c_d-e", "o/.github", "mona_octo/repo", `${"a".repeat(39)}/${"r".repeat(100)}`]) assert.equal(isRepoName(good), true, good);
  for (const bad of ["x/../../../../repos/o/r", "a/..", "a/.", "../b", "a/b/c", "a", "", "a b/c", "a/b c", "-a/b", "_a/b", "a\\b/c", "a/b\\c", "a/", "a+b/c", "a/b+c",
    `${"a".repeat(40)}/r`, `a/${"r".repeat(101)}`]) {
    assert.equal(isRepoName(bad), false, bad);
    assert.throws(() => snapshotFileName({ repo: bad, number: 7 }), /is not a pull request that can be named as a file/, bad);
  }
  for (const number of [0, -1, 1.5, "7", null]) assert.throws(() => snapshotFileName({ repo: "a/b", number }), /can be named as a file/);
  // and the command line refuses such a repository before it asks GitHub anything, with or without --snapshots
  for (const extra of [[], ["--snapshots", "d/e"]]) {
    const gh = fakeGitHubWithTalk();
    const stderr = sink(), fs = noDisk();
    assert.equal(await main([`${TOWN}#5760`, "--repos", "x/../../../../repos/o/r", ...extra], { env: {}, fetch: gh.fetch, stdout: sink(), stderr, fs }), 2);
    assert.match(stderr.text(), /^bug-prs: --repos: "x\/\.\.\/\.\.\/\.\.\/\.\.\/repos\/o\/r" is not a repository; write owner\/name/);
    assert.equal(gh.asked.length, 0);
    assert.deepEqual(fs.touched, []);
  }
  // a managed account's owner is a repository like any other, and is asked for
  const gh = fakeGitHubWithTalk();
  assert.equal(await main([`${TOWN}#5760`, "--repos", "mona_octo/repo"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs: noDisk() }), 0);
  assert.equal(new URL(gh.asked[0].url).pathname, "/repos/mona_octo/repo/pulls");
});

/** A disk that only remembers what was done to it, and holds whatever `existing` says it holds. */
const recordingDisk = (existing = [], over = {}) => {
  const steps = [];
  const short = (path) => path.replace(/\.\d+-[a-z0-9]+\.part$/, ".<run>.part");
  return {
    steps,
    mkdirSync: () => {}, existsSync: (path) => existing.includes(path), readdirSync: () => [],
    writeFileSync: (path) => { steps.push(`write ${short(path)}`); },
    renameSync: (from, to) => { steps.push(`rename ${short(from)} -> ${to}`); },
    unlinkSync: (path) => { steps.push(`unlink ${short(path)}`); },
    ...over,
  };
};
const WHOLE = "snaps/postmark-town+postmark-office+pull-1603.json";
const BESIDE = "snaps/postmark-town+postmark-office+pull-1603.incomplete.json";
const completeSnap = async () => (await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)) })).snap;
const partialSnap = async () => (await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)), [`${OFFICE} reviews 1603 1`]: refuse(500) })).snap;

test("a snapshot is written whole or not at all: to a name of this run's own beside it, and then renamed", async () => {
  const snap = await completeSnap();
  const fs = recordingDisk();
  assert.equal(saveSnapshot(fs, "snaps", snap).outcome, "saved");
  // the complete file is written, and the incomplete one beside it, now out of date, is cleared
  assert.deepEqual(fs.steps, [`write ${WHOLE}.<run>.part`, `rename ${WHOLE}.<run>.part -> ${WHOLE}`, `unlink ${BESIDE}`]);
  // two runs at once never share a temporary name
  const names = new Set();
  for (let i = 0; i < 20; i++) saveSnapshot(recordingDisk([], { writeFileSync: (path) => { names.add(path); } }), "snaps", snap);
  assert.equal(names.size, 20);
  for (const name of names) assert.match(name, /^snaps\/postmark-town\+postmark-office\+pull-1603\.json\.\d+-[a-z0-9]+\.part$/);
});

test("a complete snapshot that cannot be saved is dropped and said so, and the earlier file that is still there is named", async () => {
  const snap = await completeSnap();
  // the earlier file is open somewhere else, so the rename is refused
  const fs = recordingDisk([WHOLE], { renameSync: () => { throw new Error("EPERM: operation not permitted, rename"); } });
  const { pointer, outcome } = saveSnapshot(fs, "snaps", snap);
  assert.equal(outcome, "not saved");
  assert.deepEqual([pointer.file, pointer.earlier_complete], [null, WHOLE]);
  assert.equal(pointer.not_saved, "EPERM: operation not permitted, rename; this reading was not kept");
  // the temporary file is cleared, and the incomplete file beside it is left alone since nothing replaced it
  assert.deepEqual(fs.steps, [`write ${WHOLE}.<run>.part`, `unlink ${WHOLE}.<run>.part`]);
  // with no earlier file, none is named
  assert.equal(saveSnapshot(recordingDisk([], { renameSync: () => { throw new Error("EPERM"); } }), "snaps", snap).pointer.earlier_complete, undefined);
});

test("through the program, a complete snapshot that cannot be saved says the earlier one was kept, in the report and the summary, and exits 1", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {};
  const fs = {
    mkdirSync: () => {}, existsSync: (path) => path === WHOLE, unlinkSync: () => {},
    writeFileSync: (path, text) => { written[path.replace(/\.\d+-[a-z0-9]+\.part$/, ".part")] = text; },
    renameSync: () => { throw new Error("EPERM: operation not permitted, rename"); },
  };
  const stdout = sink();
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr: sink(), fs }), 1);
  const report = JSON.parse(written["report.json"]);
  const pointer = report.bugs[0].pulls[0].snapshot;
  assert.deepEqual([pointer.file, pointer.earlier_complete, pointer.complete], [null, WHOLE, true]);
  assert.match(pointer.not_saved, /^EPERM.*; this reading was not kept$/);
  assert.deepEqual([report.snapshots.saved, report.snapshots.not_saved, report.snapshots.earlier_kept, report.snapshots.incomplete], [0, [`${OFFICE}#1603`], [`${OFFICE}#1603`], []]);
  assert.match(stdout.text(), /^snapshots: 0 pull requests saved in snaps; an earlier complete snapshot was kept for: postmark-town\/postmark-office#1603; NOT SAVED: postmark-town\/postmark-office#1603\. 4 requests to GitHub\.$/m);
});

test("a good save clears the temporary files a dead run left for that pull request, and no others", async () => {
  const snap = await completeSnap();
  const old = Date.now() - STALE_PART_MS - 60_000, fresh = Date.now() - 1000;
  const there = {
    "postmark-town+postmark-office+pull-1603.json.555-gone.part": old,              // gone before it could be looked at: passed over, and the rest still seen to
    "postmark-town+postmark-office+pull-1603.json.111-aaaa.part": old,              // a dead run's: cleared
    "postmark-town+postmark-office+pull-1603.incomplete.json.222-bbbb.part": old,   // a dead run's: cleared
    "postmark-town+postmark-office+pull-1603.json.333-cccc.part": fresh,            // a run still going: left
    "postmark-town+postmark-office+pull-16030.json.444-dddd.part": old,             // another pull request's: left
    "postmark-town+postmark-office+pull-1603.json": old,                            // not a temporary file: left
  };
  const removed = [];
  const fs = recordingDisk([], {
    readdirSync: () => Object.keys(there),
    statSync: (path) => { const name = path.replace("snaps/", ""); if (name.includes("-gone.")) throw new Error("ENOENT"); return { mtimeMs: there[name] }; },
    unlinkSync: (path) => { removed.push(path.replace("snaps/", "")); },
  });
  assert.equal(saveSnapshot(fs, "snaps", snap).outcome, "saved");
  // the out-of-date incomplete file and the two dead temporary files, and nothing else
  assert.deepEqual(removed.sort(), [
    "postmark-town+postmark-office+pull-1603.incomplete.json",
    "postmark-town+postmark-office+pull-1603.incomplete.json.222-bbbb.part", "postmark-town+postmark-office+pull-1603.json.111-aaaa.part",
  ]);
  // tidying that fails never fails the save
  const stubborn = recordingDisk([], { readdirSync: () => Object.keys(there), statSync: () => ({ mtimeMs: old }), unlinkSync: () => { throw new Error("EBUSY"); } });
  assert.equal(saveSnapshot(stubborn, "snaps", snap).outcome, "saved");
});

test("an incomplete snapshot never replaces a complete one, and one that read nothing is not saved", async () => {
  const partial = await partialSnap();
  let fs = recordingDisk([WHOLE]);
  let saved = saveSnapshot(fs, "snaps", partial);
  assert.deepEqual([saved.outcome, saved.pointer.file, saved.pointer.earlier_complete], ["saved", BESIDE, WHOLE]);
  // it goes to its own name, which the next incomplete run will replace, and the complete file is not touched
  assert.deepEqual(fs.steps, [`write ${BESIDE}.<run>.part`, `rename ${BESIDE}.<run>.part -> ${BESIDE}`]);
  // with no earlier file there is nothing to name
  assert.equal(saveSnapshot(recordingDisk(), "snaps", partial).pointer.earlier_complete, undefined);
  // an incomplete snapshot that cannot be saved still names the earlier file
  saved = saveSnapshot(recordingDisk([WHOLE], { renameSync: () => { throw new Error("ENOSPC: no space left"); } }), "snaps", partial);
  assert.deepEqual([saved.outcome, saved.pointer.file, saved.pointer.earlier_complete, saved.pointer.not_saved], ["not saved", null, WHOLE, "ENOSPC: no space left"]);
  // nothing read: nothing written, and the earlier file is named
  const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1603`]: refuse(429) });
  const nothing = await snapshotPull(listed(1603), { fetch: gh.fetch, now: FIXED });
  assert.equal(snapshotReadSomething(nothing), false);
  fs = recordingDisk([WHOLE]);
  saved = saveSnapshot(fs, "snaps", nothing);
  assert.deepEqual([saved.outcome, saved.pointer.file, saved.pointer.earlier_complete], ["nothing read", null, WHOLE]);
  assert.equal(saved.pointer.not_saved, "nothing was read, so there was nothing to save");
  assert.deepEqual(fs.steps, []);
});

test("a snapshot that read anything is saved, even when the pull request itself could not be read", async () => {
  // the pull request's own read fails, and its comments are still there to read
  const { snap } = await snapshotOf({ [`${OFFICE} pull 1603`]: refuse(500), [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "Still here.")]) });
  assert.equal(snap.pull_read.state, "failed");
  assert.equal(snapshotReadSomething(snap), true);
  const fs = recordingDisk();
  assert.deepEqual([saveSnapshot(fs, "snaps", snap).outcome, fs.steps.length], ["saved", 2]);
  // read, and empty, is still something read
  const { snap: empty } = await snapshotOf({ [`${OFFICE} pull 1603`]: refuse(500) });
  assert.equal(snapshotReadSomething(empty), true);
  // and so is the pull request alone, when none of the three surfaces could be read
  const { snap: headOnly } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: refuse(500), [`${OFFICE} reviews 1603 1`]: refuse(500), [`${OFFICE} review_comments 1603 1`]: refuse(500),
  });
  assert.deepEqual(SNAPSHOT_SURFACES.map((name) => headOnly.surfaces[name].pages_read), [0, 0, 0]);
  assert.equal(snapshotReadSomething(headOnly), true);
});

test("on a real disk: two files at most for a pull request, a complete one replaced only by a complete one, and a bad run costs nothing", async (t) => {
  const { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, utimesSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-snap-")).replaceAll("\\", "/");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = async (routes) => {
    const stdout = sink();
    const code = await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", `${dir}/report.json`, "--snapshots", `${dir}/snaps/`], { env: {}, fetch: fakeGitHubWithTalk(routes).fetch, stdout, stderr: sink() });
    return { code, said: stdout.text(), report: JSON.parse(readFileSync(`${dir}/report.json`, "utf8")) };
  };
  const name = "postmark-town+postmark-office+pull-1603.json", beside = "postmark-town+postmark-office+pull-1603.incomplete.json";
  const whole = `${dir}/snaps/${name}`, pr = `${OFFICE}#1603`;
  const halfRead = { [`${OFFICE} reviews 1603 1`]: refuse(500) };

  // a good run: one file, whole, and nothing temporary left beside it
  let { code, report, said } = await run(officeWithOneCandidate());
  assert.equal(code, 0);
  assert.deepEqual(readdirSync(`${dir}/snaps`), [name]);
  const good = readFileSync(whole, "utf8");
  assert.equal(JSON.parse(good).complete, true);
  assert.equal(report.bugs[0].pulls[0].snapshot.file, whole);

  // a run that meets the rate limit while listing reads nothing: the good file is untouched, and the report says it was kept
  ({ code, report, said } = await run(officeWithOneCandidate({ [`${OFFICE} commits 1603 1`]: refuse(429) })));
  assert.equal(code, 0);
  assert.match(said, /^snapshots: 0 pull requests saved in .+; nothing could be read for: postmark-town\/postmark-office#1603; an earlier complete snapshot was kept for: postmark-town\/postmark-office#1603\. 0 requests to GitHub\.$/m);
  assert.equal(readFileSync(whole, "utf8"), good);
  assert.deepEqual(readdirSync(`${dir}/snaps`), [name]);
  assert.deepEqual([report.snapshots.saved, report.snapshots.nothing_read, report.snapshots.earlier_kept], [0, [pr], [pr]]);
  assert.deepEqual([report.bugs[0].pulls[0].snapshot.file, report.bugs[0].pulls[0].snapshot.earlier_complete], [null, whole]);

  // a run that reads only part is saved beside the good file, never over it
  ({ code, report } = await run(officeWithOneCandidate(halfRead)));
  assert.equal(readFileSync(whole, "utf8"), good);
  assert.deepEqual(readdirSync(`${dir}/snaps`).sort(), [beside, name].sort());
  const firstHalf = readFileSync(`${dir}/snaps/${beside}`, "utf8");
  assert.equal(JSON.parse(firstHalf).surfaces.reviews.state, "failed");
  assert.deepEqual([report.bugs[0].pulls[0].snapshot.file, report.bugs[0].pulls[0].snapshot.earlier_complete], [`${dir}/snaps/${beside}`, whole]);
  assert.deepEqual([report.snapshots.saved, report.snapshots.incomplete, report.snapshots.earlier_kept], [1, [pr], [pr]]);

  // however many half-read runs follow, there are still two files, and the incomplete one is the latest
  for (let i = 0; i < 3; i++) await run(officeWithOneCandidate({ ...halfRead, [`${OFFICE} comments 1603 1`]: okJson([apiComment(20 + i, LYRA, `run ${i}`)]) }));
  assert.deepEqual(readdirSync(`${dir}/snaps`).sort(), [beside, name].sort());
  assert.equal(JSON.parse(readFileSync(`${dir}/snaps/${beside}`, "utf8")).surfaces.comments.items[0].body, "run 2");
  assert.equal(readFileSync(whole, "utf8"), good);

  // the next good run replaces the good file, clears the incomplete one, and clears what a dead run left
  const dead = `${dir}/snaps/${name}.999-dead.part`, living = `${dir}/snaps/${name}.998-live.part`;
  writeFileSync(dead, "{"); writeFileSync(living, "{");
  const longAgo = new Date(Date.now() - STALE_PART_MS - 60_000);
  utimesSync(dead, longAgo, longAgo);
  ({ code, report } = await run(officeWithOneCandidate({ [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, RIVET, "one"), apiComment(12, LYRA, "two")]) })));
  assert.equal(JSON.parse(readFileSync(whole, "utf8")).surfaces.comments.count, 2);
  assert.equal(report.bugs[0].pulls[0].snapshot.earlier_complete, undefined);
  assert.deepEqual(readdirSync(`${dir}/snaps`).sort(), [name, `${name}.998-live.part`].sort());
});

test("the report is never written over a snapshot's file: a destination that is one is refused before GitHub is asked anything", async () => {
  const name = "postmark-town+postmark-office+pull-1587";
  for (const out of [
    `snaps/${name}.json`, `snaps/${name}.incomplete.json`, `snaps\\${name}.json`, `elsewhere/${name}.json`, `${name}.json`,
    `snaps/${name.toUpperCase()}.JSON`, `snaps/${name}.json.4242-abc123.part`, `snaps/${name}.json.`,
    // a path that comes to rest on a snapshot's file, however it ends
    `snaps/${name}.json/`, `snaps/${name}.json\\`, `snaps/${name}.json/.`, `snaps/${name}.json/x/..`, `snaps/x/../${name}.json//`,
    // a drive letter in front of the name, which Windows reads as the folder the run is in
    `C:${name}.json`, `c:${name}.incomplete.json`, `C:\\snaps\\${name}.json`,
  ]) {
    const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    const stderr = sink(), fs = noDisk();
    assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", out], { env: {}, fetch: gh.fetch, stdout: sink(), stderr, fs }), 2, out);
    assert.match(stderr.text(), /^bug-prs: --out: ".+" is a snapshot's file, and the report would be written over it/);
    assert.equal(gh.asked.length, 0, out);
    assert.deepEqual(fs.touched, [], out);
  }
  // a link with a name of its own that leads to a snapshot's file is one too
  const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
  const linked = { ...noDisk(), realpathSync: (path) => (path === "report.json" ? `/somewhere/snaps/${name}.json` : path) };
  assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", "report.json"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs: linked }), 2);
  assert.equal(gh.asked.length, 0);
  // an ordinary name is not refused, in the snapshots' folder or out of it, and neither is one that only resembles a snapshot's
  for (const out of ["report.json", "snaps/report.json", "snaps/pull-1587.json", `snaps/notes-on-${name}.txt`, `snaps/${name}.json/../report.json`]) {
    const ok = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    const written = [];
    assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", out], { env: {}, fetch: ok.fetch, stdout: sink(), stderr: sink(), fs: { mkdirSync: () => {}, writeFileSync: (path) => { written.push(path); } } }), 0, out);
    assert.equal(written.at(-1), out);
  }
  // and without --snapshots there is no snapshot to write over, so the name is the caller's own business
  const plain = fakeGitHubWithTalk(officeWithOneCandidate());
  const wrote = [];
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", `${name}.json`], { env: {}, fetch: plain.fetch, stdout: sink(), stderr: sink(), fs: { writeFileSync: (path) => { wrote.push(path); } } }), 0);
  assert.deepEqual(wrote, [`${name}.json`]);
});

test("a path is named like a snapshot by the part it comes to rest on, and the folder is listed as the saves read it", () => {
  const name = "postmark-town+postmark-office+pull-1587";
  for (const yes of [`${name}.json`, `a/b/${name}.incomplete.json`, `snaps/${name}.json/x/..`, `snaps/${name}.json/./`, `snaps\\x\\..\\${name}.json`, `C:${name}.json`, `${name.toUpperCase()}.JSON`, `${name}.json.1-a.part`]) {
    assert.equal(namedLikeSnapshot(yes), true, yes);
  }
  for (const no of ["report.json", `snaps/${name}.json/../report.json`, `${name}.txt`, "pull-1587.json", "", "..", `snaps/${name}.json/..`]) {
    assert.equal(namedLikeSnapshot(no), false, no);
  }
  // a bare drive is its root for the saves, so it is listed with the separator, not as the folder the run is in
  const listed = [];
  const fs = { statSync: () => ({ dev: 1n, ino: 7n }), readdirSync: (folder) => { listed.push(folder); return [`${name}.json`]; } };
  assert.equal(snapshotFileAt(fs, "C:", "report.json"), `C:/${name}.json`);
  assert.deepEqual(listed, ["C:/"]);
  // a disk that cannot list or cannot say what a file is has nothing to compare, and a list that is not one is no list
  assert.equal(snapshotFileAt({ statSync: () => ({ dev: 1n, ino: 7n }) }, "snaps", "report.json"), null);
  assert.equal(snapshotFileAt({ statSync: () => ({ dev: 1n, ino: 7n }), readdirSync: () => undefined }, "snaps", "report.json"), null);
  assert.equal(snapshotFileAt({ statSync: () => ({ dev: 1n, ino: 7n }), readdirSync: () => { throw new Error("ENOENT"); } }, "snaps", "report.json"), null);
});

test("beside snapshots, a report bound for a device, or for a link that leads to one, is written to it as ever", async () => {
  // a link to a pipe leads somewhere, though no path can be followed to it: the disk is asked, not the path
  const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
  const nowhere = () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  const fs = recordingDisk([], { lstatSync: () => ({ isSymbolicLink: () => true }), realpathSync: nowhere, statSync: () => ({ dev: 1n, ino: 9n, isFile: () => false }), readdirSync: () => [] });
  assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", "/dev/stdout"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs }), 0);
  assert.equal(fs.steps.at(-1), "write /dev/stdout");
  // a Windows named pipe is never asked what it is, since asking opens it and its reader is waiting for the report
  for (const pipe of ["\\\\.\\pipe\\bug-prs-report", "//./pipe/bug-prs-report", "\\\\?\\PIPE\\bug-prs-report"]) {
    const opened = [];
    const ask = (what) => (path) => { if (path === pipe) { opened.push(what); throw new Error("EBUSY"); } return { dev: 1n, ino: 9n, isSymbolicLink: () => false }; };
    const disk = recordingDisk([], { lstatSync: ask("lstat"), statSync: ask("stat"), realpathSync: (path) => { if (path === pipe) { opened.push("realpath"); throw new Error("EBUSY"); } return path; }, readdirSync: () => ["postmark-town+postmark-office+pull-1587.json"] });
    const once = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", pipe], { env: {}, fetch: once.fetch, stdout: sink(), stderr: sink(), fs: disk }), 0, pipe);
    assert.deepEqual([opened, disk.steps.at(-1)], [[], `write ${pipe}`], pipe);
  }
  // and on a real disk, the machine's own null device
  const { mkdtempSync, rmSync, statSync } = await import("node:fs");
  const { tmpdir, devNull } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-null-")).replaceAll("\\", "/");
  try {
    const real = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    const stderr = sink();
    assert.equal(await main(["--pull", `${OFFICE}#1587`, "--snapshots", `${dir}/snaps`, "--out", devNull], { env: {}, fetch: real.fetch, stdout: sink(), stderr }), 0, stderr.text());
    assert.equal(statSync(devNull).isFile(), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a report whose destination turns out to be a snapshot's file on the disk is not written there, and is printed instead", async () => {
  const snapshot = "snaps/postmark-town+postmark-office+pull-1587.json";
  // report.json is the same file as the snapshot the run saves: a link made before the snapshot was, say
  const fileNumber = (path) => (path === "report.json" || path === snapshot ? 7n : 9n);
  const disk = (over = {}) => recordingDisk([], { readdirSync: () => ["postmark-town+postmark-office+pull-1587.json", "report.json"], statSync: (path) => ({ dev: 1n, ino: fileNumber(path) }), ...over });
  const run = async (fs, out = "report.json") => {
    const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    const stdout = sink(), stderr = sink();
    const code = await main(["--pull", `${OFFICE}#1587`, "--snapshots", "snaps", "--out", out], { env: {}, fetch: gh.fetch, stdout, stderr, fs });
    return { code, out: stdout.text(), err: stderr.text(), steps: fs.steps };
  };
  const linked = await run(disk());
  assert.equal(linked.code, 1);
  assert.match(linked.err, /^bug-prs: report\.json is the snapshot's file snaps\/postmark-town\+postmark-office\+pull-1587\.json, so the report was not written there and the JSON is printed instead$/m);
  assert.equal(JSON.parse(linked.out).asked_pulls[0].snapshot.file, snapshot);
  assert.deepEqual(linked.steps.filter((step) => step.includes("report.json")), []);
  // a destination that is a file of its own is written as ever, in the snapshots' folder too
  for (const out of ["other.json", "snaps/report-of-its-own.json"]) {
    const plain = await run(disk(), out);
    assert.deepEqual([plain.code, plain.steps.at(-1)], [0, `write ${out}`], out);
  }
  // a link that leads nowhere, which could be to a snapshot's name this run does not save, is refused
  // before anything is asked or written; one that leads somewhere is written through as ever
  const nowhere = () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  const isLink = { lstatSync: () => ({ isSymbolicLink: () => true }) };
  const dangling = await run(disk({ ...isLink, realpathSync: nowhere, statSync: nowhere }));
  assert.deepEqual([dangling.code, dangling.steps], [2, []]);
  assert.match(dangling.err, /^bug-prs: --out: "report\.json" is a link that leads nowhere, and with --snapshots the report is not written through one/);
  const live = await run(disk(isLink), "other.json");
  assert.deepEqual([live.code, live.steps.at(-1)], [0, "write other.json"]);
  // and a path with nothing at it at all is no link, so it is written as a new file
  const fresh = await run(disk({ lstatSync: nowhere, statSync: nowhere }), "other.json");
  assert.deepEqual([fresh.code, fresh.steps.at(-1)], [0, "write other.json"]);
  // a dead link that could not be seen when the run began, its folder not yet made, is seen before the
  // report is written: nothing is written through it, and the report is printed
  let looks = 0;
  const late = await run(disk({ lstatSync: () => { if (looks++ === 0) nowhere(); return { isSymbolicLink: () => true }; }, realpathSync: nowhere, statSync: (path) => (path === "other.json" ? nowhere() : { dev: 1n, ino: 9n }) }), "other.json");
  assert.equal(late.code, 1);
  assert.match(late.err, /^bug-prs: other\.json is a link that leads nowhere, so the report was not written through it and the JSON is printed instead$/m);
  assert.equal(JSON.parse(late.out).asked_pulls[0].snapshot.file, snapshot);
  assert.deepEqual(late.steps.filter((step) => step.includes("other.json")), []);
  // a disk that gives no file number is asked for the real path instead. The link leads nowhere when the
  // run begins, so it is not refused then, and by the time the report is due it leads to the snapshot
  let asked = 0;
  const realpathSync = (path) => {
    if (path !== "report.json") return path === snapshot ? "C:/snaps/postmark-town+postmark-office+pull-1587.json" : path;
    if (asked++ === 0) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return "C:/Snaps/POSTMARK-TOWN+postmark-office+pull-1587.json";
  };
  const numberless = await run(disk({ statSync: () => ({ dev: 0n, ino: 0n }), realpathSync }));
  assert.equal(numberless.code, 1);
  assert.deepEqual(numberless.steps.filter((step) => step.includes("report.json")), []);
  // a link that already leads to a snapshot's file when the run begins is refused before anything is asked
  const early = await run(disk({ realpathSync: (path) => (path === "report.json" ? "C:/snaps/postmark-town+postmark-office+pull-1587.json" : path) }));
  assert.deepEqual([early.code, early.steps], [2, []]);
  // and a file in the folder that is not a snapshot's is not guarded: the report may be written over an earlier report
  const again = await run(disk({ statSync: () => ({ dev: 1n, ino: 7n }), readdirSync: () => ["report.json"] }), "snaps/report.json");
  assert.deepEqual([again.code, again.steps.at(-1)], [0, "write snaps/report.json"]);
  // without --snapshots the report is written straight to its destination, as it always was
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const straight = recordingDisk();
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs: straight }), 0);
  assert.deepEqual(straight.steps, ["write report.json"]);
});

test("on a real disk: a report aimed at a link that leads to a snapshot not yet saved is refused, and no snapshot is made of it", async (t) => {
  const { mkdtempSync, mkdirSync, rmSync, readdirSync, symlinkSync, lstatSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-dangle-")).replaceAll("\\", "/");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(`${dir}/snaps`);
  try {
    symlinkSync(`${dir}/snaps/postmark-town+postmark-office+pull-1587.json`, `${dir}/report.json`);
  } catch {
    return t.skip("this machine does not allow making a symlink");
  }
  // one discussion read would fail, so only the incomplete file would be saved and the complete one's name is free
  const routes = { [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)), [`${OFFICE} reviews 1587 1`]: refuse(500) };
  const gh = fakeGitHubWithTalk(routes);
  const stderr = sink();
  const code = await main(["--pull", `${OFFICE}#1587`, "--snapshots", `${dir}/snaps`, "--out", `${dir}/report.json`], { env: {}, fetch: gh.fetch, stdout: sink(), stderr });
  assert.equal(code, 2);
  assert.match(stderr.text(), /is a link that leads nowhere/);
  assert.equal(gh.asked.length, 0);
  assert.deepEqual(readdirSync(`${dir}/snaps`), []);
  assert.equal(lstatSync(`${dir}/report.json`).isSymbolicLink(), true);
});

test("on a real disk: a report aimed at a hard link to the earlier complete snapshot leaves the snapshot whole", async (t) => {
  const { mkdtempSync, rmSync, readFileSync, linkSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-link-")).replaceAll("\\", "/");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const whole = `${dir}/snaps/postmark-town+postmark-office+pull-1587.json`;
  const run = async (routes, out) => {
    const stdout = sink(), stderr = sink();
    const code = await main(["--pull", `${OFFICE}#1587`, "--snapshots", `${dir}/snaps`, "--out", out], { env: {}, fetch: fakeGitHubWithTalk(routes).fetch, stdout, stderr });
    return { code, out: stdout.text(), err: stderr.text() };
  };
  const merged = { [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) };
  assert.equal((await run(merged, `${dir}/first-report.json`)).code, 0);
  const good = readFileSync(whole, "utf8");
  try {
    linkSync(whole, `${dir}/report.json`);
  } catch (err) {
    t.skip(`this machine does not allow making a hard link (${err.code})`);
    return;
  }
  // one discussion read fails, so the earlier complete snapshot is kept, and the report is aimed at a link to it
  const { code, out, err } = await run({ ...merged, [`${OFFICE} reviews 1587 1`]: refuse(500) }, `${dir}/report.json`);
  assert.equal(code, 1);
  assert.match(err, /is the snapshot's file .+, so the report was not written there and the JSON is printed instead/);
  assert.equal(readFileSync(whole, "utf8"), good);
  assert.equal(JSON.parse(out).asked_pulls[0].snapshot.earlier_complete, whole);
  // and a path that only comes to rest on the snapshot, spelled another way, is refused before anything is asked
  assert.equal((await run(merged, `${whole}/.`)).code, 2);
  assert.equal(readFileSync(whole, "utf8"), good);
});

test("on a real disk: a run that half reads, told to write its report over the earlier complete snapshot, is refused and the snapshot is whole", async (t) => {
  const { mkdtempSync, rmSync, readFileSync, readdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "bug-prs-out-")).replaceAll("\\", "/");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const whole = `${dir}/snaps/postmark-town+postmark-office+pull-1587.json`;
  const run = (routes, out) => {
    const stderr = sink();
    return main(["--pull", `${OFFICE}#1587`, "--snapshots", `${dir}/snaps`, "--out", out], { env: {}, fetch: fakeGitHubWithTalk(routes).fetch, stdout: sink(), stderr }).then((code) => ({ code, err: stderr.text() }));
  };
  const merged = { [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) };
  assert.equal((await run(merged, `${dir}/report.json`)).code, 0);
  const good = readFileSync(whole, "utf8");
  assert.equal(JSON.parse(good).complete, true);

  // one discussion read fails, and the report is aimed at the complete snapshot's own file
  const { code, err } = await run({ ...merged, [`${OFFICE} reviews 1587 1`]: refuse(500) }, whole);
  assert.equal(code, 2);
  assert.match(err, /is a snapshot's file, and the report would be written over it/);
  assert.equal(readFileSync(whole, "utf8"), good);
  assert.deepEqual(readdirSync(`${dir}/snaps`), ["postmark-town+postmark-office+pull-1587.json"]);
  // a whole read aimed there is refused the same way, so a new snapshot is not lost to its own report either
  assert.equal((await run(merged, whole)).code, 2);
  assert.equal(readFileSync(whole, "utf8"), good);
});

test("an empty --snapshots is refused, since an unset shell variable would give one", async () => {
  for (const empty of ["", "   "]) {
    const gh = fakeGitHubWithTalk(officeWithOneCandidate());
    const stderr = sink(), fs = noDisk();
    assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--snapshots", empty], { env: {}, fetch: gh.fetch, stdout: sink(), stderr, fs }), 2);
    assert.match(stderr.text(), /^bug-prs: --snapshots needs a folder, and was given an empty one/);
    assert.equal(gh.asked.length, 0);
    assert.deepEqual(fs.touched, []);
  }
});

test("through the program, a pull request under several bugs is read once, and every row that lists it says where its snapshot is", async () => {
  // One pull request that names two town bugs outright, and writes a bare #5745, which the office's own
  // numbering makes ambiguous for town bug 5745.
  const gh = fakeGitHubWithTalk(officeWithOneCandidate({
    [`${OFFICE} pulls 1`]: okJson([apiPull(OFFICE, 1603, { body: "Fixes postmark-town/postmark#5760 and postmark-town/postmark#5762. See #5745.", head: HEAD })]),
  }));
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  assert.equal(await main([`${TOWN}#5760`, `${TOWN}#5762`, `${TOWN}#5745`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs }), 0);
  const report = JSON.parse(written["report.json"]);
  assert.deepEqual(report.bugs.map((row) => [row.pulls.length, row.ambiguous.length]), [[1, 0], [1, 0], [0, 1]]);
  const file = "snaps/postmark-town+postmark-office+pull-1603.json";
  const pointers = [report.bugs[0].pulls[0].snapshot, report.bugs[1].pulls[0].snapshot, report.bugs[2].ambiguous[0].snapshot];
  for (const pointer of pointers) assert.equal(pointer?.file, file);
  assert.deepEqual(pointers[1], pointers[0]);
  assert.deepEqual(pointers[2], pointers[0]);
  assert.equal(report.snapshots.requests, 4);
  assert.deepEqual(JSON.parse(written[file]).listed_for, [
    { bug: `${TOWN}#5760`, how: "named" }, { bug: `${TOWN}#5762`, how: "named" }, { bug: `${TOWN}#5745`, how: "ambiguous" },
  ]);
});

test("the program sends its token with every request, the listing's and the snapshot's, and none when there is none", async () => {
  const sent = async (env) => {
    const gh = fakeGitHubWithTalk(officeWithOneCandidate());
    await main([`${TOWN}#5760`, "--repos", OFFICE, "--snapshots", "snaps"], { env, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs: { mkdirSync: () => {}, writeFileSync: () => {} } });
    assert.equal(gh.asked.length, 6); // the list, the commits, and the snapshot's four
    return [...new Set(gh.asked.map((a) => a.headers.Authorization))];
  };
  assert.deepEqual(await sent({ GITHUB_TOKEN: "t-1" }), ["Bearer t-1"]);
  assert.deepEqual(await sent({ GH_TOKEN: "t-2" }), ["Bearer t-2"]);
  assert.deepEqual(await sent({ GITHUB_TOKEN: "t-1", GH_TOKEN: "t-2" }), ["Bearer t-1"]);
  assert.deepEqual(await sent({}), [undefined]);
});

// ─── After the third read ───────────────────────────────────────────────────────────────────────────

test("tidying after a save can never turn the save into a failure", async () => {
  const snap = await completeSnap();
  // a folder that can be written to and not listed
  const unlistable = recordingDisk([], { readdirSync: () => { throw new Error("EPERM: operation not permitted, scandir 'snaps'"); } });
  let saved = saveSnapshot(unlistable, "snaps", snap);
  assert.deepEqual([saved.outcome, saved.pointer.file, saved.pointer.not_saved], ["saved", WHOLE, undefined]);
  // and one where even looking for the incomplete file is refused
  const blind = recordingDisk([], { existsSync: () => { throw new Error("EACCES"); }, unlinkSync: () => { throw new Error("EACCES"); } });
  saved = saveSnapshot(blind, "snaps", snap);
  assert.deepEqual([saved.outcome, saved.pointer.file, saved.pointer.not_saved, saved.pointer.stale_incomplete], ["saved", WHOLE, undefined, undefined]);
  // through the program: saved, said as saved, exit 0
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {};
  const fs = {
    mkdirSync: () => {}, existsSync: () => false, unlinkSync: () => {}, renameSync: (from, to) => { written[to] = written[from]; delete written[from]; },
    writeFileSync: (path, text) => { written[path] = text; }, readdirSync: () => { throw new Error("EPERM: operation not permitted, scandir 'snaps'"); },
  };
  const stdout = sink();
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr: sink(), fs }), 0);
  const report = JSON.parse(written["report.json"]);
  assert.deepEqual([report.snapshots.saved, report.snapshots.not_saved], [1, []]);
  assert.deepEqual([report.bugs[0].pulls[0].snapshot.file, report.bugs[0].pulls[0].snapshot.not_saved], [WHOLE, undefined]);
  assert.ok(written[WHOLE]);
  assert.match(stdout.text(), /^snapshots: 1 pull request saved in snaps\. 4 requests to GitHub\.$/m);
});

test("when a complete save cannot remove the incomplete file it made out of date, the pointer says it is still there", async () => {
  const snap = await completeSnap();
  const fs = recordingDisk([BESIDE], { unlinkSync: () => { throw new Error("EBUSY: resource busy or locked, unlink"); } });
  const { pointer, outcome } = saveSnapshot(fs, "snaps", snap);
  assert.deepEqual([outcome, pointer.file, pointer.stale_incomplete, pointer.not_saved], ["saved", WHOLE, BESIDE, undefined]);
  // removed as it should be, nothing is said
  assert.equal(saveSnapshot(recordingDisk(), "snaps", snap).pointer.stale_incomplete, undefined);
  // and an incomplete save has nothing to remove
  assert.equal(saveSnapshot(recordingDisk([BESIDE]), "snaps", await partialSnap()).pointer.stale_incomplete, undefined);
});

test("a second reading with an entry it could not read does not vouch for the first, and the reason names it", async () => {
  // 101 good comments both times, and the second reading meets one entry with no id beside them.
  let secondPages = 0;
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} comments 1603 1`]: okJson(commentsNumbered(1, 100)),
    [`${OFFICE} comments 1603 2`]: () => (secondPages++ === 0 ? okJson(commentsNumbered(101, 101)) : okJson([...commentsNumbered(101, 101), { body: "no id" }])),
  });
  assert.deepEqual([snap.surfaces.comments.state, snap.surfaces.comments.count], ["partial", 101]);
  assert.equal(snap.surfaces.comments.reason, "on the second reading, an entry was not one, and was left out");
  assert.equal(snap.complete, false);
});

test("a pull request that comes back without its head is not a whole reading, and cannot replace a snapshot that has one", async () => {
  for (const answer of [{ number: 1603 }, { ...apiPullAlone(OFFICE, 1603), head: { sha: "", ref: "x" } }, { ...apiPullAlone(OFFICE, 1603), head: null }]) {
    const { snap } = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(answer) });
    assert.deepEqual(snap.pull_read, { state: "partial", reason: "GitHub's answer was a pull request with no head" });
    assert.deepEqual([snap.complete, snap.head_sha, snap.head_moved], [false, null, null]);
    assert.equal(snap.pull.number, 1603); // what it did say is kept
    assert.equal(snapshotReadSomething(snap), true);
    const fs = recordingDisk([WHOLE]);
    const saved = saveSnapshot(fs, "snaps", snap);
    assert.deepEqual([saved.pointer.file, saved.pointer.earlier_complete], [BESIDE, WHOLE]);
    assert.ok(!fs.steps.some((step) => step.endsWith(`-> ${WHOLE}`)), "the complete file was not replaced");
  }
});

/** 101 reviews as two pages: 100 numbered ones, and then the `tail`. */
const reviewPages = (tail) => {
  const hundred = Array.from({ length: 100 }, (_, i) => ({ ...apiReview(100 + i, RIVET, "COMMENTED", HEAD), submitted_at: `2026-12-01T00:${String(i % 60).padStart(2, "0")}:${String(Math.floor(i / 60)).padStart(2, "0")}Z` }));
  return [hundred, tail];
};

test("a joined list of reviews is ordered by when each was submitted, not by its id, and one not yet submitted goes last", async () => {
  // Review 900 was begun first and submitted last, so its id is the smaller and its time the later.
  const late = { ...apiReview(900, RIVET, "APPROVED", HEAD), submitted_at: "2026-12-09T00:00:00Z" };
  const early = { ...apiReview(901, LYRA, "COMMENTED", HEAD), submitted_at: "2026-12-08T00:00:00Z" };
  const pending = { ...apiReview(50, LYRA, "PENDING", HEAD), submitted_at: null };
  let secondPages = 0;
  const [hundred] = reviewPages([]);
  const { snap } = await snapshotOf({
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} reviews 1603 1`]: okJson(hundred),
    // the first reading sees `late`; the second sees `pending` and `early` as well, in GitHub's order
    [`${OFFICE} reviews 1603 2`]: () => (secondPages++ === 0 ? okJson([late]) : okJson([pending, early, late])),
  });
  const { reviews } = snap.surfaces;
  assert.deepEqual([reviews.state, reviews.count], ["partial", 103]);
  assert.deepEqual(reviews.items.slice(-3).map((r) => r.id), [901, 900, 50]);
  assert.equal(reviews.items[0].id, 100);
});

test("each snapshot is saved as soon as it is read, before the next pull request is asked about", async () => {
  // Two candidates. What was asked of GitHub and what was written to the disk are kept in one list, in order.
  const happened = [];
  const gh = fakeGitHubWithTalk({
    [`${OFFICE} pulls 1`]: okJson([
      apiPull(OFFICE, 1603, { body: "Fixes postmark-town/postmark#5760.", head: HEAD }),
      apiPull(OFFICE, 1604, { body: "Also for postmark-town/postmark#5760.", head: HEAD }),
    ]),
    [`${OFFICE} pull 1603`]: okJson(apiPullAlone(OFFICE, 1603)),
    [`${OFFICE} pull 1604`]: okJson(apiPullAlone(OFFICE, 1604)),
  });
  const fetch = async (url, init) => {
    const m = new URL(url).pathname.match(/\/(?:pulls|issues)\/(160\d)(\/(?:comments|reviews))?$/);
    if (m) happened.push(`asked ${m[1]}`);
    return gh.fetch(url, init);
  };
  const fs = { mkdirSync: () => {}, writeFileSync: (path) => { const m = path.match(/pull-(160\d)\.json$/); if (m) happened.push(`saved ${m[1]}`); } };
  assert.equal(await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch, stdout: sink(), stderr: sink(), fs }), 0);
  assert.deepEqual(happened, [
    "asked 1603", "asked 1603", "asked 1603", "asked 1603", "saved 1603",
    "asked 1604", "asked 1604", "asked 1604", "asked 1604", "saved 1604",
  ]);
  // and the callback is handed each snapshot whole, with the bugs it was listed under
  const seen = [];
  const report = { bugs: [{ bug: { repo: TOWN, number: 5760 }, pulls: [listed(1603), listed(1604)], ambiguous: [] }] };
  const all = await snapshotCandidates(report, { fetch: gh.fetch, now: FIXED, each: (snap) => seen.push(snap) });
  assert.deepEqual(seen, all);
  assert.deepEqual(seen[1].listed_for, [{ bug: `${TOWN}#5760`, how: "named" }]);
});

test("through the program, a repository spelled with capitals still gets its pointer, and one file in small letters", async () => {
  const SHOUTED = "Postmark-Town/Postmark-Office";
  const gh = fakeGitHubWithTalk({
    [`${SHOUTED} pulls 1`]: okJson([apiPull(SHOUTED, 1603, { body: "Fixes postmark-town/postmark#5760.", head: HEAD })]),
    [`${SHOUTED} pull 1603`]: okJson(apiPullAlone(SHOUTED, 1603)),
  });
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  assert.equal(await main([`${TOWN}#5760`, "--repos", SHOUTED, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs }), 0);
  const report = JSON.parse(written["report.json"]);
  assert.equal(report.bugs[0].pulls[0].repo, SHOUTED);
  assert.equal(report.bugs[0].pulls[0].snapshot?.file, WHOLE);
  assert.deepEqual(Object.keys(written), [WHOLE, "report.json"]);
});

// ─── A pull request asked for outright (the Bug Catcher's answer, 2026-12-23) ────────────────────────
// Of the sixteen pull requests linked to one of his cases, four were open, ten merged and two closed
// unmerged, and the listing only ever finds the open ones.

/** A merged pull request as GitHub gives it on its own, and one closed without merging. */
const apiMerged = (repo, number) => ({ ...apiPullAlone(repo, number, { merged: true }), state: "closed", closed_at: "2026-12-22T23:07:00Z", merged_at: "2026-12-22T23:07:00Z" });
const apiClosed = (repo, number) => ({ ...apiPullAlone(repo, number), state: "closed", closed_at: "2026-12-21T10:00:00Z", merged_at: null });

test("a pull request is asked for by its link or as owner/name#123, and nothing else is taken for one", () => {
  const want = { repo: OFFICE, number: 1587, url: `https://github.com/${OFFICE}/pull/1587` };
  for (const good of [
    `https://github.com/${OFFICE}/pull/1587`, `http://www.github.com/${OFFICE}/pull/1587/files`, `https://github.com/${OFFICE}/pull/1587#issuecomment-7975834009`,
    `https://GitHub.com/${OFFICE}/pull/1587?diff=split`, `  ${OFFICE}#1587 `,
  ]) assert.deepEqual(parsePullArg(good), want, good);
  assert.equal(parsePullArg("mona_octo/repo#3").repo, "mona_octo/repo");
  for (const bad of [
    `https://github.com/${OFFICE}/issues/1587`, `https://github.com/${OFFICE}/pulls/1587`, `https://notgithub.com/${OFFICE}/pull/1587`, `https://github.com/${OFFICE}/pull/`,
    "#1587", "postmark-office#1587", "1587", OFFICE, `${OFFICE}#0`, `${OFFICE}#x`, "x/../../r#7", "https://github.com/x/../pull/7", `see ${OFFICE}#1587`,
  ]) assert.throws(() => parsePullArg(bad), /^Error: not a pull request: /, bad);
});

test("a merged or closed pull request asked for outright is saved like any other, with GitHub's own word for its state", async () => {
  const gh = fakeGitHubWithTalk({
    [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)),
    [`${OFFICE} comments 1587 1`]: okJson([apiComment(11, RIVET, "Lead review: MERGE.")]),
    [`${OFFICE} reviews 1587 1`]: okJson([apiReview(31, RIVET, "APPROVED", HEAD)]),
    [`${OFFICE} pull 1500`]: okJson(apiClosed(OFFICE, 1500)),
  });
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  const stdout = sink(), stderr = sink();
  const code = await main(["--pull", `https://github.com/${OFFICE}/pull/1587`, "--pull", `${OFFICE}#1500`, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr, fs });
  assert.equal(code, 0);
  assert.equal(stderr.text(), "");
  // with no bug to look for, no repository's open pull requests are listed: four requests each, and no more
  assert.deepEqual(gh.asked.map((a) => new URL(a.url).pathname), [
    `/repos/${OFFICE}/pulls/1587`, `/repos/${OFFICE}/issues/1587/comments`, `/repos/${OFFICE}/pulls/1587/reviews`, `/repos/${OFFICE}/pulls/1587/comments`,
    `/repos/${OFFICE}/pulls/1500`, `/repos/${OFFICE}/issues/1500/comments`, `/repos/${OFFICE}/pulls/1500/reviews`, `/repos/${OFFICE}/pulls/1500/comments`,
  ]);
  const merged = JSON.parse(written["snaps/postmark-town+postmark-office+pull-1587.json"]);
  assert.deepEqual([merged.complete, merged.asked_for, merged.listed_for], [true, true, []]);
  assert.deepEqual([merged.pull.state, merged.pull.merged, merged.pull.merged_at, merged.pull.closed_at], ["closed", true, "2026-12-22T23:07:00Z", "2026-12-22T23:07:00Z"]);
  // it was never listed, so there is no earlier head to compare
  assert.deepEqual([merged.head_sha, merged.head_sha_when_listed, merged.head_moved], [HEAD, null, null]);
  assert.equal(merged.surfaces.reviews.items[0].state, "APPROVED");
  const closed = JSON.parse(written["snaps/postmark-town+postmark-office+pull-1500.json"]);
  assert.deepEqual([closed.pull.state, closed.pull.merged, closed.pull.merged_at], ["closed", false, null]);
  // it has no bug's row to sit in, so the report lists it on its own
  const report = JSON.parse(written["report.json"]);
  assert.deepEqual([report.bugs, report.coverage], [[], []]);
  assert.deepEqual(report.asked_pulls.map((p) => [p.repo, p.number, p.url, p.snapshot.file, p.snapshot.complete]), [
    [OFFICE, 1587, `https://github.com/${OFFICE}/pull/1587`, "snaps/postmark-town+postmark-office+pull-1587.json", true],
    [OFFICE, 1500, `https://github.com/${OFFICE}/pull/1500`, "snaps/postmark-town+postmark-office+pull-1500.json", true],
  ]);
  assert.equal(report.snapshots.requests, 8);
  assert.equal(stdout.text(), [
    "bug-prs: no bug asked, so no open pull requests were listed",
    "asked for postmark-town/postmark-office#1587: saved",
    "asked for postmark-town/postmark-office#1500: saved",
    "snapshots: 2 pull requests saved in snaps. 8 requests to GitHub.",
    "A snapshot is what was written and by whom. It is not a reading of it.",
    "",
  ].join("\n"));
});

test("a pull request asked for that the listing also found is read once, and is pointed at from its bug's row and from the list of those asked for", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  // asked for twice, spelled two ways, and found by the listing as well
  const code = await main([`${TOWN}#5760`, "--repos", OFFICE, "--pull", "Postmark-Town/Postmark-Office#1603", "--pull", `https://github.com/${OFFICE}/pull/1603/files`, "--out", "report.json", "--snapshots", "snaps"],
    { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs });
  assert.equal(code, 0);
  assert.equal(gh.asked.length, 6); // the list, the commits, and one snapshot's four
  const report = JSON.parse(written["report.json"]);
  assert.equal(report.asked_pulls.length, 1);
  assert.deepEqual(report.asked_pulls[0].snapshot, report.bugs[0].pulls[0].snapshot);
  assert.equal(report.asked_pulls[0].snapshot.file, WHOLE);
  const snap = JSON.parse(written[WHOLE]);
  assert.deepEqual([snap.asked_for, snap.listed_for, snap.head_moved], [true, [{ bug: `${TOWN}#5760`, how: "named" }], false]);
  assert.deepEqual(Object.keys(written), [WHOLE, "report.json"]);
});

test("a pull request the listing found and nobody asked for says so, and the report has no list of those asked for", async () => {
  const gh = fakeGitHubWithTalk(officeWithOneCandidate());
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  await main([`${TOWN}#5760`, "--repos", OFFICE, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs });
  assert.equal(JSON.parse(written[WHOLE]).asked_for, false);
  assert.equal(JSON.parse(written["report.json"]).asked_pulls, undefined);
});

test("a pull request asked for that is not there is not saved, and the report and the summary say so", async () => {
  // 9999 is an issue: GitHub has no pull request by that number, and would answer its comments all the same
  const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 9999`]: refuse(404), [`${OFFICE} comments 9999 1`]: okJson([apiComment(11, LYRA, "Said on an issue.")]) });
  const written = {};
  const fs = { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } };
  const stdout = sink();
  assert.equal(await main(["--pull", `${OFFICE}#9999`, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr: sink(), fs }), 0);
  assert.deepEqual(Object.keys(written), ["report.json"]);
  const report = JSON.parse(written["report.json"]);
  assert.deepEqual([report.asked_pulls[0].snapshot.file, report.asked_pulls[0].snapshot.not_saved], [null, "nothing was read, so there was nothing to save"]);
  assert.deepEqual(report.asked_pulls[0].snapshot.surfaces.comments, { state: "unread", count: null });
  assert.deepEqual(report.snapshots.nothing_read, [`${OFFICE}#9999`]);
  // once GitHub has said there is no such pull request, nothing more is asked about it
  assert.deepEqual(gh.asked.map((a) => new URL(a.url).pathname), [`/repos/${OFFICE}/pulls/9999`]);
  // nothing was listed, so the report's `complete` says neither yes nor no
  assert.equal(report.complete, null);
  // no file is left to say why, so the report does, and a wrong number does not read like a run to try again
  assert.equal(report.asked_pulls[0].snapshot.pull_read.state, "failed");
  assert.match(report.asked_pulls[0].snapshot.pull_read.reason, /HTTP 404/);
  const limited = fakeGitHubWithTalk({ [`${OFFICE} pull 9999`]: refuse(403, { "x-ratelimit-remaining": "0" }) });
  const again = {};
  await main(["--pull", `${OFFICE}#9999`, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: limited.fetch, stdout: sink(), stderr: sink(), fs: { mkdirSync: () => {}, writeFileSync: (path, text) => { again[path] = text; } } });
  const stopped = JSON.parse(again["report.json"]).asked_pulls[0].snapshot;
  assert.deepEqual([stopped.file, stopped.pull_read.state], [null, "failed"]);
  assert.match(stopped.pull_read.reason, /rate limit/);
  assert.match(stdout.text(), /^asked for postmark-town\/postmark-office#9999: not saved$/m);
  assert.match(stdout.text(), /nothing could be read for: postmark-town\/postmark-office#9999/);
});

test("a pull request that is not there is told apart from one that could not be read: only a 404 stops the reading", async () => {
  const talk = { [`${OFFICE} comments 1603 1`]: okJson([apiComment(11, LYRA, "Still here.")]) };
  const gone = await snapshotOf({ [`${OFFICE} pull 1603`]: refuse(404), ...talk });
  assert.equal(gone.gh.asked.length, 1);
  assert.match(gone.snap.pull_read.reason, /HTTP 404/);
  for (const name of ["comments", "reviews", "review_comments"]) {
    assert.deepEqual(gone.snap.surfaces[name], { state: "unread", reason: "not asked: GitHub answered 404 for the pull request itself", pages_read: 0, count: null, items: [] });
  }
  assert.equal(snapshotReadSomething(gone.snap), false);
  for (const status of [403, 500, 502]) {
    const failed = await snapshotOf({ [`${OFFICE} pull 1603`]: refuse(status), ...talk });
    assert.equal(failed.gh.asked.length, 4, String(status));
    assert.equal(failed.snap.surfaces.comments.count, 1, String(status));
  }
});

test("a snapshot's state is GitHub's own word, and is not filled in when GitHub gave none", async () => {
  const { state, ...stateless } = apiPullAlone(OFFICE, 1603);
  const { snap } = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(stateless) });
  assert.equal(snap.pull.state, null);
  const { snap: closed } = await snapshotOf({ [`${OFFICE} pull 1603`]: okJson(apiClosed(OFFICE, 1603)) });
  assert.equal(closed.pull.state, "closed");
});

test("with --pull and no bug the report's complete is null, and with a bug it is the listing's as before", async () => {
  const run = async (argv) => {
    const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)) });
    const written = {};
    await main([...argv, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout: sink(), stderr: sink(), fs: { mkdirSync: () => {}, writeFileSync: (path, text) => { written[path] = text; } } });
    return JSON.parse(written["report.json"]);
  };
  const alone = await run(["--pull", `${OFFICE}#1587`]);
  assert.deepEqual([alone.complete, alone.asked_pulls[0].snapshot.complete], [null, true]);
  const withBug = await run([`${TOWN}#5760`, "--pull", `${OFFICE}#1587`]);
  assert.equal(withBug.complete, true);
});

test("--pull is refused without --snapshots, and when it is not a pull request, before GitHub is asked anything", async () => {
  for (const [argv, why] of [
    [["--pull", `${OFFICE}#1587`], /^bug-prs: --pull needs --snapshots <folder>/],
    [[`${TOWN}#5760`, "--pull", `${OFFICE}#1587`, "--out", "r.json"], /^bug-prs: --pull needs --snapshots <folder>/],
    [["--pull", `https://github.com/${OFFICE}/issues/1587`, "--snapshots", "snaps"], /^bug-prs: not a pull request: /],
    [["--pull", "x/../../r#7", "--snapshots", "snaps"], /^bug-prs: not a pull request: /],
    [["--snapshots", "snaps", "--pull"], /^bug-prs: --pull needs a value/],
    [["--snapshots", "snaps"], /^bug-prs: no bug was named/],
  ]) {
    const gh = fakeGitHubWithTalk();
    const stderr = sink(), fs = noDisk();
    assert.equal(await main(argv, { env: {}, fetch: gh.fetch, stdout: sink(), stderr, fs }), 2, JSON.stringify(argv));
    assert.match(stderr.text(), why);
    assert.equal(gh.asked.length, 0);
    assert.deepEqual(fs.touched, []);
  }
});

test("an incomplete snapshot of a pull request asked for is said as incomplete in the summary", async () => {
  const gh = fakeGitHubWithTalk({ [`${OFFICE} pull 1587`]: okJson(apiMerged(OFFICE, 1587)), [`${OFFICE} reviews 1587 1`]: refuse(500) });
  const stdout = sink();
  await main(["--pull", `${OFFICE}#1587`, "--out", "report.json", "--snapshots", "snaps"], { env: {}, fetch: gh.fetch, stdout, stderr: sink(), fs: { mkdirSync: () => {}, writeFileSync: () => {} } });
  assert.match(stdout.text(), /^asked for postmark-town\/postmark-office#1587: saved, incomplete$/m);
});
