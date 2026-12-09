# Installing Jobdar

## Requirements

- Linux, macOS, or Windows with WSL2
- Docker Engine 24+ with Compose v2 (`docker compose version`)
- ~3 GB free disk (the worker image bundles Chromium) and 2 GB RAM
- A DeepSeek API key from <https://platform.deepseek.com> (needed for AI features)

## 1. Get the code

```bash
git clone https://github.com/mshermancyber/jobdar.git
cd jobdar
```

## 2. Create your configuration

```bash
cp .env.example .env
```

Generate secrets:

```bash
openssl rand -hex 32   # run twice: JWT_SECRET and JWT_REFRESH_SECRET
openssl rand -hex 16   # DB_PASSWORD
```

Edit `.env` and fill in at minimum:

```env
DEEPSEEK_API_KEY=sk-...
JOB_KEYWORDS=data engineer,analytics engineer      # your field
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=a-long-passphrase-12+chars
JWT_SECRET=<generated>
JWT_REFRESH_SECRET=<generated>
DB_PASSWORD=<generated>
SCHEDULE_TZ=America/Chicago                        # your timezone
```

Every option is documented in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## 3. Build and start

```bash
docker compose up -d --build
```

The first build takes several minutes (Angular build + Playwright image). Check status:

```bash
docker compose ps
docker compose logs -f backend      # wait for "Server running"
```

Database migrations run automatically when the backend starts.

## 4. Create the admin account

```bash
docker compose exec backend npm run seed
```

You can now remove `ADMIN_PASSWORD` from `.env`.

## 5. Open the app

<http://localhost:8080> (change with `FRONTEND_PORT`). Sign in with `ADMIN_EMAIL`
and `ADMIN_PASSWORD`, then follow the [User Guide](USER_GUIDE.md).

## Updating

```bash
git pull
docker compose up -d --build
```

Back up first: `docker compose exec db pg_dump -U jobdar jobdar > backup.sql`.

## Changing configuration

Edit `.env`, then `docker compose up -d` (containers pick up the new values).
Rebuilding is only needed after code changes.

## Uninstalling

```bash
docker compose down        # keep data
docker compose down -v     # also delete database and scrape data
```

## Running on a server / LAN

By default the app is only reachable from the same machine. To use it from other
devices, put a TLS reverse proxy in front (see [docs/SECURITY.md](docs/SECURITY.md)),
or set `BIND_ADDRESS=0.0.0.0` on a trusted private network.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `DB_PASSWORD` error on `compose up` | Set `DB_PASSWORD` in `.env`. |
| Backend exits: "JWT_SECRET must be set" | Set both JWT secrets in `.env`. |
| Page loads but login fails / 502 | `docker compose logs backend`; wait for the DB to become healthy. |
| AI features error with "DEEPSEEK_API_KEY is not set" | Add the key and run `docker compose up -d`. |
| No jobs appear | Scrapes run nightly; trigger one now (see [docs/USAGE.md](docs/USAGE.md)) and watch `docker compose logs -f worker`. |
| Jobs appear but are irrelevant / missing | Tune `JOB_KEYWORDS`, `JOB_TITLE_EXTRA`, or `JOB_TITLE_PATTERN`. |
| Frontend build fails | Run `docker compose build frontend` and read the error; ensure Docker has 2+ GB RAM. |
| Port already in use | Change `FRONTEND_PORT` / `BACKEND_PORT`. |
