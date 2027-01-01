import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderTemplate, unknownTokens, tokensIn } from '../emails/engine.js';
import { EVENTS, CUSTOM, allowedTokens, eventFor, renderEvent, sampleContext } from '../emails/events.js';
import { renderReceipt } from '../services/paymentEmails.js';

const hotel = { name: 'Hotely KL', address: '28 Jalan Sultan Ismail', phone: '+603 2161 8800', email: 'hi@hotely.example', currencySymbol: 'RM', depositRefundDays: 7, checkInTime: '14:00', checkOutTime: '11:00' };

describe('template engine', () => {
  const render = (body, extra = {}) => renderTemplate({ template: { subject: 'Hello {{guest.firstName}}', body }, vars: { 'guest.firstName': 'Aisha', 'hotel.name': 'Hotely' }, hotel, accent: '#1d4ed8', ...extra });

  it('turns blank-line separated text into paragraphs and keeps single line breaks', () => {
    const { html } = render('Dear {{guest.firstName}},\n\nWarm regards,\n{{hotel.name}}');
    assert.match(html, /Dear Aisha,<\/p>/);
    assert.match(html, /Warm regards,<br>Hotely<\/p>/);
  });

  it('writes **bold** as bold, and never lets a value inject markup', () => {
    const { html } = render('Pay **RM10.00** now, {{guest.firstName}}', { vars: { 'guest.firstName': '<img src=x onerror=alert(1)>' } });
    assert.match(html, /<strong>RM10\.00<\/strong>/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x/);
  });

  it('puts a block where its placeholder stands alone, and drops paragraphs that end up empty', () => {
    const { html } = render('Intro\n\n{{details}}\n\n{{hotel.phone}}', { blocks: { details: '<table id="d"></table>' }, vars: { 'hotel.phone': '' } });
    assert.match(html, /<table id="d"><\/table>/);
    assert.doesNotMatch(html, /<p[^>]*>\s*<\/p>/);
  });

  it('fills the subject as plain text on one line', () => {
    const { subject } = render('x', { template: { subject: 'Hi {{guest.firstName}}\nBcc: evil@example.com', body: 'x' } });
    assert.equal(subject, 'Hi Aisha Bcc: evil@example.com');
  });

  it('renders a placeholder it does not know as nothing', () => {
    assert.doesNotMatch(render('Hello {{nope.nothing}}!').html, /\{\{/);
  });

  it('gives a plain-text version', () => {
    const { text } = render('Dear {{guest.firstName}},');
    assert.match(text, /Dear Aisha,/);
    assert.doesNotMatch(text, /<[a-z]/i);
  });

  it('reports placeholders that are not allowed, in the subject or the body', () => {
    assert.deepEqual(tokensIn('a {{x.y}} b {{ z }}'), ['x.y', 'z']);
    assert.deepEqual(unknownTokens({ subject: '{{a}}', body: '{{b}} {{c}} {{a}}' }, ['a', 'c']), ['b']);
  });
});

describe('built-in emails', () => {
  it('has the ten emails guests and companies can receive', () => {
    assert.deepEqual(Object.keys(EVENTS).sort(), [
      'booking_confirmation', 'cancellation_notice', 'check_in', 'check_out', 'company_statement', 'invoice',
      'pay_link', 'pay_link_reminder', 'payment_receipt', 'refund_notice',
    ].sort());
  });

  for (const def of [...Object.values(EVENTS), CUSTOM]) {
    it(`${def.key}: the default wording only uses placeholders it offers, and renders cleanly with sample data`, () => {
      assert.deepEqual(unknownTokens(def.defaults, allowedTokens(def)), []);
      const mail = renderEvent(def, sampleContext(def, hotel));
      assert.ok(mail.subject.length > 3);
      assert.doesNotMatch(mail.html, /\{\{|undefined|NaN/);
      assert.match(mail.html, /Hotely KL/);
      assert.doesNotMatch(mail.text, /<[a-z]/i);
    });
  }

  it('uses an edited template instead of the default', () => {
    const payment = { id: '9f1c2a7e-0000-4000-8000-000000000000', method: 'cash', amount: 50, isDeposit: false, paidAt: '2027-01-05T06:30:00Z' };
    const stay = { reservationId: 'R0042', roomType: 'Deluxe', arrivalDate: '2027-02-10T00:00:00Z', departureDate: '2027-02-12T00:00:00Z', daysOfStay: 2 };
    const invoice = { invoiceNumber: 'INV-1', total: 100, amountPaid: 50, balance: 50 };
    const { subject, html } = renderReceipt({ hotel, guest: { firstName: 'Aisha' }, stay, invoice, payment }, { subject: 'Thanks {{guest.firstName}}, {{payment.amount}} received', body: 'Cheers!\n\n{{details}}' });
    assert.equal(subject, 'Thanks Aisha, RM50.00 received');
    assert.match(html, /Cheers!/);
    assert.match(html, /RCP-9F1C2A7E/);
    assert.doesNotMatch(html, /Thank you\. We have received/);
  });

  it('resolves a custom template key to the custom event', () => {
    assert.equal(eventFor('custom-ab12cd34'), CUSTOM);
    assert.equal(eventFor('payment_receipt'), EVENTS.payment_receipt);
    assert.equal(eventFor('no_such_thing'), null);
  });
});
