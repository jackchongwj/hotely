import { confirm as confirmDialog } from '../../lib/confirm';
import { SkeletonRoomCards } from '../common/Skeleton';
import RoomCard from '../common/RoomCard';
import { ROOM_GRID } from '../../lib/roomStatus';
import useEscapeKey from '../../hooks/useEscapeKey';
import React, { useState } from 'react';
import { SearchIcon, PlusIcon, FilterIcon, TrashIcon, XIcon } from 'lucide-react';
import { roomApi, Room, RoomDetail } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import EmptyState from '../common/EmptyState';

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

const STATUSES = ['Vacant', 'Occupied', 'Maintenance', 'Out Of Order'] as const;

interface Props { rooms: Room[]; setRooms: React.Dispatch<React.SetStateAction<Room[]>>; loading: boolean; reload: () => void }

/** Add, delete and change the status of rooms (administrators). */
const RoomManager = ({ rooms, setRooms, loading, reload }: Props) => {
  const { money } = useCurrency();
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showAddModal, setShowAddModal] = useState(false);
  useEscapeKey(showAddModal, () => setShowAddModal(false));
  const [roomTypes, setRoomTypes] = useState<RoomDetail[]>([]);
  const [addForm, setAddForm] = useState({ roomNumber: '', roomType: '' });
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addError, setAddError] = useState('');

  const openAddModal = async () => {
    setAddForm({ roomNumber: '', roomType: '' });
    setAddError('');
    setShowAddModal(true);
    if (roomTypes.length === 0) {
      const { roomDetails } = await roomApi.getTypes().catch(() => ({ roomDetails: [] }));
      setRoomTypes(roomDetails);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddSubmitting(true);
    setAddError('');
    try {
      await roomApi.create({ roomNumber: Number(addForm.roomNumber), roomType: addForm.roomType });
      setShowAddModal(false);
      reload();
    } catch (err: any) {
      setAddError(err.message ?? 'Failed to add room');
    } finally {
      setAddSubmitting(false);
    }
  };

  const handleStatusUpdate = async (id: string, status: Room['roomStatus']) => {
    try {
      await roomApi.update(id, { roomStatus: status });
    } catch (err) {
      return reportError(err);
    }
    setRooms(rs => rs.map(r => r._id === id ? { ...r, roomStatus: status } : r));
  };

  const handleDelete = async (id: string, num: number) => {
    if (!(await confirmDialog(`Delete room ${num}? This cannot be undone.`))) return;
    try {
      await roomApi.delete(id);
    } catch (err) {
      return reportError(err);
    }
    setRooms(rs => rs.filter(r => r._id !== id));
  };

  const filtered = rooms.filter(r => {
    const type = typeof r.roomType === 'object' ? (r.roomType as RoomDetail).name : '';
    if (filter !== 'all' && r.roomStatus !== filter) return false;
    if (searchQuery && !String(r.roomNumber).includes(searchQuery) && !type.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-medium text-gray-800 dark:text-gray-200">Manage rooms</h2>
            <span className="text-sm text-gray-600 dark:text-gray-400">{rooms.length} rooms</span>
          </div>
          <button onClick={openAddModal}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md">
            <PlusIcon className="w-4 h-4" />Add Room
          </button>
        </div>

        <div className="p-6">
          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <div className="relative flex-1">
              <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500 dark:text-gray-400" />
              <input type="text" className="pl-9 block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 text-sm"
                placeholder="Search by number or type…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <div className="relative">
              <FilterIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500 dark:text-gray-400" />
              <select className="pl-9 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 text-sm pr-3"
                value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="all">All Statuses</option>
                {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          {loading ? (
            <SkeletonRoomCards n={12} />
          ) : (
            <div className={ROOM_GRID}>
              {filtered.map(room => (
                <RoomCard key={room._id} room={room}
                  action={
                    <button onClick={() => handleDelete(room._id, room.roomNumber)} aria-label={`Delete room ${room.roomNumber}`}
                      className="text-gray-300 hover:text-red-500 dark:text-gray-600 dark:hover:text-red-400 transition-colors p-0.5">
                      <TrashIcon className="w-3.5 h-3.5" />
                    </button>
                  }
                  footer={
                    <select aria-label={`Status of room ${room.roomNumber}`}
                      className="block w-full border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded text-xs py-1 px-1.5"
                      value={room.roomStatus}
                      onChange={e => handleStatusUpdate(room._id, e.target.value as Room['roomStatus'])}>
                      {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  } />
              ))}
              {filtered.length === 0 && (
                <div className="col-span-full"><EmptyState message="No rooms match your filters." sub="Clear a filter to see more rooms." /></div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add Room Modal */}
      {showAddModal && (
        <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-sm p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-medium text-gray-800 dark:text-white">Add Room</h3>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <XIcon className="w-5 h-5" />
              </button>
            </div>
            {addError && <p className="mb-3 text-sm text-red-500">{addError}</p>}
            <form onSubmit={handleAdd} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Room Number</label>
                <input
                  type="number" min={1} className={inputCls} required
                  value={addForm.roomNumber}
                  onChange={e => setAddForm(f => ({ ...f, roomNumber: e.target.value }))}
                  placeholder="e.g. 101"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Room Type</label>
                <select
                  className={inputCls} required
                  value={addForm.roomType}
                  onChange={e => setAddForm(f => ({ ...f, roomType: e.target.value }))}>
                  <option value="">Select type…</option>
                  {roomTypes.map(rt => (
                    <option key={rt._id} value={rt._id}>{rt.name} ({money(rt.price)}/night)</option>
                  ))}
                </select>
                {roomTypes.length === 0 && (
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">No room types found. Add types in Settings → Room Types first.</p>
                )}
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">
                  Cancel
                </button>
                <button type="submit" disabled={addSubmitting || roomTypes.length === 0}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
                  {addSubmitting ? 'Adding…' : 'Add Room'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default RoomManager;
