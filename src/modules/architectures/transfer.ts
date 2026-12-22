/** Export to a portable file, and import it back (also used to move guest work into an account). */
import { asc, eq } from 'drizzle-orm';
import express, { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { scenarios } from '../../db/schema.js';
import { contentHash } from '../../lib/crypto.js';
import { AppError, badRequest } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { graphSchema, nameField, textField } from '../../shared/graph.js';
import { scenarioConfigSchema } from '../../shared/scenario.js';
import { assertFolder, lockWorkspace } from '../folders/service.js';
import { getReadable } from './access.js';
import { listDto } from './dto.js';
import { createArchitecture, findImported, importFolderId } from './service.js';

export const EXPORT_VERSION = 1;

const itemSchema = z.object({
  title: nameField(120),
  description: textField(1000).default(''),
  graph: z.preprocess((g) => {
    if (g && typeof g === 'object' && !('schemaVersion' in g)) return { ...g, schemaVersion: 1 };
    return g;
  }, graphSchema),
  scenarios: z
    .array(z.object({ title: nameField(100), story: textField(500).default(''), question: textField(300).default(''), ...scenarioConfigSchema.shape }))
    .max(LIMITS.scenarios.maxPerArchitecture)
    .default([]),
});

const importBody = z.object({
  format: z.literal('stackplay').optional(),
  version: z.number().optional(),
  folderId: z.uuid().nullable().optional(),
  items: z.array(z.unknown()).min(1).max(LIMITS.importBatch).optional(),
});

export function transferRoutes(ctx: Context): Router {
  const router = Router();

  router.get('/:id/export', async (req, res) => {
    const file = await getReadable(ctx.db, idParam(req), req.user?.id);
    const rows = await ctx.db.select().from(scenarios).where(eq(scenarios.architectureId, file.id)).orderBy(asc(scenarios.sortOrder));
    const name = file.title.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-') || 'design';
    res.setHeader('Content-Disposition', `attachment; filename="${name}.stackplay.json"`);
    res.json({
      format: 'stackplay',
      version: EXPORT_VERSION,
      exportedAt: new Date(),
      title: file.title,
      description: file.description,
      graph: file.graph,
      scenarios: rows.map((s) => ({ title: s.title, story: s.description, question: s.question, ...s.config })),
    });
  });

  router.post('/import', requireUser(ctx), express.json({ limit: LIMITS.body.import }), async (req, res) => {
    const body = bodyOf(req, importBody);
    if (body.version !== undefined && body.version !== EXPORT_VERSION) {
      throw new AppError(400, 'unsupported_version', `This file uses format version ${body.version}. This server reads version ${EXPORT_VERSION}.`);
    }
    if (!body.items && body.format !== 'stackplay') throw badRequest('Send either a Stackplay export file or a list of items.');
    // A batch of guest designs, or one exported file.
    const isBatch = !!body.items;
    const items: unknown[] = body.items ?? [req.body];
    const me = userOf(req).id;

    const result = await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      const imported: ReturnType<typeof listDto>[] = [];
      const skipped: { index: number; title: string; reason: 'duplicate'; id: string }[] = [];
      const failed: { index: number; reason: string }[] = [];
      let folderId = body.folderId ?? null;
      await assertFolder(tx, me, folderId);

      for (const [index, raw] of items.entries()) {
        const parsed = itemSchema.safeParse(raw);
        if (!parsed.success) {
          const issue = parsed.error.issues[0]!;
          failed.push({ index, reason: `${issue.path.join('.')}: ${issue.message}` });
          continue;
        }
        const item = parsed.data;
        const importHash = contentHash({ title: item.title, graph: item.graph });
        const duplicate = await findImported(tx, me, importHash);
        if (duplicate) {
          skipped.push({ index, title: item.title, reason: 'duplicate', id: duplicate.id });
          continue;
        }
        if (isBatch && !folderId) folderId = await importFolderId(tx, me);
        const file = await createArchitecture(tx, me, { title: item.title, description: item.description, graph: item.graph, folderId, importHash });
        if (item.scenarios.length) {
          await tx.insert(scenarios).values(
            item.scenarios.map(({ title, story, question, ...config }, sortOrder) => ({
              architectureId: file.id, title, description: story, question, config, sortOrder,
            })),
          );
        }
        imported.push(listDto(file));
      }
      return { imported, skipped, failed };
    });

    res.status(result.imported.length ? 201 : 200).json(result);
  });

  return router;
}
