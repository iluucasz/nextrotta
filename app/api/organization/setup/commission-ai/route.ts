import { NextRequest, NextResponse } from 'next/server';
import { verifyOrganizationAuth } from '@/lib/auth';
import { sql } from '@/lib/db';
import { sanitizeThread, MAX_USER_TEXT } from '@/lib/setup-commission-ai';
import { nextCommissionAiTurn, SetupAiError } from '@/lib/setup-commission-ai-service';
import { sanitizeSetupAnswers } from '@/lib/setup-wizard';
import { getSetupRecord } from '@/lib/setup-wizard-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PAY_FREQUENCY: Record<string, string> = { monthly: 'uma vez por mês', fortnightly: 'quinzenal', custom: 'em dias de corte próprios' };

/**
 * One turn of the AI that builds the commission in the first configuration. The screen sends the answers so far and
 * the conversation; the answer is the next question or a checked proposal. The platform pays (never the AI credits).
 */
export async function POST(request: NextRequest) {
  const auth = await verifyOrganizationAuth(request);
  if (!auth) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  if (auth.role !== 'admin' || auth.preview) return NextResponse.json({ error: 'Apenas o administrador.' }, { status: 403 });

  const text = await request.text().catch(() => '');
  if (text.length > 120_000) return NextResponse.json({ error: 'Conversa longa demais.' }, { status: 413 });
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  try {
    const record = await getSetupRecord(auth.organizationId);
    if (record.status !== 'pending') return NextResponse.json({ error: 'A configuração já foi concluída.' }, { status: 409 });

    const answers = sanitizeSetupAnswers(body.answers);
    const description = (answers.commissionOther ?? '').slice(0, MAX_USER_TEXT * 2);
    if (answers.commissionMode !== 'other' || !description) return NextResponse.json({ error: 'Descreva primeiro como a comissão é calculada.' }, { status: 400 });

    const [organization] = await sql`SELECT name FROM organizations WHERE id = ${auth.organizationId}`;
    const item = await nextCommissionAiTurn({
      organizationId: auth.organizationId,
      userId: auth.userId,
      impersonating: Boolean(auth.impersonationId),
      thread: sanitizeThread(body.thread),
      context: {
        organizationName: organization?.name ? String(organization.name) : null,
        description,
        baseSalary: answers.hasBaseSalary === 'no' ? 0 : answers.baseSalary,
        vrAllowance: answers.vr === 'no' ? 0 : answers.vrAllowance,
        vaAllowance: answers.va === 'no' ? 0 : answers.vaAllowance,
        payFrequency: answers.payFrequency ? PAY_FREQUENCY[answers.payFrequency] : undefined,
        hasAward: answers.hasAward ? answers.hasAward === 'yes' : undefined,
        specialties: answers.specialties,
      },
    });
    return NextResponse.json({ item });
  } catch (error) {
    if (error instanceof SetupAiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[organization/setup/commission-ai] error:', error);
    return NextResponse.json({ error: 'A IA não respondeu agora. Tente de novo ou continue sem ela.' }, { status: 500 });
  }
}
