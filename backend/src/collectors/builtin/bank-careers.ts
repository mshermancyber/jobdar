import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { execSync } from "node:child_process";
import { fetchRenderedHTML } from "./browser-helper.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";
const KW = plus(JOB_KEYWORDS[0]);

// ── Shared fetch helpers ────────────────────────────────────────────────────

function curlJSON(url: string, method = "GET", body?: string): unknown {
  // Workday externalPath segments contain raw spaces/commas ("/job/Irving, Texas/...")
  // which produce an invalid HTTP request line — the server answers with an HTML
  // error page and JSON.parse throws. encodeURI is a no-op on already-clean URLs.
  const safeUrl = encodeURI(url).replace(/'/g, "%27");
  let cmd = `curl -s -m 20 -X ${method} -H 'Accept: application/json' -H 'Content-Type: application/json' -H 'User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'`;
  if (body) {
    cmd += ` -d '${body}'`;
  }
  cmd += ` '${safeUrl}'`;
  try {
    const result = execSync(cmd, {
      encoding: "utf-8",
      timeout: 25_000,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return JSON.parse(result);
  } catch (e: unknown) {
    console.error(`[curlJSON] failed: ${url.slice(0, 60)}`, (e as Error).message?.slice(0, 100));
    throw e;
  }
}

function fetchGET(url: string): unknown {
  return curlJSON(url, "GET");
}

/**
 * Shared Workday-careers fetch.
 * Workday exposes a JSON endpoint at:
 *   https://{host}/wday/cxs/{site}/{site}/jobs
 */
const SEARCH_KEYWORDS = JOB_KEYWORDS;

async function fetchWorkday(
  host: string,
  siteSlug: string,
  company: string,
): Promise<RawJobPosting[]> {
  const tenant = host.split(".")[0];
  const url = `https://${host}/wday/cxs/${tenant}/${siteSlug}/jobs`;
  const seen = new Set<string>();
  const allResults: RawJobPosting[] = [];
  let detailFetches = 0;
  const MAX_DETAIL_FETCHES = 30; // cap per company to bound runtime

  /** Process a Workday API response — mutate allResults/seen/detailFetches from closure. */
  function processResponse(raw: Record<string, unknown>, kw: string): void {
    if (raw?.errorCode) {
      console.warn(`[workday] ${company} API error for kw="${kw}": ${JSON.stringify(raw).slice(0, 150)}`);
      return;
    }
    const body = raw as WorkdayResponse;
    const postings = body?.jobPostings ?? [];
    if (kw === SEARCH_KEYWORDS[0]) console.log(`[workday] ${company}: total=${(raw as {total?: number}).total ?? "?"} first-kw=${postings.length}`);
    for (const j of postings) {
      const key = j.externalPath ?? j.title ?? "";
      if (seen.has(key)) continue;
      seen.add(key);
      const title = j.title ?? "Unknown";
      if (!isRelevant(title)) continue;
      let desc = j.externalDescription?.replace(/<[^>]+>/g, "") ?? "";
      let location = j.locationsText ?? "Unknown";
      const needsDetail = (!desc || /^\d+ Locations$/i.test(location)) && j.externalPath && detailFetches < MAX_DETAIL_FETCHES;
      if (needsDetail) {
        detailFetches++;
        try {
          const detailUrl = `https://${host}/wday/cxs/${tenant}/${siteSlug}${j.externalPath}`;
          const detail = curlJSON(detailUrl) as { jobPostingInfo?: { jobDescription?: string; location?: string; additionalLocations?: string[] } };
          const info = detail?.jobPostingInfo;
          if (!desc && info?.jobDescription) {
            desc = info.jobDescription.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
          }
          if (/^\d+ Locations$/i.test(location) && info?.location) {
            const locs = [info.location, ...(info.additionalLocations ?? [])];
            location = locs.slice(0, 5).join("; ") + (locs.length > 5 ? ` (+${locs.length - 5} more)` : "");
            if (location.length > 250) location = location.slice(0, 247) + "...";
          }
        } catch { /* skip */ }
      }
      allResults.push({
        title,
        company,
        location,
        description_url: j.externalPath ? `https://${host}/${siteSlug}/job/${encodeURIComponent(j.externalPath.split("/").pop() ?? "")}` : "",
        raw_text: desc,
      });
    }
  }

  for (const kw of SEARCH_KEYWORDS) {
    const reqBody = JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: kw });
    try {
      const raw = curlJSON(url, "POST", reqBody) as Record<string, unknown>;
      processResponse(raw, kw);
    } catch {
      // Multi-word fallback: if curlJSON throws (e.g. HTTP error), retry
      // once with the last word of a multi-word keyword phrase.
      if (kw.includes(" ")) {
        const fallbackWord = kw.split(" ").pop()!;
        if (fallbackWord && fallbackWord !== kw) {
          console.log(`[workday] ${company}: retrying kw="${kw}" with fallback "${fallbackWord}"`);
          try {
            const fallbackBody = JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: fallbackWord });
            const fallbackRaw = curlJSON(url, "POST", fallbackBody) as Record<string, unknown>;
            processResponse(fallbackRaw, kw);
          } catch {
            // fallback also failed — continue to next keyword
          }
        }
      }
      // continue to next keyword
    }
  }
  console.log(`[workday] ${company}: ${allResults.length} unique jobs across keyword searches`);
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
  const body = (fetchGET(url)) as EightfoldResponse;
  const results = body?.results ?? [];
  return results.map((r) => ({
    title: r.title ?? "Unknown",
    company,
    location: r.location ?? "Unknown",
    description_url: r.url ?? "",
    raw_text: r.description ?? "",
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

interface JPMorganResponse {
  items?: JPMorganItem[];
}

interface JPMorganItem {
  Id?: number;
  Title?: string;
  PrimaryLocation?: string;
  RequisitionId?: string;
  ExternalPostedURL?: string;
  ShortDescriptionStr?: string;
}

interface GoldmanSachsResponse {
  data?: {
    results?: GoldmanSachsResult[];
  };
}

interface GoldmanSachsResult {
  title?: string;
  location?: string;
  url?: string;
  description?: string;
}

// ── Collector ───────────────────────────────────────────────────────────────

/**
 * Collector that fetches job listings from the top 20 US bank career APIs.
 *
 * Targets:
 *   1. JPMorgan Chase      (Oracle HCM Cloud)
 *   2. Goldman Sachs        (Custom API)
 *   3. Citi                 (Eightfold AI)
 *   4. Bank of America      (Workday)
 *   5. Wells Fargo          (Workday)
 *   6. BNY Mellon           (Workday)
 *   7. Morgan Stanley       (Workday)
 *   8. U.S. Bancorp         (Workday)
 *   9. PNC Financial        (Workday)
 *  10. Truist Financial     (Workday)
 *  11. Capital One          (Workday)
 *  12. TD Bank              (Workday)
 *  13. Charles Schwab       (Workday)
 *  14. HSBC (US)            (Workday)
 *  15. Deutsche Bank (US)   (Workday)
 *  16. Barclays (US)        (Workday)
 *  17. UBS (US)             (Taleo HTML)
 *  18. RBC (US)             (Workday)
 *  19. BMO (US)             (Workday)
 */
export class BankCareersCollector implements IJobCollector {
  readonly name = "BankCareers";
  readonly source = "bank-careers";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const namedFetchers: { name: string; fn: () => Promise<RawJobPosting[]> }[] = [
      { name: "JPMorgan", fn: () => this.fetchJPMorgan() },
      { name: "GoldmanSachs", fn: () => this.fetchGoldmanSachs() },
      { name: "Citi", fn: () => this.fetchCiti() },
      { name: "BankOfAmerica", fn: () => this.fetchBankOfAmerica() },
      { name: "WellsFargo", fn: () => this.fetchWellsFargo() },
      { name: "BNYMellon", fn: () => this.fetchBNYMellon() },
      { name: "MorganStanley", fn: () => this.fetchMorganStanley() },
      { name: "USBancorp", fn: () => this.fetchUSBancorp() },
      { name: "PNC", fn: () => this.fetchPNC() },
      { name: "Truist", fn: () => this.fetchTruist() },
      { name: "CapitalOne", fn: () => this.fetchCapitalOne() },
      { name: "TDBank", fn: () => this.fetchTDBank() },
      { name: "Schwab", fn: () => this.fetchCharlesSchwab() },
      { name: "HSBC", fn: () => this.fetchHSBC() },
      { name: "DeutscheBank", fn: () => this.fetchDeutscheBank() },
      { name: "Barclays", fn: () => this.fetchBarclays() },
      { name: "UBS", fn: () => this.fetchUBS() },
      { name: "RBC", fn: () => this.fetchRBC() },
      { name: "BMO", fn: () => this.fetchBMO() },
    ];

    for (const nf of namedFetchers) {
      try {
        const jobs = await nf.fn();
        console.log(`[bank-careers] ${nf.name}: ${jobs.length} jobs`);
        results.push(...jobs);
      } catch (err) {
        console.error(`[bank-careers] ${nf.name} rejected:`, err);
      }
    }

    return results;
  }

  // ── 1. JPMorgan Chase (Oracle HCM Cloud) ──────────────────────────────────

  private async fetchJPMorgan(): Promise<RawJobPosting[]> {
    const keywords = [...JOB_KEYWORDS, ""];
    const seen = new Set<string>();
    const results: RawJobPosting[] = [];
    for (const kw of keywords) {
      try {
        const kwParam = kw ? `,keyword=${encodeURIComponent(kw)}` : "";
        const url = `https://jpmc.fa.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_1,facetsList=LOCATIONS${kwParam}&limit=25`;
        const body = fetchGET(url) as { items?: { requisitionList?: JPMorganItem[] }[] };
        const reqs = body?.items?.[0]?.requisitionList ?? [];
        for (const item of reqs) {
          const title = item.Title ?? "Unknown";
          const key = item.Id?.toString() ?? item.RequisitionId ?? title;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!isRelevant(title)) continue;
          const jobId = item.Id;
          const jobUrl = jobId
            ? `https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/${jobId}`
            : "";
          let desc = item.ShortDescriptionStr ?? "";
          if (jobId) {
            try {
              const detail = fetchGET(`https://jpmc.fa.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails/${jobId}?onlyData=true`) as Record<string, unknown>;
              const extDesc = (detail?.ExternalDescriptionStr as string) ?? "";
              const orgDesc = (detail?.OrganizationDescriptionStr as string) ?? "";
              const fullDesc = (extDesc + "\n" + orgDesc).replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
              if (fullDesc) desc = fullDesc;
            } catch { /* use short description */ }
          }
          results.push({
            title: item.Title ?? "Unknown",
            company: "JPMorgan Chase",
            location: item.PrimaryLocation ?? "Unknown",
            description_url: jobUrl,
            raw_text: desc,
          });
        }
      } catch { /* continue to next keyword */ }
    }
    console.log(`[bank-careers] JPMorgan: ${results.length} jobs`);
    return results;
  }

  // ── 2. Goldman Sachs (Custom API) ─────────────────────────────────────────

  private async fetchGoldmanSachs(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        `https://higher.gs.com/roles?q=${KW}`,
        ".role-card, [data-testid]",
      );
      const results: RawJobPosting[] = [];
      // Extract <a> tags with href containing /roles/ and nearby text for titles
      const linkRegex = /<a[^>]*href="([^"]*\/roles\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        const fullUrl = href.startsWith("http") ? href : `https://higher.gs.com${href}`;
        results.push({
          title: innerText,
          company: "Goldman Sachs",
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

  // ── 3. Citi (Eightfold AI) ────────────────────────────────────────────────

  private async fetchCiti(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday("citi.wd5.myworkdayjobs.com", "2", "Citi");
    } catch {
      return [];
    }
  }

  // ── 4. Bank of America (Workday) ──────────────────────────────────────────

  private async fetchBankOfAmerica(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "ghr.wd1.myworkdayjobs.com",
        "Lateral-US",
        "Bank of America",
      );
    } catch {
      return [];
    }
  }

  // ── 5. Wells Fargo (Workday) ──────────────────────────────────────────────

  private async fetchWellsFargo(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "wf.wd1.myworkdayjobs.com",
        "WellsFargoJobs",
        "Wells Fargo",
      );
    } catch {
      return [];
    }
  }

  // ── 6. BNY Mellon (Workday) ───────────────────────────────────────────────

  private async fetchBNYMellon(): Promise<RawJobPosting[]> {
    try {
      const url = "https://eofe.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_1001,facetsList=LOCATIONS&limit=25";
      const body = fetchGET(url) as { items?: { requisitionList?: { Title?: string; PrimaryLocation?: string; ExternalPostedURL?: string }[] }[] };
      const reqs = body?.items?.[0]?.requisitionList ?? [];
      return reqs.slice(0, 50).map((item) => ({
        title: item.Title ?? "Unknown",
        company: "BNY Mellon",
        location: item.PrimaryLocation ?? "Unknown",
        description_url: item.ExternalPostedURL ?? "",
        raw_text: "",
      }));
    } catch {
      return [];
    }
  }

  // ── 7. Morgan Stanley (Workday) ───────────────────────────────────────────

  private async fetchMorganStanley(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "ms.wd5.myworkdayjobs.com",
        "External",
        "Morgan Stanley",
      );
    } catch {
      return [];
    }
  }

  // ── 8. U.S. Bancorp (Workday) ─────────────────────────────────────────────

  private async fetchUSBancorp(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "usbank.wd1.myworkdayjobs.com",
        "US_Bank_Careers",
        "U.S. Bancorp",
      );
    } catch {
      return [];
    }
  }

  // ── 9. PNC Financial (Workday) ────────────────────────────────────────────

  private async fetchPNC(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "pnc.wd5.myworkdayjobs.com",
        "External",
        "PNC Financial",
      );
    } catch {
      return [];
    }
  }

  // ── 10. Truist Financial (Workday) ────────────────────────────────────────

  private async fetchTruist(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "truist.wd1.myworkdayjobs.com",
        "Careers",
        "Truist Financial",
      );
    } catch {
      return [];
    }
  }

  // ── 11. Capital One (Workday) ─────────────────────────────────────────────

  private async fetchCapitalOne(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "capitalone.wd12.myworkdayjobs.com",
        "Capital_One",
        "Capital One",
      );
    } catch {
      return [];
    }
  }

  // ── 12. TD Bank (Workday) ─────────────────────────────────────────────────

  private async fetchTDBank(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "td.wd3.myworkdayjobs.com",
        "TD_Bank_Careers",
        "TD Bank",
      );
    } catch {
      return [];
    }
  }

  // ── 13. Charles Schwab (Workday) ──────────────────────────────────────────

  private async fetchCharlesSchwab(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://www.schwabjobs.com/search-jobs/${KW}`, {
          signal: controller.signal,
          headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();
      const sectionMatch = html.match(/id="search-results-list"([\s\S]*?)(?:id="pagination"|$)/);
      if (!sectionMatch) return [];
      const results: RawJobPosting[] = [];
      const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/g;
      let liMatch: RegExpExecArray | null;
      while ((liMatch = liRegex.exec(sectionMatch[1])) !== null) {
        const li = liMatch[1];
        const linkMatch = li.match(/<a[^>]*href="(\/job\/[^"]+)"[^>]*>/);
        if (!linkMatch) continue;
        const textContent = li.replace(/<[^>]+>/g, "\n");
        const textNodes = textContent.split("\n").map(s => s.trim()).filter(s => s.length > 5);
        if (textNodes.length < 1) continue;
        const title = textNodes[0];
        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "Charles Schwab",
          location: textNodes.length > 1 ? textNodes[1] : "Unknown",
          description_url: `https://www.schwabjobs.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchHSBC(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(
          `https://portal.careers.hsbc.com/api/apply/v2/jobs?domain=hsbc.com&query=${KW}&num=50`,
          {
            signal: controller.signal,
            headers: {
              Accept: "application/json",
              "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            },
          },
        );
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const body = (await response.json()) as { positions?: Array<{ name?: string; location?: string; canonicalPositionUrl?: string }> };
      return (body.positions ?? [])
        .filter(p => isRelevant(p.name ?? ""))
        .map(p => ({
          title: p.name ?? "Unknown",
          company: "HSBC",
          location: p.location ?? "Unknown",
          description_url: p.canonicalPositionUrl ?? "",
          raw_text: p.name ?? "",
        }));
    } catch {
      return [];
    }
  }

  // ── 15. Deutsche Bank US (Workday) ────────────────────────────────────────

  private async fetchDeutscheBank(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "db.wd3.myworkdayjobs.com",
        "DBWebsite",
        "Deutsche Bank",
      );
    } catch {
      return [];
    }
  }

  // ── 16. Barclays US (Workday) ─────────────────────────────────────────────

  private async fetchBarclays(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "barclays.wd3.myworkdayjobs.com",
        "External_Career_Site_Barclays",
        "Barclays",
      );
    } catch {
      return [];
    }
  }

  // ── 17. UBS (Taleo HTML scraping) ──────────────────────────────────────────

  private async fetchUBS(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(
          "https://jobs.ubs.com/TGnewUI/Search/home/HomeWithPreLoad?partnerid=25008&siteid=5131&PageType=searchResults&SearchType=linkquery&LinkID=6016",
          {
            signal: controller.signal,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            },
          },
        );
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      // HTML-unescape the response body so embedded JSON is parseable
      let html = await response.text();
      html = html
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\\u([\dA-Fa-f]{4})/g, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16)),
        );

      const titles = [...html.matchAll(/"QuestionName":"jobtitle","Value":"([^"]+)"/g)].map(m => m[1]);
      const locations = [...html.matchAll(/"QuestionName":"formattedaddressaliascityregionzip","Value":"([^"]+)"/g)].map(m => m[1]);
      const jobIds = [...html.matchAll(/jobid=(\d+)/g)].map(m => m[1]);

      const results: RawJobPosting[] = [];
      for (let i = 0; i < titles.length; i++) {
        const title = titles[i];
        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "UBS",
          location: locations[i] ?? "Unknown",
          description_url: `https://jobs.ubs.com/TGnewUI/Search/home/HomeWithPreLoad?partnerid=25008&siteid=5012&PageType=JobDetails&jobid=${jobIds[i] ?? ""}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // ── 18. RBC US (Workday) ──────────────────────────────────────────────────

  private async fetchRBC(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "rbc.wd3.myworkdayjobs.com",
        "RBCGLOBAL1",
        "RBC",
      );
    } catch {
      return [];
    }
  }

  // ── 20. BMO US (Workday) ──────────────────────────────────────────────────

  private async fetchBMO(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkday(
        "bmo.wd3.myworkdayjobs.com",
        "External",
        "BMO",
      );
    } catch {
      return [];
    }
  }
}
