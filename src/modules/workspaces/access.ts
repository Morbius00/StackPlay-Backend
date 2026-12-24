/** Who may see or add to a workspace. */
import { and, eq } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { users, workspaceMembers, workspaces } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/errors.js';

export type Workspace = typeof workspaces.$inferSelect;
export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

/** null means they must not learn it exists. */
export async function workspaceRole(db: Db | Tx, row: Workspace | undefined, userId: string): Promise<WorkspaceRole | null> {
  if (!row) return null;
  if (row.ownerId === userId) return 'owner';
  // A personal workspace is never shared, whatever its rows say.
  if (row.isPersonal) return null;
  const [owner] = await db.select().from(users).where(eq(users.id, row.ownerId));
  if (!owner || owner.deletionRequestedAt) return null;
  const [member] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, row.id), eq(workspaceMembers.userId, userId)));
  if (member?.role === 'editor' || (row.isPublic && row.publicCanEdit)) return 'editor';
  return member || row.isPublic ? 'viewer' : null;
}

export async function getWorkspace(db: Db | Tx, id: string, userId: string): Promise<{ workspace: Workspace; role: WorkspaceRole }> {
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, id));
  const role = await workspaceRole(db, workspace, userId);
  if (!role) throw notFound('Workspace');
  return { workspace: workspace!, role };
}

/** Settings and people: the owner of a team workspace only. */
export async function getManaged(db: Db | Tx, id: string, userId: string): Promise<Workspace> {
  const { workspace, role } = await getWorkspace(db, id, userId);
  if (role !== 'owner') throw new AppError(403, 'owner_only', 'Only the workspace owner can do that.');
  if (workspace.isPersonal) throw new AppError(400, 'personal_workspace', 'Your personal workspace is private. Create a team workspace to work with others.');
  return workspace;
}

/**
 * Where a new project goes. It belongs to the workspace owner, whoever makes it,
 * so a team's work does not leave with one member.
 */
export async function placeForNewProject(db: Db | Tx, workspaceId: string | null | undefined, userId: string) {
  if (!workspaceId) return { ownerId: userId, workspaceId: null };
  const { workspace, role } = await getWorkspace(db, workspaceId, userId);
  if (role === 'viewer') throw new AppError(403, 'read_only', 'You can view this workspace but not add to it.');
  return { ownerId: workspace.ownerId, workspaceId: workspace.isPersonal ? null : workspace.id };
}
