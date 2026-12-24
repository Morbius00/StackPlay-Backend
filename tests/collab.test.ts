import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { applyOps, diffOps, type Op } from '../src/shared/ops.js';
import type { Graph } from '../src/shared/graph.js';
import { graph, node, scenarioConfig, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
let url: string;
let server: import('node:http').Server;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  t = await setup();
  server = t.app.listen(0);
  t.ctx.rooms!.attach(server);
  url = `ws://localhost:${(server.address() as AddressInfo).port}/api/v1/live`;
});
afterAll(async () => {
  sockets.forEach((s) => s.terminate());
  await t.ctx.rooms!.close();
  server.close();
  await t.close();
});

/** A live client that keeps every message until a test asks for it. */
async function live(designId: string, token?: string) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  const inbox: any[] = [];
  let wake = () => {};
  socket.on('message', (data) => (inbox.push(JSON.parse(String(data))), wake()));
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('open', resolve));
  const next = async (type: string): Promise<any> => {
    for (const end = Date.now() + 3000; Date.now() < end; ) {
      const i = inbox.findIndex((m) => m.t === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise<void>((resolve) => ((wake = resolve), setTimeout(resolve, 100)));
    }
    throw new Error(`no ${type} message`);
  };
  const send = (message: object) => socket.send(JSON.stringify(message));
  send({ t: 'join', designId, token });
  let seq = 0;
  return { socket, inbox, next, send, ops: (ops: Op[]) => send({ t: 'ops', seq: ++seq, ops }) };
}

async function design() {
  const owner = await t.user('Owner');
  const res = await owner.post('/architectures').send({ title: 'Shared system', graph: graph(['a', 'b'], [['a', 'b']]) }).expect(201);
  return { owner, id: res.body.architecture.id as string };
}

describe('change ops', () => {
  it('turns one graph into another', () => {
    const from = graph(['a', 'b'], [['a', 'b']]) as Graph;
    const to: Graph = { ...from, nodes: [{ ...from.nodes[0]!, label: 'API', zone: 'zone-a' }, node('c') as any], edges: [] };
    expect(applyOps(from, diffOps(from, to))).toEqual(to);
  });
});

describe('permissions', () => {
  it('keeps a private design to the people who were invited', async () => {
    const { owner, id } = await design();
    const friend = await t.user('Friend');
    const stranger = await t.user('Stranger');
    await friend.get(`/architectures/${id}`).expect(404);

    await owner.post(`/architectures/${id}/members`).send({ email: friend.email, role: 'viewer' }).expect(201);
    const seen = await friend.get(`/architectures/${id}`).expect(200);
    expect(seen.body.architecture).toMatchObject({ role: 'viewer', readOnly: true });
    await friend.put(`/architectures/${id}/draft`).send({ graph: graph(['a']), baseRevision: 1 }).expect(403);
    await stranger.get(`/architectures/${id}`).expect(404);
    await t.guest.get(`/architectures/${id}`).expect(404);

    await owner.post(`/architectures/${id}/members`).send({ email: friend.email, role: 'editor' }).expect(201);
    await friend.put(`/architectures/${id}/draft`).send({ graph: graph(['a']), baseRevision: 1 }).expect(200);
    // Writing does not include managing.
    await friend.put(`/architectures/${id}`).send({ title: 'Mine now' }).expect(403);
    await friend.put(`/architectures/${id}/access`).send({ visibility: 'edit' }).expect(404);
    await friend.get(`/architectures/${id}/members`).expect(404);
    await friend.del(`/architectures/${id}`).expect(404);
    expect((await friend.get('/architectures/shared').expect(200)).body.architectures).toHaveLength(1);

    await owner.del(`/architectures/${id}/members/${friend.id}`).expect(204);
    await friend.get(`/architectures/${id}`).expect(404);
  });

  it('lets the link view or edit, but only for signed-in people', async () => {
    const { owner, id } = await design();
    const stranger = await t.user('Stranger');
    await owner.put(`/architectures/${id}/access`).send({ visibility: 'view' }).expect(200);
    await stranger.get(`/architectures/${id}`).expect(200);
    await t.guest.get(`/architectures/${id}`).expect(404);
    await t.guest.get(`/architectures/${id}/export`).expect(404);
    await t.guest.get(`/scenarios?architectureId=${id}`).expect(404);
    await stranger.post('/scenarios').send({ architectureId: id, title: 'x', ...scenarioConfig }).expect(404);

    await owner.put(`/architectures/${id}/access`).send({ visibility: 'edit' }).expect(200);
    await stranger.post('/scenarios').send({ architectureId: id, title: 'x', ...scenarioConfig }).expect(201);
    await t.guest.get(`/architectures/${id}`).expect(404);

    await owner.put(`/architectures/${id}/access`).send({ visibility: 'private' }).expect(200);
    await stranger.get(`/architectures/${id}`).expect(404);
  });

  it('will not invite an address without an account', async () => {
    const { owner, id } = await design();
    const res = await owner.post(`/architectures/${id}/members`).send({ email: 'nobody@example.com', role: 'editor' }).expect(404);
    expect(res.body.error.code).toBe('no_such_user');
  });
});

describe('live editing', () => {
  it('shares changes between people and saves them', async () => {
    const { owner, id } = await design();
    const friend = await t.user('Friend');
    await owner.post(`/architectures/${id}/members`).send({ email: friend.email, role: 'editor' }).expect(201);
    const a = await live(id, owner.token);
    await a.next('joined');
    const b = await live(id, friend.token);
    expect((await b.next('joined')).role).toBe('editor');

    a.ops([{ op: 'setNode', id: 'a', set: { label: 'Edge API' } }]);
    b.ops([{ op: 'setNode', id: 'a', set: { position: { x: 40, y: 80 } } }]);
    await b.next('ops');
    await a.next('ops');
    a.send({ t: 'save', id: 1 });
    await a.next('flushed');

    const saved = (await owner.get(`/architectures/${id}`)).body.architecture.graph.nodes[0];
    expect(saved).toMatchObject({ label: 'Edge API', position: { x: 40, y: 80 } });
  });

  it('refuses writes from viewers and drops people whose access is removed', async () => {
    const { owner, id } = await design();
    const friend = await t.user('Friend');
    await owner.post(`/architectures/${id}/members`).send({ email: friend.email, role: 'viewer' }).expect(201);
    const b = await live(id, friend.token);
    await b.next('joined');
    b.ops([{ op: 'removeNode', id: 'a' }]);
    expect((await b.next('sync')).graph.nodes).toHaveLength(2);

    await owner.del(`/architectures/${id}/members/${friend.id}`).expect(204);
    expect((await b.next('error')).code).toBe('no_access');
    const stranger = await live(id, (await t.user()).token);
    expect((await stranger.next('error')).code).toBe('no_access');
  });

  it('keeps both sides when the design is saved outside the room', async () => {
    const { owner, id } = await design();
    const a = await live(id, owner.token);
    await a.next('joined');
    await owner.put(`/architectures/${id}/draft`).send({ graph: graph(['a', 'b', 'c']), baseRevision: 1 }).expect(200);
    expect((await a.next('sync')).graph.nodes).toHaveLength(3);
    a.ops([{ op: 'addNode', node: node('d') as any }]);
    a.send({ t: 'save', id: 1 });
    await a.next('flushed');
    const nodes = (await owner.get(`/architectures/${id}`)).body.architecture.graph.nodes;
    expect(nodes.map((n: any) => n.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
