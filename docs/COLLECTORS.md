# Collectors

A collector implements `IJobCollector` (`backend/src/collectors/interface.ts`):

```ts
class MyCollector implements IJobCollector {
  readonly name = "My Company";
  readonly source = "my-company";
  async collect(): Promise<RawJobPosting[]> { /* never throw; return [] on failure */ }
}
```

Register it in `collectors/registry.ts`.

Use `JOB_KEYWORDS` from `config/search.ts` for search terms and `isRelevant(title)` to
drop off-topic titles. Do not hardcode a profession.

## Supported platforms

| Platform | How |
|---|---|
| Workday | `POST /wday/cxs/{tenant}/{site}/jobs` (the `wdN` host number is per company) |
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` |
| Lever | `api.lever.co/v0/postings/{company}` |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{board}` |
| Oracle HCM, Eightfold, iCIMS, Phenom, TalentBrew, SuccessFactors, Taleo | per-company JSON/HTML |
| LinkedIn, Indeed, USAJobs | public search pages / API |
| Playwright | headless Chromium for JavaScript-rendered pages (`browser-helper.ts`) |

## Adding a company on an existing platform

Most files in `collectors/builtin/` hold a list of companies plus a shared fetch routine.
Add an entry (tenant/slug/host) to that list. Test a Workday tenant with:

```bash
curl -s -X POST "https://{host}/wday/cxs/{tenant}/{site}/jobs" \
  -H 'Content-Type: application/json' \
  -d '{"appliedFacets":{},"limit":20,"offset":0,"searchText":"your keyword"}'
```

The bundled company lists are examples and some boards change or disappear. Expect to
prune dead entries; `jobs/slug-health.ts` reports failing ones.

## Be polite

Keep concurrency low, identify yourself honestly, and respect each site's terms.
