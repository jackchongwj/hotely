import { CheckCircleIcon, CircleDashedIcon, CopyIcon, XIcon } from 'lucide-react';
import useEscapeKey from '../../hooks/useEscapeKey';
import { toastSuccess, toastError } from '../../lib/toast';

export interface SetupInfo {
  title: string;
  connected: boolean;
  intro: string;
  /** Environment variable names the server needs, and which of them are still unset. Values are never shown. */
  envNames: string[];
  missing: string[];
  address?: { label: string; value: string };
  steps: string[];
}

const copy = (text: string, done = 'Copied') => navigator.clipboard?.writeText(text).then(() => toastSuccess(done), () => toastError('Could not copy'));

/** A guided setup for one connection. It lists what the server needs and what is still missing; keys are typed into the server's environment file, never here. */
const SetupPanel = ({ info, onClose }: { info: SetupInfo; onClose: () => void }) => {
  useEscapeKey(true, onClose);
  const { address } = info;
  const stillMissing = new Set(info.missing);
  const template = info.envNames.map((n) => `${n}=`).join('\n');

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={`Set up ${info.title}`} className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto scrollbar-hide">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-gray-100">Set up {info.title}</h3>
            <span className={`mt-1 inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${info.connected ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
              {info.connected ? <CheckCircleIcon className="h-3 w-3" aria-hidden /> : <CircleDashedIcon className="h-3 w-3" aria-hidden />}
              {info.connected ? 'Connected' : 'Not connected'}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="h-5 w-5" /></button>
        </div>

        <p className="text-sm text-gray-600 dark:text-gray-300">{info.intro}</p>

        <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">Server settings</h4>
        <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-700 rounded-md border border-gray-200 dark:border-gray-700">
          {info.envNames.map((name) => (
            <li key={name} className="flex items-center justify-between gap-3 px-3 py-2">
              <code className="min-w-0 truncate font-mono text-xs text-gray-800 dark:text-gray-200">{name}</code>
              {stillMissing.has(name)
                ? <span className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-400">Not set</span>
                : <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-green-700 dark:text-green-400"><CheckCircleIcon className="h-3 w-3" aria-hidden />Set</span>}
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => copy(template, 'Setting names copied')} className="mt-2 inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline">
          <CopyIcon className="h-3 w-3" aria-hidden />Copy the names to paste into the environment file
        </button>

        {address && (
          <>
            <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">{address.label}</h4>
            <div className="mt-2 flex items-center gap-2 rounded-md bg-gray-50 dark:bg-gray-900 px-3 py-2">
              <code className="min-w-0 flex-1 break-all font-mono text-xs text-gray-700 dark:text-gray-300">{address.value}</code>
              <button type="button" onClick={() => copy(address.value)} aria-label={`Copy ${address.label.toLowerCase()}`} className="shrink-0 p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><CopyIcon className="h-4 w-4" /></button>
            </div>
          </>
        )}

        <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">Steps</h4>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-gray-700 dark:text-gray-300">
          {info.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>

        <p className="mt-5 text-xs text-gray-600 dark:text-gray-400">Keys and secrets are never entered, stored or shown in Hotely. They live only in the server's environment file.</p>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Close</button>
        </div>
      </div>
    </div>
  );
};

export default SetupPanel;
