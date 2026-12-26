import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiProvider } from '../src/modules/coach/provider.js';
import { graph, setup, summary } from './helpers.js';

let calls = 0;
let broken = false;
const ai: AiProvider = {
  async complete(_system, _messages, { json }) {
    calls++;
    if (broken) throw new Error('provider down');
    return json
      ? JSON.stringify({ headline: 'The service ran out of room.', insights: [{ title: 'Overload', explanation: 'Too much load.', nodeId: 'a', suggestions: ['Add instances'] }] })
      : 'Try adding instances.';
  },
};

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup({ ai, env: { COACH_DAILY_LIMIT: '3' } }); });
afterAll(() => t.close());

const context = (n = 40) => ({ summary: summary({ droppedPercent: n }) });
const make = async (u: any) => (await u.post('/architectures').send({ title: 'D', graph: graph(['a']) }).expect(201)).body.architecture;

describe('coach', () => {
  it('requires sign-in', async () => {
    await t.guest.post('/coach/analyze').send({ context: context() }).expect(401);
  });

  it('caches the same run and stops at the daily limit', async () => {
    const u = await t.user();
    calls = 0;
    expect((await u.post('/coach/analyze').send({ context: context(1) }).expect(200)).body.source).toBe('ai');
    expect((await u.post('/coach/analyze').send({ context: context(1) }).expect(200)).body.source).toBe('cache');
    expect(calls).toBe(1);
    await u.post('/coach/analyze').send({ context: context(2) }).expect(200);
    await u.post('/coach/analyze').send({ context: context(3) }).expect(200);
    const over = await u.post('/coach/analyze').send({ context: context(4) }).expect(429);
    expect(over.body.error.code).toBe('coach_limit_reached');
    expect(over.body.error.details.resetsAt).toBeTruthy();
    expect((await u.get('/coach/quota')).body.remaining).toBe(0);
  });

  it('answers one question from the crisis room, within the same daily limit', async () => {
    const body = { situation: 'Half the requests are failing.', question: 'Where do I look?' };
    await t.guest.post('/coach/ask').send(body).expect(401);
    const u = await t.user();
    expect((await u.post('/coach/ask').send(body).expect(200)).body).toMatchObject({ reply: 'Try adding instances.', quota: { remaining: 2 } });
    await u.post('/coach/ask').send({ ...body, question: '' }).expect(400);
    broken = true;
    expect((await u.post('/coach/ask').send(body).expect(200)).body).toMatchObject({ reply: null, quota: { remaining: 2 } });
    broken = false;
    await u.post('/coach/ask').send(body).expect(200);
    await u.post('/coach/ask').send(body).expect(200);
    await u.post('/coach/ask').send(body).expect(429);
  });

  it('falls back to rules when the AI fails, without using quota or changing the design', async () => {
    const u = await t.user();
    const a = await make(u);
    broken = true;
    const res = await u.post('/coach/analyze').send({ context: context(5) }).expect(200);
    expect(res.body).toMatchObject({ source: 'rules', quota: { remaining: 3 } });
    broken = false;

    const thread = await u.post('/coach/threads').send({ architectureId: a.id, context: context(6) }).expect(201);
    const id = thread.body.thread.id;
    const reply = await u.post(`/coach/threads/${id}/messages`).send({ question: 'Redesign it for me' }).expect(201);
    expect(reply.body.reply).toBeTruthy();
    await u.post(`/coach/threads/${id}/messages`).send({ question: 'x'.repeat(501) }).expect(400);
    const history = await u.get(`/coach/threads/${id}`).expect(200);
    expect(history.body.messages.map((m: any) => m.role)).toEqual(['coach', 'user', 'coach']);
    expect((await u.get(`/architectures/${a.id}`)).body.architecture.graph.nodes).toHaveLength(1);
    await (await t.user()).get(`/coach/threads/${id}`).expect(404);
    await u.del(`/coach/threads/${id}`).expect(204);
  });

  it('opens a conversation for a question without spending a call on an explanation', async () => {
    const u = await t.user();
    const a = await make(u);
    calls = 0;
    const thread = await u.post('/coach/threads').send({ architectureId: a.id, context: context(7), useAi: false }).expect(201);
    expect(thread.body.source).toBe('rules');
    await u.post(`/coach/threads/${thread.body.thread.id}/messages`).send({ question: 'Why?' }).expect(201);
    expect(calls).toBe(1);
  });
});
