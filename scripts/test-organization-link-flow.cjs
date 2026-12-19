// Run with: node scripts/test-organization-link-flow.cjs   (uses the database in .env: creates zz-* organizations;
// afterwards purge them with `node scripts/purge-test-orgs.mjs --apply`)
// The owner changes an organization's system link: the old one redirects to the new one, is never handed to another
// organization, and the same organization can take it back without a redirect loop.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
  filename,
);
process.loadEnvFile(path.join(__dirname, '..', '.env'));
const { neon } = require('@neondatabase/serverless');
const { changeOrganizationSlug, checkSlugAvailability } = require('../lib/platform/organizations.ts');
const { getMovedSlug } = require('../lib/organization-access.ts');

async function main() {
  const sql = neon(process.env.DATABASE_URL);
  const [owner] = await sql`SELECT id FROM users WHERE role = 'platform_owner' AND deleted_at IS NULL LIMIT 1`;
  const OWNER = { id: owner.id };
  const stamp = Date.now().toString(36);
  const oldSlug = `zz-link-rua-${stamp}`;
  const newSlug = `zz-link-novo-${stamp}`;
  const [{ id: orgId }] = await sql`INSERT INTO organizations (slug, name, status, activated_at) VALUES (${oldSlug}, 'Teste link', 'active', NOW()) RETURNING id`;
  const [{ id: otherId }] = await sql`INSERT INTO organizations (slug, name, status, activated_at) VALUES (${`zz-link-outra-${stamp}`}, 'Teste link 2', 'active', NOW()) RETURNING id`;

  // Needs a reason, a new value and a free link.
  await assert.rejects(changeOrganizationSlug(orgId, { slug: newSlug }, OWNER), /motivo/i);
  await assert.rejects(changeOrganizationSlug(orgId, { slug: oldSlug, reason: 'igual' }, OWNER), /já é o link/);
  await assert.rejects(changeOrganizationSlug(orgId, { slug: `zz-link-outra-${stamp}`, reason: 'ocupado' }, OWNER), /em uso/);
  await assert.rejects(changeOrganizationSlug(orgId, { slug: 'www', reason: 'reservado' }, OWNER), /reservados/);

  const changed = await changeOrganizationSlug(orgId, { slug: newSlug, reason: 'Endereço de rua no cadastro (teste)' }, OWNER);
  assert.equal(changed.slug, newSlug);

  // The old link redirects; the current one doesn't; an unknown one doesn't.
  assert.equal(await getMovedSlug(oldSlug), newSlug);
  assert.equal(await getMovedSlug(newSlug), null);
  assert.equal(await getMovedSlug(`zz-nada-${stamp}`), null);

  // The old link is never given to another organization (or to a new signup), but its own organization may take it back.
  assert.equal((await checkSlugAvailability(oldSlug)).available, false, 'signup');
  assert.equal((await checkSlugAvailability(oldSlug, otherId)).available, false, 'outra empresa');
  assert.equal((await checkSlugAvailability(oldSlug, orgId)).available, true, 'a própria empresa');
  await assert.rejects(changeOrganizationSlug(otherId, { slug: oldSlug, reason: 'tomar o antigo' }, OWNER), /em uso/);

  // Audited with before, after and reason.
  const [audit] = await sql`SELECT details FROM audit_events WHERE target_id = ${orgId} AND action = 'organization.slug_changed' ORDER BY created_at DESC LIMIT 1`;
  assert.equal(audit.details.before, oldSlug);
  assert.equal(audit.details.after, newSlug);

  // Taking the old link back: no loop (neither address redirects), and the abandoned one now redirects.
  await changeOrganizationSlug(orgId, { slug: oldSlug, reason: 'Voltar (teste)' }, OWNER);
  assert.equal(await getMovedSlug(oldSlug), null, 'o atual nunca redireciona');
  assert.equal(await getMovedSlug(newSlug), oldSlug);

  console.log('ok: link trocado, antigo redireciona, protegido de outras empresas, volta sem loop');
  console.log(`test organizations: ${oldSlug}, zz-link-outra-${stamp} (purge with scripts/purge-test-orgs.mjs --apply)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
