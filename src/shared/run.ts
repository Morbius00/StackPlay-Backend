import { z } from 'zod';
import { idString } from './graph.js';

const seconds = z.number().min(0).max(86_400);
const big = z.number().min(0).max(1e15);

export const runSummarySchema = z.object({
  verdict: z.enum(['healthy', 'degraded', 'failed']),
  durationSeconds: seconds,
  totalRequests: big,
  droppedPercent: z.number().min(0).max(100),
  p95LatencyMs: big,
  firstFailure: z.object({ nodeId: idString, atSecond: seconds }).optional(),
  bottleneckNodeId: idString.optional(),
  peakUtilisation: z.record(idString, z.number().min(0).max(1e9)).refine((r) => Object.keys(r).length <= 100, 'too many nodes'),
  scalingEvents: z.array(z.object({ nodeId: idString, atSecond: seconds, from: z.number(), to: z.number() })).max(500),
  singlePointsOfFailure: z.array(idString).max(100),
});
export type RunSummary = z.infer<typeof runSummarySchema>;
