import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { sql } from '@/lib/db';
import { checkLimit } from '@/lib/billing/entitlements';
import { actorOf, libraryAuth, libraryFailure } from '@/lib/library/route-kit';
import { archiveFile, checkFolder, loadVisibleLibrary, parseAccess, viewerOf } from '@/lib/library/store';

export const runtime = 'nodejs';

function sanitizeFileName(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function getFileTitle(fileName: string) {
  return fileName.replace(/\.[^/.]+$/, '');
}

function getDocumentType(fileName: string, mimeType: string) {
  const extension = fileName.split('.').pop();
  if (extension && extension !== fileName && extension.length <= 10) return extension.toUpperCase();
  return mimeType || 'Arquivo';
}

/** The technicians of the form: `shared_with` (a JSON list or repeated fields) or the older single `technician_id`. */
function sharedWithOf(formData: FormData): string[] {
  const values = formData.getAll('shared_with').map(String);
  if (values.length === 1 && values[0].trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(values[0]);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  const single = String(formData.get('technician_id') || '').trim();
  return values.length ? values : single ? [single] : [];
}

/** The files the person may see (the whole tree is in /api/library). */
export async function GET(request: NextRequest) {
  try {
    const auth = await libraryAuth(request);
    if (auth instanceof NextResponse) return auth;
    const { files } = await loadVisibleLibrary(auth.organizationId, viewerOf(auth));
    return NextResponse.json({ documents: files });
  } catch (error) {
    return libraryFailure(error, 'list documents');
  }
}

/** One file into the library: file, title, category, folder_id, audience and shared_with. */
export async function POST(request: NextRequest) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Envie um arquivo válido.' }, { status: 400 });

    const storageLimit = await checkLimit(auth.organizationId, 'storageMb', file.size / (1024 * 1024));
    if (!storageLimit.allowed) return NextResponse.json({ error: storageLimit.message }, { status: 403 });

    const folderId = await checkFolder(auth.organizationId, formData.get('folder_id'));
    // Inside a folder a new file follows the folder unless told otherwise; at the top level the old default (the whole team) holds.
    const access = await parseAccess(auth.organizationId, formData.get('audience') || (folderId ? 'Pasta' : 'Global'), sharedWithOf(formData));

    const id = randomUUID();
    const title = (String(formData.get('title') || '').trim() || getFileTitle(file.name) || 'Documento').slice(0, 160);
    const category = String(formData.get('category') || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Não classificado';
    const safeName = sanitizeFileName(file.name || `documento-${id}`) || `documento-${id}`;
    const fileName = `${id}-${safeName}`;
    const documentType = getDocumentType(file.name || fileName, file.type);

    // Private store: files are only served through /api/documents/[id]/file, which checks who may see them.
    const blob = await put(`library/${auth.organizationId}/${fileName}`, Buffer.from(await file.arrayBuffer()), {
      access: 'private',
      contentType: file.type || 'application/octet-stream',
    });

    await sql`
      INSERT INTO library_documents (
        organization_id, id, title, category, audience, technician_id, shared_with, folder_id, type, url, file_name, file_size, uploaded_by
      )
      VALUES (
        ${auth.organizationId}, ${id}, ${title}, ${category}, ${access.audience}, ${access.audience === 'Individual' ? access.sharedWith[0] : null},
        ${access.sharedWith}, ${folderId}, ${documentType}, ${blob.url}, ${fileName}, ${file.size}, ${auth.email}
      )
    `;

    const now = new Date().toISOString();
    return NextResponse.json(
      {
        file: {
          id, title, category, folderId, audience: access.audience, sharedWith: access.sharedWith, type: documentType,
          size: file.size, createdAt: now, updatedAt: now, uploadedBy: auth.email ?? null, url: `/api/documents/${id}/file`,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return libraryFailure(error, 'upload document');
  }
}

/** ?id=X to the trash (the record and its file are kept, so it can be restored). */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const id = String(request.nextUrl.searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ error: 'Informe o documento.' }, { status: 400 });
    const title = await archiveFile(actorOf(auth), id);
    return NextResponse.json({ success: true, id, title });
  } catch (error) {
    return libraryFailure(error, 'archive document');
  }
}
