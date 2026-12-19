import { NextRequest, NextResponse } from 'next/server';
import { readJson, vehiclesRoute } from '@/lib/vehicles/api';
import { createSenatranFetch, fetchBoleto, requireSenatran } from '@/lib/vehicles/senatran';
import { VehicleError } from '@/lib/vehicles/store';

export const runtime = 'nodejs';
export const maxDuration = 300;

/** The boleto of a fine found on the Senatran (with the 40% off when it is on offer). Each call is billed by the provider. */
export async function POST(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    const token = await requireSenatran(actor.organizationId);
    const body = await readJson(request);
    const fineId = String(body.fineId ?? '').trim();
    if (!fineId) throw new VehicleError('Informe a multa.');
    return NextResponse.json(await fetchBoleto(actor, fineId, createSenatranFetch(token)));
  });
}
