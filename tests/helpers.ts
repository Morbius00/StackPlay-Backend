import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { Context } from '../src/context.js';
import { openDatabase } from '../src/db/client.js';
import { seed } from '../src/db/seed.js';
import { MemoryKv } from '../src/lib/kv.js';
import type { AiProvider } from '../src/modules/coach/provider.js';
import type { Mailer } from '../src/modules/contact/mailer.js';
import { defaultConfigOf } from '../src/db/seeds/nodeTypes.js';
import type { NodeKind } from '../src/shared/graph.js';

export async function setup(options: { ai?: AiProvider | null; mailer?: Mailer | null; env?: Record<string, string> } = {}) {
  const database = await openDatabase('', 'memory://');
  await database.migrate();
  await seed(database.db);
  const env = loadEnv({ NODE_ENV: 'test', ...options.env });
  const ctx: Context = { env, db: database.db, kv: new MemoryKv(), ai: options.ai ?? null, mailer: options.mailer ?? null };
  const app = createApp(ctx);
  let counter = 0;

  /** A signed-in client. Rate counters are cleared so tests do not throttle each other. */
  async function user(name = 'Asha') {
    await ctx.kv.close();
    const email = `user${++counter}@example.com`;
    const res = await request(app).post('/api/v1/auth/signup').send({ email, password: 'password123', displayName: name });
    if (res.status !== 201) throw new Error(`signup failed: ${res.text}`);
    return { ...client(res.body.token), id: res.body.user.id as string, email, token: res.body.token as string };
  }

  function client(token?: string) {
    const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (path: string) => {
      const r = request(app)[method](`/api/v1${path}`);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    };
    return { get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
  }

  return { app, ctx, database, user, guest: client(), client, close: () => database.close() };
}

export const node = (id: string, kind: NodeKind = 'appService', x = 0) => ({
  id, kind, label: id, position: { x, y: 0 }, config: defaultConfigOf(kind),
});

export const graph = (ids: string[], edges: [string, string][] = []) => ({
  schemaVersion: 1,
  nodes: ids.map((id, i) => node(id, 'appService', i * 100)),
  edges: edges.map(([source, target]) => ({ id: `${source}-${target}`, source, target })),
});

export const summary = (over: Record<string, unknown> = {}) => ({
  verdict: 'failed', durationSeconds: 60, totalRequests: 1000, droppedPercent: 40, p95LatencyMs: 2000,
  peakUtilisation: { a: 1.5 }, scalingEvents: [], singlePointsOfFailure: ['a'], bottleneckNodeId: 'a', ...over,
});

export const scenarioConfig = { traffic: { kind: 'spike', durationSeconds: 60, peakUsers: 1000 } };
