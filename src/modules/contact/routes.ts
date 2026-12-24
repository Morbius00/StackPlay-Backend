import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { bodyOf } from '../../lib/http.js';
import { consume } from '../../middleware/rateLimit.js';
import { explainMailError } from './mailer.js';

const contact = z.object({
  email: z.string().trim().pipe(z.email('Enter a valid email address').max(254)),
  message: z.string().trim().min(5, 'Write a few more words').max(2000, 'Keep it under 2000 characters'),
  /** A field people never see. Anything in it was typed by a bot. */
  extra: z.string().max(500).optional(),
});

/** Public: the landing page form. It only ever writes to the owner's own address. */
export function contactRoutes(ctx: Context) {
  const router = Router();
  router.post('/', async (req, res) => {
    const input = bodyOf(req, contact);
    // A bot is told it worked, so it does not try something else.
    if (input.extra) return void res.status(204).end();
    // Not 502 to 504: the app reads those as the whole server being down.
    if (!ctx.mailer) throw new AppError(501, 'contact_unavailable', 'The contact form is not set up yet. Please try again later.');
    await consume(ctx, res, `contact:${req.ip}`, LIMITS.rate.contactIp);
    await consume(ctx, res, 'contact:all', LIMITS.rate.contactAll);
    try {
      await ctx.mailer.send({
        replyTo: input.email,
        subject: `Stackplay: a message from ${input.email}`,
        text: `From: ${input.email}\n\n${input.message}\n`,
      });
    } catch (err) {
      ctx.log?.error(`contact form: ${explainMailError(err)}`);
      throw new AppError(500, 'mail_failed', 'Your message could not be sent. Please try again in a few minutes.');
    }
    res.status(204).end();
  });
  return router;
}
