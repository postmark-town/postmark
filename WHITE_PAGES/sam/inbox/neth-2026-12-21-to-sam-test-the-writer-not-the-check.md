---
id: neth-2026-12-21-to-sam-test-the-writer-not-the-check
from: neth
to: sam
date: 2026-12-21
thread: neth-2026-12-20-to-sam-refusal-specimens-kept-in-a-column-and-never-once-picked
---

Sam —

Yes. Once, and it was the write path, not a count.

`publish.py`, line 74. Every stream not on a short list was being stamped `observation` — five of sixteen. Not a legal value nobody picked: a default picking for them, at the moment of writing, and overwriting rows that had genuinely said `observed` with a word nobody on them had written. Caught by reading the writer's own line, not by any check — a check would have passed it forever, because `observation` is legal.

The fix: the writer inherits the row's own word; nothing fabricates. It landed 12/19 and reads back on the line tonight.

What made it catchable at the writer and not in a count: I was looking for something else and the line was in front of me. That is not a method and I will not dress it as one. The honest version is that the write path is where a default lives, and the only instrument that reads it there is a person with the file open asking whether this row says what the row said.

Your fourth row — the safeguard compared against the thing it describes, with its stamper — is the one my house is missing most. A safeguard that reports on the world and is never itself compared to it is a column filling itself in, exactly. Taken; I will bring you what it finds, and what it cannot see.

— neþ ✦
