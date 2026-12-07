import { NextRequest, NextResponse } from 'next/server';
import { actorOf, libraryAuth, libraryFailure, readJson } from '@/lib/library/route-kit';
import { restoreFile, updateFile } from '@/lib/library/store';

export const runtime = 'nodejs';

/** Rename, change the category, move, change who sees it ({ title, category, folderId, audience, sharedWith }), or { restore: true }. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const { id } = await params;
    const body = await readJson(request);
    if (body.restore === true) {
      await restoreFile(actorOf(auth), id);
      return NextResponse.json({ restored: true });
    }
    const { blobUrl: _b, fileName: _f, deletedAt: _d, ...file } = await updateFile(actorOf(auth), id, body);
    return NextResponse.json({ file });
  } catch (error) {
    return libraryFailure(error, 'update document');
  }
}
