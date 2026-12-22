# Backend Modules

Update this file whenever a module is added or changed.

## Index

| Module | Folder | Job |
| --- | --- | --- |
| Accounts | `modules/auth` | Sign-up, sign-in, usage, export, deletion |
| Catalogue | `modules/catalog` | Node types and company presets |
| Designs | `modules/architectures` | Create, save, fork, move, star, share, import, export |
| Folders | `modules/folders` | Nested workspace folders |
| Trash | `modules/trash` | Restore and purge |
| Scenarios | `modules/scenarios` | Traffic and failure scripts |
| History | `modules/history` | Versions, diffs, runs, comparison |
| Sharing | `modules/sharing` | Read-only public links |
| Coach | `modules/coach` | AI explanations with limits and fallback |
| Foundation | `config`, `lib`, `middleware`, `shared`, `db`, `jobs` | Used by all of the above |

## Accounts (`modules/auth`)

- `routes.ts`: all account routes.
- Email is lower-cased; passwords are 8 to 128 characters.
- An unknown email takes the same time as a wrong password.
- Deleting needs the password. A wrong one is `403`, so the client does not sign the user out.
- `me/usage` returns warnings once designs or folders pass 80% of the limit.

## Catalogue (`modules/catalog`)

- `routes.ts`: read-only, cached for 5 minutes in the store and by the browser.
- Data comes from `db/seeds/` (7 presets: Swiggy, Zomato, Uber, Ola, payments, streaming, chat).
- Every preset carries a disclaimer that it is a teaching model.

## Designs (`modules/architectures`)

| File | Job |
| --- | --- |
| `routes.ts` | List, recent, create, open, save, autosave, delete, fork, move, star, share |
| `service.ts` | Revision-checked save, create, copy scenarios, import folder |
| `access.ts` | Who may read or write a design; the per-user file limit |
| `dto.ts` | What the owner, a list and a stranger each see |
| `transfer.ts` | Export to a file; import a file or a batch of guest work |

- A fork is independent. If the original changes, the owner of the fork sees `originalChanged: true`.
- Import is all per item: each one is reported as imported, skipped (duplicate) or failed.
- Files without `schemaVersion` are read as version 1. A newer export version is rejected with a reason.

## Folders (`modules/folders`)

- `service.ts`: tree maths (depth, subtree, free names), workspace lock.
- `routes.ts`: list, create, rename or move, delete.
- Creating with a taken name numbers it, `Work (2)`. Renaming onto a taken name is refused.
- A folder cannot move inside itself, and depth stops at 5.

## Trash (`modules/trash`)

- Lists only the top item of each deletion.
- A restored file goes to the root if its folder is gone. A restored folder is renamed if its name is now taken.

## Scenarios (`modules/scenarios`)

- Built-in scenarios cannot be edited. Users add their own to their designs.
- Failure types: `kill`, `slow`, `cutLink`, `zoneFail`, `cacheWipe`, `restoreAll`. `nodeId` may be `kind:sqlDb`, meaning the first node of that kind.

## History (`modules/history`)

| File | Job |
| --- | --- |
| `service.ts` | Create, autosave, prune and diff versions |
| `compare.ts` | Compare two run summaries in plain words |
| `routes.ts` | Version and run routes |

- Moving a node on the canvas is not reported as a change in a diff.
- A run keeps its own copy of the scenario settings, so editing a scenario does not rewrite history.

## Sharing (`modules/sharing`)

- A link works only while the design is public, not in the trash, and its owner has not asked for deletion.
- Creating a link makes the design public.

## Coach (`modules/coach`)

| File | Job |
| --- | --- |
| `provider.ts` | Calls Gemini or Groq with plain `fetch` |
| `prompt.ts` | The coach's rules |
| `types.ts` | The run summary it accepts and the answer it must return |
| `service.ts` | Daily allowance, caching, fallback |
| `fallback.ts` | Rule-based answers |
| `routes.ts` | Analyze, threads, messages, quota |

## Foundation

| Path | Job |
| --- | --- |
| `config/env.ts` | Reads and checks environment variables; refuses to start production without the required ones |
| `config/limits.ts` | Every number that limits something |
| `shared/` | `graph.ts`, `scenario.ts`, `run.ts`: copy these to the frontend. `graph.ts` also imports `config/limits.ts` and uses Node's `Buffer` for the size check, so adapt those two lines there |
| `lib/crypto.ts` | Password and token hashing, stable content hashes |
| `lib/kv.ts` | Redis with a memory fallback |
| `lib/errors.ts`, `lib/http.ts` | Error types; id and body validation |
| `middleware/` | `auth.ts`, `rateLimit.ts`, `errorHandler.ts` |
| `db/` | `schema.ts`, `client.ts`, `seed.ts`, `seeds/`, `cli.ts` |
| `jobs/cleanup.ts` | Retention rules |
