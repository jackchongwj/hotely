import { Bone, SkeletonList, SkeletonRegion } from '../common/Skeleton';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BanknoteIcon, CreditCardIcon, SmartphoneIcon, LandmarkIcon, LinkIcon, EllipsisIcon, ZapIcon, ReceiptIcon,
  PaperclipIcon, CopyIcon, ExternalLinkIcon, ChevronRightIcon, CheckCircleIcon, ScanLineIcon, GlobeIcon,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  invoiceApi, paymentApi, publicPayApi, Invoice, Guest, Reservation, DepositSummary, DeskPaymentInput, PaymentLink, PendingApprovalError,
} from '../../services/api';
import { toastSuccess, toastError, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import { useAuth } from '../../context/AuthContext';
import { MAX_RECEIPT_BYTES, RECEIPT_ACCEPT, receiptProblem } from './receipts';
import PaymentBrands, { type BrandId } from './PaymentBrands';

type Channel = {
  id: string;
  title: string;
  detail: string;
  icon: React.ElementType;
  brands?: BrandId[];
  /** gateway: charged through a payment gateway and recorded by it. link: emailed. desk: typed in by staff. */
  kind: 'gateway' | 'link' | 'desk' | 'ota';
  provider?: string;
  method?: DeskPaymentInput['method'];
  currency?: string;
};

const CHANNELS: Channel[] = [
  { id: 'card',     kind: 'gateway', provider: 'stripe',  icon: CreditCardIcon, brands: ['visa', 'mastercard', 'amex', 'jcb', 'unionpay'], title: 'Credit / debit card', detail: 'Visa, Mastercard, Amex, JCB, UnionPay. Chip, tap or type.' },
  { id: 'wallet',   kind: 'gateway', provider: 'stripe',  icon: SmartphoneIcon, brands: ['applepay', 'googlepay'], title: 'Mobile / contactless pay', detail: 'Apple Pay and Google Pay. Guest taps or scans.' },
  { id: 'banking',  kind: 'gateway', provider: 'billplz', icon: ScanLineIcon, brands: ['fpx', 'duitnow'], currency: 'MYR', title: 'Online banking & DuitNow', detail: 'FPX and Malaysian e-wallets, in ringgit.' },
  { id: 'link',     kind: 'link',                         icon: LinkIcon, title: 'Pay by link / email', detail: 'Send a secure link to a guest who is away.' },
  { id: 'transfer', kind: 'desk', method: 'bank_transfer', icon: LandmarkIcon, title: 'Bank transfer', detail: 'Record a transfer, with its slip.' },
  { id: 'cash',     kind: 'desk', method: 'cash',          icon: BanknoteIcon, title: 'Cash', detail: 'Record cash taken at the desk.' },
  { id: 'terminal', kind: 'desk', method: 'card',          icon: ReceiptIcon, title: 'Card terminal (manual entry)', detail: 'Charged on a separate terminal. Enter its slip.' },
  { id: 'other',    kind: 'desk', method: 'other',         icon: EllipsisIcon, title: 'Other', detail: 'Anything else, with a note.' },
];

const OTA_CHANNELS = ['Booking.com', 'Agoda'];

const CARD_BRANDS = ['Visa', 'Mastercard', 'American Express', 'JCB', 'UnionPay', 'Diners Club', 'Discover', 'Other'];

const label = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';
const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-2 px-3 text-sm';
const card = 'bg-white dark:bg-gray-800 rounded-lg shadow';
const quick = 'rounded-md border border-gray-300 dark:border-gray-600 px-2 py-1 text-xs font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700';

const ProcessPayment = () => {
  const { reservationId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { money } = useCurrency();
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [deposit, setDeposit] = useState<DepositSummary | null>(null);
  const [gateways, setGateways] = useState<{ id: string; label: string }[]>([]);
  const [currency, setCurrency] = useState('MYR');
  const [loadFailed, setLoadFailed] = useState(false);

  const mode = params.get('mode');
  const [channelId, setChannelId] = useState(mode === 'link' ? 'link' : 'card');
  const [amount, setAmount] = useState('');
  const [isDeposit, setIsDeposit] = useState(false);
  const [reference, setReference] = useState('');
  const [cardBrand, setCardBrand] = useState(CARD_BRANDS[0]);
  const [cardLast4, setCardLast4] = useState('');
  const [approvalCode, setApprovalCode] = useState('');
  const [email, setEmail] = useState('');
  const [days, setDays] = useState(3);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<{ url: string; link: PaymentLink; provider: string; before: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const settled = useRef(false);

  const back = `/finance/billing?invoice=${reservationId}`;
  const guest = invoice && typeof invoice.guestId === 'object' && invoice.guestId ? invoice.guestId as Guest : null;
  const stay = invoice && typeof invoice.reservationId === 'object' ? invoice.reservationId as Reservation : null;
  const channels = useMemo(() => {
    const list = CHANNELS.filter(c => !c.currency || c.currency === currency);
    const ota = stay && OTA_CHANNELS.includes(stay.bookingChannel) ? stay.bookingChannel : null;
    if (ota) list.unshift({ id: 'ota', kind: 'ota', icon: GlobeIcon, brands: [ota === 'Agoda' ? 'agoda' : 'bookingcom'], title: `Prepaid by ${ota}`, detail: `${ota} collected this from the guest and will pay the hotel.` });
    return gateways.some(g => g.id === 'sandbox')
      ? [...list, { id: 'sandbox', kind: 'gateway', provider: 'sandbox', icon: ZapIcon, title: 'Test gateway', detail: 'No real money. For trying the flow.' } as Channel]
      : list;
  }, [currency, gateways, stay]);
  const channel = channels.find(c => c.id === channelId) ?? channels[0];
  const connected = (c: Channel) => (c.kind === 'gateway' ? gateways.some(g => g.id === c.provider) : c.kind === 'link' ? gateways.length > 0 : false);

  const depositDue = deposit && invoice && invoice.status !== 'paid' && deposit.outstanding > 0 ? deposit.outstanding : 0;
  const value = parseFloat(amount);
  const balance = invoice?.balance ?? 0;
  const amountOk = value > 0 && value <= balance + 0.005;

  useEffect(() => {
    Promise.all([invoiceApi.getOrCreate(reservationId), paymentApi.deposit(reservationId).catch(() => null), paymentApi.available().catch(() => null)])
      .then(([{ invoice }, dep, avail]) => {
        setInvoice(invoice);
        setDeposit(dep);
        if (avail) { setGateways(avail.providers); setCurrency(avail.currency); }
        const g = typeof invoice.guestId === 'object' && invoice.guestId ? invoice.guestId as Guest : null;
        setEmail(g?.email ?? '');
        const asDeposit = mode === 'deposit' && dep && dep.outstanding > 0;
        setIsDeposit(Boolean(asDeposit));
        const s = typeof invoice.reservationId === 'object' ? invoice.reservationId as Reservation : null;
        if (s && OTA_CHANNELS.includes(s.bookingChannel) && mode !== 'link') setChannelId('ota');
        setAmount((asDeposit ? dep.outstanding : invoice.balance).toFixed(2));
      })
      .catch(() => setLoadFailed(true));
  }, [reservationId, mode]);

  // While a gateway checkout is open, watch the invoice until the gateway confirms the payment.
  useEffect(() => {
    if (!waiting) return;
    settled.current = false;
    const timer = setInterval(async () => {
      if (settled.current) return;
      try {
        const { invoice: latest } = await invoiceApi.getOrCreate(reservationId);
        if (latest.amountPaid > waiting.before && !settled.current) {
          settled.current = true;
          toastSuccess(latest.status === 'paid' ? 'Paid in full. Folio settled.' : `${money(waiting.link.amount, true)} received`);
          navigate(back);
        }
      } catch { /* retried on the next tick */ }
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, reservationId, navigate, back, money]);

  const chooseReceipt = (file: File | null) => {
    const problem = file && receiptProblem(file);
    if (problem) { toastError(problem); if (fileInput.current) fileInput.current.value = ''; return; }
    setReceipt(file);
  };

  const chooseChannel = (id: string) => { if (!waiting) setChannelId(id); };
  const chargeDeposit = (on: boolean) => { setIsDeposit(on); setAmount((on && depositDue > 0 ? depositDue : balance).toFixed(2)); };

  const needsSlip = channel.method === 'card';
  const ready = amountOk && (channel.kind === 'ota' ? reference.trim() !== '' : true) && (channel.kind !== 'desk' || !needsSlip || (approvalCode.trim() !== '' && (cardLast4 === '' || /^\d{4}$/.test(cardLast4))));

  const process = async () => {
    if (!invoice || !ready || busy) return;
    setBusy(true);
    try {
      if (channel.kind === 'gateway') {
        if (!gateways.some(g => g.id === channel.provider)) {
          toastError(`${channel.title} isn't switched on yet. ${isAdmin ? 'Add the gateway keys under Hotel Settings → Online Payments.' : 'Ask an administrator to connect it.'}`);
          return;
        }
        const { url, link } = await paymentApi.payNow(invoice._id, { provider: channel.provider!, amount: value, deposit: isDeposit });
        setWaiting({ url, link, provider: channel.provider!, before: invoice.amountPaid });
      } else if (channel.kind === 'ota') {
        const { invoice: updated } = await invoiceApi.recordPayment(invoice._id, { method: 'ota', amount: value, reference: reference.trim() });
        toastSuccess(updated.status === 'paid' ? 'Folio settled. The platform will pay the hotel.' : `${money(value, true)} recorded as prepaid by the platform`);
        navigate(back);
      } else if (channel.kind === 'link') {
        const { link } = await paymentApi.createLink(invoice._id, { amount: value, email: email.trim() || undefined, expiresInHours: days * 24, deposit: isDeposit });
        toastSuccess(email.trim() ? `Pay link emailed to ${email.trim()}` : 'Pay link created');
        await navigator.clipboard?.writeText(link.payUrl).catch(() => undefined);
        navigate(back);
      } else {
        const data: DeskPaymentInput = { method: channel.method!, amount: value, isDeposit };
        if (channel.method === 'card') Object.assign(data, { cardBrand, cardLast4, approvalCode: approvalCode.trim() });
        else data.reference = reference;
        let { invoice: updated } = await invoiceApi.recordPayment(invoice._id, data);
        toastSuccess(updated.status === 'paid' ? 'Folio fully paid!' : `${isDeposit ? 'Deposit' : 'Payment'} of ${money(value, true)} recorded`);
        const added = updated.payments.filter(p => p.kind === 'payment').at(-1);
        if (receipt && added) {
          try { ({ invoice: updated } = await invoiceApi.uploadReceipt(updated._id, added._id, receipt)); }
          catch (err) { toastError(`Payment recorded, but the receipt was not saved: ${err instanceof Error ? err.message : 'unknown error'}`); }
        }
        navigate(back);
      }
    } catch (err) {
      if (err instanceof PendingApprovalError) {
        reportError(err);
        if (receipt) toastError('Attach the receipt from the payment history once an administrator approves this payment.');
        navigate(back);
      } else reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const cancelCheckout = () => {
    if (waiting) paymentApi.cancelLink(waiting.link._id).catch(() => undefined);
    setWaiting(null);
  };

  const completeTest = async () => {
    if (!waiting) return;
    try { await publicPayApi.completeTest(waiting.link.token, waiting.link.providerRef ?? ''); } catch (err) { reportError(err); }
  };

  if (loadFailed) {
    return <div className={`${card} p-8 text-center text-sm text-red-500`}>Could not load this folio. <Link className="underline" to="/finance/billing">Back to billing</Link></div>;
  }
  if (!invoice) return (
    <SkeletonRegion label="Loading folio" className={`${card} p-8 space-y-5`}>
      <Bone className="h-6 w-48" />
      <SkeletonList n={4} lead={false} trail={false} />
      <Bone className="h-24 w-full" />
    </SkeletonRegion>
  );

  const closed = invoice.status === 'paid' || invoice.status === 'void';
  const status = waiting ? 'Waiting for payment' : 'Ready';
  const processLabel = channel.kind === 'link' ? 'Send pay link' : channel.kind === 'ota' ? `Mark ${amountOk ? money(value, true) : ''} prepaid` : channel.kind === 'gateway' ? `Pay now${amountOk ? ` · ${money(value, true)}` : ''}` : `Record ${amountOk ? money(value, true) : ''}`;

  return (
    <div className="space-y-4">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
        <Link to="/finance/billing" className="hover:underline">Billing</Link>
        <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden />
        <Link to={back} className="hover:underline">{invoice.invoiceNumber}</Link>
        <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden />
        <span className="font-medium text-gray-800 dark:text-gray-100">Process payment</span>
      </nav>

      <section className={`${card} p-5`} aria-label="Folio summary">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm text-gray-700 dark:text-gray-300">
          <p><span className="text-gray-600 dark:text-gray-400">Guest </span><strong>{guest ? `${guest.firstName} ${guest.lastName}` : '—'}</strong></p>
          {stay && <p><span className="text-gray-600 dark:text-gray-400">Stay </span><strong>{new Date(stay.arrivalDate).toLocaleDateString('en-MY')} to {new Date(stay.departureDate).toLocaleDateString('en-MY')}</strong></p>}
          <p><span className="text-gray-600 dark:text-gray-400">Folio </span><strong>{invoice.invoiceNumber}</strong></p>
        </div>
        <dl className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-md bg-blue-50/60 dark:bg-blue-900/10 p-4">
          {[
            ['Room charges', money(invoice.subtotal, true)],
            ['Taxes', money(invoice.taxAmount + (invoice.sstAmount ?? 0) + (invoice.tourismTaxAmount ?? 0), true)],
            ['Total', money(invoice.total, true)],
            ['Paid so far', money(invoice.amountPaid, true)],
            ['Balance due', money(invoice.balance, true)],
          ].map(([term, desc], i) => (
            <div key={term}>
              <dt className="text-xs text-gray-600 dark:text-gray-400">{term}</dt>
              <dd className={`text-lg font-semibold ${i === 4 ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-white'}`}>{desc}</dd>
            </div>
          ))}
        </dl>
        {depositDue > 0 && (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">
            Deposit due: {money(depositDue, true)} ({deposit?.type === 'fixed' ? 'fixed deposit' : `${deposit?.percent}% of the room charge`}).{' '}
            <button type="button" className="font-medium underline" onClick={() => chargeDeposit(true)}>Charge the deposit</button>
          </p>
        )}
      </section>

      {closed ? (
        <div className={`${card} p-8 text-center text-sm text-gray-600 dark:text-gray-300`}>
          This folio is {invoice.status === 'paid' ? 'fully paid' : 'void'}, so there is nothing to collect. <Link className="underline" to={back}>Back to folio</Link>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_23rem] items-start">
          <section className={`${card} p-5`} aria-label="Select payment channel">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-3">Select payment channel</h2>
            <div role="radiogroup" aria-label="Payment channel" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {channels.map(c => {
                const on = c.id === channel.id;
                const Icon = c.icon;
                return (
                  <button key={c.id} type="button" role="radio" aria-checked={on} onClick={() => chooseChannel(c.id)} disabled={Boolean(waiting) && !on}
                    className={`relative text-left rounded-lg border p-3.5 transition-colors disabled:opacity-50 ${
                      on ? 'border-blue-600 ring-2 ring-blue-600/30 bg-blue-50/60 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/40'
                    }`}>
                    <span className="flex items-start justify-between gap-2">
                      <Icon className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden />
                      {connected(c) && <span className="rounded-full bg-green-100 dark:bg-green-900/40 px-2 py-0.5 text-[10px] font-semibold text-green-700 dark:text-green-300">Connected</span>}
                    </span>
                    <span className="mt-2 block text-sm font-semibold text-gray-800 dark:text-gray-100">{c.title}</span>
                    <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">{c.detail}</span>
                    {c.brands && <PaymentBrands brands={c.brands} />}
                  </button>
                );
              })}
            </div>
          </section>

          <aside className={`${card} p-5 space-y-4 lg:sticky lg:top-4`} aria-label="Transaction">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-800 dark:text-white">Transaction</h2>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${waiting ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'}`} role="status">
                {waiting && <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" aria-hidden />}{status}
              </span>
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-400">Channel: <strong className="text-gray-700 dark:text-gray-200">{channel.title}</strong></p>

            <div>
              <label className={label} htmlFor="pp-amount">Amount to charge</label>
              <input id="pp-amount" type="number" min="0.01" step="0.01" max={balance} disabled={Boolean(waiting)} className={`${field} text-lg font-semibold`}
                value={amount} onChange={e => setAmount(e.target.value)} />
              {!waiting && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={quick} onClick={() => chargeDeposit(false)}>Full balance</button>
                  {depositDue > 0 && <button type="button" className={quick} onClick={() => chargeDeposit(true)}>Deposit</button>}
                  <button type="button" className={quick} onClick={() => { setIsDeposit(false); setAmount((Math.round(balance * 50) / 100).toFixed(2)); }}>Half (split in 2)</button>
                </div>
              )}
              {depositDue > 0 && !waiting && (
                <label className="mt-2 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                  <input type="checkbox" checked={isDeposit} onChange={e => setIsDeposit(e.target.checked)} />This is the booking deposit
                </label>
              )}
            </div>

            {waiting ? (
              <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-900/20 p-4 text-center space-y-3">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100">Guest: please scan to pay {money(waiting.link.amount, true)}</p>
                <div className="inline-block rounded-lg bg-white p-3"><QRCodeSVG value={waiting.url} size={160} /></div>
                <p className="text-xs text-gray-600 dark:text-gray-400">This page updates by itself when the payment arrives.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {!window.__HOTELY_DEMO__ && (
                    <a href={waiting.url} target="_blank" rel="noreferrer" className={`${quick} inline-flex items-center gap-1`}><ExternalLinkIcon className="h-3 w-3" aria-hidden />Open checkout here</a>
                  )}
                  <button type="button" className={`${quick} inline-flex items-center gap-1`}
                    onClick={() => navigator.clipboard?.writeText(waiting.url).then(() => toastSuccess('Checkout link copied'), () => toastError('Could not copy the link'))}>
                    <CopyIcon className="h-3 w-3" aria-hidden />Copy link
                  </button>
                  {(waiting.provider === 'sandbox' || window.__HOTELY_DEMO__) && (
                    <button type="button" onClick={completeTest} className="rounded-md bg-amber-600 hover:bg-amber-700 px-2 py-1 text-xs font-medium text-white">
                      {window.__HOTELY_DEMO__ ? 'Simulate the guest paying' : 'Complete test payment'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {channel.kind === 'gateway' && (
                  <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4 text-center">
                    <p className="text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400">Guest display</p>
                    <p className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-100">
                      {channel.id === 'card' ? 'Please tap, insert card or scan the QR code' : channel.id === 'wallet' ? 'Please scan the QR code with your phone' : 'Please scan the QR code to pay'}
                    </p>
                    <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">A secure checkout opens as a QR code. The payment records itself.</p>
                  </div>
                )}

                {channel.kind === 'ota' && (
                  <div className="space-y-3">
                    <div>
                      <label className={label} htmlFor="pp-ota-ref">{channel.title.replace('Prepaid by ', '')} booking reference</label>
                      <input id="pp-ota-ref" className={field} placeholder="As shown on the platform" value={reference} onChange={e => setReference(e.target.value)} />
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-400">No money is taken here. The amount is listed under Finance → Booking Platforms until the payout arrives.</p>
                  </div>
                )}

                {channel.kind === 'link' && (
                  <div className="space-y-3">
                    <div>
                      <label className={label} htmlFor="pp-email">Email the link to</label>
                      <input id="pp-email" type="email" className={field} placeholder="Leave empty to only copy the link" value={email} onChange={e => setEmail(e.target.value)} />
                    </div>
                    <div>
                      <label className={label} htmlFor="pp-days">Valid for</label>
                      <select id="pp-days" className={field} value={days} onChange={e => setDays(Number(e.target.value))}>
                        <option value={1}>1 day</option><option value={3}>3 days</option><option value={7}>7 days</option><option value={30}>30 days</option>
                      </select>
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-400">The guest opens it on their own phone and chooses cards, wallets or online banking.</p>
                  </div>
                )}

                {channel.kind === 'desk' && (
                  <div className="space-y-3">
                    {needsSlip ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={label} htmlFor="pp-brand">Card</label>
                          <select id="pp-brand" className={field} value={cardBrand} onChange={e => setCardBrand(e.target.value)}>{CARD_BRANDS.map(b => <option key={b}>{b}</option>)}</select>
                        </div>
                        <div>
                          <label className={label} htmlFor="pp-last4">Last 4 digits</label>
                          <input id="pp-last4" inputMode="numeric" maxLength={4} className={field} placeholder="4242" value={cardLast4} onChange={e => setCardLast4(e.target.value.replace(/\D/g, ''))} />
                        </div>
                        <div className="col-span-2">
                          <label className={label} htmlFor="pp-approval">Approval code</label>
                          <input id="pp-approval" className={field} placeholder="From the terminal slip" value={approvalCode} onChange={e => setApprovalCode(e.target.value)} />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className={label} htmlFor="pp-ref">{channel.method === 'bank_transfer' ? 'Transfer reference' : 'Notes'}</label>
                        <input id="pp-ref" className={field} placeholder="Optional" value={reference} onChange={e => setReference(e.target.value)} />
                      </div>
                    )}
                    <div>
                      <span className={label}>Receipt or slip (optional)</span>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => fileInput.current?.click()} className={`${quick} inline-flex items-center gap-1`}>
                          <PaperclipIcon className="h-3 w-3" aria-hidden />{receipt ? 'Change file' : 'Attach a photo or PDF'}
                        </button>
                        {receipt && <span className="min-w-0 truncate text-xs text-gray-600 dark:text-gray-400">{receipt.name}</span>}
                      </div>
                      <input ref={fileInput} type="file" accept={RECEIPT_ACCEPT} className="sr-only" aria-label="Receipt file" onChange={e => chooseReceipt(e.target.files?.[0] ?? null)} />
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">JPG, PNG, GIF, WebP or PDF, up to {MAX_RECEIPT_BYTES / 1024 / 1024} MB.</p>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-2 pt-1">
              {waiting ? (
                <button type="button" onClick={cancelCheckout} className="w-full rounded-md border border-gray-300 dark:border-gray-600 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
                  Cancel checkout
                </button>
              ) : (
                <button type="button" onClick={process} disabled={!ready || busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 hover:bg-blue-700 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                  {channel.kind === 'gateway' ? <CreditCardIcon className="h-4 w-4" aria-hidden /> : <CheckCircleIcon className="h-4 w-4" aria-hidden />}{busy ? 'Working…' : processLabel}
                </button>
              )}
              <Link to={back} className="block w-full rounded-md border border-gray-300 dark:border-gray-600 py-2 text-center text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
                Back to folio
              </Link>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};

export default ProcessPayment;
