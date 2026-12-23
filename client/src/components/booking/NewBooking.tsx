import { useSearchParams } from 'react-router-dom';
import { CalendarPlusIcon, FootprintsIcon } from 'lucide-react';
import BookingForm from './BookingForm';
import WalkIn from './WalkIn';

const MODES = [
  { key: 'reserve', label: 'Advance booking', hint: 'Reserve a room for future dates', Icon: CalendarPlusIcon },
  { key: 'walk-in', label: 'Walk-in', hint: 'Book and check in right now', Icon: FootprintsIcon },
] as const;

// One place to start any stay. "Book now" on Room Availability still lands here with the room in the URL,
// and the old /booking/walk-in address opens the walk-in tab.
const NewBooking = () => {
  const [params, setParams] = useSearchParams();
  const mode = params.get('mode') === 'walk-in' ? 'walk-in' : 'reserve';

  const choose = (key: (typeof MODES)[number]['key']) => {
    const next = new URLSearchParams(params);
    if (key === 'walk-in') next.set('mode', 'walk-in'); else next.delete('mode');
    // A room picked on Room Availability belongs to an advance booking, not to a walk-in.
    if (key === 'walk-in') { next.delete('room'); next.delete('roomNumber'); next.delete('roomType'); }
    setParams(next, { replace: true });
  };

  return (
    <div className={`mx-auto space-y-4 ${mode === 'walk-in' ? 'max-w-2xl' : 'max-w-4xl'}`}>
      <div role="tablist" aria-label="Type of booking" className="grid grid-cols-2 gap-2 bg-white dark:bg-gray-800 rounded-lg shadow p-2">
        {MODES.map(({ key, label, hint, Icon }) => {
          const on = mode === key;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={on}
              onClick={() => choose(key)}
              className={`flex items-center gap-3 px-4 py-3 rounded-md text-left transition-colors ${
                on ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{label}</span>
                <span className={`block text-xs truncate ${on ? 'text-blue-600/80 dark:text-blue-300/80' : 'text-gray-400 dark:text-gray-500'}`}>{hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" key={mode}>
        {mode === 'walk-in' ? <WalkIn /> : <BookingForm />}
      </div>
    </div>
  );
};

export default NewBooking;
