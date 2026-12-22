import type { Request } from 'express';
import { z } from 'zod';
import { notFound } from './errors.js';

/** A malformed id can never match a row, so it is simply "not found". */
export function idParam(req: Request, name = 'id'): string {
  const parsed = z.uuid().safeParse(req.params[name]);
  if (!parsed.success) throw notFound();
  return parsed.data;
}

/** JSON bodies must be objects; a missing body counts as empty. */
export const bodyOf = <S extends z.ZodType>(req: Request, schema: S): z.output<S> => schema.parse(req.body ?? {});
