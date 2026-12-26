import { and, asc, count, desc, eq } from 'drizzle-orm';
import express, { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { coachMessages, coachThreads, simulationRuns } from '../../db/schema.js';
import { AppError, badRequest, limitReached, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { nameField, textField } from '../../shared/graph.js';
import { getEditable } from '../architectures/access.js';
import { rulesReply } from './fallback.js';
import { BUILD_PROMPT, buildBodySchema, readPlan } from './build.js';
import { analyse, ask, followUp, quota, withQuota } from './service.js';
import { analysisSchema, coachContextSchema, type CoachContext } from './types.js';

const analyzeBody = z.object({ context: coachContextSchema });
const threadBody = z.object({
  architectureId: z.uuid(),
  runId: z.uuid().optional(),
  title: nameField(100).optional(),
  context: coachContextSchema.optional(),
  /** False opens the conversation without spending an AI call on an opening explanation. */
  useAi: z.boolean().default(true),
});
const messageBody = z.object({ question: textField(500).refine((q) => q.length > 0, 'cannot be empty') });
/** A question from the crisis room: what is going on, in words, and what the player wants to know. Nothing is stored. */
const askBody = z.object({ situation: textField(3000), question: messageBody.shape.question });

const messageDto = (m: typeof coachMessages.$inferSelect) => ({
  id: m.id, role: m.role, createdAt: m.createdAt,
  // The first answer is structured; follow-ups are plain text.
  ...(m.summaryHash && m.role === 'coach' ? { analysis: analysisSchema.parse(JSON.parse(m.content)) } : { content: m.content }),
});
const threadDto = (t: typeof coachThreads.$inferSelect) => ({
  id: t.id, architectureId: t.architectureId, runId: t.runId, title: t.title, createdAt: t.createdAt,
});

export function coachRoutes(ctx: Context): Router {
  const router = Router();
  const { db } = ctx;
  const auth = requireUser(ctx);
  const perIp = rateLimit(ctx, 'coach-ip', LIMITS.rate.coachIp);
  const json = express.json({ limit: LIMITS.body.coach });

  async function ownThread(id: string, userId: string) {
    const [thread] = await db.select().from(coachThreads).where(and(eq(coachThreads.id, id), eq(coachThreads.userId, userId)));
    if (!thread) throw notFound('Conversation');
    await getEditable(db, thread.architectureId, userId);
    return thread;
  }

  router.get('/coach/quota', auth, async (req, res) => {
    res.json(await quota(ctx, userOf(req).id));
  });

  router.post('/coach/analyze', perIp, json, auth, async (req, res) => {
    const { context } = bodyOf(req, analyzeBody);
    const me = userOf(req).id;
    const { source, analysis } = await analyse(ctx, res, me, context);
    res.json({ source, analysis, quota: await quota(ctx, me) });
  });

  router.post('/coach/ask', perIp, json, auth, async (req, res) => {
    const { situation, question } = bodyOf(req, askBody);
    const me = userOf(req).id;
    const reply = await ask(ctx, res, me, situation, question);
    res.json({ reply, quota: await quota(ctx, me) });
  });

  router.post('/coach/build', perIp, json, auth, async (req, res) => {
    const body = bodyOf(req, buildBodySchema);
    const me = userOf(req).id;
    const ai = ctx.ai;
    if (!ai) throw new AppError(501, 'ai_unavailable', 'Stacky cannot design yet: no AI key is set up on the server.');
    const plan = await withQuota(ctx, res, me, async () => {
      try {
        const ask = () => ai.complete(BUILD_PROMPT, [{ role: 'user', content: JSON.stringify({ request: body.prompt, canvas: body.graph }) }], { json: true, timeoutMs: LIMITS.coach.buildTimeoutMs });
        // Free models are often busy for a moment, so a busy answer gets one more go.
        const text = await ask().catch(async (error) => {
          if (!/returned (429|500|503)/.test(String(error?.message))) throw error;
          await new Promise((r) => setTimeout(r, 2000));
          return ask();
        });
        return readPlan(text, body.graph);
      } catch (error) {
        // Throwing here hands the message back to today's allowance.
        ctx.log?.warn(`Stacky build: the ${ctx.env.AI_PROVIDER} call failed. ${error instanceof Error ? error.message : error}`);
        throw new AppError(503, 'ai_failed', 'Stacky could not come up with a design this time. Please try again.');
      }
    });
    res.json({ ...plan, quota: await quota(ctx, me) });
  });

  router.get('/architectures/:id/coach/threads', auth, async (req, res) => {
    const file = await getEditable(db, idParam(req), userOf(req).id);
    const rows = await db.select().from(coachThreads).where(and(eq(coachThreads.architectureId, file.id), eq(coachThreads.userId, userOf(req).id))).orderBy(desc(coachThreads.createdAt));
    res.json({ threads: rows.map(threadDto) });
  });

  router.post('/coach/threads', perIp, json, auth, async (req, res) => {
    const body = bodyOf(req, threadBody);
    const me = userOf(req).id;
    const file = await getEditable(db, body.architectureId, me);
    let context: CoachContext | undefined = body.context;
    if (body.runId) {
      const [run] = await db
        .select()
        .from(simulationRuns)
        .where(and(eq(simulationRuns.id, body.runId), eq(simulationRuns.architectureId, file.id)));
      if (!run) throw notFound('Run');
      context ??= coachContextSchema.parse({ summary: run.summary });
    }
    if (!context) throw badRequest('Send a runId or a run summary to start a conversation.');
    const [existing] = await db.select({ n: count() }).from(coachThreads).where(and(eq(coachThreads.architectureId, file.id), eq(coachThreads.userId, me)));
    if (existing!.n >= LIMITS.coach.maxThreadsPerArchitecture) {
      throw limitReached('This design has too many conversations. Delete an old one first.');
    }

    const { source, analysis, summaryHash } = await analyse(ctx, res, me, context, body.useAi);
    // A rule-based answer is not stored under the hash, so AI can answer this run later.
    const stored = source === 'rules' ? { content: body.useAi ? rulesReply(context) : analysis.headline, summaryHash: null } : { content: JSON.stringify(analysis), summaryHash };
    const { thread, message } = await db.transaction(async (tx) => {
      const [thread] = await tx
        .insert(coachThreads)
        .values({ architectureId: file.id, runId: body.runId ?? null, userId: me, title: body.title ?? analysis.headline.slice(0, 100), context })
        .returning();
      const [message] = await tx.insert(coachMessages).values({ threadId: thread!.id, role: 'coach', ...stored }).returning();
      return { thread: thread!, message: message! };
    });
    res.status(201).json({ thread: threadDto(thread), source, messages: [messageDto(message)], quota: await quota(ctx, me) });
  });

  router.get('/coach/threads/:id', auth, async (req, res) => {
    const thread = await ownThread(idParam(req), userOf(req).id);
    const rows = await db.select().from(coachMessages).where(eq(coachMessages.threadId, thread.id)).orderBy(asc(coachMessages.seq));
    res.json({ thread: threadDto(thread), messages: rows.map(messageDto) });
  });

  router.post('/coach/threads/:id/messages', perIp, json, auth, async (req, res) => {
    const me = userOf(req).id;
    const thread = await ownThread(idParam(req), me);
    const { question } = bodyOf(req, messageBody);
    const context = coachContextSchema.parse(thread.context);
    const history = await db.select().from(coachMessages).where(eq(coachMessages.threadId, thread.id)).orderBy(asc(coachMessages.seq));
    if (history.length >= 100) throw limitReached('This conversation is full. Start a new one.');

    const reply = await followUp(ctx, res, me, context, history.map((m) => ({ role: m.role, content: m.content })), question);
    if (reply === null) {
      // Nothing is stored, so the same question can be asked again later.
      return void res.json({ source: 'rules', reply: rulesReply(context), saved: false, quota: await quota(ctx, me) });
    }
    await db.insert(coachMessages).values({ threadId: thread.id, role: 'user', content: question });
    await db.insert(coachMessages).values({ threadId: thread.id, role: 'coach', content: reply });
    res.status(201).json({ source: 'ai', reply, saved: true, quota: await quota(ctx, me) });
  });

  router.delete('/coach/threads/:id', auth, async (req, res) => {
    const thread = await ownThread(idParam(req), userOf(req).id);
    await db.delete(coachThreads).where(eq(coachThreads.id, thread.id));
    res.status(204).end();
  });

  return router;
}
