import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { explainStartup, isDatabaseDown } from '../src/lib/errors.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const wrapped = (cause: object) => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('driver'), cause) });

const failingWith = (error: unknown) => {
  const app = express();
  app.get('/', () => {
    throw error;
  });
  app.use(errorHandler);
  return request(app).get('/');
};

describe('errors', () => {
  it('answers 503 with a plain message when the database is unreachable', async () => {
    const res = await failingWith(wrapped({ code: 'ECONNREFUSED' }));
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.body.error.code).toBe('database_unavailable');
  });

  it('never leaks the details of an unexpected fault', async () => {
    const res = await failingWith(new Error('secret table name'));
    expect(res.status).toBe(500);
    expect(res.body.error.message).not.toContain('secret');
    expect(res.body.error.message).toContain(res.body.error.details.reference);
  });

  it('tells apart an outage from an ordinary failure', () => {
    expect(isDatabaseDown(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isDatabaseDown(wrapped({ code: '23505' }))).toBe(false);
  });

  it('explains startup problems', () => {
    expect(explainStartup(wrapped({ code: 'ENOTFOUND', hostname: 'db.example' }))).toContain('"db.example" could not be found');
    expect(explainStartup(wrapped({ code: 'ENOENT', path: 'certs/x.crt' }))).toContain('certs/x.crt');
    expect(explainStartup(wrapped({ code: '28P01' }))).toContain('password');
  });

  it('rejects a pasted redis-cli command', () => {
    expect(() => loadEnv({ REDIS_URL: 'redis-cli --tls -u redis://default:x@host:6379' })).toThrow(/redis-cli/);
    expect(loadEnv({ REDIS_URL: 'rediss://default:x@host:6379' }).REDIS_URL).toBeTruthy();
  });
});
