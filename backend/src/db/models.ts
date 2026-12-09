/** Represents a registered user. */
export interface User {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  is_admin: boolean;
  created_at: Date;
  updated_at: Date;
}

/** Represents an uploaded resume file. */
export interface Resume {
  id: string;
  user_id: string;
  file_path: string;
  original_name: string;
  raw_text: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

/** Represents extracted skills / experience from a resume. */
export interface ExtractedSkillProfile {
  id: string;
  user_id: string;
  resume_id: string;
  skills_json: Record<string, unknown>;
  experience_json: Record<string, unknown>;
  seniority: string | null;
  domains: Record<string, unknown> | null;
  keywords: Record<string, unknown> | null;
  created_at: Date;
}

/** Represents a scraped job posting. */
export interface Job {
  id: string;
  title: string;
  company: string;
  location: string | null;
  sector: string | null;
  description: string | null;
  description_url: string | null;
  url: string | null;
  raw_text: string | null;
  source: string;
  posted_at: Date | null;
  scraped_at: Date;
  dedup_hash: string;
  is_active: boolean;
  created_at: Date;
}

/** Represents a match between a user's profile and a job posting. */
export interface JobMatch {
  id: string;
  user_id: string;
  job_id: string;
  match_score: number;
  matched_skills: Record<string, unknown> | null;
  missing_skills: Record<string, unknown> | null;
  reasoning: string | null;
  computed_at: Date;
}

/** Represents user search / filter preferences. */
export interface UserPreferences {
  id: string;
  user_id: string;
  locations_json: Record<string, unknown> | null;
  sectors_json: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
}

/** Represents a job the user has applied to. */
export interface AppliedJob {
  id: string;
  user_id: string;
  job_id: string;
  applied_at: Date;
  status: string;
  notes: string | null;
  updated_at: Date;
}
