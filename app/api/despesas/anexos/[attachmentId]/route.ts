import { NextRequest, NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { expensesRoute } from '@/lib/expenses-api';
import { ATTACHMENT_TYPES } from '@/lib/expenses';
import { archiveAttachment, ExpenseError, findAttachment } from '@/lib/expenses-store';

export const runtime = 'nodejs';

/** Opens (or, with ?download=1, downloads) a file of one of the company's bills, from the private store. */
export async function GET(request: NextRequest, context: { params: Promise<{ attachmentId: string }> }) {
  return expensesRoute(request, async (actor) => {
    const { attachmentId } = await context.params;
    const found = await findAttachment(actor.organizationId, attachmentId);
    if (!found) throw new ExpenseError('Anexo não encontrado.', 404);

    const file = await get(found.url, { access: 'private' });
    if (!file || file.statusCode !== 200 || !file.stream) throw new ExpenseError('Arquivo não encontrado.', 404);

    const type = (found.contentType || file.blob.contentType || '').split(';')[0].trim().toLowerCase();
    const inline = ATTACHMENT_TYPES.includes(type) && request.nextUrl.searchParams.get('download') !== '1';
    return new NextResponse(file.stream, {
      headers: {
        'Content-Type': ATTACHMENT_TYPES.includes(type) ? type : 'application/octet-stream',
        'Content-Length': String(file.blob.size),
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}

/** Takes the file off the bill (only marked removed; the file is kept). */
export async function DELETE(request: NextRequest, context: { params: Promise<{ attachmentId: string }> }) {
  return expensesRoute(request, async (actor) => {
    const { attachmentId } = await context.params;
    const entry = await archiveAttachment(actor, attachmentId);
    return NextResponse.json({ entry });
  });
}
