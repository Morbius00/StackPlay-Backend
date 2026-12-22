# API Reference

Base path: `/api/v1`. Bodies and responses are JSON. Send `Authorization: Bearer <token>` when signed in. **Auth** below: `-` none, `yes` required, `opt` optional.

## Errors

```json
{ "error": { "code": "revision_conflict", "message": "Readable text", "details": {} } }
```

| Status | Codes |
| --- | --- |
| 400 | `validation_failed`, `invalid_json`, `bad_request`, `unsupported_version` |
| 401 | `unauthorized` |
| 403 | `preset_read_only`, `wrong_password` |
| 404 | `not_found` |
| 409 | `revision_conflict`, `duplicate_name`, `email_taken`, `conflict` |
| 413 | `payload_too_large` |
| 422 | `limit_reached` |
| 429 | rate limit, or `coach_limit_reached` (with `details.resetsAt`) |

## Health

| Route | Auth | Returns |
| --- | --- | --- |
| `GET /health` (also at the root) | - | `{status:"ok"}`, or `503` if the database is down |

## Accounts

| Route | Auth | Body | Returns |
| --- | --- | --- | --- |
| `POST /auth/signup` | - | `{email,password,displayName}` | `{user,token,expiresAt}` |
| `POST /auth/login` | - | `{email,password}` | `{user,token,expiresAt}` |
| `POST /auth/logout` | yes | | 204 |
| `GET /auth/me` | yes | | `{user}` |
| `GET /auth/me/usage` | yes | | `{usage,warnings}` |
| `GET /auth/me/export` | yes | | all of the user's data |
| `DELETE /auth/me` | yes | `{password}` | `{user}` with `deletionScheduledAt` |
| `POST /auth/me/cancel-deletion` | yes | | `{user}` |

## Catalogue

| Route | Auth | Returns |
| --- | --- | --- |
| `GET /node-types` | - | `{nodeTypes}` |
| `GET /presets` | - | `{presets:[{id,slug,title,description}]}` |
| `GET /presets/:slug` | - | `{preset}` with `graph`, `learnNotes`, `disclaimer` |
| `GET /presets/:slug/scenarios` | - | `{scenarios}` |

## Designs

| Route | Auth | Body or query | Returns |
| --- | --- | --- | --- |
| `GET /architectures` | yes | `?folderId=<id>\|root&starred=true` | `{architectures}` with `thumbnail`, `lastVerdict` |
| `GET /architectures/recent` | yes | | last 12 opened |
| `POST /architectures` | yes | `{title,description?,graph?,folderId?}` | `{architecture}` |
| `GET /architectures/:id` | opt | | `{architecture}` (reduced view for non-owners) |
| `PUT /architectures/:id` | yes | `{title?,description?,isPublic?,graph?,baseRevision?}` | `{architecture}` |
| `PUT /architectures/:id/draft` | yes | `{graph,baseRevision}` | `{revision,updatedAt}` |
| `DELETE /architectures/:id` | yes | | 204, moved to trash |
| `POST /architectures/:id/fork` | yes | `{title?,folderId?}` | `{architecture}` |
| `POST /architectures/:id/move` | yes | `{folderId}` (null is root) | `{architecture}` |
| `POST` / `DELETE /architectures/:id/star` | yes | | 204 |
| `POST /architectures/:id/share` | yes | | `{slug,path}` |
| `DELETE /architectures/:id/share` | yes | | 204, private again |
| `GET /architectures/:id/export` | opt | | export file |
| `POST /architectures/import` | yes | an export file, or `{items:[...up to 20],folderId?}` | `{imported,skipped,failed}` |
| `GET /s/:slug` | - | | `{architecture,scenarios}` |

`baseRevision` is required whenever the graph changes.

### Graph

```json
{
  "schemaVersion": 1,
  "nodes": [{ "id": "a", "kind": "appService", "label": "Orders", "position": { "x": 0, "y": 0 }, "zone": "zone-a", "config": {} }],
  "edges": [{ "id": "a-b", "source": "a", "target": "b", "weight": 1, "latencyMs": 2 }]
}
```

`config` follows the engine spec; `GET /node-types` returns a full default for every kind. `zone` is optional. Edges to missing nodes are dropped.

## Folders and trash

| Route | Auth | Body | Returns |
| --- | --- | --- | --- |
| `GET /folders` | yes | | `{folders}`, flat with `parentId` |
| `POST /folders` | yes | `{name,parentId?,colorKey?,sortOrder?}` | `{folder}` |
| `PATCH /folders/:id` | yes | any of the above | `{folder}` |
| `DELETE /folders/:id` | yes | | 204, with contents |
| `GET /trash` | yes | | `{folders,architectures}` with `purgeAt` |
| `POST /trash/:type/:id/restore` | yes | type: `folder` or `architecture` | 204 |
| `DELETE /trash/:type/:id` | yes | | 204, permanent |
| `DELETE /trash` | yes | | 204, empties trash |

## Scenarios

| Route | Auth | Body or query | Returns |
| --- | --- | --- | --- |
| `GET /scenarios` | opt | none: global. `?architectureId=`: that design's | `{scenarios}` |
| `POST /scenarios` | yes | `{architectureId,title,story?,question?,traffic,failures?,seed?}` | `{scenario}` |
| `PUT /scenarios/:id` | yes | any of the above except `architectureId` | `{scenario}` |
| `DELETE /scenarios/:id` | yes | | 204 |

`traffic`: `{kind: steady|ramp|spike|wave|custom, durationSeconds, peakUsers, requestsPerUserPerSec?, readRatio?, points?}`.
`failures`: `[{atSecond,type,nodeId?,edgeId?,zone?,factor?,durationSeconds?}]`.

## Versions and runs (all need sign-in)

| Route | Body or query | Returns |
| --- | --- | --- |
| `GET /architectures/:id/versions` | | `{versions}` |
| `POST /architectures/:id/versions` | `{label?}` | `{version}` |
| `GET /architectures/:id/versions/diff` | `?from=&to=` | `{from,to,diff:{nodes,edges}}` |
| `GET /architectures/:id/versions/:versionId` | | `{version}` with `graph` |
| `POST /architectures/:id/versions/:versionId/restore` | | `{architecture}` |
| `POST /architectures/:id/runs` | `{graph?,scenarioId?,scenarioConfig,summary}` | `{run}` |
| `GET /architectures/:id/runs` | | `{runs}` |
| `GET /runs/compare` | `?a=&b=` | `{a,b,comparison:{result,note,delta}}` |
| `GET /runs/:id` | | `{run,version}` |
| `PATCH /runs/:id` | `{isPinned}` | `{run}` |
| `DELETE /runs/:id` | | 204 |

`scenarioConfig` is `{traffic,failures?,seed?}`. `summary` is the `RunSummary` in `src/shared/run.ts`. If the frontend runs a design that is not saved yet, it must send `graph`, or the saved one is recorded.

## Coach (all need sign-in)

| Route | Body | Returns |
| --- | --- | --- |
| `GET /coach/quota` | | `{limit,remaining,resetsAt,aiEnabled}` |
| `POST /coach/analyze` | `{context}` | `{source,analysis,quota}` |
| `POST /coach/threads` | `{architectureId,runId?,title?,context?}` | `{thread,source,messages,quota}` |
| `GET /architectures/:id/coach/threads` | | `{threads}` |
| `GET /coach/threads/:id` | | `{thread,messages}` |
| `POST /coach/threads/:id/messages` | `{question}` (500 max) | `{source,reply,saved,quota}` |
| `DELETE /coach/threads/:id` | | 204 |

`source` is `ai`, `cache` or `rules`. When a follow-up cannot reach the AI, `saved` is `false` and nothing is stored.

`context` is `{summary, nodes?, hints?, scenario?, events?}`; see `src/modules/coach/types.ts`.

`analysis`:

```json
{ "headline": "...", "insights": [{ "title": "...", "explanation": "...", "nodeId": "a", "suggestions": ["..."] }] }
```
