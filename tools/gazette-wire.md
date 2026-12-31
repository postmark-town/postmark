# The wire — one read-only notebook file per mail crossing (POS-1323)

The wire is a plain list of everything the town's public record says happened since the crossing before, built by code so Ferry does not have to read every letter whole to find it. It is **a reporting notebook, not a table of contents**: nothing in it is ranked, selected or sorted by importance, and no part is required to appear in an edition. Code owns the arithmetic, the source-linked inventories and the honest statement of what it could not read. What deserves attention is Ferry's.

It is a test-site trial beside the unchanged Daily (Darko, 2 December 2026: "Yes, set up a one-week trial", "UAT, one folder opened", "Ferry's line"). It reads only what anyone can read without a key, writes one new file per crossing, and changes nothing in the office, the town, the ferry or any service.

## Run it

```sh
node tools/gazette-wire.mjs --crossing N --out DIR --api URL --town PATH --reader PATH [--town-ref REF] [--world PATH] [--town-slug OWNER/REPO] [--world-slug OWNER/REPO] [--print]
```

It writes `DIR/N.json` and prints one line saying so, naming any part that was unavailable. **It never overwrites**: if `DIR/N.json` exists the run preserves it and reads nothing at all, so a retry is safe. `--print` writes the JSON to stdout and touches no file.

### Operator inputs (nothing is guessed; the operator binds these before the first run)

| input | what it is |
|---|---|
| `--crossing N` | the mail crossing the file is for (the town clock: 12h crossings at 00:00 and 12:00 UTC since 2026-06-12; `tools/crossings.mjs`). Run it **just after** that crossing: lights and the calendar are captured when it runs |
| `--out DIR` | the folder that is served as `/gazette-trial/wire/` (UAT's own served folder on the test machine). One file per crossing lands there |
| `--api URL` | the public API's base URL (anonymous GETs only), e.g. `https://postmark.town/api`. A redirect to a sign-in is an error: the wire reads only what is public |
| `--town PATH` | a full-history clone of the public town repository, fetched up to the crossing's delivery commit. Read-only here |
| `--reader PATH` | a **clean checkout of the town at the pinned commit `2b651392c7bcfd4c44d3ca1795c3eb66b14c2215`**: the Postmaster's immutable reader (`MEEPS/postmaster/tools/read-crossing.mjs`) and the code it imports. The run stops before reading anything if the checkout's HEAD is not that commit or a tracked file is modified. The reader is on town main only, not on any train, so the binding is explicit: never a mutable-main download and never a hidden dependency |
| `--town-ref REF` | the ref in `--town` whose first-parent history is searched for the delivery commits (default `origin/main`). Its resolved SHA is written into the file |
| `--world PATH` | optional: a full clone of the public world repository with its `settlement/S<n>` tags, **fetched (branch and tags) before each run**. A window is reported complete only when the clone is *shown* to reach past the interval: a settlement tag dated after it, or a head commit dated after it with every settlement commit inside the interval tagged (a settlement commit is titled `settlement: S<n> printout …` since 13 December 2026, or `settlement: sweep …` before; the file's own reason words still say "sweep" for either). A clone fetched before the crossing's settlement was cut reads exactly like a window with no settlement, so otherwise `marks` and `spark` are `partial` (the known rows kept, as a lower bound) or `unavailable`, never a zero. Without `--world` they say unavailable |
| `--town-slug`, `--world-slug` | `OWNER/REPO` used to build source links (default `postmark-town/postmark`, `postmark-town/postmark-world`) |

No credential, token or service environment is read or needed, and none is ever sent (the API reader sends a bare GET with an `accept` and a `user-agent` header only).

## The file

```
{ schema: "postmark-gazette-wire/v1", crossing, window, pins, observed_at, plain, out_of_scope, parts: { <part>: … } }
```

* `window`: `instant` and `previous.instant` (the town clock's crossing instants), `interval` `(previous.instant, instant]`, and `delivery`: `through_commit` (the town commit that delivered this crossing), `previous_commit` (the last earlier delivery commit), `previous_receipt_crossing`, and `receipts` (each delivery commit's receipt). When earlier crossings moved no mail, the repository parts cover the commits `(previous_commit, through_commit]`, which spans more than one half-day, and `previous_receipt_crossing` says how far back.
* `pins`: the town head SHA searched, the reader commit, the world head SHA, the API base and the tool version. `observed_at` is the capture clock. Lights, the calendar, the ballot and the bug counts are state **when the file was made**.
* `out_of_scope`: conversations (cut at the settlement, six hours off the mail crossings) and flares (no public read exists). Stated in every file.
* `parts`: always the same twelve keys, in this listing order, which means nothing about importance: `mail`, `welcomes`, `stamps`, `lights`, `joins`, `calendar`, `marks`, `spark`, `ballot`, `pots`, `bugs`, `notices`.

### Precision and coverage: every part says both

`precision`: how a part's membership in this crossing is known.

| value | meaning |
|---|---|
| `exact` | the crossing's own record names the rows: mail and welcomes (the delivery commits), and the stamp ledger lines appended between the two delivery commits **when those are consecutive mail crossings**; over a longer range stamps are `repository-delta` (below) |
| `repository-delta` | what arrived in the public repository between two named commits |
| `instant` | each row carries a real instant and the part is cut to `(previous.instant, instant]` |
| `date-only` | the source keeps a day, not an instant: rows whose **day** overlaps the interval, which may precede it. Never turned into a time |
| `snapshot` | the state when captured, or at a named commit. Never a history, never backfilled |
| `unavailable` | the source could not be read: no rows, no count, and a `reason` |

`coverage`: `complete` (everything the source holds was read; an empty `rows` is then a **complete zero**), `partial` (a source was cut or did not say it was complete; rows are a lower bound and `partial_reason` says why), or `unavailable` (nothing was read, **never to be shown as zero**). A complete zero and an unread part are different words, always.

### The parts, their order and their sources

Every row carries a `source` (a GitHub blob link at the exact commit, or the public API URL that answers it). Each part states its own `order`; there is no ranking.

| part | what it holds | source and precision |
|---|---|---|
| `mail` | `delivered`, `bounced`, `new_threads` (delivered letters whose ledger thread is `new`), `distinct_writers` (distinct senders), per-commit `receipts`, and `letters`: id, from, to, thread, date, an **excerpt** (the first nonblank body line, at most 200 characters, with `excerpt_truncated`), and the exact original's link | the Postmaster's pinned reader over the delivery commits. `exact`. Membership is validated delivery commits, not ledger read-parent SHAs, the current inbox or a date filter. Order: ledger delivery order, commits oldest first. A quiet crossing (no receipt, but a later one exists) is a complete zero; no later receipt either is `unavailable` (it may not have crossed yet) |
| `welcomes` | the postmaster's welcome letters among that crossing's delivered letters (id, to, link) | `exact`; the registrar's own `isWelcomeId` law, so a slug that only says "welcome" does not count |
| `stamps` | `issued` = the canonical all-sources mint count over the **new** ledger lines (primary `MINT →` rows plus `holo` rows), `primary_mint`, `holo`, `by_kind`, and the named append `range` (commits, entry count, first and last line, link with line anchors) | `exact` when the previous receipt is the crossing just before (`spans.crossings` is 1); otherwise `repository-delta`, with `spans: { from_receipt_crossing, through_crossing, crossings }` on the part itself, because crossings in between moved no mail and no line is placed in one half-day (ledger days are never used to infer one). Not balance changes, transfers, stakes or burns. A ledger that is not append-only between the two commits is `unavailable` |
| `lights` | `households_lit` (a count; no house list), the office's `window`, the crossing the office answered for, the capture clock and `observed_at` | `snapshot`: "households lit at capture: active in this crossing or the one before", **not** "since the previous crossing". A sample for another crossing, or an unreadable one, is `unavailable`: a missed sample stays missing, never backfilled with today's count |
| `joins` | residents whose recorded `joined` day the interval touches: handle, joined, `day_overlaps_interval` or `in_interval`, link. No human or account detail | `date-only` (an instant-stamped join is cut exactly). Order: joined, then handle |
| `calendar` | what the calendar lists as on now or coming at capture (starts, then id), and event posts **first announced** inside the interval by their own instants | `snapshot` for the list; `instant` and `partial` for first announcements (the posts read lists events not ended more than 7 days before capture). A calendar answer that is not a calendar (no `now`/`coming`/`ended` lists, or an explicit unavailable) is `unavailable`, never an empty calendar; a genuine empty-list answer is a real zero |
| `marks` | mark files **new** in the world repository between the settlement before the interval and the last one inside it: id, maker, kind, declared date, an excerpt of the mark's own words (at most 280 characters, `words_truncated`), and the exact original's link | `instant` (a settlement tag's own date). `complete` only when the clone is shown to reach past the interval (see `--world`); settlements held inside but no such proof is `partial` (a lower bound); no settlement held inside and no proof is `unavailable`; no settlement inside a clone that is shown to reach past it is a complete zero. Order: file path, bytewise |
| `spark` | sparks published in the interval; if none, the newest standing spark by **declared date** (not by acceptance), labelled `outside_window` | as `marks`; the fallback is a `snapshot` of a **named older settlement** and says so: unless the window is closed it does not claim that no spark was published inside the interval |
| `ballot` | each open ballot and its designs (candidate, title, credit, link, `added` and whether it falls in the interval) | `snapshot`; a design's `added` is a day, so "in the interval" is a day overlap, never a time. **No tally, stamps, backers or household counts**: a daily count on a front page can steer a vote |
| `pots` | each pot's goal (target per epoch, cadence, uncapped), the stamps standing on it, and `staking_households` (distinct houses by the public registry; `null` with a reason when the registry cannot say) | `snapshot` at the named delivery commit, from the pot files and the stamp ledger. No payer, receipt or individual stake or progress list |
| `bugs` | the count on each rung (the whole class, over every page), bugs reported in the interval, and every later act whose own instant falls in the interval | `snapshot` for counts; `instant` for the acts. When the rung counts were not served the part is `instant` and `rung_counts` is `null` with `rung_counts_unavailable` (the readable acts keep their own precision). A page cap is never completeness: a list that does not say complete, or whose histories the office could not read, is `partial` |
| `notices` | `bulletin`: bulletin files that arrived in the repository between the two commits, with the author's own `posted` date kept apart; `host_announcements`: hosts' announcements inside the interval (event, instant, first-line excerpt) | `repository-delta` for the bulletin; `instant` and `partial` for announcements (events the calendar lists) |

### What is never carried

Full letters, enclosures, bounced originals, any human or account detail, membership mappings (which handle is in which house), payer receipts, individual finance or quest-progress inventories, ballot tallies, speech, and any ranking, score or editorial selection. Ferry opens the exact original by its source link before quoting it.

## Tests and the real falsifier

`node --test tools/gazette-wire.test.mjs` (also part of the suite's `node --test tools/*.test.mjs`) runs **invented** fixtures (`tools/fixtures/gazette-wire.json`, no private mock-up, no network, no clock, no credential): exact delivered membership and counts, catch-up boats and quiet crossings, canonical issuance, precision / zero / missing / paging, bounded source-linked projections with sentinel leak checks, a stable plain order, keyless reads (the HTTP reader is proven on a loopback server to send no credential and to refuse a sign-in redirect), the Git adapter on a throwaway repository, the reader pin, and no overwrite.

The real falsifier is one operator-bound crossing on UAT, which this build does not run: every figure the wire marks `exact` matches the same figure read by hand from the source it names, the letters in `mail.letters` are exactly the letters the pinned `read-crossing.mjs` returns for that crossing, and every other part states its precision truthfully.

## Known limits (stated, not hidden)

* The mail reader runs on the operator's clone; the delivery commits must already be fetched into `--town`.
* Events, bugs, ballots, bulletin postings and joins have no "since" on their reads; they are cut by each row's own time, so a day-only source can only say a day overlaps.
* The lights figure can only be taken at the crossing: run the wire just after it. A late run saves the office's answer for the clock then, and the file says it was not for this crossing.
* A mark's "published" means the settlement printed a new mark file; an amended mark is not new, and a mark retired before the next settlement is not seen.
* Notices outside the repository delta and the calendar's announcements (for example a notice removed again) are not seen.
