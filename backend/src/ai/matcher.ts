/**
 * Job-requirements-first keyword match scorer.
 *
 * Previous approach (user→job):
 *     Take the user's ~64 profile terms, search for them in the job text,
 *     score on raw match count via a saturating formula.
 *     Problem: a job that asks for 6 things you have all 6 of only scores ~39
 *     because 58 of your 64 terms are "missing." The score answers
 *     "how much of my résumé is relevant here" instead of
 *     "how qualified am I for what THIS job asks."
 *
 * New approach (job→user):
 *     1. Extract technical requirements FROM the job description using a
 *        configurable skill vocabulary.
 *     2. Check which of those requirements the user's profile satisfies.
 *     3. Score = coverage of job requirements (what % of the job's asks do I meet?).
 *
 *     A job asking for 6 things you have all 6 of ≈ 95+.
 *     A job asking for 15 things you have 8 of ≈ 55-60.
 *     Title matches still get a boost; skill-level hits weight more than generic terms.
 */

import { SKILL_VOCABULARY } from "../config/search.js";

export interface KeywordMatchResult {
  score: number;
  matched: string[];
  missing: string[];
  reasoning: string;
}

/* ------------------------------------------------------------------ */
/*  Skill vocabulary                                                   */
/*  Used to extract "what the job is asking for" from raw text.        */
/*  A small generic base list ships by default; add your own field's   */
/*  terms with SKILL_VOCABULARY in .env (comma-separated). Terms from  */
/*  each user's own profile skills/keywords are always matched too.    */
/*  Multi-word terms are checked first so "project management" isn't   */
/*  split into two separate hits.                                      */
/* ------------------------------------------------------------------ */

const BASE_VOCABULARY: string[] = [
  // --- General professional skills ---
  "stakeholder management", "executive reporting", "cross-functional",
  "team leadership", "mentoring", "project management", "program management",
  "agile", "scrum", "kanban", "vendor management", "budget management",
  "policy development", "process improvement", "communication", "leadership",
  "audit", "compliance", "risk management", "documentation",
  // --- Common technical skills ---
  "python", "java", "javascript", "typescript", "c#", "c++", "go", "rust",
  "sql", "nosql", "postgresql", "mysql", "mongodb", "redis",
  "aws", "azure", "gcp", "kubernetes", "docker", "terraform", "ansible",
  "linux", "windows", "ci/cd", "git", "rest api", "graphql",
  "machine learning", "data analysis", "automation", "scripting",
];

const TECH_VOCABULARY: string[] = Array.from(
  new Set([...BASE_VOCABULARY, ...SKILL_VOCABULARY]),
);

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/** Escape a term for use inside a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build a case-insensitive matcher for a term. Word boundaries are applied
 * on ends that are alphanumeric so multi-word and symbol-bearing terms
 * ("c++", "ci/cd", "zero trust") still match sensibly.
 */
function termRegex(term: string): RegExp {
  const escaped = escapeRegExp(term);
  const lead = /^[a-z0-9]/i.test(term) ? '\\b' : '';
  const tail = /[a-z0-9]$/i.test(term) ? '\\b' : '';
  return new RegExp(`${lead}${escaped}${tail}`, 'i');
}

/**
 * Build a Set of lowercased user terms for O(1) lookup.
 * Includes both exact entries and common aliases/expansions so
 * "Tenable/Nessus" in the profile also matches "tenable" and "nessus"
 * individually when the job mentions them separately.
 */
function buildUserTermSet(skills: string[], keywords: string[]): Set<string> {
  const set = new Set<string>();
  for (const s of skills) {
    const t = s.trim().toLowerCase();
    if (t) {
      set.add(t);
      // Expand slash-separated terms: "tenable/nessus" → also "tenable", "nessus"
      if (t.includes('/') && !['ci/cd', 'tcp/ip', 'ssl/tls', 'ids/ips'].includes(t)) {
        for (const part of t.split('/')) {
          const p = part.trim();
          if (p.length > 1) set.add(p);
        }
      }
    }
  }
  for (const k of keywords) {
    const t = k.trim().toLowerCase();
    if (t) set.add(t);
  }
  return set;
}

/* ------------------------------------------------------------------ */
/*  Scoring constants                                                  */
/* ------------------------------------------------------------------ */

/** Base weight when a job requirement is met by the user */
const REQ_MET_WEIGHT = 1.0;
/** Bonus when a met requirement is in the job title (more important) */
const TITLE_BONUS = 0.5;
/** Bonus when the user has this as a named skill (not just a keyword) */
const SKILL_BONUS = 0.3;

/**
 * Score a job by extracting its requirements and checking user coverage.
 *
 * Direction: job requirements → user profile.
 * "What % of what THIS JOB asks for do I have?"
 */
export function scoreJobKeywords(
  title: string,
  company: string,
  rawText: string,
  skills: string[],
  keywords: string[],
): KeywordMatchResult {
  const titleText = (title ?? '').toLowerCase();
  const bodyText = `${title ?? ''} ${company ?? ''} ${rawText ?? ''}`.toLowerCase();

  // Build the user's term set for fast lookup
  const userTerms = buildUserTermSet(skills, keywords);

  if (userTerms.size === 0) {
    return { score: 0, matched: [], missing: [], reasoning: 'No profile skills or keywords to match against' };
  }

  // --- Step 1: Extract job requirements from the description ---
  // Sort vocabulary by length descending so multi-word terms are matched
  // first and their component words aren't double-counted.
  const sortedVocab = [...TECH_VOCABULARY].sort((a, b) => b.length - a.length);

  const jobRequirements = new Map<string, boolean>(); // term → appears in title?
  const coveredSpans: Array<[number, number]> = []; // prevent double-counting

  for (const term of sortedVocab) {
    const re = termRegex(term);
    let match: RegExpExecArray | null;
    const reGlobal = new RegExp(re.source, 'gi');
    let found = false;

    while ((match = reGlobal.exec(bodyText)) !== null) {
      const start = match.index;
      const end = start + match[0].length;

      // Skip if this span is already covered by a longer term
      const overlaps = coveredSpans.some(([s, e]) => start >= s && end <= e);
      if (overlaps) continue;

      found = true;
      coveredSpans.push([start, end]);
    }

    if (found) {
      const inTitle = re.test(titleText);
      jobRequirements.set(term, inTitle);
    }
  }

  if (jobRequirements.size === 0) {
    // Job has no recognizable technical terms — can't score meaningfully
    return { score: 0, matched: [], missing: [], reasoning: 'No recognizable technical requirements in job posting' };
  }

  // --- Step 2: Check which job requirements the user meets ---
  const matched: string[] = [];
  const missing: string[] = [];
  let metWeight = 0;
  let totalWeight = 0;
  let titleHits = 0;
  const userSkillSet = new Set(skills.map(s => s.trim().toLowerCase()));

  for (const [req, inTitle] of jobRequirements) {
    // Weight this requirement (title reqs matter more)
    const reqWeight = inTitle ? REQ_MET_WEIGHT + TITLE_BONUS : REQ_MET_WEIGHT;
    totalWeight += reqWeight;

    // Check if user has this requirement
    const userHas = userTerms.has(req) || matchesAnyUserTerm(req, userTerms);

    if (userHas) {
      matched.push(req);
      // Full weight + skill bonus if it's a named skill (not just keyword)
      const skillBonus = userSkillSet.has(req) ? SKILL_BONUS : 0;
      metWeight += reqWeight + skillBonus;
      if (inTitle) titleHits++;
    } else {
      missing.push(req);
    }
  }

  // --- Step 3: Score = blended coverage + breadth ---
  // Coverage alone penalizes dense job postings unfairly: a long, dense job
  // listing 27 requirements where you match 14 (52%) scores lower than a
  // generic risk job listing 4 where you match 3 (75%). But 14 matching
  // terms is objectively a much stronger signal than 3.
  //
  // Fix: use sqrt(coverage) so dense postings aren't punished as hard for
  // missing some niche terms, and give a heavier breadth bonus so
  // absolute match count carries real weight.
  //
  // Examples with this formula:
  //   3 matched / 4 reqs  → sqrt(.75)*55 + min(30, log2(4)*8) = 48+16 = 64
  //  14 matched / 27 reqs → sqrt(.52)*55 + min(30, log2(15)*8) = 40+30 = 70
  //  27 matched / 40 reqs → sqrt(.68)*55 + min(30, log2(28)*8) = 45+30 = 75
  const coverageRatio = totalWeight > 0 ? metWeight / totalWeight : 0;
  const breadthBonus = Math.min(30, Math.log2(matched.length + 1) * 8);
  let rawScore = Math.sqrt(coverageRatio) * 55 + breadthBonus;

  // --- Confidence penalty for sparse job postings ---
  // A job with only 1-2 extractable requirements gives unreliable coverage
  // ratios (1/1 = 100% doesn't mean perfect fit). Cap the score based on
  // how many requirements we could actually extract:
  //   1 req  → max 40    (not enough signal)
  //   2 reqs → max 55
  //   3 reqs → max 65
  //   4 reqs → max 75
  //   5 reqs → max 85
  //   6+ reqs → no cap   (enough signal for full range)
  const reqCount = jobRequirements.size;
  const CONFIDENCE_CAPS = [0, 40, 55, 65, 75, 85];
  if (reqCount < CONFIDENCE_CAPS.length) {
    rawScore = Math.min(rawScore, CONFIDENCE_CAPS[reqCount]);
  }

  // Clamp and round
  const score = Math.min(100, Math.max(0, Math.round(rawScore)));

  // --- Reasoning ---
  let reasoning: string;
  if (matched.length === 0) {
    reasoning = 'No job requirements matched by profile';
  } else {
    reasoning = `Met ${matched.length} of ${jobRequirements.size} job requirements`
      + (titleHits > 0 ? ` (${titleHits} in title)` : '')
      + `: ${matched.slice(0, 5).join(', ')}${matched.length > 5 ? '...' : ''}`;
  }

  // Sort missing by relevance: title requirements first
  missing.sort((a, b) => {
    const aTitle = jobRequirements.get(a) ? 1 : 0;
    const bTitle = jobRequirements.get(b) ? 1 : 0;
    return bTitle - aTitle;
  });

  return { score, matched, missing, reasoning };
}

/**
 * Check if a job requirement matches any user term, accounting for
 * common aliases and partial matches.
 * e.g. job asks for "nessus", user has "tenable/nessus"
 */
function matchesAnyUserTerm(requirement: string, userTerms: Set<string>): boolean {
  // Direct lookup already handled by caller; here we handle fuzzy cases

  // Check if any user term contains this requirement or vice versa
  for (const ut of userTerms) {
    // "incident response" in user matches "incident response" in job (exact, handled above)
    // "tenable" in job matches user's "tenable/nessus" (already expanded in buildUserTermSet)

    // User has "nist 800-53", job asks for "nist" — user covers it
    if (ut.startsWith(requirement + ' ') || ut.startsWith(requirement + '-')) return true;

    // User has "siem", job asks for "siem" — exact (handled above)
    // User has "splunk", job asks for "splunk enterprise" — user has the core tool
    if (requirement.startsWith(ut + ' ')) return true;
  }
  return false;
}
