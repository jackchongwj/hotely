import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dateKey, nightDates, planNightSync, rateGroups } from '../utils/stayNights.js';

const at = (iso) => new Date(`${iso}T00:00:00.000Z`);

describe('nightDates', () => {
  test('lists each night slept, not the departure day', () => {
    assert.deepEqual(nightDates(at('2026-12-29'), at('2027-01-01')), ['2026-12-29', '2026-12-30', '2026-12-31']);
  });

  test('crosses month ends and leap days', () => {
    assert.deepEqual(nightDates(at('2028-02-28'), at('2028-03-02')), ['2028-02-28', '2028-02-29', '2028-03-01']);
  });

  test('ignores the time of day the dates were stored with', () => {
    assert.deepEqual(nightDates(new Date('2026-12-29T09:00:00Z'), new Date('2026-12-30T23:00:00Z')), ['2026-12-29']);
  });

  test('a same-day or backwards stay still counts as one night, like editing a booking does', () => {
    assert.deepEqual(nightDates(at('2026-12-29'), at('2026-12-29')), ['2026-12-29']);
    assert.deepEqual(nightDates(at('2026-12-29'), at('2026-12-20')), ['2026-12-29']);
  });

  test('accepts the date strings the booking form sends', () => {
    assert.deepEqual(nightDates('2026-12-29', '2026-12-31'), ['2026-12-29', '2026-12-30']);
  });
});

describe('dateKey', () => {
  test('is the calendar date in UTC', () => {
    assert.equal(dateKey(new Date('2026-12-29T23:59:59Z')), '2026-12-29');
  });
});

describe('planNightSync', () => {
  const have = (...pairs) => pairs.map(([stayDate, rate]) => ({ stayDate, rate }));

  test('a new booking prices every night at the current rate', () => {
    const plan = planNightSync([], ['2026-12-29', '2026-12-30'], 180);
    assert.deepEqual(plan.insert, have(['2026-12-29', 180], ['2026-12-30', 180]));
    assert.deepEqual(plan.remove, []);
  });

  test('extending keeps old nights at their old rate and prices only the new ones', () => {
    const plan = planNightSync(have(['2026-12-29', 150], ['2026-12-30', 150]), ['2026-12-29', '2026-12-30', '2026-12-31'], 200);
    assert.deepEqual(plan.insert, have(['2026-12-31', 200]));
    assert.deepEqual(plan.remove, []);
  });

  test('shortening removes the nights that fall away and leaves the rest alone', () => {
    const plan = planNightSync(have(['2026-12-29', 150], ['2026-12-30', 150], ['2026-12-31', 150]), ['2026-12-29'], 200);
    assert.deepEqual(plan.insert, []);
    assert.deepEqual(plan.remove, ['2026-12-30', '2026-12-31']);
  });

  test('moving the arrival keeps the overlap, drops the rest and prices the new nights', () => {
    const plan = planNightSync(have(['2026-12-29', 150], ['2026-12-30', 150]), ['2026-12-30', '2026-12-31'], 200);
    assert.deepEqual(plan.insert, have(['2026-12-31', 200]));
    assert.deepEqual(plan.remove, ['2026-12-29']);
  });

  test('repricing everything replaces every night, for a change of room type', () => {
    const plan = planNightSync(have(['2026-12-29', 150], ['2026-12-30', 150]), ['2026-12-29', '2026-12-30'], 320, { repriceAll: true });
    assert.deepEqual(plan.insert, have(['2026-12-29', 320], ['2026-12-30', 320]));
    assert.deepEqual(plan.remove, ['2026-12-29', '2026-12-30']);
  });

  test('nothing to do when the nights already match', () => {
    const plan = planNightSync(have(['2026-12-29', 150]), ['2026-12-29'], 999);
    assert.deepEqual(plan, { insert: [], remove: [] });
  });

  test('rejects a rate that is not a non-negative number, instead of storing a bad price', () => {
    assert.throws(() => planNightSync([], ['2026-12-29'], undefined), /rate/i);
    assert.throws(() => planNightSync([], ['2026-12-29'], -5), /rate/i);
    assert.throws(() => planNightSync([], ['2026-12-29'], NaN), /rate/i);
  });
});

describe('rateGroups', () => {
  const night = (stayDate, rate) => ({ stayDate, rate });

  test('one line when every night costs the same', () => {
    assert.deepEqual(rateGroups([night('2026-12-29', 100), night('2026-12-30', 100)]), [{ rate: 100, nights: 2, total: 200 }]);
  });

  test('a new line each time the rate changes, in date order', () => {
    const groups = rateGroups([night('2026-12-31', 150), night('2026-12-29', 100), night('2026-12-30', 100)]);
    assert.deepEqual(groups, [{ rate: 100, nights: 2, total: 200 }, { rate: 150, nights: 1, total: 150 }]);
  });

  test('a rate that comes back later gets its own line again, so the invoice reads like the stay', () => {
    const groups = rateGroups([night('2026-12-29', 100), night('2026-12-30', 150), night('2026-12-31', 100)]);
    assert.deepEqual(groups.map((g) => [g.rate, g.nights]), [[100, 1], [150, 1], [100, 1]]);
  });

  test('rounds totals to cents', () => {
    assert.equal(rateGroups([night('2026-12-29', 33.333), night('2026-12-30', 33.333), night('2026-12-31', 33.333)])[0].total, 100);
  });

  test('no nights, no lines', () => {
    assert.deepEqual(rateGroups([]), []);
  });
});
