import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { housekeeping, rooms, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { toDate } from '../utils/dates.js';
import { notifyAll } from '../services/notification.service.js';

const db = getDb();

// NOTE: the original Mongoose code did `.populate("assignedTo roomId")` with
// no field selection, which would include the full User doc — bcrypt hash
// included — in every housekeeping response. Deliberately not reproducing
// that leak here (password excluded); nothing else about the response
// shape changes, since the client never reads assignedTo.password.
const ASSIGNED_TO_SHAPE = {
  id: users.id, fname: users.fname, lname: users.lname, email: users.email,
  role: users.role, loginAttempts: users.loginAttempts, lockUntil: users.lockUntil,
  createdAt: users.createdAt, updatedAt: users.updatedAt,
};
const ROOM_SHAPE = { id: rooms.id, roomNumber: rooms.roomNumber, roomStatus: rooms.roomStatus, roomTypeId: rooms.roomTypeId, isDeleted: rooms.isDeleted };

const TASK_WITH_JOINS_COLUMNS = {
  id: housekeeping.id,
  type: housekeeping.type,
  description: housekeeping.description,
  status: housekeeping.status,
  priority: housekeeping.priority,
  createdDate: housekeeping.createdDate,
  dueDate: housekeeping.dueDate,
  completedDate: housekeeping.completedDate,
  category: housekeeping.category,
  assignedTo: ASSIGNED_TO_SHAPE,
  roomId: ROOM_SHAPE,
};

export const createTask = async (req, res) => {
  try {
    const { type, description, status, priority, assignedTo, roomId, dueDate } = req.body;

    const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId));
    if (!room) return res.status(404).json({ error: "Room not found" });

    const [newTask] = await db.insert(housekeeping).values({ type, description, status, priority, assignedToId: assignedTo, roomId, dueDate: toDate(dueDate) }).returning();

    notifyAll('housekeeping_created', 'Housekeeping Task',
      `New ${priority?.toLowerCase() ?? ''} priority task: ${type} for Room #${room.roomNumber}`,
      '/rooms/housekeeping').catch(() => {});

    res.status(201).json({ message: "Task created successfully", task: toClient(newTask) });
  } catch (error) {
    console.error("Error creating task:", error);
    res.status(500).json({ error: "Failed to create task" });
  }
};

export const getAllTasks = async (req, res) => {
  try {
    const { category } = req.query;
    const where = category ? eq(housekeeping.category, category) : undefined;
    const tasks = await db.select(TASK_WITH_JOINS_COLUMNS).from(housekeeping)
      .leftJoin(users, eq(housekeeping.assignedToId, users.id))
      .leftJoin(rooms, eq(housekeeping.roomId, rooms.id))
      .where(where);
    res.status(200).json({ tasks: toClient(tasks) });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch tasks" });
  }
};

export const getTasksByRoomId = async (req, res) => {
  try {
    const { roomId } = req.params;
    const tasks = await db.select({
      id: housekeeping.id, type: housekeeping.type, description: housekeeping.description,
      status: housekeeping.status, priority: housekeeping.priority, createdDate: housekeeping.createdDate,
      dueDate: housekeeping.dueDate, completedDate: housekeeping.completedDate, category: housekeeping.category,
      roomId: housekeeping.roomId,
      assignedTo: ASSIGNED_TO_SHAPE,
    }).from(housekeeping)
      .leftJoin(users, eq(housekeeping.assignedToId, users.id))
      .where(eq(housekeeping.roomId, roomId));
    res.status(200).json({ tasks: toClient(tasks) });
  } catch (error) {
    console.error("Error fetching tasks for room:", error);
    res.status(500).json({ error: "Failed to fetch tasks for room" });
  }
};

export const updateTask = async (req, res) => {
  try {
    const { id } = req.params;
    const [before] = await db.select().from(housekeeping).where(eq(housekeeping.id, id));

    const { assignedTo, roomId, ...rest } = req.body;
    const updates = { ...rest };
    if (assignedTo !== undefined) updates.assignedToId = assignedTo;
    if (roomId !== undefined) updates.roomId = roomId;
    if (updates.dueDate !== undefined) updates.dueDate = toDate(updates.dueDate);
    if (updates.completedDate !== undefined) updates.completedDate = toDate(updates.completedDate);

    const [updated] = await db.update(housekeeping).set(updates).where(eq(housekeeping.id, id)).returning();
    if (!updated) return res.status(404).json({ error: "Task not found" });

    const [populated] = await db.select(TASK_WITH_JOINS_COLUMNS).from(housekeeping)
      .leftJoin(users, eq(housekeeping.assignedToId, users.id))
      .leftJoin(rooms, eq(housekeeping.roomId, rooms.id))
      .where(eq(housekeeping.id, id));

    // Notify when status transitions to Completed
    if (before?.status !== 'Completed' && populated.status === 'Completed') {
      const roomNum = populated.roomId?.roomNumber ?? '?';
      notifyAll('housekeeping_completed', 'Housekeeping Completed',
        `Task completed: ${populated.type} for Room #${roomNum}`,
        '/rooms/housekeeping').catch(() => {});
    }

    res.status(200).json({ message: "Task updated successfully", task: toClient(populated) });
  } catch (error) {
    console.error("Error updating task:", error);
    res.status(500).json({ error: "Failed to update task" });
  }
};

export const deleteTask = async (req, res) => {
  try {
    const { id } = req.params;
    const [deletedTask] = await db.delete(housekeeping).where(eq(housekeeping.id, id)).returning();
    if (!deletedTask) return res.status(404).json({ error: "Task not found" });
    res.status(200).json({ message: "Task deleted successfully", task: toClient(deletedTask) });
  } catch (error) {
    console.error("Error deleting task:", error);
    res.status(500).json({ error: "Failed to delete task" });
  }
};
