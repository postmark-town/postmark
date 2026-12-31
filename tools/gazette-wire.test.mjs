// gazette-wire.test.mjs — the wire's fixture tests (POS-1323).
//   node --test tools/gazette-wire.test.mjs
// Zero-dep. Every source is INVENTED (tools/fixtures/gazette-wire.json) and handed in through the composer's readers; the Git adapter is proven on a throwaway repository and the
// anonymous HTTP reader on a loopback server. No network, no clock (the capture clock is injected), no credential, no private mock-up.
//
// What is held (the issue's falsifier, as fixtures): exact delivered membership and counts, canonical issuance, honest precision / zero / missing / paging, safe bounded projections
// with source links, a stable plain order, and no overwrite or backfill.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { CROSSING_LEDGER_REL, CROSSING_LEDGER_PREAMBLE, crossingReceiptLine } from './crossings.mjs';
import {
  composeWire, findDelivery, stampsPart, firstLine, windowDays, crossingInstant, readPages,
  PARTS, SCHEMA, READER_PIN, EXCERPT_MAX, WORDS_MAX,
} from './lib/gazette-wire.mjs';
import { parseArgs, gitRepo, verifyReader, publicHttp, writeNoClobber, run } from './gazette-wire.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/gazette-wire.json', import.meta.url), 'utf8'));
const sha = (k) => FX.shas[k];
const NOW = Date.parse('2026-12-02T12:04:00.000Z'); // the capture clock: just after crossing 347
const CFG = { api: 'https://api.invalid/api', townSlug: 'town/repo', worldSlug: 'world/repo', townHead: sha('head'), readerCommit: READER_PIN, worldHead: null };
const clone = (v) => JSON.parse(JSON.stringify(v));

// ── invented sources ────────────────────────────────────────────────────────

const ledgerText = (receipts) => `${CROSSING_LEDGER_PREAMBLE}${receipts.map((r) => crossingReceiptLine({ date: r.date, crossing: r.crossing, townSha: r.town_sha, delivered: r.delivered, bounced: r.bounced })).join('\n')}\n`;
const stampText = (lines) => `# Stamp ledger\n\n${lines.join('\n')}\n`;

/** The town as the composer's reader sees it. `receipts` is oldest→newest and each carries the commit KEY that appended it. */
function fakeTown({ receipts = FX.receipts, extra = {} } = {}) {
  const keys = receipts.map((r) => r.commit);
  const at = (commit) => { const i = keys.map(sha).indexOf(commit); return i < 0 ? null : receipts.slice(0, i + 1); };
  const stampAt = (commit) => (commit === sha('z9') || commit === sha('a0') ? FX.stamp_ledger.before : [...FX.stamp_ledger.before, ...FX.stamp_ledger.added]);
  const files = (commit, path) => {
    if (path === CROSSING_LEDGER_REL) { const r = at(commit); return r ? ledgerText(r) : null; }
    if (path === 'WHITE_PAGES/stamp-ledger.md') return stampText(stampAt(commit));
    if (path === 'tools/households.json') return 'households' in extra ? extra.households : JSON.stringify(FX.households);
    const pot = /^WHITE_PAGES\/pot-(.+)\.json$/.exec(path);
    if (pot && FX.pots[pot[1]]) return JSON.stringify(FX.pots[pot[1]]);
    if (FX.bulletin[path] && commit === sha('b1')) return FX.bulletin[path];
    return null;
  };
  return {
    calls: [],
    log: async (head, path) => { assert.equal(path, CROSSING_LEDGER_REL); return [...keys].reverse().map(sha); },
    show: async (commit, path) => files(commit, path),
    list: async () => ['WHITE_PAGES/mail-ledger.md', 'WHITE_PAGES/pot-darko-fund.json', 'WHITE_PAGES/pot-keeping-ec2.json', 'WHITE_PAGES/not-a-pot.json'],
    diff: async (a, b, dir, filter) => {
      assert.equal(filter, 'A'); assert.equal(dir, 'TOWN_BULLETIN');
      return ['TOWN_BULLETIN/new-notice.md', 'TOWN_BULLETIN/README.md', 'TOWN_BULLETIN/_archived/gone.md', 'TOWN_BULLETIN/notes.txt'];
    },
  };
}

function fakeWorld({ tags = FX.world.tags, added = FX.world.added_S1_S2, sparks = FX.world.standing_sparks, head, sweeps } = {}) {
  return {
    ...(head ? { head: async () => ({ commit: head.commit, instant: Date.parse(head.instant) }) } : {}),
    ...(sweeps ? { settlementCommits: async () => sweeps } : {}),
    tags: async () => tags.map((t) => ({ tag: t.tag, instant: Date.parse(t.instant), commit: t.commit })),
    show: async (commit, path) => FX.world.files[path] ?? null,
    diff: async (a, b, dir, filter) => { assert.equal(filter, 'A'); assert.equal(dir, 'WORLD/marks'); return added; },
    sparks: async () => sparks,
  };
}

/** The anonymous public API, counted. `pages` entries are served by the offset the composer asks for. */
function fakeHttp(overrides = {}) {
  const calls = [];
  const fn = async (path) => {
    calls.push(path);
    const m = /^(.*?)(?:&|\?)limit=\d+&offset=(\d+)$/.exec(path);
    const base = m ? m[1] : path;
    const key = Object.keys(overrides).includes(base) ? overrides[base] : FX.http[base];
    if (key === undefined) throw new Error(`no such read: ${path}`);
    if (key instanceof Error) throw key;
    if (key?.pages) { const page = key.pages.find((p) => p.offset === Number(m?.[2] ?? 0)); if (!page) throw new Error(`no page at ${path}`); return clone(page); }
    return clone(key);
  };
  fn.calls = calls;
  return fn;
}

const fakeReader = (out = FX.reader) => { const f = async (args) => { f.calls.push(args); return clone(out); }; f.calls = []; return f; };

const compose = (over = {}) => composeWire({
  crossing: FX.crossing,
  cfg: CFG,
  readers: { now: () => NOW, http: fakeHttp(), town: fakeTown(), readCrossing: fakeReader(), world: fakeWorld(), ...over },
});

// ── the crossing's own record ───────────────────────────────────────────────

test('WINDOW · the crossing\'s instants are the town clock\'s, and a window touches one or two UTC days', () => {
  assert.equal(new Date(crossingInstant(347)).toISOString(), '2026-12-02T12:00:00.000Z');
  assert.equal(new Date(crossingInstant(346)).toISOString(), '2026-12-02T00:00:00.000Z');
  assert.deepEqual(windowDays(crossingInstant(346), crossingInstant(347)), ['2026-12-02']);
  assert.deepEqual(windowDays(crossingInstant(345), crossingInstant(346)), ['2026-12-01', '2026-12-02'], 'the instant 00:00 itself is inside (previous, instant]');
});

test('DELIVERY · the delivery commit is the one that APPENDED the receipt, found in the ledger\'s own history; the previous one bounds it', async () => {
  const f = await findDelivery(fakeTown(), sha('head'), 347);
  assert.deepEqual(f.delivery.map((d) => d.commit), [sha('b1')]);
  assert.equal(f.previous.commit, sha('a0'));
  assert.equal(f.previous.receipt.crossing, 346);
  assert.equal(f.later, true, 'a later crossing has a receipt, so a missing one would be a quiet crossing, not an unfinished one');
});

test('DELIVERY · catch-up boats inside one half-day share a number: each is its own delivery commit', async () => {
  const b2 = { commit: 'b2', date: '2026-12-02', crossing: 347, town_sha: '5555555555555555555555555555555555555555', delivered: 3, bounced: 0 };
  const receipts = [...FX.receipts.slice(0, 3), b2, FX.receipts[3]];
  const f = await findDelivery(fakeTown({ receipts }), sha('head'), 347);
  assert.deepEqual(f.delivery.map((d) => d.commit), [sha('b2'), sha('b1')], 'newest first');
  assert.equal(f.previous.commit, sha('a0'));
});

test('DELIVERY · a ledger that changed by other than one receipt is not read as deliveries (it stops, and says so)', async () => {
  const town = fakeTown();
  const real = town.show;
  town.show = async (commit, path) => {
    const t = await real(commit, path);
    // the newest commit appears to add two receipts at once
    return commit === sha('d4') && path === CROSSING_LEDGER_REL ? `${t}${crossingReceiptLine({ date: '2026-12-03', crossing: 349, townSha: '6'.repeat(40), delivered: 1, bounced: 0 })}\n` : t;
  };
  await assert.rejects(findDelivery(town, sha('head'), 347), /other than by one receipt/);
  const wire = await compose({ town });
  for (const k of ['mail', 'welcomes', 'stamps', 'pots', 'notices']) assert.ok(JSON.stringify(wire.parts[k]).includes('could not be found'), `${k} says why it could not be read`);
  assert.equal(wire.parts.mail.precision, 'unavailable');
  assert.ok(!('delivered' in wire.parts.mail), 'unknown is never a zero');
});

// ── mail: exact membership, bounded projection ──────────────────────────────

test('MAIL · exact delivered membership and the arithmetic over it, from the receipts and the delivered rows', async () => {
  const reader = fakeReader();
  const wire = await compose({ readCrossing: reader });
  const m = wire.parts.mail;
  assert.deepEqual(reader.calls, [{ after: sha('a0'), through: sha('b1') }], 'the reader is asked for exactly the delivery commits, never HEAD or a date');
  assert.equal(m.precision, 'exact');
  assert.equal(m.coverage, 'complete');
  assert.equal(m.delivered, 4);
  assert.equal(m.bounced, 1);
  assert.equal(m.new_threads, 2, 'ledger thread "new" only; "none" and a reply are not new threads');
  assert.equal(m.distinct_writers, 2, 'distinct senders: ana and postmaster');
  assert.deepEqual(m.receipts, [{ crossing: 347, date: '2026-12-02', delivery_commit: sha('b1'), read_parent: '3'.repeat(40), delivered: 4, bounced: 1 }]);
  assert.deepEqual(m.letters.map((l) => l.id), FX.reader.crossings[0].letters.map((l) => l.id), 'the reader\'s ledger delivery order, kept');
  assert.equal(wire.window.delivery.through_commit, sha('b1'));
  assert.equal(wire.window.delivery.previous_commit, sha('a0'));
  assert.equal(wire.window.delivery.previous_receipt_crossing, 346);
});

test('MAIL · when earlier crossings moved no mail the repository delta reaches further back, and the file says how far', async () => {
  const gap = FX.receipts.filter((r) => r.commit !== 'a0');
  const wire = await compose({ town: fakeTown({ receipts: gap }) });
  assert.equal(wire.window.delivery.previous_commit, sha('z9'));
  assert.equal(wire.window.delivery.previous_receipt_crossing, 345);
  assert.equal(wire.parts.stamps.range.from_commit, sha('z9'));
  assert.match(wire.window.delivery.spans, /more than one half-day/);
  // the span is on the stamps part itself, and its precision is no longer "exact for this crossing"
  const st = wire.parts.stamps;
  assert.equal(st.precision, 'repository-delta');
  assert.deepEqual([st.spans.from_receipt_crossing, st.spans.through_crossing, st.spans.crossings], [345, 347, 2]);
  assert.match(st.spans.means, /crossings 346 to 346 moved no mail.*span 2 half-days.*does not place any line/);
  assert.equal(st.coverage, 'complete');
  assert.equal(st.issued, 19, 'the arithmetic over the named range is unchanged');
});

test('MAIL · a letter is a pointer: id, from, to, thread, a 200-character excerpt labelled as one, and the exact original\'s link; nothing else leaves', async () => {
  const wire = await compose();
  const [first, second, , fourth] = wire.parts.mail.letters;
  assert.deepEqual(Object.keys(first).sort(), ['date', 'excerpt', 'excerpt_of', 'excerpt_truncated', 'from', 'id', 'source', 'thread', 'to']);
  assert.equal(first.excerpt, 'First nonblank line of the invented letter.', 'the first NONBLANK line, trimmed, past leading blank lines');
  assert.equal(first.excerpt_truncated, false);
  assert.equal(first.source.url, `https://github.com/town/repo/blob/${sha('b1')}/WHITE_PAGES/bo/inbox/ana-2026-12-02-to-bo-hello.md`);
  assert.equal(second.excerpt_truncated, true);
  assert.equal(Array.from(second.excerpt).length, EXCERPT_MAX);
  assert.equal(second.source.url, `https://github.com/town/repo/blob/${sha('b1')}/WHITE_PAGES/cy/inbox/ana-2026-12-02-to-cy-note/letter.md`, 'a folder letter links its letter.md');
  assert.equal(fourth.excerpt, null, 'no body is no excerpt, never an invented line');
  const text = JSON.stringify(wire);
  for (const secret of ['SECOND-LINE-SENTINEL', 'ENCLOSURE-BASE64-SENTINEL', 'BOUNCE-REASON-SENTINEL', 'BOUNCED-ORIGINAL-SENTINEL', 'ledger-line-sentinel', 'END-OF-LONG-LINE', 'pic.png'])
    assert.ok(!text.includes(secret), `${secret} must not be carried`);
});

test('MAIL · the reader\'s letters not equal to the receipts\' count is partial, never complete', async () => {
  const short = clone(FX.reader);
  short.crossings[0].letters.pop();
  const wire = await compose({ readCrossing: fakeReader(short) });
  assert.equal(wire.parts.mail.coverage, 'partial');
  assert.match(wire.parts.mail.partial_reason, /do not equal/);
  assert.equal(wire.parts.mail.delivered, 4, 'the receipts\' figure still stands; the rows are what fell short');
  assert.equal(wire.parts.mail.letters.length, 3);
});

test('MAIL · a reader that fails (or answers another schema) makes mail and welcomes unavailable, never zero', async () => {
  for (const bad of [async () => { throw new Error('the reader failed: boom'); }, async () => ({ schema: 'something-else', crossings: [] })]) {
    const wire = await compose({ readCrossing: bad });
    assert.equal(wire.parts.mail.precision, 'unavailable');
    assert.equal(wire.parts.welcomes.coverage, 'unavailable');
    assert.ok(!('delivered' in wire.parts.mail) && !('rows' in wire.parts.welcomes));
  }
});

test('MAIL · catch-up commits: both delivery commits are read, oldest first, and the receipts sum', async () => {
  const b2 = { commit: 'b2', date: '2026-12-02', crossing: 347, town_sha: '5'.repeat(40), delivered: 1, bounced: 0 };
  const receipts = [...FX.receipts.slice(0, 3), b2, FX.receipts[3]];
  const out = clone(FX.reader);
  out.crossings[0].receipt.delivered = 4;
  out.crossings.push({ delivery_commit: sha('b2'), receipt: { crossing: 347, delivered: 1, bounced: 0 }, letters: [{ id: 'cy-2026-12-02-to-ana-later', from: 'cy', to: 'ana', thread: 'new', date: '2026-12-02', source_commit: sha('b2'), primary: 'WHITE_PAGES/ana/inbox/cy-2026-12-02-to-ana-later.md', content: '---\nid: x\n---\n\nLater boat.\n' }], bounces: [] });
  const reader = fakeReader(out);
  const wire = await compose({ town: fakeTown({ receipts }), readCrossing: reader });
  assert.deepEqual(reader.calls, [{ after: sha('a0'), through: sha('b2') }]);
  assert.deepEqual(wire.parts.mail.receipts.map((r) => r.delivery_commit), [sha('b1'), sha('b2')]);
  assert.equal(wire.parts.mail.delivered, 5);
  assert.equal(wire.parts.mail.coverage, 'complete');
  assert.equal(wire.parts.mail.letters.at(-1).id, 'cy-2026-12-02-to-ana-later');
});

test('MAIL · a QUIET crossing: a later receipt makes no mail a complete zero; no later receipt is unknown (it may not have crossed yet)', async () => {
  const quiet = FX.receipts.filter((r) => r.commit !== 'b1');
  const w1 = await compose({ town: fakeTown({ receipts: quiet }) });
  assert.equal(w1.parts.mail.coverage, 'complete');
  assert.equal(w1.parts.mail.delivered, 0);
  assert.deepEqual(w1.parts.mail.letters, []);
  assert.equal(w1.parts.welcomes.count, 0);
  for (const k of ['stamps', 'pots', 'notices']) {
    const p = w1.parts[k];
    assert.ok(p.precision === 'unavailable' || p.bulletin?.precision === 'unavailable', `${k}: no delivery commit names this crossing, so the repository parts are unavailable, not zero`);
  }
  const notYet = FX.receipts.filter((r) => r.commit !== 'b1' && r.commit !== 'd4');
  const w2 = await compose({ town: fakeTown({ receipts: notYet }) });
  assert.equal(w2.parts.mail.precision, 'unavailable');
  assert.match(w2.parts.mail.reason, /may not have crossed yet/);
  assert.ok(!('delivered' in w2.parts.mail));
});

test('WELCOMES · classified by the registrar\'s own welcome-id law from the delivered rows: a slug that merely says "welcome" is not one', async () => {
  const w = (await compose()).parts.welcomes;
  assert.equal(w.precision, 'exact');
  assert.equal(w.count, 1);
  assert.deepEqual(w.rows.map((r) => [r.id, r.to]), [['postmaster-2026-12-02-welcome-newbie', 'newbie']]);
  assert.match(w.rows[0].source.url, /^https:\/\/github\.com\/town\/repo\/blob\/b1b1/);
});

// ── stamps: canonical issuance ──────────────────────────────────────────────

test('STAMPS · issuance is the canonical all-sources mint count over the NEW lines between the two delivery commits: not balances, transfers, stakes or burns', async () => {
  const s = (await compose()).parts.stamps;
  assert.equal(s.precision, 'exact');
  assert.equal(s.coverage, 'complete');
  assert.equal(s.primary_mint, 16, 'MINT → rows: 10 + 5 + 1 (the arrow rows only)');
  assert.equal(s.holo, 3, 'holo rows are issuance too, though they carry no MINT arrow');
  assert.equal(s.issued, 19);
  assert.deepEqual(s.by_kind, { holo: 3, mint: 1, 'post-stage': 10, 'quest-pay': 5 }, 'kinds named by the canonical classifier, in one plain (alphabetical) order');
  assert.deepEqual(s.range, { ledger: 'WHITE_PAGES/stamp-ledger.md', from_commit: sha('a0'), through_commit: sha('b1'), entries_added: 6, first_line: 7, last_line: 12,
    url: `https://github.com/town/repo/blob/${sha('b1')}/WHITE_PAGES/stamp-ledger.md#L7-L12` });
  assert.equal(s.spans.crossings, 1, 'consecutive mail crossings: exact is truthful');
  assert.equal(s.spans.from_receipt_crossing, 346);
  assert.ok(!('unrecognized_entries' in s));
  assert.ok(!JSON.stringify(s).includes('sig'), 'a line\'s signature is not carried');
});

test('STAMPS · no new lines is a complete zero with no invented range; a rewritten ledger is unavailable, never a zero or a guess', () => {
  const same = stampText(FX.stamp_ledger.before);
  const z = stampsPart({ before: same, after: same, afterText: same, beforeCommit: sha('a0'), afterCommit: sha('b1'), cfg: CFG });
  assert.equal(z.issued, 0);
  assert.equal(z.range.entries_added, 0);
  assert.equal(z.range.first_line, null);
  assert.ok(!('url' in z.range));
  const rewritten = stampText([FX.stamp_ledger.before[0].replace('5 ·', '6 ·'), ...FX.stamp_ledger.before.slice(1), ...FX.stamp_ledger.added]);
  const u = stampsPart({ before: same, after: rewritten, afterText: rewritten, beforeCommit: sha('a0'), afterCommit: sha('b1'), cfg: CFG });
  assert.equal(u.precision, 'unavailable');
  assert.match(u.reason, /not append-only/);
  assert.ok(!('issued' in u));
  const shorter = stampsPart({ before: same, after: stampText(FX.stamp_ledger.before.slice(0, 2)), afterText: '', beforeCommit: sha('a0'), afterCommit: sha('b1'), cfg: CFG });
  assert.equal(shorter.precision, 'unavailable');
});

// ── lights: saved at capture, never backfilled ──────────────────────────────

test('LIGHTS · the actual answer at capture, verified for this crossing, as a count only (no house list leaves)', async () => {
  const l = (await compose()).parts.lights;
  assert.equal(l.precision, 'snapshot');
  assert.equal(l.households_lit, 3);
  assert.equal(l.answered_crossing, 347);
  assert.equal(l.clock_crossing_at_capture, 347);
  assert.equal(l.observed_at, '2026-12-02T12:04:00.000Z');
  assert.match(l.label, /NOT "households active since the previous crossing"/);
  assert.ok(!JSON.stringify(l).includes('hh:house-a'), 'no lit key is carried');
});

test('LIGHTS · a sample for another crossing, an unavailable one or an unreadable one stays MISSING: never today\'s count in its place', async () => {
  const late = await compose({ http: fakeHttp({ '/world/lights': { crossing: 349, window: 1, lit: ['hh:a'] } }) });
  assert.equal(late.parts.lights.precision, 'unavailable');
  assert.match(late.parts.lights.reason, /not 347/);
  assert.ok(!('households_lit' in late.parts.lights));
  const unread = await compose({ http: fakeHttp({ '/world/lights': { crossing: 347, window: 1, lit: null, unavailable: 'the store could not be read' } }) });
  assert.equal(unread.parts.lights.precision, 'unavailable');
  assert.match(unread.parts.lights.reason, /store could not be read/);
  const empty = await compose({ http: fakeHttp({ '/world/lights': { crossing: 347, window: 1, lit: [] } }) });
  assert.equal(empty.parts.lights.households_lit, 0, 'a read that answered an empty list is a real zero');
  const down = await compose({ http: fakeHttp({ '/world/lights': new Error('GET /world/lights answered 503') }) });
  assert.equal(down.parts.lights.precision, 'unavailable');
});

// ── joins: day precision is kept ────────────────────────────────────────────

test('JOINS · a date-only joined is day precision, an instant is cut exactly; the roster is walked to its end', async () => {
  const http = fakeHttp();
  const j = (await compose({ http })).parts.joins;
  assert.deepEqual(http.calls.filter((c) => c.startsWith('/residents')), ['/residents?since=2026-12-02&limit=200&offset=0', '/residents?since=2026-12-02&limit=200&offset=2']);
  assert.equal(j.precision, 'date-only');
  assert.equal(j.coverage, 'complete');
  assert.deepEqual(j.interval_days, ['2026-12-02']);
  assert.deepEqual(j.rows.map((r) => [r.handle, r.joined_precision]), [['newbie', 'date'], ['early', 'instant']], 'the instant at the previous crossing\'s own instant is outside (previous, instant]');
  assert.equal(j.rows[0].day_overlaps_interval, true);
  assert.equal(j.rows[1].in_interval, true);
  assert.equal(j.roster_total, 150);
  assert.ok(!JSON.stringify(j).includes('PRIVATE-HUMAN-SENTINEL'), 'no human or account detail');
});

test('JOINS · a roster read that never says complete is partial', async () => {
  const cut = { pages: [{ total: 9, town_total: 150, shown: 1, limit: 200, offset: 0, complete: false, next_offset: 1, residents: [{ handle: 'a', joined: '2026-12-02' }] }, { total: 9, offset: 1, residents: [] }] };
  const j = (await compose({ http: fakeHttp({ '/residents?since=2026-12-02': cut }) })).parts.joins;
  assert.equal(j.coverage, 'partial');
  assert.match(j.partial_reason, /complete/);
});

// ── calendar and notices ────────────────────────────────────────────────────

test('CALENDAR · a snapshot of now and coming (cancelled stays marked), plus event posts first announced inside the interval by their own instants', async () => {
  const c = (await compose()).parts.calendar;
  assert.equal(c.precision, 'snapshot');
  assert.deepEqual(c.on_now_or_coming.map((e) => e.id), ['host/open-house', 'host/sunday-tea'], 'starts, then id');
  assert.equal(c.on_now_or_coming[1].cancelled, true);
  assert.equal(c.on_now_or_coming[0].source.url, 'https://api.invalid/api/calendar/host/open-house');
  assert.deepEqual(c.first_announced.rows.map((r) => [r.id, r.announced_at]),
    [['host/sunday-tea', '2026-12-02T06:30:00.000Z'], ['host/at-the-instant', '2026-12-02T12:00:00.000Z']], 'exclusive at the previous instant, inclusive at the crossing instant');
  assert.equal(c.first_announced.precision, 'instant');
  assert.equal(c.first_announced.coverage, 'partial', 'the posts read lists events not ended more than 7 days ago, so it is a lower bound');
});

test('CALENDAR · a JSON answer that is not a calendar (empty object, an unavailable, a missing list) is UNREAD: never an empty complete calendar or host-notice inventory', async () => {
  for (const bad of [{}, { unavailable: 'the events store could not be read' }, { error: 'bounce', defect: 'x' }, { now: [], coming: [] }, { now: [], coming: [], ended: 'none' }, null]) {
    const wire = await compose({ http: fakeHttp({ '/calendar': bad }) });
    assert.equal(wire.parts.calendar.precision, 'unavailable', JSON.stringify(bad));
    assert.equal(wire.parts.calendar.coverage, 'unavailable');
    assert.ok(!('on_now_or_coming' in wire.parts.calendar), 'no empty list stands in for an unread calendar');
    assert.equal(wire.parts.notices.host_announcements.precision, 'unavailable', 'nor an empty host-notice inventory');
    assert.ok(!('rows' in wire.parts.notices.host_announcements));
  }
  // a genuine empty calendar is a real zero and stays one
  const empty = await compose({ http: fakeHttp({ '/calendar': { as_of: 'x', now: [], coming: [], ended: [], total: 0 } }) });
  assert.equal(empty.parts.calendar.coverage, 'complete');
  assert.deepEqual(empty.parts.calendar.on_now_or_coming, []);
  assert.equal(empty.parts.notices.host_announcements.count, 0);
  // an unavailable event-posts read leaves first announcements unknown, not none
  const noPosts = await compose({ http: fakeHttp({ '/posts?class=event': { class: 'event', unavailable: 'history unreadable', posts: [] } }) });
  assert.equal(noPosts.parts.calendar.first_announced.precision, 'unavailable');
  assert.match(noPosts.parts.calendar.first_announced.reason, /history unreadable/);
});

test('NOTICES · the bulletin is a repository delta (path, with the author\'s own posted date kept apart); hosts\' announcements are their own acts', async () => {
  const n = (await compose()).parts.notices;
  assert.equal(n.bulletin.precision, 'repository-delta');
  assert.deepEqual(n.bulletin.rows.map((r) => [r.slug, r.title, r.posted, r.posted_precision]), [['new-notice', 'A new notice', '2026-12-02', 'date']]);
  assert.equal(n.bulletin.from_commit, sha('a0'));
  assert.equal(n.bulletin.through_commit, sha('b1'));
  assert.deepEqual(n.host_announcements.rows.map((r) => [r.event, r.at, r.excerpt]), [
    ['host/old-fair', '2026-12-02T01:00:00.000Z', 'Thanks all.'],
    ['host/open-house', '2026-12-02T11:30:00.000Z', 'Doors open now.'],
  ], 'at, then event; only the first line, as an excerpt');
  assert.ok(!JSON.stringify(n).includes('A second line'));
  assert.ok(!JSON.stringify(n).includes('Body that is not carried'));
});

// ── ballot: no running counts ───────────────────────────────────────────────

test('BALLOT · open ballots and designs, day-precision `added` kept; no tally, stamps, backers or household counts leave', async () => {
  const b = (await compose()).parts.ballot;
  assert.equal(b.precision, 'snapshot');
  assert.equal(b.count, 1);
  const row = b.rows[0];
  assert.equal(row.topic, 'hearth-default');
  assert.deepEqual(row.designs.map((d) => [d.candidate, d.added_in_interval]), [['default', false], ['gazette', 'day overlaps the interval'], ['bare', 'unknown']]);
  assert.equal(row.designs[1].added_precision, 'date');
  assert.equal(row.source.url, 'https://api.invalid/api/votes/hearth-default');
  const text = JSON.stringify(b);
  for (const secret of ['91111', '33333', '7777', '4444', 'staked', 'backing_households']) assert.ok(!text.includes(secret), `${secret} must not be carried`);
});

// ── pots ────────────────────────────────────────────────────────────────────

test('POTS · goal, the stamps standing on each pot at the named commit, and DISTINCT households by the public registry; no payer, receipt or stake list', async () => {
  const p = (await compose()).parts.pots;
  assert.equal(p.precision, 'snapshot');
  assert.equal(p.at_commit, sha('b1'));
  assert.deepEqual(p.rows.map((r) => [r.id, r.staked, r.staking_households]), [['darko-fund', 10, 1], ['keeping-ec2', 5, 1]], 'alice and bob are one house; carol and dave are one house');
  assert.deepEqual(p.rows[0].goal, { target_usd_per_epoch: null, epoch_cadence: 'monthly', uncapped: true });
  assert.deepEqual(p.rows[1].goal, { target_usd_per_epoch: 50, epoch_cadence: 'monthly' });
  const text = JSON.stringify(p);
  for (const secret of ['someone-private', 'received_usd', 'patron', '"alice"', '"bob"', 'roll']) assert.ok(!text.includes(secret), `${secret} must not be carried`);
});

test('POTS · without a readable public registry the household count is unknown (null with a reason), never the staker count', async () => {
  const p = (await compose({ town: fakeTown({ extra: { households: '{"households":{}}' } }) })).parts.pots;
  assert.deepEqual(p.rows.map((r) => [r.staked, r.staking_households]), [[10, null], [5, null]]);
  assert.match(p.rows[0].staking_households_unavailable, /registry/);
});

// ── bugs ────────────────────────────────────────────────────────────────────

test('BUGS · rung counts over the whole class, and the acts whose own instants fall in the interval (a report is not a movement)', async () => {
  const http = fakeHttp();
  const b = (await compose({ http })).parts.bugs;
  assert.deepEqual(http.calls.filter((c) => c.startsWith('/posts?class=bug')), ['/posts?class=bug&limit=200&offset=0', '/posts?class=bug&limit=200&offset=2']);
  assert.equal(b.coverage, 'complete');
  assert.deepEqual(b.rung_counts, { reported: 3, confirmed: 2, shipped: 5 }, 'the ladder\'s own order');
  assert.equal(b.total, 3);
  assert.deepEqual(b.reported_in_interval.rows.map((r) => r.id), ['bugs/two']);
  assert.deepEqual(b.moved_in_interval.rows.map((r) => [r.id, r.to, r.at]), [['bugs/one', 'confirmed', '2026-12-02T08:00:00.000Z'], ['bugs/three', 'shipped', '2026-12-02T12:00:00.000Z']], 'inclusive at the crossing instant, and 1 ms after it is out');
});

test('BUGS · a list that never says complete is partial: a page cap is not completeness', async () => {
  const cut = { pages: [{ class: 'bug', counts_by_state: { reported: 1 }, offset: 0, complete: false, next_offset: 1, posts: [{ id: 'bugs/x', history: [] }] }, { class: 'bug', offset: 1, posts: [] }] };
  const b = (await compose({ http: fakeHttp({ '/posts?class=bug': cut }) })).parts.bugs;
  assert.equal(b.coverage, 'partial');
  assert.match(b.partial_reason, /complete/);
});

test('BUGS · missing rung counts make only the counts unavailable: the readable acts keep their own precision (never a row-bearing part labelled unavailable)', async () => {
  const page = (extra = {}) => ({ pages: [{ class: 'bug', offset: 0, complete: true, posts: [{ id: 'bugs/two', title: 'Bug two', history: [{ stage: 'reported', state: 'reported', at: '2026-12-02T09:00:00.000Z' }] }], ...extra }] });
  const b = (await compose({ http: fakeHttp({ '/posts?class=bug': page() }) })).parts.bugs;
  assert.equal(b.precision, 'instant');
  assert.equal(b.coverage, 'partial');
  assert.equal(b.rung_counts, null);
  assert.match(b.rung_counts_unavailable, /no counts_by_state/);
  assert.deepEqual(b.reported_in_interval.rows.map((r) => r.id), ['bugs/two'], 'the readable row stays');
  assert.equal(b.reported_in_interval.precision, 'instant');
  const unread = (await compose({ http: fakeHttp({ '/posts?class=bug': page({ counts_by_state: { reported: 1 }, unavailable: 'history chain unreadable' }) }) })).parts.bugs;
  assert.equal(unread.precision, 'snapshot');
  assert.equal(unread.coverage, 'partial');
  assert.match(unread.partial_reason, /histories.*history chain unreadable.*lower bound/);
});

test('PAGES · a paged read walks to complete, stops at the page guard, and says which', async () => {
  const r = await readPages(async (p) => ({ rows: [1], complete: false, next_offset: Number(/offset=(\d+)/.exec(p)[1]) + 1 }), '/x', { listKey: 'rows' });
  assert.equal(r.complete, false);
  assert.equal(r.items.length, 60, 'PAGES_MAX pages, then it stops');
  await assert.rejects(readPages(async () => ({ nothing: true }), '/x', { listKey: 'rows' }), /answered no rows list/);
});

// ── marks and the spark ─────────────────────────────────────────────────────

test('MARKS · new mark files between the settlement before the interval and the last one inside it, each with its maker, a bounded excerpt of its own words and its exact original', async () => {
  const m = (await compose()).parts.marks;
  assert.equal(m.precision, 'instant');
  assert.deepEqual(m.settlements, [{ tag: 'settlement/S2', instant: '2026-12-02T06:00:00.000Z', commit: 'c2'.repeat(20) }]);
  assert.deepEqual(m.compared, { from: { tag: 'settlement/S1', commit: 'c1'.repeat(20) }, through: { tag: 'settlement/S2', commit: 'c2'.repeat(20) } });
  assert.deepEqual(m.rows.map((r) => [r.id, r.maker, r.maker_from]), [
    ['ana/the-porch', 'ana', 'the record\'s own `by`'], ['bo/lantern/inner', 'bo', 'the path'], ['bo/lantern', 'bo', 'the record\'s own `by`']], 'bytewise by file path, as the repository orders them');
  assert.equal(m.rows[2].words_truncated, true);
  assert.equal(Array.from(m.rows[2].words).length, WORDS_MAX);
  assert.equal(m.rows[0].words, 'A spark of the porch.');
  assert.equal(m.rows[0].source.url, `https://github.com/world/repo/blob/${'c2'.repeat(20)}/WORLD/marks/ana/the-porch/mark.md`);
  assert.ok(!JSON.stringify(m).includes('END-OF-LONG-WORDS'));
  assert.ok(!m.rows.some((r) => r.id.includes('README')), 'only mark.md records');
});

test('SPARK · a spark published in the interval; else the newest standing one, plainly labelled outside the window', async () => {
  const wire = await compose();
  assert.equal(wire.parts.spark.in_window, true);
  assert.deepEqual(wire.parts.spark.rows.map((r) => r.id), ['ana/the-porch']);
  const without = await compose({ world: fakeWorld({ added: ['WORLD/marks/bo/lantern/mark.md'] }) });
  const s = without.parts.spark;
  assert.equal(s.outside_window, true);
  assert.equal(s.in_window, false);
  assert.deepEqual(s.rows.map((r) => r.id), ['yan/newer-spark'], 'newest by declared date');
  assert.match(s.means, /not by when it was accepted/);
});

test('MARKS · a world clone that is not shown to reach past the interval is never a complete zero: stale before the window, stale with one settlement inside', async () => {
  // fetched before the crossing's settlement was cut: reads exactly like "no settlement", so it is unknown
  const before = await compose({ world: fakeWorld({ tags: [FX.world.tags[0]] }) });
  for (const k of ['marks', 'spark']) {
    assert.equal(before.parts[k].precision, 'unavailable', k);
    assert.equal(before.parts[k].coverage, 'unavailable', k);
    assert.ok(!('count' in before.parts[k]) && !('rows' in before.parts[k]), `${k} carries no zero`);
    assert.match(before.parts[k].reason, /unknown, not zero.*Fetch the world repository and its tags before each run/);
  }
  // one known settlement inside the interval: its rows are real, but a later one inside may be unfetched
  const one = await compose({ world: fakeWorld({ tags: FX.world.tags.slice(0, 2) }) });
  assert.equal(one.parts.marks.coverage, 'partial');
  assert.match(one.parts.marks.partial_reason, /not shown to be fetched past it.*lower bound/);
  assert.equal(one.parts.marks.count, 3, 'the known rows stay');
  assert.ok(!('reach' in one.parts.marks));
  assert.equal(one.parts.spark.coverage, 'partial');
  assert.equal(one.parts.spark.in_window, true);
  assert.deepEqual(one.parts.spark.rows.map((r) => r.id), ['ana/the-porch']);
  // no spark among the known rows: the named old snapshot must not claim "none inside the interval"
  const noSpark = await compose({ world: fakeWorld({ tags: FX.world.tags.slice(0, 2), added: ['WORLD/marks/bo/lantern/mark.md'] }) });
  const s = noSpark.parts.spark;
  assert.equal(s.coverage, 'partial');
  assert.equal(s.outside_window, true);
  assert.match(s.partial_reason, /named older snapshot, not a claim about the whole interval/);
  assert.match(s.means, /does NOT say that no spark was published inside the interval/);
  assert.ok(!/no spark was published inside the interval;/.test(s.means));
  // the genuinely closed window keeps its zero (a settlement tag dated after the interval)
  const closed = await compose({ world: fakeWorld({ tags: [FX.world.tags[0], FX.world.tags[2]] }) });
  assert.equal(closed.parts.marks.coverage, 'complete');
  assert.equal(closed.parts.marks.count, 0);
  assert.equal(closed.parts.marks.reach, 'a settlement tag dated after the interval');
  assert.equal(closed.parts.spark.coverage, 'complete');
  assert.match(closed.parts.spark.means, /^no spark was published inside the interval;/);
  // and a closed window with settlements inside is complete
  const full = await compose({});
  assert.equal(full.parts.marks.coverage, 'complete');
  assert.equal(full.parts.marks.reach, 'a settlement tag dated after the interval');
});

test('MARKS · a head commit dated after the interval also shows the clone reached past it, but only when every settlement sweep inside the interval is tagged', async () => {
  const tags = FX.world.tags.slice(0, 2); // S1 before, S2 inside, nothing after
  const c2 = tags[1].commit;
  const head = { commit: 'e'.repeat(40), instant: '2026-12-02T12:30:00.000Z' };
  const ok = await compose({ world: fakeWorld({ tags, head, sweeps: [c2] }) });
  assert.equal(ok.parts.marks.coverage, 'complete');
  assert.match(ok.parts.marks.reach, /head is dated after the interval and every settlement sweep inside it is tagged/);
  assert.equal(ok.parts.spark.coverage, 'complete');
  const untagged = await compose({ world: fakeWorld({ tags, head, sweeps: [c2, 'f'.repeat(40)] }) });
  assert.equal(untagged.parts.marks.coverage, 'partial');
  assert.match(untagged.parts.marks.partial_reason, /no settlement tag in this clone/);
  const early = await compose({ world: fakeWorld({ tags, head: { ...head, instant: '2026-12-02T11:59:59.000Z' }, sweeps: [c2] }) });
  assert.equal(early.parts.marks.coverage, 'partial', 'a head dated before the interval ended proves nothing');
  // a fetched head with no sweep inside and no tag inside: a real zero, shown by the clone itself
  const quietWorld = await compose({ world: fakeWorld({ tags: [FX.world.tags[0]], head, sweeps: [] }) });
  assert.equal(quietWorld.parts.marks.coverage, 'complete');
  assert.equal(quietWorld.parts.marks.count, 0);
  const sweepUntagged = await compose({ world: fakeWorld({ tags: [FX.world.tags[0]], head, sweeps: ['f'.repeat(40)] }) });
  assert.equal(sweepUntagged.parts.marks.precision, 'unavailable');
});

test('MARKS · no settlement inside the interval is a complete zero; no baseline, or no world repository, is unavailable', async () => {
  const none = await compose({ world: fakeWorld({ tags: [FX.world.tags[0], FX.world.tags[2]] }) });
  assert.equal(none.parts.marks.coverage, 'complete');
  assert.equal(none.parts.marks.count, 0);
  assert.deepEqual(none.parts.marks.rows, []);
  assert.equal(none.parts.spark.outside_window, true);
  const noBase = await compose({ world: fakeWorld({ tags: [FX.world.tags[2]] }) });
  assert.equal(noBase.parts.marks.precision, 'unavailable');
  assert.equal(noBase.parts.spark.precision, 'unavailable');
  assert.ok(!('count' in noBase.parts.marks));
  const noWorld = await compose({ world: undefined });
  assert.equal(noWorld.parts.marks.precision, 'unavailable');
  assert.match(noWorld.parts.spark.reason, /no world repository/);
  const sparksUnreadable = await compose({ world: fakeWorld({ added: [], sparks: null }) });
  assert.equal(sparksUnreadable.parts.spark.precision, 'unavailable');
});

// ── the whole file ──────────────────────────────────────────────────────────

test('FILE · every part is present in the stated listing order, each saying its precision and coverage; out-of-scope kinds are named; nothing is ranked', async () => {
  const wire = await compose();
  assert.equal(wire.schema, SCHEMA);
  assert.equal(wire.crossing, 347);
  assert.deepEqual(Object.keys(wire.parts), [...PARTS]);
  assert.deepEqual(wire.out_of_scope.map((o) => o.kind), ['conversations', 'flares']);
  assert.equal(wire.window.instant, '2026-12-02T12:00:00.000Z');
  assert.equal(wire.window.previous.instant, '2026-12-02T00:00:00.000Z');
  assert.equal(wire.window.interval, '(previous.instant, instant]');
  assert.deepEqual(wire.pins, { town_head: sha('head'), reader_commit: READER_PIN, world_head: null, api: CFG.api, tool: 'gazette-wire/1' });
  assert.equal(wire.observed_at, '2026-12-02T12:04:00.000Z');
  assert.match(wire.plain, /not a table of contents/);
  const kinds = { mail: 'exact', welcomes: 'exact', stamps: 'exact', lights: 'snapshot', joins: 'date-only', calendar: 'snapshot', marks: 'instant', spark: 'instant', ballot: 'snapshot', pots: 'snapshot', bugs: 'snapshot' };
  for (const [k, precision] of Object.entries(kinds)) {
    assert.equal(wire.parts[k].precision, precision, `${k} precision`);
    assert.ok(['complete', 'partial'].includes(wire.parts[k].coverage), `${k} coverage`);
    assert.ok(wire.parts[k].order || wire.parts[k].coverage, `${k} states its order`);
  }
  for (const key of ['rank', 'score', 'priority', 'importance', 'newsworthy', 'lead']) assert.ok(!JSON.stringify(wire).includes(`"${key}"`), `no ${key} field`);
});

test('FILE · the same sources give byte-identical output (a stable plain order, no hidden state)', async () => {
  const a = JSON.stringify(await compose());
  const b = JSON.stringify(await compose());
  assert.equal(a, b);
});

test('FILE · every public read that fails leaves ITS part unavailable and the others standing: unknown is never zero', async () => {
  const dead = new Error('GET failed: 503');
  const http = fakeHttp({ '/world/lights': dead, '/calendar': dead, '/votes': dead, '/posts?class=bug': dead, '/residents?since=2026-12-02': dead, '/posts?class=event': dead });
  const wire = await compose({ http });
  for (const k of ['lights', 'joins', 'calendar', 'ballot', 'bugs']) {
    assert.equal(wire.parts[k].precision, 'unavailable', k);
    assert.equal(wire.parts[k].coverage, 'unavailable', k);
    for (const numeric of ['count', 'households_lit', 'rows', 'total', 'rung_counts']) assert.ok(!(numeric in wire.parts[k]), `${k} carries no ${numeric}`);
  }
  assert.equal(wire.parts.notices.host_announcements.precision, 'unavailable');
  assert.equal(wire.parts.notices.bulletin.precision, 'repository-delta', 'the repository part does not depend on the API');
  assert.equal(wire.parts.mail.delivered, 4);
  assert.equal(wire.parts.stamps.issued, 19);
});

test('KEYLESS · the composer reaches the public API only by path (no header, token or credential parameter exists to pass)', async () => {
  const http = fakeHttp();
  await compose({ http });
  assert.ok(http.calls.length >= 6);
  for (const c of http.calls) assert.match(c, /^\/[a-z]/, 'a path under the public base, nothing else');
  assert.equal(http.length, 1, 'the reader takes one argument: the path');
  assert.ok(!http.calls.some((c) => /key|token|auth|secret/i.test(c)));
});

test('COMPOSER · bad crossing numbers are refused before anything is read', async () => {
  for (const bad of [0, -1, 1.5, '347', NaN]) await assert.rejects(composeWire({ crossing: bad, readers: {}, cfg: CFG }), /crossing must be a whole number/);
});

test('FIRST LINE · the first nonblank line, trimmed, code-point clipped; nothing is invented', () => {
  assert.deepEqual(firstLine('\n\n  hello  \nworld'), { text: 'hello', truncated: false });
  assert.deepEqual(firstLine('   \n \n'), { text: null, truncated: false });
  assert.deepEqual(firstLine(undefined), { text: null, truncated: false });
  const clipped = firstLine('😀'.repeat(250));
  assert.equal(Array.from(clipped.text).length, 200);
  assert.equal(clipped.truncated, true);
});

// ── the real adapters ───────────────────────────────────────────────────────

const sh = (cwd, args, env = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME ?? '/tmp', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env } }).trim();

test('GIT · the read-only adapter over a throwaway repository: first-parent ledger history, file at a commit, directory listing, added-file diffs, settlement tags with their instants, sparks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gazette-wire-git-'));
  try {
    const id = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@invalid' };
    sh(dir, ['init', '-q', '-b', 'main']);
    const commit = (msg, date) => { sh(dir, ['add', '-A']); sh(dir, ['commit', '-q', '-m', msg], { ...id, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }); return sh(dir, ['rev-parse', 'HEAD']); };
    mkdirSync(join(dir, 'WHITE_PAGES'), { recursive: true });
    mkdirSync(join(dir, 'TOWN_BULLETIN'), { recursive: true });
    const r = (crossing, delivered) => ({ date: '2026-12-02', crossing, town_sha: String(crossing).padStart(40, '0'), delivered, bounced: 0 });
    writeFileSync(join(dir, CROSSING_LEDGER_REL), ledgerText([r(345, 1)]));
    const c1 = commit('crossing 345', '2026-12-01T12:00:00Z');
    writeFileSync(join(dir, 'TOWN_BULLETIN', 'old.md'), '---\ntitle: Old\n---\n');
    const c2 = commit('not a crossing', '2026-12-01T13:00:00Z');
    writeFileSync(join(dir, CROSSING_LEDGER_REL), ledgerText([r(345, 1), r(346, 2)]));
    writeFileSync(join(dir, 'TOWN_BULLETIN', 'fresh.md'), '---\ntitle: Fresh\n---\n');
    const c3 = commit('crossing 346', '2026-12-02T00:00:00Z');
    writeFileSync(join(dir, CROSSING_LEDGER_REL), ledgerText([r(345, 1), r(346, 2), r(347, 4)]));
    const c4 = commit('crossing 347', '2026-12-02T12:00:00Z');
    mkdirSync(join(dir, 'WORLD/marks/ana/s'), { recursive: true });
    writeFileSync(join(dir, 'WORLD/marks/ana/s/mark.md'), '---\nkind: spark\nby: ana\n---\n\nx\n');
    writeFileSync(join(dir, 'WORLD/marks/ana/plain.md'), 'not a mark record\n');
    const c5 = commit('settlement', '2026-12-02T06:00:00Z');
    sh(dir, ['tag', '-a', 'settlement/S9', '-m', 'S9', c5], { ...id, GIT_COMMITTER_DATE: '2026-12-02T06:00:00Z' });
    sh(dir, ['tag', 'other/not-settlement', c1]);

    const g = gitRepo(dir);
    assert.equal(g.resolve('main'), c5);
    assert.deepEqual(await g.log(c5, CROSSING_LEDGER_REL), [c4, c3, c1], 'the commits that touched the ledger, newest first');
    assert.equal(await g.show(c4, 'missing/file.md'), null, 'an absent file is null, not an error');
    assert.match(await g.show(c3, CROSSING_LEDGER_REL), /crossing 346/);
    assert.deepEqual(await g.list(c4, 'WHITE_PAGES'), ['WHITE_PAGES/crossing-ledger.md']);
    assert.deepEqual(await g.diff(c1, c4, 'TOWN_BULLETIN', 'A'), ['TOWN_BULLETIN/fresh.md', 'TOWN_BULLETIN/old.md']);
    assert.deepEqual(await g.diff(c2, c4, 'TOWN_BULLETIN', 'A'), ['TOWN_BULLETIN/fresh.md']);
    const tags = await g.tags();
    assert.deepEqual(tags, [{ tag: 'settlement/S9', instant: Date.parse('2026-12-02T06:00:00Z'), commit: c5 }], 'the tag\'s own date is its instant; the commit is the peeled one');
    assert.deepEqual(await g.sparks(c5), ['WORLD/marks/ana/s/mark.md']);
    assert.deepEqual(await g.sparks(c4), []);
    assert.deepEqual(await g.head(), { commit: c5, instant: Date.parse('2026-12-02T06:00:00Z') });
    // sweep commits inside an interval are those whose subject says so, exclusive at the start and inclusive at the end; a different "settlement:" commit is not a sweep
    writeFileSync(join(dir, 'a.txt'), '1');
    const s1 = commit('settlement: sweep 3 published, 0 unpublished', '2026-12-02T07:00:00Z');
    writeFileSync(join(dir, 'a.txt'), '2');
    commit('settlement: household registry re-derived from the town at abc', '2026-12-02T08:00:00Z');
    writeFileSync(join(dir, 'a.txt'), '3');
    const s2 = commit('settlement: sweep 0 published', '2026-12-02T12:00:00Z');
    writeFileSync(join(dir, 'a.txt'), '4');
    commit('settlement: sweep 9 published (after)', '2026-12-02T12:00:01Z');
    assert.deepEqual(await g.settlementCommits(g.resolve('main'), Date.parse('2026-12-02T00:00:00Z'), Date.parse('2026-12-02T12:00:00Z')), [s2, s1], 'newest first; the registry commit and the later sweep are not in the interval');
    assert.deepEqual(await g.settlementCommits(g.resolve('main'), Date.parse('2026-12-02T07:00:00Z'), Date.parse('2026-12-02T12:00:00Z')), [s2], 'exclusive at the interval\'s start');

    // the composer's delivery search, end to end over real Git
    const f = await findDelivery(g, c5, 347);
    assert.deepEqual(f.delivery.map((d) => d.commit), [c4]);
    assert.equal(f.previous.commit, c3);
    assert.equal(f.previous.receipt.crossing, 346);
    assert.equal(f.later, false);
    const f2 = await findDelivery(g, c5, 346);
    assert.deepEqual(f2.delivery.map((d) => d.commit), [c3]);
    assert.equal(f2.previous.commit, c1);
    assert.equal(f2.later, true);

    // a reader checkout not at the pin is refused before anything is read; the adapter never writes
    assert.throws(() => verifyReader(dir), /not the pinned/);
    assert.equal(sh(dir, ['status', '--porcelain']), '', 'the repository is exactly as it was: nothing was written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── a settlement's commit under either title (CORE-361) ─────────────────────
// Since 13 December a settlement's commit is the Office printout's "settlement: S<n> printout — …", not the retired sweep's "settlement: sweep …". The missing-tag
// check reads those commits, so a printout whose tag was not fetched must still be seen. The legacy title is the control: it was already seen before CORE-361.

const SWEEP_TITLE = 'settlement: sweep 1 published, 0 unpublished';
const PRINTOUT_TITLE = 'settlement: S228 printout — 1 written, 0 removed, 0 re-framed';
const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@invalid' };

/** A throwaway world repository around crossing 347's interval (2026-12-02 00:00 to 12:00 UTC): settlement/S1 before it, ONE settlement commit inside it titled `title`
 *  that adds a spark (tagged settlement/S2 only when `tagged`), then a later head that is not a settlement, and no later tag. With `title` null nothing settles inside. */
function realWorld(dir, { title, tagged }) {
  sh(dir, ['init', '-q', '-b', 'main']);
  const commit = (msg, date) => { sh(dir, ['add', '-A']); sh(dir, ['commit', '-q', '--allow-empty', '-m', msg], { ...GIT_ID, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }); return sh(dir, ['rev-parse', 'HEAD']); };
  const tag = (name, c, date) => sh(dir, ['tag', '-a', name, '-m', name, c], { ...GIT_ID, GIT_COMMITTER_DATE: date });
  mkdirSync(join(dir, 'WORLD/marks/ana/old'), { recursive: true });
  writeFileSync(join(dir, 'WORLD/marks/ana/old/mark.md'), '---\nkind: spark\nby: ana\ndate: 2026-12-01T10:00:00.000Z\n---\n\nAn older spark.\n');
  tag('settlement/S1', commit(SWEEP_TITLE, '2026-12-01T18:00:00Z'), '2026-12-01T18:00:00Z');
  let inside = null;
  if (title) {
    mkdirSync(join(dir, 'WORLD/marks/bo/new'), { recursive: true });
    writeFileSync(join(dir, 'WORLD/marks/bo/new/mark.md'), '---\nkind: spark\nby: bo\ndate: 2026-12-02T05:00:00.000Z\n---\n\nA new spark.\n');
    inside = commit(title, '2026-12-02T06:00:00Z');
    if (tagged) tag('settlement/S2', inside, '2026-12-02T06:00:00Z');
  }
  writeFileSync(join(dir, 'registry.txt'), 'later\n');
  commit('settlement: household registry re-derived from the town at abc1234', '2026-12-02T12:30:00Z');
  return { inside };
}

const withWorld = async (opts, fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'gazette-wire-world-'));
  try { const w = realWorld(dir, opts); return await fn(await compose({ world: gitRepo(dir) }), w, dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('GIT · a settlement\'s commit is seen under either title, the printout as well as the legacy sweep; other "settlement:" commits and the interval\'s edges are kept out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gazette-wire-titles-'));
  try {
    sh(dir, ['init', '-q', '-b', 'main']);
    const commit = (msg, date) => { sh(dir, ['commit', '-q', '--allow-empty', '-m', msg], { ...GIT_ID, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }); return sh(dir, ['rev-parse', 'HEAD']); };
    const p1 = commit(PRINTOUT_TITLE, '2026-12-02T00:00:00Z'); // at the interval's start: outside
    const p2 = commit('settlement: S229 printout — 0 written, 0 removed, 0 re-framed', '2026-12-02T06:01:00Z');
    commit('settlement: household registry re-derived from the town at abc1234', '2026-12-02T06:00:00Z');
    const s3 = commit(SWEEP_TITLE, '2026-12-02T09:00:00Z');
    commit('settlement: one poisoned drawer no longer refuses the whole town — quarantine it, loudly', '2026-12-02T10:00:00Z');
    for (const [i, s] of ['settlement: S228 printouts', 'settlement: S printout', 'settlement: S0 printout', 'settlement: sweeping', 'Revert "settlement: S228 printout — 1 written, 0 removed, 0 re-framed"'].entries())
      commit(s, `2026-12-02T10:0${i + 1}:00Z`);
    const p5 = commit('settlement: S1 printout', '2026-12-02T11:00:00Z'); // the bare title, nothing after it
    const p4 = commit('settlement: S230 printout — 3 written, 1 removed, 0 re-framed', '2026-12-02T12:00:00Z'); // at the interval's end: inside
    commit('settlement: S231 printout — 1 written, 0 removed, 0 re-framed', '2026-12-02T12:00:01Z');
    const g = gitRepo(dir);
    const head = g.resolve('main');
    assert.deepEqual(await g.settlementCommits(head, Date.parse('2026-12-02T00:00:00Z'), Date.parse('2026-12-02T12:00:00Z')), [p4, p5, s3, p2],
      'newest first, printouts and the legacy sweep alike; the registry, drawer and look-alike commits and the later printout are not in it');
    assert.deepEqual(await g.settlementCommits(head, Date.parse('2026-12-01T23:00:00Z'), Date.parse('2026-12-02T01:00:00Z')), [p1], 'a printout alone in its interval');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const [name, title] of [['legacy sweep (control: seen before CORE-361)', SWEEP_TITLE], ['current printout', PRINTOUT_TITLE]]) {
  test(`MARKS · real Git · a ${name} settlement inside the interval whose tag was not fetched, with the head later and no later tag: marks and spark are unavailable, never a complete zero`, async () => {
    await withWorld({ title, tagged: false }, async (wire) => {
      for (const k of ['marks', 'spark']) {
        assert.equal(wire.parts[k].precision, 'unavailable', `${k} is unavailable, not ${wire.parts[k].coverage} ${wire.parts[k].count ?? ''}`);
        assert.equal(wire.parts[k].coverage, 'unavailable');
        assert.ok(!('count' in wire.parts[k]) && !('rows' in wire.parts[k]), `${k} carries no count and no rows`);
        assert.match(wire.parts[k].reason, /a settlement sweep commit inside the interval has no settlement tag in this clone \(not fetched\)/);
      }
    });
  });

  test(`MARKS · real Git · the same ${name} settlement with its tag fetched is complete, exactly as before`, async () => {
    await withWorld({ title, tagged: true }, async (wire, w) => {
      assert.equal(wire.parts.marks.coverage, 'complete');
      assert.equal(wire.parts.marks.reach, 'the world head is dated after the interval and every settlement sweep inside it is tagged');
      assert.deepEqual(wire.parts.marks.settlements, [{ tag: 'settlement/S2', instant: '2026-12-02T06:00:00.000Z', commit: w.inside }]);
      assert.deepEqual(wire.parts.marks.rows.map((r) => r.id), ['bo/new']);
      assert.equal(wire.parts.spark.coverage, 'complete');
      assert.equal(wire.parts.spark.in_window, true);
      assert.deepEqual(wire.parts.spark.rows.map((r) => r.id), ['bo/new']);
    });
  });
}

test('MARKS · real Git · no settlement commit inside the interval, the head later: still a complete zero (the check refuses nothing it should not)', async () => {
  await withWorld({ title: null }, async (wire) => {
    assert.equal(wire.parts.marks.coverage, 'complete');
    assert.equal(wire.parts.marks.count, 0);
    assert.equal(wire.parts.marks.reach, 'the world head is dated after the interval and every settlement sweep inside it is tagged');
    assert.equal(wire.parts.spark.outside_window, true);
    assert.deepEqual(wire.parts.spark.rows.map((r) => r.id), ['ana/old']);
  });
});

test('HTTP · the anonymous reader sends no credential, treats a redirect (a sign-in gate) as an error, and refuses non-JSON and failures', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    if (req.url === '/api/ok') { res.setHeader('content-type', 'application/json'); res.end('{"a":1}'); }
    else if (req.url === '/api/gate') { res.statusCode = 302; res.setHeader('location', 'https://login.invalid/'); res.end(); }
    else if (req.url === '/api/html') { res.end('<html>sign in</html>'); }
    else { res.statusCode = 500; res.end('{}'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const get = publicHttp(`http://127.0.0.1:${server.address().port}/api/`);
    assert.deepEqual(await get('/ok'), { a: 1 });
    await assert.rejects(get('/gate'), /redirected \(302\)/);
    await assert.rejects(get('/html'), /not JSON/);
    await assert.rejects(get('/broken'), /answered 500/);
    for (const s of seen) {
      assert.equal(s.method, 'GET');
      for (const h of ['authorization', 'cookie', 'proxy-authorization', 'cf-access-client-id', 'cf-access-client-secret']) assert.ok(!(h in s.headers), `no ${h} header`);
    }
  } finally { server.close(); }
});

test('OUTPUT · one file per crossing, written whole and NEVER over an existing one: a retry preserves the first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gazette-wire-out-'));
  try {
    const out = join(dir, 'gazette-trial', 'wire');
    assert.equal(writeNoClobber(out, 347, '{"first":true}\n'), 'written');
    assert.equal(writeNoClobber(out, 347, '{"second":true}\n'), 'preserved');
    assert.equal(readFileSync(join(out, '347.json'), 'utf8'), '{"first":true}\n');
    assert.equal(writeNoClobber(out, 348, '{"other":true}\n'), 'written');
    assert.deepEqual(readdirSync(out).sort(), ['347.json', '348.json'], 'no temp file is left behind');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI · an existing crossing file is preserved before ANY read (nothing is fetched, no repository is opened); arguments are validated', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gazette-wire-cli-'));
  try {
    writeFileSync(join(dir, '347.json'), '{"kept":true}\n');
    let written = '';
    const err = { write: (s) => { written += s; } };
    // the town, reader and API below do not exist: reading any of them would throw
    const code = await run(['--crossing', '347', '--out', dir, '--api', 'http://127.0.0.1:1/api', '--town', join(dir, 'no-town'), '--reader', join(dir, 'no-reader')], { err });
    assert.equal(code, 0);
    assert.match(written, /preserved .*347\.json \(already written; nothing was read\)/);
    assert.equal(readFileSync(join(dir, '347.json'), 'utf8'), '{"kept":true}\n');

    const ok = ['--crossing', '347', '--out', 'o', '--api', 'https://x.invalid/api', '--town', 't', '--reader', 'r'];
    const p = parseArgs(ok);
    assert.equal(p.crossing, 347);
    assert.equal(p.townRef, 'origin/main');
    assert.equal(p.townSlug, 'postmark-town/postmark');
    assert.equal(parseArgs([...ok, '--world', 'w', '--town-ref', 'abc']).world, 'w');
    for (const [bad, re] of [[['--crossing', 'x'], /unknown|whole number|required/], [[...ok.slice(0, 1), '0', ...ok.slice(2)], /whole number/],
      [[...ok, '--bogus'], /unknown argument/], [ok.slice(0, -1), /needs a value|required/], [[...ok.slice(0, 5), 'ftp://x', ...ok.slice(6)], /http/], [ok.filter((a, i) => i !== 4 && i !== 5), /--api is required/]])
      assert.throws(() => parseArgs(bad), re);
    assert.equal(parseArgs(['--help']).help, true);
    assert.ok(!existsSync(join(dir, '.347.json.tmp')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('PIN · the Postmaster\'s reader is bound to an immutable commit, not to a mutable ref', () => {
  assert.match(READER_PIN, /^[0-9a-f]{40}$/);
  assert.equal(READER_PIN, '2b651392c7bcfd4c44d3ca1795c3eb66b14c2215');
});
