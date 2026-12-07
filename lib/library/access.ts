// Who sees what in the Biblioteca. Dependency-free: used by the API (the gate), by the screen ("Ver como") and by
// scripts/test-library-access.cjs.
//
// Every folder and document says who sees it (`audience`):
//   'Pasta'          the same as the folder it is in; at the top level, the whole team
//   'Global'         the whole team
//   'Individual'     only the technicians in sharedWith
//   'Administrativo' only the admins
// Admins see everything. A technician sees an item when its resolved access lets them; an item they see inside a
// folder they do not see shows up in the nearest folder above it that they do see (or at the top), so nothing they
// may open is hidden behind a folder they may not.

export type LibraryAudience = 'Pasta' | 'Global' | 'Individual' | 'Administrativo';
export type ResolvedAudience = Exclude<LibraryAudience, 'Pasta'>;

export const LIBRARY_AUDIENCES: LibraryAudience[] = ['Pasta', 'Global', 'Individual', 'Administrativo'];

export type AccessFields = { audience: string; sharedWith: string[] };

export type LibraryFolder = AccessFields & {
  id: string;
  parentId: string | null;
  name: string;
  color: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type LibraryFile = AccessFields & {
  id: string;
  title: string;
  category: string;
  folderId: string | null;
  type: string;
  size: number | null;
  createdAt: string;
  updatedAt: string;
  uploadedBy: string | null;
  /** The address that opens the file through the system (never the private store's). */
  url: string;
};

export type Viewer = { role: 'admin' } | { role: 'technician'; technicianId: string };

export type ResolvedAccess = {
  audience: ResolvedAudience;
  sharedWith: string[];
  /** The folder the access comes from (null: set on the item itself, or the top-level default). */
  inheritedFrom: string | null;
};

/** Any stored or typed value -> one of the four audiences (older rows used free words such as "técnico" or "pessoal"). */
export function normalizeAudience(value: unknown): LibraryAudience {
  const text = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (text === 'pasta' || text === 'inherit') return 'Pasta';
  if (text.includes('admin')) return 'Administrativo';
  if (text.includes('individual') || text.includes('tecnico') || text.includes('colaborador') || text.includes('pessoal')) return 'Individual';
  return 'Global';
}

export function folderMap(folders: LibraryFolder[]): Map<string, LibraryFolder> {
  return new Map(folders.map((folder) => [folder.id, folder]));
}

/**
 * The access that holds for an item in `folderId`: its own, or (for 'Pasta') the one of the first folder above it that
 * sets one. A folder that is gone (archived, or not in the list) makes it admins-only: never wider than intended.
 */
export function resolveAccess(item: AccessFields, folderId: string | null, folders: Map<string, LibraryFolder>): ResolvedAccess {
  let audience = normalizeAudience(item.audience);
  let sharedWith = item.sharedWith ?? [];
  let current = folderId;
  let inheritedFrom: string | null = null;
  const seen = new Set<string>();
  while (audience === 'Pasta') {
    if (!current) return { audience: 'Global', sharedWith: [], inheritedFrom };
    const folder = folders.get(current);
    if (!folder || seen.has(current)) return { audience: 'Administrativo', sharedWith: [], inheritedFrom: current };
    seen.add(current);
    audience = normalizeAudience(folder.audience);
    sharedWith = folder.sharedWith ?? [];
    inheritedFrom = current;
    current = folder.parentId;
  }
  return { audience, sharedWith: audience === 'Individual' ? sharedWith : [], inheritedFrom };
}

export function canSee(viewer: Viewer, access: ResolvedAccess): boolean {
  if (viewer.role === 'admin') return true;
  if (access.audience === 'Global') return true;
  if (access.audience === 'Individual') return Boolean(viewer.technicianId) && access.sharedWith.includes(viewer.technicianId);
  return false;
}

/** The nearest folder at or above `folderId` that is in `visible` (null: the top level). */
function nearestVisible(folderId: string | null, folders: Map<string, LibraryFolder>, visible: Set<string>): string | null {
  let current = folderId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (visible.has(current)) return current;
    seen.add(current);
    current = folders.get(current)?.parentId ?? null;
  }
  return null;
}

/**
 * What one viewer gets: the folders and files they may see, each placed under the nearest folder they also see.
 * Admins get everything as it is.
 */
export function viewFor(viewer: Viewer, folders: LibraryFolder[], files: LibraryFile[]): { folders: LibraryFolder[]; files: LibraryFile[] } {
  if (viewer.role === 'admin') return { folders, files };
  const map = folderMap(folders);
  const visible = new Set(folders.filter((folder) => canSee(viewer, resolveAccess(folder, folder.parentId, map))).map((folder) => folder.id));
  return {
    folders: folders
      .filter((folder) => visible.has(folder.id))
      .map((folder) => ({ ...folder, parentId: nearestVisible(folder.parentId, map, visible) })),
    files: files
      .filter((file) => canSee(viewer, resolveAccess(file, file.folderId, map)))
      .map((file) => ({ ...file, folderId: nearestVisible(file.folderId, map, visible) })),
  };
}

/** The folders from the top down to `folderId` (the breadcrumb). */
export function folderPath(folderId: string | null, folders: Map<string, LibraryFolder>): LibraryFolder[] {
  const path: LibraryFolder[] = [];
  const seen = new Set<string>();
  let current = folderId;
  while (current && !seen.has(current)) {
    const folder = folders.get(current);
    if (!folder) break;
    path.unshift(folder);
    seen.add(current);
    current = folder.parentId;
  }
  return path;
}

/** The ids of every folder inside `folderId`, at any depth (not including itself). */
export function descendantFolderIds(folderId: string, folders: LibraryFolder[]): Set<string> {
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    children.set(folder.parentId, [...(children.get(folder.parentId) ?? []), folder.id]);
  }
  const found = new Set<string>();
  const queue = [...(children.get(folderId) ?? [])];
  while (queue.length) {
    const id = queue.shift() as string;
    if (found.has(id)) continue;
    found.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  return found;
}

/** A folder may go into `targetId` (null: the top level) unless that is itself or one of the folders inside it. */
export function canMoveFolder(folderId: string, targetId: string | null, folders: LibraryFolder[]): boolean {
  if (!targetId) return true;
  if (targetId === folderId) return false;
  return !descendantFolderIds(folderId, folders).has(targetId);
}

/** The technicians an item reaches, for the avatars: everyone with 'all', nobody with 'admins'. */
export function accessSummary(access: ResolvedAccess): { kind: 'all' | 'admins' | 'people'; ids: string[] } {
  if (access.audience === 'Global') return { kind: 'all', ids: [] };
  if (access.audience === 'Administrativo') return { kind: 'admins', ids: [] };
  return { kind: 'people', ids: access.sharedWith };
}

/** "Toda a equipe", "Só administradores", "Nilson", "Nilson e Lucas", "Nilson, Lucas e mais 2". */
export function accessLabel(access: ResolvedAccess, nameOf: (id: string) => string | undefined): string {
  if (access.audience === 'Global') return 'Toda a equipe';
  if (access.audience === 'Administrativo') return 'Só administradores';
  const names = access.sharedWith.map((id) => nameOf(id) ?? 'Técnico removido');
  if (names.length === 0) return 'Ninguém além dos administradores';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} e ${names[1]}`;
  return `${names[0]}, ${names[1]} e mais ${names.length - 2}`;
}

const UNCLASSIFIED = 'Não classificado';

/** The categories to offer: the ones created (with their color) and the ones documents already use, alphabetical. */
export function mergeCategories(
  created: Array<{ name: string; color: string }>,
  files: Array<{ category: string }>,
): Array<{ name: string; color: string | null; count: number }> {
  const byKey = new Map<string, { name: string; color: string | null; count: number }>();
  const key = (name: string) => name.trim().toLocaleLowerCase('pt-BR');
  for (const category of created) byKey.set(key(category.name), { name: category.name, color: category.color, count: 0 });
  for (const file of files) {
    const name = file.category?.trim() || UNCLASSIFIED;
    const entry = byKey.get(key(name)) ?? { name, color: null, count: 0 };
    entry.count += 1;
    byKey.set(key(name), entry);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
