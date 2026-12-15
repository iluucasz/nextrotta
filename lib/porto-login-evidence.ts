// Relative imports only: also compiled into the VPS worker (worker/tsconfig.json).
import { sql } from './db';

/**
 * When the organization's saved Porto credentials last got into the portal: the newest run that logged in
 * (success, partial or a test run) or a login test that worked. Null when they never did. Used to tell a
 * portal hiccup from a password that has not worked for days (escalateCredentialsRejection).
 */
export async function portoLastWorkedAt(organizationId: string): Promise<string | null> {
  const [row] = await sql`
    SELECT GREATEST(
      (SELECT MAX(started_at) FROM porto_sync_log
        WHERE organization_id = ${organizationId} AND status IN ('success', 'partial', 'dry_run')),
      (SELECT last_login_test_at FROM porto_config
        WHERE organization_id = ${organizationId} AND last_login_test_ok = TRUE)
    ) AS at
  `;
  return row?.at ? new Date(row.at as string).toISOString() : null;
}
