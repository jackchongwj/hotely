export const POSTINGS = ['per_night', 'per_person', 'per_stay'];

const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * The folio lines a rate plan's packages add to a stay. `per_person` is per adult per night, `per_night` is per room per night,
 * `per_stay` is once. A package with no price adds nothing.
 */
export const packageLines = (packages, { nights, adults }) => packages.filter((p) => p.price > 0).map((p) => {
  if (!POSTINGS.includes(p.posting)) throw new Error(`Unknown package posting "${p.posting}".`);
  const quantity = p.posting === 'per_stay' ? 1 : p.posting === 'per_night' ? nights : nights * adults;
  return { packageId: p.id, code: p.code, description: p.name, quantity, unitPrice: p.price, total: cents(p.price * quantity), taxable: !!p.taxable };
});
