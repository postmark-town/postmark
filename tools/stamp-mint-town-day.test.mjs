// stamp-mint-town-day.test.mjs: the mint's town days, pinned across the fold into townDay().
//   node --test tools/stamp-mint-town-day.test.mjs
// Zero-dep; synthetic instants only.
//
// LAW (POS-918/b, ruled 2026-11-06 in the picker): "just fold it in". As written back on
// the issue: "The stamp mint uses the shared townDay(), with a test showing the mint's
// days don't change."
//
// Until POS-918, stamp-mint.mjs carried two copies of the town-day expression
// (`new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TOWN_TZ ?? 'America/New_York' })`):
// townDayOf (the invite judge's clock for an invitation's `at`) and the --welcome-plan's
// "today". Both now read crossings.mjs' townDay().
//
// THE TABLE is the old expression's answers, computed from stamp-mint.mjs as it stood
// before the fold (town train/2026-w53 at efff1eac) and kept here as fixed values, never
// derived from the code under test. So a later change to townDay() that moves any of
// these days goes red here, naming the instant, even if crossings-town-day.test.mjs is
// changed with it. The rows are the boundaries where a town-day rule can differ: the
// rollover's last and first millisecond in EST and EDT, both DST transitions in two years
// (the skipped hour, and the repeated 01:30), the 00:00Z and 12:00Z crossings, a year end,
// a leap day, and 2100 (not a leap year).
//
// THE FLIP, for whoever reruns this: on a copy of tools/, make crossings.mjs' townDay
// format `new Date(date.getTime() - 3600e3)` (the rollover an hour late); both the
// townDayOf and the townDay arms go red at the EST and EDT rollover rows.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { townDayOf } from './stamp-mint.mjs';
import { townDay } from './crossings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// [instant, the mint's town day before the fold, why this row]
const MINT_DAYS = [
  ['2026-01-15T04:59:59.999Z', '2026-01-14', 'winter (EST): the last ms of the town day'],
  ['2026-01-15T05:00:00.000Z', '2026-01-15', 'winter (EST): the first ms of the next'],
  ['2026-03-08T04:59:59.999Z', '2026-03-07', 'spring forward 2026: before the last EST midnight'],
  ['2026-03-08T05:00:00.000Z', '2026-03-08', 'spring forward 2026: the last EST midnight'],
  ['2026-03-08T06:59:59.999Z', '2026-03-08', 'spring forward 2026: 01:59:59.999 EST, the last ms before the jump'],
  ['2026-03-08T07:00:00.000Z', '2026-03-08', 'spring forward 2026: 03:00 EDT, the first ms after the jump'],
  ['2026-03-09T03:59:59.999Z', '2026-03-08', 'spring forward 2026: the last ms of the short day'],
  ['2026-03-09T04:00:00.000Z', '2026-03-09', 'spring forward 2026: the first EDT midnight'],
  ['2026-07-15T03:59:00.000Z', '2026-07-14', 'summer (EDT): one minute before the rollover'],
  ['2026-07-15T04:00:00.000Z', '2026-07-15', 'summer (EDT): the rollover'],
  ['2026-07-15T04:01:00.000Z', '2026-07-15', 'summer (EDT): one minute after'],
  ['2026-07-01T00:00:00.000Z', '2026-06-30', 'a 00:00Z crossing in summer: still the day before'],
  ['2026-11-01T03:59:59.999Z', '2026-10-31', 'fall back 2026: the last ms of Oct 31 (EDT)'],
  ['2026-11-01T04:00:00.000Z', '2026-11-01', 'fall back 2026: the last EDT midnight'],
  ['2026-11-01T05:30:00.000Z', '2026-11-01', 'fall back 2026: 01:30 EDT, the first pass'],
  ['2026-11-01T06:30:00.000Z', '2026-11-01', 'fall back 2026: 01:30 EST, the second pass'],
  ['2026-11-02T04:59:59.999Z', '2026-11-01', 'fall back 2026: the last ms of the long day'],
  ['2026-11-02T05:00:00.000Z', '2026-11-02', 'fall back 2026: the first EST midnight'],
  ['2026-12-13T00:00:00.000Z', '2026-12-12', 'a 00:00Z crossing in winter: still the day before'],
  ['2026-12-13T12:00:00.000Z', '2026-12-13', 'a 12:00Z crossing in winter'],
  ['2026-12-31T04:59:59.999Z', '2026-12-30', 'year end: the last ms of Dec 30'],
  ['2027-01-01T04:59:59.999Z', '2026-12-31', 'year end: the last ms of 2026, though UTC is already 2027'],
  ['2027-01-01T05:00:00.000Z', '2027-01-01', 'year end: the first ms of 2027'],
  ['2027-03-14T06:59:59.999Z', '2027-03-14', 'spring forward 2027: the last ms before the jump'],
  ['2027-03-14T07:00:00.000Z', '2027-03-14', 'spring forward 2027: the first ms after'],
  ['2027-11-07T05:30:00.000Z', '2027-11-07', 'fall back 2027: 01:30 EDT, the first pass'],
  ['2027-11-07T06:30:00.000Z', '2027-11-07', 'fall back 2027: 01:30 EST, the second pass'],
  ['2027-11-08T04:59:59.999Z', '2027-11-07', 'fall back 2027: the last ms of the long day'],
  ['2028-02-29T04:59:59.999Z', '2028-02-28', 'leap year 2028: the last ms of Feb 28'],
  ['2028-02-29T05:00:00.000Z', '2028-02-29', 'leap year 2028: the first ms of Feb 29'],
  ['2028-03-01T04:59:59.999Z', '2028-02-29', 'leap year 2028: the last ms of Feb 29'],
  ['2028-03-01T05:00:00.000Z', '2028-03-01', 'leap year 2028: the first ms of Mar 1'],
  ['2100-03-01T04:59:59.999Z', '2100-02-28', '2100 is not a leap year: the last ms of Feb 28'],
  ['2100-03-01T05:00:00.000Z', '2100-03-01', '2100 is not a leap year: Mar 1 follows Feb 28'],
];

// The table's days are TOWN_TZ unset (America/New_York): save and restore around each case.
function withTownTzUnset(fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'TOWN_TZ');
  const before = process.env.TOWN_TZ;
  delete process.env.TOWN_TZ;
  try { return fn(); } finally { if (had) process.env.TOWN_TZ = before; }
}

const LAW = 'POS-918/b: "The stamp mint uses the shared townDay(), with a test showing the mint\'s days don\'t change"';

test('the table can fail: it holds both sides of every rollover, and days the UTC clock would get wrong', () => {
  assert.equal(MINT_DAYS.length, 34, 'the table is whole');
  const utcWrong = MINT_DAYS.filter(([at, day]) => at.slice(0, 10) !== day);
  assert.ok(utcWrong.length >= 10, `at least ten rows where the town day is not the UTC day (got ${utcWrong.length})`);
  const days = new Set(MINT_DAYS.map(([, day]) => day));
  assert.ok(days.has('2028-02-29') && days.has('2100-02-28') && !days.has('2100-02-29'), 'the leap rows are there');
});

test('townDayOf (the invite judge\'s clock) gives the mint\'s pre-fold day at every boundary', () => {
  withTownTzUnset(() => {
    for (const [at, day, why] of MINT_DAYS) {
      // inv.at is an ISO string on the registry row; a number and a Date read the same.
      assert.equal(townDayOf(at), day, `${at} (${why}): ${LAW}`);
      assert.equal(townDayOf(Date.parse(at)), day, `${at} as ms (${why}): ${LAW}`);
      assert.equal(townDayOf(new Date(at)), day, `${at} as a Date (${why}): ${LAW}`);
    }
  });
});

test('the shared townDay() the mint now reads gives the same days (the --welcome-plan\'s "today" is townDay())', () => {
  withTownTzUnset(() => {
    for (const [at, day, why] of MINT_DAYS) {
      assert.equal(townDay(new Date(at)), day, `${at} (${why}): ${LAW}`);
    }
  });
});

test('townDayOf follows TOWN_TZ as the old expression did, read at call time, and an empty TOWN_TZ still throws', () => {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'TOWN_TZ');
  const before = process.env.TOWN_TZ;
  try {
    // 2026-11-02T10:00:00Z: New York 05:00 (Nov 2), Pago Pago 23:00 (Nov 1), Kiritimati 00:00 (Nov 3).
    const at = '2026-11-02T10:00:00.000Z';
    process.env.TOWN_TZ = 'Pacific/Pago_Pago';
    assert.equal(townDayOf(at), '2026-11-01');
    process.env.TOWN_TZ = 'Pacific/Kiritimati';
    assert.equal(townDayOf(at), '2026-11-03');
    delete process.env.TOWN_TZ;
    assert.equal(townDayOf(at), '2026-11-02');
    process.env.TOWN_TZ = '';
    assert.throws(() => townDayOf(at), RangeError, 'the `??` hands an empty TOWN_TZ to Intl, which throws, before and after the fold');
  } finally {
    if (had) process.env.TOWN_TZ = before; else delete process.env.TOWN_TZ;
  }
});

// A TEXT PIN, the weakest instrument, kept because no behavioural test reaches the
// --welcome-plan's "today" (it feeds only the meep check and prints nowhere). The arms
// above are the behavioural readers for townDayOf.
test('stamp-mint.mjs keeps no copy of the town-day expression (a text pin)', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
  const raw = readFileSync(join(HERE, 'stamp-mint.mjs'), 'utf8');
  const code = strip(raw);
  assert.ok(code.length > 50000 && code.includes('export const townDayOf'), 'control: the scan reads the real module, comments stripped');
  assert.ok(raw.includes('POS-918 F-57') && !code.includes('POS-918 F-57'), 'control: the strip ate the fold\'s comment, and kept the code');
  assert.ok(!code.includes(['Intl', 'DateTimeFormat'].join('.')), 'stamp-mint.mjs formats no date itself: the town day is townDay()\'s');
  assert.match(code, /import \{ townDay \} from '\.\/crossings\.mjs';/, 'it imports the shared townDay()');
  assert.match(code, /const today = arg\('--date'\) \?\? townDay\(\);/, 'the --welcome-plan\'s today is townDay()');
});
