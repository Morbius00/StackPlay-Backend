import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().default(''),
  AUTH_SECRET: z.string().default(''),
  /** An address copied from the browser often ends in "/", which would never match. */
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((list) => list.split(',').map((origin) => origin.trim().replace(/\/+$/, '')).join(',')),
  REDIS_URL: z
    .string()
    .refine((v) => !v || (/^rediss?:\/\/\S+$/.test(v) && URL.canParse(v)), 'must be a redis:// or rediss:// URL only, not the redis-cli command')
    .default(''),
  AI_PROVIDER: z.enum(['gemini', 'groq']).default('gemini'),
  AI_API_KEY: z.string().default(''),
  AI_MODEL: z.string().default(''),
  COACH_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),
  /** How many proxies are in front, or "render" for Render. */
  TRUST_PROXY: z.union([z.literal('render'), z.coerce.number().int().min(0)]).default(0),
  /** Sends the contact form over HTTPS instead of SMTP, which Render's free plan blocks. */
  RESEND_API_KEY: z.string().default(''),
  /** Sends over HTTPS to anyone without a domain of your own. Preferred when set. */
  BREVO_API_KEY: z.string().default(''),
  /** The website's address, for links and the logo in emails. Taken from CORS_ORIGIN when blank. */
  APP_URL: z.string().default(''),
  CONTACT_FROM: z.string().default(''),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  /** Where contact form messages arrive. Only the server knows it. */
  CONTACT_TO: z.email().or(z.literal('')).default(''),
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
  const origins = env.CORS_ORIGIN.split(',');
  env.APP_URL = (env.APP_URL || origins.find((o) => o.startsWith('https://')) || origins[0]!).replace(/\/+$/, '');
  return env;
}
