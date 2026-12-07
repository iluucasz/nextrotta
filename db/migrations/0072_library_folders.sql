-- Biblioteca like a drive: folders (inside folders), categories with a color, and an item shared with several technicians.
-- Additive only: every document keeps exactly who sees it today.
--
-- Who sees a folder or a document (`audience`):
--   'Pasta'          the same as the folder it is in (at the top level: the whole team)
--   'Global'         the whole team
--   'Individual'     only the technicians in shared_with (plus the admins)
--   'Administrativo' only the admins
-- Rules in lib/library/access.ts.

CREATE TABLE library_folders (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  -- No foreign key on purpose: a restore upserts the rows in any order, and rows are never erased.
  parent_id        UUID,
  name             TEXT NOT NULL,
  color            TEXT NOT NULL DEFAULT 'violet',
  audience         TEXT NOT NULL DEFAULT 'Pasta' CHECK (audience IN ('Pasta', 'Global', 'Individual', 'Administrativo')),
  shared_with      TEXT[] NOT NULL DEFAULT '{}',
  created_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID
);

CREATE INDEX library_folders_organization_idx ON library_folders (organization_id, parent_id);

CREATE TABLE library_categories (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  name             TEXT NOT NULL,
  color            TEXT NOT NULL DEFAULT 'slate',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID
);

CREATE UNIQUE INDEX library_categories_name_idx ON library_categories (organization_id, lower(name)) WHERE deleted_at IS NULL;

ALTER TABLE library_documents
  ADD COLUMN folder_id   UUID,
  ADD COLUMN shared_with TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX library_documents_folder_idx ON library_documents (organization_id, folder_id);

-- The one technician of an individual document becomes its list (technician_id stays, kept as the first of the list).
UPDATE library_documents
SET shared_with = ARRAY[technician_id]
WHERE technician_id IS NOT NULL AND technician_id <> '' AND cardinality(shared_with) = 0;
