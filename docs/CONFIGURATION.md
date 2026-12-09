# Configuration

All configuration lives in `.env` (copy from `.env.example`). Docker Compose passes
it to the backend and worker containers. Restart after changes:
`docker compose up -d`.

## Job focus

| Variable | Default | Purpose |
|---|---|---|
| `JOB_KEYWORDS` | `software engineer` | Comma-separated search terms sent to career-site search endpoints and job boards. Put your most important term **first**: collectors that accept only one query use it. |
| `JOB_TITLE_EXTRA` | – | Extra words a job *title* may contain to be imported. |
| `JOB_TITLE_PATTERN` | built from the two above | Full case-insensitive regex for title filtering. Overrides the generated pattern. |
| `JOB_SEARCH_LOCATION` | `United States` | Location string for job-board searches. |
| `SKILL_VOCABULARY` | – | Extra terms the matcher looks for in job text. A small generic base list is built in; each user's own skills are always matched too. |

**How title filtering works.** A scraped job is imported only if its title matches the
pattern. By default the pattern is every keyword in `JOB_KEYWORDS` + `JOB_TITLE_EXTRA`
plus each word longer than three characters. So `data engineer` also accepts
"Senior Data Platform Engineer". If you get too much noise, set `JOB_TITLE_PATTERN`
explicitly, e.g. `JOB_TITLE_PATTERN=\b(data|analytics)\s+(engineer|scientist)\b`.

**Per-user location filtering** is configured in the app (Preferences), not in `.env`.

## AI

| Variable | Default | Purpose |
|---|---|---|
| `DEEPSEEK_API_KEY` | – | **Required** for any AI feature. |
| `DEEPSEEK_MODEL` | `deepseek-v4-pro` | Use `deepseek-v4-flash` for cheaper/faster output. |
| `ENRICH_CONCURRENCY` | `4` | Parallel AI enrichment calls. |
| `ENRICH_MAX_PER_RUN` | `500` | Max jobs enriched per scrape. |

Without a key the app still runs; AI-dependent features return an error and
keyword matching continues to work.

## Accounts and secrets

| Variable | Purpose |
|---|---|
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Used once by `npm run seed`. |
| `ADMIN_EMAILS` | Comma-separated emails treated as admins. |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Token signing. **Required in production**; the backend refuses to start without them. |
| `WORKDAY_CRED_KEY` | Encrypts stored ATS credentials (falls back to `JWT_SECRET`). |

## Infrastructure

| Variable | Default | Purpose |
|---|---|---|
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `jobdar`, `jobdar`, – | PostgreSQL credentials (password required). |
| `BIND_ADDRESS` | `127.0.0.1` | Interface the published ports bind to. |
| `FRONTEND_PORT` / `BACKEND_PORT` | `8080` / `3000` | Host ports. |
| `SCHEDULE_TZ` | `UTC` | Timezone for nightly scrape (03:00), weekly re-rank (Sun 02:00) and closed-job check (Mon 05:00). |

## Integrations

| Variable | Purpose |
|---|---|
| `USAJOBS_API_KEY`, `USAJOBS_EMAIL` | Enables the USAJobs collector. |
| `WORKDAY_AUTO_APPLY`, `WORKDAY_AUTO_SUBMIT` | See [AUTO_APPLY.md](AUTO_APPLY.md). |
