-- Per-(user, Workday-tenant) account + persisted browser session for the
-- Workday auto-apply handler. Each myworkdayjobs.com company is a SEPARATE
-- tenant needing its own account, so we key by (user_id, tenant), cache which
-- tenants we've registered with, and persist the logged-in session
-- (Playwright storageState) so we authenticate ONCE per tenant then reuse it —
-- the session-reuse piece the reference implementations lacked.

CREATE TABLE IF NOT EXISTS workday_accounts (
  user_id       UUID        NOT NULL,
  tenant        TEXT        NOT NULL,               -- e.g. 'fanniemae' (URL subdomain)
  email         TEXT        NOT NULL,               -- the address used for this tenant's account
  password_enc  TEXT        NOT NULL,               -- AES-256-GCM encrypted (never plaintext)
  storage_state JSONB,                              -- Playwright storageState (cookies/origins) for reuse
  verified      BOOLEAN     NOT NULL DEFAULT false, -- email-verification cleared for this tenant?
  status        TEXT        NOT NULL DEFAULT 'new',  -- new | pending_verification | active | failed
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login    TIMESTAMPTZ,
  PRIMARY KEY (user_id, tenant)
);

CREATE INDEX IF NOT EXISTS idx_workday_accounts_user ON workday_accounts (user_id);
