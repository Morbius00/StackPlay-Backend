/**
 * Canvas data shapes from the Simulation Engine Spec, section 1.
 * Pure Zod + TypeScript with no server code, so the frontend can copy this folder.
 */
import { z } from 'zod';
import { LIMITS } from '../config/limits.js';

export const NODE_KINDS = [
  'users', 'cdn', 'gateway', 'loadBalancer',
  'webServer', 'appService', 'worker', 'serverless',
  'sqlDb', 'nosqlDb', 'cache', 'search', 'objectStore',
  'queue', 'stream', 'notifier',
  'rateLimiter', 'circuitBreaker',
  'paymentGateway', 'mapsService',
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

const count = z.number().int().min(0).max(1000);
const amount = z.number().min(0).max(10_000_000);
export const idString = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'ids are 1-64 letters, digits, _ . : -');

export const autoscalingSchema = z.object({
  enabled: z.boolean(),
  scaleUpAt: z.number().min(0).max(2),
  scaleDownAt: z.number().min(0).max(2),
  sustainSeconds: z.number().min(0).max(3600),
  startupSeconds: z.number().min(0).max(3600),
  cooldownSeconds: z.number().min(0).max(3600),
  step: z.number().int().min(1).max(100),
});

export const nodeConfigSchema = z
  .object({
    instances: count,
    minInstances: count,
    maxInstances: count,
    capacityPerInstance: amount,
    baseLatencyMs: amount,
    queueLimit: amount,
    timeoutMs: amount,
    autoscaling: autoscalingSchema,
    kindConfig: z.record(z.string().max(40), z.number().finite()).optional(),
    retries: z
      .object({
        enabled: z.boolean(),
        retryShare: z.number().min(0).max(1),
        maxAttempts: z.number().int().min(1).max(10),
        backoff: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((c) => c.minInstances <= c.maxInstances, { message: 'minInstances cannot exceed maxInstances' });
export type NodeConfig = z.infer<typeof nodeConfigSchema>;

/** Removes control characters and HTML tags from user-written text. */
export function cleanText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/<\/?[a-zA-Z!][^>]*>/g, '')
    .trim();
}

export const textField = (max: number) => z.string().max(max).transform(cleanText);
export const nameField = (max: number) => textField(max).refine((v) => v.length > 0, 'cannot be empty');

export const graphNodeSchema = z.object({
  id: idString,
  kind: z.enum(NODE_KINDS),
  label: textField(80),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  zone: idString.optional(),
  /** A name shared by nodes drawn inside one frame. It only organises; the simulation ignores it. */
  group: textField(40).optional(),
  config: nodeConfigSchema,
});
export type GraphNode = z.infer<typeof graphNodeSchema>;

export const graphEdgeSchema = z.object({
  id: idString,
  source: idString,
  target: idString,
  weight: z.number().min(0).max(1_000_000).optional(),
  latencyMs: z.number().min(0).max(60_000).optional(),
});
export type GraphEdge = z.infer<typeof graphEdgeSchema>;

export const graphSchema = z
  .object({
    schemaVersion: z.literal(1),
    nodes: z.array(graphNodeSchema).max(LIMITS.graph.maxNodes, `a graph can have at most ${LIMITS.graph.maxNodes} nodes`),
    edges: z.array(graphEdgeSchema).max(LIMITS.graph.maxEdges, `a graph can have at most ${LIMITS.graph.maxEdges} edges`),
  })
  .superRefine((g, ctx) => {
    if (new Set(g.nodes.map((n) => n.id)).size !== g.nodes.length) {
      ctx.addIssue({ code: 'custom', message: 'node ids must be unique', path: ['nodes'] });
    }
    if (new Set(g.edges.map((e) => e.id)).size !== g.edges.length) {
      ctx.addIssue({ code: 'custom', message: 'edge ids must be unique', path: ['edges'] });
    }
    if (Buffer.byteLength(JSON.stringify(g)) > LIMITS.graph.maxBytes) {
      ctx.addIssue({ code: 'custom', message: `graph is larger than ${LIMITS.graph.maxBytes / 1024} KB` });
    }
  })
  // Edges that point at a deleted node are dropped, not rejected.
  .transform((g) => {
    const ids = new Set(g.nodes.map((n) => n.id));
    return { ...g, edges: g.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
  });
export type Graph = z.infer<typeof graphSchema>;

export const emptyGraph = (): Graph => ({ schemaVersion: 1, nodes: [], edges: [] });
