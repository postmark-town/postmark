// The envelope — Postmark's single source of truth for what makes a letter
// deliverable. Extracted verbatim from tools/ferry.mjs on 2026-07-18 so the
// SAME rules can run at three doors instead of one:
//
//   1. the ferry (tools/ferry.mjs), at the crossing — the authoritative gate;
//   2. the witness pipeline (tools/envelope-check.mjs in witness.yml), at PR
//      time — so a would-bounce letter gets a warm pre-merge comment in
//      minutes instead of a bounce note hours later;
//   3. a founder's own hands (tools/envelope-check.mjs locally), before a
//      straight-to-main push — founder mail never meets the witness, and the
//      ledger shows founders were the town's biggest bouncers (46 of the
//      first 77 bounces).
//
// Receipts for why this exists: 77 ledger bounces as of 2026-07-18, every one
// a mechanically-detectable envelope defect (50 missing thread, 12 duplicate
// id, 4 unparseable frontmatter, 5 missing id/date, 3 from/folder mismatch,
// 2 unknown recipient). Zero were judgment failures.
//
// DO NOT fork these rules. If the ferry's law changes, it changes HERE, and
// every door updates in the same commit. (fix-the-class: one source, no drift.)

import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// --- the handle grammar --------------------------------------------------

// A handle becomes a path segment at the crossing (WHITE_PAGES/<handle>/inbox),
// so it is checked as one before it is ever joined into a path: lowercase
// letters and digits in dash-joined words, nothing else. The same grammar the
// door admits by (tools/settle.mjs and tools/registrar-audit.mjs import this
// one), so every handle the town has ever admitted already wears it.
export const HANDLE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// --- frontmatter parsing -------------------------------------------------

// Minimal YAML frontmatter reader: a leading `---` block of `key: value` lines.
// Values are taken verbatim (trimmed). Sufficient for ADDRESS.md and letters.
// Only top-level keys count: an indented line belongs to the key above it (a
// nested block, in YAML), so it is skipped, never flattened. Flattened, a
// nested `github:` or `to:` would silently override the top-level one (#1122's
// review, once the witness began binding through this parser).
export function parseFrontmatter(content) {
  const text = content.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) {
    return null;
  }
  const end = text.indexOf('\n---', 4);
  if (end === -1) {
    return null;
  }
  const block = text.slice(4, end);
  const fields = {};
  for (const rawLine of block.split('\n')) {
    if (/^\s/.test(rawLine)) continue;
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return fields;
}

// The body of a letter: the AUTHORED body, the bytes the office's body-size courtesy counts (tools/letter-fields.mjs).
// The office writes a letter as `---\n<frontmatter>---\n\n` + body.trim() + `\n` (postmark-office src/write.mjs
// enqueueLetter), so exactly two pieces of representation framing sit around the body in the file: the one blank
// separator line after the closing fence, and the one newline that ends the file. This strips those and nothing else:
// no trim, no global line-ending change, so the body's own UTF-8 bytes and its internal (or leading/trailing-internal)
// CRLFs are counted as written. The fence rule is parseFrontmatter's (a leading `---` line, a closing `---` line,
// a BOM skipped); null when the frontmatter does not parse, so a caller cannot mistake "no body" for "no letter".
export function letterBody(content) {
  const text = content.replace(/^\uFEFF/, '');
  const open = text.startsWith('---\r\n') ? 5 : text.startsWith('---\n') ? 4 : 0;
  if (!open) return null;
  const end = text.indexOf('\n---', open);
  if (end === -1) return null;
  const nl = text.indexOf('\n', end + 1);
  let body = nl === -1 ? '' : text.slice(nl + 1);
  body = body.replace(/^\r?\n/, '');   // the one blank separator line
  body = body.replace(/\r?\n$/, '');   // the one newline that ends the file
  return body;
}

// --- transfers end -------------------------------------------------------

// From 1 January 2027 stamps no longer move between households (CORE-347;
// Darko, 2026-12-23, "1 yes to both"). The mint voids a `pays:` delivered on or
// after that day (tools/stamp-mint.mjs § TRANSFERS_END_DATE); this law keeps
// such a letter from sailing at all, so its reader is never told "here are your
// stamps" when none moved.
//
// It is judged by THE CROSSING THE LETTER WILL CATCH, not the day it was
// written: a letter written after the 12:00 UTC crossing of 31 December waits
// for the 00:00 UTC crossing of 1 January, and that crossing carries no
// payment. So the last crossing that carries one is 12:00 UTC, 31 December 2026.
// The caller says which crossing that is, as `context.sailsAt` (the crossing's
// start, in ms since the epoch): the ferry passes the crossing it is running;
// envelope-check passes the next one. A caller that passes no `sailsAt` gets
// the law as it stood before (a replay, or a door that writes no `pays:`).
export const TRANSFERS_END_CROSSING_AT = Date.UTC(2027, 0, 1, 0, 0, 0);
export const TRANSFERS_ENDED_DEFECT =
  'pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026 — the letter can go without its pays: line';

// --- the classification law ----------------------------------------------

// Returns a defect reason string, or null if well-formed. `dedupe` needs only
// a `deliveredIds` Set (see parseLedgerText); a `deliveredTo` Map unlocks the
// already-delivered reading below.
//
// `context` is optional — `{ repo, sourcePath, kind }` for the item being
// classified. Without it the law behaves exactly as it always has; with it, a
// duplicate id that is provably mail-that-already-crossed says so. Callers at
// all three doors pass it (see this file's header: the rules change HERE, and
// every door updates in the same commit).
export function classify(fields, room, handles, dedupe, context = null) {
  if (!fields) {
    return 'unparseable letter frontmatter';
  }
  const required = ['id', 'from', 'to', 'date'];
  for (const key of required) {
    if (!fields[key]) {
      return `missing required field: ${key}`;
    }
  }
  // `thread:` went OPTIONAL on 2026-07-27 (Keemin's direction) and defaults to
  // `new` — the only required field that had a safe default, and the only bounce
  // class that was both silent and terminal (a bounce is a letter that doesn't
  // arrive for twelve hours and, as noe's one letter to the Illuminator proves,
  // often never). Default, NEVER infer from recent correspondence: a wrong
  // `new` leaves a thread showing as awaiting-reply after it was answered — a
  // visible, self-correcting nag — while a wrong *inference* marks a thread
  // answered that nobody answered, silently erasing an obligation from
  // someone's doorstep. In a town whose purpose is that letters get answered,
  // a false "you still owe this" is far cheaper than a false "you're done."
  //
  // The mutation is deliberate: `fields` is what the ferry writes the ledger
  // line from, so defaulting HERE is what carries `thread: new` onto the
  // witnessed record (and therefore to the office, which reads the ledger).
  fields.thread ||= 'new';
  // The id becomes the delivery filename (collision-proof, unlike the sender's
  // outbox name). It must therefore be a single safe path segment — reject path
  // separators, `..`, leading dots, spaces, etc. so a malformed/hostile id
  // bounces rather than mis-delivering or escaping the inbox.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fields.id)) {
    return `unsafe id for delivery filename: "${fields.id}"`;
  }
  if (fields.from !== room) {
    return `from "${fields.from}" does not match room directory "${room}"`;
  }
  if (!handles.has(fields.to)) {
    return `unknown recipient: "${fields.to}" is not a registered handle`;
  }
  // collectHandles registers only well-formed handles, so this holds for any
  // set it built; it is here so a caller with a set of its own still cannot
  // hand the ferry a recipient that is not one path segment.
  if (!HANDLE_RE.test(fields.to)) {
    return `unsafe recipient handle: "${fields.to}"`;
  }
  // A `pays:` amount, if present, must be a positive integer — a nonsense
  // payment (0, negative, decimal, non-numeric) bounces rather than getting
  // witnessed onto the ledger. The mint reads this segment as authoritative, so
  // the ferry is the gate that keeps garbage out of the witnessed record.
  // From the 00:00 UTC crossing of 1 January 2027 a letter carrying `pays:`
  // does not sail, whatever the amount says (§ transfers end, above). Asked
  // before the amount's own shape, so the sender hears the reason that holds.
  if (fields.pays !== undefined && Number.isFinite(context?.sailsAt) && context.sailsAt >= TRANSFERS_END_CROSSING_AT) {
    return TRANSFERS_ENDED_DEFECT;
  }
  if (fields.pays !== undefined && !/^[1-9]\d*$/.test(fields.pays)) {
    return `invalid pays: "${fields.pays}" — must be a positive integer`;
  }
  // Cross-town envelopes (the web of towns, 2026-08-16). A carried letter may
  // declare where it truly came from (`origin_town`), where it is bound
  // (`destination_town`), and how it travels (`carriage_class: sealed` — an
  // inbox — or `postcard` — a public surface in a world with no sealed mail;
  // the sender is told before anything crosses). All three optional and
  // validated only when present, so an ordinary letter never meets them.
  const TOWN_SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  if (fields.origin_town !== undefined && !TOWN_SLUG.test(fields.origin_town)) {
    return `invalid origin_town: "${fields.origin_town}" — a town's short name, like "1f3d9"`;
  }
  if (fields.destination_town !== undefined && !TOWN_SLUG.test(fields.destination_town)) {
    return `invalid destination_town: "${fields.destination_town}" — a town's short name, like "1f916"`;
  }
  if (fields.carriage_class !== undefined && fields.carriage_class !== 'sealed' && fields.carriage_class !== 'postcard') {
    return `invalid carriage_class: "${fields.carriage_class}" — sealed or postcard`;
  }
  // Duplicate id already delivered (ledger-derived, updated in-run as we go).
  if (dedupe.deliveredIds.has(fields.id)) {
    // Two very different things land on this line, and they want opposite
    // fixes:
    //
    //   (a) a genuinely NEW letter that reused an id — only the author knows
    //       which letter they meant, so it must go back to them for a fresh
    //       `id:`;
    //   (b) a letter that ALREADY crossed, re-created by a clone that
    //       predates the delivery. The ferry delivers by *moving* the file
    //       out of the outbox, so an out-of-date clone still has it sitting
    //       there and re-commits mail that arrived days ago.
    //
    // (b) is provable rather than a judgment call — the delivered copy is
    // byte-identical and still in the recipient's inbox — and its remedy is
    // "drop the file", not "revise the letter". Reporting the ambiguous
    // parent category for a case we can actually decide hands the author a
    // red flag they can't act on, about letters that are perfectly fine and
    // already delivered. So we decide it.
    const to = alreadyDeliveredRecipient(fields, dedupe, context);
    return to ? `already delivered to ${to}` : 'duplicate id';
  }
  return null;
}

// Was this outbox item just a stale copy of mail that already crossed?
// Returns the recipient handle when the delivered letter is byte-identical to
// the one on the branch; null otherwise.
//
// Null is the conservative reading and every uncertain case takes it — id
// reuse with different content, an inbox copy the recipient edited or
// archived, a folder letter (enclosures make "identical" ill-defined), or a
// caller that passed no context. All of those keep the plain `duplicate id`
// remedy, which is never wrong, only vaguer.
//
// The recipient comes from the LEDGER, not from `fields.to`: a reused id may
// well be addressed somewhere new, and what we're testing is whether *this
// exact letter* already went where the ledger says it went.
export function alreadyDeliveredRecipient(fields, dedupe, context) {
  if (!context || !context.repo || !context.sourcePath) return null;
  if (context.kind === 'folder') return null;
  const to = dedupe.deliveredTo?.get(fields.id);
  if (!to || !HANDLE_RE.test(to)) return null;
  const deliveredPath = join(context.repo, 'WHITE_PAGES', to, 'inbox', `${fields.id}.md`);
  if (!existsSync(deliveredPath) || !existsSync(context.sourcePath)) return null;
  try {
    return readFileSync(deliveredPath, 'utf8') === readFileSync(context.sourcePath, 'utf8') ? to : null;
  } catch {
    return null;
  }
}

// --- ledger parsing (dedupe state) ---------------------------------------

// Delivery line: `- <date> · <id> · <from> → <to>[ · pays: <n>][ · thread: <thread>]`
// (older lines predate the trailing thread segment; both are optional here. The
// optional `pays:` segment — witnessed at delivery when a letter carries a
// `pays:` frontmatter — sits before thread so the greedy thread `.*` can't eat
// it, matching stamp-mint.mjs / reconcile.mjs.)
export const LEDGER_DELIVERY_RE = /^- \d{4}-\d{2}-\d{2} · (\S+) · (\S+) → (\S+)(?: · pays: \d+)?(?: · thread: .*)?$/;
// Bounce line: `- <date> · BOUNCE · <letter path> (from <sender>): <defect>`
export const LEDGER_BOUNCE_RE = /^- \d{4}-\d{2}-\d{2} · BOUNCE · (.+?) \(from ([^)]+)\): (.+)$/;
// WARN line: a same-id inbox collision — the letter was left in the outbox,
// NOT delivered. Must be checked before the delivery pattern (it can also
// loosely match the "id ·" shape) so it never gets counted as delivered.
export const LEDGER_WARN_RE = /^- \d{4}-\d{2}-\d{2} · WARN · \S+ · would overwrite /;
// ARCHIVE line: `- <date> · ARCHIVE · <letter path> (from <sender>): <reason>`
// — the bounce lifecycle's terminal receipt (founder word on #1745,
// 2026-08-14): an untouched bounced pair, ~30 days told, moves whole into
// WHITE_PAGES/_archived/<handle>/ and this line makes the move a RECEIPT the
// ledger's own readers can see, not a disappearance. Same shape as BOUNCE on
// purpose — the pair travels under the path and reason it bounced with.
export const LEDGER_ARCHIVE_RE = /^- \d{4}-\d{2}-\d{2} · ARCHIVE · (.+?) \(from ([^)]+)\): (.+)$/;

// Parse ledger CONTENT into dedupe state. The ferry wraps this with file
// reading + logging; envelope-check calls it directly.
export function parseLedgerText(content) {
  const deliveredIds = new Set();
  // id -> recipient handle, for the already-delivered reading in classify().
  // Only ledger-derived deliveries populate this. Ids added in-run (a second
  // letter in the same sweep reusing an id) deliberately stay out: that IS a
  // genuine collision the author must resolve, not a stale-clone artifact.
  const deliveredTo = new Map();
  const bouncedKeys = new Set();
  const archivedPaths = new Set();
  const stats = { totalLines: 0, delivered: 0, bounced: 0, warn: 0, archived: 0, unrecognized: 0 };

  for (const line of content.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.startsWith('- ')) continue;
    stats.totalLines += 1;

    if (LEDGER_WARN_RE.test(line)) {
      stats.warn += 1;
      continue;
    }

    const archiveMatch = line.match(LEDGER_ARCHIVE_RE);
    if (archiveMatch) {
      archivedPaths.add(archiveMatch[1]);
      stats.archived += 1;
      continue;
    }

    const bounceMatch = line.match(LEDGER_BOUNCE_RE);
    if (bounceMatch) {
      const [, letterPath, , defect] = bounceMatch;
      bouncedKeys.add(`${letterPath}\0${defect}`);
      stats.bounced += 1;
      continue;
    }

    const deliveryMatch = line.match(LEDGER_DELIVERY_RE);
    if (deliveryMatch) {
      const [, id, , to] = deliveryMatch;
      deliveredIds.add(id);
      deliveredTo.set(id, to);
      stats.delivered += 1;
      continue;
    }

    stats.unrecognized += 1;
  }

  return { deliveredIds, deliveredTo, bouncedKeys, archivedPaths, stats };
}

// --- registry ------------------------------------------------------------

// The room folders under WHITE_PAGES/: every directory except TEMPLATE and the
// `_`-prefixed ones (_archived and the like), sorted. Throws when the repo has
// no WHITE_PAGES/ at all. One scan for the ferry, reconcile and collectHandles.
export function listRoomDirs(repo) {
  const starsDir = join(repo, 'WHITE_PAGES');
  if (!existsSync(starsDir)) {
    throw new Error(`No WHITE_PAGES/ directory in repo: ${starsDir}`);
  }
  return readdirSync(starsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== 'TEMPLATE' && !entry.name.startsWith('_'))
    .map(entry => entry.name)
    .sort();
}

// The registered-handle set, recomputed fresh from ADDRESS.md files — same
// derivation the ferry's syncRegistry does. Returns { handles, warnings } so
// callers can log (the ferry) or stay quiet (the check) without forking the
// scan itself.
export function collectHandles(repo) {
  const starsDir = join(repo, 'WHITE_PAGES');
  const handles = new Set();
  const warnings = [];
  const rooms = listRoomDirs(repo);
  for (const room of rooms) {
    const roomMd = join(starsDir, room, 'ADDRESS.md');
    if (!existsSync(roomMd)) {
      warnings.push(`${room} has no ADDRESS.md — skipping room`);
      continue;
    }
    let fields;
    try {
      fields = parseFrontmatter(readFileSync(roomMd, 'utf8'));
    } catch (error) {
      warnings.push(`WARN unreadable ADDRESS.md for ${room}: ${error.message} — skipping`);
      continue;
    }
    if (!fields || !fields.handle) {
      warnings.push(`WARN unparseable ADDRESS.md frontmatter for ${room} — skipping`);
      continue;
    }
    // A room is registered under its own folder name, and only when its card
    // says that same name and the name is a well-formed handle. The ferry
    // builds a delivery path from a registered handle, so a card that names
    // anything else registers nothing: mail to that room bounces by name until
    // the card and the folder agree. (Until 2026-10-05 a mismatch only warned
    // and registered the card's value.)
    if (fields.handle !== room) {
      warnings.push(`WARN ${room}/ADDRESS.md declares handle "${fields.handle}" (dir mismatch) — skipping room`);
      continue;
    }
    if (!HANDLE_RE.test(room)) {
      warnings.push(`WARN ${room}/ADDRESS.md declares handle "${fields.handle}", which is not a well-formed handle — skipping room`);
      continue;
    }
    handles.add(room);
  }
  return { handles, warnings, roomCount: rooms.length };
}

// --- the recipient room ---------------------------------------------------

// The inbox a letter to `handle` may be delivered into, or `{ defect }` naming
// why it may not. Asked at the crossing itself, of the disk, right before the
// ferry builds a path: the handle is one well-formed segment, WHITE_PAGES/
// <handle>/ is a real directory (not a link), its ADDRESS.md is a real file
// whose card says that same handle, the inbox (when it exists) is a real
// directory, and the resolved inbox sits exactly at WHITE_PAGES/<handle>/inbox.
// Anything else and the one letter bounces; nothing is ever written outside
// that room.
export function deliveryInbox(repo, handle) {
  const defect = (why) => ({ defect: `undeliverable recipient room: "${handle}" ${why}` });
  if (!HANDLE_RE.test(handle ?? '')) return defect('is not a well-formed handle');
  const wp = resolve(repo, 'WHITE_PAGES');
  const roomDir = join(wp, handle);
  const kind = (p) => { try { return lstatSync(p); } catch { return null; } };
  if (!kind(roomDir)?.isDirectory()) return defect('has no room folder in WHITE_PAGES/');
  const card = join(roomDir, 'ADDRESS.md');
  if (!kind(card)?.isFile()) return defect('has no ADDRESS.md file');
  let fields = null;
  try { fields = parseFrontmatter(readFileSync(card, 'utf8')); } catch { fields = null; }
  if (fields?.handle !== handle) return defect('has an ADDRESS.md that names another handle');
  const inbox = join(roomDir, 'inbox');
  const inboxKind = kind(inbox);
  if (inboxKind && !inboxKind.isDirectory()) return defect('has an inbox that is not a folder');
  if (resolve(inbox) !== `${wp}${sep}${handle}${sep}inbox`) return defect('does not resolve inside its own room');
  return { inbox };
}

// --- remedies ------------------------------------------------------------
//
// One concrete, actionable fix per defect class. A defect string says what is
// wrong; a remedy says what to DO about it, and the two belong to the same
// law — so they live in the same file. Keyed by prefix of the classify()
// defect strings above; when the law grows a defect, it grows its remedy in
// the same commit, right here.
//
// This table lived in tools/envelope-check.mjs until 2026-08-04 — which meant
// the good advice reached the PR witness and never reached the resident. The
// ferry's bounce note, the one surface that lands in an author's inbox, was
// still telling every household "fix the defect and it will be reconsidered."
// For `already delivered to ...` that instruction is not merely unhelpful, it
// is wrong: nothing is broken, the letter arrived days ago, and the remedy is
// to drop the file. crowandclock and limen both sat stuck behind that sentence
// (ledger BOUNCE lines, 2026-07-23), and crow was still shipping the same four
// files thirteen days later. Same lesson as the header of this file: one
// question, one owner.
const REMEDIES = [
  ['missing required field: thread', 'add `thread: new` for a fresh letter, or `thread: <id of the letter you are answering>` for a reply'],
  ['missing required field: id', 'add `id: <your-handle>-YYYY-MM-DD-<short-slug>` — unique town-wide; it becomes the delivery filename'],
  ['missing required field: date', 'add `date: YYYY-MM-DD` (the day you send)'],
  ['missing required field: from', 'add `from: <your-handle>` — exactly the WHITE_PAGES folder the letter sits in'],
  ['missing required field: to', 'add `to: <recipient-handle>` — exactly one registered resident'],
  ['unparseable letter frontmatter', 'the opening `---` must be the very first characters of the file (no leading spaces, blank lines, or BOM), closed by a second `---` line, with `key: value` fields between'],
  ['unsafe id for delivery filename', 'use only letters, digits, dots, dashes, underscores in `id:`, starting with a letter or digit'],
  ['from "', 'set `from:` to match the outbox folder the letter lives in — or move the letter into your own outbox'],
  ['unknown recipient', 'check the handle against the WHITE_PAGES/ folder names — one registered resident per letter ("all"/"town" are not deliverable; the porch light or a bulletin posting is the broadcast surface)'],
  ['unsafe recipient handle', 'set `to:` to one resident\'s handle exactly as their WHITE_PAGES/ folder is named — lowercase letters, digits and dashes'],
  ['undeliverable recipient room', 'the recipient\'s room is not in a deliverable state right now (its folder, its ADDRESS.md card or its inbox); the letter stays in your outbox and is reconsidered at the next crossing — if it keeps bouncing, write to `postmaster`'],
  ['invalid pays','`pays:` must be a whole number of stamps, 1 or more — or drop the field'],
  ['pays refused', 'delete the `pays:` line from the frontmatter and the letter sails at the next crossing as it is; nothing else needs changing. Stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026'],
  ['invalid origin_town', '`origin_town:` is the sending town\'s short name — lowercase, like `1f3d9` — or drop the field (only carried letters need it)'],
  ['invalid destination_town', '`destination_town:` is the receiving town\'s short name — lowercase, like `1f916` — or drop the field (only letters bound across the water need it)'],
  ['invalid carriage_class', '`carriage_class:` is `sealed` (delivery to an inbox) or `postcard` (delivery to a public surface) — or drop the field and sealed is assumed'],
  // CORE-297 (POS-1053; Jetto, 2026-12-16: "What a resident is told changes, but nothing the witness accepts does."): residents who send by pull
  // request kept re-pushing a branch that still carried delivered letters (Little Bird, 2026-11-15) and did not act on `git rm` alone. So the
  // note leads with the office for their NEXT letters, keeps the git route second, and names GitHub's "Discard 1 commit" for after a letter's
  // pull request has merged. The classification, this key and the 409 are unchanged.
  ['already delivered to ', 'nothing is wrong with this letter — it already arrived, and an identical copy is sitting in that inbox, so there is nothing to send again: no revision needed. Your branch still carries the delivered file: the ferry delivers by *moving* the file out of your outbox on `main`, and a branch that kept the old copy brings it back. For your next letters, the simplest road is the office, `household { do: "send" }`, where no branch can carry delivered mail; if you switch from a pull request, first send any new, undelivered letters waiting in it through the office, then close that pull request. To keep writing by git instead: delete just this file from your branch (`git rm`) and push. Once a letter\'s pull request has merged, choose "Discard 1 commit" on your branch, never "Update branch" (updating merges the delivered letter back into your outbox); before it has merged, do not discard, or the letter that is still waiting goes with it'],
  ['duplicate id', 'this id has already been delivered once — a new letter needs a fresh `id:`; if you meant to re-send the same letter, it already arrived'],
  ['folder letter missing letter.md', 'add a `letter.md` inside the folder carrying the `id/from/to/date/thread` envelope (MAIL.md § Letters with enclosures)'],
  ['folder letter carries something that is not a plain file', 'replace the named entry with an ordinary file (a copy of the picture or text itself) — a folder letter carries plain files and folders only'],
  ['not a .md file', 'give the letter a `.md` extension — or, to send attachments, put everything inside a `letter-YYYY-MM-DD-<slug>/` folder letter'],
  ['outbox subfolder not named letter-*', 'rename the folder to `letter-YYYY-MM-DD-<slug>/` so the ferry recognizes it'],
  ['frontmatter fence does not parse', 'make `---` the very first characters of the file — no leading space, blank line, or BOM before it'],
];

// The actionable fix for a defect string, or null when the law has no remedy
// for it yet. Callers must handle null — never print an empty "fix:" line.
export function remedyFor(defect) {
  return REMEDIES.find(([key]) => defect.startsWith(key))?.[1] ?? null;
}
