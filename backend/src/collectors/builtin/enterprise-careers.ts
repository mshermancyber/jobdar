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

const HTML_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Shared TalentBrew HTML scraper (used by Lockheed Martin, Kaiser Permanente, Chevron). */
async function fetchTalentBrew(
  baseUrl: string,
  company: string,
  searchTerm = JOB_KEYWORDS[0],
): Promise<RawJobPosting[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/search-jobs/${searchTerm}`, {
        signal: controller.signal,
        headers: { "User-Agent": HTML_UA },
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) return [];
    const html = await response.text();

    // Extract the search results section between the list and pagination
    const sectionMatch = html.match(/id="search-results-list"([\s\S]*?)id="pagination"/);
    if (!sectionMatch) return [];
    const section = sectionMatch[1];

    const results: RawJobPosting[] = [];
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let liMatch: RegExpExecArray | null;
    while ((liMatch = liRegex.exec(section)) !== null) {
      const li = liMatch[1];
      // Find job link
      const linkMatch = li.match(/<a[^>]*href="(\/job\/[^"]+)"[^>]*>/);
      if (!linkMatch) continue;
      const href = linkMatch[1];

      // Extract text nodes by stripping all HTML tags
      const textContent = li.replace(/<[^>]+>/g, "\n");
      const textNodes = textContent
        .split("\n")
        .map(s => s.trim())
        .filter(s => s.length > 5);

      if (textNodes.length < 1) continue;
      const title = textNodes[0];
      const location = textNodes.length > 1 ? textNodes[1] : "Unknown";

      if (!isRelevant(title)) continue;
      results.push({
        title,
        company,
        location,
        description_url: `${baseUrl}${href}`,
        raw_text: title,
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Shared Workday-careers fetch.
 * Workday exposes a JSON endpoint at:
 *   https://{host}/wday/cxs/{site}/{site}/jobs
 */
const SEARCH_KEYWORDS = JOB_KEYWORDS;

async function fetchWorkday(
  host: string,
  site: string,
  company: string,
): Promise<RawJobPosting[]> {
  const tenant = host.split(".")[0];
  const url = `https://${host}/wday/cxs/${tenant}/${site}/jobs`;
  const seen = new Set<string>();
  const allResults: RawJobPosting[] = [];
  let detailFetches = 0;
  const MAX_DETAIL_FETCHES = 30; // cap per company to bound runtime

  for (const kw of SEARCH_KEYWORDS) {
    try {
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
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          },
          body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: kw }),
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) continue;
      const body = (await response.json()) as WorkdayResponse;
      for (const j of body?.jobPostings ?? []) {
        const key = j.externalPath ?? j.title ?? "";
        if (seen.has(key)) continue;
        seen.add(key);
        const title = j.title ?? "Unknown";
        if (!isRelevant(title)) continue;
        let location = j.locationsText ?? "Unknown";
        let desc = j.externalDescription?.replace(/<[^>]+>/g, "") ?? "";
        if ((/^\d+ Locations$/i.test(location) || !desc) && j.externalPath && detailFetches < MAX_DETAIL_FETCHES) {
          detailFetches++;
          try {
            const ctrl2 = new AbortController();
            const t2 = setTimeout(() => ctrl2.abort(), 10_000);
            try {
              const r2 = await fetch(`https://${host}/wday/cxs/${tenant}/${site}${j.externalPath}`, { signal: ctrl2.signal, headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" } });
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
        allResults.push({
          title,
          company,
          location,
          description_url: j.externalPath ? `https://${host}/${site}/job/${encodeURIComponent(j.externalPath.split("/").pop() ?? "")}` : "",
          raw_text: desc,
        });
      }
    } catch { break; }
  }
  return allResults;
}

/**
 * Shared Eightfold-API fetch.
 * Many companies use Eightfold: https://{domain}.eightfold.ai/api/apply/v2/jobs
 */
async function fetchEightfold(
  domain: string,
  company: string,
): Promise<RawJobPosting[]> {
  const url = `https://${domain}.eightfold.ai/api/apply/v2/jobs?domain=${domain}.com&num=50`;
  const response = await fetchJSON(url);
  if (!response.ok) return [];
  const body = (await response.json()) as EightfoldResponse;
  const results = body?.results ?? [];
  return results.filter(r => isRelevant(r.title ?? "")).map((r) => ({
    title: r.title ?? "Unknown",
    company,
    location: r.location ?? "Unknown",
    description_url: r.url ?? "",
    raw_text: r.description ?? "",
  }));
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

interface EightfoldResponse {
  results?: EightfoldResult[];
}
interface EightfoldResult {
  title?: string;
  location?: string;
  url?: string;
  description?: string;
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
 * Collector that fetches job listings from 50 top non-bank enterprises
 * across seven sectors: Tech, Healthcare, Consulting, Insurance/Financial
 * Services, Defense/Aerospace, Retail/Consumer, and Energy.
 */
export class EnterpriseCareersCollector implements IJobCollector {
  readonly name = "EnterpriseCareers";
  readonly source = "enterprise-careers";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = [
      // ── Tech (10) ─────────────────────────────────────────────────────────
      this.fetchGoogle(),
      this.fetchAmazon(),
      this.fetchMicrosoft(),
      this.fetchApple(),
      this.fetchMeta(),
      this.fetchSalesforce(),
      this.fetchOracle(),
      this.fetchIBM(),
      this.fetchCisco(),
      this.fetchIntel(),

      // ── Healthcare (10) ───────────────────────────────────────────────────
      this.fetchUnitedHealth(),
      this.fetchCVSHealth(),
      this.fetchElevance(),
      this.fetchHCA(),
      this.fetchCigna(),
      this.fetchHumana(),
      this.fetchKaiser(),
      this.fetchMayoClinic(),
      this.fetchClevelandClinic(),
      this.fetchJohnsHopkins(),

      // ── Consulting (5) ────────────────────────────────────────────────────
      this.fetchMcKinsey(),
      this.fetchDeloitte(),
      this.fetchPwC(),
      this.fetchEY(),
      this.fetchKPMG(),

      // ── Insurance / Financial Services (12) ───────────────────────────────
      this.fetchBlackRock(),
      this.fetchFidelity(),
      this.fetchVanguard(),
      this.fetchStateStreet(),
      this.fetchAIG(),
      this.fetchMetLife(),
      this.fetchPrudential(),
      this.fetchAllstate(),
      this.fetchProgressive(),
      this.fetchBerkshireHathaway(),
      this.fetchTravelers(),
      this.fetchNationwide(),
      this.fetchUSAA(),
      this.fetchHartford(),
      this.fetchGuardianLife(),
      this.fetchAflac(),
      this.fetchLibertyMutual(),
      this.fetchFannieMae(),
      this.fetchFreddieMac(),
      this.fetchMoodys(),
      this.fetchMassMutual(),

      // ── Defense / Aerospace (6) ───────────────────────────────────────────
      this.fetchLockheedMartin(),
      this.fetchRaytheon(),
      this.fetchBoeing(),
      this.fetchNorthropGrumman(),
      this.fetchGeneralDynamics(),
      this.fetchHII(),

      // ── Retail / Consumer (6) ─────────────────────────────────────────────
      this.fetchWalmart(),
      this.fetchTarget(),
      this.fetchCostco(),
      this.fetchHomeDepot(),
      this.fetchProcterGamble(),
      this.fetchFord(),

      // ── Energy (7) ────────────────────────────────────────────────────────
      this.fetchExxonMobil(),
      this.fetchChevron(),
      this.fetchConocoPhillips(),
      this.fetchDukeEnergy(),
      this.fetchNextEraEnergy(),
      this.fetchPhillips66(),
      this.fetchDominionEnergy(),
    ];

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TECH (10)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Google (Greenhouse-style API) ─────────────────────────────────────────

  private async fetchGoogle(): Promise<RawJobPosting[]> {
    try {
      // Google uses a custom careers API; the closest public endpoint is their
      // careers search API used by the careers.google.com SPA.
      const url =
        "https://careers.google.com/api/v3/search/?degree_type_id=any&employment_type_id=any&jlo=&jlo_id=any&page=1&page_size=50&q=";
      const response = await fetchJSON(url);
      if (!response.ok) return [];
      const body = (await response.json()) as GoogleResponse;
      const jobs = body?.jobs ?? [];
      return jobs.map((j) => ({
        title: j.title ?? "Unknown",
        company: "Google",
        location: j.location ?? "Unknown",
        description_url: j.apply_url ?? `https://careers.google.com/jobs/results/${j.id ?? ""}`,
        raw_text: j.description?.replace(/<[^>]+>/g, "") ?? "",
      }));
    } catch {
      return [];
    }
  }

  // ── Amazon ────────────────────────────────────────────────────────────────

  private async fetchAmazon(): Promise<RawJobPosting[]> {
    try {
      // Amazon uses a custom jobs API
      const url =
        "https://www.amazon.jobs/en-gb/search.json?result_limit=50&sort=recent";
      const response = await fetchJSON(url);
      if (!response.ok) return [];
      const body = (await response.json()) as AmazonResponse;
      const jobs = body?.jobs ?? [];
      return jobs.map((j) => ({
        title: j.title ?? "Unknown",
        company: "Amazon",
        location: j.location ?? j.city ?? "Unknown",
        description_url: j.url_next_step ??
          (j.id_icims ? `https://www.amazon.jobs/en-gb/jobs/${j.id_icims}` : ""),
        raw_text: j.description_short?.replace(/<[^>]+>/g, "") ?? "",
      }));
    } catch {
      return [];
    }
  }

  // ── Microsoft ─────────────────────────────────────────────────────────────

  private async fetchMicrosoft(): Promise<RawJobPosting[]> {
    try {
      // Microsoft careers search API
      const url =
        "https://gcsservices.careers.microsoft.com/search/api/v1/search?lc=United+States&l=en&pg=1&pgSz=50&s=recent";
      const response = await fetchJSON(url);
      if (!response.ok) return [];
      const body = (await response.json()) as MicrosoftResponse;
      const jobs = body?.operationResult?.result?.jobs ?? [];
      return jobs.map((j) => ({
        title: j.title ?? "Unknown",
        company: "Microsoft",
        location: j.properties?.locations?.join(", ") ?? "Unknown",
        description_url: j.properties?.url ?? "",
        raw_text: j.properties?.description?.replace(/<[^>]+>/g, "") ?? "",
      }));
    } catch {
      return [];
    }
  }

  // ── Apple ─────────────────────────────────────────────────────────────────

  private async fetchApple(): Promise<RawJobPosting[]> {
    try {
      // Apple jobs search API
      const url =
        "https://jobs.apple.com/en-us/api/search?sort=relevance&page=1&locale=en-us&size=50";
      const response = await fetchJSON(url);
      if (!response.ok) return [];
      const body = (await response.json()) as AppleResponse;
      const jobs = body?.searchResults ?? [];
      return jobs.map((j) => ({
        title: j.positionTitle ?? "Unknown",
        company: "Apple",
        location: j.locations?.map((l: { name?: string }) => l.name).join(", ") ?? "Unknown",
        description_url: j.url ?? `https://jobs.apple.com/en-us/details/${j.jobId ?? ""}`,
        raw_text: j.jobSummary?.replace(/<[^>]+>/g, "") ?? "",
      }));
    } catch {
      return [];
    }
  }

  // ── Meta ──────────────────────────────────────────────────────────────────

  private async fetchMeta(): Promise<RawJobPosting[]> {
    try {
      // Meta careers API (Greenhouse-backed)
      return await fetchGreenhouse("facebook", "Meta");
    } catch {
      return [];
    }
  }

  // ── Salesforce (Workday) ──────────────────────────────────────────────────

  private async fetchSalesforce(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "salesforce.wd12.myworkdayjobs.com",
        "External_Career_Site",
        "Salesforce",
      );
    } catch {
      return [];
    }
  }

  // ── Oracle (Workday) ──────────────────────────────────────────────────────

  private async fetchOracle(): Promise<RawJobPosting[]> {
    try {
      // Oracle uses their own HCM (obviously) but has Workday for some depts;
      // primary careers API is Oracle HCM Cloud.
      const url =
        "https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=all&limit=50";
      const response = await fetchJSON(url);
      if (!response.ok) return [];
      const body = (await response.json()) as OracleResponse;
      const items = body?.items ?? [];
      return items.map((item) => ({
        title: item.Title ?? "Unknown",
        company: "Oracle",
        location: item.PrimaryLocation ?? "Unknown",
        description_url: `https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions?requisitionId=${
          item.RequisitionId ?? ""
        }`,
        raw_text: item.JobDescription ?? "",
      }));
    } catch {
      return [];
    }
  }

  // ── IBM (Playwright headless browser) ──────────────────────────────────────

  private async fetchIBM(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        `https://www.ibm.com/careers/search?field_keyword=${KW}&field_keyword_text=${KW}`,
        "[class*='job'], [class*='card']",
      );
      const results: RawJobPosting[] = [];
      // Look for links to /careers/job/ with nearby title text
      const linkRegex = /<a[^>]*href="([^"]*\/careers\/job\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        const fullUrl = href.startsWith("http") ? href : `https://www.ibm.com${href}`;
        results.push({
          title: innerText,
          company: "IBM",
          location: "Unknown",
          description_url: fullUrl,
          raw_text: innerText,
        });
      }
      return results.filter(r => isRelevant(r.title));
    } catch {
      return [];
    }
  }

  // ── Cisco (Workday) ────────────────────────────────────────────────────────

  private async fetchCisco(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "cisco.wd5.myworkdayjobs.com",
        "Cisco_Careers",
        "Cisco",
      );
    } catch {
      return [];
    }
  }

  // ── Intel (Workday) ───────────────────────────────────────────────────────

  private async fetchIntel(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "intel.wd1.myworkdayjobs.com",
        "External",
        "Intel",
      );
    } catch {
      return [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HEALTHCARE (10)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── UnitedHealth Group (TalentBrew) ─────────────────────────────────────────

  private async fetchUnitedHealth(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://careers.unitedhealthgroup.com", "UnitedHealth Group");
  }

  // ── CVS Health (Workday) ───────────────────────────────────────────────────

  private async fetchCVSHealth(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "cvshealth.wd1.myworkdayjobs.com",
        "CVS_Health_Careers",
        "CVS Health",
      );
    } catch {
      return [];
    }
  }

  // ── Elevance Health (Anthem) (Workday) ────────────────────────────────────

  private async fetchElevance(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "elevancehealth.wd1.myworkdayjobs.com",
        "ANT",
        "Elevance Health (Anthem)",
      );
    } catch {
      return [];
    }
  }

  // ── HCA Healthcare (Workday) ───────────────────────────────────────────────

  private async fetchHCA(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "hcahealthcare.wd3.myworkdayjobs.com",
        "hcacareers",
        "HCA Healthcare",
      );
    } catch {
      return [];
    }
  }

  // ── Cigna (Workday) ───────────────────────────────────────────────────────

  private async fetchCigna(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "cigna.wd5.myworkdayjobs.com",
        "cignacareers",
        "Cigna",
      );
    } catch {
      return [];
    }
  }

  // ── Humana (Workday) ───────────────────────────────────────────────────────

  private async fetchHumana(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "humana.wd5.myworkdayjobs.com",
        "Humana_External_Career_Site",
        "Humana",
      );
    } catch {
      return [];
    }
  }

  // ── Kaiser Permanente (TalentBrew HTML) ───────────────────────────────────

  private async fetchKaiser(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://www.kaiserpermanentejobs.org", "Kaiser Permanente");
  }

  // ── Mayo Clinic — Eightfold ATS, no public API ────────────────────────────

  private async fetchMayoClinic(): Promise<RawJobPosting[]> {
    return [];
  }

  // ── Cleveland Clinic (Workday) ────────────────────────────────────────────

  private async fetchClevelandClinic(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "ccf.wd1.myworkdayjobs.com",
        "ClevelandClinicCareers",
        "Cleveland Clinic",
      );
    } catch {
      return [];
    }
  }

  // ── Johns Hopkins APL (Jibe JSON API) ──────────────────────────────────────

  private async fetchJohnsHopkins(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch("https://careers.jhuapl.edu/api/jobs?limit=100", {
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "User-Agent": "JobDar/1.0",
          },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const body = (await response.json()) as JibeResponse;
      const jobs = body?.jobs ?? [];
      const results: RawJobPosting[] = [];
      for (const j of jobs) {
        const title = j.title ?? "Unknown";
        if (!isRelevant(title)) continue;
        const loc = j.location ?? "Unknown";
        const url = j.url
          ? (j.url.startsWith("http") ? j.url : `https://careers.jhuapl.edu${j.url}`)
          : "";
        results.push({
          title,
          company: "Johns Hopkins APL",
          location: loc,
          description_url: url,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CONSULTING (5)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── McKinsey & Company (Lever) ────────────────────────────────────────────

  private async fetchMcKinsey(): Promise<RawJobPosting[]> {
    try {
      return await fetchLever("mckinsey", "McKinsey & Company");
    } catch {
      return [];
    }
  }

  // ── Deloitte (RSS Feed) ──────────────────────────────────────────────────────

  private async fetchDeloitte(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://apply.deloitte.com/en_US/careers/SearchJobs/${KW}/feed/?jobRecordsPerPage=50`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const xml = await response.text();

      const results: RawJobPosting[] = [];
      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      let itemMatch: RegExpExecArray | null;
      while ((itemMatch = itemRegex.exec(xml)) !== null) {
        const item = itemMatch[1];

        // Extract title from CDATA: <title><![CDATA[Job Title Here]]></title>
        const titleMatch = item.match(/<title>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/title>/);
        const title = titleMatch ? titleMatch[1].trim() : "";
        if (!title) continue;

        // Extract link
        const linkMatch = item.match(/<link>([\s\S]*?)<\/link>/);
        const link = linkMatch ? linkMatch[1].trim() : "";

        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "Deloitte",
          location: "United States",
          description_url: link,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── PwC (Workday) ──────────────────────────────────────────────────────────

  private async fetchPwC(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "pwc.wd3.myworkdayjobs.com",
        "Global_Experienced_Careers",
        "PwC",
      );
    } catch {
      return [];
    }
  }

  // ── EY (SuccessFactors HTML scraping) ──────────────────────────────────────

  private async fetchEY(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://careers.ey.com/ey/search/?q=${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
        if (!linkMatch) continue;
        const href = linkMatch[1];
        const title = linkMatch[2].replace(/<[^>]+>/g, "").trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        const location = locMatch ? locMatch[1].trim() : "Unknown";
        results.push({
          title,
          company: "EY",
          location,
          description_url: `https://careers.ey.com${href}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── KPMG (WordPress HTML) ──────────────────────────────────────────────────

  private async fetchKPMG(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://www.kpmguscareers.com/job-search/?keyword=${KW}&spage=1`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();

      const results: RawJobPosting[] = [];
      // Match job card links: <a href="/jobdetail/?jobId=NNNNN" class="box-shadow ...">
      const cardRegex = /<a[^>]*href="(\/jobdetail\/\?jobId=\d+)"[^>]*class="box-shadow[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
      let cardMatch: RegExpExecArray | null;
      while ((cardMatch = cardRegex.exec(html)) !== null) {
        const href = cardMatch[1];
        const cardBody = cardMatch[2];

        // Strip all HTML/SVG tags and extract text nodes
        const textContent = cardBody.replace(/<[^>]+>/g, "\n");
        const textNodes = textContent
          .split("\n")
          .map(s => s.trim())
          .filter(s => s.length > 0);

        // Text nodes order: career-level, department, title, location-count, title-dup, dept-dup, full-location
        if (textNodes.length < 3) continue;
        const title = textNodes[2];
        const location = textNodes.length >= 7 ? textNodes[6] : (textNodes.length >= 4 ? textNodes[3] : "Unknown");

        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "KPMG",
          location,
          description_url: `https://www.kpmguscareers.com${href}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // INSURANCE / FINANCIAL SERVICES (10)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── BlackRock (Workday) ────────────────────────────────────────────────────

  private async fetchBlackRock(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "blackrock.wd1.myworkdayjobs.com",
        "BlackRock_Professional",
        "BlackRock",
      );
    } catch {
      return [];
    }
  }

  // ── Fidelity Investments (Workday) ────────────────────────────────────────

  private async fetchFidelity(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "fmr.wd1.myworkdayjobs.com",
        "FidelityCareers",
        "Fidelity Investments",
      );
    } catch {
      return [];
    }
  }

  // ── Vanguard (Workday) ─────────────────────────────────────────────────────

  private async fetchVanguard(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "vanguard.wd5.myworkdayjobs.com",
        "Vanguard_External",
        "Vanguard",
      );
    } catch {
      return [];
    }
  }

  // ── State Street (Workday) ────────────────────────────────────────────────

  private async fetchStateStreet(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "statestreet.wd1.myworkdayjobs.com",
        "Global",
        "State Street",
      );
    } catch {
      return [];
    }
  }

  // ── AIG (Workday) ─────────────────────────────────────────────────────────

  private async fetchAIG(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "aig.wd1.myworkdayjobs.com",
        "AIG",
        "AIG",
      );
    } catch {
      return [];
    }
  }

  // ── MetLife (Lever) ────────────────────────────────────────────────────────

  private async fetchMetLife(): Promise<RawJobPosting[]> {
    try {
      return await fetchLever("metlife", "MetLife");
    } catch {
      return [];
    }
  }

  // ── Prudential Financial (Workday) ────────────────────────────────────────

  private async fetchPrudential(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "pru.wd5.myworkdayjobs.com",
        "Careers",
        "Prudential Financial",
      );
    } catch {
      return [];
    }
  }

  // ── Allstate (Workday) ────────────────────────────────────────────────────

  private async fetchAllstate(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "allstate.wd5.myworkdayjobs.com",
        "allstate_careers",
        "Allstate",
      );
    } catch {
      return [];
    }
  }

  // ── Progressive (Playwright headless browser) ─────────────────────────────

  private async fetchProgressive(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        `https://careers.progressive.com/search/jobs/?q=${KW}`,
        "[class*='job'], [class*='result']",
      );
      const results: RawJobPosting[] = [];
      // Parse rendered HTML for job listing links and titles
      const linkRegex = /<a[^>]*href="([^"]*\/job[s]?\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        const fullUrl = href.startsWith("http") ? href : `https://careers.progressive.com${href}`;
        results.push({
          title: innerText,
          company: "Progressive",
          location: "Unknown",
          description_url: fullUrl,
          raw_text: innerText,
        });
      }
      return results.filter(r => isRelevant(r.title));
    } catch {
      return [];
    }
  }

  // ── Berkshire Hathaway — subsidiaries hire independently, no unified API ──

  private async fetchBerkshireHathaway(): Promise<RawJobPosting[]> {
    return [];
  }

  // ── Travelers (Workday) ──────────────────────────────────────────────────

  private async fetchTravelers(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "travelers.wd5.myworkdayjobs.com",
        "External",
        "Travelers",
      );
    } catch {
      return [];
    }
  }

  // ── Nationwide (Workday) ─────────────────────────────────────────────────

  private async fetchNationwide(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "nationwide.wd1.myworkdayjobs.com",
        "Nationwide_Career",
        "Nationwide",
      );
    } catch {
      return [];
    }
  }

  // ── USAA (Workday) ───────────────────────────────────────────────────────

  private async fetchUSAA(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "usaa.wd1.myworkdayjobs.com",
        "USAAJOBSWD",
        "USAA",
      );
    } catch {
      return [];
    }
  }

  // ── Guardian Life (Workday) ────────────────────────────────────────────────

  private async fetchGuardianLife(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "guardianlife.wd5.myworkdayjobs.com",
        "Guardian-Life-Careers",
        "Guardian Life",
      );
    } catch {
      return [];
    }
  }

  // ── The Hartford (Workday) ─────────────────────────────────────────────────

  private async fetchHartford(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "thehartford.wd5.myworkdayjobs.com",
        "Careers_External",
        "The Hartford",
      );
    } catch {
      return [];
    }
  }

  // ── Aflac (SuccessFactors HTML scraping) ─────────────────────────────────

  private async fetchAflac(): Promise<RawJobPosting[]> {
    try {
      const url = "https://careers.aflac.com/search/?q=security&startrow=0";
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(url, {
          signal: controller.signal,
          headers: {
            Accept: "text/html",
            "User-Agent": "JobDar/1.0",
          },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();

      const results: RawJobPosting[] = [];
      const rowRegex = /<tr class="data-row"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const titleMatch = row.match(/<a[^>]*class="jobTitle-link"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/);
        if (!titleMatch) continue;
        const href = titleMatch[1];
        const title = titleMatch[2].replace(/<[^>]+>/g, "").trim();
        const spanMatches = row.match(/<span[^>]*>([\s\S]*?)<\/span>/g);
        let location = "Unknown";
        if (spanMatches && spanMatches.length >= 2) {
          location = spanMatches[1].replace(/<[^>]+>/g, "").trim();
        }
        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "Aflac",
          location,
          description_url: `https://careers.aflac.com${href}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── Liberty Mutual (Eightfold API) ────────────────────────────────────────

  private async fetchLibertyMutual(): Promise<RawJobPosting[]> {
    const seen = new Set<string>();
    const allResults: RawJobPosting[] = [];

    for (const kw of SEARCH_KEYWORDS) {
      try {
        const url = `https://searchjobs.libertymutualgroup.com/api/apply/v2/jobs?domain=libertymutual.com&num=50&query=${encodeURIComponent(kw)}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15_000);
        let response: Response;
        try {
          response = await fetch(url, {
            signal: controller.signal,
            headers: {
              Accept: "application/json",
              "User-Agent": "JobDar/1.0",
            },
          });
        } finally {
          clearTimeout(timeout);
        }
        if (!response.ok) continue;
        const body = (await response.json()) as LibertyMutualResponse;
        const jobs = body?.positions ?? body?.results ?? [];
        for (const j of jobs) {
          const title = j.name ?? j.title ?? "Unknown";
          if (seen.has(title)) continue;
          seen.add(title);
          if (!isRelevant(title)) continue;
          allResults.push({
            title,
            company: "Liberty Mutual",
            location: j.location ?? "Unknown",
            description_url: j.url ?? j.canonicalPositionUrl ?? "",
            raw_text: j.description?.replace(/<[^>]+>/g, "") ?? title,
          });
        }
      } catch { /* continue */ }
    }
    return allResults;
  }

  // ── Fannie Mae (Workday) ──────────────────────────────────────────────────

  private async fetchFannieMae(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "fanniemae.wd1.myworkdayjobs.com",
        "FannieMaeCareers",
        "Fannie Mae",
      );
    } catch {
      return [];
    }
  }

  // ── Freddie Mac (Workday) ─────────────────────────────────────────────────

  private async fetchFreddieMac(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "freddiemac.wd5.myworkdayjobs.com",
        "External",
        "Freddie Mac",
      );
    } catch {
      return [];
    }
  }

  // ── Moody's (SuccessFactors HTML scraping) ────────────────────────────────

  private async fetchMoodys(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch("https://career8.successfactors.com/career?career_company=MoodysProd", {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/);
        if (!linkMatch) continue;
        const title = linkMatch[2].trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        results.push({
          title,
          company: "Moody's",
          location: locMatch ? locMatch[1].trim() : "Unknown",
          description_url: linkMatch[1].startsWith("http") ? linkMatch[1] : `https://career8.successfactors.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── MassMutual (TalentBrew HTML scraping) ─────────────────────────────────

  private async fetchMassMutual(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://careers.massmutual.com", "MassMutual", `${KW}/724/1`);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DEFENSE / AEROSPACE (5)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Lockheed Martin (TalentBrew HTML) ─────────────────────────────────────

  private async fetchLockheedMartin(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://www.lockheedmartinjobs.com", "Lockheed Martin");
  }

  // ── Raytheon / RTX (Workday) ────────────────────────────────────────────────

  private async fetchRaytheon(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "globalhr.wd5.myworkdayjobs.com",
        "REC_RTX_Ext_Gateway",
        "Raytheon (RTX)",
      );
    } catch {
      return [];
    }
  }

  // ── Boeing (Workday) ──────────────────────────────────────────────────────

  private async fetchBoeing(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "boeing.wd1.myworkdayjobs.com",
        "EXTERNAL_CAREERS",
        "Boeing",
      );
    } catch {
      return [];
    }
  }

  // ── Northrop Grumman (Workday) ─────────────────────────────────────────────

  private async fetchNorthropGrumman(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "ngc.wd1.myworkdayjobs.com",
        "Northrop_Grumman_External_Site",
        "Northrop Grumman",
      );
    } catch {
      return [];
    }
  }

  // ── General Dynamics IT (Workday) ──────────────────────────────────────────

  private async fetchGeneralDynamics(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "gdit.wd5.myworkdayjobs.com",
        "External_Career_Site",
        "General Dynamics IT",
      );
    } catch {
      return [];
    }
  }

  // ── HII (Huntington Ingalls Industries) (SuccessFactors HTML scraping) ────

  private async fetchHII(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://jobs.hii-tsd.com/search/?q=${KW}&sortColumn=referencedate&sortDirection=desc`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
        if (!linkMatch) continue;
        const href = linkMatch[1];
        const title = linkMatch[2].replace(/<[^>]+>/g, "").trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        const location = locMatch ? locMatch[1].trim() : "Unknown";
        results.push({
          title,
          company: "HII",
          location,
          description_url: href.startsWith("http") ? href : `https://jobs.hii-tsd.com${href}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RETAIL / CONSUMER (5)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Walmart (Workday) ──────────────────────────────────────────────────────

  private async fetchWalmart(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "walmart.wd504.myworkdayjobs.com",
        "WalmartExternal",
        "Walmart",
      );
    } catch {
      return [];
    }
  }

  // ── Target (Workday) ──────────────────────────────────────────────────────

  private async fetchTarget(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "target.wd5.myworkdayjobs.com",
        "targetcareers",
        "Target",
      );
    } catch {
      return [];
    }
  }

  // ── Costco — custom ATS, no public API ──────────────────────────────────────

  private async fetchCostco(): Promise<RawJobPosting[]> {
    return [];
  }

  // ── Home Depot (Workday) ──────────────────────────────────────────────────

  private async fetchHomeDepot(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "homedepot.wd5.myworkdayjobs.com",
        "CareerDepot",
        "Home Depot",
      );
    } catch {
      return [];
    }
  }

  // ── Procter & Gamble (Workday) ──────────────────────────────────────────────

  private async fetchProcterGamble(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "pg.wd5.myworkdayjobs.com",
        "1000",
        "Procter & Gamble",
      );
    } catch {
      return [];
    }
  }

  // ── Ford (TalentBrew HTML scraping) ───────────────────────────────────────

  private async fetchFord(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://careers.ford.com", "Ford");
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ENERGY (7)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── ExxonMobil (SuccessFactors HTML scraping) ──────────────────────────────

  private async fetchExxonMobil(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://jobs.exxonmobil.com/search/?q=${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/);
        if (!linkMatch) continue;
        const title = linkMatch[2].trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        results.push({
          title,
          company: "ExxonMobil",
          location: locMatch ? locMatch[1].trim() : "Unknown",
          description_url: `https://jobs.exxonmobil.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── Chevron (TalentBrew HTML scraping) ─────────────────────────────────────

  private async fetchChevron(): Promise<RawJobPosting[]> {
    return fetchTalentBrew("https://careers.chevron.com", "Chevron", "security");
  }

  // ── ConocoPhillips (Workday) ──────────────────────────────────────────────

  private async fetchConocoPhillips(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "conocophillips.wd1.myworkdayjobs.com",
        "External",
        "ConocoPhillips",
      );
    } catch {
      return [];
    }
  }

  // ── Duke Energy (Workday) ─────────────────────────────────────────────────

  private async fetchDukeEnergy(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "dukeenergy.wd1.myworkdayjobs.com",
        "Search",
        "Duke Energy",
      );
    } catch {
      return [];
    }
  }

  // ── NextEra Energy (SuccessFactors HTML scraping) ──────────────────────────

  private async fetchNextEraEnergy(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://jobs.nexteraenergy.com/search/?q=${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/);
        if (!linkMatch) continue;
        const title = linkMatch[2].trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        results.push({
          title,
          company: "NextEra Energy",
          location: locMatch ? locMatch[1].trim() : "Unknown",
          description_url: `https://jobs.nexteraenergy.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── Phillips 66 (SuccessFactors HTML scraping) ────────────────────────────

  private async fetchPhillips66(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://careers.phillips66.com/search/?q=${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/);
        if (!linkMatch) continue;
        const title = linkMatch[2].trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        results.push({
          title,
          company: "Phillips 66",
          location: locMatch ? locMatch[1].trim() : "Unknown",
          description_url: `https://careers.phillips66.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── Dominion Energy (SuccessFactors HTML scraping) ────────────────────────

  private async fetchDominionEnergy(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://careers.dominionenergy.com/search/?q=${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": HTML_UA },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const results: RawJobPosting[] = [];
      const rowRegex = /<tr[^>]*class="data-row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRegex.exec(html)) !== null) {
        const row = rowMatch[1];
        const linkMatch = row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/);
        if (!linkMatch) continue;
        const title = linkMatch[2].trim();
        if (!isRelevant(title)) continue;
        const locMatch = row.match(/class="[^"]*jobLocation[^"]*"[^>]*>([^<]+)/);
        results.push({
          title,
          company: "Dominion Energy",
          location: locMatch ? locMatch[1].trim() : "Unknown",
          description_url: `https://careers.dominionenergy.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }
}

// ── Custom response shapes for big-tech custom APIs ─────────────────────────

interface GoogleResponse {
  jobs?: GoogleJob[];
}
interface GoogleJob {
  id?: string;
  title?: string;
  location?: string;
  apply_url?: string;
  description?: string;
}

interface AmazonResponse {
  jobs?: AmazonJob[];
}
interface AmazonJob {
  title?: string;
  location?: string;
  city?: string;
  url_next_step?: string;
  id_icims?: string;
  description_short?: string;
}

interface MicrosoftResponse {
  operationResult?: {
    result?: {
      jobs?: MicrosoftJob[];
    };
  };
}
interface MicrosoftJob {
  title?: string;
  properties?: {
    locations?: string[];
    url?: string;
    description?: string;
  };
}

interface AppleResponse {
  searchResults?: AppleJob[];
}
interface AppleJob {
  positionTitle?: string;
  jobId?: string;
  url?: string;
  locations?: { name?: string }[];
  jobSummary?: string;
}

interface OracleResponse {
  items?: OracleItem[];
}
interface OracleItem {
  Title?: string;
  PrimaryLocation?: string;
  RequisitionId?: string;
  JobDescription?: string;
}

interface LibertyMutualResponse {
  positions?: LibertyMutualJob[];
  results?: LibertyMutualJob[];
}
interface LibertyMutualJob {
  name?: string;
  title?: string;
  location?: string;
  url?: string;
  canonicalPositionUrl?: string;
  description?: string;
}

interface JibeResponse {
  jobs?: JibeJob[];
}
interface JibeJob {
  title?: string;
  location?: string;
  url?: string;
}
