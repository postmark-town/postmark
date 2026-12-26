#!/usr/bin/env node
// bug-prs.mjs — which open pull requests name which bug (POS-1318).
//
// WHY: on 2026-12-01 a one-line filter in the Bug Catcher's own round scripts decided whether a resident
// was told the truth about who already had a fix in review (town bug 5058). Those scripts are copied by
// hand from round to round and nobody reviews them. This file is that one step, in the open and tested:
// given a set of bugs and a set of pull requests, say which pull requests name which bug, and show the
// words that made the match.
//
// A MATCH IS A CANDIDATE, NOT PROOF. A pull request that names a bug may fix it, mention it in passing or
// only say it is related. This tool reads what was written and nothing more. Whether a fix is merged or
// live is a separate check, and so is who the work belongs to.
//
// TWO HALVES. The first is text only: it reads titles, bodies and commit messages that the caller hands it
// and never touches the network. The second, further down, reads the open pull requests from GitHub and
// says how much of each repository it managed to read. Run it as a program for both at once:
//
//   node tools/bug-prs.mjs postmark-town/postmark#4933 --out report.json
//
// A SNAPSHOT, when asked for with --snapshots <folder> (CHAT-1009). Finding the candidates is where this
// tool used to stop, and the Bug Catcher then read each one's discussion by hand. With --snapshots, each
// candidate is saved to a file of its own: its head, its comments, its formal reviews and the comments
// left on its diff, each with who wrote it and when. A complete snapshot replaces the one before it, and
// one that is not complete never replaces a complete one. That is gathering and nothing else. A snapshot is
// never searched for references, and it says nothing about what a review means, whether the work is
// merged or live, or whose it is. Those stay the reader's.
//
//   node tools/bug-prs.mjs postmark-town/postmark#4933 --out report.json --snapshots snapshots/
//
// The listing only ever finds OPEN pull requests, and a case's pull requests are mostly merged or closed
// by the time it is handed on. So a pull request can also be asked for outright, with --pull, whatever
// its state, and it is saved the same way:
//
//   node tools/bug-prs.mjs --pull https://github.com/postmark-town/postmark-office/pull/1587 --snapshots snapshots/
//
// HOW A BUG GETS NAMED, and what each form is taken to mean:
//
//   https://github.com/postmark-town/postmark/issues/4933   "url"    names its repository outright
//   postmark-town/postmark#4933                             "full"   names its repository outright
//   postmark#4933                                           "short"  the owner is left off, so it is taken to be
//                                                                    the pull request's own owner, and only when
//                                                                    that makes a repository the caller listed
//   #4933   GH-4933                                         "bare"   an issue in the pull request's OWN
//                                                                    repository, as GitHub itself reads it
//
// A link is read with or without https:// and www., in any letter case, and written /issues/ or /pull/, since
// a repository numbers its issues and its pull requests in one sequence and GitHub sends either to the same
// place. When a link is the target of a markdown link, the target is the reference and the link's own text
// is not read: [#12](https://github.com/postmark-town/postmark-site/issues/12) is the site's 12 wherever it
// is written.
//
// A bare #4933 written in the site's repository is, by that rule, the site's issue 4933 and not the town's.
// People write it meaning the town's bug all the time. So when its number is the number of a bug that was
// asked about, it is not dropped and not counted as a match: it is listed apart, as AMBIGUOUS, for a reader
// to settle. The same goes for a short form whose repository the caller did not list ("site#536").

/** How much text is kept on each side of a reference, so a reader can see it in its sentence. */
export const EXCERPT_RADIUS = 60;

// One pattern, six ways of naming an issue, tried in this order at each place in the text so the longest
// form wins: a link is never also read as a bare number.
//
//   1. a markdown link to an issue   [any text](https://github.com/<owner>/<repo>/issues/<number>)
//   2. a link to an issue            https://github.com/<owner>/<repo>/issues/<number>
//   3. <owner>/<repo>#<number>
//   4. <repo>#<number>
//   5. GH-<number>
//   6. #<number>
//
// The (?<!...) parts look at what comes just BEFORE and refuse a match that starts in the middle of
// something else: a word, a path, another host such as api.github.com, or an HTML entity such as &#39;.
// The (?![A-Za-z0-9]) at the end refuses #123abc, and a link's .../issues/123abc. An underscore on either
// side is let through on purpose: _Fixes #4933_ is how markdown writes italics, and GitHub links it.
// A markdown link may give its target a title, [#12](<link> "title"), and the title is passed over with the
// rest of the link, so the link's text is still not read. A title may hold its own delimiter behind a
// backslash, "the \"guest\" view", and that is passed over too. A quoted title may also end in a
// plain backslash, "a\", which GitHub reads as a title ending in a backslash, so the \\? allows one there.
const issueLink = (owner, repo, number) =>
  String.raw`(?:https?://)?(?:www\.)?github\.com/(?<${owner}>[\w.-]+)/(?<${repo}>[\w.-]+)/(?:issues|pull)/(?<${number}>\d+)(?![A-Za-z0-9])`;
const REFERENCE = new RegExp(
  [
    String.raw`\[[^\]\n]*\]\(\s*<?(?<linkTarget>${issueLink("linkOwner", "linkRepo", "linkNumber")})[^)\s]*(?:\s+(?:"(?:[^"\\\n]|\\.)*\\?"|'(?:[^'\\\n]|\\.)*\\?'|\((?:[^()\\\n]|\\.)*\)))?\s*\)`,
    String.raw`(?<![\w.@-])${issueLink("urlOwner", "urlRepo", "urlNumber")}`,
    String.raw`(?<![A-Za-z0-9/.-])(?<owner>[A-Za-z0-9][\w-]*)/(?<repo>[\w.-]+)#(?<number>\d+)(?![A-Za-z0-9])`,
    String.raw`(?<![A-Za-z0-9/.-])(?<shortRepo>[A-Za-z0-9][\w.-]*)#(?<shortNumber>\d+)(?![A-Za-z0-9])`,
    String.raw`(?<![A-Za-z0-9-])GH-(?<ghNumber>\d+)(?![A-Za-z0-9])`,
    String.raw`(?<![A-Za-z0-9&/])#(?<bare>\d+)(?![A-Za-z0-9])`,
  ].join("|"),
  "gi",
);

/** Repository names are compared without regard to case, as GitHub compares them. */
const sameRepo = (a, b) => a != null && b != null && a.toLowerCase() === b.toLowerCase();

/** The text around a match, on one line, with … where it was cut. */
function excerptAround(text, start, end) {
  const from = Math.max(0, start - EXCERPT_RADIUS);
  const to = Math.min(text.length, end + EXCERPT_RADIUS);
  const middle = text.slice(from, to).replace(/\s+/g, " ").trim();
  return (from > 0 ? "…" : "") + middle + (to < text.length ? "…" : "");
}

/**
 * Every issue reference in one piece of text.
 *
 * `ownRepo` is the repository the text was written in, as "owner/name"; a bare #N belongs to it.
 * `knownRepos` is the caller's list of repositories; a short form is resolved only against it.
 *
 * Each reference is { repo, number, form, matched, excerpt }. `repo` is "owner/name", or null when a
 * short form names a repository that is not on the list. `matched` is the exact text that was read; for a
 * markdown link that is the link's target, since the link's own text is not read.
 */
export function findReferences(text, ownRepo, knownRepos = []) {
  if (typeof text !== "string" || text === "") return [];
  const ownOwner = String(ownRepo).split("/")[0];
  const found = [];

  for (const m of text.matchAll(REFERENCE)) {
    const g = m.groups;
    let repo, number, form;
    let matched = m[0];

    if (g.linkNumber !== undefined) {
      form = "url";
      repo = `${g.linkOwner}/${g.linkRepo}`;
      number = Number(g.linkNumber);
      matched = g.linkTarget;
    } else if (g.urlNumber !== undefined) {
      form = "url";
      repo = `${g.urlOwner}/${g.urlRepo}`;
      number = Number(g.urlNumber);
    } else if (g.number !== undefined) {
      form = "full";
      repo = `${g.owner}/${g.repo}`;
      number = Number(g.number);
    } else if (g.shortNumber !== undefined) {
      form = "short";
      const guess = `${ownOwner}/${g.shortRepo}`;
      repo = knownRepos.find((known) => sameRepo(known, guess)) ?? null;
      number = Number(g.shortNumber);
    } else {
      form = "bare";
      repo = ownRepo;
      number = Number(g.ghNumber ?? g.bare);
    }

    found.push({ repo, number, form, matched, excerpt: excerptAround(text, m.index, m.index + m[0].length) });
  }
  return found;
}

/**
 * Every issue reference in one pull request: its title, its body, and each commit message.
 *
 * `pull` is { repo, number, title, body, commits: [{ sha, message }] }. Each reference also says `where`
 * it was read: "title", "body", or "commit <first seven of the sha>". The first seven are only for a person
 * to read, since two commits can share them: a reference read in a commit also carries the commit's whole
 * `sha`, and that is what tells two commits apart. The same reference written twice in the same place is
 * kept once.
 */
export function referencesInPull(pull, knownRepos = []) {
  const places = [
    ["title", pull.title],
    ["body", pull.body],
    ...(pull.commits ?? []).map((c) => [`commit ${String(c.sha ?? "").slice(0, 7)}`, c.message, String(c.sha ?? "")]),
  ];

  const seen = new Set();
  const all = [];
  for (const [where, text, sha] of places) {
    for (const ref of findReferences(text, pull.repo, knownRepos)) {
      const key = `${where}|${sha ?? ""}|${ref.form}|${(ref.repo ?? "").toLowerCase()}|${ref.number}|${ref.matched}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ ...ref, where, ...(sha !== undefined ? { sha } : {}) });
    }
  }
  return all;
}

/**
 * Pull requests in a fixed order (repository, then number), so the same input always prints the same.
 * Names are compared as plain text, not by the machine's language settings, which differ between machines.
 */
const byRepoThenNumber = (a, b) => (a.repo < b.repo ? -1 : a.repo > b.repo ? 1 : a.number - b.number);

/**
 * For each bug asked about, the pull requests that name it.
 *
 * `bugs` is [{ repo, number }], the caller's own set; nothing outside it is looked for.
 * `pulls` is the pull requests to read, in the shape referencesInPull takes.
 *
 * One row per bug, in the order asked:
 *   { bug: { repo, number }, pulls: [...], ambiguous: [...] }
 * `pulls` holds each pull request that names the bug outright, once, with all its evidence.
 * `ambiguous` holds each pull request that wrote the bug's number in a way that might mean it:
 * a bare #N in a different repository, or a short form whose repository is not on the list.
 */
export function matchBugs(bugs, pulls, knownRepos = []) {
  const read = pulls.map((pull) => ({ pull, refs: referencesInPull(pull, knownRepos) }));

  return bugs.map((bug) => {
    const named = [];
    const ambiguous = [];

    for (const { pull, refs } of read) {
      const sameNumber = refs.filter((ref) => ref.number === bug.number);
      const outright = sameNumber.filter((ref) => sameRepo(ref.repo, bug.repo));
      const unsure = sameNumber.filter(
        (ref) => (ref.form === "bare" && !sameRepo(ref.repo, bug.repo)) || (ref.form === "short" && ref.repo === null),
      );

      const evidence = (refs) =>
        refs.map(({ form, matched, where, sha, excerpt }) => ({ form, matched, where, ...(sha !== undefined ? { sha } : {}), excerpt }));
      if (outright.length > 0) named.push({ repo: pull.repo, number: pull.number, evidence: evidence(outright) });
      else if (unsure.length > 0) ambiguous.push({ repo: pull.repo, number: pull.number, evidence: evidence(unsure) });
    }

    return {
      bug: { repo: bug.repo, number: bug.number },
      pulls: named.sort(byRepoThenNumber),
      ambiguous: ambiguous.sort(byRepoThenNumber),
    };
  });
}

// ── THE GITHUB HALF: READ THE OPEN PULL REQUESTS, AND SAY HOW MUCH WAS READ ──────────────────────────────
//
// Everything above reads text it is handed. This half fetches that text from GitHub's public API and then
// reports two things side by side: the matches, and the COVERAGE, which is how much of each repository was
// actually read. The two cannot be separated. "No pull request names this bug" is only true of what was
// read, so an empty list beside a repository that failed to load is not an answer, and the report says so.
//
// It only ever sends GET requests. `fetch` is passed in, so the tests run it against canned pages with no
// network. A token is optional (GITHUB_TOKEN or GH_TOKEN). Without one GitHub allows about 60 requests an
// hour, and a full read takes one request per page of each list and at least one per open pull request,
// so a busy week will run past it. The report then says which repositories were left unread.

/**
 * The repositories read when the caller names none: the town's five public repositories.
 *
 * Blueprints is the town's documents, and a bug whose fix is words (a guide, the handbook) lands there.
 * It is read last, so a rate limit leaves it unread before it leaves any of the code unread.
 */
export const DEFAULT_REPOS = [
  "postmark-town/postmark",
  "postmark-town/postmark-office",
  "postmark-town/postmark-site",
  "postmark-town/postmark-world",
  "postmark-town/postmark-blueprints",
];

/** What is read of each pull request. Nothing else is searched: not review comments, not the diff. */
export const SURFACES = ["title", "body", "commit messages"];

/** The most open pull requests read from one repository before it stops and says it stopped. */
export const DEFAULT_MAX_PULLS = 300;

/** GitHub lists at most this many commits for one pull request, however many it has. */
export const COMMITS_CAP = 250;

/** How long one request may take before it is counted as not reaching GitHub. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** After this many requests in a row that got no answer at all, nothing more is asked. */
export const GIVE_UP_AFTER = 3;

const API = "https://api.github.com";
const PER_PAGE = 100;

/**
 * One GET, never throwing. Answers { ok: true, data, more } or { ok: false, reason, rateLimited, unreachable }.
 *
 * `more` says whether GitHub has a further page: by its Link header when it sent one, and otherwise by
 * whether this page came back full.
 * A refusal for the rate limit is told apart from any other, because it means every later request will be
 * refused too. GitHub has two: the hourly one (x-ratelimit-remaining at 0) and the one for asking too
 * fast (retry-after). Either can come as 403 or 429.
 * `unreachable` is a request that got no answer at all: no network, or no reply in the time allowed.
 */
async function getJson(fetchFn, url, token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "postmark-bug-prs",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  let res;
  try {
    res = await fetchFn(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    return { ok: false, rateLimited: false, unreachable: true, reason: `could not reach GitHub: ${err?.message ?? err}` };
  }
  const header = (name) => res.headers?.get?.(name) ?? null;
  if (res.ok) {
    let data;
    try {
      data = await res.json();
    } catch (err) {
      return { ok: false, rateLimited: false, unreachable: false, reason: `GitHub's answer was not JSON: ${err?.message ?? err}` };
    }
    const link = header("link");
    const more = link != null ? /rel="next"/.test(link) : Array.isArray(data) && data.length === PER_PAGE;
    return { ok: true, data, more };
  }
  const rateLimited = res.status === 429 || (res.status === 403 && (header("x-ratelimit-remaining") === "0" || header("retry-after") != null));
  if (rateLimited) {
    // A reset time that was not sent, or is not a time, is left out and nothing is made of it.
    const reset = Number(header("x-ratelimit-reset"));
    const when = Number.isFinite(reset) && reset > 0 && reset < 1e11 ? `; it resets at ${new Date(reset * 1000).toISOString()}` : "";
    return { ok: false, rateLimited: true, unreachable: false, reason: `GitHub's rate limit was reached (HTTP ${res.status})${when}` };
  }
  return { ok: false, rateLimited: false, unreachable: false, status: res.status, reason: `GitHub answered HTTP ${res.status} for ${url}` };
}

/**
 * The one door every request goes through. It remembers why asking stopped, and once it has stopped it
 * asks nothing more. `stop` is null, or the reason in a few words: the rate limit, or GitHub not being
 * reached several times running, which a caller with its own time limit should not sit through.
 * `asked` counts the requests that were really sent.
 */
function asker(fetchFn, token) {
  let unreachableRun = 0;
  const door = { stop: null, asked: 0 };
  door.get = async (url) => {
    if (door.stop) return { ok: false, rateLimited: false, unreachable: false, reason: `not asked: ${door.stop}` };
    door.asked++;
    const res = await getJson(fetchFn, url, token);
    unreachableRun = res.unreachable ? unreachableRun + 1 : 0;
    if (res.rateLimited) door.stop = "GitHub's rate limit was reached";
    else if (unreachableRun >= GIVE_UP_AFTER) door.stop = `GitHub could not be reached ${GIVE_UP_AFTER} times in a row`;
    return res;
  };
  return door;
}

/** One pull request as GitHub lists it, cut down to what the report carries. `commits` is filled in after. */
function pullFromApi(repo, item) {
  return {
    repo,
    number: item.number,
    url: item.html_url ?? `https://github.com/${repo}/pull/${item.number}`,
    title: item.title ?? "",
    body: item.body ?? "",
    state: item.state ?? "open",
    draft: item.draft === true,
    // The login can be renamed; the id cannot. `type` is GitHub's own word ("User", "Bot", ...) and is
    // passed on as given. Nothing here guesses that an account is an app from how its name looks.
    author: { login: item.user?.login ?? null, id: item.user?.id ?? null, type: item.user?.type ?? null },
    base: item.base?.ref ?? null,
    head_sha: item.head?.sha ?? null,
    updated_at: item.updated_at ?? null,
    commits: [],
  };
}

/**
 * One reading of a repository's list of open pull requests, oldest first.
 * Answers { items, pages, whole, reason }. `whole` is true only when the list was read to its end.
 */
async function listOpenOnce(door, repo, maxPulls) {
  const items = [];
  const seen = new Set();
  let pages = 0;
  // One page past the limit is asked for, so "more are open" is said only when more were seen.
  const lastPage = Math.ceil(maxPulls / PER_PAGE) + 1;

  for (let page = 1; page <= lastPage; page++) {
    const res = await door.get(`${API}/repos/${repo}/pulls?state=open&sort=created&direction=asc&per_page=${PER_PAGE}&page=${page}`);
    if (!res.ok) return { items, pages, whole: false, reason: `the list of open pull requests stopped at page ${page}: ${res.reason}` };
    if (!Array.isArray(res.data) || res.data.some((item) => !Number.isInteger(item?.number))) {
      return { items, pages, whole: false, reason: `the list of open pull requests at page ${page} was not a list of pull requests` };
    }
    pages = page;
    for (const item of res.data) {
      if (seen.has(item.number)) continue; // listed a second time, because the list moved between two pages
      if (items.length >= maxPulls) {
        return { items, pages, whole: false, reason: `stopped at the limit of ${maxPulls} pull requests; more are open and were not read` };
      }
      seen.add(item.number);
      items.push(item);
    }
    if (res.data.length === 0 || !res.more) return { items, pages, whole: true, reason: null };
  }
  return { items, pages, whole: false, reason: `the list of open pull requests did not end within ${lastPage} pages` };
}

/**
 * Every open pull request in one repository, with its commit messages, and the coverage of that read.
 *
 * Answers { pulls, coverage, stop }. `coverage.state` is one of:
 *   "complete"  every open pull request was listed, and every one's commit messages were read
 *   "partial"   some were read and some were not; `reason` says what stopped it, and what was read is kept
 *   "failed"    the list itself could not be read, so nothing from this repository was searched
 * ("unread" is the fourth state, given by readAndMatch to a repository that was never tried.)
 * `stop` is null, or why nothing more should be asked of GitHub at all. readAndMatch passes one `door` to
 * every repository, so a stop in one is a stop for the rest.
 */
export async function readOpenPulls(repo, { fetch: fetchFn = globalThis.fetch, token, maxPulls = DEFAULT_MAX_PULLS, now = () => new Date(), door = asker(fetchFn, token) } = {}) {
  const coverage = {
    repo,
    state: "failed",
    requested_at: now().toISOString(),
    read_at: null,
    surfaces: SURFACES,
    pulls_read: 0,
    pages_read: 0,
    max_pulls: maxPulls,
    commits_unread: [],
    commits_capped: [],
    reason: null,
  };
  const reasons = [];

  // GitHub hands the list over a page at a time, and the list can move while it is being read: when a
  // pull request on an earlier page closes, every later one moves up, and the one that crosses the page
  // edge is never listed. So a list longer than one page is read twice. Two readings that agree were read
  // from a list that stood still. Two that differ are joined, so nothing either saw is lost, and the
  // coverage says partial, because a list that moved once may have moved again.
  let list = await listOpenOnce(door, repo, maxPulls);
  if (list.whole && list.pages > 1) {
    const again = await listOpenOnce(door, repo, maxPulls);
    const first = new Set(list.items.map((item) => item.number));
    const added = again.items.filter((item) => !first.has(item.number));
    const agree = again.whole && added.length === 0 && again.items.length === list.items.length;
    if (!agree) {
      list = {
        items: [...list.items, ...added],
        pages: list.pages,
        whole: false,
        reason: again.whole
          ? "the list of open pull requests changed while it was being read; it was read twice and both readings are kept"
          : `the list of open pull requests was read a second time to check the first, and that reading did not finish (${again.reason})`,
      };
    }
  }
  if (list.reason) reasons.push(list.reason);
  coverage.pages_read = list.pages;
  const pulls = list.items.map((item) => pullFromApi(repo, item));

  for (const pull of pulls) {
    if (door.stop) {
      coverage.commits_unread.push(pull.number);
      continue;
    }
    let failed = null;
    for (let page = 1; pull.commits.length < COMMITS_CAP; page++) {
      const res = await door.get(`${API}/repos/${repo}/pulls/${pull.number}/commits?per_page=${PER_PAGE}&page=${page}`);
      if (!res.ok || !Array.isArray(res.data)) {
        failed = res.ok ? "the commit list was not a list" : res.reason;
        break;
      }
      // An entry with no sha or no message is text that could not be read. The commits beside it are kept,
      // and the pull request is named as unread, since what that entry said is not known.
      for (const c of res.data) {
        if (typeof c?.sha === "string" && c.sha !== "" && typeof c.commit?.message === "string") pull.commits.push({ sha: c.sha, message: c.commit.message });
        else failed ??= "an entry in the commit list was not a commit";
      }
      if (res.data.length === 0 || !res.more) break;
    }
    if (failed) {
      coverage.commits_unread.push(pull.number);
      if (!reasons.some((r) => r.startsWith("commit messages"))) reasons.push(`commit messages could not be read for some pull requests: ${failed}`);
    } else if (pull.commits.length >= COMMITS_CAP) {
      coverage.commits_capped.push(pull.number);
    }
  }
  if (coverage.commits_unread.length > 0 && !reasons.some((r) => r.startsWith("commit messages"))) {
    reasons.push(`commit messages were not asked for once asking had stopped (${door.stop})`);
  }
  if (coverage.commits_capped.length > 0) {
    reasons.push(`GitHub lists only the first ${COMMITS_CAP} commits of a pull request; any beyond that were not read`);
  }

  coverage.pulls_read = pulls.length;
  coverage.read_at = now().toISOString();
  coverage.reason = reasons.length > 0 ? reasons.join("; ") : null;
  if (reasons.length === 0 && list.whole) coverage.state = "complete";
  else if (list.pages > 0) coverage.state = "partial";
  else coverage.state = "failed";
  return { pulls, coverage, stop: door.stop };
}

/** Where a piece of evidence can be read on GitHub: the commit for a commit message, else the pull request. */
function evidenceLink(pull, evidence) {
  if (evidence.sha) return `${pull.url}/commits/${evidence.sha}`;
  return pull.url;
}

/**
 * The whole answer: read the open pull requests of each repository, and say which name which bug.
 *
 * `bugs` is the caller's own set, [{ repo, number, post? }]. Nothing outside it is looked for. `post`, if
 * given, is the caller's own binding of the bug to its native post; it is handed back untouched and never
 * worked out here.
 *
 * Answers a report that prints the same way for the same input:
 *   { tool, asked_at, complete, note, bugs: [...], coverage: [...] }
 * `complete` is true only when every repository was read whole. When it is false, an empty `pulls` for a
 * bug means only "none in what was read", and `coverage` says what was not. The program sets it to null
 * when no bug was asked and only `--pull` was given, since nothing was listed.
 */
export async function readAndMatch(bugs, { repos = DEFAULT_REPOS, fetch: fetchFn = globalThis.fetch, token, maxPulls = DEFAULT_MAX_PULLS, now = () => new Date(), door = asker(fetchFn, token) } = {}) {
  const askedAt = now().toISOString();
  const coverage = [];
  const allPulls = [];
  let stopped = null;

  // A repository named twice, in any letter case, is read once. A bug asked twice is one row, unless the
  // caller bound it to two different posts, and then it is two rows that each keep their own.
  const wanted = repos.filter((repo, i) => repos.findIndex((other) => sameRepo(other, repo)) === i);
  const sameBug = (a, b) => sameRepo(a.repo, b.repo) && a.number === b.number && JSON.stringify(a.post ?? null) === JSON.stringify(b.post ?? null);
  const asked = bugs.filter((bug, i) => bugs.findIndex((other) => sameBug(other, bug)) === i);

  for (const repo of wanted) {
    if (stopped) {
      coverage.push({
        repo, state: "unread", requested_at: askedAt, read_at: null, surfaces: SURFACES, pulls_read: 0, pages_read: 0,
        max_pulls: maxPulls, commits_unread: [], commits_capped: [], reason: `not tried: ${stopped}`,
      });
      continue;
    }
    const read = await readOpenPulls(repo, { fetch: fetchFn, token, maxPulls, now, door });
    coverage.push(read.coverage);
    allPulls.push(...read.pulls);
    if (read.stop) stopped = `${read.stop} while reading ${repo}`;
  }

  // A short form such as "postmark#4933" is resolved against the repositories read and the bugs' own.
  const known = [...new Set([...wanted, ...asked.map((b) => b.repo)])];
  const byKey = new Map(allPulls.map((p) => [`${p.repo.toLowerCase()}#${p.number}`, p]));
  const detail = (hit) => {
    const pull = byKey.get(`${hit.repo.toLowerCase()}#${hit.number}`);
    const { body, commits, ...shown } = pull;
    return { ...shown, evidence: hit.evidence.map((e) => ({ ...e, link: evidenceLink(pull, e) })) };
  };

  const rows = matchBugs(asked, allPulls, known).map((row, i) => ({
    bug: {
      repo: row.bug.repo,
      number: row.bug.number,
      url: `https://github.com/${row.bug.repo}/issues/${row.bug.number}`,
      ...(asked[i].post !== undefined ? { post: asked[i].post } : {}),
    },
    pulls: row.pulls.map(detail),
    ambiguous: row.ambiguous.map(detail),
  }));

  return {
    tool: "bug-prs",
    asked_at: askedAt,
    // with no repository read there is nothing to be complete about
    complete: coverage.length > 0 && coverage.every((c) => c.state === "complete"),
    note: "A match is a candidate, not proof of a fix or of whose work it is. An empty list means none only within coverage that is complete.",
    bugs: rows,
    coverage,
  };
}

// ─── THE SNAPSHOT ────────────────────────────────────────────────────────────────────────────────────
// What follows saves each candidate's discussion, for the reader's next round to pick up (CHAT-1009).
// It gathers. It does not read what it gathers: nothing here says what a review means, whether a pull
// request is merged or live, or whose the work is.

/** Where a pull request is talked about. GitHub keeps the three apart, and so does a snapshot. */
export const SNAPSHOT_SURFACES = ["comments", "reviews", "review_comments"];

/** The most pages read of one surface of one pull request: this many hundreds of entries, and then it says it stopped. */
export const SNAPSHOT_PAGES_CAP = 10;

export const SNAPSHOT_NOTE =
  "A snapshot is what was written on a pull request, by whom and when, as GitHub had it at taken_at, with GitHub's own word for the pull request's " +
  "state. It is not a reading of any of it: it does not say what a review means, whether the work is live, or whose it is. " +
  "A surface that is not complete may be missing entries.";

/** An account as GitHub names it. The login can be renamed and the id cannot; `type` is GitHub's own word. */
const account = (user) => ({ login: user?.login ?? null, id: user?.id ?? null, type: user?.type ?? null });

/** What is kept of each entry. `author_association` and a review's `state` are GitHub's own words, passed on as given. */
const SNAPSHOT_SHAPES = {
  // the conversation under the pull request
  comments: (c) => ({
    id: c.id, url: c.html_url ?? null, author: account(c.user), author_association: c.author_association ?? null,
    created_at: c.created_at ?? null, updated_at: c.updated_at ?? null, body: c.body ?? "",
  }),
  // a formal review: `commit_id` is the commit it was made against, which may no longer be the head
  reviews: (r) => ({
    id: r.id, url: r.html_url ?? null, author: account(r.user), author_association: r.author_association ?? null,
    state: r.state ?? null, submitted_at: r.submitted_at ?? null, commit_id: r.commit_id ?? null, body: r.body ?? "",
  }),
  // a comment left on the diff, inside a review or in answer to one
  review_comments: (c) => ({
    id: c.id, url: c.html_url ?? null, author: account(c.user), author_association: c.author_association ?? null,
    created_at: c.created_at ?? null, updated_at: c.updated_at ?? null,
    review_id: c.pull_request_review_id ?? null, in_reply_to_id: c.in_reply_to_id ?? null,
    commit_id: c.commit_id ?? null, original_commit_id: c.original_commit_id ?? null,
    path: c.path ?? null, line: c.line ?? null, original_line: c.original_line ?? null, body: c.body ?? "",
  }),
};

const SNAPSHOT_PATHS = {
  comments: (repo, number) => `${API}/repos/${repo}/issues/${number}/comments`,
  reviews: (repo, number) => `${API}/repos/${repo}/pulls/${number}/reviews`,
  review_comments: (repo, number) => `${API}/repos/${repo}/pulls/${number}/comments`,
};

/** One reading of a surface, page by page. Answers { items, pages, whole, reasons }, the entries as GitHub gave them. */
async function listSurfaceOnce(door, base) {
  const items = [];
  const seen = new Set();
  const reasons = [];
  let pages = 0;
  let whole = false;
  for (let page = 1; page <= SNAPSHOT_PAGES_CAP; page++) {
    const res = await door.get(`${base}?per_page=${PER_PAGE}&page=${page}`);
    if (!res.ok || !Array.isArray(res.data)) {
      reasons.push(res.ok ? `page ${page} was not a list` : `stopped at page ${page}: ${res.reason}`);
      break;
    }
    pages = page;
    for (const item of res.data) {
      // An entry with no id is something that could not be read. The ones beside it are kept.
      if (!Number.isInteger(item?.id)) {
        if (!reasons.includes("an entry was not one, and was left out")) reasons.push("an entry was not one, and was left out");
        continue;
      }
      if (seen.has(item.id)) continue; // listed twice, because the list moved between two pages
      seen.add(item.id);
      items.push(item);
    }
    if (res.data.length === 0 || !res.more) { whole = true; break; }
    if (page === SNAPSHOT_PAGES_CAP) reasons.push(`stopped after ${SNAPSHOT_PAGES_CAP} pages; there are more entries and they were not read`);
  }
  return { items, pages, whole, reasons };
}

/**
 * One surface of one pull request, every page of it, oldest first as GitHub lists it.
 * Answers { state, reason, pages_read, count, items }, with `state` one of:
 *   "complete"  read to its end, and every entry was one
 *   "partial"   some of it was read; `reason` says what stopped it, and what was read is kept
 *   "failed"    none of it could be read
 *   "unread"    not asked for, because asking had already stopped
 * `count` is how many entries were kept, and null when the surface was not read at all, so that "none"
 * is never said of something nobody looked at.
 *
 * A list longer than one page can move while it is being read: when an entry on the first page is
 * deleted, every later one moves up, and the one that crosses the page edge is never listed. So such a
 * list is read twice, as the list of open pull requests is. Two readings that agree, entry for entry and
 * word for word, stood still. Two that differ in any way are joined and the surface says partial: an
 * entry both saw is kept as the later reading had it, one that only either saw is kept too, and the
 * whole is put back in order, oldest first. A comment added or edited between the two readings is
 * enough to make them differ, and partial is then the truth: the list was moving.
 */
async function readSurface(door, base, shape) {
  if (door.stop) return { state: "unread", reason: `not asked: ${door.stop}`, pages_read: 0, count: null, items: [] };
  const first = await listSurfaceOnce(door, base);
  let items = first.items.map(shape);
  const reasons = [...first.reasons];
  if (first.whole && first.pages > 1) {
    const again = await listSurfaceOnce(door, base);
    const later = again.items.map(shape);
    const alike = later.length === items.length && later.every((item, i) => JSON.stringify(item) === JSON.stringify(items[i]));
    // A second reading only vouches for the first when it had no trouble of its own, which a reading that
    // did not reach the end always has, and the two say the same.
    if (!(again.reasons.length === 0 && alike)) {
      // The later reading's copy of an entry wins, and nothing either reading saw is dropped.
      const joined = new Map(items.map((item) => [item.id, item]));
      for (const item of later) joined.set(item.id, item);
      // Oldest first, by the time each entry carries, and by id where two carry the same. An entry with
      // no time at all (a review not yet submitted) goes after every entry that has one.
      const when = (item) => item.created_at ?? item.submitted_at ?? null;
      items = [...joined.values()].sort((a, b) => {
        const x = when(a), y = when(b);
        if (x === y) return a.id - b.id;
        if (x === null) return 1;
        if (y === null) return -1;
        return x < y ? -1 : 1;
      });
      // Each reason here is what makes the surface partial.
      if (!again.whole) {
        reasons.push(`it was read a second time to check the first, and that reading did not finish (${again.reasons.join("; ")})`);
      } else {
        if (!alike) reasons.push("the list changed while it was being read; it was read twice and both readings are kept, the later one where they differ");
        for (const reason of again.reasons) {
          if (!reasons.includes(reason)) reasons.push(`on the second reading, ${reason}`);
        }
      }
    }
  }
  const state = first.whole && reasons.length === 0 ? "complete" : first.pages > 0 ? "partial" : "failed";
  return {
    state,
    reason: reasons.length > 0 ? reasons.join("; ") : null,
    pages_read: first.pages,
    count: state === "failed" ? null : items.length,
    items,
  };
}

/**
 * One candidate, saved: its head and what was written on it.
 *
 * `candidate` is a pull request as the report lists it ({ repo, number, url, head_sha, ... }). It costs
 * four requests when no surface runs past a hundred entries: the pull request itself, for its head as it
 * stands now, and one for each surface. A surface that runs past a hundred is read twice, to see that it
 * stood still, so it costs two requests for each hundred entries: seven in all for 101 comments.
 *
 * `head_moved` says whether the head changed between the listing and this read: true, false, or null when
 * one of the two is not known. `pull_read.state` is "complete", "partial" when the pull request came back
 * without its head, "failed" or "unread". `complete` is true only when the pull request and all three
 * surfaces were read whole.
 */
export async function snapshotPull(candidate, { fetch: fetchFn = globalThis.fetch, token, now = () => new Date(), door = asker(fetchFn, token) } = {}) {
  const { repo, number } = candidate;
  const snap = {
    tool: "bug-prs",
    kind: "pull-request-snapshot",
    note: SNAPSHOT_NOTE,
    repo,
    number,
    url: candidate.url ?? `https://github.com/${repo}/pull/${number}`,
    taken_at: now().toISOString(),
    complete: false,
    head_sha: null,
    head_sha_when_listed: candidate.head_sha ?? null,
    head_moved: null,
    pull: null,
    pull_read: { state: "unread", reason: null },
    surfaces: {},
  };

  let notThere = false;
  if (door.stop) {
    snap.pull_read.reason = `not asked: ${door.stop}`;
  } else {
    const res = await door.get(`${API}/repos/${repo}/pulls/${number}`);
    if (res.ok && Number.isInteger(res.data?.number)) {
      const { body, commits, ...shown } = pullFromApi(repo, res.data);
      // Where the head lives says whose branch it is; a fork that was deleted comes back as null.
      snap.pull = {
        // The state is GitHub's own word or nothing: the listing's "open" is never filled in for it here.
        ...shown, state: res.data.state ?? null, head_ref: res.data.head?.ref ?? null, head_repo: res.data.head?.repo?.full_name ?? null, created_at: res.data.created_at ?? null,
        // Open, closed or merged is GitHub's to say, and these are its own fields, passed on as given.
        // Merged is not live: whether a merged change has shipped is not something GitHub knows.
        closed_at: res.data.closed_at ?? null, merged: res.data.merged ?? null, merged_at: res.data.merged_at ?? null,
      };
      // The head is what a snapshot is for. An answer without one is kept for what it does say, and is
      // not a whole reading, so it can never replace a snapshot that has its head.
      const hasHead = typeof shown.head_sha === "string" && shown.head_sha !== "";
      snap.pull_read = hasHead ? { state: "complete", reason: null } : { state: "partial", reason: "GitHub's answer was a pull request with no head" };
      snap.head_sha = hasHead ? shown.head_sha : null;
      if (snap.head_sha && snap.head_sha_when_listed) snap.head_moved = snap.head_sha !== snap.head_sha_when_listed;
    } else {
      snap.pull_read = { state: "failed", reason: res.ok ? "GitHub's answer was not a pull request" : res.reason };
      // A 404 is GitHub saying it has no pull request by this number that this run may read. An issue has
      // the same number space and answers the comments request, so its talk would be saved as a pull request's.
      notThere = !res.ok && res.status === 404;
    }
  }
  for (const name of SNAPSHOT_SURFACES) {
    snap.surfaces[name] = notThere
      ? { state: "unread", reason: "not asked: GitHub answered 404 for the pull request itself", pages_read: 0, count: null, items: [] }
      : await readSurface(door, SNAPSHOT_PATHS[name](repo, number), SNAPSHOT_SHAPES[name]);
  }
  snap.complete = snap.pull_read.state === "complete" && SNAPSHOT_SURFACES.every((name) => snap.surfaces[name].state === "complete");
  return snap;
}

/**
 * A snapshot of every pull request a report lists, named or ambiguous, each taken once however many bugs
 * it is listed under. Answers the snapshots in the order the report first lists them. `listed_for` says
 * which of the asked bugs each was listed under and how, copied from the report and nothing more.
 * `each`, if given, is handed every snapshot as soon as it is read and before the next is asked for, so a
 * caller can save it then, and a run that is stopped part-way keeps what it had already read.
 * `asked` is pull requests asked for outright, [{ repo, number, url? }], whatever their state: each gets
 * a snapshot too, after the report's own, and one the report also lists is still read only once. A
 * snapshot's `asked_for` says whether it was asked for outright.
 */
export async function snapshotCandidates(report, { fetch: fetchFn = globalThis.fetch, token, now = () => new Date(), door = asker(fetchFn, token), each, asked = [] } = {}) {
  const candidates = new Map();
  for (const row of report.bugs) {
    for (const [how, list] of [["named", row.pulls], ["ambiguous", row.ambiguous]]) {
      for (const pull of list) {
        const key = `${pull.repo.toLowerCase()}#${pull.number}`;
        if (!candidates.has(key)) candidates.set(key, { pull, listed_for: [] });
        candidates.get(key).listed_for.push({ bug: `${row.bug.repo}#${row.bug.number}`, how });
      }
    }
  }
  for (const pull of asked) {
    const key = `${pull.repo.toLowerCase()}#${pull.number}`;
    // One that was not listed has no head from the listing, so `head_moved` is null for it.
    if (!candidates.has(key)) candidates.set(key, { pull: { repo: pull.repo, number: pull.number, url: pull.url }, listed_for: [] });
    candidates.get(key).asked_for = true;
  }
  const snapshots = [];
  for (const { pull, listed_for, asked_for = false } of candidates.values()) {
    const snap = { ...(await snapshotPull(pull, { now, door })), listed_for, asked_for };
    snapshots.push(snap);
    each?.(snap);
  }
  return snapshots;
}

/**
 * Whether `repo` is "owner/name" as GitHub allows one to be: an owner of up to 39 letters, digits,
 * hyphens and underscores (a managed account's short code comes after an underscore), and a name of up
 * to 100 letters, digits, dots, hyphens and underscores that is not "." or "..". Anything else is not a
 * repository, and must never become part of a path.
 */
export function isRepoName(repo) {
  const parts = String(repo).split("/");
  if (parts.length !== 2) return false;
  const [owner, name] = parts;
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(owner) && /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== "." && name !== "..";
}

/**
 * The name a pull request's snapshot files start with: "owner+name+pull-N", in small letters.
 * No owner and no repository can hold a "+", so no two pull requests share a name, and GitHub does not
 * tell "Postmark-Town" from "postmark-town", so neither does this. Throws for anything that is not a
 * repository and a pull request's number, so nothing a caller passes in can name a file outside the folder.
 */
export function snapshotFileStem(snap) {
  if (!isRepoName(snap.repo) || !Number.isInteger(snap.number) || snap.number < 1) {
    throw new Error(`"${snap.repo}#${snap.number}" is not a pull request that can be named as a file`);
  }
  const [owner, name] = snap.repo.toLowerCase().split("/");
  return `${owner}+${name}+pull-${snap.number}`;
}

/** The file a complete snapshot is saved under, and the one an incomplete snapshot is. Two at most for a pull request. */
export const snapshotFileName = (snap) => `${snapshotFileStem(snap)}.json`;
export const incompleteFileName = (snap) => `${snapshotFileStem(snap)}.incomplete.json`;

/**
 * Whether a path's last part begins with a snapshot's file name, complete or incomplete, in any letter
 * case. Whatever follows the name counts too, since the temporary file a save writes first begins with it.
 * The last part is the one the path comes to rest on: a separator at the end, a "." and a part undone by
 * the ".." after it name nothing of their own, and neither does a drive letter in front ("C:name").
 */
export function namedLikeSnapshot(path) {
  const parts = [];
  for (const part of String(path).replace(/^[A-Za-z]:/, "").split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return /^[\w.-]+\+[\w.-]+\+pull-\d+(\.incomplete)?\.json/i.test(parts.at(-1) ?? "");
}

/**
 * Whether two paths are one file on the disk: the same device and file number, which a link, a short name
 * or another spelling of the path cannot hide. Where the disk gives no file number, the same real path.
 * A path with nothing at it is no file, so it is not the same as any.
 */
function sameFile(files, a, b) {
  try {
    const x = files.statSync(a, { bigint: true }), y = files.statSync(b, { bigint: true });
    if (x.ino && y.ino) return x.dev === y.dev && x.ino === y.ino;
    const real = files.realpathSync.native ?? files.realpathSync;
    return real(a).toLowerCase() === real(b).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * A Windows named pipe, by its name. Asking the disk what one is opens it, which uses up a connection its
 * reader was keeping for the report, so a pipe is never asked. No snapshot is kept among the pipes.
 */
const isPipeName = (path) => /^[\\/]{2}[.?][\\/]pipe[\\/]/i.test(String(path));

/**
 * Whether a path is a link that leads nowhere. What a link leads to is asked of the disk and not read
 * off its path, since a pipe is somewhere and has no path to follow.
 */
function leadsNowhere(files, path) {
  if (isPipeName(path)) return false;
  try {
    if (files.lstatSync?.(path)?.isSymbolicLink?.() !== true) return false;
  } catch {
    return false; // nothing is there, so it is no link
  }
  try { files.statSync(path); } catch { return true; }
  return false;
}

/**
 * The snapshot's file in `folder` that `out` is, or null. Asked once the snapshots are saved and before the
 * report is written, since a path that named nothing when the run began can be a snapshot's file by now.
 */
export function snapshotFileAt(files, folder, out) {
  if (!files.statSync || !files.readdirSync || isPipeName(out)) return null;
  let names;
  // The separator makes a bare drive ("C:") its root, as the saves read it, and not the folder the run is in.
  try { names = files.readdirSync(`${folder}/`) ?? []; } catch { return null; }
  for (const name of names) {
    if (namedLikeSnapshot(name) && sameFile(files, out, `${folder}/${name}`)) return `${folder}/${name}`;
  }
  return null;
}

/** Whether a snapshot read anything at all. One that did not is never saved, since it holds nothing. */
export const snapshotReadSomething = (snap) => ["complete", "partial"].includes(snap.pull_read.state) || SNAPSHOT_SURFACES.some((name) => snap.surfaces[name].pages_read > 0);

/**
 * What the report says about a snapshot: where it is, and enough to see at a glance whether to open it.
 * Each surface gives its state beside its count, and the count is null when the surface was not read.
 * When nothing was read and so nothing was saved, saveSnapshot adds `pull_read`, the state and reason of the
 * pull request's own read, since no file is left to say why.
 */
export function snapshotPointer(snap, file) {
  return {
    file,
    taken_at: snap.taken_at,
    complete: snap.complete,
    head_sha: snap.head_sha,
    head_moved: snap.head_moved,
    surfaces: Object.fromEntries(SNAPSHOT_SURFACES.map((name) => [name, { state: snap.surfaces[name].state, count: snap.surfaces[name].count }])),
  };
}

/** A temporary file older than this was left by a run that died, and is cleared on the next good save. */
export const STALE_PART_MS = 60 * 60 * 1000;

/** One file, written whole or not at all: to a temporary name of this run's own beside it, and then renamed. */
function writeWhole(files, file, text) {
  if (!files.renameSync) return files.writeFileSync(file, text);
  const part = `${file}.${process.pid}-${Math.random().toString(36).slice(2, 10)}.part`;
  try {
    files.writeFileSync(part, text);
    files.renameSync(part, file);
  } catch (err) {
    try { files.unlinkSync?.(part); } catch { /* nothing was left behind, or it cannot be removed */ }
    throw err;
  }
}

/** Remove a file if it can be removed, and say nothing if it cannot: tidying never fails a save. */
function removeQuietly(files, file) {
  try { files.unlinkSync?.(file); } catch { /* it stays */ }
}

/**
 * After a complete save: clear what it made out of date. Nothing here can fail the save, which has
 * already happened. Answers the incomplete file's path when it is still there and could not be removed,
 * and null otherwise.
 */
function tidyAfterComplete(files, folder, snap, beside) {
  removeQuietly(files, beside);
  let left = null;
  try {
    if (files.existsSync?.(beside)) left = beside;
  } catch { /* if it cannot be looked for, nothing is claimed about it */ }
  // Temporary files a dead run left for this pull request. One younger than STALE_PART_MS may belong to
  // a run that is still going, and is left alone.
  try {
    const stem = snapshotFileStem(snap);
    for (const name of files.readdirSync?.(folder) ?? []) {
      if (!name.startsWith(`${stem}.`) || !name.endsWith(".part")) continue;
      let age = 0;
      try { age = Date.now() - files.statSync(`${folder}/${name}`).mtimeMs; } catch { continue; }
      if (age > STALE_PART_MS) removeQuietly(files, `${folder}/${name}`);
    }
  } catch { /* a folder that can be written but not listed keeps its leftovers */ }
  return left;
}

/**
 * Save one snapshot under `folder`, and answer what the report should say about it.
 *
 * A pull request has two files at most:
 *   "<stem>.json"             its last COMPLETE snapshot. Only a complete snapshot ever replaces it.
 *   "<stem>.incomplete.json"  its last INCOMPLETE one, replaced by the next incomplete one and removed
 *                             by the next complete save, which makes it out of date.
 * A snapshot that READ NOTHING is not saved. So a run that meets the rate limit cannot destroy what an
 * earlier run gathered. Whenever this run did not write the complete file and one is still there, the
 * pointer names it as `earlier_complete`: after an incomplete run, an empty one, or a save that failed.
 * A complete snapshot that cannot be saved is dropped, and `not_saved` says so. When a complete save
 * could not remove the incomplete file it made out of date, the pointer names it as `stale_incomplete`.
 *
 * Answers { pointer, outcome }, with `outcome` one of "saved", "nothing read" or "not saved".
 */
export function saveSnapshot(files, folder, snap) {
  const pointer = snapshotPointer(snap, null);
  let outcome = "saved";
  let whole = null, beside = null, saved = false;
  try {
    whole = `${folder}/${snapshotFileName(snap)}`;
    beside = `${folder}/${incompleteFileName(snap)}`;
    if (!snapshotReadSomething(snap)) {
      pointer.not_saved = "nothing was read, so there was nothing to save";
      // No file will say why, so the report does: a number GitHub has no pull request by is not worth
      // asking again, and a run the rate limit stopped is.
      pointer.pull_read = { ...snap.pull_read };
      outcome = "nothing read";
    } else {
      files.mkdirSync?.(folder, { recursive: true });
      const file = snap.complete ? whole : beside;
      writeWhole(files, file, JSON.stringify(snap, null, 2) + "\n");
      pointer.file = file;
      saved = true;
    }
  } catch (err) {
    pointer.not_saved = snap.complete && whole ? `${err.message}; this reading was not kept` : err.message;
    outcome = "not saved";
  }
  // The save is done by now, and nothing below can turn it into a failure.
  if (saved && snap.complete) {
    const left = tidyAfterComplete(files, folder, snap, beside);
    if (left) pointer.stale_incomplete = left;
  }
  // Said in every case where this run did not write the complete file and one is still on the disk.
  try {
    if (whole && pointer.file !== whole && files.existsSync?.(whole)) pointer.earlier_complete = whole;
  } catch { /* if the folder cannot be looked at, nothing is claimed about it */ }
  return { pointer, outcome };
}

/** A few plain lines a person can read; the JSON is the authority and this only points at it. */
export function summarize(report) {
  const lines = [];
  const s = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // With no bug asked, nothing was listed, and "incomplete" would be said of a search that was never made.
  const listed = report.bugs.length > 0 || report.coverage.length > 0;
  if (listed) lines.push(`bug-prs: ${s(report.bugs.length, "bug", "bugs")} asked, ${s(report.coverage.length, "repository", "repositories")}, coverage ${report.complete ? "COMPLETE" : "INCOMPLETE"}`);
  else lines.push("bug-prs: no bug asked, so no open pull requests were listed");
  for (const row of report.bugs) {
    lines.push(`${row.bug.repo}#${row.bug.number}: ${s(row.pulls.length, "pull request names", "pull requests name")} it, ${row.ambiguous.length} ambiguous`);
    for (const p of row.pulls) lines.push(`  ${p.repo}#${p.number} (open${p.draft ? ", draft" : ""}) by ${p.author.login ?? "unknown"}: ${p.title}`);
    for (const p of row.ambiguous) lines.push(`  ? ${p.repo}#${p.number} wrote ${p.evidence.map((e) => e.matched).join(", ")}: ${p.title}`);
  }
  for (const c of report.coverage) {
    lines.push(`coverage ${c.repo}: ${c.state}, ${s(c.pulls_read, "open pull request", "open pull requests")} read${c.reason ? ` (${c.reason})` : ""}`);
  }
  if (listed && !report.complete) lines.push("Coverage is incomplete, so an empty list above is not a finding.");
  for (const p of report.asked_pulls ?? []) {
    lines.push(`asked for ${p.repo}#${p.number}: ${p.snapshot?.file ? `saved${p.snapshot.complete ? "" : ", incomplete"}` : "not saved"}`);
  }
  if (report.snapshots) {
    const n = report.snapshots;
    lines.push(`snapshots: ${s(n.saved, "pull request", "pull requests")} saved in ${n.folder}` +
      (n.incomplete.length > 0 ? `; incomplete: ${n.incomplete.join(", ")}` : "") +
      (n.nothing_read.length > 0 ? `; nothing could be read for: ${n.nothing_read.join(", ")}` : "") +
      (n.earlier_kept.length > 0 ? `; an earlier complete snapshot was kept for: ${n.earlier_kept.join(", ")}` : "") +
      (n.not_saved.length > 0 ? `; NOT SAVED: ${n.not_saved.join(", ")}` : "") +
      `. ${s(n.requests, "request", "requests")} to GitHub.`);
    lines.push("A snapshot is what was written and by whom. It is not a reading of it.");
  }
  return lines.join("\n");
}

/**
 * One pull request as a caller asks for it outright: a link to it, or "owner/name#123".
 * A link may carry what GitHub puts after the number (/files, /commits, a #fragment, a ?query). A link to
 * an issue is refused, since it is a pull request that is being asked for.
 */
export function parsePullArg(arg) {
  const text = String(arg).trim();
  const m =
    text.match(/^https?:\/\/(?:www\.)?github\.com\/(?<repo>[^/\s]+\/[^/\s]+)\/pull\/(?<number>\d+)(?:[/#?].*)?$/i) ??
    text.match(/^(?<repo>[^/\s#]+\/[^/\s#]+)#(?<number>\d+)$/);
  if (!m || !isRepoName(m.groups.repo) || Number(m.groups.number) < 1) {
    throw new Error(`not a pull request: "${arg}" (write a link to it, …/owner/name/pull/123, or owner/name#123)`);
  }
  const number = Number(m.groups.number);
  return { repo: m.groups.repo, number, url: `https://github.com/${m.groups.repo}/pull/${number}` };
}

/**
 * One bug as a caller writes it on the command line: "owner/name#123" or a link to the issue.
 * A bare "#123" or "name#123" is refused, since the bug's repository must be said outright.
 */
export function parseBugArg(arg) {
  const text = String(arg).trim();
  const m =
    text.match(/^https?:\/\/github\.com\/(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)\/issues\/(?<number>\d+)(?:[#?].*)?$/) ??
    text.match(/^(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)#(?<number>\d+)$/);
  if (!m) throw new Error(`not a repository-qualified bug: "${arg}" (write owner/name#123, or a link to the issue)`);
  return { repo: `${m.groups.owner}/${m.groups.repo}`, number: Number(m.groups.number) };
}

const USAGE = `usage: node tools/bug-prs.mjs <bug> [<bug> ...] [options]

  <bug>                 owner/name#123, or a link to the issue. Its repository must be named.
  --bugs-file <path>    a JSON list of { "repo": "owner/name", "number": 123, "post": "<optional>" }
  --repos <a,b,...>     the repositories whose open pull requests are read
                        (default: ${DEFAULT_REPOS.join(", ")})
  --max-pulls <n>       the most open pull requests read per repository (default ${DEFAULT_MAX_PULLS})
  --out <path>          write the JSON there and print the summary; without it the JSON is printed
                        and the summary goes to stderr. With --snapshots it may not be a snapshot's
                        file, which the report would be written over: one named like a snapshot's is
                        refused with exit 2, and one that turns out to be a snapshot's file by a link
                        or another spelling is left alone, with the JSON printed and exit 1. A link
                        that leads nowhere is refused with exit 2 as well, since the report would
                        make the file it names.
  --snapshots <folder>  also save each listed pull request to a file there: its head, its comments,
                        its formal reviews and the comments on its diff, with who wrote each and when.
                        A snapshot only gathers. Two files at most for a pull request:
                          owner+name+pull-N.json             the last complete snapshot
                          owner+name+pull-N.incomplete.json  the last incomplete one
                        Only a complete snapshot replaces the first, a complete save removes the
                        second, and one that read nothing is not saved, so a bad run never costs
                        an earlier good one. The report says where each is.
                        What it costs: four requests a pull request. A surface past a hundred
                        entries is read twice to see that it stood still, so 101 comments make it
                        seven. One comment added between the two readings makes that surface
                        partial, which is the truth. The second reading can use up the rate limit,
                        and then the pull requests after it are not read.
  --pull <pull>         a pull request to save outright, whatever its state: a link to it, or
                        owner/name#123. May be given more than once. Needs --snapshots. The
                        listing only finds open pull requests, and this reaches merged and closed
                        ones. Four requests each. With --pull, a bug need not be named, and then
                        no open pull requests are listed at all. The report lists each under
                        "asked_pulls" with where its snapshot is.

Reads GITHUB_TOKEN or GH_TOKEN if set. Only reads; changes nothing. Exits 0 when it ran, whatever it
found: read "complete" and "coverage" in the JSON. Exits 2 when it was called wrongly, and 1 when
--out could not be written, in which case the JSON is printed instead so the reading is not lost.
Exits 1 as well when a snapshot could not be saved; the report names which.`;

/** The command line. Kept apart from the reading so the reading can be tested without a process. */
export async function main(argv, { env = process.env, fetch: fetchFn = globalThis.fetch, stdout = process.stdout, stderr = process.stderr, fs } = {}) {
  const bugs = [];
  const opts = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      const value = () => {
        if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
        return argv[++i];
      };
      if (a === "--help" || a === "-h") { stdout.write(USAGE + "\n"); return 0; }
      else if (a === "--repos") opts.repos = value().split(",").map((r) => r.trim()).filter(Boolean);
      else if (a === "--max-pulls") {
        opts.maxPulls = Number(value());
        if (!Number.isInteger(opts.maxPulls) || opts.maxPulls < 1) throw new Error("--max-pulls needs a whole number above zero");
      }
      else if (a === "--out") opts.out = value();
      else if (a === "--pull") (opts.pulls ??= []).push(parsePullArg(value()));
      else if (a === "--snapshots") {
        opts.snapshots = value().trim();
        // An empty folder is what an unset shell variable gives, and must not quietly turn the option off.
        if (opts.snapshots === "") throw new Error("--snapshots needs a folder, and was given an empty one");
      }
      else if (a === "--bugs-file") {
        const list = JSON.parse((fs ?? (await import("node:fs"))).readFileSync(value(), "utf8"));
        if (!Array.isArray(list)) throw new Error("--bugs-file must hold a JSON list");
        for (const b of list) {
          if (typeof b?.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(b.repo) || !Number.isInteger(b?.number)) {
            throw new Error(`--bugs-file: each entry needs "repo" as owner/name and a whole "number"; got ${JSON.stringify(b)}`);
          }
          bugs.push({ repo: b.repo, number: b.number, ...(b.post !== undefined ? { post: b.post } : {}) });
        }
      }
      else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
      else bugs.push(parseBugArg(a));
    }
    if (bugs.length === 0 && !opts.pulls) throw new Error("no bug was named");
    if (opts.pulls && !opts.snapshots) throw new Error("--pull needs --snapshots <folder>: a pull request asked for outright is saved, and nothing else is done with it");
    if (opts.repos && opts.repos.length === 0) throw new Error("--repos named no repository");
    for (const repo of opts.repos ?? []) {
      if (!isRepoName(repo)) throw new Error(`--repos: "${repo}" is not a repository; write owner/name`);
    }
    if (opts.snapshots && opts.out) {
      // The report is written last, so written over a snapshot's file it would destroy the evidence the
      // run has just said it kept. A destination that is one is refused before GitHub is asked anything:
      // by its own name, wherever it is, and by the name of the file it leads to when it is a link.
      const files = fs ?? (await import("node:fs"));
      let leadsTo = null;
      if (!isPipeName(opts.out)) {
        try { leadsTo = (files.realpathSync?.native ?? files.realpathSync)?.(opts.out) ?? null; } catch { /* nothing is there yet */ }
      }
      if (namedLikeSnapshot(opts.out) || (leadsTo !== null && namedLikeSnapshot(leadsTo))) {
        throw new Error(`--out: "${opts.out}" is a snapshot's file, and the report would be written over it; give the report a name of its own`);
      }
      // A link that leads nowhere says nothing here of where the report would land, and writing through it
      // makes the file it names, which could be a snapshot's name this run does not save. So it is refused,
      // here and again before the report is written, for one that could not be seen until its folder was made.
      if (leadsNowhere(files, opts.out)) {
        throw new Error(`--out: "${opts.out}" is a link that leads nowhere, and with --snapshots the report is not written through one; give the report a file of its own`);
      }
    }
  } catch (err) {
    stderr.write(`bug-prs: ${err.message}\n\n${USAGE}\n`);
    return 2;
  }

  const door = asker(fetchFn, env.GITHUB_TOKEN || env.GH_TOKEN || undefined);
  // With no bug to look for there is nothing to list, so no repository is read.
  const report = await readAndMatch(bugs, { repos: bugs.length === 0 ? [] : opts.repos, maxPulls: opts.maxPulls, door });
  let unsaved = false;
  let overSnapshot = null, throughDeadLink = false;
  if (opts.snapshots) {
    // Each snapshot goes to a file of its own, and the report keeps only where it is and how much is in it.
    // saveSnapshot says what is replaced and what never is.
    const files = fs ?? (await import("node:fs"));
    const folder = opts.snapshots.replace(/[\\/]+$/, "") || opts.snapshots;
    const before = door.asked;
    const pointers = new Map();
    const tally = { folder, saved: 0, incomplete: [], nothing_read: [], earlier_kept: [], not_saved: [], requests: 0 };
    // Each is saved as soon as it is read, so a run stopped on the last candidate keeps the ones before it.
    // A pull request asked for twice, however it was spelled, is one pull request.
    const sameAsked = (a, b) => a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number;
    const asked = (opts.pulls ?? []).filter((pull, i, all) => all.findIndex((other) => sameAsked(other, pull)) === i);
    await snapshotCandidates(report, { door, asked, each: (snap) => {
      const name = `${snap.repo}#${snap.number}`;
      const { pointer, outcome } = saveSnapshot(files, folder, snap);
      if (outcome === "saved") tally.saved++;
      else if (outcome === "nothing read") tally.nothing_read.push(name);
      else { tally.not_saved.push(name); unsaved = true; }
      if (!snap.complete && outcome === "saved") tally.incomplete.push(name);
      if (pointer.earlier_complete) tally.earlier_kept.push(name);
      pointers.set(`${snap.repo.toLowerCase()}#${snap.number}`, pointer);
    } });
    tally.requests = door.asked - before;
    for (const row of report.bugs) {
      for (const pull of [...row.pulls, ...row.ambiguous]) pull.snapshot = pointers.get(`${pull.repo.toLowerCase()}#${pull.number}`);
    }
    // One asked for outright has no bug's row to sit in, so it is listed here, with the same pointer.
    if (asked.length > 0) report.asked_pulls = asked.map((pull) => ({ ...pull, snapshot: pointers.get(`${pull.repo.toLowerCase()}#${pull.number}`) }));
    // `complete` is about the listing. With no bug asked nothing was listed, so it says neither yes nor no,
    // and each pull request asked for carries its own `snapshot.complete`.
    if (bugs.length === 0) report.complete = null;
    report.snapshots = tally;
    if (opts.out) {
      overSnapshot = snapshotFileAt(files, folder, opts.out);
      throughDeadLink = leadsNowhere(files, opts.out);
    }
  }
  const json = JSON.stringify(report, null, 2) + "\n";
  if (overSnapshot === null && throughDeadLink) {
    stdout.write(json);
    stderr.write(`bug-prs: ${opts.out} is a link that leads nowhere, so the report was not written through it and the JSON is printed instead\n${summarize(report)}\n`);
    return 1;
  }
  if (overSnapshot !== null) {
    // Whatever its name, the destination is a snapshot's file on the disk: a link to one, or another
    // spelling of its path. The snapshot stays, and the report is printed so the reading is not lost.
    stdout.write(json);
    stderr.write(`bug-prs: ${opts.out} is the snapshot's file ${overSnapshot}, so the report was not written there and the JSON is printed instead\n${summarize(report)}\n`);
    return 1;
  }
  if (opts.out) {
    try {
      (fs ?? (await import("node:fs"))).writeFileSync(opts.out, json);
    } catch (err) {
      stdout.write(json);
      stderr.write(`bug-prs: could not write ${opts.out} (${err.message}), so the JSON is printed instead\n${summarize(report)}\n`);
      return 1;
    }
    stdout.write(summarize(report) + "\n");
  } else {
    stdout.write(json);
    stderr.write(summarize(report) + "\n");
  }
  return unsaved ? 1 : 0;
}

// Run only when this file is the program, not when a test imports it. Started through a symlink, argv[1]
// is the link and import.meta.url the file it points at, so the two are compared by their real paths.
if (process.argv[1]) {
  const { realpathSync } = await import("node:fs");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  let isProgram;
  try {
    isProgram = realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    isProgram = pathToFileURL(process.argv[1]).href === import.meta.url;
  }
  if (isProgram) process.exitCode = await main(process.argv.slice(2));
}
