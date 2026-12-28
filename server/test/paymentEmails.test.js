import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isUndeliverable } from '../services/email.service.js';
import { renderPayLink, renderReceipt, renderRefund, renderCancellation, shouldEmailReceipt } from '../services/paymentEmails.js';

const hotel = { name: 'Hotely KL', address: '28 Jalan Sultan Ismail', currencySymbol: 'RM', depositRefundDays: 7, checkInTime: '14:00' };
const guest = { firstName: 'Aisha', email: 'aisha@example.com' };
const stay = { reservationId: 'R0042', roomType: 'Deluxe', arrivalDate: '2027-02-10T00:00:00Z', departureDate: '2027-02-12T00:00:00Z', daysOfStay: 2 };
const invoice = { invoiceNumber: 'INV-0042', total: 400, amountPaid: 120, balance: 280, status: 'partial' };
const paymentId = '9f1c2a7e-0000-4000-8000-000000000000';

const card = { id: paymentId, method: 'card', kind: 'payment', amount: 120, cardBrand: 'Visa', cardLast4: '4421', reference: 'VISA-4421', isDeposit: false, paidAt: '2027-01-05T06:30:00Z' };

describe('payment receipt email', () => {
  it('names the card, the amount, a receipt number and what is still owed', () => {
    const { subject, html, text } = renderReceipt({ hotel, guest, stay, invoice, payment: card });
    assert.match(subject, /Receipt RCP-9F1C2A7E/);
    assert.match(html, /Visa ending 4421/);
    assert.match(html, /RM120\.00/);
    assert.match(html, /RM280\.00/);
    assert.match(html, /R0042/);
    assert.match(text, /RM120\.00/);
    assert.doesNotMatch(text, /<[a-z]/i);
  });

  it('says the folio is settled once nothing is owed', () => {
    const { html, subject } = renderReceipt({ hotel, guest, stay, invoice: { ...invoice, amountPaid: 400, balance: 0, status: 'paid' }, payment: { ...card, amount: 280 } });
    assert.match(html, /Paid in full/i);
    assert.doesNotMatch(subject, /deposit/i);
  });

  it('explains what a deposit is and when it is refundable', () => {
    const { html, subject } = renderReceipt({ hotel, guest, stay, invoice, payment: { ...card, isDeposit: true } });
    assert.match(subject, /Deposit received/);
    assert.match(html, /refunded in full if you cancel at least 7 days before/i);
  });

  it('describes wallets, desk transfers and gateway payments in the guest\'s words', () => {
    const wallet = renderReceipt({ hotel, guest, stay, invoice, payment: { ...card, method: 'wallet', walletType: 'Apple Pay', cardBrand: null, cardLast4: null } });
    assert.match(wallet.html, /Apple Pay/);
    const online = renderReceipt({ hotel, guest, stay, invoice, payment: { ...card, method: 'online', provider: 'billplz', cardBrand: null, cardLast4: null } });
    assert.match(online.html, /Online banking.*Billplz/s);
    const transfer = renderReceipt({ hotel, guest, stay, invoice, payment: { ...card, method: 'bank_transfer', reference: 'TRF-20931', cardBrand: null, cardLast4: null } });
    assert.match(transfer.html, /Bank transfer/);
    assert.match(transfer.html, /TRF-20931/);
  });

  it('prints the payment time in the hotel\'s time zone', () => {
    const { html } = renderReceipt({ hotel, guest, stay, invoice, payment: card });
    assert.match(html, /5 Jan 2027, 2:30 pm/i); // 06:30 UTC is 14:30 in Kuala Lumpur
  });

  it('keeps a guest\'s name from injecting markup', () => {
    const { html } = renderReceipt({ hotel, guest: { ...guest, firstName: '<img src=x onerror=alert(1)>' }, stay, invoice, payment: card });
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x/);
  });

  it('is not sent for money a booking platform collected, a failed payment, or a guest with no address', () => {
    assert.equal(shouldEmailReceipt(guest, card), true);
    assert.equal(shouldEmailReceipt(guest, { ...card, method: 'ota' }), false);
    assert.equal(shouldEmailReceipt(guest, { ...card, status: 'failed' }), false);
    assert.equal(shouldEmailReceipt({ firstName: 'No', email: '' }, card), false);
    assert.equal(shouldEmailReceipt(guest, { ...card, kind: 'refund' }), false);
  });
});

describe('addresses that can never receive mail', () => {
  it('are recognised, so sample and test data never reaches the real mail service', () => {
    for (const a of ['a@example.com', 'a@EXAMPLE.org', 'a@guest.test', 'a@x.invalid', 'a@localhost']) assert.equal(isUndeliverable(a), true, a);
    for (const a of ['jack@gmail.com', 'a@notexample.com', 'a@example.com.my']) assert.equal(isUndeliverable(a), false, a);
  });
});

describe('pay link email', () => {
  const link = { amount: 150, isDeposit: true, expiresAt: '2027-01-08T10:00:00Z' };
  const url = 'https://hotely.example/pay/abc123';

  it('asks for the deposit by name, with the stay, the amount, the button and the expiry', () => {
    const { subject, html, text } = renderPayLink({ hotel, guest, stay, invoice, link, url });
    assert.match(subject, /deposit/i);
    assert.match(html, /RM150\.00/);
    assert.match(html, new RegExp(url));
    assert.match(html, /R0042/);
    assert.match(html, /8 Jan 2027/);
    assert.match(text, /https:\/\/hotely\.example\/pay\/abc123/);
  });

  it('asks for the balance when it is not a deposit, and says the hotel never asks for card details by email', () => {
    const { subject, html } = renderPayLink({ hotel, guest, stay, invoice, link: { ...link, isDeposit: false }, url });
    assert.match(subject, /balance/i);
    assert.match(html, /never ask for card details by email/i);
    assert.match(html, /hotely\.example/);
  });
});

describe('refund email', () => {
  const refund = { id: 'r1', method: 'card', kind: 'refund', amount: 40, reference: 'Refund: noisy room', cardBrand: 'Visa', cardLast4: '4421', paidAt: '2027-01-06T04:00:00Z' };

  it('gives the amount, the reason and where the money goes', () => {
    const { subject, html } = renderRefund({ hotel, guest, stay, invoice, refund });
    assert.match(subject, /Refund/);
    assert.match(html, /RM40\.00/);
    assert.match(html, /noisy room/);
    assert.match(html, /Visa ending 4421/);
    assert.match(html, /5 to 10 working days/);
  });

  it('is handed back at the desk for cash, and promised to the paying account for gateway payments', () => {
    assert.match(renderRefund({ hotel, guest, stay, invoice, refund: { ...refund, method: 'cash', cardBrand: null, cardLast4: null } }).html, /handed back to you at the hotel/i);
    assert.match(renderRefund({ hotel, guest, stay, invoice, refund: { ...refund, method: 'online', provider: 'stripe', cardBrand: null, cardLast4: null } }).html, /the same account|the same card/i);
  });
});

describe('cancellation email', () => {
  it('says the deposit has been refunded', () => {
    const { subject, html } = renderCancellation({ hotel, guest, stay, deposit: { action: 'refunded', amount: 120 } });
    assert.match(subject, /cancelled/i);
    assert.match(html, /RM120\.00/);
    assert.match(html, /refunded/i);
  });

  it('says the deposit is kept, and why', () => {
    const { html } = renderCancellation({ hotel, guest, stay, deposit: { action: 'forfeited', amount: 120 } });
    assert.match(html, /not refundable/i);
    assert.match(html, /7 days/);
  });

  it('says an online deposit will be returned to the account that paid it', () => {
    const { html } = renderCancellation({ hotel, guest, stay, deposit: { action: 'online-refund-needed', amount: 120 } });
    assert.match(html, /returned to the account you paid from/i);
  });

  it('covers a refund that is partly desk and partly online', () => {
    const { html } = renderCancellation({ hotel, guest, stay, deposit: { action: 'refunded', amount: 100, onlineRefundAmount: 20 } });
    assert.match(html, /RM100\.00/);
    assert.match(html, /RM20\.00/);
  });
});
