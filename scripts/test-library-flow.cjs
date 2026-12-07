// Run with: node scripts/test-library-flow.cjs
// Needs the development database (.env). The Biblioteca end to end on a test company of its own ("zz-teste-biblioteca"):
// folders shared with technicians, files that follow their folder, the trash and its restore, categories renamed and
// taken out, moves that would make a loop, and another company that never sees any of it. Files are rows only (no
// upload to the storage). Nothing of a real company is touched. Afterwards purge the zz-* companies
// (node scripts/purge-test-orgs.mjs --apply).
process.loadEnvFile('.env');
process.env.JWT_SECRET ??= 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
  filename,
);
// The '@/...' imports of the app, from the repository root.
const Module = require('node:module');
const path = require('node:path');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith('@/')) request = path.join(__dirname, '..', request.slice(2));
  return resolve.call(this, request, ...rest);
};
const { sql } = require('../lib/db.ts');
const store = require('../lib/library/store.ts');

console.log('banco:', new URL(process.env.DATABASE_URL).hostname);

const SLUG = 'zz-teste-biblioteca';
const OTHER = 'zz-teste-biblioteca-outra';
let org;
let other;
let actor;
let techA;
let techB;
let foreignTech;

async function company(slug, name) {
  const existing = (await sql`SELECT id FROM organizations WHERE slug = ${slug}`)[0];
  const id = existing?.id ?? (await sql`INSERT INTO organizations (slug, name, status) VALUES (${slug}, ${name}, 'active') RETURNING id`)[0].id;
  await sql`UPDATE organizations SET status = 'active', deleted_at = NULL WHERE id = ${id}`;
  await sql`UPDATE library_folders SET deleted_at = NOW() WHERE organization_id = ${id} AND deleted_at IS NULL`;
  await sql`UPDATE library_documents SET deleted_at = NOW() WHERE organization_id = ${id} AND deleted_at IS NULL`;
  await sql`UPDATE library_categories SET deleted_at = NOW() WHERE organization_id = ${id} AND deleted_at IS NULL`;
  await sql`UPDATE technicians SET deleted_at = NOW() WHERE organization_id = ${id} AND deleted_at IS NULL`;
  return id;
}

async function technician(organizationId, name) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const [user] = await sql`
    INSERT INTO users (organization_id, email, name, password_hash, role)
    VALUES (${organizationId}, ${`zz-bib-${stamp}@exemplo.com`}, ${name}, 'x', 'technician') RETURNING id
  `;
  const [row] = await sql`
    INSERT INTO technicians (organization_id, name, email, status, user_id)
    VALUES (${organizationId}, ${name}, ${`zz-bib-t-${stamp}@exemplo.com`}, 'active', ${user.id}) RETURNING id
  `;
  return String(row.id);
}

async function file(title, { folderId = null, audience = 'Pasta', sharedWith = [], category = 'Geral' } = {}) {
  const id = randomUUID();
  await sql`
    INSERT INTO library_documents (organization_id, id, title, category, audience, shared_with, technician_id, folder_id, type, url, file_name, file_size, uploaded_by)
    VALUES (${org}, ${id}, ${title}, ${category}, ${audience}, ${sharedWith}, ${sharedWith[0] ?? null}, ${folderId}, 'PDF', 'https://privado/x.pdf', ${`${id}.pdf`}, 10, 'teste')
  `;
  return id;
}

const asTech = (technicianId) => ({ role: 'technician', technicianId });
const titles = (library) => library.files.map((entry) => entry.title).sort();

test('setup: a test company with two technicians, and another company', async () => {
  org = await company(SLUG, 'Teste biblioteca');
  other = await company(OTHER, 'Teste biblioteca (outra)');
  const [admin] = await sql`
    INSERT INTO users (organization_id, email, name, password_hash, role)
    VALUES (${org}, ${`zz-bib-admin-${Date.now()}@exemplo.com`}, 'Admin Teste', 'x', 'admin') RETURNING id, email
  `;
  actor = { organizationId: org, userId: String(admin.id), email: admin.email, role: 'admin', impersonationId: null };
  techA = await technician(org, 'Nilson Teste');
  techB = await technician(org, 'Lucas Teste');
  foreignTech = await technician(other, 'Alheio Teste');
});

test('a folder shared with one technician: what is inside follows it', async () => {
  const folder = await store.createFolder(actor, { name: 'Nilson', color: 'blue', audience: 'Individual', sharedWith: [techA] });
  const sub = await store.createFolder(actor, { name: 'Holerites', parentId: folder.id });
  await file('Holerite outubro', { folderId: sub.id });
  await file('Manual', { audience: 'Global' });
  await file('Contrato', { audience: 'Administrativo' });

  assert.deepEqual(titles(await store.loadVisibleLibrary(org, asTech(techA))), ['Holerite outubro', 'Manual']);
  assert.deepEqual(titles(await store.loadVisibleLibrary(org, asTech(techB))), ['Manual']);
  assert.equal((await store.loadVisibleLibrary(org, asTech(techB))).folders.length, 0, 'B does not see the folders');
  assert.equal((await store.loadVisibleLibrary(org, { role: 'admin' })).files.length, 3);
});

test('the file a technician may open, and none other', async () => {
  const [folder] = (await store.loadFolders(org)).filter((entry) => entry.name === 'Holerites');
  const [row] = await sql`SELECT id FROM library_documents WHERE organization_id = ${org} AND title = 'Holerite outubro' AND deleted_at IS NULL`;
  assert.ok(await store.findVisibleFile(org, asTech(techA), row.id));
  assert.equal(await store.findVisibleFile(org, asTech(techB), row.id), null);
  assert.equal(await store.findVisibleFile(other, { role: 'admin' }, row.id), null, 'another company never gets it');
  assert.ok(folder);
});

test('sharing the folder with both reaches both; a technician of another company is refused', async () => {
  const [folder] = (await store.loadFolders(org)).filter((entry) => entry.name === 'Nilson');
  await store.updateFolder(actor, folder.id, { audience: 'Individual', sharedWith: [techA, techB] });
  assert.deepEqual(titles(await store.loadVisibleLibrary(org, asTech(techB))), ['Holerite outubro', 'Manual']);
  await assert.rejects(store.updateFolder(actor, folder.id, { audience: 'Individual', sharedWith: [foreignTech] }), /não foi encontrado/);
  await assert.rejects(store.updateFolder(actor, folder.id, { audience: 'Individual', sharedWith: [] }), /ao menos um técnico/);
  const [audit] = await sql`SELECT action FROM audit_events WHERE organization_id = ${org} AND action = 'library.folder_access_changed' LIMIT 1`;
  assert.ok(audit, 'the change of who sees is in the audit trail');
});

test('a folder cannot go into itself or a folder inside it', async () => {
  const folders = await store.loadFolders(org);
  const top = folders.find((entry) => entry.name === 'Nilson');
  const sub = folders.find((entry) => entry.name === 'Holerites');
  await assert.rejects(store.updateFolder(actor, top.id, { parentId: sub.id }), /dentro dela mesma/);
  await assert.rejects(store.updateFolder(actor, top.id, { parentId: top.id }), /dentro dela mesma/);
});

test('moving a file to the top level and back: it follows wherever it is', async () => {
  const [row] = await sql`SELECT id FROM library_documents WHERE organization_id = ${org} AND title = 'Holerite outubro' AND deleted_at IS NULL`;
  await store.updateFile(actor, row.id, { folderId: null });
  assert.ok(titles(await store.loadVisibleLibrary(org, asTech(techB))).includes('Holerite outubro'), 'at the top, "igual à pasta" is the whole team');
  const sub = (await store.loadFolders(org)).find((entry) => entry.name === 'Holerites');
  await store.updateFile(actor, row.id, { folderId: sub.id, audience: 'Individual', sharedWith: [techA] });
  assert.ok(!titles(await store.loadVisibleLibrary(org, asTech(techB))).includes('Holerite outubro'), 'its own access now: only A');
  const [saved] = await sql`SELECT technician_id, shared_with FROM library_documents WHERE id = ${row.id}`;
  assert.equal(saved.technician_id, techA, 'technician_id stays the first of the list for the older readers');
  await assert.rejects(store.updateFile(actor, row.id, { folderId: randomUUID() }), /Pasta não encontrada/);
});

test('the trash: a folder takes what is inside along, and restoring brings back exactly that', async () => {
  const top = (await store.loadFolders(org)).find((entry) => entry.name === 'Nilson');
  const sub = (await store.loadFolders(org)).find((entry) => entry.name === 'Holerites');
  const earlier = await file('Já estava na lixeira', { folderId: sub.id });
  await store.archiveFile(actor, earlier);

  const archived = await store.archiveFolder(actor, top.id);
  assert.deepEqual(archived, { folders: 2, files: 1 });
  assert.deepEqual(titles(await store.loadVisibleLibrary(org, { role: 'admin' })), ['Contrato', 'Manual']);

  await store.restoreFolder(actor, top.id);
  const after = await store.loadVisibleLibrary(org, { role: 'admin' });
  assert.deepEqual(titles(after), ['Contrato', 'Holerite outubro', 'Manual']);
  assert.equal(after.folders.length, 2);
  const [still] = await sql`SELECT deleted_at FROM library_documents WHERE id = ${earlier}`;
  assert.ok(still.deleted_at, 'what was in the trash before stays there');
});

test('a file restored when its folder is still in the trash comes back to the top', async () => {
  const sub = (await store.loadFolders(org)).find((entry) => entry.name === 'Holerites');
  const lone = await file('Sozinho', { folderId: sub.id });
  await store.archiveFile(actor, lone);
  await store.archiveFolder(actor, sub.id);
  await store.restoreFile(actor, lone);
  const [row] = await sql`SELECT folder_id, deleted_at FROM library_documents WHERE id = ${lone}`;
  assert.equal(row.deleted_at, null);
  assert.equal(row.folder_id, null);
  await store.restoreFolder(actor, sub.id);
});

test('categories: created with a color, renamed with their files, taken out leaving the files', async () => {
  await file('Vale 1', { audience: 'Global', category: 'VALE' });
  await file('Vale 2', { audience: 'Global', category: 'vale' });
  await store.saveCategory(actor, { name: 'Vale', color: 'amber' });
  await assert.rejects(store.saveCategory(actor, { name: 'Não classificado' }), /sem categoria/);

  await store.saveCategory(actor, { name: 'Vale-transporte', color: 'teal', previousName: 'Vale' });
  const renamed = await sql`SELECT category FROM library_documents WHERE organization_id = ${org} AND title LIKE 'Vale %' AND deleted_at IS NULL`;
  assert.deepEqual(renamed.map((row) => row.category), ['Vale-transporte', 'Vale-transporte']);
  assert.deepEqual((await store.loadCategories(org)).map((row) => [row.name, row.color]), [['Vale-transporte', 'teal']]);

  await store.saveCategory(actor, { name: 'Holerite', color: 'blue' });
  await assert.rejects(store.saveCategory(actor, { name: 'Holerite', previousName: 'Vale-transporte' }), /Já existe/);

  assert.equal(await store.archiveCategory(actor, 'Vale-transporte'), 2);
  const moved = await sql`SELECT category FROM library_documents WHERE organization_id = ${org} AND title LIKE 'Vale %' AND deleted_at IS NULL`;
  assert.deepEqual(moved.map((row) => row.category), ['Não classificado', 'Não classificado']);
  assert.deepEqual((await store.loadCategories(org)).map((row) => row.name), ['Holerite']);
});

test('another company sees none of it', async () => {
  assert.equal((await store.loadFolders(other)).length, 0);
  assert.equal((await store.loadFiles(other)).length, 0);
  assert.equal((await store.loadCategories(other)).length, 0);
  const folder = (await store.loadFolders(org))[0];
  const outsider = { ...actor, organizationId: other };
  await assert.rejects(store.updateFolder(outsider, folder.id, { name: 'Invadida' }), /não encontrada/);
  await assert.rejects(store.archiveFolder(outsider, folder.id), /não encontrada/);
});
