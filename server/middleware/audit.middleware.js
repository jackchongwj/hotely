import { getDb } from '../db/client.js';
import { activityLogs } from '../db/schema.js';

const db = getDb();

const LOGGED_READS = [/^\/api\/export\//, /^\/api\/invoices\/[^/]+\/pdf$/];
// Names used in the activity log's "entity" filter, whichever route made the entry.
const ENTITY_NAMES = {
  'reservation-list': 'reservation', 'room-rack': 'room', 'room-detail': 'room type', guests: 'guest', invoices: 'invoice',
  announcements: 'announcement', shifts: 'shift', users: 'user', approvals: 'approval',
};
const VERBS = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete', GET: 'view' };

const describe = (req, path, status) => {
  if (path === '/auth/login') {
    return { action: 'auth.login', description: `Sign-in ${status < 400 ? 'succeeded' : 'failed'} for ${req.body?.email ?? 'unknown email'}` };
  }
  if (path === '/auth/logout') return { action: 'auth.logout', description: 'Signed out' };

  const pattern = (req.baseUrl ?? '') + (req.route?.path ?? '');
  const parts = pattern.split('/').filter(Boolean);
  const [scope, entity = scope] = parts;
  const staticTail = parts.slice(2).filter((p) => !p.startsWith(':')).pop();
  const verb = staticTail ?? VERBS[req.method];
  const action = scope === 'auth' ? `auth.${entity}` : req.method === 'GET' ? `${entity}.${verb === 'view' ? 'export' : verb}` : `${entity}.${verb}`;
  return { action: req.route ? action : `${req.method.toLowerCase()}.unmatched`, description: `${req.method} ${pattern || path} → ${status}` };
};

// Records every change (and exports) with who made it, the route and the outcome.
export const auditTrail = (req, res, next) => {
  const path = req.originalUrl.split('?')[0];
  const changes = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (!changes && !LOGGED_READS.some((re) => re.test(path))) return next();

  res.on('finish', () => {
    const generic = describe(req, path, res.statusCode);
    const detail = res.statusCode < 400 && req.auditDetail ? req.auditDetail : generic;
    const params = req.params ?? {};
    db.insert(activityLogs).values({
      userId: req.user?.id ?? req.auditUserId ?? null,
      action: detail.action,
      description: detail.description,
      entityType: detail.entityType ?? (ENTITY_NAMES[generic.action.split('.')[0]] ?? generic.action.split('.')[0]),
      entityId: detail.entityId ?? params.id ?? params.userId ?? params.reservationId ?? null,
      method: req.method,
      path,
      statusCode: res.statusCode,
      ip: req.ip,
      approvalId: req.auditApprovalId ?? null,
    }).catch((err) => console.error('[audit] could not record action:', err.message));
  });
  next();
};
