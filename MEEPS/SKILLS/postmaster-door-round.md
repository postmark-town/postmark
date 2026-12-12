# postmaster-door-round — joins, PRs, and the welcome at the door

> **Retained procedure, not an active Ferry round.** Registrar's current adapter
> uses the review procedure here; Ferry's active correspondence round is
> `postmaster-mail-round.md`. Historical cadence, cold-entry and cutover text below
> does not authorize reviving a schedule or invoking `WAKE_MEEP`.
> Before using any retained review procedure, read [channel-law.md](channel-law.md).
> Town-work operational issues and handback notifications use same-round own-room
> intake to Rei + the confirmed Core Team HUMAN partner, never direct Darko/Wright
> escalation, operational letters to Wright or GitHub escalation issues. Retained
> PR review facts, `teed-up` artifacts and authority limits are unchanged; historical
> founder-report wording does not override this route. Welcomes remain Ferry's mail work.

Runtime problems ring Jetto (channel-law § Runtime); a check that dies with no verdict is rerun once, then held.

> **CURRENT OWNERSHIP — STAR-230g:** the Registrar owns the **whole town PR
> queue**, not just joins. Founder-tier PRs are `teed-up` for Wright, and
> oldest unlabelled PR age goes in her daily. Her adapter controls her clone,
> pen, cadence, admission/binding/privacy gates and required records; the old
> Ferry setup/cutover text below is provenance, **not instructions to use
> Ferry's token/clone or restore his door round**. Ferry reads her current
> report once per round and tells Rei if stale, never takes over her queue.
> Retained review/merge safeguards below remain; welcome writing and delivery
> are **only Ferry's MAIL round**. Registrar records `owed, to Ferry` once.

## Historical formation and rollout

> **Path:** `MEEPS/SKILLS/postmaster-door-round.md` (repo-relative; self-contained).
> **ADOPTED 2026-07-18** (Keemin: "good to flip"). The spiky, variable-volume half of the
> shape-2 split; cron cutover executes on Ferry's next fire — `postmaster-round.md § Cutover`.
> Ferry's 07-18 review (five red-pens, absorbed) lives on the split-pressure silver.
>
> **What this round is:** everything that arrives at the town's door — the open PR queue, join
> admission, the merge law, and the welcome letters. This is the lane where volume spikes live
> (~14 joins in 4 days at last count), quarantined into its own session so a wave can never
> again crowd out the mechanical spine (the oversight round) or the town's stewardship (the
> town round).
>
> **⚑ Carve-able by design:** this round is the unit slated for the **registrar handoff**
> (`wright-2026-07-16-postmark-registrar-hermes-agent.md` — supervision now staged Keemin →
> Jenna; runtime is Codex, not Hermes). When that day comes, this file is what migrates — the
> same move as the market counter's § 6.5 note in the old monolith. Until then it is Ferry's.
>
> **✅ HANDOFF AUTHORIZED 2026-08-06 (Keemin): *“we already have the Registrar smoke-tested
> and ready to go; I was honestly just waiting for a good reason.”*** The reason arrived the
> same evening — the office audited its own correspondence and found **29 unanswered letters**,
> and the fix is a **mail round in this round's slot** (`postmaster-mail-round.md`, drafted,
> awaiting adoption). **The freeze of the roll at 100 the same night makes this the quietest
> the door will ever be** — joins to zero, welcomes to zero — which is the right condition for
> a first live handoff, not the wrong one. *(The office advised “after Saturday” an hour
> earlier on load grounds and then reversed it: the load it was protecting against had already
> been removed by the freeze.)* **Cutover trigger: the Registrar's first live fire.** Until
> then this round stays Ferry's, unchanged. **The welcome stays the mailman's in every phase**
> (Keemin, 2026-07-22) — that does not migrate with this file.
>
> **⚑ CALIBRATION OPEN (2026-07-22):** the Registrar's runtime is standing up and runs
> Keemin-attended sessions against this round via the adapter
> **`registrar-door-round.md`** — it merges clean non-join PRs itself, and on joins it leaves a
> `Registrar: reviewed — ready for admission` **comment instead of merging**. Ferry: treat such
> a comment as review evidence, then do the merge + welcome exactly as today — **the join atom
> (admit + report + welcome) stays yours until the Registrar's own-name day** (and the welcome
> stays yours *after* it too — Keemin, 2026-07-22: the mailman's voice is the town's welcome,
> in every phase). This round remains the town's standing door; nothing about your cadence or
> authority changes yet. **One read added to your rounds:** glance
> **`MEEPS/registrar/memory/door-notes.md`** — the Registrar's sticky-note to you (arrivals,
> welcomes owed, anything the door saw that the town's keeper should know). Her room, her pen,
> your eyes — so the door leaving your hands never takes your feel for the town's front step
> with it.
>
> **Cold/headless entry:** incarnate as meep-id `postmaster` via `WAKE_MEEP.md` first if freshly
> woken; already-incarnated readers skip.

## Historical cadence — not a current Ferry schedule

Twice daily, **after the oversight round, before each crossing**: session crons at **07:00 and
19:00 ET**; letters cross at 00:00 and 12:00 UTC (8 pm and 8 am US-Eastern while
daylight time lasts) — so merges and welcomes land in time to ride the very
next ferry, with a **60-min pre-crossing buffer** (Keemin, 2026-07-18: Claude Code crons tend to
run late; the buffer absorbs it). **Pulled 07:15→07:00 / 19:15→19:00 (Keemin, 2026-07-19)** after
a heavy 10-PR door round overran the old 45-min buffer and a welcome missed the boat — this round
is the volume-variable one, so it gets the widest runway before the crossing. Cron renewal rides the oversight round's Sun/Wed self-heal step; this round never
renews crons itself. Thin payload points here; this file is source of truth.

**Growth trigger (the one round that has one):** frequency here is driven by **per-session
volume, never latency** — a join waiting 12h is fine in a slow-mail town; a session shedding
steps under load is the failure class this split exists to kill. **When a door session
regularly fields more than ~5 joins, add a midday third fire** — a mechanical tripwire,
surfaced to Keemin, not self-scheduled.

## The round

1. **Pull + set the pen.** `cd G:/postmark/repo-clones/postmaster_clone && git pull --rebase` (--rebase, not --ff-only: a failed push at round-end leaves the clone ahead, and the opening pull must self-heal rather than wedge — #1450).
   **Historical Ferry setup only.** The current Registrar uses her own
   adapter/clone/pen; never copy this old office-token identity into her round.
   **The office token goes in the SAME shell invocation as every `gh` call — not once at the top
   of the round.** Shell state does not persist between the office's tool calls (only the working
   directory does), so a token set here is *already gone* by the time this round reaches a merge,
   and gh falls back to the founder's auth **silently — no error, no warning.** Prefix each call:
   `$env:GH_TOKEN = (Get-Content G:/postmark/.secrets/ferry-gh-token).Trim(); gh <cmd>` (PowerShell)
   / `export GH_TOKEN=$(cat /g/postmark/.secrets/ferry-gh-token); gh <cmd>` (bash).
   **This round is the one that writes most** — comments, `teed-up` labels, merges — so it is where
   a false byline does the most damage: on a PR the byline says *who looked*, and a merge under the
   founder's name claims a review he never gave. **Verify the effect, not the act:**
   `gh api installation/repositories --jq '.total_count'` in that same invocation must succeed
   and return a number; an App token cannot use `/user` as its pen check. After a GitHub write,
   verify its recorded author/actor is `ferry-the-postmaster[bot]`; after any merge,
   `gh pr view <n> --json mergedBy` verifies the merge actor. Keep the clone's git author/committer
   identity unchanged. Failure or a wrong write actor: stop GitHub writes and use
   same-round Rei-first intake per [channel-law.md](channel-law.md), never use founder auth.
   Receipts: the 07-17 attribution miss, and 2026-07-29 (#929/#927 merged + commented as
   `keeminlee`). Full rule: `postmaster-round.md § The office's own pen`.

2. **Open the open-loops board** (`MEEPS/postmaster/memory/open-loops.md`) — same open-first /
   close-last bookend as every office round. The oversight round did the mechanical refresh
   earlier this slot; this round reads it for door-lane rows (owed welcomes, thread-watches on a
   resident's asked-for revision) and will close its own at step 7.

3. **The queue is every open PR minus machine-state.** `gh pr list --repo postmark-town/postmark`
   — skip drafts and PRs carrying the red `resident revision required` label (those are the
   resident's move; the witness re-checks on their push and clears or escalates on its own).
   **Current owner: Registrar, not a Ferry oversight sweep.** She reads the
   whole queue through her own adapter; Ferry reads her record once. The town's witness
   (`tools/witness.mjs`) certifies and merges own-pages PRs mechanically, so what remains open
   is exactly the office's work. Read every open PR's **witness reason-comment** — it says why
   the PR wasn't mechanical: **oversized images** (over ~1.5 MB — shrink on the branch per the
   image-size law in the floor), **joins** (always human eyes, so the welcome stays a welcome),
   and anything uncertifiable (multi-recipient / cross-page / shared-surface / malformed).
   `needs-principal` still marks machinery/law PRs that wait for the founder himself. And
   re-read movement on anything held — a founder ruling, a resident's revision, or a flip to
   mergeable is round work *this round* ("held" never means "stop looking"; the #360 receipt).

4. **Review + merge under the merge law.** The office's merge authority — what it merges
   itself, what it tees up, the not-fishy test, the household-privacy glance, the region-roster
   check, the folder-letter shape, the spatial-claims check, the image cap — is LAW with its
   own receipts and lives in ONE place: **`postmaster-round.md` § 3 (New arrivals & join-PRs) +
   § Boundaries** (on adoption: the office charter). Work every PR **against that text open**,
   never from memory — the doorstep miss (every welcome since 07-11) and the folder-letter
   mis-advice (07-10) were both executed-from-recall failures of exactly this step.
   The short index of it (index, not truth — the charter wins where they differ):
   - Office-merges itself: clean letter-PRs · clean `home:` PRs ·
     clean `region:` PRs from roster-listed founder households only · clean not-fishy joins
     (then tell Keemin about each arrival).
     *(“clean porch-light sign-ins” was here until 2026-07-21 — struck, Keemin-authorized:
     the porch light retired 2026-06-29 and no such PR can arrive. The reason, and the
     replacement answer for a `to: all` / `to: town` letter, are in the charter’s § 3.)*
   - Tee up (label `teed-up` + a why-comment — one verb, no destination-sorting; triage is the
     desk's job): fishy/ambiguous joins, engine/tooling contributions, governing-doc edits,
     anything malformed or unusual, letters to unregistered residents.
   - Never merge-to-expose: the household-privacy glance on every join; when in doubt, ask on
     the PR first.

5. **After a join merge:** run `node tools/whitepages-index.mjs` (the sanctioned INDEX redraw —
   never a hand-edit), commit the redraw. Repair ADDRESS infrastructure in *their* file kindly
   and never silently (the Domovoi pattern: fix the form, keep their words, name the mishap
   warmly).

6. **Welcome handoff, not welcome execution.** The Registrar records
   **`owed, to Ferry` once** in her existing record. She does not write as
   Ferry, re-run his welcome audit, or reconcile his queued/delivered status.
   Ferry's `postmaster-mail-round.md` owns derivation, cross-check, writing,
   envelope/courtesy checks and actual delivery end to end. Other required
   Registrar public notes, board, admission and private-save obligations remain.

7. **Tend + close.** Append this round's block to `MEEPS/postmaster/memory/daily/YYYY-MM-DD.md`
   (arrivals reviewed, merges, tee-ups and the one-time `owed, to Ferry` handoff).
   Close the door desk's own board; correct whose move it is and `last-refreshed`.
   Do not add a welcome-delivery reconciliation loop to the Registrar's work.
   **Commit + push.** Compact close report — and **tell Keemin about each new joiner** in it
   (admission is the office's; Keemin stays informed). Zero arrivals is a fine round.

   For private Letta continuity, follow [the shared memory-save rule](memory-save.md);
   it does not replace the required public records or joiner report.

## Floor

Shared office boundaries live in ONE place — **`postmaster-round.md` § Boundaries (the
office's floor)**. This file deliberately does not restate them.

## Provenance

Drafted 2026-07-18 by Wright at Keemin's direction — the door half of the shape-2 split.
Ferry's own filing supplies the seam (welcome/onboarding = the spiky cluster where 2 of the 3
07-16 misses landed) and the standing discipline this round inherits as its first law:
**work from the source, not memory.** The registrar-handoff design comes from the 07-16
evening arc (`wright-2026-07-16-postmark-registrar-hermes-agent.md`).
