'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { HelpDot, MODAL_BODY_CLASS, MODAL_DESCRIPTION_CLASS, MODAL_FOOTER_CLASS, MODAL_HEADER_CLASS, MODAL_TITLE_CLASS, ModalNotice } from '@/components/modal-kit';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  COMPARE_LABEL,
  COMPARE_OPS,
  EXAMPLE_INPUTS,
  FORMULA_SOURCES,
  FORMULA_TEMPLATES,
  MAX_FORMULA_STEPS,
  MAX_ORDER_RULES,
  MAX_TIERS,
  ORDER_DAYS,
  ORDER_DAY_LABEL,
  SOURCE_INFO,
  describeFormulaStep,
  emptyOrderRule,
  evaluateCommissionFormula,
  exampleOrdersFor,
  formulaUsesOrders,
  formatFormulaValue,
  nextStepId,
  newFormulaStep,
  operandUnitAt,
  stepName,
  summarizeOrders,
  unitWord,
  usedSources,
  validateCommissionFormula,
  withoutStep,
  type CommissionFormula,
  type CompareOp,
  type FormulaInputs,
  type FormulaSource,
  type FormulaStep,
  type Operand,
  type OrderDay,
  type OrderRule,
  type OrdersMeasure,
  type StepKind,
  type Tier,
} from '@/lib/commission-formula';
import { cn } from '@/lib/utils';

/** The way into each kind of step, asked as the question the admin has in mind. */
const STEP_CHOICES: Array<{ kind: StepKind; title: string; text: string }> = [
  { kind: 'percent', title: 'Uma porcentagem de algo', text: 'Ex.: 30% da produção' },
  { kind: 'orders', title: 'Pagar conforme a OS', text: 'Ex.: hidráulica paga 20%, domingo paga R$ 15' },
  { kind: 'multiply', title: 'Um valor por unidade', text: 'Ex.: R$ 30 por OS, por hora ou por dia' },
  { kind: 'subtract', title: 'Tirar alguma coisa', text: 'Ex.: o salário e o VR' },
  { kind: 'add', title: 'Somar alguma coisa', text: 'Ex.: um bônus fixo' },
  { kind: 'tiers', title: 'Pagar por faixas', text: 'Ex.: até 40 OS paga X, acima paga Y' },
  { kind: 'condition', title: 'Pagar só se…', text: 'Ex.: só se passar de uma meta' },
  { kind: 'at_least', title: 'Garantir um mínimo', text: 'Ex.: nunca menos de R$ 1.000' },
  { kind: 'at_most', title: 'Limitar a um teto', text: 'Ex.: nunca mais de R$ 4.000' },
  { kind: 'divide', title: 'Dividir', text: 'Ex.: o salário pelas horas do mês' },
];

// Fields are 44px tall on a phone (a finger) and 36px from the small breakpoint up; text is 16px on a phone so the
// browser does not zoom in when a field gets focus.
const SELECT_CLASS =
  'h-11 w-full min-w-0 truncate rounded-md border border-border bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:px-2 sm:text-sm';
const INPUT_CLASS =
  'h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 text-base tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:px-2.5 sm:text-sm';
const ICON_BUTTON_CLASS = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-secondary disabled:pointer-events-none disabled:opacity-30 sm:h-8 sm:w-8';
const CARD_BUTTON_CLASS = 'rounded-lg border border-border bg-card px-3.5 py-3 text-left transition hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const parseNumber = (text: string): number | null => {
  const trimmed = text.trim().replace(/\s/g, '');
  if (!trimmed) return null;
  const parsed = Number(trimmed.includes(',') ? trimmed.replace(/\./g, '').replace(',', '.') : trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

/** A number field that lets you type "12,5" without fighting the cursor: it keeps its own text until the value really changes. */
function NumInput({ value, onChange, unit, label, className }: { value: number; onChange: (value: number) => void; unit?: string; label: string; className?: string }) {
  const [text, setText] = useState(() => String(value).replace('.', ','));
  useEffect(() => {
    setText((current) => (parseNumber(current) === value ? current : String(value).replace('.', ',')));
  }, [value]);

  return (
    <span className={cn('relative block min-w-0', className)}>
      <input
        inputMode="decimal"
        aria-label={label}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = parseNumber(event.target.value);
          if (parsed !== null) onChange(parsed);
        }}
        onBlur={() => setText(String(value).replace('.', ','))}
        className={cn(INPUT_CLASS, unit ? 'pr-10' : '')}
      />
      {unit ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground sm:right-2.5">{unit}</span> : null}
    </span>
  );
}

/**
 * Where a value in a step comes from: the month, the technician, an earlier step, or a number typed here. The list
 * and the number sit side by side and never grow past the card: the list shrinks (and ellipsizes) before anything overflows.
 */
function OperandField({
  label,
  value,
  onChange,
  earlier,
  sources = FORMULA_SOURCES,
  numberUnit,
}: {
  label: string;
  value: Operand;
  onChange: (value: Operand) => void;
  earlier: Array<{ id: string; name: string }>;
  sources?: FormulaSource[];
  numberUnit: string;
}) {
  const current = value.kind === 'source' ? `src:${value.source}` : value.kind === 'step' ? `step:${value.step}` : 'num';
  const month = sources.filter((source) => SOURCE_INFO[source].group === 'month');
  const technician = sources.filter((source) => SOURCE_INFO[source].group === 'technician');

  return (
    <div className={cn('grid gap-2', value.kind === 'number' ? 'grid-cols-[minmax(0,1fr)_minmax(0,7.5rem)]' : 'grid-cols-1')}>
      <select
        aria-label={label}
        value={current}
        onChange={(event) => {
          const next = event.target.value;
          if (next === 'num') onChange(value.kind === 'number' ? value : { kind: 'number', value: 0 });
          else if (next.startsWith('src:')) onChange({ kind: 'source', source: next.slice(4) as FormulaSource });
          else onChange({ kind: 'step', step: next.slice(5) });
        }}
        className={SELECT_CLASS}
      >
        {month.length ? (
          <optgroup label="Dados do mês">
            {month.map((source) => (
              <option key={source} value={`src:${source}`}>
                {SOURCE_INFO[source].label}
              </option>
            ))}
          </optgroup>
        ) : null}
        {technician.length ? (
          <optgroup label="Valores do técnico">
            {technician.map((source) => (
              <option key={source} value={`src:${source}`}>
                {SOURCE_INFO[source].label}
              </option>
            ))}
          </optgroup>
        ) : null}
        {earlier.length ? (
          <optgroup label="Resultado de uma etapa">
            {earlier.map((step) => (
              <option key={step.id} value={`step:${step.id}`}>
                {step.name}
              </option>
            ))}
          </optgroup>
        ) : null}
        <option value="num">Número fixo</option>
      </select>
      {value.kind === 'number' ? <NumInput label={`${label}: número`} value={value.value} unit={numberUnit} onChange={(next) => onChange({ kind: 'number', value: next })} /> : null}
    </div>
  );
}

/** A question and the field that answers it: stacked on a phone, label beside the field from the small breakpoint up. */
function Question({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-3">
      <span className="text-sm font-medium text-foreground sm:pt-2 sm:font-normal sm:text-muted-foreground">{text}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const TIER_STYLES: Array<{ style: 'reached' | 'progressive'; pays: 'amount' | 'percent'; title: string; text: string }> = [
  { style: 'reached', pays: 'amount', title: 'Valor da faixa atingida', text: 'Chegou na faixa, ganha o valor dela' },
  { style: 'reached', pays: 'percent', title: '% da faixa atingida', text: 'A faixa define a % sobre o total' },
  { style: 'progressive', pays: 'amount', title: 'Cada parte paga um valor', text: 'Cada OS paga o valor da sua faixa' },
  { style: 'progressive', pays: 'percent', title: 'Cada parte paga uma %', text: 'Cada parte paga a % da sua faixa' },
];

/** What one unit of the measure is called, for "R$ por OS". */
const perUnitWord = (unit: ReturnType<typeof operandUnitAt>) => (unit === 'count' ? 'OS' : unit === 'hours' ? 'hora' : unit === 'days' ? 'dia' : 'unidade');

function TiersEditor({ step, onChange, measureUnit }: { step: Extract<FormulaStep, { kind: 'tiers' }>; onChange: (step: FormulaStep) => void; measureUnit: ReturnType<typeof operandUnitAt> }) {
  const measureWord = unitWord(measureUnit);
  const setTier = (index: number, patch: Partial<Tier>) => onChange({ ...step, tiers: step.tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)) });
  const payLabel = step.pays === 'percent' ? 'Paga (%)' : step.style === 'progressive' ? `Paga (R$ por ${perUnitWord(measureUnit)})` : 'Paga (R$ fixo)';

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Como cada faixa paga" className="grid gap-2 sm:grid-cols-2">
        {TIER_STYLES.map((option) => {
          const selected = option.style === step.style && option.pays === step.pays;
          return (
            <button
              key={`${option.style}-${option.pays}`}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange({ ...step, style: option.style, pays: option.pays })}
              className={cn(CARD_BUTTON_CLASS, selected && 'border-primary bg-primary/5')}
            >
              <span className="block text-sm font-semibold">{option.title}</span>
              <span className="block text-[13px] leading-snug text-muted-foreground">{option.text}</span>
            </button>
          );
        })}
      </div>
      <div className="space-y-2">
        {step.tiers.map((tier, index) => {
          const next = step.tiers[index + 1];
          return (
            <div key={index} className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  Faixa {index + 1}
                  {step.style === 'progressive' ? (
                    <span className="ml-2 text-[13px] font-normal text-muted-foreground">{next ? `vai até ${formatFormulaValue(next.from, measureUnit ?? 'number')}` : 'e tudo que passar'}</span>
                  ) : null}
                </span>
                {step.tiers.length > 1 ? (
                  <button type="button" aria-label={`Remover a faixa ${index + 1}`} onClick={() => onChange({ ...step, tiers: step.tiers.filter((_, i) => i !== index) })} className={cn(ICON_BUTTON_CLASS, '-my-1 hover:text-rose-600')}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-[13px] text-muted-foreground">
                  {step.style === 'reached' ? 'A partir de' : 'Acima de'}
                  <NumInput label={`Faixa ${index + 1}: ponto de partida`} value={tier.from} unit={measureWord} onChange={(value) => setTier(index, { from: value })} />
                </label>
                <label className="block space-y-1 text-[13px] text-muted-foreground">
                  {payLabel}
                  <NumInput label={`Faixa ${index + 1}: valor`} value={tier.value} unit={step.pays === 'percent' ? '%' : 'R$'} onChange={(value) => setTier(index, { value })} />
                </label>
              </div>
            </div>
          );
        })}
        {step.tiers.length < MAX_TIERS ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-9"
            onClick={() => {
              const last = step.tiers[step.tiers.length - 1];
              onChange({ ...step, tiers: [...step.tiers, { from: last ? last.from + (last.from > 0 ? last.from : 10) : 0, value: last ? last.value : 0 }] });
            }}
          >
            <Plus className="h-4 w-4" />
            Adicionar faixa
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The list of things added or taken off: each one picked like any other value, with a button for one more. */
function ItemsEditor({ step, onChange, earlier, unit }: { step: Extract<FormulaStep, { kind: 'add' | 'subtract' }>; onChange: (step: FormulaStep) => void; earlier: Array<{ id: string; name: string }>; unit: string }) {
  return (
    <div className="space-y-2">
      {step.items.map((item, index) => (
        <div key={index} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <OperandField label={`${step.kind === 'add' ? 'Somar' : 'Tirar'} ${index + 1}`} value={item} earlier={earlier} numberUnit={unit} onChange={(value) => onChange({ ...step, items: step.items.map((current, i) => (i === index ? value : current)) })} />
          </div>
          {step.items.length > 1 ? (
            <button type="button" aria-label="Remover este valor" onClick={() => onChange({ ...step, items: step.items.filter((_, i) => i !== index) })} className={cn(ICON_BUTTON_CLASS, 'hover:text-rose-600')}>
              <Trash2 className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      ))}
      <Button type="button" variant="ghost" className="-ml-2 h-11 sm:h-9" onClick={() => onChange({ ...step, items: [...step.items, { kind: 'source', source: 'salary' }] })}>
        <Plus className="h-4 w-4" />
        Mais um valor
      </Button>
    </div>
  );
}

const ORDERS_MEASURES: Array<{ measure: OrdersMeasure; title: string; text: string }> = [
  { measure: 'pay', title: 'Pagar por OS', text: 'Cada OS paga conforme a regra' },
  { measure: 'count', title: 'Contar OS', text: 'Quantas OS seguem a regra' },
  { measure: 'production', title: 'Somar o valor', text: 'Valor das OS que seguem a regra' },
];

/** Small toggle used for the days and for how a rule pays. */
function Toggle({ selected, onClick, children, label }: { selected: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 min-w-11 items-center justify-center rounded-md border px-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:min-w-9 sm:text-[13px]',
        selected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/** The service types of a rule: typed one by one (Enter or comma), each one a removable chip. */
function TypesField({ value, onChange, index }: { value: string[]; onChange: (types: string[]) => void; index: number }) {
  const [text, setText] = useState('');
  const add = () => {
    const parts = text.split(',').map((item) => item.trim()).filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])].slice(0, 20));
    setText('');
  };
  return (
    <div className="space-y-2">
      {value.length ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((type) => (
            <span key={type} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-1 pl-3 pr-1 text-[13px] font-medium text-primary">
              {type}
              <button type="button" aria-label={`Tirar ${type}`} onClick={() => onChange(value.filter((item) => item !== type))} className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-primary/15">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <input
        aria-label={`Regra ${index + 1}: tipo de serviço`}
        value={text}
        maxLength={60}
        placeholder={value.length ? 'Mais um tipo' : 'Qualquer tipo (escreva para filtrar)'}
        onChange={(event) => {
          if (event.target.value.endsWith(',')) {
            setText(event.target.value.slice(0, -1));
            return;
          }
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
        className={INPUT_CLASS}
      />
    </div>
  );
}

function OrdersEditor({ step, onChange }: { step: Extract<FormulaStep, { kind: 'orders' }>; onChange: (step: FormulaStep) => void }) {
  const pays = step.measure === 'pay';
  const setRule = (index: number, patch: Partial<OrderRule>) => onChange({ ...step, rules: step.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)) });
  const moveRule = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= step.rules.length) return;
    const rules = [...step.rules];
    [rules[index], rules[target]] = [rules[target], rules[index]];
    onChange({ ...step, rules });
  };
  const toggleDay = (index: number, day: OrderDay) => {
    const days = step.rules[index].days;
    setRule(index, { days: days.includes(day) ? days.filter((item) => item !== day) : ORDER_DAYS.filter((item) => item === day || days.includes(item)) });
  };

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="O que esta etapa faz" className="grid gap-2 sm:grid-cols-3">
        {ORDERS_MEASURES.map((option) => (
          <button
            key={option.measure}
            type="button"
            role="radio"
            aria-checked={step.measure === option.measure}
            onClick={() => onChange({ ...step, measure: option.measure })}
            className={cn(CARD_BUTTON_CLASS, step.measure === option.measure && 'border-primary bg-primary/5')}
          >
            <span className="block text-sm font-semibold">{option.title}</span>
            <span className="block text-[13px] leading-snug text-muted-foreground">{option.text}</span>
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {step.rules.map((rule, index) => (
          <div key={index} className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                Regra {index + 1}
                {index === 0 && pays && step.rules.length > 1 ? (
                  <HelpDot label="Ordem das regras" text="Cada OS entra na primeira regra que servir para ela, de cima para baixo. Ponha as regras mais específicas em cima." />
                ) : null}
              </span>
              <span className="flex items-center">
                {step.rules.length > 1 ? (
                  <>
                    <button type="button" aria-label="Subir a regra" disabled={index === 0} onClick={() => moveRule(index, -1)} className={cn(ICON_BUTTON_CLASS, '-my-1')}>
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label="Descer a regra" disabled={index === step.rules.length - 1} onClick={() => moveRule(index, 1)} className={cn(ICON_BUTTON_CLASS, '-my-1')}>
                      <ArrowDown className="h-4 w-4" />
                    </button>
                    <button type="button" aria-label={`Remover a regra ${index + 1}`} onClick={() => onChange({ ...step, rules: step.rules.filter((_, i) => i !== index) })} className={cn(ICON_BUTTON_CLASS, '-my-1 hover:text-rose-600')}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                ) : null}
              </span>
            </div>

            <Question text="Tipo de serviço">
              <TypesField value={rule.types} index={index} onChange={(types) => setRule(index, { types })} />
            </Question>
            <Question text="Em que dias">
              <div className="flex flex-wrap gap-1.5">
                {ORDER_DAYS.map((day) => (
                  <Toggle key={day} selected={rule.days.includes(day)} onClick={() => toggleDay(index, day)}>
                    {ORDER_DAY_LABEL[day]}
                  </Toggle>
                ))}
              </div>
            </Question>
            <Question text="Em que horário">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <input type="time" aria-label={`Regra ${index + 1}: das`} value={rule.from} onChange={(event) => setRule(index, { from: event.target.value })} className={INPUT_CLASS} />
                <span className="text-[13px] text-muted-foreground">às</span>
                <input type="time" aria-label={`Regra ${index + 1}: até`} value={rule.to} onChange={(event) => setRule(index, { to: event.target.value })} className={INPUT_CLASS} />
              </div>
            </Question>
            <Question text="Valor da OS">
              <div className="grid grid-cols-2 gap-2">
                <NumInput label={`Regra ${index + 1}: a partir de`} value={rule.minValue} unit="mín." onChange={(minValue) => setRule(index, { minValue })} />
                <NumInput label={`Regra ${index + 1}: até`} value={rule.maxValue} unit="máx." onChange={(maxValue) => setRule(index, { maxValue })} />
              </div>
            </Question>
            {pays ? (
              <Question text="Cada OS paga">
                <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
                  <div className="flex gap-1.5">
                    <Toggle selected={rule.pays === 'amount'} onClick={() => setRule(index, { pays: 'amount' })}>
                      R$
                    </Toggle>
                    <Toggle selected={rule.pays === 'percent'} onClick={() => setRule(index, { pays: 'percent' })} label="Porcentagem do valor da OS">
                      %
                    </Toggle>
                  </div>
                  <NumInput label={`Regra ${index + 1}: paga`} value={rule.value} unit={rule.pays === 'percent' ? '% da OS' : 'por OS'} onChange={(value) => setRule(index, { value })} />
                </div>
              </Question>
            ) : null}
          </div>
        ))}
        {step.rules.length < MAX_ORDER_RULES ? (
          <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={() => onChange({ ...step, rules: [...step.rules, emptyOrderRule()] })}>
            <Plus className="h-4 w-4" />
            Adicionar regra
          </Button>
        ) : null}
      </div>

      {pays ? (
        <Question text="As demais OS">
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Toggle selected={!step.otherwise} onClick={() => onChange({ ...step, otherwise: null })}>
                Não pagam
              </Toggle>
              <Toggle selected={step.otherwise?.pays === 'amount'} onClick={() => onChange({ ...step, otherwise: { pays: 'amount', value: step.otherwise?.value ?? 0 } })}>
                Pagam R$
              </Toggle>
              <Toggle selected={step.otherwise?.pays === 'percent'} onClick={() => onChange({ ...step, otherwise: { pays: 'percent', value: step.otherwise?.value ?? 0 } })}>
                Pagam %
              </Toggle>
            </div>
            {step.otherwise ? (
              <NumInput
                label="As demais OS pagam"
                value={step.otherwise.value}
                unit={step.otherwise.pays === 'percent' ? '% da OS' : 'por OS'}
                onChange={(value) => onChange({ ...step, otherwise: { pays: step.otherwise?.pays ?? 'amount', value } })}
              />
            ) : null}
          </div>
        </Question>
      ) : null}
    </div>
  );
}

function StepEditor({
  formula,
  index,
  result,
  isLast,
  onChange,
  onMove,
  onRemove,
}: {
  formula: CommissionFormula;
  index: number;
  result: { value: number; text: string; unit?: string } | undefined;
  isLast: boolean;
  onChange: (step: FormulaStep) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const step = formula.steps[index];
  const earlier = formula.steps.slice(0, index).map((item, i) => ({ id: item.id, name: stepName(item, i) }));
  const unitOf = (operand: Operand) => operandUnitAt(formula, index, operand);
  // A plain number next to a value is written in that value's unit (R$, OS, h…).
  const beside = (operand: Operand) => {
    const unit = unitOf(operand);
    return unit && unit !== 'percent' ? unitWord(unit) : 'R$';
  };
  const title = STEP_CHOICES.find((choice) => choice.kind === step.kind)?.title ?? '';

  let body: ReactNode = null;
  switch (step.kind) {
    case 'percent':
      body = (
        <>
          <Question text="Que porcentagem?">
            <OperandField label="Porcentagem" value={step.percent} earlier={earlier} sources={['percentage']} numberUnit="%" onChange={(value) => onChange({ ...step, percent: value })} />
          </Question>
          <Question text="De quê?">
            <OperandField label="De quê" value={step.of} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, of: value })} />
          </Question>
        </>
      );
      break;
    case 'multiply':
      body = (
        <>
          <Question text="Quanto?">
            <OperandField label="Quantidade" value={step.of} earlier={earlier} numberUnit="" onChange={(value) => onChange({ ...step, of: value })} />
          </Question>
          <Question text="Vezes quanto cada um?">
            <OperandField label="Valor de cada um" value={step.by} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, by: value })} />
          </Question>
        </>
      );
      break;
    case 'divide':
      body = (
        <>
          <Question text="Dividir o quê?">
            <OperandField label="Dividir o quê" value={step.of} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, of: value })} />
          </Question>
          <Question text="Por quanto?">
            <OperandField label="Dividir por" value={step.by} earlier={earlier} numberUnit="" onChange={(value) => onChange({ ...step, by: value })} />
          </Question>
        </>
      );
      break;
    case 'add':
    case 'subtract':
      body = (
        <>
          <Question text="Partir de quê?">
            <OperandField label="Partir de" value={step.of} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, of: value })} />
          </Question>
          <Question text={step.kind === 'add' ? 'E somar o quê?' : 'E tirar o quê?'}>
            <ItemsEditor step={step} onChange={onChange} earlier={earlier} unit={beside(step.of)} />
          </Question>
        </>
      );
      break;
    case 'at_least':
    case 'at_most':
      body = (
        <>
          <Question text="Pegar quanto?">
            <OperandField label="Valor" value={step.of} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, of: value })} />
          </Question>
          <Question text={step.kind === 'at_least' ? 'Garantir pelo menos?' : 'Nunca passar de?'}>
            <OperandField label="Limite" value={step.limit} earlier={earlier} numberUnit={beside(step.of)} onChange={(value) => onChange({ ...step, limit: value })} />
          </Question>
        </>
      );
      break;
    case 'tiers':
      body = (
        <>
          <Question text="As faixas medem o quê?">
            <OperandField label="Medido por" value={step.measure} earlier={earlier} sources={['production', 'services', 'hours', 'days']} numberUnit="" onChange={(value) => onChange({ ...step, measure: value })} />
          </Question>
          <TiersEditor step={step} onChange={onChange} measureUnit={unitOf(step.measure)} />
        </>
      );
      break;
    case 'condition':
      body = (
        <>
          <Question text="Se">
            <OperandField label="Se" value={step.left} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, left: value })} />
          </Question>
          <Question text="Quando">
            <select aria-label="Quando" value={step.op} onChange={(event) => onChange({ ...step, op: event.target.value as CompareOp })} className={SELECT_CLASS}>
              {COMPARE_OPS.map((op) => (
                <option key={op} value={op}>
                  {COMPARE_LABEL[op]}
                </option>
              ))}
            </select>
          </Question>
          <Question text="Este valor">
            <OperandField label="Este valor" value={step.right} earlier={earlier} numberUnit={beside(step.left)} onChange={(value) => onChange({ ...step, right: value })} />
          </Question>
          <Question text="Então vale">
            <OperandField label="Então vale" value={step.then} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, then: value })} />
          </Question>
          <Question text="Senão vale">
            <OperandField label="Senão vale" value={step.otherwise} earlier={earlier} numberUnit="R$" onChange={(value) => onChange({ ...step, otherwise: value })} />
          </Question>
        </>
      );
      break;
    case 'orders':
      body = <OrdersEditor step={step} onChange={onChange} />;
      break;
  }

  return (
    <li className={cn('rounded-xl border bg-card', isLast && formula.steps.length > 1 ? 'border-primary/40' : 'border-border')}>
      <div className="flex items-center gap-1 border-b border-border px-3 py-1.5 sm:px-4 sm:py-2.5">
        <span className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{index + 1}</span>
        <input
          aria-label={`Nome da etapa ${index + 1}`}
          value={step.label}
          maxLength={60}
          placeholder={title}
          onChange={(event) => onChange({ ...step, label: event.target.value })}
          className="h-10 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-base font-semibold outline-none sm:h-8 sm:text-sm placeholder:font-medium placeholder:text-muted-foreground hover:border-border focus-visible:border-border focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button type="button" aria-label="Subir a etapa" disabled={index === 0} onClick={() => onMove(-1)} className={ICON_BUTTON_CLASS}>
          <ArrowUp className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Descer a etapa" disabled={isLast} onClick={() => onMove(1)} className={ICON_BUTTON_CLASS}>
          <ArrowDown className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Remover a etapa" onClick={onRemove} className={cn(ICON_BUTTON_CLASS, 'hover:text-rose-600')}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <div className="space-y-4 px-3 py-4 sm:space-y-3 sm:px-4 sm:py-3.5">{body}</div>
      <div className="space-y-1 rounded-b-xl bg-secondary/50 px-3 py-2.5 text-[13px] leading-snug sm:px-4">
        {isLast ? <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Resultado final: é a comissão do mês</span> : null}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="min-w-0 flex-1 basis-48 text-muted-foreground">{result?.text ?? describeFormulaStep(formula, index)}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">= {formatFormulaValue(result?.value ?? 0, result?.unit === 'count' ? 'count' : 'money')}</span>
        </div>
      </div>
    </li>
  );
}

const INPUT_LABELS: Record<FormulaSource, { label: string; unit: string }> = {
  production: { label: 'Produção do mês', unit: 'R$' },
  services: { label: 'Número de OS', unit: 'OS' },
  hours: { label: 'Horas trabalhadas', unit: 'h' },
  days: { label: 'Dias trabalhados', unit: 'dias' },
  salary: { label: 'Salário base', unit: 'R$' },
  vr: { label: 'VR', unit: 'R$' },
  va: { label: 'VA', unit: 'R$' },
  percentage: { label: 'Percentual do técnico', unit: '%' },
  rate: { label: 'Valor por unidade', unit: 'R$' },
};

/** What the example month looks like when scaled: a weak month, the one in the example, a strong month. */
const SCENARIOS: Array<{ label: string; factor: number }> = [
  { label: 'Mês fraco', factor: 0.5 },
  { label: 'Mês do exemplo', factor: 1 },
  { label: 'Mês forte', factor: 1.5 },
];

export interface FormulaBuilderProps {
  formula: CommissionFormula;
  /** The company's own default values, so the example starts close to its real numbers. */
  defaults: Partial<FormulaInputs>;
  onApply: (formula: CommissionFormula) => void;
  onClose: () => void;
}

/**
 * The window where the company builds its own commission, step by step. Left: the steps, each one a few questions.
 * Right: a month in numbers (editable) with what every step comes to, and what a weaker and a stronger month would pay.
 */
export function FormulaBuilderDialog({ formula: initial, defaults, onApply, onClose }: FormulaBuilderProps) {
  const [formula, setFormula] = useState<CommissionFormula>(initial);
  const [inputs, setInputs] = useState<FormulaInputs>(() => {
    const start = { ...EXAMPLE_INPUTS };
    for (const key of Object.keys(defaults) as FormulaSource[]) {
      const value = defaults[key];
      if (typeof value === 'number' && value > 0) start[key] = value;
    }
    return start;
  });
  const [choosing, setChoosing] = useState(false);

  const errors = useMemo(() => validateCommissionFormula(formula), [formula]);
  const byOrder = formulaUsesOrders(formula);
  // The "Por OS" steps need the OS one by one: made up from the example's count and production.
  const withOrders = (month: FormulaInputs): FormulaInputs => (byOrder ? { ...month, orders: exampleOrdersFor(formula, month) } : month);
  const result = useMemo(() => evaluateCommissionFormula(formula, withOrders(inputs)), [formula, inputs]); // eslint-disable-line react-hooks/exhaustive-deps
  const exampleOrders = useMemo(() => (byOrder ? exampleOrdersFor(formula, inputs) : []), [byOrder, formula, inputs]);
  const used = useMemo(() => usedSources(formula), [formula]);
  const shownInputs: FormulaSource[] = byOrder ? [...new Set<FormulaSource>(['production', 'services', ...used])] : used.length ? used : ['production', 'services'];
  const empty = formula.steps.length === 0;

  const scenarioValue = (factor: number) =>
    evaluateCommissionFormula(formula, withOrders({ ...inputs, production: inputs.production * factor, services: Math.round(inputs.services * factor), hours: inputs.hours * factor, days: Math.round(inputs.days * factor) })).value;

  const addStep = (kind: StepKind) => {
    setFormula((current) => {
      const last = current.steps[current.steps.length - 1];
      return { steps: [...current.steps, newFormulaStep(kind, nextStepId(current), last?.id ?? null)] };
    });
    setChoosing(false);
  };

  const moveStep = (index: number, direction: -1 | 1) =>
    setFormula((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.steps.length) return current;
      const steps = [...current.steps];
      [steps[index], steps[target]] = [steps[target], steps[index]];
      return { steps };
    });

  const chooser = (
    <div className="grid gap-2 sm:grid-cols-2">
      {STEP_CHOICES.map((choice) => (
        <button key={choice.kind} type="button" onClick={() => addStep(choice.kind)} className={CARD_BUTTON_CLASS}>
          <span className="block text-sm font-semibold">{choice.title}</span>
          <span className="block text-[13px] text-muted-foreground">{choice.text}</span>
        </button>
      ))}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className={cn(MODAL_HEADER_CLASS, 'px-4 py-4 pr-12 text-left sm:px-8 sm:py-5')}>
          <DialogTitle className={cn(MODAL_TITLE_CLASS, 'flex items-center gap-2')}>
            Monte o seu cálculo
            <HelpDot
              label="Monte o seu cálculo"
              text={'Cada etapa responde a uma pergunta e dá um resultado. A etapa seguinte pode usar o resultado das anteriores, e a última etapa é a comissão do mês (se der negativo, vale R$ 0,00).\nO exemplo mostra o que cada etapa dá. Troque os números do exemplo para testar.\nO mínimo garantido e o teto de Configurações continuam valendo depois do seu cálculo.'}
            />
          </DialogTitle>
          <DialogDescription className={MODAL_DESCRIPTION_CLASS}>Responda etapa por etapa. O exemplo mostra o que cada uma dá.</DialogDescription>
        </DialogHeader>

        <div className={cn(MODAL_BODY_CLASS, 'grid content-start gap-6 px-4 py-4 sm:px-8 sm:py-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-8')}>
          <div className="min-w-0 space-y-5">
            {empty ? (
              <>
                <section className="space-y-3">
                  <h3 className="text-base font-semibold">Comece de um modelo</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {FORMULA_TEMPLATES.map((template) => (
                      <button key={template.id} type="button" onClick={() => setFormula(template.build())} className={CARD_BUTTON_CLASS}>
                        <span className="block text-sm font-semibold">{template.title}</span>
                        <span className="block text-[13px] text-muted-foreground">{template.text}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="space-y-3">
                  <h3 className="text-base font-semibold">Ou monte do zero: qual é a primeira etapa?</h3>
                  {chooser}
                </section>
              </>
            ) : (
              <>
                <ol className="space-y-4">
                  {formula.steps.map((step, index) => (
                    <StepEditor
                      key={step.id}
                      formula={formula}
                      index={index}
                      isLast={index === formula.steps.length - 1}
                      result={result.steps[index]}
                      onChange={(next) => setFormula((current) => ({ steps: current.steps.map((item) => (item.id === step.id ? next : item)) }))}
                      onMove={(direction) => moveStep(index, direction)}
                      onRemove={() => setFormula((current) => withoutStep(current, step.id))}
                    />
                  ))}
                </ol>
                {choosing ? (
                  <section className="space-y-3">
                    <h3 className="text-base font-semibold">E agora, o que mais?</h3>
                    {chooser}
                  </section>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {formula.steps.length < MAX_FORMULA_STEPS ? (
                    <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={() => setChoosing((current) => !current)}>
                      <Plus className="h-4 w-4" />
                      {choosing ? 'Fechar' : 'Adicionar etapa'}
                    </Button>
                  ) : null}
                  <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={() => setFormula({ steps: [] })}>
                    <RotateCcw className="h-4 w-4" />
                    Recomeçar
                  </Button>
                </div>
              </>
            )}
          </div>

          <aside className={cn('min-w-0 space-y-4 lg:sticky lg:top-0 lg:block lg:self-start lg:space-y-5', empty && 'hidden')}>
            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold">
                Exemplo de um mês
                <HelpDot label="Exemplo de um mês" text="Números de mentira, só para você ver o cálculo funcionando. Mude à vontade: nada daqui é salvo." />
              </h3>
              <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                {shownInputs.map((source) => (
                  <label key={source} className="block min-w-0 space-y-1 text-[13px] leading-tight text-muted-foreground">
                    {INPUT_LABELS[source].label}
                    <NumInput label={`Exemplo: ${INPUT_LABELS[source].label}`} value={inputs[source]} unit={INPUT_LABELS[source].unit} onChange={(value) => setInputs((current) => ({ ...current, [source]: value }))} className="block w-full" />
                  </label>
                ))}
              </div>
              {byOrder && exampleOrders.length ? (
                <p className="flex items-start gap-1.5 text-[13px] leading-snug text-muted-foreground">
                  <span>
                    OS do exemplo: <span className="text-foreground">{summarizeOrders(exampleOrders)}</span>
                  </span>
                  <HelpDot label="OS do exemplo" text="Para as regras por OS, o exemplo separa algumas OS que seguem cada regra (tipo, dia, horário e valor) e divide o resto da produção entre as outras. Na folha, cada OS real do técnico é olhada uma a uma." />
                </p>
              ) : null}
            </section>

            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h3 className="text-base font-semibold">Quanto dá</h3>
              {empty ? (
                <p className="text-sm text-muted-foreground">Escolha um modelo ou a primeira etapa.</p>
              ) : (
                <>
                  <ol className="space-y-1.5 text-[13px]">
                    {result.steps.map((line, index) => (
                      <li key={line.id} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 text-muted-foreground">
                          {index + 1}. {line.label}
                        </span>
                        <span className="shrink-0 tabular-nums">{formatFormulaValue(line.value, line.unit === 'count' ? 'count' : 'money')}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
                    <span className="text-sm font-semibold">Comissão do mês</span>
                    <span className="text-xl font-semibold tabular-nums text-primary">{formatFormulaValue(result.value, 'money')}</span>
                  </div>
                  {result.raw < 0 ? <p className="text-[13px] text-amber-700">O cálculo deu {formatFormulaValue(result.raw, 'money')}: a comissão fica em R$ 0,00.</p> : null}
                </>
              )}
            </section>

            {!empty ? (
              <section className="space-y-2 rounded-xl border border-border bg-card p-4">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  E se o mês for diferente?
                  <HelpDot label="E se o mês for diferente?" text="Mexe só na produção, nas OS, nas horas e nos dias do exemplo: metade deles num mês fraco, uma vez e meia num mês forte. Salário, vales e percentuais ficam como estão." />
                </h3>
                <dl className="space-y-1.5 text-[13px]">
                  {SCENARIOS.map((scenario) => (
                    <div key={scenario.label} className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">{scenario.label}</dt>
                      <dd className="font-medium tabular-nums">{formatFormulaValue(scenarioValue(scenario.factor), 'money')}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}
          </aside>
        </div>

        <DialogFooter className={cn(MODAL_FOOTER_CLASS, 'flex-col items-stretch gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-8 sm:py-4')}>
          <div className="min-w-0 flex-1 space-y-2">
            {!empty && errors.length ? <ModalNotice tone="warning">{errors[0]}</ModalNotice> : null}
            {/* on a phone the example sits below the steps: the result stays in view here while the steps are edited */}
            {!empty ? (
              <div className="flex items-baseline justify-between gap-3 lg:hidden" aria-live="polite">
                <span className="text-sm text-muted-foreground">Comissão do exemplo</span>
                <span className="text-lg font-semibold tabular-nums text-primary">{formatFormulaValue(result.value, 'money')}</span>
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="button" className="h-11 sm:h-9" disabled={empty || errors.length > 0} onClick={() => onApply(formula)}>
              Usar este cálculo
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
