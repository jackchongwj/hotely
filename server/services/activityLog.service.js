import { getDb } from '../db/client.js';
import { activityLogs } from '../db/schema.js';

const db = getDb();

export const logActivity = (userId, action, description, entityType, entityId) => {
  db.insert(activityLogs).values({ userId, action, description, entityType, entityId }).catch(() => {});
};
