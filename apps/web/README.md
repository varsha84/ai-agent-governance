# apps/web

The trappetarn app: the API (`/v1/*`, `/connect.md`) and the dashboard, in one Next.js app.

- Stack: [ADR 0003](../../context/decisions/0003-stack-nextjs-supabase.md).
- Spec: [`context/engineering/architecture.md`](../../context/engineering/architecture.md).
- Product prompts (served or sent to an LLM) live in [`prompts/`](prompts/).

## Local development

```bash
pnpm install
scripts/db-test.sh start          # throwaway local Postgres on :54329, prints DATABASE_URL lines
pnpm dev --filter @trappetarn/web
```

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (see `context/engineering/conventions.md`).

API tests (`test/`) call the route handlers directly against the throwaway database. Export the `DATABASE_URL`
that `scripts/db-test.sh start` prints, or put it in a gitignored `.env.test` (here or at the repo root).
Without it, the database tests are skipped with a warning.

## Code map

- `app/v1/*`, `app/connect.md`: route handlers (architecture.md, "API").
- `proxy.ts`: the shared dashboard password (HTTP basic auth) on everything except `POST /v1/agents`,
  `/v1/agents/self`, `/v1/events` and `/connect.md`. Read handlers check it again.
- `lib/repository.ts`: all SQL. `lib/db.ts`: the Postgres client (`postgres` driver).
- `lib/claude-code-adapter.ts`: keeps hook metadata only and normalizes events. `lib/generic-adapter.ts`: validates
  already-normalized events (`POST /v1/runs`, F27). `lib/ingest.ts`: the ingest path both adapters, the routes and the
  seed share. `lib/screening.ts`: runs the engine and appends evidence. `lib/read-model.ts`: dashboard response shapes.
- `lib/seed.ts`, `scripts/seed.ts`, `scripts/reset-demo.ts`: the sample company (F9), see below.
- `app/report/page.tsx` + `lib/report.ts`: the printable evidence report (F10), read straight from the read model.
- Each API request logs one JSON line with `duration_ms` (SC-S2).

## Sample company and demo reset

```bash
pnpm seed                                              # loads fixtures/sample-company (refuses if already loaded)
SEED_DATASETS=sample-company,sample-enterprise pnpm seed  # adds the ~100-agent sprawl sample
SEED_DATASETS=sample-company,sample-logistics pnpm seed   # adds the 20 hand-designed agents
DEMO_RESET_ALLOWED=1 pnpm reset-demo --team trappetarn  # delete sample + our rehearsal agents, reseed (< 1 min)
DEMO_RESET_ALLOWED=1 pnpm reset-demo --dry-run         # list what would be deleted
```

**Deployed database, no local checkout:** GitHub → Actions → **reset-demo** → Run workflow
(`.github/workflows/reset-demo.yml`). Modes: `dry-run` lists what would be deleted, `reset` deletes every sample
agent and then loads, `load` loads into a database with no sample agents. Loading seeds a throwaway database on the
runner with the real engine, then copies the rows across in bulk (`scripts/copy-fixtures.sh`, a few minutes);
replaying the seed against Supabase from GitHub's runners would take about two hours. It needs the repository secret
`DEMO_DATABASE_URL`, a Supabase pooler connection string. `reset` needs the owner (`postgres`) role; with the app
role, delete the sample agents another way first, then run `load`. `pnpm seed-missing` (resumable, in parts) is the
slow direct alternative.

`seed` needs `DATABASE_URL`; `reset-demo` also needs `DATABASE_MIGRATION_URL` (only the owner can delete append-only
rows). Both read `.env` here or at the repo root. Other teams' agents are never deleted. Measured: about 27 s with
30 ms to the database, under 1 s locally.

## Environment variables

Names only; values go in `.env` (never committed) and in Vercel:
`DATABASE_URL` (as `trappetarn_app`), `DATABASE_MIGRATION_URL` (owner, migrations and demo reset only),
`DASHBOARD_PASSWORD`, `PUBLIC_BASE_URL`, `SLACK_WEBHOOK_URL`, `ANTHROPIC_API_KEY`, `DEMO_RESET_ALLOWED`,
`DEMO_TEAM_LABELS` (optional, comma-separated: the team labels `reset-demo` deletes, like `--team`).

## Database

- Migrations: `supabase/migrations/`, applied by the owner role.
- After the first migration on Supabase, give the app role a password once (SQL editor):
  `alter role trappetarn_app with login password '<strong password>';`
  then use it in `DATABASE_URL`.
- **Every new table** must, in its own migration: revoke from `public`, `anon` and `authenticated`, enable RLS, add
  the `app_access` policy for `trappetarn_app`, and grant only the operations it needs. Supabase's default privileges
  would otherwise expose it through the public API.

## Deploy (Supabase + Vercel)

1. **Supabase** (project in Ireland / eu-west-1; any EU region works if the Vercel region in vercel.json matches it): open the SQL editor, paste and run
   `supabase/migrations/20261121170000_init.sql`. Then set the app role's password (generate it locally, e.g.
   `openssl rand -base64 24`; never paste it in chat or commit it):
   `alter role trappetarn_app with login password '<password>';`
2. **Connection string** for Vercel: Supabase → Connect → Transaction pooler (port 6543). Use the custom role, whose
   pooler username is `trappetarn_app.<project-ref>`:
   `postgresql://trappetarn_app.<project-ref>:<password>@<pooler-host>:6543/postgres`
3. **Vercel**: import the GitHub repo, set **Root Directory = `apps/web`** (framework: Next.js; pnpm is detected from
   the lockfile). Functions run in `dub1` (Dublin) via `vercel.json`, next to the database.
4. **Environment variables** (Vercel → Settings → Environment Variables): `DATABASE_URL` (step 2),
   `DASHBOARD_PASSWORD` (choose one), `PUBLIC_BASE_URL` (the deployment's https URL, no trailing slash; redeploy
   after setting it). Later: `SLACK_WEBHOOK_URL`, `ANTHROPIC_API_KEY`.
5. **Deployment Protection**: hooks on laptops must reach `/v1/*` and `/connect.md` without a Vercel login. Use the
   production domain (public by default), or turn off Vercel Authentication for previews. Runa's own password still
   protects the dashboard.
