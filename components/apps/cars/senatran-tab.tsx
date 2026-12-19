'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Landmark, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Panel } from '@/components/management-ui';
import { MODAL_BODY_CLASS, MODAL_DESCRIPTION_CLASS, MODAL_FOOTER_CLASS, MODAL_HEADER_CLASS, MODAL_TITLE_CLASS, ModalNotice } from '@/components/modal-kit';
import { cn } from '@/lib/utils';
import { formatPlate } from '@/lib/vehicles/rules';
import { FLEET_MATCH_LABELS, senatranHero, statusLabel } from '@/lib/vehicles/senatran-rules';
import type { SenatranFine, SenatranRun, SenatranState } from '@/lib/vehicles/senatran';
import { RUN_STATUS_LABEL, shortDateTime } from '@/lib/vehicles/status';
import { brDate, brDateTime, brDay, call, money } from './call';
import { FIELD, Field } from './kit';

const TONE_ICON = { neutral: Landmark, success: CheckCircle2, warning: AlertTriangle, danger: AlertTriangle } as const;

type Boleto = { barcode: string | null; amount: number | null; amountToPay: number | null; due: string | null; discounted: boolean };

/** The A1 certificate: what is on file, or the form that sends one. */
function CertificatePanel({ state, onChanged }: { state: SenatranState; onChanged: () => Promise<void> }) {
  const certificate = state.certificate;
  const [editing, setEditing] = useState(!certificate);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setEditing(!certificate), [certificate]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!file) return setError('Escolha o arquivo do certificado (.pfx ou .p12).');
    if (!consent) return setError('Confirme a autorização para usar o certificado.');
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('password', password);
      form.set('cnpj', cnpj);
      form.set('consent', 'true');
      const response = await fetch('/api/vehicles/senatran/certificate', { method: 'POST', body: form });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Não foi possível enviar o certificado.');
      setFile(null);
      setPassword('');
      setCnpj('');
      setConsent(false);
      if (fileRef.current) fileRef.current.value = '';
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível enviar o certificado.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await call('/api/vehicles/senatran/certificate', { method: 'DELETE' });
      setConfirmRemove(false);
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível remover.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Certificado digital"
      help="Use o certificado A1 da empresa (arquivo .pfx ou .p12, o mesmo que entra no portal da Senatran). Ele fica guardado cifrado e só é usado para consultar, na Senatran, os carros e as multas da empresa. O certificado A3 (cartão ou token) não funciona aqui."
    >
      {certificate && !editing ? (
        <>
          <dl className="cr-kv">
            <div>
              <dt>Empresa</dt>
              <dd>{certificate.holderName ?? '—'}</dd>
            </div>
            <div>
              <dt>CNPJ</dt>
              <dd>{certificate.cnpjLabel}</dd>
            </div>
            <div>
              <dt>Vence em</dt>
              <dd className={certificate.state === 'expired' || certificate.state === 'soon' ? 'is-bad' : undefined}>
                {certificate.validUntil ? brDay(certificate.validUntil) : 'não informado'}
              </dd>
            </div>
            <div>
              <dt>Enviado em</dt>
              <dd>{brDay(certificate.createdAt)}</dd>
            </div>
          </dl>
          {confirmRemove ? (
            <ModalNotice tone="warning">
              Remover o certificado? As buscas na Senatran param até você enviar outro.
              <span className="cr-confirm">
                <button type="button" className="mg-button" disabled={busy} onClick={() => setConfirmRemove(false)}>
                  Voltar
                </button>
                <button type="button" className="mg-button mg-button-dark" disabled={busy} onClick={() => void remove()}>
                  Remover
                </button>
              </span>
            </ModalNotice>
          ) : (
            <div className="cr-sn-actions">
              <button type="button" className="mg-button" onClick={() => setEditing(true)}>
                Trocar certificado
              </button>
              <button type="button" className="mg-button cr-remove" onClick={() => setConfirmRemove(true)}>
                Remover
              </button>
            </div>
          )}
        </>
      ) : (
        <form className="cr-sn-form" onSubmit={(event) => void send(event)}>
          <Field label="Arquivo do certificado A1">
            <input
              ref={fileRef}
              className={cn(FIELD, 'cr-sn-file')}
              type="file"
              accept=".pfx,.p12,application/x-pkcs12"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </Field>
          <Field label="Senha do certificado">
            <input className={FIELD} type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          <Field label="CNPJ dos carros (se o certificado for de pessoa)">
            <input className={FIELD} inputMode="numeric" placeholder="Lido do certificado" value={cnpj} onChange={(event) => setCnpj(event.target.value)} />
          </Field>
          <label className="cr-sn-consent">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <span>Autorizo o NextRotta a usar este certificado só para consultar os carros e as multas da empresa na Senatran.</span>
          </label>
          {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
          <div className="cr-sn-actions">
            {certificate ? (
              <button type="button" className="mg-button" disabled={busy} onClick={() => setEditing(false)}>
                Cancelar
              </button>
            ) : null}
            <button type="submit" className="mg-button mg-button-dark" disabled={busy || !state.configured}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : null} Enviar certificado
            </button>
          </div>
        </form>
      )}
      {error && certificate && !editing ? <ModalNotice tone="error">{error}</ModalNotice> : null}
    </Panel>
  );
}

/** The boleto of one fine: asked on the Senatran when the window opens (it can take a minute). */
function BoletoDialog({ fine, onClose }: { fine: SenatranFine; onClose: () => void }) {
  const [boleto, setBoleto] = useState<Boleto | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    call<Boleto>('/api/vehicles/senatran/boleto', { method: 'POST', body: JSON.stringify({ fineId: fine.id }) })
      .then((data) => alive && setBoleto(data))
      .catch((failure) => alive && setError(failure instanceof Error ? failure.message : 'Não foi possível gerar o boleto.'));
    return () => {
      alive = false;
    };
  }, [fine.id]);

  async function copy() {
    if (!boleto?.barcode) return;
    await navigator.clipboard.writeText(boleto.barcode).catch(() => undefined);
    setCopied(true);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className={MODAL_HEADER_CLASS}>
          <DialogTitle className={MODAL_TITLE_CLASS}>Boleto da multa</DialogTitle>
          <DialogDescription className={MODAL_DESCRIPTION_CLASS}>
            {formatPlate(fine.plate)} · {fine.description}
          </DialogDescription>
        </DialogHeader>
        <div className={MODAL_BODY_CLASS}>
          {error ? (
            <ModalNotice tone="error">{error}</ModalNotice>
          ) : !boleto ? (
            <p className="cr-muted cr-sn-wait">
              <Loader2 size={16} className="animate-spin" /> Gerando o boleto na Senatran. Pode levar até um minuto.
            </p>
          ) : (
            <>
              <dl className="cr-kv">
                <div>
                  <dt>Valor da multa</dt>
                  <dd>{boleto.amount === null ? '—' : money(boleto.amount)}</dd>
                </div>
                <div>
                  <dt>A pagar</dt>
                  <dd>
                    {boleto.amountToPay === null ? '—' : money(boleto.amountToPay)}
                    {boleto.discounted ? <span className="cr-auto-tag">com desconto</span> : null}
                  </dd>
                </div>
                <div>
                  <dt>Vence em</dt>
                  <dd>{brDate(boleto.due)}</dd>
                </div>
              </dl>
              {boleto.barcode ? (
                <div className="cr-sn-barcode">
                  <code>{boleto.barcode}</code>
                  <button type="button" className="mg-button" onClick={() => void copy()}>
                    <Copy size={15} /> {copied ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              ) : (
                <p className="cr-muted">A Senatran não devolveu a linha para pagar.</p>
              )}
            </>
          )}
        </div>
        <DialogFooter className={MODAL_FOOTER_CLASS}>
          <button type="button" className="mg-button" onClick={onClose}>
            Fechar
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const KIND_LABEL = { vehicles: 'Carros', fines: 'Multas' } as const;

function runLine(run: SenatranRun): string {
  if (run.status === 'running') return 'buscando…';
  if (run.kind === 'vehicles') return run.found === 1 ? '1 carro' : `${run.found} carros`;
  const news = run.created === 1 ? '1 nova' : `${run.created} novas`;
  return `${run.cars} ${run.cars === 1 ? 'carro' : 'carros'} · ${run.found} ${run.found === 1 ? 'multa' : 'multas'}, ${news}`;
}

/** Carros → Senatran: the certificate, the cars of the CNPJ and the fines of every agency, with the deadline to name the driver. */
export function SenatranTab({ onChanged, onOpenFine }: { onChanged: () => Promise<void>; onOpenFine: (fineId: string) => void }) {
  const [state, setState] = useState<SenatranState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [boletoFine, setBoletoFine] = useState<SenatranFine | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      setState(await call<SenatranState>('/api/vehicles/senatran'));
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível carregar a Senatran.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // A search runs in the background: ask again every few seconds, and refresh the whole screen when it ends (new fines, new cars).
  const running = state?.running ?? null;
  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      const timer = setInterval(() => void load(), 4000);
      return () => clearInterval(timer);
    }
    if (wasRunning.current) {
      wasRunning.current = false;
      void onChanged();
    }
  }, [running, load, onChanged]);

  async function start(kind: 'vehicles' | 'fines') {
    setBusy(kind);
    setNote(null);
    try {
      await call(`/api/vehicles/senatran/${kind}`, { method: 'POST' });
      await load();
    } catch (failure) {
      setNote({ tone: 'error', text: failure instanceof Error ? failure.message : 'Não foi possível começar a busca.' });
    } finally {
      setBusy(null);
    }
  }

  async function importCars() {
    setBusy('import');
    setNote(null);
    try {
      const result = await call<{ created: number; completed: number }>('/api/vehicles/senatran/vehicles/import', { method: 'POST', body: JSON.stringify({}) });
      setConfirmImport(false);
      const parts = [
        result.created ? `${result.created} ${result.created === 1 ? 'carro adicionado' : 'carros adicionados'}` : '',
        result.completed ? `${result.completed} ${result.completed === 1 ? 'Renavam preenchido' : 'Renavams preenchidos'}` : '',
      ].filter(Boolean);
      setNote({ tone: 'success', text: parts.length ? `${parts.join(' e ')} em Carros.` : 'Nada para trazer: Carros já está igual à Senatran.' });
      await Promise.all([load(), onChanged()]);
    } catch (failure) {
      setNote({ tone: 'error', text: failure instanceof Error ? failure.message : 'Não foi possível trazer os carros.' });
    } finally {
      setBusy(null);
    }
  }

  if (!state) return error ? <ModalNotice tone="error">{error}</ModalNotice> : <p className="cr-muted">Carregando…</p>;

  const lastFines = state.runs.find((run) => run.kind === 'fines') ?? null;
  const hero = senatranHero({
    configured: state.configured,
    certificate: state.certificate,
    running: running?.kind ?? null,
    lastFines,
    cars: state.cars,
  });
  const HeroIcon = TONE_ICON[hero.tone];
  const canSearch = state.configured && Boolean(state.certificate) && state.certificate?.state !== 'expired' && !running;
  const toBring = state.vehicles?.list.filter((item) => item.fleet === 'missing' || item.fleet === 'renavam_missing') ?? [];

  return (
    <>
      <section className={cn('cr-hero', hero.tone)} aria-live="polite">
        <span className="cr-hero-icon" aria-hidden="true">
          {running ? <Loader2 size={26} className="animate-spin" /> : <HeroIcon size={26} />}
        </span>
        <div className="cr-hero-text">
          <h2>{hero.headline}</h2>
          <p>{hero.detail}</p>
        </div>
      </section>

      {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
      {note ? <ModalNotice tone={note.tone}>{note.text}</ModalNotice> : null}

      <div className="cr-layout">
        <div className="cr-sn-main">
          <Panel
            title="Multas da Senatran"
            help="A busca olha os últimos 12 meses de cada carro em Carros e traz as multas de todos os órgãos (Detran, prefeitura, rodovias), já com o prazo para indicar o condutor. As novas entram em Multas com quem estava com o carro. A indicação do condutor e o pagamento continuam sendo feitos no portal da Senatran."
            badge={
              <button type="button" className="mg-button mg-button-dark" disabled={!canSearch || busy !== null} onClick={() => void start('fines')}>
                {busy === 'fines' || running?.kind === 'fines' ? <Loader2 size={16} className="animate-spin" /> : null} Buscar multas
              </button>
            }
          >
            {state.fines.length === 0 ? (
              <p className="cr-empty-line">{lastFines ? 'Nenhuma multa encontrada na Senatran.' : 'Nenhuma busca de multas ainda.'}</p>
            ) : (
              <div className="cr-table-wrap">
                <table className="cr-table cr-sn-fines">
                  <thead>
                    <tr>
                      <th>Carro</th>
                      <th>Infração</th>
                      <th>Valor</th>
                      <th>Prazo p/ indicar</th>
                      <th aria-label="Boleto" />
                    </tr>
                  </thead>
                  <tbody>
                    {state.fines.map((fine) => (
                      <tr key={fine.id} className="cr-row-click" onClick={() => onOpenFine(fine.id)}>
                        <td>
                          <span className="cr-plate">{formatPlate(fine.plate)}</span>
                          {fine.technicianName ? <div className="cr-muted">{fine.technicianName}</div> : null}
                        </td>
                        <td>
                          <div className="cr-fine-what">{fine.description}</div>
                          <div className="cr-muted">
                            {brDateTime(fine.infractionAt)}
                            {fine.authority ? ` · ${fine.authority}` : ''}
                          </div>
                        </td>
                        <td className="cr-num">
                          {money(fine.amount)}
                          <div className="cr-muted">{fine.paidAt ? 'Paga' : statusLabel(fine.senatranStatus)}</div>
                        </td>
                        <td className="cr-nowrap">{fine.indicatedAt ? <span className="cr-muted">indicado</span> : brDate(fine.indicationDeadline)}</td>
                        <td onClick={(event) => event.stopPropagation()}>
                          {fine.paidAt ? null : (
                            <button type="button" className="mg-button" disabled={!canSearch} onClick={() => setBoletoFine(fine)}>
                              Boleto
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Carros na Senatran"
            help="Os carros que a Senatran mostra para o CNPJ do certificado. Os que faltam em Carros, ou estão lá sem Renavam, podem ser trazidos de uma vez. Depois é só dizer com qual técnico cada um está."
            badge={
              <button type="button" className="mg-button" disabled={!canSearch || busy !== null} onClick={() => void start('vehicles')}>
                {busy === 'vehicles' || running?.kind === 'vehicles' ? <Loader2 size={16} className="animate-spin" /> : null} Buscar carros
              </button>
            }
          >
            {!state.vehicles ? (
              <p className="cr-empty-line">Nenhuma busca de carros ainda.</p>
            ) : state.vehicles.list.length === 0 ? (
              <p className="cr-empty-line">A Senatran não mostrou carros para este CNPJ.</p>
            ) : (
              <>
                <p className="cr-muted cr-sn-when">Busca de {brDateTime(state.vehicles.checkedAt)}</p>
                <div className="cr-table-wrap">
                  <table className="cr-table cr-sn-cars">
                    <thead>
                      <tr>
                        <th>Placa</th>
                        <th>Carro</th>
                        <th>Em Carros</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.vehicles.list.map((item) => (
                        <tr key={item.plate}>
                          <td>
                            <span className="cr-plate">{formatPlate(item.plate)}</span>
                          </td>
                          <td>
                            {item.label || <span className="cr-muted">—</span>}
                            <div className="cr-muted">Renavam {item.renavam ?? 'não informado'}</div>
                          </td>
                          <td>
                            <span className={`cr-sn-match is-${item.fleet}`}>{FLEET_MATCH_LABELS[item.fleet]}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {toBring.length ? (
                  confirmImport ? (
                    <ModalNotice tone="warning">
                      Trazer {toBring.length} {toBring.length === 1 ? 'carro' : 'carros'} para Carros? Os que faltam entram no pátio, sem técnico; os que estão sem Renavam ganham o da Senatran.
                      <span className="cr-confirm">
                        <button type="button" className="mg-button" disabled={busy !== null} onClick={() => setConfirmImport(false)}>
                          Voltar
                        </button>
                        <button type="button" className="mg-button mg-button-dark" disabled={busy !== null} onClick={() => void importCars()}>
                          Trazer
                        </button>
                      </span>
                    </ModalNotice>
                  ) : (
                    <div className="cr-sn-actions">
                      <button type="button" className="mg-button mg-button-dark" onClick={() => setConfirmImport(true)}>
                        Trazer {toBring.length} para Carros
                      </button>
                    </div>
                  )
                ) : null}
              </>
            )}
          </Panel>
        </div>

        <div className="cr-side">
          <CertificatePanel state={state} onChanged={load} />
          <Panel title="Buscas" help="Cada busca feita na Senatran, a mais recente primeiro. Uma busca que não alcança todos os carros continua de onde parou na próxima.">
            {state.runs.length === 0 ? (
              <p className="cr-empty-line">Nenhuma busca ainda.</p>
            ) : (
              <ul className="cr-sn-runs">
                {state.runs.map((run) => (
                  <li key={run.id}>
                    <div className="cr-sn-run-head">
                      <strong>{KIND_LABEL[run.kind]}</strong>
                      <span className="cr-muted">{shortDateTime(run.startedAt)}</span>
                      <span className={`cr-run-status is-${run.status}`}>{RUN_STATUS_LABEL[run.status]}</span>
                    </div>
                    <div className="cr-muted cr-run-message">{runLine(run)}</div>
                    {run.message ? <div className="cr-muted cr-run-message">{run.message}</div> : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {boletoFine ? <BoletoDialog fine={boletoFine} onClose={() => setBoletoFine(null)} /> : null}
    </>
  );
}
