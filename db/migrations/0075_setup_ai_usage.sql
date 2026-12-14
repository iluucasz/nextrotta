-- The AI that closes the loose ends of a company's own commission rule during its first configuration
-- (lib/setup-commission-ai.ts). The platform pays for it (it is part of the onboarding, never the company's AI credits),
-- so each call is logged here: what it cost, and how many a company made in a day (a cap keeps a runaway loop cheap).
-- Kept apart from ai_messages so it does not show up in the admin's assistant history.

CREATE TABLE setup_ai_usage (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    UUID NOT NULL REFERENCES organizations (id),
  user_id            UUID,
  prompt_tokens      INTEGER NOT NULL DEFAULT 0,
  completion_tokens  INTEGER NOT NULL DEFAULT 0,
  -- What the provider charged, in R$ (from the platform's AI prices).
  cost               NUMERIC(12, 6) NOT NULL DEFAULT 0,
  outcome            VARCHAR(16) NOT NULL CHECK (outcome IN ('question', 'proposal', 'failed')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX setup_ai_usage_org_idx ON setup_ai_usage (organization_id, created_at DESC);
