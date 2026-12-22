/** Inserts or refreshes the catalogue. Safe to run on every start. */
import { and, eq, notInArray } from 'drizzle-orm';
import { seededUuid } from '../lib/crypto.js';
import type { Db } from './client.js';
import { architectures, nodeTypes, scenarios } from './schema.js';
import { NODE_TYPES } from './seeds/nodeTypes.js';
import { PRESETS } from './seeds/presets.js';
import { GLOBAL_SCENARIOS, type SeedScenario } from './seeds/scenarios.js';

export async function seed(db: Db) {
  await db.transaction(async (tx) => {
    for (const type of NODE_TYPES) {
      await tx.insert(nodeTypes).values(type).onConflictDoUpdate({ target: nodeTypes.id, set: type });
    }

    const kept: string[] = [];
    const putScenario = async (scope: string, architectureId: string | null, s: SeedScenario, sortOrder: number) => {
      const row = {
        id: seededUuid(`scenario:${scope}:${s.key}`), architectureId, title: s.title, description: s.story,
        question: s.question, config: s.config, isPreset: true, sortOrder,
      };
      kept.push(row.id);
      await tx.insert(scenarios).values(row).onConflictDoUpdate({ target: scenarios.id, set: row });
    };

    for (const p of PRESETS) {
      const row = {
        id: seededUuid(`preset:${p.slug}`), kind: 'preset' as const, companySlug: p.slug, title: p.title,
        description: p.description, learnNotes: p.learnNotes, graph: p.graph, isPublic: true,
      };
      await tx.insert(architectures).values(row).onConflictDoUpdate({ target: architectures.id, set: row });
      for (const [i, s] of p.scenarios.entries()) await putScenario(p.slug, row.id, s, i);
    }
    for (const [i, s] of GLOBAL_SCENARIOS.entries()) await putScenario('global', null, s, i);

    // Remove built-in scenarios that are no longer in the list.
    await tx.delete(scenarios).where(and(eq(scenarios.isPreset, true), notInArray(scenarios.id, kept)));
  });
}
