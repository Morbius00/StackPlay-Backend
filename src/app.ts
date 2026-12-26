import { readFileSync } from 'node:fs';
import cors from 'cors';
import { sql } from 'drizzle-orm';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { LIMITS } from './config/limits.js';
import { RENDER_PROXIES } from './config/proxy.js';
import type { Context } from './context.js';
import { AppError } from './lib/errors.js';
import { requestLog } from './lib/requestLog.js';
import { loadUser } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import { architectureRoutes } from './modules/architectures/routes.js';
import { transferRoutes } from './modules/architectures/transfer.js';
import { avatarRoutes } from './modules/auth/avatar.js';
import { authRoutes } from './modules/auth/routes.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { coachRoutes } from './modules/coach/routes.js';
import { contactRoutes } from './modules/contact/routes.js';
import { crisisRoutes } from './modules/crisis/routes.js';
import { folderRoutes } from './modules/folders/routes.js';
import { historyRoutes } from './modules/history/routes.js';
import { createRooms } from './modules/realtime/rooms.js';
import { scenarioRoutes } from './modules/scenarios/routes.js';
import { shareRoutes } from './modules/sharing/routes.js';
import { trashRoutes } from './modules/trash/routes.js';
import { visitRoutes } from './modules/visits/routes.js';
import { workspaceRoutes } from './modules/workspaces/routes.js';

// Read from the package file, which sits one level above both src and dist.
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export function createApp(ctx: Context, logger?: Logger): Express {
  ctx.rooms ??= createRooms(ctx);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.env.TRUST_PROXY === 'render' ? RENDER_PROXIES : ctx.env.TRUST_PROXY);

  if (logger) {
    ctx.log ??= logger;
    app.use(requestLog(logger));
  }
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: ctx.env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      exposedHeaders: ['Retry-After', 'Content-Disposition'],
      maxAge: 86_400,
    }),
  );

  const health = async (_req: express.Request, res: express.Response) => {
    try {
      await ctx.db.execute(sql`select 1`);
      res.json({ status: 'ok', version });
    } catch {
      res.status(503).json({ status: 'database_unavailable' });
    }
  };
  app.get(['/health', '/api/v1/health'], health);

  const api = Router();
  api.use(rateLimit(ctx, 'global', LIMITS.rate.global));
  // These two routes accept different body sizes, so they parse their own.
  const ownParser = /^\/(architectures\/import|coach\/(analyze|build|threads(\/[^/]+\/messages)?))\/?$/i;
  const json = express.json({ limit: LIMITS.body.default });
  api.use((req, res, next) => (req.method === 'POST' && ownParser.test(req.path) ? next() : json(req, res, next)));
  api.use(loadUser(ctx));

  api.use('/auth', authRoutes(ctx));
  api.use('/avatars', avatarRoutes(ctx));
  api.use(catalogRoutes(ctx));
  api.use(visitRoutes(ctx));
  api.use('/architectures', transferRoutes(ctx));
  api.use(historyRoutes(ctx));
  api.use(coachRoutes(ctx));
  api.use('/architectures', architectureRoutes(ctx));
  api.use('/folders', folderRoutes(ctx));
  api.use('/workspaces', workspaceRoutes(ctx));
  api.use('/trash', trashRoutes(ctx));
  api.use('/scenarios', scenarioRoutes(ctx));
  api.use('/s', shareRoutes(ctx));
  api.use('/contact', contactRoutes(ctx));
  api.use('/crisis', crisisRoutes(ctx));

  app.use('/api/v1', api);
  app.use(() => {
    throw new AppError(404, 'not_found', 'No such route');
  });
  app.use(errorHandler);
  return app;
}
