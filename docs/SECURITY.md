# Security & deployment notes

- **Secrets** live only in `.env` (git-ignored). The backend refuses to start in
  production without `JWT_SECRET` / `JWT_REFRESH_SECRET`. Generate with `openssl rand -hex 32`.
- **Ports** bind to `127.0.0.1` by default. To reach Jobdar from other machines, put a
  reverse proxy with TLS (Caddy, Traefik, nginx) in front rather than setting
  `BIND_ADDRESS=0.0.0.0` on plain HTTP.
- **Postgres and Redis** are not published to the host; they are reachable only inside
  the compose network.
- **Registration** is open by default. For a private instance, firewall it or remove
  the register route.
- **SSE token in URL**: the auto-apply status stream authenticates via `?token=`, which
  can appear in proxy access logs. Scrub or disable logging for `/api/automation/status/`.
- **Uploaded resumes** contain personal data; back up and protect the database volume.
- **Production error handler** hides error details; set `NODE_ENV=development` locally
  to debug.
- Report vulnerabilities privately through GitHub security advisories.
