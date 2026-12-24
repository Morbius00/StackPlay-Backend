import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import type { Tx } from '../../db/client.js';
import { architectures, architectureVersions, scenarios, simulationRuns } from '../../db/schema.js';
import { contentHash } from '../../lib/crypto.js';
import { badRequest, limitReached, notFound } from '../../lib/errors.js';
import { bodyOf, idParam } from '../../lib/http.js';
import { requireUser, userOf } from '../../middleware/auth.js';
import { graphSchema, textField } from '../../shared/graph.js';
import { runSummarySchema } from '../../shared/run.js';
import { scenarioConfigSchema } from '../../shared/scenario.js';
import { getEditable, lockEditable } from '../architectures/access.js';
import { ownerDto } from '../architectures/dto.js';
import { compareSummaries } from './compare.js';
import { createVersion, diffGraphs, latestVersion } from './service.js';

const versionBody = z.object({ label: textField(80).optional() });
const runBody = z.object({
  /** The design that was tested. Defaults to the saved one. */
  graph: graphSchema.optional(),
  scenarioId: z.uuid().nullable().optional(),
  scenarioConfig: scenarioConfigSchema,
  summary: runSummarySchema,
});
const pinBody = z.object({ isPinned: z.boolean() });

const versionDto = (v: typeof architectureVersions.$inferSelect) => ({
  id: v.id, versionNumber: v.versionNumber, label: v.label, source: v.source, createdAt: v.createdAt,
});
const runDto = (r: typeof simulationRuns.$inferSelect) => ({
  id: r.id, architectureId: r.architectureId, versionId: r.versionId, scenarioId: r.scenarioId,
  scenarioConfig: r.scenarioConfig, summary: r.summary, verdict: r.verdict,
  durationSeconds: r.durationSeconds, isPinned: r.isPinned, createdAt: r.createdAt,
});

export function historyRoutes(ctx: Context): Router {
  const router = Router();
  const auth = requireUser(ctx);
  const { db } = ctx;

  async function versionOf(architectureId: string, versionId: string) {
    const [v] = await db
      .select()
      .from(architectureVersions)
      .where(and(eq(architectureVersions.id, versionId), eq(architectureVersions.architectureId, architectureId)));
    if (!v) throw notFound('Version');
    return v;
  }

  router.get('/architectures/:id/versions', auth, async (req, res) => {
    const file = await getEditable(db, idParam(req), userOf(req).id);
    const rows = await db
      .select()
      .from(architectureVersions)
      .where(eq(architectureVersions.architectureId, file.id))
      .orderBy(desc(architectureVersions.versionNumber));
    res.json({ versions: rows.map(versionDto) });
  });

  router.post('/architectures/:id/versions', auth, async (req, res) => {
    const id = idParam(req);
    const { label } = bodyOf(req, versionBody);
    const me = userOf(req).id;
    const version = await db.transaction(async (tx) => {
      const file = await lockEditable(tx, id, me);
      return createVersion(tx, { architectureId: id, graph: file.graph, source: 'manual', label, userId: me });
    });
    res.status(201).json({ version: versionDto(version) });
  });

  router.get('/architectures/:id/versions/diff', auth, async (req, res) => {
    const file = await getEditable(db, idParam(req), userOf(req).id);
    const q = z.object({ from: z.uuid(), to: z.uuid() }).parse(req.query);
    const [from, to] = [await versionOf(file.id, q.from), await versionOf(file.id, q.to)];
    res.json({ from: versionDto(from), to: versionDto(to), diff: diffGraphs(from.graph, to.graph) });
  });

  router.get('/architectures/:id/versions/:versionId', auth, async (req, res) => {
    const file = await getEditable(db, idParam(req), userOf(req).id);
    const v = await versionOf(file.id, idParam(req, 'versionId'));
    res.json({ version: { ...versionDto(v), graph: v.graph } });
  });

  /** Saves the current state first, so a restore can always be undone. */
  router.post('/architectures/:id/versions/:versionId/restore', auth, async (req, res) => {
    const id = idParam(req);
    const versionId = idParam(req, 'versionId');
    const me = userOf(req).id;
    const row = await db.transaction(async (tx) => {
      const file = await lockEditable(tx, id, me);
      const [target] = await tx
        .select()
        .from(architectureVersions)
        .where(and(eq(architectureVersions.id, versionId), eq(architectureVersions.architectureId, id)));
      if (!target) throw notFound('Version');
      // Copied before pre_restore is added, in case pruning removes the old row.
      const graph = target.graph;
      await createVersion(tx, { architectureId: id, graph: file.graph, source: 'pre_restore', userId: me });
      const [updated] = await tx
        .update(architectures)
        .set({ graph, revision: file.revision + 1, updatedAt: new Date() })
        .where(eq(architectures.id, id))
        .returning();
      return updated!;
    });
    ctx.rooms?.refresh(id);
    res.json({ architecture: ownerDto(row) });
  });

  /** Keeps the newest 100 unpinned runs. Pinned runs are never removed. */
  async function pruneRuns(tx: Tx, architectureId: string) {
    const rows = await tx
      .select({ id: simulationRuns.id })
      .from(simulationRuns)
      .where(and(eq(simulationRuns.architectureId, architectureId), eq(simulationRuns.isPinned, false)))
      .orderBy(desc(simulationRuns.seq))
      .offset(LIMITS.runs.keep);
    for (const { id } of rows) await tx.delete(simulationRuns).where(eq(simulationRuns.id, id));
  }

  router.post('/architectures/:id/runs', auth, async (req, res) => {
    const id = idParam(req);
    const body = bodyOf(req, runBody);
    const me = userOf(req).id;
    const run = await db.transaction(async (tx) => {
      const file = await lockEditable(tx, id, me);
      if (body.scenarioId) {
        const [s] = await tx.select().from(scenarios).where(eq(scenarios.id, body.scenarioId));
        if (!s || (s.architectureId && s.architectureId !== id)) throw badRequest('That scenario does not belong to this design.');
      }
      const graph = body.graph ?? file.graph;
      const last = await latestVersion(tx, id);
      // Reuse the latest snapshot when the design has not changed since.
      const version =
        last && last.graphHash === contentHash(graph)
          ? last
          : await createVersion(tx, { architectureId: id, graph, source: 'autosave', userId: me });
      const [created] = await tx
        .insert(simulationRuns)
        .values({
          architectureId: id,
          versionId: version.id,
          scenarioId: body.scenarioId ?? null,
          scenarioConfig: body.scenarioConfig,
          summary: body.summary,
          verdict: body.summary.verdict,
          durationSeconds: Math.round(body.summary.durationSeconds),
        })
        .returning();
      await pruneRuns(tx, id);
      return created!;
    });
    res.status(201).json({ run: runDto(run) });
  });

  router.get('/architectures/:id/runs', auth, async (req, res) => {
    const file = await getEditable(db, idParam(req), userOf(req).id);
    const rows = await db
      .select({ run: simulationRuns, versionNumber: architectureVersions.versionNumber, versionLabel: architectureVersions.label })
      .from(simulationRuns)
      .innerJoin(architectureVersions, eq(simulationRuns.versionId, architectureVersions.id))
      .where(eq(simulationRuns.architectureId, file.id))
      .orderBy(desc(simulationRuns.seq), asc(simulationRuns.id));
    res.json({ runs: rows.map((r) => ({ ...runDto(r.run), versionNumber: r.versionNumber, versionLabel: r.versionLabel })) });
  });

  async function ownRun(runId: string, userId: string) {
    const [run] = await db.select().from(simulationRuns).where(eq(simulationRuns.id, runId));
    if (!run) throw notFound('Run');
    await getEditable(db, run.architectureId, userId);
    return run;
  }

  router.get('/runs/compare', auth, async (req, res) => {
    const q = z.object({ a: z.uuid(), b: z.uuid() }).parse(req.query);
    const me = userOf(req).id;
    const [a, b] = [await ownRun(q.a, me), await ownRun(q.b, me)];
    const describe = async (r: typeof a) => ({ ...runDto(r), version: versionDto(await versionOf(r.architectureId, r.versionId)) });
    res.json({ a: await describe(a), b: await describe(b), comparison: compareSummaries(a.summary, b.summary) });
  });

  router.get('/runs/:id', auth, async (req, res) => {
    const run = await ownRun(idParam(req), userOf(req).id);
    const version = await versionOf(run.architectureId, run.versionId);
    res.json({ run: runDto(run), version: { ...versionDto(version), graph: version.graph } });
  });

  router.patch('/runs/:id', auth, async (req, res) => {
    const run = await ownRun(idParam(req), userOf(req).id);
    const { isPinned } = bodyOf(req, pinBody);
    const updated = await db.transaction(async (tx) => {
      await lockEditable(tx, run.architectureId, userOf(req).id);
      if (isPinned && !run.isPinned) {
        const pinned = await tx
          .select({ id: simulationRuns.id })
          .from(simulationRuns)
          .where(and(eq(simulationRuns.architectureId, run.architectureId), eq(simulationRuns.isPinned, true)));
        if (pinned.length >= LIMITS.runs.maxPinned) throw limitReached(`You can pin up to ${LIMITS.runs.maxPinned} runs per design.`);
      }
      const [row] = await tx.update(simulationRuns).set({ isPinned }).where(eq(simulationRuns.id, run.id)).returning();
      if (!row) throw notFound('Run');
      return row;
    });
    res.json({ run: runDto(updated) });
  });

  router.delete('/runs/:id', auth, async (req, res) => {
    const run = await ownRun(idParam(req), userOf(req).id);
    await db.delete(simulationRuns).where(eq(simulationRuns.id, run.id));
    res.status(204).end();
  });

  return router;
}
