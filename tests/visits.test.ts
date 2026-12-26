import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { setup } from './helpers.js';

describe('visitor counts', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await setup();
  });
  afterAll(() => t.close());

  const one = '11111111-1111-4111-8111-111111111111';
  const two = '22222222-2222-4222-8222-222222222222';

  it('counts each browser once a day, and notes when it was signed in', async () => {
    for (const visitorId of [one, one, two]) expect((await t.guest.post('/visit').send({ visitorId })).status).toBe(204);
    const a = await t.user();
    await a.post('/visit').send({ visitorId: one });
    // Signing out later the same day does not undo it.
    await t.guest.post('/visit').send({ visitorId: one });
    const { body } = await t.guest.get('/stats');
    expect(body).toMatchObject({ visitors: 2, signedInVisitors: 1, accounts: 1 });
    expect(body.days).toMatchObject([{ visitors: 2, signedIn: 1, newAccounts: 1 }]);
  });

  it('refuses nonsense', async () => {
    expect((await t.guest.post('/visit').send({ visitorId: 'me' })).status).toBe(400);
  });

  it('has no totals on the live server', async () => {
    const live = await setup({ env: { NODE_ENV: 'production', DATABASE_URL: 'postgres://unused', AUTH_SECRET: 'x'.repeat(32) } });
    expect((await request(live.app).get('/api/v1/stats')).status).toBe(404);
    await live.close();
  });
});
