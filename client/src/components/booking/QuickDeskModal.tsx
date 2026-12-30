import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { useEffect, useMemo, useState } from 'react';
import { LogInIcon, LogOutIcon, SearchIcon, XIcon } from 'lucide-react';
import { reservationApi, type Guest, type Reservation, type RoomDetail, type Room } from '../../services/api';
import { reportError } from '../../lib/toast';
import EmptyState from '../common/EmptyState';

interface Props {
  mode: 'check-in' | 'check-out';
  /** Bump to reload after the parent changes a reservation. */
  version: number;
  onClose: () => void;
  onCheckIn: (r: Reservation) => void;
  onCheckOut: (r: Reservation) => void;
}

const asGuest = (r: Reservation) => (typeof r.customerId === 'object' ? (r.customerId as Guest) : null);
const typeName = (r: Reservation) => (typeof r.roomType === 'object' ? (r.roomType as RoomDetail).name : '—');
const roomNumber = (r: Reservation) => (r.room && typeof r.room === 'object' ? (r.room as Room).roomNumber : null);
const fmt = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// Desk shortcut: the people due to arrive or leave, with the action one click away.
const QuickDeskModal = ({ mode, version, onClose, onCheckIn, onCheckOut }: Props) => {
  const [items, setItems] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const checkingIn = mode === 'check-in';

  useEffect(() => {
    setLoading(true);
    reservationApi.getAll(1, 200)
      .then(({ reservations }) => setItems(reservations))
      .catch(reportError)
      .finally(() => setLoading(false));
  }, [version]);

  const rows = useMemo(() => {
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    const due = items.filter((r) => checkingIn
      ? !r.checkedIn && !r.cancelled && new Date(r.arrivalDate) <= endOfToday
      : r.checkedIn && !r.checkedOut);
    const q = query.trim().toLowerCase();
    const matched = q
      ? due.filter((r) => `${asGuest(r)?.firstName ?? ''} ${asGuest(r)?.lastName ?? ''} ${r.reservationId}`.toLowerCase().includes(q))
      : due;
    const key = (r: Reservation) => new Date(checkingIn ? r.arrivalDate : r.departureDate).getTime();
    return [...matched].sort((a, b) => key(a) - key(b));
  }, [items, query, checkingIn]);

  const Icon = checkingIn ? LogInIcon : LogOutIcon;

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={checkingIn ? 'Quick check-in' : 'Quick check-out'}>
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b dark:border-gray-700">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
            <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            {checkingIn ? 'Quick check-in' : 'Quick check-out'}
            <span className="text-sm font-normal text-gray-600 dark:text-gray-400">{rows.length} {checkingIn ? 'due today or overdue' : 'in house'}</span>
          </h2>
          <button onClick={onClose} aria-label="Close" className="p-1 rounded text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>
        <div className="px-5 pt-4">
          <div className="relative">
            <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500 dark:text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by guest or reservation ID…"
              className="pl-9 block w-full border border-gray-300 dark:border-gray-600 rounded-md sm:text-sm bg-white dark:bg-gray-700 dark:text-white py-2"
            />
          </div>
        </div>
        <div className="p-5 overflow-y-auto">
          {loading ? (
            <SkeletonRegion label="Loading guests"><SkeletonList n={4} /></SkeletonRegion>
          ) : rows.length === 0 ? (
            <EmptyState message={checkingIn ? 'No arrivals waiting.' : 'Nobody is checked in.'} sub={query ? 'Try a different search.' : undefined} />
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {rows.map((r) => {
                const g = asGuest(r);
                const room = roomNumber(r);
                return (
                  <li key={r._id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{g ? `${g.firstName} ${g.lastName}` : r.reservationId}</p>
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        {r.reservationId} · {typeName(r)}{room ? ` · Room ${room}` : ''} · {fmt(r.arrivalDate)} → {fmt(r.departureDate)}
                      </p>
                    </div>
                    <button
                      onClick={() => (checkingIn ? onCheckIn(r) : onCheckOut(r))}
                      className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <Icon className="w-4 h-4" />{checkingIn ? 'Check in' : 'Check out'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default QuickDeskModal;
