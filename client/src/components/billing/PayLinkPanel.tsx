import { useEffect, useState } from 'react';
import { LinkIcon, CopyIcon, XIcon } from 'lucide-react';
import { paymentApi, Invoice, PaymentLink } from '../../services/api';
import { toastSuccess, toastError, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const STATUS: Record<PaymentLink['status'], string> = {
  pending:   'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300',
  paid:      'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300',
  cancelled: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  expired:   'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300',
};

interface Props {
  invoice: Invoice;
  /** Called after a link is cancelled so the parent can refresh anything that depends on it. */
  onChange?: () => void;
}

/** The pay links sent for this invoice. New ones are made from the Process Payment page. */
const PayLinkPanel = ({ invoice, onChange }: Props) => {
  const { money } = useCurrency();
  const [links, setLinks] = useState<PaymentLink[]>([]);

  const reload = () => paymentApi.links(invoice._id).then(({ links }) => setLinks(links)).catch(reportError);
  useEffect(() => { reload(); }, [invoice._id, invoice.amountPaid]);

  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => toastSuccess('Link copied'), () => toastError('Could not copy'));
  const cancel = async (id: string) => {
    try { await paymentApi.cancelLink(id); reload(); onChange?.(); } catch (err) { toastError(err instanceof Error ? err.message : 'Could not cancel'); }
  };

  return (
    <div>
      <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-2">Pay links <span className="font-normal normal-case tracking-normal">(guest is away)</span></p>
      {links.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">No pay links yet.</p>}
      <ul className="space-y-2">
        {links.map(l => (
          <li key={l._id} className="flex items-center justify-between gap-3 text-sm bg-gray-50 dark:bg-gray-700/50 rounded-lg px-3 py-2">
            <div className="min-w-0">
              <p className="font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                <LinkIcon className="h-3.5 w-3.5 text-gray-500 dark:text-gray-400 shrink-0" aria-hidden />{money(l.amount, true)}{l.isDeposit && <span className="text-xs text-gray-500 dark:text-gray-400">deposit</span>}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{l.sentTo ? `Sent to ${l.sentTo} · ` : ''}until {new Date(l.expiresAt).toLocaleDateString('en-MY')}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS[l.status]}`}>{l.status}</span>
              {l.status === 'pending' && (
                <>
                  <button onClick={() => copy(l.payUrl)} aria-label="Copy link" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><CopyIcon className="h-4 w-4" /></button>
                  <button onClick={() => cancel(l._id)} aria-label="Cancel link" className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600"><XIcon className="h-4 w-4" /></button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default PayLinkPanel;
