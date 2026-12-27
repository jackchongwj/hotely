import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { hotelSettings } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

export const getHotelSettings = async (req, res) => {
  try {
    let [settings] = await db.select().from(hotelSettings).limit(1);
    if (!settings) {
      [settings] = await db.insert(hotelSettings).values({}).returning();
    }
    res.json({ settings: toClient(settings) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const invalidDeposit = (body) => {
  const { depositPercent, depositRefundDays } = body ?? {};
  if (depositPercent !== undefined && !(Number(depositPercent) >= 0 && Number(depositPercent) <= 100)) return 'Deposit percentage must be between 0 and 100.';
  if (depositRefundDays !== undefined && !(Number.isInteger(Number(depositRefundDays)) && Number(depositRefundDays) >= 0)) return 'Refund cut-off must be a whole number of days, 0 or more.';
  return null;
};

export const updateHotelSettings = async (req, res) => {
  try {
    const problem = invalidDeposit(req.body);
    if (problem) return res.status(400).json({ message: problem });
    let [settings] = await db.select().from(hotelSettings).limit(1);
    if (!settings) {
      [settings] = await db.insert(hotelSettings).values(req.body).returning();
    } else {
      [settings] = await db.update(hotelSettings).set(req.body).where(eq(hotelSettings.id, settings.id)).returning();
    }
    res.json({ message: 'Settings updated', settings: toClient(settings) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
