/**
 * Counting visitors. The website reports each browser once a day; the totals are
 * only ever read from the owner's own computer.
 */
import { count, countDistinct, desc, gte, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import type { Db } from '../../db/client.js';
import { users, visits } from '../../db/schema.js';
import { bodyOf } from '../../lib/http.js';
import { rateLimit } from '../../middleware/rateLimit.js';

const visit = z.object({ visitorId: z.uuid() });

/** Days are counted in Indian time, so "today" matches the owner's calendar. */
const ZONE = 'Asia/Kolkata';
const dayOf = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: ZONE });

export async function statsReport(db: Db) {
  const since = dayOf(new Date(Date.now() - 29 * 86_400_000));
  const joinedOn = sql<string>`to_char(${users.createdAt} at time zone ${sql.raw(`'${ZONE}'`)}, 'YYYY-MM-DD')`;
  const [seen] = await db.select({ visitors: countDistinct(visits.visitorId), signedIn: countDistinct(visits.userId) }).from(visits);
  const [accounts] = await db.select({ all: count() }).from(users);
  const days = await db
    .select({ day: visits.day, visitors: count(), signedIn: countDistinct(visits.userId) })
    .from(visits)
    .where(gte(visits.day, since))
    .groupBy(visits.day)
    .orderBy(desc(visits.day));
  const joined = await db.select({ day: joinedOn, n: count() }).from(users).groupBy(joinedOn);
  const newOn = new Map(joined.map((j) => [j.day, j.n]));
  const all = [...new Set([...days.map((d) => d.day), ...newOn.keys()])].filter((d) => d >= since).sort().reverse();
  return {
    visitors: seen!.visitors,
    signedInVisitors: seen!.signedIn,
    accounts: accounts!.all,
    days: all.map((day) => {
      const d = days.find((x) => x.day === day);
      return { day, visitors: d?.visitors ?? 0, signedIn: d?.signedIn ?? 0, newAccounts: newOn.get(day) ?? 0 };
    }),
  };
}

export function visitRoutes(ctx: Context): Router {
  const router = Router();

  router.post('/visit', rateLimit(ctx, 'visit', LIMITS.rate.visit), async (req, res) => {
    const { visitorId } = bodyOf(req, visit);
    await ctx.db
      .insert(visits)
      .values({ day: dayOf(new Date()), visitorId, userId: req.user?.id ?? null })
      .onConflictDoUpdate({ target: [visits.day, visits.visitorId], set: { userId: sql`coalesce(excluded.user_id, ${visits.userId})` } });
    res.status(204).end();
  });

  // The totals do not exist on the live server: not behind a password, simply not there.
  if (ctx.env.NODE_ENV !== 'production' && !process.env.RENDER) {
    router.get('/stats', async (req, res, next) => {
      // And only for this computer, not for others on the same network.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return next();
      res.json(await statsReport(ctx.db));
    });
  }

  return router;
}
