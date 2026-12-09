# Usage guide

## First run

1. `docker compose up -d --build`
2. `docker compose exec backend npm run seed` – creates the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD`.
3. Sign in at `http://localhost:8080`. Other users can register from the login page.

## Setting up your profile

- **Profile → upload resume (PDF)**: the AI extracts skills, experience and education.
  Review and save.
- Add or remove skills manually; these drive match scores.
- **Preferences**: choose the locations/states you will work in. Jobs outside them are
  filtered at import time. Leave empty for no location filtering.

## Running a scrape

Scrapes run nightly. An admin can trigger one immediately through the API:

```bash
# log in and capture the token
TOKEN=$(curl -s localhost:3000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"your-password"}' | jq -r .accessToken)

curl -X POST localhost:3000/api/admin/scrape -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{}'
```


Watch progress with `docker compose logs -f worker`.

Pipeline: collectors → CSV in the `scrapes` volume → import (title + location filter,
dedup) → keyword match → AI enrichment (description formatting, salary) → AI re-score
for strong matches.

## Working the dashboard

| Action | Result |
|---|---|
| **Save** | Keeps the job on the dashboard with a badge; listed on *Saved*. |
| **Hide / Dismiss** | Permanently removes it from your dashboard. |
| **Apply** | Moves it to *Applied* (and clears saved/hidden). |
| **Remove from Applied** | Hides it so it never returns. |

Job detail page: refresh the description from the source, generate a cover letter,
get resume advice (add-if-true keywords, rewrites).

## Applied CRM

Track status, notes, recruiter and hiring-manager contacts, last-contact date, and
interview times (calendar side panel with a daily 7AM–5PM grid). Stats show response
rates per company and per source.

## Importing a single posting

Saved page → import by URL.

## Backups

```bash
docker compose exec db pg_dump -U jobdar jobdar > backup.sql
```
