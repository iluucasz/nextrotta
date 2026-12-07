// The colors a folder or a category may take in the Biblioteca (stored by key, never by hex). Dependency-free.

export type LibraryColor = { key: string; label: string; ink: string; soft: string };

export const LIBRARY_COLORS: LibraryColor[] = [
  { key: 'violet', label: 'Roxo', ink: '#6d5ce8', soft: '#efecfe' },
  { key: 'blue', label: 'Azul', ink: '#2f6fe4', soft: '#e8f0fd' },
  { key: 'teal', label: 'Verde-água', ink: '#0f9488', soft: '#e3f5f3' },
  { key: 'green', label: 'Verde', ink: '#2f9a5a', soft: '#e6f5ec' },
  { key: 'amber', label: 'Âmbar', ink: '#c98a0b', soft: '#fdf3dc' },
  { key: 'orange', label: 'Laranja', ink: '#dd6b20', soft: '#fdede1' },
  { key: 'rose', label: 'Rosa', ink: '#d6457a', soft: '#fce8f0' },
  { key: 'slate', label: 'Cinza', ink: '#5b6478', soft: '#eef0f4' },
];

const BY_KEY = new Map(LIBRARY_COLORS.map((color) => [color.key, color]));

export function isLibraryColor(value: unknown): value is string {
  return typeof value === 'string' && BY_KEY.has(value);
}

/** The stored color, or one picked from the name so an uncolored category keeps the same color on every visit. */
export function libraryColor(key: string | null | undefined, name = ''): LibraryColor {
  if (key && BY_KEY.has(key)) return BY_KEY.get(key) as LibraryColor;
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return LIBRARY_COLORS[hash % LIBRARY_COLORS.length];
}
