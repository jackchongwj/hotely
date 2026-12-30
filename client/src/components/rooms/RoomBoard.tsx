import { useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import { Room, RoomDetail } from '../../services/api';
import RoomCard from '../common/RoomCard';
import { ROOM_GRID, ROOM_STATUS } from '../../lib/roomStatus';
import { SkeletonRoomCards } from '../common/Skeleton';
import { floorLabel, floorOf } from '../../lib/rooms';
import EmptyState from '../common/EmptyState';

/** Every room as a card: its status and who is in it tonight. Read-only; rooms are edited on the Manage tab. */
const RoomBoard = ({ rooms, loading, onRefresh }: { rooms: Room[]; loading: boolean; onRefresh: () => void }) => {
  const [groupBy, setGroupBy] = useState<'floor' | 'type'>('floor');

  const typeNameOf = (room: Room) => (typeof room.roomType === 'object' ? (room.roomType as RoomDetail).name : 'Unknown');

  // Sections are either levels (numeric order) or room types (alphabetical).
  const sections: { key: string; title: string; rooms: Room[] }[] = [];
  for (const room of [...rooms].sort((a, b) => a.roomNumber - b.roomNumber)) {
    const key = groupBy === 'floor' ? String(floorOf(room.roomNumber)) : typeNameOf(room);
    const found = sections.find(sec => sec.key === key);
    if (found) found.rooms.push(room);
    else sections.push({ key, title: groupBy === 'floor' ? floorLabel(Number(key)) : key, rooms: [room] });
  }
  sections.sort((a, b) => (groupBy === 'floor' ? Number(a.key) - Number(b.key) : a.key.localeCompare(b.key)));

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex items-center justify-between">
          <h2 className="text-lg font-medium text-gray-800 dark:text-white">Rooms tonight</h2>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-gray-300 dark:border-gray-600 overflow-hidden text-sm" role="group" aria-label="Group rooms by">
              {([['floor', 'By floor'], ['type', 'By room type']] as const).map(([key, label]) => (
                <button key={key} onClick={() => setGroupBy(key)} aria-pressed={groupBy === key}
                  className={`px-3 py-1.5 ${groupBy === key ? 'bg-blue-600 text-white' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'}`}>
                  {label}
                </button>
              ))}
            </div>
            <button onClick={onRefresh} aria-label="Refresh" className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700">
              <RefreshCwIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="px-6 py-2 flex flex-wrap gap-4 text-xs text-gray-600 dark:text-gray-400 border-b dark:border-gray-700">
          {(['Vacant', 'Occupied', 'Maintenance', 'Out Of Order'] as const).map(s => (
            <span key={s} className="flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full ${ROOM_STATUS[s].dot}`} />
              {s}
            </span>
          ))}
        </div>

        {loading ? (
          <div className="p-6"><SkeletonRoomCards n={12} /></div>
        ) : rooms.length === 0 ? (
          <EmptyState message="No rooms configured." sub="Add rooms on the Manage tab." />
        ) : (
          <div className="p-6 space-y-8">
            {sections.map(({ key, title, rooms: sectionRooms }) => (
              <div key={key}>
                <h3 className="text-sm font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wide mb-3">
                  {title} <span className="font-normal text-gray-500 dark:text-gray-400">({sectionRooms.length})</span>
                </h3>
                <div className={ROOM_GRID}>
                  {sectionRooms.map(room => <RoomCard key={room._id} room={room} />)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default RoomBoard;
