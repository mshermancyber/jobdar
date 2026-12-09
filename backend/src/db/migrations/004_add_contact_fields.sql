-- 004_add_contact_fields.sql
-- Add phone and email for recruiter and hiring manager

DO $$ BEGIN
  ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS recruiter_email VARCHAR(255);
  ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS recruiter_phone VARCHAR(50);
  ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS hiring_manager_email VARCHAR(255);
  ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS hiring_manager_phone VARCHAR(50);
END $$;
