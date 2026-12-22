import cors from 'cors';
import { sql } from 'drizzle-orm';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { LIMITS } from './config/limits.js';
import type { Context } from './context.js';
import { AppError } from './lib/errors.js';
import { loadUser } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { rateLimit } from './middleware/rateLimit.js';
import { architectureRoutes } from './modules/architectures/routes.js';
import { transferRoutes } from './modules/architectures/transfer.js';
import { authRoutes } from './modules/auth/routes.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { coachRoutes } from './modules/coach/routes.js';
import { folderRoutes } from './modules/folders/routes.js';
import { historyRoutes } from './modules/history/routes.js';
import { scenarioRoutes } from './modules/scenarios/routes.js';
import { shareRoutes } from './modules/sharing/routes.js';
import { trashRoutes } from './modules/trash/routes.js';

export function createApp(ctx: Context, logger?: Logger): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.env.TRUST_PROXY);

  if (logger) {
    app.use(
      pinoHttp({
        logger,
        // Method, path and status only: no headers, tokens or bodies in the logs.
        serializers: {
          req: (req) => ({ method: req.method, url: req.url }),
          res: (res) => ({ status: res.statusCode }),
        },
        autoLogging: { ignore: (req) => req.url?.endsWith('/health') ?? false },
      }),
    );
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
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'database_unavailable' });
    }
  };
  app.get(['/health', '/api/v1/health'], health);

  const api = Router();
  api.use(rateLimit(ctx, 'global', LIMITS.rate.global));
  // These two routes accept different body sizes, so they parse their own.
  const ownParser = /^\/(architectures\/import|coach\/(analyze|threads(\/[^/]+\/messages)?))\/?$/i;
  const json = express.json({ limit: LIMITS.body.default });
  api.use((req, res, next) => (req.method === 'POST' && ownParser.test(req.path) ? next() : json(req, res, next)));
  api.use(loadUser(ctx));

  api.use('/auth', authRoutes(ctx));
  api.use(catalogRoutes(ctx));
  api.use('/architectures', transferRoutes(ctx));
  api.use(historyRoutes(ctx));
  api.use(coachRoutes(ctx));
  api.use('/architectures', architectureRoutes(ctx));
  api.use('/folders', folderRoutes(ctx));
  api.use('/trash', trashRoutes(ctx));
  api.use('/scenarios', scenarioRoutes(ctx));
  api.use('/s', shareRoutes(ctx));

  app.use('/api/v1', api);
  app.use(() => {
    throw new AppError(404, 'not_found', 'No such route');
  });
  app.use(errorHandler);
  return app;
}
