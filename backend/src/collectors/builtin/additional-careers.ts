import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";
const KW = plus(JOB_KEYWORDS[0]);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const UA = "JobDar/1.0";

// ---- Oracle HCM ----

interface OracleHCMJob {
  Title?: string;
  ExternalDescriptionStr?: string;
  PrimaryLocation?: string;
}

interface OracleHCMResponse {
  items?: OracleHCMJob[];
}

async function fetchOracleHCM(
  host: string,
  siteNumber: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=all&limit=50&finder=findReqs;siteNumber=${siteNumber},keyword=${KW}`;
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

    const body = (await response.json()) as OracleHCMResponse;
    const items = body?.items ?? [];
    return items
      .filter((j) => isRelevant(j.Title ?? ""))
      .map((j) => ({
        title: j.Title ?? "Unknown",
        company,
        location: j.PrimaryLocation ?? "Unknown",
        description_url: url,
        raw_text: j.ExternalDescriptionStr?.replace(/<[^>]+>/g, "") ?? "",
      }));
  } catch {
    return [];
  }
}

// ---- SmartRecruiters ----

interface SmartRecruitersContent {
  name?: string;
  company?: { name?: string };
  location?: { city?: string; region?: string; country?: string };
  ref?: string;
  jobAd?: { sections?: { jobDescription?: { text?: string } } };
}

interface SmartRecruitersResponse {
  content?: SmartRecruitersContent[];
}

async function fetchSmartRecruiters(
  companyId: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://api.smartrecruiters.com/v1/companies/${companyId}/postings?q=${KW}&limit=100`;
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

    const body = (await response.json()) as SmartRecruitersResponse;
    return (body.content ?? [])
      .filter((j) => isRelevant(j.name ?? ""))
      .map((j) => ({
        title: j.name ?? "Unknown",
        company,
        location: [j.location?.city, j.location?.region, j.location?.country]
          .filter(Boolean)
          .join(", ") || "Unknown",
        description_url: j.ref ?? "",
        raw_text: j.jobAd?.sections?.jobDescription?.text?.replace(/<[^>]+>/g, "") ?? "",
      }));
  } catch {
    return [];
  }
}

// ---- Eightfold ----

interface EightfoldPosition {
  name?: string;
  location?: string;
  url?: string;
  job_description?: string;
}

interface EightfoldResponse {
  positions?: EightfoldPosition[];
}

async function fetchEightfold(
  domain: string,
  company: string,
): Promise<RawJobPosting[]> {
  try {
    const url = `https://${domain}.eightfold.ai/api/apply/v2/jobs`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": UA,
        },
        body: JSON.stringify({ query: JOB_KEYWORDS[0], num_results: 50 }),
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) return [];

    const body = (await response.json()) as EightfoldResponse;
    return (body.positions ?? [])
      .filter((j) => isRelevant(j.name ?? ""))
      .map((j) => ({
        title: j.name ?? "Unknown",
        company,
        location: j.location ?? "Unknown",
        description_url: j.url ?? "",
        raw_text: j.job_description?.replace(/<[^>]+>/g, "") ?? "",
      }));
  } catch {
    return [];
  }
}

// ---- Eightfold PCSX / SmartApply (paginated GET) ----

interface EightfoldPCSXPosition {
  name?: string;
  locations?: string[];
  standardizedLocations?: string[];
  canonicalPositionUrl?: string;
  positionUrl?: string;
  job_description?: string;
}

interface EightfoldPCSXResponse {
  data?: {
    positions?: EightfoldPCSXPosition[];
    count?: number;
  };
}

interface EightfoldSmartApplyResponse {
  positions?: EightfoldPCSXPosition[];
  count?: number;
}

const EF_PAGE_SIZE = 10;

async function fetchEightfoldPaged(
  slug: string,
  domain: string,
  company: string,
): Promise<RawJobPosting[]> {
  const results: RawJobPosting[] = [];

  // Try PCSX first, fall back to SmartApply
  let useSmartApply = false;
  let baseUrl = `https://${slug}.eightfold.ai/api/pcsx/search?domain=${domain}&query=${KW}&sort_by=timestamp`;

  // Test PCSX endpoint with first page
  try {
    const testUrl = `${baseUrl}&start=0`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    let response: Response;
    try {
      response = await fetch(testUrl, {
        signal: controller.signal,
        headers: { Accept: "application/json", "User-Agent": UA },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      useSmartApply = true;
    } else {
      const body = (await response.json()) as EightfoldPCSXResponse;
      if (!body?.data?.positions) {
        useSmartApply = true;
      }
    }
  } catch {
    useSmartApply = true;
  }

  if (useSmartApply) {
    baseUrl = `https://${slug}.eightfold.ai/api/apply/v2/jobs?domain=${domain}&query=${KW}&sort_by=timestamp`;
  }

  const MAX_EF_PAGES = 50;
  // Paginate
  for (let start = 0; start < MAX_EF_PAGES * EF_PAGE_SIZE; start += EF_PAGE_SIZE) {
    let pagePositions: EightfoldPCSXPosition[] = [];

    try {
      const pageUrl = `${baseUrl}&start=${start}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);

      let response: Response;
      try {
        response = await fetch(pageUrl, {
          signal: controller.signal,
          headers: { Accept: "application/json", "User-Agent": UA },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) break;

      const body = await response.json();

      if (useSmartApply) {
        const parsed = body as EightfoldSmartApplyResponse;
        pagePositions = parsed?.positions ?? [];
      } else {
        const parsed = body as EightfoldPCSXResponse;
        pagePositions = parsed?.data?.positions ?? [];
      }
    } catch {
      break;
    }

    if (pagePositions.length === 0) break;

    for (const j of pagePositions) {
      if (isRelevant(j.name ?? "")) {
        const location =
          j.locations?.join(", ") ??
          j.standardizedLocations?.join(", ") ??
          "Unknown";
        results.push({
          title: j.name ?? "Unknown",
          company,
          location,
          description_url: j.canonicalPositionUrl ?? j.positionUrl ?? "",
          raw_text: j.job_description?.replace(/<[^>]+>/g, "") ?? "",
        });
      }
    }

    // If we got fewer than page size, we've reached the end
    if (pagePositions.length < EF_PAGE_SIZE) break;
  }

  return results;
}

// ---- Ashby ----

interface AshbyJob {
  title?: string;
  location?: string;
  jobUrl?: string;
  descriptionHtml?: string;
  id?: string;
}

interface AshbyResponse {
  jobs?: AshbyJob[];
}

async function fetchAshbyBoard(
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
    const jobs = (body?.jobs ?? []).filter((j) =>
      isRelevant(j.title ?? ""),
    );
    return jobs.slice(0, 50).map((j) => ({
      title: j.title ?? "Unknown",
      company,
      location: j.location ?? "Unknown",
      description_url:
        j.jobUrl ?? `https://jobs.ashbyhq.com/${board}/${j.id ?? ""}`,
      raw_text: j.descriptionHtml?.replace(/<[^>]+>/g, "") ?? "",
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------

/**
 * AdditionalCareersCollector — job listings from companies using Oracle HCM,
 * SmartRecruiters, Eightfold, and Ashby APIs.
 */
export class AdditionalCareersCollector implements IJobCollector {
  readonly name = "Additional Careers";
  readonly source = "additional";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = [
      // ---- Oracle HCM ----
      this.fetchDell(),
      this.fetchFortinet(),
      this.fetchSouthernCompany(),
      this.fetchDTCC(),
      // ---- SmartRecruiters ----
      this.fetchAbbVie(),
      // ---- Eightfold ----
      this.fetchMillennium(),
      this.fetchNewYorkLife(),
      this.fetchJohnDeere(),
      this.fetchAppliedMaterials(),
      this.fetchBostonScientific(),
      this.fetchBayer(),
      this.fetchDexcom(),
      this.fetchEaton(),
      this.fetchEricsson(),
      this.fetchKraftHeinz(),
      this.fetchLamResearch(),
      this.fetchTwilio(),
      this.fetchUKG(),
      this.fetchWhirlpool(),
      this.fetchCorteva(),
      this.fetchHasbro(),
      // ---- Foreign-HQ (Eightfold) ----
      this.fetchSTMicro(),
      // ---- Ashby ----
      this.fetchKraken(),
    ];

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  // ======================== Oracle HCM ========================

  private async fetchDell(): Promise<RawJobPosting[]> {
    return fetchOracleHCM(
      "iawmqy.fa.ocs.oraclecloud.com",
      "CX_45001",
      "Dell Technologies",
    );
  }

  private async fetchFortinet(): Promise<RawJobPosting[]> {
    return fetchOracleHCM(
      "edel.fa.us2.oraclecloud.com",
      "CX_2001",
      "Fortinet",
    );
  }

  private async fetchSouthernCompany(): Promise<RawJobPosting[]> {
    return fetchOracleHCM(
      "emje.fa.us6.oraclecloud.com",
      "CX_1001",
      "Southern Company",
    );
  }

  private async fetchDTCC(): Promise<RawJobPosting[]> {
    return fetchOracleHCM(
      "ebxr.fa.us2.oraclecloud.com",
      "CX_1",
      "DTCC",
    );
  }

  // ======================== SmartRecruiters ========================

  private async fetchAbbVie(): Promise<RawJobPosting[]> {
    return fetchSmartRecruiters("abbvie", "AbbVie");
  }

  // ======================== Eightfold ========================

  private async fetchMillennium(): Promise<RawJobPosting[]> {
    return fetchEightfold("mlp", "Millennium Management");
  }

  private async fetchNewYorkLife(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("newyorklife", "newyorklife.com", "New York Life");
  }

  private async fetchJohnDeere(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("deere", "deere.com", "John Deere");
  }

  private async fetchAppliedMaterials(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("appliedmaterials", "appliedmaterials.com", "Applied Materials");
  }

  private async fetchBostonScientific(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("bostonscientific", "bostonscientific.com", "Boston Scientific");
  }

  private async fetchBayer(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("bayer", "bayer.com", "Bayer");
  }

  private async fetchDexcom(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("dexcom", "dexcom.com", "Dexcom");
  }

  private async fetchEaton(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("eaton", "eaton.com", "Eaton");
  }

  private async fetchEricsson(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("ericsson", "ericsson.com", "Ericsson");
  }

  private async fetchKraftHeinz(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("kraftheinz", "kraftheinz.com", "Kraft Heinz");
  }

  private async fetchLamResearch(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("lamresearch", "lamresearch.com", "Lam Research");
  }

  private async fetchTwilio(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("twilio", "twilio.com", "Twilio");
  }

  private async fetchUKG(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("ukg", "ukg.com", "UKG");
  }

  private async fetchWhirlpool(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("whirlpool", "whirlpool.com", "Whirlpool");
  }

  private async fetchCorteva(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("corteva", "corteva.com", "Corteva");
  }

  private async fetchHasbro(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("hasbro", "hasbro.com", "Hasbro");
  }

  // ======================== Foreign-HQ (Eightfold) ========================

  private async fetchSTMicro(): Promise<RawJobPosting[]> {
    return fetchEightfoldPaged("stmicroelectronics", "st.com", "STMicroelectronics");
  }

  // ======================== Ashby ========================

  private async fetchKraken(): Promise<RawJobPosting[]> {
    return fetchAshbyBoard("kraken.com", "Kraken");
  }
}
