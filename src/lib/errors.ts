export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in') => new AppError(401, 'unauthorized', message);
export const notFound = (what = 'Item') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const limitReached = (message: string) => new AppError(422, 'limit_reached', message);

const UNREACHABLE = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH',
  // PostgreSQL: shutting down, starting up, or out of connections.
  '57P01', '57P02', '57P03', '53300', '08000', '08003', '08006',
]);

/** The error and everything that caused it. Drivers wrap the useful part. */
function chain(error: unknown): { code?: string; message?: string }[] {
  const all: { code?: string; message?: string }[] = [];
  for (let e = error as any; e && all.length < 5; e = e.cause) all.push(e);
  return all;
}

export const isDatabaseDown = (error: unknown) =>
  chain(error).some((e) => (e.code && UNREACHABLE.has(e.code)) || /connection terminated|timeout exceeded when trying to connect/i.test(e.message ?? ''));

/** What to tell whoever is starting the server, instead of a stack trace. */
export function explainStartup(error: unknown): string {
  const all = chain(error);
  const root = all.at(-1) as { code?: string; message?: string; hostname?: string; path?: string } | undefined;
  const text = root?.message ?? String(error);
  if (root?.code === 'ENOENT' && root.path) return `A file named in your settings is missing: ${root.path}. If it is the database certificate, check sslrootcert in DATABASE_URL.`;
  if (root?.code === 'ENOTFOUND') return `The host "${root.hostname}" could not be found. Check DATABASE_URL in .env and your network or DNS.`;
  if (root?.code === '28P01' || /password authentication failed|tenant or user not found/i.test(text)) return 'The database refused the sign-in. Check the user name and password in DATABASE_URL.';
  if (/certificate/i.test(text)) return `The database certificate could not be verified (${text}). Check sslmode and sslrootcert in DATABASE_URL.`;
  if (isDatabaseDown(error)) return `The database could not be reached (${root?.code ?? text}). Check that it is running and not paused, and that your network allows the connection.`;
  if (root?.code === 'ERR_INVALID_URL') return 'DATABASE_URL or REDIS_URL in .env is not a valid URL. Paste only the URL itself.';
  return text;
}
