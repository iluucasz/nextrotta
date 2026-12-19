import { NextRequest, NextResponse } from 'next/server';
import { readJson, vehiclesRoute } from '@/lib/vehicles/api';
import { normalizePlate } from '@/lib/vehicles/rules';
import { importVehicles } from '@/lib/vehicles/senatran';

export const runtime = 'nodejs';

/** Brings the cars of the last Senatran search into Carros (all that are missing, or the plates sent). */
export async function POST(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    const body = await readJson(request);
    const plates = Array.isArray(body.plates) ? body.plates.map(normalizePlate).filter(Boolean) : null;
    return NextResponse.json(await importVehicles(actor, plates));
  });
}
