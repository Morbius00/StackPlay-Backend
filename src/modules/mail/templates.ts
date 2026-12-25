/**
 * Every email the app sends, in one layout. Mail programs ignore most of CSS,
 * so it is tables and inline styles. Anything a person typed is escaped.
 */
export interface Content {
  subject: string;
  text: string;
  html: string;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

interface Layout {
  appUrl: string;
  /** The line a mail program shows after the subject. */
  preview: string;
  title: string;
  paragraphs: string[];
  /** Someone's own words, set apart. */
  quote?: string;
  button?: { label: string; url: string };
  note?: string;
}

function layout({ appUrl, preview, title, paragraphs, quote, button, note }: Layout): string {
  const p = (text: string, style = 'color:#3f4450;font-size:15px;') => `<p style="margin:0 0 16px;line-height:24px;${style}">${escape(text)}</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:${FONT};">
<div style="display:none;max-height:0;overflow:hidden;">${escape(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:0 4px 20px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px;"><img src="${escape(appUrl)}/email-logo.png" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px;"></td>
<td style="font-size:18px;font-weight:600;color:#0b0d12;letter-spacing:-0.02em;">Stackplay</td>
</tr></table></td></tr>
<tr><td style="background:#ffffff;border:1px solid #e4e6eb;border-radius:12px;padding:32px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:28px;font-weight:600;color:#0b0d12;letter-spacing:-0.02em;">${escape(title)}</h1>
${paragraphs.map((t) => p(t)).join('\n')}
${quote ? `<div style="margin:0 0 20px;padding:14px 16px;background:#f7f8fa;border-left:3px solid #4f7dff;border-radius:6px;color:#0b0d12;font-size:15px;line-height:24px;white-space:pre-wrap;word-break:break-word;">${escape(quote)}</div>` : ''}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;"><tr><td style="background:#0b0d12;border-radius:8px;">
<a href="${escape(button.url)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">${escape(button.label)}</a></td></tr></table>
${p('If the button does not work, copy this address into your browser:', 'color:#6b7280;font-size:13px;margin-bottom:4px;')}
<p style="margin:0 0 16px;font-size:13px;line-height:20px;word-break:break-all;"><a href="${escape(button.url)}" style="color:#3b63d8;">${escape(button.url)}</a></p>` : ''}
${note ? `<div style="border-top:1px solid #e4e6eb;padding-top:16px;">${p(note, 'color:#6b7280;font-size:13px;margin:0;')}</div>` : ''}
</td></tr>
<tr><td style="padding:20px 4px 0;color:#8a909c;font-size:12px;line-height:18px;">
Stackplay, a system design simulator.<br><a href="${escape(appUrl)}" style="color:#8a909c;">${escape(appUrl.replace(/^https?:\/\//, ''))}</a>
</td></tr></table></td></tr></table></body></html>`;
}

/** The same words for programs that show plain text. */
function build(subject: string, l: Layout): Content {
  const text = [l.title, ...l.paragraphs, l.quote, l.button && `${l.button.label}: ${l.button.url}`, l.note, `Stackplay\n${l.appUrl}`]
    .filter(Boolean)
    .join('\n\n');
  return { subject, text, html: layout(l) };
}

export const passwordResetMail = (appUrl: string, name: string, url: string, minutes: number) =>
  build('Reset your Stackplay password', {
    appUrl,
    preview: `This link works once and expires in ${minutes} minutes.`,
    title: 'Reset your password',
    paragraphs: [`Hi ${name},`, 'We received a request to reset the password for your Stackplay account.'],
    button: { label: 'Choose a new password', url },
    note: `The link works once and expires in ${minutes} minutes. If you did not ask for this, ignore this email. Your password has not changed.`,
  });

export const passwordChangedMail = (appUrl: string, name: string) =>
  build('Your Stackplay password was changed', {
    appUrl,
    preview: 'You have been signed out everywhere.',
    title: 'Your password was changed',
    paragraphs: [`Hi ${name},`, 'The password for your Stackplay account was just changed, and every device was signed out.'],
    button: { label: 'Sign in', url: `${appUrl}/login` },
    note: 'If this was not you, reset your password straight away from the sign-in page.',
  });

export const contactMail = (appUrl: string, from: string, message: string) =>
  build(`Stackplay: a message from ${from}`, {
    appUrl,
    preview: message.slice(0, 90),
    title: 'New message from your website',
    paragraphs: [`${from} wrote to you through the contact form.`],
    quote: message,
    note: 'Press Reply to answer them directly.',
  });

/** Carries none of what was typed, so the form cannot be used to send someone else a message. */
export const contactReceiptMail = (appUrl: string) =>
  build('We received your message', {
    appUrl,
    preview: 'Thanks for getting in touch.',
    title: 'Thanks for getting in touch',
    paragraphs: ['Your message reached us. We will reply to this address.'],
    button: { label: 'Open Stackplay', url: appUrl },
    note: 'If you did not send a message through our website, you can ignore this email.',
  });
