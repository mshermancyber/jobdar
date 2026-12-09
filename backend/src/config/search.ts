/**
 * Search configuration — everything that defines WHAT jobs you are looking for.
 * All values come from environment variables (see .env.example), so the
 * codebase itself stays domain-neutral.
 *
 *   JOB_KEYWORDS       comma-separated search terms sent to career sites / APIs
 *                      e.g. "data engineer,analytics engineer,etl developer"
 *   JOB_TITLE_PATTERN  optional regex (case-insensitive) a job TITLE must match
 *                      to be imported. If unset, it is built from JOB_KEYWORDS
 *                      plus JOB_TITLE_EXTRA.
 *   JOB_TITLE_EXTRA    optional extra comma-separated title words/phrases
 *   JOB_SEARCH_LOCATION  location string for job-board searches (default "United States")
 *   SKILL_VOCABULARY   optional comma-separated skills/terms the keyword matcher
 *                      should recognise in addition to each user's own profile
 */

function csv(name: string): string[] {
  return (process.env[name] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Search terms. Falls back to a neutral example so a fresh install runs. */
export const JOB_KEYWORDS: string[] = csv("JOB_KEYWORDS").length
  ? csv("JOB_KEYWORDS")
  : ["software engineer"];

export const SEARCH_LOCATION = process.env.JOB_SEARCH_LOCATION || "United States";

export const SKILL_VOCABULARY: string[] = csv("SKILL_VOCABULARY").map((s) => s.toLowerCase());

function buildTitlePattern(): RegExp {
  const explicit = process.env.JOB_TITLE_PATTERN;
  if (explicit) {
    try {
      return new RegExp(explicit, "i");
    } catch {
      console.warn("[config] JOB_TITLE_PATTERN is not a valid regex — falling back to JOB_KEYWORDS");
    }
  }
  const terms = new Set<string>();
  for (const kw of [...JOB_KEYWORDS, ...csv("JOB_TITLE_EXTRA")]) {
    terms.add(kw);
    // also match each significant word so "data engineer" accepts "Senior Data Engineer II"
    // and "Engineer, Data" — kept to words >3 chars to avoid noise
    for (const w of kw.split(/\s+/)) if (w.length > 3) terms.add(w);
  }
  return new RegExp([...terms].map(escapeRe).join("|"), "i");
}

const TITLE_PATTERN = buildTitlePattern();

/** True if a job title matches the configured search focus. */
export function isRelevant(title: string): boolean {
  return TITLE_PATTERN.test(title);
}

/** Encode keywords for URL query strings, e.g. "data engineer" -> "data+engineer". */
export const plus = (s: string) => encodeURIComponent(s).replace(/%20/g, "+");
