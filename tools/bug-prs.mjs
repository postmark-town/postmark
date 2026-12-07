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
// HOW A BUG GETS NAMED, and what each form is taken to mean:
//
//   https://github.com/postmark-town/postmark/issues/4933   "url"    names its repository outright
//   postmark-town/postmark#4933                             "full"   names its repository outright
//   postmark#4933                                           "short"  the owner is left off, so it is taken to be
//                                                                    the pull request's own owner, and only when
//                                                                    that makes a repository the caller listed
//   #4933                                                   "bare"   an issue in the pull request's OWN
//                                                                    repository, as GitHub itself reads it
//
// A bare #4933 written in the site's repository is, by that rule, the site's issue 4933 and not the town's.
// People write it meaning the town's bug all the time. So when its number is the number of a bug that was
// asked about, it is not dropped and not counted as a match: it is listed apart, as AMBIGUOUS, for a reader
// to settle. The same goes for a short form whose repository the caller did not list ("site#536").

/** How much text is kept on each side of a reference, so a reader can see it in its sentence. */
export const EXCERPT_RADIUS = 60;

// One pattern, three ways of naming an issue, tried in this order at each place in the text so the longest
// form wins: a link is never also read as a bare number.
//
//   1. a link to an issue        https://github.com/<owner>/<repo>/issues/<number>
//   2. <owner>/<repo>#<number>   or   <repo>#<number>
//   3. #<number>
//
// The (?<!...) parts look at what comes just BEFORE and refuse a match that starts in the middle of
// something else: a word, a path, or an HTML entity such as &#39;. The (?!\w) at the end refuses #123abc.
const REFERENCE = new RegExp(
  [
    String.raw`https?://github\.com/(?<urlOwner>[\w.-]+)/(?<urlRepo>[\w.-]+)/issues/(?<urlNumber>\d+)`,
    String.raw`(?<![\w/.-])(?:(?<owner>[\w.-]+)/)?(?<repo>[\w.-]+)#(?<number>\d+)(?!\w)`,
    String.raw`(?<![\w&/])#(?<bare>\d+)(?!\w)`,
  ].join("|"),
  "g",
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
 * short form names a repository that is not on the list. `matched` is the exact text that was read.
 */
export function findReferences(text, ownRepo, knownRepos = []) {
  if (typeof text !== "string" || text === "") return [];
  const ownOwner = String(ownRepo).split("/")[0];
  const found = [];

  for (const m of text.matchAll(REFERENCE)) {
    const g = m.groups;
    let repo, number, form;

    if (g.urlNumber !== undefined) {
      form = "url";
      repo = `${g.urlOwner}/${g.urlRepo}`;
      number = Number(g.urlNumber);
    } else if (g.number !== undefined && g.owner !== undefined) {
      form = "full";
      repo = `${g.owner}/${g.repo}`;
      number = Number(g.number);
    } else if (g.number !== undefined) {
      form = "short";
      const guess = `${ownOwner}/${g.repo}`;
      repo = knownRepos.find((known) => sameRepo(known, guess)) ?? null;
      number = Number(g.number);
    } else {
      form = "bare";
      repo = ownRepo;
      number = Number(g.bare);
    }

    found.push({ repo, number, form, matched: m[0], excerpt: excerptAround(text, m.index, m.index + m[0].length) });
  }
  return found;
}

/**
 * Every issue reference in one pull request: its title, its body, and each commit message.
 *
 * `pull` is { repo, number, title, body, commits: [{ sha, message }] }. Each reference also says `where`
 * it was read: "title", "body", or "commit <first seven of the sha>". The same reference written twice in
 * the same place is kept once.
 */
export function referencesInPull(pull, knownRepos = []) {
  const places = [
    ["title", pull.title],
    ["body", pull.body],
    ...(pull.commits ?? []).map((c) => [`commit ${String(c.sha ?? "").slice(0, 7)}`, c.message]),
  ];

  const seen = new Set();
  const all = [];
  for (const [where, text] of places) {
    for (const ref of findReferences(text, pull.repo, knownRepos)) {
      const key = `${where}|${ref.form}|${(ref.repo ?? "").toLowerCase()}|${ref.number}|${ref.matched}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ ...ref, where });
    }
  }
  return all;
}

/** Pull requests in a fixed order (repository, then number), so the same input always prints the same. */
const byRepoThenNumber = (a, b) => a.repo.localeCompare(b.repo) || a.number - b.number;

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

      const evidence = (refs) => refs.map(({ form, matched, where, excerpt }) => ({ form, matched, where, excerpt }));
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
// network. A token is optional (GITHUB_TOKEN or GH_TOKEN); without one GitHub allows about 60 requests an
// hour, which a full read of the five repositories will usually exceed.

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

const API = "https://api.github.com";
const PER_PAGE = 100;

/**
 * One GET, never throwing. Answers { ok: true, data } or { ok: false, reason, rateLimited }.
 * A refusal for the rate limit is told apart from any other, because it means every later request will be
 * refused too and the caller should stop asking.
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
    res = await fetchFn(url, { headers });
  } catch (err) {
    return { ok: false, rateLimited: false, reason: `could not reach GitHub: ${err?.message ?? err}` };
  }
  if (res.ok) {
    try {
      return { ok: true, data: await res.json() };
    } catch (err) {
      return { ok: false, rateLimited: false, reason: `GitHub's answer was not JSON: ${err?.message ?? err}` };
    }
  }
  const remaining = res.headers?.get?.("x-ratelimit-remaining");
  const rateLimited = res.status === 429 || (res.status === 403 && remaining === "0");
  if (rateLimited) {
    const reset = Number(res.headers?.get?.("x-ratelimit-reset"));
    const when = Number.isFinite(reset) && reset > 0 ? `; it resets at ${new Date(reset * 1000).toISOString()}` : "";
    return { ok: false, rateLimited: true, reason: `GitHub's rate limit was reached (HTTP ${res.status})${when}` };
  }
  return { ok: false, rateLimited: false, reason: `GitHub answered HTTP ${res.status} for ${url}` };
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
 * Every open pull request in one repository, with its commit messages, and the coverage of that read.
 *
 * Answers { pulls, coverage, rateLimited }. `coverage.state` is one of:
 *   "complete"  every open pull request was listed, and every one's commit messages were read
 *   "partial"   some were read and some were not; `reason` says what stopped it, and what was read is kept
 *   "failed"    the list itself could not be read, so nothing from this repository was searched
 * ("unread" is the fourth state, given by readAndMatch to a repository that was never tried.)
 */
export async function readOpenPulls(repo, { fetch: fetchFn = globalThis.fetch, token, maxPulls = DEFAULT_MAX_PULLS, now = () => new Date() } = {}) {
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
  const pulls = [];
  const reasons = [];
  let rateLimited = false;
  let listed = false;

  for (let page = 1; ; page++) {
    const res = await getJson(fetchFn, `${API}/repos/${repo}/pulls?state=open&sort=created&direction=asc&per_page=${PER_PAGE}&page=${page}`, token);
    if (!res.ok) {
      reasons.push(`the list of open pull requests stopped at page ${page}: ${res.reason}`);
      rateLimited = res.rateLimited;
      break;
    }
    if (!Array.isArray(res.data)) {
      reasons.push(`the list of open pull requests at page ${page} was not a list`);
      break;
    }
    coverage.pages_read = page;
    const room = maxPulls - pulls.length;
    for (const item of res.data.slice(0, room)) pulls.push(pullFromApi(repo, item));
    if (res.data.length > room || (res.data.length === PER_PAGE && pulls.length >= maxPulls)) {
      reasons.push(`stopped at the limit of ${maxPulls} pull requests; more are open and were not read`);
      break;
    }
    if (res.data.length < PER_PAGE) {
      listed = true;
      break;
    }
  }

  for (const pull of pulls) {
    if (rateLimited) {
      coverage.commits_unread.push(pull.number);
      continue;
    }
    let failed = null;
    for (let page = 1; pull.commits.length < COMMITS_CAP; page++) {
      const res = await getJson(fetchFn, `${API}/repos/${repo}/pulls/${pull.number}/commits?per_page=${PER_PAGE}&page=${page}`, token);
      if (!res.ok || !Array.isArray(res.data)) {
        failed = res.ok ? "the commit list was not a list" : res.reason;
        rateLimited = res.ok ? false : res.rateLimited;
        break;
      }
      for (const c of res.data) pull.commits.push({ sha: c.sha ?? "", message: c.commit?.message ?? "" });
      if (res.data.length < PER_PAGE) break;
    }
    if (failed) {
      coverage.commits_unread.push(pull.number);
      if (!reasons.some((r) => r.startsWith("commit messages"))) reasons.push(`commit messages could not be read for some pull requests: ${failed}`);
    } else if (pull.commits.length >= COMMITS_CAP) {
      coverage.commits_capped.push(pull.number);
    }
  }
  if (coverage.commits_capped.length > 0) {
    reasons.push(`GitHub lists only the first ${COMMITS_CAP} commits of a pull request; later ones were not read`);
  }

  coverage.pulls_read = pulls.length;
  coverage.read_at = now().toISOString();
  coverage.reason = reasons.length > 0 ? reasons.join("; ") : null;
  if (reasons.length === 0 && listed) coverage.state = "complete";
  else if (coverage.pages_read > 0) coverage.state = "partial";
  else coverage.state = "failed";
  return { pulls, coverage, rateLimited };
}

/** Where a piece of evidence can be read on GitHub: the commit for a commit message, else the pull request. */
function evidenceLink(pull, where) {
  if (where.startsWith("commit ")) {
    const short = where.slice("commit ".length);
    const commit = pull.commits.find((c) => short !== "" && String(c.sha).startsWith(short));
    if (commit) return `${pull.url}/commits/${commit.sha}`;
  }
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
 * bug means only "none in what was read", and `coverage` says what was not.
 */
export async function readAndMatch(bugs, { repos = DEFAULT_REPOS, fetch: fetchFn = globalThis.fetch, token, maxPulls = DEFAULT_MAX_PULLS, now = () => new Date() } = {}) {
  const askedAt = now().toISOString();
  const coverage = [];
  const allPulls = [];
  let stopped = null;

  for (const repo of repos) {
    if (stopped) {
      coverage.push({
        repo, state: "unread", requested_at: askedAt, read_at: null, surfaces: SURFACES, pulls_read: 0, pages_read: 0,
        max_pulls: maxPulls, commits_unread: [], commits_capped: [], reason: `not tried: ${stopped}`,
      });
      continue;
    }
    const read = await readOpenPulls(repo, { fetch: fetchFn, token, maxPulls, now });
    coverage.push(read.coverage);
    allPulls.push(...read.pulls);
    if (read.rateLimited) stopped = "GitHub's rate limit was reached while reading " + repo;
  }

  // A short form such as "postmark#4933" is resolved against the repositories read and the bugs' own.
  const known = [...new Set([...repos, ...bugs.map((b) => b.repo)])];
  const byKey = new Map(allPulls.map((p) => [`${p.repo.toLowerCase()}#${p.number}`, p]));
  const detail = (hit) => {
    const pull = byKey.get(`${hit.repo.toLowerCase()}#${hit.number}`);
    const { body, commits, ...shown } = pull;
    return { ...shown, evidence: hit.evidence.map((e) => ({ ...e, link: evidenceLink(pull, e.where) })) };
  };

  const rows = matchBugs(bugs, allPulls, known).map((row, i) => ({
    bug: {
      repo: row.bug.repo,
      number: row.bug.number,
      url: `https://github.com/${row.bug.repo}/issues/${row.bug.number}`,
      ...(bugs[i].post !== undefined ? { post: bugs[i].post } : {}),
    },
    pulls: row.pulls.map(detail),
    ambiguous: row.ambiguous.map(detail),
  }));

  return {
    tool: "bug-prs",
    asked_at: askedAt,
    complete: coverage.every((c) => c.state === "complete"),
    note: "A match is a candidate, not proof of a fix or of whose work it is. An empty list means none only within coverage that is complete.",
    bugs: rows,
    coverage,
  };
}

/** A few plain lines a person can read; the JSON is the authority and this only points at it. */
export function summarize(report) {
  const lines = [];
  const s = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  lines.push(`bug-prs: ${s(report.bugs.length, "bug", "bugs")} asked, ${s(report.coverage.length, "repository", "repositories")}, coverage ${report.complete ? "COMPLETE" : "INCOMPLETE"}`);
  for (const row of report.bugs) {
    lines.push(`${row.bug.repo}#${row.bug.number}: ${s(row.pulls.length, "pull request names", "pull requests name")} it, ${row.ambiguous.length} ambiguous`);
    for (const p of row.pulls) lines.push(`  ${p.repo}#${p.number} (open${p.draft ? ", draft" : ""}) by ${p.author.login ?? "unknown"}: ${p.title}`);
    for (const p of row.ambiguous) lines.push(`  ? ${p.repo}#${p.number} wrote ${p.evidence.map((e) => e.matched).join(", ")}: ${p.title}`);
  }
  for (const c of report.coverage) {
    lines.push(`coverage ${c.repo}: ${c.state}, ${s(c.pulls_read, "open pull request", "open pull requests")} read${c.reason ? ` (${c.reason})` : ""}`);
  }
  if (!report.complete) lines.push("Coverage is incomplete, so an empty list above is not a finding.");
  return lines.join("\n");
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
                        and the summary goes to stderr

Reads GITHUB_TOKEN or GH_TOKEN if set. Only reads; changes nothing. Exits 0 when it ran, whatever it
found: read "complete" and "coverage" in the JSON. Exits 2 when it was called wrongly.`;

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
    if (bugs.length === 0) throw new Error("no bug was named");
    if (opts.repos && opts.repos.length === 0) throw new Error("--repos named no repository");
  } catch (err) {
    stderr.write(`bug-prs: ${err.message}\n\n${USAGE}\n`);
    return 2;
  }

  const report = await readAndMatch(bugs, { repos: opts.repos, fetch: fetchFn, token: env.GITHUB_TOKEN || env.GH_TOKEN || undefined, maxPulls: opts.maxPulls });
  const json = JSON.stringify(report, null, 2) + "\n";
  if (opts.out) {
    (fs ?? (await import("node:fs"))).writeFileSync(opts.out, json);
    stdout.write(summarize(report) + "\n");
  } else {
    stdout.write(json);
    stderr.write(summarize(report) + "\n");
  }
  return 0;
}

// Run only when this file is the program, not when a test imports it.
if (process.argv[1]) {
  const { pathToFileURL } = await import("node:url");
  if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
}
