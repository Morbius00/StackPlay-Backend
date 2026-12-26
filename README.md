# Stackplay Backend

The API for Stackplay: accounts, saved designs, folders, history, company presets, sharing and the AI coach. It never runs simulations; those happen in the browser.

Express 5 · TypeScript · PostgreSQL (Drizzle) · Zod · Vitest

## Documents

| File | What is in it |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the backend is built: layers, request flow, database, security |
| [docs/MODULES.md](docs/MODULES.md) | Every module and file, and the rules each one enforces |
| [docs/API.md](docs/API.md) | Every route, its input and its output |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Where the code differs from the planning documents, and what is not built |

## Run it locally

You need Node.js 22 (20.19 is the minimum for the app itself). No database, Redis or AI key is needed.

```bash
npm install
cp .env.example .env
npm run dev
```

The API is at `http://localhost:4000`. Check it:

```bash
curl http://localhost:4000/health
curl http://localhost:4000/api/v1/presets
```

With `DATABASE_URL` empty, data is stored by an embedded Postgres in `./.data/`. Delete that folder to start fresh. Only one process can use it at a time, so stop `npm run dev` before running a `db:` command.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Start with auto reload |
| `npm test` | Run the tests (in-memory database) |
| `npm run typecheck` | Check types, including tests |
| `npm run build` / `npm start` | Compile to `dist/` and run it |
| `npm run db:generate` | Create a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Load node types, presets and scenarios |
| `npm run cleanup` | Purge old trash, deleted accounts and expired sessions |

The server also migrates, seeds and cleans up by itself on start.

## Settings (.env)

| Name | Needed | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | Production | Postgres connection string |
| `AUTH_SECRET` | Production | 32+ random characters. Changing it signs everyone out |
| `CORS_ORIGIN` | Production | Frontend address(es), comma separated |
| `REDIS_URL` | No | Upstash. Without it, limits and cache live in memory |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | No | `gemini` or `groq`. Without a key the coach answers from rules |
| `COACH_DAILY_LIMIT` | No | AI messages per user per day (default 20) |
| `TRUST_PROXY` | Production | `1` behind one proxy such as Render |
| `PORT`, `NODE_ENV` | No | Default `4000`, `development` |

## Deploy for free

Free plans change. Check each provider's current limits before relying on them.

1. **Database:** create a project on [Neon](https://neon.tech) and copy the connection string (keep `sslmode=require`).
2. **AI (optional):** create a key in [Google AI Studio](https://aistudio.google.com) or [Groq](https://console.groq.com). Stay on the free tier and do not add billing.
3. **Redis (optional):** create a database on [Upstash](https://upstash.com) and copy the `rediss://` URL.
4. **API:** create a web service on [Render](https://render.com) from your Git repository.
   - Build command: `npm ci --include=dev && npm run build`
   - Start command: `npm start`
   - Health check path: `/health`
   - Environment: `NODE_ENV=production`, `DATABASE_URL`, `AUTH_SECRET`, `CORS_ORIGIN`, `TRUST_PROXY=1`, plus the optional ones.

A free service that sleeps will be slow on the first request. The frontend should show a "waking up" state and retry once.

Generate a secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Licence

Copyright (C) 2026 [Raj Saha](https://github.com/Morbius00).

StackPlay is open source under the [GNU AGPL-3.0](LICENSE), with the additional terms in [NOTICE](NOTICE). In short:

- You may use, study, change and share the code.
- You must keep the copyright notice and credit the original author. You may not present it as your own work.
- If you share a modified version, or run one as a website or service, you must publish its source code under the same licence.
- The StackPlay name, logo and the Stacky mascot are not included. Use your own.

**Exception: Crisis mode is not open source.** It is © Raj Saha, all rights reserved. See [LICENSE-CRISIS.md](LICENSE-CRISIS.md).

This summary is not the licence; [LICENSE](LICENSE) and [NOTICE](NOTICE) are.
