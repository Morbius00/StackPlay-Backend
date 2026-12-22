import { z } from 'zod';
import { idString, textField } from '../../shared/graph.js';
import { runSummarySchema } from '../../shared/run.js';

/** The compact summary the browser sends. Never the canvas or per-tick history. */
export const coachContextSchema = z.object({
  summary: runSummarySchema,
  nodes: z
    .array(
      z.object({
        id: idString,
        kind: z.string().max(30),
        label: textField(80).optional(),
        instances: z.number().min(0).max(1000).optional(),
        peakUtilisation: z.number().min(0).max(1e9).optional(),
        errorRate: z.number().min(0).max(1).optional(),
        queueDepth: z.number().min(0).max(1e12).optional(),
      }),
    )
    .max(100)
    .default([]),
  hints: z
    .array(z.object({ id: z.string().max(40), severity: z.enum(['high', 'medium', 'low']), nodeId: idString.optional(), message: textField(300) }))
    .max(20)
    .default([]),
  scenario: z.object({ title: textField(100), story: textField(500).optional() }).optional(),
  events: z.array(z.object({ atSecond: z.number().min(0).max(86_400), text: textField(200) })).max(50).default([]),
});
export type CoachContext = z.infer<typeof coachContextSchema>;

export const analysisSchema = z.object({
  headline: z.string().min(1).max(300),
  insights: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        explanation: z.string().max(800),
        nodeId: z.string().max(64).nullish(),
        suggestions: z.array(z.string().max(300)).max(4).default([]),
      }),
    )
    .max(5),
});
export type Analysis = z.infer<typeof analysisSchema>;
