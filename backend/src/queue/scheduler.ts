import { Queue, Worker, type JobsOptions, type ConnectionOptions } from "bullmq";
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync, readdirSync, statSync, existsSync, mkdirSync, unlinkSync, renameSync } from "node:fs";
import { registerBuiltinCollectors, collectorRegistry } from "../collectors/index.js";
import pool from "../db/connection.js";
import { triageJobMatch, type SkillProfile, type JobPosting } from "../ai/job-triage.js";
import { isRelevant } from "../collectors/interface.js";
import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from "../ai/deepseek-client.js";
import { scoreJobKeywords } from "../ai/matcher.js";
import { extractSalary } from "../ai/salary.js";
import { enrichJobs } from "../ai/enrich.js";
import { checkVoice, buildVoiceRewritePrompt } from "../ai/voice-check.js";

const SCRAPE_DIR = process.env.SCRAPE_DIR || "./scrapes";

// ── Queue names ──────────────────────────────────────────────────────────────

const SCRAPE_QUEUE = "jobdar-scrape";
const TRIAGE_QUEUE = "jobdar-triage";
const RERANK_QUEUE = "jobdar-rerank";
const CLOSED_CHECK_QUEUE = "jobdar-closed-check";

// ── Exported queue instances (created lazily by initScheduler) ───────────────

export let scrapeQueue: Queue;
export let triageQueue: Queue;
export let reRankQueue: Queue;
export let closedCheckQueue: Queue;

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Compute the deduplication hash for a raw job posting.
 * Normalizes aggressively to catch near-duplicates:
 *   1. Unicode NFKD normalization
 *   2. Strip common company suffixes (Inc, LLC, Corp, etc.)
 *   3. Strip all punctuation except alphanumeric and spaces
 *   4. Collapse multiple spaces, trim, lowercase
 *   5. SHA256(lowercase(title) + '|' + lowercase(company))
 */
function computeDedupHash(title: string, company: string): string {
  // Remove common company suffixes
  const suffixPattern = /\b(inc\.?|llc|corp\.?|corporation|ltd\.?|l\.p\.?|co\.?|group|holdings|international|company|the)\b/gi;

  const normalize = (s: string): string => {
    return s
      .normalize('NFKD')                           // Unicode normalize
      .replace(suffixPattern, '')                   // Strip company suffixes
      .replace(/[^a-zA-Z0-9]/g, '')                // Strip everything but alphanumerics —
                                                    // whitespace too, so "Data Base
                                                    // Engineer" ≡ "Database Engineer"
      .toLowerCase();
  };

  const normalized = `${normalize(title)}|${normalize(company)}`;
  return createHash('sha256').update(normalized).digest('hex');
}

async function jobExists(dedupHash: string, title: string, company: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM jobs WHERE dedup_hash = $1 OR (title = $2 AND company = $3) LIMIT 1`,
    [dedupHash, title, company],
  );
  return rows.length > 0;
}

/**
 * Insert a new job posting row into the database.
 * Uses ON CONFLICT DO NOTHING so concurrent scrapes producing the same hash
 * only result in one insert. Returns null when the row was not inserted.
 */
async function insertJob(
  dedupHash: string,
  posting: {
    title: string;
    company: string;
    location: string;
    description_url: string;
    raw_text: string;
  },
  source: string,
): Promise<{ id: string } | null> {
  const salary = extractSalary(posting.raw_text);
  const { rows } = await pool.query(
    `INSERT INTO jobs (title, company, location, description_url, raw_text, source, dedup_hash, is_active,
                       salary_min, salary_max, salary_source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10)
     ON CONFLICT (dedup_hash) DO NOTHING
     RETURNING id`,
    [
      posting.title,
      posting.company,
      posting.location,
      posting.description_url,
      posting.raw_text,
      source,
      dedupHash,
      salary?.min ?? null,
      salary?.max ?? null,
      salary ? 'extracted' : null,
    ],
  );
  return rows.length > 0 ? (rows[0] as { id: string }) : null;
}

/**
 * Get all user IDs that have an extracted skill profile.
 */
async function getAllUserIds(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT user_id FROM extracted_skill_profiles`,
  );
  return rows.map((r: { user_id: string }) => r.user_id);
}

/**
 * Get a SkillProfile for a given user from the extracted_skill_profiles table.
 */
async function getSkillProfile(userId: string): Promise<SkillProfile | null> {
  const { rows } = await pool.query(
    `SELECT skills_json, experience_json, seniority, domains
     FROM extracted_skill_profiles
     WHERE user_id = $1
     LIMIT 1`,
    [userId],
  );
  if (rows.length === 0) return null;

  const row = rows[0];
  return {
    skills: (row.skills_json ?? []) as { name: string; level: string }[],
    experience: (row.experience_json ?? []) as { area: string; years: number }[],
    seniority: (row.seniority ?? "") as string,
    domains: (row.domains ?? []) as string[],
  };
}

/**
 * Get a JobPosting struct for a given job_id.
 */
async function getJobPosting(jobId: string): Promise<JobPosting | null> {
  const { rows } = await pool.query(
    `SELECT title, company, raw_text FROM jobs WHERE id = $1`,
    [jobId],
  );
  if (rows.length === 0) return null;

  const r = rows[0];
  return {
    title: r.title,
    company: r.company,
    description: r.raw_text ?? "",
  };
}

/**
 * Get all unmatched (not yet triaged) job IDs.
 */
async function getUnmatchedJobIds(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT jp.id FROM jobs jp
     WHERE jp.is_active = true
       AND NOT EXISTS (
         SELECT 1 FROM job_matches m WHERE m.job_id = jp.id
       )`,
  );
  return rows.map((r: { id: string }) => r.id);
}

/**
 * Get all active job IDs from the last 30 days.
 */
async function getActiveJobIds(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT id FROM jobs WHERE is_active = true AND scraped_at >= NOW() - INTERVAL '30 days'`,
  );
  return rows.map((r: { id: string }) => r.id);
}

/**
 * Mark jobs older than 30 days as inactive.
 */
async function deactivateStaleJobs(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE jobs SET is_active = false WHERE is_active = true AND scraped_at < NOW() - INTERVAL '30 days'`,
  );
  return rowCount ?? 0;
}

/**
 * Store a match result in the job_matches table.
 */
async function upsertMatch(
  jobId: string,
  userId: string,
  matchScore: number,
  matchedSkills: string[],
  missingSkills: string[],
  reasoning: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO job_matches (job_id, user_id, match_score, matched_skills, missing_skills, reasoning)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (job_id, user_id)
     DO UPDATE SET match_score = $3, matched_skills = $4, missing_skills = $5, reasoning = $6, computed_at = NOW()`,
    [
      jobId,
      userId,
      matchScore,
      JSON.stringify(matchedSkills),
      JSON.stringify(missingSkills),
      reasoning,
    ],
  );
}

// ── Worker handlers ──────────────────────────────────────────────────────────

/**
 * Worker for scrapeQueue: runs all collectors, deduplicates, stores new jobs,
 * then schedules a triage job with a 2-hour delay.
 */
const STATE_NAMES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california",
  co: "colorado", ct: "connecticut", de: "delaware", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa",
  ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri",
  mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio",
  ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina",
  sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont",
  va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
  dc: "district of columbia",
};

function extractStates(locations: string[]): string[] {
  const states = new Set<string>();
  for (const loc of locations) {
    const parts = loc.split(",").map(s => s.trim().toLowerCase());
    const stateStr = parts[1] ?? "";
    const abbr = stateStr.replace(/\./g, "").trim();
    if (abbr.length === 2 && STATE_NAMES[abbr]) {
      states.add(abbr);
      states.add(STATE_NAMES[abbr]);
    } else if (stateStr) {
      states.add(stateStr);
      const found = Object.entries(STATE_NAMES).find(([, name]) => name === stateStr);
      if (found) states.add(found[0]);
    }
  }
  return [...states];
}

// Countries/regions that disqualify a posting outright — a "Remote" tag on an
// international req does not make it workable from the US. Word-boundary
// regex so "india" doesn't match "Indianapolis".
const FOREIGN_MARKERS_RE = new RegExp(
  "\\b(india|germany|united kingdom|uk|london|canada|australia|singapore|" +
  "japan|china|brazil|mexico|poland|ireland|israel|romania|hungary|czech|" +
  "netherlands|spain|france|italy|portugal|belgium|sweden|norway|denmark|" +
  "finland|switzerland|austria|philippines|malaysia|vietnam|colombia|" +
  "argentina|chile|costa rica|egypt|south africa|nigeria|kenya|uae|dubai|" +
  "saudi|qatar|international|emea|apac|latam)\\b", "i");

function jobMatchesStates(jobLocation: string, states: string[]): boolean {
  if (!jobLocation) return false;
  const loc = jobLocation.toLowerCase();

  // Placeholder strings like "2 Locations" carry no usable location — reject;
  // the collector should have expanded them.
  if (/^\d+\s+locations?$/.test(loc.trim())) return false;

  // Reject international postings before the remote check — "Remote - India"
  // and "Remote (Any State); International - Germany" must not pass.
  if (FOREIGN_MARKERS_RE.test(loc)) {
    // ...unless a preferred US state also appears (multi-location postings
    // that include a target market are still actionable).
    const hasPreferred = states.some(st =>
      st.length === 2
        ? loc.includes(`, ${st}`) || loc.includes(` ${st},`) || loc.endsWith(` ${st}`) || loc.includes(` ${st} `)
        : loc.includes(st));
    if (!hasPreferred) return false;
    return true;
  }

  if (loc.includes("remote")) return true;
  for (const st of states) {
    if (st.length === 2) {
      if (loc.includes(`, ${st}`) || loc.includes(` ${st},`) || loc.endsWith(` ${st}`) || loc.includes(`.${st}.`) || loc.includes(` ${st} `)) return true;
    } else {
      if (loc.includes(st)) return true;
    }
  }
  // Only pass generic nationwide labels ("United States", "USA", "US")
  // NOT state-specific ones like "OH, United States" or "USA VA McLean"
  if (loc.includes("united states") || loc.includes("usa") || loc === "us") {
    const hasSpecificState = Object.entries(STATE_NAMES).some(([abbr, name]) => {
      if (loc.includes(`, ${abbr}`) || loc.includes(` ${abbr},`) || loc.endsWith(` ${abbr}`) || loc.includes(`.${abbr}.`) || loc.includes(` ${abbr} `) || loc.startsWith(`${abbr},`) || loc.startsWith(`${abbr} `)) return true;
      if (loc.includes(name)) return true;
      return false;
    });
    if (!hasSpecificState) return true;
  }
  return false;
}

async function getPreferredStates(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT DISTINCT locations_json FROM user_preferences WHERE locations_json IS NOT NULL`,
  );
  const allLocs: string[] = [];
  for (const row of rows) {
    const locs = row.locations_json as string[];
    if (Array.isArray(locs)) allLocs.push(...locs);
  }
  return extractStates(allLocs);
}

function escapeCsvField(val: string): string {
  if (val.includes('"') || val.includes(",") || val.includes("\n") || val.includes("\r")) {
    return '"' + val.replace(/"/g, '""') + '"';
  }
  return val;
}

function csvLine(source: string, title: string, company: string, location: string, url: string, text: string): string {
  const strip = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ");
  return [source, title, company, location, url, text].map(s => escapeCsvField(strip(s))).join(",");
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { current += '"'; i++; }
      else if (ch === '"') { inQuotes = false; }
      else { current += ch; }
    } else {
      if (ch === '"') { inQuotes = true; }
      else if (ch === ",") { fields.push(current); current = ""; }
      else { current += ch; }
    }
  }
  fields.push(current);
  return fields;
}

async function handleScrape(): Promise<void> {
  registerBuiltinCollectors();
  if (!existsSync(SCRAPE_DIR)) mkdirSync(SCRAPE_DIR, { recursive: true });

  const collectors = collectorRegistry.getAll();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const csvPath = `${SCRAPE_DIR}/scrape-${timestamp}.csv`;

  console.log(`[scrape] Phase 1: Collecting from ${collectors.length} sources -> ${csvPath}`);

  const stream = createWriteStream(csvPath);
  stream.write("source,title,company,location,description_url,raw_text\n");
  let totalCollected = 0;

  for (const collector of collectors) {
    try {
      const rawJobs = await collector.collect();
      for (const raw of rawJobs) {
        stream.write(csvLine(collector.source, raw.title, raw.company, raw.location, raw.description_url, raw.raw_text) + "\n");
      }
      totalCollected += rawJobs.length;
      console.log(`[scrape] ${collector.name}: ${rawJobs.length} jobs written to CSV`);

      // Slug health: record success
      try {
        const { recordSuccess } = await import('../jobs/slug-health.js');
        const company = collector.source || collector.name;
        await recordSuccess(company, collector.name);
      } catch { /* slug-health tracking failure is non-fatal */ }
    } catch (err) {
      console.error(`[scrape] ${collector.name} failed:`, err);

      // Slug health: record failure
      try {
        const { recordFailure } = await import('../jobs/slug-health.js');
        const company = collector.source || collector.name;
        await recordFailure(company, collector.name, (err as Error).message || String(err));
      } catch { /* slug-health tracking failure is non-fatal */ }
    }
  }

  await new Promise<void>((resolve, reject) => stream.end(() => resolve()));
  console.log(`[scrape] Phase 1 done. ${totalCollected} jobs in ${csvPath}`);

  console.log(`[scrape] Phase 2: Importing from CSV...`);
  await importFromCsv(csvPath);
}

async function keywordMatchNewJobs(): Promise<void> {
  const userIds = await getAllUserIds();
  if (userIds.length === 0) return;

  const unmatchedIds = await getUnmatchedJobIds();
  if (unmatchedIds.length === 0) return;

  console.log(`[match] Keyword-scoring ${unmatchedIds.length} unmatched jobs for ${userIds.length} users...`);
  let scored = 0;

  // Track AI scoring quota per day (max 100)
  const aiQuotaKey = `ai_score_quota_${new Date().toISOString().slice(0, 10)}`;
  let aiScoreCount = 0;
  try {
    const { rows } = await pool.query(
      `SELECT calls_count FROM api_cache WHERE cache_key = $1 LIMIT 1`,
      [aiQuotaKey]
    );
    aiScoreCount = rows.length > 0 ? parseInt(rows[0].calls_count, 10) : 0;
  } catch { /* proceed without quota if table missing */ }

  for (const userId of userIds) {
    const { rows: profileRows } = await pool.query(
      `SELECT skills_json, keywords FROM extracted_skill_profiles WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    if (profileRows.length === 0) continue;
    const skills = (profileRows[0].skills_json ?? []) as { name: string }[];
    const keywords = (profileRows[0].keywords ?? []) as string[];
    const merged = [
      ...skills.map(s => s.name.toLowerCase()),
      ...keywords.map((k: string) => k.toLowerCase()),
    ];
    const uniqueKeywords = [...new Set(merged)];
    if (uniqueKeywords.length === 0) continue;

    // Get user's experience_years for gap filtering
    let userExperienceYears = 0;
    try {
      const { rows: expRows } = await pool.query(
        `SELECT experience_years FROM user_profiles WHERE user_id = $1 LIMIT 1`,
        [userId],
      );
      if (expRows.length > 0 && expRows[0].experience_years != null) {
        userExperienceYears = parseInt(expRows[0].experience_years, 10) || 0;
      }
    } catch { /* ignore */ }

    // Get user's profile for AI scoring
    let userProfileSummary = '';
    let userProfileSkills: string[] = [];
    let userProfileExperience: { title: string; company: string; description: string }[] = [];
    try {
      const { rows: fullProfileRows } = await pool.query(
        `SELECT summary, skills, experience FROM user_profiles WHERE user_id = $1 LIMIT 1`,
        [userId],
      );
      if (fullProfileRows.length > 0) {
        userProfileSummary = (fullProfileRows[0].summary as string) || '';
        userProfileSkills = (fullProfileRows[0].skills || []) as string[];
        userProfileExperience = (fullProfileRows[0].experience || []) as { title: string; company: string; description: string }[];
      }
    } catch { /* ignore */ }

    const BATCH = 200;
    for (let i = 0; i < unmatchedIds.length; i += BATCH) {
      const batch = unmatchedIds.slice(i, i + BATCH);
      const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");
      const { rows: jobs } = await pool.query(
        `SELECT id, title, company, COALESCE(raw_text, '') AS raw_text
         FROM jobs WHERE id IN (${placeholders})`,
        batch,
      );

      // Collect high-score matches for potential AI re-scoring
      const highScoreCandidates: Array<{
        jobId: string;
        userId: string;
        score: number;
        matched: string[];
        missing: string[];
        reasoning: string;
        title: string;
        company: string;
        raw_text: string;
        requiredYears: number | null;
      }> = [];

      for (const job of jobs) {
        const kwResult = scoreJobKeywords(
          job.title, job.company, job.raw_text,
          skills.map(s => s.name), keywords,
        );
        const matched = kwResult.matched;
        const missing = kwResult.missing;
        let score = kwResult.score;

        // Feature 2: Experience gap filtering
        let requiredYears: number | null = null;
        const rawText = job.raw_text as string;
        if (rawText) {
          // Extract required years from job description using multiple regex patterns
          const yearPatterns = [
            /(?:requires?|minimum|at least)\s*(\d+)\+?\s*years/i,
            /\b(\d+)\-\d+\s*years/i,
            /(\d+)\+?\s*years\s*(?:of\s*)?(?:experience|professional)/i,
          ];
          for (const pat of yearPatterns) {
            const match = rawText.match(pat);
            if (match) {
              requiredYears = parseInt(match[1], 10);
              break;
            }
          }
        }

        // Cap match score if experience gap detected
        const reasoningParts: string[] = [];
        reasoningParts.push(kwResult.reasoning);

        if (requiredYears !== null && userExperienceYears > 0 && requiredYears > userExperienceYears + 3) {
          const origScore = score;
          score = Math.min(score, 30);
          reasoningParts.push(`Experience gap: requires ${requiredYears}+ years, user has ${userExperienceYears}. Score capped at 30.`);
        }

        const reasoning = reasoningParts.join(' ');

        await upsertMatch(job.id, userId, score, matched, missing, reasoning);
        scored++;

        // After upsert, store required_years in job_matches
        if (requiredYears !== null) {
          try {
            await pool.query(
              `UPDATE job_matches SET required_years = $1 WHERE job_id = $2 AND user_id = $3`,
              [requiredYears, job.id, userId]
            );
          } catch { /* ignore if column doesn't exist yet */ }
        }

        // Collect for AI re-scoring if score >= 60 and we haven't exceeded quota
        if (score >= 60 && aiScoreCount < 100) {
          highScoreCandidates.push({
            jobId: job.id,
            userId,
            score,
            matched,
            missing,
            reasoning,
            title: job.title,
            company: job.company,
            raw_text: job.raw_text,
            requiredYears,
          });
        }
      }

      // Feature 4: AI re-score for high-match jobs in batches of 5
      if (highScoreCandidates.length > 0) {
        const AI_BATCH = 5;
        for (let ai = 0; ai < highScoreCandidates.length; ai += AI_BATCH) {
          const aiBatch = highScoreCandidates.slice(ai, ai + AI_BATCH);
          if (aiScoreCount >= 100) break;

          try {
            await aiRescoreBatch(aiBatch, userProfileSummary, userProfileSkills, userProfileExperience);
            aiScoreCount += aiBatch.length;
          } catch (err) {
            console.error(`[match] AI re-score batch failed:`, (err as Error).message);
          }

          // Respect rate limit
          if (ai + AI_BATCH < highScoreCandidates.length) {
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }
      }
    }
  }

  // Update AI scoring quota
  try {
    await pool.query(
      `INSERT INTO api_cache (cache_key, calls_count, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (cache_key)
       DO UPDATE SET calls_count = $2, updated_at = NOW()`,
      [aiQuotaKey, aiScoreCount]
    );
  } catch { /* ignore */ }

  console.log(`[match] Done. ${scored} keyword match records created. AI re-scores: ${aiScoreCount}.`);
}

/**
 * AI Re-score batch using DeepSeek.
 * Runs a multi-step scoring rubric for a batch of jobs against a user profile.
 * Stores ai_score and ai_reasoning in job_matches.
 */
async function aiRescoreBatch(
  candidates: Array<{
    jobId: string;
    userId: string;
    score: number;
    matched: string[];
    missing: string[];
    reasoning: string;
    title: string;
    company: string;
    raw_text: string;
    requiredYears: number | null;
  }>,
  profileSummary: string,
  profileSkills: string[],
  profileExperience: { title: string; company: string; description: string }[],
): Promise<void> {
  const expSummary = profileExperience
    .map(e => `${e.title} at ${e.company}`)
    .join('; ');

  const jobsText = candidates.map((c, i) =>
    `Job ${i + 1}:
ID: ${c.jobId}
Title: ${c.title}
Company: ${c.company}
Description: ${(c.raw_text || '').slice(0, 1500)}
Keyword Score: ${c.score}%
Matched Skills: ${c.matched.join(', ')}
Missing Skills: ${c.missing.join(', ')}`
  ).join('\n\n');

  const systemPrompt = `You are a job matching analyst. For each job provided, score how well it matches the candidate using a 6-step rubric.

Candidate Profile:
- Summary: ${profileSummary || 'N/A'}
- Skills: ${profileSkills.join(', ') || 'N/A'}
- Experience: ${expSummary || 'N/A'}

Scoring Rubric (for each job):
Step 1: Extract key requirements from the job description
Step 2: Match against candidate's skills
Step 3: Assess experience level fit
Step 4: Check location compatibility (if mentioned)
Step 5: Identify dealbreakers (e.g., missing required certifications, wrong domain)
Step 6: Final score 0-100 with reasoning

Return ONLY a valid JSON array with one object per job, no markdown fences:
[
  {
    "jobId": "<the job ID>",
    "aiScore": <0-100 integer>,
    "aiReasoning": "<2-3 sentence explanation>"
  }
]`;

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `Score these ${candidates.length} job(s) against the candidate profile:\n\n${jobsText}` },
  ];

  const response = await deepseekChat(messages, DEEPSEEK_MODEL, 4096);
  let jsonText = response.trim();
  const fenceMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) jsonText = fenceMatch[1].trim();

  // Voice check on AI output
  const voiceResult = checkVoice(jsonText);
  if (!voiceResult.passed) {
    console.warn(`[match] AI voice check flagged: ${voiceResult.flaggedWords.join(', ')}`);
    // For reasoning text, we accept it but log the flags
  }

  let scores: Array<{ jobId: string; aiScore: number; aiReasoning: string }>;
  try {
    scores = JSON.parse(jsonText);
    if (!Array.isArray(scores)) {
      scores = [scores];
    }
  } catch {
    // Fallback: try to extract individual JSON objects
    const matches = jsonText.match(/\{[^}]+\}/g);
    if (matches) {
      scores = matches.map(m => JSON.parse(m));
    } else {
      console.error('[match] Could not parse AI re-score response');
      return;
    }
  }

  for (const s of scores) {
    const candidate = candidates.find(c => c.jobId === s.jobId);
    if (!candidate) continue;

    const aiScore = Math.max(0, Math.min(100, Math.round(s.aiScore || candidate.score)));
    const aiReasoning = (s.aiReasoning || '').slice(0, 2000);

    // Voice check on reasoning
    const reasoningCheck = checkVoice(aiReasoning);
    const finalReasoning = reasoningCheck.passed
      ? aiReasoning
      : aiReasoning; // Accept even with flags, just log

    try {
      await pool.query(
        `UPDATE job_matches
         SET ai_score = $1, ai_reasoning = $2
         WHERE job_id = $3 AND user_id = $4`,
        [aiScore, finalReasoning, candidate.jobId, candidate.userId]
      );
    } catch (err) {
      console.error(`[match] Failed to store AI score for job ${candidate.jobId}:`, (err as Error).message);
    }
  }
}

async function importFromCsv(csvPath: string): Promise<void> {
  if (!existsSync(csvPath)) {
    console.error(`[import] CSV not found: ${csvPath}`);
    return;
  }

  const preferredStates = await getPreferredStates();
  const hasLocationPrefs = preferredStates.length > 0;
  if (hasLocationPrefs) {
    console.log(`[import] Filtering to states: ${preferredStates.filter(s => s.length === 2).join(", ").toUpperCase()}`);
  }

  const content = readFileSync(csvPath, "utf-8");
  const lines = content.split("\n").slice(1).filter(l => l.trim());

  let totalNew = 0;
  let skippedLocation = 0;
  let dupes = 0;
  const newIds: string[] = [];

  for (const line of lines) {
    try {
      const [source, title, company, location, descUrl, rawText] = parseCsvLine(line);
      if (!title || !company) continue;

      if (!isRelevant(title)) continue;

      if (hasLocationPrefs && !jobMatchesStates(location, preferredStates)) {
        skippedLocation++;
        continue;
      }

      const hash = computeDedupHash(title, company);
      if (await jobExists(hash, title, company)) { dupes++; continue; }

      const inserted = await insertJob(hash, { title, company, location, description_url: descUrl, raw_text: rawText }, source);
      if (!inserted) { dupes++; continue; }
      newIds.push(inserted.id);
      totalNew++;
    } catch (err) {
      console.error(`[import] Error on line:`, (err as Error).message);
    }
  }

  const staleCount = await deactivateStaleJobs();
  console.log(`[import] Done. ${totalNew} new, ${dupes} dupes, ${skippedLocation} filtered, ${staleCount} stale deactivated.`);

  // Triage disabled — re-enable when ready to score with DeepSeek
  // if (triageQueue) {
  //   await triageQueue.add("triage", {}, { delay: 2 * 60 * 60 * 1000 });
  //   console.log("[import] Triage scheduled (2h delay).");
  // }

  await keywordMatchNewJobs();

  // Enrich the newly-imported jobs to the same quality the refresh route
  // produces: format the description into HTML and resolve salary (3-tier).
  // Operates on the stored raw_text — no re-fetch. Without this, freshly
  // scraped jobs land with a NULL description and only a regex salary pass.
  if (newIds.length > 0) {
    try {
      await enrichJobs(newIds);
    } catch (err) {
      console.error(`[import] Enrichment pass failed:`, (err as Error).message);
    }
  }

  archiveCsv(csvPath);
  rotateArchive();
}

function archiveCsv(csvPath: string): void {
  try {
    const archiveDir = `${SCRAPE_DIR}/archive`;
    if (!existsSync(archiveDir)) mkdirSync(archiveDir, { recursive: true });
    const basename = csvPath.split("/").pop()!;
    renameSync(csvPath, `${archiveDir}/${basename}`);
    console.log(`[import] Archived ${basename}`);
  } catch (err) {
    console.error(`[import] Archive failed:`, (err as Error).message);
  }
}

function rotateArchive(): void {
  try {
    const archiveDir = `${SCRAPE_DIR}/archive`;
    if (!existsSync(archiveDir)) return;
    const files = readdirSync(archiveDir)
      .filter(f => f.startsWith("scrape-") && f.endsWith(".csv"))
      .map(f => ({ name: f, mtime: statSync(`${archiveDir}/${f}`).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    const toDelete = files.slice(3);
    for (const f of toDelete) {
      unlinkSync(`${archiveDir}/${f.name}`);
    }
    if (toDelete.length > 0) console.log(`[import] Rotated ${toDelete.length} old archives, kept 3.`);
  } catch { /* non-critical */ }
}

/**
 * Worker for triageQueue: for each unmatched job × each user with a skill profile,
 * run triageJobMatch() and store the result in job_matches.
 */
async function handleTriage(): Promise<void> {
  await keywordMatchNewJobs();

  // DeepSeek triage disabled — re-enable when ready
  /*
  const jobIds = await getUnmatchedJobIds();
  const userIds = await getAllUserIds();

  if (jobIds.length === 0 || userIds.length === 0) {
    console.log(`[triage] No work to do (jobs=${jobIds.length}, users=${userIds.length}).`);
    return;
  }

  console.log(`[triage] Matching ${jobIds.length} jobs against ${userIds.length} users...`);
  let matchedCount = 0;

  for (const jobId of jobIds) {
    const jobPosting = await getJobPosting(jobId);
    if (!jobPosting) continue;

    for (const userId of userIds) {
      try {
        const skillProfile = await getSkillProfile(userId);
        if (!skillProfile) continue;
        const result = await triageJobMatch(skillProfile, jobPosting);
        await upsertMatch(jobId, userId, result.match_score, result.matched_skills, result.missing_skills, result.reasoning);
        matchedCount++;
      } catch (err) {
        console.error(`[triage] Error matching job ${jobId} user ${userId}:`, err);
      }
    }
  }

  console.log(`[triage] Done. ${matchedCount} match records processed.`);
  */
}

/**
 * Worker for reRankQueue: re-evaluate all active jobs against all user profiles,
 * update match scores, and deactivate stale jobs.
 */
async function handleReRank(): Promise<void> {
  console.log("[rerank] Disabled — skipping DeepSeek calls.");
  return;

  /*
  const jobIds = await getActiveJobIds();
  const userIds = await getAllUserIds();

  if (jobIds.length === 0 || userIds.length === 0) {
    console.log(`[rerank] No work to do (jobs=${jobIds.length}, users=${userIds.length}).`);
  } else {
    console.log(`[rerank] Re-evaluating ${jobIds.length} jobs against ${userIds.length} users...`);

    let updatedCount = 0;

    for (const jobId of jobIds) {
      const jobPosting = await getJobPosting(jobId);
      if (!jobPosting) continue;

      for (const userId of userIds) {
        try {
          const skillProfile = await getSkillProfile(userId);
          if (!skillProfile) continue;

          const result = await triageJobMatch(skillProfile, jobPosting);

          await upsertMatch(
            jobId,
            userId,
            result.match_score,
            result.matched_skills,
            result.missing_skills,
            result.reasoning,
          );
          updatedCount++;
        } catch (err) {
          console.error(
            `[rerank] Error re-ranking job ${jobId} user ${userId}:`,
            err,
          );
        }
      }
    }

    console.log(`[rerank] ${updatedCount} match records updated.`);
  }

  const staleCount = await deactivateStaleJobs();
  console.log(`[rerank] ${staleCount} stale jobs deactivated.`);
  console.log("[rerank] Weekly re-rank complete.");
  */
}

// ── Closed-check handler ──────────────────────────────────────────────────

/**
 * Weekly task: check all jobs that users have applied to for closure.
 */
async function handleClosedCheck(): Promise<void> {
  console.log('[closed-check] Starting weekly closed job check...');
  try {
    const { rows: appliedJobs } = await pool.query(
      `SELECT DISTINCT j.id, COALESCE(j.url, j.description_url) AS url, j.source, j.company, j.title
       FROM jobs j
       JOIN applied_jobs aj ON aj.job_id = j.id
       WHERE j.is_active = true
         AND (j.url IS NOT NULL OR j.description_url IS NOT NULL)`
    );

    if (appliedJobs.length === 0) {
      console.log('[closed-check] No applied jobs to check.');
      return;
    }

    const { batchCheckClosed } = await import('../jobs/closed-check.js');
    const results = await batchCheckClosed(appliedJobs as Array<{
      id: string; url: string; source: string; company: string; title: string;
    }>);

    let closedCount = 0;
    for (const result of results) {
      if (result.closed) {
        try {
          await pool.query(
            `UPDATE jobs SET is_active = false WHERE id = $1`,
            [result.jobId]
          );
          closedCount++;
        } catch (err) {
          console.error(`[closed-check] Failed to deactivate job ${result.jobId}:`, (err as Error).message);
        }
      }
    }

    console.log(`[closed-check] Done. ${closedCount} jobs deactivated out of ${results.length} checked.`);
  } catch (err) {
    console.error('[closed-check] Failed:', (err as Error).message);
  }
}

// ── Scheduler initialisation ─────────────────────────────────────────────────

/**
 * Initialise BullMQ queues and schedule repeatable jobs.
 * Does NOT create workers — call initWorkers() separately (typically in a
 * dedicated worker process) so that heavy scrape/triage work cannot block
 * the API event loop.
 */
export async function initQueues(redisConnection: ConnectionOptions): Promise<void> {
  scrapeQueue = new Queue(SCRAPE_QUEUE, { connection: redisConnection });
  triageQueue = new Queue(TRIAGE_QUEUE, { connection: redisConnection });
  reRankQueue = new Queue(RERANK_QUEUE, { connection: redisConnection });
  closedCheckQueue = new Queue(CLOSED_CHECK_QUEUE, { connection: redisConnection });

  // Clear stale repeatable jobs before adding current schedule
  try {
    const oldRepeatables = await scrapeQueue.getRepeatableJobs();
    for (const job of oldRepeatables) {
      await scrapeQueue.removeRepeatableByKey(job.key);
    }
  } catch (_) {}

  const scrapeRepeat: JobsOptions = {
    repeat: { pattern: "0 3 * * *", tz: process.env.SCHEDULE_TZ || "UTC" },
  };
  const rerankRepeat: JobsOptions = {
    repeat: { pattern: "0 2 * * 0", tz: process.env.SCHEDULE_TZ || "UTC" },
  };

  scrapeQueue.add("scrape", {}, scrapeRepeat).catch((err) => {
    console.error("[scheduler] Failed to schedule repeatable scrape job:", err);
  });
  reRankQueue.add("rerank", {}, rerankRepeat).catch((err) => {
    console.error("[scheduler] Failed to schedule repeatable rerank job:", err);
  });

  const closedCheckRepeat: JobsOptions = {
    repeat: { pattern: "0 5 * * 1", tz: process.env.SCHEDULE_TZ || "UTC" },
  };
  closedCheckQueue.add("closed-check", {}, closedCheckRepeat).catch((err) => {
    console.error("[scheduler] Failed to schedule repeatable closed-check job:", err);
  });

  console.log("[scheduler] Queues initialised (scrape daily at 3 AM ET).");
}

/**
 * Start BullMQ workers that process scrape/triage/rerank jobs.
 * Run this in a dedicated worker process, NOT in the API server.
 */
export function initWorkers(redisConnection: ConnectionOptions): void {
  scrapeQueue = new Queue(SCRAPE_QUEUE, { connection: redisConnection });
  triageQueue = new Queue(TRIAGE_QUEUE, { connection: redisConnection });
  reRankQueue = new Queue(RERANK_QUEUE, { connection: redisConnection });
  closedCheckQueue = new Queue(CLOSED_CHECK_QUEUE, { connection: redisConnection });

  const workerOpts = { connection: redisConnection, lockDuration: 3_600_000 };
  new Worker(SCRAPE_QUEUE, handleScrape, workerOpts);
  new Worker(TRIAGE_QUEUE, handleTriage, workerOpts);
  new Worker(RERANK_QUEUE, handleReRank, workerOpts);
  new Worker(CLOSED_CHECK_QUEUE, handleClosedCheck, workerOpts);

  console.log("[worker] All workers started.");
}

/** @deprecated Use initQueues() in API server and initWorkers() in worker process */
export async function initScheduler(redisConnection: ConnectionOptions): Promise<void> {
  await initQueues(redisConnection);
  initWorkers(redisConnection);
}
