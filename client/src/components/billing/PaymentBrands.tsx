import { siVisa, siMastercard, siAmericanexpress, siJcb, siApplepay, siGooglepay, siBookingdotcom } from 'simple-icons';

type Mark = { name: string; path: string } | { name: string; text: string };

// simple-icons has no UnionPay, FPX, DuitNow or Agoda, so those are plain text chips rather than redrawn logos.
const MARKS: Record<string, Mark> = {
  visa: { name: 'Visa', path: siVisa.path },
  mastercard: { name: 'Mastercard', path: siMastercard.path },
  amex: { name: 'American Express', path: siAmericanexpress.path },
  jcb: { name: 'JCB', path: siJcb.path },
  unionpay: { name: 'UnionPay', text: 'UnionPay' },
  applepay: { name: 'Apple Pay', path: siApplepay.path },
  googlepay: { name: 'Google Pay', path: siGooglepay.path },
  bookingcom: { name: 'Booking.com', path: siBookingdotcom.path },
  agoda: { name: 'Agoda', text: 'Agoda' },
  fpx: { name: 'FPX', text: 'FPX' },
  duitnow: { name: 'DuitNow', text: 'DuitNow' },
};

export type BrandId = keyof typeof MARKS;

const chip = 'inline-flex h-6 items-center rounded border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/60 px-1.5 text-gray-700 dark:text-gray-200';

/** A row of accepted-brand marks. Decorative: the channel's title and detail already name them. */
export default function PaymentBrands({ brands }: { brands: BrandId[] }) {
  return (
    <span className="mt-2.5 flex flex-wrap items-center gap-1" aria-hidden>
      {brands.map(id => {
        const m = MARKS[id];
        return 'path' in m ? (
          <span key={id} className={chip} title={m.name}>
            <svg viewBox="0 0 24 24" className="h-3.5 w-auto max-w-[2.5rem]" fill="currentColor" role="img"><path d={m.path} /></svg>
          </span>
        ) : (
          <span key={id} className={`${chip} text-[10px] font-semibold tracking-tight`} title={m.name}>{m.text}</span>
        );
      })}
    </span>
  );
}
