import type { Room, RoomDetail } from '../services/api';

/** Rooms are numbered by level: 101–199 on level 1, 201–299 on level 2, and so on. */
export const floorOf = (roomNumber: number) => Math.max(1, Math.floor(roomNumber / 100));

export const floorLabel = (floor: number) => `Level ${floor}`;

export const roomTypeOf = (room: Room): RoomDetail | null =>
  typeof room.roomType === 'object' ? (room.roomType as RoomDetail) : null;

export const groupByFloor = (rooms: Room[]) => {
  const floors = new Map<number, Room[]>();
  for (const room of [...rooms].sort((a, b) => a.roomNumber - b.roomNumber)) {
    const f = floorOf(room.roomNumber);
    floors.set(f, [...(floors.get(f) ?? []), room]);
  }
  return [...floors.entries()].sort((a, b) => a[0] - b[0]);
};
