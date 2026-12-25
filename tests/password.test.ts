import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mail } from '../src/modules/contact/mailer.js';
import { contactMail } from '../src/modules/mail/templates.js';
import { setup } from './helpers.js';

let close = async () => {};
afterEach(async () => {
  await close();
  close = async () => {};
});

async function start() {
  const sent: Mail[] = [];
  const t = await setup({ mailer: { via: 'fake', send: async (m) => void sent.push(m) } });
  close = t.close;
  const person = await t.user();
  const ask = async (email: string) => {
    await t.guest.post('/auth/forgot-password').send({ email }).expect(204);
  };
  /** The link is mailed after the reply, so wait for it. */
  const link = async () => {
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    return /reset-password#([\w-]+)/.exec(sent.at(-1)!.text)![1]!;
  };
  return { ...t, sent, person, ask, link };
}

describe('forgotten password', () => {
  it('mails a link that sets a new password once and signs out every device', async () => {
    const t = await start();
    await t.ask(t.person.email.toUpperCase());
    const token = await t.link();
    expect(t.sent[0]).toMatchObject({ to: t.person.email, subject: 'Reset your Stackplay password' });
    await t.guest.post('/auth/reset-password').send({ token, password: 'a-new-password' }).expect(204);
    await t.person.get('/auth/me').expect(401);
    await t.guest.post('/auth/login').send({ email: t.person.email, password: 'password123' }).expect(401);
    await t.guest.post('/auth/login').send({ email: t.person.email, password: 'a-new-password' }).expect(200);
    const again = await t.guest.post('/auth/reset-password').send({ token, password: 'another-password' });
    expect(again.body.error.code).toBe('reset_link_invalid');
  });

  it('answers the same for an unknown address and sends nothing', async () => {
    const t = await start();
    await t.ask('nobody@example.com');
    await new Promise((r) => setTimeout(r, 100));
    expect(t.sent).toHaveLength(0);
  });

  it('honours only the newest link, and not after it expires', async () => {
    const t = await start();
    await t.ask(t.person.email);
    const first = await t.link();
    t.sent.length = 0;
    await t.ask(t.person.email);
    const second = await t.link();
    await t.guest.post('/auth/reset-password').send({ token: first, password: 'a-new-password' }).expect(400);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 60_000 });
    await t.guest.post('/auth/reset-password').send({ token: second, password: 'a-new-password' }).expect(400);
    vi.useRealTimers();
  });

  it('limits how often one account can be mailed', async () => {
    const t = await start();
    for (let i = 0; i < 3; i++) await t.ask(t.person.email);
    await t.guest.post('/auth/forgot-password').send({ email: t.person.email }).expect(429);
  });
});

describe('email layout', () => {
  it('shows what a visitor typed as text, never as markup', () => {
    const mail = contactMail('https://app.example', 'a@b.co', '<img src=x onerror=alert(1)>');
    expect(mail.html).not.toContain('<img src=x');
    expect(mail.html).toContain('https://app.example/email-logo.png');
  });
});
