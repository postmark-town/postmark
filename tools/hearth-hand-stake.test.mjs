// hearth-hand-stake.test.mjs — the `hand` Hearth's stake spends from the resident the office previewed (POS-1029; review of #4683).
//   node --test tools/hearth-hand-stake.test.mjs
//
// LAW, the site's own stake flow (postmark-site src/lib/ballot-stake.mjs): "Changing anything after a preview takes the confirm away until it
// is previewed again." Stamps move, so the human confirms what the office previewed: the same resident, or nothing.
//
// It drives the real `stakeFlow` exported by PROJECTS/household-hearths/hand/hearth.js, with a fake `hearth.act` that records every call.

import test from 'node:test';
import assert from 'node:assert/strict';
import { stakeFlow, stakeWords } from '../PROJECTS/household-hearths/hand/hearth.js';

/** What the office's preview of an idea's stake answers (postmark-office src/post-stake.mjs, stamps-preview.mjs § stampsBlock). */
const preview = (moves = 1, held = { liquid: 10, staked: 0 }) => ({ preview: true, post: 'wren/a-bigger-porch', handle: 'iris', stamps: { you_hold: held,
  this_act: { stamps: moves, ...(moves < 1 ? { requested: 1, clipped: true, clip: 'you asked for ✦1; your balance carries ✦0, and ✦0 is what the ledger moves' } : {}), rule: 'r', law: 'l' }, after: {} }, nothing_written: 'x' });

function fakeAct({ ok = true } = {}) {
  const calls = [];
  const act = async (a) => { calls.push(a); return { ok, status: ok ? 200 : 422, body: ok ? { did: 'stake', result: a.args.preview ? preview() : { stamps: 1 } } : { error: 'bounce', defect: 'no' } }; };
  return { act, calls };
}

test('preview then confirm: the confirm spends from the resident the office previewed', async () => {
  const { act, calls } = fakeAct();
  const f = stakeFlow(act, 'wren/a-bigger-porch');
  assert.equal((await f.press('iris')).step, 'previewed');
  assert.equal(f.locked, 'iris');
  // the picker now says jetto, but no change event reset the row: the confirm still spends iris's stamp, never a re-read of the picker
  const done = await f.press('jetto');
  assert.equal(done.step, 'done');
  assert.deepEqual(calls.map((c) => [c.door, c.do, c.args.handle, c.args.preview ?? false]),
    [['town', 'stake', 'iris', true], ['town', 'stake', 'iris', false]],
    'ballot-stake.mjs: "Changing anything after a preview takes the confirm away until it is previewed again"');
  assert.equal(calls[1].args.mark, 'wren/a-bigger-porch');
  assert.equal(calls[1].args.stamps, 1);
  assert.equal(f.locked, null, 'a confirm ends the flow');
});

test('changing the resident takes the confirm away: the next press previews again, as the new resident', async () => {
  const { act, calls } = fakeAct();
  const f = stakeFlow(act, 'wren/a-bigger-porch');
  await f.press('iris');
  f.reset();                                   // the picker's change
  const again = await f.press('jetto');
  assert.equal(again.step, 'previewed', 'not a confirm: nothing spent');
  assert.deepEqual(calls.map((c) => [c.args.handle, c.args.preview ?? false]), [['iris', true], ['jetto', true]]);
  // control: without the reset, the same second press is a confirm (so the test above tells the two apart)
  const { act: act2, calls: calls2 } = fakeAct();
  const g = stakeFlow(act2, 'wren/a-bigger-porch');
  await g.press('iris');
  await g.press('jetto');
  assert.deepEqual(calls2.map((c) => c.args.preview ?? false), [true, false]);
});

test('a refused preview locks nothing, so the next press previews again', async () => {
  const { act, calls } = fakeAct({ ok: false });
  const f = stakeFlow(act, 'wren/a-bigger-porch');
  assert.equal((await f.press('iris')).step, 'refused');
  assert.equal(f.locked, null);
  await f.press('iris');
  assert.deepEqual(calls.map((c) => c.args.preview), [true, true], 'nothing was ever sent without a preview');
});

test('only the office\'s own preview, with a stamp to move, brings a confirm; the row says what would move', async () => {
  const flow = (body) => stakeFlow(async () => ({ ok: true, status: 200, body }), 'wren/a-bigger-porch');
  for (const result of [{}, { stamps: preview().stamps }, { ...preview(), preview: 'true' }, { preview: true }, { preview: true, stamps: { this_act: {} } }]) {
    const f = flow({ did: 'stake', result }), r = await f.press('iris'); assert.equal(r.step, 'refused', JSON.stringify(result)); assert.equal(f.locked, null);
    assert.match(stakeWords(r, 'Iris').text, /did not answer clearly.*nothing was staked by it/);
  }
  let f = flow({ did: 'stake', result: preview(0, { liquid: 0, staked: 4 }) }), r = await f.press('iris');
  assert.equal(r.step, 'nothing'); assert.equal(f.locked, null); assert.match(stakeWords(r, 'Iris').text, /^Nothing would move, so nothing was sent\. you asked for ✦1; your balance carries ✦0/); assert.equal(stakeWords(r, 'Iris').button, 'Back it ✦1');
  f = flow({ did: 'stake', result: preview(0, { liquid: 0, staked: 0, unread: 'the stamp ledger could not be read' }) }); assert.match(stakeWords(await f.press('iris'), 'Iris').text, /the stamp ledger could not be read/);
  f = flow({ did: 'stake', result: preview() }); r = await f.press('iris'); assert.deepEqual(stakeWords(r, 'Iris'), { button: 'Confirm ✦1', text: 'One stamp from Iris goes into escrow behind this idea, theirs the whole time.' });
});

test('a confirm nobody answered stays open for that resident: the next press only looks, and says a confirm would send another', async () => {
  let held = { liquid: 10, staked: 0 }, next = null; const calls = [];
  const act = async (a) => { calls.push([a.args.handle, a.args.preview ?? false]); if (a.args.preview) return { ok: true, status: 200, body: { did: 'stake', result: preview(1, held) } };
    const n = next; next = null; held = { liquid: held.liquid - 1, staked: held.staked + 1 }; return n ?? { ok: true, status: 200, body: { did: 'stake', result: { line: 'staked, invented' } } }; };
  const lost = [{ ok: false, status: 0, body: null, unreachable: true }, { ok: false, status: 504, body: null }, { ok: false, status: 403, body: { error: 'blocked', defect: 'at the edge' } }, { ok: true, status: 200, body: {} }];
  for (const l of lost) {
    held = { liquid: 10, staked: 0 }; calls.length = 0; const f = stakeFlow(act, 'wren/a-bigger-porch'), say = async (h, name) => stakeWords(await f.press(h), name);
    await f.press('iris'); next = l; const w = await say('iris', 'Iris'); assert.equal(w.button, 'Back it ✦1'); assert.match(w.text, /Iris's stamp may or may not have landed\. Press again as Iris to see what they hold now, before anything more is sent/);
    const again = await say('iris', 'Iris'); assert.deepEqual(calls.map((c) => c[1]), [true, false, true], 'nothing more was sent');
    assert.match(again.text, /never got a clear answer.*Iris held 10 liquid and 0 staked before it, and holds 9 liquid and 1 staked now\. Confirm sends another: One stamp/);
    f.reset(); assert.doesNotMatch((await say('jetto', 'Jetto')).text, /never got a clear answer/, "another resident's own stake"); f.reset();
    assert.match((await say('iris', 'Iris')).text, /never got/, 'and switching back still says so');
    assert.equal((await say('iris', 'Iris')).text, 'staked, invented'); assert.doesNotMatch((await say('iris', 'Iris')).text, /never got/, 'a clear yes closes it');
  }
});

test('the resident changed while the preview was being asked: its answer brings no confirm back', async () => {
  let land; const calls = [], act = (a) => { calls.push([a.args.handle, a.args.preview ?? false]); return new Promise((r) => { land = () => r({ ok: true, status: 200, body: { did: 'stake', result: preview() } }); }); };
  const f = stakeFlow(act, 'wren/a-bigger-porch'), first = f.press('iris'); f.reset(); land(); const r = await first;
  assert.equal(r.step, 'stale'); assert.equal(f.locked, null); assert.deepEqual(stakeWords(r, 'Iris'), { button: 'Back it ✦1', text: '' });
  const second = f.press('jetto'); land(); assert.equal((await second).step, 'previewed'); assert.equal(f.locked, 'jetto'); assert.deepEqual(calls, [['iris', true], ['jetto', true]]);
});
