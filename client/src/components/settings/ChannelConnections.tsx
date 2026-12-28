import { useEffect, useState } from 'react';
import { CheckCircleIcon, CircleDashedIcon, CopyIcon } from 'lucide-react';
import { channelApi, ChannelOverview } from '../../services/api';
import { toastSuccess, toastError } from '../../lib/toast';

/** Booking.com and Agoda: whether each is linked, what is left to set up, and the bookings that have come in. */
const ChannelConnections = () => {
  const [data, setData] = useState<ChannelOverview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { channelApi.overview().then(setData).catch(() => setFailed(true)); }, []);

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toastSuccess('Copied'), () => toastError('Could not copy'));

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-4">
      <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Booking Platforms</h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Once a platform is linked, its bookings arrive here by themselves: the guest, the reservation and the invoice are created, and what the platform
        collected is recorded as owed to the hotel. Set the hotel's ID on each platform and a shared secret in the server's environment file, then restart it.
        Neither is shown here.
      </p>

      {failed && <p className="text-sm text-red-500">Could not load the platform status.</p>}
      {!data && !failed && <p className="text-sm text-gray-400">Loading…</p>}

      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {data?.platforms.map(p => (
          <li key={p.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100">{p.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {p.connected
                    ? `${p.imported} imported${p.needsAttention ? `, ${p.needsAttention} need attention` : ''}${p.lastReceivedAt ? `. Last activity ${new Date(p.lastReceivedAt).toLocaleString('en-MY')}` : '. Nothing received yet'}`
                    : 'Bookings made on the platform are recorded here automatically once it is linked.'}
                </p>
              </div>
              <span className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${p.connected ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
                {p.connected ? <CheckCircleIcon className="h-3 w-3" aria-hidden /> : <CircleDashedIcon className="h-3 w-3" aria-hidden />}
                {p.connected ? 'Connected' : 'Not connected'}
              </span>
            </div>

            {!p.connected && p.missing.length > 0 && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">Still to set on the server: <code className="font-mono">{p.missing.join(', ')}</code></p>
            )}

            <div className="mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <span className="shrink-0">Address {p.name} (or its channel manager) sends bookings to:</span>
              <code className="min-w-0 truncate rounded bg-gray-50 dark:bg-gray-900 px-1.5 py-0.5 font-mono text-gray-700 dark:text-gray-300">{p.bookingsUrl}</code>
              <button type="button" onClick={() => copy(p.bookingsUrl)} aria-label={`Copy the ${p.name} bookings address`} className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><CopyIcon className="h-3.5 w-3.5" /></button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ChannelConnections;
