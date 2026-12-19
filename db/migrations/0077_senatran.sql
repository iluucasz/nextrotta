-- Senatran (Carros → aba Senatran): the company's A1 digital certificate opens the Portal de Serviços da Senatran (through the paid
-- provider), which lists the company's cars and the fines of every agency in the country, while the deadline to name the driver is
-- still open. The certificate is a secret of the company: stored encrypted (like the Porto credentials), never in a company backup.

CREATE TABLE senatran_certificates (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  -- The CNPJ whose cars are asked about (read from the certificate, or typed when the certificate is a person's).
  cnpj             VARCHAR(14) NOT NULL,
  holder_name      TEXT,
  valid_until      TIMESTAMPTZ,
  -- The .pfx (base64) and its password, encrypted with PORTO_CREDENTIALS_KEY.
  certificate_enc  TEXT NOT NULL,
  password_enc     TEXT NOT NULL,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ,
  deleted_by       UUID
);

-- One live certificate per company; replacing it archives the old one.
CREATE UNIQUE INDEX senatran_certificates_org_idx ON senatran_certificates (organization_id) WHERE deleted_at IS NULL;

-- Every search on the Senatran (the cars of the CNPJ, or the fines of the cars): what the screen lists and follows while it runs.
CREATE TABLE senatran_runs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations (id),
  kind             VARCHAR(10) NOT NULL CHECK (kind IN ('vehicles', 'fines')),
  status           VARCHAR(8) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'error')),
  started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at      TIMESTAMPTZ,
  cars             INTEGER NOT NULL DEFAULT 0,
  found            INTEGER NOT NULL DEFAULT 0,
  created          INTEGER NOT NULL DEFAULT 0,
  updated          INTEGER NOT NULL DEFAULT 0,
  failed           INTEGER NOT NULL DEFAULT 0,
  message          TEXT,
  -- For a "vehicles" search: the list the Senatran gave ({ vehicles: [{ plate, renavam, model }] }).
  result           JSONB,
  triggered_by     UUID
);

CREATE INDEX senatran_runs_org_idx ON senatran_runs (organization_id, started_at DESC);
-- One search at a time per company: the database decides, even with two clicks at the same moment.
CREATE UNIQUE INDEX senatran_runs_running_idx ON senatran_runs (organization_id) WHERE status = 'running';

-- When each car was last asked about on the Senatran, and why not when it could not be.
ALTER TABLE vehicles
  ADD COLUMN senatran_checked_at TIMESTAMPTZ,
  ADD COLUMN senatran_message    TEXT;

-- A fine found on the Senatran keeps its key there (for the PDF and the boleto) and the situation the Senatran gave.
ALTER TABLE vehicle_fines
  ADD COLUMN senatran_key    TEXT,
  ADD COLUMN senatran_status TEXT;

ALTER TABLE vehicle_fines DROP CONSTRAINT IF EXISTS vehicle_fines_source_check;
ALTER TABLE vehicle_fines ADD CONSTRAINT vehicle_fines_source_check CHECK (source IN ('manual', 'auto', 'senatran'));
