'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, Loader2, Send, TriangleAlert } from 'lucide-react';
import { HelpDot, ModalNotice } from '@/components/modal-kit';
import { transcriptOf, type CommissionAiItem, type CommissionProposal } from '@/lib/setup-commission-ai';
import type { CommissionAiAnswer, SetupAnswers } from '@/lib/setup-wizard';
import { cn } from '@/lib/utils';
import { BotBubble, TypingBubble } from './bubbles';

// "É de outro jeito": the AI asks what the company left out and proposes the calculation; the system runs the example
// and the company confirms it. The conversation is kept for the page's life, so closing the window does not lose it.

export type CommissionAiInfo = { available: boolean; consented: boolean };

let saved: { description: string; thread: CommissionAiItem[] } | null = null;
const savedThread = (description: string) => (saved?.description === description ? saved.thread : []);

// The legal pages are on the root domain; the company works on its own subdomain.
function privacyUrl() {
  if (typeof window === 'undefined') return '/privacidade#ia';
  const { protocol, host } = window.location;
  return `${protocol}//${host.split('.').slice(1).join('.')}/privacidade#ia`;
}

const CONSENT_HELP =
  'O texto que você escreveu e as respostas desta conversa vão para o provedor de IA (DeepSeek), fora do Brasil. A NextRotta não usa esses dados para treinar modelos. Evite nomes e CPFs de técnicos.';

/**
 * The AI part of the chat: what goes in the conversation and in the answer area while the current question is the
 * commission calculation. Finishing gives the answer to store (confirmed or skipped).
 */
export function useCommissionAi({
  active,
  answers,
  info,
  onFinish,
  onBack,
}: {
  active: boolean;
  answers: SetupAnswers;
  info: CommissionAiInfo | undefined;
  onFinish: (answer: CommissionAiAnswer) => void;
  onBack?: () => void;
}): { chat: ReactNode; composer: ReactNode; tick: string } {
  const description = answers.commissionOther ?? '';
  const available = Boolean(info?.available);
  const [consented, setConsented] = useState(Boolean(info?.consented));
  const [thread, setThread] = useState<CommissionAiItem[]>(() => savedThread(description));
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');
  const [correcting, setCorrecting] = useState(false);
  const started = useRef<string | null>(null);

  useEffect(() => {
    setThread(savedThread(description));
    setError('');
    setCorrecting(false);
    started.current = null;
  }, [description]);

  useEffect(() => {
    saved = { description, thread };
  }, [description, thread]);

  async function send(next: CommissionAiItem[]) {
    setThread(next);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/organization/setup/commission-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers, thread: next }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.item) throw new Error(data?.error || 'A IA não respondeu agora. Tente de novo ou continue sem ela.');
      setThread([...next, data.item as CommissionAiItem]);
      setCorrecting(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'A IA não respondeu agora.');
    } finally {
      setBusy(false);
    }
  }

  // The AI opens the conversation by itself (once per description).
  useEffect(() => {
    if (!active || !available || !consented || thread.length || started.current === description) return;
    started.current = description;
    void send([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, available, consented, thread.length, description]);

  async function accept() {
    setAccepting(true);
    setError('');
    try {
      const response = await fetch('/api/organization/legal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documents: ['ai_transfer'] }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Não foi possível registrar o aceite.');
      setConsented(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível registrar o aceite.');
    } finally {
      setAccepting(false);
    }
  }

  const skip = () => onFinish({ status: 'skipped', transcript: transcriptOf(thread) });
  const last = thread[thread.length - 1];
  const proposal = last?.role === 'assistant' && last.kind === 'proposal' ? last.proposal : null;
  const confirm = () =>
    proposal &&
    onFinish({ status: 'confirmed', formula: proposal.formula, summary: proposal.summary, unsupported: proposal.unsupported, transcript: transcriptOf(thread) });

  const tick = `${thread.length}:${busy}:${consented}:${correcting}:${error}`;
  if (!active) return { chat: null, composer: null, tick };

  // ---- Conversation --------------------------------------------------------------------------------------------------
  const chat = (
    <div className="space-y-3">
      {!available ? (
        <BotBubble fresh>A IA não está disponível agora. A equipe NextRotta monta o cálculo com você a partir do que você escreveu.</BotBubble>
      ) : !consented ? (
        <BotBubble fresh help={CONSENT_HELP} label="Envio ao provedor de IA">
          Para isso, o que você escreveu vai para o nosso provedor de IA.{' '}
          <a href={privacyUrl()} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-2 hover:underline">
            Como os dados são tratados
          </a>
        </BotBubble>
      ) : null}
      {thread.map((item, index) =>
        item.role === 'user' ? (
          <div key={index} className="flex justify-end">
            <p className="max-w-[85%] whitespace-pre-line break-words rounded-2xl rounded-tr-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed text-primary-foreground">{item.text}</p>
          </div>
        ) : item.kind === 'question' ? (
          <BotBubble key={index} fresh={index === thread.length - 1}>
            {item.text}
          </BotBubble>
        ) : (
          <ProposalCard key={index} proposal={item.proposal} stale={index !== thread.length - 1} />
        ),
      )}
      {busy ? <TypingBubble /> : null}
    </div>
  );

  // ---- Answer area ---------------------------------------------------------------------------------------------------
  let composer: ReactNode;
  if (!available) {
    composer = (
      <Row onBack={onBack}>
        <Primary onClick={skip}>Continuar</Primary>
      </Row>
    );
  } else if (!consented) {
    composer = (
      <div className="space-y-3">
        {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
        <Row onBack={onBack}>
          <Quiet onClick={skip}>Prefiro sem IA</Quiet>
          <Primary onClick={() => void accept()} disabled={accepting}>
            {accepting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Concordo, continuar
          </Primary>
        </Row>
      </div>
    );
  } else if (busy) {
    composer = <div className="h-[5.5rem]" />;
  } else if (error) {
    composer = (
      <div className="space-y-3">
        <ModalNotice tone="error">{error}</ModalNotice>
        <Row onBack={onBack}>
          <Quiet onClick={skip}>Continuar sem a IA</Quiet>
          <Primary onClick={() => void send(thread)}>Tentar de novo</Primary>
        </Row>
      </div>
    );
  } else if (proposal && !correcting) {
    composer = (
      <Row onBack={onBack}>
        <Quiet onClick={() => setCorrecting(true)}>Não, corrigir</Quiet>
        <Primary onClick={confirm}>
          <Check className="h-4 w-4" strokeWidth={3} />
          Está certo
        </Primary>
      </Row>
    );
  } else {
    const options = !correcting && last?.role === 'assistant' && last.kind === 'question' ? last.options ?? [] : [];
    composer = (
      <Reply
        key={thread.length}
        options={options}
        placeholder={correcting ? 'O que está diferente?' : 'Sua resposta'}
        onSend={(text) => void send([...thread, { role: 'user', text }])}
        onSkip={skip}
        onCancel={correcting ? () => setCorrecting(false) : undefined}
        onBack={onBack}
      />
    );
  }
  return { chat, composer, tick };
}

function Row({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      {onBack ? (
        <button type="button" onClick={onBack} aria-label="Voltar" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Voltar</span>
        </button>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function Primary({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 sm:px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function Quiet({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-11 items-center whitespace-nowrap rounded-xl px-3 text-sm font-medium text-muted-foreground sm:px-4 transition hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}

function Reply({
  options,
  placeholder,
  onSend,
  onSkip,
  onCancel,
  onBack,
}: {
  options: string[];
  placeholder: string;
  onSend: (text: string) => void;
  onSkip: () => void;
  onCancel?: () => void;
  onBack?: () => void;
}) {
  const [value, setValue] = useState('');
  const send = () => value.trim() && onSend(value.trim());
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  return (
    <div className="space-y-3">
      {options.length ? (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onSend(option)}
              className="min-h-10 rounded-full border border-border bg-card px-4 py-2 text-left text-sm font-medium transition hover:border-primary/60 hover:bg-primary/[0.03] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/25"
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={1500}
          rows={2}
          autoFocus={!options.length}
          placeholder={options.length ? 'Ou escreva' : placeholder}
          aria-label="Resposta para a IA"
          className="min-h-12 w-full resize-none rounded-xl border border-border bg-background px-4 py-3 text-base leading-snug outline-none transition focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 sm:text-[15px]"
        />
        <button
          type="button"
          onClick={send}
          disabled={!value.trim()}
          aria-label="Enviar"
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30 disabled:opacity-40"
        >
          <Send className="h-[18px] w-[18px]" />
        </button>
      </div>
      <Row onBack={onBack}>
        {onCancel ? <Quiet onClick={onCancel}>Cancelar</Quiet> : null}
        <Quiet onClick={onSkip}>Continuar sem a IA</Quiet>
      </Row>
    </div>
  );
}

/** The calculation as the AI understood it, with the example the system ran on it. */
function ProposalCard({ proposal, stale }: { proposal: CommissionProposal; stale: boolean }) {
  return (
    <div className={cn('sw-enter overflow-hidden sm:ml-[2.625rem] rounded-2xl border bg-card shadow-[0_1px_2px_#0000000a]', stale ? 'border-border opacity-60' : 'border-primary/40')}>
      <div className="space-y-1.5 px-4 pb-3 pt-3.5">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          Cálculo da comissão
          <HelpDot
            label="Cálculo da comissão"
            text="As etapas que a IA montou no modo Personalizado. Os números são de um mês de exemplo e foram calculados pelo próprio sistema, do mesmo jeito que a folha vai calcular. Dá para ajustar depois em Configurações → Pagamento."
          />
        </p>
        <p className="text-[15px] leading-relaxed text-foreground">{proposal.summary}</p>
      </div>

      {proposal.inputs.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-border bg-secondary/40 px-4 py-2 text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">Exemplo</span>
          {proposal.inputs.map((input) => (
            <span key={input.label}>
              {input.label} <span className="font-medium text-foreground tabular-nums">{input.value}</span>
            </span>
          ))}
        </div>
      ) : null}

      <ol className="divide-y divide-border">
        {proposal.steps.map((step, index) => {
          const final = index === proposal.steps.length - 1;
          return (
            <li key={index} className={cn('flex items-start gap-3 px-4 py-2.5', final && 'bg-[#1f9d74]/[0.07]')}>
              <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold', final ? 'bg-[#1f9d74] text-white' : 'bg-primary/10 text-primary')}>{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className={cn('block text-sm leading-tight', final ? 'font-semibold' : 'font-medium')}>{step.label}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{step.description}</span>
              </span>
              <span className={cn('shrink-0 text-sm tabular-nums', final ? 'font-semibold text-[#17805e]' : 'text-foreground')}>{step.value}</span>
            </li>
          );
        })}
      </ol>

      {proposal.unsupported.length ? (
        <div className="flex gap-2.5 border-t border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 text-[13px] leading-snug">
            <p className="font-semibold">O sistema ainda não calcula</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {proposal.unsupported.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="mt-1.5">A equipe NextRotta já foi avisada e vai criar isso para vocês.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
