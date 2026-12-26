import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn, boolean, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, serial, text,
  timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';
import type { Graph, NodeConfig } from '../shared/graph.js';
import type { OnboardingAnswers } from '../shared/onboarding.js';
import type { RunSummary } from '../shared/run.js';
import type { ScenarioConfig } from '../shared/scenario.js';

const id = () => uuid('id').primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time('created_at').notNull().defaultNow();
const updatedAt = () => time('updated_at').notNull().defaultNow();

export const architectureKind = pgEnum('architecture_kind', ['user', 'preset']);
export const versionSource = pgEnum('version_source', ['manual', 'autosave', 'pre_restore', 'fork']);
export const verdict = pgEnum('run_verdict', ['healthy', 'degraded', 'failed']);
export const messageRole = pgEnum('message_role', ['user', 'coach']);
export const memberRole = pgEnum('member_role', ['viewer', 'editor']);

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  avatarUrl: text('avatar_url'),
  /** null with onboardedAt set means the questions were skipped. */
  onboarding: jsonb('onboarding').$type<OnboardingAnswers>(),
  onboardedAt: time('onboarded_at'),
  deletionRequestedAt: time('deletion_requested_at'),
  createdAt: createdAt(),
});

/** Kept apart from users, so the picture is not read on every request. */
export const userAvatars = pgTable('user_avatars', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: text('data').notNull(),
});

/** Incidents a person has solved, keeping their best play of each. */
export const crisisSolves = pgTable(
  'crisis_solves',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    caseId: text('case_id').notNull(),
    score: integer('score').notNull(),
    seconds: integer('seconds').notNull(),
    solvedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.caseId] })],
);

/** One row per browser per day, for counting visitors. No address, name or page is kept. */
export const visits = pgTable(
  'visits',
  {
    day: date('day').notNull(),
    /** A random id the browser made up for itself. */
    visitorId: uuid('visitor_id').notNull(),
    /** Set once that browser was signed in that day. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [primaryKey({ columns: [t.day, t.visitorId] })],
);

export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: time('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

/** A link sent by email to set a new password. Only its hash is kept, and it works once. */
export const passwordResets = pgTable('password_resets', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: time('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('password_resets_user_idx').on(t.userId)]);

export const folders = pgTable('folders', {
  id: id(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id').references((): AnyPgColumn => folders.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  colorKey: text('color_key'),
  sortOrder: integer('sort_order').notNull().default(0),
  deletedAt: time('deleted_at'),
  /** Items trashed by one action share a batch, so they are restored together. */
  trashBatch: uuid('trash_batch'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('folders_owner_idx').on(t.ownerId), index('folders_parent_idx').on(t.parentId)]);

/**
 * A place that holds projects, with its own link. Every user has one personal
 * workspace, which is private. Team workspaces can have members.
 */
export const workspaces = pgTable('workspaces', {
  id: id(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isPersonal: boolean('is_personal').notNull().default(false),
  isPublic: boolean('is_public').notNull().default(false),
  publicCanEdit: boolean('public_can_edit').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('workspaces_owner_idx').on(t.ownerId), uniqueIndex('workspaces_personal_uq').on(t.ownerId).where(sql`${t.isPersonal}`)]);

export const workspaceMembers = pgTable('workspace_members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: memberRole('role').notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('workspace_members_user_idx').on(t.userId)]);

export const architectures = pgTable('architectures', {
  id: id(),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  folderId: uuid('folder_id').references(() => folders.id, { onDelete: 'set null' }),
  /** null means the owner's personal workspace, so deleting a team workspace loses nothing. */
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  kind: architectureKind('kind').notNull().default('user'),
  companySlug: text('company_slug'),
  /** Plain-language "Learn" notes for presets. */
  learnNotes: jsonb('learn_notes').$type<string[]>(),
  graph: jsonb('graph').$type<Graph>().notNull(),
  isPublic: boolean('is_public').notNull().default(false),
  /** Only meaningful while the design is public: any signed-in person may then edit. */
  publicCanEdit: boolean('public_can_edit').notNull().default(false),
  forkOf: uuid('fork_of').references((): AnyPgColumn => architectures.id, { onDelete: 'set null' }),
  /** Hash of the original graph at fork time, to tell the user the original changed. */
  forkSourceHash: text('fork_source_hash'),
  importHash: text('import_hash'),
  revision: integer('revision').notNull().default(1),
  isStarred: boolean('is_starred').notNull().default(false),
  lastOpenedAt: time('last_opened_at'),
  deletedAt: time('deleted_at'),
  trashBatch: uuid('trash_batch'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('architectures_owner_idx').on(t.ownerId),
  index('architectures_fork_idx').on(t.forkOf),
  index('architectures_folder_idx').on(t.folderId),
  index('architectures_workspace_idx').on(t.workspaceId),
  uniqueIndex('architectures_preset_slug_uq').on(t.companySlug).where(sql`${t.kind} = 'preset'`),
  uniqueIndex('architectures_import_uq').on(t.ownerId, t.importHash).where(sql`${t.importHash} is not null`),
]);

/** People the owner has invited. The owner is not listed here. */
export const architectureMembers = pgTable('architecture_members', {
  architectureId: uuid('architecture_id').notNull().references(() => architectures.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: memberRole('role').notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.architectureId, t.userId] }), index('members_user_idx').on(t.userId)]);

export const scenarios = pgTable('scenarios', {
  id: id(),
  architectureId: uuid('architecture_id').references(() => architectures.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  question: text('question').notNull().default(''),
  config: jsonb('config').$type<ScenarioConfig>().notNull(),
  isPreset: boolean('is_preset').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('scenarios_architecture_idx').on(t.architectureId)]);

export const nodeTypes = pgTable('node_types', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  iconKey: text('icon_key').notNull(),
  defaultConfig: jsonb('default_config').$type<NodeConfig>().notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const shareLinks = pgTable('share_links', {
  id: id(),
  architectureId: uuid('architecture_id').notNull().unique().references(() => architectures.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull().unique(),
  createdAt: createdAt(),
});

export const architectureVersions = pgTable('architecture_versions', {
  id: id(),
  architectureId: uuid('architecture_id').notNull().references(() => architectures.id, { onDelete: 'cascade' }),
  versionNumber: integer('version_number').notNull(),
  graph: jsonb('graph').$type<Graph>().notNull(),
  graphHash: text('graph_hash').notNull(),
  label: text('label'),
  source: versionSource('source').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('versions_number_uq').on(t.architectureId, t.versionNumber), index('versions_author_idx').on(t.createdBy)]);

export const simulationRuns = pgTable('simulation_runs', {
  id: id(),
  architectureId: uuid('architecture_id').notNull().references(() => architectures.id, { onDelete: 'cascade' }),
  versionId: uuid('version_id').notNull().references(() => architectureVersions.id, { onDelete: 'cascade' }),
  scenarioId: uuid('scenario_id').references(() => scenarios.id, { onDelete: 'set null' }),
  scenarioConfig: jsonb('scenario_config').$type<ScenarioConfig>().notNull(),
  summary: jsonb('summary').$type<RunSummary>().notNull(),
  verdict: verdict('verdict').notNull(),
  durationSeconds: integer('duration_seconds').notNull(),
  isPinned: boolean('is_pinned').notNull().default(false),
  seq: serial('seq').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('runs_architecture_seq_idx').on(t.architectureId, t.seq),
  index('runs_version_idx').on(t.versionId),
  index('runs_scenario_idx').on(t.scenarioId),
]);

export const coachThreads = pgTable('coach_threads', {
  id: id(),
  architectureId: uuid('architecture_id').notNull().references(() => architectures.id, { onDelete: 'cascade' }),
  runId: uuid('run_id').references(() => simulationRuns.id, { onDelete: 'set null' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  /** The compact run summary, re-sent with follow-up questions. */
  context: jsonb('context').$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('threads_architecture_idx').on(t.architectureId),
  index('threads_user_idx').on(t.userId),
  index('threads_run_idx').on(t.runId),
]);

export const coachMessages = pgTable('coach_messages', {
  id: id(),
  threadId: uuid('thread_id').notNull().references(() => coachThreads.id, { onDelete: 'cascade' }),
  role: messageRole('role').notNull(),
  content: text('content').notNull(),
  summaryHash: text('summary_hash'),
  seq: serial('seq').notNull(),
  createdAt: createdAt(),
}, (t) => [index('messages_thread_seq_idx').on(t.threadId, t.seq), index('messages_hash_idx').on(t.summaryHash)]);
