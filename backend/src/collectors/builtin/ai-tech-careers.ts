import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { fetchRenderedHTML } from "./browser-helper.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";
const KW = plus(JOB_KEYWORDS[0]);

// ---------------------------------------------------------------------------
// Shared helpers for the dominant ATS platforms used by AI labs, large tech,
// and defense contractors.  These mirror the helpers in enterprise-careers.ts.
// ---------------------------------------------------------------------------

const UA = "JobDar/1.0";
const SEARCH_KEYWORDS = JOB_KEYWORDS;

// ---- Greenhouse ----

interface GreenhouseJob {
  title?: string;
  location?: { name?: string };
  absolute_url?: string;
  content?: string;
}

interface GreenhouseResponse {
  jobs?: GreenhouseJob[];
}

async function fetchGreenhouse(
  board: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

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

    const body = (await response.json()) as GreenhouseResponse;
    const jobs = (body?.jobs ?? []).filter(j => isRelevant(j.title ?? ""));
    return jobs.slice(0, 50).map((j) => ({
      title: j.title ?? "Unknown",
      company,
      location: j.location?.name ?? "Unknown",
      description_url: j.absolute_url ?? "",
      raw_text: j.content?.replace(/<[^>]+>/g, "") ?? "",
    }));
  } catch {
    return [];
  }
}

// ---- Lever ----

interface LeverPosting {
  text?: string;
  categories?: { location?: string };
  applyUrl?: string;
  descriptionPlain?: string;
}

async function fetchLever(
  board: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://api.lever.co/v0/postings/${board}?limit=50&mode=json`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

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

    const body = (await response.json()) as LeverPosting[];
    return body.filter(p => isRelevant(p.text ?? "")).map((p) => ({
      title: p.text ?? "Unknown",
      company,
      location: p.categories?.location ?? "Unknown",
      description_url: p.applyUrl ?? "",
      raw_text: p.descriptionPlain ?? "",
    }));
  } catch {
    return [];
  }
}

// ---- Ashby ----

interface AshbyJob {
  title?: string;
  location?: string;
  employmentType?: string;
  id?: string;
  descriptionHtml?: string;
  publishedAt?: string;
}

interface AshbyResponse {
  jobs?: AshbyJob[];
}

async function fetchAshby(
  board: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${board}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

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

    const body = (await response.json()) as AshbyResponse;
    const jobs = (body?.jobs ?? []).filter(j => isRelevant(j.title ?? ""));
    return jobs.slice(0, 50).map((j) => ({
      title: j.title ?? "Unknown",
      company,
      location: j.location ?? "Unknown",
      description_url: `https://jobs.ashbyhq.com/${board}/${j.id ?? ""}`,
      raw_text: j.descriptionHtml?.replace(/<[^>]+>/g, "") ?? "",
    }));
  } catch {
    return [];
  }
}

// ---- Workday ----

interface WorkdayJob {
  title?: string;
  locationsText?: string;
  externalPath?: string;
  externalDescription?: string;
}

interface WorkdayResponse {
  jobPostings?: WorkdayJob[];
}

async function fetchWorkdayAPI(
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
          method: "POST", signal: controller.signal,
          headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" },
          body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: kw }),
        });
      } finally { clearTimeout(timeout); }
      if (!response.ok) continue;
      const body = (await response.json()) as WorkdayResponse;
      for (const j of body?.jobPostings ?? []) {
        const key = j.externalPath ?? j.title ?? "";
        if (seen.has(key)) continue;
        seen.add(key);
        const relevantTitle = j.title ?? "Unknown";
        if (!isRelevant(relevantTitle)) continue;
        let desc = j.externalDescription?.replace(/<[^>]+>/g, "") ?? "";
        const jobUrl = j.externalPath ? `https://${host}/${site}/job/${encodeURIComponent(j.externalPath.split("/").pop() ?? "")}` : "";
        let location = j.locationsText ?? "Unknown";
        const needsDetail = (!desc || /^\d+ Locations$/i.test(location)) && j.externalPath && detailFetches < MAX_DETAIL_FETCHES;
        if (needsDetail) {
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
        allResults.push({ title: relevantTitle, company, location, description_url: jobUrl, raw_text: desc });
      }
    } catch { /* continue */ }
  }
  return allResults;
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

/**
 * AiTechCareersCollector — job listings from 45 companies across three
 * categories: AI Labs & AI-First Companies (20), Large Tech not already
 * in EnterpriseCareers (15), and Defense & Intelligence Contractors not
 * already in EnterpriseCareers (10).
 */
export class AiTechCareersCollector implements IJobCollector {
  readonly name = "AiTechCareers";
  readonly source = "ai-tech-careers";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = [
      // ===== AI LABS & AI-FIRST COMPANIES (20) =====
      this.fetchOpenAI(),
      this.fetchAnthropic(),
      this.fetchXAI(),
      this.fetchDeepMind(),
      this.fetchCohere(),
      this.fetchMistralAI(),
      this.fetchStabilityAI(),
      this.fetchInflectionAI(),
      this.fetchHuggingFace(),
      this.fetchScaleAI(),
      this.fetchDatabricks(),
      this.fetchPalantir(),
      this.fetchAnduril(),
      this.fetchShieldAI(),
      this.fetchC3AI(),
      this.fetchDataRobot(),
      this.fetchWeightsAndBiases(),
      this.fetchRunwayML(),
      this.fetchMidjourney(),
      this.fetchCharacterAI(),

      // ===== LARGE TECH NOT ALREADY COVERED (15) =====
      this.fetchNVIDIA(),
      this.fetchAMD(),
      this.fetchQualcomm(),
      this.fetchBroadcom(),
      this.fetchTesla(),
      this.fetchSpaceX(),
      this.fetchNetflix(),
      this.fetchUber(),
      this.fetchAirbnb(),
      this.fetchStripe(),
      this.fetchSnowflake(),
      this.fetchCrowdStrike(),
      this.fetchPaloAltoNetworks(),
      this.fetchServiceNow(),
      this.fetchWorkday(),

      // ===== DEFENSE & INTELLIGENCE CONTRACTORS (10) =====
      this.fetchL3Harris(),
      this.fetchBAESystems(),
      this.fetchLeidos(),
      this.fetchSAIC(),
      this.fetchBoozAllen(),
      this.fetchCACI(),
      this.fetchManTech(),
      this.fetchPeraton(),
      this.fetchKBR(),
      this.fetchHII(),

      // ===== FOREIGN-HQ (LEVER) =====
      this.fetchMercedesBenz(),
    ];

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  // ======================== AI LABS & AI-FIRST (20) ========================

  private async fetchOpenAI(): Promise<RawJobPosting[]> {
    return fetchAshby("openai", "OpenAI");
  }

  private async fetchAnthropic(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("anthropic", "Anthropic");
  }

  private async fetchXAI(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("xai", "xAI");
  }

  private async fetchDeepMind(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("deepmind", "Google DeepMind");
  }

  // Cohere (Ashby)
  private async fetchCohere(): Promise<RawJobPosting[]> {
    return fetchAshby("cohere", "Cohere");
  }

  private async fetchMistralAI(): Promise<RawJobPosting[]> {
    return fetchLever("mistral", "Mistral AI");
  }

  private async fetchStabilityAI(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("stabilityai", "Stability AI");
  }

  // Inflection AI (Greenhouse)
  private async fetchInflectionAI(): Promise<RawJobPosting[]> {
    try {
      return await fetchGreenhouse("inflectionai", "Inflection AI");
    } catch { return []; }
  }

  // Hugging Face (Workable)
  private async fetchHuggingFace(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch("https://apply.workable.com/api/v3/accounts/huggingface/jobs", {
          method: "POST",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "User-Agent": "JobDar/1.0",
          },
          body: JSON.stringify({ query: "", location: [], department: [], worktype: [], remote: [] }),
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const body = (await response.json()) as { results?: Array<{ title?: string; shortcode?: string; url?: string; location?: { city?: string; country?: string } }> };
      return (body.results ?? [])
        .filter(j => isRelevant(j.title ?? ""))
        .map(j => ({
          title: j.title ?? "Unknown",
          company: "Hugging Face",
          location: [j.location?.city, j.location?.country].filter(Boolean).join(", ") || "Remote",
          description_url: j.url ?? `https://apply.workable.com/huggingface/j/${j.shortcode ?? ""}/`,
          raw_text: j.title ?? "",
        }));
    } catch {
      return [];
    }
  }

  private async fetchScaleAI(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("scaleai", "Scale AI");
  }

  private async fetchDatabricks(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("databricks", "Databricks");
  }

  private async fetchPalantir(): Promise<RawJobPosting[]> {
    return fetchLever("palantir", "Palantir");
  }

  // Anduril Industries (Greenhouse)
  private async fetchAnduril(): Promise<RawJobPosting[]> {
    try {
      return await fetchGreenhouse("andurilindustries", "Anduril Industries");
    } catch { return []; }
  }

  private async fetchShieldAI(): Promise<RawJobPosting[]> {
    return fetchLever("shieldai", "Shield AI");
  }

  // C3.ai (Greenhouse)
  private async fetchC3AI(): Promise<RawJobPosting[]> {
    try {
      return await fetchGreenhouse("c3iot", "C3.ai");
    } catch { return []; }
  }

  // DataRobot (Workday)
  private async fetchDataRobot(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkdayAPI("datarobot.wd1.myworkdayjobs.com", "DataRobot_External_Careers", "DataRobot");
    } catch { return []; }
  }

  // Weights & Biases — acquired by CoreWeave, hiring through CoreWeave careers
  private async fetchWeightsAndBiases(): Promise<RawJobPosting[]> {
    return [];
  }

  // Runway ML (Ashby)
  private async fetchRunwayML(): Promise<RawJobPosting[]> {
    try {
      return await fetchAshby("runway-ml", "Runway ML");
    } catch { return []; }
  }

  // Midjourney (Ashby)
  private async fetchMidjourney(): Promise<RawJobPosting[]> {
    try {
      return await fetchAshby("midjourney", "Midjourney");
    } catch { return []; }
  }

  // Character.AI (Ashby)
  private async fetchCharacterAI(): Promise<RawJobPosting[]> {
    try {
      return await fetchAshby("character", "Character.AI");
    } catch { return []; }
  }

  // ======================== LARGE TECH (15) ========================

  private async fetchNVIDIA(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "nvidia.wd5.myworkdayjobs.com",
      "NVIDIAExternalCareerSite",
      "NVIDIA",
    );
  }

  // AMD — iCIMS (Playwright)
  private async fetchAMD(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers-amd.icims.com/jobs/search?ss=1&searchKeyword=security",
        ".iCIMS_JobsTable",
        15000,
      );
      const results: RawJobPosting[] = [];
      const jobMatches = html.matchAll(/<a[^>]*href="([^"]*\/jobs\/\d+[^"]*)"[^>]*>([^<]+)<\/a>/gi);
      for (const m of jobMatches) {
        const href = m[1].startsWith("http") ? m[1] : `https://careers-amd.icims.com${m[1]}`;
        const title = m[2].trim();
        if (title && isRelevant(title)) {
          results.push({ title, company: "AMD", location: "Unknown", description_url: href, raw_text: title });
        }
      }
      return results;
    } catch (e) {
      console.error("[ai-tech-careers] AMD error:", e);
      return [];
    }
  }

  // Qualcomm — Eightfold ATS (Playwright)
  private async fetchQualcomm(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers.qualcomm.com/careers?pid=446718403854&sort_by=timestamp",
        "[class*='position'], [class*='job'], [class*='card']",
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*(?:\/careers\/|\/careers\?)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Qualcomm",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://careers.qualcomm.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // Broadcom (Workday)
  private async fetchBroadcom(): Promise<RawJobPosting[]> {
    try {
      return await fetchWorkdayAPI(
        "broadcom.wd1.myworkdayjobs.com",
        "External_Career",
        "Broadcom",
      );
    } catch {
      return [];
    }
  }

  // Tesla — Playwright headless browser
  private async fetchTesla(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://www.tesla.com/careers/search?query=security",
        "[class*='job'], [class*='result'], [class*='listing']",
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*\/careers\/job\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Tesla",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://www.tesla.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchSpaceX(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("spacex", "SpaceX");
  }

  // Netflix — Playwright headless browser
  private async fetchNetflix(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://jobs.netflix.com/search?q=security",
        "[class*='job'], [class*='card'], [class*='position']",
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
          company: "Netflix",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://jobs.netflix.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  // Uber — Playwright headless browser
  private async fetchUber(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://www.uber.com/us/en/careers/list/?query=security",
        "[class*='job'], [class*='card'], [class*='listing']",
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*\/careers\/list\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Uber",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://www.uber.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchAirbnb(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("airbnb", "Airbnb");
  }

  private async fetchStripe(): Promise<RawJobPosting[]> {
    return fetchGreenhouse("stripe", "Stripe");
  }

  // Snowflake — Phenom (Playwright headless browser)
  private async fetchSnowflake(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        "https://careers.snowflake.com/us/en/search-results?keywords=security",
        "[class*='job'], [class*='card'], [class*='result']",
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*(?:\/job\/|\/us\/en\/job\/)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "Snowflake",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://careers.snowflake.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchCrowdStrike(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "crowdstrike.wd5.myworkdayjobs.com",
      "crowdstrikecareers",
      "CrowdStrike",
    );
  }

  // Palo Alto Networks (Workday)
  private async fetchPaloAltoNetworks(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "paloaltonetworks.wd5.myworkdayjobs.com",
      "panwexternalcareers",
      "Palo Alto Networks",
    );
  }

  // ServiceNow (SmartRecruiters API)
  private async fetchServiceNow(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(
          "https://api.smartrecruiters.com/v1/companies/ServiceNow/postings?q=security&limit=100",
          {
            signal: controller.signal,
            headers: {
              Accept: "application/json",
              "User-Agent": "JobDar/1.0",
            },
          },
        );
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const body = (await response.json()) as { content?: Array<{ name?: string; ref?: string; location?: { city?: string; country?: string } }> };
      return (body.content ?? [])
        .filter(j => isRelevant(j.name ?? ""))
        .map(j => ({
          title: j.name ?? "Unknown",
          company: "ServiceNow",
          location: [j.location?.city, j.location?.country].filter(Boolean).join(", ") || "Unknown",
          description_url: j.ref ?? "",
          raw_text: j.name ?? "",
        }));
    } catch {
      return [];
    }
  }

  private async fetchWorkday(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "workday.wd5.myworkdayjobs.com",
      "Workday",
      "Workday",
    );
  }

  // ======================== DEFENSE & INTELLIGENCE (10) ========================

  private async fetchL3Harris(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch("https://careers.l3harris.com/en/search-jobs/security", {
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
        const linkMatch = li.match(/<a[^>]*href="(\/en\/job\/[^"]+)"[^>]*>/);
        if (!linkMatch) continue;
        const textContent = li.replace(/<[^>]+>/g, "\n");
        const textNodes = textContent.split("\n").map(s => s.trim()).filter(s => s.length > 5);
        if (textNodes.length < 1) continue;
        const title = textNodes[0];
        if (!isRelevant(title)) continue;
        results.push({
          title,
          company: "L3Harris",
          location: textNodes.length > 1 ? textNodes[1] : "Unknown",
          description_url: `https://careers.l3harris.com${linkMatch[1]}`,
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchBAESystems(): Promise<RawJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(`https://jobs.baesystems.com/global/en/search-results?keywords=${KW}`, {
          signal: controller.signal,
          headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return [];
      const html = await response.text();

      // Extract titles and jobSeqNo values from embedded JSON in the HTML
      const titleRegex = /"title":"([^"]*?)"/gi;
      const seqRegex = /"jobSeqNo":"([^"]+)"/g;
      const cityRegex = /"city":"([^"]*)"/g;

      const titles: string[] = [];
      const seqNos: string[] = [];
      const cities: string[] = [];

      let m: RegExpExecArray | null;
      while ((m = titleRegex.exec(html)) !== null) titles.push(m[1]);
      while ((m = seqRegex.exec(html)) !== null) seqNos.push(m[1]);
      while ((m = cityRegex.exec(html)) !== null) cities.push(m[1]);

      const results: RawJobPosting[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < titles.length; i++) {
        const title = titles[i];
        if (seen.has(title)) continue;
        seen.add(title);
        if (!isRelevant(title)) continue;
        const jobSeqNo = i < seqNos.length ? seqNos[i] : "";
        const city = i < cities.length ? cities[i] : "Unknown";
        results.push({
          title,
          company: "BAE Systems",
          location: city || "Unknown",
          description_url: jobSeqNo ? `https://jobs.baesystems.com/global/en/job/${jobSeqNo}` : "",
          raw_text: title,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchLeidos(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "leidos.wd5.myworkdayjobs.com",
      "External",
      "Leidos",
    );
  }

  // SAIC — Playwright headless browser
  private async fetchSAIC(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        `https://jobs.saic.com/search/${KW}/jobs`,
        "[class*='job'], [class*='card'], [class*='result']",
      );
      const results: RawJobPosting[] = [];
      const linkRegex = /<a[^>]*href="([^"]*\/job[s]?\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = linkRegex.exec(html)) !== null) {
        const href = match[1];
        const innerText = match[2].replace(/<[^>]+>/g, "").trim();
        if (!innerText || innerText.length < 3) continue;
        if (!isRelevant(innerText)) continue;
        results.push({
          title: innerText,
          company: "SAIC",
          location: "Unknown",
          description_url: href.startsWith("http") ? href : `https://jobs.saic.com${href}`,
          raw_text: innerText,
        });
      }
      return results;
    } catch {
      return [];
    }
  }

  private async fetchBoozAllen(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "bah.wd1.myworkdayjobs.com",
      "BAH_Jobs",
      "Booz Allen Hamilton",
    );
  }

  private async fetchCACI(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "caci.wd1.myworkdayjobs.com",
      "External",
      "CACI International",
    );
  }

  private async fetchManTech(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "mantech.wd1.myworkdayjobs.com",
      "External",
      "ManTech International",
    );
  }

  // Peraton — iCIMS (Playwright)
  private async fetchPeraton(): Promise<RawJobPosting[]> {
    try {
      const html = await fetchRenderedHTML(
        `https://careers-peraton.icims.com/jobs/search?ss=1&searchKeyword=${KW}`,
        ".iCIMS_JobsTable",
        15000,
      );
      const results: RawJobPosting[] = [];
      const jobMatches = html.matchAll(/<a[^>]*href="([^"]*\/jobs\/\d+[^"]*)"[^>]*>([^<]+)<\/a>/gi);
      for (const m of jobMatches) {
        const href = m[1].startsWith("http") ? m[1] : `https://careers-peraton.icims.com${m[1]}`;
        const title = m[2].trim();
        if (title && isRelevant(title)) {
          results.push({ title, company: "Peraton", location: "Unknown", description_url: href, raw_text: title });
        }
      }
      return results;
    } catch (e) {
      console.error("[ai-tech-careers] Peraton error:", e);
      return [];
    }
  }

  private async fetchKBR(): Promise<RawJobPosting[]> {
    return fetchWorkdayAPI(
      "kbr.wd5.myworkdayjobs.com",
      "KBR_Careers",
      "KBR",
    );
  }

  private async fetchHII(): Promise<RawJobPosting[]> {
    return [];
  }

  // ======================== FOREIGN-HQ (LEVER) ========================

  private async fetchMercedesBenz(): Promise<RawJobPosting[]> {
    return fetchLever("mbrdna", "Mercedes-Benz R&D NA");
  }
}
