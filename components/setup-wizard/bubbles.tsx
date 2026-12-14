'use client';

import type { ReactNode } from 'react';
import { Route } from 'lucide-react';
import { HelpDot } from '@/components/modal-kit';
import { cn } from '@/lib/utils';

// The assistant's side of the setup chat (also used by the AI that builds the commission).

export function BotAvatar() {
  return (
    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
      <Route className="h-4 w-4" />
    </span>
  );
}

export function BotBubble({ children, help, label, fresh }: { children: ReactNode; help?: string; label?: string; fresh?: boolean }) {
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

export function TypingBubble() {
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
