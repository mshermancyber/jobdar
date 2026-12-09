# Jobdar

A self-hosted, multi-user job search platform. Jobdar scrapes job postings from
company career sites and job boards, filters them to the field **you** configure,
scores them against each user's skills, and gives you a dashboard plus a small
CRM to track applications.

AI features (matching, salary estimates, cover letters, resume parsing) use the
[DeepSeek](https://platform.deepseek.com) API with a key you supply in `.env`.

> Jobdar ships with **no** built-in profession, skills, locations, or accounts.
> You tell it what to look for in `.env`; each user adds their own profile and resume.

## Features

- **Collectors** for Workday, Greenhouse, Lever, Ashby, Oracle HCM, Eightfold, iCIMS,
  Phenom, TalentBrew, SuccessFactors, Taleo, LinkedIn, Indeed, USAJobs and more
  (Playwright for JavaScript-rendered sites)
- **Configurable focus** – search terms, title filter, and skill vocabulary from `.env`
- **Keyword matcher** – weighted, word-boundary scoring of each job against a user's
  skills, plus an optional AI re-score for strong matches
- **Salary** – regex extraction → AI reads the posting → AI estimate (labelled as such)
- **Dashboard** with per-user hide / save / apply and location preferences
- **Applied-jobs CRM** – status pipeline, recruiter / hiring-manager contacts, interview
  calendar, response-rate stats
- **AI tailoring** – cover letter and resume advice per job (cached)
- **Resume parsing** – upload a PDF to auto-fill your profile
- **Duplicate detection** across sources; dead-link detection
- **Optional auto-apply** (off by default, see [docs/AUTO_APPLY.md](docs/AUTO_APPLY.md))

## Quick start

Requirements: Docker with Compose v2, and a DeepSeek API key.

```bash
git clone https://github.com/mshermancyber/jobdar.git
cd jobdar
cp .env.example .env
```

Edit `.env` and set at least:

| Variable | What to put |
|---|---|
| `DEEPSEEK_API_KEY` | your DeepSeek key |
| `JOB_KEYWORDS` | the roles you want, e.g. `data engineer,analytics engineer` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | first admin login (password ≥ 12 chars) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | `openssl rand -hex 32` for each |
| `DB_PASSWORD` | any strong password |

Then:

```bash
docker compose up -d --build
docker compose exec backend npm run seed     # creates the admin user
```

Open <http://localhost:8080> and sign in. Open **Profile**, upload your resume or add
your skills, and set location preferences. The first scrape runs on the nightly
schedule; an admin can trigger one immediately (see [docs/USAGE.md](docs/USAGE.md)).

## Configuring for your field

Jobdar is domain-neutral. Three settings define your search:

```env
JOB_KEYWORDS=registered nurse,nurse practitioner,clinical nurse
JOB_TITLE_EXTRA=RN,charge nurse
SKILL_VOCABULARY=icu,telemetry,bls,acls,epic,patient assessment
```

See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for every option.

## Documentation

- [Install guide](INSTALL.md) · [User guide](USER_GUIDE.md)
- [Configuration reference](docs/CONFIGURATION.md)
- [Usage guide](docs/USAGE.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Adding or fixing collectors](docs/COLLECTORS.md)
- [Auto-apply (optional, off by default)](docs/AUTO_APPLY.md)
- [Security & deployment notes](docs/SECURITY.md)

## Responsible use

Scraping and automated applications can violate the terms of service of job boards
and employers. Keep request volume low, respect `robots.txt` and rate limits, and
review anything the AI generates before sending it. You are responsible for how you
use this software.

## License

GPL-3.0 – see [LICENSE](LICENSE).

---

Jobdar is free software: you can redistribute it and/or modify it under the terms of
the GNU General Public License v3 as published by the Free Software Foundation.
It is distributed WITHOUT ANY WARRANTY.
