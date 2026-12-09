import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 100;
const CSRF_REGEX = /"csrfToken"\s*:\s*"([^"]+)"/;

/** Companies to scrape via the Phenom widget API. */
interface PhenomCompany {
  company: string;
  baseUrl: string;
  country?: string;
  lang?: string;
}

const COMPANIES: PhenomCompany[] = [
  { company: "HPE", baseUrl: "https://careers.hpe.com" },
  { company: "Warner Bros Discovery", baseUrl: "https://careers.wbd.com" },
  { company: "Toyota", baseUrl: "https://careers.toyota.com" },
  { company: "Eli Lilly", baseUrl: "https://careers.lilly.com" },
  { company: "GE HealthCare", baseUrl: "https://careers.gehealthcare.com" },
  { company: "McAfee", baseUrl: "https://careers.mcafee.com" },
  { company: "Honda", baseUrl: "https://careers.honda.com" },
  { company: "CBOE", baseUrl: "https://careers.cboe.com" },
  { company: "Hilton", baseUrl: "https://jobs.hilton.com" },

  // Foreign-HQ companies hiring US roles
  { company: "Allianz", baseUrl: "https://careers.allianz.com" },
  { company: "DHL", baseUrl: "https://careers.dhl.com", country: "amer", lang: "en" },
  { company: "Thales", baseUrl: "https://careers.thalesgroup.com", country: "global", lang: "en" },
];

// ---------------------------------------------------------------------------
// Phenom API response types
// ---------------------------------------------------------------------------

interface PhenomJob {
  jobId?: string;
  id?: string;
  title?: string;
  jobTitle?: string;
  jobUrl?: string;
  url?: string;
  city?: string;
  state?: string;
  country?: string;
  description?: string;
  descriptionTeaser?: string;
}

interface PhenomRefineSearchData {
  jobs?: PhenomJob[];
  totalHits?: number;
}

interface PhenomRefineSearch {
  data?: PhenomRefineSearchData;
  jobs?: PhenomJob[];
  totalHits?: number;
}

interface PhenomWidgetResponse {
  refineSearch?: PhenomRefineSearch;
  jobs?: PhenomJob[];
}

// ---------------------------------------------------------------------------
// Cookie helpers
// ---------------------------------------------------------------------------

/**
 * Parse Set-Cookie headers into a simplified "name=value" cookie string.
 * Strips attributes like Path, Domain, HttpOnly, Secure, SameSite, etc.
 */
function parseCookies(setCookieHeaders: string[]): string {
  const cookies: string[] = [];
  for (const header of setCookieHeaders) {
    const parts = header.split(";");
    const first = parts[0]?.trim();
    if (first && first.includes("=")) {
      cookies.push(first);
    }
  }
  return cookies.join("; ");
}

// ---------------------------------------------------------------------------
// Phenom API client
// ---------------------------------------------------------------------------

/**
 * Fetch all jobs from a single Phenom-powered careers site.
 */
async function fetchPhenomCompany(c: PhenomCompany): Promise<RawJobPosting[]> {
  const baseUrl = c.baseUrl.replace(/\/$/, "");
  const country = c.country ?? "us";
  const lang = c.lang ?? "en";
  const searchUrl = `${baseUrl}/${country}/${lang}/search-results`;
  const widgetsUrl = `${baseUrl}/widgets`;

  // ── Step 1: GET search-results to seed cookies and CSRF token ──────────
  let csrfToken: string | null = null;
  let cookieHeader = "";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    let getResp: Response;
    try {
      getResp = await fetch(searchUrl, {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!getResp.ok) return [];

    // Extract cookies from Set-Cookie headers
    const setCookieHeaders = getResp.headers.getSetCookie?.() ?? [];
    cookieHeader = parseCookies(setCookieHeaders);

    // Extract CSRF token: first try cookie names containing "csrf"
    for (const header of setCookieHeaders) {
      const parts = header.split(";");
      const first = parts[0]?.trim() ?? "";
      const eq = first.indexOf("=");
      if (eq > 0) {
        const name = first.substring(0, eq);
        const value = first.substring(eq + 1);
        if (name.toLowerCase().includes("csrf")) {
          csrfToken = value;
          break;
        }
      }
    }

    // Fallback: extract CSRF token from HTML body
    if (!csrfToken) {
      const html = await getResp.text();
      const match = CSRF_REGEX.exec(html);
      if (match) {
        csrfToken = match[1] ?? null;
      }
    }
  } catch {
    return [];
  }

  // ── Step 2: POST to /widgets to get jobs ──────────────────────────────
  const makeWidgetRequest = async (from: number): Promise<{ jobs: PhenomJob[]; totalHits: number } | null> => {
    const payload = {
      lang: `${lang}_${country}`,
      deviceType: "desktop",
      country,
      pageName: "search-results",
      ddoKey: "refineSearch",
      sortBy: "",
      subsearch: "",
      from,
      jobs: true,
      counts: true,
      all_fields: ["category", "country", "state", "city"],
      size: PAGE_SIZE,
      clearAll: false,
      jdsource: "facets",
      isSliderEnable: false,
      siteType: "external",
      keywords: "",
      global: true,
      selected_fields: {},
      locationData: {},
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "*/*",
      Origin: baseUrl,
      Referer: searchUrl,
      "User-Agent": "Mozilla/5.0",
    };
    if (csrfToken) {
      headers["x-csrf-token"] = csrfToken;
    }
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const resp = await fetch(widgetsUrl, {
        method: "POST",
        signal: controller.signal,
        headers,
        body: JSON.stringify(payload),
      });

      if (!resp.ok) return null;

      const body = (await resp.json()) as PhenomWidgetResponse;

      // Extract jobs — check known paths in order of likelihood
      const rs = body.refineSearch;
      let jobs: PhenomJob[] | undefined;
      let totalHits: number | undefined;

      if (rs) {
        if (rs.data?.jobs) {
          jobs = rs.data.jobs;
          totalHits = rs.data.totalHits ?? rs.totalHits;
        } else if (rs.jobs) {
          jobs = rs.jobs;
          totalHits = rs.totalHits;
        }
      }
      if (!jobs && body.jobs) {
        jobs = body.jobs;
      }

      return {
        jobs: jobs ?? [],
        totalHits: totalHits ?? (jobs?.length ?? 0),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  };

  // ── Step 3: Fetch first page + fan out remaining pages ────────────────
  try {
    const first = await makeWidgetRequest(0);
    if (!first || first.jobs.length === 0) return [];

    const results: RawJobPosting[] = [];

    // Process first page jobs
    for (const job of first.jobs) {
      const posting = convertJob(job, c.company, baseUrl);
      if (posting) results.push(posting);
    }

    const totalHits = first.totalHits;
    if (totalHits <= first.jobs.length) return results;

    // Fan out remaining pages (from=100, from=200, ...)
    const offsets: number[] = [];
    for (let offset = first.jobs.length; offset < totalHits; offset += PAGE_SIZE) {
      offsets.push(offset);
    }

    // Limit concurrency with sequential batches for simplicity
    const BATCH_SIZE = 4;
    for (let i = 0; i < offsets.length; i += BATCH_SIZE) {
      const batch = offsets.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map((offset) => makeWidgetRequest(offset)),
      );
      for (const result of settled) {
        if (result.status === "fulfilled" && result.value) {
          for (const job of result.value.jobs) {
            const posting = convertJob(job, c.company, baseUrl);
            if (posting) results.push(posting);
          }
        }
      }
    }

    return results;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Job conversion
// ---------------------------------------------------------------------------

/** Convert a raw Phenom job object into a RawJobPosting. Returns null if the
 *  job has no ID or the title isn't relevant. */
function convertJob(
  job: PhenomJob,
  company: string,
  baseUrl: string,
): RawJobPosting | null {
  const atsId = job.jobId ?? job.id;
  if (!atsId) return null;

  const title = (job.title ?? job.jobTitle ?? "").trim();
  if (!title || !isRelevant(title)) return null;

  // Resolve URL
  let url = job.jobUrl ?? job.url;
  if (!url || typeof url !== "string") {
    url = `${baseUrl}/job/${atsId}`;
  } else if (!url.startsWith("http://") && !url.startsWith("https://")) {
    url = `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;
  }

  // Location: compose from city/state/country
  const location = [job.city, job.state, job.country]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(", ") || "Unknown";

  // Description: prefer `description` over `descriptionTeaser`
  const rawDescription = job.description ?? job.descriptionTeaser ?? "";
  const rawText = typeof rawDescription === "string"
    ? rawDescription.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    : "";

  return {
    title,
    company,
    location,
    description_url: url,
    raw_text: rawText,
  };
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

/**
 * PhenomCareersCollector — job listings from companies using the Phenom
 * (PhenomPeople) careers platform widget API.
 */
export class PhenomCareersCollector implements IJobCollector {
  readonly name = "Phenom Careers";
  readonly source = "phenom";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = COMPANIES.map((c) => fetchPhenomCompany(c));

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }
}
