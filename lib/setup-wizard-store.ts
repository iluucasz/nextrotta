import { sql } from './db';
import { sanitizeSetupAnswers, type SetupAnswers, type SetupStatus } from './setup-wizard';

export type SetupRecord = {
  status: SetupStatus;
  answers: SetupAnswers;
  updatedAt: string | null;
  completedAt: string | null;
};

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

/** A company without a row has not been through the first configuration yet (every company created after migration 0074). */
export async function getSetupRecord(organizationId: string): Promise<SetupRecord> {
  const rows = await sql`SELECT status, answers, updated_at, completed_at FROM organization_setup WHERE organization_id = ${organizationId}`;
  const row = rows[0];
  if (!row) return { status: 'pending', answers: {}, updatedAt: null, completedAt: null };
  return {
    status: row.status as SetupStatus,
    answers: sanitizeSetupAnswers(row.answers),
    updatedAt: iso(row.updated_at),
    completedAt: iso(row.completed_at),
  };
}

/** Keeps the answers so far (the person can close and continue later, on any device). Never touches a finished one. */
export async function saveSetupDraft(organizationId: string, answers: SetupAnswers, userId: string): Promise<boolean> {
  const rows = await sql`
    INSERT INTO organization_setup (organization_id, status, answers, started_at, updated_at, updated_by)
    VALUES (${organizationId}, 'pending', ${JSON.stringify(answers)}::jsonb, NOW(), NOW(), ${userId})
    ON CONFLICT (organization_id) DO UPDATE
    SET answers = EXCLUDED.answers,
        started_at = COALESCE(organization_setup.started_at, NOW()),
        updated_at = NOW(),
        updated_by = EXCLUDED.updated_by
    WHERE organization_setup.status = 'pending'
    RETURNING organization_id
  `;
  return rows.length > 0;
}

/** Marks it done with the final answers. Returns false when it was already finished (a second click, another tab). */
export async function completeSetup(organizationId: string, answers: SetupAnswers, userId: string): Promise<boolean> {
  const rows = await sql`
    INSERT INTO organization_setup (organization_id, status, answers, started_at, updated_at, updated_by, completed_at, completed_by)
    VALUES (${organizationId}, 'completed', ${JSON.stringify(answers)}::jsonb, NOW(), NOW(), ${userId}, NOW(), ${userId})
    ON CONFLICT (organization_id) DO UPDATE
    SET status = 'completed',
        answers = EXCLUDED.answers,
        updated_at = NOW(),
        updated_by = EXCLUDED.updated_by,
        completed_at = NOW(),
        completed_by = EXCLUDED.completed_by
    WHERE organization_setup.status = 'pending'
    RETURNING organization_id
  `;
  return rows.length > 0;
}
