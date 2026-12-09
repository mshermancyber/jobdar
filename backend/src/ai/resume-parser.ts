import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from "./deepseek-client";

// Model for resume parsing
const RESUME_PARSING_MODEL = DEEPSEEK_MODEL;

export interface Skill {
  name: string;
  level: string;
}

export interface Experience {
  area: string;
  years: number;
}

export interface ParsedResume {
  skills: Skill[];
  experience: Experience[];
  seniority: string;
  domains: string[];
  keywords: string[];
}

const SYSTEM_PROMPT =
  "You are a resume parsing assistant. Extract structured data from the resume text. Return ONLY a single valid JSON object, no markdown fences, no explanation, no other text. The JSON must be complete and properly closed.";

/**
 * Build the user prompt for resume parsing.
 */
function buildUserPrompt(resumeText: string): string {
  const truncated = resumeText.slice(0, 12000);
  return `Parse this resume. Return ONLY valid JSON matching this exact schema:

{"skills": [{"name": "SkillName", "level": "beginner|intermediate|advanced|expert"}], "experience": [{"area": "AreaName", "years": 3}], "seniority": "junior|mid|senior|lead|executive", "domains": ["domain1"], "keywords": ["keyword1"]}

Keep skills list to top 20 most relevant. Keep keywords to top 15.

Resume text:
${truncated}`;
}

/**
 * Clean a string that might have markdown code fences or extra whitespace
 * around the JSON content.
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
 * Validate that the parsed object conforms to ParsedResume shape.
 */
function validateParsedResume(data: unknown): ParsedResume {
  if (!data || typeof data !== "object") {
    throw new Error("Resume parser response is not a valid object");
  }

  const obj = data as Record<string, unknown>;

  // Validate skills
  if (!Array.isArray(obj.skills)) {
    throw new Error("Resume parser response missing 'skills' array");
  }
  for (const skill of obj.skills) {
    if (!skill || typeof skill !== "object") {
      throw new Error("Each skill must be an object");
    }
    const s = skill as Record<string, unknown>;
    if (typeof s.name !== "string" || typeof s.level !== "string") {
      throw new Error("Each skill must have 'name' (string) and 'level' (string)");
    }
  }

  // Validate experience
  if (!Array.isArray(obj.experience)) {
    throw new Error("Resume parser response missing 'experience' array");
  }
  for (const exp of obj.experience) {
    if (!exp || typeof exp !== "object") {
      throw new Error("Each experience entry must be an object");
    }
    const e = exp as Record<string, unknown>;
    if (typeof e.area !== "string" || typeof e.years !== "number") {
      throw new Error("Each experience entry must have 'area' (string) and 'years' (number)");
    }
  }

  // Validate seniority
  const rawSeniority: unknown = obj.seniority;
  if (typeof rawSeniority !== "string") {
    throw new Error("Resume parser response missing 'seniority' (string)");
  }
  let seniority: string = rawSeniority.toLowerCase();
  const validSeniority = ["junior", "mid", "senior", "lead", "executive"];
  if (!validSeniority.includes(seniority)) {
    // Default to "mid" if unrecognized
    seniority = "mid";
  }

  // Validate domains
  if (!Array.isArray(obj.domains)) {
    throw new Error("Resume parser response missing 'domains' array");
  }

  // Validate keywords
  if (!Array.isArray(obj.keywords)) {
    throw new Error("Resume parser response missing 'keywords' array");
  }

  return {
    skills: obj.skills as Skill[],
    experience: obj.experience as Experience[],
    seniority,
    domains: obj.domains as string[],
    keywords: obj.keywords as string[],
  };
}

/**
 * Parse a resume text and extract structured data.
 *
 * @param resumeText - The raw text content of the resume
 * @returns Structured resume data including skills, experience, seniority, domains, and keywords
 */
export async function parseResume(resumeText: string): Promise<ParsedResume> {
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(resumeText) },
  ];

  const response = await deepseekChat(messages, RESUME_PARSING_MODEL, 8192);

  let parsed: unknown;
  try {
    const jsonText = extractJsonFromResponse(response);
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(
      `Failed to parse resume parser JSON response: ${
        err instanceof Error ? err.message : String(err)
      }\nRaw response: ${response.slice(0, 500)}`
    );
  }

  return validateParsedResume(parsed);
}
