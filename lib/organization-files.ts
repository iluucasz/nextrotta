import { sql } from './db';

/**
 * The files a company keeps in the system (library documents, the files kept on its bills and the photo of each part). The store is private, so they only
 * open through the system: this is what the locked-access page lists, so a locked company can still see and download them.
 */

export type CompanyFiles = {
  documents: Array<{ id: string; title: string; category: string | null; fileName: string | null; type: string | null; size: number | null }>;
  images: Array<{ id: string; name: string; size: number | null }>;
};

const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function listCompanyFiles(organizationId: string): Promise<CompanyFiles> {
  const [documents, images] = await Promise.all([
    // The library and the files kept on the bills (receipts): both are the company's documents.
    sql`
      SELECT id::text AS id, title, category, file_name, type, file_size FROM (
        SELECT id::text AS id, title, category, file_name, type, file_size
        FROM library_documents
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL
        UNION ALL
        SELECT a.id::text, concat_ws(' · ', e.description, a.file_name), 'Anexos de contas', a.file_name,
               upper(split_part(a.content_type, '/', 2)), a.file_size
        FROM financial_attachments a JOIN financial_entries e ON e.id = a.entry_id
        WHERE a.organization_id = ${organizationId} AND a.deleted_at IS NULL AND e.deleted_at IS NULL
      ) files
      ORDER BY category NULLS LAST, title
    `,
    sql`
      SELECT p.id::text AS id, p.name, i.file_size
      FROM parts p JOIN part_images i ON i.id = p.image_id
      WHERE p.organization_id = ${organizationId}
      ORDER BY p.name
    `,
  ]);
  return {
    documents: documents.map((row) => ({
      id: String(row.id),
      title: String(row.title ?? row.file_name ?? 'Documento'),
      category: (row.category as string | null) ?? null,
      fileName: (row.file_name as string | null) ?? null,
      type: (row.type as string | null) ?? null,
      size: row.file_size == null ? null : Number(row.file_size),
    })),
    images: images.map((row) => ({ id: String(row.id), name: String(row.name ?? 'Peça'), size: row.file_size == null ? null : Number(row.file_size) })),
  };
}

/** The private address and name of one file of the company (null when it is not theirs or does not exist). */
export async function getCompanyFile(organizationId: string, kind: string, id: string): Promise<{ url: string; fileName: string; contentType: string | null } | null> {
  if (!isUuid(id)) return null;
  if (kind === 'documents') {
    const row = (await sql`SELECT url, file_name, title FROM library_documents WHERE id::text = ${id} AND organization_id = ${organizationId} AND deleted_at IS NULL`)[0];
    if (row?.url) return { url: String(row.url), fileName: String(row.file_name || row.title || 'documento'), contentType: null };
    // Not a library document: maybe a file kept on a bill.
    const attachment = (await sql`SELECT url, file_name, content_type FROM financial_attachments WHERE id::text = ${id} AND organization_id = ${organizationId} AND deleted_at IS NULL`)[0];
    return attachment?.url ? { url: String(attachment.url), fileName: String(attachment.file_name || 'anexo'), contentType: (attachment.content_type as string | null) ?? null } : null;
  }
  if (kind === 'images') {
    const row = (await sql`SELECT i.url, i.content_type, p.name FROM parts p JOIN part_images i ON i.id = p.image_id WHERE p.id::text = ${id} AND p.organization_id = ${organizationId}`)[0];
    if (!row?.url) return null;
    const type = String(row.content_type ?? '');
    const extension = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
    return { url: String(row.url), fileName: `${String(row.name ?? 'peca').replace(/[\\/:*?"<>|]+/g, ' ').trim()}.${extension}`, contentType: type || null };
  }
  return null;
}
