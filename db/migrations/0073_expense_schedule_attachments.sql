-- Despesas: a bill can be marked as scheduled at the bank (the money has not left yet, but nobody needs to act on it
-- until the date comes and the payment is confirmed), and any bill can carry files (the receipt of the scheduling, of
-- the payment, the invoice). The files live in the private Blob store and count in the company's storage.

ALTER TABLE financial_entries
  ADD COLUMN scheduled_for DATE,
  ADD COLUMN scheduled_at  TIMESTAMPTZ,
  ADD COLUMN scheduled_by  UUID;

CREATE TABLE financial_attachments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  entry_id         TEXT NOT NULL REFERENCES financial_entries (id),
  kind             VARCHAR(16) NOT NULL DEFAULT 'other' CHECK (kind IN ('schedule', 'payment', 'other')),
  file_name        TEXT NOT NULL,
  content_type     TEXT,
  file_size        BIGINT NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  url              TEXT NOT NULL,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID
);

CREATE INDEX financial_attachments_entry_idx ON financial_attachments (entry_id) WHERE deleted_at IS NULL;
CREATE INDEX financial_attachments_org_idx ON financial_attachments (organization_id);

-- The storage of the plan: archived attachments still count, their files are kept (same rule as the documents).
CREATE OR REPLACE VIEW organization_files AS
  SELECT organization_id, file_size::bigint AS bytes FROM library_documents
  UNION ALL
  SELECT organization_id, file_size::bigint AS bytes FROM part_images
  UNION ALL
  SELECT organization_id, file_size::bigint AS bytes FROM livechat_attachments WHERE organization_id IS NOT NULL AND counted
  UNION ALL
  SELECT organization_id, file_size AS bytes FROM financial_attachments;
