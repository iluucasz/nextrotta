import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { checkLimit } from '@/lib/billing/entitlements';
import { expensesRoute } from '@/lib/expenses-api';
import { attachmentProblem, type AttachmentKind } from '@/lib/expenses';
import { addAttachment, entryExists, ExpenseError } from '@/lib/expenses-store';

export const runtime = 'nodejs';

const safeName = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 120);

/**
 * multipart: file, kind ("schedule" | "payment" | "other"). The file goes to the private store, in the company's folder,
 * and counts in its storage; it only opens through /api/despesas/anexos/[id].
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return expensesRoute(request, async (actor) => {
    const { id } = await context.params;
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) throw new ExpenseError('Envie um arquivo.');
    const problem = attachmentProblem({ type: file.type, size: file.size });
    if (problem) throw new ExpenseError(problem);
    const rawKind = String(form?.get('kind') ?? '');
    const kind: AttachmentKind = rawKind === 'schedule' || rawKind === 'payment' ? rawKind : 'other';

    if (!(await entryExists(actor.organizationId, id))) throw new ExpenseError('Conta não encontrada.', 404);
    const storage = await checkLimit(actor.organizationId, 'storageMb', file.size / (1024 * 1024));
    if (!storage.allowed) throw new ExpenseError(storage.message ?? 'O armazenamento do plano está cheio.', 403);

    const name = file.name?.trim() || 'comprovante';
    const blob = await put(`expenses/${actor.organizationId}/${id}/${randomUUID()}-${safeName(name) || 'arquivo'}`, Buffer.from(await file.arrayBuffer()), {
      access: 'private',
      contentType: file.type,
    });

    const entry = await addAttachment(actor, id, { kind, file_name: name, content_type: file.type, size: file.size, url: blob.url });
    return NextResponse.json({ entry }, { status: 201 });
  });
}
