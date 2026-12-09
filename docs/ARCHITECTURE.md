# Architecture

```
frontend/   Angular 19 SPA, served by nginx (proxies /api to the backend)
backend/    Node.js + Express + TypeScript
  src/
    server.ts      API entry point
    worker.ts      BullMQ worker entry point (separate container, has Chromium)
    config/        search.ts – job focus read from .env
    ai/            DeepSeek client, matcher, salary, enrichment, tailoring, resume parser
    collectors/    one file per family of career sites; interface.ts defines the contract
    db/            raw pg.Pool, SQL migrations (run automatically on API start)
    queue/         BullMQ queues + scheduler (scrape → import → match → enrich)
    routes/        REST API
    middleware/    JWT auth
```

Services (docker-compose): `frontend`, `backend`, `worker`, `db` (PostgreSQL 16),
`redis`. Only the frontend and backend publish ports, bound to `127.0.0.1` by default.

## Scrape pipeline

1. **Collect** – each collector returns `RawJobPosting[]` (title, company, location, url, text).
   Collectors never throw; they return `[]` on failure.
2. **CSV** – results are written to the `scrapes` volume (`SCRAPE_DIR`).
3. **Import** – rows are filtered by `isRelevant(title)` (from `JOB_KEYWORDS`) and by the
   union of all users' preferred locations, then deduplicated by
   `SHA256(normalize(title)|normalize(company))`; inserts use `ON CONFLICT DO NOTHING`.
4. **Match** – `ai/matcher.ts` extracts requirements from the job text using the skill
   vocabulary and scores them against each user's skills (saturating curve).
   Scores ≥ 60 get an AI re-score.
5. **Enrich** – `ai/enrich.ts` formats the description to HTML and computes salary
   (regex → AI-read → AI estimate).

## Data model (main tables)

`users`, `user_profiles`, `user_preferences`, `jobs` (unique `dedup_hash`), `job_matches`,
`saved_jobs`, `hidden_jobs`, `applied_jobs`, `api_cache`, `workday_accounts`,
`automation_results`. Migrations live in `backend/src/db/migrations/`.

## Auth

Email/password with bcrypt. Short-lived access JWT + refresh JWT. The auto-apply status
stream (SSE) accepts a `?token=` query parameter because browsers' `EventSource` cannot
send headers.

## AI

All calls go through `ai/deepseek-client.ts`, which reads `DEEPSEEK_API_KEY` and
`DEEPSEEK_MODEL`. With a reasoning model, tight `max_tokens` can return empty content;
the client retries once with a doubled budget, and lookup/format tasks disable reasoning.
