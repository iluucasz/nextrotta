'use client';

import { useRef, useState } from 'react';
import { CalendarClock, Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MODAL_BODY_CLASS, MODAL_DESCRIPTION_CLASS, MODAL_FOOTER_CLASS, MODAL_HEADER_CLASS, MODAL_TITLE_CLASS, ModalNotice } from '@/components/modal-kit';
import { ATTACHMENT_TYPES, attachmentProblem, PAYMENT_METHODS, remainingOf, type ExpenseEntry } from '@/lib/expenses';
import { formatCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { Field, Figures, fullDate, inputClass, SCHEDULE_BUTTON } from './ui';
import type { ExpensesApi } from './use-expenses';

/**
 * "Agendar": the bill was scheduled at the bank for a day. It turns yellow and leaves the late ones; when the day comes,
 * the person checks the bank and confirms the payment. The receipt of the scheduling can go along.
 */
export function ScheduleDialog({ entry, today, api, onClose, onDone }: { entry: ExpenseEntry; today: string; api: ExpensesApi; onClose: () => void; onDone: (message: string) => void }) {
  const [date, setDate] = useState(() => entry.scheduled_for ?? (entry.due_date >= today ? entry.due_date : today));
  const [method, setMethod] = useState(() => entry.payment_method ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  function pick(chosen: File | null) {
    setError('');
    if (!chosen) return;
    const problem = attachmentProblem({ type: chosen.type, size: chosen.size });
    if (problem) {
      setError(problem);
      return;
    }
    setFile(chosen);
  }

  async function confirm() {
    setError('');
    if (!date) return setError('Informe a data do agendamento.');
    setSaving(true);
    try {
      await api.schedule(entry.id, date, method || null);
      if (file) {
        try {
          await api.attach(entry.id, file, 'schedule');
        } catch (reason) {
          // The scheduling is saved; only the file failed. Say so and keep the window open to try the file again.
          setError(`Agendada, mas o comprovante não foi enviado: ${reason instanceof Error ? reason.message : 'tente de novo pela conta.'}`);
          setSaving(false);
          return;
        }
      }
      onDone(`Agendada para ${fullDate(date)}.`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível agendar.');
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(value) => !value && !saving && onClose()}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className={MODAL_HEADER_CLASS}>
          <DialogTitle className={MODAL_TITLE_CLASS}>{entry.scheduled_for ? 'Mudar agendamento' : 'Agendar pagamento'}</DialogTitle>
          <DialogDescription className={MODAL_DESCRIPTION_CLASS}>
            {entry.description}
            {entry.supplier ? ` · ${entry.supplier}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className={cn(MODAL_BODY_CLASS, 'space-y-5')}>
          {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}

          <Figures
            items={[
              { label: 'Valor', value: formatCurrency(remainingOf(entry)) },
              { label: 'Vencimento', value: fullDate(entry.due_date) },
            ]}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Agendada para"
              help={'O dia em que o banco vai pagar.\n\nA conta fica amarela e sai das atrasadas. Quando o dia chegar, confira no banco e confirme o pagamento.'}
            >
              <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
            </Field>
            <Field label="Forma de pagamento">
              <select value={method} onChange={(event) => setMethod(event.target.value)} className={inputClass}>
                <option value="">Não informar</option>
                {PAYMENT_METHODS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Comprovante do agendamento (opcional)" className="sm:col-span-2" htmlFor="ex-schedule-file">
              <input
                ref={input}
                id="ex-schedule-file"
                type="file"
                accept={ATTACHMENT_TYPES.join(',')}
                className="sr-only"
                onChange={(event) => {
                  pick(event.target.files?.[0] ?? null);
                  event.target.value = '';
                }}
              />
              {file ? (
                <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label="Tirar o arquivo" onClick={() => setFile(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="outline" className="w-full justify-start" onClick={() => input.current?.click()}>
                  <Paperclip className="h-4 w-4" />
                  Escolher PDF ou imagem
                </Button>
              )}
            </Field>
          </div>
        </div>

        <DialogFooter className={cn(MODAL_FOOTER_CLASS, 'flex-col-reverse sm:flex-row sm:justify-end')}>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="button" variant="outline" onClick={confirm} disabled={saving} className={SCHEDULE_BUTTON}>
            <CalendarClock className="h-4 w-4" />
            {saving ? 'Agendando...' : 'Agendar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
