-- 008_interview_times.sql
-- Migrate interview_dates from old format to new format with startTime/endTime
-- Old: plain date strings or {date, type, notes}
-- New: {date, startTime, endTime, company, notes}

DO $$
DECLARE
  rec RECORD;
  old_entry JSONB;
  new_entry JSONB;
  new_entries JSONB;
BEGIN
  FOR rec IN
    SELECT id, interview_dates FROM applied_jobs
    WHERE interview_dates IS NOT NULL AND jsonb_array_length(interview_dates) > 0
  LOOP
    new_entries := '[]'::jsonb;

    FOR old_entry IN SELECT * FROM jsonb_array_elements(rec.interview_dates)
    LOOP
      IF old_entry ? 'startTime' THEN
        new_entries := new_entries || jsonb_build_array(old_entry);
      ELSIF jsonb_typeof(old_entry) = 'string' THEN
        new_entry := jsonb_build_object(
          'date', old_entry,
          'startTime', NULL,
          'endTime', NULL,
          'company', NULL,
          'notes', NULL
        );
        new_entries := new_entries || jsonb_build_array(new_entry);
      ELSIF old_entry ? 'time' THEN
        new_entry := jsonb_build_object(
          'date', old_entry->>'date',
          'startTime', old_entry->>'time',
          'endTime', NULL,
          'company', old_entry->>'company',
          'notes', old_entry->>'notes'
        );
        new_entries := new_entries || jsonb_build_array(new_entry);
      ELSE
        new_entry := jsonb_build_object(
          'date', old_entry->>'date',
          'startTime', NULL,
          'endTime', NULL,
          'company', old_entry->>'company',
          'notes', CASE
            WHEN old_entry->>'type' IS NOT NULL AND old_entry->>'notes' IS NOT NULL AND old_entry->>'notes' != ''
            THEN concat(old_entry->>'type', ' - ', old_entry->>'notes')
            WHEN old_entry->>'type' IS NOT NULL
            THEN old_entry->>'type'
            ELSE old_entry->>'notes'
          END
        );
        new_entries := new_entries || jsonb_build_array(new_entry);
      END IF;
    END LOOP;

    UPDATE applied_jobs SET interview_dates = new_entries WHERE id = rec.id;
  END LOOP;
END $$;
