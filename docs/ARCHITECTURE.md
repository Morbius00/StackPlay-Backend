# Backend Architecture

## Index

1. The big picture
2. Folder layout
3. How a request flows
4. Database
5. Sign-in and permissions
6. Saving without losing work
7. History, trash and retention
8. AI coach
9. Limits
10. Security
11. Tests
12. Adding a new module

## 1. The big picture

```mermaid
flowchart LR
  B[Browser: React app and simulation engine] -->|HTTPS JSON| A[Express API]
  A --> P[(PostgreSQL)]
  A --> R[(Redis or memory)]
  A -->|compact run summary only| AI[Gemini or Groq]
```

One stateless service and one database. The simulation runs in the browser, so server cost does not grow with simulated users.

Without `REDIS_URL`, rate limits, the coach's daily count and the cache are held in the process. That is fine for one instance, but they reset on restart.

## 2. Folder layout

```text
src/
  server.ts        start-up and shutdown
  app.ts           middleware and route wiring
  context.ts       what every module receives: env, db, kv, ai
  config/          environment variables and all limits
  shared/          data shapes used by frontend and backend (graph, scenario, run)
  db/              schema, connection, migrations runner, seed data, CLI
  lib/             errors, hashing, key-value store, request helpers
  middleware/      sign-in, rate limit, error handler
  modules/         one folder per feature
  jobs/            cleanup
drizzle/           generated SQL migrations (commit these)
tests/             API tests
```

## 3. How a request flows

```text
request
  -> request log (method, path, status only)
  -> security headers (helmet) and CORS
  -> per-IP rate limit
  -> JSON body parser with a size limit (600 KB; import 2 MB; coach 64 KB)
  -> read the bearer token, if any
  -> route: require sign-in -> validate with Zod -> check ownership -> database
  -> error handler turns any failure into one JSON shape
```

Route files handle HTTP. Logic shared between routes lives in the module's `service.ts` or `access.ts`. There is no separate controller or repository layer; Drizzle queries are typed already.

`createApp(context)` takes its database, store and AI provider as arguments, which is why tests can run the whole API with an in-memory database and a fake AI.

## 4. Database

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ folders : owns
  users ||--o{ architectures : owns
  folders ||--o{ folders : contains
  folders ||--o{ architectures : holds
  architectures ||--o{ scenarios : has
  architectures ||--o| share_links : has
  architectures ||--o{ architecture_versions : has
  architectures ||--o{ simulation_runs : has
  architecture_versions ||--o{ simulation_runs : "tested by"
  architectures ||--o{ coach_threads : has
  coach_threads ||--o{ coach_messages : has
```

Also `node_types`, the catalogue of components and their default numbers.

| Table | Notes |
| --- | --- |
| `users` | Email, scrypt password hash, deletion request time |
| `sessions` | Hash of each sign-in token, with expiry |
| `folders` | `parent_id` makes the tree; `deleted_at` and `trash_batch` make the trash |
| `architectures` | The design as JSONB. `kind` is `user` or `preset`. `revision` detects conflicts |
| `scenarios` | Built-in (preset or global) and user-made |
| `architecture_versions` | Full snapshots of a design |
| `simulation_runs` | Summary of one run, the version tested and a copy of the scenario settings |
| `coach_threads`, `coach_messages` | Coach conversations |
| `share_links` | One short code per shared design |

The schema is `src/db/schema.ts`. After changing it, run `npm run db:generate` and commit the new SQL file.

The same code drives a real Postgres (`pg`) and the embedded one (PGlite), chosen by whether `DATABASE_URL` is set.

## 5. Sign-in and permissions

- Passwords are hashed with scrypt, a random salt per user.
- Signing in returns a random token, valid for 30 days. The client sends `Authorization: Bearer <token>`. Only a keyed hash of it is stored.
- A wrong or expired token is a `401`, never silently treated as a guest.
- Another user's item answers `404`, so ids cannot be probed. Writing to a preset answers `403 preset_read_only`.
- Guests can read presets, node types, global scenarios and shared or public designs. Everything else needs sign-in.

## 6. Saving without losing work

Each design has a `revision` number. A graph save must send `baseRevision`, the revision it started from.

| Situation | Result |
| --- | --- |
| Revision matches | Saved, revision + 1 |
| Revision is old and the graph differs | `409 revision_conflict` with the current revision |
| Revision is old but the graph is already what is saved (a retry) | Success, nothing changes |

The row is locked while this happens. Changes to one user's folder tree and file counts lock that user's row, so parallel requests cannot break depth, name or quota rules.

## 7. History, trash and retention

- A **version** is made on Save Version, on autosave when the last snapshot is over 5 minutes old, when forking, before a restore, and for a run whose design differs from the latest version.
- The newest 50 are kept. Autosaves are pruned first, labelled ones last. A version used by a saved run is never pruned.
- **Runs:** the newest 100 unpinned per design, plus up to 50 pinned.
- **Trash:** deleting a folder moves its whole contents under one `trash_batch`, so it restores together. Purged after 30 days.
- **Account deletion:** scheduled, can be cancelled for 7 days, then everything is removed.
- The cleanup job runs at start-up and every 6 hours.

## 8. AI coach

```text
run summary -> cached or stored answer? -> yes: return it, free
                                        -> no AI key: answer from rules
                                        -> take 1 from today's allowance (429 if none left)
                                        -> call Gemini or Groq (12 s timeout)
                                        -> valid JSON: cache and return
                                        -> failure: give the allowance back, answer from rules
```

The coach has no code path that writes to a design. Its instructions also tell it to explain and suggest, never to build. Instructions to a model are not a guarantee about what it says; the missing write path is the guarantee about the canvas.

## 9. Limits

All in `src/config/limits.ts`.

| Thing | Limit |
| --- | --- |
| Nodes, edges, size per design | 100, 400, 256 KB |
| Designs, folders per user | 300 (trash included), 200 |
| Folder depth | 5 |
| Scenarios per design | 30 |
| Coach threads per design | 30 |
| Requests per IP | 300 per minute |
| Writes per user | 90 per minute |
| Sign-up and sign-in per IP | 20 per minute |
| Password attempts per email | 10 per 15 minutes |
| Coach requests per IP | 30 per minute |
| Shared link views per IP | 60 per minute |

A limited request gets `429` and a `Retry-After` header.

## 10. Security

- Every input is validated with Zod; text is stripped of HTML tags. The frontend must still escape what it displays.
- Queries are parameterised by Drizzle.
- Secrets come only from environment variables. Request logs hold no headers or bodies.
- CORS allows only the listed frontend addresses.
- Public and shared views never include email or folder information.

## 11. Tests

`npm test` starts the real app against an in-memory Postgres, with a fake AI provider. It covers the edge cases in section 13 of the backend plan that belong to the server: conflicts, graph validation, folder cycles, trash, version pruning, run snapshots, forks, share links, coach limits and fallback, import and export, and cleanup.

## 12. Adding a new module

1. Create `src/modules/<name>/routes.ts` exporting `<name>Routes(ctx)`.
2. Mount it in `src/app.ts`.
3. Validate input with `bodyOf(req, schema)` and check ownership through `architectures/access.ts`.
4. Add tables to `schema.ts`, run `npm run db:generate`.
5. Add tests, then update `MODULES.md` and `API.md`.
