/** Workspaces: the list, one workspace with its projects, and who is in it. */
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import type { Db, Tx } from '../../db/client.js';
import { architectures, simulationRuns, users, workspaceMembers, workspaces } from '../../db/schema.js';
import { AppError, limitReached, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { nameField } from '../../shared/graph.js';
import { listDto } from '../architectures/dto.js';
import { lockWorkspace } from '../folders/service.js';
import { getManaged, getWorkspace, workspaceRole, type Workspace } from './access.js';

const nameBody = z.object({ name: nameField(60) });
const role = z.enum(['viewer', 'editor']);
const inviteBody = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)), role });
const roleBody = z.object({ role });
const accessBody = z.object({ visibility: z.enum(['private', 'view', 'edit']) });

/** Every account has a personal workspace. It is made the first time it is needed. */
export async function personalWorkspace(db: Db | Tx, userId: string): Promise<Workspace> {
  const mine = () => db.select().from(workspaces).where(and(eq(workspaces.ownerId, userId), eq(workspaces.isPersonal, true)));
  const [existing] = await mine();
  if (existing) return existing;
  await db.insert(workspaces).values({ ownerId: userId, name: 'My workspace', isPersonal: true }).onConflictDoNothing();
  return (await mine())[0]!;
}

export function workspaceRoutes(ctx: Context): Router {
  const router = Router();
  const { db } = ctx;
  router.use(requireUser(ctx));

  /** The projects in a workspace. A personal one holds everything not in a team. */
  const projectsIn = (w: Workspace) =>
    and(
      eq(architectures.ownerId, w.ownerId),
      isNull(architectures.deletedAt),
      w.isPersonal ? isNull(architectures.workspaceId) : eq(architectures.workspaceId, w.id),
    );

  const workspaceDto = async (w: Workspace, myRole: string) => {
    const [owner] = await db.select().from(users).where(eq(users.id, w.ownerId));
    const [projects] = await db.select({ n: count() }).from(architectures).where(projectsIn(w));
    return { id: w.id, name: w.name, isPersonal: w.isPersonal, role: myRole, ownerName: owner!.displayName, projectCount: projects!.n };
  };

  /** Open rooms have to look again at who may be in them. */
  async function refreshRooms(ids: { id: string }[]) {
    for (const { id } of ids) ctx.rooms?.refresh(id);
  }
  const projectIds = (workspaceId: string) => db.select({ id: architectures.id }).from(architectures).where(eq(architectures.workspaceId, workspaceId));

  /** Yours and the ones you were added to. Link-only ones are reached by their link. */
  router.get('/', async (req, res) => {
    const me = userOf(req).id;
    await personalWorkspace(db, me);
    const own = await db.select().from(workspaces).where(eq(workspaces.ownerId, me)).orderBy(desc(workspaces.isPersonal), asc(workspaces.createdAt));
    const joined = await db
      .select({ workspace: workspaces })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, me))
      .orderBy(asc(workspaces.createdAt));
    const list = [];
    for (const w of [...own, ...joined.map((j) => j.workspace)]) {
      const myRole = await workspaceRole(db, w, me);
      if (myRole) list.push(await workspaceDto(w, myRole));
    }
    res.json({ workspaces: list });
  });

  router.post('/', async (req, res) => {
    const { name } = bodyOf(req, nameBody);
    const me = userOf(req).id;
    const row = await db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      const [n] = await tx.select({ n: count() }).from(workspaces).where(and(eq(workspaces.ownerId, me), eq(workspaces.isPersonal, false)));
      if (n!.n >= LIMITS.workspaces.maxPerUser) throw limitReached(`You can have up to ${LIMITS.workspaces.maxPerUser} team workspaces.`);
      const [created] = await tx.insert(workspaces).values({ ownerId: me, name }).returning();
      return created!;
    });
    res.status(201).json({ workspace: await workspaceDto(row, 'owner') });
  });

  router.get('/:id', async (req, res) => {
    const me = userOf(req).id;
    const { workspace, role: myRole } = await getWorkspace(db, idParam(req), me);
    const rows = await db.select().from(architectures).where(projectsIn(workspace)).orderBy(desc(architectures.updatedAt));
    const runs = rows.length
      ? await db
          .select({ id: simulationRuns.architectureId, verdict: simulationRuns.verdict })
          .from(simulationRuns)
          .where(inArray(simulationRuns.architectureId, rows.map((r) => r.id)))
          .orderBy(desc(simulationRuns.seq))
      : [];
    const last = new Map<string, string>();
    for (const run of runs) if (!last.has(run.id)) last.set(run.id, run.verdict);

    // Names only, and only to people in the workspace, not to passers-by on a link.
    const members = await db
      .select({ userId: users.id, displayName: users.displayName, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, workspace.id))
      .orderBy(asc(workspaceMembers.createdAt));
    const inside = myRole === 'owner' || members.some((m) => m.userId === me);
    const [owner] = await db.select().from(users).where(eq(users.id, workspace.ownerId));

    res.json({
      workspace: await workspaceDto(workspace, myRole),
      members: inside ? [{ userId: owner!.id, displayName: owner!.displayName, role: 'owner' }, ...members] : [],
      // Stars are the owner's own marks.
      projects: rows.map((r) => ({ ...listDto(r, last.get(r.id) ?? null), ...(myRole !== 'owner' && { isStarred: false }) })),
    });
  });

  router.patch('/:id', async (req, res) => {
    const id = idParam(req);
    const { name } = bodyOf(req, nameBody);
    const { workspace, role: myRole } = await getWorkspace(db, id, userOf(req).id);
    if (myRole !== 'owner') throw new AppError(403, 'owner_only', 'Only the workspace owner can rename it.');
    const [row] = await db.update(workspaces).set({ name, updatedAt: new Date() }).where(eq(workspaces.id, workspace.id)).returning();
    res.json({ workspace: await workspaceDto(row!, 'owner') });
  });

  /** Its projects move to the owner's personal workspace. */
  router.delete('/:id', async (req, res) => {
    const workspace = await getManaged(db, idParam(req), userOf(req).id);
    const affected = await projectIds(workspace.id);
    await db.delete(workspaces).where(eq(workspaces.id, workspace.id));
    await refreshRooms(affected);
    res.status(204).end();
  });

  async function sharing(id: string, userId: string) {
    const w = await getManaged(db, id, userId);
    const members = await db
      .select({ userId: users.id, email: users.email, displayName: users.displayName, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, id))
      .orderBy(asc(workspaceMembers.createdAt));
    return { visibility: !w.isPublic ? 'private' : w.publicCanEdit ? 'edit' : 'view', members };
  }

  router.get('/:id/members', async (req, res) => {
    res.json(await sharing(idParam(req), userOf(req).id));
  });

  router.put('/:id/access', async (req, res) => {
    const id = idParam(req);
    const { visibility } = bodyOf(req, accessBody);
    await getManaged(db, id, userOf(req).id);
    await db.update(workspaces).set({ isPublic: visibility !== 'private', publicCanEdit: visibility === 'edit' }).where(eq(workspaces.id, id));
    await refreshRooms(await projectIds(id));
    res.json(await sharing(id, userOf(req).id));
  });

  /** Inviting someone who is already in changes their role. */
  router.post('/:id/members', async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, inviteBody);
    const me = userOf(req).id;
    await db.transaction(async (tx) => {
      await lockWorkspace(tx, me);
      await getManaged(tx, id, me);
      const [person] = await tx.select().from(users).where(eq(users.email, body.email));
      if (!person || person.deletionRequestedAt) {
        throw new AppError(404, 'no_such_user', 'Nobody has a Stackplay account with that email. Ask them to sign up first.');
      }
      if (person.id === me) throw new AppError(400, 'bad_request', 'You already own this workspace.');
      const current = await tx.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, id));
      if (current.length >= LIMITS.workspaces.maxMembers && !current.some((m) => m.userId === person.id)) {
        throw limitReached(`A workspace can have up to ${LIMITS.workspaces.maxMembers} members.`);
      }
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId: id, userId: person.id, role: body.role })
        .onConflictDoUpdate({ target: [workspaceMembers.workspaceId, workspaceMembers.userId], set: { role: body.role } });
    });
    await refreshRooms(await projectIds(id));
    res.status(201).json(await sharing(id, me));
  });

  router.patch('/:id/members/:userId', async (req, res) => {
    const id = idParam(req);
    const userId = idParam(req, 'userId');
    const body = bodyOf(req, roleBody);
    await getManaged(db, id, userOf(req).id);
    const [row] = await db
      .update(workspaceMembers)
      .set({ role: body.role })
      .where(and(eq(workspaceMembers.workspaceId, id), eq(workspaceMembers.userId, userId)))
      .returning();
    if (!row) throw notFound('Member');
    await refreshRooms(await projectIds(id));
    res.json(await sharing(id, userOf(req).id));
  });

  /** The owner removes anyone; a member can remove only themselves. */
  router.delete('/:id/members/:userId', async (req, res) => {
    const id = idParam(req);
    const userId = idParam(req, 'userId');
    const me = userOf(req).id;
    if (userId === me) await getWorkspace(db, id, me);
    else await getManaged(db, id, me);
    await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, id), eq(workspaceMembers.userId, userId)));
    await refreshRooms(await projectIds(id));
    res.status(204).end();
  });

  return router;
}
