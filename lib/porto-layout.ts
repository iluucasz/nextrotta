// Relative imports only (none needed): shared by the VPS worker and the Next.js app.

/**
 * A Porto screen no longer looks like what the robot expects (missing iframe, a search that
 * ignores the period, a calendar on the wrong month). Thrown by lib/porto-integration so the job
 * can tell "the portal changed, the robot needs a fix on the VPS" apart from ordinary failures.
 */
export class PortoLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PortoLayoutError';
  }
}

/**
 * Playwright's TimeoutError after a successful login almost always means a selector stopped
 * matching — the portal being offline fails earlier, at the login page.
 */
export function isPortoLayoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'PortoLayoutError' || error.name === 'TimeoutError');
}

export const PORTO_LAYOUT_ALERT_TITLE = 'O Portal do Porto parece ter mudado de tela: o robô precisa de ajuste na VPS';

/** "1 empresa afetada" / "3 empresas afetadas". */
export function affectedCompaniesLabel(count: number): string {
  return count === 1 ? '1 empresa afetada' : `${count} empresas afetadas`;
}

/** Fewer unreadable technician-days than this never point to a screen change. */
const LAUDO_LAYOUT_MIN_DAYS = 3;

/**
 * Whether the laudos the robot could not read in one run look like a change of the laudo page.
 * Counted by technician-day, not by service: one technician whose laudos of one day carry no signature
 * date (seen live 14/12/2026: Mgverissimo, 3 services of the same person on 12/12) is that day's data,
 * not the portal. A real change breaks every laudo, so the unreadable days must also be at least as
 * many as the days whose laudo was read.
 */
export function laudoFailuresLookLikeLayoutChange(input: { unreadableDays: number; readDays: number }): boolean {
  return input.unreadableDays >= LAUDO_LAYOUT_MIN_DAYS && input.unreadableDays >= input.readDays;
}
