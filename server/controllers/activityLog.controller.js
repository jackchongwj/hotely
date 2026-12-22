import { and, count, desc, eq, gte, isNotNull } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { activityLogs, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

function withUser(row) {
  const { userFname, userLname, userRole, ...rest } = row;
  return {
    ...rest,
    userId: userFname ? { _id: rest.userId, fname: userFname, lname: userLname, role: userRole } : null,
  };
}

export const getActivityLogs = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const skip  = (page - 1) * limit;
    const { action, userId, entityType, result } = req.query;

    const conditions = [];
    if (action) conditions.push(eq(activityLogs.action, action));
    if (userId) conditions.push(eq(activityLogs.userId, userId));
    if (entityType) conditions.push(eq(activityLogs.entityType, entityType));
    if (result === 'failed') conditions.push(gte(activityLogs.statusCode, 400));
    if (result === 'held') conditions.push(eq(activityLogs.statusCode, 202), isNotNull(activityLogs.approvalId));
    const where = conditions.length ? and(...conditions) : undefined;

    const columns = {
      id: activityLogs.id,
      userId: activityLogs.userId,
      action: activityLogs.action,
      description: activityLogs.description,
      entityType: activityLogs.entityType,
      entityId: activityLogs.entityId,
      method: activityLogs.method,
      path: activityLogs.path,
      statusCode: activityLogs.statusCode,
      approvalId: activityLogs.approvalId,
      createdAt: activityLogs.createdAt,
      userFname: users.fname,
      userLname: users.lname,
      userRole: users.role,
    };

    const [logs, [{ total }]] = await Promise.all([
      db.select(columns).from(activityLogs)
        .leftJoin(users, eq(activityLogs.userId, users.id))
        .where(where)
        .orderBy(desc(activityLogs.createdAt))
        .offset(skip)
        .limit(limit),
      db.select({ total: count() }).from(activityLogs).where(where),
    ]);

    res.json({ logs: toClient(logs.map(withUser)), total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
