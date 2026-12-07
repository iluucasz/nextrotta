// "Cada arquivo para um técnico": guesses whose file it is from its name ("NILSON 13o adiantamento.jpg" -> Nilson).
// Only a guess the person sees and can change before sending. Dependency-free (scripts/test-library-access.cjs).

export type MatchTechnician = { id: string; name: string; qra?: string | null };

const words = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,6}$/, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** The little words between names. */
const IGNORED = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/**
 * The technician whose name best matches the file name: every word of a longer part of the name counts more, the QRA
 * counts as a word too. Null when nobody matches or two people tie (better to ask than to send to the wrong one).
 */
export function guessTechnician(fileName: string, technicians: MatchTechnician[]): string | null {
  const fileWords = new Set(words(fileName));
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const technician of technicians) {
    const nameWords = words(technician.name).filter((word) => word.length > 2 && !IGNORED.has(word));
    if (!nameWords.length) continue;
    let score = 0;
    // The first name is what people write on a file; the other names only break ties between two with the same first name.
    if (fileWords.has(nameWords[0])) score += 10;
    for (const word of nameWords.slice(1)) if (fileWords.has(word)) score += 3;
    const qra = technician.qra ? words(technician.qra).join('') : '';
    if (qra.length > 1 && fileWords.has(qra)) score += 8;
    if (score < 8) continue;
    if (!best || score > best.score) {
      best = { id: technician.id, score };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }
  return best && !tie ? best.id : null;
}
