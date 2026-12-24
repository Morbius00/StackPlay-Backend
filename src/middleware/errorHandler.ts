import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, isDatabaseDown } from '../lib/errors.js';

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // Part of the answer has left already, so all that can be done is to cut it off.
  if (res.headersSent) return next(err);
  const send = (status: number, code: string, message: string, details?: unknown) => {
    res.locals.failure = { code, message };
    res.status(status).json({ error: { code, message, details } });
  };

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

  // The reference ties what the person sees to the line in the log.
  const reference = randomUUID().slice(0, 8);
  if (req.log) req.log.error({ err, reference }, 'unhandled error');
  else console.error(reference, err);
  if (isDatabaseDown(err)) {
    res.setHeader('Retry-After', '5');
    return send(503, 'database_unavailable', 'We cannot reach the database right now. Please try again in a moment.', { reference });
  }
  return send(500, 'internal_error', `Something went wrong on our side. Please try again. (Reference: ${reference})`, { reference });
};
