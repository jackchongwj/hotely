import type { ReactNode } from 'react';
import { Room, RoomDetail, Reservation, Guest } from '../../services/api';
import { useCurrency } from '../../context/CurrencyContext';
import { ROOM_STATUS } from '../../lib/roomStatus';

type RoomStatus = Room['roomStatus'];

export const RoomStatusBadge = ({ status }: { status: RoomStatus }) => (
  <span className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full whitespace-nowrap ${ROOM_STATUS[status]?.badge ?? 'bg-gray-100 text-gray-700'}`}>{status}</span>
);

interface Props {
  room: Room;
  /** Top-right of the card, such as a delete button. */
  action?: ReactNode;
  /** Bottom of the card, such as a status select or a Book now link. */
  footer?: ReactNode;
}

/** A room as a card: number, status, type and price, who is in it, and a place for the page's own control. */
const RoomCard = ({ room, action, footer }: Props) => {
  const { money } = useCurrency();
  const type = typeof room.roomType === 'object' ? room.roomType as RoomDetail : null;
  const stay = typeof room.currentReservation === 'object' && room.currentReservation ? room.currentReservation as Reservation : null;
  const guest = stay && typeof stay.customerId === 'object' ? stay.customerId as Guest : null;
  const note = !guest ? ROOM_STATUS[room.roomStatus]?.note : undefined;

  return (
    <div className={`flex flex-col gap-2 p-3 border border-l-4 border-gray-200 dark:border-gray-700 rounded-r-lg rounded-bl-lg bg-white/60 dark:bg-gray-800/50 backdrop-blur-sm ${ROOM_STATUS[room.roomStatus]?.tint ?? ''} ${ROOM_STATUS[room.roomStatus]?.bar ?? 'border-l-gray-400'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xl font-bold leading-none text-gray-800 dark:text-white" aria-label={`Room ${room.roomNumber}`}>{room.roomNumber}</p>
          <div className="flex items-center gap-1 mt-1">
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${ROOM_STATUS[room.roomStatus]?.dot ?? 'bg-gray-400'}`} />
            <span className="text-xs text-gray-600 dark:text-gray-400">{room.roomStatus}</span>
          </div>
        </div>
        {action}
      </div>

      <div className="min-w-0">
        <p className="text-xs font-medium text-gray-700 dark:text-gray-300 truncate">{type?.name ?? '—'}</p>
        {type && type.price > 0 && <p className="text-xs text-gray-600 dark:text-gray-400">{money(type.price)}/night</p>}
      </div>

      {guest && (
        <div className="bg-blue-50 dark:bg-blue-900/20 rounded px-2 py-1">
          <p className="text-xs font-medium text-blue-800 dark:text-blue-300 truncate">{guest.firstName} {guest.lastName}</p>
          {stay?.departureDate && <p className="text-xs text-blue-600 dark:text-blue-400">Until {new Date(stay.departureDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>}
        </div>
      )}
      {note && (
        <div className="bg-amber-50 dark:bg-amber-900/20 rounded px-2 py-1">
          <p className="text-xs text-amber-700 dark:text-amber-300">{note}</p>
        </div>
      )}

      {footer && <div className="mt-auto pt-1">{footer}</div>}
    </div>
  );
};

export default RoomCard;
