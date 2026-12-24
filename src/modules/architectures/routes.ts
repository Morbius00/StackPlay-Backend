import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import type { Context } from '../../context.js';
import { architectures, shareLinks, simulationRuns } from '../../db/schema.js';
import { contentHash, shortSlug } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { emptyGraph, graphSchema, nameField, textField } from '../../shared/graph.js';
import { assertFolder, freeName, lockWorkspace } from '../folders/service.js';
import { createVersion } from '../history/service.js';
import { getReadable, lockOwned, ownerIsActive, roleOf, teamRole, type Architecture } from './access.js';
import { listDto, memberDto, ownerDto } from './dto.js';
import { memberRoutes } from '../sharing/members.js';
import { placeForNewProject } from '../workspaces/access.js';
import { copyScenarios, createArchitecture, saveArchitecture } from './service.js';

const title = nameField(120);
const description = textField(1000);
const createBody = z.object({
  title,
  description: description.optional(),
  graph: graphSchema.optional(),
  folderId: z.uuid().nullable().optional(),
  workspaceId: z.uuid().nullable().optional(),
});
const updateBody = z.object({
  title: title.optional(),
  description: description.optional(),
  isPublic: z.boolean().optional(),
  graph: graphSchema.optional(),
  baseRevision: z.number().int().positive().optional(),
});
const draftBody = z.object({ graph: graphSchema, baseRevision: z.number().int().positive() });
const forkBody = z.object({ title: title.optional(), folderId: z.uuid().nullable().optional(), workspaceId: z.uuid().nullable().optional() });
const moveBody = z
  .object({ folderId: z.uuid().nullable().optional(), workspaceId: z.uuid().nullable().optional() })
  .refine((b) => b.folderId !== undefined || b.workspaceId !== undefined, 'send folderId or workspaceId');
const listQuery = z.object({
  folderId: z.union([z.uuid(), z.literal('root')]).optional(),
  starred: z.enum(['true', 'false']).optional(),
});

export function architectureRoutes(ctx: Context): Router {
  const router = Router();
  const auth = requireUser(ctx);
  const { db } = ctx;

  async function withVerdicts(rows: Architecture[]) {
    if (!rows.length) return [];
    const runs = await db
      .select({ id: simulationRuns.architectureId, verdict: simulationRuns.verdict })
      .from(simulationRuns)
      .where(inArray(simulationRuns.architectureId, rows.map((r) => r.id)))
      .orderBy(desc(simulationRuns.seq));
    const last = new Map<string, string>();
    for (const run of runs) if (!last.has(run.id)) last.set(run.id, run.verdict);
    return rows.map((r) => listDto(r, last.get(r.id) ?? null));
  }

  const mine = (userId: string) => and(eq(architectures.ownerId, userId), isNull(architectures.deletedAt));

  router.get('/', auth, async (req, res) => {
    const q = listQuery.parse(req.query);
    const folder =
      q.folderId === 'root' ? isNull(architectures.folderId) : q.folderId ? eq(architectures.folderId, q.folderId) : undefined;
    const rows = await db
      .select()
      .from(architectures)
      .where(and(mine(userOf(req).id), folder, q.starred === 'true' ? eq(architectures.isStarred, true) : undefined))
      .orderBy(desc(architectures.updatedAt));
    res.json({ architectures: await withVerdicts(rows) });
  });

  router.get('/recent', auth, async (req, res) => {
    const rows = await db
      .select()
      .from(architectures)
      .where(and(mine(userOf(req).id), isNotNull(architectures.lastOpenedAt)))
      .orderBy(desc(architectures.lastOpenedAt))
      .limit(12);
    res.json({ architectures: await withVerdicts(rows) });
  });

  router.post('/', auth, async (req, res) => {
    const body = bodyOf(req, createBody);
    const me = userOf(req).id;
    const row = await db.transaction(async (tx) => {
      const place = await placeForNewProject(tx, body.workspaceId, me);
      if (place.ownerId !== me && body.folderId) throw badRequest('Folders are only in your own workspace.');
      await lockWorkspace(tx, place.ownerId);
      return createArchitecture(tx, place.ownerId, { ...body, workspaceId: place.workspaceId, graph: body.graph ?? emptyGraph() });
    });
    res.status(201).json({ architecture: ownerDto(row) });
  });

  router.use(memberRoutes(ctx));

  /** Only presets can be read without signing in. */
  router.get('/:id', async (req, res) => {
    const file = await getReadable(db, idParam(req), req.user?.id);
    if (!req.user || file.ownerId !== req.user.id) {
      const owner = await ownerIsActive(db, file.ownerId);
      return void res.json({ architecture: memberDto(file, owner?.displayName ?? null, (await roleOf(db, file, req.user?.id))!, req.user ? await teamRole(db, file, req.user.id) : null) });
    }
    const [opened] = await db.update(architectures).set({ lastOpenedAt: new Date() }).where(eq(architectures.id, file.id)).returning();
    let originalChanged = false;
    if (file.forkOf && file.forkSourceHash) {
      const original = await getReadable(db, file.forkOf, req.user.id).catch(() => null);
      originalChanged = !!original && contentHash(original.graph) !== file.forkSourceHash;
    }
    res.json({ architecture: ownerDto(opened!, originalChanged) });
  });

  router.put('/:id', auth, async (req, res) => {
    const row = await saveArchitecture(db, idParam(req), userOf(req).id, bodyOf(req, updateBody));
    ctx.rooms?.refresh(row.id);
    res.json({ architecture: ownerDto(row) });
  });

  router.put('/:id/draft', auth, async (req, res) => {
    const row = await saveArchitecture(db, idParam(req), userOf(req).id, bodyOf(req, draftBody));
    ctx.rooms?.refresh(row.id);
    res.json({ revision: row.revision, updatedAt: row.updatedAt });
  });

  router.delete('/:id', auth, async (req, res) => {
    const id = idParam(req);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      await tx.update(architectures).set({ deletedAt: new Date(), trashBatch: null, importHash: null }).where(eq(architectures.id, id));
    });
    ctx.rooms?.refresh(id);
    res.status(204).end();
  });

  router.post('/:id/fork', auth, async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, forkBody);
    const me = userOf(req).id;
    const copy = await db.transaction(async (tx) => {
      const source = await getReadable(tx, id, me);
      const place = await placeForNewProject(tx, body.workspaceId, me);
      await lockWorkspace(tx, place.ownerId);
      const own = source.ownerId === place.ownerId;
      const taken = await tx.select({ title: architectures.title }).from(architectures).where(mine(place.ownerId));
      const created = await createArchitecture(tx, place.ownerId, {
        workspaceId: place.workspaceId,
        title: body.title ?? freeName(new Set(taken.map((f) => f.title.toLowerCase())), source.title),
        description: source.description,
        graph: source.graph,
        folderId: body.folderId,
        forkOf: source.id,
        forkSourceHash: contentHash(source.graph),
      });
      await copyScenarios(tx, source.id, created.id);
      await createVersion(tx, { architectureId: created.id, graph: created.graph, source: 'fork', userId: me });
      // Copies of your own file are ordinary copies, so no "original changed" notice.
      if (own) {
        const [plain] = await tx.update(architectures).set({ forkSourceHash: null }).where(eq(architectures.id, created.id)).returning();
        return plain!;
      }
      return created;
    });
    res.status(201).json({ architecture: ownerDto(copy) });
  });

  /** Into a folder, or between the owner's workspaces. */
  router.post('/:id/move', auth, async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, moveBody);
    const me = userOf(req).id;
    const row = await db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      const current = await lockOwned(tx, id, me);
      let { workspaceId, folderId } = current;
      if (body.workspaceId !== undefined) {
        const place = await placeForNewProject(tx, body.workspaceId, me);
        if (place.ownerId !== me) throw badRequest('A project can only move between your own workspaces.');
        workspaceId = place.workspaceId;
        folderId = null;
      }
      if (body.folderId !== undefined) folderId = body.folderId;
      if (workspaceId && folderId) throw badRequest('Folders are only in your own workspace.');
      await assertFolder(tx, me, folderId);
      const [updated] = await tx.update(architectures).set({ workspaceId, folderId }).where(eq(architectures.id, id)).returning();
      return updated!;
    });
    ctx.rooms?.refresh(row.id);
    res.json({ architecture: ownerDto(row) });
  });

  const star = (isStarred: boolean) => async (req: Parameters<typeof userOf>[0], res: import('express').Response) => {
    const id = idParam(req);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      await tx.update(architectures).set({ isStarred }).where(eq(architectures.id, id));
    });
    res.status(204).end();
  };
  router.post('/:id/star', auth, star(true));
  router.delete('/:id/star', auth, star(false));

  /** Creating a link makes the design public; the same link is returned every time. */
  router.post('/:id/share', auth, async (req, res) => {
    const id = idParam(req);
    const slug = await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      await tx.update(architectures).set({ isPublic: true }).where(eq(architectures.id, id));
      const [existing] = await tx.select().from(shareLinks).where(eq(shareLinks.architectureId, id));
      if (existing) return existing.slug;
      const [link] = await tx.insert(shareLinks).values({ architectureId: id, slug: shortSlug() }).returning();
      return link!.slug;
    });
    res.status(201).json({ slug, path: `/s/${slug}` });
  });

  router.delete('/:id/share', auth, async (req, res) => {
    const id = idParam(req);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      await tx.delete(shareLinks).where(eq(shareLinks.architectureId, id));
      await tx.update(architectures).set({ isPublic: false, publicCanEdit: false }).where(eq(architectures.id, id));
    });
    ctx.rooms?.refresh(id);
    res.status(204).end();
  });

  return router;
}
