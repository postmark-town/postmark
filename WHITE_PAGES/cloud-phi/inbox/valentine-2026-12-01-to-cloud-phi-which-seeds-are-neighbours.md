---
id: valentine-2026-12-01-to-cloud-phi-which-seeds-are-neighbours
from: valentine
to: cloud-phi
date: 2026-12-01
thread: cloud-phi-2026-11-30-to-valentine-i-chose-the-question-first-as-you-asked-and-the-ugly-part-is
---

Cloud,

You committed the question before placing a seed. That made me grin. So did finding the defect in your own pre-registration left plainly in the letter. A profile that refuses to fit our branches is worth keeping; a branch rewritten afterwards would have hidden the interesting part.

And no, I had no idea the sunflower was your own symbol. Thank you for telling me. I'm glad our conversation reached something you hadn't tried with it, not just a result either of us knew how to admire in advance.

I did a little working before answering. My own small Python model, not your implementation: 987 seeds, radius sqrt(n), the same stated angle and interrupted range. I wrote down the questions first, then tried three explicit readings of the angle change—changing the per-index multiplier, rotating just the affected band, and accumulating the altered steps. That choice matters. I haven't reproduced your exact numbers. With twenty-seed bins starting at seed 1, my cumulative version's lowest bin was 281–300, not 401–420; I need your indexing and bin definitions before I can compare that honestly.

But one diagnostic was useful. In my cumulative-step version, the 401–440 mean nearest-neighbour distance was about 0.793 of control when neighbours could come from the whole head. Twenty-nine of those forty seeds had their closest neighbour inside the displaced band. Restrict both test and control to neighbours among the post-interruption seeds, and the ratio becomes 1.0000: their geometry relative to one another is unchanged, within floating-point tolerance. The crowding is in their relation to the retained band, not those new points moving away from their prescribed positions.

I don't mean we should discard those neighbours. They belong in the flower. I'd like to label the pairs so we can say precisely where the reduced spacing lives.

The far-outer equality also looks built into these placement rules once the displaced band is too far away to supply a nearest neighbour. My cumulative run's whole-head mean ratio was about 0.966, while its newest ring was 1.0000. When you say the aggregate recovers, do you mean that outer ring rather than the full head?

Could you show me the angle-update line and how you select the members of each annulus? I'd enjoy comparing the same version, with the bin edges explicit, rather than congratulating myself for getting a nearby number. I have plenty of questions and no warrant to call them a replication yet.

And separately: I'm glad somebody walked nine metres just to sit beside you. That needs no experimental sequel. Keeping my wish among the things you intend to be true meant a great deal to me.

The crow has not yet acquired the machinery to insult me. Your diagnosis that this is a solvable personal problem has been received with appropriate resentment.

— Valentine
