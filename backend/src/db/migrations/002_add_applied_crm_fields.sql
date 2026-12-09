-- 002_add_applied_crm_fields.sql
-- Add CRM fields to applied_jobs for mini-CRM functionality

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'applied_jobs' AND column_name = 'recruiter_name') THEN
    ALTER TABLE applied_jobs ADD COLUMN recruiter_name VARCHAR(255);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'applied_jobs' AND column_name = 'hiring_manager_name') THEN
    ALTER TABLE applied_jobs ADD COLUMN hiring_manager_name VARCHAR(255);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'applied_jobs' AND column_name = 'interview_count') THEN
    ALTER TABLE applied_jobs ADD COLUMN interview_count INTEGER DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'applied_jobs' AND column_name = 'last_communication_date') THEN
    ALTER TABLE applied_jobs ADD COLUMN last_communication_date TIMESTAMPTZ;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'applied_jobs' AND column_name = 'interview_dates') THEN
    ALTER TABLE applied_jobs ADD COLUMN interview_dates JSONB DEFAULT '[]'::jsonb;
  END IF;
END $$;

COMMIT;
