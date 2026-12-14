'use client';

import './setup-wizard.css';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, CloudCheck, CloudOff, ListChecks, Loader2, Pencil, Route, X } from 'lucide-react';
import { HelpDot, ModalNotice } from '@/components/modal-kit';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { resetOrganizationSettingsCache } from '@/hooks/use-organization-settings';
import { DEFAULT_ORGANIZATION_SETTINGS } from '@/lib/organization-settings';
import {
  SETUP_SECTIONS,
  activeSections,
  formatAnswer,
  getSetupQuestion,
  isAnswered,
  nextQuestion,
  readAnswer,
  suggestedValue,
  summarizeSetup,
  visibleQuestions,
  type SetupAnswers,
  type SetupContext,
  type SetupQuestion,
  type SetupQuestionId,
  type SetupSection,
} from '@/lib/setup-wizard';
import { cn } from '@/lib/utils';
import { AnswerComposer } from './answer-composer';
import { closeSetupWizard, loadSetup, markSetupCompleted, openSetupWizard, rememberSetupAnswers, useSetupState, type SetupPayload } from './setup-store';

/** Opened by itself once per browser session while the company has not finished it. */
const AUTO_OPEN_KEY = 'nr-setup-wizard-shown';
const TYPING_MS = 420;

/**
 * The header icon: only while the company's first configuration is pending. It disappears once applied.
 */
export function SetupWizardButton({ className }: { className?: string }) {
  const { data } = useSetupState();
  if (data?.status !== 'pending') return null;
  return (
    <button
      type="button"
      onClick={openSetupWizard}
      className={cn(
        'relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      aria-label="Configuração da empresa pendente"
      title="Configuração da empresa pendente"
    >
      <ListChecks className="h-[18px] w-[18px]" />
      <span className="absolute right-1.5 top-1.5 flex h-3.5 w-3.5 items-center justify-center" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-60 motion-safe:animate-ping" />
        <span className="relative flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-500 text-[9px] font-bold leading-none text-white ring-2 ring-card">!</span>
      </span>
    </button>
  );
}

/**
 * The first configuration of a new company: a chat that asks how it works and fills its settings at the end. Covers the
 * whole screen; it can be closed at any moment (the answers are kept) and opened again from the header icon.
 * `autoOpen` waits for the terms and the password windows, which come first.
 */
export function SetupWizard({ autoOpen }: { autoOpen: boolean }) {
  const { data, open } = useSetupState();
  // What was loaded when the window opened: it keeps showing its "done" screen after the store marks it completed.
  const [payload, setPayload] = useState<SetupPayload | null>(null);

  useEffect(() => {
    void loadSetup();
  }, []);

  useEffect(() => {
    if (!autoOpen || data?.status !== 'pending' || data.impersonating) return;
    try {
      if (window.sessionStorage.getItem(AUTO_OPEN_KEY)) return;
      window.sessionStorage.setItem(AUTO_OPEN_KEY, '1');
    } catch {
      // Without storage it still opens once per page load.
    }
    openSetupWizard();
  }, [autoOpen, data]);

  useEffect(() => {
    if (open && data?.status === 'pending') setPayload(data);
    if (!open) setPayload(null);
  }, [open, data]);

  if (!open || !payload) return null;
  return <SetupChat payload={payload} />;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type ChatItem = { key: string; node: ReactNode };

function SetupChat({ payload }: { payload: SetupPayload }) {
  const context: SetupContext = useMemo(() => ({ features: payload.features ?? null }), [payload.features]);
  const settings = payload.settings ?? DEFAULT_ORGANIZATION_SETTINGS;
  const [answers, setAnswers] = useState<SetupAnswers>(payload.answers ?? {});
  const [editing, setEditing] = useState<SetupQuestionId | null>(null);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [done, setDone] = useState<{ followUps: string[] } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<number | null>(null);

  const visible = visibleQuestions(answers, context);
  const current: SetupQuestion | null = editing ? getSetupQuestion(editing) ?? null : nextQuestion(answers, context);
  const sections = activeSections(answers, context);
  const currentSection: SetupSection = current?.section ?? 'finish';

  // The transcript: every answered question, or, while going back to one, only what came before it.
  const editingIndex = editing ? visible.findIndex((question) => question.id === editing) : -1;
  const transcript = visible.filter((question, index) => isAnswered(answers, question.id) && (editingIndex < 0 || index < editingIndex));
  const previous = (() => {
    const index = current ? visible.findIndex((question) => question.id === current.id) : visible.length;
    for (let i = index - 1; i >= 0; i -= 1) if (isAnswered(answers, visible[i].id)) return visible[i];
    return null;
  })();

  // A short "typing…" before each new question, so it reads like a conversation.
  const currentKey = current ? `${current.id}:${editing ? 'edit' : 'new'}` : 'summary';
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setTyping(true);
    const timer = window.setTimeout(() => setTyping(false), TYPING_MS);
    return () => window.clearTimeout(timer);
  }, [currentKey]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // After the answer area below has taken its height (it changes with each question).
    const frame = window.requestAnimationFrame(() => element.scrollTo({ top: element.scrollHeight, behavior: reduce ? 'auto' : 'smooth' }));
    return () => window.cancelAnimationFrame(frame);
  }, [transcript.length, typing, currentKey, error]);

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
  }, []);

  function close() {
    closeSetupWizard();
  }

  async function saveDraft(next: SetupAnswers) {
    setSaveState('saving');
    try {
      const response = await fetch('/api/organization/setup', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: next }),
      });
      if (response.status === 409) {
        // Finished in another tab or by another admin.
        markSetupCompleted();
        closeSetupWizard();
        return;
      }
      setSaveState(response.ok ? 'saved' : 'error');
    } catch {
      setSaveState('error');
    }
  }

  function answer(value: unknown) {
    if (!current) return;
    const read = readAnswer(current, value);
    if (read.error !== undefined) {
      setError(read.error);
      return;
    }
    const next = { ...answers, [current.id]: read.value } as SetupAnswers;
    setAnswers(next);
    setEditing(null);
    setError('');
    rememberSetupAnswers(next);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void saveDraft(next), 250);
  }

  function edit(id: SetupQuestionId) {
    setError('');
    setEditing(id);
  }

  async function apply() {
    setApplying(true);
    setError('');
    try {
      const response = await fetch('/api/organization/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        markSetupCompleted();
        setDone({ followUps: [] });
        return;
      }
      if (!response.ok) {
        if (data?.questionId) setEditing(data.questionId as SetupQuestionId);
        throw new Error(data?.error || 'Não foi possível aplicar a configuração.');
      }
      resetOrganizationSettingsCache();
      markSetupCompleted();
      setDone({ followUps: Array.isArray(data?.followUps) ? data.followUps : [] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível aplicar a configuração.');
    } finally {
      setApplying(false);
      setConfirming(false);
    }
  }

  // ---- The conversation ------------------------------------------------------------------------------------------
  const items: ChatItem[] = [];
  const organization = payload.organizationName ? `da ${payload.organizationName}` : 'da sua empresa';
  items.push({
    key: 'hello',
    node: <BotBubble>Oi! Vou deixar o sistema com as regras {organization}. São perguntas rápidas, e dá para fechar e continuar depois.</BotBubble>,
  });
  let lastSection: SetupSection | null = null;
  const enterSection = (section: SetupSection) => {
    if (section === lastSection) return;
    lastSection = section;
    const info = SETUP_SECTIONS.find((entry) => entry.key === section)!;
    items.push({ key: `section:${section}`, node: <SectionMark label={info.label} /> });
    items.push({ key: `intro:${section}`, node: <BotBubble>{info.intro}</BotBubble> });
  };
  for (const question of transcript) {
    enterSection(question.section);
    items.push({ key: `q:${question.id}`, node: <BotBubble help={question.help} label={question.label}>{question.prompt(answers)}</BotBubble> });
    items.push({ key: `a:${question.id}`, node: <UserBubble onEdit={() => edit(question.id)} label={question.label}>{formatAnswer(question, answers[question.id])}</UserBubble> });
  }
  if (current) {
    enterSection(current.section);
    items.push({
      key: `current:${currentKey}`,
      node: typing ? <TypingBubble /> : <BotBubble help={current.help} label={current.label} fresh>{current.prompt(answers)}</BotBubble>,
    });
  } else {
    enterSection('finish');
    items.push({
      key: 'summary',
      node: typing ? (
        <TypingBubble />
      ) : (
        <div className="sw-enter space-y-3">
          <BotBubble fresh>Pronto. Confira as respostas e aplique na empresa.</BotBubble>
          <SummaryCard answers={answers} context={context} onEdit={edit} />
        </div>
      ),
    });
  }

  const initialValue = current ? (isAnswered(answers, current.id) ? answers[current.id] : suggestedValue(current, settings)) : undefined;
  const progress = done ? 1 : visible.length ? visible.filter((question) => isAnswered(answers, question.id)).length / visible.length : 0;

  return (
    <DialogPrimitive.Root open onOpenChange={(value) => !value && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // The close button would get the focus ring on open; the window itself takes it.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          className="fixed inset-0 z-50 flex h-[100dvh] flex-col bg-background text-foreground outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          {/* Top bar */}
          <header className="sw-zoom flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4 sm:h-16 sm:px-6">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Route className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-[15px] font-semibold leading-tight sm:text-base">Configuração da empresa</DialogPrimitive.Title>
              {payload.organizationName ? <p className="truncate text-xs text-muted-foreground">{payload.organizationName}</p> : null}
            </div>
            {!done ? <SaveIndicator state={saveState} /> : null}
            <DialogPrimitive.Close
              className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={done ? 'Fechar' : 'Fechar e continuar depois'}
            >
              <span className="hidden sm:inline">{done ? 'Fechar' : 'Continuar depois'}</span>
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </header>

          {/* Thin progress line under the bar */}
          <div className="h-[3px] w-full shrink-0 bg-border/60" aria-hidden="true">
            <div className="h-full bg-[#1f9d74] transition-[width] duration-500" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>

          {/* The route across the top on a phone */}
          {!done ? (
            <div className="shrink-0 border-b border-border bg-card px-2 py-3 lg:hidden">
              <SectionRoute axis="x" sections={sections} current={currentSection} answers={answers} context={context} onJump={edit} />
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1">
            {!done ? (
              <aside className="sw-zoom hidden w-72 shrink-0 border-r border-border bg-card px-6 py-8 lg:block">
                <SectionRoute axis="y" sections={sections} current={currentSection} answers={answers} context={context} onJump={edit} />
              </aside>
            ) : null}

            {done ? (
              <DoneView followUps={done.followUps} usesPorto={Boolean(answers.osSources?.includes('porto'))} onClose={close} />
            ) : (
              <main className="flex min-w-0 flex-1 flex-col">
                <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
                  <div className="sw-zoom mx-auto w-full max-w-2xl space-y-3 px-4 py-6 sm:px-6 sm:py-8 min-[1600px]:max-w-3xl">
                    {items.map((item) => (
                      <div key={item.key}>{item.node}</div>
                    ))}
                  </div>
                </div>

                <div className="shrink-0 border-t border-border bg-card/95 backdrop-blur">
                  <div data-setup-composer className="sw-zoom mx-auto w-full max-w-2xl min-[1600px]:max-w-3xl space-y-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-6">
                    {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
                    {current ? (
                      typing ? (
                        <div className="h-[5.5rem]" />
                      ) : (
                        <AnswerComposer
                          key={currentKey}
                          question={current}
                          initial={initialValue}
                          onSubmit={answer}
                          onBack={previous ? () => edit(previous.id) : undefined}
                        />
                      )
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        {previous ? (
                          <button type="button" onClick={() => edit(previous.id)} className="inline-flex h-10 items-center rounded-lg px-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                            Voltar
                          </button>
                        ) : (
                          <span />
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirming(true)}
                          disabled={applying || typing}
                          className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-6 text-[15px] font-semibold text-primary-foreground shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 disabled:opacity-50"
                        >
                          {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={3} />}
                          Aplicar configurações
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </main>
            )}
          </div>

          <AlertDialog open={confirming} onOpenChange={(value) => !applying && setConfirming(value)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Aplicar na empresa?</AlertDialogTitle>
                <AlertDialogDescription>Pagamento, jornada{answers.osSources?.includes('porto') ? ' e robô do Porto' : ''} passam a seguir estas respostas. Dá para ajustar depois em Configurações.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={applying}>Revisar</AlertDialogCancel>
                <AlertDialogAction
                  disabled={applying}
                  onClick={(event) => {
                    event.preventDefault();
                    void apply();
                  }}
                >
                  {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Aplicar
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ---- Pieces ----------------------------------------------------------------------------------------------------------

function BotAvatar() {
  return (
    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
      <Route className="h-4 w-4" />
    </span>
  );
}

function BotBubble({ children, help, label, fresh }: { children: ReactNode; help?: string; label?: string; fresh?: boolean }) {
  return (
    <div className={cn('flex items-start gap-2.5', fresh && 'sw-enter')}>
      <BotAvatar />
      <div className="max-w-[85%] rounded-2xl rounded-tl-md border border-border bg-card px-4 py-2.5 text-[15px] leading-relaxed text-foreground shadow-[0_1px_2px_#0000000a]">
        <span>{children}</span>
        {help ? (
          <span className="ml-1.5 inline-flex translate-y-[2px] align-baseline">
            <HelpDot text={help} label={label ?? 'Ajuda'} />
          </span>
        ) : null}
      </div>
    </div>
  );
}

function TypingBubble() {
  return (
    <div className="flex items-start gap-2.5" aria-label="Digitando">
      <BotAvatar />
      <div className="sw-typing flex h-10 items-center gap-1 rounded-2xl rounded-tl-md border border-border bg-card px-4 text-muted-foreground">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

function UserBubble({ children, onEdit, label }: { children: ReactNode; onEdit: () => void; label: string }) {
  return (
    <div className="flex justify-end">
      <button
        type="button"
        onClick={onEdit}
        title="Mudar resposta"
        aria-label={`${label}: ${typeof children === 'string' ? children : ''}. Mudar resposta`}
        className="group flex max-w-[85%] items-center gap-2 rounded-2xl rounded-tr-md bg-primary px-4 py-2.5 text-left text-[15px] leading-relaxed text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30"
      >
        <span className="min-w-0 whitespace-pre-line break-words">{children}</span>
        <Pencil className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-80 group-focus-visible:opacity-80" />
      </button>
    </div>
  );
}

function SectionMark({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 pb-1 pt-4" role="separator" aria-label={label}>
      <span className="h-px flex-1 bg-border" />
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === 'idle') return null;
  if (state === 'error') {
    return (
      <span className="hidden items-center gap-1.5 text-xs font-medium text-rose-600 sm:inline-flex">
        <CloudOff className="h-4 w-4" />
        Não salvou
      </span>
    );
  }
  return (
    <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
      {state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudCheck className="h-4 w-4" />}
      {state === 'saving' ? 'Salvando' : 'Salvo'}
    </span>
  );
}

function sectionState(section: SetupSection, current: SetupSection, answers: SetupAnswers, context: SetupContext): 'done' | 'current' | 'next' {
  if (section === current) return 'current';
  const questions = visibleQuestions(answers, context).filter((question) => question.section === section);
  return questions.length && questions.every((question) => isAnswered(answers, question.id)) ? 'done' : 'next';
}

/** The sections as stops on a route; a stop already passed can be clicked to review its answers. */
function SectionRoute({
  axis,
  sections,
  current,
  answers,
  context,
  onJump,
}: {
  axis: 'x' | 'y';
  sections: SetupSection[];
  current: SetupSection;
  answers: SetupAnswers;
  context: SetupContext;
  onJump: (id: SetupQuestionId) => void;
}) {
  const firstOf = (section: SetupSection) => visibleQuestions(answers, context).find((question) => question.section === section);
  return (
    <ol className={cn('sw-route', axis === 'x' ? 'grid' : 'space-y-6')} data-axis={axis} style={axis === 'x' ? { gridTemplateColumns: `repeat(${sections.length}, minmax(0, 1fr))` } : undefined}>
      {sections.map((section, index) => {
        const state = sectionState(section, current, answers, context);
        const info = SETUP_SECTIONS.find((entry) => entry.key === section)!;
        const first = firstOf(section);
        const clickable = state === 'done' && first;
        const content = (
          <>
            <span
              className={cn(
                'sw-route-dot relative z-[1] flex shrink-0 items-center justify-center rounded-full border-2 border-border bg-card font-semibold text-muted-foreground transition',
                axis === 'x' ? 'h-6 w-6 text-[11px]' : 'h-8 w-8 text-xs',
              )}
              data-state={state}
            >
              {state === 'done' ? <Check className={axis === 'x' ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={3} /> : index + 1}
            </span>
            <span className={cn('font-medium', axis === 'x' ? 'mt-1.5 text-[11px] leading-tight' : 'text-sm', state === 'next' ? 'text-muted-foreground' : 'text-foreground')}>{info.label}</span>
          </>
        );
        return (
          <li key={section} className="sw-route-stop" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            {clickable ? (
              <button
                type="button"
                onClick={() => onJump(first.id)}
                className={cn('flex w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', axis === 'x' ? 'flex-col items-center text-center' : 'items-center gap-3 hover:opacity-80')}
                title={`Rever ${info.label}`}
              >
                {content}
              </button>
            ) : (
              <div className={cn('flex', axis === 'x' ? 'flex-col items-center text-center' : 'items-center gap-3')}>{content}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function SummaryCard({ answers, context, onEdit }: { answers: SetupAnswers; context: SetupContext; onEdit: (id: SetupQuestionId) => void }) {
  const groups = summarizeSetup(answers, context);
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card sm:ml-[42px]">
      {groups.map((group) => (
        <section key={group.section} className="border-b border-border last:border-b-0">
          <h3 className="bg-muted/50 px-4 py-2 text-[13px] font-semibold text-foreground">{group.label}</h3>
          <ul className="divide-y divide-border">
            {group.items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => onEdit(item.id)} className="group flex w-full items-start gap-3 px-4 py-2.5 text-left transition hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none">
                  <span className="w-[40%] shrink-0 text-[13px] text-muted-foreground">{item.label}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-line break-words text-[14px] font-medium text-foreground">{item.value}</span>
                  <Pencil className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function DoneView({ followUps, usesPorto, onClose }: { followUps: string[]; usesPorto: boolean; onClose: () => void }) {
  const steps = [
    { href: '/admin/technicians', label: 'Cadastrar os técnicos' },
    ...(usesPorto ? [{ href: '/admin/config-porto', label: 'Conectar o Portal do Prestador' }] : []),
    ...(followUps.some((item) => item.includes('comissão')) ? [{ href: '/admin/configuracoes/pagamento', label: 'Montar o cálculo da comissão' }] : []),
    { href: '/admin/configuracoes/pagamento', label: 'Revisar as configurações' },
  ].filter((step, index, all) => all.findIndex((other) => other.label === step.label) === index);

  return (
    <main className="flex min-w-0 flex-1 items-start justify-center overflow-y-auto px-4 py-10 sm:items-center sm:py-12">
      <div className="sw-enter sw-zoom w-full max-w-md text-center">
        <span className="sw-done-mark mx-auto flex h-16 w-16 items-center justify-center rounded-full text-white shadow-[0_10px_30px_#1f9d7440]">
          <Check className="h-8 w-8" strokeWidth={3} />
        </span>
        <h2 className="mt-5 text-2xl font-semibold tracking-tight">Empresa configurada</h2>
        <p className="mt-1.5 text-[15px] text-muted-foreground">Tudo pode ser ajustado depois em Configurações.</p>
        <ol className="mt-8 space-y-2 text-left">
          {steps.map((step, index) => (
            <li key={step.label}>
              <Link
                href={step.href}
                onClick={onClose}
                className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-[15px] font-medium transition hover:border-primary/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/25"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{index + 1}</span>
                {step.label}
              </Link>
            </li>
          ))}
        </ol>
        <button type="button" onClick={onClose} className="mt-6 inline-flex h-11 items-center rounded-xl px-5 text-sm font-semibold text-muted-foreground transition hover:bg-secondary hover:text-foreground">
          Começar a usar
        </button>
      </div>
    </main>
  );
}
