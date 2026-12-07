import { NextRequest, NextResponse } from 'next/server';
import { expensesRoute, readJson } from '@/lib/expenses-api';
import { scheduleEntry, unscheduleEntry } from '@/lib/expenses-store';

export const runtime = 'nodejs';

/** { scheduled_for, method } — the bill was scheduled at the bank for that day. It stays open until it is confirmed. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return expensesRoute(request, async (actor) => {
    const { id } = await context.params;
    const body = await readJson(request);
    const entry = await scheduleEntry(actor, id, {
      scheduled_for: String(body.scheduled_for ?? '').trim(),
      method: body.method ? String(body.method) : null,
    });
    return NextResponse.json({ entry });
  });
}

/** Takes the scheduling off: the bill goes back to being simply open. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return expensesRoute(request, async (actor) => {
    const { id } = await context.params;
    const entry = await unscheduleEntry(actor, id);
    return NextResponse.json({ entry });
  });
}
