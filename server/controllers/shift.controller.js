import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { shifts, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { toDate } from '../utils/dates.js';

const db = getDb();

function withUser(row) {
  const { userFname, userLname, userRole, ...rest } = row;
  return {
    ...rest,
    userId: userFname ? { _id: rest.userId, fname: userFname, lname: userLname, role: userRole } : null,
  };
}

const SHIFT_WITH_USER_COLUMNS = {
  id: shifts.id,
  userId: shifts.userId,
  date: shifts.date,
  startTime: shifts.startTime,
  endTime: shifts.endTime,
  department: shifts.department,
  notes: shifts.notes,
  createdAt: shifts.createdAt,
  updatedAt: shifts.updatedAt,
  userFname: users.fname,
  userLname: users.lname,
  userRole: users.role,
};

export const getShifts = async (req, res) => {
  try {
    const { start, end } = req.query;
    const conditions = [];
    if (start && end) conditions.push(and(gte(shifts.date, new Date(start)), lte(shifts.date, new Date(end))));

    const rows = await db.select(SHIFT_WITH_USER_COLUMNS).from(shifts)
      .leftJoin(users, eq(shifts.userId, users.id))
      .where(conditions.length ? conditions[0] : undefined)
      .orderBy(asc(shifts.date), asc(shifts.startTime));

    res.json({ shifts: toClient(rows.map(withUser)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createShift = async (req, res) => {
  try {
    const { userId, date, startTime, endTime, department, notes } = req.body;
    const [shift] = await db.insert(shifts).values({ userId, date: new Date(date), startTime, endTime, department, notes }).returning();
    const [populated] = await db.select(SHIFT_WITH_USER_COLUMNS).from(shifts)
      .leftJoin(users, eq(shifts.userId, users.id))
      .where(eq(shifts.id, shift.id));
    res.status(201).json({ message: 'Shift created', shift: toClient(withUser(populated)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const updateShift = async (req, res) => {
  try {
    const updates = { ...req.body };
    if (updates.date !== undefined) updates.date = toDate(updates.date);
    const [shift] = await db.update(shifts).set(updates).where(eq(shifts.id, req.params.id)).returning();
    if (!shift) return res.status(404).json({ message: 'Shift not found' });
    const [populated] = await db.select(SHIFT_WITH_USER_COLUMNS).from(shifts)
      .leftJoin(users, eq(shifts.userId, users.id))
      .where(eq(shifts.id, shift.id));
    res.json({ message: 'Shift updated', shift: toClient(withUser(populated)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const deleteShift = async (req, res) => {
  try {
    await db.delete(shifts).where(eq(shifts.id, req.params.id));
    res.json({ message: 'Shift deleted' });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
