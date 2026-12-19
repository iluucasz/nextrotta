import { NextRequest, NextResponse } from 'next/server';
import { changeOrganizationSlug } from '@/lib/platform/organizations';
import { readJson, withPlatformOwner } from '@/lib/platform/route';

export const runtime = 'nodejs';

type Context = { params: Promise<{ id: string }> };

/** { slug, reason } → changes the organization's system link; the old one keeps redirecting to it. */
export async function PUT(request: NextRequest, context: Context) {
  return withPlatformOwner(request, async (owner) => {
    const { id } = await context.params;
    const organization = await changeOrganizationSlug(id, await readJson(request), { id: owner.userId });
    return NextResponse.json({ organization });
  });
}
