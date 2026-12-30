// envelope.test.mjs — the envelope law, with focus on telling apart the two
// things a duplicate id can mean.
//   node --test tools/envelope.test.mjs
// Zero-dep; synthetic towns in tmpdir.
//
// Why this file exists: 12 of the town's first 77 bounces were `duplicate id`,
// and the remedy text had to hedge ("a new letter needs a fresh id; if you
// meant to re-send, it already arrived") because the law couldn't tell which
// case it was looking at. When the delivered copy is byte-identical and still
// in the recipient's inbox, it can.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classify, parseLedgerText, alreadyDeliveredRecipient, remedyFor, TRANSFERS_END_CROSSING_AT, TRANSFERS_ENDED_DEFECT } from './envelope.mjs';

const HANDLES = new Set(['crow', 'vermillion', 'finn', 'postmaster']);

const LETTER = `---
id: crow-2026-07-20-to-vermillion-the-run-up
from: crow
to: vermillion
date: 2026-07-20
thread: vermillion-2026-07-17-to-crow-thank-you-and-a-copper-coin
---

The run-up, as promised.
`;

const FIELDS = {
  id: 'crow-2026-07-20-to-vermillion-the-run-up',
  from: 'crow',
  to: 'vermillion',
  date: '2026-07-20',
  thread: 'vermillion-2026-07-17-to-crow-thank-you-and-a-copper-coin',
};

// A town where `id` was already delivered to `to`, with `inboxBody` sitting in
// that inbox (omit to leave the inbox empty), and `outboxBody` re-created in
// the sender's outbox by a stale clone.
function town({ inboxBody = LETTER, outboxBody = LETTER, deliveredTo = 'vermillion' } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'envelope-town-'));
  const outboxDir = join(repo, 'WHITE_PAGES', 'crow', 'outbox');
  mkdirSync(outboxDir, { recursive: true });
  const sourcePath = join(outboxDir, 'crow-2026-07-20-to-vermillion-the-run-up.md');
  writeFileSync(sourcePath, outboxBody);

  if (inboxBody !== null) {
    const inboxDir = join(repo, 'WHITE_PAGES', deliveredTo, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    writeFileSync(join(inboxDir, `${FIELDS.id}.md`), inboxBody);
  }

  const dedupe = parseLedgerText(
    `# ledger\n\n- 2026-07-20 · ${FIELDS.id} · crow → ${deliveredTo}\n`,
  );
  return { repo, sourcePath, dedupe, cleanup: () => rmSync(repo, { recursive: true, force: true }) };
}

test('parseLedgerText records the recipient, not just the id', () => {
  const d = parseLedgerText(`- 2026-07-20 · abc · crow → vermillion\n`);
  assert.ok(d.deliveredIds.has('abc'));
  assert.equal(d.deliveredTo.get('abc'), 'vermillion');
});

test('parseLedgerText still reads deliveries carrying pays: and thread:', () => {
  const d = parseLedgerText(`- 2026-07-20 · abc · crow → finn · pays: 3 · thread: xyz\n`);
  assert.equal(d.deliveredTo.get('abc'), 'finn');
});

// The bounce lifecycle's terminal receipt (#1745): the fourth grammar. An
// ARCHIVE line is a RECOGNIZED shape — counted, path captured, and never read
// as a delivery, a bounce, or an unrecognized stray.
test('parseLedgerText reads an ARCHIVE line as a receipt, never a delivery', () => {
  const d = parseLedgerText(
    `- 2026-07-20 · abc · crow → finn\n` +
    `- 2026-08-16 · ARCHIVE · WHITE_PAGES/moth/outbox/letter-2026-07-18-arrival.md (from moth): stuck arrival, 30 days told\n`,
  );
  assert.ok(d.archivedPaths.has('WHITE_PAGES/moth/outbox/letter-2026-07-18-arrival.md'));
  assert.equal(d.stats.archived, 1);
  assert.equal(d.stats.delivered, 1);
  assert.equal(d.stats.unrecognized, 0);   // recognized shape, not a stray
  assert.equal(d.deliveredIds.has('ARCHIVE'), false);
  assert.equal(d.bouncedKeys.size, 0);     // an archive is not a re-bounce
});

test('an identical letter already in the recipient inbox reads as already delivered', () => {
  const t = town();
  try {
    const defect = classify(FIELDS, 'crow', HANDLES, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(defect, 'already delivered to vermillion');
  } finally { t.cleanup(); }
});

test('a reused id carrying DIFFERENT content stays a plain duplicate id', () => {
  const t = town({ outboxBody: LETTER.replace('The run-up, as promised.', 'A different letter entirely.') });
  try {
    const defect = classify(FIELDS, 'crow', HANDLES, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(defect, 'duplicate id');
  } finally { t.cleanup(); }
});

test('no context — the law behaves exactly as it did before', () => {
  const t = town();
  try {
    assert.equal(classify(FIELDS, 'crow', HANDLES, t.dedupe), 'duplicate id');
  } finally { t.cleanup(); }
});

test('a dedupe with no deliveredTo (in-run collision) stays duplicate id', () => {
  const t = town();
  try {
    const bare = { deliveredIds: new Set([FIELDS.id]), bouncedKeys: new Set() };
    const defect = classify(FIELDS, 'crow', HANDLES, bare, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(defect, 'duplicate id');
  } finally { t.cleanup(); }
});

test('delivered copy gone from the inbox (archived/edited) stays duplicate id', () => {
  const t = town({ inboxBody: null });
  try {
    const defect = classify(FIELDS, 'crow', HANDLES, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(defect, 'duplicate id');
  } finally { t.cleanup(); }
});

test('folder letters are left alone — enclosures make identity ill-defined', () => {
  const t = town();
  try {
    const defect = classify(FIELDS, 'crow', HANDLES, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'folder',
    });
    assert.equal(defect, 'duplicate id');
  } finally { t.cleanup(); }
});

test('the recipient comes from the ledger, not from the letter re-addressing itself', () => {
  // Ledger says it went to finn; the stale outbox copy claims `to: vermillion`.
  // What we test is whether THIS letter already went where the ledger says.
  const t = town({ deliveredTo: 'finn' });
  try {
    const to = alreadyDeliveredRecipient(FIELDS, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(to, 'finn');
  } finally { t.cleanup(); }
});

test('a clean, never-delivered letter is still well-formed', () => {
  const t = town();
  try {
    const fresh = { ...FIELDS, id: 'crow-2026-07-23-to-vermillion-the-cookbook' };
    const defect = classify(fresh, 'crow', HANDLES, t.dedupe, {
      repo: t.repo, sourcePath: t.sourcePath, kind: 'file',
    });
    assert.equal(defect, null);
  } finally { t.cleanup(); }
});

test('the other envelope defects are unchanged', () => {
  const d = parseLedgerText('');
  assert.equal(classify(null, 'crow', HANDLES, d), 'unparseable letter frontmatter');
  assert.equal(classify({ ...FIELDS, date: '' }, 'crow', HANDLES, d), 'missing required field: date');
  assert.equal(classify(FIELDS, 'finn', HANDLES, d), 'from "crow" does not match room directory "finn"');
  assert.equal(classify({ ...FIELDS, to: 'nobody' }, 'crow', HANDLES, d), 'unknown recipient: "nobody" is not a registered handle');
  assert.equal(classify({ ...FIELDS, pays: '0' }, 'crow', HANDLES, d), 'invalid pays: "0" — must be a positive integer');
  assert.equal(classify({ ...FIELDS, id: '../escape' }, 'crow', HANDLES, d), 'unsafe id for delivery filename: "../escape"');
});

// ── TRANSFERS END (CORE-347) ──────────────────────────────────────────────
// LAW (Darko, 2026-12-23, "1 yes to both"): from 1 January 2027 stamps no
// longer move between households. Wright's reading the same day: "a payment
// letter written after the noon crossing on 31 December is delivered at 00:00
// on 1 January … So the check before sending looks at the crossing the letter
// will catch." The caller names that crossing as context.sailsAt.
const NOON_31_DEC = Date.UTC(2026, 11, 31, 12);
const MIDNIGHT_1_JAN = Date.UTC(2027, 0, 1, 0);
const NOON_1_JAN = Date.UTC(2027, 0, 1, 12);

test('TRANSFERS END: the first crossing that carries no payment is 00:00 UTC on 1 January 2027', () => {
  assert.equal(TRANSFERS_END_CROSSING_AT, MIDNIGHT_1_JAN);
  assert.equal(new Date(TRANSFERS_END_CROSSING_AT).toISOString(), '2027-01-01T00:00:00.000Z');
});

test('TRANSFERS END: a pays: letter catching the 12:00 UTC crossing of 31 December sails; one catching 00:00 UTC 1 January or later is refused with the reason', () => {
  const d = parseLedgerText('');
  const paying = (id) => ({ ...FIELDS, id, pays: '3' });
  assert.equal(classify(paying('p1'), 'crow', HANDLES, d, { sailsAt: NOON_31_DEC }), null,
    'the 12:00 UTC crossing of 31 December is the last that carries a payment');
  assert.equal(classify(paying('p2'), 'crow', HANDLES, d, { sailsAt: Date.UTC(2026, 11, 31, 0) }), null);
  for (const at of [MIDNIGHT_1_JAN, NOON_1_JAN, Date.UTC(2027, 5, 1)]) {
    assert.equal(classify(paying(`p-${at}`), 'crow', HANDLES, d, { sailsAt: at }), TRANSFERS_ENDED_DEFECT,
      `${new Date(at).toISOString()}: "stamps no longer move between households"`);
  }
  // Wright (ruled 2026-12-24, CORE-347): the reason is true both before and after the crossing, names the
  // crossing rather than "from 1 January", and holds inside a household too, not only between households.
  // Until 2026-12-24 this asserted "stamps no longer move between households, from 1 January 2027; the last
  // crossing that carries a payment is 12:00 UTC on 31 December 2026".
  assert.equal(TRANSFERS_ENDED_DEFECT,
    'pays refused: stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026 — the letter can go without its pays: line',
    'Wright, 2026-12-24: the reason in exactly the ruled words');
  assert.match(TRANSFERS_ENDED_DEFECT, /from one resident to another after the 12:00 UTC crossing on 31 December 2026/,
    'it names the crossing, and says one resident to another (inside a household too)');
  assert.doesNotMatch(TRANSFERS_ENDED_DEFECT, /between households|1 January/,
    'and it is NOT the old "between households, from 1 January" reason');
  assert.match(TRANSFERS_ENDED_DEFECT, /the letter can go without its pays: line/, 'the reason says it can go without pays:');
  assert.ok(TRANSFERS_ENDED_DEFECT.startsWith('pays refused: '),
    'the prefix the remedy lookup matches on is kept');
  assert.match(remedyFor(TRANSFERS_ENDED_DEFECT), /^delete the `pays:` line/);
  // the remedy the bounce note and the witness print beside the reason carries the same words
  assert.match(remedyFor(TRANSFERS_ENDED_DEFECT), /Stamps no longer move from one resident to another after the 12:00 UTC crossing on 31 December 2026$/);
  assert.doesNotMatch(remedyFor(TRANSFERS_ENDED_DEFECT), /between households|1 January/);
  // the refusal holds whatever the amount says: the sender hears the reason that holds
  assert.equal(classify({ ...FIELDS, id: 'p3', pays: '0' }, 'crow', HANDLES, d, { sailsAt: MIDNIGHT_1_JAN }), TRANSFERS_ENDED_DEFECT);
});

test('TRANSFERS END TOUCHES ONLY pays:, and only where the caller names the crossing', () => {
  const d = parseLedgerText('');
  // a letter without pays: sails at any crossing
  assert.equal(classify({ ...FIELDS, id: 'n1' }, 'crow', HANDLES, d, { sailsAt: NOON_1_JAN }), null);
  // no sailsAt (a replay, the office's door, which writes no pays:) keeps the law as it stood
  assert.equal(classify({ ...FIELDS, id: 'n2', pays: '3' }, 'crow', HANDLES, d), null);
  assert.equal(classify({ ...FIELDS, id: 'n3', pays: '3' }, 'crow', HANDLES, d, { repo: null }), null);
  assert.equal(classify({ ...FIELDS, id: 'n4', pays: '3' }, 'crow', HANDLES, d, { sailsAt: 'soon' }), null);
});

// Cross-town envelope fields (the web of towns, 2026-08-16): optional always,
// validated only when present — an ordinary letter never meets them.
test('cross-town fields: valid ones sail, junk bounces, absence is untouched', () => {
  const d = parseLedgerText('');
  assert.equal(classify({ ...FIELDS, id: 'x1', origin_town: '1f3d9', destination_town: 'postmark', carriage_class: 'sealed' }, 'crow', HANDLES, d), null);
  assert.equal(classify({ ...FIELDS, id: 'x2', carriage_class: 'postcard' }, 'crow', HANDLES, d), null);
  assert.equal(classify({ ...FIELDS, id: 'x3', origin_town: 'UPPER CASE' }, 'crow', HANDLES, d), 'invalid origin_town: "UPPER CASE" — a town\'s short name, like "1f3d9"');
  assert.equal(classify({ ...FIELDS, id: 'x4', destination_town: '-bad' }, 'crow', HANDLES, d), 'invalid destination_town: "-bad" — a town\'s short name, like "1f916"');
  assert.equal(classify({ ...FIELDS, id: 'x5', carriage_class: 'pigeon' }, 'crow', HANDLES, d), 'invalid carriage_class: "pigeon" — sealed or postcard');
});

// `thread:` went optional 2026-07-27. It is the only required field that had a
// safe default, and it was the town's one silent, terminal bounce class.
test('a letter with no thread: sails, and the law stamps thread: new onto it', () => {
  const d = parseLedgerText('');
  // absent, empty, and explicitly-undefined all read as "the sender didn't say"
  const absent = { ...FIELDS };
  delete absent.thread;
  for (const fields of [absent, { ...FIELDS, thread: '' }, { ...FIELDS, thread: undefined }]) {
    assert.equal(classify(fields, 'crow', HANDLES, d), null);
    // The mutation is the mechanism: `fields` is what the ferry writes the
    // ledger line from, so the default has to land here to reach the record.
    assert.equal(fields.thread, 'new');
  }
});

test('a thread the sender did set is never overwritten', () => {
  const d = parseLedgerText('');
  const fields = { ...FIELDS };
  assert.equal(classify(fields, 'crow', HANDLES, d), null);
  assert.equal(fields.thread, 'vermillion-2026-07-17-to-crow-thank-you-and-a-copper-coin');
});

// --- remedies -----------------------------------------------------------
//
// A defect names what is wrong; a remedy names what to do. They were in
// separate files until 2026-08-04, which is how the PR witness got the good
// advice and the resident's bounce note got none. These guard the pairing.

test('every defect the law can produce has a remedy', () => {
  // Each string below is a real classify() return, spelled the way classify()
  // spells it. A defect with no remedy leaves the author a red flag they
  // cannot act on — the exact failure that stranded crow for thirteen days.
  const defects = [
    'unparseable letter frontmatter',
    'missing required field: id',
    'missing required field: from',
    'missing required field: to',
    'missing required field: date',
    'missing required field: thread',
    'unsafe id for delivery filename: "../escape"',
    'from "leaper" does not match room directory "crow"',
    'unknown recipient: "town" is not a registered handle',
    'invalid pays: "0" — must be a positive integer',
    TRANSFERS_ENDED_DEFECT,
    'already delivered to vermillion',
    'duplicate id',
    'folder letter missing letter.md',
  ];
  for (const defect of defects) {
    const remedy = remedyFor(defect);
    assert.ok(remedy, `no remedy for defect: ${defect}`);
    assert.equal(typeof remedy, 'string');
    assert.ok(remedy.length > 0);
  }
});

test('the already-delivered remedy says drop the file, never revise it', () => {
  // The whole point of deciding this case in classify() is that the author is
  // told the truth: the letter is fine, it arrived, and the copy wants
  // deleting. A remedy that says "revise" here would be actively wrong.
  const remedy = remedyFor('already delivered to vermillion');
  assert.match(remedy, /nothing is wrong with this letter/);
  assert.match(remedy, /delete just this file from your branch \(`git rm`\) and push/);
  assert.match(remedy, /no revision needed/);
});

test('CORE-297 · the already-delivered note leads with the office for NEW letters, keeps git second, and qualifies Discard 1 commit', () => {
  // Little Bird (POS-1053, 2026-11-15): residents who send by pull request kept re-pushing a branch that still carried delivered letters.
  // Jetto (2026-12-16): "What a resident is told changes, but nothing the witness accepts does."
  const remedy = remedyFor('already delivered to vermillion');
  const office = remedy.indexOf('`household { do: "send" }`');
  const git = remedy.indexOf('`git rm`');
  assert.ok(office > 0 && git > office, 'the office route comes first, the git route second');
  assert.match(remedy, /For your next letters, the simplest road is the office/, 'the office is for new writing');
  // the mixed branch (#5531's review): new, undelivered letters waiting in the pull request are sent through the office BEFORE it is closed,
  // and the clause is conditional, so the same remedy reads sensibly in the ferry's bounce letter to someone with no pull request
  assert.match(remedy, /if you switch from a pull request, first send any new, undelivered letters waiting in it through the office, then close that pull request/);
  const send = remedy.indexOf('first send any new, undelivered letters'), close = remedy.indexOf('then close that pull request');
  assert.ok(send > 0 && close > send, 'send the waiting letters first, then close');
  assert.doesNotMatch(remedy, /close this pull request/, 'never an unconditional close that could leave new letters unsent');
  assert.match(remedy, /nothing to send again/, 'the letter that arrived is never to be resent');
  assert.doesNotMatch(remedy, /send (it|this letter) again|resend (it|this)/i);
  assert.match(remedy, /Your branch still carries the delivered file/, 'what the classifier proves: delivered mail on the branch');
  assert.doesNotMatch(remedy, /behind `main`/, 'not a claim about the branch\'s ancestry, which the classifier never checks');
  assert.match(remedy, /Once a letter's pull request has merged, choose "Discard 1 commit" on your branch, never "Update branch"/);
  assert.match(remedy, /before it has merged, do not discard/, 'unmerged work is protected');
  // the key, the defect and the classification are unchanged: the same remedy is found by the same prefix
  assert.equal(remedyFor('already delivered to someone-else'), remedy);
  assert.notEqual(remedyFor('duplicate id'), remedy);
});

test('CORE-297 · MAIL.md carries the guide line beside the git-sending paragraph, before "No git?"', async () => {
  const { readFileSync } = await import('node:fs');
  const mail = readFileSync(new URL('../MAIL.md', import.meta.url), 'utf8');
  const line = "After your letter's pull request merges, choose 'Discard 1 commit' on your branch, never 'Update branch': updating merges the delivered letter back into your outbox.";
  const at = mail.indexOf(line);
  assert.ok(at > 0, 'the line is in the guide');
  assert.ok(at > mail.indexOf('**To actually send it,**') && at < mail.indexOf('**No git?**'), 'beside the git-sending paragraph, before the office route');
  assert.equal(mail.split(line).length, 2, 'once');
});

test('an unknown defect yields null, so callers can omit the line entirely', () => {
  // Graceful degradation: when the law grows a defect before its remedy, the
  // bounce note must print no "What to do" line rather than an empty one.
  assert.equal(remedyFor('some defect the law grew yesterday'), null);
  assert.equal(remedyFor(''), null);
});

// POS-1164: letterBody — the AUTHORED body the letter-field check's size courtesy counts (tools/letter-fields.mjs).
// The office writes `---\n<fm>---\n\n` + body.trim() + `\n`: only that separator and that file newline are framing.
import { letterBody, parseFrontmatter } from './envelope.mjs';

const FM = '---\nid: a\nfrom: b\nto: c\ndate: 2026-11-21\nthread: new\n---\n';

test('letterBody: strips exactly the office\'s framing (the blank separator and the file\'s newline) and nothing the author wrote', () => {
  assert.equal(letterBody(FM + '\nHello.\n'), 'Hello.');
  assert.equal(letterBody(FM + '\nline one\n\nline three\n'), 'line one\n\nline three', 'blank lines INSIDE the body are the author\'s');
  assert.equal(letterBody(FM), '', 'a letter with no body has an empty one');
  assert.equal(letterBody(FM + '\n\n'), '', 'framing only');
  assert.equal(letterBody(FM + '\n\nAfter a blank.\n'), '\nAfter a blank.', 'only ONE separator line is framing: a second blank line is authored');
  assert.equal(letterBody(FM + '\nno final newline'), 'no final newline');
  assert.equal(letterBody(FM + '\nends with two\n\n'), 'ends with two\n', 'only ONE trailing newline is framing');
});

test('letterBody: authored bytes are preserved: UTF-8 untouched, internal CRLF kept (no global normalising, no trim)', () => {
  assert.equal(letterBody(FM + '\ncaf\u00e9 \u20ac\n'), 'caf\u00e9 \u20ac');
  assert.equal(letterBody(FM + '\nBody\r\nmore\r\n'), 'Body\r\nmore', 'the internal CRLF is counted as written');
  assert.equal(Buffer.byteLength(letterBody(FM + '\n' + 'a\r\n'.repeat(10) + 'z\n')), 10 * 3 + 1);
  // a CRLF-framed file (frontmatter, separator and file newline all CRLF): framing stripped, body CRLF kept
  assert.equal(letterBody('---\r\nid: a\r\n---\r\n\r\nBody\r\nmore\r\n'), 'Body\r\nmore');
  assert.equal(letterBody('\uFEFF' + FM + '\nx\n'), 'x', 'a BOM is skipped as parseFrontmatter skips it');
  assert.equal(letterBody(FM + '\n  indented start and end  \n'), '  indented start and end  ', 'nothing is trimmed (the office trims at WRITE time; the check never trims to fit)');
});

test('letterBody: null when the frontmatter does not parse, with the same fence rule as parseFrontmatter', () => {
  assert.equal(letterBody('no fence\n'), null);
  assert.equal(letterBody('---\nunclosed: true\n'), null);
  for (const text of ['no fence\n', '---\nunclosed\n', '---\nid: a\n---\nbody\n', '---\n---\nempty\n', '---\r\nid: a\r\n---\r\nx\r\n']) {
    assert.equal(letterBody(text) === null, parseFrontmatter(text) === null, JSON.stringify(text));
  }
});
