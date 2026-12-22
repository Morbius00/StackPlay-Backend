import type { Request, RequestHandler, Response } from 'express';
import type { Context } from '../context.js';
import { AppError } from '../lib/errors.js';

export async function consume(ctx: Context, res: Response, key: string, [max, windowSeconds]: readonly [number, number]) {
  const { count, ttl } = await ctx.kv.incr(`rl:${key}`, windowSeconds);
  if (count > max) {
    res.setHeader('Retry-After', String(ttl));
    throw new AppError(429, 'rate_limited', `Too many requests. Try again in ${ttl} seconds.`, { retryAfterSeconds: ttl });
  }
}

export function rateLimit(
  ctx: Context,
  name: string,
  rule: readonly [number, number],
  keyOf: (req: Request) => string = (req) => req.ip ?? 'unknown',
): RequestHandler {
  return async (req, res, next) => {
    await consume(ctx, res, `${name}:${keyOf(req)}`, rule);
    next();
  };
}
