'use client';

import { useSyncExternalStore } from 'react';
import type { OrganizationSettings } from '@/lib/organization-settings';
import type { SetupAnswers, SetupStatus } from '@/lib/setup-wizard';

export type SetupPayload = {
  status: SetupStatus;
  answers?: SetupAnswers;
  settings?: OrganizationSettings;
  features?: string[] | null;
  organizationName?: string | null;
  impersonating?: boolean;
  ai?: { available: boolean; consented: boolean };
};

type SetupState = { data: SetupPayload | null; open: boolean };

// Every page mounts its own menu (AppShell), so the header icon and the window share this instead of component state.
let state: SetupState = { data: null, open: false };
let loading: Promise<SetupPayload | null> | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<SetupState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

/** Asked once per page load; a finished or unneeded setup stays that way for the session. */
export function loadSetup(): Promise<SetupPayload | null> {
  if (!loading) {
    loading = fetch('/api/organization/setup', { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<SetupPayload>) : null))
      .then((data) => {
        set({ data });
        return data;
      })
      .catch(() => {
        loading = null;
        return null;
      });
  }
  return loading;
}

export function openSetupWizard() {
  set({ open: true });
}

export function closeSetupWizard() {
  set({ open: false });
}

/** The answers kept in memory too, so closing and opening again on another page continues where it stopped. */
export function rememberSetupAnswers(answers: SetupAnswers) {
  if (state.data) state = { ...state, data: { ...state.data, answers } };
}

/** Applied: the icon goes away for good. The window stays open on its "done" screen until closed. */
export function markSetupCompleted() {
  set({ data: { status: 'completed' } });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => state;
const serverSnapshot: SetupState = { data: null, open: false };

export function useSetupState(): SetupState {
  return useSyncExternalStore(subscribe, snapshot, () => serverSnapshot);
}
