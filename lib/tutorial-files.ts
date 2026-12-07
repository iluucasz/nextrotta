/**
 * Tutorial videos kept in our own private Blob store (instead of YouTube), by page name. The file is uploaded once by
 * hand (pathname below) and served to any signed-in person by `GET /api/tutorials/[page]`, in byte ranges so the
 * player can seek. No organization data: these are the same for every company and are not counted in anyone's storage.
 */
export const TUTORIAL_FILES: Record<string, string> = {
  biblioteca: 'tutorials/biblioteca.mp4',
};

/** Largest piece sent per request (keeps every response well under Vercel's 4.5 MB body limit). */
export const TUTORIAL_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * The byte range to ask the store for, from the browser's `Range` header, capped at `TUTORIAL_CHUNK_BYTES`
 * ("bytes=a-b" / "bytes=a-" / "bytes=-n"; anything else, or none, = from the start). The store clamps the end to the
 * file size and answers 416 when the start is past it.
 */
export function tutorialRange(header: string | null): string {
  const match = header?.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return `bytes=0-${TUTORIAL_CHUNK_BYTES - 1}`;
  if (!match[1]) return `bytes=-${Math.min(Number(match[2]), TUTORIAL_CHUNK_BYTES)}`;
  const start = Number(match[1]);
  const last = start + TUTORIAL_CHUNK_BYTES - 1;
  const end = match[2] ? Math.min(Number(match[2]), last) : last;
  return end < start ? `bytes=${start}-${last}` : `bytes=${start}-${end}`;
}
