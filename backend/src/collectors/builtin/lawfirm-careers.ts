import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { fetchRenderedHTML } from "./browser-helper.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";
const KW = plus(JOB_KEYWORDS[0]);

// ── Shared fetch helpers ────────────────────────────────────────────────────

/** Perform a GET request with a 15-second timeout and standard headers. */
async function fetchJSON(
  url: string,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "JobDar/1.0",
        ...extraHeaders,
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Shared Workday-careers fetch.
 * Workday exposes a JSON endpoint at:
 *   https://{host}/wday/cxs/{site}/{site}/jobs?limit=50
 */
// Law firms have small job boards, but searchText:"" + limit 20 only saw the
// 20 newest postings of ANY kind — targeted roles were usually missed entirely.
// Rotate targeted keywords like the other Workday collectors.
const SEARCH_KEYWORDS = JOB_KEYWORDS;

async function fetchWorkday(
  host: string,
  site: string,
  company: string,
): Promise<RawJobPosting[]> {
  const tenant = host.split(".")[0];
  const url = `https://${host}/wday/cxs/${tenant}/${site}/jobs`;
  const seen = new Set<string>();
  const results: RawJobPosting[] = [];
  let detailFetches = 0;
  const MAX_DETAIL_FETCHES = 15;

  // Inner helper: process a jobPostings array, mutating results/seen/detailFetches
  // from the enclosing closure. Extracted to avoid duplicating the loop for
  // multi-word-keyword fallback retries.
  async function processPostings(jobPostings: WorkdayJobPosting[]): Promise<void> {
    for (const j of jobPostings) {
      const key = j.externalPath ?? j.title ?? "";
      if (seen.has(key)) continue;
      seen.add(key);
      const title = j.title ?? "Unknown";
      if (!isRelevant(title)) continue;
      let desc = j.externalDescription?.replace(/<[^>]+>/g, "") ?? "";
      let location = j.locationsText ?? "Unknown";
      const jobUrl = j.externalPath ? `https://${host}${j.externalPath}` : "";
      if ((!desc || /^\d+ Locations$/i.test(location)) && j.externalPath && detailFetches < MAX_DETAIL_FETCHES) {
        detailFetches++;
        try {
          const detailUrl = `https://${host}/wday/cxs/${tenant}/${site}${j.externalPath}`;
          const ctrl2 = new AbortController();
          const t2 = setTimeout(() => ctrl2.abort(), 10_000);
          try {
            const r2 = await fetch(detailUrl, { signal: ctrl2.signal, headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" } });
            if (r2.ok) {
              const d = (await r2.json()) as { jobPostingInfo?: { jobDescription?: string; location?: string; additionalLocations?: string[] } };
              const info = d?.jobPostingInfo;
              if (!desc && info?.jobDescription) desc = info.jobDescription.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
              if (/^\d+ Locations$/i.test(location) && info?.location) {
                { const _locs = [info.location, ...(info.additionalLocations ?? [])]; location = _locs.slice(0, 5).join("; ") + (_locs.length > 5 ? ` (+${_locs.length - 5} more)` : ""); if (location.length > 250) location = location.slice(0, 247) + "..."; }
              }
            }
          } finally { clearTimeout(t2); }
        } catch { /* skip */ }
      }
      results.push({ title, company, location, description_url: jobUrl, raw_text: desc });
    }
  }

  for (const kw of SEARCH_KEYWORDS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          appliedFacets: {},
          limit: 20,
          offset: 0,
          searchText: kw,
        }),
      });
    } catch {
      clearTimeout(timeout);
      continue;
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      // On 400 with a multi-word keyword, retry once with the last word.
      // "information security" → fallback "security" (dedup handles overlap
      // with the standalone "security" keyword).
      if (response.status === 400 && kw.includes(" ")) {
        const fallback = kw.split(" ").pop()!;
        if (fallback && fallback !== kw) {
          const ctrl2 = new AbortController();
          const t2 = setTimeout(() => ctrl2.abort(), 20_000);
          let r2: Response;
          try {
            r2 = await fetch(url, {
              method: "POST",
              signal: ctrl2.signal,
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "User-Agent":
                  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
              },
              body: JSON.stringify({
                appliedFacets: {},
                limit: 20,
                offset: 0,
                searchText: fallback,
              }),
            });
          } catch {
            clearTimeout(t2);
            console.warn(
              `[lawfirm-careers] Workday fetch failed for keyword "${kw}" (status 400), fallback "${fallback}" network error`,
            );
            continue;
          } finally {
            clearTimeout(t2);
          }
          if (!r2.ok) {
            console.warn(
              `[lawfirm-careers] Workday fetch failed for keyword "${kw}" (status 400), fallback "${fallback}" returned ${r2.status}`,
            );
            continue;
          }
          const body = (await r2.json()) as WorkdayResponse;
          await processPostings(body?.jobPostings ?? []);
          continue;
        }
      }
      console.warn(
        `[lawfirm-careers] Workday fetch failed for keyword "${kw}" (status ${response.status})`,
      );
      continue;
    }

    const body = (await response.json()) as WorkdayResponse;
    await processPostings(body?.jobPostings ?? []);
  }
  return results;
}

/**
 * Shared Greenhouse-careers fetch.
 * Greenhouse API: https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs?content=true
 */
async function fetchGreenhouse(
  boardToken: string,
  company: string,
): Promise<RawJobPosting[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${boardToken}/jobs?content=true`;
  const response = await fetchJSON(url);
  if (!response.ok) return [];
  const body = (await response.json()) as GreenhouseResponse;
  const jobs = (body?.jobs ?? []).filter(j => isRelevant(j.title ?? ""));
  return jobs.map((j) => ({
    title: j.title ?? "Unknown",
    company,
    location: j.location?.name ?? "Unknown",
    description_url: j.absolute_url ?? "",
    raw_text: j.content?.replace(/<[^>]+>/g, "") ?? "",
  }));
}

/**
 * Shared Lever-careers fetch.
 * Lever API: https://api.lever.co/v0/postings/{site}?mode=json
 */
async function fetchLever(
  site: string,
  company: string,
): Promise<RawJobPosting[]> {
  const url = `https://api.lever.co/v0/postings/${site}?mode=json`;
  const response = await fetchJSON(url);
  if (!response.ok) return [];
  const body = (await response.json()) as LeverResponse;
  const postings: LeverPosting[] = (Array.isArray(body) ? body : []).filter(p => isRelevant(p.text ?? ""));
  return postings.slice(0, 50).map((p) => ({
    title: p.text ?? "Unknown",
    company,
    location: p.categories?.location ?? "Unknown",
    description_url: p.hostedUrl ?? p.applyUrl ?? "",
    raw_text: ((p.descriptionPlain || p.description || "").replace(
      /<[^>]+>/g,
      "",
    )),
  }));
}

/**
 * Shared Flair/Haley Marketing-style careers API (used by some law firms).
 * Many law firms use a career-site vendor that exposes a /jobs or /api/jobs
 * endpoint returning JSON. This generic helper tries a few common patterns.
 */
async function fetchGenericCareersAPI(
  baseUrl: string,
  company: string,
): Promise<RawJobPosting[]> {
  const response = await fetchJSON(baseUrl);
  if (!response.ok) return [];
  const body = (await response.json()) as unknown;
  const data = body as Record<string, unknown>;

  // Try to locate an array of jobs in the response
  let jobs: Array<Record<string, unknown>> = [];
  if (Array.isArray(data)) {
    jobs = data as Array<Record<string, unknown>>;
  } else if (Array.isArray(data.jobs)) {
    jobs = data.jobs as Array<Record<string, unknown>>;
  } else if (Array.isArray(data.results)) {
    jobs = data.results as Array<Record<string, unknown>>;
  } else if (Array.isArray(data.postings)) {
    jobs = data.postings as Array<Record<string, unknown>>;
  } else if (Array.isArray(data.data)) {
    jobs = data.data as Array<Record<string, unknown>>;
  }

  return jobs.slice(0, 50).map((j) => ({
    title: (j.title as string) ?? (j.name as string) ?? "Unknown",
    company,
    location: (j.location as string) ?? (j.locationsText as string) ?? "Unknown",
    description_url: (j.url as string) ?? (j.applyUrl as string) ?? "",
    raw_text: typeof j.description === "string"
      ? j.description.replace(/<[^>]+>/g, "")
      : "",
  }));
}

// ── Response type shapes ────────────────────────────────────────────────────

interface WorkdayResponse {
  jobPostings?: WorkdayJobPosting[];
}
interface WorkdayJobPosting {
  title?: string;
  locationsText?: string;
  externalPath?: string;
  externalDescription?: string;
}

interface GreenhouseResponse {
  jobs?: GreenhouseJob[];
}
interface GreenhouseJob {
  title?: string;
  location?: { name?: string };
  absolute_url?: string;
  content?: string;
}

interface LeverResponse extends Array<LeverPosting> {}
interface LeverPosting {
  text?: string;
  categories?: { location?: string };
  hostedUrl?: string;
  applyUrl?: string;
  descriptionPlain?: string;
  description?: string;
}

// ── Collector ───────────────────────────────────────────────────────────────

/**
 * Collector that fetches job listings from the top 15 US law firms.
 *
 * Targets:
 *   1. Kirkland & Ellis
 *   2. Latham & Watkins
 *   3. DLA Piper
 *   4. Baker McKenzie
 *   5. Skadden Arps
 *   6. Sullivan & Cromwell
 *   7. White & Case
 *   8. Sidley Austin
 *   9. Jones Day
 *  10. Davis Polk
 *  11. Weil Gotshal
 *  12. Simpson Thacher
 *  13. Cleary Gottlieb
 *  14. Cravath Swaine
 *  15. Paul Weiss
 */
export class LawFirmCareersCollector implements IJobCollector {
  readonly name = "LawFirmCareers";
  readonly source = "lawfirm-careers";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = [
      this.fetchKirklandEllis(),
      this.fetchLathamWatkins(),
      this.fetchDLAPiper(),
      this.fetchBakerMcKenzie(),
      this.fetchSkadden(),
      this.fetchSullivanCromwell(),
      this.fetchWhiteCase(),
      this.fetchSidleyAustin(),
      this.fetchJonesDay(),
      this.fetchDavisPolk(),
      this.fetchWeilGotshal(),
      this.fetchSimpsonThacher(),
      this.fetchClearyGottlieb(),
      this.fetchCravath(),
      this.fetchPaulWeiss(),
    ];

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  // ── 1. Kirkland & Ellis (Playwright — custom Cloudflare site) ─────────────

  private async fetchKirklandEllis(): Promise<RawJobPosting[]> {
    try {
      // Cloudflare-fronted site — challenge interstitial regularly exceeds 15s
      const html = await fetchRenderedHTML(
        "https://staffjobsus.kirkland.com/jobs/search",
        "[class*='job'], [class*='card'], [class*='result'], body",
        30000,
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*\/jobs\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Kirkland & Ellis",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://staffjobsus.kirkland.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Kirkland & Ellis error:", e);
      return [];
    }
  }

  // ── 2. Latham & Watkins (iCIMS — Playwright) ──────────────────────────────

  private async fetchLathamWatkins(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers-lw.icims.com/jobs/search?ss=1&searchKeyword=security",
        ".iCIMS_JobsTable, .col-xs-12, [class*='job'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      // iCIMS uses anchors with class iCIMS_Anchor or links containing /jobs/ paths
      const linkRegex = /<a[^>]*href="(https?:\/\/careers-lw\.icims\.com\/jobs\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Latham & Watkins",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Latham & Watkins error:", e);
      return [];
    }
  }

  // ── 3. DLA Piper (Workday) ────────────────────────────────────────────────

  private async fetchDLAPiper(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "dlapiper.wd1.myworkdayjobs.com",
        "dlapiper",
        "DLA Piper",
      );
    } catch {
      return [];
    }
  }

  // ── 4. Baker McKenzie (Avature — Playwright) ──────────────────────────────

  private async fetchBakerMcKenzie(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers.bakermckenzie.com/en_US/opportunities/SearchJobs?keyword=security",
        "[class*='opportunity'], [class*='job'], [class*='card'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      // Avature typically renders job links with opportunity paths
      const linkRegex = /<a[^>]*href="(https?:\/\/careers\.bakermckenzie\.com[^"]*(?:opportunity|job|position)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Baker McKenzie",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      // Fallback: try broader link pattern if Avature structure differs
      if (results.length === 0) {
        const fallbackRegex = /<a[^>]*href="(https?:\/\/careers\.bakermckenzie\.com\/[^"]*\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m: RegExpExecArray | null;
        while ((m = fallbackRegex.exec(html)) !== null) {
          const href = m[1];
          const innerText = m[2].replace(/<[^>]+>/g, "").trim();
          if (!innerText || innerText.length < 3) continue;
          if (!isRelevant(innerText)) continue;
          results.push({
            title: innerText,
            company: "Baker McKenzie",
            location: "Unknown",
            description_url: href,
            raw_text: innerText,
          });
        }
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Baker McKenzie error:", e);
      return [];
    }
  }

  private async fetchSkadden(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "skadden.wd5.myworkdayjobs.com",
        "Skadden_Careers",
        "Skadden Arps",
      );
    } catch {
      return [];
    }
  }

  // ── 6. Sullivan & Cromwell (Taleo — curl first, Playwright fallback) ─────

  private async fetchSullivanCromwell(): Promise<RawJobPosting[]> {
    try {
      // Try Taleo HTML via curl first (same pattern as UBS in bank-careers)
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let html: string;
      try {
        const response = await fetch(
          "https://phg.tbe.taleo.net/phg01/ats/careers/v2/searchResults?org=SULLCROM&cws=37",
          {
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            },
          },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        html = await response.text();
      } finally {
        clearTimeout(timeout);
      }
      // Unescape HTML entities
      html = html
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\\u([\dA-Fa-f]{4})/g, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16)),
        );

      const results: RawJobPosting[] = [];
      // Taleo embedded JSON pattern
      const titles = [...html.matchAll(/"QuestionName":"jobtitle","Value":"([^"]+)"/g)].map(m => m[1]);
      const locations = [...html.matchAll(/"QuestionName":"formattedaddressaliascityregionzip","Value":"([^"]+)"/g)].map(m => m[1]);
      const jobIds = [...html.matchAll(/jobid=(\d+)/g)].map(m => m[1]);

      if (titles.length > 0) {
        for (let i = 0; i < titles.length; i++) {
          const title = titles[i];
          if (!isRelevant(title)) continue;
          results.push({
            title,
            company: "Sullivan & Cromwell",
            location: locations[i] ?? "Unknown",
            description_url: `https://phg.tbe.taleo.net/phg01/ats/careers/v2/viewRequisition?org=SULLCROM&cws=37&rid=${jobIds[i] ?? ""}`,
            raw_text: title,
          });
        }
        return results;
      }

      // Fallback: try general link pattern in HTML
      const linkRegex = /<a[^>]*href="([^"]*(?:requisition|job)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Sullivan & Cromwell",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://phg.tbe.taleo.net${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      // Fallback to Playwright if curl fails
      try {
        const html = await fetchRenderedHTML(
          "https://phg.tbe.taleo.net/phg01/ats/careers/v2/searchResults?org=SULLCROM&cws=37",
          "body",
          15000,
        );
        const results: RawJobPosting[] = [];
        const linkRegex = /<a[^>]*href="([^"]*(?:requisition|job|viewRequisition)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        while ((match = linkRegex.exec(html)) !== null) {
          const href = match[1];
          const innerText = match[2].replace(/<[^>]+>/g, "").trim();
          if (!innerText || innerText.length < 3) continue;
          if (!isRelevant(innerText)) continue;
          results.push({
            title: innerText,
            company: "Sullivan & Cromwell",
            location: "Unknown",
            description_url: href.startsWith("http") ? href : `https://phg.tbe.taleo.net${href}`,
            raw_text: innerText,
          });
        }
        return results;
      } catch (e) {
        console.error("[lawfirm-careers] Sullivan & Cromwell error:", e);
        return [];
      }
    }
  }

  // ── 7. White & Case (Workday) ─────────────────────────────────────────────

  private async fetchWhiteCase(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "whitecase.wd1.myworkdayjobs.com",
        "External",
        "White & Case",
      );
    } catch {
      return [];
    }
  }

  // ── 8. Sidley Austin (iCIMS — Playwright) ─────────────────────────────────

  private async fetchSidleyAustin(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers-sidley.icims.com/jobs/search?ss=1&searchKeyword=security",
        ".iCIMS_JobsTable, .col-xs-12, [class*='job'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="(https?:\/\/careers-sidley\.icims\.com\/jobs\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Sidley Austin",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Sidley Austin error:", e);
      return [];
    }
  }

  // ── 9. Jones Day (Playwright — Cloudflare-protected) ──────────────────────

  private async fetchJonesDay(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://www.jonesday.com/en/careers",
        "[class*='career'], [class*='job'], [class*='position'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      // Jones Day careers page may list job links
      const linkRegex = /<a[^>]*href="(https?:\/\/www\.jonesday\.com[^"]*(?:careers|job|position)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Jones Day",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      // Fallback: broader link matching for any internal links with job-like text
      if (results.length === 0) {
        const fallbackRegex = /<a[^>]*href="(https?:\/\/www\.jonesday\.com\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m: RegExpExecArray | null;
        while ((m = fallbackRegex.exec(html)) !== null) {
          const href = m[1];
          const innerText = m[2].replace(/<[^>]+>/g, "").trim();
          if (!innerText || innerText.length < 3) continue;
          if (!isRelevant(innerText)) continue;
          results.push({
            title: innerText,
            company: "Jones Day",
            location: "Unknown",
            description_url: href,
            raw_text: innerText,
          });
        }
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Jones Day error:", e);
      return [];
    }
  }

  // ── 10. Davis Polk (Workday) ──────────────────────────────────────────────

  private async fetchDavisPolk(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "dpw.wd5.myworkdayjobs.com",
        "business-professionals-services-usa",
        "Davis Polk",
      );
    } catch {
      return [];
    }
  }

  // ── 11. Weil Gotshal (Workday) ────────────────────────────────────────────

  private async fetchWeilGotshal(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "weil.wd1.myworkdayjobs.com",
        "work_at_weil",
        "Weil Gotshal",
      );
    } catch {
      return [];
    }
  }

  private async fetchSimpsonThacher(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "stblaw.wd1.myworkdayjobs.com",
        "careers",
        "Simpson Thacher",
      );
    } catch {
      return [];
    }
  }

  // ── 13. Cleary Gottlieb (iCIMS — Playwright) ──────────────────────────────

  private async fetchClearyGottlieb(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers-clearygottlieb.icims.com/jobs/search?ss=1&searchKeyword=security",
        ".iCIMS_JobsTable, .col-xs-12, [class*='job'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="(https?:\/\/careers-clearygottlieb\.icims\.com\/jobs\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Cleary Gottlieb",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Cleary Gottlieb error:", e);
      return [];
    }
  }

  // ── 14. Cravath Swaine (iCIMS — Playwright) ──────────────────────────────

  private async fetchCravath(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers-cravath.icims.com/jobs/search?ss=1&searchKeyword=security",
        ".iCIMS_JobsTable, .col-xs-12, [class*='job'], body",
        15000,
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="(https?:\/\/careers-cravath\.icims\.com\/jobs\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Cravath Swaine",
          location: "Unknown",
          description_url: href,
          raw_text: innerText,
        });
      }
      return results;
    } catch (e) {
      console.error("[lawfirm-careers] Cravath error:", e);
      return [];
    }
  }

  // ── 15. Paul Weiss (Taleo — curl first, Playwright fallback) ──────────────

  private async fetchPaulWeiss(): Promise<RawJobPosting[]> {
    try {
      // Try Taleo HTML via curl first
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let html: string;
      try {
        const response = await fetch(
          "https://paulweiss.taleo.net/careersection/ex/joblist.ftl",
          {
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            },
          },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        html = await response.text();
      } finally {
        clearTimeout(timeout);
      }
      // Unescape HTML entities
      html = html
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\\u([\dA-Fa-f]{4})/g, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16)),
        );

      const results: RawJobPosting[] = [];
      // Taleo embedded JSON pattern
      const titles = [...html.matchAll(/"QuestionName":"jobtitle","Value":"([^"]+)"/g)].map(m => m[1]);
      const locations = [...html.matchAll(/"QuestionName":"formattedaddressaliascityregionzip","Value":"([^"]+)"/g)].map(m => m[1]);
      const jobIds = [...html.matchAll(/jobid=(\d+)/g)].map(m => m[1]);

      if (titles.length > 0) {
        for (let i = 0; i < titles.length; i++) {
          const title = titles[i];
          if (!isRelevant(title)) continue;
          results.push({
            title,
            company: "Paul Weiss",
            location: locations[i] ?? "Unknown",
            description_url: `https://paulweiss.taleo.net/careersection/ex/jobdetail.ftl?job=${jobIds[i] ?? ""}`,
            raw_text: title,
          });
        }
        return results;
      }

      // Fallback: try link-based parsing from the HTML page
      const linkRegex = /<a[^>]*href="([^"]*(?:jobdetail|requisition)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Paul Weiss",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://paulweiss.taleo.net${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      // Fallback to Playwright if curl fails
      try {
        const html = await fetchRenderedHTML(
          "https://paulweiss.taleo.net/careersection/ex/joblist.ftl",
          "body",
          15000,
        );
        const results: RawJobPosting[] = [];
        const linkRegex = /<a[^>]*href="([^"]*(?:jobdetail|requisition)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        while ((match = linkRegex.exec(html)) !== null) {
          const href = match[1];
          const innerText = match[2].replace(/<[^>]+>/g, "").trim();
          if (!innerText || innerText.length < 3) continue;
          if (!isRelevant(innerText)) continue;
          results.push({
            title: innerText,
            company: "Paul Weiss",
            location: "Unknown",
            description_url: href.startsWith("http") ? href : `https://paulweiss.taleo.net${href}`,
            raw_text: innerText,
          });
        }
        return results;
      } catch (e) {
        console.error("[lawfirm-careers] Paul Weiss error:", e);
        return [];
      }
    }
  }
}
