-- The user's OWN Workday login (real email + a password they enter in the UI),
-- reused across Workday tenants. Replaces the earlier auto-generated-alias model:
-- no fabricated accounts, no +tag emails — the user supplies and owns the creds,
-- and stays in the loop for CAPTCHA / email verification.
CREATE TABLE IF NOT EXISTS workday_credentials (
  user_id      UUID        PRIMARY KEY,
  email        TEXT        NOT NULL,        -- the user's Workday email (their real address)
  password_enc TEXT        NOT NULL,        -- AES-256-GCM encrypted
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- workday_accounts (012) now tracks only per-tenant SESSION + status; the email
-- and password come from workday_credentials. The old per-tenant password column
-- is left in place but unused (nullable-safe).
ALTER TABLE workday_accounts ALTER COLUMN password_enc DROP NOT NULL;
