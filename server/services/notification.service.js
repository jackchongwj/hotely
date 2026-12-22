import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { users, notifications } from '../db/schema.js';
import { getIO } from './socket.service.js';

const db = getDb();

export const notifyAll = async (type, title, message, link) => {
  const allUsers = await db.select({ id: users.id }).from(users);
  const docs = allUsers.map(u => ({ userId: u.id, type, title, message, link }));
  if (!docs.length) return;
  const saved = await db.insert(notifications).values(docs).returning();

  const io = getIO();
  if (io) {
    // Emit each notification to its owner's personal room
    for (const notif of saved) {
      io.to(notif.userId.toString()).emit('notification:new', {
        _id: notif.id,
        type: notif.type,
        title: notif.title,
        message: notif.message,
        link: notif.link,
        read: false,
        createdAt: notif.createdAt,
      });
    }
  }
};

const saveAndEmit = async (rows) => {
  if (!rows.length) return;
  const saved = await db.insert(notifications).values(rows).returning();
  const io = getIO();
  for (const n of saved) {
    io?.to(n.userId.toString()).emit('notification:new', {
      _id: n.id, type: n.type, title: n.title, message: n.message, link: n.link, read: false, createdAt: n.createdAt,
    });
  }
};

export const notifyAdmins = async (type, title, message, link) => {
  const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, 'Administrator'));
  await saveAndEmit(admins.map((u) => ({ userId: u.id, type, title, message, link })));
};

export const notifyUser = (userId, type, title, message, link) =>
  saveAndEmit([{ userId, type, title, message, link }]);
