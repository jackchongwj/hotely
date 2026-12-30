import { Bone, SkeletonParagraph, SkeletonRegion } from '../common/Skeleton';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircleIcon, ClockIcon, CreditCardIcon, LandmarkIcon, LockIcon } from 'lucide-react';
import { PayPage as PayPageData, publicPayApi } from '../../services/api';

const money = (symbol: string, n: number) => `${symbol}${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const GATEWAY_ICON: Record<string, React.ElementType> = { billplz: LandmarkIcon, stripe: CreditCardIcon };

const Shell = ({ hotel, children }: { hotel?: string; children: React.ReactNode }) => (
  <main className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-start sm:items-center justify-center p-4">
    <div className="w-full max-w-md">
      <p className="text-center text-sm font-semibold tracking-wide text-gray-600 dark:text-gray-400 mb-4">{hotel ?? ' '}</p>
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-100 dark:border-gray-700 p-6">{children}</div>
      <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-gray-500 dark:text-gray-400"><LockIcon className="h-3 w-3" aria-hidden />Payments are handled by the gateway you choose. The hotel never sees your card details.</p>
    </div>
  </main>
);

const Notice = ({ icon: Icon, tone, title, children }: { icon: React.ElementType; tone: string; title: string; children?: React.ReactNode }) => (
  <div className="text-center py-4">
    <Icon className={`h-10 w-10 mx-auto mb-3 ${tone}`} aria-hidden />
    <h1 className="text-lg font-semibold text-gray-800 dark:text-white">{title}</h1>
    {children && <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{children}</p>}
  </div>
);

/** The page a guest lands on from the emailed link. No sign-in; the unguessable address is the key. */
const PayPage = () => {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returning = params.get('return') === '1';
  const testRef = params.get('sandbox');

  const [data, setData] = useState<PayPageData | null>(null);
  const [missing, setMissing] = useState(false);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const polls = useRef(0);

  const load = useCallback(() => publicPayApi.get(token)
    .then((page) => { setData(page); setChoice((current) => current || page.providers[0]?.id || ''); })
    .catch(() => setMissing(true)), [token]);

  useEffect(() => { load(); }, [load]);

  // Coming back from a gateway, the confirmation can arrive a few seconds after the guest does.
  useEffect(() => {
    if (!returning || data?.link.status !== 'pending' || polls.current >= 20) return;
    const timer = setTimeout(() => { polls.current += 1; load(); }, 3000);
    return () => clearTimeout(timer);
  }, [returning, data, load]);

  const pay = async () => {
    setBusy(true); setError('');
    try {
      const { url } = await publicPayApi.checkout(token, choice);
      // The test gateway sends the guest straight back to this page, so keep that in-app; real gateways are other sites.
      const target = new URL(url, window.location.href);
      if (target.origin === window.location.origin) { navigate(`${target.pathname}${target.search}`); setBusy(false); } else window.location.assign(url);
    } catch (err: any) {
      setError(err.message ?? 'Could not start the payment.');
      setBusy(false);
    }
  };

  const finishTestPayment = async () => {
    if (!testRef) return;
    setBusy(true); setError('');
    try { await publicPayApi.completeTest(token, testRef); await load(); } catch (err: any) { setError(err.message ?? 'Test payment failed.'); } finally { setBusy(false); }
  };

  if (missing) return <Shell><Notice icon={ClockIcon} tone="text-gray-500 dark:text-gray-400" title="Link not found">Check that you copied the whole address from the email, or ask the hotel to send a new one.</Notice></Shell>;
  if (!data) return <Shell><SkeletonRegion label="Loading your invoice" className="py-6 space-y-5"><Bone className="h-6 w-1/2" /><SkeletonParagraph lines={2} /><Bone className="h-24 w-full" /><Bone className="h-11 w-full" /></SkeletonRegion></Shell>;

  const { link, invoice, hotel, guestFirstName, providers } = data;
  const amount = money(hotel.currencySymbol, link.amount);

  if (link.status === 'paid') return <Shell hotel={hotel.name}><Notice icon={CheckCircleIcon} tone="text-green-500" title="Payment received">Thank you{guestFirstName ? `, ${guestFirstName}` : ''}. {amount} has been paid towards invoice {invoice.invoiceNumber}. A receipt is on its way to your email.</Notice></Shell>;
  if (link.status === 'cancelled') return <Shell hotel={hotel.name}><Notice icon={ClockIcon} tone="text-gray-500 dark:text-gray-400" title="This link was cancelled">Please contact the hotel if you still need to pay.</Notice></Shell>;
  if (link.status === 'expired') return <Shell hotel={hotel.name}><Notice icon={ClockIcon} tone="text-amber-500" title="This link has expired">Ask the hotel to send you a new payment link.</Notice></Shell>;

  return (
    <Shell hotel={hotel.name}>
      <h1 className="text-lg font-semibold text-gray-800 dark:text-white">{guestFirstName ? `Hi ${guestFirstName}, ` : ''}pay invoice {invoice.invoiceNumber}</h1>
      <p className="mt-3 text-3xl font-bold text-gray-900 dark:text-white tabular-nums">{amount}</p>
      {link.amount < invoice.balance && <p className="text-xs text-gray-600 dark:text-gray-400">Part of the {money(hotel.currencySymbol, invoice.balance)} balance.</p>}

      {returning && <p role="status" className="mt-4 rounded-md bg-blue-50 dark:bg-blue-900/20 px-3 py-2 text-sm text-blue-700 dark:text-blue-300">Waiting for your payment to be confirmed…</p>}

      {testRef && (
        <div className="mt-4 rounded-md border border-dashed border-amber-400 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-medium">Test gateway</p>
          <p className="mt-1">No real money moves. Use this button to pretend the payment went through.</p>
          <button onClick={finishTestPayment} disabled={busy} className="mt-2 px-3 py-1.5 text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-md disabled:opacity-60">Complete test payment</button>
        </div>
      )}

      {providers.length === 0 ? (
        <p className="mt-5 text-sm text-red-600 dark:text-red-400">Online payment is not available right now. Please pay at the hotel or contact them.</p>
      ) : (
        <fieldset className="mt-5 space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-1">Pay with</legend>
          {providers.map(p => {
            const Icon = GATEWAY_ICON[p.id] ?? CreditCardIcon;
            return (
              <label key={p.id} className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${choice === p.id ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/50'}`}>
                <input type="radio" name="gateway" value={p.id} checked={choice === p.id} onChange={() => setChoice(p.id)} className="mt-1" />
                <Icon className="h-5 w-5 mt-0.5 text-gray-600 dark:text-gray-400 shrink-0" aria-hidden />
                <span><span className="block text-sm font-medium text-gray-800 dark:text-gray-100">{p.label}</span><span className="block text-xs text-gray-600 dark:text-gray-400">{p.description}</span></span>
              </label>
            );
          })}
        </fieldset>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {providers.length > 0 && (
        <button onClick={pay} disabled={busy || !choice} className="mt-5 w-full py-2.5 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">
          {busy ? 'Opening…' : `Pay ${amount}`}
        </button>
      )}
      <p className="mt-3 text-center text-xs text-gray-500 dark:text-gray-400">Link valid until {new Date(link.expiresAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
    </Shell>
  );
};

export default PayPage;
