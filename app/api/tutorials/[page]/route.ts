import { NextRequest, NextResponse } from 'next/server';
import { BlobError, get } from '@vercel/blob';
import { verifyAuth } from '@/lib/auth';
import { TUTORIAL_FILES, tutorialRange } from '@/lib/tutorial-files';

export const runtime = 'nodejs';

/**
 * A tutorial video from the private Blob store, to any signed-in person. Always answers in pieces (206) so the
 * browser can seek and no response passes the platform's body limit.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ page: string }> }) {
  const auth = await verifyAuth(request);
  if (!auth) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });

  const { page } = await params;
  const pathname = TUTORIAL_FILES[page];
  if (!pathname) return NextResponse.json({ error: 'Vídeo não encontrado.' }, { status: 404 });

  try {
    const file = await get(pathname, { access: 'private', headers: { range: tutorialRange(request.headers.get('range')) } });
    const contentRange = file?.headers.get('content-range');
    if (!file?.stream || !contentRange) return NextResponse.json({ error: 'Vídeo não encontrado.' }, { status: 404 });

    return new NextResponse(file.stream, {
      status: 206,
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': file.headers.get('content-length') ?? String(file.blob.size),
        'Content-Range': contentRange,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof BlobError && /416/.test(error.message)) {
      return new NextResponse(null, { status: 416 });
    }
    console.error('[tutorials] video error:', error);
    return NextResponse.json({ error: 'Vídeo indisponível.' }, { status: 500 });
  }
}
