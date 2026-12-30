import { Bone, SkeletonForm, SkeletonRegion } from '../common/Skeleton';
import React, { useState, useEffect } from 'react';
import { hotelSettingsApi, HotelSettings as HotelSettingsType } from '../../services/api';
import { useSearchParams } from 'react-router-dom';
import { CheckCircleIcon, BuildingIcon, WalletIcon, MailIcon, PlugIcon, DatabaseIcon, type LucideIcon } from 'lucide-react';
import { toastSuccess, toastError, reportError } from '../../lib/toast';
import { setCurrencySymbol } from '../../lib/money';
import PaymentGateways from './PaymentGateways';
import ChannelConnections from './ChannelConnections';
import EmailConfirmations from './EmailConfirmations';

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm focus:ring-blue-500 focus:border-blue-500';
const labelCls = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

type Category = 'general' | 'billing' | 'communication' | 'integrations' | 'data';
const CATEGORIES: { id: Category; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'general', label: 'General', hint: 'Hotel profile and default times', icon: BuildingIcon },
  { id: 'billing', label: 'Billing & Payments', hint: 'Currency, tax, deposits, bank and online payments', icon: WalletIcon },
  { id: 'communication', label: 'Communication', hint: 'Sender address and guest email templates', icon: MailIcon },
  { id: 'integrations', label: 'Integrations', hint: 'Booking.com and Agoda', icon: PlugIcon },
  { id: 'data', label: 'Data & Backup', hint: 'Export your records', icon: DatabaseIcon },
];
const card = 'bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-4';

const CURRENCIES = [
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'MYR', symbol: 'RM', label: 'Malaysian Ringgit' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
  { code: 'THB', symbol: '฿', label: 'Thai Baht' },
];

const DEFAULTS: HotelSettingsType = {
  name: '', address: '', phone: '', email: '', website: '',
  checkInTime: '14:00', checkOutTime: '11:00',
  taxRate: 0, sstRate: 0, tourismTaxPerNight: 0, currency: 'USD', currencySymbol: '$',
  taxId: '', eInvoiceClassification: '',
  bankName: 'Maybank', bankAccountName: '', bankAccountNumber: '',
  depositType: 'percent', depositPercent: 0, depositFixed: 0, depositRefundDays: 7,
};

const HotelSettings = () => {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: Category = CATEGORIES.some(c => c.id === requested) ? requested as Category : 'general';
  const setTab = (id: Category) => setParams(id === 'general' ? {} : { tab: id }, { replace: true });
  const [form, setForm] = useState<HotelSettingsType>({ ...DEFAULTS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    hotelSettingsApi.get()
      .then(({ settings }) => setForm({ ...DEFAULTS, ...settings }))
      .catch(reportError)
      .finally(() => setLoading(false));
  }, []);

  const set = (field: keyof HotelSettingsType, value: string | number) =>
    setForm(f => ({ ...f, [field]: value }));

  const handleCurrencyChange = (code: string) => {
    const c = CURRENCIES.find(c => c.code === code);
    if (c) setForm(f => ({ ...f, currency: c.code, currencySymbol: c.symbol }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const { settings } = await hotelSettingsApi.update(form);
      setCurrencySymbol(settings.currencySymbol);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      toastSuccess('Settings saved');
    } catch (err: any) {
      setError(err.message);
      toastError(err.message ?? 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const current = CATEGORIES.find(c => c.id === tab) ?? CATEGORIES[0];

  if (loading) return (
    <SkeletonRegion label="Loading hotel settings" className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-6">
      <Bone className="h-5 w-40" />
      <SkeletonForm fields={6} columns={2} />
    </SkeletonRegion>
  );

  return (
    <div className="w-full max-w-[96rem] mx-auto lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10 items-start">
      <nav aria-label="Settings categories" className="mb-6 lg:mb-0 lg:sticky lg:top-4">
        <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {CATEGORIES.map(({ id, label, hint, icon: Icon }) => {
            const active = id === tab;
            return (
              <li key={id} className="shrink-0">
                <button type="button" onClick={() => setTab(id)} aria-current={active ? 'page' : undefined} title={hint}
                  className={`w-full flex items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors ${active ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'}`}>
                  <Icon className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium whitespace-nowrap">{label}</span>
                    <span className="hidden lg:block text-xs font-normal text-gray-600 dark:text-gray-400 leading-snug">{hint}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0 space-y-6">
      <header>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{current.label}</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">{current.hint}.</p>
      </header>

      {(tab === 'general' || tab === 'billing') && (
      <form onSubmit={handleSubmit} className="space-y-6">

        {tab === 'general' && (
        <div className="grid gap-6 xl:grid-cols-2 items-start">
        {/* Hotel Profile */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Hotel Profile</h3>
          <div>
            <label className={labelCls}>Hotel Name</label>
            <input type="text" className={inputCls} value={form.name} onChange={e => set('name', e.target.value)} required />
          </div>
          <div>
            <label className={labelCls}>Address</label>
            <textarea className={inputCls} rows={2} value={form.address} onChange={e => set('address', e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Phone</label>
              <input type="tel" className={inputCls} value={form.phone} onChange={e => set('phone', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>Email</label>
              <input type="email" className={inputCls} value={form.email} onChange={e => set('email', e.target.value)} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Website</label>
            <input type="url" className={inputCls} placeholder="https://…" value={form.website} onChange={e => set('website', e.target.value)} />
          </div>
        </div>

        {/* Check-In / Check-Out Times */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Default Times</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Check-In Time</label>
              <input type="time" className={inputCls} value={form.checkInTime} onChange={e => set('checkInTime', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>Check-Out Time</label>
              <input type="time" className={inputCls} value={form.checkOutTime} onChange={e => set('checkOutTime', e.target.value)} />
            </div>
          </div>
        </div>

        </div>
        )}

        {tab === 'billing' && (
        <div className="grid gap-6 xl:grid-cols-2 items-start">
        <div className="space-y-6">
        {/* Tax & Currency */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Tax & Currency</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Currency</label>
              <select className={inputCls} value={form.currency} onChange={e => handleCurrencyChange(e.target.value)}>
                {CURRENCIES.map(c => (
                  <option key={c.code} value={c.code}>{c.symbol} — {c.label} ({c.code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Other tax rate (%)</label>
              <input type="number" min={0} max={100} step={0.01} className={inputCls}
                value={form.taxRate}
                onChange={e => set('taxRate', parseFloat(e.target.value) || 0)} />
            </div>
          </div>
          {form.taxRate > 0 && (
            <p className="text-xs text-gray-600 dark:text-gray-400">
              A {form.taxRate}% tax is added to the whole bill ({form.currencySymbol}100 → {form.currencySymbol}{(100 * (1 + form.taxRate / 100)).toFixed(2)}), on top of the taxes below.
            </p>
          )}
          <div className="grid grid-cols-2 gap-4 border-t dark:border-gray-700 pt-4">
            <div>
              <label className={labelCls} htmlFor="sst-rate">SST on the room (%)</label>
              <input id="sst-rate" type="number" min={0} max={100} step={0.01} className={inputCls}
                value={form.sstRate ?? 0} onChange={e => set('sstRate', parseFloat(e.target.value) || 0)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="tourism-tax">Tourism tax per night ({form.currencySymbol || 'RM'})</label>
              <input id="tourism-tax" type="number" min={0} step={0.01} className={inputCls}
                value={form.tourismTaxPerNight ?? 0} onChange={e => set('tourismTaxPerNight', parseFloat(e.target.value) || 0)} />
            </div>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            SST is charged on the room charge only, not on extras. Tourism tax is charged per room per night to guests whose nationality is not Malaysian. Each is its own line on the invoice; 0 turns it off. Only new invoices use a changed rate.
          </p>
        </div>

        {/* Tax registration */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Tax Registration</h3>
          <p className="text-xs text-gray-600 dark:text-gray-400">Identifies the hotel on invoices and is needed for e-invoicing. Use the details registered with the tax authority.</p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls} htmlFor="tax-id">Tax ID (TIN)</label>
              <input id="tax-id" type="text" className={inputCls} maxLength={20} value={form.taxId ?? ''} onChange={e => set('taxId', e.target.value)} placeholder="e.g. C2584563020" />
            </div>
            <div>
              <label className={labelCls} htmlFor="einvoice-class">e-Invoice classification</label>
              <input id="einvoice-class" type="text" className={inputCls} maxLength={10} value={form.eInvoiceClassification ?? ''} onChange={e => set('eInvoiceClassification', e.target.value)} placeholder="e.g. 022" />
            </div>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400">The classification is the code from the tax authority's list, used as the default for every invoice line.</p>
        </div>

        </div>
        <div className="space-y-6">
        {/* Bank Transfer Details */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Bank Transfer Details</h3>
          <p className="text-xs text-gray-600 dark:text-gray-400">Displayed on invoices when balance is outstanding. Guests pay directly to this account.</p>
          <div>
            <label className={labelCls}>Bank Name</label>
            <input type="text" className={inputCls} value={form.bankName ?? ''} onChange={e => set('bankName', e.target.value)} placeholder="e.g. Maybank" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Account Name</label>
              <input type="text" className={inputCls} value={form.bankAccountName ?? ''} onChange={e => set('bankAccountName', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>Account Number</label>
              <input type="text" className={inputCls} value={form.bankAccountNumber ?? ''} onChange={e => set('bankAccountNumber', e.target.value)} />
            </div>
          </div>
        </div>

        {/* Deposits */}
        <div className={card}>
          <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Booking Deposit</h3>
          <fieldset>
            <legend className={labelCls}>How the deposit is worked out</legend>
            <div className="grid gap-2 sm:grid-cols-2 text-sm text-gray-700 dark:text-gray-300">
              {([['percent', '% of the room charge'], ['fixed', 'Fixed amount per booking']] as const).map(([value, text]) => (
                <label key={value} className={`flex items-center gap-2 rounded-md border px-3 py-2 cursor-pointer ${(form.depositType ?? 'percent') === value ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-300 dark:border-gray-600'}`}>
                  <input type="radio" name="deposit-type" checked={(form.depositType ?? 'percent') === value} onChange={() => set('depositType', value)} />
                  {text}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            {(form.depositType ?? 'percent') === 'fixed' ? (
              <div>
                <label className={labelCls} htmlFor="deposit-fixed">Deposit amount ({form.currencySymbol || 'RM'})</label>
                <input id="deposit-fixed" type="number" min="0" step="0.01" className={inputCls}
                  value={form.depositFixed ?? 0} onChange={e => set('depositFixed', Number(e.target.value))} />
              </div>
            ) : (
              <div>
                <label className={labelCls} htmlFor="deposit-percent">Deposit (% of room charge)</label>
                <input id="deposit-percent" type="number" min="0" max="100" step="1" className={inputCls}
                  value={form.depositPercent ?? 0} onChange={e => set('depositPercent', Number(e.target.value))} />
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="deposit-days">Refundable until (days before)</label>
              <input id="deposit-days" type="number" min="0" step="1" className={inputCls}
                value={form.depositRefundDays ?? 7} onChange={e => set('depositRefundDays', Number(e.target.value))} />
            </div>
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            {(form.depositType ?? 'percent') === 'fixed'
              ? ((form.depositFixed ?? 0) > 0
                ? `Staff are prompted to collect ${form.currencySymbol || 'RM'}${(form.depositFixed ?? 0).toFixed(2)} per booking (never more than the room charge). Cancelling ${form.depositRefundDays ?? 7} or more days before arrival returns it; later cancellations keep it.`
                : 'Set an amount above 0 to ask for a deposit.')
              : ((form.depositPercent ?? 0) > 0
                ? `Staff are prompted to collect ${form.depositPercent}% of the room charge. Cancelling ${form.depositRefundDays ?? 7} or more days before arrival returns it; later cancellations keep it.`
                : 'Set to 0 to not ask for a deposit.')}
          </p>
        </div>

        </div>
        </div>
        )}

        {error && <p className="text-sm text-red-500">{error}</p>}

        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving} className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-green-600 dark:text-green-400">
              <CheckCircleIcon className="w-4 h-4" /> Saved
            </span>
          )}
        </div>
      </form>
      )}

      {tab === 'billing' && <PaymentGateways />}
      {tab === 'communication' && <EmailConfirmations />}
      {tab === 'integrations' && <ChannelConnections />}

      {tab === 'data' && (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-3">
        <h3 className="text-base font-semibold text-gray-800 dark:text-white border-b dark:border-gray-700 pb-3">Data Export / Backup</h3>
        <p className="text-sm text-gray-600 dark:text-gray-400">Download all data as CSV files for backup or analysis.</p>
        <div className="flex flex-wrap gap-3">
          <a href="/api/export/reservations" download className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
            Export Reservations
          </a>
          <a href="/api/export/guests" download className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
            Export Guests
          </a>
          <a href="/api/export/housekeeping" download className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
            Export Housekeeping
          </a>
        </div>
      </div>
      )}
      </div>
    </div>
  );
};

export default HotelSettings;
