import { NextResponse } from 'next/server';
import { verifyOrganizationAuth, type OrganizationAuth } from '@/lib/auth';
import { blockUnlessFeature } from '@/lib/billing/require-feature';
import { isPlatformRole } from '@/lib/platform-access';
import { LibraryError, type Actor } from './store';

/** The session of a Biblioteca route: a company user with the feature on (and an admin when `admin`). */
export async function libraryAuth(request: Request, { admin = false } = {}): Promise<OrganizationAuth | NextResponse> {
  const auth = await verifyOrganizationAuth(request);
  if (!auth || isPlatformRole(auth.role)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const blocked = await blockUnlessFeature(auth.organizationId, 'library');
  if (blocked) return blocked;
  if (admin && auth.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return auth;
}

export function actorOf(auth: OrganizationAuth): Actor {
  return {
    organizationId: auth.organizationId,
    userId: auth.userId,
    email: auth.email ?? null,
    role: auth.role,
    impersonationId: auth.impersonationId ?? null,
  };
}

export function libraryFailure(error: unknown, context: string) {
  if (error instanceof LibraryError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(`[library] ${context}:`, error);
  return NextResponse.json({ error: 'Não foi possível concluir. Tente de novo.' }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
