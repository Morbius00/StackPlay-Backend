import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insightsReport } from '../src/db/insights.js';
import { setup } from './helpers.js';

const png = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64')}`;
const answers = { role: 'engineer', purpose: ['work', 'learning'], experience: 'some', interest: ['web'] };

describe('profile', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t.close());

  it('asks the questions once, and records answers or a skip', async () => {
    const a = await t.user();
    expect((await a.get('/auth/me')).body.user.onboarded).toBe(false);
    expect((await a.put('/auth/me/onboarding').send({ answers: { ...answers, role: 'wizard' } })).status).toBe(400);
    expect((await a.put('/auth/me/onboarding').send({ answers })).body.user.onboarded).toBe(true);
    expect((await a.get('/auth/me/onboarding')).body.answers).toEqual(answers);
    expect((await a.put('/auth/me/onboarding').send({ answers: { ...answers, purpose: [] } })).status).toBe(400);
    const b = await t.user();
    expect((await b.put('/auth/me/onboarding').send({ answers: null })).body.user.onboarded).toBe(true);
    const report = await insightsReport(t.ctx.db);
    expect(report).toContain('1 answered, 1 skipped');
    expect(report).toMatch(/engineer\s+1/);
    expect(report).toMatch(/learning\s+1/);
  });

  it('lets the person change their name, but not to nothing', async () => {
    const a = await t.user();
    expect((await a.patch('/auth/me').send({ displayName: '  Ravi  ' })).body.user.displayName).toBe('Ravi');
    expect((await a.patch('/auth/me').send({ displayName: '   ' })).status).toBe(400);
  });

  it('stores, serves and removes a picture', async () => {
    const a = await t.user();
    const url: string = (await a.put('/auth/me/avatar').send({ image: png })).body.user.avatarUrl;
    expect(url).toContain(`/avatars/${a.id}?v=`);
    const picture = await request(t.app).get(`/api/v1${url}`);
    expect(picture.status).toBe(200);
    expect(picture.headers['content-type']).toBe('image/png');
    expect((await a.del('/auth/me/avatar')).body.user.avatarUrl).toBeNull();
    expect((await request(t.app).get(`/api/v1${url}`)).status).toBe(404);
  });

  it('refuses what is not a picture, and guests', async () => {
    const a = await t.user();
    const html = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    expect((await a.put('/auth/me/avatar').send({ image: html })).status).toBe(400);
    expect((await t.guest.put('/auth/me/avatar').send({ image: png })).status).toBe(401);
  });
});
