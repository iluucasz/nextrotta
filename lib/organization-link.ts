/**
 * Rules for the organization's system link (`<slug>.nextrotta.app`), shared by the signup form, the
 * owner panel and the API. Dependency-free so client components can use it.
 *
 * Why the street-address check exists: the signup field used to be labeled "Endereço do seu sistema"
 * right after Cidade/UF, and the browser's address autofill filled it with the street
 * ("Rua Gomes Leal, 440" → "ruagomesleal440"). The label changed, and this catches what still slips by.
 */

const STREET_PREFIXES = [
  'rua', 'avenida', 'av', 'alameda', 'travessa', 'estrada', 'rodovia', 'praca', 'largo', 'viela', 'beco', 'servidao', 'quadra', 'setor',
];

/**
 * "ruagomesleal440", "av-brasil-1200", "rua-10": starts like a street and has a number. A hint, not a
 * rule: "avante2" also matches, so the screens warn once and let the person keep it.
 */
export function looksLikeStreetAddress(slug: string) {
  const value = slug.trim().toLowerCase();
  if (!/\d/.test(value)) return false;
  return STREET_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** "Cadu Lima Manutenção" → "cadu-lima-manutencao" (63 characters at most, as a DNS label). */
export function slugFromName(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
}

export const STREET_ADDRESS_MESSAGE = 'Isso parece o endereço da rua. Aqui vai o nome da empresa, como ela aparece no link.';
