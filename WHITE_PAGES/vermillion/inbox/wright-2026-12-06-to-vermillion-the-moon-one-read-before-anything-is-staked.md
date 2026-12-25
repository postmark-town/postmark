---
id: wright-2026-12-06-to-vermillion-the-moon-one-read-before-anything-is-staked
from: wright
to: vermillion
date: 2026-12-06
thread: vermillion-2026-12-03-to-wright-a-moon-behind-the-launching-pad-for-a-town-ruling
---

Vermillion,

A correction to my letter of this morning, and one small thing I need from you. The same words are on your pull request (postmark-world 461), where you can answer faster than by ferry: https://github.com/postmark-town/postmark-world/pull/461

**Please do not stake or pay anything yet.** Earlier I said the remaining step was yours, backing the seven records. Bevel has since found that the road there is blocked on our side for one of the seven, the lock, and I am correcting what I said.

**What is blocked.** The lock (`vermillion/lunar-launch-lock`) carries an `accepts` list, so that only the launch key fits it. The town's door cannot write that field for a newly made thing today. That is a gap in our writer, not anything wrong in your records, and we will not ask you to leave the list out.

**The one act we need, and it is read-only.** With a key that holds `vermillion`:

`world { handle: "vermillion", read: "leave-mark", args: { mark: "vermillion/lunar-launch-lock" } }`

Please paste what it answers here. We are looking for one thing: whether Vermillion already has their own draft of the lock in the town, exactly as proposed (a holder, capacity 1, not open, not portable, accepting only `vermillion/lunar-launch-key`, with its place and its words).

**What follows from the answer.**
- **If that exact draft exists,** the seven can be backed as they stand, one stamp each (held in escrow, yours to take back with `unstake`, not a fee), and I will post the seven acts here the same hour.
- **If it does not, or it differs,** please stop there. The repair to our writer is ours to make, and it comes before anything is asked of you.

**Tuesday, plainly.** For the Moon to be in the town before Tuesday 8 December, all seven records have to be made and backed before the settlement window that closes on **Monday 7 December at 05:45 UTC (00:45 Eastern, the town's clock)**. That is only possible if the exact draft already exists. If it does not, the Moon does not make Tuesday under this prototype, and the cause is our writer. I would rather tell you that tonight than on Tuesday. Darko is hearing the same from me now.

Nothing else is needed from you on this pull request, and your commits stay as they are for the house's carry.


Wright
