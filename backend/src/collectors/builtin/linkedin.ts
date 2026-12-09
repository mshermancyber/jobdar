import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";

/**
 * LinkedInCollector — scrapes public LinkedIn job listings.
 *
 * LinkedIn exposes a public job-search page that returns HTML with embedded JSON-LD
 * and structured data. We fetch several common search URLs and parse the HTML.
 */

interface LinkedInSearch {
  keywords: string;
  location: string;
}

const LINKEDIN_SEARCHES: LinkedInSearch[] = JOB_KEYWORDS.map((q) => ({
  keywords: encodeURIComponent(q),
  location: encodeURIComponent(SEARCH_LOCATION),
}));

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LinkedInCollector implements IJobCollector {
  readonly name = "LinkedIn";
  readonly source = "linkedin";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < LINKEDIN_SEARCHES.length; i++) {
      if (i > 0) await delay(3000 + Math.floor(Math.random() * 2000));
      try {
        const searchResults = await this.fetchSearch(LINKEDIN_SEARCHES[i]);
        results.push(...searchResults);
      } catch {
        // Per-search failure => skip
      }
    }

    return results;
  }

  private async fetchSearch(search: LinkedInSearch): Promise<RawJobPosting[]> {
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${search.keywords}&location=${search.location}&start=0`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status === 429) {
      console.warn("[LinkedIn] Rate limited, backing off");
      return [];
    }
    if (!response.ok) return [];

    const html = await response.text();
    return this.parseJobCards(html);
  }

  /**
   * Parse LinkedIn's job card HTML.
   *
   * LinkedIn's guest API returns a list of job cards, each containing:
   *   - <h3 class="base-search-card__title"> for title
   *   - <h4 class="base-search-card__subtitle"> for company
   *   - <span class="job-search-card__location"> for location
   *   - <a class="base-card__full-link" href="..."> for URL
   */
  private parseJobCards(html: string): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    const titleRegex =
      /class="[^"]*base-search-card__title[^"]*"[^>]*>\s*([^<]+)\s*</gi;
    const companyRegex =
      /class="[^"]*base-search-card__subtitle[^"]*"[^>]*>\s*([^<]+)\s*</gi;
    const locationRegex =
      /class="[^"]*job-search-card__location[^"]*"[^>]*>\s*([^<]+)\s*</gi;
    const linkRegex =
      /class="[^"]*base-card__full-link[^"]*"[^>]*href="([^"]+)"/gi;

    const titles = this.extractAll(titleRegex, html);
    const companies = this.extractAll(companyRegex, html);
    const locations = this.extractAll(locationRegex, html);
    const links = this.extractAll(linkRegex, html);

    const count = Math.min(
      titles.length,
      companies.length,
      locations.length,
    );

    for (let i = 0; i < count; i++) {
      if (!titles[i] || !isRelevant(titles[i])) continue;
      results.push({
        title: titles[i].trim(),
        company: companies[i]?.trim() ?? "Unknown",
        location: locations[i]?.trim() ?? "Unknown",
        description_url: links[i] ?? "",
        raw_text: "", // Full description requires a separate page fetch
      });
    }

    return results;
  }

  private extractAll(regex: RegExp, text: string): string[] {
    const results: string[] = [];
    let match: RegExpExecArray | null;
    // Reset lastIndex since we reuse regex with global flag
    regex.lastIndex = 0;
    while ((match = regex.exec(text)) !== null) {
      results.push(match[1] ?? "");
    }
    return results;
  }
}
