/** Retention rules: old trash, deleted accounts, expired sessions. Safe to run any time. */
import { and, isNotNull, lt } from 'drizzle-orm';
import { LIMITS } from '../config/limits.js';
import type { Db } from '../db/client.js';
import { architectures, folders, passwordResets, sessions, users } from '../db/schema.js';

const daysAgo = (days: number, now: Date) => new Date(now.getTime() - days * 86_400_000);

export async function runCleanup(db: Db, now = new Date()) {
  const trashCutoff = daysAgo(LIMITS.trashDays, now);
  const files = await db
    .delete(architectures)
    .where(and(isNotNull(architectures.deletedAt), lt(architectures.deletedAt, trashCutoff)))
    .returning({ id: architectures.id });
  const dirs = await db
    .delete(folders)
    .where(and(isNotNull(folders.deletedAt), lt(folders.deletedAt, trashCutoff)))
    .returning({ id: folders.id });
  const accounts = await db
    .delete(users)
    .where(and(isNotNull(users.deletionRequestedAt), lt(users.deletionRequestedAt, daysAgo(LIMITS.accountDeletionGraceDays, now))))
    .returning({ id: users.id });
  const expired = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  await db.delete(passwordResets).where(lt(passwordResets.expiresAt, now));
  return { architectures: files.length, folders: dirs.length, accounts: accounts.length, sessions: expired.length };
}
