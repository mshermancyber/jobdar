import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface SearchQuery {
  query: string;
  location?: string;
}

const SEARCHES: SearchQuery[] = JOB_KEYWORDS.map((q) => ({ query: q }));

export class JobBoardsCollector implements IJobCollector {
  readonly name = "JobBoards";
  readonly source = "job-boards";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = [
      this.fetchUSAJobs(),
      this.fetchGoogleCareers(),
      this.fetchCareerBuilder(),
      this.fetchZipRecruiter(),
      this.fetchMonster(),
      this.fetchSimplyHired(),
    ];

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  // ── USAJobs (real public API, most reliable) ──────────────────────────

  private async fetchUSAJobs(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < Math.min(SEARCHES.length, 4); i++) {
      if (i > 0) await delay(1500);
      try {
        const url = `https://data.usajobs.gov/api/search?Keyword=${encodeURIComponent(SEARCHES[i].query)}&ResultsPerPage=50`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              "User-Agent": process.env.USAJOBS_EMAIL || "jobdar",
              "Authorization-Key": process.env.USAJOBS_API_KEY || "",
              Host: "data.usajobs.gov",
            },
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) continue;

        const body = (await response.json()) as USAJobsResponse;
        const items = body?.SearchResult?.SearchResultItems ?? [];
        for (const item of items) {
          const match = item?.MatchedObjectDescriptor;
          if (!match?.PositionTitle) continue;
          results.push({
            title: match.PositionTitle,
            company: match.OrganizationName || match.DepartmentName || "US Government",
            location: match.PositionLocationDisplay || "USA",
            description_url: match.PositionURI || match.ApplyURI?.[0] || "",
            raw_text: match.QualificationSummary || match.UserArea?.Details?.MajorDuties?.join(" ") || "",
          });
        }
      } catch {
        // skip
      }
    }

    return results;
  }

  // ── Google Careers ────────────────────────────────────────────────────

  private async fetchGoogleCareers(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    try {
      const url =
        "https://careers.google.com/api/v3/search/?page_size=50&q=software%20engineer";
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);

      let response: Response;
      try {
        response = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json", "User-Agent": UA },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) return [];

      const body = (await response.json()) as GoogleCareersResponse;
      const jobs = body?.jobs ?? [];
      for (const job of jobs) {
        results.push({
          title: job.title || "Unknown",
          company: "Google",
          location:
            job.locations?.map((l: GoogleLocation) => l.display).join(", ") ||
            "Unknown",
          description_url: job.apply_url || `https://careers.google.com/jobs/results/${job.id}/`,
          raw_text: job.description?.replace(/<[^>]+>/g, "") || "",
        });
      }
    } catch {
      // skip
    }

    return results;
  }

  // ── CareerBuilder (RSS) ───────────────────────────────────────────────

  private async fetchCareerBuilder(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < Math.min(SEARCHES.length, 4); i++) {
      if (i > 0) await delay(2000);
      try {
        const url = `https://www.careerbuilder.com/jobs?keywords=${encodeURIComponent(SEARCHES[i].query)}&sort=date_desc`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: "text/html",
              "User-Agent": UA,
            },
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) continue;

        const html = await response.text();
        results.push(...this.parseCBHtml(html));
      } catch {
        // skip
      }
    }

    return results;
  }

  private parseCBHtml(html: string): RawJobPosting[] {
    const results: RawJobPosting[] = [];
    const cardRegex =
      /data-job-title="([^"]*)"[^>]*data-job-company-name="([^"]*)"[^>]*data-job-location="([^"]*)"[^>]*data-job-url="([^"]*)"/gi;

    let match: RegExpExecArray | null;
    while ((match = cardRegex.exec(html)) !== null) {
      results.push({
        title: match[1].trim(),
        company: match[2].trim() || "Unknown",
        location: match[3].trim() || "Unknown",
        description_url: match[4].startsWith("http")
          ? match[4]
          : `https://www.careerbuilder.com${match[4]}`,
        raw_text: "",
      });
    }

    if (results.length === 0) {
      const titleRegex =
        /class="[^"]*data-results-title[^"]*"[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([^<]+)</gi;
      const companyRegex =
        /class="[^"]*data-results-content[^"]*"[^>]*>\s*<span[^>]*>([^<]+)</gi;

      const titles: { url: string; title: string }[] = [];
      while ((match = titleRegex.exec(html)) !== null) {
        titles.push({ url: match[1], title: match[2].trim() });
      }
      const companies: string[] = [];
      while ((match = companyRegex.exec(html)) !== null) {
        companies.push(match[1].trim());
      }
      for (let i = 0; i < titles.length; i++) {
        results.push({
          title: titles[i].title,
          company: companies[i] || "Unknown",
          location: "Unknown",
          description_url: titles[i].url.startsWith("http")
            ? titles[i].url
            : `https://www.careerbuilder.com${titles[i].url}`,
          raw_text: "",
        });
      }
    }

    return results;
  }

  // ── ZipRecruiter (RSS) ────────────────────────────────────────────────

  private async fetchZipRecruiter(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < Math.min(SEARCHES.length, 4); i++) {
      if (i > 0) await delay(2000);
      try {
        const url = `https://www.ziprecruiter.com/jobs-search?search=${encodeURIComponent(SEARCHES[i].query)}&location=&radius=25&days=3`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: "text/html",
              "User-Agent": UA,
              "Accept-Language": "en-US,en;q=0.9",
            },
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) continue;

        const html = await response.text();
        results.push(...this.parseZRHtml(html));
      } catch {
        // skip
      }
    }

    return results;
  }

  private parseZRHtml(html: string): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    const titleRegex =
      /class="[^"]*job_link[^"]*"[^>]*href="([^"]*)"[^>]*>\s*([^<]+)/gi;
    const companyRegex =
      /class="[^"]*t_org_link[^"]*"[^>]*>\s*([^<]+)/gi;
    const locationRegex =
      /class="[^"]*t_location[^"]*"[^>]*>\s*([^<]+)/gi;

    const titles: { url: string; title: string }[] = [];
    let match: RegExpExecArray | null;
    while ((match = titleRegex.exec(html)) !== null) {
      titles.push({ url: match[1], title: match[2].trim() });
    }
    const companies: string[] = [];
    while ((match = companyRegex.exec(html)) !== null) {
      companies.push(match[1].trim());
    }
    const locations: string[] = [];
    while ((match = locationRegex.exec(html)) !== null) {
      locations.push(match[1].trim());
    }

    for (let i = 0; i < titles.length; i++) {
      results.push({
        title: titles[i].title,
        company: companies[i] || "Unknown",
        location: locations[i] || "Unknown",
        description_url: titles[i].url,
        raw_text: "",
      });
    }

    return results;
  }

  // ── Monster ───────────────────────────────────────────────────────────

  private async fetchMonster(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < Math.min(SEARCHES.length, 4); i++) {
      if (i > 0) await delay(2000);
      try {
        const q = SEARCHES[i].query.replace(/ /g, "-");
        const url = `https://www.monster.com/jobs/search?q=${encodeURIComponent(SEARCHES[i].query)}&where=&page=1&so=m.h.s`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: "text/html",
              "User-Agent": UA,
              "Accept-Language": "en-US,en;q=0.9",
            },
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) continue;

        const html = await response.text();
        results.push(...this.parseMonsterHtml(html));
      } catch {
        // skip
      }
    }

    return results;
  }

  private parseMonsterHtml(html: string): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    const scriptRegex = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    let match: RegExpExecArray | null;
    while ((match = scriptRegex.exec(html)) !== null) {
      try {
        const data = JSON.parse(match[1]);
        if (data["@type"] === "ItemList" && Array.isArray(data.itemListElement)) {
          for (const item of data.itemListElement) {
            const job = item.item || item;
            if (job["@type"] !== "JobPosting") continue;
            results.push({
              title: job.title || "Unknown",
              company: job.hiringOrganization?.name || "Unknown",
              location: job.jobLocation?.address?.addressLocality || "Unknown",
              description_url: job.url || "",
              raw_text: (job.description || "").replace(/<[^>]+>/g, ""),
            });
          }
        } else if (data["@type"] === "JobPosting") {
          results.push({
            title: data.title || "Unknown",
            company: data.hiringOrganization?.name || "Unknown",
            location: data.jobLocation?.address?.addressLocality || "Unknown",
            description_url: data.url || "",
            raw_text: (data.description || "").replace(/<[^>]+>/g, ""),
          });
        }
      } catch {
        // invalid JSON-LD, skip
      }
    }

    return results;
  }

  // ── SimplyHired ───────────────────────────────────────────────────────

  private async fetchSimplyHired(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < Math.min(SEARCHES.length, 3); i++) {
      if (i > 0) await delay(2000);
      try {
        const url = `https://www.simplyhired.com/search?q=${encodeURIComponent(SEARCHES[i].query)}&l=`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: "text/html",
              "User-Agent": UA,
              "Accept-Language": "en-US,en;q=0.9",
            },
          });
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) continue;

        const html = await response.text();
        results.push(...this.parseMonsterHtml(html));
      } catch {
        // skip
      }
    }

    return results;
  }
}

// ── USAJobs API types ─────────────────────────────────────────────────────

interface USAJobsResponse {
  SearchResult?: {
    SearchResultItems?: USAJobsItem[];
  };
}

interface USAJobsItem {
  MatchedObjectDescriptor?: {
    PositionTitle?: string;
    OrganizationName?: string;
    DepartmentName?: string;
    PositionLocationDisplay?: string;
    PositionURI?: string;
    ApplyURI?: string[];
    QualificationSummary?: string;
    UserArea?: {
      Details?: {
        MajorDuties?: string[];
      };
    };
  };
}

// ── Google Careers API types ──────────────────────────────────────────────

interface GoogleLocation {
  display: string;
}

interface GoogleCareersResponse {
  jobs?: {
    id?: string;
    title?: string;
    locations?: GoogleLocation[];
    apply_url?: string;
    description?: string;
  }[];
}
