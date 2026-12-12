import bcrypt from 'bcrypt';
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

export const getStaffList = async (req, res) => {
  try {
    const staff = await db.select({ id: users.id, fname: users.fname, lname: users.lname, role: users.role }).from(users);
    res.status(200).json({ staff: toClient(staff) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const PUBLIC_USER_COLUMNS = {
  id: users.id,
  fname: users.fname,
  lname: users.lname,
  email: users.email,
  role: users.role,
  loginAttempts: users.loginAttempts,
  lockUntil: users.lockUntil,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

export const getAllUsers = async (req, res) => {
  try {
    const rows = await db.select(PUBLIC_USER_COLUMNS).from(users);
    res.status(200).json({ users: toClient(rows) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const createUser = async (req, res) => {
  try {
    const { fname, lname, email, password, role } = req.body;
    const [existing] = await db.select().from(users).where(eq(users.email, email));
    if (existing) return res.status(409).json({ error: 'Email already in use' });
    const hashed = await bcrypt.hash(password, 10);
    const [user] = await db.insert(users).values({ fname, lname, email, password: hashed, role }).returning();
    res.status(201).json({
      message: 'User created successfully',
      user: toClient({ id: user.id, fname: user.fname, lname: user.lname, email: user.email, role: user.role }),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const getUser = async (req, res) => {
  try {
    const [user] = await db.select(PUBLIC_USER_COLUMNS).from(users).where(eq(users.id, req.params.id));
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.status(200).json({ user: toClient(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const updateUser = async (req, res) => {
  try {
    const { fname, lname, email, role, password } = req.body;
    const updates = { fname, lname, email, role };
    if (password) updates.password = await bcrypt.hash(password, 10);
    const [user] = await db.update(users).set(updates).where(eq(users.id, req.params.id)).returning();
    if (!user) return res.status(404).json({ error: 'User not found' });
    delete user.password;
    res.status(200).json({ message: 'User updated successfully', user: toClient(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const deleteUser = async (req, res) => {
  try {
    const [user] = await db.delete(users).where(eq(users.id, req.params.id)).returning();
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.status(200).json({ message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
