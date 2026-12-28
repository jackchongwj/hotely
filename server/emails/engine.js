import { esc, toText, baseLayout } from './layout.js';

// A template is a subject and a plain-text body. {{placeholders}} are replaced with the guest's own details, a blank
// line starts a new paragraph, **double asterisks** are bold, and a placeholder alone on a line can stand for a whole
// block (a table of the stay's details, a button). The engine wraps the result in the hotel's branded frame, so a
// template can be reworded freely without breaking how the email looks.

const TOKEN = /\{\{\s*([A-Za-z][\w.]*)\s*\}\}/g;

export const tokensIn = (text) => [...String(text ?? '').matchAll(TOKEN)].map((m) => m[1]);

export const unknownTokens = (template, allowed) =>
  [...new Set([...tokensIn(template.subject), ...tokensIn(template.body)])].filter((t) => !allowed.includes(t));

const PARAGRAPH = 'margin:0 0 16px;font-size:15px;color:#374151;line-height:1.6';

export const renderTemplate = ({ template, vars = {}, blocks = {}, hotel = {}, accent = '#1d4ed8' }) => {
  const plain = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const subject = plain(String(template.subject ?? '').replace(TOKEN, (_, t) => (t in vars ? vars[t] : '')));

  const paragraphs = String(template.body ?? '').replace(/\r\n/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const parts = [];
  for (const paragraph of paragraphs) {
    const alone = paragraph.match(/^\{\{\s*([A-Za-z]\w*)\s*\}\}$/);
    if (alone && alone[1] in blocks) { if (blocks[alone[1]]) parts.push(blocks[alone[1]]); continue; }
    const filled = paragraph.replace(TOKEN, (_, t) => (t in vars ? esc(vars[t]) : ''));
    const html = filled.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>').trim();
    if (html.replace(/<[^>]+>|\s|&nbsp;/g, '')) parts.push(`<p style="${PARAGRAPH}">${html}</p>`);
  }

  const html = baseLayout({ hotelName: esc(hotel.name), address: esc(hotel.address), accent, body: parts.join('\n') });
  return { subject, html, text: toText(html) };
};
