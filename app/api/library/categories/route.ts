import { NextRequest, NextResponse } from 'next/server';
import { actorOf, libraryAuth, libraryFailure, readJson } from '@/lib/library/route-kit';
import { archiveCategory, saveCategory } from '@/lib/library/store';

export const runtime = 'nodejs';

/** Create a category or change it: { name, color, previousName } (a rename carries its documents along). */
export async function POST(request: NextRequest) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const category = await saveCategory(actorOf(auth), await readJson(request));
    return NextResponse.json({ category });
  } catch (error) {
    return libraryFailure(error, 'save category');
  }
}

/** ?name=X leaves the list; its documents become "Não classificado". */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await libraryAuth(request, { admin: true });
    if (auth instanceof NextResponse) return auth;
    const moved = await archiveCategory(actorOf(auth), request.nextUrl.searchParams.get('name'));
    return NextResponse.json({ moved });
  } catch (error) {
    return libraryFailure(error, 'archive category');
  }
}
