import { NextRequest, NextResponse } from 'next/server';
import { actorOf, libraryAuth, libraryFailure, readJson } from '@/lib/library/route-kit';
import { createFolder } from '@/lib/library/store';

export const runtime = 'nodejs';

/** A new folder: { name, parentId, color, audience, sharedWith }. */
export async function POST(request: NextRequest) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const folder = await createFolder(actorOf(auth), await readJson(request));
    return NextResponse.json({ folder }, { status: 201 });
  } catch (error) {
    return libraryFailure(error, 'create folder');
  }
}
