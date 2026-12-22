import { and, count, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../db/client.js';
import { approvalRequests, activityLogs, users } from '../db/schema.js';
import { approvalHandlers } from '../middleware/approval.middleware.js';
import { logActivity } from '../services/activityLog.service.js';
import { notifyUser } from '../services/notification.service.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();
const requester = alias(users, 'requester');
const reviewer = alias(users, 'reviewer');

const COLUMNS = {
  id: approvalRequests.id,
  action: approvalRequests.action,
  label: approvalRequests.label,
  summary: approvalRequests.summary,
  method: approvalRequests.method,
  path: approvalRequests.path,
  body: approvalRequests.body,
  status: approvalRequests.status,
  reviewNote: approvalRequests.reviewNote,
  resultStatus: approvalRequests.resultStatus,
  resultMessage: approvalRequests.resultMessage,
  createdAt: approvalRequests.createdAt,
  reviewedAt: approvalRequests.reviewedAt,
  requestedBy: { id: requester.id, fname: requester.fname, lname: requester.lname },
  reviewedBy: { id: reviewer.id, fname: reviewer.fname, lname: reviewer.lname },
};

const populated = async (id) => {
  const [row] = await db.select(COLUMNS).from(approvalRequests)
    .leftJoin(requester, eq(approvalRequests.requestedById, requester.id))
    .leftJoin(reviewer, eq(approvalRequests.reviewedById, reviewer.id))
    .where(eq(approvalRequests.id, id));
  return row && toClient({ ...row, reviewedBy: row.reviewedBy?.id ? row.reviewedBy : null });
};

const scope = (req) => (req.user.role === 'Administrator' ? [] : [eq(approvalRequests.requestedById, req.user.id)]);

export const getApprovals = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const conditions = scope(req);
    if (req.query.status) conditions.push(eq(approvalRequests.status, req.query.status));
    const where = conditions.length ? and(...conditions) : undefined;
    const [rows, [{ total }]] = await Promise.all([
      db.select(COLUMNS).from(approvalRequests)
        .leftJoin(requester, eq(approvalRequests.requestedById, requester.id))
        .leftJoin(reviewer, eq(approvalRequests.reviewedById, reviewer.id))
        .where(where).orderBy(desc(approvalRequests.createdAt)).offset((page - 1) * limit).limit(limit),
      db.select({ total: count() }).from(approvalRequests).where(where),
    ]);
    const approvals = rows.map((r) => ({ ...r, reviewedBy: r.reviewedBy?.id ? r.reviewedBy : null }));
    res.json({ approvals: toClient(approvals), total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getPendingCount = async (req, res) => {
  try {
    const [{ pending }] = await db.select({ pending: count() }).from(approvalRequests)
      .where(and(eq(approvalRequests.status, 'pending'), ...scope(req)));
    res.json({ count: pending });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Moves a pending request to its new state in one statement, so two administrators
// (or a double click) cannot both act on it.
const claim = async (req, res, status, note) => {
  const [claimed] = await db.update(approvalRequests)
    .set({ status, reviewedById: req.user.id, reviewedAt: new Date(), reviewNote: note ?? null })
    .where(and(eq(approvalRequests.id, req.params.id), eq(approvalRequests.status, 'pending')))
    .returning();
  if (claimed) return claimed;
  const [existing] = await db.select({ status: approvalRequests.status }).from(approvalRequests).where(eq(approvalRequests.id, req.params.id));
  res.status(existing ? 409 : 404).json({ message: existing ? `Already ${existing.status}` : 'Approval request not found' });
  return null;
};

// Runs the held controller as the original requester and captures its response.
const replay = async (request, requestedBy, ip) => {
  const handler = approvalHandlers.get(request.action);
  if (!handler) return { status: 500, body: { message: `No handler for ${request.action}` } };
  const out = { status: 200, body: null };
  const res = {
    headersSent: false,
    status(code) { out.status = code; return this; },
    json(body) { out.body = body; return this; },
    send(body) { out.body = body; return this; },
    setHeader() { return this; }, set() { return this; }, cookie() { return this; }, clearCookie() { return this; }, end() { return this; },
  };
  const req = {
    method: request.method, originalUrl: request.path, params: request.params, query: request.query, body: request.body,
    user: { id: requestedBy.id, email: requestedBy.email, role: requestedBy.role }, cookies: {}, headers: {}, ip,
  };
  try {
    await handler(req, res, (err) => { if (err) { out.status = 500; out.body = { message: err.message }; } });
  } catch (err) {
    out.status = 500; out.body = { message: err.message };
  }
  return { ...out, detail: req.auditDetail };
};

export const approveRequest = async (req, res) => {
  try {
    const claimed = await claim(req, res, 'approved');
    if (!claimed) return;
    const [requestedBy] = await db.select().from(users).where(eq(users.id, claimed.requestedById));
    const result = await replay(claimed, requestedBy, req.ip);
    const status = result.status < 400 ? 'approved' : 'failed';
    const message = result.body?.message ?? result.body?.error?.message ?? null;
    await db.update(approvalRequests).set({ status, resultStatus: result.status, resultMessage: message }).where(eq(approvalRequests.id, claimed.id));

    await db.insert(activityLogs).values({
      userId: requestedBy.id,
      action: result.detail?.action ?? claimed.action,
      description: `${result.detail?.description ?? claimed.summary} (approved by ${req.user.email})`,
      entityType: result.detail?.entityType ?? claimed.action.split('.')[0],
      entityId: result.detail?.entityId ?? claimed.params?.id ?? null,
      method: claimed.method, path: claimed.path, statusCode: result.status, ip: req.ip, approvalId: claimed.id,
    });
    logActivity(req, 'approval.approve', `Approved: ${claimed.summary} → ${result.status}`, 'approval', claimed.id);
    notifyUser(requestedBy.id, 'approval', status === 'approved' ? 'Request approved' : 'Approved but failed',
      `${claimed.summary}${message ? ` — ${message}` : ''}`, '/staff/approvals').catch(() => {});

    res.json({ approval: await populated(claimed.id), result: { status: result.status, message } });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const rejectRequest = async (req, res) => {
  try {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    const claimed = await claim(req, res, 'rejected', note);
    if (!claimed) return;
    logActivity(req, 'approval.reject', `Rejected: ${claimed.summary}${note ? ` — ${note}` : ''}`, 'approval', claimed.id);
    notifyUser(claimed.requestedById, 'approval', 'Request rejected', `${claimed.summary}${note ? ` — ${note}` : ''}`, '/staff/approvals').catch(() => {});
    res.json({ approval: await populated(claimed.id) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
