/**
 * Live editing. One room per open design holds the latest graph in memory,
 * applies everyone's ops in arrival order, and saves it shortly afterwards.
 * Rooms live in this process, so run a single API instance.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { and, eq, gt } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { LIMITS } from '../../config/limits.js';
import type { Context } from '../../context.js';
import { architectures, sessions, users } from '../../db/schema.js';
import { hashToken } from '../../lib/crypto.js';
import { graphSchema, type Graph } from '../../shared/graph.js';
import { applyOps, diffOps, opsSchema, same, type Op } from '../../shared/ops.js';
import { scenarioConfigSchema } from '../../shared/scenario.js';
import { roleOf, type Role } from '../architectures/access.js';
import { maybeAutosave } from '../history/service.js';

export const LIVE_PATH = '/api/v1/live';

const messageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('join'), designId: z.uuid(), token: z.string().min(1).max(200) }),
  z.object({ t: z.literal('ops'), seq: z.number().int().min(0), ops: opsSchema }),
  z.object({ t: z.literal('save'), id: z.number().int().min(0) }),
  z.object({ t: z.literal('cursor'), at: z.object({ x: z.number().finite(), y: z.number().finite() }).nullable() }),
  z.object({ t: z.literal('select'), ids: z.array(z.string().max(64)).max(LIMITS.graph.maxNodes) }),
  z.object({ t: z.literal('run'), title: z.string().max(100), config: scenarioConfigSchema }),
]);

interface Peer {
  id: string;
  socket: WebSocket;
  token: string;
  userId: string;
  name: string;
  role: Role;
  selected: string[];
  cursor: { x: number; y: number } | null;
}

interface Room {
  id: string;
  graph: Graph;
  revision: number;
  peers: Set<Peer>;
  /** Applied here but not yet in the database. */
  unsaved: Op[];
  editor?: string;
  timer?: ReturnType<typeof setTimeout>;
  /** Database work for one room runs one step at a time. */
  queue: Promise<unknown>;
}

const valid = (graph: Graph) => graphSchema.safeParse(graph);

export function createRooms(ctx: Context) {
  const rooms = new Map<string, Room>();
  const opening = new Map<string, Promise<Room | null>>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.live.maxMessageBytes });
  let peerCount = 0;

  const send = (peer: Peer, message: object) => {
    if (peer.socket.readyState === WebSocket.OPEN) peer.socket.send(JSON.stringify(message));
  };
  const broadcast = (room: Room, message: object, except?: Peer) => {
    for (const peer of room.peers) if (peer !== except) send(peer, message);
  };
  const presence = (p: Peer) => ({ id: p.id, userId: p.userId, name: p.name, role: p.role, selected: p.selected, cursor: p.cursor });
  const announce = (room: Room) => {
    for (const peer of room.peers) send(peer, { t: 'peers', peers: [...room.peers].filter((p) => p !== peer).map(presence) });
  };

  const serial = <T>(room: Room, work: () => Promise<T>): Promise<T> => {
    const next = room.queue.then(work);
    room.queue = next.catch(() => {});
    return next;
  };

  /**
   * Writes unsaved ops. If something else changed the row meanwhile (a restore,
   * a REST save), that version wins and our ops are applied on top of it.
   */
  function save(room: Room): Promise<void> {
    clearTimeout(room.timer);
    room.timer = undefined;
    return serial(room, async () => {
      const ops = room.unsaved.splice(0);
      try {
        const result = await ctx.db.transaction(async (tx) => {
          const [row] = await tx.select().from(architectures).where(eq(architectures.id, room.id)).for('no key update');
          if (!row || row.deletedAt) return null;
          const external = row.revision !== room.revision;
          if (!ops.length) return { external, graph: external ? row.graph : room.graph, revision: row.revision };
          let graph = external ? applyOps(row.graph, ops) : room.graph;
          if (!valid(graph).success) graph = row.graph;
          if (same(graph, row.graph)) return { external, graph, revision: row.revision };
          const revision = row.revision + 1;
          await tx.update(architectures).set({ graph, revision, updatedAt: new Date() }).where(eq(architectures.id, room.id));
          ctx.log?.info(`live: saved design ${room.id.slice(0, 8)} (revision ${revision})`);
          if (room.editor) await maybeAutosave(tx, row, graph, room.editor);
          return { external, graph, revision };
        });
        if (!result) return evict(room, 'gone', 'This design was deleted.');
        room.revision = result.revision;
        if (result.external) {
          room.graph = applyOps(result.graph, room.unsaved);
          broadcast(room, { t: 'sync', graph: room.graph });
        }
        if (!room.unsaved.length) broadcast(room, { t: 'saved', revision: room.revision });
      } catch (error) {
        room.unsaved.unshift(...ops);
        broadcast(room, { t: 'save_failed' });
        schedule(room, 5000);
        throw error;
      }
    });
  }

  function schedule(room: Room, delay: number = LIMITS.live.saveAfterMs) {
    room.timer ??= setTimeout(() => void save(room).catch((e) => ctx.log?.error(`live save failed: ${e.message}`)), delay);
  }

  function evict(room: Room, code: string, message: string) {
    for (const peer of room.peers) kick(peer, code, message);
    clearTimeout(room.timer);
    rooms.delete(room.id);
  }

  function kick(peer: Peer, code: string, message: string) {
    send(peer, { t: 'error', code, message });
    peer.socket.close(1008, code);
  }

  async function identify(token: string) {
    const [row] = await ctx.db
      .select({ id: users.id, name: users.displayName })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, hashToken(token, ctx.env.AUTH_SECRET)), gt(sessions.expiresAt, new Date())));
    return row ? { userId: row.id as string, name: row.name } : null;
  }

  async function open(id: string): Promise<Room | null> {
    const existing = rooms.get(id);
    if (existing) return existing;
    let pending = opening.get(id);
    if (!pending) {
      pending = ctx.db
        .select()
        .from(architectures)
        .where(eq(architectures.id, id))
        .then(([row]) => {
          if (!row) return null;
          const room: Room = { id, graph: row.graph, revision: row.revision, peers: new Set(), unsaved: [], queue: Promise.resolve() };
          rooms.set(id, room);
          return room;
        })
        .finally(() => opening.delete(id));
      opening.set(id, pending);
    }
    return pending;
  }

  /** Looks again at who may be here: access changes must take effect on open sockets. */
  async function recheck(room: Room) {
    const [row] = await ctx.db.select().from(architectures).where(eq(architectures.id, room.id));
    let changed = false;
    for (const peer of room.peers) {
      const who = await identify(peer.token);
      const role = who && (await roleOf(ctx.db, row, who.userId));
      if (!role) kick(peer, 'no_access', 'You no longer have access to this design.');
      else if (role !== peer.role) {
        peer.role = role;
        send(peer, { t: 'role', role });
        changed = true;
      }
    }
    if (changed) announce(room);
  }

  async function join(socket: WebSocket, designId: string, token: string): Promise<{ room: Room; peer: Peer } | null> {
    const refuse = (code: string, message: string) => {
      socket.send(JSON.stringify({ t: 'error', code, message }));
      socket.close(1008, code);
      return null;
    };
    const who = await identify(token);
    if (!who) return refuse('unauthorized', 'Your session has expired. Please sign in again.');
    const [row] = await ctx.db.select().from(architectures).where(eq(architectures.id, designId));
    const role = row?.kind === 'preset' ? null : await roleOf(ctx.db, row, who.userId);
    if (!role) return refuse('no_access', 'You do not have access to this design.');
    const room = await open(designId);
    if (!room) return refuse('gone', 'This design was deleted.');
    if (room.peers.size >= LIMITS.live.peersPerRoom) return refuse('room_full', 'Too many people have this design open.');
    // Someone may have saved over REST while nobody was editing live.
    await save(room);
    if (socket.readyState !== WebSocket.OPEN) return null;
    const peer: Peer = { id: `p${++peerCount}`, socket, token, userId: who.userId, name: who.name, role, selected: [], cursor: null };
    rooms.set(designId, room);
    room.peers.add(peer);
    send(peer, { t: 'joined', graph: room.graph, revision: room.revision, role });
    announce(room);
    ctx.log?.info(`live: user ${who.userId.slice(0, 8)} joined design ${designId.slice(0, 8)} as ${role} (${room.peers.size} here)`);
    return { room, peer };
  }

  function edit(room: Room, peer: Peer, seq: number, ops: Op[]) {
    if (peer.role === 'viewer') {
      send(peer, { t: 'ack', seq });
      return send(peer, { t: 'sync', graph: room.graph });
    }
    const wanted = applyOps(room.graph, ops);
    const parsed = valid(wanted);
    const next = parsed.success ? parsed.data : room.graph;
    const changes = diffOps(room.graph, next);
    send(peer, { t: 'ack', seq });
    // Something was refused or cleaned up, so the sender's canvas differs from ours.
    if (!same(next, wanted)) send(peer, { t: 'sync', graph: next });
    if (!changes.length) {
      if (!room.unsaved.length) send(peer, { t: 'saved', revision: room.revision });
      return;
    }
    room.graph = next;
    room.unsaved.push(...changes);
    room.editor = peer.userId;
    broadcast(room, { t: 'ops', ops: changes }, peer);
    schedule(room);
  }

  async function leave(room: Room, peer: Peer) {
    if (!room.peers.delete(peer)) return;
    ctx.log?.info(`live: user ${peer.userId.slice(0, 8)} left design ${room.id.slice(0, 8)} (${room.peers.size} here)`);
    announce(room);
    if (room.peers.size) return;
    await save(room);
    if (!room.peers.size && !room.unsaved.length && rooms.get(room.id) === room) rooms.delete(room.id);
  }

  wss.on('connection', (socket: WebSocket) => {
    let joined: { room: Room; peer: Peer } | null = null;
    let joining = false;
    let second = 0;
    let inSecond = 0;
    const impatient = setTimeout(() => !joined && socket.close(1008, 'join_timeout'), LIMITS.live.joinTimeoutMs);

    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(impatient);
      if (joined) void leave(joined.room, joined.peer).catch((e) => ctx.log?.error(`live leave failed: ${e.message}`));
    });
    socket.on('message', (data) => {
      const now = Math.floor(Date.now() / 1000);
      if (now !== second) [second, inSecond] = [now, 0];
      if (++inSecond > LIMITS.live.messagesPerSecond) return socket.close(1008, 'too_fast');
      let message: z.infer<typeof messageSchema>;
      try {
        message = messageSchema.parse(JSON.parse(String(data)));
      } catch {
        return socket.close(1008, 'bad_message');
      }
      if (message.t === 'join') {
        if (joining) return;
        joining = true;
        join(socket, message.designId, message.token)
          .then((result) => {
            joined = result;
            if (result && socket.readyState !== WebSocket.OPEN) void leave(result.room, result.peer);
          })
          .catch((e) => {
            ctx.log?.error(`live join failed: ${e.message}`);
            socket.close(1011);
          });
        return;
      }
      if (!joined) return;
      const { room, peer } = joined;
      // A throw inside an event handler would take the whole server down.
      try {
        handle(room, peer, message);
      } catch (e) {
        ctx.log?.error({ err: e }, 'live message failed');
        socket.close(1011);
      }
    });
  });

  function handle(room: Room, peer: Peer, message: Exclude<z.infer<typeof messageSchema>, { t: 'join' }>) {
    if (message.t === 'ops') edit(room, peer, message.seq, message.ops);
    else if (message.t === 'save') {
      const { id } = message;
      save(room).then(() => send(peer, { t: 'flushed', id, revision: room.revision }), () => {});
    } else if (message.t === 'cursor') {
      peer.cursor = message.at;
      broadcast(room, { t: 'cursor', id: peer.id, at: message.at }, peer);
    } else if (message.t === 'select') {
      peer.selected = message.ids;
      broadcast(room, { t: 'select', id: peer.id, ids: message.ids }, peer);
    } else if (peer.role !== 'viewer') {
      broadcast(room, { t: 'run', by: peer.name, title: message.title, config: message.config }, peer);
    }
  }

  const allowed = ctx.env.CORS_ORIGIN.split(',').map((o) => o.trim());
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = URL.parse(req.url ?? '/', 'http://localhost');
    const origin = req.headers.origin;
    // Browsers always send Origin. A matching Host covers the Vite dev proxy.
    const sameHost = !!origin && URL.canParse(origin) && new URL(origin).host === req.headers.host;
    if (url?.pathname !== LIVE_PATH || (origin && !sameHost && !allowed.includes(origin))) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };

  const sweep = setInterval(() => {
    for (const room of rooms.values()) void recheck(room).catch((e) => ctx.log?.error(`live access check failed: ${e.message}`));
    for (const socket of wss.clients) socket.ping();
  }, LIMITS.live.recheckAccessMs);
  sweep.unref();

  return {
    attach: (server: Server) => void server.on('upgrade', upgrade),
    /** Call after anything outside the room changes a design or who may see it. */
    refresh(id: string) {
      const room = rooms.get(id);
      if (!room) return;
      void save(room)
        .then(() => recheck(room))
        .catch((e) => ctx.log?.error(`live refresh failed: ${e.message}`));
    },
    scenariosChanged(id: string) {
      const room = rooms.get(id);
      if (room) broadcast(room, { t: 'scenarios' });
    },
    async close() {
      clearInterval(sweep);
      await Promise.allSettled([...rooms.values()].map(save));
      for (const socket of wss.clients) socket.close(1001, 'restarting');
      wss.close();
      rooms.clear();
    },
  };
}
export type Rooms = ReturnType<typeof createRooms>;
