import 'dotenv/config';
import { pino } from 'pino';
import { ZodError } from 'zod';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import type { Context } from './context.js';
import { openDatabase } from './db/client.js';
import { seed } from './db/seed.js';
import { runCleanup } from './jobs/cleanup.js';
import { explainStartup } from './lib/errors.js';
import { openKv } from './lib/kv.js';
import { CATALOG_CACHE_KEYS } from './modules/catalog/routes.js';
import { createProvider } from './modules/coach/provider.js';
import { createMailer, explainMailError } from './modules/contact/mailer.js';

const logger = pino(
  (process.env.NODE_ENV ?? 'development') === 'development' && process.stdout.isTTY
    ? { transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname,req,res,reqId,responseTime', translateTime: 'SYS:HH:MM:ss' } } }
    : {},
);

/** A setting or service that is wrong at startup ends the process with one clear line. */
async function start() {
  const env = loadEnv();
  const database = await openDatabase(env.DATABASE_URL);
  await database.migrate();
  await seed(database.db);
  const kv = await openKv(env.REDIS_URL, (m) => logger.warn(m));
  for (const key of CATALOG_CACHE_KEYS) await kv.del(key);
  return { env, database, kv };
}

const { env, database, kv } = await start().catch((err) => {
  const reason =
    err instanceof ZodError ? `Check .env: ${err.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}` : explainStartup(err);
  console.error(`\nStackplay could not start.\n${reason}\n`);
  if (process.env.DEBUG) console.error(err);
  process.exit(1);
});

// A stray rejected promise is logged, not fatal. A thrown error leaves the process unsafe, so it restarts.
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception');
  process.exit(1);
});

const ctx: Context = { env, db: database.db, kv, ai: createProvider(env), mailer: createMailer(env), log: logger };
const app = createApp(ctx, logger);
const server = app.listen(env.PORT, (error) => {
  // The error handler below reports why it could not listen.
  if (error) return;
  logger.info(`Stackplay API on http://localhost:${env.PORT}`);
  logger.info(env.DATABASE_URL ? 'Database: PostgreSQL' : 'Database: embedded (./.data/pglite)');
  logger.info(env.AI_API_KEY ? `AI coach: ${env.AI_PROVIDER}` : 'AI coach: off (rule-based answers only)');
  const mailer = ctx.mailer;
  if (!mailer) logger.info('Contact form: off (set CONTACT_TO with RESEND_API_KEY, or with the SMTP settings)');
  else if (!mailer.verify) logger.info(`Contact form: on, through ${mailer.via}`);
  else
    mailer.verify().then(
      () => logger.info(`Contact form: on, through ${mailer.via}`),
      (err) => logger.warn(`Contact form: ${explainMailError(err)}`),
    );
  if (mailer?.via.startsWith('Resend') && !env.CONTACT_FROM) logger.warn('Email: without a domain Resend delivers only to you, so other people get no password reset. Set BREVO_API_KEY.');
  if (mailer?.verify && process.env.RENDER) logger.warn("Contact form: Render's free plan blocks SMTP. Set RESEND_API_KEY.");
});
ctx.rooms!.attach(server);
server.on('error', (err) => {
  const taken = (err as NodeJS.ErrnoException).code === 'EADDRINUSE';
  logger.error(taken ? `Port ${env.PORT} is already in use. Stop the other copy of the server, or set PORT in .env.` : { err }, taken ? undefined : 'could not start the server');
  process.exit(1);
});

const clean = () => runCleanup(database.db).catch((err) => logger.error({ err }, 'cleanup failed'));
void clean();
const timer = setInterval(clean, 6 * 60 * 60 * 1000);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    // Open sockets would keep the server from closing, and unsaved edits are written first.
    await ctx.rooms!.close();
    server.close(async () => {
      await kv.close();
      await database.close();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
