// The Senatran tab without the database: the certificate's holder and validity, the search window, and the reading of the provider's
// answers (Infosimples, `senatran/*`). Field names come from the provider's documentation (19/12/2026); a real certificate is the proof.
// Relative imports only.
import { parseProviderDate } from './fines-provider';
import { addDaysToKey, parseAmount } from './fines-rules';
import { isValidRenavam, normalizePlate, normalizeRenavam } from './rules';

const text = (value: unknown): string => String(value ?? '').trim();
const textOrNull = (value: unknown): string | null => text(value) || null;
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
export const onlyDigits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

// ------------------------------------------------------------------------------------------------------------------ certificate

/** A CNPJ with its two check digits right. */
export function isValidCnpj(input: unknown): boolean {
  const cnpj = onlyDigits(input);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (size: number) => {
    const weights = size === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((total, weight, index) => total + Number(cnpj[index]) * weight, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(cnpj[12]) && digit(13) === Number(cnpj[13]);
}

export const formatCnpj = (cnpj: string) =>
  cnpj.length === 14 ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}` : cnpj;

/**
 * Who an ICP-Brasil certificate belongs to, from its subject. The CN of an e-CNPJ is "RAZÃO SOCIAL:12345678000195", the one of an e-CPF
 * "NOME:12345678901". `subject` is the multi-line text Node gives (one "KEY=value" per line) or just the CN.
 */
export function certificateHolder(subject: string): { name: string | null; cnpj: string | null; cpf: string | null } {
  const cnLine = subject.split(/\r?\n/).find((line) => line.startsWith('CN=')) ?? subject;
  const cn = cnLine.replace(/^CN=/, '').trim();
  const match = /^(.*?):(\d{11}|\d{14})$/.exec(cn);
  if (!match) return { name: cn || null, cnpj: null, cpf: null };
  const digits = match[2];
  return { name: match[1].trim() || null, cnpj: digits.length === 14 ? digits : null, cpf: digits.length === 11 ? digits : null };
}

export const CERTIFICATE_WARNING_DAYS = 30;
export type CertificateState = 'ok' | 'soon' | 'expired' | 'unknown';

/** Valid, close to expiring (30 days), expired, or unknown (the file did not say). */
export function certificateState(validUntil: string | null, now: Date): CertificateState {
  if (!validUntil) return 'unknown';
  const time = Date.parse(validUntil);
  if (Number.isNaN(time)) return 'unknown';
  if (time <= now.getTime()) return 'expired';
  return time - now.getTime() <= CERTIFICATE_WARNING_DAYS * 86_400_000 ? 'soon' : 'ok';
}

// ---------------------------------------------------------------------------------------------------------------------- answers

/** The provider looks fines up in a window of at most 12 months: the last 12 months up to today. */
export function lookupWindow(today: string): { start: string; end: string } {
  return { start: addDaysToKey(today, -364), end: today };
}

/** The auto de infração for comparing: upper case, letters and digits only ("E 123.456-7" = "E1234567"). */
export const normalizeAit = (value: unknown) =>
  String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

function amount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value * 100) / 100;
  return parseAmount(value);
}

/** A date the provider gave -> "YYYY-MM-DD" in Brasília; null when unreadable. */
export function dateKey(value: unknown): string | null {
  const moment = parseProviderDate(value);
  return moment ? new Date(Date.parse(moment) - 3 * 3_600_000).toISOString().slice(0, 10) : null;
}

/** "FIAT/FIORINO ENDURANCE" -> brand FIAT, model FIORINO ENDURANCE; without a slash, it is all model. */
export function splitBrandModel(value: unknown): { brand: string | null; model: string | null } {
  const raw = text(value);
  if (!raw) return { brand: null, model: null };
  const slash = raw.indexOf('/');
  if (slash <= 0) return { brand: null, model: raw };
  return { brand: raw.slice(0, slash).trim() || null, model: raw.slice(slash + 1).trim() || null };
}

export type SenatranVehicle = { plate: string; renavam: string | null; brand: string | null; model: string | null; label: string };

/** `senatran/meus-veiculos-posse`: one page of the cars the CNPJ holds. */
export function parseVehiclesPage(data: Record<string, unknown>): { page: number; totalPages: number; vehicles: SenatranVehicle[] } {
  const vehicles = list(data.veiculos).flatMap((row) => {
    const plate = normalizePlate(row.placa);
    if (!plate) return [];
    const renavam = normalizeRenavam(row.renavam).padStart(11, '0');
    const label = text(row.marca_modelo);
    return [{ plate, renavam: isValidRenavam(renavam) ? renavam : null, ...splitBrandModel(label), label }];
  });
  const page = Number(text(data.pagina)) || 1;
  const totalPages = Number(text(data.total_paginas)) || 1;
  return { page, totalPages, vehicles };
}

export type SenatranInfraction = {
  ait: string;
  /** The Senatran's key for the infraction: the PDF and the boleto are asked with it. */
  key: string | null;
  plate: string;
  description: string;
  amount: number | null;
  due: string | null;
  status: string | null;
};

/** `senatran/infracoes`: the fines of one car in the window. */
export function parseInfractions(data: Record<string, unknown>): SenatranInfraction[] {
  return list(data.infracoes).flatMap((row) => {
    const ait = normalizeAit(row.auto_infracao);
    if (!ait) return [];
    return [
      {
        ait,
        key: textOrNull(row.chave_infracao),
        plate: normalizePlate(row.placa),
        description: text(row.descricao) || 'Infração de trânsito',
        amount: amount(row.valor_total),
        due: dateKey(row.data_vencimento),
        status: textOrNull(row.situacao),
      },
    ];
  });
}

export type SenatranDetail = {
  authority: string | null;
  notifiedOn: string | null;
  defenseDeadline: string | null;
  indicationDeadline: string | null;
  infractionAt: string | null;
  location: string | null;
  description: string | null;
  amount: number | null;
};

/** `senatran/download-infracao`: the notification itself (when it was sent, the deadline to name the driver, where and when). */
export function parseDetail(data: Record<string, unknown>): SenatranDetail {
  const notice = object(data.autuacao);
  const infraction = object(data.infracao);
  const place = object(data.local_data_hora);
  const moment = [text(place.data_infracao), text(place.hora_infracao)].filter(Boolean).join(' ');
  const where = [textOrNull(place.local_infracao), [textOrNull(place.municipio), textOrNull(place.uf)].filter(Boolean).join('/') || null].filter(Boolean).join(' - ');
  return {
    authority: textOrNull(notice.orgao_autuador),
    notifiedOn: dateKey(notice.data_notificacao),
    defenseDeadline: dateKey(notice.data_limite_defesa),
    indicationDeadline: dateKey(notice.data_limite_indicacao_infrator),
    infractionAt: parseProviderDate(moment),
    location: where || null,
    description: textOrNull(infraction.descricao),
    amount: amount(infraction.valor_multa),
  };
}

export type SenatranBoleto = { barcode: string | null; amount: number | null; amountToPay: number | null; due: string | null };

/** `senatran/boleto-infracao`: the line to pay and the value (with the 40% off when the fine allows it). */
export function parseBoleto(data: Record<string, unknown>): SenatranBoleto {
  return {
    barcode: textOrNull(data.codigo_barras),
    amount: amount(data.normalizado_valor) ?? amount(data.valor),
    amountToPay: amount(data.normalizado_valor_a_pagar) ?? amount(data.valor_a_pagar),
    due: dateKey(data.vencimento_data),
  };
}

const STATUS_LABELS: Record<string, string> = {
  NAO_PAGAS_A_VENCER: 'A vencer',
  NAO_PAGAS_VENCIDAS: 'Vencida',
  PAGAS: 'Paga',
};

/** The Senatran's situation in words: the known ones by name, the rest made readable ("EM_RECURSO" -> "Em recurso"). */
export function statusLabel(status: string | null): string {
  if (!status) return '—';
  const known = STATUS_LABELS[status.toUpperCase()];
  if (known) return known;
  const words = status.replace(/_/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type FleetCar = { id: string; plate: string; renavam: string | null };
export type VehicleMatch = SenatranVehicle & {
  /** missing: not in Carros; present: same car; renavam_missing: in Carros without a Renavam; renavam_differs: another Renavam typed. */
  fleet: 'missing' | 'present' | 'renavam_missing' | 'renavam_differs';
  carId: string | null;
};

/** Each car of the Senatran against the company's list in Carros, by plate. */
export function matchFleet(vehicles: SenatranVehicle[], cars: FleetCar[]): VehicleMatch[] {
  const byPlate = new Map(cars.map((car) => [normalizePlate(car.plate), car]));
  return vehicles
    .map((vehicle): VehicleMatch => {
      const car = byPlate.get(vehicle.plate);
      if (!car) return { ...vehicle, fleet: 'missing', carId: null };
      if (!car.renavam && vehicle.renavam) return { ...vehicle, fleet: 'renavam_missing', carId: car.id };
      if (car.renavam && vehicle.renavam && normalizeRenavam(car.renavam).padStart(11, '0') !== vehicle.renavam) {
        return { ...vehicle, fleet: 'renavam_differs', carId: car.id };
      }
      return { ...vehicle, fleet: 'present', carId: car.id };
    })
    .sort((a, b) => a.plate.localeCompare(b.plate));
}

// ---------------------------------------------------------------------------------------------------------------------- screen

const shortDay = (iso: string) => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10).split('-').reverse().join('/');

export type SenatranHero = { tone: 'neutral' | 'success' | 'warning' | 'danger'; headline: string; detail: string };

/** The sentence at the top of the Senatran tab: what is missing, or how the last search went. */
export function senatranHero(input: {
  configured: boolean;
  certificate: { state: CertificateState; validUntil: string | null } | null;
  running: 'vehicles' | 'fines' | null;
  lastFines: { startedAt: string; status: 'running' | 'ok' | 'partial' | 'error'; created: number } | null;
  cars: { total: number; checked: number };
}): SenatranHero {
  if (!input.configured) return { tone: 'neutral', headline: 'A consulta pela Senatran ainda não está pronta', detail: 'O NextRotta está terminando a configuração.' };
  if (!input.certificate) return { tone: 'neutral', headline: 'Envie o certificado digital da empresa', detail: 'Com ele o sistema busca os carros e as multas na Senatran.' };
  if (input.certificate.state === 'expired') return { tone: 'danger', headline: 'O certificado digital venceu', detail: 'Envie o certificado novo para voltar a buscar.' };
  if (input.running) {
    return { tone: 'neutral', headline: input.running === 'fines' ? 'Buscando as multas na Senatran…' : 'Buscando os carros na Senatran…', detail: 'Pode levar alguns minutos. A tela atualiza sozinha.' };
  }
  const expiring = input.certificate.state === 'soon' && input.certificate.validUntil ? `O certificado vence em ${shortDay(input.certificate.validUntil)}.` : '';
  if (!input.lastFines) {
    return { tone: expiring ? 'warning' : 'neutral', headline: 'Certificado pronto', detail: [expiring, 'Busque as multas dos carros.'].filter(Boolean).join(' ') };
  }
  const when = `Última busca em ${shortDay(input.lastFines.startedAt)}`;
  const coverage = input.cars.total ? `${input.cars.checked} de ${input.cars.total} ${input.cars.total === 1 ? 'carro consultado' : 'carros consultados'}.` : '';
  if (input.lastFines.status === 'error') return { tone: 'danger', headline: 'A última busca falhou', detail: [when, expiring].filter(Boolean).join('. ') };
  const news = input.lastFines.created === 0 ? 'nenhuma multa nova' : input.lastFines.created === 1 ? '1 multa nova' : `${input.lastFines.created} multas novas`;
  return {
    tone: expiring || input.lastFines.status === 'partial' ? 'warning' : 'success',
    headline: `${when}: ${news}`,
    detail: [coverage, expiring].filter(Boolean).join(' ') || 'Tudo consultado.',
  };
}

export const FLEET_MATCH_LABELS: Record<VehicleMatch['fleet'], string> = {
  missing: 'Falta em Carros',
  present: 'Em Carros',
  renavam_missing: 'Sem Renavam',
  renavam_differs: 'Renavam diferente',
};
