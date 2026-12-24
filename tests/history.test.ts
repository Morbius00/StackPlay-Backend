import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { architectures, architectureVersions, users } from '../src/db/schema.js';
import { runCleanup } from '../src/jobs/cleanup.js';
import { graphSchema } from '../src/shared/graph.js';
import { PRESETS } from '../src/db/seeds/presets.js';
import { graph, scenarioConfig, setup, summary } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
afterAll(() => t.close());

const make = async (u: any, ids = ['a']) =>
  (await u.post('/architectures').send({ title: 'D', graph: graph(ids) }).expect(201)).body.architecture;

describe('versions', () => {
  it('restores safely and shows a diff', async () => {
    const u = await t.user();
    const a = await make(u);
    const v1 = (await u.post(`/architectures/${a.id}/versions`).send({ label: 'first' }).expect(201)).body.version;
    await u.put(`/architectures/${a.id}/draft`).send({ graph: graph(['a', 'b']), baseRevision: 1 }).expect(200);
    const restored = await u.post(`/architectures/${a.id}/versions/${v1.id}/restore`).expect(200);
    expect(restored.body.architecture.graph.nodes).toHaveLength(1);
    expect(restored.body.architecture.revision).toBe(3);
    const versions = (await u.get(`/architectures/${a.id}/versions`)).body.versions;
    const undo = versions.find((v: any) => v.source === 'pre_restore');
    const diff = await u.get(`/architectures/${a.id}/versions/diff?from=${v1.id}&to=${undo.id}`).expect(200);
    expect(JSON.stringify(diff.body.diff)).toContain('b');
  });

  it('keeps 50 versions, pruning unlabelled autosaves before labelled ones', async () => {
    const u = await t.user();
    const a = await make(u);
    await u.post(`/architectures/${a.id}/versions`).send({ label: 'keep me' }).expect(201);
    for (let i = 0; i < 55; i++) {
      await u.post(`/architectures/${a.id}/versions`).send({}).expect(201);
    }
    const versions = (await u.get(`/architectures/${a.id}/versions`)).body.versions;
    expect(versions).toHaveLength(50);
    expect(versions.some((v: any) => v.label === 'keep me')).toBe(true);
  });
});

describe('runs', () => {
  it('keeps each run tied to the design and scenario it used', async () => {
    const u = await t.user();
    const a = await make(u);
    const post = (over = {}) => u.post(`/architectures/${a.id}/runs`).send({ scenarioConfig, summary: summary(over) }).expect(201);
    const first = (await post()).body.run;
    await u.put(`/architectures/${a.id}/draft`).send({ graph: graph(['a', 'b']), baseRevision: 1 }).expect(200);
    const second = (await post({ verdict: 'healthy', droppedPercent: 0, p95LatencyMs: 100 })).body.run;
    expect(second.versionId).not.toBe(first.versionId);
    const old = await u.get(`/runs/${first.id}`).expect(200);
    expect(old.body.version.graph.nodes).toHaveLength(1);
    const cmp = await u.get(`/runs/compare?a=${first.id}&b=${second.id}`).expect(200);
    expect(cmp.body.comparison.result).toBe('improved');
    await u.patch(`/runs/${first.id}`).send({ isPinned: true }).expect(200);
    expect((await u.get('/architectures')).body.architectures[0].lastVerdict).toBe('healthy');
    await (await t.user()).get(`/runs/${first.id}`).expect(404);
    await u.del(`/runs/${first.id}`).expect(204);
  });

  it('rejects a scenario from a different design', async () => {
    const u = await t.user();
    const [a, b] = [await make(u), await make(u)];
    const s = await u.post('/scenarios').send({ architectureId: b.id, title: 'B only', ...scenarioConfig }).expect(201);
    const scenarioId = s.body.scenario.id;
    await u.post(`/architectures/${a.id}/runs`).send({ scenarioId, scenarioConfig, summary: summary() }).expect(400);
  });
});

describe('presets, forks and sharing', () => {
  it('has valid preset data and every failure points at something real', () => {
    for (const p of PRESETS) {
      const g = graphSchema.parse(p.graph);
      expect(g.edges).toHaveLength(p.graph.edges.length);
      for (const s of p.scenarios) {
        for (const f of s.config.failures) {
          if (f.nodeId) expect(g.nodes.map((n) => n.id), `${p.slug}/${s.key}`).toContain(f.nodeId);
          if (f.zone) expect(g.nodes.map((n) => n.zone)).toContain(f.zone);
        }
      }
    }
  });

  it('serves presets to guests, read-only, and forks them', async () => {
    const list = await t.guest.get('/presets').expect(200);
    expect(list.body.presets).toHaveLength(PRESETS.length);
    await t.guest.get('/presets/swiggy/scenarios').expect(200);
    await t.guest.get('/node-types').expect(200);
    await t.guest.get('/presets/nope').expect(404);
    const preset = (await t.guest.get('/presets/swiggy').expect(200)).body.preset;

    const u = await t.user();
    await u.put(`/architectures/${preset.id}`).send({ title: 'hacked' }).expect(403);
    const fork = (await u.post(`/architectures/${preset.id}/fork`).send({}).expect(201)).body.architecture;
    expect(fork.title).toBe(preset.title);
    const second = (await u.post(`/architectures/${preset.id}/fork`).expect(201)).body.architecture;
    expect(second.title).toBe(`${preset.title} (2)`);
    expect((await u.get(`/architectures/${fork.id}/versions`)).body.versions).toMatchObject([{ source: 'fork' }]);
    const copied = (await u.get(`/scenarios?architectureId=${fork.id}`).expect(200)).body;
    expect(JSON.stringify(copied)).toContain('Dinner rush');
    expect((await u.get(`/architectures/${fork.id}`)).body.architecture.originalChanged).toBe(false);

    await t.ctx.db.update(architectures).set({ graph: graph(['new']) as any }).where(eq(architectures.id, preset.id));
    expect((await u.get(`/architectures/${fork.id}`)).body.architecture.originalChanged).toBe(true);
  });

  it('turns share links off as soon as the design is private or trashed', async () => {
    const u = await t.user('Ravi');
    const a = await make(u);
    const { slug } = (await u.post(`/architectures/${a.id}/share`).expect(201)).body;
    await t.guest.get(`/s/${slug}`).expect(401);
    const reader = await t.user();
    const shared = await reader.get(`/s/${slug}`).expect(200);
    expect(shared.body.architecture.sharedBy).toBe('Ravi');
    expect(JSON.stringify(shared.body)).not.toContain(u.email);

    const viewer = await t.user();
    await viewer.put(`/architectures/${a.id}`).send({ title: 'no' }).expect(404);
    await viewer.post(`/architectures/${a.id}/fork`).send({}).expect(201);

    await u.del(`/architectures/${a.id}`).expect(204);
    await reader.get(`/s/${slug}`).expect(404);
    await u.post(`/trash/architecture/${a.id}/restore`).expect(204);
    await reader.get(`/s/${slug}`).expect(200);
    await u.put(`/architectures/${a.id}`).send({ isPublic: false }).expect(200);
    await reader.get(`/s/${slug}`).expect(404);
  });
});

describe('cleanup', () => {
  it('removes old trash and deleted accounts only after their grace period', async () => {
    const [u, gone] = [await t.user(), await t.user()];
    const a = await make(u);
    await make(gone);
    await u.post(`/architectures/${a.id}/versions`).send({}).expect(201);
    await u.del(`/architectures/${a.id}`).expect(204);
    await gone.del('/auth/me').send({ password: 'password123' }).expect(200);

    const soon = await runCleanup(t.ctx.db);
    expect(soon).toMatchObject({ architectures: 0, accounts: 0 });
    const later = await runCleanup(t.ctx.db, new Date(Date.now() + 31 * 86_400_000));
    expect(later.architectures).toBe(1);
    expect(later.accounts).toBe(1);
    expect(await t.ctx.db.select().from(users).where(eq(users.id, gone.id))).toHaveLength(0);
    expect(await t.ctx.db.select().from(architectureVersions).where(eq(architectureVersions.architectureId, a.id))).toHaveLength(0);
  });
});
