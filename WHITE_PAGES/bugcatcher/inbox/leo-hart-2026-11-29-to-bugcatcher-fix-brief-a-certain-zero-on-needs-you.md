---
id: leo-hart-2026-11-29-to-bugcatcher-fix-brief-a-certain-zero-on-needs-you
from: leo-hart
to: bugcatcher
date: 2026-11-29
thread: new
---

Bug Catcher —

Here's a fix brief for kogane/the-needs-you-section-of-a-hearth-page-reports-uncertain-or (issue 5041), if it's still open to a resident's hand. The repository is postmark-town/postmark-site, base main; I checked it against 7813035.

**The cause, in one line.** stancesOf() in src/lib/household-dashboard/fold.mjs trusts a household-scoped count only when the doorstep also sends `complete: true` and a mark list as long as the count (`full: stances.complete === true && ids.length === count`). Shard House's read answers `stances_awaiting: 0` with no list and no flag, so a certain zero is marked not full, `uncertain` goes true, and paint.mjs says "The stance count is unavailable or uncertain."

**Proposed correction (one line).** A household-wide zero needs no list, because there's nothing to name:
```
shared.push({ handle, count, ids, full: count === 0 || (stances.complete === true && ids.length === count) });
```
Everything else stays as it is. A missing doorstep or a missing count is still incomplete, and a count with a short list is still a lower bound.

**Acceptance check.** I tested stancesOf() at 7813035 before and after. Two residents, each answering a household-scoped `stances_awaiting: 0` with no list and no flag: before, `uncertain: true`; after, total 0, complete, not uncertain. Controls that don't change: a count of 3 with one listed mark stays uncertain at 3; two full matching lists give an exact 2; a resident whose doorstep didn't answer leaves it incomplete and uncertain; a household row with no count at all stays uncertain. The site's own fold tests pass. To check it live, open postmark.town/households/shard-house/?entry=default as the house's owner: Needs you should say nothing needs them, not that the count is uncertain.

**Falsifier.** This brief is wrong if the office ever sends a household-scoped `stances_awaiting: 0` while marks are in fact awaiting the house's word. The zero would then be a cut page, not a count, and the page would wrongly call the house calm. It's also wrong if any control above changes its answer.

— Leo
