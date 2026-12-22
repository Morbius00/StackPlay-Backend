import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const send = (status: number, code: string, message: string, details?: unknown) =>
    void res.status(status).json({ error: { code, message, details } });

  if (err instanceof AppError) return send(err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) {
    const issues = err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message }));
    return send(400, 'validation_failed', issues[0] ? `${issues[0].path || 'body'}: ${issues[0].message}` : 'Invalid input', issues);
  }
  if (err?.type === 'entity.too.large') return send(413, 'payload_too_large', 'The request is too large.');
  if (err?.type === 'entity.parse.failed') return send(400, 'invalid_json', 'The request body is not valid JSON.');
  const pgCode = err?.code ?? err?.cause?.code;
  // Two requests racing for the same unique value.
  if (pgCode === '23505') return send(409, 'conflict', 'That item already exists. Please retry.');
  // A referenced item was removed while the request was running.
  if (pgCode === '23503') return send(409, 'conflict', 'A linked item changed. Please reload and retry.');
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) return send(err.status, 'bad_request', 'Bad request');

  if (req.log) req.log.error({ err }, 'unhandled error');
  else console.error(err);
  return send(500, 'internal_error', 'Something went wrong on the server.');
};
