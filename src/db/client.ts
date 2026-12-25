import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface Database {
  db: Db;
  migrate: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * With a connection string: real PostgreSQL (Neon, Supabase, local).
 * Without one: PGlite, an embedded Postgres. `memory://` is used by tests.
 */
export async function openDatabase(url: string, pgliteDir = './.data/pglite'): Promise<Database> {
  if (url) {
    const { default: pg } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    // Supabase's session pooler allows 15, and during a deploy the old and new server both hold some.
    // Without a limit, a request waits for ever when the database cannot be reached.
    // Opening a connection takes several round trips, so keep them well past the default 10 seconds.
    const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 15 * 60_000, keepAlive: true });
    // Neon closes idle connections; without a listener that would crash the process.
    pool.on('error', (err) => console.error('database pool error', err.message));
    const db = drizzle(pool, { schema });
    return { db: db as unknown as Db, migrate: () => migrate(db, { migrationsFolder }), close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  if (pgliteDir !== 'memory://') mkdirSync(pgliteDir, { recursive: true });
  const client = new PGlite(pgliteDir === 'memory://' ? undefined : pgliteDir);
  const db = drizzle(client, { schema });
  return { db: db as unknown as Db, migrate: () => migrate(db, { migrationsFolder }), close: () => client.close() };
}
