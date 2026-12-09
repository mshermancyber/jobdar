import {
  type IJobCollector,
  type RawJobPosting,
  isRelevant,
} from "../interface.js";

// ── iCIMS board definitions ─────────────────────────────────────────────────

interface ICIMSBoard {
  company: string;
  slug: string;
}

const BOARDS: ICIMSBoard[] = [
  { company: "ICE/NYSE", slug: "ice" },
  { company: "SIG", slug: "sig" },
  { company: "Paychex", slug: "paychex" },
  { company: "Publicis Groupe", slug: "publicisgroupe" },
];

// ── Constants ────────────────────────────────────────────────────────────────

const MAX_PAGES = 200;
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1500;
const DETAIL_CONCURRENCY = 8;
const FETCH_TIMEOUT_MS = 20_000;

const UA = "JobDar/1.0";

// ── Regex patterns (translated from icims.py) ────────────────────────────────

const JOB_CARD_RE =
  /<li[^>]+class="[^"]*iCIMS_JobCardItem[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;

const JOB_ANCHOR_RE =
  /<a[^>]+class="[^"]*iCIMS_Anchor[^"]*"[^>]*href="([^"]*?\/jobs\/(\d+)\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;

const JOB_ANCHOR_RE_ALT =
  /<a[^>]+href="([^"]*?\/jobs\/(\d+)\/[^"]*)"[^>]*class="[^"]*iCIMS_Anchor[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;

const TITLE_RE = /<h3[^>]*>([\s\S]*?)<\/h3>/gi;

const LOCATION_RE =
  /<span[^>]+class="[^"]*sr-only[^"]*field-label[^"]*"[^>]*>\s*Job Locations\s*<\/span>\s*<span[^>]*>\s*([^<]*?)\s*<\/span>/gi;

const DESC_RE =
  /<div[^>]+class="[^"]*col-xs-12[^"]*description[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

const JSON_LD_RE =
  /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

const DASH_LOC_RE = /^(?<country>[A-Z]{2,3})-(?<state>[A-Z0-9 ]{1,40})(?:-(?<city>[^-].*))?$/;

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Strip HTML tags, unescape entities, collapse whitespace. */
function strip(text: string): string {
  let cleaned = text.replace(/<[^>]+>/g, " ");
  cleaned = unescapeHTML(cleaned);
  return cleaned.replace(/\s+/g, " ").trim();
}

/** Decode common HTML entities. */
function unescapeHTML(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/**
 * Normalize iCIMS dash-separated locations (e.g. "US-CA-Monrovia" →
 * "Monrovia, CA, US").
 */
function normalizeLocation(raw: string): string {
  const match = DASH_LOC_RE.exec(raw);
  if (!match || !match.groups) return raw;
  const { city, state, country } = match.groups;
  return [city, state, country].filter((p) => p && p.trim()).join(", ");
}

/** Extract location from a job card body. */
function extractLocation(cardBody: string): string {
  LOCATION_RE.lastIndex = 0;
  const match = LOCATION_RE.exec(cardBody);
  if (match) {
    const raw = strip(match[1]);
    if (raw) return normalizeLocation(raw);
  }
  return "Unknown";
}

/** Extract the short description from a job card body. */
function extractCardDescription(cardBody: string): string {
  DESC_RE.lastIndex = 0;
  const match = DESC_RE.exec(cardBody);
  if (match) {
    const text = strip(match[1]);
    if (text) return text;
  }
  return "";
}

/**
 * Walk JSON-LD blocks looking for a JobPosting. Returns the description
 * text (stripped of HTML) if found, otherwise null.
 */
function extractJSONLDDescription(htmlText: string): string | null {
  JSON_LD_RE.lastIndex = 0;
  const matches = htmlText.matchAll(JSON_LD_RE);
  for (const match of matches) {
    const body = match[1].trim();
    try {
      const data = JSON.parse(body);
      const posting = findJobPosting(data);
      if (posting && typeof posting.description === "string" && posting.description.trim()) {
        return strip(posting.description);
      }
    } catch {
      // skip unparseable blocks
    }
  }
  return null;
}

/** Walk a JSON-LD payload looking for an object with @type === "JobPosting". */
function findJobPosting(
  node: unknown,
): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findJobPosting(item);
      if (found) return found;
    }
    return null;
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if (obj["@type"] === "JobPosting") return obj;
    // Check @graph wrapper
    const graph = obj["@graph"];
    if (Array.isArray(graph)) {
      for (const g of graph) {
        if (g && typeof g === "object" && (g as Record<string, unknown>)["@type"] === "JobPosting") {
          return g as Record<string, unknown>;
        }
      }
    }
  }
  return null;
}

/** Fetch with timeout. */
async function fetchWithTimeout(
  url: string,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": UA,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a page with retries. Returns null on failure. */
async function fetchPage(
  baseUrl: string,
  page: number,
): Promise<string | null> {
  const url = `${baseUrl}/jobs/search?ss=1&pr=${page}&in_iframe=1`;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await fetchWithTimeout(url);
      if (response.status === 404) return null; // site not found
      if (response.status === 200) return await response.text();
      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        if (attempt === MAX_RETRIES) return null;
        const retryAfter = response.headers.get("Retry-After");
        const delay = retryAfter && /^\d+$/.test(retryAfter)
          ? parseInt(retryAfter, 10) * 1000
          : RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }
      return null;
    } catch {
      if (attempt === MAX_RETRIES) return null;
      await sleep(RETRY_BASE_DELAY_MS * attempt);
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Job card parsing ─────────────────────────────────────────────────────────

interface ParsedJob {
  title: string;
  location: string;
  url: string;
  atsId: string;
  cardDescription: string;
}

/** Parse a single page of iCIMS HTML into ParsedJob objects. */
function parsePage(htmlText: string, baseUrl: string): ParsedJob[] {
  const jobs: ParsedJob[] = [];
  const seenInPage = new Set<string>();

  JOB_CARD_RE.lastIndex = 0;
  const cards = htmlText.matchAll(JOB_CARD_RE);
  for (const cardMatch of cards) {
    const body = cardMatch[1];

    // Find the iCIMS_Anchor inside the card (try both attribute orders)
    JOB_ANCHOR_RE.lastIndex = 0;
    let anchorMatch = JOB_ANCHOR_RE.exec(body);
    if (!anchorMatch) {
      JOB_ANCHOR_RE_ALT.lastIndex = 0;
      anchorMatch = JOB_ANCHOR_RE_ALT.exec(body);
    }
    if (!anchorMatch) continue;

    const href = anchorMatch[1];
    const atsId = anchorMatch[2];
    const inner = anchorMatch[3];

    if (seenInPage.has(atsId)) continue;
    seenInPage.add(atsId);

    // Extract title from <h3> inside the anchor
    TITLE_RE.lastIndex = 0;
    const titleMatch = TITLE_RE.exec(inner);
    if (!titleMatch) continue;

    const title = strip(titleMatch[1]);
    if (!title) continue;

    const location = extractLocation(body);
    const cardDescription = extractCardDescription(body);

    const fullUrl = href.startsWith("http") ? href : `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
    jobs.push({ title, location, url: unescapeHTML(fullUrl), atsId, cardDescription });
  }

  return jobs;
}

// ── Collector ────────────────────────────────────────────────────────────────

/**
 * iCIMS Careers collector.
 *
 * Fetches job listings from iCIMS Talent Cloud career sites via HTML parsing.
 * No public JSON API exists — we parse the iframe search results and enrich
 * descriptions from schema.org JobPosting JSON-LD on each detail page.
 */
export class ICIMSCareersCollector implements IJobCollector {
  readonly name = "iCIMS Careers";
  readonly source = "icims";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = BOARDS.map((board) => this.fetchBoard(board));

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  private async fetchBoard(board: ICIMSBoard): Promise<RawJobPosting[]> {
    const baseUrl = `https://careers-${board.slug}.icims.com`;
    const allJobs: ParsedJob[] = [];
    const seen = new Set<string>();

    try {
      // ── Paginate through listing pages ──
      for (let page = 0; page < MAX_PAGES; page++) {
        const html = await fetchPage(baseUrl, page);
        if (html === null) {
          // On page 0, site not found; on later pages, just stop paginating
          if (page === 0) return [];
          break;
        }

        const pageJobs = parsePage(html, baseUrl);
        const newJobs = pageJobs.filter((j) => !seen.has(j.atsId));
        if (newJobs.length === 0) break;

        for (const j of newJobs) {
          seen.add(j.atsId);
        }
        allJobs.push(...newJobs);
      }

      // ── Filter by title relevance ──
      const relevantJobs = allJobs.filter((j) => isRelevant(j.title));
      if (relevantJobs.length === 0) return [];

      // ── Enrich descriptions from detail pages (concurrency-controlled) ──
      const results: RawJobPosting[] = [];
      const sem = new ConcurrencyLimiter(DETAIL_CONCURRENCY);

      const enrichPromises = relevantJobs.map((job) =>
        sem.run(async () => {
          let rawText = job.cardDescription;
          try {
            const detailHtml = await this.fetchDetailPage(job.url);
            if (detailHtml) {
              const ldDescription = extractJSONLDDescription(detailHtml);
              if (ldDescription) {
                rawText = ldDescription;
              }
            }
          } catch {
            // best-effort — keep card description
          }

          results.push({
            title: job.title,
            company: board.company,
            location: job.location,
            description_url: job.url,
            raw_text: rawText,
          });
        }),
      );

      await Promise.allSettled(enrichPromises);
      return results;
    } catch {
      return [];
    }
  }

  private async fetchDetailPage(url: string): Promise<string | null> {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const response = await fetchWithTimeout(url);
        if (response.status === 200) return await response.text();
        if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
          if (attempt === MAX_RETRIES) return null;
          const retryAfter = response.headers.get("Retry-After");
          const delay = retryAfter && /^\d+$/.test(retryAfter)
            ? parseInt(retryAfter, 10) * 1000
            : RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
          await sleep(delay);
          continue;
        }
        return null;
      } catch {
        if (attempt === MAX_RETRIES) return null;
        await sleep(RETRY_BASE_DELAY_MS * attempt);
      }
    }
    return null;
  }
}

// ── Simple concurrency limiter ───────────────────────────────────────────────

class ConcurrencyLimiter {
  private running = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.running >= this.max) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}
