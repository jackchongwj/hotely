import PDFDocument from 'pdfkit';
import { alias } from 'drizzle-orm/pg-core';
import { asc, eq, inArray, or, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { invoices, invoiceLineItems, invoicePayments, reservations, guests, roomDetails, folios, folioWindows, companies, hotelSettings, users } from '../db/schema.js';
import { nextInvoiceNumber } from '../db/sequences.js';
import { invoiceTaxes } from '../utils/invoiceTaxes.js';
import { rateGroups } from '../utils/stayNights.js';
import { nightsFor } from '../services/stayRates.service.js';
import { defaultPlan, packagesOfPlan } from '../services/ratePlans.service.js';
import { packageLines } from '../utils/packages.js';
import { toClient } from '../utils/serialize.js';
import { sendInvoiceEmail } from '../services/email.service.js';
import { sendPaymentReceiptEmail, sendRefundEmail } from '../services/paymentEmails.js';
import { addPayment, addRefund, resettleInvoice, parseDeskPayment, PaymentError } from '../services/payments.service.js';
import { recordOtaPrepaid } from '../services/ota.service.js';
import { chargeIn, guestInvoiceOf, guestWindow, isCompanyInvoice, roomBlockIn, windowOfInvoice } from '../services/folioWindows.service.js';
import { METHOD_LABELS } from '../utils/paymentLabels.js';

const db = getDb();
const reservationGuest = alias(guests, 'reservation_guest');

// ─── Helpers ──────────────────────────────────────────────────────────────────

const buildLineItems = (roomType, groups, packageRows, folioRows) => {
  const items = [];

  for (const { rate, nights, total } of groups) {
    items.push({
      description: `${roomType?.name ?? 'Room'} × ${nights} night${nights !== 1 ? 's' : ''}`,
      quantity:    nights,
      unitPrice:   rate,
      total,
    });
  }

  for (const { description, quantity, unitPrice, total } of packageRows) items.push({ description, quantity, unitPrice, total });

  for (const f of folioRows) {
    items.push({
      description: `${f.category}: ${f.description}`,
      quantity:    1,
      unitPrice:   f.amount,
      total:       +f.amount.toFixed(2),
    });
  }

  return items;
};

// Builds the nested shape the client expects:
// invoice.reservationId.{customerId, roomType} + invoice.guestId, plus
// re-attaching the two child tables (lineItems ordered by position,
// payments joined to their recordedBy user and ordered chronologically —
// same order they'd have been pushed onto the old embedded array).
export const populateInvoice = async (id) => {
  if (!id) return null;
  const [row] = await db.select({
    id: invoices.id,
    invoiceNumber: invoices.invoiceNumber,
    reservationId: {
      id: reservations.id,
      reservationId: reservations.reservationId,
      companyId: reservations.companyId,
      arrivalDate: reservations.arrivalDate,
      departureDate: reservations.departureDate,
      daysOfStay: reservations.daysOfStay,
      bookingChannel: reservations.bookingChannel,
      customerId: { id: reservationGuest.id, firstName: reservationGuest.firstName, lastName: reservationGuest.lastName, email: reservationGuest.email, phone: reservationGuest.phone, customerId: reservationGuest.customerId },
      roomType: { id: roomDetails.id, name: roomDetails.name, price: roomDetails.price },
    },
    guestId: { id: guests.id, firstName: guests.firstName, lastName: guests.lastName, email: guests.email, phone: guests.phone, customerId: guests.customerId },
    window: { id: folioWindows.id, billTo: folioWindows.billTo, label: folioWindows.label, master: sql`${folioWindows.id} is not null and ${folioWindows.reservationId} is null` },
    company: { id: companies.id, name: companies.name, regNo: companies.regNo, billingContact: companies.billingContact, billingEmail: companies.billingEmail, billingAddress: companies.billingAddress },
    subtotal: invoices.subtotal,
    taxRate: invoices.taxRate,
    taxAmount: invoices.taxAmount,
    sstRate: invoices.sstRate,
    sstAmount: invoices.sstAmount,
    tourismTaxRate: invoices.tourismTaxRate,
    tourismTaxAmount: invoices.tourismTaxAmount,
    total: invoices.total,
    status: invoices.status,
    amountPaid: invoices.amountPaid,
    balance: invoices.balance,
    dueDate: invoices.dueDate,
    notes: invoices.notes,
    sentAt: invoices.sentAt,
    createdAt: invoices.createdAt,
    updatedAt: invoices.updatedAt,
  }).from(invoices)
    .leftJoin(reservations, eq(invoices.reservationId, reservations.id))
    .leftJoin(reservationGuest, eq(reservations.customerId, reservationGuest.id))
    .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
    .leftJoin(guests, eq(invoices.guestId, guests.id))
    .leftJoin(folioWindows, eq(invoices.windowId, folioWindows.id))
    .leftJoin(companies, eq(folioWindows.companyId, companies.id))
    .where(eq(invoices.id, id));
  if (!row) return null;
  // A left join that matched nothing still gives an object of nulls; make it null so a master invoice has no stay, guest or (for a guest's bill) company.
  for (const key of ['reservationId', 'guestId', 'window', 'company']) if (!row[key]?.id) row[key] = null;

  const [lineItems, paymentRows] = await Promise.all([
    db.select({ description: invoiceLineItems.description, quantity: invoiceLineItems.quantity, unitPrice: invoiceLineItems.unitPrice, total: invoiceLineItems.total })
      .from(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, id)).orderBy(asc(invoiceLineItems.position)),
    db.select({
      id: invoicePayments.id, method: invoicePayments.method, kind: invoicePayments.kind, amount: invoicePayments.amount,
      reference: invoicePayments.reference, paidAt: invoicePayments.paidAt, isDeposit: invoicePayments.isDeposit,
      provider: invoicePayments.provider, cardBrand: invoicePayments.cardBrand, cardLast4: invoicePayments.cardLast4,
      approvalCode: invoicePayments.approvalCode, walletType: invoicePayments.walletType, refundOfId: invoicePayments.refundOfId,
      receiptName: invoicePayments.receiptOriginalName, receiptUploadedAt: invoicePayments.receiptUploadedAt,
      otaName: invoicePayments.otaName, payoutStatus: invoicePayments.payoutStatus,
      payoutReceivedAt: invoicePayments.payoutReceivedAt, payoutReference: invoicePayments.payoutReference,
      recordedBy: { fname: users.fname, lname: users.lname },
    }).from(invoicePayments)
      .leftJoin(users, eq(invoicePayments.recordedById, users.id))
      .where(eq(invoicePayments.invoiceId, id)).orderBy(asc(invoicePayments.paidAt)),
  ]);

  const payments = paymentRows.map(({ receiptName, receiptUploadedAt, ...rest }) => ({
    ...rest,
    receipt: receiptName ? { originalName: receiptName, uploadedAt: receiptUploadedAt } : null,
  }));
  return { ...row, lineItems, payments };
};

// ─── Controllers ──────────────────────────────────────────────────────────────

/**
 * What one window's invoice says right now: its lines, subtotal and taxes. A window carries the stay's room block when the
 * stay routes it there (null = the guest's window) and each folio extra routed to it; taxes follow the room block, so a
 * window without it pays no SST or tourism tax.
 */
export const invoiceFigures = async (reservationId, window = null, q = db) => {
  const [reservation] = await q.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!reservation) throw new PaymentError(404, 'Reservation not found');
  const win = window ?? await guestWindow(reservationId, q);
  const [roomType] = await q.select().from(roomDetails).where(eq(roomDetails.id, reservation.roomTypeId));
  const [settings] = await q.select().from(hotelSettings).limit(1);
  const withRoom  = roomBlockIn(reservation, win);
  const nightRows = withRoom ? await nightsFor(reservationId) : [];
  const groups    = rateGroups(nightRows);
  const planId    = reservation.ratePlanId ?? (await defaultPlan()).id;
  const packageRows = withRoom ? packageLines(reservation.packageLines ?? await packagesOfPlan(planId), { nights: nightRows.length, adults: reservation.numAdults }) : [];
  const folioRows = (await q.select().from(folios).where(eq(folios.reservationId, reservationId)).orderBy(asc(folios.createdAt))).filter((f) => chargeIn(f, win));
  const lineItems = buildLineItems(roomType, groups, packageRows, folioRows);
  const subtotal  = +lineItems.reduce((s, i) => s + i.total, 0).toFixed(2);
  const [guest]   = reservation.customerId ? await q.select().from(guests).where(eq(guests.id, reservation.customerId)) : [];
  const taxablePackages = +packageRows.filter((l) => l.taxable).reduce((sum, l) => sum + l.total, 0).toFixed(2);
  const taxes     = invoiceTaxes({ subtotal, roomCharge: +groups.reduce((sum, g) => sum + g.total, 0).toFixed(2), taxablePackages, nights: nightRows.length, nationality: guest?.nationality, settings });
  return { reservation, guest: guest ?? null, window: win, lineItems, subtotal, taxes };
};

const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * The figures for any window. A stay's own window is that stay's `invoiceFigures`. A master window has no stay: it gathers every stay
 * that routes its room block or an extra to it, each worked out on its own (nationality, and so tourism tax, is per guest), with
 * each line starting with the reservation code and guest so the company can tell the rooms apart.
 */
export const windowFigures = async (window, q = db) => {
  if (window.reservationId) return invoiceFigures(window.reservationId, window, q);
  const ids = [...new Set([
    ...(await q.select({ id: reservations.id }).from(reservations).where(eq(reservations.roomWindowId, window.id))).map((r) => r.id),
    ...(await q.select({ id: folios.reservationId }).from(folios).where(eq(folios.windowId, window.id))).map((r) => r.id),
  ])];
  const stays = ids.length ? await q.select({ id: reservations.id }).from(reservations).where(inArray(reservations.id, ids)).orderBy(asc(reservations.arrivalDate), asc(reservations.reservationId)) : [];
  const parts = [];
  for (const stay of stays) parts.push(await invoiceFigures(stay.id, window, q));
  const [settings] = await q.select().from(hotelSettings).limit(1);
  const sum = (pick) => cents(parts.reduce((total, p) => total + pick(p), 0));
  const lineItems = parts.flatMap((p) => {
    const name = `${p.guest?.firstName ?? ''} ${p.guest?.lastName ?? ''}`.trim();
    return p.lineItems.map((li) => ({ ...li, description: `${p.reservation.reservationId}${name ? ` ${name}` : ''}: ${li.description}` }));
  });
  const taxes = {
    ...invoiceTaxes({ subtotal: 0, roomCharge: 0, nights: 0, settings }),
    taxAmount: sum((p) => p.taxes.taxAmount), sstAmount: sum((p) => p.taxes.sstAmount), tourismTaxAmount: sum((p) => p.taxes.tourismTaxAmount),
    tourismTaxRate: Math.max(0, ...parts.map((p) => p.taxes.tourismTaxRate)), total: sum((p) => p.taxes.total),
  };
  const lastDeparture = parts.map((p) => p.reservation.departureDate).filter(Boolean).sort().at(-1) ?? null;
  return { reservation: null, guest: null, window, lineItems, subtotal: sum((p) => p.subtotal), taxes, dueDate: lastDeparture };
};

/** Replaces an invoice's lines and totals with these figures. The caller settles the balance afterwards. */
export const writeInvoiceFigures = async (q, invoiceId, { lineItems, subtotal, taxes }) => {
  await q.delete(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, invoiceId));
  if (lineItems.length) await q.insert(invoiceLineItems).values(lineItems.map((li, position) => ({ ...li, invoiceId, position })));
  await q.update(invoices).set({ subtotal, ...taxes, updatedAt: new Date() }).where(eq(invoices.id, invoiceId));
};

/**
 * Brings an existing invoice up to date with the stay: nights added by an extension and charges posted to the folio since it was made.
 * Payments are kept; the balance and status are worked out again. Returns whether anything changed.
 */
export const refreshInvoice = async (invoiceId) => {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice || invoice.status === 'void') return false;
  const figures = await windowFigures(await windowOfInvoice(invoice));
  const { lineItems, taxes } = figures;
  const stored = await db.select({ description: invoiceLineItems.description, total: invoiceLineItems.total })
    .from(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, invoiceId)).orderBy(asc(invoiceLineItems.position));
  const same = stored.length === lineItems.length && stored.every((l, i) => l.description === lineItems[i].description && l.total === lineItems[i].total)
    && invoice.total === taxes.total;
  if (same) return false;
  await db.transaction((tx) => writeInvoiceFigures(tx, invoiceId, figures));
  await resettleInvoice(invoiceId);
  return true;
};

/** Brings every invoice of a stay up to date, for when a charge is posted or taken off the folio. */
export const refreshStayInvoices = async (reservationId, windowIds = []) => {
  const wanted = windowIds.filter(Boolean);
  const rows = await db.select({ id: invoices.id }).from(invoices)
    .where(wanted.length ? or(eq(invoices.reservationId, reservationId), inArray(invoices.windowId, wanted)) : eq(invoices.reservationId, reservationId));
  for (const { id } of rows) await refreshInvoice(id);
};

/** Inserts a window's first invoice from what is routed to it. Runs inside the stay's lock. */
const createWindowInvoice = async (tx, window) => {
  const { reservation, dueDate, lineItems, subtotal, taxes } = await windowFigures(window, tx);
  let due = reservation?.departureDate ?? dueDate ?? null;
  if (due && window.billTo === 'company' && window.companyId) {
    // A company pays on its terms, counted from the day the stay ends.
    const [company] = await tx.select({ termsDays: companies.termsDays }).from(companies).where(eq(companies.id, window.companyId));
    due = new Date(due);
    due.setUTCDate(due.getUTCDate() + (company?.termsDays ?? 0));
  }
  const [invoice] = await tx.insert(invoices).values({
    invoiceNumber: await nextInvoiceNumber(),
    windowId: window.id,
    reservationId: window.reservationId,
    guestId: reservation?.customerId ?? null,
    subtotal,
    ...taxes,
    amountPaid: 0,
    balance: taxes.total,
    dueDate: due,
    status: taxes.total > 0 ? 'draft' : 'paid',
  }).returning();
  if (lineItems.length) await tx.insert(invoiceLineItems).values(lineItems.map((li, position) => ({ ...li, invoiceId: invoice.id, position })));
  return invoice;
};

/** The stay's lock: one at a time per stay, so two requests at once cannot make two invoices or cross a move. */
export const lockStay = (tx, reservationId) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`invoice:${reservationId}`}))`);

/** The invoice for a stay, created from the room price and folio charges the first time it is asked for. */
export const ensureInvoice = async (reservationId) => db.transaction(async (tx) => {
  await lockStay(tx, reservationId);
  const existing = await guestInvoiceOf(reservationId, tx);
  if (existing) {
    if (existing.windowId) return { invoice: existing, created: false };
    const window = await guestWindow(reservationId, tx);
    const [upgraded] = await tx.update(invoices).set({ windowId: window.id }).where(eq(invoices.id, existing.id)).returning();
    return { invoice: upgraded, created: false };
  }
  const [reservation] = await tx.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, reservationId));
  if (!reservation) throw new PaymentError(404, 'Reservation not found');
  return { invoice: await createWindowInvoice(tx, await guestWindow(reservationId, tx)), created: true };
});

/** The invoice of any window of a stay (the guest's or a company's), made the first time it is asked for. */
export const ensureWindowInvoice = async (windowId) => {
  const [window] = await db.select().from(folioWindows).where(eq(folioWindows.id, windowId));
  if (!window) throw new PaymentError(404, 'Window not found');
  if (window.billTo === 'guest') return ensureInvoice(window.reservationId);
  return db.transaction(async (tx) => {
    await lockStay(tx, window.reservationId ?? `master:${window.id}`);
    const [existing] = await tx.select().from(invoices).where(eq(invoices.windowId, window.id));
    if (existing) return { invoice: existing, created: false };
    return { invoice: await createWindowInvoice(tx, window), created: true };
  });
};

/**
 * A company's invoice is what it owes, so it has to exist as soon as something is billed to it, not only when someone opens it.
 * Makes it when the window has anything to pay; a window with nothing on it gets none. Never fails the caller's request.
 */
export const ensureOwedInvoice = async (windowId) => {
  try {
    const [window] = await db.select().from(folioWindows).where(eq(folioWindows.id, windowId));
    if (!window || window.billTo !== 'company') return;
    const [existing] = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.windowId, windowId));
    if (existing) return;
    if ((await windowFigures(window)).taxes.total > 0) await ensureWindowInvoice(windowId);
  } catch (err) {
    console.error('Could not make the company invoice for a window:', err.message);
  }
};

export const getOrCreateInvoice = async (req, res) => {
  try {
    const { invoice, created } = await ensureInvoice(req.params.reservationId);
    res.status(created ? 201 : 200).json({ invoice: toClient(await populateInvoice(invoice.id)) });
  } catch (error) {
    res.status(error instanceof PaymentError ? error.status : 400).json({ message: error.message });
  }
};

export const getOrCreateWindowInvoice = async (req, res) => {
  try {
    const { invoice, created } = await ensureWindowInvoice(req.params.windowId);
    res.status(created ? 201 : 200).json({ invoice: toClient(await populateInvoice(invoice.id)) });
  } catch (error) {
    res.status(error instanceof PaymentError ? error.status : 400).json({ message: error.message });
  }
};

const paymentFailure = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message, ...error.extra });
  return res.status(400).json({ message: error.message });
};

export const recordPayment = async (req, res) => {
  try {
    const { payment, invoice } = req.body?.method === 'ota'
      ? await recordOtaPrepaid(req.params.id, req.body, { recordedById: req.user?.id })
      : await addPayment(req.params.id, parseDeskPayment(req.body), { recordedById: req.user?.id });

    // Fire-and-forget receipt email
    if (!(await isCompanyInvoice(invoice.id))) {
      const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
      sendPaymentReceiptEmail(guest, invoice, payment);
    }

    res.json({ invoice: toClient(await populateInvoice(req.params.id)) });
  } catch (error) {
    paymentFailure(res, error);
  }
};

export const refundPayment = async (req, res) => {
  try {
    const { refund, invoice, onlineRefundNeeded } = await addRefund(req.params.id, req.body ?? {}, { recordedById: req.user?.id });
    // The refund is already made; telling the guest must never turn it into an error.
    (invoice.guestId ? db.select().from(guests).where(eq(guests.id, invoice.guestId)) : Promise.resolve([null]))
      .then(([guest]) => sendRefundEmail(guest, invoice, refund)).catch(() => {});
    res.json({ invoice: toClient(await populateInvoice(req.params.id)), onlineRefundNeeded });
  } catch (error) {
    paymentFailure(res, error);
  }
};

export const voidInvoice = async (req, res) => {
  try {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, req.params.id));
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' });
    if (invoice.status === 'paid') return res.status(400).json({ message: 'Cannot void a paid invoice' });
    await db.update(invoices).set({ status: 'void' }).where(eq(invoices.id, invoice.id));
    res.json({ invoice: toClient(await populateInvoice(invoice.id)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const sendInvoice = async (req, res) => {
  try {
    const invoice = await populateInvoice(req.params.id);
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' });

    // A company's invoice goes to the company's billing email, never to the guest.
    const company = invoice.window?.billTo === 'company' ? invoice.company : null;
    const guest = company ? { firstName: company.name, lastName: '', email: company.billingEmail } : invoice.guestId;
    if (company && !company.billingEmail) return res.status(400).json({ message: `${company.name} has no billing email. Add one on the Companies page.` });
    if (!guest?.email) return res.status(400).json({ message: 'Guest has no email address' });

    const [settings] = await db.select().from(hotelSettings).limit(1);
    const pdfBuffer = await buildPDFBuffer(invoice, settings ?? {});

    await sendInvoiceEmail(guest, invoice, pdfBuffer);

    if (invoice.status === 'draft') {
      await db.update(invoices).set({ status: 'sent', sentAt: new Date() }).where(eq(invoices.id, invoice.id));
    }

    res.json({ message: 'Invoice sent', invoice: toClient(await populateInvoice(invoice.id)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ─── PDF ──────────────────────────────────────────────────────────────────────

const STATUS_WATERMARK = { paid: 'PAID', void: 'VOID', partial: 'PARTIAL' };
const STATUS_COLOUR    = { paid: '#16a34a', void: '#dc2626', partial: '#d97706', draft: '#6b7280', sent: '#2563eb' };

async function buildPDFBuffer(invoice, settings) {
  return new Promise((resolve, reject) => {
    const doc    = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end',  () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const sym  = settings.currencySymbol ?? '$';
    const fmt  = (n) => `${sym}${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;
    const line = (y) => doc.moveTo(50, y).lineTo(545, y).stroke('#e5e7eb');
    const W    = 495;

    // ── Watermark ──────────────────────────────────────────────────────────
    const wm = STATUS_WATERMARK[invoice.status];
    if (wm) {
      doc.save();
      doc.opacity(0.07)
         .font('Helvetica-Bold')
         .fontSize(90)
         .fillColor(STATUS_COLOUR[invoice.status] ?? '#000')
         .rotate(-40, { origin: [297, 420] })
         .text(wm, 50, 320, { align: 'center', width: W });
      doc.restore();
    }

    // ── Header ─────────────────────────────────────────────────────────────
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#111827')
       .text(settings.name || 'Hotel', { align: 'center' });
    if (settings.address) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(settings.address, { align: 'center' });
    if (settings.phone)   doc.text(`Tel: ${settings.phone}`, { align: 'center' });
    if (settings.email)   doc.text(settings.email, { align: 'center' });
    doc.moveDown(0.5);
    line(doc.y); doc.moveDown(0.5);

    // ── Invoice title + meta ───────────────────────────────────────────────
    const issued   = new Date(invoice.createdAt).toLocaleDateString('en-MY', { day:'2-digit', month:'short', year:'numeric' });
    const due      = invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString('en-MY', { day:'2-digit', month:'short', year:'numeric' }) : '—';
    const statusLbl = invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1);

    doc.font('Helvetica-Bold').fontSize(16).fillColor('#111827').text('INVOICE', { align: 'center' });
    doc.moveDown(0.4);

    // Two-column meta
    const metaLeft  = 50;
    const metaRight = 320;
    const metaY     = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280')
       .text('INVOICE NO.',   metaLeft,  metaY)
       .text('DATE ISSUED',   metaLeft,  metaY + 14)
       .text('DUE DATE',      metaLeft,  metaY + 28);
    doc.font('Helvetica').fontSize(9).fillColor('#111827')
       .text(invoice.invoiceNumber,  metaLeft  + 80, metaY)
       .text(issued,                 metaLeft  + 80, metaY + 14)
       .text(due,                    metaLeft  + 80, metaY + 28);

    doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280')
       .text('STATUS', metaRight, metaY);
    doc.font('Helvetica-Bold').fontSize(11)
       .fillColor(STATUS_COLOUR[invoice.status] ?? '#111827')
       .text(statusLbl, metaRight + 50, metaY - 1);

    doc.y = metaY + 42;
    doc.moveDown(0.5);
    line(doc.y); doc.moveDown(0.5);

    // ── Bill To ────────────────────────────────────────────────────────────
    const guest = invoice.guestId;
    const company = invoice.window?.billTo === 'company' ? invoice.company : null;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280').text('BILL TO');
    if (company) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text(company.name);
      for (const part of [company.billingContact && `Attn: ${company.billingContact}`, company.billingAddress, company.billingEmail, company.regNo && `Reg. no. ${company.regNo}`]) {
        if (part) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(part);
      }
      if (invoice.window?.master) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(`Group folio: ${invoice.window.label}`);
    } else {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827')
         .text(`${guest?.firstName ?? ''} ${guest?.lastName ?? ''}`.trim() || 'Guest');
      if (guest?.email) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(guest.email);
      if (guest?.phone) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(guest.phone);
    }
    const res = invoice.reservationId;
    if (res?.reservationId) {
      doc.font('Helvetica').fontSize(9).fillColor('#6b7280')
         .text(`Reservation: ${res.reservationId}`);
    }
    doc.moveDown(0.8);
    line(doc.y); doc.moveDown(0.5);

    // ── Line items table ───────────────────────────────────────────────────
    const COL = { desc: 50, qty: 320, unit: 375, total: 460 };
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#6b7280')
       .text('DESCRIPTION', COL.desc, doc.y)
       .text('QTY',         COL.qty,  doc.y - 9, { width: 40, align: 'right' })
       .text('UNIT PRICE',  COL.unit, doc.y - 9, { width: 70, align: 'right' })
       .text('TOTAL',       COL.total,doc.y - 9, { width: 85, align: 'right' });
    doc.moveDown(0.3);
    line(doc.y); doc.moveDown(0.3);

    for (const item of invoice.lineItems) {
      const y = doc.y;
      doc.font('Helvetica').fontSize(9).fillColor('#111827')
         .text(item.description, COL.desc, y, { width: 260 })
         .text(String(item.quantity), COL.qty,  y, { width: 40,  align: 'right' })
         .text(fmt(item.unitPrice),  COL.unit, y, { width: 70,  align: 'right' })
         .text(fmt(item.total),      COL.total,y, { width: 85,  align: 'right' });
      doc.moveDown(0.5);
    }

    doc.moveDown(0.2); line(doc.y); doc.moveDown(0.3);

    // Totals
    const totRow = (label, val, bold = false) => {
      const font = bold ? 'Helvetica-Bold' : 'Helvetica';
      const y = doc.y;
      doc.font(font).fontSize(bold ? 10 : 9).fillColor('#111827')
         .text(label, 350, y, { width: 110, align: 'right' })
         .text(val,   460, y, { width: 85,  align: 'right' });
      doc.moveDown(0.4);
    };

    totRow('Subtotal', fmt(invoice.subtotal));
    if (invoice.taxRate > 0) totRow(`Tax (${invoice.taxRate}%)`, fmt(invoice.taxAmount));
    if (invoice.sstRate > 0) totRow(`SST (${invoice.sstRate}%)`, fmt(invoice.sstAmount));
    if (invoice.tourismTaxAmount > 0) totRow('Tourism tax', fmt(invoice.tourismTaxAmount));
    doc.moveDown(0.1); line(doc.y); doc.moveDown(0.3);
    totRow('TOTAL', fmt(invoice.total), true);
    if (invoice.amountPaid > 0) {
      totRow('Amount Paid', `(${fmt(invoice.amountPaid)})`);
      doc.moveDown(0.1); line(doc.y); doc.moveDown(0.3);
      totRow('BALANCE DUE', fmt(invoice.balance), true);
    }

    // ── Payment history ────────────────────────────────────────────────────
    if (invoice.payments?.length > 0) {
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280').text('PAYMENT HISTORY');
      doc.moveDown(0.3);
      line(doc.y); doc.moveDown(0.3);
      for (const p of invoice.payments) {
        const y = doc.y;
        const date = new Date(p.paidAt).toLocaleDateString('en-MY', { day:'2-digit', month:'short', year:'numeric' });
        doc.font('Helvetica').fontSize(8).fillColor('#111827')
           .text(date,                         50,  y, { width: 80 })
           .text(`${METHOD_LABELS[p.method] ?? p.method}${p.kind === 'refund' ? ' (refund)' : ''}`, 135, y, { width: 130 })
           .text(p.reference || '—',           270, y, { width: 130 })
           .text(`${p.kind === 'refund' ? '-' : ''}${fmt(p.amount)}`, 460, y, { width: 85, align: 'right' });
        doc.moveDown(0.45);
      }
    }

    // ── Bank transfer instructions (if balance > 0 and not void) ──────────
    if (invoice.balance > 0 && invoice.status !== 'void' && invoice.status !== 'paid') {
      doc.moveDown(0.8);
      const bkY = doc.y;
      doc.rect(50, bkY, W, 80).fillAndStroke('#f0fdf4', '#bbf7d0');
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#166534')
         .text('BANK TRANSFER DETAILS', 62, bkY + 10);
      doc.font('Helvetica').fontSize(8.5).fillColor('#14532d')
         .text(`Bank:            ${settings.bankName || 'Maybank'}`,          62, bkY + 24)
         .text(`Account Name:    ${settings.bankAccountName || ''}`, 62, bkY + 36)
         .text(`Account Number:  ${settings.bankAccountNumber || ''}`,     62, bkY + 48)
         .text(`Reference:       ${invoice.invoiceNumber}`,                   62, bkY + 60);
      doc.y = bkY + 88;
    }

    // ── Footer ─────────────────────────────────────────────────────────────
    doc.moveDown(1);
    doc.font('Helvetica').fontSize(8).fillColor('#9ca3af')
       .text('Thank you for your business. Please include the invoice number as payment reference.', { align: 'center' });

    doc.end();
  });
}

export const getInvoicePDF = async (req, res) => {
  try {
    const invoice  = await populateInvoice(req.params.id);
    if (!invoice) return res.status(404).json({ message: 'Invoice not found' });
    const [settings] = await db.select().from(hotelSettings).limit(1);
    const buffer   = await buildPDFBuffer(invoice, settings ?? {});
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    res.send(buffer);
  } catch (error) {
    if (!res.headersSent) res.status(500).json({ message: error.message });
  }
};
