import { describe, expect, it } from 'vitest';
import { readPlan } from '../src/modules/coach/build.js';
import { setup } from './helpers.js';

const empty = { nodes: [], edges: [] };
const answer = JSON.stringify({
  reply: 'Here is a plan.',
  done: 'Done.',
  users: 5000,
  steps: [
    { op: 'add', id: 'u', kind: 'users', say: 'People' },
    { op: 'add', id: 'api', kind: 'appService', label: '<b>Order</b> service', instances: 3, group: 'Services' },
    { op: 'add', id: 'x', kind: 'mainframe' },
    { op: 'connect', from: 'u', to: 'api' },
    { op: 'connect', from: 'u', to: 'api' },
    { op: 'connect', from: 'api', to: 'u' },
    { op: 'connect', from: 'api', to: 'ghost' },
    { op: 'remove', id: 'ghost' },
  ],
});

describe('Stacky builds', () => {
  it('keeps only steps that make sense', () => {
    const plan = readPlan('```json\n' + answer + '\n```', empty);
    expect(plan.steps.map((s) => s.op)).toEqual(['add', 'add', 'connect']);
    expect(plan.steps[1]).toMatchObject({ label: 'Order service', instances: 3, group: 'Services', say: '' });
    expect(plan.users).toBe(5000);
  });

  it('gives a new design users who reach it', () => {
    const plan = readPlan(JSON.stringify({ steps: [{ op: 'add', id: 'gw', kind: 'gateway' }, { op: 'add', id: 'api', kind: 'appService' }, { op: 'connect', from: 'gw', to: 'api' }] }), empty);
    expect(plan.steps.map((s) => (s.op === 'connect' ? `${s.from}>${s.to}` : `${s.op} ${'id' in s ? s.id : ''}`))).toEqual(['add users', 'add gw', 'users>gw', 'add api', 'gw>api']);
  });

  it('changes a design that is already there', () => {
    const graph = { nodes: [{ id: 'api', kind: 'appService' as const, label: 'API', instances: 2 }], edges: [] };
    const plan = readPlan(JSON.stringify({ steps: [{ op: 'update', id: 'api', instances: 6 }, { op: 'add', id: 'api', kind: 'cache' }] }), graph);
    expect(plan.steps).toEqual([{ op: 'update', id: 'api', instances: 6, say: '' }]);
  });

  it('answers signed-in people, counts it, and gives the message back when it fails', async () => {
    let fail = false;
    const t = await setup({ ai: { complete: async () => (fail ? 'not json' : answer) } });
    await t.guest.post('/coach/build').send({ prompt: 'a food ordering app' }).expect(401);
    const u = await t.user();
    const ok = await u.post('/coach/build').send({ prompt: 'a food ordering app' }).expect(200);
    expect(ok.body.steps).toHaveLength(3);
    fail = true;
    const bad = await u.post('/coach/build').send({ prompt: 'again' }).expect(503);
    expect(bad.body.error.code).toBe('ai_failed');
    expect((await u.get('/coach/quota')).body.remaining).toBe(ok.body.quota.remaining);
    await t.close();
  });

  it('says so when no AI is set up', async () => {
    const t = await setup();
    const u = await t.user();
    await u.post('/coach/build').send({ prompt: 'a chat app' }).expect(501);
    await t.close();
  });
});
