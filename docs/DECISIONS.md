# Decisions and Gaps

Where the code differs from the planning documents. Update the planning documents or the code if you disagree with any of these.

## Choices made

| Topic | Choice | Why |
| --- | --- | --- |
| Framework | Express 5 (plan: Fastify or Express) | Requested |
| Database | PostgreSQL on Neon, Drizzle ORM | Free plan, JSONB, typed queries |
| Local database | Embedded PGlite | Nothing to install |
| Sign-in | Own email and password, bearer tokens | No outside service or cost |
| Layout | Standalone backend folder, shared types in `src/shared` | The frontend folder is separate |
| Node kinds | The engine spec's ids (`appService`, `sqlDb`), not the backend plan's (`server`, `database`) | The engine spec owns data shapes |

## Added beyond the plan

- Graph fields `zone` and `retries`, failure types `zoneFail` and `cacheWipe`, and `kind:` targets. **The engine must support these.**
- `learn_notes` on presets.
- Routes: remove a share link, read one coach thread, coach quota, pin a run, account usage, export and deletion.

## Not built

- **Google and GitHub sign-in.**
- **Password reset and email verification.** Both need an email service. Until then, a forgotten password cannot be recovered.
- **Pruning based on database size.** Per-user and per-design limits keep growth bounded, but nothing watches the total size of the free database.
- **Frontend-only items** from the edge-case table: offline drafts and retry, the waking-up screen, browser-side hints.

## Not yet verified

- **Real AI calls.** The Gemini and Groq code has not been run with a real key. The coach tests use a fake provider.
- **Neon, Upstash and Render.** The code was run against a local PostgreSQL 16, the embedded database and a local Redis, not these services.
- **Preset numbers.** Capacities are educated guesses until the simulation engine exists to tune them.

## Things to know

- A version used by a saved run is never pruned, so a design can hold more than 50 versions.
- Making a design public lets any signed-in person with its link or id read and export it. With "can edit", any signed-in person with the link can change it.
- Live editing rooms are held in memory. Run one API instance; with several, people on different instances would not see each other live.
- Invitations are only for existing accounts, because email addresses are not verified.
- The retry storm scenario asks the learner to switch retries on first, because a scenario cannot change node settings.
