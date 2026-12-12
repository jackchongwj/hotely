import { getDb } from '../db/client.js';
import { sql } from 'drizzle-orm';

let connected = false;

const connectDB = async () => {
  if (connected) {
    console.log('Using existing database connection');
    return;
  }

  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    connected = true;
    console.log('Database connected successfully.');
  } catch (error) {
    console.error('Failed to connect to Postgres:', error);
    process.exit(1); // Exit process if the connection fails
  }
};

export const isConnected = () => connected;

export default connectDB;
