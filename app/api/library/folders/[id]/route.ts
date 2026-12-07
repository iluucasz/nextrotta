import { NextRequest, NextResponse } from 'next/server';
import { actorOf, libraryAuth, libraryFailure, readJson } from '@/lib/library/route-kit';
import { archiveFolder, restoreFolder, updateFolder } from '@/lib/library/store';

export const runtime = 'nodejs';

/** Rename, recolor, move, change who sees it ({ name, color, parentId, audience, sharedWith }), or { restore: true }. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const { id } = await params;
    const body = await readJson(request);
    if (body.restore === true) {
      await restoreFolder(actorOf(auth), id);
      return NextResponse.json({ restored: true });
    }
    const folder = await updateFolder(actorOf(auth), id, body);
    return NextResponse.json({ folder });
  } catch (error) {
    return libraryFailure(error, 'update folder');
  }
}

/** To the trash, with everything inside it. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const { id } = await params;
    const archived = await archiveFolder(actorOf(auth), id);
    return NextResponse.json({ archived });
  } catch (error) {
    return libraryFailure(error, 'archive folder');
  }
}
