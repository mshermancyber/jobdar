-- 010_rejection_and_slug_health.sql
-- Feature bundle: experience gap filtering, AI scoring, rejection detection,
-- slug health monitoring, closed job detection

-- Add experience_years to user_profiles for experience gap filtering
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS experience_years INT;

-- Add AI scoring and required years columns to job_matches
ALTER TABLE job_matches ADD COLUMN IF NOT EXISTS required_years INT;
ALTER TABLE job_matches ADD COLUMN IF NOT EXISTS ai_score INT;
ALTER TABLE job_matches ADD COLUMN IF NOT EXISTS ai_reasoning TEXT;

-- Slug health tracking table
CREATE TABLE IF NOT EXISTS slug_health (
  id SERIAL PRIMARY KEY,
  company TEXT NOT NULL,
  collector TEXT NOT NULL,
  consecutive_failures INT DEFAULT 0,
  last_success TIMESTAMPTZ,
  last_error TEXT,
  status TEXT DEFAULT 'healthy',
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(company, collector)
);

-- Rejection pattern detection table
CREATE TABLE IF NOT EXISTS rejection_patterns (
  id SERIAL PRIMARY KEY,
  pattern TEXT NOT NULL,
  category TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed rejection patterns (25+ phrases)
INSERT INTO rejection_patterns (pattern, category) VALUES
  ('unfortunately', 'email_body'),
  ('not moving forward', 'email_body'),
  ('position has been filled', 'email_body'),
  ('decided not to proceed', 'email_body'),
  ('other candidates', 'email_body'),
  ('not selected', 'email_subject'),
  ('regret to inform', 'email_body'),
  ('will not be moving forward', 'email_body'),
  ('position is no longer available', 'email_body'),
  ('gone with another candidate', 'email_body'),
  ('we have decided to move forward with other', 'email_body'),
  ('after careful consideration', 'email_body'),
  ('not able to offer', 'email_body'),
  ('we are unable to move', 'email_body'),
  ('we will not be proceeding', 'email_body'),
  ('not a match', 'email_body'),
  ('no longer under consideration', 'email_subject'),
  ('application not selected', 'email_subject'),
  ('rejected', 'email_subject'),
  ('without an offer', 'email_body'),
  ('filled the position internally', 'email_body'),
  ('on hold', 'email_body'),
  ('we have chosen to', 'email_body'),
  ('not pursuing your application', 'email_body'),
  ('we are writing to let you know', 'email_body'),
  ('thank you for your interest', 'email_body'),
  ('position has been cancelled', 'email_body'),
  ('no longer accepting applications', 'email_body'),
  ('application unsuccessful', 'email_subject'),
  ('declined', 'email_subject')
ON CONFLICT DO NOTHING;
