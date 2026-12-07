import { sql } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import {
  canMoveFolder,
  normalizeAudience,
  viewFor,
  type LibraryAudience,
  type LibraryFile,
  type LibraryFolder,
  type Viewer,
} from './access';
import { isLibraryColor } from './palette';

/**
 * The Biblioteca's reads and writes. Every query filters by the organization; nothing is erased (archived with
 * deleted_at, restored from the trash). Who sees what is decided by lib/library/access.ts.
 */

export class LibraryError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export type Actor = { organizationId: string; userId: string; email: string | null; role: string; impersonationId?: string | null };

export type StoredFile = LibraryFile & { blobUrl: string | null; fileName: string | null; deletedAt: string | null };
export type StoredFolder = LibraryFolder & { deletedAt: string | null };

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map(String).filter(Boolean) : []);

function toFolder(row: Record<string, unknown>): StoredFolder {
  return {
    id: String(row.id),
    parentId: row.parent_id ? String(row.parent_id) : null,
    name: String(row.name ?? ''),
    color: String(row.color ?? 'violet'),
    audience: normalizeAudience(row.audience),
    sharedWith: list(row.shared_with),
    createdBy: (row.created_by as string | null) ?? null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
  };
}

function toFile(row: Record<string, unknown>): StoredFile {
  const audience = normalizeAudience(row.audience);
  // Rows written before the list existed only have technician_id.
  const shared = list(row.shared_with);
  return {
    id: String(row.id),
    title: String(row.title ?? row.file_name ?? 'Documento'),
    category: String(row.category ?? '').trim() || 'Não classificado',
    folderId: row.folder_id ? String(row.folder_id) : null,
    audience,
    sharedWith: shared.length ? shared : row.technician_id ? [String(row.technician_id)] : [],
    type: String(row.type ?? 'Arquivo'),
    size: row.file_size == null ? null : Number(row.file_size),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    uploadedBy: (row.uploaded_by as string | null) ?? null,
    url: `/api/documents/${row.id}/file`,
    blobUrl: (row.url as string | null) ?? null,
    fileName: (row.file_name as string | null) ?? null,
    deletedAt: row.deleted_at ? iso(row.deleted_at) : null,
  };
}

const FILE_COLUMNS = `id, title, category, folder_id::text AS folder_id, audience, shared_with, technician_id, type, file_size,
  created_at, updated_at, uploaded_by, url, file_name, deleted_at`;

export async function loadFolders(organizationId: string, archived = false): Promise<StoredFolder[]> {
  const rows = await sql.query(
    `SELECT id::text AS id, parent_id::text AS parent_id, name, color, audience, shared_with, created_by, created_at, updated_at, deleted_at
     FROM library_folders WHERE organization_id = $1 AND deleted_at IS ${archived ? 'NOT ' : ''}NULL ORDER BY lower(name)`,
    [organizationId],
  );
  return rows.map(toFolder);
}

export async function loadFiles(organizationId: string, archived = false): Promise<StoredFile[]> {
  const rows = await sql.query(
    `SELECT ${FILE_COLUMNS} FROM library_documents
     WHERE organization_id = $1 AND deleted_at IS ${archived ? 'NOT ' : ''}NULL
     ORDER BY ${archived ? 'deleted_at' : 'updated_at'} DESC, created_at DESC`,
    [organizationId],
  );
  return rows.map(toFile);
}

export async function loadCategories(organizationId: string): Promise<Array<{ id: string; name: string; color: string }>> {
  const rows = await sql`
    SELECT id::text AS id, name, color FROM library_categories
    WHERE organization_id = ${organizationId} AND deleted_at IS NULL ORDER BY lower(name)
  `;
  return rows.map((row) => ({ id: String(row.id), name: String(row.name), color: String(row.color) }));
}

export function viewerOf(auth: { role: string; technicianId?: string; userId: string }): Viewer {
  return auth.role === 'admin' ? { role: 'admin' } : { role: 'technician', technicianId: auth.technicianId || auth.userId };
}

/** The folders and files one person may see (archived never), with the private file address removed. */
export async function loadVisibleLibrary(organizationId: string, viewer: Viewer) {
  const [folders, files] = await Promise.all([loadFolders(organizationId), loadFiles(organizationId)]);
  const view = viewFor(viewer, folders, files);
  return {
    folders: (view.folders as StoredFolder[]).map(({ deletedAt: _d, ...folder }) => folder as LibraryFolder),
    files: (view.files as StoredFile[]).map(({ blobUrl: _b, fileName: _f, deletedAt: _d, ...file }) => file as LibraryFile),
  };
}

/** One file the viewer may open (with its private address), or null. */
export async function findVisibleFile(organizationId: string, viewer: Viewer, id: string): Promise<StoredFile | null> {
  const [folders, rows] = await Promise.all([
    loadFolders(organizationId),
    sql.query(`SELECT ${FILE_COLUMNS} FROM library_documents WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`, [organizationId, id]),
  ]);
  if (!rows.length) return null;
  const file = toFile(rows[0]);
  const visible = viewFor(viewer, folders, [file]).files;
  return visible.length ? file : null;
}

// ---------- input checks

export function cleanName(value: unknown, what: string, max = 120): string {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new LibraryError(`Dê um nome ${what}.`);
  if (name.length > max) throw new LibraryError(`O nome ${what} passa de ${max} letras.`);
  return name;
}

/** Who sees: the audience and, for 'Individual', the technicians (who must be of the company). */
export async function parseAccess(organizationId: string, audienceInput: unknown, sharedInput: unknown): Promise<{ audience: LibraryAudience; sharedWith: string[] }> {
  const audience = normalizeAudience(audienceInput ?? 'Pasta');
  if (audience !== 'Individual') return { audience, sharedWith: [] };
  const ids = [...new Set(list(sharedInput))];
  if (!ids.length) throw new LibraryError('Escolha ao menos um técnico.');
  const rows = await sql`
    SELECT id::text AS id FROM technicians
    WHERE organization_id = ${organizationId} AND id::text = ANY(${ids}) AND deleted_at IS NULL
  `;
  if (rows.length !== ids.length) throw new LibraryError('Um dos técnicos escolhidos não foi encontrado.', 404);
  return { audience, sharedWith: ids };
}

/** A folder of the company that is not archived (null: the top level). */
export async function checkFolder(organizationId: string, folderId: unknown): Promise<string | null> {
  if (folderId == null || folderId === '') return null;
  const id = String(folderId);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new LibraryError('Pasta não encontrada.', 404);
  const rows = await sql`SELECT id FROM library_folders WHERE organization_id = ${organizationId} AND id = ${id}::uuid AND deleted_at IS NULL`;
  if (!rows.length) throw new LibraryError('Pasta não encontrada.', 404);
  return id;
}

function audit(actor: Actor, action: string, targetType: string, targetId: string, details: Record<string, unknown>) {
  return recordAudit({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorRole: actor.impersonationId ? 'platform_owner' : actor.role,
    impersonationId: actor.impersonationId ?? null,
    action,
    targetType,
    targetId,
    details,
  });
}

// ---------- folders

export async function createFolder(actor: Actor, input: Record<string, unknown>): Promise<StoredFolder> {
  const name = cleanName(input.name, 'da pasta', 80);
  const parentId = await checkFolder(actor.organizationId, input.parentId);
  const color = isLibraryColor(input.color) ? input.color : 'violet';
  const access = await parseAccess(actor.organizationId, input.audience, input.sharedWith);
  const rows = await sql`
    INSERT INTO library_folders (organization_id, parent_id, name, color, audience, shared_with, created_by)
    VALUES (${actor.organizationId}, ${parentId}, ${name}, ${color}, ${access.audience}, ${access.sharedWith}, ${actor.email})
    RETURNING id::text AS id, parent_id::text AS parent_id, name, color, audience, shared_with, created_by, created_at, updated_at, deleted_at
  `;
  return toFolder(rows[0]);
}

export async function updateFolder(actor: Actor, id: string, input: Record<string, unknown>): Promise<StoredFolder> {
  const folders = await loadFolders(actor.organizationId);
  const folder = folders.find((entry) => entry.id === id);
  if (!folder) throw new LibraryError('Pasta não encontrada.', 404);

  const name = 'name' in input ? cleanName(input.name, 'da pasta', 80) : folder.name;
  const color = 'color' in input && isLibraryColor(input.color) ? String(input.color) : folder.color;
  let parentId = folder.parentId;
  if ('parentId' in input) {
    parentId = await checkFolder(actor.organizationId, input.parentId);
    if (!canMoveFolder(id, parentId, folders)) throw new LibraryError('Uma pasta não pode ir para dentro dela mesma.');
  }
  const access = 'audience' in input ? await parseAccess(actor.organizationId, input.audience, input.sharedWith) : { audience: folder.audience, sharedWith: folder.sharedWith };

  const rows = await sql`
    UPDATE library_folders
    SET name = ${name}, color = ${color}, parent_id = ${parentId}, audience = ${access.audience}, shared_with = ${access.sharedWith}, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND id = ${id}::uuid AND deleted_at IS NULL
    RETURNING id::text AS id, parent_id::text AS parent_id, name, color, audience, shared_with, created_by, created_at, updated_at, deleted_at
  `;
  if ('audience' in input && (access.audience !== folder.audience || access.sharedWith.join() !== folder.sharedWith.join())) {
    await audit(actor, 'library.folder_access_changed', 'library_folder', id, { name, from: folder.audience, to: access.audience, sharedWith: access.sharedWith });
  }
  return toFolder(rows[0]);
}

/** To the trash with everything inside it (all with the same time, so restoring the folder brings back exactly that). */
export async function archiveFolder(actor: Actor, id: string): Promise<{ folders: number; files: number }> {
  const folders = await loadFolders(actor.organizationId);
  const folder = folders.find((entry) => entry.id === id);
  if (!folder) throw new LibraryError('Pasta não encontrada.', 404);
  const ids = [id, ...descendants(id, folders)];
  // Millisecond precision: the same instant must compare equal again when it comes back from JavaScript on restore.
  const [stamp] = await sql`SELECT date_trunc('milliseconds', NOW()) AS now`;
  const archivedFolders = await sql`
    UPDATE library_folders SET deleted_at = ${iso(stamp.now)}::timestamptz, deleted_by = ${actor.userId}, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND id::text = ANY(${ids}) AND deleted_at IS NULL RETURNING id
  `;
  const archivedFiles = await sql`
    UPDATE library_documents SET deleted_at = ${iso(stamp.now)}::timestamptz, deleted_by = ${actor.userId}, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND folder_id::text = ANY(${ids}) AND deleted_at IS NULL RETURNING id
  `;
  await audit(actor, 'library.folder_archived', 'library_folder', id, { name: folder.name, folders: archivedFolders.length, files: archivedFiles.length });
  return { folders: archivedFolders.length, files: archivedFiles.length };
}

function descendants(id: string, folders: LibraryFolder[]): string[] {
  const out: string[] = [];
  const queue = [id];
  while (queue.length) {
    const current = queue.shift() as string;
    for (const folder of folders) {
      if (folder.parentId === current && !out.includes(folder.id)) {
        out.push(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return out;
}

/** Back from the trash with what went with it. When the folder it was in is still archived, it comes back to the top. */
export async function restoreFolder(actor: Actor, id: string): Promise<void> {
  const [row] = await sql`
    SELECT id::text AS id, parent_id::text AS parent_id, name, deleted_at FROM library_folders
    WHERE organization_id = ${actor.organizationId} AND id = ${id}::uuid AND deleted_at IS NOT NULL
  `;
  if (!row) throw new LibraryError('Pasta não encontrada na lixeira.', 404);
  const archived = await loadFolders(actor.organizationId, true);
  const sameBatch = archived.filter((folder) => folder.deletedAt === iso(row.deleted_at));
  const ids = [id, ...descendants(id, sameBatch)];
  const parentAlive = row.parent_id ? (await sql`SELECT 1 FROM library_folders WHERE organization_id = ${actor.organizationId} AND id = ${row.parent_id}::uuid AND deleted_at IS NULL`).length > 0 : true;

  await sql`
    UPDATE library_folders SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND id::text = ANY(${ids}) AND deleted_at = ${iso(row.deleted_at)}::timestamptz
  `;
  if (!parentAlive) await sql`UPDATE library_folders SET parent_id = NULL WHERE organization_id = ${actor.organizationId} AND id = ${id}::uuid`;
  await sql`
    UPDATE library_documents SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND folder_id::text = ANY(${ids}) AND deleted_at = ${iso(row.deleted_at)}::timestamptz
  `;
  await audit(actor, 'library.folder_restored', 'library_folder', id, { name: row.name });
}

// ---------- files

export async function updateFile(actor: Actor, id: string, input: Record<string, unknown>): Promise<StoredFile> {
  const rows = await sql.query(`SELECT ${FILE_COLUMNS} FROM library_documents WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`, [actor.organizationId, id]);
  if (!rows.length) throw new LibraryError('Documento não encontrado.', 404);
  const file = toFile(rows[0]);

  const title = 'title' in input ? cleanName(input.title, 'do documento', 160) : file.title;
  const category = 'category' in input ? String(input.category ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Não classificado' : file.category;
  const folderId = 'folderId' in input ? await checkFolder(actor.organizationId, input.folderId) : file.folderId;
  const access = 'audience' in input ? await parseAccess(actor.organizationId, input.audience, input.sharedWith) : { audience: normalizeAudience(file.audience), sharedWith: file.sharedWith };
  const technicianId = access.audience === 'Individual' ? access.sharedWith[0] ?? null : null;

  const updated = await sql.query(
    `UPDATE library_documents
     SET title = $3, category = $4, folder_id = $5::uuid, audience = $6, shared_with = $7, technician_id = $8, updated_at = NOW()
     WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL
     RETURNING ${FILE_COLUMNS}`,
    [actor.organizationId, id, title, category, folderId, access.audience, access.sharedWith, technicianId],
  );
  if ('audience' in input && (access.audience !== file.audience || access.sharedWith.join() !== file.sharedWith.join())) {
    await audit(actor, 'library.document_access_changed', 'library_document', id, { title, from: file.audience, to: access.audience, sharedWith: access.sharedWith });
  }
  return toFile(updated[0]);
}

export async function archiveFile(actor: Actor, id: string): Promise<string> {
  const rows = await sql`
    UPDATE library_documents SET deleted_at = NOW(), deleted_by = ${actor.userId}, updated_at = NOW()
    WHERE id = ${id} AND organization_id = ${actor.organizationId} AND deleted_at IS NULL
    RETURNING title
  `;
  if (!rows.length) throw new LibraryError('Documento não encontrado.', 404);
  await audit(actor, 'library.document_archived', 'library_document', id, { title: rows[0].title });
  return String(rows[0].title);
}

/** Back from the trash; when its folder is still archived it comes back to the top. */
export async function restoreFile(actor: Actor, id: string): Promise<void> {
  const [row] = await sql`
    SELECT d.title, d.folder_id::text AS folder_id, f.deleted_at AS folder_deleted
    FROM library_documents d LEFT JOIN library_folders f ON f.id = d.folder_id AND f.organization_id = d.organization_id
    WHERE d.organization_id = ${actor.organizationId} AND d.id = ${id} AND d.deleted_at IS NOT NULL
  `;
  if (!row) throw new LibraryError('Documento não encontrado na lixeira.', 404);
  const keepFolder = row.folder_id && !row.folder_deleted;
  await sql`
    UPDATE library_documents SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW(), folder_id = ${keepFolder ? row.folder_id : null}::uuid
    WHERE organization_id = ${actor.organizationId} AND id = ${id}
  `;
  await audit(actor, 'library.document_restored', 'library_document', id, { title: row.title });
}

// ---------- categories

/** Create a category, or change its color, or rename it (the documents that use the old name follow). */
export async function saveCategory(actor: Actor, input: Record<string, unknown>): Promise<{ name: string; color: string }> {
  const name = cleanName(input.name, 'da categoria', 60);
  const color = isLibraryColor(input.color) ? String(input.color) : 'slate';
  const previous = input.previousName ? String(input.previousName).trim() : '';
  if (name.toLocaleLowerCase('pt-BR') === 'não classificado') throw new LibraryError('Esse nome já é o dos documentos sem categoria.');

  const [clash] = await sql`
    SELECT id FROM library_categories WHERE organization_id = ${actor.organizationId} AND lower(name) = lower(${name}) AND deleted_at IS NULL
  `;
  const renaming = previous && previous.toLocaleLowerCase('pt-BR') !== name.toLocaleLowerCase('pt-BR');
  if (renaming) {
    if (clash) throw new LibraryError('Já existe uma categoria com esse nome.');
    await sql`
      UPDATE library_categories SET deleted_at = NOW(), deleted_by = ${actor.userId}, updated_at = NOW()
      WHERE organization_id = ${actor.organizationId} AND lower(name) = lower(${previous}) AND deleted_at IS NULL
    `;
    await sql`
      UPDATE library_documents SET category = ${name}, updated_at = NOW()
      WHERE organization_id = ${actor.organizationId} AND lower(category) = lower(${previous}) AND deleted_at IS NULL
    `;
  }
  const [existing] = await sql`
    SELECT id FROM library_categories WHERE organization_id = ${actor.organizationId} AND lower(name) = lower(${name}) AND deleted_at IS NULL
  `;
  if (existing) {
    await sql`UPDATE library_categories SET name = ${name}, color = ${color}, updated_at = NOW() WHERE id = ${existing.id}`;
  } else {
    await sql`INSERT INTO library_categories (organization_id, name, color) VALUES (${actor.organizationId}, ${name}, ${color})`;
  }
  return { name, color };
}

/** The category leaves the list; its documents become "Não classificado" (the documents themselves stay). */
export async function archiveCategory(actor: Actor, nameInput: unknown): Promise<number> {
  const name = cleanName(nameInput, 'da categoria', 60);
  await sql`
    UPDATE library_categories SET deleted_at = NOW(), deleted_by = ${actor.userId}, updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND lower(name) = lower(${name}) AND deleted_at IS NULL
  `;
  const moved = await sql`
    UPDATE library_documents SET category = 'Não classificado', updated_at = NOW()
    WHERE organization_id = ${actor.organizationId} AND lower(category) = lower(${name}) AND deleted_at IS NULL RETURNING id
  `;
  await audit(actor, 'library.category_archived', 'library_category', name, { name, documents: moved.length });
  return moved.length;
}
