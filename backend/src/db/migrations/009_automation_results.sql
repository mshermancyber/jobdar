-- 009_automation_results.sql
-- Store AI-driven automation results for job auto-apply tasks

CREATE TABLE IF NOT EXISTS automation_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  job_id UUID REFERENCES jobs(id),
  task_id VARCHAR(100) NOT NULL,
  status VARCHAR(50) NOT NULL,
  steps_taken INTEGER DEFAULT 0,
  fields_filled JSONB DEFAULT '[]',
  screenshots JSONB DEFAULT '[]',
  summary TEXT,
  errors JSONB DEFAULT '[]',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_results_user_id ON automation_results(user_id);
CREATE INDEX IF NOT EXISTS idx_automation_results_task_id ON automation_results(task_id);
