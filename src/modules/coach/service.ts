/** Quota, caching and calling the AI. Nothing here can write to an architecture. */
import { and, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { coachMessages, coachThreads } from '../../db/schema.js';
import { contentHash } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { rulesAnalysis } from './fallback.js';
import { ANALYSIS_PROMPT, CHAT_PROMPT } from './prompt.js';
import type { ChatMessage } from './provider.js';
import { analysisSchema, type Analysis, type CoachContext } from './types.js';

const quotaWindow = () => {
  const now = new Date();
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { day: now.toISOString().slice(0, 10), resetsAt, ttl: Math.ceil((resetsAt.getTime() - now.getTime()) / 1000) };
};
const quotaKey = (userId: string) => `coach-quota:${userId}:${quotaWindow().day}`;

export async function quota(ctx: Context, userId: string) {
  const used = Number((await ctx.kv.get(quotaKey(userId))) ?? 0);
  const limit = ctx.env.COACH_DAILY_LIMIT;
  return { limit, remaining: Math.max(0, limit - used), resetsAt: quotaWindow().resetsAt, aiEnabled: !!ctx.ai };
}

/** Takes one message from today's allowance, and gives it back if the call fails. */
export async function withQuota<T>(ctx: Context, res: Response, userId: string, run: () => Promise<T>): Promise<T> {
  const key = quotaKey(userId);
  const { resetsAt, ttl } = quotaWindow();
  const { count } = await ctx.kv.incr(key, ttl);
  if (count > ctx.env.COACH_DAILY_LIMIT) {
    await ctx.kv.incr(key, ttl, -1);
    res.setHeader('Retry-After', String(ttl));
    throw new AppError(429, 'coach_limit_reached', 'You have used all coach messages for today. The simulator keeps working.', { resetsAt });
  }
  try {
    return await run();
  } catch (error) {
    await ctx.kv.incr(key, ttl, -1);
    throw error;
  }
}

export interface Analysed {
  source: 'ai' | 'cache' | 'rules';
  analysis: Analysis;
  summaryHash: string;
}

/** Explains a run. Identical runs reuse the earlier answer and cost nothing. */
export async function analyse(ctx: Context, res: Response, userId: string, context: CoachContext, useAi = true): Promise<Analysed> {
  const summaryHash = contentHash(context);
  const cacheKey = `coach-answer:${userId}:${summaryHash}`;

  const hit = await ctx.kv.get(cacheKey);
  if (hit) ctx.log?.info('AI coach: same run as before, reusing the saved answer');
  if (hit) return { source: 'cache', analysis: analysisSchema.parse(JSON.parse(hit)), summaryHash };

  const [stored] = await ctx.db
    .select({ content: coachMessages.content })
    .from(coachMessages)
    .innerJoin(coachThreads, eq(coachMessages.threadId, coachThreads.id))
    .where(and(eq(coachThreads.userId, userId), eq(coachMessages.summaryHash, summaryHash), eq(coachMessages.role, 'coach')))
    .orderBy(desc(coachMessages.seq))
    .limit(1);
  if (stored) return { source: 'cache', analysis: analysisSchema.parse(JSON.parse(stored.content)), summaryHash };

  const fallback: Analysed = { source: 'rules', analysis: rulesAnalysis(context), summaryHash };
  const ai = ctx.ai;
  if (!ai || !useAi) return fallback;
  const started = Date.now();
  try {
    const analysis = await withQuota(ctx, res, userId, async () => {
      const text = await ai.complete(ANALYSIS_PROMPT, [{ role: 'user', content: JSON.stringify(context) }], { json: true });
      return analysisSchema.parse(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')));
    });
    ctx.log?.info(`AI coach: ${ctx.env.AI_PROVIDER} explained the run in ${Date.now() - started}ms`);
    await ctx.kv.set(cacheKey, JSON.stringify(analysis), LIMITS.coach.cacheSeconds);
    return { source: 'ai', analysis, summaryHash };
  } catch (error) {
    if (error instanceof AppError) throw error;
    ctx.log?.warn(`AI coach: the ${ctx.env.AI_PROVIDER} call failed, using built-in checks. ${error instanceof Error ? error.message : error}`);
    return fallback;
  }
}

/** Returns null when the AI cannot answer. */
export async function followUp(
  ctx: Context,
  res: Response,
  userId: string,
  context: CoachContext,
  history: ChatMessage[],
  question: string,
): Promise<string | null> {
  const ai = ctx.ai;
  if (!ai) return null;
  const messages: ChatMessage[] = [
    { role: 'user', content: `Run data:\n${JSON.stringify(context)}` },
    ...history.slice(-LIMITS.coach.historyMessages),
    { role: 'user', content: question },
  ];
  try {
    return await withQuota(ctx, res, userId, async () => (await ai.complete(CHAT_PROMPT, messages, { json: false })).slice(0, 4000));
  } catch (error) {
    if (error instanceof AppError) throw error;
    ctx.log?.warn(`AI coach: the ${ctx.env.AI_PROVIDER} call failed, using built-in checks. ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/** One question about a situation described in words, answered and forgotten. Null when the AI cannot answer. */
export async function ask(ctx: Context, res: Response, userId: string, situation: string, question: string): Promise<string | null> {
  const ai = ctx.ai;
  if (!ai) return null;
  const messages: ChatMessage[] = [{ role: 'user', content: `What is happening:\n${situation}` }, { role: 'user', content: question }];
  try {
    return await withQuota(ctx, res, userId, async () => (await ai.complete(CHAT_PROMPT, messages, { json: false })).slice(0, 4000));
  } catch (error) {
    if (error instanceof AppError) throw error;
    ctx.log?.warn(`AI coach: the ${ctx.env.AI_PROVIDER} call failed. ${error instanceof Error ? error.message : error}`);
    return null;
  }
}
