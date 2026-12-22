import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { graph, node, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { t = await setup(); });
afterAll(() => t.close());

const make = async (u: any, title = 'My design', body: object = {}) =>
  (await u.post('/architectures').send({ title, ...body }).expect(201)).body.architecture;

describe('accounts', () => {
  it('signs up, logs in, logs out', async () => {
    const u = await t.user();
    await u.get('/auth/me').expect(200);
    await t.guest.post('/auth/signup').send({ email: u.email.toUpperCase(), password: 'password123', displayName: 'x' }).expect(409);
    await t.guest.post('/auth/login').send({ email: u.email, password: 'wrong-password' }).expect(401);
    const login = await t.guest.post('/auth/login').send({ email: u.email, password: 'password123' }).expect(200);
    const second = t.client(login.body.token);
    await second.post('/auth/logout').expect(204);
    await second.get('/auth/me').expect(401);
    await u.get('/auth/me').expect(200);
  });

  it('rejects guests and bad tokens', async () => {
    await t.guest.get('/architectures').expect(401);
    await t.client('nonsense').get('/presets').expect(401);
  });

  it('limits repeated login attempts with Retry-After', async () => {
    const u = await t.user();
    let last: any;
    for (let i = 0; i < 11; i++) last = await t.guest.post('/auth/login').send({ email: u.email, password: 'nope' });
    expect(last.status).toBe(429);
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('exports data and schedules deletion after a grace period', async () => {
    const u = await t.user();
    await make(u);
    const data = await u.get('/auth/me/export').expect(200);
    expect(data.body.architectures).toHaveLength(1);
    expect(JSON.stringify(data.body)).not.toContain('passwordHash');
    await u.del('/auth/me').send({ password: 'bad' }).expect(403);
    const res = await u.del('/auth/me').send({ password: 'password123' }).expect(200);
    expect(res.body.user.deletionScheduledAt).toBeTruthy();
    await u.post('/auth/me/cancel-deletion').expect(200);
  });
});

describe('canvas', () => {
  it('saves an empty design and a design with cycles', async () => {
    const u = await t.user();
    expect((await make(u)).graph.nodes).toEqual([]);
    const cyclic = await make(u, 'Loop', { graph: graph(['a', 'b'], [['a', 'b'], ['b', 'a']]) });
    expect(cyclic.graph.edges).toHaveLength(2);
  });

  it('rejects oversized, unknown and corrupted graphs', async () => {
    const u = await t.user();
    const tooMany = graph(Array.from({ length: 101 }, (_, i) => `n${i}`));
    const res = await u.post('/architectures').send({ title: 'Big', graph: tooMany }).expect(400);
    expect(JSON.stringify(res.body)).toContain('100');
    await u.post('/architectures').send({ title: 'x', graph: { schemaVersion: 1, nodes: [{ ...node('a'), kind: 'blockchain' }], edges: [] } }).expect(400);
    await u.post('/architectures').send({ title: 'x', graph: { nodes: 'no' } }).expect(400);
    await u.post('/architectures').set('Content-Type', 'application/json').send('{broken').expect(400);
  });

  it('drops edges that point at missing nodes and strips HTML from text', async () => {
    const u = await t.user();
    const a = await make(u, '<b>Shop</b>', { graph: graph(['a'], [['a', 'ghost']]) });
    expect(a.graph.edges).toEqual([]);
    expect(a.title).toBe('Shop');
  });

  it('detects two tabs saving the same file', async () => {
    const u = await t.user();
    const a = await make(u);
    const first = graph(['a']);
    await u.put(`/architectures/${a.id}/draft`).send({ graph: first, baseRevision: 1 }).expect(200);
    const stale = await u.put(`/architectures/${a.id}/draft`).send({ graph: graph(['b']), baseRevision: 1 }).expect(409);
    expect(stale.body.error).toMatchObject({ code: 'revision_conflict', details: { currentRevision: 2 } });
    // A retry of a save that already succeeded is not a conflict.
    const retry = await u.put(`/architectures/${a.id}/draft`).send({ graph: first, baseRevision: 1 }).expect(200);
    expect(retry.body.revision).toBe(2);
    await u.put(`/architectures/${a.id}`).send({ title: 'Renamed' }).expect(200);
    await u.put(`/architectures/${a.id}`).send({ graph: graph(['c']) }).expect(400);
  });

  it('keeps other people out', async () => {
    const [u, other] = [await t.user(), await t.user()];
    const a = await make(u);
    await other.get(`/architectures/${a.id}`).expect(404);
    await other.put(`/architectures/${a.id}`).send({ title: 'mine' }).expect(404);
    await other.del(`/architectures/${a.id}`).expect(404);
    await other.get(`/architectures/${a.id}/versions`).expect(404);
    await u.get('/architectures/not-a-uuid').expect(404);
  });

  it('lists with thumbnails, stars and recents', async () => {
    const u = await t.user();
    const a = await make(u, 'One', { graph: graph(['a']) });
    await u.post(`/architectures/${a.id}/star`).expect(204);
    await u.get(`/architectures/${a.id}`).expect(200);
    const list = await u.get('/architectures?starred=true').expect(200);
    expect(list.body.architectures[0].thumbnail.nodes).toHaveLength(1);
    expect(list.body.architectures[0].graph).toBeUndefined();
    expect((await u.get('/architectures/recent').expect(200)).body.architectures).toHaveLength(1);
  });
});

describe('folders and trash', () => {
  const folder = async (u: any, name: string, parentId?: string) =>
    (await u.post('/folders').send({ name, parentId }).expect(201)).body.folder;

  it('numbers duplicate names and blocks cycles and deep nesting', async () => {
    const u = await t.user();
    const a = await folder(u, 'Work');
    expect((await folder(u, 'Work')).name).toBe('Work (2)');
    const b = await folder(u, 'B', a.id);
    await u.patch(`/folders/${a.id}`).send({ parentId: b.id }).expect(400);
    await u.patch(`/folders/${a.id}`).send({ parentId: a.id }).expect(400);
    await u.patch(`/folders/${a.id}`).send({ name: 'work (2)' }).expect(409);
    let parent = b.id;
    for (const n of ['C', 'D', 'E']) parent = (await folder(u, n, parent)).id;
    const tooDeep = await u.post('/folders').send({ name: 'F', parentId: parent });
    expect(tooDeep.status).toBeGreaterThanOrEqual(400);
  });

  it('trashes a folder with its files and restores them together', async () => {
    const u = await t.user();
    const top = await folder(u, 'Top');
    const sub = await folder(u, 'Sub', top.id);
    const file = await make(u, 'Inside', { folderId: sub.id });
    await u.del(`/folders/${top.id}`).expect(204);
    await u.get(`/architectures/${file.id}`).expect(404);
    const trash = await u.get('/trash').expect(200);
    expect(trash.body.folders).toMatchObject([{ id: top.id, fileCount: 1 }]);
    expect(trash.body.architectures).toEqual([]);
    await u.post(`/trash/folder/${top.id}/restore`).expect(204);
    expect((await u.get(`/architectures/${file.id}`).expect(200)).body.architecture.folderId).toBe(sub.id);
  });

  it('restores a file to the root when its folder is gone, and purges', async () => {
    const u = await t.user();
    const f = await folder(u, 'Temp');
    const file = await make(u, 'Loose', { folderId: f.id });
    await u.del(`/architectures/${file.id}`).expect(204);
    await u.del(`/folders/${f.id}`).expect(204);
    await u.del(`/trash/folder/${f.id}`).expect(204);
    await u.post(`/trash/architecture/${file.id}/restore`).expect(204);
    expect((await u.get(`/architectures/${file.id}`)).body.architecture.folderId).toBeNull();
    await u.del(`/architectures/${file.id}`).expect(204);
    await u.del('/trash').expect(204);
    await u.post(`/trash/architecture/${file.id}/restore`).expect(404);
  });

  it('refuses another user’s folder', async () => {
    const [u, other] = [await t.user(), await t.user()];
    const theirs = await folder(other, 'Theirs');
    await u.post('/architectures').send({ title: 'x', folderId: theirs.id }).expect(404);
    await u.post('/folders').send({ name: 'x', parentId: theirs.id }).expect(404);
  });
});

describe('import and export', () => {
  it('moves guest work into a folder once', async () => {
    const u = await t.user();
    const items = [{ title: 'Guest one', graph: graph(['a']) }, { title: 'Broken', graph: { nodes: 5 } }];
    const first = await u.post('/architectures/import').send({ items }).expect(201);
    expect(first.body.imported).toHaveLength(1);
    expect(first.body.failed).toHaveLength(1);
    const again = await u.post('/architectures/import').send({ items: [items[0]] }).expect(200);
    expect(again.body.skipped).toMatchObject([{ reason: 'duplicate' }]);
    const folders = (await u.get('/folders')).body.folders;
    expect(folders.map((f: any) => f.name)).toEqual(['Imported from guest']);
  });

  it('round-trips an export file and rejects newer versions', async () => {
    const u = await t.user();
    const a = await make(u, 'Portable', { graph: graph(['a']) });
    await u.post('/scenarios').send({ architectureId: a.id, title: 'Mine', traffic: { kind: 'steady', durationSeconds: 10, peakUsers: 5 } }).expect(201);
    const file = (await u.get(`/architectures/${a.id}/export`).expect(200)).body;
    const other = await t.user();
    const res = await other.post('/architectures/import').send(file).expect(201);
    const scenarios = await other.get(`/scenarios?architectureId=${res.body.imported[0].id}`).expect(200);
    expect(JSON.stringify(scenarios.body)).toContain('Mine');
    const newer = await other.post('/architectures/import').send({ ...file, version: 9 }).expect(400);
    expect(newer.body.error.code).toBe('unsupported_version');
  });

  it('accepts an import larger than the normal body limit', async () => {
    const u = await t.user();
    const big = { title: 'n', graph: graph(Array.from({ length: 90 }, (_, i) => `n${i}`)) };
    const items = Array.from({ length: 20 }, (_, i) => ({ ...big, title: `big ${i}` }));
    expect(JSON.stringify({ items }).length).toBeGreaterThan(600 * 1024);
    await u.post('/architectures/import').send({ items }).expect(201);
  });
});
