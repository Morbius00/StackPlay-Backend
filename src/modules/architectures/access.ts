/** Who may see or change an architecture. Every module goes through these. */
import { and, count, eq } from 'drizzle-orm';
import { LIMITS } from '../../config/limits.js';
import type { Db, Tx } from '../../db/client.js';
import { architectureMembers, architectures, users, workspaces } from '../../db/schema.js';
import { AppError, limitReached, notFound } from '../../lib/errors.js';
import { workspaceRole, type WorkspaceRole } from '../workspaces/access.js';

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

/** A public or shared file stays visible only while its owner is not deleting their account. */
export async function ownerIsActive(db: Db | Tx, ownerId: string | null): Promise<{ displayName: string } | null> {
  if (!ownerId) return null;
  const [owner] = await db.select().from(users).where(eq(users.id, ownerId));
  return owner && !owner.deletionRequestedAt ? { displayName: owner.displayName } : null;
}

export type Role = 'owner' | 'editor' | 'viewer';

/** What this person may do with this file. null means they must not learn it exists. */
export async function roleOf(db: Db | Tx, row: Architecture | undefined, userId?: string): Promise<Role | null> {
  if (!row || row.deletedAt) return null;
  if (row.kind === 'preset') return 'viewer';
  // Presets are open to everyone. Anyone's own design, public or not, needs an account.
  if (!userId) return null;
  if (row.ownerId === userId) return 'owner';
  if (!(await ownerIsActive(db, row.ownerId))) return null;
  const [member] = await db.select().from(architectureMembers).where(and(eq(architectureMembers.architectureId, row.id), eq(architectureMembers.userId, userId)));
  const team = await teamRole(db, row, userId);
  if (member?.role === 'editor' || team === 'editor' || team === 'owner' || (row.isPublic && row.publicCanEdit)) return 'editor';
  return member || team || row.isPublic ? 'viewer' : null;
}

/** What the workspace holding this file allows. */
export async function teamRole(db: Db | Tx, row: Architecture, userId: string): Promise<WorkspaceRole | null> {
  if (!row.workspaceId) return null;
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, row.workspaceId));
  return workspaceRole(db, workspace, userId);
}

/** Presets for anyone. Signed in: own files, files shared with you, and public files. */
export async function getReadable(db: Db | Tx, id: string, userId?: string): Promise<Architecture> {
  const [row] = await db.select().from(architectures).where(eq(architectures.id, id));
  if (!row || !(await roleOf(db, row, userId))) throw notFound('Architecture');
  return row;
}

async function assertEditable(db: Db | Tx, row: Architecture | undefined, userId: string): Promise<Architecture> {
  if (row?.kind === 'preset') assertOwned(row, userId);
  const role = await roleOf(db, row, userId);
  if (!role) throw notFound('Architecture');
  if (role === 'viewer') {
    // Invited viewers are told why. To a passer-by on a public link it stays "not found".
    const [invited] = await db.select().from(architectureMembers).where(and(eq(architectureMembers.architectureId, row!.id), eq(architectureMembers.userId, userId)));
    if (!invited && !(await teamRole(db, row!, userId))) throw notFound('Architecture');
    throw new AppError(403, 'read_only', 'You can view this design but not change it. Ask the owner for edit access.');
  }
  return row!;
}

/** The owner or anyone who may write. */
export async function getEditable(db: Db | Tx, id: string, userId: string): Promise<Architecture> {
  const [row] = await db.select().from(architectures).where(eq(architectures.id, id));
  return assertEditable(db, row, userId);
}

/** Same as getEditable, and holds a row lock until the transaction ends. */
export async function lockEditable(tx: Tx, id: string, userId: string): Promise<Architecture> {
  const [row] = await tx.select().from(architectures).where(eq(architectures.id, id)).for('no key update');
  return assertEditable(tx, row, userId);
}

/** Call inside a transaction that holds the workspace lock. Trashed files count too. */
export async function assertRoomForFiles(tx: Tx, userId: string, adding = 1) {
  const [row] = await tx.select({ n: count() }).from(architectures).where(and(eq(architectures.ownerId, userId)));
  if (row!.n + adding > LIMITS.architectures.maxPerUser) {
    throw limitReached(`You can keep up to ${LIMITS.architectures.maxPerUser} designs. Empty the trash or delete some first.`);
  }
}
