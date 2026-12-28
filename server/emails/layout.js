// Pure pieces every email is built from: escaping, the branded frame, and the small blocks inside it.

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A plain-text twin of an HTML email, for clients and spam filters that want one. */
export const toText = (html) => String(html ?? '')
  .replace(/<(style|head)[\s\S]*?<\/\1>/gi, '')
  .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
  .replace(/<\/(tr|p|div|h1|h2|h3|li)>|<br\s*\/?>|<hr[^>]*>/gi, '\n')
  .replace(/<\/t[dh]>/gi, ': ')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&bull;/g, '-').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/: \n/g, '\n').replace(/^[ \t]+/gm, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// Callers send in the background and ignore the result, so a failure is logged here or it is never seen.
export const baseLayout = ({ hotelName = 'Hotel', address = '', body, accent = '#1d4ed8' }) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:32px 16px">

    <div style="background:${accent};border-radius:12px 12px 0 0;padding:28px 32px;text-align:center">
      <h1 style="color:#ffffff;margin:0;font-size:22px;font-weight:700;letter-spacing:-0.3px">${hotelName}</h1>
    </div>

    <div style="background:#ffffff;padding:36px 32px;border-radius:0 0 12px 12px;box-shadow:0 1px 3px rgba(0,0,0,.08)">
      ${body}
    </div>

    <div style="text-align:center;padding:20px 0 0;color:#9ca3af;font-size:12px;line-height:1.8">
      ${hotelName}${address ? ' &bull; ' + address : ''}<br>
      This is an automated message — please do not reply directly to this email.
    </div>
  </div>
</body>
</html>`;

export const greeting = (firstName) =>
  `<p style="margin:0 0 20px;font-size:15px;color:#374151">Dear <strong>${esc(firstName)}</strong>,</p>`;

export const infoTable = (rows) => `
<table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:14px">
  ${rows.map(([label, value], i) => `
  <tr>
    <td style="padding:10px 14px;background:${i % 2 === 0 ? '#f9fafb' : '#ffffff'};color:#6b7280;white-space:nowrap;width:40%;border-radius:${i === 0 ? '8px 0 0' : i === rows.length - 1 ? '0 0 0 8px' : '0'}">${label}</td>
    <td style="padding:10px 14px;background:${i % 2 === 0 ? '#f9fafb' : '#ffffff'};color:#111827;font-weight:500;border-radius:${i === 0 ? '0 8px 0 0' : i === rows.length - 1 ? '0 0 8px 0' : '0'}">${value ?? '—'}</td>
  </tr>`).join('')}
</table>`;

export const badge = (text, color) =>
  `<span style="display:inline-block;background:${color};color:#fff;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600;letter-spacing:.4px">${text}</span>`;

export const divider = () => '<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">';

export const signOff = (hotelName) =>
  `<p style="margin:24px 0 0;font-size:14px;color:#6b7280">Warm regards,<br><strong style="color:#111827">${hotelName}</strong></p>`;

