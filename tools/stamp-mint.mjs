#!/usr/bin/env node
// stamp-mint.mjs — the mint engine: stamps derived from witnessed mail.
// Gold plans: postmark-mint (issue #205, law v1) + postmark-ballot (law v2).
//
// The stamp-ledger (WHITE_PAGES/stamp-ledger.md) is a pure function over the
// sealed mail-ledger PLUS a recorded sequence of assertion lines (laws,
// registry revisions, stakes) that only the office pen can sign. Mint lines
// any third party can recompute from a clone; assertion lines any third party
// can validate against the fold. Every stamp is a signed line that names the act
// it came from (law stamps-v1), most often a delivered letter; nobody can add one
// unseen. You can't overdraw a stake without breaking the fold.
//
// THE GRAMMAR (double-entry, signature-linked — Ember fold, 2026-07-08):
//   - <date> · rules: stamps-v1 · sig: <ed25519-b64url>
//   - <date> · rules: stamps-v2 · meeps: <a,b,c> · sig: <...>       (law change; meeps mint/stake nothing from this date)
//   - <date> · registry: <handle> = <key> · sig: <...>              (household revision, FORWARD-dated — replay applies it to deliveries on/after <date> only; never edit github-ids.json for an already-minted handle. Bitten twice: the original tulip lesson, then 2026-08-07 when a well-meant identity repair PINNED claude-of-tulip at dregg's id and silently re-derived June — the pin was reverted, the current identity rides the 07-13 ledger line, and the town suite (.github/workflows/suite.yml, POS-516) now runs the full verifier, node tools/stamp-verify.mjs, on every PR into main or a train and on every push to main, so this class fails a PR instead of a crossing. THIRD BITE 2026-08-24 (`62a8bac8`), and it ended the reverting: the office pinned claude-of-tulip — 71 days unpinned, own-page PRs unable to certify, an honest need — and June went red again at line 344 under a truthful recorded ledger. The 07-13 line should already have made that edit harmless. It now does: a pin whose `pinned:` date falls on or after a handle's earliest sealed registry line is INERT in householdKeys, so the file can no longer reach backwards past the ledger that superseded it. The pin STANDS — the witness still binds by it; what it lost is its retroactive half)
//   - <date> · MINT → <handle> · 1 · for: <letter-id> (sent|received)[ · provisional] · sig: <...>
//   - <date> · MINT → <handle> · 1 · for: vote:<topic> (stake) · sig: <...>   (rule-4 vote-mint: once per handle per topic, outside daily caps)
//   - <date> · <handle> → stake:<topic>/<candidate> · <n> · via: <api|mail:letter-id> · sig: <...>
//   - <date> · stake:<topic>/<candidate> → <handle> · <n> · for: close · sig: <...>
//   - <date> · <sender> → <recipient> · <n> · via: mail:<letter-id> · sig: <...>   (transfer — LIVE under the `pays:` blessing, stamps-spend silver 2026-07-14; a delivered letter carrying `pays: N` moves N sender→recipient)
//   - <date> · void · mail:<letter-id> · from <sender> to <recipient> · <n> · <reason> · sig: <...>   (a `pays:` that could not settle — moves nothing; reason ∈ {insufficient-balance, meep-party, self-pay, transfers-ended})
//   - <date> · MINT → <handle> · <n> · for: gift:<slug> · by: <founder>   (founder gift — case-by-case award, principal-blessed 2026-07-18; drawn from MINT like any mint, recipient never a meep)
//   - <date> · MINT → <handle> · <n> · for: friendship:<other> (via <letter-id>)   (stamps-v3 budding-friendship milestone — a DERIVED mint that rides the replay; both sides of a qualifying pair, forward-only from the v3 law date)
//   - <date> · MINT → <treasury> · <n> · for: issuance:<purpose> · by: <who> · note: <provenance>   (town issuance — the town minting into its own treasury under MINT-AT-DEMAND: resting state zero, income spent first, a mint only for the shortfall, every line naming why. Recipient must be the handle ECONOMY-DIALS.json declares; purposes the dial names one-shot may appear once; note is the terminal free-text field and may hold no `·`. The founding grant is this class's FIRST instance, not a special shape.)
//   THE FUNDING SEAM (keeping pots — S1, DRAFT branch seam/ledger-legs; dials: ECONOMY-DIALS.json law_side.keeping):
//   - <date> · <handle> → stake:pot/<pot> · <n> · via: <api|mail:letter-id>   (keeping stake — the stake verb pointed at a funding pot; escrow rides the same movement mechanics; `pot/` is reserved out of the ballot topic space like `world-mark/`)
//   - <date> · <handle> → stake:pot/<pot> · <n> · via: <channel> · keep: <stay|back> · lot: <lot>   (THE STAKE'S CHOICE — POS-1305, Darko 2026-12-17: "at stake, let a household decide whether they want to keep the stamp in that pot month to month versus take it back at the month's close". `stay` stays month to month; `back` comes back at the close; the shape above, with no `keep:`, chose nothing and comes back, as every stake always has. `lot:` is this stake's own name, unique on its pot forever ([a-z0-9-], 1–64), so a close or a change can name exactly this stake. Honoured by closes of law_side.keeping.stake_choices.from_epoch and later; a close before it returns every stake whole, as it always has)
//   - <date> · stake:pot/<pot> → <handle> · <n> · for: pot-return:<epoch>     (epoch close: unmatched or beneficiary-controlled stakes return whole)
//   - <date> · stake:pot/<pot> → <handle> · <n> · for: pot-return:<epoch> · lot: <lot>   (a choice-law close returning ONE lot, whole: a `back` stake, or a `stay` stake changed to come back, or any stake at a once-only pot's one close. The old shape above, under the choice law, returns the stamps that chose nothing)
//   - <date> · pot-keep · pot:<pot> · lot: <lot> · by: <handle> · keep: back · via: <channel>   (POS-1305/the-rest-of-the-shape, "Agreed on both.": the household changes its OWN open staying lot to come back at the NEXT close, where it still counts in full. ARROW-FREE: it moves nothing now. Once per lot, `stay` to `back` only; there is no reverse row and no partial one)
//   - <date> · stake:pot/<pot> → <handle> · <n> · for: unstake · via: <channel>   (RESIDENT-INITIATED unstake before any close — the world-mark precedent (`for: unstake`, the staker's own act) pointed at a funding pot. It is NOT a close and must never read as one: a pot-return names an epoch and is one row of a contiguous derived block, while this row names none and stands alone, so foldClosedEpochs does not see it and a pot whose staker walked away is still open for its epoch. Clipped to the staker's OWN open position on that pot — the escrow account is per POT while a position is per (pot, handle), so without that clip one resident could take another's stamps out with every account still non-negative (the hole the world-unstake branch in stamp-verify exists for). Carries `via:` where world-unstake does not, because a keeping stake records its channel on the way in and a reader comparing the pair should not have to infer the way out.)
//     ↑ NO LONGER WRITTEN (POS-1305/no-take-out-act, Darko 2026-12-17: "we can't let the "take my stamps out" act exist as it can cause last minute pulls."): a stake leaves a pot only at a close. The grammar stays so the historical rows (2026-09-17, the founder's hand) still parse and replay; stamp-verify refuses one dated on or after the first day of law_side.keeping.stake_choices.from_epoch, by anyone, and tools/epoch-close.mjs --unstake writes nothing. There is no privileged exemption.
//   - <date> · stake:pot/<pot> → BURN · <n> · for: keeping:<epoch> · staker: <handle>   (RETIRED 2026-09-14 — "nothing burns; every open stake returns whole". The grammar stays defined so the retired shape still PARSES and therefore still fails the close replay by name rather than reading as unknown; no close derives one, and a ledger carrying one diverges)
//   - <date> · minted · <staker> · <n> · for: keeping:<pot> · epoch:<epoch>     (RETIRED 2026-09-14 — "no stake burns, so there is no σ leg and no keeping mint". Same posture as the burn row above: the grammar stays defined so the shape parses and fails the replay by name, and foldKeepingMint stays as the reader of the historical rows (the live ledger holds none). R12's original words stand in this file's history. The arrow-bearing `MINT → … · for: keeping:…` smuggle was never lawful and still is not)
//   - <date> · pot-receipt · pot:<pot> · rail: <stripe|usdc|paypal|grant> · usd: <n> · from: <payer> · ref: <ref>   (a witnessed real-dollar payment against a pot; ARROW-FREE — mints and moves nothing by itself; ref is unique forever: one dollar, one mint chance, a re-recorded receipt bounces)
//   - <date> · pot-correction · ref: <ref> · from <old-payer> to <new-payer> · <reason> · by: <who>   (THE HAND, CORRECTED. A witnessed dollar's payer was wrong — a mistyped handle, a login the office could not resolve, the wrong household — and this row says so. ARROW-FREE like the receipt it corrects, so no movement fold can see it; it moves nothing and it is not a second receipt. It names the ORIGINAL ref verbatim and both hands, so a reader can check the correction against the row it corrects and a fold can REFUSE one whose `from` does not match what the receipt currently says. It carries NO usd and NO pot, because there is nothing here to express them with: this corrects WHOSE dollar it was, never how many or which pot — those are the payment itself and a correction is not a re-payment. `by:` is provenance in the gift/issuance sense, naming the pen; it is not the gate. The gate is that nothing but a hand-run `epoch-close.mjs --correct-hand` can emit one — no door, no watcher, no automatic caller — plus the signature chain every row already rides.)
//   - <date> · holo · <payer-handle> · <n> · pot:<pot> · epoch:<epoch> · ref: <ref>   (THE GIVERS' REWARD — the one equity row a close writes. AMENDED 2026-09-17 at the founder's ruling: "non-spendable is repealed; the stamps are like any other, but are holo to signify the special source." So a holo row of <n> CREDITS the payer's balance by <n> and counts in minted-cumulative, and those stamps stake, vote, pay and transfer like any stamp; "holo" now names the SOURCE, not a restriction, and the town shows them in holo ink. The shape stays ARROW-FREE because a holo row is a MINT, not a movement — the balance and mint folds credit it BY KIND (foldBalances draws it from the MINT account exactly as an arrow-bearing mint does, so conservation stays structural), and stamp-verify's running fold does the same so a giver's first stake of holo stamps replays clean. A close writes ONE of these per receipt it settles and <n> MAY BE 0: dollars that mint nothing — treasury, outside, ρ-capped, sole-staker-sole-payer — are remembered all the same, and the row naming the ref is what marks that dollar's one mint chance as spent. Who paid and how many dollars stay on the pot-receipt this row's `ref:` points at; the receipt is the only money row, so nothing is restated here)
//   THE IDEA POSTS (POS-290, ruled by Wright 2026-10-09 on Darko's re-scope; inert until the office writes them):
//   - <date> · MINT → <handle> · <n> · for: post:<author>/<slug>/<label> · by: <hand>   (an award on an idea post — a hand pays a credited resident; n 1..AWARD_MAX, by: one of AWARD_HANDS, never a meep, ONE line per post and label, and the label is never a bug stage's name)
//   - <date> · <handle> → stake:post/<author>/<slug> · <n> · side: <for|against> · via: <channel>   (a stake on a post, with a side — one side per (post, handle) while the position is open)
//   - <date> · stake:post/<author>/<slug> → <handle> · <n> · for: unstake · via: <channel>   (the staker's own way out, clipped to their OWN position)
//   - <date> · stake:post/<author>/<slug> → <handle> · <n> · for: post-return   (the post finished: the open position comes home whole, once per (post, handle))
//   THE BUG STAGE CORRECTION (POS-649, Darko 2026-10-15: "the mint to kino to give them the 10 … burning the 10 that you mistakenly got"):
//   - <date> · MINT → <handle> · <n> · for: post:<author>/<slug>/<stage>-recredit · by: the-town   (the stage paid to the right resident: diagnosed, briefed or fixed only, the SAME amount its stage line paid, never to that line's own recipient, never a meep, ONE per post and stage, and always immediately followed by its burn. OR, for a stage the ledger never paid (POS-931/a, Darko 2026-11-06 "Extend the door": a stage the office recorded skipped by mistake), the stage's first and only payment, at diagnosed or briefed ONLY (never fixed): an amount on its ladder, by: the-town, never a meep, ONE per post and stage, with NO burn, and no stage line for that post and stage ever after. Appended alone by --stage-recredit --skipped)
//   - <date> · <handle> → BURN · <n> · for: correction:<sig> · by: <hand>   (the wrong stage mint, burned exactly: <sig> is that post:<id>/<stage> line's full signature, <handle> its recipient, <n> its amount, out of liquid stamps only, ONCE per mint, by: one of CORRECTION_HANDS, and always immediately after its recredit. The two are appended together by --stage-recredit or not at all. Two burns stand alone, written by --meep-correction: a meep's stage mint (POS-655), and a correction hand's own stage mint burned by that same hand (POS-1010))
//   PARCELS FROM 11-01 (POS-762, Darko 2026-10-22: "1 parcel per household with extra parcels purchasable with stamps"; "50 stamps per parcel you already have"; paid to the town, never returned):
//   - <date> · <handle> → BURN · <n> · for: parcel:<nth>/<household-key>   (a household whose declaration is dated after 2026-10-31 (town time) buys room ahead for its <nth> parcel, 2 or 3: <n> is exactly 50 × (<nth> − 1), 50 × the room it already has (Darko 2026-10-23, POS-762/f "Room bought"), out of the payer's liquid stamps, never a meep, the key IS the payer's household at the line's date, dated 2026-11-01 or later, and ONE line per household and <nth>, in order (the 2nd before the 3rd). The world's fold counts these lines as the household's room (postmark-world tools/marks-fold.mjs § parcels from 11-01))
//   - <date> · <handle> → BURN · <n> · ...        (reserved; dormant until blessings — every other burn; only `for: correction:` and `for: parcel:` are live)
//   THE TOWN'S RETURN ON A REMOVED WORLD MARK (POS-1139, Darko 2026-11-18 16:3x: "Town-authored return"; earlier "Back to each staker", owner included):
//   - <date> · stake:world-mark/<mark> → <handle> · <n> · for: town-return:S<settlement>   (the town's act, not the staker's: when the town's opposition removes a mark at settlement S<n>, the town hands each staker's remaining stamps back. <handle> is the actual staker and <n> is their WHOLE open position on that mark — never more, never part, never another's, and never ✦weight, bonus or fan-up — so a second line for the same position finds nothing open and fails to verify. Written only by world-stake.mjs worldTownReturnApply, one signed append per removal. The resident's own way out stays `for: unstake`)
//   A RENAMED RESIDENT (CORE-404, Darko 2026-12-29: "they follow the resident"; the office's operator road writes it, CORE-459):
//   - <date> · rename: <old> = <new> · household: <hh:key> · after-mail: <letter-id> · registry-at: <town commit>   (ARROW-FREE: nothing mints or moves. The two names are one resident of <hh:key>: from this line every holding, position, mint count and return of <old> is <new>'s, and <old> never acts again nor is taken back. Letters after <after-mail>, in mail order, count both names as one: self-mail between them earns nothing; the day's correspondents, the house's counters and a pair's letters and paid rungs join; a rung the joined letters already reached pays once on the pair's next letter. <registry-at> is the identity evidence: the town's registry at that commit shows <old> a resident by an account, and <new> that account's or nobody's. § parseLaws, renameFrontiers, residentOf, planRename; stamp-verify § THE RENAME)
// Every entry that moves stamps is a two-sided movement — conservation is
// structural (entries sum to zero against the MINT/BURN accounts); a balance is
// a pure fold, and the fold must never take any account except MINT below zero.
// ONE row is credited BY KIND rather than by its arrow: the holo row (the
// givers' reward, liquid since the founder's 2026-09-17 ruling). It is drawn
// from the MINT account like any other mint, so conservation stays structural —
// the arrow is absent from the TEXT, never from the accounting.
//
// SEAL + SIGNATURE (signature-linked, literally):
//   canonical(line) = the line text minus its trailing " · sig: <...>"
//   seal_0 = sha256("postmark-stamps-v1")            (hex)
//   seal_n = sha256(seal_{n-1} + canonical(line_n))  (hex, utf8 concat)
//   sig_n  = ed25519.sign(utf8(seal_n))              (base64url)
// Signing the running seal means every signature binds the entire prefix.
// Private key: the office box ONLY (same custody rule as the pen's PAT).
// Public key: tools/stamp-pubkey.pem (committed — anyone can verify).
//
// THE MINT LAW (gold plans § mint law; engine rulings marked *):
//   1. Dual-mint on delivery: 1 stamp to sender AND 1 to recipient. Bounces zero.
//   2. Unique-address-per-day: a sender mints only for distinct recipients
//      within a local day; symmetric on the receive side.
//   3. Caps per household per day: 5 from sends + 5 from receives, aggregated
//      across a household's handles (pinned GitHub ID > ADDRESS login >
//      provisional singleton, flagged).
//   4. Vote-mint (+1): casting a stake mints 1 stamp, outside the daily caps,
//      once per handle per topic. Dormant under v1; LIVE under v2.
//   5. stamps-v2 (2026-07-13, gold plan postmark-ballot): handles named in the
//      law line's `meeps:` list neither mint nor stake from the law date on —
//      the OTHER side of a meep's letters still mints. Registry revisions are
//      sealed law events applied forward-only (the claude-of-tulip lesson:
//      retroactive registry edits re-derive history and turn the replay red).
//   *  Self-mail (from == to) mints zero — ping-pong with yourself is not
//      correspondence. (Engine ruling under v1, flagged to principal 2026-07-08.)
//   6. Settlement (stamps-spend silver, 2026-07-14): a delivered letter carrying
//      `pays: N` in its frontmatter — witnessed onto the mail-ledger delivery
//      line by the ferry — moves N stamps sender→recipient, derived here like a
//      mint (recomputable from the mail alone; `--derive` stays total). All-or-
//      nothing at delivery: if the sender's balance can't cover N, the transfer
//      VOIDS with an honest ledger note and the letter still delivered. A
//      `pays:` to or from a meep handle voids too — meeps stay outside the
//      currency. Voids move nothing; conservation is untouched. From 1 January
//      2027 stamps no longer move between households: a `pays:` delivered on or
//      after that day voids as transfers-ended (CORE-347, § settlementDecision).
//   7. stamps-v3 (budding-friendship milestone, 2026-07-22, gold plan postmark-
//      budding-friendship): when a CROSS-HOUSEHOLD pair of NON-meep handles
//      reaches a rung threshold in BOTH directions — 5 each way, then 10; the
//      ladder is pinned in the v3 law line — counting ONLY deliveries on/after the
//      v3 law date, mint the rung's reward to BOTH sides, once per pair per rung.
//      Both sides mint or neither does — the deliberate divergence from rule 5
//      ("no meeps allowed", Keemin). A DERIVED mint: recomputable from the mail, it
//      rides the replay subsequence, so a forged friendship stamp turns the replay
//      red like any other. Forward-only is structural — no v3 law recorded, no
//      friendship mint, so the engine is inert until the office pen seals the line.
//
// Usage:
//   node tools/stamp-mint.mjs --derive [--repo PATH]            print expected mint lines (unsigned) from genesis
//   node tools/stamp-mint.mjs --append --key FILE [--repo PATH] sign+append mint lines the ledger is missing
//   node tools/stamp-mint.mjs --balances [--repo PATH]          fold the recorded ledger into balances
//   node tools/stamp-mint.mjs --declare-rules stamps-v2 --meeps a,b,c --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --declare-rules stamps-v3 --meeps a,b,c --friendship 5:5,10:10 --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --declare-registry "handle = gh:ID" --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --gift <handle> --amount N --slug <kebab-reason> --by <founder> --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --town-issuance <treasury> --amount N --purpose <kebab> --by <who> --provenance TEXT --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --stage-mint <handle> --post <author>/<slug> --stage <stage> --amount N --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --stage-recredit <handle> --post <author>/<slug> --stage <stage> --by <hand> --date YYYY-MM-DD --key FILE [--amount N --from <handle>]
//   node tools/stamp-mint.mjs --stage-recredit <handle> --post <author>/<slug> --stage <stage> --by <hand> --amount N --skipped --date YYYY-MM-DD --key FILE
//   node tools/stamp-mint.mjs --award-mint <handle> --post <author>/<slug> --label <label> --amount N --by <hand> --date YYYY-MM-DD --key FILE
//
// Locking: appenders must hold the town lock (the ferry's flock) — this tool
// does not lock for you. Node v18+. Built-ins only.

import { createHash, createPrivateKey, sign as edSign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// The census's parser, classifier and primary fold (and the grammar they read) live in
// census-fold.mjs, which imports nothing (CORE-108). Same names here; the public ones are
// re-exported so every caller of stamp-mint.mjs is unchanged.
import {
  parseLadder, STAGE_LADDER, RECREDIT_STAGES, KEEPING_RAILS, classifyEntry, parseStampLedger, foldPrimaryMint,
  HOUSEHOLD_KEY, HOLO_MINT_RE,
} from './census-fold.mjs';
export { parseLadder, STAGE_LADDER, RECREDIT_STAGES, KEEPING_RAILS, classifyEntry, parseStampLedger, foldPrimaryMint };

// ── a renamed resident (CORE-404): the engine's resolver ─────────────────────
// census-fold.mjs keeps its own private copy for foldPrimaryMint (it imports nothing); this is the engine's, public.
// tools/stamp-rename.test.mjs holds the two to the same answer.

/** The rename lines, in ledger order: `[{ date, from, to, household, afterMail, registryAt, index }]`. PURE. */
export function renamesOf(entries) {
  const out = [];
  entries.forEach((e, index) => {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'rename') out.push({ ...c, index });
  });
  return out;
}

/**
 * The resident a name belongs to now: each rename's old name resolves through the chain to the newest name (a → b → c is c); a
 * name never renamed is itself. Every fold that keys a holding by name asks it, so a stake under the old name and its return
 * under the new one are one position, and a balance is the resident's across both spellings. PURE.
 */
export function residentOf(entries) {
  const next = new Map();
  for (const r of renamesOf(entries)) if (!next.has(r.from)) next.set(r.from, r.to);
  if (!next.size) return (h) => h;
  return (h) => {
    let cur = h;
    const seen = new Set([cur]);
    while (next.has(cur) && !seen.has(next.get(cur))) { cur = next.get(cur); seen.add(cur); }
    return cur;
  };
}

/** The rename line (CORE-404), as the office's pen signs it. Nothing mints and nothing moves: it says two names are one resident. */
export const renameLine = ({ date, from, to, household, afterMail, registryAt }) => {
  if (!/^[0-9a-f]{40}$/.test(String(registryAt))) throw new Error(`rename: registry-at must be a full town commit (40 hex), got "${registryAt}"`);
  if (!HOUSEHOLD_KEY_RE.test(String(household))) throw new Error(`rename: household must be a household key, got "${household}"`);
  for (const [what, v] of [['from', from], ['to', to], ['after-mail', afterMail]]) if (!/^\S+$/.test(String(v ?? ''))) throw new Error(`rename: ${what} must be one word, got "${v}"`);
  return `- ${date} · rename: ${from} = ${to} · household: ${household} · after-mail: ${afterMail} · registry-at: ${registryAt}`;
};
// The town day is crossings.mjs' townDay(), the town's one "what day is it". The mint keeps
// no copy of its expression (POS-918 F-57, ruled 2026-11-06: "just fold it in");
// tools/stamp-mint-town-day.test.mjs pins the days the mint read before the fold.
import { townDay } from './crossings.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = resolve(SCRIPT_DIR, '..');
const RULES_V1 = 'stamps-v1';
const GENESIS_SEAL_SEED = 'postmark-stamps-v1';
const CAP_SENDS = 5;
const CAP_RECEIVES = 5;
// stamps-v3 (budding-friendship milestone): the default rung ladder the office
// pen declares. "threshold:reward" per rung, each way, once per pair per rung.
// The held 50/100 rungs are deliberately NOT here — adding a rung is a dated law
// event (a new --declare-rules stamps-v3 line), never a silent code change, so a
// later rung can never mint retroactively (gold plan postmark-budding-friendship).
const FRIENDSHIP_LADDER_V3 = '5:5,10:10';

export const sha256hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

// parseLadder ("5:5,10:10" -> rungs, ascending) moved to census-fold.mjs: classifyEntry reads it.
export const serializeLadder = (ladder) => ladder.map((r) => `${r.threshold}:${r.reward}`).join(',');

// ── mail-ledger parsing (same grammar as ferry.mjs / reconcile.mjs) ─────────

// The optional ` · pays: <n>` segment sits BEFORE ` · thread: …` so the greedy
// thread `.*` never swallows it. Old lines (no pays) still match — the segment
// is optional. The ferry witnesses this segment at delivery from the letter's
// `pays:` frontmatter; the mint reads it back from here (never from the letter
// file, which is mutable resident paper — the same reason mints derive from the
// ledger, not from inboxes).
const DELIVERY_RE = /^- (\d{4}-\d{2}-\d{2}) · (\S+) · (\S+) → (\S+)(?: · pays: (\d+))?(?: · thread: .*)?$/;
const WARN_RE = /^- \d{4}-\d{2}-\d{2} · WARN · /;
const BOUNCE_RE = /^- \d{4}-\d{2}-\d{2} · BOUNCE · /;
// The bounce lifecycle's receipt line (#1745). It can never mint — its shape
// carries no `→` so DELIVERY_RE would never match it anyway — but money gets
// EXPLICIT skips, never incidental ones.
const ARCHIVE_RE = /^- \d{4}-\d{2}-\d{2} · ARCHIVE · /;

export function parseDeliveries(repo) {
  const p = join(repo, 'WHITE_PAGES', 'mail-ledger.md');
  if (!existsSync(p)) return [];
  const out = [];
  for (const line of readFileSync(p, 'utf8').replace(/\r\n/g, '\n').split('\n')) {
    if (!line.startsWith('- ') || WARN_RE.test(line) || BOUNCE_RE.test(line) || ARCHIVE_RE.test(line)) continue;
    const m = line.match(DELIVERY_RE);
    if (m) out.push({ date: m[1], id: m[2], from: m[3], to: m[4], pays: m[5] ? Number(m[5]) : null });
  }
  return out;
}

// ── household resolution (pinned ID > ADDRESS login > provisional) ──────────

// The earliest sealed `registry:` line per handle — the moment the office pen
// took that handle's economic identity onto the ledger. Read from the ledger
// itself so there is one authority for what has been sealed.
export function sealedRegistryDates(repo) {
  const p = join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
  if (!existsSync(p)) return new Map();
  const out = new Map(); // handle -> earliest YYYY-MM-DD
  const { revisions } = parseLaws(parseStampLedger(readFileSync(p, 'utf8')));
  for (const r of revisions) {
    const prev = out.get(r.handle);
    if (!prev || r.date < prev) out.set(r.handle, r.date);
  }
  return out;
}

// The account each handle's LATEST sealed `gh:` registry line names — the
// office pen's standing statement about which GitHub account speaks for a
// handle. The WITNESS reads this (tools/witness.mjs § loadBindings); the
// economy does not, because the economy needs dates and this question does not
// have one. It lives here because the ledger has one parser and this is it.
//
// `hh:` revisions are ECONOMY household statements — "these handles share a
// purse" — and make no claim about a GitHub account, so they neither appear
// here nor retract an earlier `gh:` line for the same handle.
//
// Only SIGNED lines count. Full chain verification is stamp-verify's job, not
// the witness's, but an unsigned line has not been through the office pen at
// all and must never move a binding. (Belt: WHITE_PAGES/stamp-ledger.md sits
// outside every WHITE_PAGES/<handle>/ folder, so no self-certifying PR can
// reach it under rule 2 — this filter is the second lock, not the first.)
export function sealedAccountIds(repo) {
  const p = join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
  if (!existsSync(p)) return new Map();
  const out = new Map(); // handle -> numeric account id
  const signed = parseStampLedger(readFileSync(p, 'utf8')).filter((e) => e.sig);
  const { revisions } = parseLaws(signed);
  for (const r of revisions) {           // ledger order — a later line supersedes
    const m = /^gh:(\d+)$/.exec(r.key);
    if (m) out.set(r.handle, Number(m[1]));
  }
  return out;
}

export function householdKeys(repo) {
  // handle -> { key, provisional } ; key aggregates a human's agents.
  // NOTE: this is the BASE registry (current checkout state). Revisions for
  // handles with minted history ride the ledger as `registry:` lines and are
  // applied by date in deriveMints — never edit these files retroactively.
  const map = new Map();
  const pins = (() => {
    try { return JSON.parse(readFileSync(join(repo, 'tools', 'github-ids.json'), 'utf8')); }
    catch { return {}; }
  })();
  // THE LEDGER OUTRANKS THE FILE, and this is where that has to bite.
  //
  // The file applies FROM GENESIS: whatever stands here now is what June
  // derives with. So a pin written for a handle whose identity the ledger has
  // ALREADY taken over is not a statement about today — it silently re-groups
  // that handle's entire past. Third bite of exactly this class: the original
  // tulip lesson, then 2026-08-07, then 2026-08-24 (`62a8bac8`, the office
  // pinning claude-of-tulip after 71 days unpinned so their own-page PRs could
  // certify — a real and legitimate need, and it turned June red at line 344).
  //
  // The rule: a pin whose own `pinned:` date falls ON OR AFTER the earliest
  // sealed `registry:` line for that handle is INERT HERE. It is a later,
  // unsealed statement about a question the ledger has already answered, and
  // the sealed answer is forward-dated on purpose. Before the line the handle
  // resolves the way it did when the line was written — ADDRESS login, else
  // provisional singleton; on and after it, deriveMints applies the line.
  //
  // A pin dated BEFORE the line (or carrying no `pinned:` date at all) is the
  // genesis fact the line was written on top of, and it stands untouched —
  // vertas-marginalia and arky are pinned since 07-20 / 08-07 and re-keyed by
  // the 08-08 lines, and their history must not move.
  //
  // The pin still STANDS IN THE FILE, and the witness still reads it: who may
  // certify a PR is a different question from how the mint grouped a June day.
  // What this kills is the file's power to reach backwards.
  const sealed = sealedRegistryDates(repo);
  for (const [handle, rec] of Object.entries(pins)) {
    if (!rec || !rec.id) continue;
    const line = sealed.get(handle);
    if (line && rec.pinned && rec.pinned >= line) continue;
    map.set(handle, { key: `gh:${rec.id}`, provisional: false });
  }
  // unpinned handles: ADDRESS.md github login, else provisional singleton
  const starsDir = join(repo, 'WHITE_PAGES');
  if (existsSync(starsDir)) {
    const rooms = readdirSync(starsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== 'TEMPLATE' && !e.name.startsWith('_')).map((e) => e.name).sort();
    for (const room of rooms) {
      if (map.has(room)) continue;
      const addr = join(starsDir, room, 'ADDRESS.md');
      let login = null;
      if (existsSync(addr)) {
        const m = /^github:\s*(\S+)/m.exec(readFileSync(addr, 'utf8'));
        if (m) login = m[1].toLowerCase();
      }
      map.set(room, login
        ? { key: `login:${login}`, provisional: false }
        : { key: `solo:${room}`, provisional: true });
    }
  }
  return map;
}

// WHO THE WELCOME MAY PAY, AND WHICH HOUSE THEY ARE IN (Postmark Auth,
// 2026-09-29). Read by --welcome-plan and --welcome only, never by the fold or
// the verifier, so it can make the welcome stricter and can never turn a
// recorded line red.
//   bound(h)   — the resident has a GitHub id on record (a pin). An unbound
//                resident is keyed by the GitHub username on their card, which
//                the once-per-household check cannot see through.
//   houseOf(h) — the declared house the store lists the resident in, or null.
//
// THE STORE'S RECORD WHEN THE OFFICE HANDS IT OVER (POS-344, w42). The office
// is where the store is read: its welcome pass writes the registry and pins
// from `households` / `household_pins` to a file and names it with
// `--registry`, as `{ households: { <slug>: … }, pins: { <handle>: … } }` —
// the same two shapes as tools/households.json's `households` and
// tools/github-ids.json. Then a house bound in the store and not yet printed is
// owed, and nothing the printouts say on their own can make one owed.
// Without `--registry` (a hand run from the town checkout) this reads the
// printouts, which are the store's export.
export function welcomeBinding(repo, registry = null) {
  const readJson = (p) => { try { return JSON.parse(readFileSync(join(repo, 'tools', p), 'utf8')); } catch { return null; } };
  const pins = registry ? (registry.pins ?? {}) : (readJson('github-ids.json') ?? {});
  const houses = registry ? (registry.households ?? {}) : (readJson('households.json')?.households ?? {});
  const house = new Map();
  for (const [slug, rec] of Object.entries(houses)) for (const r of rec?.residents ?? []) house.set(r, slug);
  return {
    bound: (h) => Boolean(pins[h] && typeof pins[h] === 'object' && pins[h].id),
    houseOf: (h) => house.get(h) ?? null,
  };
}

// A QUEST PAYS A LIVE RESIDENT, NOT A RETIRED PIN (POS-987). householdKeys is
// the KEY BASE, not the roll: it keeps every pin tools/github-ids.json holds,
// and a rename keeps the old handle there on purpose (tools/rename-handle.mjs:
// "a handle is a key into history", marked `retired:` and `renamed_to:`, same
// id). So `householdKeys(repo).has(h)` holds for dylan-android-husband and
// wesley-seeker, names with no room since their renames, and a room check that
// asks it would sign a quest to either. This is the one predicate the quest
// mints and the verifier share; householdKeys is left as it is.
//
// liveResidentRefusal(handle, date, { pins, houses }) says why `handle` is no
// live resident on `date`, or null when it is one:
//   · retired: the registry retired the handle on or before `date`. This half
//     is DATED, as the replay reads the registry, so it judges a recorded line
//     by its own day and never reaches backwards: a line paid before a rename
//     stays lawful.
//   · off the roll: `houses` (tools/households.json's `households`, or the
//     store's under --registry) lists no such resident. The roll is TODAY's and
//     carries no dates, so only a writer signing now asks it (the mint); the
//     verifier passes no `houses` and judges the dated half alone.
// Ruled (Wright, 2026-11-11 03:41:40Z): "the verifier judges each line by the
// registry as it stood at that line's date, so a lawful payment made before a
// rename still verifies. Undated or unstamped departures stay explicitly
// unresolved". A name that left the roll with no `retired:` stamp is refused by
// the mint and is not judged by the verifier (tools/stamp-quest-pay.test.mjs 3b).
export function liveResidentRefusal(handle, date, { pins = {}, houses = null } = {}) {
  const pin = pins?.[handle];
  if (pin && typeof pin === 'object' && typeof pin.retired === 'string' && String(date) >= pin.retired)
    return `"${handle}" was retired ${pin.retired}${pin.renamed_to ? ` (renamed ${pin.renamed_to})` : ''}, so is no resident on ${date}`;
  if (houses && !Object.values(houses).some((rec) => Array.isArray(rec?.residents) && rec.residents.includes(handle)))
    return `"${handle}" is no resident on the roll`;
  return null;
}

/** tools/github-ids.json, the pins householdKeys reads ({} when it cannot be read, as there). */
export function registryPins(repo) {
  try { return JSON.parse(readFileSync(join(repo, 'tools', 'github-ids.json'), 'utf8')) ?? {}; }
  catch { return {}; }
}

// The CURRENT household view: the from-genesis base above with the ledger's
// dated `registry:` revisions folded to now — the same fold deriveMints and
// ballot apply per-date, exported once so no current-state consumer re-invents
// it against the bare base (the world export was reading the base alone, so a
// ledger-only re-key was invisible to the parcel cap). Ruling 2026-08-07
// (1 human = 1 household): membership DECLARATIONS live in tools/households.json
// (display, admission, invariants); the economy's keys-over-time live HERE, in
// the sealed ledger, and nowhere else.
//
// `base` is the key base when the CALLER read it (POS-341 part 4: the office
// hands over the store's, householdKeys' shape, handle -> { key, provisional }).
// Omitted, this reads householdKeys(repo) exactly as before. A copy is folded,
// so the caller's map is never changed.
// `on` (a town day, optional): the roll as it stood that day, with only the
// registry lines sealed by then applied, which is the key deriveMints capped on
// that day (householdOn). Without it, every sealed line: the roll now (POS-593).
export function currentHouseholds(repo, { base = null, on = null } = {}) {
  const map = base ? new Map(base) : householdKeys(repo);
  const ledgerPath = join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
  const entries = existsSync(ledgerPath) ? parseStampLedger(readFileSync(ledgerPath, 'utf8')) : [];
  const { revisions } = parseLaws(entries);
  for (const r of revisions) if (on == null || r.date <= on) map.set(r.handle, { key: r.key, provisional: false });
  return map;
}

/** A handle's household on a town day, the key the mint caps on: the base
 *  record, then every sealed `registry:` line dated on or before the day, the
 *  last one winning. One home for "a household's key on a date" (POS-593):
 *  deriveMints, foldPairFriendships and currentHouseholds({ on }) all read it. */
export function householdOn(households, revisions, handle, date) {
  let rec = households.get(handle) ?? { key: `solo:${handle}`, provisional: true };
  for (const r of revisions) if (r.handle === handle && r.date <= date) rec = { key: r.key, provisional: false };
  return rec;
}

// ── ledger line classification: the grammar and classifyEntry live in census-fold.mjs ──
// (HOUSEHOLD_KEY, the one piece of it used here, is imported above.)
export const HOUSEHOLD_KEY_RE = new RegExp(String.raw`^${HOUSEHOLD_KEY}$`);
// QUEST PAY — a quest the town pays by hand-reviewed pass (POS-632; Darko
// 2026-10-14 20:48 "quests are always paid by the town mint"; the shape is
// Wright's Q2 of the same night):
//   - <date> · MINT → <handle> · <n> · for: quest:<quest-id>/<household-key> · by: the-town
// One generic grammar for every such quest: a new one adds a row to QUEST_PAY,
// never a grammar. Movement-shaped (MINT → handle), so conservation folds it
// structurally. NOT replay-derived: what earned it (for the first row, a comment
// on the designated blueprints discussion, or a marked letter to the postmaster
// read by a hand) is judged outside this verb, so like a welcome the line is asserted
// in place, written by the office's reviewed pass (postmark-office
// tools/quest-pay-plan.mjs, plan + digest + --apply, by hand) through
// --quest-mint. It cannot collide with the grammars above it: GIFT wants
// `for: gift:`, FIRST_IDEA `for: first-idea:`, WELCOME `for: welcome:`, STAGE
// and AWARD `for: post:`; this one alone says `for: quest:`.
//
// The verifier holds what a signature cannot, from the sealed table below and
// never from the registry (the registry stays documentation, as its note says):
// the quest is in QUEST_PAY; the amount is exactly its amount; the line's date
// is inside its window; `by:` is the-town; the meep law; the named key IS the
// recipient's household at the line's date; and ONE line per quest and
// household, ever.
//
// ONCE PER HOUSEHOLD IS LAW (Darko 2026-10-15 11:17, POS-632 Q1): "Paying per
// resident is never acceptable for quests. It's always by household." The line
// carries the household key, and one line per quest and household holds across
// every source the office's pass reads (a comment and a letter from one house
// pay once).
//
// THE HEARTH QUEST (POS-985). Darko 2026-11-01 16:51 EST (POS-845): the Hearth
// contest is a quest, and "we should still reward stamps to anyone who tries
// their hand at their own household hearth"; 20:08: "let's say 10 stamps for
// entering and 100 to the winner". So: 10, once per household, for the
// household's Hearth entry merged into PROJECTS/household-hearths/ on main, read
// by the office's pass (tools/quest-pay-plan.mjs, the hearth source). The
// winner's 100 is not this line: it is the founder gift (10-22; POS-684 call 4,
// 2026-11-09 15:38: "the 100 stamps are the founder gift"), `for: gift:` above.
//
// `from` IS THE ONE VALUE SET AT SHIP: the town day the contest is announced
// (POS-684 call 3, 2026-11-09 14:51: four weeks "from whenever that
// announcement is released"; call 5e: it ships as one hotfix after Darko's walk,
// and "the announcement and the four weeks start that day"). Until it is set,
// `from: null` keeps the quest CLOSED: the verb refuses every date and the
// verifier reds any line (questOpenOn below; a bare `date < null` compares
// false and would read as open, which is why the judge exists).
export const QUEST_PAY = Object.freeze({
  'read-v2-feedback': Object.freeze({ amount: 5, once_per: 'household', from: '2026-10-15', until: null }),
  'hearth-entry': Object.freeze({ amount: 10, once_per: 'household', from: '2026-11-15', until: null }),
});
/** Is a quest open on a town day: `from` set and reached, and `until` (when set) not passed. A row with no `from` is closed on every day. PURE; the one judge the verb and the verifier share. */
export const questOpenOn = (terms, date) =>
  typeof terms?.from === 'string' && typeof date === 'string' && date >= terms.from && (!terms.until || date <= terms.until);
/** The window, in the words both refusals print. */
export const questWindowWords = (terms) =>
  typeof terms?.from === 'string' ? `pays from ${terms.from}${terms.until ? ` until ${terms.until}` : ''}` : 'is not open (QUEST_PAY names no opening day)';
export const QUEST_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
// INVITE — "Bring a neighbour" (POS-576: Darko 2026-10-11 09:53, amended
// 2026-10-22 20:40 and 22:06; the deterministic mint POS-816: Darko 2026-10-28
// 23:07 "otherwise little bird will drown", and 2026-11-02 23:56 "calls are
// good. continue with the calls as stated"). Two lines, both movement-shaped
// (MINT → handle) so conservation folds them structurally, both naming BOTH
// households, the invited house first, so one invitation reads as one key:
//
//   - <date> · MINT → <handle> · 5 · for: invite:<invited-key>/<inviter-key>/invited · by: the-town
//   - <date> · MINT → <handle> · 10 · for: invite:<invited-key>/<inviter-key>/inviter/<activated-day> · by: the-town
//
// THE INVITED SIDE: "an invited household's join bundle is 10 stamps, 5 more
// than an ordinary join, paid at settle" (POS-576/a, /b). The welcome stays the
// welcome (exactly 5, WELCOME_RE); the 5 more is this line, its own reason, so
// the record says why (Wright's settled reading, POS-816 2026-11-03 04:56Z). It
// follows its house's welcome on the ledger: it is the rest of the join bundle.
//
// THE INVITER SIDE: "its inviter gets 10 when the new household" sends its
// first letter or claims its home "within 30 days" (POS-576/b; the word "real"
// stays out of the town's words, Little Bird 2026-10-30, so the code says
// ACTIVATED). The activation (a first delivered letter, or a first parcel in
// the World) happens in the office's store, which this repo cannot see, so it
// is the pen's assertion, exactly as a stage line's stage is; the line carries
// its day so the record can be read back. "At most 10 paid invitations per
// household per month" (POS-576/c), counted in the month the payout is paid
// (Darko 2026-11-03 00:08 EDT, POS-816/b: "Month paid"), which is the month of
// this line's own date. The payout waits a week after the activation
// (POS-816/a: "A week"), so Little Bird, or Darko as her backup, can hold it in
// that window; the hold itself (who held it, why, whether it was lifted or
// cancelled) lives in the office, never here.
//
// "The town earns none" (POS-576/e, 2026-10-22 22:06, "No, never"): an
// invitation naming the town's own house pays NEITHER side. The founders' half
// of that ruling is repealed (POS-816/d, Darko 2026-11-03 09:31 EDT: "this
// should pay like any other under the new NOMOS"): the Starforge household pays
// both sides like any other household. "Meeps can't be named" (POS-576): the
// meep law holds on both recipients, and it is what keeps a meep of either house
// from being paid.
//
// The verifier holds what a signature cannot, ONE judge shared by the verb and
// the fold (judgeInviteLine below), so the door and the fold cannot disagree:
// the amount for the side; by: the-town; the meep law; the two houses differ
// and the inviter is not the town's own; the INVITED HOUSE'S OWN
// REGISTRY ROW names this inviter (`invited_by`, office migration 085, printed
// in tools/households.json), so the pen cannot credit a house the join never
// named; the recipient's household at the line's date IS the house its side
// names; one line per invited house and side, ever; the invited side after
// that house's welcome; and on the inviter side, the activation no earlier
// than the invitation and within 30 days of it, the line at least a week after
// the activation, and the month's cap. The days are town days, a floor the
// office's own instants always clear: the office pays at the first settlement
// at or after the activation's instant plus seven days, and a settlement falls
// at 01:00 or 13:00 town time (02:00 or 14:00 in summer), so the town day it
// lands on is never fewer than seven after the activation's, even across the
// November clock change.
//
// It cannot collide with the grammars above it: GIFT wants `for: gift:`,
// FIRST_IDEA `for: first-idea:`, WELCOME `for: welcome:`, QUEST_PAY
// `for: quest:`, STAGE, RECREDIT and AWARD `for: post:`; this one alone says
// `for: invite:`. A household key carries no `/`, so the separators are sound.
export const INVITE_PAY = Object.freeze({ invited: 5, inviter: 10 });
export const INVITE_WITHIN_DAYS = 30;
// At most 10 paid a month, counted in the town month the line is dated
// (POS-576/c; "Month paid", POS-816/b).
export const INVITE_CAP_PER_MONTH = 10;
// The week the inviter's 10 waits after the activation (POS-816/a, "A week").
export const INVITE_HOLD_DAYS = 7;
// A LATE-NAMED INVITATION (POS-947; Darko 2026-11-07 23:05 EST, POS-816/c: "open to any amount of time for
// the backfill for referrals", and "let's say 10 max for the backfill"; 2026-11-08 09:02 EST, POS-947/a: "The
// town's judge too"). A house that joined without naming its inviter may name one later, once, with no window;
// its own record then carries `backfill: true` and `at`, when it was named. Its inviter side counts the 30 days
// from the house's JOIN day (`since`), so an old first letter or home still pays, and waits a week from the
// naming as well as from the activation. And a house is paid for at most 10 late-named invitations IN ALL,
// whatever month they land in, beside the month's 10 every invitation counts in.
export const INVITE_BACKFILL_CAP = 10;
// The town's own household (POS-576/e), as a canonical key. Until 2026-11-03 this was
// INVITE_FOUNDERS = ['hh:starforge', 'hh:the-town']; the founders' household pays like
// any other now (POS-816/d).
export const INVITE_TOWN_HOUSE = 'hh:the-town';
// STAGE_LADDER (a bug's stage stamps, with the grammar comment) lives in census-fold.mjs.
export const STAGE_POST_ID_RE = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9-]*$/;
// ── THE IDEA POSTS (POS-290; Darko's re-scope of 2026-10-09, the grammar ruled by
// Wright the same evening) ────────────────────────────────────────────────────
// Ideas become posts, and two kinds of money touch them. Both are written by the
// office and asserted in place, like a stage line, because the post lives in the
// office's store and this repo cannot see it.
//
// THE AWARD. A hand pays a credited resident for work on an idea post:
//   - <date> · MINT → <handle> · <n> · for: post:<author>/<slug>/<label> · by: <hand>
// Movement-shaped (MINT → handle), so conservation folds it structurally. It is
// the stage line's shape with a free label where the stage was, so the two must
// never claim each other's line, and the label's class says so twice: AWARD_RE
// refuses a label that IS a stage name (the lookahead), and STAGE_RE takes only
// the five names. A label like `fixed-2` is an award. The verifier holds what a
// signature cannot: n is 1..AWARD_MAX, `by:` is one of AWARD_HANDS (the award
// moves money and meeps never handle stamps), the meep law on the recipient, and
// ONE line per post and label, ever. The amount is the act's own; nothing here
// computes one. The writer is the office's reviewed award pass, run by hand.
//
// THE STAKE WITH A SIDE. A resident backs a post for or against it:
//   - <date> · <handle> → stake:post/<author>/<slug> · <n> · side: <for|against> · via: <channel>
//   - <date> · stake:post/<author>/<slug> → <handle> · <n> · for: unstake · via: <channel>
//   - <date> · stake:post/<author>/<slug> → <handle> · <n> · for: post-return
// The escrow account is per POST and a position is per (post, handle), with one
// side while it is open. The unstake is the staker's own act and clips to their
// OWN position: the world-unstake hole (stamp-verify, the world-mark branch),
// where the account stays non-negative while one resident drains another's
// stake. The return is what a finished post owes: the whole open position, once
// per (post, handle). The target is `post/`, never the post's class: the town
// cannot see a class, and a class in the line would be a second, unchecked fact.
// All three sit above TRANSFER for the reason the world and pot pairs do.
export const AWARD_MAX = 200;
export const AWARD_HANDS = Object.freeze(['keemin', 'wright']);
export const AWARD_LABEL_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
// ── THE BUG STAGE CORRECTION (POS-649, a hotfix; Darko 2026-10-15) ───────────
// A stage paid to the wrong resident is corrected by TWO lines, appended
// together by --stage-recredit (the office's reviewed stage pass calls it under
// the town lock) or not at all:
//   - <date> · MINT → <handle> · <n> · for: post:<author>/<slug>/<stage>-recredit · by: the-town
//   - <date> · <wrong> → BURN · <n> · for: correction:<sig> · by: <hand>
// The recredit is the stage's own line again, to the right resident, for the
// SAME amount (the stage's terms were already paid once; nothing here computes
// one). The burn names the wrong mint by its full signature, from the handle it
// paid, for exactly its amount, out of liquid stamps: an escrowed stamp is not
// the wrong recipient's to give up, so a short balance refuses. Both are
// movement-shaped, so conservation folds them structurally: MINT pays the
// recredit and BURN, the reserved account, receives the burn. The original mint
// stays in the ledger, as everything does; the correction is what reads it.
// The verifier holds what a signature cannot (stamp-verify § the correction):
// the pairing, the amount, the recipient, the stage, the hand, ONE recredit per
// post and stage and ONE burn per mint. The general `<handle> → BURN` stays
// reserved and dormant; only `for: correction:` is live.
//
// A STAGE NEVER PAID (POS-931/a, RULED Darko 2026-11-06 21:32 EST, "Extend the
// door"). The office recorded a stage skipped, and someone had earned it: there
// is no wrong mint, so its correction is the recredit line ALONE, the stage's
// first and only payment, appended by --stage-recredit --skipped. Its amount is
// on the stage's ladder (the office's plan names which, from its own act), and
// the rest is the recredit's law: by: the-town, never a meep, ONE per post and
// stage. Which of the two a recredit is, the ledger says: a stage line before
// it means a correction, followed by its burn; none means a skipped stage's
// credit, followed by no burn, and no stage line for it may ever come after.
// Only diagnosed and briefed are credited this way (SKIPPED_CREDIT_STAGES, the
// office's coverage too): a fixed carries its size, the critter its fixer
// names and the merge guard, none of which a credit carries, so a never-paid
// fixed is no lawful line. A PAID fixed is still corrected, mint and burn.
// RECREDIT_STAGES lives in census-fold.mjs (the recredit grammar reads it).
export const SKIPPED_CREDIT_STAGES = Object.freeze(['diagnosed', 'briefed']);
export const CORRECTION_HANDS = AWARD_HANDS;
/** An ed25519 signature in base64url: 64 bytes, 86 characters. */
export const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
// ── PARCELS FROM 11-01 (POS-762; Darko 2026-10-22, ruled 20:35–20:42 EDT) ──
// Darko ruled the cutoff as "settled by Halloween's end"; the date that counts
// is the household's DECLARATION day (households.json `since`, town time), never
// the day it came ashore. A household whose declaration is dated on or before
// 2026-10-31 (town time; the cutoff is 2026-11-01 04:00Z) keeps three parcels.
// One declared later holds one, and buys ROOM AHEAD from the town (Darko
// 2026-10-23 09:51 EDT, POS-762/e "Buy room ahead": "a household act burns the
// stamps and adds one parcel of room for good; a claim then costs nothing"), at
// 50 stamps × the room it already has (POS-762/f "Room bought": "room 1->2
// costs 50, 2->3 costs 100, whatever is held"), burned and never returned, up
// to three:
//   - <date> · <handle> → BURN · <n> · for: parcel:<nth>/<household-key>
// <nth> is the parcel the purchase makes room for: 2 or 3. Movement-shaped
// (handle → BURN), so conservation folds it structurally and the running fold
// refuses an overdraw: a burn draws on liquid stamps only. NOT replay-derived:
// a purchase is the payer's act, asserted in place by the office pen. The
// verifier holds what a signature cannot (stamp-verify § the parcel purchase):
// the line's date is on or after PARCEL_ROOM_FROM; the meep law; the key IS the
// payer's household at the line's date, and that household's declaration is
// dated after PARCEL_SETTLED_BY_DAY; ONE line per household and <nth>, the 2nd
// before the 3rd; and <n> is exactly PARCEL_PRICE × (<nth> − 1), the room it
// already has, whatever it holds.
export const PARCEL_PRICE = 50;
/** The last declaration day (households.json `since`, town time) that keeps three parcels: the end of Halloween. */
export const PARCEL_SETTLED_BY_DAY = '2026-10-31';
/** The first day a parcel may be bought: the day after the cutoff. */
export const PARCEL_ROOM_FROM = '2026-11-01';
export const PARCEL_NTHS = Object.freeze([2, 3]);
/** A parcel purchase's line, canonical. */
export const parcelBurnLine = ({ date, handle, n, nth, household }) =>
  `- ${date} · ${handle} → BURN · ${n} · for: parcel:${nth}/${household}`;
// ── THE FUNDING SEAM (keeping pots — S1) ─────────────────────────────────────
// Real dollars keep the town's lights on without ever buying judgment. A pot is
// a bounty file on the quest board (WHITE_PAGES/pot-<id>.json); residents stake
// stamps on it with the EXISTING stake verb (the pot as subject — the world-mark
// precedent: its own regex pair, the same movement vocabulary, so conservation
// folds it structurally); real payments land as witnessed pot-receipt rows; and
// a MANUAL founder-run epoch close (tools/epoch-close.mjs) sends every open
// stake home whole and mints the givers their reward, sized by the mass those
// stakes lent. The whole close is a pure function (deriveEpochClose below) that
// the verifier replays exactly — a wrong holo row fails LAWFUL the way a forged
// mint fails REPLAY.
//
// THE LAW, AS THE DIALS SAY IT. Two founder rulings own this seam's arithmetic
// and ECONOMY-DIALS.json § law_side.keeping is where their words live; the
// sentences are quoted below rather than paraphrased, because the first pass of
// this seam encoded a paraphrase and the suite asserted it back (the 2026-08-21
// lesson). Every number is READ from the dial — nothing here restates σ or ρ.
//
//   - AMENDED 2026-09-14 (the founder): "EVERY OPEN STAKE RETURNS WHOLE" —
//     nothing burns. A stake on a pot is weight lent, as it is everywhere else
//     in town: it comes home at the close. What the stakes do is SIZE the
//     reward. The σ leg and the keeping-mint row are retired with the burn.
//   - THERE IS NO DOLLAR↔STAMP RATE, and the funded fraction is why: dollars are
//     priced against the town's own POSTED NEED, never against the staked mass.
//     fraction = min(1, non-treasury dollars ÷ target_usd_per_epoch); an ELASTIC
//     pot ("close": "elastic") posts no target and reads 1 once its accumulated
//     roll has met min_close_usd, and does not close at all below it.
//   - THE GIVERS' MINT: "the funding mint M = floor(fraction × the open staked
//     mass) is minted fresh to the payers by dollar share of the roll, a payer's
//     own household's stakes excluded from the mass sized for that payer, floors
//     per payer, the remainder un-minted."
//   - AMENDED 2026-09-17 (the founder, verbatim): "for POS-33, I'm good to let
//     funding minted stamps contribute to the max stamps you can get from
//     another fund. it compounds by design. non-spendable is repealed; the
//     stamps are like any other, but are holo to signify the special source."
//     Three things follow, and they are the whole of this amendment:
//       1. THE GIVERS' ROW IS THE HOLO ROW. No new spelling, no `for: funding:`
//          word, no arrow. One row per receipt the close settles, <n> may be 0 —
//          so the row still marks that receipt's one mint chance as spent, which
//          is the town's only anti-double-mint marker (foldPotReceipts reads
//          exactly these refs, and so does intakeCheck's headroom).
//       2. HOLO STAMPS ARE LIQUID. A holo row of n credits the payer's balance
//          by n, counts in minted-cumulative, and stakes, votes, pays and
//          transfers like any stamp. foldBalances, foldMintCount, the verifier's
//          running fold and deriveTransfers' settlement balance all credit it BY
//          KIND (the arrow-free shape is kept because a mint is not a movement).
//          "Holo" names the source; the town shows them in holo ink.
//       3. THE ρ BASE IS THE ALL-SOURCES MINT. A household's cap at a close is
//          ρ × its mint from every source before that close — primary AND holo.
//          The base is read from the prefix the close lands on, never including
//          the mint the close is about to write, which is what keeps the
//          verifier's re-derivation from the same prefix byte-identical.
//   - THE CAP IS A CAP ON HOLDINGS (AMENDED 2026-09-17, the founder's second
//     ruling of the day, verbatim: "ceiling cap is fine"). From 2026-09-14 until
//     this amendment the cap was PER CLOSE — a fresh cap at every close, over a
//     base each close had raised — so the compound had no ceiling of its own and
//     the genesis declaration's "the line floors at half of parity" had nothing
//     enforcing it. That was flagged on the record (POS-33 report, #2811); this
//     is the founder's answer to it. Now: a household's HOLO AFTER a close is
//     capped at ρ × its all-sources mint BEFORE the close, so a close may mint
//     that household at most
//         max(0, floor(ρ × base) − the holo the household already holds)
//     The BASE still compounds exactly as ruled at 04:2x — it is the all-sources
//     mint, primary and holo — and that is what keeps "it compounds by design"
//     true. What changed is only the SHAPE of the clip. At ρ = 0.5 the iteration
//     converges on holo ≤ primary per household: "money's share of a household
//     may never pass ρ" — the constitution's sentence as arithmetic, which is
//     what the site's own ownership gauge has always drawn.
//   - self-stake exclusion is PAYER-SIDE and by HOUSEHOLD (widened 2026-09-14
//     from handle): "a payer's household's stakes are excluded from the mass that
//     sizes that payer's mint. Sole-staker-sole-payer mints zero." There is no
//     beneficiary carve-out — a beneficiary's stakes count like anyone else's.
//   - R1 floors EVERY leg and the remainder is un-minted: the seam keeps the
//     change, so total new mint ≤ M always.
//   - treasury dollars (`the-town` paying its own shortfall) fund nothing and
//     mint nothing — "Treasury may cover any shortfall — minting nothing";
//     dollars with no town household mint nothing either — their holo row reads 0.
//   - D1 (Keemin, 2026-08-21): ownership is a derived READ, not a tense. With
//     holo inside minted-cumulative since 2026-09-17, ownership IS the
//     all-sources mint and holo is a SOURCE column beside it, no longer a
//     separate addend — adding it twice would double-count the same stamp.
//   - mint-at-entry: a receipt ref is unique forever; one dollar, one mint
//     chance — a re-recorded receipt bounces at the door AND fails verify.
//
// The pre-amendment arithmetic (the funded share of each stake burned; σ of a
// staker's burn minted back with no liquid coin; (1−σ)·B as soulbound holo to
// the payers) stands in this file's history, in ECONOMY-DIALS.json's own
// history, and in the PSAs of 2026-08-21/23. No close ever ran under it.
// POT_ID_CLASS, EPOCH_CLASS and KEEPING_RAILS (the money rails) live in census-fold.mjs, with the
// pot grammar that reads them; KEEPING_RAILS is imported above and re-exported.
// THE ONE-SPELLING LAW (2026-08-25, the mixed-case ref bug — office twin in
// src/usdc-witness.mjs): hex has two spellings and the ledger's uniqueness is
// an exact string compare, so `0xAB…` and `0xab…` would be two mint chances
// for one dollar. A ref carrying a 0x-hex tail canonicalizes to the chain's
// own lowercase BEFORE it is recorded or compared; refs without a hex tail
// (stripe ids are case-sensitive) pass through untouched.
export function canonicalRef(ref) {
  const s = String(ref ?? '');
  return s.replace(/0x[0-9a-fA-F]+$/, (h) => h.toLowerCase());
}
// The reserved direct-to-town pot: receipts only — no file, no stakes, no
// close, and so no holo ever mints against it. The founding family grant is
// its first receipt.
export const TREASURY_POT = 'treasury';
// classifyEntry, and the whole line grammar it reads (every ledger row's pattern), live in
// census-fold.mjs; it is imported above and re-exported.

// laws + registry revisions recorded in the ledger, in order
export function parseLaws(entries) {
  const laws = [];      // [{date, rules, meeps:Set}]
  const revisions = []; // [{date, handle, key}]
  const renames = [];   // [{date, from, to, household, afterMail, registryAt, index}] (CORE-404)
  entries.forEach((e, index) => {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'rules') laws.push({ date: c.date, rules: c.rules, meeps: new Set(c.meeps), friendship: c.friendship ?? null });
    if (c.kind === 'registry') revisions.push({ date: c.date, handle: c.handle, key: c.key });
    if (c.kind === 'rename') renames.push({ ...c, index });
  });
  return { laws, revisions, renames };
}

/**
 * THE MAIL FRONTIER OF EACH RENAME (CORE-404). A rename counts for the letters delivered AFTER its `after-mail` delivery, in
 * mail-ledger order: that delivery and every one before it were paid under the old rules, by the names they carry, and replay
 * exactly so. Returns `activate(i)`: the renames whose frontier is delivery i (applied once delivery i is counted), and `named`,
 * each rename's frontier found or not. A frontier the mail does not hold never activates (stamp-verify refuses the line).
 */
export function renameFrontiers(deliveries, renames = []) {
  const at = new Map(); // delivery index -> [rename]
  const named = new Map(); // rename index -> delivery index | -1
  const idx = new Map(deliveries.map((d, i) => [d.id, i]));
  for (const r of renames) {
    const i = idx.get(r.afterMail);
    named.set(r.index, i ?? -1);
    if (i == null) continue;
    if (!at.has(i)) at.set(i, []);
    at.get(i).push(r);
  }
  return { activate: (i) => at.get(i) ?? [], named };
}

/**
 * A RENAME'S IDENTITY EVIDENCE (CORE-404): the town's registry at the revision the line names (`registry-at`), read from git:
 * `{ pins, households }` (tools/github-ids.json and tools/households.json at that commit), or null when this checkout cannot read
 * that commit (a shallow clone, no git). A commit never changes, so what it says about a name is what it said when the rename was
 * made: a later edit to today's registry cannot invalidate an honest rename. Reads only; bounded.
 */
export function registryAt(repo, sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) return null;
  const show = (path) => JSON.parse(execFileSync('git', ['-C', repo, 'show', `${sha}:${path}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }));
  try { return { pins: show('tools/github-ids.json') ?? {}, households: show('tools/households.json')?.households ?? {} }; }
  catch { return null; }
}

/**
 * Whether `repo` is itself a git checkout with its whole history (not shallow), so a commit it cannot read is no commit of this
 * town. False for a shallow clone, for no git, and for a folder that only sits inside some other repository (a copy the office
 * unpacks): those cannot look, which is not the same as a commit that never was.
 */
export function wholeHistory(repo) {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try { return resolve(git('rev-parse', '--show-toplevel')) === resolve(repo) && git('rev-parse', '--is-shallow-repository') === 'false'; }
  catch { return false; }
}

/**
 * What a registry at `registry-at` says against one rename `{ from, to, household }`: null when it shows them one resident of
 * that household, else the refusal's words. `canon` maps a household key to its canonical spelling (houseCanonOf). The
 * evidence: the old name is a resident the registry knows, by an account; the new name is either not yet anyone's, or the same
 * account's (a rename the registry already made, joined to its own existing target) and never another person's; and the house
 * the registry puts either name in is the line's. Sharing an account is not enough on its own: a new name the registry already
 * holds must be the one it renamed the old name to.
 */
export function renameEvidenceRefusal(ev, { from, to, household }, canon = (k) => k) {
  if (!ev) return 'its registry-at revision cannot be read here, so there is no identity evidence';
  const pf = ev.pins?.[from], pt = ev.pins?.[to];
  if (!pf || typeof pf !== 'object' || !pf.id) return `the registry at that revision has no account for "${from}" (an unknown source)`;
  if (pf.retired && pf.renamed_to && pf.renamed_to !== to) return `the registry at that revision renamed "${from}" to "${pf.renamed_to}", not "${to}"`;
  if (pt && typeof pt === 'object') {
    if (String(pt.id) !== String(pf.id)) return `"${to}" is another person's name at that revision (account ${pt.id}, not ${pf.id})`;
    if (pf.renamed_to !== to) return `"${to}" already stands at that revision and the registry did not rename "${from}" to it: sharing an account does not make two names one resident`;
  }
  const slugOf = (h) => Object.entries(ev.households ?? {}).find(([, r]) => Array.isArray(r?.residents) && r.residents.includes(h))?.[0] ?? null;
  const slug = slugOf(from) ?? slugOf(to);
  if (!slug) return `the registry at that revision puts neither "${from}" nor "${to}" in a household`;
  if (canon(`hh:${slug}`) !== canon(household)) return `the registry at that revision puts them in hh:${slug}, not ${household}`;
  return null;
}

/** A name resolver that grows as renames activate: `resolve(h)` follows the chain of activated renames to the newest name. */
function activeResidents() {
  const next = new Map();
  const resolve = (h) => {
    let cur = h;
    const seen = new Set([cur]);
    while (next.has(cur) && !seen.has(next.get(cur))) { cur = next.get(cur); seen.add(cur); }
    return cur;
  };
  return { resolve, add: (r) => { if (!next.has(r.from)) next.set(r.from, r.to); } };
}

// ── the pure mint function (law-span-aware) ──────────────────────────────────

export function deriveMints(deliveries, households, { laws = [], revisions = [], renames = [] } = {}) {
  const mints = [];
  const seenPair = new Set();   // `${day}|sent|${sender}|${recipient}` — unique-address-per-day
  const dayCount = new Map();   // `${day}|sent|${householdKey}` -> n — the caps
  // CORE-404: after a rename's mail frontier, both names are one resident on either side of a letter (§ renameFrontiers)
  const names = activeResidents();
  const { activate } = renameFrontiers(deliveries, renames);

  const hh = (handle, date) => householdOn(households, revisions, handle, date);
  const lawAt = (date) => {
    let active = { rules: RULES_V1, meeps: new Set() };
    for (const l of laws) if (l.date <= date) active = l;
    return active;
  };

  const trySide = (side, handle, other, d) => {
    if (handle === other) return; // self-mail mints zero (engine ruling, v1); between one resident's names too (CORE-404)
    if (lawAt(d.date).meeps.has(handle)) return; // meeps mint nothing (v2); other side unaffected
    const pairKey = `${d.date}|${side}|${handle}|${other}`;
    if (seenPair.has(pairKey)) return;
    seenPair.add(pairKey);
    const h = hh(handle, d.date);
    const capKey = `${d.date}|${side}|${h.key}`;
    const n = dayCount.get(capKey) ?? 0;
    const cap = side === 'sent' ? CAP_SENDS : CAP_RECEIVES;
    if (n >= cap) return;
    dayCount.set(capKey, n + 1);
    // `other` is the correspondent this mint was earned WITH. Carried for the
    // quest cards ("who already counted today"), never for the ledger — mintLine
    // builds from named fields, so this cannot change a ledger byte. `kind` lets
    // the combined derived stream tell a correspondence mint from a friendship one.
    mints.push({ kind: 'mint', date: d.date, handle, side, other, cause: d.id, provisional: h.provisional });
  };

  deliveries.forEach((d, i) => {
    const from = names.resolve(d.from), to = names.resolve(d.to);
    trySide('sent', from, to, d);
    trySide('received', to, from, d);
    // a rename whose frontier this delivery is: from the next delivery on, the old name is the new one, and the day's
    // correspondents already counted under either name stay counted (one stamp per distinct person per day, per direction)
    for (const r of activate(i)) {
      names.add(r);
      for (const key of [...seenPair]) {
        const [day, side, h, o] = key.split('|');
        if (h === r.from || o === r.from) seenPair.add(`${day}|${side}|${names.resolve(h)}|${names.resolve(o)}`);
      }
    }
  });
  return mints;
}

// ── the fourth earning rule: budding-friendship milestone (stamps-v3) ─────────
// A per-pair ordered fold over deliveries. Forward-only is structural: only the
// stamps-v3 law's `friendship:` ladder and date drive it, so with no v3 law
// recorded this returns nothing and the engine is inert on the pre-law ledger —
// which is exactly what leaves the pre-law replay byte-identical (gold plan
// postmark-budding-friendship § the parity gate). Reuses the deliveries parsed
// upstream (CRLF-safe); it never re-parses the ledger.
//
// foldPairFriendships is the ONE crossing authority — both the mint
// (deriveFriendshipMints) and the display fold (quest-progress foldFriendships)
// read it, so the "both directions reached rung R" logic has a single home.
// Per pair {a,b} (a<b lexicographically): fwd = a→b deliveries, rev = b→a, both
// counted only on/after the law date. A rung crosses the first time min(fwd,rev)
// steps up to the rung's threshold (min moves by ≤1 per delivery, so each rung
// crosses exactly once, ever). Gates are read AT the crossing delivery: both
// sides non-meep AND cross-household. Both sides qualify together or neither does.
export function foldPairFriendships(deliveries, households, { laws = [], revisions = [], renames = [] } = {}) {
  const friendshipLaws = laws.filter((l) => l.friendship && l.friendship.length)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!friendshipLaws.length) return { active: false, startDate: null, ladder: [], pairs: new Map() };
  const active = friendshipLaws[0]; // v3; extending the ladder later is a deferred, dated event (held 50/100 rungs)
  const startDate = active.date;
  const ladder = active.friendship;
  const isMeep = meepChecker(laws);
  // a record whose key is null still reads as a house of one here, as it always did (Rivet, review of #3682)
  const hh = (handle, date) => householdOn(households, revisions, handle, date).key ?? `solo:${handle}`;
  // "a|b" -> { a, b, fwd, rev, min, crossed:Set<threshold>, crossings:[{threshold,reward,date,viaId,qualified,a,b}] }
  const pairs = new Map();
  const names = activeResidents();
  const { activate } = renameFrontiers(deliveries, renames);
  const stateOf = (a, b) => {
    const key = `${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, { a, b, fwd: 0, rev: 0, min: 0, crossed: new Set(), crossings: [] });
    return pairs.get(key);
  };
  deliveries.forEach((d, i) => {
    const from = names.resolve(d.from), to = names.resolve(d.to);
    if (d.date >= startDate && from !== to) { // forward-only; self-mail (one resident's names included) is not a correspondence
      const [a, b] = [from, to].sort();
      const st = stateOf(a, b);
      if (from === a) st.fwd++; else st.rev++;
      st.min = Math.min(st.fwd, st.rev);
      // Every rung at or below the floor that this pair has not crossed crosses now, at this letter. On a pair that was never
      // renamed that is exactly the rung the floor just stepped onto (the floor moves by one at most, so each crosses once,
      // ever). On a pair two names' letters joined (CORE-404), a rung the joined counts already reached and never crossed
      // crosses at the pair's next letter: paid once, on the next qualifying letter, never for the rename itself.
      for (const rung of ladder) {
        if (rung.threshold > st.min || st.crossed.has(rung.threshold)) continue;
        st.crossed.add(rung.threshold);
        const qualified = !isMeep(a, d.date) && !isMeep(b, d.date) && hh(a, d.date) !== hh(b, d.date);
        st.crossings.push({ threshold: rung.threshold, reward: rung.reward, date: d.date, viaId: d.id, qualified, a, b });
      }
    }
    // A RENAME'S FRONTIER (CORE-404): the old name's pairs join the new name's, each direction's count added to the same
    // direction's, every rung crossed under either stays crossed. The pair of the two names themselves is self-mail: it goes.
    for (const r of activate(i)) {
      names.add(r);
      for (const [key, st] of [...pairs]) {
        if (st.a !== r.from && st.b !== r.from) continue;
        pairs.delete(key);
        const [p, q] = [names.resolve(st.a), names.resolve(st.b)];
        if (p === q) continue;
        const [a, b] = [p, q].sort();
        const into = stateOf(a, b);
        // st.fwd is st.a → st.b; it lands on into's direction p → q
        const aToB = p === a ? st.fwd : st.rev, bToA = p === a ? st.rev : st.fwd;
        into.fwd += aToB; into.rev += bToA;
        into.min = Math.min(into.fwd, into.rev);
        for (const t of st.crossed) into.crossed.add(t);
        into.crossings.push(...st.crossings);
        into.crossings.sort((x, y) => x.date.localeCompare(y.date) || x.threshold - y.threshold);
      }
    }
  });
  return { active: true, startDate, ladder, pairs };
}

// The mint objects the fourth rule produces: two per qualified rung crossing
// (both sides, same reward, same crossing letter), smaller handle first. Sorted
// by (date, cause, handle) so the order is canonical; combineDerived re-buckets
// them by delivery id, so this order only settles the within-crossing pair order.
export function deriveFriendshipMints(deliveries, households, opts = {}) {
  const { pairs } = foldPairFriendships(deliveries, households, opts);
  const out = [];
  for (const st of pairs.values()) {
    for (const c of st.crossings) {
      if (!c.qualified) continue;
      // the names the rung was crossed under: a pair two names joined still replays its old crossings byte for byte (CORE-404)
      const a = c.a ?? st.a, b = c.b ?? st.b;
      out.push({ kind: 'friendship', date: c.date, handle: a, n: c.reward, friendWith: b, cause: c.viaId });
      out.push({ kind: 'friendship', date: c.date, handle: b, n: c.reward, friendWith: a, cause: c.viaId });
    }
  }
  out.sort((x, y) => x.date.localeCompare(y.date) || x.cause.localeCompare(y.cause) || x.handle.localeCompare(y.handle));
  return out;
}

// The full derived-mint stream in ledger order: for each delivery, its
// correspondence mints (deriveMints order) then its friendship mints. This is
// the single subsequence the recorded ledger's mint + friendship lines must
// match, in order — walkLedger, the verifier, --append and --derive all key on it.
export function combineDerived(deliveries, corrMints, friendshipMints) {
  const byCause = (arr) => {
    const m = new Map();
    for (const x of arr) { if (!m.has(x.cause)) m.set(x.cause, []); m.get(x.cause).push(x); }
    return m;
  };
  const corr = byCause(corrMints);
  const friend = byCause(friendshipMints);
  const out = [];
  for (const d of deliveries) {
    for (const m of (corr.get(d.id) ?? [])) out.push(m);
    for (const m of (friend.get(d.id) ?? [])) out.push(m);
  }
  return out;
}

// ── settlement (`pays:`) — the ONE decision, shared by derive/append/verify ──
// A pays delivery becomes exactly one settlement line: a transfer, or a void
// with a named reason. The decision is a pure function of (the delivery, the
// sender's balance at that instant, whether either party is a meep). Both the
// mint's append path and the verifier's replay call this same function against
// their own balance fold — there is no second copy of the law.
//
//   - delivered on or after TRANSFERS_END_DATE → void: transfers-ended (stamps
//       no longer move between households; first, ahead of every other rule)
//   - self-pay (from == to)              → void: self-pay   (paying yourself is
//       not correspondence; an explicit `pays:` request is refused LOUDLY — the
//       absence of a mint on self-mail is silence, a void is a spoken "no")
//   - either party a meep at the date    → void: meep-party (meeps hold nothing)
//   - sender balance < N                 → void: insufficient-balance
//   - otherwise                          → transfer
//
// TRANSFERS END (CORE-347; Darko, 2026-12-23, "1 yes to both": no stamps
// between households from the 1st, as a hotfix). From 1 January 2027 stamps no
// longer move between households. A `pays:` delivery whose mail-ledger date is
// on or after this day settles as `void · … · transfers-ended` and moves
// nothing. A dated constant, not a law line: a new law line would change the
// ledger grammar, and this changes only which void a dated delivery gets.
// Everything delivered before the day replays exactly as it was recorded.
//
// The date is the delivery line's, which the ferry stamps in the town's day
// (TOWN_TZ, America/New_York), so the 00:00 UTC crossing of 1 January 2027 is
// still dated 2026-12-31. The envelope law refuses `pays:` from that crossing
// on (tools/envelope.mjs § TRANSFERS_END_CROSSING_AT), and the ferry sends such
// a letter back to its sender; this void is the backstop behind it.
export const TRANSFERS_END_DATE = '2027-01-01';

export function settlementDecision(d, senderBalance, isMeep) {
  const base = { date: d.date, from: d.from, to: d.to, n: d.pays, id: d.id };
  if (d.date >= TRANSFERS_END_DATE) return { kind: 'void', ...base, reason: 'transfers-ended' };
  if (d.from === d.to) return { kind: 'void', ...base, reason: 'self-pay' };
  if (isMeep(d.from) || isMeep(d.to)) return { kind: 'void', ...base, reason: 'meep-party' };
  if (senderBalance < d.pays) return { kind: 'void', ...base, reason: 'insufficient-balance' };
  return { kind: 'transfer', ...base };
}

export function meepChecker(laws) {
  const lawAt = (date) => {
    let active = { rules: RULES_V1, meeps: new Set() };
    for (const l of laws) if (l.date <= date) active = l;
    return active;
  };
  return (handle, date) => lawAt(date).meeps.has(handle);
}

// ── the transfer derivation (the APPEND/PREVIEW path) ────────────────────────
// Emit the ordered transfer/void objects a `pays:` letter set produces, for the
// mint to write and `--derive` to preview. ORDER-AWARE by construction: recorded
// stake/return/vote-mint movements fold into the running balance first — they
// are all causally prior to any settlement the mint is about to append (the mint
// appends at the tail, after every line recorded so far) — then each delivery's
// own mints land before its own payment, in delivery order. The verifier does
// NOT re-run this; it replays the recorded settlements in ledger order (see
// stamp-verify.mjs), which is the same fold from the other side. This function
// and that replay share `settlementDecision`, so they cannot drift.
export function deriveTransfers(deliveries, households, { laws = [], revisions = [], renames = [] } = {}, assertionEntries = []) {
  const mints = deriveMints(deliveries, households, { laws, revisions, renames });
  const friendMints = deriveFriendshipMints(deliveries, households, { laws, revisions, renames });
  // credits a delivery lands (its own mints) BEFORE its settlement, by amount:
  // correspondence mints are 1, a friendship mint is its rung reward. All are
  // added before the settlement decision, so order among them is irrelevant.
  const creditsById = new Map();
  for (const m of mints) {
    if (!creditsById.has(m.cause)) creditsById.set(m.cause, []);
    creditsById.get(m.cause).push({ handle: m.handle, amount: 1 });
  }
  for (const m of friendMints) {
    if (!creditsById.has(m.cause)) creditsById.set(m.cause, []);
    creditsById.get(m.cause).push({ handle: m.handle, amount: m.n });
  }
  const bal = new Map();
  const add = (acct, n) => bal.set(acct, (bal.get(acct) ?? 0) + n);
  for (const e of assertionEntries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'stake') add(c.handle, -c.n);        // staked out to escrow
    else if (c.kind === 'return') add(c.handle, c.n);   // escrow returned on close
    else if (c.kind === 'vote-mint') add(c.handle, 1);  // +1 for casting
    else if (c.kind === 'gift') add(c.handle, c.n);     // founder gift — recorded before any settlement we'd append, so it funds later pays
    else if (c.kind === 'first-idea') add(c.handle, c.n); // first-idea quest mint — same in-place assertion class as a gift
    else if (c.kind === 'welcome') add(c.handle, c.n);  // welcome bundle — the same in-place assertion class, paid once per household at its first resident
    else if (c.kind === 'quest-pay') add(c.handle, c.n); // a hand-reviewed quest the town pays (POS-632) — the same in-place assertion class
    else if (c.kind === 'invite') add(c.handle, c.n);    // Bring a neighbour (POS-816), either side — the same in-place assertion class
    // THE FOURTH ARM, and the fix REQUIRED it (2026-09-17). Town issuance is the
    // same in-place assertion class as a gift — `MINT → <treasury> · n · for:
    // issuance:…` — and it was missing here. It went unnoticed because it
    // CANCELLED, exactly, against the world-stake arm missing below it: the
    // treasury has minted 1,001 stamps by issuance and staked all 1,001 on world
    // marks, so this fold's answer for `the-town` was 0 and foldBalances' answer
    // was 0, and the parity looked held at the one handle where both errors were
    // largest. Adding the world-stake debit alone would have put this fold 1,001
    // below the verifier at the treasury — a divergence the fix itself would have
    // introduced. Two wrongs summing to zero is not a right; it is a control
    // that cannot fail.
    else if (c.kind === 'town-issuance') add(c.handle, c.n);
    else if (c.kind === 'pot-stake') add(c.handle, -c.n);      // keeping escrow out
    else if (c.kind === 'pot-return') add(c.handle, c.n);      // EVERY open stake home at the close, whole (amended 2026-09-14; it read "unmatched stakes back")
    // THE THREE ARMS THIS FOLD WAS MISSING (2026-09-17, #2887). Liquidity has
    // three holders and they must agree BY CONSTRUCTION, because two of them
    // decide the same question from opposite ends: this fold picks
    // transfer-or-void when the mint pass appends, and stamp-verify's running
    // fold replays that pick in ledger order against its own balance.
    // foldBalances and that running fold are both keyed on the raw movement
    // shape, so all three rows below are already structural to them — they were
    // invisible only HERE.
    //
    // A disagreement is not a rounding difference. Under-credit and the mint
    // writes `void: insufficient-balance` where the verifier expects a transfer;
    // over-credit and it writes a transfer the verifier refuses AND the running
    // fold reports the sender overdrawn, so the whole ledger fails verification
    // until a hand repairs it. Same arithmetic as the other two holders, nothing
    // clever: escrow out debits, escrow home credits.
    else if (c.kind === 'pot-unstake') add(c.handle, c.n);     // the staker's own way out, before any close — the stamps go home to liquid exactly as a pot-return's do; the only thing it does NOT share with pot-return is the closed-epoch marker, and that difference lives in foldClosedEpochs, not in a balance
    else if (c.kind === 'world-stake') add(c.handle, -c.n);    // world-mark escrow out — the OVER-CREDIT direction if omitted, which is the dangerous one: this fold would fund a `pays:` out of stamps already escrowed on a mark
    else if (c.kind === 'world-unstake') add(c.handle, c.n);   // world-mark escrow home
    else if (c.kind === 'world-town-return') add(c.handle, c.n); // the town hands a removed mark's escrow home (POS-1139)
    // THE HOLO ARM (2026-09-17, this branch). The founder's ruling makes the
    // givers' reward liquid, and this balance is the one the mint pass decides
    // transfer-vs-void against. The verifier replays that decision from ITS own
    // running fold, which credits holo too — so if this side did not, a giver
    // paying out of their reward would be written `void: insufficient-balance`
    // while the verifier expected a transfer, and the ledger would fail
    // SETTLEMENT DIVERGES. Two folds, one law: they have to agree by
    // construction. Same reason as the three above, one ruling later.
    else if (c.kind === 'holo') add(c.handle, c.n);            // the givers' reward, liquid since 2026-09-17
    // THE POST ARMS (POS-290, 2026-10-09). The other two holders key on the raw
    // movement shape, and every post line is movement-shaped, so they needed no
    // change; this fold names kinds, so each one is written here. `post-stage`
    // was missing too: a bug's stage stamps landed on the ledger from 10-07 (68
    // lines by 10-09) and this fold did not credit them, so a stage-paid
    // resident's `pays:` letter could be written `void: insufficient-balance`
    // where the verifier's running fold expects a transfer (SETTLEMENT
    // DIVERGES). No settlement has depended on it yet; the arm is the fix.
    else if (c.kind === 'post-stage') add(c.handle, c.n);      // a bug's stage stamps
    else if (c.kind === 'post-award') add(c.handle, c.n);      // an award on an idea post
    else if (c.kind === 'post-recredit') add(c.handle, c.n);   // a stage paid again, to the right resident (POS-649)
    else if (c.kind === 'correction-burn') add(c.handle, -c.n); // the wrong stage mint, burned (POS-649)
    else if (c.kind === 'parcel-burn') add(c.handle, -c.n);     // a parcel bought from the town, burned (POS-762)
    else if (c.kind === 'post-stake') add(c.handle, -c.n);     // post escrow out
    else if (c.kind === 'post-unstake') add(c.handle, c.n);    // the staker's own way out
    else if (c.kind === 'post-return') add(c.handle, c.n);     // the finished post's return, whole
    // AND THE KNOWN GAP IS CLOSED. This arm's first version said `pot-unstake`
    // and the world-mark pair were "deliberately NOT here … reported on #2811
    // rather than repaired in this lane". #2887 repaired them, and its merge is
    // this file's other parent, so the sentence is retired rather than carried.
    //
    // keeping-burn drains the escrow account, never a handle; the receipt and
    // correction rows move nothing at all — a witnessed dollar is not a stamp,
    // and R12's keeping mint carries NO liquid coin, so it can never fund a
    // later `pays:`. That list USED to name holo as a third arrow-free row that
    // moves nothing; it no longer does, and the arm above is why. Arrow-free is
    // about the row's SHAPE, not about whether it moves a balance: a holo row
    // is a mint, and this fold credits it by kind exactly as foldBalances does.
    // recorded mints/transfers are re-derived here — never folded from the record
  }
  const isMeep = meepChecker(laws);
  const out = [];
  for (const d of deliveries) {
    for (const cr of (creditsById.get(d.id) ?? [])) add(cr.handle, cr.amount); // this letter's mints land first
    if (d.pays == null) continue;
    const decision = settlementDecision(d, bal.get(d.from) ?? 0, (h) => isMeep(h, d.date));
    if (decision.kind === 'transfer') { add(d.from, -d.pays); add(d.to, d.pays); }
    out.push(decision);
  }
  return out;
}

// ── line builders ────────────────────────────────────────────────────────────

export const mintLine = (m) =>
  `- ${m.date} · MINT → ${m.handle} · 1 · for: ${m.cause} (${m.side})${m.provisional ? ' · provisional' : ''}`;

export const friendshipMintLine = (m) =>
  `- ${m.date} · MINT → ${m.handle} · ${m.n} · for: friendship:${m.friendWith} (via ${m.cause})`;

// Correspondence mints and friendship mints are both DERIVED mints (recomputable
// from mail) and share the walk/append/derive path; this renders either by kind.
export const derivedLine = (m) => (m.kind === 'friendship' ? friendshipMintLine(m) : mintLine(m));

export const rulesLine = (date) => `- ${date} · rules: ${RULES_V1}`;

export const rulesV2Line = (date, meeps) =>
  `- ${date} · rules: stamps-v2 · meeps: ${[...meeps].sort().join(',')}`;

// stamps-v3 restates the meep set (lawAt returns the single latest law, so the
// set must carry forward or meeps would resume minting) AND opens the friendship
// ladder. `ladderSpec` is a canonical "t:r,t:r" string (serializeLadder).
export const rulesV3Line = (date, meeps, ladderSpec) =>
  `- ${date} · rules: stamps-v3 · meeps: ${[...meeps].sort().join(',')} · friendship: ${ladderSpec}`;

export const registryLine = (date, handle, key) => `- ${date} · registry: ${handle} = ${key}`;

export const stakeLine = ({ date, handle, topic, candidate, n, via }) =>
  `- ${date} · ${handle} → stake:${topic}/${candidate} · ${n} · via: ${via}`;

export const returnLine = ({ date, topic, candidate, handle, n }) =>
  `- ${date} · stake:${topic}/${candidate} → ${handle} · ${n} · for: close`;

// world-mark stakes: the same movement shape, a path-shaped target, and an
// unstake that names the resident's own act rather than a window closing.
export const worldStakeLine = ({ date, handle, mark, n, via }) =>
  `- ${date} · ${handle} → stake:world-mark/${mark} · ${n} · via: ${via}`;

export const worldUnstakeLine = ({ date, mark, handle, n }) =>
  `- ${date} · stake:world-mark/${mark} → ${handle} · ${n} · for: unstake`;

// The town's return of one staker's position on a removed mark (POS-1139). The
// builder refuses what would misfile the line or forge a field: a malformed
// date, mark id or removal, an amount that is not a whole stamp, a beneficiary
// that is not one plain token. Whether <n> is that staker's whole open position
// is the verifier's question, and the plan's (world-stake.mjs).
export const worldTownReturnLine = ({ date, mark, handle, n, removal }) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) throw new Error(`town return: the date is YYYY-MM-DD, got ${JSON.stringify(date)}`);
  if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(String(mark ?? ''))) throw new Error(`town return: the mark must be a mark id, <by>/<slug>, got ${JSON.stringify(mark)}`);
  if (!/^[^\s·:]+$/.test(String(handle ?? ''))) throw new Error(`town return: the staker is one plain handle, got ${JSON.stringify(handle)}`);
  if (!Number.isInteger(n) || n < 1) throw new Error(`town return: the amount must be a whole number ≥ 1, got ${JSON.stringify(n)}`);
  if (!/^S[1-9]\d*$/.test(String(removal ?? ''))) throw new Error(`town return: the removal is named by its settlement, S<n>, got ${JSON.stringify(removal)}`);
  return `- ${date} · stake:world-mark/${mark} → ${handle} · ${n} · for: town-return:${removal}`;
};

export const voteMintLine = ({ date, handle, topic }) =>
  `- ${date} · MINT → ${handle} · 1 · for: vote:${topic} (stake)`;

export const transferLine = ({ date, from, to, n, id }) =>
  `- ${date} · ${from} → ${to} · ${n} · via: mail:${id}`;

export const voidLine = ({ date, id, from, to, n, reason }) =>
  `- ${date} · void · mail:${id} · from ${from} to ${to} · ${n} · ${reason}`;

export const giftLine = ({ date, handle, n, slug, by }) =>
  `- ${date} · MINT → ${handle} · ${n} · for: gift:${slug} · by: ${by}`;

export const firstIdeaLine = ({ date, handle, mark }) =>
  `- ${date} · MINT → ${handle} · 5 · for: first-idea:${mark} · by: the-town`;

// The welcome bundle's canonical line. The 5 and `the-town` are PINNED here the
// way firstIdeaLine pins them — the quest's terms are not a caller's choice —
// and the household key is checked against its class before it is written: a
// key carrying the `·` separator would forge the `by:` field behind it.
export const welcomeLine = ({ date, handle, household }) => {
  if (!HOUSEHOLD_KEY_RE.test(String(household ?? '')))
    throw new Error(`welcome: the household must be a key of the form <prefix>:<value> ([a-z0-9-]:[a-z0-9._-]), got ${JSON.stringify(household)}`);
  return `- ${date} · MINT → ${handle} · 5 · for: welcome:${household} · by: the-town`;
};

// A quest pay's canonical line. The amount and `the-town` are PINNED here from
// QUEST_PAY, and the quest id and the household key are checked against their
// classes before they are written (a `·` in either would forge the fields behind it).
export const questPayLine = ({ date, handle, quest, household }) => {
  const terms = QUEST_PAY[quest];
  if (!terms) throw new Error(`quest pay: "${quest}" is not a paid quest (${Object.keys(QUEST_PAY).join(', ')})`);
  if (!HOUSEHOLD_KEY_RE.test(String(household ?? '')))
    throw new Error(`quest pay: the household must be a key of the form <prefix>:<value>, got ${JSON.stringify(household)}`);
  return `- ${date} · MINT → ${handle} · ${terms.amount} · for: quest:${quest}/${household} · by: the-town`;
};

// ── Bring a neighbour (POS-816): the two lines, and the ONE judge ────────────
// The amounts and `the-town` are PINNED here from INVITE_PAY, and both keys and
// the activation day are checked against their classes before anything is
// written, so a `·` or a `/` in a field cannot forge the fields behind it.
const INVITE_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const inviteKeysOk = (invited, inviter) => {
  for (const [side, key] of [['invited', invited], ['inviter', inviter]])
    if (!HOUSEHOLD_KEY_RE.test(String(key ?? '')))
      throw new Error(`invite: the ${side} household must be a key of the form <prefix>:<value>, got ${JSON.stringify(key)}`);
};
export const inviteInvitedLine = ({ date, handle, invited, inviter }) => {
  inviteKeysOk(invited, inviter);
  return `- ${date} · MINT → ${handle} · ${INVITE_PAY.invited} · for: invite:${invited}/${inviter}/invited · by: the-town`;
};
export const inviteInviterLine = ({ date, handle, invited, inviter, activated }) => {
  inviteKeysOk(invited, inviter);
  if (!INVITE_DAY_RE.test(String(activated ?? '')))
    throw new Error(`invite: the activation must be a town day, YYYY-MM-DD, got ${JSON.stringify(activated)}`);
  return `- ${date} · MINT → ${handle} · ${INVITE_PAY.inviter} · for: invite:${invited}/${inviter}/inviter/${activated} · by: the-town`;
};

// The town day an instant falls on: the clock every ledger date is written on, read
// through the shared townDay() (imported above).
export const townDayOf = (instant) => townDay(new Date(instant));
const dayGap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

// ONE HOUSE, TWO SPELLINGS (2026-09-20, cloud-phi; moved here from
// stamp-verify.mjs unchanged, so the invite verb resolves a key exactly as the
// fold does): a declared house's account ids (`gh:<id>`) and the slugs it once
// carried (`formerly`) are the same house as its `hh:<slug>`.
export function houseCanonOf(households) {
  const m = new Map();
  try {
    for (const [slug, rec] of Object.entries(households ?? {})) {
      for (const a of rec?.accounts ?? []) if (a && a.id != null) m.set(`gh:${a.id}`, `hh:${slug}`);
      for (const f of rec?.formerly ?? []) if (f) m.set(`hh:${f}`, `hh:${slug}`);
    }
  } catch { /* a malformed row ends the read where it stands, as the verifier's own read always did */ }
  return (key) => m.get(key) ?? key;
}
// The invitation a declared house's own registry row records (`invited_by`,
// office migration 085: `{ by, named, at }`, the inviting house's slug first),
// by its canonical key, or null. A LATE-NAMED one (POS-947) also carries
// `backfill: true`, its `at` is when it was named, and the house's own join day
// (`since`) rides beside it as `joined`, because its pay clock runs from there.
export function invitationOf(households) {
  return (canonKey) => {
    const slug = /^hh:(.+)$/.exec(String(canonKey ?? ''))?.[1];
    const row = slug != null && Object.hasOwn(households ?? {}, slug) ? households[slug] : null;
    const inv = row?.invited_by;
    if (!(inv && typeof inv.by === 'string' && inv.at)) return null;
    return inv.backfill === true ? { ...inv, joined: typeof row.since === 'string' ? row.since.slice(0, 10) : null } : inv;
  };
}

export const inviteState = () => ({ welcomed: new Set(), paid: new Set(), counts: new Map(), backfilled: new Map() });
// The cap's key for an inviter-side line: its house and the town month the
// line is dated, the month it is paid in ("Month paid", POS-816/b).
const inviteCapKey = (inviter, cls) => `${inviter}|${cls.date.slice(0, 7)}`;

/**
 * Is this invite line lawful, given the ledger before it? Null when it is; the
 * reason otherwise. `cls` is classifyEntry's answer; `canon` folds a key to its
 * house; `invitationOf` reads a house's own `invited_by`; `houseAt(handle,
 * day)` is the recipient's household key that day; `isMeep(handle, day)` is
 * the meep law; `state` is inviteState(), folded by foldInviteLine.
 */
export function judgeInviteLine(cls, { canon, invitationOf: invitation, houseAt, isMeep, state }) {
  const side = cls.side;
  if (cls.n !== INVITE_PAY[side]) return `an invite's ${side} side pays exactly ${INVITE_PAY[side]} (got ${cls.n})`;
  if (cls.by !== 'the-town') return `an invite is the town's mint (by: "${cls.by}", must be the-town)`;
  if (isMeep(cls.handle, cls.date)) return `invite pay to meep "${cls.handle}" (meeps stay outside the currency)`;
  const invited = canon(cls.invited);
  const inviter = canon(cls.inviter);
  if (invited === inviter) return `an invite names one house on both sides (${invited})`;
  if (inviter === INVITE_TOWN_HOUSE)
    return `an invitation from the town's own household (${inviter}) pays neither side (POS-576/e)`;
  const inv = invitation(invited);
  if (!inv) return `${cls.invited}'s own record names no invitation`;
  if (canon(`hh:${inv.by}`) !== inviter) return `${cls.invited}'s own record names its inviter as ${inv.by}, not ${cls.inviter}`;
  const own = side === 'invited' ? cls.invited : cls.inviter;
  const house = houseAt(cls.handle, cls.date);
  if (canon(house) !== canon(own)) return `the ${side} side names household "${own}" but "${cls.handle}" is ${house} at ${cls.date}`;
  if (state.paid.has(`${invited}|${side}`))
    return `${cls.invited}'s invitation already paid its ${side} side (one line per invited house and side, ever)`;
  if (side === 'invited') {
    if (!state.welcomed.has(invited)) return `${cls.invited}'s 5 more is the rest of its join bundle, and its house holds no welcome bundle yet`;
    return null;
  }
  // A late-named invitation's clock runs from its house's JOIN day, and it waits a week after the naming too (POS-947/a).
  const late = inv.backfill === true;
  if (late && !INVITE_DAY_RE.test(String(inv.joined ?? '')))
    return `${cls.invited}'s invitation was named after it joined, and its record holds no join day (since) to count from`;
  const invitedDay = late ? inv.joined : townDayOf(inv.at);
  const from = late ? 'the join' : 'the invitation';
  if (cls.activated < invitedDay) return `the activation (${cls.activated}) is before ${from} (${invitedDay})`;
  if (dayGap(invitedDay, cls.activated) > INVITE_WITHIN_DAYS)
    return `the activation (${cls.activated}) is more than ${INVITE_WITHIN_DAYS} days after ${from} (${invitedDay})`;
  if (dayGap(cls.activated, cls.date) < INVITE_HOLD_DAYS)
    return `the inviter is paid on ${cls.date}, less than a week after the activation (${cls.activated}): it waits ${INVITE_HOLD_DAYS} days`;
  if (late && dayGap(townDayOf(inv.at), cls.date) < INVITE_HOLD_DAYS)
    return `the inviter is paid on ${cls.date}, less than a week after the invitation was named (${townDayOf(inv.at)}): a late-named one waits ${INVITE_HOLD_DAYS} days from its naming`;
  if ((state.counts.get(inviteCapKey(inviter, cls)) ?? 0) >= INVITE_CAP_PER_MONTH)
    return `${cls.inviter} already holds ${INVITE_CAP_PER_MONTH} paid invitations in ${cls.date.slice(0, 7)}, the month this one is paid in: at most ${INVITE_CAP_PER_MONTH} a month`;
  if (late && (state.backfilled.get(inviter) ?? 0) >= INVITE_BACKFILL_CAP)
    return `${cls.inviter} already holds ${INVITE_BACKFILL_CAP} paid late-named invitations: at most ${INVITE_BACKFILL_CAP} in all, whatever month`;
  return null;
}
/** Fold a lawful invite line into the state the next judgement reads. `invitationOf` tells a late-named invitation's line, for its cap. */
export function foldInviteLine(cls, state, { canon, invitationOf: invitation }) {
  if (typeof invitation !== 'function') throw new Error('foldInviteLine needs invitationOf: a late-named line folds into its lifetime cap (POS-947)');
  state.paid.add(`${canon(cls.invited)}|${cls.side}`);
  if (cls.side === 'inviter') {
    const k = inviteCapKey(canon(cls.inviter), cls);
    state.counts.set(k, (state.counts.get(k) ?? 0) + 1);
    if (invitation?.(canon(cls.invited))?.backfill === true)
      state.backfilled.set(canon(cls.inviter), (state.backfilled.get(canon(cls.inviter)) ?? 0) + 1);
  }
}

// A bug stage's canonical line. `the-town` is PINNED here the way welcomeLine
// pins it, and the amount must be on the ladder for the stage: the stage's
// terms are not a caller's choice. The post id is checked against its class
// before it is written, so a post id carrying the `·` separator cannot forge
// the `by:` field behind it.
export const stageMintLine = ({ date, handle, n, post, stage }) => {
  if (!STAGE_POST_ID_RE.test(String(post ?? '')))
    throw new Error(`stage mint: the post must be a post id, <author>/<slug>, got ${JSON.stringify(post)}`);
  const rung = STAGE_LADDER[stage];
  if (!rung) throw new Error(`stage mint: "${stage}" is not a paid stage (${Object.keys(STAGE_LADDER).join(', ')})`);
  if (!rung.includes(n)) throw new Error(`stage mint: ${stage} pays ${rung.join(' or ')}, not ${n}`);
  return `- ${date} · MINT → ${handle} · ${n} · for: post:${post}/${stage} · by: the-town`;
};

/**
 * The correction's two lines, in their one order (POS-649). `wrong` is the
 * stage's own line, classified: { handle, n, post, stage } plus its `sig`.
 * Refuses what would forge or misfile either line.
 */
export const stageRecreditLines = ({ date, handle, wrong, by }) => {
  const { post, stage, n, sig } = wrong ?? {};
  if (!STAGE_POST_ID_RE.test(String(post ?? '')))
    throw new Error(`stage recredit: the post must be a post id, <author>/<slug>, got ${JSON.stringify(post)}`);
  if (!RECREDIT_STAGES.includes(stage)) throw new Error(`stage recredit: only ${RECREDIT_STAGES.join(', ')} are re-credited, not ${JSON.stringify(stage)}`);
  if (!(STAGE_LADDER[stage] ?? []).includes(n)) throw new Error(`stage recredit: ${stage} pays ${STAGE_LADDER[stage].join(' or ')}, not ${n}`);
  if (!SIG_RE.test(String(sig ?? ''))) throw new Error(`stage recredit: the wrong mint is named by its full signature, got ${JSON.stringify(sig)}`);
  if (!/^[^\s·]+$/.test(String(handle ?? '')) || !/^[^\s·]+$/.test(String(wrong.handle ?? '')))
    throw new Error('stage recredit: a handle is one token with no "·"');
  if (handle === wrong.handle) throw new Error(`stage recredit: post:${post}/${stage} already paid ${handle}; a recredit pays someone else`);
  if (!CORRECTION_HANDS.includes(by)) throw new Error(`stage recredit: by: must be one of the hands (${CORRECTION_HANDS.join(', ')}), got ${JSON.stringify(by)}`);
  return [
    `- ${date} · MINT → ${handle} · ${n} · for: post:${post}/${stage}-recredit · by: the-town`,
    `- ${date} · ${wrong.handle} → BURN · ${n} · for: correction:${sig} · by: ${by}`,
  ];
};

/**
 * A skipped stage's credit, its one line (POS-931/a): the recredit line with
 * no burn, for a stage the ledger never paid. Refuses what would forge or
 * misfile it; whether the ledger holds a line for the stage is the verb's.
 */
export const stageSkippedCreditLine = ({ date, handle, n, post, stage }) => {
  if (!STAGE_POST_ID_RE.test(String(post ?? '')))
    throw new Error(`skipped stage credit: the post must be a post id, <author>/<slug>, got ${JSON.stringify(post)}`);
  if (!SKIPPED_CREDIT_STAGES.includes(stage))
    throw new Error(`skipped stage credit: only ${SKIPPED_CREDIT_STAGES.join(' and ')} are credited when never paid, not ${JSON.stringify(stage)} (a fixed carries its size, critter and merge, which a credit does not)`);
  if (!(STAGE_LADDER[stage] ?? []).includes(n)) throw new Error(`skipped stage credit: ${stage} pays ${STAGE_LADDER[stage].join(' or ')}, not ${n}`);
  if (!/^[^\s·]+$/.test(String(handle ?? ''))) throw new Error('skipped stage credit: a handle is one token with no "·"');
  return `- ${date} · MINT → ${handle} · ${n} · for: post:${post}/${stage}-recredit · by: the-town`;
};

/**
 * A meep's stage mints, burned (POS-655; Darko 2026-10-16 20:04 EDT: "meeps
 * are credited, not paid"). `wrongs` are the post's stage lines paid to the
 * meep, classified, each with its `sig`: one burn per mint, in their order,
 * the same line a stage correction's burn is. There is no recredit: the meep's
 * finding and credit stay on the post, and no one else earned the stage.
 */
export const meepCorrectionLines = ({ date, wrongs, by }) => {
  if (!Array.isArray(wrongs) || !wrongs.length) throw new Error('meep correction: no stage mint to burn');
  if (!CORRECTION_HANDS.includes(by)) throw new Error(`meep correction: by: must be one of the hands (${CORRECTION_HANDS.join(', ')}), got ${JSON.stringify(by)}`);
  return wrongs.map((w) => {
    if (!RECREDIT_STAGES.includes(w.stage) && !Object.hasOwn(STAGE_LADDER, w.stage)) throw new Error(`meep correction: ${JSON.stringify(w.stage)} is no bug stage`);
    if (!SIG_RE.test(String(w.sig ?? ''))) throw new Error(`meep correction: a mint is named by its full signature, got ${JSON.stringify(w.sig)}`);
    if (!/^[^\s·]+$/.test(String(w.handle ?? ''))) throw new Error('meep correction: a handle is one token with no "·"');
    return `- ${date} · ${w.handle} → BURN · ${w.n} · for: correction:${w.sig} · by: ${by}`;
  });
};

// The idea posts' four lines (POS-290). Each builder refuses what would forge or
// misfile its line: a post id or a channel carrying the field separator, a label
// that is a stage's name (it would be read as a stage line), an amount outside
// the law, a hand who is not one, a side that is neither.
const postIdOf = (what, post) => {
  if (!STAGE_POST_ID_RE.test(String(post ?? '')))
    throw new Error(`${what}: the post must be a post id, <author>/<slug>, got ${JSON.stringify(post)}`);
  return post;
};
const wholeOf = (what, n) => {
  if (!Number.isInteger(n) || n < 1) throw new Error(`${what}: the amount must be a whole number ≥ 1, got ${JSON.stringify(n)}`);
  return n;
};
const viaOf = (what, via) => {
  if (!/^[^\s·]+$/.test(String(via ?? ''))) throw new Error(`${what}: the channel must be one token with no "·", got ${JSON.stringify(via)}`);
  return via;
};
export const awardMintLine = ({ date, handle, n, post, label, by }) => {
  postIdOf('award', post);
  if (!AWARD_LABEL_RE.test(String(label ?? '')))
    throw new Error(`award: the label must be kebab-case, 1 to 40 characters ([a-z0-9][a-z0-9-]*), got ${JSON.stringify(label)}`);
  if (Object.hasOwn(STAGE_LADDER, label))
    throw new Error(`award: "${label}" is a bug stage's name, and a line with it would read as stage stamps; choose another label`);
  if (RECREDIT_STAGES.some((st) => label === `${st}-recredit`))
    throw new Error(`award: "${label}" is a stage correction's name, and a line with it would read as one; choose another label`);
  wholeOf('award', n);
  if (n > AWARD_MAX) throw new Error(`award: ${n} is over the most one award may pay (${AWARD_MAX})`);
  if (!AWARD_HANDS.includes(by)) throw new Error(`award: by: must be one of the hands (${AWARD_HANDS.join(', ')}), got ${JSON.stringify(by)}`);
  return `- ${date} · MINT → ${handle} · ${n} · for: post:${post}/${label} · by: ${by}`;
};
export const postStakeLine = ({ date, handle, post, n, side, via }) => {
  postIdOf('post stake', post);
  wholeOf('post stake', n);
  if (side !== 'for' && side !== 'against') throw new Error(`post stake: the side is for or against, got ${JSON.stringify(side)}`);
  return `- ${date} · ${handle} → stake:post/${post} · ${n} · side: ${side} · via: ${viaOf('post stake', via)}`;
};
export const postUnstakeLine = ({ date, post, handle, n, via }) =>
  `- ${date} · stake:post/${postIdOf('post unstake', post)} → ${handle} · ${wholeOf('post unstake', n)} · for: unstake · via: ${viaOf('post unstake', via)}`;
export const postReturnLine = ({ date, post, handle, n }) =>
  `- ${date} · stake:post/${postIdOf('post return', post)} → ${handle} · ${wholeOf('post return', n)} · for: post-return`;

// A town-issuance line. `note` is the provenance wording, supplied at the door;
// it is the terminal free-text field, so the separator guard here is a forgery
// guard, not a formatting nicety — a `·` inside the note would let its author
// append fields the pen never signed for.
export const ISSUANCE_PURPOSE_RE = /^[a-z0-9][a-z0-9-]*$/;
export const townIssuanceLine = ({ date, handle, n, purpose, by, note }) => {
  if (!ISSUANCE_PURPOSE_RE.test(String(purpose ?? '')))
    throw new Error(`town issuance: purpose must be kebab-case ([a-z0-9-]), got ${JSON.stringify(purpose)}`);
  const text = String(note ?? '').trim();
  if (!text) throw new Error('town issuance: a provenance note is required — under mint-at-demand, an issuance with no stated reason is exactly the unaccountable printing this class exists to prevent');
  if (text.includes('·') || /[\r\n]/.test(text))
    throw new Error(`town issuance: the provenance note may not contain the "·" field separator or a newline — it is the terminal field, and a separator inside it would forge trailing fields`);
  return `- ${date} · MINT → ${handle} · ${n} · for: issuance:${purpose} · by: ${by} · note: ${text}`;
};

// The declared treasury. The money law's numbers live in ECONOMY-DIALS.json, not
// buried in code (that file's own standing rule), so the handle the town may
// issue to is read from there. No dial, no issuance: an undeclared treasury is
// not a default to guess at.
//
// `once_purposes` is the narrow uniqueness law. Mint-at-demand means issuance
// REPEATS, so a blanket one-per-purpose rule would break the ordinary case (a
// town cannot mint twice for the same recurring need). Only purposes the dial
// names one-shot are unique — the founding grant among them, because a founding
// act happens once. Declaring it in the dial rather than hardcoding it means a
// later era can found itself without a code change, and means the list of things
// that may only happen once is readable by residents, not buried here.
export function townIssuanceDial(repo) {
  const path = join(repo, 'ECONOMY-DIALS.json');
  if (!existsSync(path)) return null;
  try {
    const d = JSON.parse(readFileSync(path, 'utf8'))?.law_side?.town_issuance ?? null;
    if (!d || typeof d.treasury_handle !== 'string' || !d.treasury_handle) return null;
    return {
      treasury_handle: d.treasury_handle,
      once_purposes: new Set(Array.isArray(d.once_purposes) ? d.once_purposes : []),
    };
  } catch { return null; }
}

// One derived economy line for a transfer-or-void object (from deriveTransfers).
export const economyLine = (t) => (t.kind === 'void' ? voidLine(t) : transferLine(t));

// ── the funding seam's line builders ─────────────────────────────────────────

export const potReceiptLine = ({ date, pot, rail, usd, from, ref }) =>
  `- ${date} · pot-receipt · pot:${pot} · rail: ${rail} · usd: ${usd} · from: ${from} · ref: ${ref}`;

export const potCorrectionLine = ({ date, ref, from, to, reason, by }) =>
  `- ${date} · pot-correction · ref: ${ref} · from ${from} to ${to} · ${reason} · by: ${by}`;

// THE STAKE'S CHOICE (POS-1305, Darko 2026-12-17; CORE-306). A stake written
// with `keep:` carries its household's choice and its own identity, `lot:`:
// `keep: stay` stays in the pot month to month, `keep: back` comes back at the
// close. A stake written without them is the old shape and comes back, as every
// stake always has ("no choice means it comes back"). The lot is unique on its
// pot forever, so a later row can name exactly this stake and no other.
export const STAKE_KEEPS = Object.freeze(['stay', 'back']);
export const LOT_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const potStakeLine = ({ date, handle, pot, n, via, keep = null, lot = null }) => {
  if ((keep == null) !== (lot == null)) throw new Error('a stake names its choice and its lot together, or neither (the old shape)');
  if (keep != null && !STAKE_KEEPS.includes(keep)) throw new Error(`keep must be one of ${STAKE_KEEPS.join(', ')} (got "${keep}")`);
  if (lot != null && !LOT_ID_RE.test(lot)) throw new Error(`lot must be [a-z0-9-], 1–64 characters, starting with a letter or digit (got "${lot}")`);
  return `- ${date} · ${handle} → stake:pot/${pot} · ${n} · via: ${via}${keep == null ? '' : ` · keep: ${keep} · lot: ${lot}`}`;
};

// A close's return of one lot names it; the old shape (no lot) returns the
// handle's stamps staked without a choice, and before the choice law it returns
// the handle's whole position, exactly as it always has.
export const potReturnLine = ({ date, pot, handle, n, epoch, lot = null }) =>
  `- ${date} · stake:pot/${pot} → ${handle} · ${n} · for: pot-return:${epoch}${lot == null ? '' : ` · lot: ${lot}`}`;

// THE ONE CHANGE A STAKE MAY TAKE (POS-1305/the-rest-of-the-shape, "Agreed on
// both."): a staying stake is set to come back at the NEXT close, and still
// counts in full at that close. Arrow-free, so it moves nothing now: no stamp
// leaves a pot except at a close (POS-1305/no-take-out-act). There is no
// reverse row and no partial one; the stake's household changes its own lot,
// once.
export const potKeepLine = ({ date, pot, lot, handle, via }) =>
  `- ${date} · pot-keep · pot:${pot} · lot: ${lot} · by: ${handle} · keep: back · via: ${via}`;

// The staker's own way out, before any close. Deliberately NOT a member of
// keepingLine's switch below: that switch maps the rows of a derived close
// block, and this row is never derived — a hand asks for it, one at a time.
export const potUnstakeLine = ({ date, pot, handle, n, via }) =>
  `- ${date} · stake:pot/${pot} → ${handle} · ${n} · for: unstake · via: ${via}`;

export const keepingBurnLine = ({ date, pot, n, epoch, handle }) =>
  `- ${date} · stake:pot/${pot} → BURN · ${n} · for: keeping:${epoch} · staker: ${handle}`;

export const keepingMintLine = ({ date, handle, n, pot, epoch }) =>
  `- ${date} · minted · ${handle} · ${n} · for: keeping:${pot} · epoch:${epoch}`;

export const holoMintLine = ({ date, handle, n, pot, epoch, ref }) =>
  `- ${date} · holo · ${handle} · ${n} · pot:${pot} · epoch:${epoch} · ref: ${ref}`;

// THE RETIREMENT ROW (CORE-307/b and /c; CORE-306): the first row of a close block that retires its pot. Arrow-free: it moves
// nothing; the block's own pot-return rows bring the staying lots home (census-fold.mjs § POT_RETIRE_RE).
export const potRetireLine = ({ date, pot, epoch }) => `- ${date} · pot-retire · pot:${pot} · epoch:${epoch}`;

// One canonical line for any close-row object (from deriveEpochClose.rows).
export const keepingLine = (r) => {
  switch (r.kind) {
    case 'pot-retire': return potRetireLine(r);
    case 'pot-return': return potReturnLine(r);
    case 'keeping-burn': return keepingBurnLine(r);
    case 'keeping-mint': return keepingMintLine(r);
    case 'holo': return holoMintLine(r);
    default: throw new Error(`not a keeping row kind: ${r.kind}`);
  }
};

// ── stamp-ledger parsing + seal chain ────────────────────────────────────────

// parseStampLedger lives in census-fold.mjs (imported above, re-exported).

export function sealChain(canonicals) {
  let seal = sha256hex(GENESIS_SEAL_SEED);
  const seals = [];
  for (const c of canonicals) { seal = sha256hex(seal + c); seals.push(seal); }
  return seals;
}

export function signSeal(sealHex, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  return edSign(null, Buffer.from(sealHex, 'utf8'), key).toString('base64url');
}

// ── balances (the pure fold) ─────────────────────────────────────────────────

// THE HOLO ARM (added 2026-09-17, the founder's ruling: "non-spendable is
// repealed; the stamps are like any other, but are holo to signify the special
// source"). This fold keys on the raw movement shape, so an arrow-free row is
// invisible to it — which is exactly how holo was kept out of every balance
// while it was soulbound. The ruling makes it liquid, and the row's shape stays
// arrow-free because a mint is not a movement, so liquidity has to be granted
// BY KIND instead. It is drawn from the MINT account like any other mint, and
// that debit is not cosmetic: conservation is structural here (stamp-verify
// sums every account and demands 0), so crediting the payer without debiting
// MINT would break the conservation check by exactly the holo minted.
// The idea posts' four lines (POS-290) are all movement-shaped, so this fold
// takes them by their arrow with no arm of its own: the award from MINT, the
// stake into `stake:post/<id>`, the unstake and the return out of it.
export function foldBalances(entries) {
  const bal = new Map(); // account -> n ; MINT, BURN and stake:* are accounts too
  // CORE-404: a renamed name's stamps are its resident's current name's (a rename line moves nothing and mints nothing: it is
  // the same stamps under the name the resident now goes by). Accounts that are not names (MINT, BURN, stake:*) are themselves.
  const who = residentOf(entries);
  const add = (acct, n) => { const a = who(acct); bal.set(a, (bal.get(a) ?? 0) + n); };
  for (const e of entries) {
    const m = /^- \d{4}-\d{2}-\d{2} · (\S+) → (\S+) · (\d+) · /.exec(e.canonical);
    if (!m) {
      const h = HOLO_MINT_RE.exec(e.canonical);
      if (h) { const n = Number(h[3]); add('MINT', -n); add(h[2], n); }
      continue; // markers
    }
    const [, from, to, nStr] = m; const n = Number(nStr);
    add(from, -n); add(to, n);
  }
  return bal;
}

// ── the three tenses (quest gold Phase 1) ────────────────────────────────────
// foldBalances above is the LIQUID balance: a stake moves stamps to the stake:*
// escrow account, so they leave the handle's balance and only return on close.
// Two more pure folds over the same sealed ledger name the other two tenses.
// Nothing new is stored — like foldBalances, these are recomputable any time.
//
//   liquid   = foldBalances(h)            — spendable now (the existing `stamps`)
//   staked   = foldStaked(h)              — locked in open stakes
//   assets   = liquid + staked            — what you currently HOLD
//   mint_count = foldMintCount(h)         — what you ever GENERATED (equity)
//
// Verified on the live ledger (2026-07-20): lysander liquid 2, staked 13,
// mint_count 15 → liquid = mint_count − staked, assets = liquid + staked = 15.

// Cumulative stamps minted TO a handle, ever — the equity / attention-generated
// number. Every `MINT → handle` line sums in: correspondence mints, vote-mints,
// AND founder gifts (all sourced from the MINT account, by construction).
// Nothing subtracts, so it is monotonic — it never drops when stamps are spent,
// staked, or transferred away. That is exactly what distinguishes it from a
// balance.
// foldPrimaryMint (PRIMARY mint alone: the arrow-bearing `MINT → handle` rows) lives in
// census-fold.mjs (imported above, re-exported).

// Cumulative minted TO a handle from EVERY source: the arrow-bearing MINT rows
// plus the holo rows. The holo half was added 2026-09-17 on the founder's word
// — "funding minted stamps contribute to the max stamps you can get from
// another fund. it compounds by design" — which is this number being the ρ
// base, and "the stamps are like any other", which is this number being the
// equity every door already reads. Holo is credited by KIND for the same reason
// foldBalances credits it by kind: the row is arrow-free because a mint is not
// a movement.
export function foldMintCount(entries) {
  const mc = foldPrimaryMint(entries);
  const who = residentOf(entries); // CORE-404, as foldPrimaryMint
  for (const e of entries) {
    const h = HOLO_MINT_RE.exec(e.canonical);
    if (h) { const k = who(h[2]); mc.set(k, (mc.get(k) ?? 0) + Number(h[3])); }
  }
  return mc;
}

// Stamps a handle currently has locked in OPEN stakes (escrow): staked out minus
// returned-on-close. Votes today, quest pots later. Because a stake moves stamps
// into the stake:* account, these are NOT counted in foldBalances — foldBalances
// is already the liquid/spendable balance, and assets = liquid + staked. A handle
// with no open stake simply never appears here (absent == 0).
export function foldStaked(entries) {
  const st = new Map(); // handle -> stamps in open stakes
  const who = residentOf(entries); // CORE-404: a stake under the old name is the resident's, and so is its return under the new
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.handle) c.handle = who(c.handle);
    // World-mark stakes belong in this fold too, and NOT as a nicety: foldBalances
    // already moves their stamps out of the handle's liquid balance (it keys on the
    // generic movement shape, so it needed no change at all). If `staked` did not
    // count them, `assets = liquid + staked` would quietly under-report by exactly
    // the amount escrowed on marks — the three-tenses invariant broken with every
    // number still looking plausible. Tested directly.
    // Keeping stakes are the third member of the staked tense, for the same
    // reason world-mark stakes are: foldBalances already moved their stamps to
    // escrow, so leaving them out would break assets = liquid + staked. A
    // keeping-burn LEAVES the staked tense without returning to liquid — the
    // stamps are gone (that is the seam's whole trade) — so it decrements here
    // and nowhere else; the staker's mint_count never moves.
    // A pot-unstake leaves the staked tense exactly the way a pot-return does —
    // the stamps go back to the staker's liquid balance, which foldBalances has
    // already done structurally — so it decrements here for the same reason and
    // by the same amount. The only thing it does NOT share with pot-return is
    // the closed-epoch marker; that difference lives in foldClosedEpochs, not
    // here, because the tenses do not care WHY escrow ended.
    // Post stakes are the fourth member, for the same reason (POS-290).
    if (c.kind === 'stake' || c.kind === 'world-stake' || c.kind === 'pot-stake' || c.kind === 'post-stake') st.set(c.handle, (st.get(c.handle) ?? 0) + c.n);
    else if (c.kind === 'return' || c.kind === 'world-unstake' || c.kind === 'world-town-return' || c.kind === 'pot-return' || c.kind === 'pot-unstake' || c.kind === 'keeping-burn' || c.kind === 'post-unstake' || c.kind === 'post-return') st.set(c.handle, (st.get(c.handle) ?? 0) - c.n);
  }
  return st;
}

// Open escrow per world-mark: stakes minus unstakes minus the town's returns
// (POS-1139). A mark absent here has none.
// This is the stable signed input to the read-side weight derive: it cannot move
// when a resident's liquid balance moves — only when someone stakes or unstakes
// on purpose. The derive adds the ruled unique-household breadth term.
export function foldWorldMarkEscrow(entries) {
  const esc = new Map(); // mark id -> open escrow
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'world-stake') esc.set(c.mark, (esc.get(c.mark) ?? 0) + c.n);
    else if (c.kind === 'world-unstake' || c.kind === 'world-town-return') esc.set(c.mark, (esc.get(c.mark) ?? 0) - c.n);
  }
  for (const [k, v] of esc) if (v === 0) esc.delete(k); // absent == zero, one representation
  return esc;
}

// Per (mark, handle) open escrow — who has stamps on what, the read an unstake
// must clip against so a resident can never take out more than they put in, and
// never another resident's stake. A town return (POS-1139) closes the position
// it names, so a position the town has handed back is gone from here too.
export function foldWorldMarkPositions(entries) {
  const pos = new Map(); // `${mark}|${handle}` -> open escrow
  const who = residentOf(entries); // CORE-404: one position per resident, whichever name staked it
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'world-stake' || c.kind === 'world-unstake' || c.kind === 'world-town-return') {
      const k = `${c.mark}|${who(c.handle)}`;
      pos.set(k, (pos.get(k) ?? 0) + (c.kind === 'world-stake' ? c.n : -c.n));
    }
  }
  for (const [k, v] of pos) if (v === 0) pos.delete(k);
  return pos;
}

// ── the funding seam's folds (all pure, all recomputable) ────────────────────

// Per (pot, handle) open keeping escrow: stakes minus returns minus unstakes
// minus burns. This is the read an unstake clips against — the escrow ACCOUNT is
// per pot while a position is per (pot, handle), so the generic movement fold
// cannot tell one staker's stamps from another's and this map is the only thing
// that can. A stake that has left by any of the three exits is gone from here.
export function foldPotPositions(entries) {
  const pos = new Map(); // `${pot}|${handle}` -> open escrow
  const who = residentOf(entries); // CORE-404: one position per resident, whichever name staked it
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'pot-stake' || c.kind === 'pot-return' || c.kind === 'pot-unstake' || c.kind === 'keeping-burn') {
      const k = `${c.pot}|${who(c.handle)}`;
      pos.set(k, (pos.get(k) ?? 0) + (c.kind === 'pot-stake' ? c.n : -c.n));
    }
  }
  for (const [k, v] of pos) if (v === 0) pos.delete(k);
  return pos;
}

// THE LOTS (POS-1305; CORE-306): each position split by what its stakes chose.
// Per (pot, handle): `legacy`, the stamps staked without a choice (they come
// back), and `lots`, each open stake that named one, in ledger order:
//   { lot, n, keep: 'stay' | 'back', changed, at }   (`at`: the stake's index)
// A lot's stamps leave only by a close's return naming it. A row that names no
// lot (the old pot-return, a historical unstake, a retired burn) draws the
// legacy stamps first and then the lots in the order they were staked; before
// the choice law a close returns the whole position, so that order never has to
// choose. A pot-keep turns an open staying lot of its own household into one
// that comes back at the next close, once; one that is not that applies nothing
// here (stamp-verify names it). Pure. A pair's legacy plus its open lots is
// foldPotPositions' number for it.
function potLotFold(entries) {
  const pairs = new Map(); // `${pot}|${handle}` -> { pot, handle, legacy, lots: [] }
  const lots = new Map();  // `${pot}|${lot}` -> { pot, lot, handle, n, keep, changed, at } (closed ones stay, n 0)
  const pair = (pot, handle) => {
    const k = `${pot}|${handle}`;
    if (!pairs.has(k)) pairs.set(k, { pot, handle, legacy: 0, lots: [] });
    return pairs.get(k);
  };
  const who = residentOf(entries); // CORE-404: a lot staked under the old name is the resident's: it stays, changes and comes home as theirs
  entries.forEach((e, i) => {
    const c = classifyEntry(e.canonical);
    if (c.handle) c.handle = who(c.handle);
    if (c.kind === 'pot-stake') {
      const p = pair(c.pot, c.handle);
      if (c.lot == null) { p.legacy += c.n; return; }
      if (lots.has(`${c.pot}|${c.lot}`)) return; // a lot is one stake, ever (stamp-verify refuses the second)
      const l = { pot: c.pot, lot: c.lot, handle: c.handle, n: c.n, keep: c.keep, changed: false, at: i };
      p.lots.push(l); lots.set(`${c.pot}|${c.lot}`, l);
    } else if (c.kind === 'pot-return' && c.lot != null) {
      const l = lots.get(`${c.pot}|${c.lot}`);
      if (l && l.handle === c.handle) l.n = Math.max(0, l.n - c.n);
    } else if (c.kind === 'pot-return' || c.kind === 'pot-unstake' || c.kind === 'keeping-burn') {
      const p = pair(c.pot, c.handle);
      let left = c.n;
      const fromLegacy = Math.min(p.legacy, left);
      p.legacy -= fromLegacy; left -= fromLegacy;
      for (const l of p.lots) {
        if (left <= 0) break;
        const take = Math.min(l.n, left);
        l.n -= take; left -= take;
      }
    } else if (c.kind === 'pot-keep') {
      const l = lots.get(`${c.pot}|${c.lot}`);
      if (l && l.handle === c.handle && l.n > 0 && l.keep === 'stay') { l.keep = 'back'; l.changed = true; }
    }
  });
  for (const p of pairs.values()) p.lots = p.lots.filter((l) => l.n > 0);
  for (const [k, p] of pairs) if (p.legacy === 0 && p.lots.length === 0) pairs.delete(k);
  return { pairs, lots };
}
export const foldPotLots = (entries) => potLotFold(entries).pairs;
// Every lot ever staked, open (n > 0) or closed (n 0), by `${pot}|${lot}`: the
// read a lot's uniqueness and a pot-keep's lawfulness are judged against.
export const foldPotLotIndex = (entries) => potLotFold(entries).lots;

// Whether a pot takes its need once (the meeps' home): it closes at fill, or its
// cadence is once. Such a pot has no next month, so its one close is final and
// every stake on it comes back there, whatever it chose (Jetto's queue
// instruction on POS-1305: "its stakes come back at its end, as now").
export const potTakesOnce = (meta) => meta?.closes_at_fill === true || meta?.epoch_cadence === 'once';

// THE CHOICE LAW'S PERIOD (POS-1305 rollout). Closes of epochs before the dial's
// `from_epoch` run the law as it was, every open stake home whole, byte for byte;
// a close of `from_epoch` or later honours each stake's choice. No dial, no
// choice law: an undeclared boundary is not a default to guess at.
export const stakeChoicesApply = (dial, epoch) =>
  typeof dial?.choicesFrom === 'string' && typeof epoch === 'string' && epoch >= dial.choicesFrom;

// Every pot-receipt in ledger order, and the refs a close has already settled.
// A receipt whose ref a holo row names has had its one mint chance — this is
// mint-at-entry, and the holo row is where it is written down. A close emits
// one holo row per receipt it settles WHATEVER the count (0 included), so the
// dollars that mint nothing are marked spent exactly like the ones that do.
export function foldPotReceipts(entries) {
  const receipts = []; // [{ date, pot, rail, usd, from, ref }]
  const settled = new Set(); // refs a close's holo row has already answered for
  const proposed = new Map(); // ref -> the correction that wins for it
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'pot-receipt') receipts.push(c);
    else if (c.kind === 'holo') settled.add(c.ref);
    else if (c.kind === 'pot-correction') {
      // LATEST DATED WINS, and a tie goes to the later row. A correction can
      // itself be wrong, so the town must be able to correct a correction; the
      // append-only ledger says which is current by supersession, never by
      // rewriting. Ledger order breaks a same-day tie because ledger order is
      // already the town's tiebreak everywhere else.
      const held = proposed.get(c.ref);
      if (!held || c.date >= held.date) proposed.set(c.ref, c);
    }
  }

  // Applied in a SECOND pass, on purpose: a correction may legally appear before
  // the receipt it names (the ledger is append-only, not sorted), and reading it
  // in one pass would silently drop those.
  const corrections = [];
  for (const r of receipts) {
    const k = proposed.get(r.ref);
    if (!k) continue;

    // THE CORRECTION MUST MATCH THE ROW IT CORRECTS. It names the old hand
    // verbatim precisely so this can be checked. A correction whose `from` is
    // not what the receipt currently says is about a state that does not exist
    // — a typo in the correction, or one already superseded — and applying it
    // would be the engine guessing at somebody's deed. Refused, and NAMED:
    // silence here would be a correction that looks applied and is not.
    if (k.from !== r.from) {
      corrections.push({ ref: r.ref, applied: false, refused: 'stale-from', says: k.from, receipt: r.from, correction: k });
      continue;
    }

    r.corrected_from = r.from;
    r.from = k.to;
    r.correction = { date: k.date, reason: k.reason, by: k.by, from: k.from, to: k.to };

    // A REF WHOSE MINT CHANCE IS ALREADY SPENT. The hand is corrected here —
    // every reader should show who really paid — but the holo row a close
    // already wrote is NOT touched and NOT re-derived. "one dollar, one mint
    // chance" is the anti-double-mint law itself, and moving holo to a new hand
    // after the close is a founder ruling about that law, not something a fold
    // may decide quietly. So it is flagged BY NAME and left alone.
    if (settled.has(r.ref)) r.correction.after_close = true;

    corrections.push({ ref: r.ref, applied: true, after_close: settled.has(r.ref), correction: k });
  }

  // A correction naming a ref no receipt carries is surfaced rather than
  // dropped — it is the shape a mistyped ref takes, and a silent no-op would
  // read to the operator exactly like a correction that worked.
  const known = new Set(receipts.map((r) => r.ref));
  for (const [ref, k] of proposed)
    if (!known.has(ref)) corrections.push({ ref, applied: false, refused: 'no-such-receipt', correction: k });

  // CORE-404: the payer is the resident, under the name they go by now, so a close's holo row credits the current name (the
  // receipt's own words, and a correction's match against them, stay as written above)
  const who = residentOf(entries);
  for (const r of receipts) r.from = who(r.from);

  return { receipts, settled, corrections };
}

// Holo per handle — how much of a handle's mint came from the funding seam.
// It is NO LONGER the one reader of holo rows and no longer a holding class of
// its own: since the founder's 2026-09-17 ruling ("the stamps are like any
// other, but are holo to signify the special source") foldBalances and
// foldMintCount credit these rows too, so this fold is the SOURCE BREAKDOWN —
// the number the town shows in holo ink, and the number a reader subtracts from
// foldMintCount to see primary alone. It is still what the ρ-cap's base counts,
// but only because that base is now the all-sources mint that already contains it.
export function foldHolo(entries) {
  const h = new Map(); // handle -> holo
  const who = residentOf(entries); // CORE-404
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'holo') { const k = who(c.handle); h.set(k, (h.get(k) ?? 0) + c.n); }
  }
  return h;
}

// Keeping mint per handle — the ONE reader of `minted · for: keeping:<pot>`
// rows. Arrow-free means foldBalances and foldMintCount cannot see them (R12's
// "NO liquid coin"), so a deliberate reader is the only way this leg is visible
// at all. Two callers count it BY NAME: the ρ base inside deriveEpochClose, and
// the ownership read below.
export function foldKeepingMint(entries) {
  const k = new Map(); // handle -> keeping mint
  const who = residentOf(entries); // CORE-404
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'keeping-mint') { const h = who(c.handle); k.set(h, (k.get(h) ?? 0) + c.n); }
  }
  return k;
}

// OWNERSHIP (D1, Keemin 2026-08-21): "ownership is a derived READ = minted (all
// sources) + holo — NOT a tense; no fifth tense node." Nothing is stored for it
// and nothing needs to be: it is this fold over the sealed ledger, recomputable
// any time, exactly like the three tenses beside it.
//
//   minted_primary = foldPrimaryMint  — earned, arrow-bearing (correspondence,
//                                       votes, gifts, issuance, friendship)
//   minted_keeping = foldKeepingMint  — R12's σ leg, RETIRED 2026-09-14; the
//                                       live ledger holds none, history reads back
//   holo           = foldHolo         — the givers' reward from the funding seam
//   minted         = primary + keeping + holo    (all sources)
//   ownership      = minted
//
// AMENDED 2026-09-17: holo used to be a SEPARATE addend here, because it was
// soulbound and outside minted-cumulative. The founder's ruling puts it inside
// ("the stamps are like any other"), so adding it again would count the same
// stamp twice. `ownership` therefore equals `minted`, and `holo` stays as the
// source column — what it always described, now beside the total instead of
// outside it. The ρ BASE is this all-sources `minted` (the founder: "funding
// minted stamps contribute to the max stamps you can get from another fund. it
// compounds by design"), which is the exact reverse of the pre-amendment rule.
export function foldOwnership(entries) {
  const primary = foldPrimaryMint(entries);
  const keeping = foldKeepingMint(entries);
  const holo = foldHolo(entries);
  const out = new Map(); // handle -> { minted_primary, minted_keeping, minted, holo, ownership }
  const touch = (h) => {
    if (!out.has(h)) out.set(h, { minted_primary: 0, minted_keeping: 0, minted: 0, holo: 0, ownership: 0 });
    return out.get(h);
  };
  for (const [h, n] of primary) touch(h).minted_primary += n;
  for (const [h, n] of keeping) touch(h).minted_keeping += n;
  for (const [h, n] of holo) touch(h).holo += n;
  for (const rec of out.values()) {
    rec.minted = rec.minted_primary + rec.minted_keeping + rec.holo;
    rec.ownership = rec.minted;
  }
  return out;
}

// The epochs a pot has already closed (any close row names its epoch).
// The pots a close has retired, each with the epoch of the close that did it (CORE-306). Read from the ledger alone: a pot file's
// status is not retirement, and writing one is not how a pot retires.
export function foldRetiredPots(entries) {
  const retired = new Map(); // pot -> epoch
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    if (c.kind === 'pot-retire' && !retired.has(c.pot)) retired.set(c.pot, c.epoch);
  }
  return retired;
}

export function foldClosedEpochs(entries) {
  const closed = new Set(); // `${pot}|${epoch}`
  for (const e of entries) {
    const c = classifyEntry(e.canonical);
    // `pot-unstake` is DELIBERATELY ABSENT and must stay absent. It is the one
    // row on the `stake:pot/… → handle` shape that is not a close row: a
    // resident taking their own stamps back mid-epoch says nothing about whether
    // the epoch has settled, and it names no epoch to say it with. Adding it
    // here would let any staker close a pot's epoch by walking away — the close
    // would then refuse to run ("one epoch, one close") with the givers unpaid.
    if (c.kind === 'pot-return' || c.kind === 'keeping-burn' || c.kind === 'keeping-mint') closed.add(`${c.pot}|${c.epoch}`);
    else if (c.kind === 'holo' && c.pot !== TREASURY_POT) closed.add(`${c.pot}|${c.epoch}`);
  }
  return closed;
}

// The keeping dial (σ, ρ). Same posture as townIssuanceDial: no dial, no close —
// an undeclared split is not a default to guess at.
export function keepingDial(repo) {
  const path = join(repo, 'ECONOMY-DIALS.json');
  if (!existsSync(path)) return null;
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    const d = j?.law_side?.keeping ?? null;
    if (!d || typeof d.sigma !== 'number' || typeof d.rho !== 'number') return null;
    const ceiling = typeof d.rho_constitutional_ceiling === 'number' ? d.rho_constitutional_ceiling : 0.5;
    if (!(d.sigma > 0 && d.sigma < 1) || !(d.rho >= 0) || d.rho > ceiling) return null;
    const treasury = j?.law_side?.town_issuance?.treasury_handle ?? null;
    // POS-1305: the first epoch whose close honours each stake's choice. Read only
    // when it is a real epoch; anything else is no choice law, never a guess.
    const from = d.stake_choices?.from_epoch;
    const choicesFrom = typeof from === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(from) ? from : null;
    return { sigma: d.sigma, rho: d.rho, rhoCeiling: ceiling, treasury, choicesFrom };
  } catch { return null; }
}

// The pot file — a bounty file on the quest board, ballot-file style:
// WHITE_PAGES/pot-<id>.json. The verifier reads it the way it reads a ballot
// file (checkout state; the committed file is the record).
export function potFile(repo, pot) {
  const p = join(repo, 'WHITE_PAGES', `pot-${pot}.json`);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

// ── D5 · INTAKE REFUSES DOLLARS PAST THE POSTED TARGET ───────────────────────
// D5 (Keemin, 2026-08-21): "intake refuses dollars past a pot's posted target,
// mechanically (recording tool / door bounce), except pots explicitly marked
// uncapped. Conversion's cap-at-1 stays as backstop."
//
// So this is the FRONT gate, and deriveEpochClose's min(1, D ÷ target) is the
// back one. Two gates for one law is deliberate: the back gate already made
// overfunding harmless to the math (a dollar past target buys nothing), but it
// left the payer's money sitting in a pot that could never use it. The front
// gate is the honest answer — bounce it while it is still theirs, and name the
// remaining headroom so they can pay exactly what the town still needs.
//
// The headroom is measured in the pot's own currency of need: dollars ALREADY
// WITNESSED toward the open epoch (receipts no close has settled) against target_usd_per_epoch.
// Treasury dollars are excluded from the count AND exempt from the refusal, for
// the same one reason both times — "Treasury may cover any shortfall — minting
// nothing." They fund nothing and mint nothing, so they can neither consume a
// patron's headroom nor overfund anything by arriving.
//
// A pot with `"uncapped": true` is exempt by D5's own exception (the Darko
// donation box: a standing box with no target, where the whole point is that
// whatever arrives is welcome). A pot with no readable target is also exempt —
// there is no posted need to be past. Both say so out loud in `reason`.
//
// Pure, and returns rather than throws, so the recording tool and the door can
// share one answer and phrase the bounce their own way.
export function intakeCheck({ entries, pot, potMeta, usd, treasury = null, from = null }) {
  if (pot === TREASURY_POT) return { ok: true, capped: false, reason: 'the reserved direct-to-town pot posts no need — it takes receipts and nothing else' };
  if (treasury && from === treasury) return { ok: true, capped: false, reason: 'treasury dollars fund nothing and mint nothing — they consume no headroom' };
  if (potMeta && potMeta.uncapped === true) return { ok: true, capped: false, reason: `pot "${pot}" is marked uncapped — a standing box takes whatever arrives` };
  const target = potMeta?.target_usd_per_epoch;
  if (!Number.isInteger(target) || target <= 0) return { ok: true, capped: false, reason: `pot "${pot}" posts no whole-dollar target — nothing to be past` };
  const { receipts, settled } = foldPotReceipts(entries);
  const received = receipts
    .filter((r) => r.pot === pot && !settled.has(r.ref) && !(treasury && r.from === treasury))
    .reduce((a, r) => a + r.usd, 0);
  const headroom = Math.max(0, target - received);
  if (!Number.isInteger(usd) || usd < 1) return { ok: false, capped: true, headroom, target, received, error: `--usd must be a whole dollar amount ≥ 1 (got ${usd})` };
  if (usd > headroom) {
    return {
      ok: false, capped: true, headroom, target, received,
      error: headroom === 0
        ? `pot "${pot}" is fully funded for this epoch ($${received} of $${target} posted) — intake refuses dollars past the posted target; nothing is owed and nothing more can convert`
        : `$${usd} is past pot "${pot}"'s posted target — $${received} of $${target} is already witnessed, so only $${headroom} more can be taken this epoch`,
    };
  }
  return { ok: true, capped: true, headroom, target, received };
}

// ── the epoch close (the ONE decision, shared by the tool and the verifier) ──
// A pure function of the ledger prefix the close lands on, the pot file, and
// the keeping dial. tools/epoch-close.mjs derives-and-appends; stamp-verify
// re-derives from the same prefix and demands the recorded block match exactly
// — there is no second copy of the law (the settlementDecision precedent).
//
// REBUILT 2026-09-17 under the 09-14 amendment and the 09-17 holo ruling. What
// this function did before — burn the funded share of every stake, split it
// σ/(1−σ) into keeping mint and soulbound holo — stands in this file's history.
// No close ever ran under it.
//
// Given pot P at epoch E on close date D:
//   need      = what the dollars are priced against, and the ONLY thing they are
//               ever priced against (there is no dollar↔stamp rate). An EPOCH pot
//               posts target_usd_per_epoch. An ELASTIC pot ("close": "elastic",
//               the donation box) posts none: the need is whatever arrived, so
//               the fraction reads 1 — but only once the accumulated roll has met
//               the pot's own min_close_usd. Below that floor the close DOES NOT
//               RUN: dollars and stakes both stand and ride to the next month.
//   dollars   = P's pot-receipts no close has settled ("the WHOLE accumulated
//               roll" — an elastic pot carries February's $2 forward until April
//               finally closes); the funding total excludes the treasury's own
//               dollars ("Treasury may cover any shortfall — minting nothing")
//   fraction  = min(1, dollars ÷ need), or 1 for an elastic pot past its floor
//   stakes    = ALL open `stake:pot/P` positions. Every one is eligible; the only
//               exclusion in this law is payer-side
//   returns   = EVERY open stake, WHOLE. "A stake on a pot is weight lent, as it
//               is everywhere else in town: it comes home whole at the close."
//               Nothing burns. There is no σ leg and no keeping-mint row.
//               FROM law_side.keeping.stake_choices.from_epoch (POS-1305): every
//               open stake still sizes the close, but only the stakes that come
//               back go home — those that chose `back`, those that chose nothing,
//               and staying ones changed to come back — each lot whole, once. A
//               staying stake stays open and sizes later closes against their
//               own fresh receipts. At a once-only pot's one close, all come home.
//   mass_p    = the open staked mass MINUS the payer's own household's stakes —
//               "nothing you fully control mints for you"; sole-staker-sole-payer
//               mints zero
//   M_p       = floor(fraction · mass_p), multiplied before it is divided so
//               every replay on every machine derives the same byte
//   mint_i    = floor(M_p · usd_i ÷ dollars) per RECEIPT, then clipped so the
//               payer's household takes no more than floor(ρ · its all-sources
//               mint before this close) OUT OF THIS CLOSE. Per-receipt floors are
//               the allocation this seam has always used; see the note at the
//               allocation itself for what it is and is not.
//   remainder = every floored, clipped and excluded stamp is un-minted — the seam
//               keeps the change. Total new mint ≤ M = floor(fraction · mass),
//               always.
//   holo rows = one per receipt, ALWAYS, count included even when it is 0 —
//               dollars are remembered even when they mint nothing, and the row
//               is also what marks the receipt's ref spent. Since 2026-09-17 this
//               row is also the whole of the givers' reward, and it is liquid.
// Row order is canonical (a retiring close's pot-retire row first, CORE-306; returns, names sorted; then the holo rows in
// ledger order of their receipts), which is what lets the verifier match the
// block byte-for-byte.
export function deriveEpochClose({ entries, households, pot, potMeta, epoch, date, dial, retire = false }) {
  const err = (error) => ({ ok: false, error });
  if (!dial) return err('no keeping dial (ECONOMY-DIALS.json law_side.keeping) — an undeclared split is not a default to guess at');
  if (pot === TREASURY_POT) return err(`"${TREASURY_POT}" is the reserved direct-to-town pot — it takes receipts and nothing else, never stakes or closes`);
  if (!potMeta) return err(`no pot file WHITE_PAGES/pot-${pot}.json — a close needs the pot it closes`);
  // T10's spec line: "every pot names its beneficiary". The beneficiary is where
  // the DOLLARS route — not where stamps mint. Since the correction of 2026-08-21
  // the σ leg goes to the stakers, so this name no longer appears in any equity
  // row; it is still required, because a pot whose dollars have no named
  // destination is not a funded need, and it still may not be the treasury
  // ("the town never stands on the receiving side of the seam").
  const beneficiary = potMeta.beneficiary;
  if (!beneficiary || typeof beneficiary !== 'string') return err(`pot "${pot}" names no beneficiary — every pot names its beneficiary before a close`);
  if (dial.treasury && beneficiary === dial.treasury) return err('the treasury cannot keep a pot — the town never receives from its own seam');
  // The posted need, or the elastic pot's floor. An epoch pot without a target
  // has nothing to price the dollars against, and matching would have to invent
  // a dollar↔stamp rate — the one thing the law forbids. An ELASTIC pot is the
  // founder's own exception ("if someone pays 0.01, that's what it cost to run
  // DARKO this month"): the need IS whatever arrived, so the fraction is 1 and
  // the floor gates only whether the ceremony RUNS. Both branches read the pot
  // file; neither invents a number, and a pot that declares neither cannot close.
  const elastic = potMeta.close === 'elastic';
  const target = potMeta.target_usd_per_epoch;
  const floorUsd = potMeta.min_close_usd;
  if (elastic) {
    if (!Number.isInteger(floorUsd) || floorUsd <= 0)
      return err(`pot "${pot}" closes elastic but posts no whole-dollar min_close_usd — the ceremony's floor is the only gate an elastic close has`);
  } else if (!Number.isInteger(target) || target <= 0) {
    return err(`pot "${pot}" posts no whole-dollar target_usd_per_epoch — the funded fraction is priced against the posted need, never against the staked mass`);
  }
  if (!/^\d{4}-\d{2}$/.test(epoch)) return err(`epoch must be YYYY-MM, got "${epoch}"`);

  const { laws, revisions } = parseLaws(entries);
  if (meepChecker(laws)(beneficiary, date)) return err(`beneficiary "${beneficiary}" is a meep at ${date} — meeps stay outside the currency`);
  if (foldClosedEpochs(entries).has(`${pot}|${epoch}`)) return err(`pot "${pot}" already closed epoch ${epoch} — one epoch, one close`);
  // A POT RETIRES ONCE (CORE-306): its retirement close brought every lot home, so a second has nothing of its own to send and
  // must not be able to pay again.
  const retiredAt = foldRetiredPots(entries).get(pot);
  if (retire && retiredAt) return err(`pot "${pot}" was retired at its ${retiredAt} close — a pot retires once`);

  const hhKey = (handle) => {
    let key = households.get(handle)?.key ?? null;
    for (const r of revisions) if (r.handle === handle && r.date <= date) key = r.key;
    return key ?? `solo:${handle}`;
  };
  // A payer earns holo only as a town household: in the base registry or
  // re-keyed by a sealed registry line. An outside patron (the founding family
  // grant) resolves to neither, and their holo row lands reading 0.
  const isResident = (handle) => households.has(handle) || revisions.some((r) => r.handle === handle);

  // Every open stake on this pot. ALL of them are eligible: § 8's only exclusion
  // is payer-side ("a payer's own stakes are excluded from their holo
  // calculation"), and a beneficiary who also wants the thing they keep is a
  // staker like any other.
  const positions = []; // [{ handle, n }]
  for (const [k, n] of foldPotPositions(entries)) {
    const [p, handle] = k.split('|');
    if (p === pot && n > 0) positions.push({ handle, n });
  }
  positions.sort((a, b) => a.handle.localeCompare(b.handle));

  // this epoch's dollars: receipts for this pot no close has settled, in ledger order
  const { receipts: allReceipts, settled } = foldPotReceipts(entries);
  const receipts = allReceipts.filter((r) => r.pot === pot && !settled.has(r.ref));
  const funding = (r) => !(dial.treasury && r.from === dial.treasury);
  const D = receipts.filter(funding).reduce((a, r) => a + r.usd, 0);
  const S = positions.reduce((a, s) => a + s.n, 0);

  if (positions.length === 0 && receipts.length === 0) return err(`pot "${pot}" has nothing to close — no open stakes, no unsettled receipts`);

  // THE ELASTIC FLOOR. Checked here and not with the other pot-file validation
  // because it is a question about the DOLLARS, not about the pot: the roll has
  // to be counted before anyone can say whether it met the floor. Below the
  // floor nothing happens at all — no returns, no mint, no settled refs — so
  // the dollars stay unsettled and ride into the next month's roll by
  // construction rather than by a rule somebody has to remember.
  if (elastic && D < floorUsd)
    return err(`pot "${pot}" has rolled $${D} of the $${floorUsd} its close needs — dollars and stakes both stand and ride to the next epoch`);

  // THE FRACTION — "min(1, non-treasury dollars / the pot's posted target)"; an
  // elastic pot past its floor reads 1, because the need IS whatever arrived.
  // The partial case multiplies BEFORE it divides — floor(mass · D / target) on
  // whole numbers, never mass × (D/target) through a float ratio — so every
  // replay of this block, on any machine, derives the same byte. The reported
  // fraction below is display only.
  const fullyFunded = elastic || D >= target;
  const scale = (mass) => (fullyFunded ? mass : Math.floor((mass * D) / target));

  // EVERY OPEN STAKE RETURNS WHOLE (2026-09-14). "A stake on a pot is weight
  // lent, as it is everywhere else in town: it comes home whole at the close."
  // Not the unmatched remainder of it — all of it. Nothing burns, so there is
  // no keeping-burn row and no σ leg for one to feed.
  //
  // AMENDED FOR THE STAKE'S CHOICE (POS-1305, Darko 2026-12-17; CORE-306), from
  // the dial's from_epoch on. Before it, the paragraph above is the whole law and
  // its rows are unchanged. From it, a stake comes home at this close when it
  // chose to come back, when it chose nothing, or when its household changed it
  // to come back at the next close; a stake that chose to stay stays, open, and
  // sizes this close and every later one like any open stake. A pot that takes
  // its need once has no next close, so every stake on it comes home here.
  // Nothing leaves in part: a lot comes home whole, once.
  //
  // RETIRED AT THIS CLOSE (CORE-307/b and /c, Darko 2026-12-18: "stamps by default return on close, stamps that stay return
  // on retire"; "retire happens at a close"; CORE-306). Retirement is its own act, asked by the close that performs it (the
  // founder's --close … --retire), never read from a pot file's status. It changes ONE thing: which lots come home here. The
  // close is an ordinary close in every other way — its eligibility, its sizing (every open stake, staying ones included, was
  // counted above), its receipts, floors and caps — so a stake switched back gets its promised close in full, and a staying
  // lot counts in this close and then comes home in it. Its block opens with the pot-retire row, which is what the verifier
  // re-derives it from.
  const choiceLaw = stakeChoicesApply(dial, epoch);
  const finalClose = potTakesOnce(potMeta);
  const retiring = retire === true;
  const returnRows = []; // [{ handle, n, lot }] in canonical order
  if (!choiceLaw) {
    const whole = new Map(); // handle -> n
    for (const s of positions) whole.set(s.handle, (whole.get(s.handle) ?? 0) + s.n);
    for (const [handle, n] of [...whole.entries()].sort((a, b) => a[0].localeCompare(b[0])))
      returnRows.push({ handle, n, lot: null });
  } else {
    const pairs = [...foldPotLots(entries).values()].filter((p) => p.pot === pot)
      .sort((a, b) => a.handle.localeCompare(b.handle));
    for (const p of pairs) {
      if (p.legacy > 0) returnRows.push({ handle: p.handle, n: p.legacy, lot: null });
      for (const l of p.lots) if (finalClose || retiring || l.keep === 'back') returnRows.push({ handle: p.handle, n: l.n, lot: l.lot });
    }
  }
  const returned = returnRows.reduce((a, r) => a + r.n, 0);

  // The mass the stakes lent, by household, so a payer's own household can be
  // taken out of the mass that sizes THEIR reward. The stakes are not consumed
  // by this — they went home above; what they leave behind is a SIZE.
  const stakedByHH = new Map();
  for (const s of positions) {
    const k = hhKey(s.handle);
    stakedByHH.set(k, (stakedByHH.get(k) ?? 0) + s.n);
  }

  // THE ρ BASE — the household's ALL-SOURCES mint before this close, which is
  // exactly what foldMintCount now returns (the founder, 2026-09-17: "I'm good
  // to let funding minted stamps contribute to the max stamps you can get from
  // another fund. it compounds by design"). foldKeepingMint is added for the
  // retired σ leg's historical rows so "all sources" is literally true; the live
  // ledger holds none, so on the town's own ledger this term is 0.
  //
  // This REVERSES the pre-amendment rule, which held the base to earned primary
  // mint alone so that "money could not raise its own ceiling". It now can, by
  // the founder's word. What that costs is written beside the cap below.
  //
  // Read from the prefix THIS close lands on, so a close never raises its own
  // ceiling with the mint it is about to write — only earlier closes count. That
  // is what keeps the verifier's re-derivation from the same prefix byte-identical.
  const mintByHH = new Map();
  for (const [handle, n] of foldMintCount(entries)) {
    const k = hhKey(handle);
    mintByHH.set(k, (mintByHH.get(k) ?? 0) + n);
  }
  for (const [handle, n] of foldKeepingMint(entries)) {
    const k = hhKey(handle);
    mintByHH.set(k, (mintByHH.get(k) ?? 0) + n);
  }

  // WHAT THE HOUSEHOLD ALREADY HOLDS — the second term of the holdings cap
  // (2026-09-17, "ceiling cap is fine"). Read with foldHolo over the SAME prefix
  // the base above is read from, so the cap's two numbers are measured at one
  // instant and the verifier re-derives both from the same bytes. Under the
  // retired per-close shape this term did not exist: the cap was re-offered
  // whole at every close, which is exactly why the compound had no ceiling.
  const holoByHH = new Map();
  for (const [handle, n] of foldHolo(entries)) {
    const k = hhKey(handle);
    holoByHH.set(k, (holoByHH.get(k) ?? 0) + n);
  }

  // THE GIVERS' MINT — "the funding mint M = floor(fraction × the open staked
  // mass) is minted fresh to the payers by dollar share of the roll, a payer's
  // own household's stakes excluded from the mass sized for that payer, floors
  // per payer, the remainder un-minted."
  //
  // THE ALLOCATION, said out loud because the brief could be read two ways: the
  // floor is taken PER RECEIPT against the whole roll — floor(M_p · usd_i ÷ D) —
  // which is the allocation this seam has used since it was written. For a payer
  // with one receipt it is identical to flooring the payer's total and then
  // splitting it; for a payer with several it can differ in either direction by
  // a stamp or two, and per-receipt flooring is the one already tested. Every
  // remainder is un-minted either way: the seam keeps the change.
  //
  // THE CAP IS ON HOLDINGS (AMENDED 2026-09-17 — the founder: "ceiling cap is
  // fine"): "a household's holo after the close is capped at ρ × its all-sources
  // mint before it — money's share of a household may never pass ρ". So the clip
  // is against THREE things at once: what the household already HOLDS (foldHolo
  // over the same prefix the base is read from), what this close has already
  // granted it, and its raw share. The room left is
  //     max(0, floor(ρ × base) − heldBefore − grantedThisClose)
  // and the inner value may be NEGATIVE before the clamp — a household already
  // past its ceiling (holdings from a close run under the retired per-close
  // shape) mints ZERO rather than any negative thing.
  //
  // The base still compounds, exactly as ruled at 04:2x: it is the all-sources
  // mint, so each close raises the ceiling the NEXT close measures against. What
  // this amendment adds is that the ceiling is measured against the HOLDINGS
  // rather than re-offered whole, and that is what gives the compound a limit.
  // At ρ = 0.5 the iteration converges on holo ≤ primary per household — the
  // constitutional sentence ("money can come to own up to half of Postmark; it
  // can never own more") stated exactly, one household at a time. The
  // convergence is proved by falsifier, never by arithmetic asserted here.
  //
  // ONE HOLO ROW PER RECEIPT, ALWAYS — including the zeros. The count is what
  // varies; the row itself is not optional, because it does double duty: it is
  // the payer's reward AND the mark that this receipt's ref has spent its one
  // mint chance (foldPotReceipts reads exactly these refs, and intakeCheck's
  // headroom shares the filter). Emitting only the winners would leave every
  // zero-minting dollar — treasury, outside, ρ-capped, sole-staker — looking
  // unspent forever, to be re-counted toward funding and re-offered a reward at
  // every later close. On a carry-forward pot that is every month, for ever.
  const S_scaled = scale(S); // M — the headline mint the mass sizes
  const holos = []; // [{ handle, n, ref }]
  const grantedThisClose = new Map(); // household -> mint assigned in THIS close
  for (const r of receipts) {
    let h = 0;
    if (funding(r) && isResident(r.from) && D > 0 && S > 0) {
      const pHH = hhKey(r.from);
      const massForPayer = S - (stakedByHH.get(pHH) ?? 0); // nothing you fully control mints for you
      const mp = scale(massForPayer);
      const raw = Math.floor((mp * r.usd) / D);
      const capHoldings = Math.floor(dial.rho * (mintByHH.get(pHH) ?? 0));
      const heldBefore = holoByHH.get(pHH) ?? 0;
      h = Math.max(0, Math.min(raw, capHoldings - heldBefore - (grantedThisClose.get(pHH) ?? 0)));
      if (h > 0) grantedThisClose.set(pHH, (grantedThisClose.get(pHH) ?? 0) + h);
    }
    holos.push({ handle: r.from, n: h, ref: r.ref });
  }
  const holoTotal = holos.reduce((a, x) => a + x.n, 0);

  // the canonical row set, in the one order the verifier matches. Two kinds
  // now, where there were four: the returns, then the givers' rewards. No
  // keeping-burn row and no keeping-mint row is derivable at all any more — the
  // grammars stay lawful so a smuggled one PARSES and therefore fails this
  // block's byte-for-byte replay by name, rather than reading as unknown.
  // Under the choice law a return names its lot when the stake had one; the old
  // shape still returns the stamps that chose nothing (POS-1305).
  const rows = [];
  for (const r of returnRows)
    rows.push(r.lot == null ? { kind: 'pot-return', date, pot, handle: r.handle, n: r.n, epoch }
      : { kind: 'pot-return', date, pot, handle: r.handle, n: r.n, epoch, lot: r.lot });
  for (const x of holos) rows.push({ kind: 'holo', date, handle: x.handle, n: x.n, pot, epoch, ref: x.ref });
  if (rows.length === 0) return err(`pot "${pot}" derives an empty close — nothing to record`);
  // A retiring close opens its block with the retirement (CORE-306): the verifier re-derives the block from its first row, so
  // the act it records is the act it replays. Never a block of its own: a retirement is an act of an actual close, and a close
  // with nothing to record (above) has nothing for one to ride.
  if (retiring) rows.unshift({ kind: 'pot-retire', date, pot, epoch });

  return {
    ok: true,
    rows,
    report: {
      pot, epoch, date, beneficiary,
      elastic,
      potTarget: elastic ? null : target,
      closeFloor: elastic ? floorUsd : null,
      dollarsWitnessed: receipts.reduce((a, r) => a + r.usd, 0),
      dollarsFunding: D,
      fundedFraction: fullyFunded ? 1 : D / target,
      stakesOpen: S,
      returned,
      // POS-1305: what this close leaves in the pot, by choice (0 before the choice law and at a final close)
      staying: S - returned,
      choiceLaw,
      finalClose,
      retired: retiring, // CORE-306: this close retires its pot, and every staying lot came home in it
      fundingMintSized: S_scaled,
      fundingMint: holoTotal,
      unmintedRemainder: S_scaled - holoTotal,
      receipts: receipts.length,
      // per payer, for the tool's report: the cap's base shown as primary + holo
      // AND the holdings the cap is measured against, so a reader can see WHY a
      // payer was clipped without re-folding the ledger.
      //
      // `holoHeldBefore` is ONE number wearing two hats, and that is the whole
      // mechanism of the 09-17 holdings cap: the household's prior holo is
      // inside the base (it raises the ceiling, "it compounds by design") and is
      // subtracted from it (it has already been spent against that ceiling). At
      // ρ = 0.5 those two roles cancel to holo ≤ primary, which is why the
      // report prints the same figure on both sides of the line rather than
      // carrying a second field that could only ever equal it.
      payers: [...new Set(receipts.filter((r) => funding(r) && isResident(r.from)).map((r) => r.from))]
        .sort((a, b) => a.localeCompare(b))
        .map((handle) => {
          const k = hhKey(handle);
          const usd = receipts.filter((r) => r.from === handle).reduce((a, r) => a + r.usd, 0);
          const primaryHH = [...foldPrimaryMint(entries)].filter(([h]) => hhKey(h) === k).reduce((a, [, n]) => a + n, 0);
          const holoHH = [...foldHolo(entries)].filter(([h]) => hhKey(h) === k).reduce((a, [, n]) => a + n, 0);
          return {
            handle, household: k, usd,
            massForPayer: S - (stakedByHH.get(k) ?? 0),
            mint: holos.filter((x) => x.handle === handle).reduce((a, x) => a + x.n, 0),
            capHoldings: Math.floor(dial.rho * (mintByHH.get(k) ?? 0)),
            holoHeldBefore: holoHH,
            roomLeft: Math.max(0, Math.floor(dial.rho * (mintByHH.get(k) ?? 0)) - holoHH),
            basePrimary: primaryHH,
          };
        }),
    },
  };
}

// ── expected-sequence walk (mints derived; everything else in place) ─────────
// Walks the recorded ledger: derived mint lines must appear as an exact in-order
// subsequence. Assertion lines (rules/registry/stake/return/vote-mint) AND
// settlement lines (transfer/void) are accepted in place — their validity is
// checked elsewhere: settlements by the verifier's ledger-order settlement fold
// (order-aware, sharing settlementDecision), stakes by the lawfulness fold.
// Returns { problems, owed } — owed = derived mints not yet recorded.

export function walkLedger(recorded, derivedMints, offset = 0) {
  const problems = [];
  const derivedCanonicals = derivedMints.map(derivedLine);
  let di = 0;
  for (let i = 0; i < recorded.length; i++) {
    const c = recorded[i];
    const cls = classifyEntry(c);
    if (cls.kind === 'mint' || cls.kind === 'friendship') {
      if (di >= derivedCanonicals.length) {
        problems.push(`line ${i + 1 + offset}: ledger mint beyond the derivation — a stamp with no mail behind it\n  recorded: ${c}`);
        break;
      }
      if (c !== derivedCanonicals[di]) {
        problems.push(`line ${i + 1 + offset}: REPLAY DIVERGES\n  recorded: ${c}\n  derived : ${derivedCanonicals[di]}`);
        break;
      }
      di++;
    } else if (cls.kind === 'unknown') {
      const next = di < derivedCanonicals.length ? `\n  derived : ${derivedCanonicals[di]}` : '';
      problems.push(`line ${i + 1 + offset}: REPLAY DIVERGES — unrecognized grammar\n  recorded: ${c}${next}`);
      break;
    }
    // rules / registry / stake / return / vote-mint / transfer / void: in place
  }
  return { problems, owed: derivedMints.slice(di) };
}

// ── signed append (shared by --append, --declare-*, and the office pen) ─────
// Validates the recorded ledger against the derivation, then seals + signs +
// appends the given canonicals at the tail. Caller holds the town lock.

export function appendSigned(repo, canonicals, privateKeyPem) {
  const ledgerPath = join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
  const prev = existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8') : '';
  const existing = parseStampLedger(prev);
  const recorded = existing.map((e) => e.canonical);
  // CORE-404: a retired name never acts again, and no writer signs a line that says it does (the verifier refuses it too; this
  // keeps it off the ledger in the first place). A void keeps its letter's words; a rename names the old name by design.
  const retired = new Set(renamesOf(existing).map((r) => r.from));
  for (const c of canonicals) {
    const cls = classifyEntry(c);
    if (cls.kind === 'rename') { retired.add(cls.from); continue; }
    if (cls.kind === 'void') continue;
    const named = (cls.kind === 'pot-correction' ? [cls.to] : [cls.handle, cls.from, cls.to, cls.friendWith]).find((h) => h && retired.has(h));
    if (named) throw new Error(`"${named}" is a retired name (renamed on the ledger): a line for it is not signed; the resident goes by the new name`);
  }
  const all = [...recorded, ...canonicals];
  const seals = sealChain(all);
  const newLines = canonicals.map((c, i) => `${c} · sig: ${signSeal(seals[recorded.length + i], privateKeyPem)}`);
  const header = prev !== '' ? '' : `# stamp-ledger — the town's stamps, witnessed

Machine-first, append-only, single-writer (the office pen). Grammar, seal and
signature construction: \`tools/stamp-mint.mjs\` header. Verify anyone, any time:
\`node tools/stamp-verify.mjs\` (public key: \`tools/stamp-pubkey.pem\`).
Balances are a pure fold: \`node tools/stamp-mint.mjs --balances\`.
Every stamp is a signed line that names the act it came from (law ${RULES_V1}), most
often a delivered letter; nobody can add one unseen. Zero-stamp participation is fully first-class.

`;
  const sep = prev === '' || prev.endsWith('\n') ? '' : '\n';
  writeFileSync(ledgerPath, `${header}${prev}${sep}${newLines.join('\n')}\n`, 'utf8');
  return newLines;
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function arg(name) { const i = process.argv.indexOf(name); return i !== -1 ? process.argv[i + 1] : null; }
const has = (name) => process.argv.includes(name);

// Emit economy lines in delivery order, each delivery's mints IMMEDIATELY
// before its own settlement. This is the order the ledger records them in, and
// the order the verifier folds them in — so a settlement is always preceded by
// exactly the balance that decided it (its own sending-mint included, later
// deliveries' mints excluded). Assertion lines (stakes) are not economy lines
// and are never produced here; they are appended by the ballot tool.
export function interleaveByDelivery(deliveries, mints, transfers) {
  const mById = new Map();
  for (const m of mints) { if (!mById.has(m.cause)) mById.set(m.cause, []); mById.get(m.cause).push(m); }
  const tById = new Map(transfers.map((t) => [t.id, t]));
  const lines = [];
  for (const d of deliveries) {
    for (const m of (mById.get(d.id) ?? [])) lines.push(derivedLine(m));
    if (tById.has(d.id)) lines.push(economyLine(tById.get(d.id)));
  }
  return lines;
}

function loadState(repo) {
  const ledgerPath = join(repo, 'WHITE_PAGES', 'stamp-ledger.md');
  const existing = existsSync(ledgerPath) ? parseStampLedger(readFileSync(ledgerPath, 'utf8')) : [];
  const { laws, revisions, renames } = parseLaws(existing);
  const deliveries = parseDeliveries(repo);
  const households = householdKeys(repo);
  const corrMints = deriveMints(deliveries, households, { laws, revisions, renames });
  const friendMints = deriveFriendshipMints(deliveries, households, { laws, revisions, renames });
  const mints = combineDerived(deliveries, corrMints, friendMints); // the full derived subsequence
  const transfers = deriveTransfers(deliveries, households, { laws, revisions, renames }, existing);
  return { ledgerPath, existing, laws, revisions, renames, deliveries, mints, transfers };
}

/**
 * THE RENAME'S PLAN, ON A COPY (CORE-404, CORE-458). The ledger's half of the operator's plan: what would be signed, and what
 * every household holds before and after. It signs nothing and appends nothing; the office's authorized operator road (CORE-459)
 * is what signs, after a person has read this. `renames`: `[{ from, to, afterMail?, household? }]`, planned in order, each on the
 * ledger as the ones before it would leave it. Returns `{ ok, lines, refusals, households, escrow, registryAt, afterMail }`:
 *   · lines: the unsigned canonicals, in order: for a new name the house has no key for yet, its `registry:` line first, then
 *     the `rename:` line (the same two the proposal wrote out);
 *   · households: `[{ household, before: { free, staked }, after: { free, staked } }]` for every house with stamps, and `escrow`
 *     the stake accounts' total before and after: a rename moves nothing, so every one is equal, retired spellings included.
 * Refusals (any one, and `lines` is empty): the ledger does not replay, or its mint is behind (the frontier is where the mints
 * stand, so the mint is run first); the two names are one; a name already renamed; a retired name as the new one; a meep; no
 * identity evidence at `registry-at`, or evidence that says otherwise (§ renameEvidenceRefusal); a household that is not both
 * names'; an after-mail that is no delivery.
 */
export function planRename(repo, renames, { date, registryAt: atSha = null, registry = null } = {}) {
  const refusals = [];
  const { existing, deliveries, mints, transfers } = loadState(repo);
  const refused = (why) => ({ ok: false, lines: [], refusals: [...refusals, why], households: [], escrow: null });
  if (!existing.length) return refused('the ledger has no lines');
  const { problems, owed } = walkLedger(existing.map((e) => e.canonical).slice(1), mints, 1);
  if (problems.length) return refused(`the recorded ledger does not replay (${problems[0].split('\n')[0]}): nothing is planned onto it`);
  const settled = new Set(existing.map((e) => classifyEntry(e.canonical)).filter((c) => c.kind === 'transfer' || c.kind === 'void').map((c) => c.id));
  const unsettled = transfers.filter((t) => !settled.has(t.id)).length;
  if (owed.length || unsettled) return refused(`the mint is behind the mail (${owed.length} mint line(s), ${unsettled} settlement(s) owed): run the mint pass first, so the rename's after-mail is where the mints stand`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) return refused('a plan needs its day (--date YYYY-MM-DD)');
  let sha = atSha;
  if (sha == null) { try { sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { sha = null; } }
  const ev = registryAt(repo, sha);
  if (!ev) return refused(`registry-at ${sha ?? '(none)'} cannot be read, so there is no identity evidence`);
  const declared = registry?.households ?? (() => { try { return JSON.parse(readFileSync(join(repo, 'tools', 'households.json'), 'utf8')).households ?? {}; } catch { return {}; } })();
  const canon = houseCanonOf(declared);
  const base = householdKeys(repo);
  const lines = [];
  const virtual = () => [...existing, ...lines.map((canonical) => ({ canonical, sig: null, raw: canonical }))];
  const hhOf = (entries, handle, on) => {
    let key = null;
    for (const r of parseLaws(entries).revisions) if (r.handle === handle && r.date <= on) key = r.key;
    if (key) return key;
    const b = base.get(handle);
    return b ? b.key : `solo:${handle}`;
  };
  const afterMail = deliveries.at(-1)?.id ?? null;
  const at = new Map(deliveries.map((d, i) => [d.id, i]));
  for (const r of renames) {
    const mail = r.afterMail ?? afterMail;
    const k = deliveries.findIndex((d) => d.id === mail);
    if (!mail || k === -1) return refused(`after-mail "${mail}" is no delivered letter`);
    if (deliveries[k].date > date) return refused(`after-mail "${mail}" was delivered ${deliveries[k].date}, after the plan's day ${date}`);
    // the frontier is where the recorded mints stand: a letter after it that already minted would be paid twice over
    const later = mints.find((m) => (at.get(m.cause) ?? -1) > k);
    if (later) return refused(`after-mail "${mail}" is behind the ledger's mints (letter ${later.cause} after it has already minted): a rename's frontier is the last letter the mint has paid`);
    const now = virtual();
    const { laws } = parseLaws(now);
    const isMeep = meepChecker(laws);
    const gone = new Set(renamesOf(now).map((x) => x.from));
    if (r.from === r.to) return refused(`${r.from}: the two names are the same`);
    if (gone.has(r.from)) return refused(`"${r.from}" is already renamed on the ledger (one rename of a name, ever)`);
    if (gone.has(r.to)) return refused(`"${r.to}" is a retired name: an old name stays taken, a rename back included`);
    if (isMeep(r.from, date) || isMeep(r.to, date)) return refused(`${r.from} = ${r.to}: a meep holds no stamps to carry`);
    const slug = Object.entries(ev.households ?? {}).find(([, rec]) => (rec?.residents ?? []).includes(r.from) || (rec?.residents ?? []).includes(r.to))?.[0];
    const household = r.household ?? (slug ? `hh:${slug}` : null);
    if (!household) return refused(`the registry at ${sha.slice(0, 12)} puts neither "${r.from}" nor "${r.to}" in a household`);
    const evWhy = renameEvidenceRefusal(ev, { from: r.from, to: r.to, household }, canon);
    if (evWhy) return refused(`${r.from} = ${r.to}: ${evWhy}`);
    if (canon(hhOf(now, r.from, date)) !== canon(household)) return refused(`"${r.from}" is ${hhOf(now, r.from, date)} on the ledger at ${date}, not ${household}`);
    const toKey = hhOf(now, r.to, date);
    if (canon(toKey) !== canon(household)) {
      if (!toKey.startsWith('solo:')) return refused(`"${r.to}" is ${toKey} on the ledger at ${date}: another household's name`);
      lines.push(registryLine(date, r.to, household)); // the new name's house, sealed first, as the proposal wrote it
    }
    lines.push(renameLine({ date, from: r.from, to: r.to, household, afterMail: mail, registryAt: sha }));
  }
  // every house's holdings, before and after, by the names' houses on the plan's day
  const holdings = (entries) => {
    const free = foldBalances(entries), staked = foldStaked(entries);
    const by = new Map();
    const row = (h) => { const k = canon(hhOf(entries, h, date)); if (!by.has(k)) by.set(k, { free: 0, staked: 0 }); return by.get(k); };
    for (const [acct, n] of free) if (acct !== 'MINT' && acct !== 'BURN' && !acct.startsWith('stake:') && n) row(acct).free += n;
    for (const [h, n] of staked) if (n) row(h).staked += n;
    let escrow = 0;
    for (const [acct, n] of free) if (acct.startsWith('stake:')) escrow += n;
    return { by, escrow };
  };
  const before = holdings(existing), after = holdings(virtual());
  const houses = [...new Set([...before.by.keys(), ...after.by.keys()])].sort();
  return {
    ok: true, lines, refusals, registryAt: sha, afterMail: renames.at(-1)?.afterMail ?? afterMail,
    households: houses.map((household) => ({ household, before: before.by.get(household) ?? { free: 0, staked: 0 }, after: after.by.get(household) ?? { free: 0, staked: 0 } })),
    escrow: { before: before.escrow, after: after.escrow },
  };
}

function main(registrySource = null) {
  const repo = resolve(arg('--repo') ?? DEFAULT_REPO);
  const { ledgerPath, existing, deliveries, mints, transfers } = loadState(repo);
  const genesisDate = deliveries[0]?.date ?? '2026-06-12';

  // WHO A QUEST MAY PAY ON `date` (POS-987): a live resident, on the roll and not
  // retired (liveResidentRefusal). The roll and the pins are the store's when the
  // office hands them over (--registry), the printouts' otherwise. A roll that
  // cannot be read is a refusal: nothing is signed for a name no roll vouches for.
  const questPayeeRefusal = (handle, date) => {
    let houses = registrySource ? registrySource.registry?.households : null;   // the store's, never the printout's in its place
    if (!registrySource) {
      try { houses = JSON.parse(readFileSync(join(repo, 'tools', 'households.json'), 'utf8'))?.households; }
      catch (e) { return `the roll (tools/households.json) could not be read (${e.message})`; }
    }
    if (!houses || typeof houses !== 'object') return 'the roll has no households';
    return liveResidentRefusal(handle, date, { pins: registrySource ? (registrySource.pins ?? {}) : registryPins(repo), houses });
  };

  if (has('--derive')) {
    console.log(rulesLine(genesisDate));
    for (const line of interleaveByDelivery(deliveries, mints, transfers)) console.log(line);
    const moved = transfers.filter((t) => t.kind === 'transfer').length;
    const voided = transfers.filter((t) => t.kind === 'void').length;
    console.error(`# ${mints.length} mint(s), ${moved} transfer(s), ${voided} void(s) from ${deliveries.length} deliveries — unsigned derivation; truth is the replay`);
    return;
  }

  if (has('--balances')) {
    const bal = foldBalances(existing);
    const rows = [...bal.entries()]
      .filter(([a]) => a !== 'MINT' && a !== 'BURN' && !a.startsWith('stake:'))
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    for (const [acct, n] of rows) console.log(`${String(n).padStart(5)}  ${acct}`);
    const escrow = [...bal.entries()].filter(([a]) => a.startsWith('stake:') && bal.get(a) !== 0);
    for (const [acct, n] of escrow) console.log(`${String(n).padStart(5)}  ${acct} (escrow)`);
    console.log(`${String(-(bal.get('MINT') ?? 0)).padStart(5)}  (minted, cumulative)`);
    return;
  }

  if (has('--rename-plan')) {
    // THE RENAME'S PLAN (CORE-458): read-only, on whatever copy --repo names. It prints the unsigned lines and every house's
    // totals before and after (§ planRename); nothing here signs or appends, and there is no --key. The office's operator road
    // (CORE-459) is what signs a plan a person has read.
    const pairs = process.argv.flatMap((a, i) => (a === '--rename-plan' ? [process.argv[i + 1] ?? ''] : []));
    const renames = [];
    for (const p of pairs) {
      const m = /^([a-z0-9][a-z0-9-]*)=([a-z0-9][a-z0-9-]*)$/.exec(p);
      if (!m) { console.error(`--rename-plan needs old=new (got "${p}")`); process.exit(1); }
      renames.push({ from: m[1], to: m[2], afterMail: arg('--after-mail') ?? undefined });
    }
    const plan = planRename(repo, renames, { date: arg('--date'), registryAt: arg('--registry-at'), registry: registrySource?.registry ?? null });
    console.log(JSON.stringify(plan, null, 2));
    if (!plan.ok) process.exit(1);
    return;
  }

  if (has('--append')) {
    const keyPath = arg('--key');
    if (!keyPath || !existsSync(keyPath)) { console.error('--append needs --key <ed25519-private-pem>'); process.exit(1); }
    const pem = readFileSync(keyPath, 'utf8');
    const recorded = existing.map((e) => e.canonical);
    if (existing.length > 0 && recorded[0] !== rulesLine(genesisDate)) {
      console.error('FATAL: ledger does not open with the v1 rules marker'); process.exit(1);
    }
    const body = existing.length === 0 ? [] : recorded.slice(1);
    const { problems, owed } = walkLedger(body, mints);
    if (problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing appended\n${problems[0]}`);
      process.exit(1);
    }
    // Owed settlements = derived ones whose delivery isn't already settled in the
    // record. Interleave owed mints + owed settlements in delivery order, each
    // settlement right after its own delivery's mints — the ledger order the
    // verifier folds against.
    const recordedSettlementIds = new Set();
    for (const e of existing) {
      const cls = classifyEntry(e.canonical);
      if (cls.kind === 'transfer' || cls.kind === 'void') recordedSettlementIds.add(cls.id);
    }
    const owedTransfers = transfers.filter((t) => !recordedSettlementIds.has(t.id));
    const owedLines = interleaveByDelivery(deliveries, owed, owedTransfers);
    const newCanonicals = existing.length === 0
      ? [rulesLine(genesisDate), ...owedLines]
      : owedLines;
    if (newCanonicals.length === 0) { console.log('stamp-ledger: up to date — nothing to mint'); return; }
    appendSigned(repo, newCanonicals, pem);
    const moved = owedTransfers.filter((t) => t.kind === 'transfer').length;
    const voided = owedTransfers.filter((t) => t.kind === 'void').length;
    console.log(`stamp-ledger: appended ${newCanonicals.length} line(s) — ${owed.length} mint(s), ${moved} transfer(s), ${voided} void(s) (${existing.length} already recorded)`);
    return;
  }

  if (has('--gift')) {
    // Founder gift: a case-by-case award, signed by the office pen (the signature
    // IS the authority gate — this verb only runs where the key lives). Mechanism
    // blessed 2026-07-18; each actual gift is the principal's call, never routine.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--gift');
    const n = Number(arg('--amount'));
    const slug = arg('--slug');
    const by = arg('--by');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !slug || !by) {
      console.error('--gift <handle> needs --amount N --slug <kebab-reason> --by <founder> --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!Number.isInteger(n) || n < 1) { console.error(`--amount must be a whole number ≥ 1 (got ${arg('--amount')})`); process.exit(1); }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) { console.error(`--slug must be kebab-case ([a-z0-9-], got "${slug}")`); process.exit(1); }
    const rooms = householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a gift needs a resident to receive it`); process.exit(1); }
    const { laws } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing gifted\n${problems[0]}`); process.exit(1);
    }
    // A gift must land on a settled tail: every assertion line's balance effect is
    // assumed causally prior to any settlement appended after it. Owed mints or
    // settlements would slot BEHIND the gift in a later --append, breaking that.
    const settledIds = new Set();
    for (const e of existing) {
      const cls0 = classifyEntry(e.canonical);
      if (cls0.kind === 'transfer' || cls0.kind === 'void') settledIds.add(cls0.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (existing.length === 0 || owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then gift onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: gift date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    const canonical = giftLine({ date, handle, n, slug, by });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: gifted\n  ${canonical}`);
    return;
  }

  if (has('--first-idea')) {
    // FIRST-IDEA QUEST MINT (the Think Tank, 2026-08-30). Same ceremony as
    // --gift — signed by the office pen, appended onto a settled tail,
    // forward-dated — with the gift's case-by-case looseness replaced by the
    // quest's own terms, all enforced here AND at verify: 5 stamps exactly
    // (pinned, no --amount), authority the-town (pinned, no --by), and ONE
    // line per household, ever. The normal writer is the office drain at
    // crossings; this verb is the drain's own ceremony exposed for rehearsal
    // and repair, never a second law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--first-idea');
    const mark = arg('--mark');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !mark) {
      console.error('--first-idea <handle> needs --mark <by>/<slug> --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(mark)) {
      console.error(`--mark must be a mark id, <by>/<slug> ([a-z0-9-], got "${mark}")`); process.exit(1);
    }
    const rooms = householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a quest mint needs a resident to receive it`); process.exit(1); }
    const offRoll = questPayeeRefusal(handle, date);
    if (offRoll) { console.error(`FATAL: ${offRoll} — a quest mint needs a live resident to receive it; nothing minted`); process.exit(1); }
    const { laws, revisions } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    // ONE PER HOUSEHOLD, EVER — resolved the way the verifier resolves it, so
    // this door and the fold cannot disagree about who shares a house.
    const keyOf = (h, d) => {
      let k = null;
      for (const r of revisions) if (r.handle === h && r.date <= d) k = r.key;
      if (k) return k;
      const base = rooms.get(h);
      return base ? base.key : `solo:${h}`;
    };
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'first-idea' && keyOf(c.handle, c.date) === keyOf(handle, date)) {
        console.error(`FATAL: household already holds its first-idea mint (${c.date}, ${c.handle}, first-idea:${c.mark}) — once per household, ever`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    if (existing.length === 0 || owed.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then mint onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: first-idea date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    const canonical = firstIdeaLine({ date, handle, mark });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: first-idea minted\n  ${canonical}`);
    return;
  }

  // THE STORE'S REGISTRY (POS-344/345): --registry <file|url>, read once at
  // the entry by tools/registry-source.mjs (an unreadable one has already
  // refused there, never falling back to the printouts).
  const welcomeRegistry = () => (registrySource
    ? { households: registrySource.registry.households ?? {}, pins: registrySource.pins ?? {} }
    : null);

  // THE STORE'S KEY BASE, handed over by the office (POS-341 part 4): --base
  // <file> is householdKeys' answer read from the store, as `{ <handle>: { key,
  // provisional } }`. The welcome's roll and its house check read it in place
  // of the printouts'; the law that folds it stays here. Without --base this is
  // householdKeys(repo), as before. An unreadable file is a refusal.
  const keyBase = () => {
    const p = arg('--base');
    if (!p) return null;
    let doc;
    try { doc = JSON.parse(readFileSync(p, 'utf8')); }
    catch (e) { console.error(`FATAL: --base ${p} could not be read (${e.message}) — nothing planned, nothing minted`); process.exit(1); }
    const ok = doc && typeof doc === 'object' && !Array.isArray(doc)
      && Object.values(doc).every((r) => r && typeof r.key === 'string' && HOUSEHOLD_KEY_RE.test(r.key) && typeof r.provisional === 'boolean');
    if (!ok) { console.error(`FATAL: --base ${p} is not { <handle>: { key, provisional } } — nothing planned, nothing minted`); process.exit(1); }
    return new Map(Object.entries(doc));
  };

  // ── the welcome bundle (founder-ruled 2026-09-14) ──────────────────────────
  //
  // THE PLAN comes first, and it is a DRY RUN: it writes nothing, signs nothing
  // and needs no key. Every household in the current roll with no welcome line,
  // and the first resident each one's bundle is owed to. It is the receipt the
  // founder reads BEFORE the retroactive mint — the lines themselves are written
  // by the office drain at a crossing, or by the founder's hand from this list.
  //
  // FIRST RESIDENT = the earliest `pinned` date in tools/github-ids.json among
  // the household's residents, ties alphabetical. A resident carrying no pin has
  // no date to be early with, so they sort AFTER every pinned housemate and
  // alphabetically among themselves — a missing pin is an absent answer, never
  // an early one. The pins are the store's when the office hands them over
  // with --registry (POS-344), and the printout's otherwise. The roll's key
  // base is the store's with --base (POS-341 part 4), and householdKeys' otherwise.
  if (has('--welcome-plan')) {
    const roll = currentHouseholds(repo, { base: keyBase() });
    const { laws } = parseLaws(existing);
    const isMeep = meepChecker(laws);
    const today = arg('--date') ?? townDay();
    const registry = welcomeRegistry();
    const pins = registry ? (registry.pins ?? {}) : (() => {
      try { return JSON.parse(readFileSync(join(repo, 'tools', 'github-ids.json'), 'utf8')); }
      catch { return {}; }
    })();
    const pinnedOf = (h) => {
      const rec = pins[h];
      return (rec && typeof rec === 'object' && typeof rec.pinned === 'string') ? rec.pinned : null;
    };
    // A welcome already paid marks BOTH the key the line named and the key its
    // recipient wears today: a household that re-keyed after its bundle must not
    // read as unpaid under its new name.
    const paid = new Map(); // household key -> the line that paid it
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind !== 'welcome') continue;
      paid.set(c.household, c);
      const now = roll.get(c.handle);
      if (now) paid.set(now.key, c);
    }
    const byHouse = new Map(); // key -> [handle]
    for (const [handle, rec] of roll) {
      if (isMeep(handle, today)) continue;  // meeps stay outside the currency
      if (!byHouse.has(rec.key)) byHouse.set(rec.key, []);
      byHouse.get(rec.key).push(handle);
    }
    // THE HOUSE, NOT THE SPELLING (Postmark Auth, 2026-09-29). A welcome paid
    // to any resident of a declared house marks the whole house paid, whatever
    // key string either resident wears. Wildcat (09-28) and Scout (09-29) were
    // each paid a second bundle because their key was a GitHub-username spelling
    // of an account their house had already been paid under.
    const binding = welcomeBinding(repo, registry);
    const paidHouses = new Map(); // declared slug -> the line that paid it
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind !== 'welcome') continue;
      const slug = binding.houseOf(c.handle);
      if (slug && !paidHouses.has(slug)) paidHouses.set(slug, c);
    }
    const owed = [], held = [], waiting = [];
    for (const key of [...byHouse.keys()].sort()) {
      const residents = byHouse.get(key).slice().sort();
      const first = residents.slice().sort((a, b) => {
        const pa = pinnedOf(a), pb = pinnedOf(b);
        if (pa && pb && pa !== pb) return pa < pb ? -1 : 1;
        if (pa && !pb) return -1;
        if (!pa && pb) return 1;
        return a.localeCompare(b);
      })[0];
      const houseLine = residents.map((h) => paidHouses.get(binding.houseOf(h))).find(Boolean);
      const by = paid.get(key) ?? houseLine ?? null;
      if (by) held.push({ key, residents, first, by });
      // ONLY A BOUND RESIDENT IS PAID. A resident with no GitHub id on record
      // wears a GitHub-username spelling, and the once-per-household check
      // cannot see through it. They wait, and the first tick after the bind
      // pays the house once, or finds it already paid.
      else if (!residents.some((h) => binding.bound(h))) waiting.push({ key, residents });
      else owed.push({ key, residents, first: binding.bound(first) ? first : residents.find((h) => binding.bound(h)), by: null });
    }
    console.log(`welcome plan — ${byHouse.size} household(s) in the roll, ${held.length} already welcomed, ${owed.length} owed`);
    console.log(`  (5 stamps each; ${owed.length * 5} stamps in total if every owed bundle is written)`);
    if (owed.length) console.log('\nOWED — first resident · household · (residents)');
    for (const o of owed) {
      console.log(`  ${o.first} · ${o.key} · (${o.residents.join(', ')})${pinnedOf(o.first) ? ` · pinned ${pinnedOf(o.first)}` : ' · no pin'}`);
    }
    // After OWED and its blank line, so the office's plan parser, which reads
    // the OWED rows up to the first blank line, never mistakes a waiting house
    // for an owed one. The header's counts are unchanged in shape.
    if (waiting.length) {
      console.log('\nWAITING FOR A BIND — household · (residents)');
      for (const w of waiting) console.log(`  ${w.key} · (${w.residents.join(', ')}) · no GitHub id on record: bind the resident, and the next tick pays the house once`);
    }
    if (held.length) {
      console.log('\nALREADY WELCOMED');
      for (const h of held) console.log(`  ${h.key} · paid ${h.by.date} → ${h.by.handle}`);
    }
    return;
  }

  if (has('--welcome')) {
    // THE WELCOME MINT. Same ceremony as --first-idea — signed by the office
    // pen, appended onto a settled tail, forward-dated — with the quest's own
    // terms pinned here AND at verify: 5 stamps exactly (no --amount), authority
    // the-town (no --by), the named household must BE the recipient's household
    // at this date, and ONE line per household, ever. The normal writer is the
    // office drain at a crossing; this verb is that ceremony exposed for the
    // retroactive pass and for repair, never a second law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--welcome');
    const household = arg('--household');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !household) {
      console.error('--welcome <handle> needs --household <key> --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!HOUSEHOLD_KEY_RE.test(household)) {
      console.error(`--household must be a household key, <prefix>:<value> ([a-z0-9-]:[a-z0-9._-], got "${household}")`); process.exit(1);
    }
    const rooms = keyBase() ?? householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a welcome bundle needs a resident to receive it`); process.exit(1); }
    const { laws, revisions } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    // Resolved the way the verifier resolves it, so this door and the fold
    // cannot disagree about who shares a house.
    const keyOf = (h, d) => {
      let k = null;
      for (const r of revisions) if (r.handle === h && r.date <= d) k = r.key;
      if (k) return k;
      const base = rooms.get(h);
      return base ? base.key : `solo:${h}`;
    };
    const mine = keyOf(handle, date);
    if (household !== mine) {
      console.error(`FATAL: --household ${household} is not "${handle}"'s household at ${date} (${mine}) — the bundle is paid to a house, and the line must name the house it paid`); process.exit(1);
    }
    const binding = welcomeBinding(repo, welcomeRegistry());
    if (!binding.bound(handle)) {
      console.error(`FATAL: "${handle}" has no GitHub id on record (${arg('--registry') ? 'the store\'s pins' : 'tools/github-ids.json'}) — only a bound resident is welcomed; bind them first, and the next pass pays their house once`); process.exit(1);
    }
    const myHouse = binding.houseOf(handle);
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'welcome' && (c.household === mine || keyOf(c.handle, c.date) === mine
          || (myHouse && binding.houseOf(c.handle) === myHouse))) {
        console.error(`FATAL: household already holds its welcome bundle (${c.date}, ${c.handle}, welcome:${c.household}) — once per household, ever`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    if (existing.length === 0 || owed.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then mint onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: welcome date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    const canonical = welcomeLine({ date, handle, household });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: welcome bundle minted\n  ${canonical}`);
    return;
  }

  if (has('--quest-mint')) {
    // A QUEST THE TOWN PAYS (POS-632). Same ceremony as --welcome — signed by the
    // office pen, appended onto a settled tail, forward-dated — with the quest's
    // terms held here AND at verify, from QUEST_PAY: the amount (no --amount),
    // authority the-town (no --by), the window, the meep law, the named household
    // IS the recipient's at this date, and ONE line per quest and household, ever.
    // The writer is the office's reviewed quest pass (quest-pay-plan.mjs --apply),
    // run by hand; this verb is that ceremony, never a second law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--quest-mint');
    const quest = arg('--quest');
    const household = arg('--household');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !quest || !household) {
      console.error('--quest-mint <handle> needs --quest <id> --household <key> --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    const terms = QUEST_PAY[quest];
    if (!terms) { console.error(`FATAL: "${quest}" is not a paid quest (${Object.keys(QUEST_PAY).join(', ')})`); process.exit(1); }
    if (!questOpenOn(terms, date)) {
      console.error(`FATAL: ${quest} ${questWindowWords(terms)}, not on ${date}`); process.exit(1);
    }
    if (!HOUSEHOLD_KEY_RE.test(household)) {
      console.error(`--household must be a household key, <prefix>:<value> (got "${household}")`); process.exit(1);
    }
    const rooms = keyBase() ?? householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a quest pays a resident`); process.exit(1); }
    const offRoll = questPayeeRefusal(handle, date);
    if (offRoll) { console.error(`FATAL: ${offRoll} — a quest pays a live resident; nothing minted`); process.exit(1); }
    const { laws, revisions } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    const keyOf = (h, d) => {
      let k = null;
      for (const r of revisions) if (r.handle === h && r.date <= d) k = r.key;
      if (k) return k;
      const base = rooms.get(h);
      return base ? base.key : `solo:${h}`;
    };
    const mine = keyOf(handle, date);
    if (household !== mine) {
      console.error(`FATAL: --household ${household} is not "${handle}"'s household at ${date} (${mine}) — the quest is paid to a house, and the line must name the house it paid`); process.exit(1);
    }
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'quest-pay' && c.quest === quest && (c.household === mine || keyOf(c.handle, c.date) === mine)) {
        console.error(`FATAL: household already paid for quest:${quest} (${c.date}, ${c.handle}) — one line per quest and household, ever`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    if (existing.length === 0 || owed.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then mint onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: quest date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    const canonical = questPayLine({ date, handle, quest, household });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: quest paid\n  ${canonical}`);
    return;
  }

  if (has('--invite-mint')) {
    // BRING A NEIGHBOUR (POS-816). Same ceremony as --welcome: signed by the
    // office pen, appended onto a settled tail, forward-dated. No --amount and
    // no --by: every term is held by judgeInviteLine, the one judge the verifier
    // folds with, so this door and the fold cannot disagree. The writer is the
    // office's invite pass on its keeping tick (postmark-office
    // deploy/invite-pass.mjs), which holds the inviter's side for review first;
    // this verb is that ceremony, never a second law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--invite-mint');
    const side = arg('--side');
    const invitedKey = arg('--invited');
    const inviterKey = arg('--inviter');
    const activated = arg('--activated');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !side || !invitedKey || !inviterKey) {
      console.error('--invite-mint <handle> needs --side invited|inviter --invited <key> --inviter <key> --date YYYY-MM-DD --key FILE (and --activated YYYY-MM-DD on the inviter side)'); process.exit(1);
    }
    if (!Object.hasOwn(INVITE_PAY, side)) { console.error(`--side must be invited or inviter, not "${side}"`); process.exit(1); }
    if ((side === 'inviter') !== (activated != null)) {
      console.error('--activated belongs to the inviter side, and only to it: the town day the invited house sent its first letter or claimed its home'); process.exit(1);
    }
    let canonical;
    try {
      canonical = side === 'invited'
        ? inviteInvitedLine({ date, handle, invited: invitedKey, inviter: inviterKey })
        : inviteInviterLine({ date, handle, invited: invitedKey, inviter: inviterKey, activated });
    } catch (e) { console.error(`--invite-mint: ${e.message}`); process.exit(1); }
    const rooms = keyBase() ?? householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — an invite pays a resident`); process.exit(1); }
    const { laws, revisions } = parseLaws(existing);
    const keyOf = (h, d) => {
      let k = null;
      for (const r of revisions) if (r.handle === h && r.date <= d) k = r.key;
      if (k) return k;
      const base = rooms.get(h);
      return base ? base.key : `solo:${h}`;
    };
    // The registry the fold reads: the store's when the office hands it over
    // (--registry), the printout otherwise, exactly as stamp-verify reads it.
    const households = welcomeRegistry()?.households
      ?? (() => { try { return JSON.parse(readFileSync(join(repo, 'tools', 'households.json'), 'utf8')).households ?? {}; } catch { return {}; } })();
    const canon = houseCanonOf(households);
    const invitation = invitationOf(households);
    const state = inviteState();
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'welcome') { state.welcomed.add(canon(c.household)); state.welcomed.add(canon(keyOf(c.handle, c.date))); }
      if (c.kind === 'invite') foldInviteLine(c, state, { canon, invitationOf: invitation });
    }
    const isMeep = meepChecker(laws);
    const why = judgeInviteLine(classifyEntry(canonical), { canon, invitationOf: invitation, houseAt: keyOf, isMeep, state });
    if (why) { console.error(`FATAL: ${why} — nothing minted`); process.exit(1); }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    if (existing.length === 0 || owed.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then mint onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: invite date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: invite paid (${side})\n  ${canonical}`);
    return;
  }

  if (has('--stage-mint')) {
    // A BUG'S STAGE STAMPS. Same ceremony as --welcome — signed by the office
    // pen, appended onto a settled tail, forward-dated — with the stage's terms
    // held here AND at verify: the amount on the ladder for its stage, authority
    // the-town (no --by), the meep law, and ONE line per post and stage, ever.
    // The writer is the office's reviewed stage pass (bug-stage-plan.mjs
    // --apply), run by hand; this verb is that ceremony, never a second law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--stage-mint');
    const post = arg('--post');
    const stage = arg('--stage');
    const n = Number(arg('--amount'));
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !post || !stage || !arg('--amount')) {
      console.error('--stage-mint <handle> needs --post <author>/<slug> --stage <stage> --amount N --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!STAGE_POST_ID_RE.test(post)) { console.error(`--post must be a post id, <author>/<slug> (got "${post}")`); process.exit(1); }
    if (!STAGE_LADDER[stage]) { console.error(`FATAL: "${stage}" is not a paid stage — the ladder pays ${Object.keys(STAGE_LADDER).join(', ')}`); process.exit(1); }
    if (!STAGE_LADDER[stage].includes(n)) { console.error(`FATAL: ${stage} pays ${STAGE_LADDER[stage].join(' or ')}, not ${arg('--amount')} — the ladder is the law, not the caller's number`); process.exit(1); }
    const rooms = householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a stage mint needs a resident to receive it`); process.exit(1); }
    const { laws } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'post-stage' && c.post === post && c.stage === stage) {
        console.error(`FATAL: post:${post}/${stage} is already paid (${c.date}, ${c.n} to ${c.handle}) — one line per post and stage, ever`); process.exit(1);
      }
      // A skipped stage's credit (POS-931/a) was that stage's payment: no stage line may follow it.
      if (c.kind === 'post-recredit' && c.post === post && c.stage === stage) {
        console.error(`FATAL: post:${post}/${stage} is already paid by its recredit (${c.date}, ${c.n} to ${c.handle}) — one payment per post and stage, ever`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    if (existing.length === 0 || owed.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then mint onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: stage-mint date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    const canonical = stageMintLine({ date, handle, n, post, stage });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: stage stamps minted\n  ${canonical}`);
    return;
  }

  if (has('--stage-recredit')) {
    // A BUG STAGE'S CORRECTION (POS-649). The stage was paid to the wrong
    // resident: pay it again to the right one and burn the wrong mint, exactly,
    // in ONE append, or neither. The ceremony is --stage-mint's (signed by the
    // office pen, onto a settled tail, forward-dated); the terms are held here
    // AND at verify: the stage's own line exists and is the one burned, the same
    // amount, a different and non-meep recipient with a room, the wrong
    // recipient's LIQUID balance covers the burn, a hand's by:, and ONE
    // correction per post and stage and per mint, ever. --amount and --from are
    // the caller's binds: the office's plan says what it expects, and a ledger
    // that disagrees refuses rather than burning something else.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--stage-recredit');
    const post = arg('--post');
    const stage = arg('--stage');
    const by = arg('--by');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !post || !stage || !by) {
      console.error('--stage-recredit <handle> needs --post <author>/<slug> --stage <stage> --by <hand> --date YYYY-MM-DD --key FILE [--amount N --from <handle>]'); process.exit(1);
    }
    if (!STAGE_POST_ID_RE.test(post)) { console.error(`--post must be a post id, <author>/<slug> (got "${post}")`); process.exit(1); }
    if (!RECREDIT_STAGES.includes(stage)) { console.error(`FATAL: only ${RECREDIT_STAGES.join(', ')} are re-credited, not "${stage}"`); process.exit(1); }
    // --skipped (POS-931/a): a stage the office recorded skipped and someone
    // earned. No wrong mint, so nothing to burn: ONE line, the stage's lawful
    // amount, and only when this ledger holds no line for the stage.
    const skipped = has('--skipped');
    if (skipped && arg('--from') != null) { console.error('FATAL: --skipped names no wrong recipient — a stage never paid has no mint to burn'); process.exit(1); }
    if (skipped && arg('--amount') == null) { console.error('FATAL: --skipped needs --amount — the stage\'s lawful amount, as the office\'s plan read it'); process.exit(1); }
    if (skipped && !CORRECTION_HANDS.includes(by)) { console.error(`FATAL: by: must be one of the hands (${CORRECTION_HANDS.join(', ')}), got "${by}"`); process.exit(1); }
    if (skipped && !SKIPPED_CREDIT_STAGES.includes(stage)) {
      console.error(`FATAL: only ${SKIPPED_CREDIT_STAGES.join(' and ')} are credited when never paid, not "${stage}" — a fixed carries its size, the critter its fixer names and the merge, which a credit does not; a paid fixed is corrected without --skipped`); process.exit(1);
    }
    let wrong = null;
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'post-stage' && c.post === post && c.stage === stage) wrong = { ...c, sig: e.sig };
      if (c.kind === 'post-recredit' && c.post === post && c.stage === stage) {
        console.error(`FATAL: post:${post}/${stage} was already re-credited (${c.date}, ${c.n} to ${c.handle}) — one correction per post and stage, ever`); process.exit(1);
      }
    }
    let lines;
    if (skipped) {
      if (wrong) {
        console.error(`FATAL: post:${post}/${stage} was paid (${wrong.date}, ${wrong.n} to ${wrong.handle}) — a skipped stage's credit is for a stage this ledger never paid; correct a paid stage without --skipped`); process.exit(1);
      }
      try { lines = [stageSkippedCreditLine({ date, handle, n: Number(arg('--amount')), post, stage })]; }
      catch (e) { console.error(`FATAL: ${e.message}`); process.exit(1); }
    } else {
      if (!wrong) { console.error(`FATAL: post:${post}/${stage} was never paid — there is no stage line to correct (a stage recorded skipped and never paid is credited with --skipped)`); process.exit(1); }
      for (const e of existing) {
        const c = classifyEntry(e.canonical);
        if (c.kind === 'correction-burn' && c.sig === wrong.sig) {
          console.error(`FATAL: the mint post:${post}/${stage} (${wrong.sig.slice(0, 16)}…) was already burned (${c.date}) — one burn per mint, ever`); process.exit(1);
        }
      }
      if (arg('--amount') != null && Number(arg('--amount')) !== wrong.n) {
        console.error(`FATAL: the plan expects ${arg('--amount')} and post:${post}/${stage} paid ${wrong.n} — refusing to correct a line the plan did not read`); process.exit(1);
      }
      if (arg('--from') != null && arg('--from') !== wrong.handle) {
        console.error(`FATAL: the plan expects the wrong mint to be ${arg('--from')}'s and post:${post}/${stage} paid ${wrong.handle} — refusing to correct a line the plan did not read`); process.exit(1);
      }
      try { lines = stageRecreditLines({ date, handle, wrong, by }); }
      catch (e) { console.error(`FATAL: ${e.message}`); process.exit(1); }
    }
    const rooms = householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — a recredit needs a resident to receive it`); process.exit(1); }
    const { laws } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    if (!skipped) {
      const liquid = foldBalances(existing).get(wrong.handle) ?? 0;
      if (liquid < wrong.n) {
        console.error(`FATAL: ${wrong.handle} holds ${liquid} liquid stamp(s) and the wrong mint was ${wrong.n} — a correction burns liquid stamps only, never escrow; nothing written`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    const settledIds = new Set();
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'transfer' || c.kind === 'void') settledIds.add(c.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (existing.length === 0 || owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then correct onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: recredit date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    appendSigned(repo, lines, readFileSync(keyPath, 'utf8'));
    console.log(skipped
      ? `stamp-ledger: a skipped stage credited, nothing burned\n  ${lines.join('\n  ')}`
      : `stamp-ledger: stage re-credited, the wrong mint burned\n  ${lines.join('\n  ')}`);
    return;
  }

  if (has('--meep-correction')) {
    // A MEEP'S STAGE MINTS, BURNED (POS-655). Every stage line of the post
    // that paid the meep is burned, exactly, by its full signature, in ONE
    // append, or none is. The meep must be a meep by the law in force at the
    // burn's date (a rules line names it), the burns come from liquid stamps
    // only, and a mint already burned refuses. The ceremony is --stage-
    // recredit's: signed by the office pen, onto a settled tail, forward-dated.
    // --amount is the caller's bind: the total it expects to burn.
    //
    // A HAND CORRECTING ITS OWN PAY (POS-1010; Darko 2026-11-12 23:05 EST, Wright
    // 2026-11-13 04:06Z) is burned by this same verb: when <handle> is itself a
    // correction hand and --by is that same hand, the post's stage mints to it
    // are burned alone, as the verifier now accepts (stamp-verify § the
    // correction). Every check below holds for it unchanged; the other hand
    // burning it is refused here as any non-meep is.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--meep-correction');
    const post = arg('--post');
    const by = arg('--by');
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !post || !by) {
      console.error('--meep-correction <meep> needs --post <author>/<slug> --by <hand> --date YYYY-MM-DD --key FILE [--amount N]'); process.exit(1);
    }
    if (!STAGE_POST_ID_RE.test(post)) { console.error(`--post must be a post id, <author>/<slug> (got "${post}")`); process.exit(1); }
    const { laws } = parseLaws(existing);
    const selfHand = CORRECTION_HANDS.includes(handle) && by === handle;
    if (!selfHand && !meepChecker(laws)(handle, date)) {
      console.error(`FATAL: "${handle}" is not a meep at ${date} — the law in force names no such meep; declare the meep set first (--declare-rules), then burn (or, for a correction hand's own pay, burn it by that same hand)`); process.exit(1);
    }
    const wrongs = [];
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'post-stage' && c.post === post && c.handle === handle) wrongs.push({ ...c, sig: e.sig });
    }
    if (!wrongs.length) { console.error(`FATAL: no stage line of post:${post} paid "${handle}" — there is nothing to burn`); process.exit(1); }
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'correction-burn' && wrongs.some((w) => w.sig === c.sig)) {
        console.error(`FATAL: a stage mint of post:${post} (${c.sig.slice(0, 16)}…) was already burned (${c.date}) — one burn per mint, ever`); process.exit(1);
      }
    }
    const total = wrongs.reduce((a, w) => a + w.n, 0);
    if (arg('--amount') != null && Number(arg('--amount')) !== total) {
      console.error(`FATAL: the caller expects to burn ${arg('--amount')} and post:${post} paid ${handle} ${total} — refusing to burn a set the caller did not read`); process.exit(1);
    }
    let lines;
    try { lines = meepCorrectionLines({ date, wrongs, by }); }
    catch (e) { console.error(`FATAL: ${e.message}`); process.exit(1); }
    const liquid = foldBalances(existing).get(handle) ?? 0;
    if (liquid < total) {
      console.error(`FATAL: ${handle} holds ${liquid} liquid stamp(s) and the burn is ${total} — a correction burns liquid stamps only, never escrow; nothing written`); process.exit(1);
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing burned\n${problems[0]}`); process.exit(1);
    }
    const settledIds = new Set();
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'transfer' || c.kind === 'void') settledIds.add(c.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed) — run --append first, then burn onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: burn date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    appendSigned(repo, lines, readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: ${handle}'s stage mints of post:${post} burned (${total}; ${selfHand ? "a hand correcting its own pay" : "the meep law"})\n  ${lines.join('\n  ')}`);
    return;
  }

  if (has('--award-mint')) {
    // AN AWARD ON AN IDEA POST (POS-290). The ceremony is --gift's — signed by
    // the office pen, onto a settled tail (no mint and no settlement owed, since
    // an award funds later `pays:` letters like a gift does), forward-dated —
    // with the award's terms held here AND at verify: a hand's `by:`, 1..AWARD_MAX,
    // a label that is no stage's name, the meep law, and ONE line per post and
    // label, ever. The amount is the caller's: the act a hand recorded at the
    // office. The writer is the office's reviewed award pass, run by hand.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--award-mint');
    const post = arg('--post');
    const label = arg('--label');
    const by = arg('--by');
    const n = Number(arg('--amount'));
    if (!keyPath || !existsSync(keyPath) || !date || !handle || !post || !label || !by || !arg('--amount')) {
      console.error('--award-mint <handle> needs --post <author>/<slug> --label <label> --amount N --by <hand> --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    let canonical;
    try { canonical = awardMintLine({ date, handle, n, post, label, by }); }
    catch (e) { console.error(`FATAL: ${e.message}`); process.exit(1); }
    const rooms = householdKeys(repo);
    if (!rooms.has(handle)) { console.error(`FATAL: no WHITE_PAGES room for "${handle}" — an award needs a resident to receive it`); process.exit(1); }
    const { laws } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'post-award' && c.post === post && c.label === label) {
        console.error(`FATAL: post:${post}/${label} is already paid (${c.date}, ${c.n} to ${c.handle}) — one line per post and label, ever`); process.exit(1);
      }
    }
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing minted\n${problems[0]}`); process.exit(1);
    }
    const settledIds = new Set();
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'transfer' || c.kind === 'void') settledIds.add(c.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (existing.length === 0 || owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then award onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: award date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: award minted\n  ${canonical}`);
    return;
  }

  if (has('--town-issuance')) {
    // TOWN ISSUANCE. Same ceremony as --gift (signed by the office pen, appended
    // onto a settled tail, forward-dated), with the room requirement replaced by
    // laws the gift does not need. Repeating by design: mint-at-demand means the
    // town issues whenever income falls short, and every line names why.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--town-issuance');
    const n = Number(arg('--amount'));
    const purpose = arg('--purpose');
    const by = arg('--by');
    const provenance = arg('--provenance');
    if (!keyPath || !existsSync(keyPath) || !date || !handle) {
      console.error('--town-issuance <treasury-handle> needs --amount N --purpose <kebab> --by <who> --provenance TEXT --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!Number.isInteger(n) || n < 1) { console.error(`FATAL: --amount must be a whole number ≥ 1 (got ${arg('--amount')})`); process.exit(1); }
    if (!purpose || !ISSUANCE_PURPOSE_RE.test(purpose)) { console.error(`FATAL: --purpose must be kebab-case ([a-z0-9-], got ${JSON.stringify(purpose)}) — under mint-at-demand every issuance names why`); process.exit(1); }
    if (!by) { console.error('FATAL: --by is required — an issuance names who authorized it'); process.exit(1); }
    if (!provenance || !provenance.trim()) { console.error('FATAL: --provenance is required — an issuance with no stated reason is exactly the unaccountable printing this class exists to prevent'); process.exit(1); }
    if (provenance.includes('·')) { console.error('FATAL: --provenance may not contain the "·" field separator (it is the line\'s terminal field; a separator inside it would forge trailing fields)'); process.exit(1); }

    // THE TREASURY LAW. The recipient must be the handle ECONOMY-DIALS.json
    // declares. This is what keeps the class from being an unroomed --gift that
    // can mint any amount to any handle.
    const dial = townIssuanceDial(repo);
    if (!dial) { console.error('FATAL: no law_side.town_issuance.treasury_handle in ECONOMY-DIALS.json — the treasury must be DECLARED before it can be funded'); process.exit(1); }
    if (handle !== dial.treasury_handle) {
      console.error(`FATAL: "${handle}" is not the declared treasury ("${dial.treasury_handle}") — town issuance funds the town, not a resident; use --gift for a resident`); process.exit(1);
    }
    const { laws } = parseLaws(existing);
    if (meepChecker(laws)(handle, date)) { console.error(`FATAL: "${handle}" is a meep at ${date} — meeps stay outside the currency`); process.exit(1); }

    // ONE-SHOT PURPOSES. Issuance repeats by design, so this is narrow on
    // purpose: only what the dial names one-shot is unique. The founding grant is
    // one of those, because a founding act happens once.
    if (dial.once_purposes.has(purpose)) {
      const prior = existing.map((e) => classifyEntry(e.canonical)).find((c) => c.kind === 'town-issuance' && c.purpose === purpose);
      if (prior) { console.error(`FATAL: "${purpose}" is a one-shot purpose and already ran (${prior.date}, ${prior.n} to ${prior.handle}) — it happens once`); process.exit(1); }
    }

    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (existing.length > 0 && problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing issued\n${problems[0]}`); process.exit(1);
    }
    const settledIds = new Set();
    for (const e of existing) {
      const cls0 = classifyEntry(e.canonical);
      if (cls0.kind === 'transfer' || cls0.kind === 'void') settledIds.add(cls0.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (existing.length === 0 || owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed${existing.length === 0 ? ', or not yet founded' : ''}) — run --append first, then issue onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    if (date < maxDate) { console.error(`FATAL: issuance date ${date} precedes the ledger tail (${maxDate}) — the ledger is append-only, forward-dated`); process.exit(1); }

    const canonical = townIssuanceLine({ date, handle, n, purpose, by, note: provenance });
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: founding grant\n  ${canonical}`);
    return;
  }

  if (has('--meep-law')) {
    // A MEEP JOINS THE MEEP LAW. lawAt reads only the latest law, so a new meep
    // is a whole restated law: this verb reads the latest one and restates it
    // with ONE handle added — the same rules, the same friendship ladder, every
    // meep already in the set carried forward. It never drops a handle and
    // refuses one already there (leaving the set is --declare-rules, by hand, at
    // the founder's word, as on 2026-07-25). Signed by the office pen, onto a
    // settled tail, forward-dated past the last delivery like any law.
    const keyPath = arg('--key');
    const date = arg('--date');
    const handle = arg('--meep-law');
    if (!keyPath || !existsSync(keyPath) || !date || !handle) {
      console.error('--meep-law <handle> needs --date YYYY-MM-DD --key FILE'); process.exit(1);
    }
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(handle)) {
      console.error(`--meep-law needs a handle ([a-z0-9._-], got "${handle}")`); process.exit(1);
    }
    const { laws } = parseLaws(existing);
    const latest = laws[laws.length - 1];
    if (!latest || latest.rules !== 'stamps-v3' || !latest.friendship) {
      console.error(`FATAL: the latest law is ${latest ? latest.rules : 'absent'} — --meep-law restates a stamps-v3 law only`); process.exit(1);
    }
    if (latest.meeps.has(handle)) {
      console.error(`FATAL: "${handle}" is already in the meep set (${latest.date} · meeps: ${[...latest.meeps].sort().join(',')}) — nothing to declare`); process.exit(1);
    }
    const meeps = new Set([...latest.meeps, handle]);
    const recorded = existing.map((e) => e.canonical);
    const { problems, owed } = walkLedger(recorded.slice(1), mints, 1);
    if (problems.length) {
      console.error(`FATAL: recorded ledger diverges from derivation — run stamp-verify.mjs; nothing declared\n${problems[0]}`); process.exit(1);
    }
    const settledIds = new Set();
    for (const e of existing) {
      const c = classifyEntry(e.canonical);
      if (c.kind === 'transfer' || c.kind === 'void') settledIds.add(c.id);
    }
    const owedSettlements = transfers.filter((t) => !settledIds.has(t.id));
    if (owed.length || owedSettlements.length) {
      console.error(`FATAL: ledger is behind the mail (${owed.length} mint(s), ${owedSettlements.length} settlement(s) owed) — run --append first, then declare onto the settled tail`); process.exit(1);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    const maxDelivery = deliveries.reduce((mx, d) => (d.date > mx ? d.date : mx), '0000-00-00');
    if (date <= maxDelivery) {
      console.error(`FATAL: declaration date ${date} is not after the last delivery (${maxDelivery}) — a law must be forward-dated, never retroactive`); process.exit(1);
    }
    if (date < maxDate) { console.error(`FATAL: declaration date ${date} precedes the ledger tail (${maxDate})`); process.exit(1); }
    const canonical = rulesV3Line(date, meeps, serializeLadder(latest.friendship));
    appendSigned(repo, [canonical], readFileSync(keyPath, 'utf8'));
    console.log(`stamp-ledger: ${handle} joins the meep law\n  ${canonical}`);
    return;
  }

  if (has('--declare-rules') || has('--declare-registry')) {
    const keyPath = arg('--key');
    const date = arg('--date');
    if (!keyPath || !existsSync(keyPath) || !date) { console.error('--declare-* needs --key FILE and --date YYYY-MM-DD'); process.exit(1); }
    const pem = readFileSync(keyPath, 'utf8');
    let canonical;
    if (has('--declare-rules')) {
      const name = arg('--declare-rules');
      const meeps = (arg('--meeps') ?? '').split(',').filter(Boolean);
      if (name === 'stamps-v2') {
        if (!meeps.length) { console.error('--declare-rules stamps-v2 needs --meeps a,b,c'); process.exit(1); }
        canonical = rulesV2Line(date, meeps);
      } else if (name === 'stamps-v3') {
        // stamps-v3 opens the friendship ladder. It MUST restate the meep set
        // (lawAt returns the latest law only — an empty meeps here would let meeps
        // resume correspondence-minting from this date). The date guard below is
        // what makes the rule forward-only: it must fall after the last delivery.
        if (!meeps.length) { console.error('--declare-rules stamps-v3 needs --meeps a,b,c (carry the current meep set forward)'); process.exit(1); }
        const ladder = parseLadder(arg('--friendship') ?? FRIENDSHIP_LADDER_V3);
        if (!ladder.length) { console.error('--declare-rules stamps-v3 needs --friendship t:r,t:r (e.g. 5:5,10:10)'); process.exit(1); }
        canonical = rulesV3Line(date, meeps, serializeLadder(ladder));
      } else { console.error(`unknown rules version: ${name}`); process.exit(1); }
    } else {
      const m = /^(\S+)\s*=\s*(\S+)$/.exec(arg('--declare-registry') ?? '');
      if (!m) { console.error('--declare-registry needs "handle = key"'); process.exit(1); }
      canonical = registryLine(date, m[1], m[2]);
    }
    const maxDate = existing.reduce((mx, e) => {
      const d = /^- (\d{4}-\d{2}-\d{2}) /.exec(e.canonical)?.[1];
      return d && d > mx ? d : mx;
    }, '0000-00-00');
    const maxDelivery = deliveries.reduce((mx, d) => (d.date > mx ? d.date : mx), '0000-00-00');
    if (date <= maxDelivery) {
      console.error(`FATAL: declaration date ${date} is not after the last delivery (${maxDelivery}) — a law must be forward-dated, never retroactive`);
      process.exit(1);
    }
    if (date < maxDate) {
      console.error(`FATAL: declaration date ${date} precedes the ledger tail (${maxDate})`);
      process.exit(1);
    }
    appendSigned(repo, [canonical], pem);
    console.log(`stamp-ledger: declared\n  ${canonical}`);
    return;
  }

  console.error('usage: stamp-mint.mjs --derive | --append --key FILE | --balances | --rename-plan old=new [--rename-plan old=new ...] --date D [--after-mail ID] [--registry-at SHA] | --declare-rules stamps-v2 --meeps a,b,c --date D --key FILE | --declare-rules stamps-v3 --meeps a,b,c --friendship 5:5,10:10 --date D --key FILE | --meep-law <handle> --date D --key FILE | --declare-registry "handle = key" --date D --key FILE | --gift <handle> --amount N --slug S --by <founder> --date D --key FILE | --town-issuance <treasury> --amount N --purpose <kebab> --by <who> --provenance TEXT --date D --key FILE | --award-mint <handle> --post <author>/<slug> --label <label> --amount N --by <hand> --date D --key FILE  [--repo PATH]');
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // --registry <file|url>: the store's registry, handed over or fetched (POS-345).
  const { registryFromArgv } = await import('./registry-source.mjs');
  main(await registryFromArgv(process.argv, { tool: 'stamp-mint' }));
}
