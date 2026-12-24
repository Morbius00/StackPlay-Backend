import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { graph, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
afterAll(() => t.close());

async function team() {
  const owner = await t.user('Owner');
  const member = await t.user('Member');
  const { body } = await owner.post('/workspaces').send({ name: 'Platform team' }).expect(201);
  const id = body.workspace.id as string;
  return { owner, member, id };
}
const titles = (res: any) => res.body.projects.map((p: any) => p.title);

describe('workspaces', () => {
  it('gives everyone one private personal workspace holding their own projects', async () => {
    const me = await t.user();
    await me.post('/architectures').send({ title: 'Draft' }).expect(201);
    const first = (await me.get('/workspaces').expect(200)).body.workspaces;
    const again = (await me.get('/workspaces').expect(200)).body.workspaces;
    expect(first).toEqual(again);
    expect(first).toMatchObject([{ isPersonal: true, role: 'owner', projectCount: 1 }]);
    expect(titles(await me.get(`/workspaces/${first[0].id}`).expect(200))).toEqual(['Draft']);

    await (await t.user()).get(`/workspaces/${first[0].id}`).expect(404);
    await t.guest.get(`/workspaces/${first[0].id}`).expect(401);
    await me.put(`/workspaces/${first[0].id}/access`).send({ visibility: 'edit' }).expect(400);
    await me.del(`/workspaces/${first[0].id}`).expect(400);
  });

  it('lets members into every project, as far as their role goes', async () => {
    const { owner, member, id } = await team();
    await member.get(`/workspaces/${id}`).expect(404);
    const project = (await owner.post('/architectures').send({ title: 'Checkout', workspaceId: id }).expect(201)).body.architecture;

    await owner.post(`/workspaces/${id}/members`).send({ email: member.email, role: 'viewer' }).expect(201);
    expect(titles(await member.get(`/workspaces/${id}`).expect(200))).toEqual(['Checkout']);
    expect((await member.get(`/architectures/${project.id}`).expect(200)).body.architecture.role).toBe('viewer');
    await member.post('/architectures').send({ title: 'No', workspaceId: id }).expect(403);
    await member.put(`/architectures/${project.id}/draft`).send({ graph: graph(['a']), baseRevision: 1 }).expect(403);

    await owner.post(`/workspaces/${id}/members`).send({ email: member.email, role: 'editor' }).expect(201);
    await member.put(`/architectures/${project.id}`).send({ title: 'Checkout v2' }).expect(200);
    await member.put(`/architectures/${project.id}`).send({ isPublic: true }).expect(403);
    // What a member makes belongs to the team.
    const theirs = (await member.post('/architectures').send({ title: 'Search', workspaceId: id }).expect(201)).body.architecture;
    await member.del(`/architectures/${theirs.id}`).expect(404);
    await member.get(`/workspaces/${id}/members`).expect(403);

    await owner.del(`/workspaces/${id}/members/${member.id}`).expect(204);
    await member.get(`/architectures/${theirs.id}`).expect(404);
    await member.get(`/workspaces/${id}`).expect(404);
  });

  it('opens to signed-in people with the link only when told to', async () => {
    const { owner, id } = await team();
    const stranger = await t.user();
    await owner.put(`/workspaces/${id}/access`).send({ visibility: 'view' }).expect(200);
    const seen = await stranger.get(`/workspaces/${id}`).expect(200);
    expect(seen.body).toMatchObject({ workspace: { role: 'viewer' }, members: [] });
    await t.guest.get(`/workspaces/${id}`).expect(401);
    await owner.put(`/workspaces/${id}/access`).send({ visibility: 'private' }).expect(200);
    await stranger.get(`/workspaces/${id}`).expect(404);
  });

  it('keeps the projects when a team workspace is deleted', async () => {
    const { owner, id } = await team();
    await owner.post('/architectures').send({ title: 'Survivor', workspaceId: id }).expect(201);
    await owner.del(`/workspaces/${id}`).expect(204);
    const [personal] = (await owner.get('/workspaces')).body.workspaces;
    expect(titles(await owner.get(`/workspaces/${personal.id}`))).toEqual(['Survivor']);
  });
});
