import { and, eq, isNotNull } from 'drizzle-orm';
import { Router, type Request } from 'express';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import type { Tx } from '../../db/client.js';
import { architectures, folders } from '../../db/schema.js';
import { notFound } from '../../lib/errors.js';
import { idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { depthOf, freeName, heightOf, liveFolders, lockWorkspace, siblingNames } from '../folders/service.js';

const trashedFolders = (tx: Tx, userId: string) =>
  tx.select().from(folders).where(and(eq(folders.ownerId, userId), isNotNull(folders.deletedAt)));
const trashedFiles = (tx: Tx, userId: string) =>
  tx.select().from(architectures).where(and(eq(architectures.ownerId, userId), isNotNull(architectures.deletedAt)));

const purgeAt = (deletedAt: Date) => new Date(deletedAt.getTime() + LIMITS.trashDays * 86_400_000);

async function restoreArchitecture(tx: Tx, userId: string, id: string) {
  const file = (await trashedFiles(tx, userId)).find((f) => f.id === id);
  if (!file) throw notFound('Trashed item');
  const live = await liveFolders(tx, userId);
  // Back to its old folder if that still exists, otherwise the workspace root.
  const folderId = live.some((f) => f.id === file.folderId) ? file.folderId : null;
  await tx.update(architectures).set({ deletedAt: null, trashBatch: null, folderId }).where(eq(architectures.id, id));
}

async function restoreFolder(tx: Tx, userId: string, id: string) {
  const trashed = await trashedFolders(tx, userId);
  const folder = trashed.find((f) => f.id === id);
  if (!folder) throw notFound('Trashed item');
  const batch = folder.trashBatch!;
  const members = trashed.filter((f) => f.trashBatch === batch);
  const live = await liveFolders(tx, userId);
  const oldParent = live.find((f) => f.id === folder.parentId);
  const fits = oldParent && depthOf(live, oldParent.id) + heightOf(members, id) <= LIMITS.folders.maxDepth;
  const parentId = fits ? oldParent.id : null;
  const name = freeName(siblingNames(live, parentId), folder.name);

  // Rename and re-parent while still trashed, so the restored name is already free.
  await tx.update(folders).set({ parentId, name }).where(eq(folders.id, id));
  await tx.update(folders).set({ deletedAt: null, trashBatch: null }).where(eq(folders.trashBatch, batch));
  await tx
    .update(architectures)
    .set({ deletedAt: null, trashBatch: null })
    .where(and(eq(architectures.ownerId, userId), eq(architectures.trashBatch, batch)));
}

async function purgeFolder(tx: Tx, userId: string, id: string) {
  const folder = (await trashedFolders(tx, userId)).find((f) => f.id === id);
  if (!folder) throw notFound('Trashed item');
  await tx.delete(architectures).where(and(eq(architectures.ownerId, userId), eq(architectures.trashBatch, folder.trashBatch!)));
  await tx.delete(folders).where(and(eq(folders.ownerId, userId), eq(folders.trashBatch, folder.trashBatch!)));
}

export function trashRoutes(ctx: Context): Router {
  const router = Router();
  router.use(requireUser(ctx));

  router.get('/', async (req, res) => {
    const me = userOf(req).id;
    const { dirs, files } = await ctx.db.transaction(async (tx) => ({ dirs: await trashedFolders(tx, me), files: await trashedFiles(tx, me) }));
    const byId = new Map(dirs.map((f) => [f.id, f]));
    const folderBatches = new Set(dirs.map((f) => f.trashBatch));
    res.json({
      // Only the top item of each deletion is listed; its contents travel with it.
      folders: dirs
        .filter((f) => !f.parentId || byId.get(f.parentId)?.trashBatch !== f.trashBatch)
        .map((f) => ({
          id: f.id, name: f.name, deletedAt: f.deletedAt, purgeAt: purgeAt(f.deletedAt!),
          fileCount: files.filter((a) => a.trashBatch === f.trashBatch).length,
        })),
      architectures: files
        .filter((a) => !folderBatches.has(a.trashBatch))
        .map((a) => ({ id: a.id, title: a.title, deletedAt: a.deletedAt, purgeAt: purgeAt(a.deletedAt!) })),
    });
  });

  const typed = (req: Request) => {
    const type = req.params.type;
    if (type !== 'folder' && type !== 'architecture') throw notFound('Trashed item');
    return { type, id: idParam(req), me: userOf(req).id };
  };

  router.post('/:type/:id/restore', async (req, res) => {
    const { type, id, me } = typed(req);
    await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      await (type === 'folder' ? restoreFolder(tx, me, id) : restoreArchitecture(tx, me, id));
    });
    res.status(204).end();
  });

  router.delete('/:type/:id', async (req, res) => {
    const { type, id, me } = typed(req);
    await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      if (type === 'folder') return purgeFolder(tx, me, id);
      const gone = await tx
        .delete(architectures)
        .where(and(eq(architectures.id, id), eq(architectures.ownerId, me), isNotNull(architectures.deletedAt)))
        .returning({ id: architectures.id });
      if (!gone.length) throw notFound('Trashed item');
    });
    res.status(204).end();
  });

  router.delete('/', async (req, res) => {
    const me = userOf(req).id;
    await ctx.db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      await tx.delete(architectures).where(and(eq(architectures.ownerId, me), isNotNull(architectures.deletedAt)));
      await tx.delete(folders).where(and(eq(folders.ownerId, me), isNotNull(folders.deletedAt)));
    });
    res.status(204).end();
  });

  return router;
}
