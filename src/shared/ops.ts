/**
 * The small changes that live collaboration sends instead of whole canvases.
 * Every op sets a value rather than adjusting it, so applying one twice is harmless.
 * Pure Zod + TypeScript, so the frontend can copy this folder.
 */
import { z } from 'zod';
import { graphEdgeSchema, graphNodeSchema, idString, nodeConfigSchema, type Graph, type GraphEdge, type GraphNode } from './graph.js';

const patchSchema = z.object({
  label: z.string().max(80).optional(),
  position: graphNodeSchema.shape.position.optional(),
  /** null takes the node out of its zone. */
  zone: idString.nullable().optional(),
  /** null takes the node out of its group. */
  group: graphNodeSchema.shape.group.nullable(),
  /** Only the settings that changed, so two people can tune different ones at once. */
  config: z.record(z.string().max(40), z.unknown()).optional(),
});

export const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('addNode'), node: graphNodeSchema }),
  z.object({ op: z.literal('setNode'), id: idString, set: patchSchema }),
  z.object({ op: z.literal('removeNode'), id: idString }),
  z.object({ op: z.literal('putEdge'), edge: graphEdgeSchema }),
  z.object({ op: z.literal('removeEdge'), id: idString }),
]);
export const opsSchema = z.array(opSchema).min(1).max(1200);
export type Op = z.infer<typeof opSchema>;

/** Equal as data, whatever order the keys are in. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** What it takes to turn `from` into `to`. */
export function diffOps(from: Graph, to: Graph): Op[] {
  if (from === to) return [];
  const ops: Op[] = [];
  const nodesBefore = new Map(from.nodes.map((n) => [n.id, n]));
  const edgesBefore = new Map(from.edges.map((e) => [e.id, e]));
  const nodeIds = new Set(to.nodes.map((n) => n.id));
  const edgeIds = new Set(to.edges.map((e) => e.id));

  // Removals first, so a replacement is not refused as a duplicate.
  for (const e of from.edges) if (!edgeIds.has(e.id)) ops.push({ op: 'removeEdge', id: e.id });
  for (const n of from.nodes) if (!nodeIds.has(n.id)) ops.push({ op: 'removeNode', id: n.id });

  for (const node of to.nodes) {
    const old = nodesBefore.get(node.id);
    if (old === node) continue;
    if (!old || old.kind !== node.kind) {
      ops.push({ op: 'addNode', node });
      continue;
    }
    const set: z.infer<typeof patchSchema> = {};
    if (old.label !== node.label) set.label = node.label;
    if (!same(old.position, node.position)) set.position = node.position;
    if (old.zone !== node.zone) set.zone = node.zone ?? null;
    if (old.group !== node.group) set.group = node.group ?? null;
    const before = old.config as Record<string, unknown>;
    const after = node.config as Record<string, unknown>;
    const config = Object.fromEntries(Object.keys(after).filter((k) => !same(before[k], after[k])).map((k) => [k, after[k]]));
    if (Object.keys(config).length) set.config = config;
    if (Object.keys(set).length) ops.push({ op: 'setNode', id: node.id, set });
  }
  for (const edge of to.edges) if (!same(edgesBefore.get(edge.id), edge)) ops.push({ op: 'putEdge', edge });
  return ops;
}

/**
 * Applies ops in order. Anything that no longer makes sense (a change to a
 * deleted node, a second link between the same two nodes) is skipped.
 * Nodes and edges that did not change keep their identity.
 */
export function applyOps(graph: Graph, ops: Op[]): Graph {
  if (!ops.length) return graph;
  const nodes = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const edges = new Map<string, GraphEdge>(graph.edges.map((e) => [e.id, e]));
  for (const op of ops) {
    if (op.op === 'addNode') nodes.set(op.node.id, op.node);
    else if (op.op === 'setNode') {
      const node = nodes.get(op.id);
      if (!node) continue;
      const { label, position, zone, group, config } = op.set;
      const next = { ...node };
      if (label !== undefined) next.label = label;
      if (position) next.position = position;
      if (zone === null) delete next.zone;
      else if (zone !== undefined) next.zone = zone;
      if (group === null || group === '') delete next.group;
      else if (group !== undefined) next.group = group;
      if (config) {
        const merged = nodeConfigSchema.safeParse({ ...node.config, ...config });
        if (merged.success) next.config = merged.data;
      }
      if (!same(next, node)) nodes.set(op.id, next);
    } else if (op.op === 'removeNode') {
      nodes.delete(op.id);
      for (const e of edges.values()) if (e.source === op.id || e.target === op.id) edges.delete(e.id);
    } else if (op.op === 'removeEdge') edges.delete(op.id);
    else {
      const { edge } = op;
      const twin = [...edges.values()].some((e) => e.id !== edge.id && e.source === edge.source && e.target === edge.target);
      if (!twin && nodes.has(edge.source) && nodes.has(edge.target)) edges.set(edge.id, edge);
    }
  }
  return { ...graph, nodes: [...nodes.values()], edges: [...edges.values()] };
}
