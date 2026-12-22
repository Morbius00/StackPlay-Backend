/** Version snapshots: creating, autosaving, pruning and comparing. */
import { desc, eq, inArray } from 'drizzle-orm';
import { LIMITS } from '../../config/limits.js';
import type { Tx } from '../../db/client.js';
import { architectureVersions, simulationRuns } from '../../db/schema.js';
import { contentHash, stableStringify } from '../../lib/crypto.js';
import type { Graph } from '../../shared/graph.js';

export type Version = typeof architectureVersions.$inferSelect;

export const latestVersion = async (tx: Tx, architectureId: string): Promise<Version | undefined> => {
  const [row] = await tx
    .select()
    .from(architectureVersions)
    .where(eq(architectureVersions.architectureId, architectureId))
    .orderBy(desc(architectureVersions.versionNumber))
    .limit(1);
  return row;
};

/** The caller must hold the architecture row lock, which keeps version numbers unique. */
export async function createVersion(
  tx: Tx,
  input: { architectureId: string; graph: Graph; source: Version['source']; label?: string | null; userId: string },
): Promise<Version> {
  const last = await latestVersion(tx, input.architectureId);
  const [row] = await tx
    .insert(architectureVersions)
    .values({
      architectureId: input.architectureId,
      versionNumber: (last?.versionNumber ?? 0) + 1,
      graph: input.graph,
      graphHash: contentHash(input.graph),
      label: input.label || null,
      source: input.source,
      createdBy: input.userId,
    })
    .returning();
  await pruneVersions(tx, input.architectureId, row!.id);
  return row!;
}

/** Saves a snapshot if the design changed and the last one is older than the quiet period. */
export async function maybeAutosave(tx: Tx, file: { id: string; createdAt: Date }, graph: Graph, userId: string) {
  const last = await latestVersion(tx, file.id);
  const since = Date.now() - (last?.createdAt ?? file.createdAt).getTime();
  if (since < LIMITS.versions.autosaveQuietMs || last?.graphHash === contentHash(graph)) return;
  await createVersion(tx, { architectureId: file.id, graph, source: 'autosave', userId });
}

/**
 * Keeps the newest 50. Autosaves go first and labelled versions last. A version
 * that a saved run points to is never removed and does not count toward the 50.
 */
async function pruneVersions(tx: Tx, architectureId: string, keepId: string) {
  const all = await tx
    .select({
      id: architectureVersions.id, source: architectureVersions.source,
      label: architectureVersions.label, n: architectureVersions.versionNumber,
    })
    .from(architectureVersions)
    .where(eq(architectureVersions.architectureId, architectureId));
  const used = new Set(
    (await tx.select({ id: simulationRuns.versionId }).from(simulationRuns).where(eq(simulationRuns.architectureId, architectureId))).map((r) => r.id),
  );
  const free = all.filter((v) => !used.has(v.id));
  const extra = free.length - LIMITS.versions.keep;
  if (extra <= 0) return;
  const rank = (v: (typeof free)[number]) => (v.label ? 3 : v.source === 'autosave' ? 0 : v.source === 'manual' ? 2 : 1);
  const doomed = free
    .filter((v) => v.id !== keepId)
    .sort((a, b) => rank(a) - rank(b) || a.n - b.n)
    .slice(0, extra)
    .map((v) => v.id);
  await tx.delete(architectureVersions).where(inArray(architectureVersions.id, doomed));
}

function diffById<T extends { id: string }>(from: T[], to: T[], comparable: (item: T) => unknown) {
  const before = new Map(from.map((i) => [i.id, i]));
  const after = new Map(to.map((i) => [i.id, i]));
  return {
    added: to.filter((i) => !before.has(i.id)),
    removed: from.filter((i) => !after.has(i.id)),
    changed: to
      .filter((i) => before.has(i.id) && stableStringify(comparable(before.get(i.id)!)) !== stableStringify(comparable(i)))
      .map((i) => ({ id: i.id, before: before.get(i.id)!, after: i })),
  };
}

/** Moving a node around the canvas is not reported as a change. */
export function diffGraphs(from: Graph, to: Graph) {
  return {
    nodes: diffById(from.nodes, to.nodes, ({ position: _p, ...rest }) => rest),
    edges: diffById(from.edges, to.edges, (e) => e),
  };
}
