import { and, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Context } from '../../context.js';
import { architectures, folders } from '../../db/schema.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { nameField } from '../../shared/graph.js';
import {
  assertDepth, createFolder, depthOf, heightOf, liveFolders, lockWorkspace, siblingNames, subtreeOf, type Folder,
} from './service.js';

const colorKey = z.string().max(24).regex(/^[a-z0-9-]*$/).nullable();
const createBody = z.object({
  name: nameField(60),
  parentId: z.uuid().nullable().optional(),
  colorKey: colorKey.optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});
const patchBody = createBody.partial();

const folderDto = ({ ownerId: _o, deletedAt: _d, trashBatch: _b, ...rest }: Folder) => rest;

export function folderRoutes(ctx: Context): Router {
  const router = Router();
  router.use(requireUser(ctx));

  router.get('/', async (req, res) => {
    const rows = await ctx.db
      .select()
      .from(folders)
      .where(and(eq(folders.ownerId, userOf(req).id), isNull(folders.deletedAt)))
      .orderBy(folders.sortOrder, folders.name);
    res.json({ folders: rows.map(folderDto) });
  });

  router.post('/', async (req, res) => {
    const body = bodyOf(req, createBody);
    const me = userOf(req).id;
    const folder = await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      return createFolder(tx, me, body);
    });
    res.status(201).json({ folder: folderDto(folder) });
  });

  router.patch('/:id', async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, patchBody);
    const me = userOf(req).id;
    const folder = await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      const all = await liveFolders(tx, me);
      const current = all.find((f) => f.id === id);
      if (!current) throw notFound('Folder');
      const parentId = body.parentId === undefined ? current.parentId : body.parentId;
      const name = body.name ?? current.name;

      if (parentId !== current.parentId && parentId) {
        if (!all.some((f) => f.id === parentId)) throw notFound('Parent folder');
        if (subtreeOf(all, id).has(parentId)) throw badRequest('A folder cannot be moved into itself or its own subfolder.');
        assertDepth(depthOf(all, parentId) + heightOf(all, id));
      }
      if (siblingNames(all, parentId, id).has(name.toLowerCase())) {
        throw conflict('duplicate_name', `A folder named "${name}" already exists here.`);
      }
      const [updated] = await tx
        .update(folders)
        .set({
          name, parentId, updatedAt: new Date(),
          colorKey: body.colorKey === undefined ? current.colorKey : body.colorKey,
          sortOrder: body.sortOrder ?? current.sortOrder,
        })
        .where(eq(folders.id, id))
        .returning();
      return updated!;
    });
    res.json({ folder: folderDto(folder) });
  });

  /** Moves the folder, its subfolders and their files to the trash together. */
  router.delete('/:id', async (req, res) => {
    const id = idParam(req);
    const me = userOf(req).id;
    await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      const all = await liveFolders(tx, me);
      if (!all.some((f) => f.id === id)) throw notFound('Folder');
      const ids = [...subtreeOf(all, id)];
      const trashed = { deletedAt: new Date(), trashBatch: randomUUID() };
      await tx.update(folders).set(trashed).where(inArray(folders.id, ids));
      await tx
        .update(architectures)
        .set({ ...trashed, importHash: null })
        .where(and(inArray(architectures.folderId, ids), isNull(architectures.deletedAt)));
    });
    res.status(204).end();
  });

  return router;
}
