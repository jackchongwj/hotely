import { getDb } from '../db/client.js';
import { hotelSettings } from '../db/schema.js';

export const getHotel = async () => {
  try {
    const db = getDb();
    const [settings] = await db.select().from(hotelSettings).limit(1);
    return settings ?? {};
  } catch {
    return {};
  }
};

