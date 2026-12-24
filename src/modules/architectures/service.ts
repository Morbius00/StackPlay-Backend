import { and, asc, eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { architectures, scenarios } from '../../db/schema.js';
import { contentHash } from '../../lib/crypto.js';
import { AppError, conflict } from '../../lib/errors.js';
import type { Graph } from '../../shared/graph.js';
import { maybeAutosave } from '../history/service.js';
import { assertFolder, createFolder, liveFolders, lockWorkspace } from '../folders/service.js';
import { assertRoomForFiles, lockEditable, teamRole, type Architecture } from './access.js';

export interface Changes {
  title?: string;
  description?: string;
  isPublic?: boolean;
  graph?: Graph;
  baseRevision?: number;
}

/**
 * Saves changes with a revision check, so two tabs cannot silently overwrite
 * each other. Re-sending a save that already succeeded is not a conflict.
 */
export async function saveArchitecture(db: Db, id: string, userId: string, changes: Changes): Promise<Architecture> {
  return db.transaction(async (tx) => {
    const current = await lockEditable(tx, id, userId);
    const settings = changes.title !== undefined || changes.description !== undefined || changes.isPublic !== undefined;
    if (settings && current.ownerId !== userId) {
      // Workspace editors may name the team's projects; who sees them stays with the owner.
      const naming = changes.isPublic === undefined && (await teamRole(tx, current, userId)) === 'editor';
      if (!naming) throw new AppError(403, 'owner_only', 'Only the owner can rename this design or change who sees it.');
    }
    const graphChanged = !!changes.graph && contentHash(changes.graph) !== contentHash(current.graph);
    if (graphChanged && changes.baseRevision !== current.revision) {
      if (changes.baseRevision === undefined) throw new AppError(400, 'bad_request', 'baseRevision is required to save the design.');
      throw conflict('revision_conflict', 'This design was changed somewhere else. Reload it, or save yours as a copy.', {
        currentRevision: current.revision,
        updatedAt: current.updatedAt,
      });
    }
    const set: Partial<Architecture> = {};
    if (changes.title !== undefined && changes.title !== current.title) set.title = changes.title;
    if (changes.description !== undefined && changes.description !== current.description) set.description = changes.description;
    if (changes.isPublic !== undefined && changes.isPublic !== current.isPublic) set.isPublic = changes.isPublic;
    if (changes.isPublic === false) set.publicCanEdit = false;
    if (graphChanged) {
      set.graph = changes.graph;
      set.revision = current.revision + 1;
    }
    if (Object.keys(set).length === 0) return current;
    const [updated] = await tx.update(architectures).set({ ...set, updatedAt: new Date() }).where(eq(architectures.id, id)).returning();
    if (graphChanged) await maybeAutosave(tx, current, updated!.graph, userId);
    return updated!;
  });
}

export async function createArchitecture(
  tx: Tx,
  userId: string,
  values: { title: string; description?: string; graph: Graph; workspaceId?: string | null; folderId?: string | null; importHash?: string; forkOf?: string; forkSourceHash?: string },
): Promise<Architecture> {
  await assertRoomForFiles(tx, userId);
  await assertFolder(tx, userId, values.folderId);
  const [row] = await tx.insert(architectures).values({ ...values, folderId: values.folderId ?? null, ownerId: userId, kind: 'user' }).returning();
  return row!;
}

export async function copyScenarios(tx: Tx, fromId: string, toId: string) {
  const rows = await tx.select().from(scenarios).where(eq(scenarios.architectureId, fromId)).orderBy(asc(scenarios.sortOrder));
  if (!rows.length) return;
  await tx.insert(scenarios).values(
    rows.map((s) => ({
      architectureId: toId, title: s.title, description: s.description, question: s.question,
      config: s.config, sortOrder: s.sortOrder, isPreset: false,
    })),
  );
}

export const IMPORT_FOLDER = 'Imported from guest';

export async function importFolderId(tx: Tx, userId: string): Promise<string> {
  await lockWorkspace(tx, userId);
  const existing = (await liveFolders(tx, userId)).find((f) => f.parentId === null && f.name === IMPORT_FOLDER);
  return existing?.id ?? (await createFolder(tx, userId, { name: IMPORT_FOLDER })).id;
}

export const findImported = async (tx: Tx, userId: string, importHash: string) =>
  (await tx.select().from(architectures).where(and(eq(architectures.ownerId, userId), eq(architectures.importHash, importHash))))[0];
