import type { Request, RequestHandler } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import type { Context } from '../context.js';
import { sessions, users } from '../db/schema.js';
import { hashToken } from '../lib/crypto.js';
import { unauthorized } from '../lib/errors.js';
import { LIMITS } from '../config/limits.js';
import { consume } from './rateLimit.js';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  onboardedAt: Date | null;
  createdAt: Date;
  deletionRequestedAt: Date | null;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Reads the bearer token if there is one. A bad or expired token is an error, not a guest. */
export function loadUser(ctx: Context): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header) return next();
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw unauthorized('Invalid Authorization header');
    const [row] = await ctx.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        onboardedAt: users.onboardedAt,
        createdAt: users.createdAt,
        deletionRequestedAt: users.deletionRequestedAt,
        sessionId: sessions.id,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, hashToken(token, ctx.env.AUTH_SECRET)), gt(sessions.expiresAt, new Date())));
    if (!row) throw unauthorized('Your session has expired. Please sign in again.');
    req.user = row;
    next();
  };
}

/** Sign-in required. Also applies the per-user limit on write requests. */
export function requireUser(ctx: Context): RequestHandler {
  return async (req, res, next) => {
    if (!req.user) throw unauthorized();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      await consume(ctx, res, `write:${req.user.id}`, LIMITS.rate.write);
    }
    next();
  };
}

export const userOf = (req: Request): AuthUser => {
  if (!req.user) throw unauthorized();
  return req.user;
};
