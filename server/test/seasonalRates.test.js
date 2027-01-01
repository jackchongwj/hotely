import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { ensureSeasonalRates } = await import('../db/seasonalRates.js');
const { quoteStay } = await import('../utils/ratePricing.js');

const db = getDb();
after(() => closeDb());

test('running it again adds nothing', async () => {
  await ensureSeasonalRates(db);
  const count = async () => (await db.select().from(s.rates)).length;
  const before = await count();
  assert.deepEqual(await ensureSeasonalRates(db), { added: 0, what: [] });
  assert.equal(await count(), before);
});

test('year-end peak beats the weekend uplift, which beats the standard price; low season undercuts it', async () => {
  const [bar] = await db.select().from(s.ratePlans).where(eq(s.ratePlans.isDefault, true));
  const [type] = await db.select().from(s.roomDetails);
  const mine = (await db.select().from(s.rates).where(eq(s.rates.ratePlanId, bar.id))).filter((r) => r.roomTypeId === type.id);
  // The seasons are laid out around the year the data was seeded and end the year after, so take the year from the rates, not the clock.
  const year = Math.max(...mine.map((r) => Number(String(r.validTo).slice(0, 4)))) - 1;
  const nightly = (key) => quoteStay({ rates: mine, rackRate: type.price, arrival: key, departure: new Date(Date.parse(key) + 86400000).toISOString().slice(0, 10), adults: 2 }).nights[0].rate;
  // The first date from the 1st of a month that falls on the wanted weekday (0 is Sunday).
  const first = (month, weekday) => { for (let d = 1; d < 8; d++) { const key = `${year}-${String(month).padStart(2, '0')}-0${d}`; if (new Date(`${key}T00:00:00Z`).getUTCDay() === weekday) return key; } };

  assert.equal(nightly(`${year}-12-25`), Math.round(type.price * 1.4));
  assert.equal(nightly(first(3, 5)), Math.round(type.price * 1.15));   // a Friday in March
  assert.equal(nightly(first(3, 1)), type.price);                      // a Monday in March: standard
  assert.equal(nightly(first(9, 1)), Math.round(type.price * 0.9));    // a Monday in September: low season
  assert.equal(nightly(first(6, 5)), Math.round(type.price * 1.2));    // a Friday in June: school holidays beat the weekend uplift
});
