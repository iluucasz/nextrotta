-- The first configuration of a new company: a chat-like assistant asks the admin how the company works (where the OS
-- come from, how the technicians are paid, the workday, the Porto robot) and, at the end, fills the company's settings.
-- The answers are kept (the draft while it is not finished, so it continues where it stopped, on any device) and the
-- NextRotta team reads them instead of holding a meeting with the client.
--
-- A company without a row has not done it yet ("pending"): every company created from now on starts like that. The
-- companies that already exist were configured by hand and never see the assistant.

CREATE TABLE organization_setup (
  organization_id  UUID PRIMARY KEY REFERENCES organizations (id),
  status           VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'not_required')),
  answers          JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at       TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by       UUID,
  completed_at     TIMESTAMPTZ,
  completed_by     UUID
);

INSERT INTO organization_setup (organization_id, status)
SELECT id, 'not_required' FROM organizations
ON CONFLICT (organization_id) DO NOTHING;
