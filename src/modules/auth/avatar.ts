import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import type { Context } from '../../context.js';
import { userAvatars } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/errors.js';

const MAX_BYTES = 200 * 1024;

export const avatarBody = z.object({ image: z.string().max(Math.ceil(MAX_BYTES * 1.4)) });

/** The type is decided by the file's first bytes, never by what the sender calls it. */
export function readImage(dataUrl: string): { mime: string; data: string } {
  const data = /^data:[\w/+.-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)?.[1];
  const bytes = Buffer.from(data ?? '', 'base64');
  const mime = bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg'
    : bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
    : null;
  if (!data || !mime) throw new AppError(400, 'validation_failed', 'That file is not a JPEG, PNG or WebP picture.');
  if (bytes.length > MAX_BYTES) throw new AppError(413, 'payload_too_large', 'That picture is too large.');
  return { mime, data };
}

/** Public, because an <img> cannot send a sign-in token. The address is an unguessable id. */
export function avatarRoutes(ctx: Context): Router {
  const router = Router();
  router.get('/:userId', async (req, res) => {
    const id = z.uuid().safeParse(req.params.userId);
    const [row] = id.success ? await ctx.db.select().from(userAvatars).where(eq(userAvatars.userId, id.data)) : [];
    if (!row) throw notFound('Picture');
    res.set({ 'Content-Type': row.mime, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.send(Buffer.from(row.data, 'base64'));
  });
  return router;
}
