import { NextRequest, NextResponse } from 'next/server';
import { vehiclesRoute } from '@/lib/vehicles/api';
import { MAX_CERTIFICATE_BYTES, removeCertificate, requireSenatran, saveCertificate } from '@/lib/vehicles/senatran';
import { VehicleError } from '@/lib/vehicles/store';

export const runtime = 'nodejs';

/** Sends the company's A1 certificate (multipart: file, password, cnpj, consent). It replaces the one before. */
export async function POST(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    await requireSenatran(actor.organizationId);
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) throw new VehicleError('Envie o arquivo do certificado A1 (.pfx ou .p12).');
    if (file.size > MAX_CERTIFICATE_BYTES) throw new VehicleError('Este arquivo é grande demais para ser um certificado A1.');
    if (form.get('consent') !== 'true') throw new VehicleError('Confirme a autorização para usar o certificado.');
    await saveCertificate(actor, {
      file: Buffer.from(await file.arrayBuffer()),
      password: String(form.get('password') ?? ''),
      cnpj: String(form.get('cnpj') ?? '').trim() || null,
    });
    return NextResponse.json({ ok: true });
  });
}

/** Takes the certificate away. */
export async function DELETE(request: NextRequest) {
  return vehiclesRoute(request, async (actor) => {
    await removeCertificate(actor);
    return NextResponse.json({ ok: true });
  });
}
