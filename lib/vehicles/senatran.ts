// The Senatran tab: the company's A1 certificate opens the Portal de Serviços da Senatran through the paid provider (Infosimples), which
// lists the cars the CNPJ holds and the fines of every agency, while the deadline to name the driver is still open. Each search is
// started by the admin and runs in the background (one at a time per company); the fines it finds go into Multas like any other, with
// the deadline the Senatran gave. Relative imports only.
import { createSecureContext } from 'tls';
import { X509Certificate } from 'crypto';
import { recordAudit } from '../audit';
import { organizationHasFeature } from '../billing/entitlements';
import { sql } from '../db';
import { createNotification } from '../notifications';
import { decryptPortoPassword, encryptPortoPassword } from '../porto-crypto';
import { providerToken } from './fines-provider';
import { suggestDriver } from './fines-rules';
import { FINES_LOOKUP_FEATURE, history } from './fines-sync';
import { infosimplesEncrypt } from './senatran-crypto';
import {
  certificateHolder,
  certificateState,
  formatCnpj,
  isValidCnpj,
  lookupWindow,
  matchFleet,
  onlyDigits,
  parseBoleto,
  parseDetail,
  parseInfractions,
  parseVehiclesPage,
  type CertificateState,
  type SenatranBoleto,
  type SenatranDetail,
  type SenatranInfraction,
  type SenatranVehicle,
  type VehicleMatch,
} from './senatran-rules';
import { formatPlate } from './rules';
import { createVehicle, updateVehicle, VehicleError, type Actor } from './store';

const API_BASE = 'https://api.infosimples.com/api/v2/consultas';

/** How long the provider may wait for the Senatran (it logs in with the certificate on every query). */
export const SENATRAN_TIMEOUT_SECONDS = 110;
/** A search stops starting new queries after this, so the last one still ends inside the 300 s of the route. */
export const SEARCH_BUDGET_MS = 150_000;
/** A search that has been "running" longer than this died (deploy, crash): it no longer holds the company's turn. */
const STALE_RUN_MINUTES = 15;
/** An A1 file is a few kilobytes; anything far bigger is not a certificate. */
export const MAX_CERTIFICATE_BYTES = 64 * 1024;

const brDay = (iso: string) => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10).split('-').reverse().join('/');

/** The provider account's "chave de criptografia": the certificate and its password travel encrypted with it. */
export function encryptionKey(): string | null {
  return process.env.INFOSIMPLES_ENCRYPTION_KEY?.trim() || null;
}

export function senatranConfigured(): boolean {
  return Boolean(providerToken() && encryptionKey());
}

/** What every Senatran action needs: the feature granted by the owner and the provider set up. Gives the provider's token. */
export async function requireSenatran(organizationId: string): Promise<string> {
  if (!(await organizationHasFeature(organizationId, FINES_LOOKUP_FEATURE))) {
    throw new VehicleError('A consulta de multas não está ligada para a sua empresa. Fale com o suporte do NextRotta.', 403);
  }
  const token = providerToken();
  if (!token || !encryptionKey()) throw new VehicleError('A consulta pela Senatran ainda não foi configurada pelo NextRotta.', 503);
  return token;
}

// ---------------------------------------------------------------------------------------------------------------- certificate

export type CertificateInfo = { holderName: string | null; cnpj: string | null; cpf: string | null; validUntil: string | null };

/**
 * Opens the .pfx with its password: a wrong password is refused here, before anything is stored. Holder, CNPJ and validity come from
 * the certificate itself; an old file whose encryption the server cannot open ("unsupported") is kept, and the provider decides.
 */
export function readCertificate(pfx: Buffer, password: string): CertificateInfo {
  const empty: CertificateInfo = { holderName: null, cnpj: null, cpf: null, validUntil: null };
  let context: ReturnType<typeof createSecureContext>;
  try {
    context = createSecureContext({ pfx, passphrase: password });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/mac verify|bad decrypt|invalid password|wrong password/i.test(message)) throw new VehicleError('A senha do certificado não confere.');
    if (/unsupported/i.test(message)) return empty;
    throw new VehicleError('Este arquivo não é um certificado A1 (.pfx ou .p12) válido.');
  }
  try {
    const native = (context as unknown as { context?: { getCertificate?: () => Buffer | null } }).context;
    const der = native?.getCertificate?.();
    if (!der) return empty;
    const certificate = new X509Certificate(der);
    const holder = certificateHolder(certificate.subject);
    const validTo = Date.parse(certificate.validTo);
    return { holderName: holder.name, cnpj: holder.cnpj, cpf: holder.cpf, validUntil: Number.isNaN(validTo) ? null : new Date(validTo).toISOString() };
  } catch {
    return empty;
  }
}

/** Stores the company's certificate (encrypted), archiving the one it replaces. */
export async function saveCertificate(actor: Actor, input: { file: Buffer; password: string; cnpj: string | null }) {
  if (!input.file.length || input.file.length > MAX_CERTIFICATE_BYTES) throw new VehicleError('Envie o arquivo do certificado A1 (.pfx ou .p12).');
  if (!input.password) throw new VehicleError('Informe a senha do certificado.');
  const info = readCertificate(input.file, input.password);
  const cnpj = onlyDigits(input.cnpj) || info.cnpj || '';
  if (!isValidCnpj(cnpj)) {
    throw new VehicleError(info.cpf ? 'Este certificado é de uma pessoa (e-CPF): informe o CNPJ da empresa dona dos carros.' : 'Informe o CNPJ da empresa dona dos carros.');
  }
  if (info.validUntil && certificateState(info.validUntil, new Date()) === 'expired') {
    throw new VehicleError(`Este certificado venceu em ${brDay(info.validUntil)}. Envie o certificado novo.`);
  }

  await sql.transaction([
    sql`UPDATE senatran_certificates SET deleted_at = NOW(), deleted_by = ${actor.userId} WHERE organization_id = ${actor.organizationId} AND deleted_at IS NULL`,
    sql`
      INSERT INTO senatran_certificates (organization_id, cnpj, holder_name, valid_until, certificate_enc, password_enc, created_by)
      VALUES (
        ${actor.organizationId}, ${cnpj}, ${info.holderName}, ${info.validUntil}, ${encryptPortoPassword(input.file.toString('base64'))},
        ${encryptPortoPassword(input.password)}, ${actor.userId}
      )
    `,
  ]);
  await recordAudit({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorRole: actor.role,
    impersonationId: actor.impersonationId,
    action: 'senatran.certificate_saved',
    targetType: 'organization',
    targetId: actor.organizationId,
    details: { cnpj, holderName: info.holderName, validUntil: info.validUntil },
  });
}

/** Takes the certificate away (soft delete): no search runs until a new one is sent. */
export async function removeCertificate(actor: Actor) {
  const rows = await sql`
    UPDATE senatran_certificates SET deleted_at = NOW(), deleted_by = ${actor.userId}
    WHERE organization_id = ${actor.organizationId} AND deleted_at IS NULL
    RETURNING cnpj
  `;
  if (!rows.length) throw new VehicleError('Não há certificado cadastrado.', 404);
  await recordAudit({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorRole: actor.role,
    impersonationId: actor.impersonationId,
    action: 'senatran.certificate_removed',
    targetType: 'organization',
    targetId: actor.organizationId,
    details: { cnpj: String(rows[0].cnpj) },
  });
}

/** The parameters that log the provider into the Senatran as the company: the CNPJ and the certificate, encrypted for the provider. */
async function companyLogin(organizationId: string): Promise<Record<string, string>> {
  const key = encryptionKey();
  if (!key) throw new VehicleError('A consulta pela Senatran ainda não foi configurada pelo NextRotta.', 503);
  const rows = await sql`
    SELECT cnpj, certificate_enc, password_enc, valid_until FROM senatran_certificates
    WHERE organization_id = ${organizationId} AND deleted_at IS NULL
  `;
  if (!rows.length) throw new VehicleError('Cadastre o certificado digital da empresa primeiro.', 409);
  const row = rows[0];
  if (row.valid_until && certificateState(new Date(row.valid_until as string).toISOString(), new Date()) === 'expired') {
    throw new VehicleError('O certificado digital venceu. Envie o certificado novo.', 409);
  }
  return {
    cnpj: String(row.cnpj),
    pkcs12_cert: infosimplesEncrypt(decryptPortoPassword(String(row.certificate_enc)), key),
    pkcs12_pass: infosimplesEncrypt(decryptPortoPassword(String(row.password_enc)), key),
  };
}

// ------------------------------------------------------------------------------------------------------------------- provider

export type SenatranCall =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; message: string; code: number | null; transient: boolean; unavailable: boolean };

/** One query to the provider. Never throws; the token and the certificate are never put in a message. */
export type SenatranFetch = (path: string, params: Record<string, string>) => Promise<SenatranCall>;

const text = (value: unknown) => String(value ?? '').trim();

async function ask(token: string, path: string, params: Record<string, string>, fetchImpl: typeof fetch): Promise<SenatranCall> {
  try {
    const response = await fetchImpl(`${API_BASE}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, timeout: String(SENATRAN_TIMEOUT_SECONDS), ...params }),
      signal: AbortSignal.timeout((SENATRAN_TIMEOUT_SECONDS + 25) * 1000),
    });
    const body = (await response.json().catch(() => null)) as { code?: number; code_message?: string; errors?: unknown; data?: unknown } | null;
    if (!body || typeof body.code !== 'number') {
      const transient = response.status >= 500;
      return { ok: false, code: null, transient, unavailable: false, message: transient ? `O provedor não respondeu (erro ${response.status}).` : `Resposta inesperada do provedor (HTTP ${response.status}).` };
    }
    if (body.code === 200) {
      const data = Array.isArray(body.data) ? body.data[0] : body.data;
      return { ok: true, data: data && typeof data === 'object' ? (data as Record<string, unknown>) : {} };
    }
    const first = Array.isArray(body.errors) ? text(body.errors[0]) : '';
    // 603: the query is not enabled on the platform's provider account. Its text names the platform's account: log only.
    if (body.code === 603) {
      console.error(`[senatran] ${path}: o provedor recusou o acesso (603): ${first || text(body.code_message)}`);
      return { ok: false, code: 603, transient: false, unavailable: true, message: 'A consulta da Senatran ainda não foi habilitada pelo NextRotta.' };
    }
    if (body.code === 605) return { ok: false, code: 605, transient: true, unavailable: false, message: 'A Senatran demorou para responder.' };
    const detail = [text(body.code_message), first].filter((part, index, all) => part && !all.slice(0, index).some((other) => other.includes(part))).join(' ');
    return { ok: false, code: body.code, transient: false, unavailable: false, message: `${detail || 'O provedor não conseguiu consultar a Senatran'} (código ${body.code}).` };
  } catch (error) {
    const slow = error instanceof Error && error.name === 'TimeoutError';
    return { ok: false, code: null, transient: true, unavailable: false, message: slow ? 'O provedor demorou demais.' : 'Não foi possível falar com o provedor.' };
  }
}

/** The real fetcher: the provider's API with the platform's token; a momentary failure is asked once more. */
export function createSenatranFetch(token: string, fetchImpl: typeof fetch = fetch): SenatranFetch {
  return async (path, params) => {
    const first = await ask(token, path, params, fetchImpl);
    return first.ok || !first.transient ? first : ask(token, path, params, fetchImpl);
  };
}

// ----------------------------------------------------------------------------------------------------------------------- runs

export type SenatranRunKind = 'vehicles' | 'fines';
export type SenatranRun = {
  id: string;
  kind: SenatranRunKind;
  status: 'running' | 'ok' | 'partial' | 'error';
  startedAt: string;
  finishedAt: string | null;
  cars: number;
  found: number;
  created: number;
  updated: number;
  failed: number;
  message: string | null;
};

/** Opens a search; null when another one of the company is still running (the database decides). */
export async function beginRun(organizationId: string, kind: SenatranRunKind, userId: string | null): Promise<string | null> {
  await sql`
    UPDATE senatran_runs SET status = 'error', finished_at = NOW(), message = 'A busca não terminou.'
    WHERE organization_id = ${organizationId} AND status = 'running' AND started_at < NOW() - ${STALE_RUN_MINUTES}::int * INTERVAL '1 minute'
  `;
  try {
    const rows = await sql`INSERT INTO senatran_runs (organization_id, kind, triggered_by) VALUES (${organizationId}, ${kind}, ${userId}) RETURNING id`;
    return String(rows[0].id);
  } catch (error) {
    if (String((error as { code?: unknown }).code) === '23505') return null;
    throw error;
  }
}

type RunOutcome = { status: SenatranRun['status']; cars?: number; found?: number; created?: number; updated?: number; failed?: number; message?: string | null; result?: unknown };

async function finishRun(runId: string, outcome: RunOutcome) {
  await sql`
    UPDATE senatran_runs SET
      status = ${outcome.status}, finished_at = NOW(), cars = ${outcome.cars ?? 0}, found = ${outcome.found ?? 0},
      created = ${outcome.created ?? 0}, updated = ${outcome.updated ?? 0}, failed = ${outcome.failed ?? 0},
      message = ${outcome.message ?? null}, result = ${outcome.result === undefined ? null : JSON.stringify(outcome.result)}::jsonb
    WHERE id = ${runId}
  `;
}

/** Runs a search in the background and never lets it stay "running": an unexpected error closes it as failed. */
export async function runSearch(runId: string, work: () => Promise<RunOutcome>) {
  try {
    await finishRun(runId, await work());
  } catch (error) {
    console.error('[senatran] search failed:', error);
    await finishRun(runId, { status: 'error', message: error instanceof VehicleError ? error.message : 'A busca falhou. Tente de novo.' });
  }
}

// ------------------------------------------------------------------------------------------------------------------- vehicles

/** The cars the CNPJ holds on the Senatran, page by page. */
export async function searchVehicles(organizationId: string, fetcher: SenatranFetch, deadline: number): Promise<RunOutcome> {
  const login = await companyLogin(organizationId);
  const found = new Map<string, SenatranVehicle>();
  let page = 1;
  let totalPages = 1;
  let stopped: string | null = null;
  while (page <= totalPages && page <= 30) {
    if (Date.now() > deadline) {
      stopped = `Acabou o tempo desta busca na página ${page} de ${totalPages}. Busque de novo para ver o resto.`;
      break;
    }
    const answer = await fetcher('senatran/meus-veiculos-posse', { ...login, pagina: String(page) });
    if (!answer.ok) {
      if (found.size === 0) return { status: 'error', message: answer.message, failed: 1 };
      stopped = answer.message;
      break;
    }
    const parsed = parseVehiclesPage(answer.data);
    for (const vehicle of parsed.vehicles) found.set(vehicle.plate, vehicle);
    totalPages = Math.max(1, parsed.totalPages);
    page += 1;
  }
  const vehicles = Array.from(found.values());
  return {
    status: stopped ? 'partial' : 'ok',
    found: vehicles.length,
    message: stopped ?? (vehicles.length ? null : 'A Senatran não mostrou nenhum carro para este CNPJ.'),
    result: { vehicles },
  };
}

async function latestVehicles(organizationId: string): Promise<{ vehicles: SenatranVehicle[]; checkedAt: string } | null> {
  const rows = await sql`
    SELECT result, finished_at FROM senatran_runs
    WHERE organization_id = ${organizationId} AND kind = 'vehicles' AND result IS NOT NULL
    ORDER BY started_at DESC LIMIT 1
  `;
  if (!rows.length) return null;
  const result = rows[0].result as { vehicles?: SenatranVehicle[] } | null;
  return { vehicles: Array.isArray(result?.vehicles) ? result.vehicles : [], checkedAt: new Date(rows[0].finished_at as string).toISOString() };
}

async function fleetCars(organizationId: string) {
  const rows = await sql`SELECT id, plate, renavam FROM vehicles WHERE organization_id = ${organizationId} AND deleted_at IS NULL`;
  return rows.map((row) => ({ id: String(row.id), plate: String(row.plate), renavam: (row.renavam as string | null) ?? null }));
}

/** Brings the Senatran's cars into Carros: adds the ones missing and fills the Renavam of the ones without it. */
export async function importVehicles(actor: Actor, plates: string[] | null): Promise<{ created: number; completed: number }> {
  const latest = await latestVehicles(actor.organizationId);
  if (!latest) throw new VehicleError('Busque os carros na Senatran primeiro.', 409);
  const wanted = plates ? new Set(plates) : null;
  const matches = matchFleet(latest.vehicles, await fleetCars(actor.organizationId)).filter((match) => !wanted || wanted.has(match.plate));
  let created = 0;
  let completed = 0;
  for (const match of matches) {
    if (match.fleet === 'missing') {
      await createVehicle(actor, { plate: match.plate, brand: match.brand, model: match.model, renavam: match.renavam }, null);
      created += 1;
    } else if (match.fleet === 'renavam_missing' && match.carId) {
      await updateVehicle(actor, match.carId, { renavam: match.renavam }, undefined);
      completed += 1;
    }
  }
  return { created, completed };
}

// ---------------------------------------------------------------------------------------------------------------------- fines

type Car = { id: string; plate: string };
type Counter = { created: { plate: string; description: string }[]; updated: number };

/** One fine the Senatran listed: registers it (with its notification's details) or completes the one the company already has. */
async function applyInfraction(
  organizationId: string,
  car: Car,
  infraction: SenatranInfraction,
  fetcher: SenatranFetch,
  login: Record<string, string>,
  deadline: number,
  counter: Counter,
) {
  const rows = await sql`
    SELECT id, deleted_at, indication_deadline, senatran_key FROM vehicle_fines
    WHERE organization_id = ${organizationId}
      AND regexp_replace(upper(COALESCE(ait_number, '')), '[^A-Z0-9]', '', 'g') = ${infraction.ait}
    ORDER BY deleted_at NULLS FIRST
    LIMIT 1
  `;
  const existing = rows[0];
  // A fine the company removed was dealt with: it does not come back.
  if (existing?.deleted_at) return;

  let detail: SenatranDetail | null = null;
  if ((!existing || !existing.indication_deadline) && infraction.key && Date.now() < deadline) {
    const answer = await fetcher('senatran/download-infracao', { ...login, placa: car.plate, chave_infracao: infraction.key });
    if (answer.ok) detail = parseDetail(answer.data);
  }

  if (existing) {
    const filled = (!existing.senatran_key && infraction.key) || (!existing.indication_deadline && detail?.indicationDeadline);
    await sql`
      UPDATE vehicle_fines SET
        senatran_key = COALESCE(senatran_key, ${infraction.key}),
        senatran_status = ${infraction.status},
        payment_due = COALESCE(payment_due, ${infraction.due}::date),
        indication_deadline = COALESCE(indication_deadline, ${detail?.indicationDeadline ?? null}::date),
        received_on = COALESCE(received_on, ${detail?.notifiedOn ?? null}::date),
        updated_at = NOW()
      WHERE id = ${existing.id}
    `;
    if (filled) counter.updated += 1;
    return;
  }

  const nowIso = new Date().toISOString();
  const infractionAt = detail?.infractionAt ?? nowIso;
  const driver = suggestDriver(await history(organizationId, car.id), infractionAt);
  const notes = `Encontrada na Senatran em ${brDay(nowIso)}.${detail ? '' : ' Os detalhes não vieram nesta busca: confira a data e o prazo na Senatran.'}`;
  const description = detail?.description || infraction.description;
  const amount = infraction.amount ?? detail?.amount ?? 0;
  const inserted = await sql`
    INSERT INTO vehicle_fines (
      organization_id, vehicle_id, technician_id, ait_number, infraction_at, description, location, authority, amount,
      received_on, indication_deadline, payment_due, notes, source, senatran_key, senatran_status
    )
    VALUES (
      ${organizationId}, ${car.id}, ${driver}, ${infraction.ait}, ${infractionAt}, ${description}, ${detail?.location ?? null},
      ${detail?.authority ?? 'Senatran'}, ${amount}, ${detail?.notifiedOn ?? null}::date, ${detail?.indicationDeadline ?? null}::date,
      ${infraction.due}::date, ${notes}, 'senatran', ${infraction.key}, ${infraction.status}
    )
    ON CONFLICT DO NOTHING
    RETURNING id
  `;
  if (!inserted.length) return;
  counter.created.push({ plate: car.plate, description });
  await recordAudit({
    organizationId,
    actorId: null,
    actorRole: 'system',
    impersonationId: null,
    action: 'fine.senatran_created',
    targetType: 'vehicle_fine',
    targetId: String(inserted[0].id),
    details: { vehicleId: car.id, aitNumber: infraction.ait, amount, technicianId: driver },
  });
}

/**
 * The fines of the company's cars on the Senatran, one car at a time (the cars asked about longest ago first, so a search that runs
 * out of time is continued by the next one).
 */
export async function searchFines(organizationId: string, fetcher: SenatranFetch, deadline: number, today: string): Promise<RunOutcome> {
  const login = await companyLogin(organizationId);
  const cars: Car[] = (
    await sql`
      SELECT id, plate FROM vehicles
      WHERE organization_id = ${organizationId} AND deleted_at IS NULL
      ORDER BY senatran_checked_at ASC NULLS FIRST, plate
    `
  ).map((row) => ({ id: String(row.id), plate: String(row.plate) }));
  if (!cars.length) return { status: 'ok', message: 'Nenhum carro cadastrado em Carros. Busque os carros da Senatran e traga para Carros.' };

  const window = lookupWindow(today);
  const counter: Counter = { created: [], updated: 0 };
  let asked = 0;
  let found = 0;
  let failed = 0;
  let deferred = 0;
  let stopMessage: string | null = null;
  const problems = new Set<string>();

  for (const car of cars) {
    if (stopMessage || Date.now() > deadline) {
      deferred += 1;
      continue;
    }
    const answer = await fetcher('senatran/infracoes', { ...login, placa: car.plate, data_inicio: window.start, data_fim: window.end });
    if (!answer.ok) {
      if (answer.unavailable) {
        stopMessage = answer.message;
        deferred += 1;
        continue;
      }
      failed += 1;
      problems.add(answer.message);
      await sql`UPDATE vehicles SET senatran_message = ${answer.message} WHERE id = ${car.id}`;
      continue;
    }
    asked += 1;
    const infractions = parseInfractions(answer.data);
    found += infractions.length;
    for (const infraction of infractions) await applyInfraction(organizationId, car, infraction, fetcher, login, deadline, counter);
    await sql`UPDATE vehicles SET senatran_checked_at = NOW(), senatran_message = NULL WHERE id = ${car.id}`;
  }

  if (counter.created.length) {
    const list = counter.created;
    await createNotification({
      organizationId,
      kind: 'fleet',
      severity: 'warning',
      title: list.length === 1 ? 'Multa nova encontrada na Senatran' : `${list.length} multas novas encontradas na Senatran`,
      body: `${list
        .slice(0, 3)
        .map((item) => `${formatPlate(item.plate)}: ${item.description}`)
        .join('; ')}${list.length > 3 ? ' e mais' : ''}. Confira o prazo para indicar o condutor e avise o prestador.`,
      href: '/admin/apps/carros?tab=multas',
      dedupeKey: `fleet:senatran:${today}:${list[0].plate}:${list.length}`,
    });
  }

  const notes = [
    stopMessage ?? '',
    problems.size ? Array.from(problems).slice(0, 2).join(' ') : '',
    deferred && !stopMessage ? `${deferred} ${deferred === 1 ? 'carro ficou' : 'carros ficaram'} para a próxima busca (acabou o tempo desta).` : '',
  ].filter(Boolean);
  const status: SenatranRun['status'] = asked === 0 && (failed > 0 || stopMessage) ? 'error' : failed > 0 || deferred > 0 ? 'partial' : 'ok';
  return { status, cars: asked, found, created: counter.created.length, updated: counter.updated, failed, message: notes.join(' ') || null };
}

// --------------------------------------------------------------------------------------------------------------------- boleto

/** The boleto of a fine found on the Senatran: with the 40% off when the fine allows it, else the full one. */
export async function fetchBoleto(actor: Actor, fineId: string, fetcher: SenatranFetch): Promise<SenatranBoleto & { discounted: boolean }> {
  const rows = await sql`
    SELECT f.senatran_key, v.plate FROM vehicle_fines f JOIN vehicles v ON v.id = f.vehicle_id
    WHERE f.id = ${fineId} AND f.organization_id = ${actor.organizationId} AND f.deleted_at IS NULL
  `;
  if (!rows.length) throw new VehicleError('Multa não encontrada.', 404);
  if (!rows[0].senatran_key) throw new VehicleError('O boleto só sai para multas encontradas na Senatran.', 409);
  const login = await companyLogin(actor.organizationId);
  const params = { ...login, placa: String(rows[0].plate), chave_infracao: String(rows[0].senatran_key) };
  let answer = await fetcher('senatran/boleto-infracao', { ...params, obter_desconto: '1' });
  // Without the discount on offer the discounted query is refused: ask for the full boleto.
  if (!answer.ok && !answer.transient && !answer.unavailable) answer = await fetcher('senatran/boleto-infracao', { ...params, obter_desconto: '0' });
  if (!answer.ok) throw new VehicleError(answer.message, 502);
  const boleto = parseBoleto(answer.data);
  await recordAudit({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorRole: actor.role,
    impersonationId: actor.impersonationId,
    action: 'fine.senatran_boleto',
    targetType: 'vehicle_fine',
    targetId: fineId,
    details: { amount: boleto.amount, amountToPay: boleto.amountToPay, due: boleto.due },
  });
  return { ...boleto, discounted: boleto.amount !== null && boleto.amountToPay !== null && boleto.amountToPay < boleto.amount };
}

// ---------------------------------------------------------------------------------------------------------------------- screen

export type SenatranFine = {
  id: string;
  plate: string;
  description: string;
  amount: number;
  infractionAt: string;
  authority: string | null;
  technicianName: string | null;
  indicationDeadline: string | null;
  paymentDue: string | null;
  senatranStatus: string | null;
  indicatedAt: string | null;
  paidAt: string | null;
};

export type SenatranState = {
  enabled: boolean;
  configured: boolean;
  certificate: { cnpj: string; cnpjLabel: string; holderName: string | null; validUntil: string | null; state: CertificateState; createdAt: string } | null;
  runs: SenatranRun[];
  running: SenatranRun | null;
  vehicles: { checkedAt: string; list: VehicleMatch[] } | null;
  fines: SenatranFine[];
  cars: { total: number; checked: number; lastCheckedAt: string | null };
};

function toRun(row: Record<string, unknown>): SenatranRun {
  return {
    id: String(row.id),
    kind: row.kind === 'vehicles' ? 'vehicles' : 'fines',
    status: row.status as SenatranRun['status'],
    startedAt: new Date(row.started_at as string).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at as string).toISOString() : null,
    cars: Number(row.cars),
    found: Number(row.found),
    created: Number(row.created),
    updated: Number(row.updated),
    failed: Number(row.failed),
    message: (row.message as string | null) ?? null,
  };
}

/** Everything the Senatran tab shows, in one go. */
export async function loadSenatran(organizationId: string): Promise<SenatranState> {
  const [enabled, certificates, runRows, latest, cars, fineRows, carStats] = await Promise.all([
    organizationHasFeature(organizationId, FINES_LOOKUP_FEATURE),
    sql`SELECT cnpj, holder_name, valid_until, created_at FROM senatran_certificates WHERE organization_id = ${organizationId} AND deleted_at IS NULL`,
    sql`
      SELECT id, kind, status, started_at, finished_at, cars, found, created, updated, failed, message
      FROM senatran_runs WHERE organization_id = ${organizationId} ORDER BY started_at DESC LIMIT 8
    `,
    latestVehicles(organizationId),
    fleetCars(organizationId),
    sql`
      SELECT f.id, v.plate, f.description, f.amount, f.infraction_at, f.authority, t.name AS technician_name,
             f.indication_deadline::text AS indication_deadline, f.payment_due::text AS payment_due, f.senatran_status,
             f.indicated_at, f.paid_at::text AS paid_at
      FROM vehicle_fines f
      JOIN vehicles v ON v.id = f.vehicle_id
      LEFT JOIN technicians t ON t.id = f.technician_id
      WHERE f.organization_id = ${organizationId} AND f.deleted_at IS NULL AND f.senatran_key IS NOT NULL
      ORDER BY f.infraction_at DESC
      LIMIT 200
    `,
    sql`
      SELECT COUNT(*)::int AS total, COUNT(senatran_checked_at)::int AS checked, MAX(senatran_checked_at) AS last_checked
      FROM vehicles WHERE organization_id = ${organizationId} AND deleted_at IS NULL
    `,
  ]);

  const staleBefore = Date.now() - STALE_RUN_MINUTES * 60_000;
  const runs = runRows.map((row) => {
    const run = toRun(row);
    return run.status === 'running' && Date.parse(run.startedAt) < staleBefore ? { ...run, status: 'error' as const, message: 'A busca não terminou.' } : run;
  });
  const certificate = certificates[0];
  const validUntil = certificate?.valid_until ? new Date(certificate.valid_until as string).toISOString() : null;
  return {
    enabled,
    configured: senatranConfigured(),
    certificate: certificate
      ? {
          cnpj: String(certificate.cnpj),
          cnpjLabel: formatCnpj(String(certificate.cnpj)),
          holderName: (certificate.holder_name as string | null) ?? null,
          validUntil,
          state: certificateState(validUntil, new Date()),
          createdAt: new Date(certificate.created_at as string).toISOString(),
        }
      : null,
    runs,
    running: runs.find((run) => run.status === 'running') ?? null,
    vehicles: latest ? { checkedAt: latest.checkedAt, list: matchFleet(latest.vehicles, cars) } : null,
    fines: fineRows.map((row) => ({
      id: String(row.id),
      plate: String(row.plate),
      description: String(row.description),
      amount: Number(row.amount),
      infractionAt: new Date(row.infraction_at as string).toISOString(),
      authority: (row.authority as string | null) ?? null,
      technicianName: (row.technician_name as string | null) ?? null,
      indicationDeadline: (row.indication_deadline as string | null) ?? null,
      paymentDue: (row.payment_due as string | null) ?? null,
      senatranStatus: (row.senatran_status as string | null) ?? null,
      indicatedAt: row.indicated_at ? new Date(row.indicated_at as string).toISOString() : null,
      paidAt: (row.paid_at as string | null) ?? null,
    })),
    cars: {
      total: Number(carStats[0]?.total ?? 0),
      checked: Number(carStats[0]?.checked ?? 0),
      lastCheckedAt: carStats[0]?.last_checked ? new Date(carStats[0].last_checked as string).toISOString() : null,
    },
  };
}
