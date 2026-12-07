import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { libraryAuth, libraryFailure } from '@/lib/library/route-kit';
import { loadCategories, loadFiles, loadFolders, loadVisibleLibrary, viewerOf } from '@/lib/library/store';

export const runtime = 'nodejs';

/**
 * The Biblioteca as the person may see it: folders, files and categories. Admins also get the technicians (to share
 * with) and, with ?trash=1, what is in the trash instead.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await libraryAuth(request);
    if (auth instanceof NextResponse) return auth;
    const viewer = viewerOf(auth);

    if (request.nextUrl.searchParams.get('trash') === '1') {
      if (viewer.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      const [folders, files] = await Promise.all([loadFolders(auth.organizationId, true), loadFiles(auth.organizationId, true)]);
      return NextResponse.json({
        folders,
        files: files.map(({ blobUrl: _b, fileName: _f, ...file }) => file),
      });
    }

    const [library, categories, technicians] = await Promise.all([
      loadVisibleLibrary(auth.organizationId, viewer),
      loadCategories(auth.organizationId),
      viewer.role === 'admin'
        ? sql`
            SELECT id::text AS id, name, qra, status FROM technicians
            WHERE organization_id = ${auth.organizationId} AND deleted_at IS NULL ORDER BY name
          `
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      viewer: viewer.role,
      folders: library.folders,
      files: library.files,
      categories: categories.map(({ name, color }) => ({ name, color })),
      technicians: technicians.map((row) => ({ id: String(row.id), name: String(row.name ?? ''), qra: row.qra ? String(row.qra) : null, active: row.status === 'active' })),
    });
  } catch (error) {
    return libraryFailure(error, 'load');
  }
}
