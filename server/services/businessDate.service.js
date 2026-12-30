import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { hotelSettings } from '../db/schema.js';
import { hotelToday } from '../utils/stayNights.js';

const db = getDb();

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * The day the front desk is working on (YYYY-MM-DD). The night audit moves it on; until the first audit it follows the hotel's calendar day.
 * It is kept in the hotel settings so every process agrees, and read each time so a change shows at once.
 */
export const getBusinessDate = async (q = db) => {
  const [row] = await q.select({ id: hotelSettings.id, businessDate: hotelSettings.businessDate }).from(hotelSettings).limit(1);
  if (!row) return hotelToday();
  if (row.businessDate) return row.businessDate;
  const today = hotelToday();
  await q.update(hotelSettings).set({ businessDate: today }).where(eq(hotelSettings.id, row.id));
  return today;
};

export const setBusinessDate = async (date, q = db) => {
  if (!isDate(date)) throw new Error('The business date must be a real date written YYYY-MM-DD.');
  await q.update(hotelSettings).set({ businessDate: date });
};

/** The business date as the stored arrival range of that day (arrivals are stored at UTC midnight). */
export const dayRange = (date) => {
  const start = new Date(`${date}T00:00:00Z`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
};
