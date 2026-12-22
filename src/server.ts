import 'dotenv/config';
import { pino } from 'pino';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { openDatabase } from './db/client.js';
import { seed } from './db/seed.js';
import { runCleanup } from './jobs/cleanup.js';
import { openKv } from './lib/kv.js';
import { CATALOG_CACHE_KEYS } from './modules/catalog/routes.js';
import { createProvider } from './modules/coach/provider.js';

const env = loadEnv();
const logger = pino(
  env.NODE_ENV === 'development' && process.stdout.isTTY ? { transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname,req,res' } } } : {},
);

const database = await openDatabase(env.DATABASE_URL);
await database.migrate();
await seed(database.db);
const kv = await openKv(env.REDIS_URL, (m) => logger.warn(m));
for (const key of CATALOG_CACHE_KEYS) await kv.del(key);

const app = createApp({ env, db: database.db, kv, ai: createProvider(env) }, logger);
const server = app.listen(env.PORT, () => {
  logger.info(`Stackplay API on http://localhost:${env.PORT}`);
  logger.info(env.DATABASE_URL ? 'Database: PostgreSQL' : 'Database: embedded (./.data/pglite)');
  logger.info(env.AI_API_KEY ? `AI coach: ${env.AI_PROVIDER}` : 'AI coach: off (rule-based answers only)');
});
server.on('error', (err) => {
  logger.error({ err }, 'could not start the server');
  process.exit(1);
});

const clean = () => runCleanup(database.db).catch((err) => logger.error({ err }, 'cleanup failed'));
void clean();
const timer = setInterval(clean, 6 * 60 * 60 * 1000);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    server.close(async () => {
      await kv.close();
      await database.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
