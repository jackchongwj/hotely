import { alias } from 'drizzle-orm/pg-core';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { nextTicketNumber } from '../db/sequences.js';
import { maintenanceTickets, rooms, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { sortClause } from '../utils/sorting.js';
import { errorHandler } from '../helpers/error.handler.js';

const db = getDb();
const reportedByUser = alias(users, 'reported_by_user');
const assignedToUser = alias(users, 'assigned_to_user');

const TICKET_WITH_JOINS_COLUMNS = {
  id: maintenanceTickets.id,
  ticketNumber: maintenanceTickets.ticketNumber,
  title: maintenanceTickets.title,
  description: maintenanceTickets.description,
  category: maintenanceTickets.category,
  priority: maintenanceTickets.priority,
  status: maintenanceTickets.status,
  resolutionNotes: maintenanceTickets.resolutionNotes,
  resolvedAt: maintenanceTickets.resolvedAt,
  createdAt: maintenanceTickets.createdAt,
  updatedAt: maintenanceTickets.updatedAt,
  roomId: { id: rooms.id, roomNumber: rooms.roomNumber, roomStatus: rooms.roomStatus },
  reportedBy: { fname: reportedByUser.fname, lname: reportedByUser.lname },
  assignedTo: { fname: assignedToUser.fname, lname: assignedToUser.lname },
};

function withJoins(query) {
  return query
    .leftJoin(rooms, eq(maintenanceTickets.roomId, rooms.id))
    .leftJoin(reportedByUser, eq(maintenanceTickets.reportedById, reportedByUser.id))
    .leftJoin(assignedToUser, eq(maintenanceTickets.assignedToId, assignedToUser.id));
}

export const getAllTickets = async (req, res) => {
  try {
    const { status, priority, category, roomId } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const conditions = [];
    if (status)   conditions.push(eq(maintenanceTickets.status, status));
    if (priority) conditions.push(eq(maintenanceTickets.priority, priority));
    if (category) conditions.push(eq(maintenanceTickets.category, category));
    if (roomId)   conditions.push(eq(maintenanceTickets.roomId, roomId));
    const where = conditions.length ? and(...conditions) : undefined;

    const skip = (page - 1) * limit;
    const rank = (column, order) => sql`CASE ${column} ${sql.join(order.map((v, i) => sql`WHEN ${v} THEN ${i}`), sql` `)} ELSE ${order.length} END`;
    const sortable = {
      ticketNumber: maintenanceTickets.ticketNumber, title: maintenanceTickets.title, room: rooms.roomNumber, category: maintenanceTickets.category,
      priority: rank(maintenanceTickets.priority, ['low', 'medium', 'high', 'urgent']), status: rank(maintenanceTickets.status, ['open', 'in_progress', 'resolved', 'closed']),
      created: maintenanceTickets.createdAt,
    };
    const order = sortClause(req.query, sortable, 'created', maintenanceTickets.id);
    if (!Object.hasOwn(sortable, req.query.sort)) order[0] = desc(maintenanceTickets.createdAt);
    const [[{ total }], tickets] = await Promise.all([
      db.select({ total: count() }).from(maintenanceTickets).where(where),
      withJoins(db.select(TICKET_WITH_JOINS_COLUMNS).from(maintenanceTickets))
        .where(where)
        .orderBy(...order)
        .offset(skip)
        .limit(limit),
    ]);

    res.json({ tickets: toClient(tickets), total, pages: Math.ceil(total / limit), page });
  } catch (err) {
    errorHandler(res, err, req);
  }
};

export const createTicket = async (req, res) => {
  try {
    const { roomId, title, description, category, priority, assignedTo } = req.body;
    const ticketNumber = await nextTicketNumber();
    const [ticket] = await db.insert(maintenanceTickets).values({
      ticketNumber,
      roomId:        roomId || null,
      title,
      description:   description || '',
      category:      category || 'other',
      priority:      priority || 'medium',
      assignedToId:  assignedTo || null,
      reportedById:  req.user?.id || null,
      status: 'open',
    }).returning();

    // If a room is linked, auto-set it to Maintenance if it was Vacant
    if (roomId && priority === 'urgent') {
      await db.update(rooms).set({ roomStatus: 'Maintenance' }).where(eq(rooms.id, roomId));
    }

    const [populated] = await withJoins(db.select(TICKET_WITH_JOINS_COLUMNS).from(maintenanceTickets))
      .where(eq(maintenanceTickets.id, ticket.id));
    res.status(201).json({ ticket: toClient(populated) });
  } catch (err) {
    errorHandler(res, err, req);
  }
};

export const updateTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };

    if (updates.status === 'resolved' || updates.status === 'closed') {
      updates.resolvedAt = new Date();
    }
    if (updates.assignedTo !== undefined) { updates.assignedToId = updates.assignedTo; delete updates.assignedTo; }
    if (updates.reportedBy !== undefined) { updates.reportedById = updates.reportedBy; delete updates.reportedBy; }

    const [updated] = await db.update(maintenanceTickets).set(updates).where(eq(maintenanceTickets.id, id)).returning();
    if (!updated) return res.status(404).json({ message: 'Ticket not found' });

    const [populated] = await withJoins(db.select(TICKET_WITH_JOINS_COLUMNS).from(maintenanceTickets))
      .where(eq(maintenanceTickets.id, id));
    res.json({ ticket: toClient(populated) });
  } catch (err) {
    errorHandler(res, err, req);
  }
};

export const deleteTicket = async (req, res) => {
  try {
    await db.delete(maintenanceTickets).where(eq(maintenanceTickets.id, req.params.id));
    res.json({ message: 'Ticket deleted' });
  } catch (err) {
    errorHandler(res, err, req);
  }
};

export const getTicketStats = async (req, res) => {
  try {
    const [[{ open }], [{ in_progress }], [{ resolved }], [{ urgent }]] = await Promise.all([
      db.select({ open: count() }).from(maintenanceTickets).where(eq(maintenanceTickets.status, 'open')),
      db.select({ in_progress: count() }).from(maintenanceTickets).where(eq(maintenanceTickets.status, 'in_progress')),
      db.select({ resolved: count() }).from(maintenanceTickets).where(eq(maintenanceTickets.status, 'resolved')),
      db.select({ urgent: count() }).from(maintenanceTickets).where(and(
        inArray(maintenanceTickets.status, ['open', 'in_progress']),
        eq(maintenanceTickets.priority, 'urgent'),
      )),
    ]);
    res.json({ open, in_progress, resolved, urgent });
  } catch (err) {
    errorHandler(res, err, req);
  }
};
