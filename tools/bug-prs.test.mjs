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
const okJson = (data) => ({ ok: true, status: 200, headers: new Map(), json: async () => data });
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
  const { pulls, coverage, rateLimited } = await readOpenPulls(SITE, { fetch: gh.fetch, now: FIXED });
  assert.deepEqual(pulls, []);
  assert.equal(coverage.state, "complete");
  assert.equal(coverage.pulls_read, 0);
  assert.equal(coverage.pages_read, 1);
  assert.equal(coverage.reason, null);
  assert.deepEqual(coverage.surfaces, SURFACES);
  assert.equal(coverage.requested_at, "2026-12-07T02:00:00.000Z");
  assert.equal(rateLimited, false);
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

test("the same input prints the same report", async () => {
  const routes = { [`${SITE} pulls 1`]: okJson([apiPull(SITE, 493, { title: "postmark-town/postmark#4933" })]) };
  const one = await readAndMatch([{ repo: TOWN, number: 4933 }], { repos: [SITE, OFFICE], fetch: fakeGitHub(routes).fetch, now: FIXED });
  const two = await readAndMatch([{ repo: TOWN, number: 4933 }], { repos: [SITE, OFFICE], fetch: fakeGitHub(routes).fetch, now: FIXED });
  assert.equal(JSON.stringify(one), JSON.stringify(two));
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
