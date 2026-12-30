import { useEffect, useState } from 'react';
import { MailIcon } from 'lucide-react';
import { emailApi } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';

/** Lets staff send one of the hotel's own email templates to the guest of a reservation. Shows nothing until a template exists. */
const EmailGuest = ({ reservationId, email }: { reservationId: string; email?: string }) => {
  const [options, setOptions] = useState<{ key: string; name: string }[]>([]);
  const [key, setKey] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => { emailApi.sendable().then((t) => { setOptions(t); setKey(t[0]?.key ?? ''); }).catch(() => setOptions([])); }, []);

  if (options.length === 0) return null;

  const send = async () => {
    setSending(true);
    try { toastSuccess((await emailApi.sendToGuest(reservationId, key)).message); } catch (err) { reportError(err); } finally { setSending(false); }
  };

  return (
    <div className="mt-4 pt-4 border-t dark:border-gray-700">
      <label htmlFor="email-guest" className="block text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-1.5">Email the guest</label>
      <div className="flex gap-2">
        <select id="email-guest" value={key} onChange={(e) => setKey(e.target.value)} className="flex-1 min-w-0 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 px-2 text-sm">
          {options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
        </select>
        <button type="button" onClick={send} disabled={sending || !email} title={email ? undefined : 'This guest has no email address'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
          <MailIcon className="h-4 w-4" aria-hidden />{sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {email && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Goes to {email}</p>}
    </div>
  );
};

export default EmailGuest;
