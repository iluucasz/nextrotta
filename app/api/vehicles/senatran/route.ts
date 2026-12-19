import { NextRequest, NextResponse } from 'next/server';
import { vehiclesRoute } from '@/lib/vehicles/api';
import { loadSenatran } from '@/lib/vehicles/senatran';

export const runtime = 'nodejs';

/** The Senatran tab: the certificate, the searches, the cars of the CNPJ and the fines found there. */
export async function GET(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => NextResponse.json(await loadSenatran(actor.organizationId)));
}
