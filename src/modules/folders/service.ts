import { and, eq, isNull } from 'drizzle-orm';
import { LIMITS } from '../../config/limits.js';
import type { Tx } from '../../db/client.js';
import { folders, users } from '../../db/schema.js';
import { limitReached, notFound } from '../../lib/errors.js';

export type Folder = typeof folders.$inferSelect;

/**
 * Serialises changes to one user's folder tree and file counts, so two requests
 * cannot break the depth, name or quota rules together.
 */
export async function lockWorkspace(tx: Tx, userId: string) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
}

export const liveFolders = (tx: Tx, userId: string) =>
  tx.select().from(folders).where(and(eq(folders.ownerId, userId), isNull(folders.deletedAt)));

/** Checks that a destination folder exists, is the user's, and is not in the trash. */
export async function assertFolder(tx: Tx, userId: string, folderId: string | null | undefined) {
  if (!folderId) return;
  const all = await liveFolders(tx, userId);
  if (!all.some((f) => f.id === folderId)) throw notFound('Folder');
}

/** Level of a folder: a top-level folder is 1, the root itself is 0. */
export function depthOf(all: Folder[], folderId: string | null): number {
  const byId = new Map(all.map((f) => [f.id, f]));
  const seen = new Set<string>();
  let current = folderId;
  while (current && !seen.has(current)) {
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return seen.size;
}

/** The folder and everything inside it. */
export function subtreeOf(all: Folder[], folderId: string): Set<string> {
  const ids = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of all) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        grew = true;
      }
    }
  }
  return ids;
}

export function heightOf(all: Folder[], folderId: string): number {
  const base = depthOf(all, folderId);
  return Math.max(...[...subtreeOf(all, folderId)].map((id) => depthOf(all, id) - base + 1));
}

export function assertDepth(depth: number) {
  if (depth > LIMITS.folders.maxDepth) throw limitReached(`Folders can be nested ${LIMITS.folders.maxDepth} levels deep at most.`);
}

export function siblingNames(all: Folder[], parentId: string | null, exceptId?: string): Set<string> {
  return new Set(all.filter((f) => f.parentId === parentId && f.id !== exceptId).map((f) => f.name.toLowerCase()));
}

/** "Food apps" becomes "Food apps (2)" when the name is taken. */
export function freeName(taken: Set<string>, name: string): string {
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
  return candidate;
}

export async function createFolder(
  tx: Tx,
  userId: string,
  input: { name: string; parentId?: string | null; colorKey?: string | null; sortOrder?: number },
) {
  const [{ length: total }, live] = [await tx.select({ id: folders.id }).from(folders).where(eq(folders.ownerId, userId)), await liveFolders(tx, userId)];
  if (total >= LIMITS.folders.maxPerUser) throw limitReached(`You can have up to ${LIMITS.folders.maxPerUser} folders.`);
  const parentId = input.parentId ?? null;
  if (parentId && !live.some((f) => f.id === parentId)) throw notFound('Parent folder');
  assertDepth(depthOf(live, parentId) + 1);
  const [folder] = await tx
    .insert(folders)
    .values({
      ownerId: userId, parentId, colorKey: input.colorKey ?? null, sortOrder: input.sortOrder ?? 0,
      name: freeName(siblingNames(live, parentId), input.name),
    })
    .returning();
  return folder!;
}
