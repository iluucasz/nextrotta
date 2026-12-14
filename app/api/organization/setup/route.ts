import { NextRequest, NextResponse } from 'next/server';
import { recordAudit } from '@/lib/audit';
import { verifyOrganizationAuth, type OrganizationAuth } from '@/lib/auth';
import { enabledFeatures, getEntitlements } from '@/lib/billing/entitlements';
import { sql } from '@/lib/db';
import { getOrganizationSettings, saveOrganizationSettings } from '@/lib/organization-settings-store';
import { notifyPlatform } from '@/lib/platform/notice-alerts';
import { notifyWorkerRefresh } from '@/lib/porto-worker-client';
import { applySetupAnswers, commissionNeedsTeam, sanitizeSetupAnswers, setupFollowUps, setupNoticeBody, type SetupContext } from '@/lib/setup-wizard';
import { commissionAiStatus } from '@/lib/setup-commission-ai-service';
import { completeSetup, getSetupRecord, saveSetupDraft } from '@/lib/setup-wizard-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The company's admin (or the owner inside the account) answers; technicians and a preview never see it. */
async function requireAdmin(request: NextRequest): Promise<OrganizationAuth | NextResponse> {
  const auth = await verifyOrganizationAuth(request);
  if (!auth) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  if (auth.role !== 'admin' || auth.preview) return NextResponse.json({ error: 'Apenas o administrador.' }, { status: 403 });
  return auth;
}

async function setupContext(organizationId: string): Promise<SetupContext> {
  return { features: enabledFeatures(await getEntitlements(organizationId)) };
}

const MAX_BODY = 50_000;

async function readAnswers(request: NextRequest) {
  const text = await request.text().catch(() => '');
  if (text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text);
    return sanitizeSetupAnswers(body?.answers);
  } catch {
    return null;
  }
}

/** Where the first configuration stands, the answers so far and what the inputs start with. */
export async function GET(request: NextRequest) {
  const auth = await verifyOrganizationAuth(request);
  if (!auth) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
  // Nothing to show to anyone else: no icon, no window.
  if (auth.role !== 'admin' || auth.preview) return NextResponse.json({ status: 'not_required' });
  try {
    const record = await getSetupRecord(auth.organizationId);
    if (record.status !== 'pending') return NextResponse.json({ status: record.status, completedAt: record.completedAt });
    const [settings, context, organization, ai] = await Promise.all([
      getOrganizationSettings(auth.organizationId),
      setupContext(auth.organizationId),
      sql`SELECT name FROM organizations WHERE id = ${auth.organizationId}`,
      commissionAiStatus(auth.organizationId, Boolean(auth.impersonationId)),
    ]);
    return NextResponse.json({
      status: record.status,
      answers: record.answers,
      settings,
      features: context.features,
      organizationName: organization[0]?.name ? String(organization[0].name) : null,
      // The owner working inside the account: never opened by itself for them, only from the icon.
      impersonating: Boolean(auth.impersonationId),
      // The AI that builds a commission described as "another way" (the platform pays; the company agrees first).
      ai,
    });
  } catch (error) {
    console.error('[organization/setup] GET error:', error);
    return NextResponse.json({ error: 'Não foi possível carregar a configuração.' }, { status: 500 });
  }
}

/** The answers so far, saved after each one. */
export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const answers = await readAnswers(request);
  if (!answers) return NextResponse.json({ error: 'Respostas inválidas.' }, { status: 400 });
  try {
    const saved = await saveSetupDraft(auth.organizationId, answers, auth.userId);
    if (!saved) return NextResponse.json({ error: 'A configuração já foi concluída.', status: 'completed' }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[organization/setup] PUT error:', error);
    return NextResponse.json({ error: 'Não foi possível salvar as respostas.' }, { status: 500 });
  }
}

/** Applies the answers to the company's settings and closes the first configuration for good. */
export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const answers = await readAnswers(request);
  if (!answers) return NextResponse.json({ error: 'Respostas inválidas.' }, { status: 400 });

  try {
    const [before, context] = await Promise.all([getOrganizationSettings(auth.organizationId), setupContext(auth.organizationId)]);
    const result = applySetupAnswers(before, answers, context);
    if (result.error !== undefined) return NextResponse.json({ error: result.error, questionId: result.questionId ?? null }, { status: 400 });

    // Claimed first, so a second click or another tab never applies twice.
    if (!(await completeSetup(auth.organizationId, answers, auth.userId))) {
      return NextResponse.json({ error: 'A configuração já foi concluída.', status: 'completed' }, { status: 409 });
    }

    let settings;
    try {
      settings = await saveOrganizationSettings(auth.organizationId, result.settings, auth.userId);
    } catch (error) {
      await sql`UPDATE organization_setup SET status = 'pending', completed_at = NULL, completed_by = NULL WHERE organization_id = ${auth.organizationId}`;
      throw error;
    }
    await notifyWorkerRefresh();

    await recordAudit({
      organizationId: auth.organizationId,
      actorId: auth.userId,
      actorRole: auth.impersonationId ? 'platform_owner' : auth.role,
      impersonationId: auth.impersonationId ?? null,
      action: 'organization_setup.completed',
      targetType: 'organization',
      targetId: auth.organizationId,
      details: { answers, before, after: settings },
    });

    // The team reads the answers instead of holding a meeting with the client.
    const followUps = setupFollowUps(answers, context);
    await notifyPlatform({
      organizationId: auth.organizationId,
      category: 'growth',
      severity: commissionNeedsTeam(answers) ? 'warning' : 'success',
      audience: 'staff',
      title: commissionNeedsTeam(answers) ? 'Empresa concluiu a configuração: falta parte da comissão' : 'Empresa concluiu a configuração inicial',
      body: setupNoticeBody(answers, context).slice(0, 4000),
      href: `/plataforma/organizacoes/${auth.organizationId}`,
      dedupeKey: `setup:completed:${auth.organizationId}`,
    });

    return NextResponse.json({ status: 'completed', settings, followUps });
  } catch (error) {
    console.error('[organization/setup] POST error:', error);
    return NextResponse.json({ error: 'Não foi possível aplicar a configuração.' }, { status: 500 });
  }
}
