import type { Logger } from 'pino';
import type { Env } from './config/env.js';
import type { Db } from './db/client.js';
import type { Kv } from './lib/kv.js';
import type { AiProvider } from './modules/coach/provider.js';
import type { Mailer } from './modules/contact/mailer.js';
import type { Rooms } from './modules/realtime/rooms.js';

/** Everything a module needs, passed in so tests can swap any part. */
export interface Context {
  env: Env;
  db: Db;
  kv: Kv;
  /** null when no AI key is configured. */
  ai: AiProvider | null;
  /** null when no mail account is configured. */
  mailer: Mailer | null;
  /** Live editing sessions. Set by createApp. */
  rooms?: Rooms;
  /** Absent in tests, which stay quiet. */
  log?: Logger;
}
