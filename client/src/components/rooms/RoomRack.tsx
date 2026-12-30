import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { roomApi, Room } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useAuth } from '../../context/AuthContext';
import { ROOM_STATUS } from '../../lib/roomStatus';
import RoomBoard from './RoomBoard';
import RoomManager from './RoomManager';

type Tab = 'board' | 'manage';

/** Every room in one place: tonight's board for the whole desk, and, for administrators, adding, removing and re-statusing rooms. */
const RoomRack = () => {
  const isAdmin = useAuth().user?.role === 'Administrator';
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'manage' && isAdmin ? 'manage' : 'board';
  const setTab = (t: Tab) => setParams(t === 'board' ? {} : { tab: t }, { replace: true });

  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    roomApi.getAll().then(({ rooms }) => setRooms(rooms)).catch(reportError).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = [
    ['Total Rooms', rooms.length, 'text-gray-800 dark:text-white', 'border-l-gray-400 dark:border-l-gray-400'],
    ['Vacant', rooms.filter(r => r.roomStatus === 'Vacant').length, 'text-green-600 dark:text-green-400', ROOM_STATUS['Vacant'].bar],
    ['Occupied', rooms.filter(r => r.roomStatus === 'Occupied').length, 'text-blue-600 dark:text-blue-400', ROOM_STATUS['Occupied'].bar],
    ['Maintenance / OOO', rooms.filter(r => r.roomStatus === 'Maintenance' || r.roomStatus === 'Out Of Order').length, 'text-amber-600 dark:text-amber-400', ROOM_STATUS['Maintenance'].bar],
  ] as const;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {counts.map(([label, value, cls, bar]) => (
          <div key={label} className={`bg-white dark:bg-gray-800 rounded-lg shadow p-4 border-l-4 ${bar}`}>
            <p className="text-xs text-gray-600 dark:text-gray-400 uppercase tracking-wide">{label}</p>
            <p className={`text-2xl font-bold mt-1 ${cls}`}>{value}</p>
          </div>
        ))}
      </div>

      {isAdmin && (
        <div className="border-b dark:border-gray-700 flex gap-6" role="tablist">
          {([['board', 'Board'], ['manage', 'Manage']] as const).map(([id, text]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`pb-3 -mb-px text-sm font-medium border-b-2 ${tab === id ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400' : 'border-transparent text-gray-600 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}>
              {text}
            </button>
          ))}
        </div>
      )}

      {tab === 'manage'
        ? <RoomManager rooms={rooms} setRooms={setRooms} loading={loading} reload={load} />
        : <RoomBoard rooms={rooms} loading={loading} onRefresh={load} />}
    </div>
  );
};

export default RoomRack;
