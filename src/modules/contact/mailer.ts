import nodemailer from 'nodemailer';
import type { Env } from '../../config/env.js';

export interface Mail {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
  /** What the startup log says about it. */
  via: string;
  /** Signs in without sending anything, so a wrong password shows at startup. Not possible over HTTPS. */
  verify?(): Promise<void>;
}

/** Brevo's HTTPS API. It can send to anyone from one verified address, with no domain of your own. */
function brevoMailer({ BREVO_API_KEY, CONTACT_TO, CONTACT_FROM }: Env): Mailer {
  const sender = { name: 'Stackplay', email: /<(.+)>/.exec(CONTACT_FROM)?.[1] ?? (CONTACT_FROM || CONTACT_TO) };
  return {
    via: 'Brevo (HTTPS)',
    async send({ to, replyTo, subject, text, html }) {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender, to: [{ email: to }], ...(replyTo && { replyTo: { email: replyTo } }), subject, htmlContent: html, textContent: text }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) await refused(res, 'Brevo');
    },
  };
}

async function refused(res: Response, service: string): Promise<never> {
  const why = ((await res.json().catch(() => null)) as { message?: string } | null)?.message;
  throw Object.assign(new Error(why ?? 'no reason given'), { code: 'EAPI', service, responseCode: res.status });
}

/** Resend's HTTPS API: port 443 is open on every host. */
function resendMailer({ RESEND_API_KEY, CONTACT_FROM }: Env): Mailer {
  return {
    via: 'Resend (HTTPS)',
    async send({ to, replyTo, subject, text, html }) {
      // Without a domain of your own, Resend delivers only to the address your Resend account uses.
      const from = CONTACT_FROM || 'Stackplay <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'stackplay-api' },
        body: JSON.stringify({ from, to: [to], reply_to: replyTo, subject, text, html }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) await refused(res, 'Resend');
    },
  };
}

/** null until a way to send and a recipient are set. The contact form then says it is not set up. */
export function createMailer(env: Env): Mailer | null {
  if (env.BREVO_API_KEY && env.CONTACT_TO) return brevoMailer(env);
  if (env.RESEND_API_KEY && env.CONTACT_TO) return resendMailer(env);
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, CONTACT_TO } = env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !CONTACT_TO) return null;
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    // 465 is encrypted from the first byte. Any other port must upgrade before the password is sent.
    secure: SMTP_PORT === 465,
    requireTLS: SMTP_PORT !== 465,
    // Google shows app passwords in groups of four, and they are often pasted that way.
    auth: { user: SMTP_USER, pass: SMTP_HOST === 'smtp.gmail.com' ? SMTP_PASS.replace(/\s/g, '') : SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    via: `SMTP (${SMTP_HOST})`,
    async send({ to, replyTo, subject, text, html }) {
      // Sent from your own account, because mail servers reject a made-up sender. Reply-To is the visitor.
      await transport.sendMail({ from: { name: 'Stackplay', address: SMTP_USER }, to, replyTo, subject, text, html });
    },
    async verify() {
      await transport.verify();
    },
  };
}

/** What a failed send means, for the log. Never includes the message or the password. */
export function explainMailError(error: unknown) {
  const { code, service, responseCode, message } = error as { code?: string; service?: string; responseCode?: number; message?: string };
  if (code === 'EAPI') return `${service} did not accept the message (${responseCode}: ${message})`;
  if (code === 'EAUTH') return `the mail server refused the sign-in (${responseCode ?? code}). Check SMTP_USER and SMTP_PASS. Gmail needs an app password.`;
  if (code === 'ETLS') return 'the connection could not be encrypted, so nothing was sent. Check SMTP_PORT (587 or 465).';
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET' || code === 'EDNS') return `could not reach the mail server (${code}: ${message}). Check SMTP_HOST and SMTP_PORT, and that your network allows it.`;
  return `the mail server did not accept the message (${[code, responseCode].filter(Boolean).join(' ') || message})`;
}
