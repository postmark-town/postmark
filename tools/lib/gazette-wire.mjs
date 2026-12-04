// lib/gazette-wire.mjs — THE WIRE'S COMPOSER (POS-1323; Darko 2026-12-02, "Yes, set up a one-week trial", "Ferry's line").
//
// A plain composer: given one crossing number and READERS it is handed, it returns the wire for that crossing as one JSON-able value. It reads no key, holds no
// credential, writes nothing and reaches nothing itself: every source is an injected reader (tools/gazette-wire.mjs wires the real, keyless ones), so the tests drive
// it with invented sources and the same code runs for real.
//
// WHAT THE WIRE IS. A reporting notebook, not a table of contents (Ferry's own words): lists of source-linked rows and arithmetic, each part saying HOW EXACT it is.
// Code owns the arithmetic, the inventories and the coverage limits. It never ranks, never picks what is newsworthy, never claims a time or a zero its source does not
// keep. Every kind states its one plain order; every row carries its source. Fixed parts order is the listing order of PARTS below; it means nothing about importance.
//
// PRECISION (how a part's membership in THIS crossing is known; says what the page may print):
//   exact             the crossing's own record names the rows: mail, welcome letters (the delivery commits), the stamp ledger lines appended between the two delivery commits
//   repository-delta  what arrived in the public repository between the two named commits
//   instant           each row carries a real instant and the part is cut to the interval (previous.instant, instant]
//   date-only         the source keeps a day, not an instant: rows whose DAY overlaps the interval, which may precede it; never promoted to a time
//   snapshot          the state when the wire was captured (or at a named commit); not a history, never backfilled
//   unavailable       the source could not be read: no rows, no zero, a reason
// COVERAGE (whether the part's rows are the whole of what its source holds for that precision):
//   complete          everything the source holds was read; an empty `rows` is then a COMPLETE ZERO
//   partial           a source was cut, capped or incomplete: the rows are a lower bound, and `partial_reason` says what
//   unavailable       nothing was read: never to be shown as zero
//
// NOT IN THE WIRE: conversations (cut at the settlement, six hours off the mail crossings) and flares (no public read at all). The file says so.

import { CROSSING_EPOCH_UTC, CROSSING_MS, CROSSING_LEDGER_REL, parseCrossingLedgerText, crossingAt } from '../crossings.mjs';
import { letterBody, parseFrontmatter } from '../envelope.mjs';
import { parseStampLedger, foldPrimaryMint, HOLO_MINT_RE, classifyEntry } from '../census-fold.mjs';
import { foldPotPositions } from '../stamp-mint.mjs';
import { isWelcomeId } from '../../WHITE_PAGES/registrar/WINDOW/welcome.mjs';

export const SCHEMA = 'postmark-gazette-wire/v1';

/** The Postmaster's reader (MEEPS/postmaster/tools/read-crossing.mjs) is on town main only, not on any train: the wire binds to THIS commit, never to a mutable main. */
export const READER_PIN = '2b651392c7bcfd4c44d3ca1795c3eb66b14c2215';
export const READER_REL = 'MEEPS/postmaster/tools/read-crossing.mjs';
export const READER_SCHEMA = 'postmark-whole-crossings/v1';

export const MAIL_LEDGER_REL = 'WHITE_PAGES/mail-ledger.md';
export const STAMP_LEDGER_REL = 'WHITE_PAGES/stamp-ledger.md';
export const HOUSEHOLDS_REL = 'tools/households.json';
export const BULLETIN_DIR = 'TOWN_BULLETIN';
export const POT_FILE_RE = /^WHITE_PAGES\/pot-([a-z0-9][a-z0-9-]*)\.json$/;

/** A letter's pointer carries at most this many characters of its first nonblank body line, labelled an excerpt. */
export const EXCERPT_MAX = 200;
/** A mark's own words ride as at most this many characters, labelled an excerpt, beside the exact original's link. */
export const WORDS_MAX = 280;
/** The town's quest-style lists a part carries whole up to this many rows; `count` always counts them all. */
export const LIST_MAX = 200;
/** The most pages of any paged public read, so a read that never says complete cannot loop; reaching it is `partial`, never complete. */
export const PAGES_MAX = 60;

export const PARTS = Object.freeze(['mail', 'welcomes', 'stamps', 'lights', 'joins', 'calendar', 'marks', 'spark', 'ballot', 'pots', 'bugs', 'notices']);

export const OUT_OF_SCOPE = Object.freeze([
  { kind: 'conversations', why: 'cut at the settlement, six hours off the mail crossings; not part of this wire' },
  { kind: 'flares', why: 'no public read exists for them' },
]);

// ── small, pure helpers ─────────────────────────────────────────────────────

export const crossingInstant = (n) => CROSSING_EPOCH_UTC + n * CROSSING_MS;
const iso = (ms) => new Date(ms).toISOString();
const dayOf = (ms) => iso(ms).slice(0, 10);

/** The UTC days that contain an instant of (previous, instant]. Two crossings 12h apart touch one or two days. */
export function windowDays(prevMs, curMs) {
  const days = [];
  for (let d = dayOf(prevMs + 1); d <= dayOf(curMs); d = dayOf(Date.parse(`${d}T00:00:00.000Z`) + 86400000)) days.push(d);
  return days;
}
const inInterval = (ms, prevMs, curMs) => Number.isFinite(ms) && ms > prevMs && ms <= curMs;

const clip = (text, max) => {
  const chars = Array.from(String(text));
  return chars.length > max ? { text: chars.slice(0, max).join(''), truncated: true } : { text: chars.join(''), truncated: false };
};
/** The first nonblank line of a text, trimmed, clipped; `{ text: null }` when there is none (never an invented line). */
export function firstLine(text, max = EXCERPT_MAX) {
  if (typeof text !== 'string') return { text: null, truncated: false };
  const line = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).find((l) => l !== '');
  return line === undefined ? { text: null, truncated: false } : clip(line, max);
}

const reasonOf = (e) => String(e?.message ?? e ?? 'unreadable').replace(/\s+/g, ' ').slice(0, 300);
const unavailable = (kind, reason, extra = {}) => ({ kind, precision: 'unavailable', coverage: 'unavailable', reason, ...extra });
const guard = async (kind, fn) => { try { return await fn(); } catch (e) { return unavailable(kind, reasonOf(e)); } };
const bySha = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const blobUrl = (slug, commit, path, anchor = '') => `https://github.com/${slug}/blob/${commit}/${encPath(path)}${anchor}`;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A public read that pages: walk it until it says complete, never past PAGES_MAX. Returns { items, complete, head }. */
export async function readPages(http, path, { limit = 200, listKey } = {}) {
  const items = [];
  let head = null;
  let offset = 0;
  for (let i = 0; i < PAGES_MAX; i++) {
    const sep = path.includes('?') ? '&' : '?';
    const page = await http(`${path}${sep}limit=${limit}&offset=${offset}`);
    head ??= page;
    const rows = page?.[listKey];
    if (!Array.isArray(rows)) throw new Error(`${path} answered no ${listKey} list`);
    items.push(...rows);
    if (page.complete === true) return { items, complete: true, head };
    if (page.complete !== false || !Number.isFinite(page.next_offset) || page.next_offset <= offset) return { items, complete: false, head };
    offset = page.next_offset;
  }
  return { items, complete: false, head };
}

// ── the crossing's own record: which commits delivered it ───────────────────

/**
 * The town's delivery commits, found in the crossing ledger's own history: a commit on the first-parent line that appended one receipt IS that crossing's delivery commit
 * (the receipt's `town_sha` names its READ parent, which is not it). `catchUp` runs inside one half-day share a number; each is its own commit.
 * `town.log(head, path)` lists first-parent commits touching `path`, newest first; `town.show(commit, path)` is the file at it, or null.
 * Returns { delivery: [{commit, receipt}] (newest first, crossing === n), previous: {commit, receipt}|null, later: boolean }.
 */
export async function findDelivery(town, head, crossing, { walkMax = 400 } = {}) {
  const log = await town.log(head, CROSSING_LEDGER_REL);
  const seen = [];
  for (const commit of log.slice(0, walkMax)) {
    const text = await town.show(commit, CROSSING_LEDGER_REL);
    if (text == null) throw new Error(`the crossing ledger is absent at ${commit}`);
    const { receipts, unrecognized } = parseCrossingLedgerText(text);
    if (unrecognized) throw new Error(`the crossing ledger has ${unrecognized} unreadable receipt line(s) at ${commit}`);
    if (!receipts.length) throw new Error(`the crossing ledger holds no receipt at ${commit}`);
    seen.push({ commit, receipt: receipts.at(-1), count: receipts.length });
    if (receipts.at(-1).crossing < crossing) break;
  }
  // a commit is a delivery only if it appended exactly one receipt over its older neighbour on this line
  for (let i = 0; i + 1 < seen.length; i++) {
    if (seen[i].count - seen[i + 1].count !== 1) throw new Error(`the crossing ledger changed other than by one receipt at ${seen[i].commit}`);
  }
  const delivery = seen.filter((s) => s.receipt.crossing === crossing).map(({ commit, receipt }) => ({ commit, receipt }));
  const prev = seen.find((s) => s.receipt.crossing < crossing);
  const later = seen.some((s) => s.receipt.crossing > crossing);
  return { delivery, previous: prev ? { commit: prev.commit, receipt: prev.receipt } : null, later, walked: seen.length };
}

// ── the parts ───────────────────────────────────────────────────────────────

function mailParts(ctx) {
  const { crossing, delivery, readerOut, cfg } = ctx;
  const receipts = delivery.map((d) => ({ crossing: d.receipt.crossing, date: d.receipt.date, delivery_commit: d.commit, read_parent: d.receipt.town_sha, delivered: d.receipt.delivered, bounced: d.receipt.bounced }));
  const order = 'ledger delivery order: delivery commits oldest first, each in the order its mail-ledger rows were appended';
  const crossings = readerOut.crossings ?? []; // the reader's order is already oldest first (first-parent history, reversed); kept as given
  const letters = [];
  let readerReceiptsAgree = true;
  for (const c of crossings) {
    if (c.receipt?.crossing !== crossing) readerReceiptsAgree = false;
    for (const l of c.letters ?? []) {
      const body = typeof l.content === 'string' ? letterBody(l.content) : null;
      const ex = firstLine(body ?? undefined);
      letters.push({
        id: l.id, from: l.from, to: l.to, thread: l.thread, date: l.date ?? null,
        excerpt: ex.text, excerpt_truncated: ex.truncated, excerpt_of: 'the first nonblank line of the letter body, at most 200 characters',
        source: { commit: l.source_commit, path: l.primary ?? l.path, url: blobUrl(cfg.townSlug, l.source_commit, l.primary ?? l.path) },
      });
    }
  }
  const deliveredN = receipts.reduce((n, r) => n + r.delivered, 0);
  const bouncedN = receipts.reduce((n, r) => n + r.bounced, 0);
  const agree = readerReceiptsAgree && letters.length === deliveredN;
  const mail = {
    kind: 'mail', precision: 'exact', coverage: agree ? 'complete' : 'partial',
    ...(agree ? {} : { partial_reason: 'the reader\'s letters do not equal the crossing receipts\' delivered count' }),
    order, receipts,
    delivered: deliveredN, bounced: bouncedN,
    new_threads: letters.filter((l) => l.thread === 'new').length,
    new_threads_means: 'delivered letters whose ledger thread is "new"; not current conversation roots',
    distinct_writers: new Set(letters.map((l) => l.from)).size,
    distinct_writers_means: 'distinct senders of this crossing\'s delivered letters; not recipients, bounce senders or households',
    letters,
    omitted: 'letter bodies beyond the excerpt, enclosures, bounced originals and every account or human detail are not carried; open the exact original by its source link',
  };
  const welcomes = {
    kind: 'welcomes', precision: 'exact', coverage: mail.coverage,
    ...(agree ? {} : { partial_reason: mail.partial_reason }),
    order: 'the mail part\'s delivery order',
    criterion: 'delivered letters from the postmaster whose id is a welcome id (WHITE_PAGES/registrar/WINDOW/welcome.mjs isWelcomeId); a subject that merely says "welcome" does not count',
    rows: letters.filter((l) => l.from === 'postmaster' && isWelcomeId(l.id, l.to)).map((l) => ({ id: l.id, to: l.to, source: l.source })),
  };
  welcomes.count = welcomes.rows.length;
  return { mail, welcomes };
}

/** What the stamp ledger appended between the two delivery commits: the canonical all-sources mint count (primary MINT rows plus holo rows), never a balance change. */
export function stampsPart({ before, after, afterText, beforeCommit, afterCommit, cfg, previousCrossing = null, crossing = null }) {
  const eb = parseStampLedger(before);
  const ea = parseStampLedger(after);
  if (ea.length < eb.length || eb.some((e, i) => e.raw !== ea[i].raw)) {
    return unavailable('stamps', 'the stamp ledger is not append-only between the two delivery commits (a rewrite, not an append): no issuance can be named');
  }
  const added = ea.slice(eb.length);
  const spanned = previousCrossing == null || crossing == null ? 1 : crossing - previousCrossing;
  const lineNos = [];
  afterText.replace(/\r\n/g, '\n').split('\n').forEach((l, i) => { if (l.startsWith('- ')) lineNos.push(i + 1); });
  const holo = (e) => HOLO_MINT_RE.exec(e.canonical);
  const primary = [...foldPrimaryMint(added).values()].reduce((n, v) => n + v, 0);
  const holoN = added.reduce((n, e) => n + (holo(e) ? Number(holo(e)[3]) : 0), 0);
  const byKind = {};
  let unknown = 0;
  for (const e of added) {
    const arrow = /^- \d{4}-\d{2}-\d{2} · MINT → \S+ · (\d+) · /.exec(e.canonical);
    const h = holo(e);
    if (!arrow && !h) { if (classifyEntry(e.canonical).kind === 'unknown') unknown += 1; continue; }
    const n = Number((arrow ?? h)[arrow ? 1 : 3]);
    const kind = h ? 'holo' : classifyEntry(e.canonical).kind;
    byKind[kind] = (byKind[kind] ?? 0) + n;
  }
  const first = lineNos[eb.length], last = lineNos[ea.length - 1];
  return {
    // exact only when the two commits are consecutive mail crossings; over a longer range it is what arrived between two commits, never a half-day's membership
    kind: 'stamps', precision: spanned > 1 ? 'repository-delta' : 'exact', coverage: 'complete',
    spans: previousCrossing == null || crossing == null ? null : { from_receipt_crossing: previousCrossing, through_crossing: crossing, crossings: spanned,
      means: spanned > 1 ? `crossings ${previousCrossing + 1} to ${crossing - 1} moved no mail, so these lines span ${spanned} half-days; the file does not place any line in one of them` : 'the two delivery commits are consecutive mail crossings' },
    order: 'ledger line order',
    issued: primary + holoN,
    issued_means: 'stamps generated by the new ledger lines: primary MINT rows plus holo rows (the canonical all-sources mint count); not balance changes, transfers, stakes or burns',
    primary_mint: primary, holo: holoN,
    by_kind: Object.fromEntries(Object.entries(byKind).sort(([a], [b]) => cmp(a, b))),
    range: {
      ledger: STAMP_LEDGER_REL, from_commit: beforeCommit, through_commit: afterCommit, entries_added: added.length,
      first_line: added.length ? first : null, last_line: added.length ? last : null,
      ...(added.length ? { url: blobUrl(cfg.townSlug, afterCommit, STAMP_LEDGER_REL, `#L${first}-L${last}`) } : {}),
    },
    range_means: 'the entry lines appended between the two named delivery commits (not necessarily written during the crossing); a day-only date on a line is not an instant',
    ...(unknown ? { unrecognized_entries: unknown } : {}),
  };
}

async function lightsPart(ctx) {
  const { http, now, crossing } = ctx;
  const r = await http('/world/lights');
  const observed_at = iso(now());
  const clockNow = crossingAt(now());
  if (!r || typeof r !== 'object') throw new Error('the lights read answered nothing readable');
  if (r.unavailable || !Array.isArray(r.lit)) {
    return unavailable('lights', String(r.unavailable ?? r.note ?? 'the office could not say which houses are lit'), { observed_at, answered_crossing: r.crossing ?? null, clock_crossing_at_capture: clockNow });
  }
  if (r.crossing !== crossing) {
    return unavailable('lights', `the office answered for crossing ${r.crossing}, not ${crossing}: a missed sample stays missing and is never backfilled with today's count`,
      { observed_at, answered_crossing: r.crossing ?? null, clock_crossing_at_capture: clockNow });
  }
  return {
    kind: 'lights', precision: 'snapshot', coverage: 'complete',
    order: 'a single figure',
    households_lit: r.lit.length,
    window: r.window ?? null,
    answered_crossing: r.crossing, clock_crossing_at_capture: clockNow, observed_at,
    label: 'households lit at capture: active in this crossing or the one before (window 1); NOT "households active since the previous crossing". It may carry up to a minute of cache age.',
    source: { read: 'GET /world/lights', url: ctx.apiUrl('/world/lights') },
  };
}

async function joinsPart(ctx) {
  const { http, prevMs, curMs } = ctx;
  const days = windowDays(prevMs, curMs);
  const { items, complete, head } = await readPages(http, `/residents?since=${days[0]}`, { listKey: 'residents' });
  const rows = items.filter((r) => typeof r?.joined === 'string' && days.some((d) => r.joined.slice(0, 10) === d))
    .map((r) => ({ handle: r.handle, joined: r.joined, joined_precision: /T/.test(r.joined) ? 'instant' : 'date', source: { url: ctx.apiUrl(`/residents/${r.handle}`) } }))
    .map((r) => (r.joined_precision === 'instant'
      ? { ...r, in_interval: inInterval(Date.parse(r.joined), prevMs, curMs) }
      : { ...r, day_overlaps_interval: true }))
    .filter((r) => r.in_interval !== false)
    .sort((a, b) => cmp(a.joined, b.joined) || cmp(a.handle, b.handle));
  return {
    kind: 'joins', precision: rows.some((r) => r.joined_precision === 'instant') && !rows.some((r) => r.joined_precision === 'date') ? 'instant' : 'date-only',
    coverage: complete ? 'complete' : 'partial', ...(complete ? {} : { partial_reason: 'the roster read did not say it was complete' }),
    order: 'joined, then handle',
    interval_days: days,
    means: 'residents whose recorded joined date falls on a day the interval touches; a day-only date cannot say whether it was before or after the interval\'s start',
    count: rows.length, roster_total: head?.town_total ?? null, rows,
    omitted: 'no human or account detail is carried',
  };
}

const eventRow = (e, ctx) => ({
  id: e.id, title: e.title, host: e.host ?? e.author ?? null, starts: e.starts ?? null, ends: e.ends ?? null, phase: e.phase ?? null,
  ...(e.cancelled ? { cancelled: true } : {}),
  ...(e.place?.name || e.place?.mark ? { place: { name: e.place.name ?? null, mark: e.place.mark ?? null } } : {}),
  source: { url: ctx.apiUrl(`/calendar/${e.id}`) },
});

async function calendarParts(ctx) {
  const { http, prevMs, curMs } = ctx;
  const cal = await http('/calendar');
  if (!cal || typeof cal !== 'object' || cal.error || cal.unavailable) throw new Error(`the calendar read answered ${cal?.unavailable ? `unavailable (${String(cal.unavailable).slice(0, 120)})` : 'no calendar'}`);
  for (const k of ['now', 'coming', 'ended']) if (!Array.isArray(cal[k])) throw new Error(`the calendar read answered no \`${k}\` list: not read, so no empty calendar is claimed`);
  const observed_at = iso(ctx.now());
  const byStart = (a, b) => cmp(a.starts ?? '', b.starts ?? '') || cmp(a.id, b.id);
  const live = [...cal.now, ...cal.coming].map((e) => eventRow(e, ctx)).sort(byStart);
  const events = await http('/posts?class=event');
  const posts = Array.isArray(events?.posts) && !events?.unavailable ? events.posts : null;
  const announced = posts === null ? null : posts.map((p) => {
    const first = Array.isArray(p.history) ? p.history[0] : null;
    return first?.at ? { id: p.id, title: p.title, host: p.author ?? null, announced_at: first.at, source: { url: ctx.apiUrl(`/calendar/${p.id}`) } } : null;
  }).filter((r) => r && inInterval(Date.parse(r.announced_at), prevMs, curMs))
    .sort((a, b) => cmp(a.announced_at, b.announced_at) || cmp(a.id, b.id));
  const calendar = {
    kind: 'calendar', precision: 'snapshot', coverage: 'complete',
    order: 'starts, then id', observed_at,
    means: 'what the calendar lists as on now or coming when the wire was captured; phases are the capture-time clock\'s, not what held during the crossing',
    on_now_or_coming: live,
    first_announced: announced === null
      ? { precision: 'unavailable', coverage: 'unavailable', reason: events?.unavailable ? `the event posts read answered unavailable (${String(events.unavailable).slice(0, 120)})` : 'the event posts read answered no list' }
      : { precision: 'instant', coverage: 'partial', partial_reason: 'the posts read lists events not ended more than 7 days before capture', order: 'announced_at, then id', count: announced.length, rows: announced },
    source: { read: 'GET /calendar', url: ctx.apiUrl('/calendar') },
  };
  // a host's announcement is a notice (its own instant), kept distinct from the event's first posting
  const hostNotices = [];
  for (const e of [...cal.now, ...cal.coming, ...cal.ended]) {
    for (const a of e.announcements ?? []) {
      if (!inInterval(Date.parse(a.at), prevMs, curMs)) continue;
      const ex = firstLine(a.text);
      hostNotices.push({ event: e.id, at: a.at, excerpt: ex.text, excerpt_truncated: ex.truncated, source: { url: ctx.apiUrl(`/calendar/${e.id}`) } });
    }
  }
  hostNotices.sort((a, b) => cmp(a.at, b.at) || cmp(a.event, b.event));
  return { calendar, hostNotices };
}

async function ballotPart(ctx) {
  const { http, prevMs, curMs } = ctx;
  const days = windowDays(prevMs, curMs);
  const votes = await http('/votes');
  if (!Array.isArray(votes?.topics)) throw new Error('the votes read answered no topics list');
  const rows = votes.topics.filter((t) => t.status === 'open').map((t) => ({
    topic: t.topic, title: t.title ?? null, status: t.status, window: t.window ?? null,
    designs: (t.candidates ?? []).map((c) => ({
      candidate: c.candidate, title: c.title ?? null, credit: c.credit ?? null, link: c.link ?? null, added: c.added ?? null,
      ...(typeof c.added === 'string' ? { added_precision: /T/.test(c.added) ? 'instant' : 'date', added_in_interval: /T/.test(c.added) ? inInterval(Date.parse(c.added), prevMs, curMs) : days.includes(c.added.slice(0, 10)) ? 'day overlaps the interval' : false } : { added_in_interval: 'unknown' }),
    })),
    source: { url: ctx.apiUrl(`/votes/${t.topic}`) },
  })).sort((a, b) => cmp(a.topic, b.topic));
  return {
    kind: 'ballot', precision: 'snapshot', coverage: 'complete',
    order: 'topic; designs in the ballot\'s own listed order', observed_at: iso(ctx.now()),
    means: 'the open ballots and their designs when captured; a design\'s `added` is a day, so "added in the interval" is a day overlap, never a time',
    omitted: 'no running tally, stamps, backers or household counts are carried: a daily count on a front page can steer a vote',
    count: rows.length, rows,
  };
}

/** The pots at one named town commit: each pot file's goal, the stamps standing on it, and from how many households (null when the public registry cannot say). */
export async function potsPart({ town, commit, cfg, ledgerText }) {
  const files = (await town.list(commit, 'WHITE_PAGES')).filter((p) => POT_FILE_RE.test(p)).sort();
  const entries = parseStampLedger(ledgerText);
  const positions = foldPotPositions(entries);
  let houseOf = null;
  let houseReason = null;
  try {
    const reg = JSON.parse(await town.show(commit, HOUSEHOLDS_REL) ?? 'null');
    const map = new Map();
    for (const [slug, h] of Object.entries(reg?.households ?? {})) for (const r of h.residents ?? []) map.set(r, slug);
    if (!map.size) throw new Error('the public household registry holds no residents');
    houseOf = (handle) => map.get(handle) ?? `solo:${handle}`;
  } catch (e) { houseReason = reasonOf(e); }
  const rows = [];
  for (const path of files) {
    const id = POT_FILE_RE.exec(path)[1];
    let pot;
    try { pot = JSON.parse(await town.show(commit, path)); } catch (e) { rows.push({ id, source: { url: blobUrl(cfg.townSlug, commit, path) }, unavailable: `the pot file could not be read: ${reasonOf(e)}` }); continue; }
    const stakers = [...positions].filter(([k, n]) => k.startsWith(`${pot.pot ?? id}|`) && n > 0).map(([k, n]) => ({ handle: k.slice(k.indexOf('|') + 1), n }));
    rows.push({
      id: pot.pot ?? id, title: pot.title ?? null, status: pot.status ?? null,
      goal: { target_usd_per_epoch: pot.target_usd_per_epoch ?? null, epoch_cadence: pot.epoch_cadence ?? null, ...(pot.uncapped === true ? { uncapped: true } : {}) },
      staked: stakers.reduce((n, s) => n + s.n, 0),
      staking_households: houseOf ? new Set(stakers.map((s) => houseOf(s.handle))).size : null,
      ...(houseOf ? {} : { staking_households_unavailable: houseReason }),
      source: { url: blobUrl(cfg.townSlug, commit, path) },
    });
  }
  return {
    kind: 'pots', precision: 'snapshot', coverage: files.length ? 'complete' : 'unavailable', ...(files.length ? {} : { reason: 'no pot file is listed at the named commit' }),
    order: 'pot id', at_commit: commit,
    means: 'each pot\'s goal and the stamps standing on it per the stamp ledger at the named town commit; households are distinct houses by the public registry at that commit',
    omitted: 'no payer, receipt, individual stake or progress inventory is carried',
    count: rows.length, rows,
  };
}

async function bugsPart(ctx) {
  const { http, prevMs, curMs } = ctx;
  const { items, complete, head } = await readPages(http, '/posts?class=bug', { listKey: 'posts' });
  const reported = [], moved = [];
  for (const b of items) {
    const h = Array.isArray(b.history) ? b.history : [];
    h.forEach((row, i) => {
      if (!inInterval(Date.parse(row.at), prevMs, curMs)) return;
      const r = { id: b.id, title: b.title ?? null, to: row.state ?? row.stage ?? null, at: row.at, source: { url: ctx.apiUrl(`/posts/${b.id}?class=bug`) } };
      (i === 0 ? reported : moved).push(r);
    });
  }
  const order = (a, b) => cmp(a.at, b.at) || cmp(a.id, b.id) || cmp(a.to ?? '', b.to ?? '');
  const counts = head?.counts_by_state && typeof head.counts_by_state === 'object' ? head.counts_by_state : null;
  const histUnread = head?.unavailable ? String(head.unavailable) : null;
  const whole = complete && counts && !histUnread;
  return {
    // the acts keep their own instants whether or not the rung counts were served: only the counts are `unavailable`
    kind: 'bugs', precision: counts ? 'snapshot' : 'instant', coverage: whole ? 'complete' : 'partial',
    ...(whole ? {} : { partial_reason: !complete ? 'the bug list read did not say it was complete' : histUnread ? `the office could not read the bugs' histories (${histUnread}): the acts below are a lower bound` : 'the rung counts were not served' }),
    order: 'rungs in the ladder\'s own order; rows by act instant, then id', observed_at: iso(ctx.now()),
    rung_counts: counts, ...(counts ? {} : { rung_counts_unavailable: 'the list answered no counts_by_state' }), rung_counts_means: 'every bug\'s state when captured (the whole class, over every page); not the counts at the crossing',
    total: items.length,
    reported_in_interval: { precision: 'instant', order: 'at, then id', count: reported.length, rows: reported.sort(order) },
    moved_in_interval: { precision: 'instant', order: 'at, then id', count: moved.length, rows: moved.sort(order), means: 'every act of a bug\'s history after its first, with its own instant inside the interval' },
  };
}

async function bulletinPart({ town, before, after, cfg }) {
  const changed = await town.diff(before, after, BULLETIN_DIR, 'A');
  const rows = [];
  for (const path of changed.filter((p) => /\.md$/.test(p) && !/\/_archived\//.test(p) && !/\/README\.md$/.test(p)).sort()) {
    const fm = parseFrontmatter((await town.show(after, path)) ?? '') ?? {};
    rows.push({ slug: path.slice(BULLETIN_DIR.length + 1).replace(/\.md$/, ''), title: fm.title ?? null, kind: fm.kind ?? null, posted: fm.posted ?? null, posted_precision: fm.posted ? 'date' : null, source: { path, url: blobUrl(cfg.townSlug, after, path) } });
  }
  return { precision: 'repository-delta', coverage: 'complete', order: 'path', from_commit: before, through_commit: after,
    means: 'bulletin files that arrived in the public repository between the two named delivery commits; `posted` is the author\'s own date and is not when the entry arrived', count: rows.length, rows };
}

// ── marks and the spark: the world repository's settlement tags ─────────────

/**
 * Is the world clone SHOWN to reach past the interval? A settlement tag dated after it proves it; so does a head commit dated after it when every settlement sweep commit
 * inside the interval is tagged. Nothing else does: a clone fetched before the settlement was cut reads exactly like a window with no settlement.
 */
async function worldReach({ world, tags, prevMs, curMs }) {
  if (tags.some((t) => t.instant > curMs)) return { reached: true, by: 'a settlement tag dated after the interval' };
  if (typeof world.head === 'function' && typeof world.settlementCommits === 'function') {
    const head = await world.head();
    if (head && head.instant > curMs) {
      const tagged = new Set(tags.map((t) => t.commit));
      const sweeps = await world.settlementCommits(head.commit, prevMs, curMs);
      if (sweeps.every((c) => tagged.has(c))) return { reached: true, by: 'the world head is dated after the interval and every settlement sweep inside it is tagged' };
      return { reached: false, why: 'a settlement sweep commit inside the interval has no settlement tag in this clone (not fetched)' };
    }
  }
  return { reached: false, why: 'the world clone holds no settlement after the interval and its head is not shown to be later, so it is not shown to be fetched past it' };
}

async function marksParts({ world, prevMs, curMs, cfg }) {
  const tags = (await world.tags()).slice().sort((a, b) => a.instant - b.instant);
  const inWin = tags.filter((t) => inInterval(t.instant, prevMs, curMs));
  const base = [...tags].reverse().find((t) => t.instant <= prevMs) ?? null;
  const settlements = inWin.map((t) => ({ tag: t.tag, instant: iso(t.instant), commit: t.commit }));
  const mkOrder = 'file path, bytewise (as the repository orders it)';
  if (!base) return { marks: unavailable('marks', 'no settlement tag at or before the interval\'s start is readable, so there is nothing to compare against'), spark: unavailable('spark', 'no settlement baseline is readable') };
  const reach = await worldReach({ world, tags, prevMs, curMs });
  if (!inWin.length) {
    if (!reach.reached) {
      const why = `no settlement tag is held inside the interval, and ${reach.why}: "none inside" is unknown, not zero. Fetch the world repository and its tags before each run`;
      return { marks: unavailable('marks', why), spark: unavailable('spark', why) };
    }
    const zero = (kind) => ({ kind, precision: 'instant', coverage: 'complete', order: mkOrder, settlements, reach: reach.by, count: 0, rows: [],
      means: 'no settlement tag was cut inside the interval (the clone is shown to reach past it), so nothing was published in it' });
    const spark = await newestSpark({ world, commit: base.commit, cfg, tag: base.tag, inWindow: false, closed: true });
    return { marks: zero('marks'), spark };
  }
  const last = inWin.at(-1);
  const added = (await world.diff(base.commit, last.commit, 'WORLD/marks', 'A')).filter((p) => /\/mark\.md$/.test(p)).sort();
  const rows = [];
  for (const path of added) {
    const text = (await world.show(last.commit, path)) ?? '';
    const fm = parseFrontmatter(text) ?? {};
    const body = letterBody(text);
    const words = firstWords(body, WORDS_MAX);
    const id = path.slice('WORLD/marks/'.length).replace(/\/mark\.md$/, '');
    rows.push({
      id, maker: fm.by ?? id.split('/')[0], maker_from: fm.by ? 'the record\'s own `by`' : 'the path',
      kind: fm.kind ?? null, declared: fm.date ?? null,
      words: words.text, words_truncated: words.truncated, words_of: 'the mark\'s own body, at most 280 characters, from the exact original',
      source: { commit: last.commit, path, url: blobUrl(cfg.worldSlug, last.commit, path) },
    });
  }
  // the rows are real; whether they are ALL of the interval's depends on the clone being shown to reach past it
  const partial = reach.reached ? {} : { partial_reason: `the settlements held inside the interval are listed, but ${reach.why}: a later settlement inside the interval may not have been fetched, so these rows are a lower bound` };
  const marks = {
    kind: 'marks', precision: 'instant', coverage: reach.reached ? 'complete' : 'partial', ...partial, order: mkOrder,
    settlements, compared: { from: { tag: base.tag, commit: base.commit }, through: { tag: last.tag, commit: last.commit } },
    ...(reach.reached ? { reach: reach.by } : {}),
    means: 'mark files that are new in the world repository between the settlement before the interval and the last settlement inside it (an amended mark is not new); the settlement tag\'s own date is its instant',
    count: rows.length, rows,
  };
  const spark = rows.filter((r) => r.kind === 'spark');
  const sparkPart = spark.length
    ? { kind: 'spark', precision: 'instant', coverage: marks.coverage, ...partial, order: mkOrder, in_window: true, settlements, count: spark.length, rows: spark }
    : await newestSpark({ world, commit: last.commit, cfg, tag: last.tag, inWindow: false, closed: reach.reached, why: reach.why });
  return { marks, spark: sparkPart };
}

const firstWords = (body, max) => (typeof body === 'string' && body.trim() ? clip(body.trim().replace(/\s+/g, ' '), max) : { text: null, truncated: false });

async function newestSpark({ world, commit, cfg, tag, inWindow, closed = false, why = null }) {
  const paths = await world.sparks(commit);
  if (paths === null) return unavailable('spark', 'the world repository\'s sparks could not be listed at the baseline settlement');
  let best = null;
  for (const path of paths.slice().sort()) {
    const text = (await world.show(commit, path)) ?? '';
    const fm = parseFrontmatter(text) ?? {};
    if (fm.kind !== 'spark') continue; // a body line that merely begins "kind: spark" is not a spark's record
    const key = fm.date ?? '';
    if (!best || key > best.key || (key === best.key && path < best.path)) best = { key, path, fm, text };
  }
  if (!best) return { kind: 'spark', precision: 'snapshot', coverage: closed ? 'complete' : 'partial', ...(closed ? {} : { partial_reason: `no spark is published at the settlement held, but ${why}` }), order: 'a single row', in_window: inWindow, count: 0, rows: [], means: 'no spark is published at the settlement named' };
  const id = best.path.slice('WORLD/marks/'.length).replace(/\/mark\.md$/, '');
  const words = firstWords(letterBody(best.text), WORDS_MAX);
  return {
    kind: 'spark', precision: 'snapshot', coverage: closed ? 'complete' : 'partial', ...(closed ? {} : { partial_reason: `a named older snapshot, not a claim about the whole interval: ${why}` }), order: 'a single row', in_window: inWindow, outside_window: !inWindow, at_tag: tag,
    means: closed
      ? 'no spark was published inside the interval; this is the newest spark standing at the settlement named, by its declared date (not by when it was accepted), labelled outside the window'
      : 'the newest spark standing at the settlement named, by its declared date (not by when it was accepted), labelled outside the window; it does NOT say that no spark was published inside the interval',
    count: 1,
    rows: [{ id, maker: best.fm.by ?? id.split('/')[0], declared: best.fm.date ?? null, declared_precision: best.fm.date ? (/T/.test(best.fm.date) ? 'instant' : 'date') : null,
      words: words.text, words_truncated: words.truncated, source: { commit, path: best.path, url: blobUrl(cfg.worldSlug, commit, best.path) }, at_tag: tag }],
  };
}

// ── the composer ────────────────────────────────────────────────────────────

/**
 * composeWire({ crossing, readers, cfg }) → the wire.
 *   readers.now()                       ms (the capture clock)
 *   readers.http(path)                  anonymous GET of the public API at `cfg.api`, parsed JSON (throws on any failure)
 *   readers.town                        { head, log(head, path), show(commit, path), list(commit, dir), diff(a, b, dir, filter) }
 *   readers.readCrossing({after, through})   the Postmaster's reader output (READER_SCHEMA), or a throw
 *   readers.world                       { tags(), show(commit, path), diff(a, b, dir, filter), sparks(commit) } (optional: marks and spark are then unavailable)
 *   cfg                                 { api, townSlug, worldSlug, readerCommit, worldHead? }
 */
export async function composeWire({ crossing, readers, cfg }) {
  if (!Number.isInteger(crossing) || crossing < 1) throw new Error('crossing must be a whole number from 1');
  const now = readers.now ?? (() => Date.now());
  const curMs = crossingInstant(crossing), prevMs = crossingInstant(crossing - 1);
  const observedAt = iso(now());
  const apiUrl = (p) => `${cfg.api.replace(/\/+$/, '')}${p}`;
  const http = (p) => readers.http(p);
  const ctx = { crossing, now, http, apiUrl, prevMs, curMs, cfg };
  const parts = {};

  // THE CROSSING'S OWN RECORD: which commits delivered it, and which delivered the one before (a quiet crossing has no receipt)
  let found = null, foundWhy = null;
  try { found = await findDelivery(readers.town, cfg.townHead, crossing); } catch (e) { foundWhy = reasonOf(e); }
  const through = found?.delivery[0]?.commit ?? null;
  const after = found?.previous?.commit ?? null;
  let quiet = null;
  if (found && !found.delivery.length) quiet = found.later ? 'zero' : 'unknown';

  const needsRange = (kind, fn) => async () => {
    if (foundWhy) return unavailable(kind, `the crossing's delivery commits could not be found: ${foundWhy}`);
    if (quiet === 'unknown') return unavailable(kind, `the crossing ledger holds no receipt for crossing ${crossing} and none after it: the ferry may not have crossed yet`);
    if (quiet === 'zero') return unavailable(kind, `no mail moved at crossing ${crossing} (no receipt), so no delivery commit names this crossing's repository state`);
    if (!after) return unavailable(kind, 'no earlier receipt exists to bound the range');
    return fn();
  };

  // mail (+ welcomes): through the pinned reader
  if (foundWhy || quiet === 'unknown') {
    const why = foundWhy ? `the crossing's delivery commits could not be found: ${foundWhy}` : `the crossing ledger holds no receipt for crossing ${crossing} and none after it: the ferry may not have crossed yet`;
    parts.mail = unavailable('mail', why); parts.welcomes = unavailable('welcomes', why);
  } else if (quiet === 'zero') {
    parts.mail = { kind: 'mail', precision: 'exact', coverage: 'complete', order: 'ledger delivery order', receipts: [], delivered: 0, bounced: 0, new_threads: 0, distinct_writers: 0, letters: [],
      means: `the crossing ledger holds no receipt for crossing ${crossing} but does for a later one: no mail moved, a complete zero` };
    parts.welcomes = { kind: 'welcomes', precision: 'exact', coverage: 'complete', order: 'the mail part\'s delivery order', count: 0, rows: [], means: 'no mail moved at this crossing' };
  } else if (!after) {
    const why = 'no earlier receipt exists to bound the reader\'s range';
    parts.mail = unavailable('mail', why); parts.welcomes = unavailable('welcomes', why);
  } else {
    try {
      const out = await readers.readCrossing({ after, through });
      if (out?.schema !== READER_SCHEMA) throw new Error(`the reader answered schema ${out?.schema}, not ${READER_SCHEMA}`);
      const m = mailParts({ ...ctx, delivery: found.delivery.slice().reverse(), readerOut: out });
      parts.mail = m.mail; parts.welcomes = m.welcomes;
    } catch (e) { parts.mail = unavailable('mail', reasonOf(e)); parts.welcomes = unavailable('welcomes', reasonOf(e)); }
  }

  parts.stamps = await guard('stamps', needsRange('stamps', async () => {
    const [b, a] = [await readers.town.show(after, STAMP_LEDGER_REL), await readers.town.show(through, STAMP_LEDGER_REL)];
    if (b == null || a == null) throw new Error('the stamp ledger is absent at a delivery commit');
    return stampsPart({ before: b, after: a, afterText: a, beforeCommit: after, afterCommit: through, cfg, previousCrossing: found.previous.receipt.crossing, crossing });
  }));
  parts.lights = await guard('lights', () => lightsPart(ctx));
  parts.joins = await guard('joins', () => joinsPart(ctx));
  let cal = null, calWhy = null;
  try { cal = await calendarParts(ctx); } catch (e) { calWhy = reasonOf(e); }
  parts.calendar = cal ? cal.calendar : unavailable('calendar', calWhy);
  if (readers.world) {
    const mp = await guard('marks', () => marksParts({ world: readers.world, prevMs, curMs, cfg }));
    if (mp.marks) { parts.marks = mp.marks; parts.spark = mp.spark; } else { parts.marks = mp; parts.spark = unavailable('spark', mp.reason); }
  } else {
    parts.marks = unavailable('marks', 'no world repository was supplied to this run'); parts.spark = unavailable('spark', 'no world repository was supplied to this run');
  }
  parts.ballot = await guard('ballot', () => ballotPart(ctx));
  parts.pots = await guard('pots', needsRange('pots', async () => {
    const ledger = await readers.town.show(through, STAMP_LEDGER_REL);
    if (ledger == null) throw new Error('the stamp ledger is absent at the delivery commit');
    return potsPart({ town: readers.town, commit: through, cfg, ledgerText: ledger });
  }));
  parts.bugs = await guard('bugs', () => bugsPart(ctx));
  // notices: the bulletin's repository delta and the hosts' announcements, kept as two lists with their own precision
  const bulletin = await guard('notices', needsRange('notices', () => bulletinPart({ town: readers.town, before: after, after: through, cfg })));
  parts.notices = {
    kind: 'notices',
    bulletin: bulletin.precision === 'unavailable' ? { precision: 'unavailable', coverage: 'unavailable', reason: bulletin.reason } : bulletin,
    host_announcements: cal ? { precision: 'instant', coverage: 'partial', partial_reason: 'only events the calendar lists (not ended more than 7 days before capture) are read', order: 'at, then event',
      count: cal.hostNotices.length, rows: cal.hostNotices }
      : { precision: 'unavailable', coverage: 'unavailable', reason: calWhy },
  };

  return {
    schema: SCHEMA,
    crossing,
    window: {
      instant: iso(curMs), previous: { crossing: crossing - 1, instant: iso(prevMs) },
      interval: '(previous.instant, instant]',
      delivery: { through_commit: through, previous_commit: after, previous_receipt_crossing: found?.previous?.receipt.crossing ?? null,
        spans: 'the repository parts (stamps, notices, pots) cover the commits (previous_commit, through_commit]; when earlier crossings moved no mail, that spans more than one half-day, and previous_receipt_crossing says how far back it reaches',
        receipts: (found?.delivery ?? []).slice().reverse().map((d) => ({ commit: d.commit, ...d.receipt })) },
    },
    pins: { town_head: cfg.townHead, reader_commit: cfg.readerCommit ?? null, world_head: cfg.worldHead ?? null, api: cfg.api, tool: 'gazette-wire/1' },
    observed_at: observedAt,
    plain: 'A notebook, not a table of contents: nothing here is ranked or chosen. The order of `parts` means nothing about importance; each part states its own order, its precision and its coverage. A part that says unavailable is unknown, never zero.',
    out_of_scope: OUT_OF_SCOPE,
    parts: Object.fromEntries(PARTS.map((k) => [k, parts[k]])),
  };
}

export { bySha };
