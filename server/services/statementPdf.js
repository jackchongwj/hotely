import PDFDocument from 'pdfkit';
import { BUCKETS } from './cityLedger.service.js';

const LABELS = { current: 'Current', d30: '1-30 days', d60: '31-60 days', d90: '61-90 days', over90: 'Over 90 days' };

/** The statement of account sent to a company: what it owes and how old it is, the open invoices, and recent payments. */
export const buildStatementPdf = ({ hotel, company, statement }) => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);

  const sym = hotel.currencySymbol ?? '$';
  const fmt = (n) => `${sym}${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;
  const date = (d) => new Date(d).toLocaleDateString('en-MY', { day: '2-digit', month: 'short', year: 'numeric' });
  const rule = () => { doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke('#e5e7eb'); doc.moveDown(0.5); };
  const { account, payments, asOf } = statement;

  doc.font('Helvetica-Bold').fontSize(18).fillColor('#111827').text(hotel.hotelName || hotel.name || 'Hotel');
  if (hotel.address) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(hotel.address);
  doc.moveDown(0.8);
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#111827').text('STATEMENT OF ACCOUNT');
  doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(`As of ${date(asOf)} · payment terms ${account.termsDays} days`);
  doc.moveDown(0.6); rule();

  doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280').text('ACCOUNT');
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text(company.name);
  for (const part of [company.billingContact && `Attn: ${company.billingContact}`, company.billingAddress, company.regNo && `Reg. no. ${company.regNo}`]) {
    if (part) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(part);
  }
  doc.moveDown(0.8); rule();

  // Aging summary
  const colW = 495 / BUCKETS.length;
  let y = doc.y;
  BUCKETS.forEach((b, i) => {
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#6b7280').text(LABELS[b].toUpperCase(), 50 + i * colW, y, { width: colW, align: 'right' });
    doc.font('Helvetica').fontSize(10).fillColor(b === 'current' ? '#111827' : '#b91c1c').text(fmt(account.aging[b]), 50 + i * colW, y + 12, { width: colW, align: 'right' });
  });
  doc.y = y + 34;
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#111827').text(`Total owed ${fmt(account.owed)}`, 50, doc.y, { width: 495, align: 'right' });
  doc.moveDown(0.8); rule();

  // Open invoices
  const cols = { no: 50, forWhat: 135, due: 330, late: 400, bal: 460 };
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#6b7280');
  y = doc.y;
  doc.text('INVOICE', cols.no, y).text('FOR', cols.forWhat, y).text('DUE', cols.due, y).text('DAYS LATE', cols.late, y, { width: 55, align: 'right' }).text('BALANCE', cols.bal, y, { width: 85, align: 'right' });
  doc.moveDown(0.6); rule();
  if (!account.invoices.length) doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text('Nothing is owed.');
  for (const i of account.invoices) {
    if (doc.y > 740) doc.addPage();
    y = doc.y;
    doc.font('Helvetica').fontSize(9).fillColor('#111827')
      .text(i.invoiceNumber, cols.no, y, { width: 80 })
      .text(i.master ? `Group: ${i.windowLabel}` : i.reservationCode ?? '', cols.forWhat, y, { width: 190 })
      .text(i.dueDate ? date(i.dueDate) : '-', cols.due, y, { width: 70 })
      .text(i.daysOverdue > 0 ? String(i.daysOverdue) : '', cols.late, y, { width: 55, align: 'right' })
      .text(fmt(i.balance), cols.bal, y, { width: 85, align: 'right' });
    doc.moveDown(0.5);
  }

  // Recent payments
  if (payments.length) {
    doc.moveDown(0.6); rule();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280').text(`PAYMENTS RECEIVED, LAST ${statement.paymentDays} DAYS`, 50, doc.y, { width: 495 });
    doc.moveDown(0.4);
    for (const p of payments) {
      if (doc.y > 740) doc.addPage();
      y = doc.y;
      doc.font('Helvetica').fontSize(9).fillColor('#111827')
        .text(date(p.paidAt), 50, y, { width: 85 }).text(p.invoiceNumber, cols.forWhat, y, { width: 120 }).text(p.reference || '', 260, y, { width: 190 })
        .text(fmt(p.amount), cols.bal, y, { width: 85, align: 'right' });
      doc.moveDown(0.5);
    }
  }

  if (hotel.bankAccountNumber) {
    doc.moveDown(0.8); rule();
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#374151').text('Pay by bank transfer', 50, doc.y, { width: 495 });
    doc.font('Helvetica').fontSize(9).fillColor('#6b7280')
      .text(`${hotel.bankName || ''} ${hotel.bankAccountName ? `· ${hotel.bankAccountName}` : ''}`.trim(), 50, doc.y, { width: 495 })
      .text(`Account ${hotel.bankAccountNumber}. Please quote the invoice numbers as the reference.`, 50, doc.y, { width: 495 });
  }
  doc.end();
});
