import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { quoteStay, pickRate, dowMask, ALL_DAYS, BASE_OCCUPANCY } from '../utils/ratePricing.js';

// 2026-12-29 is a Tuesday. dowMask takes day numbers, Sunday = 0.
const rate = (over = {}) => ({ id: 'r', validFrom: '2026-01-01', validTo: '2026-12-31', dowMask: ALL_DAYS, price: 100, extraAdult: null, minLos: null, maxLos: null, closed: false, closedToArrival: false, closedToDeparture: false, ...over });
const quote = (rates, over = {}) => quoteStay({ rates, rackRate: null, arrival: '2026-12-29', departure: '2026-12-31', adults: 2, ...over });
const codes = (q) => q.violations.map((v) => v.code);

describe('dowMask', () => {
  test('builds a mask from day numbers, Sunday first', () => {
    assert.equal(dowMask([0]), 1);
    assert.equal(dowMask([5, 6]), 96);
    assert.equal(dowMask([0, 1, 2, 3, 4, 5, 6]), ALL_DAYS);
  });
  test('rejects a day that is not 0 to 6', () => {
    assert.throws(() => dowMask([7]), /day/i);
    assert.throws(() => dowMask([-1]), /day/i);
  });
});

describe('pickRate', () => {
  test('is the rate whose dates and weekdays cover the night', () => {
    const found = pickRate([rate({ id: 'a', validFrom: '2027-01-01', validTo: '2027-01-31' }), rate({ id: 'b' })], '2026-12-29');
    assert.equal(found.id, 'b');
  });

  test('skips a rate on weekdays it does not cover', () => {
    const weekend = rate({ id: 'w', dowMask: dowMask([5, 6]) });
    assert.equal(pickRate([weekend], '2026-12-29'), null);   // Tuesday
    assert.equal(pickRate([weekend], '2026-12-25').id, 'w');  // Friday
  });

  test('the narrower date range wins over a wider one', () => {
    const season = rate({ id: 'season', validFrom: '2026-12-20', validTo: '2027-01-05', price: 200 });
    const year = rate({ id: 'year', price: 100 });
    assert.equal(pickRate([year, season], '2026-12-29').id, 'season');
    assert.equal(pickRate([season, year], '2026-12-29').id, 'season');
  });

  test('of two equally wide ranges the one starting later wins, and of identical ranges the later row', () => {
    const early = rate({ id: 'early', validFrom: '2026-12-01', validTo: '2026-12-31' });
    const late = rate({ id: 'late', validFrom: '2026-12-02', validTo: '2027-01-01' });
    assert.equal(pickRate([early, late], '2026-12-29').id, 'late');
    const first = rate({ id: 'first' }); const second = rate({ id: 'second' });
    assert.equal(pickRate([first, second], '2026-12-29').id, 'second');
  });

  test('a one-day rate beats a season on that day only', () => {
    const season = rate({ id: 'season', validFrom: '2026-12-20', validTo: '2027-01-05' });
    const nye = rate({ id: 'nye', validFrom: '2026-12-31', validTo: '2026-12-31' });
    assert.equal(pickRate([season, nye], '2026-12-31').id, 'nye');
    assert.equal(pickRate([season, nye], '2026-12-30').id, 'season');
  });
});

describe('quoteStay: prices', () => {
  test('prices each night and totals them', () => {
    const q = quote([rate({ price: 120 })]);
    assert.deepEqual(q.nights.map((n) => [n.stayDate, n.rate, n.source]), [['2026-12-29', 120, 'rate'], ['2026-12-30', 120, 'rate']]);
    assert.equal(q.total, 240);
    assert.deepEqual(q.violations, []);
  });

  test('each night takes its own rate, so a stay can cross a season', () => {
    const q = quote([rate({ price: 100 }), rate({ id: 'peak', validFrom: '2026-12-30', validTo: '2027-01-02', price: 300 })]);
    assert.deepEqual(q.nights.map((n) => n.rate), [100, 300]);
    assert.equal(q.total, 400);
  });

  test('weekend and weekday prices come from weekday masks', () => {
    const rates = [rate({ id: 'wk', price: 100, dowMask: dowMask([0, 1, 2, 3, 4]) }), rate({ id: 'we', price: 160, dowMask: dowMask([5, 6]) })];
    const q = quote(rates, { arrival: '2026-12-25', departure: '2026-12-28' });   // Fri, Sat, Sun
    assert.deepEqual(q.nights.map((n) => n.rate), [160, 160, 100]);
  });

  test('uses the rack rate when no rate covers a night and a rack rate is allowed', () => {
    const q = quoteStay({ rates: [], rackRate: 90, arrival: '2026-12-29', departure: '2026-12-31', adults: 2 });
    assert.deepEqual(q.nights.map((n) => [n.rate, n.source]), [[90, 'rack'], [90, 'rack']]);
    assert.deepEqual(q.violations, []);
  });

  test('a night with no rate and no rack rate is not for sale', () => {
    const q = quote([rate({ validFrom: '2026-12-30', validTo: '2026-12-31' })]);
    assert.deepEqual(codes(q), ['no_rate']);
    assert.equal(q.violations[0].date, '2026-12-29');
  });

  test('adults above the base occupancy pay the extra adult price each night', () => {
    assert.equal(BASE_OCCUPANCY, 2);
    const rates = [rate({ price: 100, extraAdult: 25 })];
    assert.equal(quote(rates, { adults: 2 }).total, 200);
    assert.equal(quote(rates, { adults: 3 }).total, 250);
    assert.equal(quote(rates, { adults: 4 }).total, 300);
    assert.equal(quote(rates, { adults: 4 }).nights[0].extra, 50);
  });

  test('a rate with no extra adult price charges nothing extra', () => {
    assert.equal(quote([rate({ price: 100 })], { adults: 5 }).total, 200);
  });

  test('each night is rounded to cents, and the total is the sum of those nights', () => {
    const q = quote([rate({ price: 33.333 })], { arrival: '2026-12-29', departure: '2027-01-01' });
    assert.deepEqual(q.nights.map((n) => n.rate), [33.33, 33.33, 33.33]);
    assert.equal(q.total, 99.99);
  });
});

describe('quoteStay: restrictions', () => {
  test('a closed night stops the sale and names the date', () => {
    const q = quote([rate(), rate({ id: 'stop', validFrom: '2026-12-30', validTo: '2026-12-30', closed: true })], { departure: '2027-01-01' });
    assert.deepEqual(codes(q), ['closed']);
    assert.equal(q.violations[0].date, '2026-12-30');
  });

  test('closed to arrival only matters on the arrival night', () => {
    const cta = rate({ id: 'cta', validFrom: '2026-12-30', validTo: '2026-12-30', closedToArrival: true });
    assert.deepEqual(codes(quote([rate(), cta])), []);
    assert.deepEqual(codes(quote([rate(), cta], { arrival: '2026-12-30', departure: '2026-12-31' })), ['closed_to_arrival']);
  });

  test('closed to departure looks at the day the guest leaves', () => {
    const ctd = rate({ id: 'ctd', validFrom: '2026-12-31', validTo: '2026-12-31', closedToDeparture: true });
    assert.deepEqual(codes(quote([rate(), ctd])), ['closed_to_departure']);
    assert.deepEqual(codes(quote([rate(), ctd], { departure: '2026-12-30' })), []);
  });

  test('minimum and maximum stay come from the arrival night', () => {
    const rules = [rate({ minLos: 3, maxLos: 5, validTo: '2027-12-31' })];
    assert.deepEqual(codes(quote(rules)), ['min_los']);                                  // 2 nights
    assert.deepEqual(codes(quote(rules, { departure: '2027-01-01' })), []);              // 3 nights
    assert.deepEqual(codes(quote(rules, { departure: '2027-01-03' })), []);              // 5 nights
    assert.deepEqual(codes(quote(rules, { departure: '2027-01-04' })), ['max_los']);     // 6 nights
  });

  test('every problem is reported, not just the first', () => {
    const q = quote([rate({ closed: true, closedToArrival: true, minLos: 5 })]);
    assert.deepEqual(codes(q).sort(), ['closed', 'closed', 'closed_to_arrival', 'min_los'].sort());
  });

  test('each violation reads as a sentence staff can show a guest', () => {
    const q = quote([rate({ minLos: 3 })]);
    assert.match(q.violations[0].message, /3 nights/);
  });

  test('a rack rate night has no restrictions', () => {
    const q = quoteStay({ rates: [], rackRate: 90, arrival: '2026-12-29', departure: '2026-12-30', adults: 1 });
    assert.deepEqual(q.violations, []);
  });
});

describe('quoteStay: bad input', () => {
  test('refuses a departure that is not after the arrival', () => {
    assert.throws(() => quote([rate()], { departure: '2026-12-29' }), /after/i);
    assert.throws(() => quote([rate()], { departure: '2026-12-01' }), /after/i);
  });
  test('refuses a stay with no adult', () => {
    assert.throws(() => quote([rate()], { adults: 0 }), /adult/i);
  });
});
