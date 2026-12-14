'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, Plus, Trash2 } from 'lucide-react';
import { COMMISSION_OPTIONS } from '@/components/settings/commission-options';
import { OptionHelpDot } from '@/components/settings/option-help';
import { cn } from '@/lib/utils';
import type { ServiceAwardTier } from '@/lib/organization-settings';
import type { SetupQuestion, ShiftAnswer } from '@/lib/setup-wizard';

const HELP_BY_MODE = new Map(COMMISSION_OPTIONS.map((option) => [option.value as string, option]));

type ComposerProps = {
  question: SetupQuestion;
  /** The answer already given (when going back to it), or what the input starts with. */
  initial: unknown;
  busy?: boolean;
  onSubmit: (value: unknown) => void;
  onBack?: () => void;
};

const fieldClass =
  'h-12 w-full rounded-xl border border-border bg-background px-4 text-base outline-none transition focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 sm:text-[15px]';

function moneyText(value: unknown): string {
  return typeof value === 'number' ? value.toLocaleString('pt-BR', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 }) : '';
}

/** The answer area under the chat: the input that fits the question, and the buttons to answer, skip or go back. */
export function AnswerComposer({ question, initial, busy, onSubmit, onBack }: ComposerProps) {
  switch (question.kind) {
    case 'single':
      return <SingleChoice question={question} initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
    case 'multi':
      return <MultiChoice question={question} initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
    case 'tiers':
      return <TiersInput initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
    case 'shift':
      return <ShiftInput initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
    case 'text':
      return <TextInput question={question} initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
    default:
      return <LineInput question={question} initial={initial} busy={busy} onSubmit={onSubmit} onBack={onBack} />;
  }
}

function Actions({ onBack, children }: { onBack?: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      {onBack ? (
        <button type="button" onClick={onBack} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </button>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function SendButton({ disabled, label = 'Continuar', onClick }: { disabled?: boolean; label?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {label}
    </button>
  );
}

function SkipButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-11 items-center rounded-xl px-4 text-sm font-medium text-muted-foreground transition hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      Pular
    </button>
  );
}

function Chip({ selected, onClick, children, multi, disabled }: { selected: boolean; onClick: () => void; children: ReactNode; multi?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        'sw-chip group relative flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 py-2.5 text-left text-[15px] transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/25 disabled:opacity-60',
        selected ? 'border-primary bg-primary/[0.07] text-foreground' : 'border-border bg-card hover:border-primary/60 hover:bg-primary/[0.03]',
      )}
    >
      {multi ? (
        <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition', selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background')}>
          {selected ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
        </span>
      ) : null}
      {children}
    </button>
  );
}

function SingleChoice({ question, initial, busy, onSubmit, onBack }: ComposerProps) {
  const options = question.options ?? [];
  const many = options.length > 4;
  return (
    <div className="space-y-3">
      {/* Many options: two columns and no subtitle on a phone, so the chat above keeps some room. */}
      <div className={cn('grid gap-2', many ? 'grid-cols-2' : options.length > 2 ? 'sm:grid-cols-2' : 'grid-cols-2')}>
        {options.map((option) => {
          const help = question.id === 'commissionMode' ? HELP_BY_MODE.get(option.value)?.help : undefined;
          return (
            <div key={option.value} className="relative">
              <Chip selected={initial === option.value} disabled={busy} onClick={() => onSubmit(option.value)}>
                <span className={cn('min-w-0 flex-1', help && 'pr-6')}>
                  <span className="block font-medium leading-tight">{option.label}</span>
                  {option.hint ? <span className={cn('mt-0.5 text-[13px] leading-tight text-muted-foreground', many ? 'hidden sm:block' : 'block')}>{option.hint}</span> : null}
                </span>
              </Chip>
              {help ? (
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 sm:right-3">
                  <OptionHelpDot title={option.label} help={help} />
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      <Actions onBack={onBack} />
    </div>
  );
}

function MultiChoice({ question, initial, busy, onSubmit, onBack }: ComposerProps) {
  const [selected, setSelected] = useState<string[]>(Array.isArray(initial) ? (initial as string[]) : []);
  const [custom, setCustom] = useState('');
  const known = new Set((question.options ?? []).map((option) => option.value));
  const extras = selected.filter((item) => !known.has(item));
  const toggle = (value: string) => setSelected((current) => (current.includes(value) ? current.filter((item) => item !== value) : [...current, value]));
  const addCustom = () => {
    const value = custom.trim();
    if (!value) return;
    setSelected((current) => (current.some((item) => item.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR')) ? current : [...current, value]));
    setCustom('');
  };

  return (
    <div className="space-y-3">
      <div className={cn('grid gap-2', (question.options?.length ?? 0) > 3 ? 'grid-cols-2 sm:grid-cols-3' : 'sm:grid-cols-3')}>
        {(question.options ?? []).map((option) => (
          <Chip key={option.value} multi selected={selected.includes(option.value)} onClick={() => toggle(option.value)}>
            <span className="min-w-0 flex-1 font-medium leading-tight">{option.label}</span>
          </Chip>
        ))}
        {extras.map((item) => (
          <Chip key={item} multi selected onClick={() => toggle(item)}>
            <span className="min-w-0 flex-1 truncate font-medium leading-tight">{item}</span>
          </Chip>
        ))}
      </div>
      {question.allowCustom ? (
        <div className="flex gap-2">
          <input
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addCustom();
              }
            }}
            maxLength={80}
            placeholder="Outro tipo de serviço"
            aria-label="Outro tipo de serviço"
            className={fieldClass}
          />
          <button type="button" onClick={addCustom} disabled={!custom.trim()} aria-label="Acrescentar" className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground transition hover:border-primary disabled:opacity-40">
            <Plus className="h-5 w-5" />
          </button>
        </div>
      ) : null}
      <Actions onBack={onBack}>
        <SendButton disabled={!selected.length || busy} onClick={() => onSubmit(selected)} />
      </Actions>
    </div>
  );
}

/** Money, percentage, whole numbers, cut days, a time or a phone: one line and Enter. */
function LineInput({ question, initial, busy, onSubmit, onBack }: ComposerProps) {
  const start =
    question.kind === 'money'
      ? moneyText(initial)
      : question.kind === 'days' && Array.isArray(initial)
        ? (initial as number[]).join(', ')
        : initial === undefined || initial === null
          ? ''
          : String(initial).replace('.', question.kind === 'percent' ? ',' : '.');
  const [value, setValue] = useState(start);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // On a phone the keyboard would cover the chat at every question; there the person taps the field.
    if (window.matchMedia('(min-width: 640px)').matches) ref.current?.focus();
  }, []);

  const prefix = question.kind === 'money' ? 'R$' : null;
  const suffix = question.kind === 'percent' ? '%' : question.unit ?? null;
  const send = () => onSubmit(question.kind === 'phone' ? value : value.trim());
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && value.trim()) {
      event.preventDefault();
      send();
    }
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        {prefix ? <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-medium text-muted-foreground">{prefix}</span> : null}
        <input
          ref={ref}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          type={question.kind === 'time' ? 'time' : question.kind === 'phone' ? 'tel' : 'text'}
          inputMode={question.kind === 'money' || question.kind === 'percent' ? 'decimal' : question.kind === 'number' || question.kind === 'days' ? 'numeric' : undefined}
          placeholder={question.placeholder ?? (question.kind === 'money' ? '0,00' : '')}
          aria-label={question.label}
          className={cn(fieldClass, prefix && 'pl-12', suffix && 'pr-12', question.kind === 'time' && 'max-w-[11rem]')}
        />
        {suffix ? <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[15px] font-medium text-muted-foreground">{suffix}</span> : null}
      </div>
      <Actions onBack={onBack}>
        {question.optional ? <SkipButton onClick={() => onSubmit('')} /> : null}
        <SendButton disabled={!value.trim() || busy} onClick={send} />
      </Actions>
    </div>
  );
}

function TextInput({ question, initial, busy, onSubmit, onBack }: ComposerProps) {
  const [value, setValue] = useState(typeof initial === 'string' ? initial : '');
  return (
    <div className="space-y-3">
      <textarea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        maxLength={2000}
        rows={4}
        placeholder={question.placeholder}
        aria-label={question.label}
        className="w-full resize-none rounded-xl border border-border bg-background px-4 py-3 text-base leading-relaxed outline-none transition focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 sm:text-[15px]"
      />
      <Actions onBack={onBack}>
        {question.optional ? <SkipButton onClick={() => onSubmit('')} /> : null}
        <SendButton disabled={!value.trim() || busy} onClick={() => onSubmit(value.trim())} />
      </Actions>
    </div>
  );
}

function ShiftInput({ initial, busy, onSubmit, onBack }: Omit<ComposerProps, 'question'>) {
  const start = (initial as ShiftAnswer | undefined) ?? { start: '08:00', end: '18:00' };
  const [shift, setShift] = useState<ShiftAnswer>(start);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <label className="min-w-0 flex-1">
          <span className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Começa</span>
          <input type="time" value={shift.start} onChange={(event) => setShift({ ...shift, start: event.target.value })} className={fieldClass} />
        </label>
        <label className="min-w-0 flex-1">
          <span className="mb-1.5 block text-[13px] font-medium text-muted-foreground">Termina</span>
          <input type="time" value={shift.end} onChange={(event) => setShift({ ...shift, end: event.target.value })} className={fieldClass} />
        </label>
      </div>
      <Actions onBack={onBack}>
        <SendButton disabled={!shift.start || !shift.end || busy} onClick={() => onSubmit(shift)} />
      </Actions>
    </div>
  );
}

type TierRow = { minServices: string; amount: string };

function TiersInput({ initial, busy, onSubmit, onBack }: Omit<ComposerProps, 'question'>) {
  const start: TierRow[] = Array.isArray(initial) && initial.length
    ? (initial as ServiceAwardTier[]).map((tier) => ({ minServices: String(tier.minServices), amount: moneyText(tier.amount) }))
    : [{ minServices: '', amount: '' }];
  const [rows, setRows] = useState<TierRow[]>(start);
  const update = (index: number, key: keyof TierRow, value: string) => setRows((current) => current.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  const filled = rows.filter((row) => row.minServices.trim() || row.amount.trim());

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="grid grid-cols-[1fr_1fr_2.75rem] gap-2 px-1 text-[13px] font-medium text-muted-foreground">
          <span>A partir de (OS)</span>
          <span>Prêmio</span>
          <span />
        </div>
        {rows.map((row, index) => (
          <div key={index} className="grid grid-cols-[1fr_1fr_2.75rem] gap-2">
            <input value={row.minServices} onChange={(event) => update(index, 'minServices', event.target.value)} inputMode="numeric" placeholder="40" aria-label={`Faixa ${index + 1}: quantidade de OS`} className={fieldClass} />
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-medium text-muted-foreground">R$</span>
              <input value={row.amount} onChange={(event) => update(index, 'amount', event.target.value)} inputMode="decimal" placeholder="200" aria-label={`Faixa ${index + 1}: valor do prêmio`} className={cn(fieldClass, 'pl-12')} />
            </div>
            <button
              type="button"
              onClick={() => setRows((current) => (current.length > 1 ? current.filter((_, i) => i !== index) : [{ minServices: '', amount: '' }]))}
              aria-label={`Tirar a faixa ${index + 1}`}
              className="inline-flex h-12 w-11 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-secondary hover:text-foreground"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        {rows.length < 20 ? (
          <button type="button" onClick={() => setRows((current) => [...current, { minServices: '', amount: '' }])} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-primary hover:underline">
            <Plus className="h-4 w-4" />
            Outra faixa
          </button>
        ) : null}
      </div>
      <Actions onBack={onBack}>
        <SendButton disabled={!filled.length || busy} onClick={() => onSubmit(filled)} />
      </Actions>
    </div>
  );
}
