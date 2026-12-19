import { after, NextRequest, NextResponse } from 'next/server';
import { vehiclesRoute } from '@/lib/vehicles/api';
import { beginRun, createSenatranFetch, requireSenatran, runSearch, SEARCH_BUDGET_MS, searchVehicles } from '@/lib/vehicles/senatran';
import { VehicleError } from '@/lib/vehicles/store';

export const runtime = 'nodejs';
// The Senatran takes a while: the search finishes after the response, still inside this limit.
export const maxDuration = 300;

/** "Buscar carros": the cars the company's CNPJ holds on the Senatran. Answers right away; the screen follows the search. */
export async function POST(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    const token = await requireSenatran(actor.organizationId);
    const runId = await beginRun(actor.organizationId, 'vehicles', actor.userId);
    if (!runId) throw new VehicleError('Já existe uma busca na Senatran em andamento. Espere terminar.', 429);
    const deadline = Date.now() + SEARCH_BUDGET_MS;
    after(() => runSearch(runId, () => searchVehicles(actor.organizationId, createSenatranFetch(token), deadline)));
    return NextResponse.json({ runId }, { status: 202 });
  });
}
