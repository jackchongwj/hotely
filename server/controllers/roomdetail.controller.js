import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { roomDetails } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

// Create a new room detail
export const createRoomDetail = async (req, res) => {
  try {
    const { name, description, price } = req.body;
    const [roomDetail] = await db.insert(roomDetails).values({ name, description, price }).returning();
    res.status(201).json({ message: 'Room detail created successfully', roomDetail: toClient(roomDetail) });
  } catch (error) {
    console.error('Error creating room detail:', error);
    res.status(400).json({ message: 'Failed to create room detail' });
  }
};

// Get all room details
export const getAllRoomDetails = async (req, res) => {
  try {
    const rows = await db.select().from(roomDetails);
    res.status(200).json({ roomDetails: toClient(rows) });
  } catch (error) {
    console.error('Error fetching room details:', error);
    res.status(500).json({ message: 'Failed to fetch room details' });
  }
};

// Update a room detail
export const updateRoomDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, price } = req.body;
    const [updatedRoomDetail] = await db.update(roomDetails).set({ name, description, price }).where(eq(roomDetails.id, id)).returning();
    if (!updatedRoomDetail) {
      return res.status(404).json({ message: 'Room detail not found' });
    }
    res.status(200).json({ message: 'Room detail updated successfully', roomDetail: toClient(updatedRoomDetail) });
  } catch (error) {
    console.error('Error updating room detail:', error);
    res.status(400).json({ message: 'Failed to update room detail' });
  }
};

// Delete a room detail
export const deleteRoomDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const [deletedRoomDetail] = await db.delete(roomDetails).where(eq(roomDetails.id, id)).returning();
    if (!deletedRoomDetail) {
      return res.status(404).json({ message: 'Room detail not found' });
    }
    res.status(200).json({ message: 'Room detail deleted successfully' });
  } catch (error) {
    console.error('Error deleting room detail:', error);
    res.status(400).json({ message: 'Failed to delete room detail' });
  }
};
