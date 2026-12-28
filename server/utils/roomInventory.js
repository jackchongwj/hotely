import { and, eq, ne } from 'drizzle-orm';
import { rooms } from '../db/schema.js';

/**
 * Rooms the hotel can sell. Deleted rooms are gone, and a room marked Out Of Order is taken out of inventory
 * until it is repaired. A room in Maintenance is a short job, so it still counts: that is how the occupancy and
 * RevPAR denominators are normally kept.
 */
export const inInventory = and(eq(rooms.isDeleted, false), ne(rooms.roomStatus, 'Out Of Order'));
