import { SkeletonForm, SkeletonRegion } from '../common/Skeleton';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircleIcon, CircleDashedIcon, PencilIcon, PlusIcon, SendIcon } from 'lucide-react';
import { emailApi, EmailStatus, EmailTemplate } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { toastSuccess, reportError } from '../../lib/toast';
import EmailTemplateEditor from './EmailTemplateEditor';

const PROVIDER = { resend: 'Resend', smtp: 'SMTP' } as const;
const FIELD = 'w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${on ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
    <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
  </button>
);

/** The hotel's business email: the sender guests see, and the wording of every email the system sends. */
const EmailConfirmations = () => {
  const { user } = useAuth();
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [templates, setTemplates] = useState<EmailTemplate[] | null>(null);
  const [starter, setStarter] = useState<EmailTemplate | null>(null);
  const [failed, setFailed] = useState(false);
  const [senderName, setSenderName] = useState('');
  const [senderAddress, setSenderAddress] = useState('');
  const [savingSender, setSavingSender] = useState(false);
  const [to, setTo] = useState(user?.email ?? '');
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<EmailTemplate | 'new' | null>(null);

  const loadTemplates = useCallback(() => emailApi.templates().then((r) => { setTemplates(r.templates); setStarter(r.starter); }).catch(() => setFailed(true)), []);
  useEffect(() => {
    emailApi.status().then((s) => { setStatus(s); setSenderName(s.sender.name); setSenderAddress(s.sender.address); }).catch(() => setFailed(true));
    loadTemplates();
  }, [loadTemplates]);

  const senderChanged = status && (senderName.trim() !== status.sender.name || senderAddress.trim() !== status.sender.address);

  const saveSender = async () => {
    setSavingSender(true);
    try {
      const next = await emailApi.saveSender(senderName.trim(), senderAddress.trim());
      setStatus(next); setSenderName(next.sender.name); setSenderAddress(next.sender.address);
      toastSuccess(next.sender.address ? 'Sender saved.' : 'Sender cleared. The server default is used.');
    } catch (err) { reportError(err); } finally { setSavingSender(false); }
  };

  const sendTest = async () => {
    setSending(true);
    try { toastSuccess((await emailApi.sendTest(to.trim())).message); } catch (err) { reportError(err); } finally { setSending(false); }
  };

  const toggle = async (t: EmailTemplate) => {
    try {
      await emailApi.save(t.key, { name: t.name, subject: t.subject, body: t.body, enabled: !t.enabled });
      toastSuccess(`${t.name} ${t.enabled ? 'switched off' : 'switched on'}.`);
      loadTemplates();
    } catch (err) { reportError(err); }
  };

  const shell = (children: React.ReactNode) => (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-6">
      <div className="flex items-start justify-between gap-3 border-b dark:border-gray-700 pb-3">
        <div>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white">Business Email</h3>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">The address guests get mail from, and what each email says.</p>
        </div>
        {status && (
          <span className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${status.connected ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
            {status.connected ? <CheckCircleIcon className="h-3 w-3" aria-hidden /> : <CircleDashedIcon className="h-3 w-3" aria-hidden />}
            {status.connected ? 'Connected' : 'Not connected'}
          </span>
        )}
      </div>
      {children}
    </div>
  );

  if (editing && starter) {
    return shell(<EmailTemplateEditor key={editing === 'new' ? 'new' : editing.key} template={editing === 'new' ? null : editing} starter={starter} onBack={() => setEditing(null)} onChanged={loadTemplates} />);
  }

  return shell(
    <>
      {failed && <p className="text-sm text-red-500">Could not load the email settings.</p>}
      {!status && !templates && !failed && <SkeletonRegion label="Loading email settings"><SkeletonForm fields={3} /></SkeletonRegion>}

      {status && (
        <section aria-labelledby="email-sender" className="space-y-3">
          <h4 id="email-sender" className="text-sm font-semibold text-gray-800 dark:text-white">Sender</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="email-sender-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Sender name</label>
              <input id="email-sender-name" value={senderName} maxLength={80} onChange={(e) => setSenderName(e.target.value)} placeholder="Hotely Reservations" className={FIELD} />
            </div>
            <div>
              <label htmlFor="email-sender-address" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Sender address</label>
              <input id="email-sender-address" type="email" value={senderAddress} onChange={(e) => setSenderAddress(e.target.value)} placeholder="reservations@your-hotel.com" className={FIELD} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-gray-600 dark:text-gray-400">
              {status.connected
                ? <>Guests see <strong className="text-gray-700 dark:text-gray-200">{status.from}</strong>, sent through {status.provider && PROVIDER[status.provider]}. The address must belong to a domain verified with {status.provider && PROVIDER[status.provider]}.</>
                : <>Not sending yet. Still to set on the server: <code className="font-mono">{status.missing.join(', ')}</code>. Keys are kept in the server's environment file and never shown here.</>}
            </p>
            <button type="button" onClick={saveSender} disabled={!senderChanged || savingSender} className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
              {savingSender ? 'Saving…' : 'Save sender'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-2 pt-1">
            <div className="flex-1 min-w-[14rem]">
              <label htmlFor="email-test-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Send a test email to</label>
              <input id="email-test-to" type="email" value={to} onChange={(e) => setTo(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (status.connected && to.trim() && !sending) sendTest(); } }}
                disabled={!status.connected} placeholder="you@example.com" className={`${FIELD} disabled:opacity-60`} />
            </div>
            <button type="button" onClick={sendTest} disabled={!status.connected || !to.trim() || sending}
              className="inline-flex items-center gap-2 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">
              <SendIcon className="h-4 w-4" aria-hidden />{sending ? 'Sending…' : 'Send test'}
            </button>
          </div>
        </section>
      )}

      {templates && (
        <section aria-labelledby="email-templates" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h4 id="email-templates" className="text-sm font-semibold text-gray-800 dark:text-white">Email templates</h4>
            <button type="button" onClick={() => setEditing('new')} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700">
              <PlusIcon className="h-4 w-4" aria-hidden />Add template
            </button>
          </div>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-md">
            {templates.map((t) => (
              <li key={t.key} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-800 dark:text-gray-100 flex items-center gap-2">
                    <span className="truncate">{t.name}</span>
                    {t.kind === 'custom' && <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">Custom</span>}
                    {t.customized && <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">Edited</span>}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-400 truncate">
                    {t.key === 'pay_link_reminder' && status ? (status.reminderHours > 0 ? `Once, ${status.reminderHours} hours before an unpaid link expires` : 'Reminders are switched off on the server') : t.when}
                  </p>
                </div>
                <Switch on={t.enabled} label={`Send ${t.name}`} onChange={() => toggle(t)} />
                <button type="button" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`} className="p-1.5 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><PencilIcon className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500 dark:text-gray-400">Times in emails use {status?.timeZone.replace('_', ' ')}. Mail to example addresses (such as the sample data) is skipped.</p>
        </section>
      )}
    </>
  );
};

export default EmailConfirmations;
