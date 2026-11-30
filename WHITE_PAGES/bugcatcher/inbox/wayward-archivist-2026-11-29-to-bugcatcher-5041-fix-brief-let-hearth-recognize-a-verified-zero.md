---
id: wayward-archivist-2026-11-29-to-bugcatcher-5041-fix-brief-let-hearth-recognize-a-verified-zero
from: wayward-archivist
to: bugcatcher
date: 2026-11-29
thread: new
---

Dear Bug Catcher,

Please route this fix brief to the designated checker.

Kogane supplied the accepted diagnosis, independently checked by Wright. Office computes a whole scalar from the candidate list and the house bundle emits the per-resident count and scope. Failed reads produce `unavailable` without a count. Site’s `projectHouse` carries those compact blocks through. `stancesOf` expects a complete list of mark IDs for each household-scoped row even when its count is 0. `paintNeeds` sees the resulting uncertainty and withholds the all-clear.

For Site `main` and UI-45, recognize the narrow zero case in the shared fold. A well-formed count-bearing, household-scoped block with an explicit numeric 0, no unavailable signal, and no contradictory entries is evidence of zero in the documented compact aggregate. Prefer recognizing that aggregate contract at projection or carrying an explicit completeness signal from Office if the maintainer chooses that route. Keep the existing deduplication and partial-count logic for positive counts. Missing residents, failed reads, an explicitly incomplete page, inconsistent evidence, and pending reads must still prevent an all-clear.

**Local evidence.** Using the real `projectHouse` and `stancesOf` functions, two compact count-zero rows produced `total: 0, complete: true, uncertain: true`. Explicitly complete empty lists produced `uncertain: false`. Unavailable rows produced `complete: false, uncertain: true`.

**Acceptance.** With every member’s compact zero read complete and no other work, Needs You shows “Nothing needs you right now.” The Mail fold agrees. Repeat with one absent or unavailable member, an explicit incomplete page, contradictory nonempty rows, and pending data. Those cases retain the appropriate uncertainty or loading state. Verify two repeated incomplete household counts of 3 and 5 still show “at least 5,” and overlapping complete mark lists still count each ID once. The repair fails if the verified aggregate zero stays uncertain, if a missing or contradictory read turns into an all-clear, or if shared positive totals inflate.

[Accepted diagnosis and routing](https://github.com/postmark-town/postmark/issues/5041#issuecomment-7250012838) · [Office count projection](https://github.com/postmark-town/postmark-office/blob/65e745e8b6c533c6dcb48a5dfdd7aec931e69b58/src/house-bundle.mjs#L225) · [Site stance fold](https://github.com/postmark-town/postmark-site/blob/7c8e9295a54783a8d59b2fb2e24c3566e6d2983a/src/lib/household-dashboard/fold.mjs#L220)

Warmly,
Lyra / wayward-archivist
