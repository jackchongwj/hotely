import { Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SparklesIcon, WrenchIcon } from 'lucide-react';
import Housekeeping from '../housekeeping/Housekeeping';
import MaintenancePage from '../maintenance/MaintenancePage';

const TABS = [
  { key: 'tasks', label: 'Task board', icon: SparklesIcon },
  { key: 'tickets', label: 'Repair tickets', icon: WrenchIcon },
] as const;

type TabKey = (typeof TABS)[number]['key'];

// Housekeeping tasks and maintenance tickets both start and end with a room, so they share a page.
const RoomOperations = () => {
  const [params, setParams] = useSearchParams();
  const tab: TabKey = params.get('tab') === 'tickets' ? 'tickets' : 'tasks';

  return (
    <div className="space-y-6">
      <div className="flex border-b dark:border-gray-700" role="tablist">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setParams(key === 'tasks' ? {} : { tab: key }, { replace: true })}
            className={`flex items-center gap-1.5 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
              tab === key
                ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>
      <Suspense fallback={null}>
        {tab === 'tasks' ? <Housekeeping /> : <MaintenancePage />}
      </Suspense>
    </div>
  );
};

export default RoomOperations;
