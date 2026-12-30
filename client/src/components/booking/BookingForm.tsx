import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { useState, useEffect } from 'react';
import { UsersIcon, BedIcon, CheckIcon } from 'lucide-react';
import { guestApi, roomApi, reservationApi, rateApi, companyApi, Guest, RoomDetail, RatePlan, StayQuote, Company } from '../../services/api';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import { useAuth } from '../../context/AuthContext';
import IdDocumentPicker, { attachIdDocument } from '../common/IdDocumentPicker';

const CHANNELS = ['Walk-in', 'Phone', 'Online', 'Travel Agent', 'Booking.com', 'Agoda'];

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm px-3 py-2';
const labelCls = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

const BookingForm = () => {
  const { money } = useCurrency();
  const isAdmin = useAuth().user?.role === 'Administrator';
  const navigate = useNavigate();
  // "Book now" on Room Availability links here with the chosen room and its type.
  const [params] = useSearchParams();
  const [reservedRoom, setReservedRoom] = useState<{ id: string; number: string } | null>(
    params.get('room') ? { id: params.get('room')!, number: params.get('roomNumber') ?? '' } : null,
  );
  const [step, setStep] = useState(1);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomDetail[]>([]);
  const [guestsLoading, setGuestsLoading] = useState(true);
  const [typesLoading, setTypesLoading] = useState(true);
  const [guestSearch, setGuestSearch] = useState('');
  const [selectedGuest, setSelectedGuest] = useState<Guest | null>(null);
  const [creating, setCreating] = useState(false);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [newGuest, setNewGuest] = useState({ firstName: '', lastName: '', email: '', phone: '', identification: '', dateOfBirth: '', nationality: '', address: '' });
  const [booking, setBooking] = useState({ arrivalDate: '', departureDate: '', numAdults: 1, numChildren: 0, roomTypeId: params.get('roomType') ?? '', bookingChannel: 'Walk-in' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [ratePlanId, setRatePlanId] = useState('');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [quote, setQuote] = useState<StayQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [override, setOverride] = useState(false);

  useEffect(() => {
    rateApi.plans().then(({ plans }) => setPlans(plans.filter(p => p.active))).catch(reportError);
    companyApi.list({ limit: 500, active: 'true' }).then(({ companies }) => setCompanies(companies)).catch(reportError);
  }, []);

  // A company's own plan is offered first; the clerk can still pick another one.
  const pickCompany = (id: string) => {
    setCompanyId(id);
    const plan = companies.find(c => c._id === id)?.ratePlanId;
    if (plan && plans.some(p => p._id === plan)) setRatePlanId(plan);
  };

  // The price comes from the server so the rate plan, season and weekday rules are the ones that will be charged.
  useEffect(() => {
    setQuote(null); setQuoteError(''); setOverride(false);
    if (!booking.roomTypeId || !booking.arrivalDate || !booking.departureDate || booking.departureDate <= booking.arrivalDate) return;
    let current = true;
    rateApi.quote({ roomType: booking.roomTypeId, ratePlan: ratePlanId || undefined, arrival: booking.arrivalDate, departure: booking.departureDate, adults: Math.max(1, booking.numAdults) })
      .then(q => { if (current) setQuote(q); })
      .catch(e => { if (current) setQuoteError(e instanceof Error ? e.message : 'Could not work out the price.'); });
    return () => { current = false; };
  }, [booking.roomTypeId, booking.arrivalDate, booking.departureDate, booking.numAdults, ratePlanId]);

  const blocked = !!quote && quote.violations.length > 0 && !override;

  useEffect(() => {
    guestApi.getAll(1, 500).then(({ guests }) => setGuests(guests)).catch(reportError).finally(() => setGuestsLoading(false));
    roomApi.getTypes().then(({ roomDetails }) => setRoomTypes(roomDetails)).catch(reportError).finally(() => setTypesLoading(false));
  }, []);

  const filteredGuests = guestSearch.trim()
    ? guests.filter(g => `${g.firstName} ${g.lastName}`.toLowerCase().includes(guestSearch.toLowerCase()) || g.email.toLowerCase().includes(guestSearch.toLowerCase()))
    : guests.slice(0, 8);

  const daysOfStay = booking.arrivalDate && booking.departureDate
    ? Math.max(1, Math.round((new Date(booking.departureDate).getTime() - new Date(booking.arrivalDate).getTime()) / 86400000))
    : 0;

  const selectedType = roomTypes.find(rt => rt._id === booking.roomTypeId);

  const handleCreateGuest = async () => {
    setError('');
    try {
      const created = await guestApi.create(newGuest as any);
      const guest = await attachIdDocument(created.guest, idFile);
      setSelectedGuest(guest);
      setCreating(false);
      setStep(2);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSubmit = async () => {
    if (!selectedGuest || !booking.roomTypeId || !booking.arrivalDate || !booking.departureDate) {
      setError('Please complete all required fields.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await reservationApi.create({
        customerId: selectedGuest.customerId,
        numAdults: booking.numAdults,
        numChildren: booking.numChildren,
        arrivalDate: booking.arrivalDate,
        departureDate: booking.departureDate,
        daysOfStay,
        roomType: booking.roomTypeId,
        roomId: reservedRoom?.id,
        bookingChannel: booking.bookingChannel,
        ratePlanId: ratePlanId || undefined,
        companyId: companyId || undefined,
        overrideRestrictions: override || undefined,
      });
      navigate('/booking/reservations');
    } catch (e: any) {
      setError(e.message);
      setSubmitting(false);
    }
  };

  const stepIcon = (n: number, Icon: any, label: string) => (
    <div className={`flex flex-col items-center ${step >= n ? 'text-blue-600 dark:text-blue-400' : 'text-gray-600 dark:text-gray-400'}`}>
      <div className={`flex items-center justify-center w-8 h-8 rounded-full ${step >= n ? 'bg-blue-100 dark:bg-blue-900' : 'bg-gray-100 dark:bg-gray-700'}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="text-xs mt-1">{label}</div>
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700">
          <h2 className="text-lg font-medium text-gray-800 dark:text-gray-200">New Booking</h2>
        </div>

        {/* Progress */}
        <div className="px-6 py-4">
          <div className="flex items-center justify-between">
            {stepIcon(1, UsersIcon, 'Guest')}
            <div className={`flex-1 h-0.5 mx-2 ${step >= 2 ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-600'}`} />
            {stepIcon(2, BedIcon, 'Booking Details')}
            <div className={`flex-1 h-0.5 mx-2 ${step >= 3 ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-600'}`} />
            {stepIcon(3, CheckIcon, 'Confirm')}
          </div>
        </div>

        <div className="p-6">
          {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

          {/* Step 1: Guest */}
          {step === 1 && (
            <div className="space-y-4">
              <h3 className="text-lg font-medium text-gray-700 dark:text-gray-300">Select or Create Guest</h3>

              {!creating ? (
                <>
                  <div>
                    <label className={labelCls}>Search Guest</label>
                    <input className={inputCls} placeholder="Name or email…" value={guestSearch} onChange={e => setGuestSearch(e.target.value)} />
                  </div>
                  <div className="border dark:border-gray-700 rounded-md overflow-hidden max-h-64 overflow-y-auto scrollbar-hide">
                    {guestsLoading && <SkeletonRegion label="Loading guests" className="px-4"><SkeletonList n={4} trail={false} /></SkeletonRegion>}
                    {filteredGuests.map(g => (
                      <button
                        key={g._id}
                        onClick={() => { setSelectedGuest(g); setStep(2); }}
                        className={`w-full text-left px-4 py-3 border-b last:border-0 dark:border-gray-700 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors ${selectedGuest?._id === g._id ? 'bg-blue-50 dark:bg-blue-900/20' : ''}`}
                      >
                        <div className="font-medium text-sm text-gray-900 dark:text-white">{g.firstName} {g.lastName}</div>
                        <div className="text-xs text-gray-600 dark:text-gray-400">{g.email} · {g.customerId}</div>
                      </button>
                    ))}
                    {!guestsLoading && filteredGuests.length === 0 && <p className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">No guests found.</p>}
                  </div>
                  <button onClick={() => setCreating(true)} className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
                    + Create new guest
                  </button>
                </>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(['firstName', 'lastName', 'email', 'phone', 'identification', 'nationality', 'dateOfBirth', 'address'] as const).map(field => (
                      <div key={field}>
                        <label className={labelCls}>{field === 'nationality' ? 'Country' : field.charAt(0).toUpperCase() + field.slice(1).replace(/([A-Z])/g, ' $1')}</label>
                        <input type={field === 'dateOfBirth' ? 'date' : field === 'email' ? 'email' : 'text'} className={inputCls} value={(newGuest as any)[field]} onChange={e => setNewGuest(prev => ({ ...prev, [field]: e.target.value }))} />
                      </div>
                    ))}
                  </div>
                  <IdDocumentPicker file={idFile} onChange={setIdFile} />
                  <div className="flex space-x-3">
                    <button onClick={() => setCreating(false)} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
                    <button onClick={handleCreateGuest} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium">Create & Continue</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Booking Details */}
          {step === 2 && (
            <div className="space-y-4">
              <h3 className="text-lg font-medium text-gray-700 dark:text-gray-300">Booking Details</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">Guest: <span className="font-medium text-gray-800 dark:text-gray-200">{selectedGuest?.firstName} {selectedGuest?.lastName} ({selectedGuest?.customerId})</span></p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Check-In Date</label>
                  <input type="date" className={inputCls} value={booking.arrivalDate} onChange={e => setBooking(b => ({ ...b, arrivalDate: e.target.value }))} required />
                </div>
                <div>
                  <label className={labelCls}>Check-Out Date</label>
                  <input type="date" className={inputCls} value={booking.departureDate} onChange={e => setBooking(b => ({ ...b, departureDate: e.target.value }))} required />
                </div>
                <div>
                  <label className={labelCls}>Adults</label>
                  <input type="number" min="1" className={inputCls} value={booking.numAdults} onChange={e => setBooking(b => ({ ...b, numAdults: Number(e.target.value) }))} />
                </div>
                <div>
                  <label className={labelCls}>Children</label>
                  <input type="number" min="0" className={inputCls} value={booking.numChildren} onChange={e => setBooking(b => ({ ...b, numChildren: Number(e.target.value) }))} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="booking-plan">Rate plan</label>
                  <select id="booking-plan" className={inputCls} value={ratePlanId} onChange={e => setRatePlanId(e.target.value)}>
                    <option value="">{plans.find(p => p.isDefault)?.name ?? 'Best Available Rate'}</option>
                    {plans.filter(p => !p.isDefault).map(p => <option key={p._id} value={p._id}>{p.name} ({p.code})</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="booking-company">Bill to company <span className="font-normal text-gray-600 dark:text-gray-400">(optional)</span></label>
                  <select id="booking-company" className={inputCls} value={companyId} onChange={e => pickCompany(e.target.value)}>
                    <option value="">Guest pays</option>
                    {companies.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Booking Channel</label>
                  <select className={inputCls} value={booking.bookingChannel} onChange={e => setBooking(b => ({ ...b, bookingChannel: e.target.value }))}>
                    {CHANNELS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
              </div>

              {reservedRoom && (
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-md bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-200">
                  <span>Reserving <strong>Room {reservedRoom.number}</strong>{selectedType ? ` (${selectedType.name})` : ''} for this booking.</span>
                  <button type="button" onClick={() => setReservedRoom(null)} className="text-xs underline">Any room of the type</button>
                </div>
              )}
              <h4 className="font-medium text-gray-700 dark:text-gray-300 mt-4">Room Type</h4>
              <div className="space-y-3">
                {roomTypes.map(rt => (
                  <div
                    key={rt._id}
                    onClick={() => { setBooking(b => ({ ...b, roomTypeId: rt._id })); if (rt._id !== booking.roomTypeId) setReservedRoom(null); }}
                    className={`border rounded-md p-4 cursor-pointer transition-colors ${booking.roomTypeId === rt._id ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-blue-300'}`}
                  >
                    <div className="flex justify-between items-center">
                      <div>
                        <h5 className="font-medium text-gray-800 dark:text-gray-200">{rt.name}</h5>
                        {rt.description && <p className="text-sm text-gray-600 dark:text-gray-400">{rt.description}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-bold text-gray-800 dark:text-gray-200">{money(rt.price)}</span>
                        <span className="text-gray-600 dark:text-gray-400 text-sm">/night</span>
                        {booking.roomTypeId === rt._id && <CheckIcon className="h-5 w-5 text-blue-500" />}
                      </div>
                    </div>
                  </div>
                ))}
                {typesLoading && <SkeletonRegion label="Loading room types" className="col-span-full"><SkeletonList n={3} lead={false} trail={false} /></SkeletonRegion>}
                {!typesLoading && roomTypes.length === 0 && <p className="text-sm text-gray-600 dark:text-gray-400">No room types available.</p>}
              </div>

              {quoteError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{quoteError}</p>}
              {quote && (
                <div aria-live="polite" className="rounded-md border border-gray-200 dark:border-gray-600 p-4 text-sm space-y-1">
                  <div className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">{quote.plan.name}: {quote.nights.length} night{quote.nights.length === 1 ? '' : 's'}</span><span className="font-medium text-gray-800 dark:text-white">{money(quote.total, true)}</span></div>
                  {quote.packages.map(l => (
                    <div key={l.packageId} className="flex justify-between"><span className="text-gray-600 dark:text-gray-400">{l.description} × {l.quantity}</span><span className="text-gray-800 dark:text-white">{money(l.total, true)}</span></div>
                  ))}
                  {quote.packages.length > 0 && <div className="flex justify-between border-t dark:border-gray-600 pt-1 font-medium"><span>Before tax</span><span>{money(quote.grandTotal, true)}</span></div>}
                  {quote.violations.length > 0 && (
                    <div role="alert" className="mt-2 rounded-md bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-amber-800 dark:text-amber-200">
                      <ul className="list-disc pl-4">{quote.violations.map((v, i) => <li key={i}>{v.message}</li>)}</ul>
                      {isAdmin
                        ? <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={override} onChange={e => setOverride(e.target.checked)} />Book it anyway (administrator)</label>
                        : <p className="mt-1 text-xs">Choose other dates or another rate plan, or ask an administrator.</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Step 3: Confirm */}
          {step === 3 && (
            <div className="space-y-4">
              <h3 className="text-lg font-medium text-gray-700 dark:text-gray-300">Confirm Booking</h3>
              <div className="bg-gray-50 dark:bg-gray-700 p-4 rounded-md space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Guest</span>
                  <span className="font-medium text-gray-800 dark:text-white">{selectedGuest?.firstName} {selectedGuest?.lastName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Room Type</span>
                  <span className="font-medium text-gray-800 dark:text-white">{selectedType?.name ?? '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Arrival</span>
                  <span className="font-medium text-gray-800 dark:text-white">{booking.arrivalDate}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Departure</span>
                  <span className="font-medium text-gray-800 dark:text-white">{booking.departureDate}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Nights</span>
                  <span className="font-medium text-gray-800 dark:text-white">{daysOfStay}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Guests</span>
                  <span className="font-medium text-gray-800 dark:text-white">{booking.numAdults} adults{booking.numChildren > 0 ? `, ${booking.numChildren} children` : ''}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Rate plan</span>
                  <span className="font-medium text-gray-800 dark:text-white">{quote?.plan.name ?? '—'}</span>
                </div>
                {companyId && (
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Bill to</span>
                    <span className="font-medium text-gray-800 dark:text-white">{companies.find(c => c._id === companyId)?.name}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">Channel</span>
                  <span className="font-medium text-gray-800 dark:text-white">{booking.bookingChannel}</span>
                </div>
                <div className="border-t dark:border-gray-600 pt-2 mt-2 flex justify-between">
                  <span className="font-medium text-gray-800 dark:text-white">Estimated Total (before tax)</span>
                  <span className="font-bold text-gray-900 dark:text-white">
                    {quote ? money(quote.grandTotal) : '—'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Navigation */}
          <div className="mt-6 flex justify-between">
            {step > 1 ? (
              <button onClick={() => setStep(s => s - 1)} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">Previous</button>
            ) : <div />}
            {step < 3 ? (
              <button
                onClick={() => setStep(s => s + 1)}
                disabled={step === 1 && !selectedGuest || step === 2 && (!booking.roomTypeId || !booking.arrivalDate || !booking.departureDate || blocked)}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-sm font-medium"
              >
                Next
              </button>
            ) : (
              <button onClick={handleSubmit} disabled={submitting} className="px-4 py-2 bg-green-700 hover:bg-green-800 disabled:opacity-60 text-white rounded-md text-sm font-medium">
                {submitting ? 'Creating…' : 'Confirm Booking'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default BookingForm;
