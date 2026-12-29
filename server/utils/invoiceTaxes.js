const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Malaysians and permanent residents do not pay tourism tax; the guest record only holds a free-text nationality. */
export const isMalaysian = (nationality) => ['malaysia', 'malaysian'].includes(String(nationality ?? '').trim().toLowerCase());

/**
 * The taxes on an invoice. SST is a percentage of the room charge plus any taxable package charges. Tourism tax is a fixed amount per room per
 * night for guests who are not Malaysian. `taxRate` (the older single rate) still applies to the whole subtotal.
 */
export const invoiceTaxes = ({ subtotal, roomCharge, taxablePackages = 0, nights, nationality, settings }) => {
  const taxRate = settings?.taxRate ?? 0;
  const sstRate = settings?.sstRate ?? 0;
  const perNight = settings?.tourismTaxPerNight ?? 0;
  const tourismTaxRate = isMalaysian(nationality) ? 0 : perNight;

  const taxAmount = cents(subtotal * taxRate / 100);
  const sstAmount = cents((roomCharge + taxablePackages) * sstRate / 100);
  const tourismTaxAmount = cents(tourismTaxRate * nights);
  return { taxRate, taxAmount, sstRate, sstAmount, tourismTaxRate, tourismTaxAmount, total: cents(subtotal + taxAmount + sstAmount + tourismTaxAmount) };
};
