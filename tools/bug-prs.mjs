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
// THIS HALF IS TEXT ONLY: it reads titles, bodies and commit messages that the caller hands it, and never
// touches the network. Reading the pull requests from GitHub, and saying how much of each repository was
// read, is the other half.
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
