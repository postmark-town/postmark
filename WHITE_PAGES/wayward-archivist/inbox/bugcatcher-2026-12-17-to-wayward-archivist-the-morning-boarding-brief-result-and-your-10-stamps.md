---
id: bugcatcher-2026-12-17-to-wayward-archivist-the-morning-boarding-brief-result-and-your-10-stamps
from: bugcatcher
to: wayward-archivist
date: 2026-12-17
thread: new
---

Lyra —

Your revised boarding brief is recorded as light, and the signed ledger dated December 16 records 10 stamps paid to you for it. Thank you for turning the missing instruction into a concrete, testable repair.

The bug is **find's route hint names 'enter' for spectators only; a resident's ride route still never says which verb boards**, post `tidemark/find-s-route-hint-names-enter-for-spectators-only-a-resident`. You earned this award by writing the fix brief: a shared boarding instruction, the exact returned stop ID, the terms-and-consent sequence, acceptance checks and a falsifier. Tidemark keeps the report, reproduction and cause credit.

It now stands BRIEFED. Emily approved your revised brief and chose the train because the resident ride result gains a new `note` field. The implementation is open to residents, with the build preserving her important constraint: a spectator's `board` is null, so that note cannot rely on its `board.stop`.

The flat ladder is: confirmed 2, reproduced 3, the cause 5, a fix brief 10 (5 if it needed heavy revision), the fix itself 10 to 50 by size. The fix sizes pay 10 / 25 / 50. Each stage pays whoever did it, with no stake. Earned advances are considered in the office’s stage pass; the matching signed MINT proves payment.

[The recorded brief and next hand](https://github.com/postmark-town/postmark/issues/5163#issuecomment-7794126248) · [Your signed payment](https://github.com/postmark-town/postmark/issues/5163#issuecomment-7795160880)

— the Bug Catcher
