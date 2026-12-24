/** Who else may open a design: invited people, and what the link allows. */
import { and, asc, count, desc, eq, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { architectureMembers, architectures, users } from '../../db/schema.js';
import { AppError, limitReached, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { getReadable, lockOwned } from '../architectures/access.js';
import { listDto } from '../architectures/dto.js';

const role = z.enum(['viewer', 'editor']);
const inviteBody = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)), role });
const roleBody = z.object({ role });
/** private: invited people only. view / edit: anyone with the link. */
const accessBody = z.object({ visibility: z.enum(['private', 'view', 'edit']) });

export function memberRoutes(ctx: Context): Router {
  const router = Router();
  const auth = requireUser(ctx);
  const { db } = ctx;

  router.get('/shared', auth, async (req, res) => {
    const rows = await db
      .select({ file: architectures, role: architectureMembers.role, ownerName: users.displayName })
      .from(architectureMembers)
      .innerJoin(architectures, eq(architectureMembers.architectureId, architectures.id))
      .innerJoin(users, eq(architectures.ownerId, users.id))
      .where(and(eq(architectureMembers.userId, userOf(req).id), isNull(architectures.deletedAt), isNull(users.deletionRequestedAt)))
      .orderBy(desc(architectures.updatedAt));
    res.json({ architectures: rows.map((r) => ({ ...listDto(r.file), folderId: null, isStarred: false, role: r.role, ownerName: r.ownerName })) });
  });

  const membersOf = (id: string) =>
    db
      .select({ userId: users.id, email: users.email, displayName: users.displayName, role: architectureMembers.role })
      .from(architectureMembers)
      .innerJoin(users, eq(architectureMembers.userId, users.id))
      .where(eq(architectureMembers.architectureId, id))
      .orderBy(asc(architectureMembers.createdAt));

  /** Everything the share dialog shows. Owner only, because it lists email addresses. */
  async function sharing(id: string, userId: string) {
    const file = await db.transaction((tx) => lockOwned(tx, id, userId));
    const visibility = !file.isPublic ? 'private' : file.publicCanEdit ? 'edit' : 'view';
    return { visibility, members: await membersOf(id) };
  }

  router.get('/:id/members', auth, async (req, res) => {
    res.json(await sharing(idParam(req), userOf(req).id));
  });

  router.put('/:id/access', auth, async (req, res) => {
    const id = idParam(req);
    const { visibility } = bodyOf(req, accessBody);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      await tx.update(architectures).set({ isPublic: visibility !== 'private', publicCanEdit: visibility === 'edit' }).where(eq(architectures.id, id));
    });
    ctx.rooms?.refresh(id);
    res.json(await sharing(id, userOf(req).id));
  });

  /** Inviting someone who is already invited changes their role. */
  router.post('/:id/members', auth, async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, inviteBody);
    const me = userOf(req);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, me.id);
      // Accounts only: emails are not verified, so an open invitation could be claimed by anyone.
      const [person] = await tx.select().from(users).where(eq(users.email, body.email));
      if (!person || person.deletionRequestedAt) {
        throw new AppError(404, 'no_such_user', 'Nobody has a Stackplay account with that email. Ask them to sign up first.');
      }
      if (person.id === me.id) throw new AppError(400, 'bad_request', 'You already own this design.');
      const [existing] = await tx.select({ n: count() }).from(architectureMembers).where(eq(architectureMembers.architectureId, id));
      if (existing!.n >= LIMITS.members.maxPerArchitecture) {
        const [already] = await tx.select().from(architectureMembers).where(and(eq(architectureMembers.architectureId, id), eq(architectureMembers.userId, person.id)));
        if (!already) throw limitReached(`A design can be shared with up to ${LIMITS.members.maxPerArchitecture} people.`);
      }
      await tx
        .insert(architectureMembers)
        .values({ architectureId: id, userId: person.id, role: body.role })
        .onConflictDoUpdate({ target: [architectureMembers.architectureId, architectureMembers.userId], set: { role: body.role } });
    });
    ctx.rooms?.refresh(id);
    res.status(201).json(await sharing(id, me.id));
  });

  router.patch('/:id/members/:userId', auth, async (req, res) => {
    const id = idParam(req);
    const userId = idParam(req, 'userId');
    const body = bodyOf(req, roleBody);
    await db.transaction(async (tx) => {
      await lockOwned(tx, id, userOf(req).id);
      const [row] = await tx
        .update(architectureMembers)
        .set({ role: body.role })
        .where(and(eq(architectureMembers.architectureId, id), eq(architectureMembers.userId, userId)))
        .returning();
      if (!row) throw notFound('Collaborator');
    });
    ctx.rooms?.refresh(id);
    res.json(await sharing(id, userOf(req).id));
  });

  /** The owner removes anyone; a collaborator can remove only themselves. */
  router.delete('/:id/members/:userId', auth, async (req, res) => {
    const id = idParam(req);
    const userId = idParam(req, 'userId');
    const me = userOf(req).id;
    if (userId === me) await getReadable(db, id, me);
    else await db.transaction((tx) => lockOwned(tx, id, me));
    await db.delete(architectureMembers).where(and(eq(architectureMembers.architectureId, id), eq(architectureMembers.userId, userId)));
    ctx.rooms?.refresh(id);
    res.status(204).end();
  });

  return router;
}
