-- 003_hidden_jobs.sql
-- Allow users to hide jobs they are not interested in

CREATE TABLE IF NOT EXISTS hidden_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  hidden_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, job_id)
);
CREATE INDEX IF NOT EXISTS idx_hidden_jobs_user ON hidden_jobs(user_id);
