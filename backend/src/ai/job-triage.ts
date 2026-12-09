import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from "./deepseek-client";
import type { ParsedResume } from "./resume-parser";

// Model for job triage
const JOB_TRIAGE_MODEL = DEEPSEEK_MODEL;

export interface SkillProfile {
  skills: { name: string; level: string }[];
  experience: { area: string; years: number }[];
  seniority: string;
  domains: string[];
}

export interface JobPosting {
  title: string;
  company: string;
  description: string;
}

export interface TriageResult {
  match_score: number;
  matched_skills: string[];
  missing_skills: string[];
  reasoning: string;
}

const SYSTEM_PROMPT = `You are a strict job matching specialist. Compare the candidate profile to the job posting.

Scoring rules:
- The PRIMARY factor is role/domain fit. A candidate whose background is in one field should score <20 on a role in an unrelated field.
- Only count skills that the job ACTUALLY REQUIRES, not transferable/generic skills.
- matched_skills should ONLY list candidate skills that the job description explicitly asks for.
- Seniority matters: a VP-level candidate applying for a junior role loses 15-20 points, and vice versa.
- Specificity matters: if the job requires niche skills the candidate lacks (e.g. specific certifications, programming languages, cloud platforms), deduct accordingly.
- SPREAD your scores. Do NOT give the same score to different jobs. Use the full range:
  95-100: Dream job — exact domain, exact seniority, every listed skill matches.
  85-94: Strong fit — right domain and seniority, missing 1-2 nice-to-haves.
  70-84: Good fit — right domain, minor seniority or skill gaps.
  50-69: Decent — same broad domain, notable gaps in seniority or required skills.
  20-49: Weak — adjacent domain or major skill gaps.
  0-19: No fit — different domain entirely.
- Be strict. Most jobs should score below 50 unless the domain AND seniority AND most skills match.

Return ONLY valid JSON.`;

/**
 * Build a SkillProfile from the ParsedResume.
 */
export function toSkillProfile(resume: ParsedResume): SkillProfile {
  return {
    skills: resume.skills,
    experience: resume.experience,
    seniority: resume.seniority,
    domains: resume.domains,
  };
}

/**
 * Build the user prompt for job triage.
 */
function buildUserPrompt(skillProfile: SkillProfile, jobPosting: JobPosting): string {
  const candidateProfile = JSON.stringify({
    skills: skillProfile.skills,
    experience: skillProfile.experience,
    seniority: skillProfile.seniority,
    domains: skillProfile.domains,
  });

  const jobInfo = JSON.stringify({
    title: jobPosting.title,
    company: jobPosting.company,
    description: jobPosting.description,
  });

  return `Compare this candidate to this job:
Candidate Profile: ${candidateProfile}
Job Posting: ${jobInfo}
Return JSON: {"match_score": number (0-100), "matched_skills": [string], "missing_skills": [string], "reasoning": string (max 200 chars)}`;
}

/**
 * Extract clean JSON from a response that might contain markdown code fences.
 */
function extractJsonFromResponse(raw: string): string {
  let cleaned = raw.trim();

  // Remove markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  return cleaned;
}

/**
 * Validate that the parsed object conforms to TriageResult shape.
 */
function validateTriageResult(data: unknown): TriageResult {
  if (!data || typeof data !== "object") {
    throw new Error("Job triage response is not a valid object");
  }

  const obj = data as Record<string, unknown>;

  // Validate match_score
  if (typeof obj.match_score !== "number") {
    throw new Error("Job triage response missing or invalid 'match_score' (number)");
  }
  const matchScore = Math.max(0, Math.min(100, Math.round(obj.match_score)));

  // Validate matched_skills
  if (!Array.isArray(obj.matched_skills)) {
    throw new Error("Job triage response missing 'matched_skills' array");
  }
  const matchedSkills: string[] = (obj.matched_skills as unknown[]).map((s: unknown) => {
    if (typeof s !== "string") {
      throw new Error("Each matched_skill must be a string");
    }
    return s;
  });

  // Validate missing_skills
  if (!Array.isArray(obj.missing_skills)) {
    throw new Error("Job triage response missing 'missing_skills' array");
  }
  const missingSkills: string[] = (obj.missing_skills as unknown[]).map((s: unknown) => {
    if (typeof s !== "string") {
      throw new Error("Each missing_skill must be a string");
    }
    return s;
  });

  // Validate reasoning
  const rawReasoning: unknown = obj.reasoning;
  if (typeof rawReasoning !== "string") {
    throw new Error("Job triage response missing or invalid 'reasoning' (string)");
  }
  const reasoning = rawReasoning.slice(0, 200);

  return {
    match_score: matchScore,
    matched_skills: matchedSkills,
    missing_skills: missingSkills,
    reasoning,
  };
}

/**
 * Triages a job match by comparing a candidate's skill profile against a job posting.
 *
 * @param skillProfile - The candidate's skill profile (skills, experience, seniority, domains)
 * @param jobPosting - The job posting details (title, company, description)
 * @returns A triage result with match score, matched/missing skills, and reasoning
 */
export async function triageJobMatch(
  skillProfile: SkillProfile,
  jobPosting: JobPosting
): Promise<TriageResult> {
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(skillProfile, jobPosting) },
  ];

  const response = await deepseekChat(messages, JOB_TRIAGE_MODEL, 2048);

  let parsed: unknown;
  try {
    const jsonText = extractJsonFromResponse(response);
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(
      `Failed to parse job triage JSON response: ${
        err instanceof Error ? err.message : String(err)
      }\nRaw response: ${response.slice(0, 500)}`
    );
  }

  return validateTriageResult(parsed);
}
