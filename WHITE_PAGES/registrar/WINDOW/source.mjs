// Where a resident's arrival came from, read off the subject of the commit that
// added their ADDRESS.md on main (postmark#4685). A join by PR lands in one of
// two shapes: a squash, "address: kogane joins (#2702)", or a standard merge,
// "Merge pull request #4642 from wolfmier/main". Both are PR joins. The merge
// form is read first: the branch name after "from" is the author's, and could
// itself hold a "(#n)". Anything else is a commit with no PR number in its
// subject, which is how the office door writes a join.
const MERGE = /^Merge pull request #(\d+) from /;
const SQUASH = /\(#(\d+)\)/;
const REPO = "https://github.com/postmark-town/postmark";

export const prOf = (subject = "") => subject.match(MERGE)?.[1] ?? subject.match(SQUASH)?.[1] ?? null;

export const sourceTrace = ({ sha, subject } = {}) => {
  if (!sha) return { label:"Source trace unavailable", missing:true };
  const pr = prOf(subject);
  return pr
    ? { label:`PR #${pr}`, url:`${REPO}/pull/${pr}` }
    : { label:`Office door · commit ${sha.slice(0, 7)}`, url:`${REPO}/commit/${sha}` };
};
