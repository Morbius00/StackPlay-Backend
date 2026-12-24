import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { RENDER_PROXIES } from '../src/config/proxy.js';

describe('deployment settings', () => {
  it('finds the visitor behind Render, whatever they add to the header', async () => {
    const app = express().set('trust proxy', RENDER_PROXIES).get('/', (req, res) => void res.send(req.ip));
    for (const chain of ['203.0.113.9, 172.64.0.1', '203.0.113.9, 162.158.1.1, 10.1.2.3', '8.8.8.8, 203.0.113.9, 104.16.0.1, 10.0.0.2']) {
      const res = await request(app).get('/').set('X-Forwarded-For', chain);
      expect(res.text).toBe('203.0.113.9');
    }
  });

  it('forgives a trailing slash in the frontend address', () => {
    const env = loadEnv({ NODE_ENV: 'test', CORS_ORIGIN: 'https://a.vercel.app/, http://localhost:5173' });
    expect(env.CORS_ORIGIN).toBe('https://a.vercel.app,http://localhost:5173');
  });

  it('accepts "render" or a number of proxies', () => {
    expect(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'render' }).TRUST_PROXY).toBe('render');
    expect(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
  });
});
