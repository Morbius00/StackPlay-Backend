import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { createMailer, type Mail, type Mailer } from '../src/modules/contact/mailer.js';
import { setup } from './helpers.js';

let close = async () => {};
afterEach(async () => {
  await close();
  close = async () => {};
});

/** Records what would have been sent, or fails like a mail server that says no. */
function fakeMailer(fail = false) {
  const sent: Mail[] = [];
  const mailer: Mailer = {
    via: 'fake',
    async send(mail) {
      if (fail) throw Object.assign(new Error('535 bad credentials'), { code: 'EAUTH', responseCode: 535 });
      sent.push(mail);
    },
  };
  return { sent, mailer };
}

async function start(mailer: Mailer | null) {
  const t = await setup({ mailer });
  close = t.close;
  return t;
}

const hello = { email: 'visitor@example.org', message: 'I would like to talk about Stackplay.' };

describe('contact form', () => {
  it('mails the owner, with replies going to the visitor', async () => {
    const { sent, mailer } = fakeMailer();
    const { guest } = await start(mailer);
    await guest.post('/contact').send(hello).expect(204);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ to: hello.email, subject: 'We received your message' });
    expect(sent[1]!.html).not.toContain(hello.message);
    expect(sent[0]).toMatchObject({ replyTo: hello.email, subject: `Stackplay: a message from ${hello.email}` });
    expect(sent[0]!.text).toContain(hello.message);
  });

  it('refuses a bad address or an empty message and sends nothing', async () => {
    const { sent, mailer } = fakeMailer();
    const { guest } = await start(mailer);
    for (const body of [{ ...hello, email: 'nope' }, { ...hello, email: 'a@b.co\r\nBcc: x@y.co' }, { ...hello, message: '    ' }, { ...hello, message: 'a'.repeat(2001) }]) {
      const res = await guest.post('/contact').send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('validation_failed');
    }
    expect(sent).toHaveLength(0);
  });

  it('quietly drops a message that filled the hidden field', async () => {
    const { sent, mailer } = fakeMailer();
    const { guest } = await start(mailer);
    await guest.post('/contact').send({ ...hello, extra: 'http://spam.example' }).expect(204);
    expect(sent).toHaveLength(0);
  });

  it('limits how much one address can send', async () => {
    const { sent, mailer } = fakeMailer();
    const { guest } = await start(mailer);
    for (let i = 0; i < 5; i++) await guest.post('/contact').send(hello).expect(204);
    const res = await guest.post('/contact').send(hello);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(sent).toHaveLength(10);
  });

  it('says so when the mail server refuses, without leaking why', async () => {
    const { guest } = await start(fakeMailer(true).mailer);
    const res = await guest.post('/contact').send(hello);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('mail_failed');
    expect(res.text).not.toContain('535');
  });

  it('says it is not set up when there is no mail account', async () => {
    const { guest } = await start(null);
    const res = await guest.post('/contact').send(hello);
    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('contact_unavailable');
  });

  it('is off until the account and the recipient are all set', () => {
    const all = { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'me@example.com', SMTP_PASS: 'abcd efgh', CONTACT_TO: 'me@example.com' };
    expect(createMailer(loadEnv({ NODE_ENV: 'test', ...all }))).not.toBeNull();
    for (const key of Object.keys(all)) expect(createMailer(loadEnv({ NODE_ENV: 'test', ...all, [key]: '' }))).toBeNull();
  });

  it('prefers HTTPS when there is a Resend key, and reports a refusal', async () => {
    const calls: { url: string; body: any }[] = [];
    let status = 200;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ message: 'nope' }), { status });
    });
    const mailer = createMailer(loadEnv({ NODE_ENV: 'test', RESEND_API_KEY: 're_test', CONTACT_TO: 'me@example.com' }))!;
    await mailer.send({ to: 'me@example.com', replyTo: hello.email, subject: 's', text: 't', html: 'h' });
    expect(calls[0]).toMatchObject({ url: 'https://api.resend.com/emails', body: { to: ['me@example.com'], reply_to: hello.email } });
    status = 403;
    await expect(mailer.send({ to: 'me@example.com', subject: 's', text: 't', html: 'h' })).rejects.toMatchObject({ responseCode: 403 });
    vi.unstubAllGlobals();
  });
});
