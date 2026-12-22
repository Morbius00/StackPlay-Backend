/** Who may see or change an architecture. Every module goes through these. */
import { and, count, eq } from 'drizzle-orm';
import { LIMITS } from '../../config/limits.js';
import type { Db, Tx } from '../../db/client.js';
import { architectures, users } from '../../db/schema.js';
import { AppError, limitReached, notFound } from '../../lib/errors.js';

export type Architecture = typeof architectures.$inferSelect;

function assertOwned(row: Architecture | undefined, userId: string): Architecture {
  if (row?.kind === 'preset') {
    throw new AppError(403, 'preset_read_only', 'Presets are read-only. Fork it to your workspace to make changes.');
  }
  // Someone else's file looks exactly like a missing one.
  if (!row || row.ownerId !== userId || row.deletedAt) throw notFound('Architecture');
  return row;
}

export async function getOwned(db: Db | Tx, id: string, userId: string): Promise<Architecture> {
  const [row] = await db.select().from(architectures).where(eq(architectures.id, id));
  return assertOwned(row, userId);
}

/** Same as getOwned, and holds a row lock until the transaction ends. */
export async function lockOwned(tx: Tx, id: string, userId: string): Promise<Architecture> {
  const [row] = await tx.select().from(architectures).where(eq(architectures.id, id)).for('no key update');
  return assertOwned(row, userId);
}

/** A public file stays visible only while its owner is not deleting their account. */
export async function ownerIsActive(db: Db | Tx, ownerId: string | null): Promise<{ displayName: string } | null> {
  if (!ownerId) return null;
  const [owner] = await db.select().from(users).where(eq(users.id, ownerId));
  return owner && !owner.deletionRequestedAt ? { displayName: owner.displayName } : null;
}

/** Own files, presets, and public files. */
export async function getReadable(db: Db | Tx, id: string, userId?: string): Promise<Architecture> {
  const [row] = await db.select().from(architectures).where(eq(architectures.id, id));
  if (!row || row.deletedAt) throw notFound('Architecture');
  if (row.kind === 'preset' || (userId && row.ownerId === userId)) return row;
  if (row.isPublic && (await ownerIsActive(db, row.ownerId))) return row;
  throw notFound('Architecture');
}

/** Call inside a transaction that holds the workspace lock. Trashed files count too. */
export async function assertRoomForFiles(tx: Tx, userId: string, adding = 1) {
  const [row] = await tx.select({ n: count() }).from(architectures).where(and(eq(architectures.ownerId, userId)));
  if (row!.n + adding > LIMITS.architectures.maxPerUser) {
    throw limitReached(`You can keep up to ${LIMITS.architectures.maxPerUser} designs. Empty the trash or delete some first.`);
  }
}
