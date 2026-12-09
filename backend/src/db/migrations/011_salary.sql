-- 011_salary.sql
-- Salary extraction: regex-extracted from job descriptions at import,
-- or AI-estimated on demand (salary_source distinguishes the two).

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS salary_min INTEGER;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS salary_max INTEGER;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS salary_source VARCHAR(20); -- 'extracted' | 'ai_estimate'
