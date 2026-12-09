-- 006_user_profiles.sql
-- Rich user profile for personal info, skills, experience, education

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT,
  location TEXT,
  nationality TEXT,
  summary TEXT,
  skills JSONB DEFAULT '[]'::jsonb,
  experience JSONB DEFAULT '[]'::jsonb,
  education JSONB DEFAULT '[]'::jsonb,
  languages JSONB DEFAULT '[]'::jsonb,
  linkedin_url TEXT,
  portfolio_url TEXT,
  github_url TEXT,
  visa_sponsorship BOOLEAN DEFAULT FALSE,
  willing_to_relocate BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
