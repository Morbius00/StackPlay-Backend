import nodemailer from 'nodemailer';
import type { Env } from '../../config/env.js';

export interface Mail {
  replyTo: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
  /** Signs in to the mail server without sending anything, so a wrong password shows at startup. */
  verify(): Promise<void>;
}

/** null until a mail account and a recipient are set. The contact form then says it is not set up. */
export function createMailer(env: Env): Mailer | null {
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
    async send({ replyTo, subject, text }) {
      // Sent from your own account, because mail servers reject a made-up sender. Reply-To is the visitor.
      await transport.sendMail({ from: { name: 'Stackplay', address: SMTP_USER }, to: CONTACT_TO, replyTo, subject, text });
    },
    async verify() {
      await transport.verify();
    },
  };
}

/** What a failed send means, for the log. Never includes the message or the password. */
export function explainMailError(error: unknown) {
  const { code, responseCode, message } = error as { code?: string; responseCode?: number; message?: string };
  if (code === 'EAUTH') return `the mail server refused the sign-in (${responseCode ?? code}). Check SMTP_USER and SMTP_PASS. Gmail needs an app password.`;
  if (code === 'ETLS') return 'the connection could not be encrypted, so nothing was sent. Check SMTP_PORT (587 or 465).';
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET' || code === 'EDNS') return `could not reach the mail server (${code}: ${message}). Check SMTP_HOST and SMTP_PORT, and that your network allows it.`;
  return `the mail server did not accept the message (${[code, responseCode].filter(Boolean).join(' ') || message})`;
}
