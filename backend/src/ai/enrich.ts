import pool from "../db/connection.js";
import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from "./deepseek-client.js";
import { extractSalary } from "./salary.js";

/**
 * Shared job-enrichment helpers.
 *
 * The refresh-from-source route and the initial CSV import need the SAME two
 * things applied to a job's text: (1) clean it into structured HTML, and (2)
 * resolve a salary in three tiers. Historically only the refresh route did
 * this, so initially-scraped jobs landed with a NULL `description` (the UI
 * renders `description`, not `raw_text`) and only a regex salary pass. These
 * helpers are the single source of truth for both paths.
 *
 * Difference from refresh: import already HAS the scraped `raw_text`, so it
 * enriches in place without re-fetching the source page.
 */

/** Light HTML→text strip, matching the refresh route's cleanup. */
function stripToText(s: string): string {
  return (s || "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Clean raw job text into a well-structured description (reasoning off — this
 * is a formatting task, fast and reliable). Returns semantic HTML, or the
 * stripped input text if the AI call fails.
 */
export async function formatDescriptionHTML(
  title: string,
  company: string,
  text: string,
): Promise<string> {
  const clean = stripToText(text).slice(0, 14000);
  if (clean.length < 50) return clean;
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You extract the job description from raw web page text. Return ONLY the " +
        "description as clean semantic HTML (use <h3> for section headers, <ul>/<li> " +
        "for lists, <p> for paragraphs). Drop site navigation, cookie banners, and " +
        "unrelated boilerplate. No markdown fences, no commentary.",
    },
    {
      role: "user",
      content: `Job: ${title} at ${company}\n\nPage text:\n${clean}`,
    },
  ];
  try {
    let html = (await deepseekChat(messages, DEEPSEEK_MODEL, 4096, true)).trim();
    const fence = html.match(/```(?:html)?\s*([\s\S]*?)\s*```/i);
    if (fence) html = fence[1].trim();
    return html || clean;
  } catch (err) {
    console.error("[enrich] format failed, using stripped text:", (err as Error).message);
    return clean;
  }
}

/**
 * Read a job description and pull the salary range that is EXPLICITLY stated
 * in it — in whatever format the posting uses. The model is told never to
 * guess, so a null means the posting truly states none. Returns an annual USD
 * range, or null.
 */
export async function extractSalaryFromTextAI(text: string): Promise<{ min: number; max: number } | null> {
  if (!text || text.length < 20) return null;
  try {
    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You extract compensation that is EXPLICITLY stated in a job posting. " +
          "Find the pay/salary range the posting actually lists, in any format or " +
          "currency. Convert to an approximate ANNUAL amount in USD (hourly × 2080; " +
          "convert other currencies at rough current rates; base salary only, ignore " +
          "bonus/equity). Respond with ONLY JSON: {\"found\": true, \"min\": <int>, \"max\": <int>} " +
          "if a figure is stated, or {\"found\": false} if the posting states no pay figure. " +
          "NEVER estimate, infer, or invent a number — only report what is written.",
      },
      { role: "user", content: text.slice(0, 12000) },
    ];
    const raw = await deepseekChat(messages, DEEPSEEK_MODEL, 500, true);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as { found?: boolean; min?: number; max?: number };
    if (!parsed.found) return null;
    const min = Math.round(Number(parsed.min));
    const max = Math.round(Number(parsed.max));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 20000 || max > 2000000 || min > max) {
      return null;
    }
    return { min, max };
  } catch {
    return null;
  }
}

/**
 * Ask DeepSeek for a realistic annual base salary range for a job. Reasoning
 * off (lookup-style task). Returns null on any failure or implausible result.
 */
export async function estimateSalaryAI(
  title: string,
  company: string,
  location: string | null,
): Promise<{ min: number; max: number } | null> {
  try {
    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You are a senior technical recruiter who negotiates technical and " +
          "engineering compensation every day and knows current US market pay bands. " +
          "Estimate a realistic ANNUAL BASE salary range in USD for the role described. " +
          "Weigh all three signals:\n" +
          "- TITLE: seniority and scope (e.g. \"Principal\"/\"Lead\"/\"Staff\"/\"Director\" pay " +
          "well above \"Analyst\"/\"Engineer I\"; \"Manager\" adds a premium).\n" +
          "- COMPANY: its industry and pay tier — big tech, top banks, and defense primes " +
          "pay above the market; startups, nonprofits, and public sector below it.\n" +
          "- LOCATION: local cost of labor — NYC / SF Bay / Seattle run high; remote tracks " +
          "national bands; lower-cost metros run below. If location is unknown, assume a US " +
          "national average.\n" +
          "Return base salary only (exclude bonus, equity, and total comp). Respond with " +
          "ONLY a JSON object: {\"min\": <integer>, \"max\": <integer>}. No commentary, no markdown.",
      },
      {
        role: "user",
        content:
          `Estimate the annual base salary range for this role:\n` +
          `Title: ${title}\n` +
          `Company: ${company}\n` +
          `Location: ${location || "Unknown (assume US national average)"}`,
      },
    ];
    const raw = await deepseekChat(messages, DEEPSEEK_MODEL, 400, true);
    const jsonMatch = raw.match(/\{[^}]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as { min?: number; max?: number };
    const min = Math.round(Number(parsed.min));
    const max = Math.round(Number(parsed.max));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 20000 || max > 2000000 || min > max) {
      return null;
    }
    return { min, max };
  } catch {
    return null;
  }
}

export type SalaryResult = { min: number; max: number; source: "extracted" | "ai_estimate" } | null;

/**
 * Resolve salary in three tiers, cheapest first:
 *   1. regex — free, catches common $-prefixed formats
 *   2. AI reads the posting text — catches ANY stated format/currency (still 'extracted')
 *   3. AI estimate from title/company/location — last resort ('ai_estimate')
 */
export async function computeSalary3Tier(
  text: string,
  title: string,
  company: string,
  location: string | null,
): Promise<SalaryResult> {
  const regexHit = extractSalary(text);
  const stated = regexHit ?? (await extractSalaryFromTextAI(text));
  if (stated) return { min: stated.min, max: stated.max, source: "extracted" };
  const est = await estimateSalaryAI(title, company, location);
  if (est) return { min: est.min, max: est.max, source: "ai_estimate" };
  return null;
}

type EnrichRow = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  raw_text: string;
};

/**
 * Enrich a single job in place from its stored raw_text: format the
 * description into HTML and resolve salary. Writes `description` and the
 * salary fields; leaves `raw_text` untouched (it feeds keyword matching).
 * Salary columns use COALESCE so an already-extracted value is never wiped
 * by a null.
 */
export async function enrichJobRow(job: EnrichRow): Promise<void> {
  const [description, salary] = await Promise.all([
    formatDescriptionHTML(job.title, job.company, job.raw_text),
    computeSalary3Tier(job.raw_text, job.title, job.company, job.location),
  ]);
  await pool.query(
    `UPDATE jobs
     SET description = $1,
         salary_min = COALESCE($2, salary_min),
         salary_max = COALESCE($3, salary_max),
         salary_source = COALESCE($4, salary_source)
     WHERE id = $5`,
    [description, salary?.min ?? null, salary?.max ?? null, salary?.source ?? null, job.id],
  );
}

/**
 * Enrich a batch of jobs by id with bounded concurrency. Used by the CSV
 * import path so initially-scraped jobs land already formatted with salary —
 * the same quality the refresh route produces, minus the re-fetch.
 */
export async function enrichJobs(ids: string[]): Promise<{ enriched: number; skipped: number }> {
  if (ids.length === 0) return { enriched: 0, skipped: 0 };

  const concurrency = Math.max(1, parseInt(process.env.ENRICH_CONCURRENCY || "4", 10));
  const maxPerRun = Math.max(1, parseInt(process.env.ENRICH_MAX_PER_RUN || "500", 10));

  let queue = ids;
  if (queue.length > maxPerRun) {
    console.warn(`[enrich] ${queue.length} jobs to enrich exceeds ENRICH_MAX_PER_RUN=${maxPerRun}; enriching the first ${maxPerRun}, ${queue.length - maxPerRun} deferred to the next run.`);
    queue = queue.slice(0, maxPerRun);
  }

  const { rows } = await pool.query<EnrichRow>(
    `SELECT id, title, company, location, raw_text
     FROM jobs WHERE id = ANY($1::uuid[])`,
    [queue],
  );

  let enriched = 0;
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < rows.length) {
      const job = rows[cursor++];
      try {
        await enrichJobRow(job);
        enriched++;
      } catch (err) {
        console.error(`[enrich] job ${job.id} failed:`, (err as Error).message);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, worker));

  console.log(`[enrich] Enriched ${enriched}/${rows.length} jobs (description + salary).`);
  return { enriched, skipped: rows.length - enriched };
}

/**
 * One-off backfill for jobs that predate enrich-on-import: enrich active jobs
 * whose `description` is still NULL. Bounded by `limit`. Not called from the
 * scrape pipeline — invoke manually to fix the historical backlog.
 */
export async function backfillUnenrichedJobs(limit = 200): Promise<{ enriched: number; skipped: number }> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM jobs
     WHERE is_active AND description IS NULL AND raw_text IS NOT NULL
     ORDER BY created_at DESC NULLS LAST
     LIMIT $1`,
    [limit],
  );
  console.log(`[enrich] Backfill: ${rows.length} jobs with NULL description.`);
  return enrichJobs(rows.map(r => r.id));
}
