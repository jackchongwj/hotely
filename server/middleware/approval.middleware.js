import { getDb } from '../db/client.js';
import { approvalRequests, users } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { notifyAdmins } from '../services/notification.service.js';

const db = getDb();

// action key -> controller handler, replayed when an administrator approves.
export const approvalHandlers = new Map();

// Wraps a controller. Administrators run it at once; anyone else files an
// approval request and gets 202. `describe(req)` writes the one-line summary
// the reviewing administrator reads.
export const approvable = (key, label, handler, describe) => {
  approvalHandlers.set(key, handler);
  return async (req, res, next) => {
    if (req.user?.role === 'Administrator') return handler(req, res, next);
    try {
      const summary = (await describe?.(req).catch(() => null)) ?? label;
      const [request] = await db.insert(approvalRequests).values({
        requestedById: req.user.id,
        action: key,
        label,
        summary,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        params: req.params,
        query: req.query,
        body: req.body ?? {},
      }).returning();
      const [me] = await db.select({ fname: users.fname, lname: users.lname }).from(users).where(eq(users.id, req.user.id));
      req.auditApprovalId = request.id;
      req.auditDetail = { action: 'approval.requested', description: `Requested approval: ${summary}`, entityType: 'approval', entityId: request.id };
      notifyAdmins('approval', 'Approval needed', `${me.fname} ${me.lname}: ${summary}`, '/staff/approvals').catch(() => {});
      res.status(202).json({ pending: true, approvalId: request.id, message: 'Sent for administrator approval' });
    } catch (err) {
      next(err);
    }
  };
};
