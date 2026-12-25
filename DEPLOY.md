# Deploying: API on Render (free), frontend on Vercel

## 1. Values to have ready

| Variable | Where it comes from |
| --- | --- |
| `DATABASE_URL` | Copy from your `.env`. It must be Supabase's **Session pooler** address (`...pooler.supabase.com:5432`), ending `?sslmode=verify-full&sslrootcert=certs/supabase.crt`. The direct `db.*.supabase.co` address is IPv6 only and Render cannot reach it. |
| `REDIS_URL` | Copy from your `.env`. |
| `AI_API_KEY` | Copy from your `.env`. |
| `BREVO_API_KEY` | Sign up at https://www.brevo.com (free), verify `CONTACT_TO` under Senders, then create a key under SMTP & API > API Keys. Under Security > Authorised IPs, do not block unknown addresses: Render's change. |
| `CONTACT_TO` | That same address. |
| `CORS_ORIGIN` | Your Vercel address. If you do not know it yet, enter `http://localhost:5173` and change it in step 3. |

## 2. Render

1. Sign in at https://render.com with GitHub.
2. New > Blueprint > choose `StackPlay-Backend`. `render.yaml` fills in everything else.
3. Enter the values above and apply.
4. When it is live, open `https://<your-service>.onrender.com/health`. It should show `{"status":"ok"}`.

The log should say `Contact form: on, through Brevo (HTTPS)`.

## 3. Vercel

1. Add New > Project > import `StackPlay-Frontend`. Vercel detects Vite.
2. Add `VITE_API_URL` = the Render address. The build stops with a message if it is missing.
3. Deploy. Then in Render set `CORS_ORIGIN` to the Vercel address and save, which redeploys.

Only the addresses listed in `CORS_ORIGIN` work, so Vercel preview links cannot sign in unless added (comma separated).

## 4. Keep it awake (recommended)

A free Render service sleeps after 15 quiet minutes and takes about a minute to wake.
At https://cron-job.org create a job that requests `https://<your-service>.onrender.com/health` every 10 minutes.
One service awake all month fits in Render's 750 free hours. Do not run a second free service in the same workspace.
The check also queries the database, so Supabase sees activity and is less likely to pause it.

## If something is wrong

| Symptom | Cause |
| --- | --- |
| Deploy fails with `ENETUNREACH` | `DATABASE_URL` is the direct address. Use the Session pooler. |
| The site says the server is unreachable | `VITE_API_URL` is wrong, or `CORS_ORIGIN` is not the exact address in the browser. Redeploy Vercel after changing `VITE_API_URL`. |
| Contact form says it could not be sent | Read the Render log. With Brevo, the sender address must be verified. With Resend and no domain, only your own address receives mail. |

## Deploying after the first time

Push to `main`. GitHub runs the checks in each repository (`.github/workflows/ci.yml`).

- **Render** deploys the API once those checks pass. Confirm it under the service's Settings > Build & Deploy > Auto-Deploy: "After CI Checks Pass".
- **Vercel** deploys the website by itself and runs the tests before building, so a failing test leaves the old site up.

If a change touches `src/shared/`, push both repositories together. If it adds a file under `drizzle/`, run `npm run db:migrate` first.
