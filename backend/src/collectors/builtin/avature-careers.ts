import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";
import { fetchRenderedHTML } from "./browser-helper.js";

// ---------------------------------------------------------------------------
// Avature Careers Collector
//
// Avature powers career sites for many enterprises (Bloomberg, Delta, EA,
// Ally, CBRE, Lenovo, Synopsys, TotalEnergies, Maximus, Jack Henry).
// There is no public JSON API — every tenant serves server-rendered HTML at:
//
//   GET https://{slug}.avature.net/careers/SearchJobs/
//       ?jobOffset={N}&jobRecordsPerPage=12
//
// TotalEnergies uses jobs.totalenergies.com instead of .avature.net.
//
// Avature may block standard fetch with 406. We fall back to Playwright
// (via fetchRenderedHTML) when that happens.
// ---------------------------------------------------------------------------

// ── Constants ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 12;
const MAX_PAGES = 200;

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
};

// Pseudo-anchor texts that aren't real jobs (action buttons rendered as <a>).
const PSEUDO_TITLES = new Set([
  "apply", "apply now", "apply online", "learn more", "view job",
  "view all", "see job", "more info", "details",
]);

// ── Company definitions ──────────────────────────────────────────────────────

interface AvatureCompany {
  company: string;
  slug: string;
  /** Override base URL for tenants on custom domains. */
  baseUrl?: string;
}

const COMPANIES: AvatureCompany[] = [
  { company: "Bloomberg", slug: "bloomberg" },
  { company: "Delta Air Lines", slug: "delta" },
  { company: "Electronic Arts", slug: "ea" },
  { company: "Ally Financial", slug: "ally" },
  { company: "CBRE", slug: "cbreglobal" },
  { company: "Lenovo", slug: "lenovo" },
  { company: "Synopsys", slug: "synopsys" },
  { company: "TotalEnergies", slug: "totalenergies", baseUrl: "https://jobs.totalenergies.com" },
  { company: "Maximus", slug: "maximus" },
  { company: "Jack Henry", slug: "jackhenry" },
];

// ── URL helpers ──────────────────────────────────────────────────────────────

function resolveBaseUrl(c: AvatureCompany): string {
  if (c.baseUrl) return c.baseUrl.replace(/\/+$/, "");
  return `https://${c.slug}.avature.net`;
}

function searchUrl(base: string): string {
  // For Avature, the search endpoint is always /careers/SearchJobs/
  // (or /en_US/careers/SearchJobs/ for locale-prefixed tenants).
  // The base URL may already include a locale path prefix.
  return `${base.replace(/\/+$/, "")}/careers/SearchJobs/`;
}

function paginatedSearchUrl(base: string, offset: number): string {
  const params = new URLSearchParams({
    jobOffset: String(offset),
    jobRecordsPerPage: String(PAGE_SIZE),
  });
  return `${searchUrl(base)}?${params.toString()}`;
}

function isDetailHref(href: string): boolean {
  return (
    href.includes("/JobDetail/") ||
    href.includes("/ProjectDetail/") ||
    href.includes("/PipelineDetail")
  );
}

function resolveJobUrl(base: string, href: string): string {
  if (href.startsWith("http://") || href.startsWith("https://")) {
    return href;
  }
  const cleanBase = base.replace(/\/+$/, "");
  if (href.startsWith("/")) {
    return `${cleanBase}${href}`;
  }
  return `${cleanBase}/${href}`;
}

function extractJobId(href: string): string {
  // Try pipelineId query param first (SearchJobsMaps variant).
  try {
    const qs = href.includes("?") ? href.split("?")[1] : "";
    const params = new URLSearchParams(qs);
    const pid = params.get("pipelineId");
    if (pid) return pid;
  } catch {
    // Not a valid query string — fall through.
  }
  // Last path segment before any query string.
  const pathOnly = href.split("?")[0] ?? href;
  const parts = pathOnly.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? "";
}

// ── HTML parsing ─────────────────────────────────────────────────────────────

interface ParsedJob {
  title: string;
  location: string;
  href: string;
  atsId: string;
}

/**
 * Parse Avature search-results HTML and return job entries.
 *
 * Strategy (mirrors Python reference):
 * 1. Find all <a> tags whose href contains /JobDetail/, /ProjectDetail/, or /PipelineDetail.
 * 2. For each anchor, walk up to the nearest article/li/tr container (or a div
 *    with job/result/listing/article in its class).
 * 3. Extract title from h2/h3 or element with "title" class within the container.
 * 4. Extract location from element with "location" class.
 * 5. Fall back to anchor text for title (skip pseudo-titles like "Apply").
 */
function parseSearchResults(html: string): ParsedJob[] {
  const results: ParsedJob[] = [];
  const seen = new Set<string>();

  // Find all anchors with detail hrefs.
  // We use a two-pass approach: first extract all anchor tags, then filter.
  const anchorRegex = /<a\s[^>]*href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  const anchors: Array<{ href: string; text: string; fullMatch: string; startIndex: number; endIndex: number }> = [];

  let m: RegExpExecArray | null;
  while ((m = anchorRegex.exec(html)) !== null) {
    const href = m[1] ?? "";
    if (!isDetailHref(href)) continue;
    anchors.push({
      href,
      text: m[2]?.replace(/<[^>]+>/g, "").trim() ?? "",
      fullMatch: m[0] ?? "",
      startIndex: m.index,
      endIndex: m.index + (m[0]?.length ?? 0),
    });
  }

  for (const anchor of anchors) {
    const atsId = extractJobId(anchor.href);
    if (!atsId || seen.has(atsId)) continue;

    // Try to find the container element: look backward from the anchor for
    // an opening <article>, <li>, <tr>, or a <div> with job/result/listing/article class.
    const container = findContainer(html, anchor.startIndex);
    const containerHtml = container ?? "";

    // 1. Title from h2/h3 or element with "title" class.
    let title = "";
    const hMatch = /<(h[23])[^>]*>([\s\S]*?)<\/\1>/i.exec(containerHtml);
    if (hMatch) {
      title = stripHtml(hMatch[2] ?? "");
    }
    if (!title) {
      const titleClassMatch = /<[^>]+class\s*=\s*"[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i.exec(containerHtml);
      if (titleClassMatch) {
        title = stripHtml(titleClassMatch[1] ?? "");
      }
    }
    if (!title) {
      // Fall back to anchor text, but skip pseudo-titles.
      const anchorText = anchor.text;
      if (PSEUDO_TITLES.has(anchorText.toLowerCase())) continue;
      title = anchorText;
    }
    title = title.replace(/\s+/g, " ").trim();
    if (!title || PSEUDO_TITLES.has(title.toLowerCase())) continue;

    // 2. Location from element with "location" class.
    let location = "Unknown";
    const locMatch = /<[^>]+class\s*=\s*"[^"]*\blocation\b[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i.exec(containerHtml);
    if (locMatch) {
      location = stripHtml(locMatch[1] ?? "").replace(/\s+/g, " ").trim() || "Unknown";
    }

    seen.add(atsId);
    results.push({ title, location, href: anchor.href, atsId });
  }

  return results;
}

/**
 * Walk backward from position in html to find the opening tag of the nearest
 * container element (article, li, tr, or a div with job/result/listing/article class).
 * Returns the HTML of that container, or the region around the anchor as fallback.
 */
function findContainer(html: string, anchorPos: number): string | null {
  // Look backward for container opening tags.
  const before = html.substring(0, anchorPos);

  // Try article
  const articleOpen = lastIndexOfRegex(before, /<article\b[^>]*>/i);
  // Try li
  const liOpen = lastIndexOfRegex(before, /<li\b[^>]*>/i);
  // Try tr
  const trOpen = lastIndexOfRegex(before, /<tr\b[^>]*>/i);
  // Try div with job/result/listing/article class
  const divOpen = lastIndexOfRegex(before, /<div\b[^>]*class\s*=\s*"[^"]*\b(?:job|result|listing|article)\b[^"]*"[^>]*>/i);

  const candidates: Array<{ tag: string; pos: number }> = [];
  if (articleOpen >= 0) candidates.push({ tag: "article", pos: articleOpen });
  if (liOpen >= 0) candidates.push({ tag: "li", pos: liOpen });
  if (trOpen >= 0) candidates.push({ tag: "tr", pos: trOpen });
  if (divOpen >= 0) candidates.push({ tag: "div", pos: divOpen });

  if (candidates.length === 0) {
    // Fallback: return a generous region around the anchor.
    const start = Math.max(0, anchorPos - 2000);
    const end = Math.min(html.length, anchorPos + 3000);
    return html.substring(start, end);
  }

  // Pick the closest one (largest position).
  candidates.sort((a, b) => b.pos - a.pos);
  const container = candidates[0]!;

  // Find the matching closing tag.
  const closeRegex = new RegExp(`<\\/${container.tag}\\s*>`, "i");
  const after = html.substring(container.pos);
  const closeMatch = closeRegex.exec(after);
  const endPos = closeMatch
    ? container.pos + closeMatch.index + closeMatch[0].length
    : Math.min(html.length, anchorPos + 3000);

  return html.substring(container.pos, endPos);
}

function lastIndexOfRegex(str: string, regex: RegExp): number {
  let lastPos = -1;
  const globalRegex = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : regex.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = globalRegex.exec(str)) !== null) {
    lastPos = m.index;
  }
  return lastPos;
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

// ── Fetch helpers ────────────────────────────────────────────────────────────

/**
 * Fetch HTML with browser-like headers. Returns response or throws on network error.
 * Returns null if the response status indicates we should try a different approach.
 */
async function fetchWithBrowserHeaders(url: string): Promise<{ html: string; status: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: BROWSER_HEADERS,
    });
    const html = await response.text();
    return { html, status: response.status };
  } finally {
    clearTimeout(timeout);
  }
}

// ── Collector ────────────────────────────────────────────────────────────────

/**
 * AvatureCareersCollector — fetches job listings from Avature-powered career
 * sites via HTML scraping.
 */
export class AvatureCareersCollector implements IJobCollector {
  readonly name = "Avature Careers";
  readonly source = "avature";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = COMPANIES.map((c) => this.fetchCompany(c));

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  private async fetchCompany(c: AvatureCompany): Promise<RawJobPosting[]> {
    const base = resolveBaseUrl(c);
    const allResults: RawJobPosting[] = [];
    const seen = new Set<string>();

    // Try direct fetch first.
    let useBrowser = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const offset = page * PAGE_SIZE;
      const url = paginatedSearchUrl(base, offset);

      let html: string;

      if (!useBrowser) {
        try {
          const result = await fetchWithBrowserHeaders(url);
          if (result.status === 406) {
            // 406 — switch to browser fallback for this company.
            useBrowser = true;
            // Retry this same page via browser.
            try {
              html = await fetchRenderedHTML(url, "article, [class*='job'], [class*='result'], body", 20_000);
            } catch {
              return allResults; // Browser also failed — return what we have.
            }
          } else if (result.status === 404) {
            return []; // Tenant not found.
          } else if (result.status !== 200) {
            return allResults; // Unexpected status — return what we have.
          } else {
            html = result.html;
          }
        } catch {
          // Network error — try browser fallback.
          useBrowser = true;
          try {
            html = await fetchRenderedHTML(url, "article, [class*='job'], [class*='result'], body", 20_000);
          } catch {
            return allResults;
          }
        }
      } else {
        try {
          html = await fetchRenderedHTML(url, "article, [class*='job'], [class*='result'], body", 20_000);
        } catch {
          return allResults;
        }
      }

      const parsed = parseSearchResults(html);
      const newJobs = parsed.filter((j) => !seen.has(j.atsId));

      if (newJobs.length === 0) break;

      for (const job of newJobs) {
        seen.add(job.atsId);
        const fullUrl = resolveJobUrl(base, job.href);
        if (!isRelevant(job.title)) continue;
        allResults.push({
          title: job.title,
          company: c.company,
          location: job.location,
          description_url: fullUrl,
          raw_text: `${job.title} — ${job.location}`,
        });
      }

      // Short page = last page.
      if (parsed.length < PAGE_SIZE) break;
    }

    return allResults;
  }
}
