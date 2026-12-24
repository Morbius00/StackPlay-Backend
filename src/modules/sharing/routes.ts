import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { architectures, scenarios, shareLinks } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { requireUser } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { ownerIsActive } from '../architectures/access.js';
import { publicDto } from '../architectures/dto.js';
import { scenarioDto } from '../scenarios/routes.js';

export function shareRoutes(ctx: Context): Router {
  const router = Router();

  /** Works only while the design is public, not trashed, and its owner is active. */
  router.get('/:slug', rateLimit(ctx, 'share', LIMITS.rate.share), requireUser(ctx), async (req, res) => {
    const [row] = await ctx.db
      .select({ file: architectures })
      .from(shareLinks)
      .innerJoin(architectures, eq(shareLinks.architectureId, architectures.id))
      .where(eq(shareLinks.slug, String(req.params.slug)));
    const file = row?.file;
    const owner = file && !file.deletedAt && file.isPublic ? await ownerIsActive(ctx.db, file.ownerId) : null;
    if (!file || !owner) throw notFound('Shared design');
    const rows = await ctx.db.select().from(scenarios).where(eq(scenarios.architectureId, file.id)).orderBy(asc(scenarios.sortOrder));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ architecture: publicDto(file, owner.displayName), scenarios: rows.map(scenarioDto) });
  });

  return router;
}
