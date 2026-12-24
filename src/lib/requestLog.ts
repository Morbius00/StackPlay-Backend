import type { IncomingMessage, ServerResponse } from 'node:http';
import { pinoHttp, startTime } from 'pino-http';
import type { Logger } from 'pino';

type Req = IncomingMessage & { originalUrl?: string; user?: { id: string } };
type Res = ServerResponse & { locals?: { failure?: { code: string; message: string } } };

/** The path only. A share link's slug grants access, so it is never written down. */
const pathOf = (req: Req) => (req.originalUrl ?? req.url ?? '').split('?')[0]!.replace(/(\/api\/v1\/s\/)[^/]+/, '$1***');

function line(req: Req, res: Res, ms: number) {
  const took = ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
  const who = req.user ? `user ${req.user.id.slice(0, 8)}` : 'guest';
  const failure = res.locals?.failure;
  return `${req.method} ${pathOf(req)} -> ${res.statusCode} (${took}, ${who})${failure ? ` ${failure.code}: ${failure.message}` : ''}`;
}

/** One line for each API call. No headers, tokens, emails or bodies. */
export const requestLog = (logger: Logger) =>
  pinoHttp({
    logger,
    serializers: { req: (req) => ({ method: req.method }), res: (res) => ({ status: res.statusCode }) },
    autoLogging: { ignore: (req) => req.method === 'OPTIONS' || !!req.url?.endsWith('/health') },
    customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    customSuccessMessage: (req, res, ms) => line(req, res, ms),
    customErrorMessage: (req, res) => line(req, res, Date.now() - ((res as any)[startTime] ?? Date.now())),
    // The error handler has already logged the cause with its stack.
    customErrorObject: (_req, _res, _error, value) => ({ responseTime: value.responseTime }),
  });
