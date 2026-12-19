-- The platform owner can change an organization's system link (<slug>.nextrotta.app), e.g. when a
-- street address went in its place at signup. Every link an organization left behind is kept here:
-- the old address keeps working (the middleware redirects it to the current one) and is never handed
-- to another organization, so bookmarks and links already sent by WhatsApp can't land on someone else.

CREATE TABLE organization_slug_history (
  slug             VARCHAR(63) PRIMARY KEY,
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  replaced_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replaced_by      UUID
);

CREATE INDEX organization_slug_history_org_idx ON organization_slug_history (organization_id);
