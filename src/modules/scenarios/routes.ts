import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { scenarios } from '../../db/schema.js';
import { limitReached, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { nameField, textField } from '../../shared/graph.js';
import { scenarioConfigSchema } from '../../shared/scenario.js';
import { getEditable, getReadable, lockEditable } from '../architectures/access.js';

/** Requests and responses use the same flat shape. */
const createBody = z.object({
  architectureId: z.uuid(),
  title: nameField(100),
  story: textField(500).default(''),
  question: textField(300).default(''),
  ...scenarioConfigSchema.shape,
});
const updateBody = z.object({
  title: nameField(100).optional(),
  story: textField(500).optional(),
  question: textField(300).optional(),
  traffic: scenarioConfigSchema.shape.traffic.optional(),
  failures: scenarioConfigSchema.shape.failures.unwrap().optional(),
  seed: scenarioConfigSchema.shape.seed.unwrap().optional(),
});

export const scenarioDto = (s: typeof scenarios.$inferSelect) => ({
  id: s.id, architectureId: s.architectureId, title: s.title, story: s.description, question: s.question,
  traffic: s.config.traffic, failures: s.config.failures, seed: s.config.seed, isPreset: s.isPreset,
});

export function scenarioRoutes(ctx: Context): Router {
  const router = Router();

  /** Without architectureId: the global scenarios. With it: that design's own. */
  router.get('/', async (req, res) => {
    const id = z.uuid().optional().parse(req.query.architectureId);
    if (id) await getReadable(ctx.db, id, req.user?.id);
    const rows = await ctx.db
      .select()
      .from(scenarios)
      .where(id ? eq(scenarios.architectureId, id) : and(isNull(scenarios.architectureId), eq(scenarios.isPreset, true)))
      .orderBy(asc(scenarios.sortOrder), asc(scenarios.createdAt));
    res.json({ scenarios: rows.map(scenarioDto) });
  });

  router.post('/', requireUser(ctx), async (req, res) => {
    const body = bodyOf(req, createBody);
    const row = await ctx.db.transaction(async (tx) => {
      await lockEditable(tx, body.architectureId, userOf(req).id);
      const [existing] = await tx.select({ n: count() }).from(scenarios).where(eq(scenarios.architectureId, body.architectureId));
      if (existing!.n >= LIMITS.scenarios.maxPerArchitecture) {
        throw limitReached(`A design can have up to ${LIMITS.scenarios.maxPerArchitecture} scenarios.`);
      }
      const { architectureId, title, story, question, ...config } = body;
      const [created] = await tx.insert(scenarios).values({ architectureId, title, description: story, question, config }).returning();
      return created!;
    });
    ctx.rooms?.scenariosChanged(body.architectureId);
    res.status(201).json({ scenario: scenarioDto(row) });
  });

  async function ownScenario(id: string, userId: string) {
    const [row] = await ctx.db.select().from(scenarios).where(eq(scenarios.id, id));
    if (!row?.architectureId) throw notFound('Scenario');
    await getEditable(ctx.db, row.architectureId, userId);
    return row;
  }

  router.put('/:id', requireUser(ctx), async (req, res) => {
    const current = await ownScenario(idParam(req), userOf(req).id);
    const body = bodyOf(req, updateBody);
    const [row] = await ctx.db
      .update(scenarios)
      .set({
        title: body.title ?? current.title,
        description: body.story ?? current.description,
        question: body.question ?? current.question,
        config: {
          traffic: body.traffic ?? current.config.traffic,
          failures: body.failures ?? current.config.failures,
          seed: body.seed ?? current.config.seed,
        },
      })
      .where(eq(scenarios.id, current.id))
      .returning();
    if (!row) throw notFound('Scenario');
    ctx.rooms?.scenariosChanged(row.architectureId!);
    res.json({ scenario: scenarioDto(row) });
  });

  router.delete('/:id', requireUser(ctx), async (req, res) => {
    const current = await ownScenario(idParam(req), userOf(req).id);
    await ctx.db.delete(scenarios).where(eq(scenarios.id, current.id));
    ctx.rooms?.scenariosChanged(current.architectureId!);
    res.status(204).end();
  });

  return router;
}
