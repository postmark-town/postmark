// hearth-hand-answers.test.mjs — the `hand` Hearth says yes only for the office's yes, no only for its no, and looks when it's neither (the White-Lie
// Whitefly's Hearth half; the event page's is postmark-site src/lib/rsvp.mjs).
//   node --test tools/hearth-hand-answers.test.mjs
//
// WHAT WAS WRONG: a 200 that wasn't the office's said "Done." and moved the row to "Take back", and a gateway's 504 said "The office said no", though
// either can come after the office has written the RSVP down, or before it ever saw it. Every name here is invented.

import test from 'node:test';
import assert from 'node:assert/strict';
import { clear, said, pressRsvp, isGoing, stakeFlow } from '../PROJECTS/household-hearths/hand/hearth.js';

const WHO = 'ada-listed-test', ID = 'june/invented-supper';
const yes = (extra = {}) => ({ ok: true, status: 200, body: { did: 'rsvp', dispatched_to: null, result: { event: ID, act_id: 1, receipt: 'invented receipt', ...extra } } });
const no = { ok: false, status: 409, body: { error: 'bounce', defect: 'has ended', hint: 'nothing to RSVP to' } };
const NEITHER = { 'no answer': { ok: false, status: 0, body: null, unreachable: true }, 'a 504 page': { ok: false, status: 504, body: null }, 'a 200 page': { ok: true, status: 200, body: null },
  'a 200 of {}': { ok: true, status: 200, body: {} }, 'a gateway json': { ok: false, status: 502, body: { message: 'x' } }, "the office's own 500": { ok: false, status: 500, body: { error: 'bounce', defect: 'the household door tripped' } },
  'a 4xx page': { ok: false, status: 403, body: null }, 'a 200 with a refusal\'s words': { ok: true, status: 200, body: { error: 'bounce', defect: 'x' } },
  'a 302 with words': { ok: false, status: 302, body: { defect: 'moved' } }, "a gateway's no, in words": { ok: false, status: 403, body: { error: 'blocked', defect: 'blocked at the edge' } }, 'a 4xx with only a defect': { ok: false, status: 422, body: { defect: 'x' } },
  'an error word alone': { ok: false, status: 408, body: { error: 'timeout' } } };

test("a yes is the office's envelope, with a receipt for an event's acts; a no is its own refusal, or this page's; the rest is neither", () => {
  assert.equal(clear(yes(), { receipt: true }), 'yes'); assert.equal(said(yes(), { receipt: true }), 'invented receipt');
  assert.equal(clear({ ok: true, status: 200, body: { did: 'stake', result: {} } }), 'yes', "a stake's answer writes no receipt");
  assert.equal(clear({ ok: true, status: 200, body: { did: 'rsvp', result: {} } }, { receipt: true }), 'unsure');
  assert.equal(clear(no), 'no'); assert.equal(said(no), 'has ended nothing to RSVP to');
  assert.equal(clear({ ok: false, refused: true }), 'no'); assert.equal(said({ ok: false, refused: true }), 'Not from this sign-in.');
  assert.equal(clear({ ok: false, refused: 'preview' }), 'no'); assert.match(said({ ok: false, refused: 'preview' }), /preview of the design, so nothing was sent/);
  assert.equal(clear({ ok: false, status: 429, body: { error: 'rate', defect: 'slow down' } }), 'no', "the office's own rate limit");
  for (const [what, a] of Object.entries(NEITHER)) { assert.equal(clear(a), 'unsure', what); assert.match(said(a), /may or may not have landed/, what); }
  const landed = { ok: true, status: 200, body: { did: 'cancel-event', result: { recorded: false, landed: true, note: 'landed, not recorded. Do not cancel it again.' } } };
  assert.equal(clear(landed, { receipt: true }), 'unsure'); assert.equal(said(landed, { receipt: true }), 'landed, not recorded. Do not cancel it again.');
});

test('every unclear answer, both ways round, landed or not: the row and its words follow the guest list, and one more press gets there', async () => {
  for (const leaving of [false, true]) for (const [what, a] of Object.entries(NEITHER)) for (const landed of [true, false]) {
    const why = `${leaving ? 'take back' : 'rsvp'}, ${what}, ${landed ? 'landed' : 'never landed'}`;
    let on = leaving, calls = 0;
    const ev = { id: ID, rsvps: { total: on ? 1 : 0, residents: on ? [WHO] : [] } };
    const act = async ({ args }) => { const first = calls++ === 0; if (!first || landed) on = !args.withdraw; return first ? a : yes(args.withdraw ? { withdrawn: true } : {}); };
    const read = async (p) => { assert.equal(p, `/calendar/${ID}`); return { event: { id: ID, rsvps: { total: on ? 1 : 0, residents: on ? [WHO] : [] } } }; };
    const words = await pressRsvp({ act, read, ev, handle: WHO });
    assert.equal(isGoing(ev, WHO), on, `${why}: the row follows the list`);
    assert.match(words, landed ? (leaving ? /is off it now/ : /is on it now/) : (leaving ? /still has .* Press again/ : /doesn't have .* Press again/), why);
    assert.doesNotMatch(words, /Done|said no/, why);
    if (!landed) { await pressRsvp({ act, read, ev, handle: WHO }); assert.equal(on, !leaving, `${why}: pressed again`); assert.equal(isGoing(ev, WHO), on); }
  }
});

test("a refusal keeps the office's words and the row still follows the list; an unreadable or stalled list changes nothing and says so", async () => {
  const ev = { id: ID, rsvps: { total: 1, residents: [WHO] } };
  const gone = { ok: false, status: 409, body: { error: 'bounce', defect: 'not on the guest list', hint: 'there is nothing to take back' } };
  assert.equal(await pressRsvp({ act: async () => gone, read: async () => ({ event: { rsvps: { residents: [] } } }), ev, handle: WHO }), 'not on the guest list there is nothing to take back');
  assert.equal(isGoing(ev, WHO), false);
  for (const read of [async () => null, () => new Promise(() => {}), async () => { throw new Error('x'); }]) {
    const e = { id: ID, rsvps: { total: 0, residents: [] } };
    assert.match(await pressRsvp({ act: async () => NEITHER['no answer'], read, ev: e, handle: WHO, limitMs: 20 }), /guest list could not be read/); assert.equal(isGoing(e, WHO), false);
  }
  let reads = 0; await pressRsvp({ act: async () => ({ ok: false, refused: true }), read: async () => { reads++; }, ev: { id: ID }, handle: WHO }); assert.equal(reads, 0, 'nothing was sent, so nothing is asked');
});

test("a stake's preview is one only when the office previewed it", async () => {
  const f = stakeFlow(async () => NEITHER['a 200 of {}'], 'wren/a-bigger-porch');
  assert.equal((await f.press('iris')).step, 'refused'); assert.equal(f.locked, null);
});
