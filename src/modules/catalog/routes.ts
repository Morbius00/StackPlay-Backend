import { and, asc, eq } from 'drizzle-orm';
import { Router, type Response } from 'express';
import type { Context } from '../../context.js';
import { architectures, nodeTypes, scenarios } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { scenarioDto } from '../scenarios/routes.js';

export const CATALOG_CACHE_KEYS = ['catalog:node-types', 'catalog:presets'];
const TTL = 300;

/** Read-heavy, rarely changing data: cached in the store and by the browser. */
async function cached(ctx: Context, res: Response, key: string, load: () => Promise<unknown>) {
  let body = await ctx.kv.get(key);
  if (!body) {
    body = JSON.stringify(await load());
    await ctx.kv.set(key, body, TTL);
  }
  res.setHeader('Cache-Control', `public, max-age=${TTL}`);
  res.type('application/json').send(body);
}

export function catalogRoutes(ctx: Context): Router {
  const router = Router();

  router.get('/node-types', (_req, res) =>
    cached(ctx, res, 'catalog:node-types', async () => ({
      nodeTypes: await ctx.db.select().from(nodeTypes).orderBy(asc(nodeTypes.sortOrder)),
    })),
  );

  router.get('/presets', (_req, res) =>
    cached(ctx, res, 'catalog:presets', async () => ({
      presets: await ctx.db
        .select({ id: architectures.id, slug: architectures.companySlug, title: architectures.title, description: architectures.description })
        .from(architectures)
        .where(eq(architectures.kind, 'preset'))
        .orderBy(asc(architectures.createdAt), asc(architectures.title)),
    })),
  );

  async function findPreset(slug: string) {
    const [row] = await ctx.db
      .select()
      .from(architectures)
      .where(and(eq(architectures.kind, 'preset'), eq(architectures.companySlug, slug)));
    if (!row) throw notFound('Preset');
    return row;
  }

  router.get('/presets/:slug', async (req, res) => {
    const p = await findPreset(String(req.params.slug));
    res.setHeader('Cache-Control', `public, max-age=${TTL}`);
    res.json({
      preset: {
        id: p.id, slug: p.companySlug, title: p.title, description: p.description,
        learnNotes: p.learnNotes ?? [], graph: p.graph,
        disclaimer: 'A simplified educational model, not the real system of any company.',
      },
    });
  });

  router.get('/presets/:slug/scenarios', async (req, res) => {
    const p = await findPreset(String(req.params.slug));
    const rows = await ctx.db.select().from(scenarios).where(eq(scenarios.architectureId, p.id)).orderBy(asc(scenarios.sortOrder));
    res.setHeader('Cache-Control', `public, max-age=${TTL}`);
    res.json({ scenarios: rows.map(scenarioDto) });
  });

  return router;
}
