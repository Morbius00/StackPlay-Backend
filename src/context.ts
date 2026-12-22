import type { Env } from './config/env.js';
import type { Db } from './db/client.js';
import type { Kv } from './lib/kv.js';
import type { AiProvider } from './modules/coach/provider.js';

/** Everything a module needs, passed in so tests can swap any part. */
export interface Context {
  env: Env;
  db: Db;
  kv: Kv;
  /** null when no AI key is configured. */
  ai: AiProvider | null;
}
