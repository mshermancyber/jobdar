import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { JOB_KEYWORDS, SEARCH_LOCATION, plus } from "../../config/search.js";

/**
 * IndeedCollector — fetches job listings via Indeed's publisher API / RSS feeds.
 *
 * Indeed offers an XML-based RSS feed at:
 *   https://rss.indeed.com/offcampus/rss?q={query}&l={location}
 *
 * We query for several broad keyword searches to get a wide variety of listings.
 */

interface IndeedSearch {
  query: string;
  location: string;
}

const INDEED_SEARCHES: IndeedSearch[] = JOB_KEYWORDS.map((q) => ({ query: plus(q), location: "" }));

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class IndeedCollector implements IJobCollector {
  readonly name = "Indeed";
  readonly source = "indeed";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    for (let i = 0; i < INDEED_SEARCHES.length; i++) {
      if (i > 0) await delay(2000 + Math.floor(Math.random() * 1500));
      try {
        const searchResults = await this.fetchSearch(INDEED_SEARCHES[i]);
        results.push(...searchResults);
      } catch {
        // Per-search failure => skip and continue
      }
    }

    return results;
  }

  private async fetchSearch(search: IndeedSearch): Promise<RawJobPosting[]> {
    const params = new URLSearchParams({ q: search.query });
    if (search.location) {
      params.set("l", search.location);
    }
    params.set("sort", "date");

    const url = `https://www.indeed.com/rss?${params.toString()}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) return [];

    const text = await response.text();
    return this.parseRssXml(text);
  }

  /**
   * Parse Indeed's RSS XML response.
   * Each <item> represents one job posting.
   */
  private parseRssXml(xml: string): RawJobPosting[] {
    const results: RawJobPosting[] = [];

    // Simple regex-based XML parsing for <item>...</item>
    const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
    const titleRegex = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i;
    const linkRegex = /<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i;
    const descRegex =
      /<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i;

    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xml)) !== null) {
      const itemXml = match[1];

      const titleMatch = titleRegex.exec(itemXml);
      const linkMatch = linkRegex.exec(itemXml);
      const descMatch = descRegex.exec(itemXml);

      const title = (titleMatch?.[1] ?? "").trim();
      const link = (linkMatch?.[1] ?? "").trim();
      const description = (descMatch?.[1] ?? "").trim();

      if (!title) continue;

      // Indeed RSS often includes " - Company" in the title
      let company = "Unknown";
      const dashIdx = title.lastIndexOf(" - ");
      if (dashIdx > 0) {
        company = title.substring(dashIdx + 3).trim();
      }

      const cleanTitle = dashIdx > 0 ? title.substring(0, dashIdx).trim() : title;
      if (!isRelevant(cleanTitle)) continue;
      results.push({
        title: cleanTitle,
        company,
        location: "",
        description_url: link || `https://www.indeed.com/viewjob?jk=${title}`,
        raw_text: description,
      });
    }

    return results;
  }
}
