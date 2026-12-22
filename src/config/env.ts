import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().default(''),
  AUTH_SECRET: z.string().default(''),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  REDIS_URL: z.string().default(''),
  AI_PROVIDER: z.enum(['gemini', 'groq']).default('gemini'),
  AI_API_KEY: z.string().default(''),
  AI_MODEL: z.string().default(''),
  COACH_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
});

export type Env = z.infer<typeof schema>;

const DEV_SECRET = 'dev-only-secret-never-use-in-production';

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Blank values in .env (KEY=) mean "not set".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const env = schema.parse(cleaned);
  if (env.NODE_ENV === 'production') {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
    if (env.AUTH_SECRET.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters in production');
  }
  if (!env.AUTH_SECRET) env.AUTH_SECRET = DEV_SECRET;
  return env;
}
