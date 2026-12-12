import { desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { announcements, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

function withAuthor(row) {
  const { authorFname, authorLname, authorRole, ...rest } = row;
  return {
    ...rest,
    authorId: authorFname ? { _id: rest.authorId, fname: authorFname, lname: authorLname, role: authorRole } : null,
  };
}

const ANNOUNCEMENT_WITH_AUTHOR_COLUMNS = {
  id: announcements.id,
  authorId: announcements.authorId,
  title: announcements.title,
  content: announcements.content,
  pinned: announcements.pinned,
  createdAt: announcements.createdAt,
  updatedAt: announcements.updatedAt,
  authorFname: users.fname,
  authorLname: users.lname,
  authorRole: users.role,
};

export const getAnnouncements = async (req, res) => {
  try {
    const rows = await db.select(ANNOUNCEMENT_WITH_AUTHOR_COLUMNS).from(announcements)
      .leftJoin(users, eq(announcements.authorId, users.id))
      .orderBy(desc(announcements.pinned), desc(announcements.createdAt));
    res.json({ announcements: toClient(rows.map(withAuthor)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createAnnouncement = async (req, res) => {
  try {
    const { title, content, pinned } = req.body;
    const [announcement] = await db.insert(announcements).values({
      authorId: req.user._id,
      title,
      content,
      pinned: pinned ?? false,
    }).returning();
    const [populated] = await db.select(ANNOUNCEMENT_WITH_AUTHOR_COLUMNS).from(announcements)
      .leftJoin(users, eq(announcements.authorId, users.id))
      .where(eq(announcements.id, announcement.id));
    res.status(201).json({ message: 'Announcement created', announcement: toClient(withAuthor(populated)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const updateAnnouncement = async (req, res) => {
  try {
    const [announcement] = await db.update(announcements).set(req.body).where(eq(announcements.id, req.params.id)).returning();
    if (!announcement) return res.status(404).json({ message: 'Not found' });
    const [populated] = await db.select(ANNOUNCEMENT_WITH_AUTHOR_COLUMNS).from(announcements)
      .leftJoin(users, eq(announcements.authorId, users.id))
      .where(eq(announcements.id, announcement.id));
    res.json({ message: 'Updated', announcement: toClient(withAuthor(populated)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const deleteAnnouncement = async (req, res) => {
  try {
    await db.delete(announcements).where(eq(announcements.id, req.params.id));
    res.json({ message: 'Deleted' });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
