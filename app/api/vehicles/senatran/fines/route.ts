import { after, NextRequest, NextResponse } from 'next/server';
import { brasiliaDateKey } from '@/lib/formatters';
import { vehiclesRoute } from '@/lib/vehicles/api';
import { beginRun, createSenatranFetch, requireSenatran, runSearch, SEARCH_BUDGET_MS, searchFines } from '@/lib/vehicles/senatran';
import { VehicleError } from '@/lib/vehicles/store';

export const runtime = 'nodejs';
export const maxDuration = 300;

/** "Buscar multas": the fines of the company's cars on the Senatran (last 12 months). Answers right away; the screen follows it. */
export async function POST(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    const token = await requireSenatran(actor.organizationId);
    const runId = await beginRun(actor.organizationId, 'fines', actor.userId);
    if (!runId) throw new VehicleError('Já existe uma busca na Senatran em andamento. Espere terminar.', 429);
    const deadline = Date.now() + SEARCH_BUDGET_MS;
    const today = brasiliaDateKey();
    after(() => runSearch(runId, () => searchFines(actor.organizationId, createSenatranFetch(token), deadline, today)));
    return NextResponse.json({ runId }, { status: 202 });
  });
}
