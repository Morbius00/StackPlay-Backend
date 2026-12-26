/*! Copyright (c) 2026 Raj Saha. All rights reserved.
 *  StackPlay Crisis mode. NOT open source and NOT covered by the AGPL. See LICENSE-CRISIS.md.
 *  SPDX-License-Identifier: LicenseRef-StackPlay-Crisis */
/**
 * Solved incidents, for the rank and badge on a profile. The game runs in the
 * browser, so a score is what the player's browser says: fine for a badge, not
 * enough for a public leaderboard.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import type { Context } from '../../context.js';
import { crisisSolves } from '../../db/schema.js';
import { requireUser, userOf } from '../../middleware/auth.js';

const solveSchema = z.object({
  caseId: z.string().regex(/^[a-z0-9-]{1,40}$/),
  score: z.number().int().min(1).max(100),
  seconds: z.number().int().min(1).max(3600),
});

export function crisisRoutes(ctx: Context): Router {
  const router = Router();
  router.use(requireUser(ctx));

  const mine = (userId: string) =>
    ctx.db
      .select({ caseId: crisisSolves.caseId, score: crisisSolves.score, seconds: crisisSolves.seconds, solvedAt: crisisSolves.solvedAt })
      .from(crisisSolves)
      .where(eq(crisisSolves.userId, userId))
      .orderBy(asc(crisisSolves.solvedAt));

  router.get('/solves', async (req, res) => {
    res.json({ solves: await mine(userOf(req).id) });
  });

  router.post('/solves', async (req, res) => {
    const body = solveSchema.parse(req.body);
    const userId = userOf(req).id;
    // Only a better play replaces the one already kept.
    await ctx.db
      .insert(crisisSolves)
      .values({ userId, ...body })
      .onConflictDoUpdate({
        target: [crisisSolves.userId, crisisSolves.caseId],
        set: { score: body.score, seconds: body.seconds },
        setWhere: sql`${crisisSolves.score} < ${body.score}`,
      });
    res.json({ solves: await mine(userId) });
  });

  return router;
}
