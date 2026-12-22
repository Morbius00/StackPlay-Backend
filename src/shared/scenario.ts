import { z } from 'zod';
import { idString } from './graph.js';

export const trafficSchema = z.object({
  kind: z.enum(['steady', 'ramp', 'spike', 'wave', 'custom']),
  durationSeconds: z.number().int().min(1).max(3600),
  peakUsers: z.number().int().min(0).max(100_000),
  requestsPerUserPerSec: z.number().min(0).max(100).default(0.2),
  readRatio: z.number().min(0).max(1).default(0.8),
  points: z.array(z.object({ t: z.number().min(0).max(3600), users: z.number().min(0).max(100_000) })).max(200).optional(),
});

export const failureSchema = z
  .object({
    atSecond: z.number().min(0).max(3600),
    type: z.enum(['kill', 'slow', 'cutLink', 'zoneFail', 'cacheWipe', 'restoreAll']),
    /** A node id, or "kind:<NodeKind>" meaning the first node of that kind. */
    nodeId: idString.optional(),
    edgeId: idString.optional(),
    zone: idString.optional(),
    factor: z.number().min(1).max(100).optional(),
    durationSeconds: z.number().min(0).max(3600).optional(),
  })
  .refine((f) => !['kill', 'slow', 'cacheWipe'].includes(f.type) || !!f.nodeId, { message: 'this failure type needs nodeId' })
  .refine((f) => f.type !== 'cutLink' || !!(f.edgeId || f.nodeId), { message: 'cutLink needs edgeId or nodeId' })
  .refine((f) => f.type !== 'zoneFail' || !!f.zone, { message: 'zoneFail needs zone' });

export const scenarioConfigSchema = z.object({
  traffic: trafficSchema,
  failures: z.array(failureSchema).max(50).default([]),
  seed: z.number().int().min(0).max(4_294_967_295).default(1),
});
export type ScenarioConfig = z.infer<typeof scenarioConfigSchema>;
