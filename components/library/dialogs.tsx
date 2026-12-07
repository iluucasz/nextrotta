'use client';

// The Biblioteca's dialogs: a folder (new or edited), a file's details, moving, the categories and the confirmations.
import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Home, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MODAL_BODY_CLASS, MODAL_FOOTER_CLASS, MODAL_HEADER_CLASS, MODAL_TITLE_CLASS, ModalNotice, ModalSection } from '@/components/modal-kit';
import {
  accessLabel,
  canMoveFolder,
  folderMap,
  normalizeAudience,
  resolveAccess,
  type AccessFields,
  type LibraryFile,
  type LibraryFolder,
} from '@/lib/library/access';
import { LIBRARY_COLORS, libraryColor } from '@/lib/library/palette';
import { AccessPicker, type AccessValue } from './access-picker';
import { call, CategoryDot, FolderGlyph, type Category, type Technician } from './kit';

export const FIELD = 'lb-input';

/** The folders in tree order with their depth, for pickers and the side tree. */
export function folderTree(folders: LibraryFolder[]): Array<{ folder: LibraryFolder; depth: number }> {
  const known = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, LibraryFolder[]>();
  for (const folder of folders) {
    const parent = folder.parentId && known.has(folder.parentId) ? folder.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), folder]);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const out: Array<{ folder: LibraryFolder; depth: number }> = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      out.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** What "Igual à pasta" gives inside `folderId` today, in words. */
export function inheritedLabel(folderId: string | null, folders: LibraryFolder[], technicians: Map<string, Technician>): string {
  const access = resolveAccess({ audience: 'Pasta', sharedWith: [] }, folderId, folderMap(folders));
  return accessLabel(access, (id) => technicians.get(id)?.name);
}

const toValue = (item: AccessFields): AccessValue => ({ audience: normalizeAudience(item.audience), sharedWith: item.sharedWith ?? [] });

function Shell({
  title,
  description,
  children,
  footer,
  onClose,
  wide = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className={`flex max-h-[92vh] flex-col gap-0 p-0 ${wide ? 'sm:max-w-2xl' : 'sm:max-w-xl'}`}>
        <DialogHeader className={MODAL_HEADER_CLASS}>
          <DialogTitle className={MODAL_TITLE_CLASS}>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        <div className={`${MODAL_BODY_CLASS} lb-modal space-y-6`}>{children}</div>
        <DialogFooter className={MODAL_FOOTER_CLASS}>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Actions({ busy, label, disabled, onCancel, onSave }: { busy: boolean; label: string; disabled?: boolean; onCancel: () => void; onSave: () => void }) {
  return (
    <>
      <button type="button" className="lb-btn" onClick={onCancel} disabled={busy}>
        Cancelar
      </button>
      <button type="button" className="lb-btn is-dark" onClick={onSave} disabled={busy || disabled}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        {label}
      </button>
    </>
  );
}

export function ColorSwatches({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Cor" className="lb-swatches">
      {LIBRARY_COLORS.map((color) => (
        <button
          key={color.key}
          type="button"
          role="radio"
          aria-checked={value === color.key}
          aria-label={color.label}
          title={color.label}
          style={{ background: color.ink }}
          onClick={() => onChange(color.key)}
        >
          {value === color.key ? <Check size={14} /> : null}
        </button>
      ))}
    </div>
  );
}

export function accessError(value: AccessValue): string {
  return value.audience === 'Individual' && value.sharedWith.length === 0 ? 'Marque ao menos um técnico.' : '';
}

/** A new folder (folder = null, created inside parentId) or one being changed. */
export function FolderDialog({
  folder,
  parentId,
  folders,
  technicians,
  onClose,
  onSaved,
}: {
  folder: LibraryFolder | null;
  parentId: string | null;
  folders: LibraryFolder[];
  technicians: Technician[];
  onClose: () => void;
  onSaved: (folder: LibraryFolder) => void;
}) {
  const [name, setName] = useState(folder?.name ?? '');
  const [color, setColor] = useState(folder?.color ?? 'violet');
  const [access, setAccess] = useState<AccessValue>(folder ? toValue(folder) : { audience: 'Pasta', sharedWith: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const byId = useMemo(() => new Map(technicians.map((technician) => [technician.id, technician])), [technicians]);
  const where = folder ? folder.parentId : parentId;

  async function save() {
    const problem = !name.trim() ? 'Dê um nome à pasta.' : accessError(access);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify({ name, color, audience: access.audience, sharedWith: access.sharedWith, ...(folder ? {} : { parentId }) });
      const result = folder
        ? await call<{ folder: LibraryFolder }>(`/api/library/folders/${folder.id}`, { method: 'PATCH', body })
        : await call<{ folder: LibraryFolder }>('/api/library/folders', { method: 'POST', body });
      onSaved(result.folder);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível salvar.');
      setBusy(false);
    }
  }

  return (
    <Shell
      title={folder ? 'Editar pasta' : 'Nova pasta'}
      onClose={onClose}
      footer={<Actions busy={busy} label={folder ? 'Salvar' : 'Criar pasta'} onCancel={onClose} onSave={() => void save()} />}
    >
      <div className="lb-folder-head">
        <FolderGlyph color={color} size={56} />
        <input
          autoFocus
          className={`${FIELD} is-title`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => (event.key === 'Enter' ? void save() : undefined)}
          placeholder="Nome da pasta"
          aria-label="Nome da pasta"
          maxLength={80}
        />
      </div>
      <ModalSection title="Cor">
        <ColorSwatches value={color} onChange={setColor} />
      </ModalSection>
      <ModalSection title="Quem vê" help="Vale para a pasta e para o que estiver dentro dela marcado como “Igual à pasta”.">
        <AccessPicker value={access} onChange={setAccess} technicians={technicians} inheritLabel={inheritedLabel(where, folders, byId)} />
      </ModalSection>
      {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
    </Shell>
  );
}

/** A category typed or picked from the ones in use. */
export function CategoryField({ value, onChange, categories }: { value: string; onChange: (value: string) => void; categories: Category[] }) {
  const quick = categories.filter((category) => category.name !== 'Não classificado').slice(0, 10);
  return (
    <div className="space-y-2.5">
      <input className={FIELD} value={value} onChange={(event) => onChange(event.target.value)} list="lb-category-list" placeholder="Sem categoria" aria-label="Categoria" maxLength={60} />
      <datalist id="lb-category-list">
        {categories.map((category) => (
          <option key={category.name} value={category.name} />
        ))}
      </datalist>
      {quick.length ? (
        <div className="lb-chip-row">
          {quick.map((category) => (
            <button
              key={category.name}
              type="button"
              className={`lb-chip${value.trim().toLocaleLowerCase('pt-BR') === category.name.toLocaleLowerCase('pt-BR') ? ' is-on' : ''}`}
              onClick={() => onChange(category.name)}
            >
              <CategoryDot name={category.name} color={category.color} />
              {category.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A file's name, category and who sees it. */
export function FileDialog({
  file,
  folders,
  categories,
  technicians,
  onClose,
  onSaved,
}: {
  file: LibraryFile;
  folders: LibraryFolder[];
  categories: Category[];
  technicians: Technician[];
  onClose: () => void;
  onSaved: (file: LibraryFile) => void;
}) {
  const [title, setTitle] = useState(file.title);
  const [category, setCategory] = useState(file.category === 'Não classificado' ? '' : file.category);
  const [access, setAccess] = useState<AccessValue>(toValue(file));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const byId = useMemo(() => new Map(technicians.map((technician) => [technician.id, technician])), [technicians]);

  async function save() {
    const problem = !title.trim() ? 'Dê um nome ao arquivo.' : accessError(access);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const result = await call<{ file: LibraryFile }>(`/api/documents/${file.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title, category, audience: access.audience, sharedWith: access.sharedWith }),
      });
      onSaved(result.file);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível salvar.');
      setBusy(false);
    }
  }

  return (
    <Shell title="Editar arquivo" onClose={onClose} footer={<Actions busy={busy} label="Salvar" onCancel={onClose} onSave={() => void save()} />}>
      <ModalSection title="Nome">
        <input className={FIELD} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} aria-label="Nome" />
      </ModalSection>
      <ModalSection title="Categoria">
        <CategoryField value={category} onChange={setCategory} categories={categories} />
      </ModalSection>
      <ModalSection title="Quem vê">
        <AccessPicker value={access} onChange={setAccess} technicians={technicians} inheritLabel={inheritedLabel(file.folderId, folders, byId)} />
      </ModalSection>
      {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
    </Shell>
  );
}

export type MoveItem = { kind: 'folder' | 'file'; id: string; name: string; folderId: string | null; access: AccessFields };

/** Where the items go: a folder tree to pick from. Says so when moving changes who sees an item. */
export function MoveDialog({
  items,
  initialTarget,
  folders,
  technicians,
  onClose,
  onMoved,
}: {
  items: MoveItem[];
  initialTarget?: string | null;
  folders: LibraryFolder[];
  technicians: Technician[];
  onClose: () => void;
  onMoved: () => void;
}) {
  const [target, setTarget] = useState<string | null | undefined>(initialTarget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tree = useMemo(() => folderTree(folders), [folders]);
  const map = useMemo(() => folderMap(folders), [folders]);
  const byId = useMemo(() => new Map(technicians.map((technician) => [technician.id, technician])), [technicians]);
  const blocked = (folderId: string) => items.some((item) => item.kind === 'folder' && !canMoveFolder(item.id, folderId, folders));

  // Moving only changes who sees an item that follows its folder; the message names the first one that changes.
  const change = useMemo(() => {
    if (target === undefined) return null;
    for (const item of items) {
      const before = resolveAccess(item.access, item.folderId, map);
      const after = resolveAccess(item.access, target, map);
      const name = (id: string) => byId.get(id)?.name;
      const from = accessLabel(before, name);
      const to = accessLabel(after, name);
      if (from !== to) return { name: item.name, from, to };
    }
    return null;
  }, [items, target, map, byId]);

  async function move() {
    if (target === undefined) return;
    setBusy(true);
    setError('');
    try {
      for (const item of items) {
        const url = item.kind === 'folder' ? `/api/library/folders/${item.id}` : `/api/documents/${item.id}`;
        await call(url, { method: 'PATCH', body: JSON.stringify(item.kind === 'folder' ? { parentId: target } : { folderId: target }) });
      }
      onMoved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível mover.');
      setBusy(false);
    }
  }

  const title = items.length === 1 ? `Mover “${items[0].name}”` : `Mover ${items.length} itens`;
  return (
    <Shell title={title} onClose={onClose} footer={<Actions busy={busy} label="Mover aqui" disabled={target === undefined} onCancel={onClose} onSave={() => void move()} />}>
      <ul className="lb-move-list" role="radiogroup" aria-label="Destino">
        <li>
          <button type="button" role="radio" aria-checked={target === null} className={target === null ? 'is-on' : ''} onClick={() => setTarget(null)}>
            <Home size={17} />
            Biblioteca
          </button>
        </li>
        {tree.map(({ folder, depth }) => {
          const disabled = blocked(folder.id);
          return (
            <li key={folder.id}>
              <button
                type="button"
                role="radio"
                aria-checked={target === folder.id}
                className={target === folder.id ? 'is-on' : ''}
                disabled={disabled}
                style={{ paddingLeft: 14 + depth * 22 }}
                onClick={() => setTarget(folder.id)}
              >
                {depth ? <ChevronRight size={13} className="lb-move-branch" /> : null}
                <FolderGlyph color={folder.color} size={22} />
                {folder.name}
              </button>
            </li>
          );
        })}
      </ul>
      {change ? (
        <ModalNotice tone="warning">
          Quem vê “{change.name}” muda de <strong>{change.from}</strong> para <strong>{change.to}</strong>.
        </ModalNotice>
      ) : null}
      {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
    </Shell>
  );
}

/** The categories: add one, recolor, rename (the documents follow) or take one out (its documents stay, without category). */
export function CategoriesDialog({ categories, onClose, onChanged }: { categories: Category[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('blue');
  const [editing, setEditing] = useState<{ previous: string; name: string; color: string } | null>(null);
  const [removing, setRemoving] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = categories.filter((category) => category.name !== 'Não classificado');

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await onChanged();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível salvar.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    if (!newName.trim()) return setError('Dê um nome à categoria.');
    if (await run(() => call('/api/library/categories', { method: 'POST', body: JSON.stringify({ name: newName, color: newColor }) }))) setNewName('');
  }

  async function saveEdit() {
    if (!editing) return;
    if (await run(() => call('/api/library/categories', { method: 'POST', body: JSON.stringify({ name: editing.name, color: editing.color, previousName: editing.previous }) }))) setEditing(null);
  }

  return (
    <Shell title="Categorias" onClose={onClose} wide footer={<button type="button" className="lb-btn is-dark" onClick={onClose}>Pronto</button>}>
      <div className="lb-cat-new">
        <input
          className={FIELD}
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => (event.key === 'Enter' ? void add() : undefined)}
          placeholder="Nova categoria"
          aria-label="Nova categoria"
          maxLength={60}
        />
        <ColorSwatches value={newColor} onChange={setNewColor} />
        <button type="button" className="lb-btn is-dark" onClick={() => void add()} disabled={busy}>
          <Plus size={16} /> Adicionar
        </button>
      </div>

      {list.length === 0 ? <p className="lb-quiet">Nenhuma categoria ainda.</p> : null}
      <ul className="lb-cat-list">
        {list.map((category) =>
          editing?.previous === category.name ? (
            <li key={category.name} className="is-editing">
              <input
                autoFocus
                className={FIELD}
                value={editing.name}
                onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                onKeyDown={(event) => (event.key === 'Enter' ? void saveEdit() : undefined)}
                aria-label="Nome da categoria"
                maxLength={60}
              />
              <ColorSwatches value={editing.color} onChange={(color) => setEditing({ ...editing, color })} />
              <div className="lb-cat-actions">
                <button type="button" className="lb-btn" onClick={() => setEditing(null)} disabled={busy}>
                  Cancelar
                </button>
                <button type="button" className="lb-btn is-dark" onClick={() => void saveEdit()} disabled={busy}>
                  Salvar
                </button>
              </div>
            </li>
          ) : (
            <li key={category.name}>
              <span className="lb-cat-name">
                <CategoryDot name={category.name} color={category.color} />
                {category.name}
              </span>
              <span className="lb-quiet">{category.count === 1 ? '1 arquivo' : `${category.count} arquivos`}</span>
              <div className="lb-cat-actions">
                <button
                  type="button"
                  className="lb-icon-btn"
                  aria-label={`Editar ${category.name}`}
                  onClick={() => setEditing({ previous: category.name, name: category.name, color: libraryColor(category.color, category.name).key })}
                >
                  <Pencil size={15} />
                </button>
                <button type="button" className="lb-icon-btn" aria-label={`Tirar ${category.name}`} onClick={() => setRemoving(category)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}

      {removing ? (
        <Confirm
          title={`Tirar “${removing.name}”?`}
          description={removing.count ? `Os ${removing.count === 1 ? '1 arquivo dela fica' : `${removing.count} arquivos dela ficam`} sem categoria. Nenhum arquivo sai da biblioteca.` : 'Ela sai da lista.'}
          action="Tirar categoria"
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            await run(() => call(`/api/library/categories?name=${encodeURIComponent(removing.name)}`, { method: 'DELETE' }));
            setRemoving(null);
          }}
        />
      ) : null}
    </Shell>
  );
}

export function Confirm({
  title,
  description,
  action,
  danger = false,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  action: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => (!open && !busy ? onCancel() : undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            className={danger ? 'bg-destructive text-white hover:bg-destructive/90' : undefined}
            disabled={busy}
            onClick={async (event) => {
              event.preventDefault();
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : null}
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
