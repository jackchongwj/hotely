import { useEffect, useState } from 'react';
import { CheckCircleIcon, CircleDashedIcon, CopyIcon } from 'lucide-react';
import { paymentApi, GatewayInfo } from '../../services/api';
import { toastSuccess, toastError } from '../../lib/toast';

/** Which online payment gateways are connected, and what to set on the server to connect the rest. */
const PaymentGateways = () => {
  const [gateways, setGateways] = useState<GatewayInfo[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { paymentApi.gateways().then(({ providers }) => setGateways(providers)).catch(() => setFailed(true)); }, []);

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toastSuccess('Copied'), () => toastError('Could not copy'));

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-4">
      <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Online Payments</h3>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Guests can pay an emailed link through any connected gateway. Add each gateway's keys to the server's environment file and restart it; the keys are never shown here.
      </p>

      {failed && <p className="text-sm text-red-500">Could not load the gateway status.</p>}
      {!gateways && !failed && <p className="text-sm text-gray-400">Loading…</p>}

      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {gateways?.map(g => (
          <li key={g.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100">{g.label}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">{g.description}</p>
              </div>
              <span className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${g.configured ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
                {g.configured ? <CheckCircleIcon className="h-3 w-3" aria-hidden /> : <CircleDashedIcon className="h-3 w-3" aria-hidden />}
                {g.configured ? 'Connected' : 'Not connected'}
              </span>
            </div>

            {!g.configured && g.missing.length > 0 && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">Still to set on the server: <code className="font-mono">{g.missing.join(', ')}</code></p>
            )}

            {g.webhookUrl && (
              <div className="mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <span className="shrink-0">Webhook address to give {g.label.split(' (')[0]}:</span>
                <code className="min-w-0 truncate rounded bg-gray-50 dark:bg-gray-900 px-1.5 py-0.5 font-mono text-gray-700 dark:text-gray-300">{g.webhookUrl}</code>
                <button type="button" onClick={() => copy(g.webhookUrl!)} aria-label={`Copy the ${g.label.split(' (')[0]} webhook address`} className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><CopyIcon className="h-3.5 w-3.5" /></button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default PaymentGateways;
