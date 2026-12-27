// Payment channels: the ledger (cash, card, wallet, transfer), refunds, pay links, gateway webhooks and card holds.
// Creates its own user, guest, room type and room in DATABASE_URL and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';
import { billplzSignature } from '../payments/billplz.js';
import { stripeSignatureHeader } from '../payments/stripe.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5106;
const uploadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../uploads');
const GATEWAY_PORT = 5107;
const BILLPLZ_SIGNATURE_KEY = 'bp_sig_test';
const STRIPE_WEBHOOK_SECRET = 'whsec_test';
const base = `http://localhost:${PORT}`;
const surname = 'Paytest';
const startedAt = new Date();
let server, gateway, db, admin, staff, guest, roomType, room, adminCookie, staffCookie;
const gatewayRequests = [];
const gatewayMode = { fail: false };

// Stands in for Billplz and Stripe so the checkout calls can be seen without any account or network.
const startFakeGateway = () => new Promise((resolve) => {
  let issued = 0;
  const fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      issued += 1;
      gatewayRequests.push({ url: req.url, auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(raw)) });
      res.setHeader('Content-Type', 'application/json');
      if (gatewayMode.fail) { res.statusCode = 500; return res.end('{}'); }
      if (req.url.startsWith('/billplz/v3/bills')) res.end(JSON.stringify({ id: `bill_${issued}`, url: `https://billplz.test/bills/bill_${issued}` }));
      else if (req.url.startsWith('/stripe/v1/checkout/sessions')) res.end(JSON.stringify({ id: `cs_test_${issued}`, url: `https://checkout.stripe.test/c/cs_test_${issued}` }));
      else { res.statusCode = 404; res.end('{}'); }
    });
  });
  fake.listen(GATEWAY_PORT, () => resolve(fake));
});

const cookieFor = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;

const call = async (method, path, { body, cookie = adminCookie, headers = {}, raw } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(raw === undefined && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...headers },
    body: raw ?? (body && JSON.stringify(body)),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
};

const removeFixtures = async () => {
  const [oldType] = await db.select().from(s.roomDetails).where(eq(s.roomDetails.name, `${surname} Suite`));
  if (oldType) {
    const booked = await db.select().from(s.reservations).where(eq(s.reservations.roomTypeId, oldType.id));
    const ids = booked.map((r) => r.id);
    const oldRooms = await db.select().from(s.rooms).where(eq(s.rooms.roomTypeId, oldType.id));
    const roomIds = oldRooms.map((r) => r.id);
    if (roomIds.length) {
      await db.update(s.rooms).set({ currentReservationId: null }).where(inArray(s.rooms.id, roomIds));
      await db.delete(s.housekeeping).where(inArray(s.housekeeping.roomId, roomIds));
    }
    if (ids.length) {
      await db.delete(s.cardHolds).where(inArray(s.cardHolds.reservationId, ids));
      const invs = await db.select().from(s.invoices).where(inArray(s.invoices.reservationId, ids));
      for (const inv of invs) {
        const rows = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, inv.id));
        for (const row of rows) if (row.receiptFilename) fs.rmSync(path.join(uploadsDir, row.receiptFilename), { force: true });
      }
      if (invs.length) await db.delete(s.paymentLinks).where(inArray(s.paymentLinks.invoiceId, invs.map((i) => i.id)));
      await db.delete(s.invoices).where(inArray(s.invoices.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
    if (roomIds.length) await db.delete(s.rooms).where(inArray(s.rooms.id, roomIds));
    await db.delete(s.roomDetails).where(eq(s.roomDetails.id, oldType.id));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  await db.delete(s.notifications).where(like(s.notifications.message, `%${surname}%`));
  const [oldUser] = await db.select().from(s.users).where(eq(s.users.email, 'paytest@example.com'));
  if (oldUser) {
    for (const table of [s.notifications, s.activityLogs, s.refreshTokens]) await db.delete(table).where(eq(table.userId, oldUser.id));
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, oldUser.id));
    await db.delete(s.users).where(eq(s.users.id, oldUser.id));
  }
};

let stayNumber = 0;
const dayOffset = (days) => new Date(Date.UTC(2036, 4, 1 + days)).toISOString().slice(0, 10);
// A fresh booking with its own invoice, priced at two nights of the test room type (200 before tax).
// Each booking gets its own dates because the room type has a single room.
const newInvoice = async ({ arrivalDate, departureDate, bookingChannel = 'Walk-in' } = {}) => {
  const arrival = stayNumber * 3;
  stayNumber += 1;
  const booked = await call('POST', '/api/reservation-list', {
    body: { customerId: 'CPAY', roomType: roomType.id, arrivalDate: arrivalDate ?? dayOffset(arrival), departureDate: departureDate ?? dayOffset(arrival + 2), numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel },
  });
  assert.equal(booked.status, 201, JSON.stringify(booked.body));
  const reservation = booked.body.reservation;
  const invoice = (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;
  return { reservation, invoice };
};
const pay = (invoice, body, cookie = adminCookie) => call('POST', `/api/invoices/${invoice._id}/payment`, { body, cookie });
const rowOf = async (invoice) => (await db.select().from(s.invoices).where(eq(s.invoices.id, invoice._id)))[0];

before(async () => {
  db = getDb();
  await removeFixtures();
  const hash = await bcrypt.hash('Password@123', 10);
  [staff] = await db.insert(s.users).values({ fname: 'Pay', lname: surname, email: 'paytest@example.com', role: 'User', password: hash }).returning();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin);
  staffCookie = cookieFor(staff);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CPAY', firstName: 'Pay', lastName: surname, phone: '0100000001', email: 'pay-guest@example.com',
    identification: 'PAY-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 100 }).returning();
  [room] = await db.insert(s.rooms).values({ roomNumber: 99980, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
  gateway = await startFakeGateway();
  server = await startServer(PORT, {
    PAYMENTS_SANDBOX: '1', PUBLIC_APP_URL: 'http://localhost:5173', PUBLIC_API_URL: `http://localhost:${PORT}`,
    BILLPLZ_API_KEY: 'bp_key', BILLPLZ_COLLECTION_ID: 'col_1', BILLPLZ_X_SIGNATURE_KEY: BILLPLZ_SIGNATURE_KEY, BILLPLZ_API_URL: `http://localhost:${GATEWAY_PORT}/billplz`,
    STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET, STRIPE_API_URL: `http://localhost:${GATEWAY_PORT}/stripe`,
  });
});

after(async () => {
  await stopServer(server);
  await new Promise((resolve) => gateway.close(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('taking payments at the desk', () => {
  test('a card payment keeps the brand, last four digits and approval code from the terminal', async () => {
    const { invoice } = await newInvoice();
    const res = await pay(invoice, { method: 'card', amount: 50, cardBrand: 'Visa', cardLast4: '4242', approvalCode: 'A1B2C3' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const payment = res.body.invoice.payments.at(-1);
    assert.equal(payment.method, 'card');
    assert.equal(payment.cardBrand, 'Visa');
    assert.equal(payment.cardLast4, '4242');
    assert.equal(payment.approvalCode, 'A1B2C3');
    assert.equal(res.body.invoice.status, 'partial');
  });

  test('a wallet payment records which wallet was tapped', async () => {
    const { invoice } = await newInvoice();
    const res = await pay(invoice, { method: 'wallet', amount: 20, walletType: 'Apple Pay', approvalCode: 'W123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.invoice.payments.at(-1).walletType, 'Apple Pay');
  });

  test('the old "ewallet" name is still accepted and stored as a wallet payment', async () => {
    const { invoice } = await newInvoice();
    const res = await pay(invoice, { method: 'ewallet', amount: 10, walletType: 'Google Pay', approvalCode: 'G1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.invoice.payments.at(-1).method, 'wallet');
  });

  test('card and wallet payments need an approval code, and last four must be four digits', async () => {
    const { invoice } = await newInvoice();
    assert.equal((await pay(invoice, { method: 'card', amount: 10, cardLast4: '4242' })).status, 400);
    assert.equal((await pay(invoice, { method: 'card', amount: 10, approvalCode: 'X', cardLast4: '42' })).status, 400);
    assert.equal((await pay(invoice, { method: 'wallet', amount: 10, approvalCode: 'X' })).status, 400, 'wallet type is required');
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });

  test('an unknown channel, and the online channel, cannot be recorded by hand', async () => {
    const { invoice } = await newInvoice();
    assert.equal((await pay(invoice, { method: 'crypto', amount: 10 })).status, 400);
    assert.equal((await pay(invoice, { method: 'online', amount: 10 })).status, 400);
  });

  test('the invoice totals follow the ledger, however many payments are recorded', async () => {
    const { invoice } = await newInvoice();
    await pay(invoice, { method: 'cash', amount: 30 });
    await pay(invoice, { method: 'bank_transfer', amount: 20, reference: 'TRF-1' });
    const row = await rowOf(invoice);
    assert.equal(row.amountPaid, 50);
    assert.equal(row.balance, +(invoice.total - 50).toFixed(2));
  });

  test('a payment from staff waits for approval and records nothing until then', async () => {
    const { invoice } = await newInvoice();
    const res = await pay(invoice, { method: 'cash', amount: 25 }, staffCookie);
    assert.equal(res.status, 202);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });
});

describe('refunds', () => {
  test('a refund returns money on a payment and reopens the balance', async () => {
    const { invoice } = await newInvoice();
    const paid = await pay(invoice, { method: 'card', amount: invoice.total, cardBrand: 'Visa', cardLast4: '1111', approvalCode: 'R1' });
    assert.equal(paid.body.invoice.status, 'paid');
    const payment = paid.body.invoice.payments.at(-1);
    const res = await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 60, reason: 'Guest left early' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.invoice.status, 'partial');
    assert.equal(res.body.invoice.amountPaid, +(invoice.total - 60).toFixed(2));
    assert.equal(res.body.invoice.balance, 60);
    const refund = res.body.invoice.payments.find((p) => p.kind === 'refund');
    assert.equal(refund.amount, 60);
    assert.equal(refund.method, 'card');
    assert.match(refund.reference, /Guest left early/);
  });

  test('refunds cannot exceed what is left on that payment', async () => {
    const { invoice } = await newInvoice();
    const paid = await pay(invoice, { method: 'cash', amount: 100 });
    const payment = paid.body.invoice.payments.at(-1);
    const refund = (amount) => call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount, reason: 'test' } });
    assert.equal((await refund(70)).status, 200);
    assert.equal((await refund(40)).status, 400, 'only 30 remains');
    assert.equal((await refund(30)).status, 200);
    assert.equal((await refund(0.01)).status, 400);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });

  test('a refund needs a reason, and a refund row cannot itself be refunded', async () => {
    const { invoice } = await newInvoice();
    const paid = await pay(invoice, { method: 'cash', amount: 50 });
    const payment = paid.body.invoice.payments.at(-1);
    assert.equal((await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 10 } })).status, 400);
    const done = await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 10, reason: 'x' } });
    const refundRow = done.body.invoice.payments.find((p) => p.kind === 'refund');
    assert.equal((await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: refundRow._id, amount: 5, reason: 'x' } })).status, 400);
  });

  test('a refund filed by staff waits for an administrator', async () => {
    const { invoice } = await newInvoice();
    const paid = await pay(invoice, { method: 'cash', amount: 50 });
    const payment = paid.body.invoice.payments.at(-1);
    const res = await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 10, reason: 'x' }, cookie: staffCookie });
    assert.equal(res.status, 202);
    assert.equal((await rowOf(invoice)).amountPaid, 50);
  });
});

// ── Pay links and gateways ──────────────────────────────────────────────────────

const makeLink = async (invoice, body = {}, cookie = adminCookie) => call('POST', `/api/invoices/${invoice._id}/payment-links`, { body, cookie });
const publicLink = (token) => call('GET', `/api/public/pay/${token}`, { cookie: null });
const checkout = (token, provider) => call('POST', `/api/public/pay/${token}/checkout`, { body: { provider }, cookie: null });

const billplzCallback = (link, overrides = {}) => {
  const params = {
    id: link.providerRef, collection_id: 'col_1', paid: 'true', state: 'paid', amount: String(Math.round(link.amount * 100)),
    paid_amount: String(Math.round(link.amount * 100)), email: 'pay-guest@example.com', name: 'Pay Paytest',
    url: link.providerUrl, paid_at: '2036-05-01 10:00:00 +0800', reference_1: link._id, ...overrides,
  };
  return new URLSearchParams({ ...params, x_signature: overrides.x_signature ?? billplzSignature(params, BILLPLZ_SIGNATURE_KEY) }).toString();
};
const sendBillplz = (formBody) => call('POST', '/api/webhooks/billplz', { raw: formBody, cookie: null, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

const stripePayload = (link, overrides = {}) => JSON.stringify({
  id: 'evt_x', type: 'checkout.session.completed',
  data: { object: { id: link.providerRef, payment_status: 'paid', amount_total: Math.round(link.amount * 100), currency: 'myr', client_reference_id: link._id, ...overrides } },
});
const sendStripe = (payload, header) => call('POST', '/api/webhooks/stripe', { raw: payload, cookie: null, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': header ?? stripeSignatureHeader(Buffer.from(payload), STRIPE_WEBHOOK_SECRET) } });

describe('pay links', () => {
  test('staff create a link for the balance, with a hard-to-guess address on the pay page', async () => {
    const { invoice } = await newInvoice();
    const res = await makeLink(invoice, {}, staffCookie);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { link } = res.body;
    assert.equal(link.amount, invoice.total);
    assert.equal(link.status, 'pending');
    assert.ok(link.token.length >= 30);
    assert.equal(link.payUrl, `http://localhost:5173/pay/${link.token}`);
    assert.ok(new Date(link.expiresAt) > new Date());
  });

  test('a link can be for part of the balance but never more than is owed, and not on a settled invoice', async () => {
    const { invoice } = await newInvoice();
    assert.equal((await makeLink(invoice, { amount: 50 })).body.link.amount, 50);
    assert.equal((await makeLink(invoice, { amount: invoice.total + 1 })).status, 400);
    assert.equal((await makeLink(invoice, { amount: 0 })).status, 400);
    await pay(invoice, { method: 'cash', amount: invoice.total });
    assert.equal((await makeLink(invoice)).status, 400);
  });

  test('the pay page works without signing in and shows only what the guest needs', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    const res = await publicLink(link.token);
    assert.equal(res.status, 200);
    assert.equal(res.body.invoice.invoiceNumber, invoice.invoiceNumber);
    assert.equal(res.body.link.amount, invoice.total);
    assert.deepEqual(res.body.providers.map((p) => p.id).sort(), ['billplz', 'sandbox', 'stripe']);
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes('pay-guest@example.com') && !text.includes('0100000001'), 'no guest contact details on a public page');
    assert.equal((await publicLink('not-a-real-token')).status, 404);
  });

  test('an expired link says so and cannot start a checkout', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    await db.update(s.paymentLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(s.paymentLinks.id, link._id));
    assert.equal((await publicLink(link.token)).body.link.status, 'expired');
    assert.equal((await checkout(link.token, 'billplz')).status, 410);
  });

  test('a cancelled link cannot be paid', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    assert.equal((await call('POST', `/api/payment-links/${link._id}/cancel`)).status, 200);
    assert.equal((await publicLink(link.token)).body.link.status, 'cancelled');
    assert.equal((await checkout(link.token, 'stripe')).status, 410);
  });

  test('a gateway that is not on offer is refused', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    assert.equal((await checkout(link.token, 'paypal')).status, 400);
  });
});

describe('Billplz', () => {
  const start = async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    const res = await checkout(link.token, 'billplz');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0];
    return { invoice, link: { ...link, ...row, _id: link._id }, url: res.body.url };
  };

  test('starting a checkout creates a bill in sen, tagged with our link id, and sends the guest to it', async () => {
    const before = gatewayRequests.length;
    const { invoice, link, url } = await start();
    const sent = gatewayRequests.at(-1);
    assert.equal(gatewayRequests.length, before + 1);
    assert.equal(sent.url, '/billplz/v3/bills');
    assert.equal(sent.auth, `Basic ${Buffer.from('bp_key:').toString('base64')}`);
    assert.equal(sent.form.collection_id, 'col_1');
    assert.equal(sent.form.amount, String(Math.round(invoice.total * 100)));
    assert.equal(sent.form.reference_1, link._id);
    assert.equal(sent.form.email, 'pay-guest@example.com');
    assert.equal(sent.form.callback_url, `http://localhost:${PORT}/api/webhooks/billplz`);
    assert.match(sent.form.redirect_url, new RegExp(`/pay/${link.token}`));
    assert.match(url, /^https:\/\/billplz\.test\/bills\/bill_\d+$/);
    assert.equal(link.provider, 'billplz');
  });

  test('a signed paid callback settles the invoice and marks the link paid', async () => {
    const { invoice, link } = await start();
    const res = await sendBillplz(billplzCallback(link));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await rowOf(invoice);
    assert.equal(row.status, 'paid');
    assert.equal(row.amountPaid, invoice.total);
    const [payment] = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id));
    assert.equal(payment.method, 'online');
    assert.equal(payment.provider, 'billplz');
    assert.equal(payment.providerRef, link.providerRef);
    assert.equal((await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0].status, 'paid');
  });

  test('the same callback arriving twice records the payment once', async () => {
    const { invoice, link } = await start();
    const body = billplzCallback(link);
    assert.equal((await sendBillplz(body)).status, 200);
    assert.equal((await sendBillplz(body)).status, 200);
    const rows = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id));
    assert.equal(rows.length, 1);
    assert.equal((await rowOf(invoice)).amountPaid, invoice.total);
  });

  test('a callback with a bad signature is refused and records nothing', async () => {
    const { invoice, link } = await start();
    const res = await sendBillplz(billplzCallback(link, { x_signature: 'f'.repeat(64) }));
    assert.equal(res.status, 401);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });

  test('a callback for a bill that is not paid records nothing', async () => {
    const { invoice, link } = await start();
    const res = await sendBillplz(billplzCallback(link, { paid: 'false', state: 'due', paid_amount: '0' }));
    assert.equal(res.status, 200);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
    assert.equal((await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0].status, 'pending');
  });

  test('a callback for a link we do not know is accepted quietly so the gateway stops retrying', async () => {
    const { link } = await start();
    const res = await sendBillplz(billplzCallback({ ...link, _id: '00000000-0000-0000-0000-000000000000', providerRef: 'bill_unknown' }));
    assert.equal(res.status, 200);
  });

  test('a part-payment link leaves the rest of the invoice open', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice, { amount: 80 })).body;
    await checkout(link.token, 'billplz');
    const row = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0];
    await sendBillplz(billplzCallback({ ...link, ...row, _id: link._id }));
    const after = await rowOf(invoice);
    assert.equal(after.status, 'partial');
    assert.equal(after.balance, +(invoice.total - 80).toFixed(2));
  });

  test('once paid, the link cannot be used again', async () => {
    const { link } = await start();
    await sendBillplz(billplzCallback(link));
    assert.equal((await checkout(link.token, 'billplz')).status, 409);
    assert.equal((await publicLink(link.token)).body.link.status, 'paid');
  });
});

describe('Stripe', () => {
  const start = async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    const res = await checkout(link.token, 'stripe');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0];
    return { invoice, link: { ...link, ...row, _id: link._id }, url: res.body.url };
  };

  test('starting a checkout creates a Stripe session in the hotel currency and returns its address', async () => {
    const { invoice, link, url } = await start();
    const sent = gatewayRequests.at(-1);
    assert.equal(sent.url, '/stripe/v1/checkout/sessions');
    assert.equal(sent.auth, 'Bearer sk_test_1');
    assert.equal(sent.form.client_reference_id, link._id);
    assert.equal(sent.form['line_items[0][price_data][currency]'], 'myr');
    assert.equal(sent.form['line_items[0][price_data][unit_amount]'], String(Math.round(invoice.total * 100)));
    assert.match(url, /^https:\/\/checkout\.stripe\.test\//);
  });

  test('a signed completed-session event settles the invoice, once', async () => {
    const { invoice, link } = await start();
    const payload = stripePayload(link);
    assert.equal((await sendStripe(payload)).status, 200);
    assert.equal((await sendStripe(payload)).status, 200);
    const rows = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].provider, 'stripe');
    assert.equal((await rowOf(invoice)).status, 'paid');
  });

  test('an event with the wrong signature, or an old one, is refused', async () => {
    const { invoice, link } = await start();
    const payload = stripePayload(link);
    assert.equal((await sendStripe(payload, stripeSignatureHeader(Buffer.from(payload), 'whsec_wrong'))).status, 401);
    assert.equal((await sendStripe(payload, stripeSignatureHeader(Buffer.from(payload), STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600))).status, 401);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });

  test('events that are not payments are acknowledged and ignored', async () => {
    const payload = JSON.stringify({ id: 'evt_y', type: 'charge.refunded', data: { object: {} } });
    assert.equal((await sendStripe(payload)).status, 200);
  });
});

describe('test gateway', () => {
  test('the whole flow works with no account: start, complete, invoice paid', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    const started = await checkout(link.token, 'sandbox');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const ref = new URL(started.body.url).searchParams.get('sandbox');
    assert.match(ref, /^sbx_/);
    const done = await call('POST', `/api/public/pay/${link.token}/sandbox-complete`, { body: { providerRef: ref }, cookie: null });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await rowOf(invoice)).status, 'paid');
  });

  test('completing with a reference that was never issued does nothing', async () => {
    const { invoice } = await newInvoice();
    const { link } = (await makeLink(invoice)).body;
    await checkout(link.token, 'sandbox');
    const done = await call('POST', `/api/public/pay/${link.token}/sandbox-complete`, { body: { providerRef: 'sbx_forged' }, cookie: null });
    assert.equal(done.status, 400);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });
});

describe('gateway settings', () => {
  test('an administrator sees each gateway, whether it is connected and the webhook address to give it', async () => {
    const res = await call('GET', '/api/payments/providers');
    assert.equal(res.status, 200);
    const byId = Object.fromEntries(res.body.providers.map((p) => [p.id, p]));
    assert.equal(byId.billplz.configured, true);
    assert.equal(byId.billplz.webhookUrl, `http://localhost:${PORT}/api/webhooks/billplz`);
    assert.equal(byId.stripe.webhookUrl, `http://localhost:${PORT}/api/webhooks/stripe`);
    assert.ok(!JSON.stringify(res.body).includes('bp_key') && !JSON.stringify(res.body).includes('sk_test_1'), 'secrets are never returned');
  });

  test('staff who are not administrators cannot read gateway settings', async () => {
    assert.equal((await call('GET', '/api/payments/providers', { cookie: staffCookie })).status, 403);
  });
});

// ── Card holds ──────────────────────────────────────────────────────────────────

describe('card holds', () => {
  const placeHold = (reservation, body, cookie = adminCookie) => call('POST', `/api/reservation-list/${reservation._id}/holds`, { body, cookie });
  const goodHold = { amount: 300, cardBrand: 'Visa', cardLast4: '4242', approvalCode: 'H1' };

  test('a hold is recorded against the stay with the card details from the terminal', async () => {
    const { reservation } = await newInvoice();
    const res = await placeHold(reservation, goodHold, staffCookie);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.hold.status, 'held');
    assert.equal(res.body.hold.cardLast4, '4242');
    const list = await call('GET', `/api/reservation-list/${reservation._id}/holds`);
    assert.equal(list.body.holds.length, 1);
  });

  test('a hold needs an amount, an approval code and a four-digit card ending', async () => {
    const { reservation } = await newInvoice();
    assert.equal((await placeHold(reservation, { ...goodHold, amount: 0 })).status, 400);
    assert.equal((await placeHold(reservation, { ...goodHold, approvalCode: '' })).status, 400);
    assert.equal((await placeHold(reservation, { ...goodHold, cardLast4: '12' })).status, 400);
    assert.equal((await call('GET', `/api/reservation-list/${reservation._id}/holds`)).body.holds.length, 0);
  });

  test('releasing a hold lifts it, and a released hold cannot be captured', async () => {
    const { reservation } = await newInvoice();
    const hold = (await placeHold(reservation, goodHold)).body.hold;
    assert.equal((await call('PUT', `/api/holds/${hold._id}/release`)).body.hold.status, 'released');
    assert.equal((await call('PUT', `/api/holds/${hold._id}/capture`, { body: { amount: 10 } })).status, 409);
  });

  test('capturing charges the invoice as a card payment with the hold\'s details, and only once', async () => {
    const { reservation, invoice } = await newInvoice();
    const hold = (await placeHold(reservation, goodHold)).body.hold;
    const res = await call('PUT', `/api/holds/${hold._id}/capture`, { body: { amount: 120 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.hold.status, 'captured');
    assert.equal(res.body.hold.capturedAmount, 120);
    const payment = res.body.invoice.payments.at(-1);
    assert.deepEqual([payment.method, payment.amount, payment.cardLast4, payment.approvalCode], ['card', 120, '4242', 'H1']);
    assert.equal((await rowOf(invoice)).amountPaid, 120);
    assert.equal((await call('PUT', `/api/holds/${hold._id}/capture`, { body: { amount: 10 } })).status, 409);
  });

  test('a capture cannot be more than the hold', async () => {
    const { reservation, invoice } = await newInvoice();
    const hold = (await placeHold(reservation, { ...goodHold, amount: 100 })).body.hold;
    assert.equal((await call('PUT', `/api/holds/${hold._id}/capture`, { body: { amount: 100.01 } })).status, 400);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
  });

  test('a capture by staff waits for approval and the hold stays open meanwhile', async () => {
    const { reservation, invoice } = await newInvoice();
    const hold = (await placeHold(reservation, goodHold)).body.hold;
    const res = await call('PUT', `/api/holds/${hold._id}/capture`, { body: { amount: 50 }, cookie: staffCookie });
    assert.equal(res.status, 202);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
    assert.equal((await db.select().from(s.cardHolds).where(eq(s.cardHolds.id, hold._id)))[0].status, 'held');
  });
});

// ── Deposits ────────────────────────────────────────────────────────────────────

describe('deposits', () => {
  let originalSettings;
  const setPolicy = (depositPercent, depositRefundDays = 7) => db.update(s.hotelSettings).set({ depositPercent, depositRefundDays }).where(eq(s.hotelSettings.id, originalSettings.id));
  const dayFromNow = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const deposit = (reservation) => call('GET', `/api/reservation-list/${reservation._id}/deposit`);
  const cancel = (reservation) => call('PUT', `/api/reservation-list/${reservation._id}`, { body: {} });

  before(async () => { [originalSettings] = await db.select().from(s.hotelSettings).limit(1); await setPolicy(30, 7); });
  after(async () => {
    await db.update(s.hotelSettings).set({ depositPercent: originalSettings.depositPercent, depositRefundDays: originalSettings.depositRefundDays }).where(eq(s.hotelSettings.id, originalSettings.id));
  });

  test('the deposit asked for is the set percentage of the room charge', async () => {
    const { reservation } = await newInvoice();
    const res = await deposit(reservation);
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.percent, res.body.required, res.body.paid, res.body.outstanding], [30, 60, 0, 60]);
  });

  test('a payment marked as the deposit counts toward it', async () => {
    const { reservation, invoice } = await newInvoice();
    const res = await pay(invoice, { method: 'cash', amount: 60, isDeposit: true });
    assert.equal(res.body.invoice.payments.at(-1).isDeposit, true);
    const after = (await deposit(reservation)).body;
    assert.deepEqual([after.paid, after.outstanding], [60, 0]);
  });

  test('with no deposit percentage set, nothing is asked for', async () => {
    await setPolicy(0, 7);
    try {
      const { reservation } = await newInvoice();
      assert.equal((await deposit(reservation)).body.required, 0);
    } finally { await setPolicy(30, 7); }
  });

  test('cancelling well before arrival refunds a cash deposit in the ledger', async () => {
    const { reservation, invoice } = await newInvoice();
    await pay(invoice, { method: 'cash', amount: 60, isDeposit: true });
    const res = await cancel(reservation);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.deposit.action, res.body.deposit.amount], ['refunded', 60]);
    assert.equal((await rowOf(invoice)).amountPaid, 0);
    const rows = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id));
    assert.equal(rows.filter((r) => r.kind === 'refund').length, 1);
  });

  test('cancelling inside the cut-off keeps the deposit', async () => {
    const { reservation, invoice } = await newInvoice({ arrivalDate: dayFromNow(2), departureDate: dayFromNow(4) });
    await pay(invoice, { method: 'cash', amount: 60, isDeposit: true });
    const res = await cancel(reservation);
    assert.deepEqual([res.body.deposit.action, res.body.deposit.amount], ['forfeited', 60]);
    assert.equal((await rowOf(invoice)).amountPaid, 60);
  });

  test('a deposit paid online is not marked refunded until someone returns it at the gateway', async () => {
    const { reservation, invoice } = await newInvoice();
    const { link } = (await makeLink(invoice, { amount: 60, deposit: true })).body;
    const started = await checkout(link.token, 'sandbox');
    const ref = new URL(started.body.url).searchParams.get('sandbox');
    await call('POST', `/api/public/pay/${link.token}/sandbox-complete`, { body: { providerRef: ref }, cookie: null });
    assert.equal((await deposit(reservation)).body.paid, 60);
    const res = await cancel(reservation);
    assert.deepEqual([res.body.deposit.action, res.body.deposit.amount], ['online-refund-needed', 60]);
    assert.equal((await rowOf(invoice)).amountPaid, 60, 'the ledger still shows the money as received');
  });

  test('cancelling a booking with no deposit reports nothing to settle', async () => {
    const { reservation } = await newInvoice();
    const res = await cancel(reservation);
    assert.equal(res.status, 200);
    assert.equal(res.body.deposit.action, 'none');
  });
});

// ── Fixed-amount deposits ───────────────────────────────────────────────────────

describe('fixed deposits', () => {
  let original;
  const policy = (changes) => db.update(s.hotelSettings).set(changes).where(eq(s.hotelSettings.id, original.id));
  const deposit = (reservation) => call('GET', `/api/reservation-list/${reservation._id}/deposit`);

  before(async () => { [original] = await db.select().from(s.hotelSettings).limit(1); });
  after(async () => { await policy({ depositType: original.depositType, depositPercent: original.depositPercent, depositFixed: original.depositFixed, depositRefundDays: original.depositRefundDays }); });

  test('a fixed deposit asks for the same amount whatever the stay costs', async () => {
    await policy({ depositType: 'fixed', depositFixed: 80, depositPercent: 30 });
    const { reservation } = await newInvoice();
    const res = (await deposit(reservation)).body;
    assert.deepEqual([res.type, res.fixed, res.required, res.outstanding], ['fixed', 80, 80, 80]);
  });

  test('a fixed deposit is never more than the room charge', async () => {
    await policy({ depositType: 'fixed', depositFixed: 5000 });
    const { reservation } = await newInvoice();
    assert.equal((await deposit(reservation)).body.required, 200);
  });

  test('switching back to a percentage ignores the fixed amount', async () => {
    await policy({ depositType: 'percent', depositPercent: 25, depositFixed: 80 });
    const { reservation } = await newInvoice();
    assert.deepEqual([(await deposit(reservation)).body.type, (await deposit(reservation)).body.required], ['percent', 50]);
  });

  test('a fixed deposit that is paid counts, and is refunded on an early cancellation', async () => {
    await policy({ depositType: 'fixed', depositFixed: 80, depositRefundDays: 7 });
    const { reservation, invoice } = await newInvoice();
    await pay(invoice, { method: 'cash', amount: 80, isDeposit: true });
    assert.equal((await deposit(reservation)).body.outstanding, 0);
    const res = await call('PUT', `/api/reservation-list/${reservation._id}`, { body: {} });
    assert.deepEqual([res.body.deposit.action, res.body.deposit.amount], ['refunded', 80]);
  });

  test('settings refuse a deposit type that does not exist or a negative fixed amount', async () => {
    const put = (body) => call('PUT', '/api/settings/hotel', { body });
    assert.equal((await put({ depositType: 'surprise' })).status, 400);
    assert.equal((await put({ depositFixed: -5 })).status, 400);
    assert.equal((await put({ depositType: 'fixed', depositFixed: 120 })).status, 200);
    assert.equal((await db.select().from(s.hotelSettings).limit(1))[0].depositFixed, 120);
  });
});

// ── Receipts ────────────────────────────────────────────────────────────────────

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

const upload = (invoice, payment, content, name, type, cookie = adminCookie) => {
  const form = new FormData();
  form.append('receipt', new Blob([content], { type }), name);
  return call('POST', `/api/invoices/${invoice._id}/payments/${payment._id}/receipt`, { raw: form, cookie });
};
const receiptPath = (invoice, payment) => `/api/invoices/${invoice._id}/payments/${payment._id}/receipt`;
const paidInvoice = async (body = { method: 'bank_transfer', amount: 50, reference: 'TRF-9' }) => {
  const { invoice } = await newInvoice();
  const res = await pay(invoice, body);
  return { invoice, payment: res.body.invoice.payments.at(-1) };
};

describe('receipts', () => {
  test('a photo of the slip can be attached to a payment and read back', async () => {
    const { invoice, payment } = await paidInvoice();
    const res = await upload(invoice, payment, PNG, 'slip.png', 'image/png', staffCookie);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const attached = res.body.invoice.payments.find((x) => x._id === payment._id);
    assert.equal(attached.receipt.originalName, 'slip.png');
    assert.ok(attached.receipt.uploadedAt);
    const file = await fetch(base + receiptPath(invoice, payment), { headers: { Cookie: adminCookie } });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
  });

  test('a PDF receipt is accepted too', async () => {
    const { invoice, payment } = await paidInvoice();
    assert.equal((await upload(invoice, payment, PDF, 'receipt.pdf', 'application/pdf')).status, 200);
    const file = await fetch(base + receiptPath(invoice, payment), { headers: { Cookie: adminCookie } });
    assert.equal(file.headers.get('content-type'), 'application/pdf');
  });

  test('a file that is not really an image or PDF is refused, whatever it is called', async () => {
    const { invoice, payment } = await paidInvoice();
    const fake = await upload(invoice, payment, Buffer.from('MZ this is a program, not a picture'), 'slip.png', 'image/png');
    assert.equal(fake.status, 400);
    assert.match(fake.body.message, /image or PDF/i);
    assert.equal((await upload(invoice, payment, PNG, 'slip.exe', 'application/octet-stream')).status, 400);
    assert.equal((await call('GET', receiptPath(invoice, payment))).status, 404, 'nothing was stored');
  });

  test('a file over 5 MB is refused with a clear message', async () => {
    const { invoice, payment } = await paidInvoice();
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 10)]);
    const res = await upload(invoice, payment, big, 'huge.png', 'image/png');
    assert.equal(res.status, 413);
    assert.match(res.body.message, /5 ?MB/i);
  });

  test('uploading again replaces the old receipt and removes its file', async () => {
    const { invoice, payment } = await paidInvoice();
    await upload(invoice, payment, PNG, 'first.png', 'image/png');
    const [first] = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.id, payment._id));
    assert.ok(fs.existsSync(path.join(uploadsDir, first.receiptFilename)));
    await upload(invoice, payment, PDF, 'second.pdf', 'application/pdf');
    const [second] = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.id, payment._id));
    assert.equal(second.receiptOriginalName, 'second.pdf');
    assert.ok(!fs.existsSync(path.join(uploadsDir, first.receiptFilename)), 'the old file is gone');
  });

  test('a receipt belongs to one payment on one invoice', async () => {
    const { invoice, payment } = await paidInvoice();
    const other = await paidInvoice();
    assert.equal((await upload(other.invoice, payment, PNG, 'x.png', 'image/png')).status, 404, 'payment from another invoice');
    const refunded = await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 5, reason: 'x' } });
    const refundRow = refunded.body.invoice.payments.find((x) => x.kind === 'refund');
    assert.equal((await upload(invoice, refundRow, PNG, 'x.png', 'image/png')).status, 400, 'refund rows carry no receipt');
    assert.equal((await upload(invoice, { _id: 'not-a-uuid' }, PNG, 'x.png', 'image/png')).status, 404);
  });

  test('receipts need a signed-in user, and only an administrator can remove one', async () => {
    const { invoice, payment } = await paidInvoice();
    await upload(invoice, payment, PNG, 'slip.png', 'image/png');
    assert.equal((await call('GET', receiptPath(invoice, payment), { cookie: null })).status, 401);
    assert.equal((await call('DELETE', receiptPath(invoice, payment), { cookie: staffCookie })).status, 403);
    const [row] = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.id, payment._id));
    const removed = await call('DELETE', receiptPath(invoice, payment));
    assert.equal(removed.status, 200);
    assert.equal(removed.body.invoice.payments.find((x) => x._id === payment._id).receipt, null);
    assert.ok(!fs.existsSync(path.join(uploadsDir, row.receiptFilename)));
  });

  test('a payment with no receipt says so', async () => {
    const { invoice, payment } = await paidInvoice();
    assert.equal(payment.receipt, null);
    assert.equal((await call('GET', receiptPath(invoice, payment))).status, 404);
  });
});

// ── Pay Now: card, wallet and online banking recorded automatically ────────────────

describe('pay now', () => {
  const payNow = (invoice, body, cookie = staffCookie) => call('POST', `/api/invoices/${invoice._id}/pay-now`, { body, cookie });

  test('staff can see which gateways the guest can pay through right now', async () => {
    const res = await call('GET', '/api/payments/available', { cookie: staffCookie });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.providers.map((p) => p.id).sort(), ['billplz', 'sandbox', 'stripe']);
    assert.equal(res.body.currency, 'MYR');
    assert.ok(!JSON.stringify(res.body).includes('sk_test_1'));
  });

  test('starting a card payment opens a gateway checkout for exactly that amount and returns where to send the guest', async () => {
    const { invoice } = await newInvoice();
    const res = await payNow(invoice, { provider: 'stripe', amount: 75 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(res.body.url, /^https:\/\/checkout\.stripe\.test\//);
    assert.equal(res.body.link.amount, 75);
    assert.equal(res.body.link.provider, 'stripe');
    assert.equal(gatewayRequests.at(-1).form['line_items[0][price_data][unit_amount]'], '7500');
  });

  test('when the gateway confirms, the payment is recorded without anyone typing it in', async () => {
    const { invoice, reservation } = await newInvoice();
    const { link } = (await payNow(invoice, { provider: 'stripe', amount: 120 })).body;
    const row = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0];
    assert.equal((await sendStripe(stripePayload({ providerRef: row.providerRef, amount: row.amount, _id: row.id }))).status, 200);
    const after = (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;
    assert.equal(after.amountPaid, 120);
    assert.equal(after.payments.at(-1).method, 'online');
    assert.equal(after.payments.at(-1).provider, 'stripe');
  });

  test('a deposit can be started the same way and counts as the deposit when it lands', async () => {
    const { invoice, reservation } = await newInvoice();
    const { link } = (await payNow(invoice, { provider: 'sandbox', amount: 60, deposit: true })).body;
    const row = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link._id)))[0];
    const ref = row.providerRef;
    await call('POST', `/api/public/pay/${row.token}/sandbox-complete`, { body: { providerRef: ref }, cookie: null });
    const payment = (await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id)))[0];
    assert.equal(payment.isDeposit, true);
  });

  test('it refuses a gateway that is not connected, a bad amount, or an invoice with nothing owing', async () => {
    const { invoice } = await newInvoice();
    assert.equal((await payNow(invoice, { provider: 'paypal', amount: 10 })).status, 400);
    assert.equal((await payNow(invoice, { provider: 'stripe', amount: 0 })).status, 400);
    assert.equal((await payNow(invoice, { provider: 'stripe', amount: invoice.total + 1 })).status, 400);
    await pay(invoice, { method: 'cash', amount: invoice.total });
    assert.equal((await payNow(invoice, { provider: 'stripe', amount: 10 })).status, 400);
  });

  test('if the gateway is down the staff member is told and no half-made link is left open', async () => {
    const { invoice } = await newInvoice();
    const before = (await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.invoiceId, invoice._id))).length;
    const saved = gatewayMode.fail; gatewayMode.fail = true;
    try {
      const res = await payNow(invoice, { provider: 'stripe', amount: 10 });
      assert.equal(res.status, 502);
      const links = await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.invoiceId, invoice._id));
      assert.equal(links.length, before);
    } finally { gatewayMode.fail = saved; }
  });
});

// ── Bookings paid through Booking.com or Agoda ─────────────────────────────────────

describe('OTA prepaid bookings', () => {
  const prepaid = (invoice, body = {}, cookie = adminCookie) =>
    call('POST', `/api/invoices/${invoice._id}/payment`, { body: { method: 'ota', amount: invoice.total, reference: 'BDC-12345', ...body }, cookie });
  const payouts = (query = '', cookie = adminCookie) => call('GET', `/api/payments/ota-payouts${query}`, { cookie });
  const markReceived = (invoice, payment, body = {}, cookie = adminCookie) =>
    call('PUT', `/api/invoices/${invoice._id}/payments/${payment._id}/payout`, { body: { reference: 'BANK-777', ...body }, cookie });

  test('a Booking.com stay can be marked prepaid, and the room is then settled', async () => {
    const { invoice } = await newInvoice({ bookingChannel: 'Booking.com' });
    const res = await prepaid(invoice);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = res.body.invoice;
    assert.equal(after.status, 'paid');
    assert.equal(after.balance, 0);
    const row = after.payments.at(-1);
    assert.deepEqual([row.method, row.otaName, row.reference, row.payoutStatus], ['ota', 'Booking.com', 'BDC-12345', 'pending']);
  });

  test('an Agoda stay carries its own name, and a part-payment leaves the rest to the guest', async () => {
    const { invoice } = await newInvoice({ bookingChannel: 'Agoda' });
    const after = (await prepaid(invoice, { amount: 150, reference: 'AGO-9' })).body.invoice;
    assert.equal(after.payments.at(-1).otaName, 'Agoda');
    assert.equal(after.balance, invoice.total - 150);
    assert.equal(after.status, 'partial');
  });

  test('it is refused on a stay that did not come through an OTA, or without the OTA booking reference', async () => {
    const walkIn = await newInvoice();
    const refused = await prepaid(walkIn.invoice);
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /Booking\.com or Agoda/);
    const { invoice } = await newInvoice({ bookingChannel: 'Agoda' });
    assert.equal((await prepaid(invoice, { reference: '  ' })).status, 400);
  });

  test('staff recording it still waits for an administrator, like any money entry', async () => {
    const { invoice } = await newInvoice({ bookingChannel: 'Booking.com' });
    const res = await prepaid(invoice, {}, staffCookie);
    assert.equal(res.status, 202);
    assert.equal((await call('GET', `/api/invoices/reservation/${(await db.select().from(s.invoices).where(eq(s.invoices.id, invoice._id)))[0].reservationId}`)).body.invoice.amountPaid, 0);
  });

  test('prepaid amounts waiting on the OTA are listed, with totals for each platform', async () => {
    const a = await newInvoice({ bookingChannel: 'Booking.com' });
    const b = await newInvoice({ bookingChannel: 'Agoda' });
    const pa = (await prepaid(a.invoice, { reference: 'BDC-A' })).body.invoice.payments.at(-1);
    await prepaid(b.invoice, { reference: 'AGO-B', amount: 120 });
    const res = await payouts('?status=pending');
    assert.equal(res.status, 200);
    const mine = res.body.payouts.filter((p) => ['BDC-A', 'AGO-B'].includes(p.reference));
    assert.deepEqual(mine.map((p) => p.otaName).sort(), ['Agoda', 'Booking.com']);
    assert.ok(mine.every((p) => p.payoutStatus === 'pending' && p.invoiceNumber && p.guestName.includes(surname)));
    assert.ok(res.body.totals['Booking.com'].pending >= a.invoice.total);
    assert.ok(res.body.totals.Agoda.pending >= 120);
    assert.ok(pa._id);
  });

  test('when the platform pays out, an administrator marks it received with the bank reference', async () => {
    const { invoice } = await newInvoice({ bookingChannel: 'Booking.com' });
    const payment = (await prepaid(invoice, { reference: 'BDC-R' })).body.invoice.payments.at(-1);
    assert.equal((await markReceived(invoice, payment, {}, staffCookie)).status, 403);
    const done = await markReceived(invoice, payment);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const row = done.body.invoice.payments.find((p) => p._id === payment._id);
    assert.deepEqual([row.payoutStatus, row.payoutReference], ['received', 'BANK-777']);
    assert.ok(row.payoutReceivedAt);
    assert.equal((await markReceived(invoice, payment)).status, 409, 'cannot be marked twice');
    const still = (await payouts('?status=pending')).body.payouts.some((p) => p.reference === 'BDC-R');
    assert.equal(still, false);
    assert.equal((await payouts('?status=received')).body.payouts.some((p) => p.reference === 'BDC-R'), true);
  });

  test('payouts need an administrator, and only OTA payments can be marked received', async () => {
    assert.equal((await payouts('', staffCookie)).status, 403);
    const { invoice } = await newInvoice();
    const cash = (await pay(invoice, { method: 'cash', amount: 10 })).body.invoice.payments.at(-1);
    assert.equal((await markReceived(invoice, cash)).status, 400);
  });

  test('a platform prepayment cannot be refunded here, because the platform handles that', async () => {
    const { invoice } = await newInvoice({ bookingChannel: 'Agoda' });
    const payment = (await prepaid(invoice, { reference: 'AGO-REF' })).body.invoice.payments.at(-1);
    const res = await call('POST', `/api/invoices/${invoice._id}/refund`, { body: { paymentId: payment._id, amount: 10, reason: 'x' } });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Agoda|platform/i);
  });
});
