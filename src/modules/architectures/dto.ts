import type { Architecture, Role } from './access.js';

/** A tiny copy of the canvas, enough to draw a thumbnail on the workspace screen. */
const thumbnail = (a: Architecture) => ({
  nodes: a.graph.nodes.map((n) => ({ id: n.id, kind: n.kind, x: n.position.x, y: n.position.y })),
  edges: a.graph.edges.map((e) => ({ source: e.source, target: e.target })),
});

export const listDto = (a: Architecture, lastVerdict: string | null = null) => ({
  id: a.id, title: a.title, description: a.description, workspaceId: a.workspaceId, folderId: a.folderId, isStarred: a.isStarred,
  isPublic: a.isPublic, publicCanEdit: a.publicCanEdit, revision: a.revision, lastOpenedAt: a.lastOpenedAt, updatedAt: a.updatedAt,
  createdAt: a.createdAt, lastVerdict, thumbnail: thumbnail(a),
});

export const ownerDto = (a: Architecture, originalChanged = false) => ({
  id: a.id, kind: a.kind, title: a.title, description: a.description, workspaceId: a.workspaceId, folderId: a.folderId, graph: a.graph,
  revision: a.revision, isStarred: a.isStarred, isPublic: a.isPublic, publicCanEdit: a.publicCanEdit, forkOf: a.forkOf, originalChanged,
  role: 'owner' as const,
  lastOpenedAt: a.lastOpenedAt, createdAt: a.createdAt, updatedAt: a.updatedAt,
});

/** What other people see: no folder, revision, or account details. */
export const publicDto = (a: Architecture, ownerName: string | null) => ({
  id: a.id, kind: a.kind, title: a.title, description: a.description, graph: a.graph,
  sharedBy: ownerName, updatedAt: a.updatedAt, readOnly: true as const,
});

/** What someone who is not the owner sees: no folder, star or account details. */
export const memberDto = (a: Architecture, ownerName: string | null, role: Role, team: Role | null = null) => ({
  // The workspace is named only to people who can open it.
  ...publicDto(a, ownerName), workspaceId: team ? a.workspaceId : null, canRename: team === 'editor', role, readOnly: role === 'viewer', revision: a.revision, isPublic: a.isPublic,
});
