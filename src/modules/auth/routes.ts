import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import {
  architectures, architectureVersions, coachMessages, coachThreads, folders, scenarios, sessions, simulationRuns, userAvatars, users,
} from '../../db/schema.js';
import { hashPassword, hashToken, newToken, verifyPassword } from '../../lib/crypto.js';
import { AppError, conflict, unauthorized } from '../../lib/errors.js';
import { bodyOf } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { consume, rateLimit } from '../../middleware/rateLimit.js';
import { nameField } from '../../shared/graph.js';
import { asLists, onboardingBody } from '../../shared/onboarding.js';
import { avatarBody, readImage } from './avatar.js';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const signupBody = z.object({
  email,
  password: z.string().min(8, 'password must be at least 8 characters').max(128),
  displayName: nameField(60),
});
const loginBody = z.object({ email, password: z.string().min(1).max(128) });
const passwordBody = z.object({ password: z.string().min(1).max(128) });

type UserRow = Pick<typeof users.$inferSelect, 'id' | 'email' | 'displayName' | 'avatarUrl' | 'createdAt' | 'deletionRequestedAt' | 'onboardedAt'>;

export function userDto(u: UserRow) {
  const deletionScheduledAt = u.deletionRequestedAt
    ? new Date(u.deletionRequestedAt.getTime() + LIMITS.accountDeletionGraceDays * 86_400_000)
    : null;
  return { id: u.id, email: u.email, displayName: u.displayName, avatarUrl: u.avatarUrl, onboarded: u.onboardedAt !== null, createdAt: u.createdAt, deletionScheduledAt };
}

export function authRoutes(ctx: Context): Router {
  const router = Router();
  const perIp = rateLimit(ctx, 'auth-ip', LIMITS.rate.authIp);
  let decoy: Promise<string> | undefined;

  async function startSession(userId: string) {
    const token = newToken();
    const expiresAt = new Date(Date.now() + LIMITS.sessionDays * 86_400_000);
    await ctx.db.insert(sessions).values({ userId, tokenHash: hashToken(token, ctx.env.AUTH_SECRET), expiresAt });
    return { token, expiresAt };
  }

  router.post('/signup', perIp, async (req, res) => {
    const body = bodyOf(req, signupBody);
    const [user] = await ctx.db
      .insert(users)
      .values({ email: body.email, displayName: body.displayName, passwordHash: await hashPassword(body.password) })
      .onConflictDoNothing()
      .returning();
    if (!user) throw conflict('email_taken', 'An account with this email already exists.');
    res.status(201).json({ user: userDto(user), ...(await startSession(user.id)) });
  });

  router.post('/login', perIp, async (req, res) => {
    const body = bodyOf(req, loginBody);
    await consume(ctx, res, `auth-email:${body.email}`, LIMITS.rate.authEmail);
    const [user] = await ctx.db.select().from(users).where(eq(users.email, body.email));
    // Verify against a decoy when the email is unknown, so timing does not reveal accounts.
    decoy ??= hashPassword(newToken());
    const ok = await verifyPassword(body.password, user?.passwordHash ?? (await decoy));
    if (!user || !ok) throw unauthorized('Email or password is incorrect.');
    res.json({ user: userDto(user), ...(await startSession(user.id)) });
  });

  router.post('/logout', requireUser(ctx), async (req, res) => {
    await ctx.db.delete(sessions).where(eq(sessions.id, userOf(req).sessionId));
    res.status(204).end();
  });

  router.get('/me', requireUser(ctx), (req, res) => {
    res.json({ user: userDto(userOf(req)) });
  });

  router.patch('/me', requireUser(ctx), async (req, res) => {
    const { displayName } = bodyOf(req, z.object({ displayName: nameField(60) }));
    const [updated] = await ctx.db.update(users).set({ displayName }).where(eq(users.id, userOf(req).id)).returning();
    res.json({ user: userDto(updated!) });
  });

  router.get('/me/onboarding', requireUser(ctx), async (req, res) => {
    const [row] = await ctx.db.select({ answers: users.onboarding }).from(users).where(eq(users.id, userOf(req).id));
    res.json({ answers: asLists(row?.answers ?? null) });
  });

  /** `answers: null` records that the questions were skipped, so they are not asked again. */
  router.put('/me/onboarding', requireUser(ctx), async (req, res) => {
    const { answers } = bodyOf(req, z.object({ answers: onboardingBody.nullable() }));
    const [updated] = await ctx.db
      .update(users)
      .set({ onboarding: answers, onboardedAt: new Date() })
      .where(eq(users.id, userOf(req).id))
      .returning();
    res.json({ user: userDto(updated!) });
  });

  router.put('/me/avatar', requireUser(ctx), async (req, res) => {
    const userId = userOf(req).id;
    const picture = readImage(bodyOf(req, avatarBody).image);
    await ctx.db.insert(userAvatars).values({ userId, ...picture }).onConflictDoUpdate({ target: userAvatars.userId, set: picture });
    // The number at the end changes with each upload, so browsers fetch the new one.
    const [updated] = await ctx.db.update(users).set({ avatarUrl: `/avatars/${userId}?v=${Date.now()}` }).where(eq(users.id, userId)).returning();
    res.json({ user: userDto(updated!) });
  });

  router.delete('/me/avatar', requireUser(ctx), async (req, res) => {
    const userId = userOf(req).id;
    await ctx.db.delete(userAvatars).where(eq(userAvatars.userId, userId));
    const [updated] = await ctx.db.update(users).set({ avatarUrl: null }).where(eq(users.id, userId)).returning();
    res.json({ user: userDto(updated!) });
  });

  router.get('/me/usage', requireUser(ctx), async (req, res) => {
    const userId = userOf(req).id;
    const [files] = await ctx.db.select({ n: count() }).from(architectures).where(eq(architectures.ownerId, userId));
    const [dirs] = await ctx.db.select({ n: count() }).from(folders).where(eq(folders.ownerId, userId));
    const usage = {
      architectures: { used: files!.n, max: LIMITS.architectures.maxPerUser },
      folders: { used: dirs!.n, max: LIMITS.folders.maxPerUser },
    };
    const warnings = Object.entries(usage)
      .filter(([, u]) => u.used >= u.max * 0.8)
      .map(([name, u]) => `You are using ${u.used} of ${u.max} ${name}.`);
    res.json({ usage, warnings });
  });

  /** Everything the user owns, offered before account deletion. */
  router.get('/me/export', requireUser(ctx), async (req, res) => {
    const me = userOf(req);
    const { db } = ctx;
    const files = await db.select().from(architectures).where(eq(architectures.ownerId, me.id)).orderBy(asc(architectures.createdAt));
    const ids = files.map((f) => f.id);
    const none = ids.length === 0;
    const threads = await db.select().from(coachThreads).where(eq(coachThreads.userId, me.id));
    res.setHeader('Content-Disposition', 'attachment; filename="stackplay-account.json"');
    res.json({
      exportedAt: new Date(),
      user: userDto(me),
      onboarding: (await db.select({ answers: users.onboarding }).from(users).where(eq(users.id, me.id)))[0]?.answers ?? null,
      folders: await db.select().from(folders).where(eq(folders.ownerId, me.id)),
      architectures: files,
      scenarios: none ? [] : await db.select().from(scenarios).where(inArray(scenarios.architectureId, ids)),
      versions: none ? [] : await db.select().from(architectureVersions).where(inArray(architectureVersions.architectureId, ids)),
      runs: none ? [] : await db.select().from(simulationRuns).where(inArray(simulationRuns.architectureId, ids)),
      coachThreads: threads,
      coachMessages: threads.length
        ? await db.select().from(coachMessages).where(inArray(coachMessages.threadId, threads.map((t) => t.id))).orderBy(asc(coachMessages.seq))
        : [],
    });
  });

  /** Schedules deletion. Data is removed after the grace period. */
  router.delete('/me', requireUser(ctx), async (req, res) => {
    const me = userOf(req);
    const { password } = bodyOf(req, passwordBody);
    await consume(ctx, res, `auth-email:${me.email}`, LIMITS.rate.authEmail);
    const [user] = await ctx.db.select().from(users).where(eq(users.id, me.id));
    // 403 rather than 401: the session is fine, only the password is wrong.
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new AppError(403, 'wrong_password', 'Password is incorrect.');
    }
    const [updated] = await ctx.db
      .update(users)
      .set({ deletionRequestedAt: user.deletionRequestedAt ?? new Date() })
      .where(eq(users.id, me.id))
      .returning();
    res.json({ user: userDto(updated!) });
  });

  router.post('/me/cancel-deletion', requireUser(ctx), async (req, res) => {
    const [updated] = await ctx.db
      .update(users)
      .set({ deletionRequestedAt: null })
      .where(and(eq(users.id, userOf(req).id)))
      .returning();
    res.json({ user: userDto(updated!) });
  });

  return router;
}
