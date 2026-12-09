import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";
const KW = plus(JOB_KEYWORDS[0]);

const SEARCH_KEYWORDS = JOB_KEYWORDS;

/**
 * Known Workday tenant configurations.
 * Each entry maps a company name to its Workday career-site host and path prefix.
 */
interface WorkdayTenant {
  company: string;
  /** e.g. "nvidia.wd5.myworkdayjobs.com" */
  host: string;
  /** e.g. "NVIDIA" */
  site: string;
}

const WORKDAY_TENANTS: WorkdayTenant[] = [
  { company: "NVIDIA", host: "nvidia.wd5.myworkdayjobs.com", site: "NVIDIAExternalCareerSite" },
  { company: "Salesforce", host: "salesforce.wd12.myworkdayjobs.com", site: "External_Career_Site" },
  { company: "Leidos", host: "leidos.wd5.myworkdayjobs.com", site: "External" },
  { company: "CACI International", host: "caci.wd1.myworkdayjobs.com", site: "External" },
  { company: "CrowdStrike", host: "crowdstrike.wd5.myworkdayjobs.com", site: "crowdstrikecareers" },

  // Telecom
  { company: "T-Mobile", host: "tmobile.wd1.myworkdayjobs.com", site: "External" },
  { company: "Verizon", host: "verizon.wd12.myworkdayjobs.com", site: "verizon-careers" },
  { company: "AT&T", host: "att.wd1.myworkdayjobs.com", site: "ATTGeneral" },
  { company: "Comcast", host: "comcast.wd5.myworkdayjobs.com", site: "Comcast_Careers" },

  // Payments/Fintech
  { company: "Visa", host: "visa.wd5.myworkdayjobs.com", site: "Visa" },
  { company: "Mastercard", host: "mastercard.wd1.myworkdayjobs.com", site: "CorporateCareers" },
  { company: "PayPal", host: "paypal.wd1.myworkdayjobs.com", site: "jobs" },
  { company: "Fiserv", host: "fiserv.wd5.myworkdayjobs.com", site: "EXT" },

  // Tech/Consulting
  { company: "Adobe", host: "adobe.wd5.myworkdayjobs.com", site: "external_experienced" },
  { company: "Accenture", host: "accenture.wd103.myworkdayjobs.com", site: "AccentureCareers" },
  { company: "Cognizant", host: "collaborative.wd1.myworkdayjobs.com", site: "AllOpenings" },

  // Security Vendors
  { company: "Trellix", host: "trellix.wd1.myworkdayjobs.com", site: "EnterpriseCareers" },
  { company: "Arctic Wolf", host: "arcticwolf.wd1.myworkdayjobs.com", site: "External" },

  // Gov Contractors
  { company: "Parsons", host: "parsons.wd5.myworkdayjobs.com", site: "Search" },
  { company: "ICF", host: "icf.wd5.myworkdayjobs.com", site: "ICFExternal_Career_Site" },

  // Financial
  { company: "T. Rowe Price", host: "troweprice.wd5.myworkdayjobs.com", site: "TRowePrice" },
  { company: "FIS", host: "fis.wd5.myworkdayjobs.com", site: "SearchJobs" },
  { company: "Marsh McLennan", host: "mmc.wd1.myworkdayjobs.com", site: "careers" },
  { company: "Raymond James", host: "raymondjames.wd1.myworkdayjobs.com", site: "RaymondJamesCareers" },
  { company: "CME Group", host: "cmegroup.wd1.myworkdayjobs.com", site: "CME_Careers" },
  { company: "Nasdaq", host: "nasdaq.wd1.myworkdayjobs.com", site: "Global_External_Site" },
  { company: "S&P Global", host: "spgi.wd5.myworkdayjobs.com", site: "SPGI_Careers" },
  { company: "TIAA", host: "tiaa.wd1.myworkdayjobs.com", site: "Search" },
  { company: "Northwestern Mutual", host: "northwesternmutual.wd5.myworkdayjobs.com", site: "CORPORATE-CAREERS" },

  // Pharma
  { company: "Pfizer", host: "pfizer.wd1.myworkdayjobs.com", site: "PfizerCareers" },
  { company: "Johnson & Johnson", host: "jj.wd5.myworkdayjobs.com", site: "JJ" },
  { company: "Merck", host: "msd.wd5.myworkdayjobs.com", site: "SearchJobs" },
  { company: "Amgen", host: "amgen.wd1.myworkdayjobs.com", site: "Careers" },
  { company: "Gilead Sciences", host: "gilead.wd1.myworkdayjobs.com", site: "gileadcareers" },
  { company: "Bristol-Myers Squibb", host: "bristolmyerssquibb.wd5.myworkdayjobs.com", site: "BMS" },
  { company: "Roche", host: "roche.wd3.myworkdayjobs.com", site: "ROG-A2O-GENE" },

  // Energy
  { company: "Shell", host: "shell.wd3.myworkdayjobs.com", site: "ShellCareers" },
  { company: "Marathon Petroleum", host: "mpc.wd1.myworkdayjobs.com", site: "MPCCareers" },
  { company: "AES Corporation", host: "aes.wd1.myworkdayjobs.com", site: "AES_US" },

  // Entertainment
  { company: "Disney", host: "disney.wd5.myworkdayjobs.com", site: "disneycareer" },

  // Airlines/Transport
  { company: "Southwest Airlines", host: "swa.wd1.myworkdayjobs.com", site: "external" },
  { company: "UPS", host: "hcmportal.wd5.myworkdayjobs.com", site: "Search" },

  // Manufacturing/Industrial
  { company: "3M", host: "3m.wd1.myworkdayjobs.com", site: "search" },
  { company: "Rockwell Automation", host: "rockwellautomation.wd1.myworkdayjobs.com", site: "external_rockwell_automation" },

  // Healthcare/Pharma
  { company: "Abbott", host: "abbott.wd5.myworkdayjobs.com", site: "abbottcareers" },
  { company: "Danaher", host: "danaher.wd1.myworkdayjobs.com", site: "danaherjobs" },
  { company: "IQVIA", host: "iqvia.wd1.myworkdayjobs.com", site: "iqvia" },
  { company: "McKesson", host: "mckesson.wd3.myworkdayjobs.com", site: "external_careers" },
  { company: "Medtronic", host: "medtronic.wd1.myworkdayjobs.com", site: "medtroniccareers" },
  { company: "Stryker", host: "stryker.wd1.myworkdayjobs.com", site: "strykercareers" },
  { company: "Baxter", host: "baxter.wd1.myworkdayjobs.com", site: "baxter" },

  // Semiconductor
  { company: "Applied Materials", host: "amat.wd1.myworkdayjobs.com", site: "external" },
  { company: "Cadence", host: "cadence.wd1.myworkdayjobs.com", site: "external_careers" },
  { company: "Micron", host: "micron.wd1.myworkdayjobs.com", site: "external" },

  // Financial
  { company: "Broadridge", host: "broadridge.wd5.myworkdayjobs.com", site: "careers" },
  { company: "FactSet", host: "factset.wd108.myworkdayjobs.com", site: "factsetcareers" },
  { company: "Huntington Bancshares", host: "huntington.wd12.myworkdayjobs.com", site: "hnbcareers" },
  { company: "LPL Financial", host: "lplfinancial.wd1.myworkdayjobs.com", site: "external" },
  { company: "Morningstar", host: "morningstar.wd5.myworkdayjobs.com", site: "americas" },
  { company: "Regions Financial", host: "regions.wd5.myworkdayjobs.com", site: "regions_careers" },
  { company: "Ameriprise", host: "ameriprise.wd5.myworkdayjobs.com", site: "ameriprise" },
  { company: "Transamerica", host: "transamerica.wd5.myworkdayjobs.com", site: "us" },

  // Insurance
  { company: "Globe Life", host: "globelife.wd5.myworkdayjobs.com", site: "globe-life-careers" },
  { company: "Markel", host: "markelcorp.wd5.myworkdayjobs.com", site: "globalcareers" },
  { company: "Pacific Life", host: "pacificlife.wd1.myworkdayjobs.com", site: "pacificlifecareers" },
  { company: "Unum", host: "unum.wd1.myworkdayjobs.com", site: "external" },

  // Tech/Data
  { company: "Gartner", host: "gartner.wd5.myworkdayjobs.com", site: "ext" },
  { company: "Thomson Reuters", host: "thomsonreuters.wd5.myworkdayjobs.com", site: "external_career_site" },
  { company: "Zoom", host: "zoom.wd5.myworkdayjobs.com", site: "zoom" },

  // Defense/Aerospace
  { company: "GE Aerospace", host: "geaerospace.wd5.myworkdayjobs.com", site: "ge_externalsite" },

  // Dell (Workday path, separate from Oracle HCM)
  { company: "Dell Technologies", host: "dell.wd1.myworkdayjobs.com", site: "external" },

  // Foreign-HQ companies hiring US roles
  { company: "AstraZeneca", host: "astrazeneca.wd3.myworkdayjobs.com", site: "careers" },
  { company: "Novartis", host: "novartis.wd3.myworkdayjobs.com", site: "novartis_careers" },
  { company: "GSK", host: "gsk.wd5.myworkdayjobs.com", site: "gskcareers" },
  { company: "Samsung", host: "sec.wd3.myworkdayjobs.com", site: "samsung_careers" },
  { company: "Hitachi", host: "hitachi.wd1.myworkdayjobs.com", site: "hitachi" },
  { company: "Takeda", host: "takeda.wd3.myworkdayjobs.com", site: "external" },
  { company: "Philips", host: "philips.wd3.myworkdayjobs.com", site: "jobs-and-careers" },
  { company: "Unilever", host: "unilever.wd3.myworkdayjobs.com", site: "unilever_experienced_professionals" },
  { company: "RELX", host: "relx.wd3.myworkdayjobs.com", site: "relx" },
  { company: "NTT", host: "nttlimited.wd3.myworkdayjobs.com", site: "ntt_careers" },
  { company: "Santander", host: "santander.wd3.myworkdayjobs.com", site: "santandercareers" },
  { company: "Leonardo", host: "leonardocompany.wd3.myworkdayjobs.com", site: "leonardocareersite" },
  { company: "Airbus", host: "ag.wd3.myworkdayjobs.com", site: "airbus" },
  { company: "Sony", host: "sonyglobal.wd1.myworkdayjobs.com", site: "sonyglobalcareers" },
  { company: "Sanofi", host: "sanofi.wd3.myworkdayjobs.com", site: "sanoficareers" },
];

/**
 * Collector that fetches job listings from public Workday career APIs.
 *
 * Workday exposes a JSON endpoint at:
 *   https://{host}/wday/cxs/{site}/{site}/jobs
 *
 * The response is a JSON object with a `jobPostings` array.
 */
export class WorkdayCollector implements IJobCollector {
  readonly name = "Workday";
  readonly source = "workday";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (const tenant of WORKDAY_TENANTS) {
      try {
        const tenantResults = await this.fetchTenant(tenant);
        results.push(...tenantResults);
      } catch {
        // Swallow errors per-tenant so one failure doesn't kill the whole run
      }
    }

    return results;
  }

  private async fetchTenant(tenant: WorkdayTenant): Promise<RawJobPosting[]> {
    const tenantName = tenant.host.split(".")[0];
    const url = `https://${tenant.host}/wday/cxs/${tenantName}/${tenant.site}/jobs`;
    const seen = new Set<string>();
    const allResults: RawJobPosting[] = [];
    let detailFetches = 0;
    const MAX_DETAIL_FETCHES = 30; // cap per tenant to bound runtime

    // Shared fetch helper — POST with abort timeout.
    const doFetch = async (searchText: string): Promise<Response> => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        return await fetch(url, {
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
            searchText,
          }),
        });
      } finally {
        clearTimeout(timeout);
      }
    };

    // Shared posting processor — arrow fn so `this` resolves to the class.
    const processPostings = async (response: Response): Promise<void> => {
      const body = (await response.json()) as WorkdayJobsResponse;
      const postings = body?.jobPostings ?? [];

      for (const j of postings) {
        const key = j.externalPath ?? j.title ?? "";
        if (seen.has(key)) continue;
        seen.add(key);
        const title = j.title ?? "Unknown";
        if (!isRelevant(title)) continue;
        let desc = j.externalDescription?.replace(/<[^>]+>/g, "") ?? "";
        const jobUrl = j.externalPath ? `https://${tenant.host}/${tenant.site}/job/${encodeURIComponent(j.externalPath.split("/").pop() ?? "")}` : "";
        let location = j.locationsText ?? "Unknown";
        const needsDetail = (!desc || /^\d+ Locations$/i.test(location)) && j.externalPath && detailFetches < MAX_DETAIL_FETCHES;
        if (needsDetail) {
          detailFetches++;
          const detail = await this.fetchJobDetail(tenant.host, tenantName, tenant.site, j.externalPath!);
          if (!desc && detail.description) desc = detail.description;
          if (/^\d+ Locations$/i.test(location) && detail.location) {
            const locs = [detail.location, ...(detail.additionalLocations ?? [])];
            location = locs.slice(0, 5).join("; ") + (locs.length > 5 ? ` (+${locs.length - 5} more)` : "");
            if (location.length > 250) location = location.slice(0, 247) + "...";
          }
        }
        allResults.push({
          title,
          company: tenant.company,
          location,
          description_url: jobUrl,
          raw_text: desc,
        });
      }
    };

    for (const kw of SEARCH_KEYWORDS) {
      let response: Response;
      try {
        response = await doFetch(kw);
      } catch {
        // network or abort — skip to next keyword
        continue;
      }

      if (!response.ok) {
        // On 400 with a multi-word keyword the Workday CXS API sometimes
        // rejects compound queries; retry once with the last word.
        if (response.status === 400 && kw.includes(" ")) {
          const fallback = kw.split(" ").pop()!;
          if (fallback && fallback !== kw) {
            let fbResponse: Response;
            try {
              fbResponse = await doFetch(fallback);
            } catch {
              console.warn(
                `Workday ${tenant.company}: network error on fallback "${fallback}" for keyword "${kw}"`,
              );
              continue;
            }
            if (fbResponse.ok) {
              try { await processPostings(fbResponse); } catch { /* skip unparseable */ }
              continue;
            }
            console.warn(
              `Workday ${tenant.company}: fallback "${fallback}" for "${kw}" returned ${fbResponse.status}`,
            );
          }
        } else {
          console.warn(
            `Workday ${tenant.company}: keyword "${kw}" returned ${response.status}`,
          );
        }
        continue;
      }

      try {
        await processPostings(response);
      } catch {
        // skip unparseable responses
      }
    }
    return allResults;
  }

  private async fetchJobDetail(host: string, tenant: string, site: string, path: string): Promise<{ description: string; location: string; additionalLocations: string[] }> {
    try {
      const url = `https://${host}/wday/cxs/${tenant}/${site}${path}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      let response: Response;
      try {
        response = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) return { description: "", location: "", additionalLocations: [] };
      const data = (await response.json()) as { jobPostingInfo?: { jobDescription?: string; location?: string; additionalLocations?: string[] } };
      const info = data?.jobPostingInfo;
      return {
        description: info?.jobDescription?.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim() ?? "",
        location: info?.location ?? "",
        additionalLocations: info?.additionalLocations ?? [],
      };
    } catch {
      return { description: "", location: "", additionalLocations: [] };
    }
  }
}

// ---- Types for the Workday JSON response ----

interface WorkdayJobsResponse {
  jobPostings?: WorkdayJobPosting[];
}

interface WorkdayJobPosting {
  title?: string;
  locationsText?: string;
  externalPath?: string;
  externalDescription?: string;
}
