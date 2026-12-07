'use client';

// The Biblioteca, like a drive: folders inside folders, files dropped anywhere on the page, who sees each item, categories
// and a trash. The admin screen (/admin/library) and the technician's (/dashboard/library) are this same component; the
// technician only gets what the API lets them see and no way to change it. Rules in lib/library/access.ts.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowDownUp,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Home,
  LayoutGrid,
  List,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Tags,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TutorialVideoButton } from '@/components/tutorial-video';
import { HelpDot } from '@/components/modal-kit';
import {
  descendantFolderIds,
  folderMap,
  folderPath,
  mergeCategories,
  resolveAccess,
  viewFor,
  accessLabel,
  type LibraryFile,
  type LibraryFolder,
} from '@/lib/library/access';
import { CategoriesDialog, Confirm, FileDialog, FolderDialog, folderTree, MoveDialog, type MoveItem } from './dialogs';
import { AccessFaces, brDate, call, CategoryDot, FileGlyph, fileKind, fileSize, FolderGlyph, isImage, type Category, type LibraryData, type Technician } from './kit';
import { PreviewDialog } from './preview';
import { UploadDialog, UploadTray, useUploads } from './upload';
import './library.css';

type Place = { kind: 'folder'; id: string | null } | { kind: 'recent' } | { kind: 'trash' };
type Layout = 'grid' | 'list';
type Sort = 'recent' | 'name';
type Trash = { folders: Array<LibraryFolder & { deletedAt: string }>; files: Array<LibraryFile & { deletedAt: string }> };
type DragItem = { kind: 'folder' | 'file'; id: string };

const LAYOUT_KEY = 'nr-library-layout';
const DRAG_TYPE = 'application/x-nr-library';
const norm = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function readPlace(): Place {
  if (typeof window === 'undefined') return { kind: 'folder', id: null };
  const params = new URLSearchParams(window.location.search);
  if (params.get('ver') === 'recentes') return { kind: 'recent' };
  if (params.get('ver') === 'lixeira') return { kind: 'trash' };
  return { kind: 'folder', id: params.get('pasta') };
}

function placeUrl(place: Place): string {
  const params = new URLSearchParams(window.location.search);
  params.delete('pasta');
  params.delete('ver');
  if (place.kind === 'recent') params.set('ver', 'recentes');
  if (place.kind === 'trash') params.set('ver', 'lixeira');
  if (place.kind === 'folder' && place.id) params.set('pasta', place.id);
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}`;
}

export function LibraryApp({ mode }: { mode: 'admin' | 'technician' }) {
  const [data, setData] = useState<LibraryData | null>(null);
  const [error, setError] = useState('');
  const [place, setPlace] = useState<Place>({ kind: 'folder', id: null });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>('grid');
  const [sort, setSort] = useState<Sort>('recent');
  const [viewAs, setViewAs] = useState('');
  const [trash, setTrash] = useState<Trash | null>(null);
  const [dragFiles, setDragFiles] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragItem = useRef<DragItem | null>(null);
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const [folderDialog, setFolderDialog] = useState<{ folder: LibraryFolder | null; parentId: string | null } | null>(null);
  const [fileDialog, setFileDialog] = useState<LibraryFile | null>(null);
  const [moveDialog, setMoveDialog] = useState<{ items: MoveItem[]; target?: string | null } | null>(null);
  const [archive, setArchive] = useState<{ kind: 'folder' | 'file'; id: string; name: string; inside: number } | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<{ files: File[]; folderId: string | null } | null>(null);
  const [preview, setPreview] = useState<{ file: LibraryFile; list: LibraryFile[] } | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const next = await call<LibraryData>('/api/library');
      setData(next);
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível carregar a biblioteca.');
    }
  }, []);

  const loadTrash = useCallback(async () => {
    try {
      setTrash(await call<Trash>('/api/library?trash=1'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível abrir a lixeira.');
    }
  }, []);

  useEffect(() => {
    void load();
    setPlace(readPlace());
    const stored = window.localStorage.getItem(LAYOUT_KEY);
    if (stored === 'list' || stored === 'grid') setLayout(stored);
    const onPop = () => setPlace(readPlace());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [load]);

  useEffect(() => {
    if (place.kind === 'trash' && mode === 'admin') void loadTrash();
  }, [place, mode, loadTrash]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const uploads = useUploads(load);

  function go(next: Place) {
    setPlace(next);
    setQuery('');
    setCategory(null);
    window.history.pushState(null, '', placeUrl(next));
  }

  function changeLayout(next: Layout) {
    setLayout(next);
    window.localStorage.setItem(LAYOUT_KEY, next);
  }

  // ---------- what this screen shows

  const technicians = useMemo(() => data?.technicians ?? [], [data]);
  const techMap = useMemo(() => new Map<string, Technician>(technicians.map((technician) => [technician.id, technician])), [technicians]);
  const isAdmin = mode === 'admin' && data?.viewer === 'admin';
  const readOnly = !isAdmin || Boolean(viewAs);
  // Who else gets a file is the admins' business: the technician's screen never shows it.
  const showAccess = isAdmin;

  const view = useMemo(() => {
    if (!data) return { folders: [] as LibraryFolder[], files: [] as LibraryFile[] };
    const base = isAdmin && viewAs ? viewFor({ role: 'technician', technicianId: viewAs }, data.folders, data.files) : { folders: data.folders, files: data.files };
    // A file or folder whose folder is not in the list (archived by a restore, say) shows at the top level.
    const known = new Set(base.folders.map((folder) => folder.id));
    return {
      folders: base.folders.map((folder) => (folder.parentId && !known.has(folder.parentId) ? { ...folder, parentId: null } : folder)),
      files: base.files.map((file) => (file.folderId && !known.has(file.folderId) ? { ...file, folderId: null } : file)),
    };
  }, [data, isAdmin, viewAs]);

  const map = useMemo(() => folderMap(view.folders), [view.folders]);
  // The access is always worked out on the full tree (what the folder really says), not on the "Ver como" view.
  const fullMap = useMemo(() => folderMap(data?.folders ?? []), [data]);
  const categories: Category[] = useMemo(() => mergeCategories(data?.categories ?? [], view.files), [data, view.files]);
  const categoryColor = useCallback(
    (name: string) => categories.find((entry) => entry.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))?.color ?? null,
    [categories],
  );

  const currentFolderId = place.kind === 'folder' && place.id && map.has(place.id) ? place.id : null;
  const path = useMemo(() => folderPath(currentFolderId, map), [currentFolderId, map]);
  const tree = useMemo(() => folderTree(view.folders), [view.folders]);

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const folder of view.folders) if (folder.parentId) result.set(folder.parentId, (result.get(folder.parentId) ?? 0) + 1);
    for (const file of view.files) if (file.folderId) result.set(file.folderId, (result.get(file.folderId) ?? 0) + 1);
    return result;
  }, [view]);

  const searching = query.trim().length > 0;
  const sortFiles = useCallback(
    (list: LibraryFile[]) =>
      [...list].sort((a, b) => (sort === 'name' ? a.title.localeCompare(b.title, 'pt-BR', { numeric: true }) : b.updatedAt.localeCompare(a.updatedAt))),
    [sort],
  );

  const shown = useMemo(() => {
    const byCategory = (file: LibraryFile) => !category || norm(file.category) === norm(category);
    if (searching) {
      const text = norm(query.trim());
      const folders = view.folders.filter((folder) => norm(folder.name).includes(text));
      const files = view.files.filter((file) => {
        const people = file.sharedWith.map((id) => techMap.get(id)?.name ?? '').join(' ');
        return byCategory(file) && norm(`${file.title} ${file.category} ${file.uploadedBy ?? ''} ${people}`).includes(text);
      });
      return { folders, files: sortFiles(files), flat: true };
    }
    if (place.kind === 'recent') {
      return { folders: [], files: [...view.files].filter(byCategory).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 40), flat: true };
    }
    return {
      folders: view.folders.filter((folder) => folder.parentId === currentFolderId).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true })),
      files: sortFiles(view.files.filter((file) => file.folderId === currentFolderId && byCategory(file))),
      flat: false,
    };
  }, [searching, query, place.kind, view, currentFolderId, category, techMap, sortFiles]);

  // The category chips of the place being looked at (all of them in the search and in Recentes).
  const placeCategories = useMemo(() => {
    const files = searching || place.kind === 'recent' ? view.files : view.files.filter((file) => file.folderId === currentFolderId);
    return mergeCategories([], files).map((entry) => ({ ...entry, color: categoryColor(entry.name) }));
  }, [searching, place.kind, view.files, currentFolderId, categoryColor]);

  // ---------- actions

  function openFiles(list: FileList | File[] | null, folderId: string | null) {
    const files = Array.from(list ?? []);
    if (!files.length || readOnly) return;
    setUploadFiles({ files, folderId });
  }

  const moveItemOf = (item: DragItem): MoveItem | null => {
    if (item.kind === 'folder') {
      const folder = data?.folders.find((entry) => entry.id === item.id);
      return folder ? { kind: 'folder', id: folder.id, name: folder.name, folderId: folder.parentId, access: folder } : null;
    }
    const file = data?.files.find((entry) => entry.id === item.id);
    return file ? { kind: 'file', id: file.id, name: file.title, folderId: file.folderId, access: file } : null;
  };

  /** Dropped on a folder: moved at once when nobody gains or loses the item, otherwise through the dialog that says so. */
  async function dropOn(item: DragItem, target: string | null) {
    const move = moveItemOf(item);
    if (!move || move.folderId === target || (item.kind === 'folder' && (item.id === target || (target && descendantFolderIds(item.id, data?.folders ?? []).has(target))))) return;
    const name = (id: string) => techMap.get(id)?.name;
    const before = accessLabel(resolveAccess(move.access, move.folderId, fullMap), name);
    const after = accessLabel(resolveAccess(move.access, target, fullMap), name);
    if (before !== after) return setMoveDialog({ items: [move], target });
    try {
      const url = item.kind === 'folder' ? `/api/library/folders/${item.id}` : `/api/documents/${item.id}`;
      await call(url, { method: 'PATCH', body: JSON.stringify(item.kind === 'folder' ? { parentId: target } : { folderId: target }) });
      setNotice(`“${move.name}” foi para ${target ? fullMap.get(target)?.name : 'Biblioteca'}.`);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível mover.');
    }
  }

  function dropZone(target: string | null) {
    if (readOnly) return {};
    const key = target ?? 'root';
    return {
      onDragOver: (event: DragEvent) => {
        if (!dragItem.current && !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = dragItem.current ? 'move' : 'copy';
        if (dropTarget !== key) setDropTarget(key);
      },
      onDragLeave: () => setDropTarget((current) => (current === key ? null : current)),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        setDropTarget(null);
        setDragFiles(false);
        dragDepth.current = 0;
        const item = dragItem.current;
        dragItem.current = null;
        if (item) void dropOn(item, target);
        else openFiles(event.dataTransfer.files, target);
      },
      'data-drop': dropTarget === key ? 'on' : undefined,
    };
  }

  function dragSource(item: DragItem) {
    if (readOnly) return {};
    return {
      draggable: true,
      onDragStart: (event: DragEvent) => {
        dragItem.current = item;
        event.dataTransfer.setData(DRAG_TYPE, item.id);
        event.dataTransfer.effectAllowed = 'move';
      },
      onDragEnd: () => {
        dragItem.current = null;
        setDropTarget(null);
      },
    };
  }

  // Files from the computer dragged over the page: the whole canvas becomes a drop zone.
  const pageDrop = readOnly
    ? {}
    : {
        onDragEnter: (event: DragEvent) => {
          if (dragItem.current || !event.dataTransfer.types.includes('Files')) return;
          dragDepth.current += 1;
          setDragFiles(true);
        },
        onDragLeave: () => {
          if (dragItem.current) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragFiles(false);
        },
        onDragOver: (event: DragEvent) => {
          if (dragItem.current || !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
        },
        onDrop: (event: DragEvent) => {
          if (dragItem.current) return;
          event.preventDefault();
          dragDepth.current = 0;
          setDragFiles(false);
          openFiles(event.dataTransfer.files, currentFolderId);
        },
      };

  function askArchive(kind: 'folder' | 'file', id: string) {
    if (kind === 'folder') {
      const folder = data?.folders.find((entry) => entry.id === id);
      if (!folder) return;
      const inside = descendantFolderIds(id, data?.folders ?? []);
      const files = (data?.files ?? []).filter((file) => file.folderId === id || (file.folderId && inside.has(file.folderId))).length;
      setArchive({ kind, id, name: folder.name, inside: files + inside.size });
    } else {
      const file = data?.files.find((entry) => entry.id === id);
      if (file) setArchive({ kind, id, name: file.title, inside: 0 });
    }
  }

  async function doArchive() {
    if (!archive) return;
    try {
      if (archive.kind === 'folder') await call(`/api/library/folders/${archive.id}`, { method: 'DELETE' });
      else await call(`/api/documents?id=${encodeURIComponent(archive.id)}`, { method: 'DELETE' });
      if (archive.kind === 'folder' && path.some((folder) => folder.id === archive.id)) go({ kind: 'folder', id: fullMap.get(archive.id)?.parentId ?? null });
      setPreview(null);
      setNotice(`“${archive.name}” foi para a lixeira.`);
      setArchive(null);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível mover para a lixeira.');
      setArchive(null);
    }
  }

  async function restore(kind: 'folder' | 'file', id: string, name: string) {
    try {
      await call(kind === 'folder' ? `/api/library/folders/${id}` : `/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify({ restore: true }) });
      setNotice(`“${name}” voltou para a biblioteca.`);
      await Promise.all([load(), loadTrash()]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível restaurar.');
    }
  }

  // ---------- pieces

  function itemMenu(kind: 'folder' | 'file', id: string) {
    const file = kind === 'file' ? view.files.find((entry) => entry.id === id) : null;
    const folder = kind === 'folder' ? fullMap.get(id) : null;
    // A folder only opens for whoever cannot change it, and a click on it already does that.
    if (folder && readOnly) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="lb-more" aria-label="Mais ações" onClick={(event) => event.stopPropagation()}>
            <MoreVertical size={17} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(event) => event.stopPropagation()}>
          {folder ? (
            <DropdownMenuItem onSelect={() => go({ kind: 'folder', id })}>
              <FolderOpen size={15} /> Abrir
            </DropdownMenuItem>
          ) : null}
          {file ? (
            <>
              <DropdownMenuItem onSelect={() => setPreview({ file, list: shown.files })}>
                <Eye size={15} /> Ver
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={`${file.url}?download=1`}>
                  <Download size={15} /> Baixar
                </a>
              </DropdownMenuItem>
            </>
          ) : null}
          {!readOnly ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => (folder ? setFolderDialog({ folder, parentId: folder.parentId }) : file ? setFileDialog(file) : undefined)}>
                <Pencil size={15} /> {folder ? 'Editar pasta' : 'Editar'}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  const item = moveItemOf({ kind, id });
                  if (item) setMoveDialog({ items: [item] });
                }}
              >
                <FolderInput size={15} /> Mover
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-rose-600 focus:text-rose-700" onSelect={() => askArchive(kind, id)}>
                <Trash2 size={15} /> Mover para a lixeira
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function folderTile(folder: LibraryFolder) {
    const access = resolveAccess(folder, data?.folders.find((entry) => entry.id === folder.id)?.parentId ?? null, fullMap);
    const count = counts.get(folder.id) ?? 0;
    return (
      <div
        key={folder.id}
        className="lb-folder"
        role="button"
        tabIndex={0}
        onClick={() => go({ kind: 'folder', id: folder.id })}
        onKeyDown={(event) => (event.key === 'Enter' && event.target === event.currentTarget ? go({ kind: 'folder', id: folder.id }) : undefined)}
        {...dragSource({ kind: 'folder', id: folder.id })}
        {...dropZone(folder.id)}
      >
        <span className="lb-folder-top">
          <FolderGlyph color={folder.color} size={42} open={dropTarget === folder.id} />
          {itemMenu('folder', folder.id)}
        </span>
        <strong className="lb-folder-name" title={folder.name}>
          {folder.name}
        </strong>
        <span className="lb-folder-foot">
          <small>{count === 0 ? 'Vazia' : count === 1 ? '1 item' : `${count} itens`}</small>
          {showAccess ? <AccessFaces access={access} technicians={techMap} /> : null}
        </span>
      </div>
    );
  }

  function fileCard(file: LibraryFile, list: LibraryFile[]) {
    const access = resolveAccess(file, data?.files.find((entry) => entry.id === file.id)?.folderId ?? null, fullMap);
    const kind = fileKind(file.type);
    const where = shown.flat && file.folderId ? map.get(file.folderId)?.name : null;
    return (
      <article key={file.id} className="lb-file" {...dragSource({ kind: 'file', id: file.id })}>
        <button type="button" className={`lb-thumb is-${kind.tone}`} onClick={() => setPreview({ file, list })} aria-label={`Ver ${file.title}`}>
          {isImage(file) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={file.url} alt="" loading="lazy" decoding="async" draggable={false} />
          ) : (
            <FileGlyph type={file.type} size={34} />
          )}
          <span className="lb-type">{file.type}</span>
        </button>
        <div className="lb-file-body">
          <div className="lb-file-title">
            <strong title={file.title}>{file.title}</strong>
            {itemMenu('file', file.id)}
          </div>
          <div className="lb-file-meta">
            <span className="lb-cat">
              <CategoryDot name={file.category} color={categoryColor(file.category)} />
              {file.category}
            </span>
            {showAccess ? <AccessFaces access={access} technicians={techMap} /> : null}
          </div>
          <small className="lb-file-date">
            {where ? `${where} · ` : ''}
            {brDate(file.updatedAt)}
          </small>
        </div>
      </article>
    );
  }

  function fileRow(file: LibraryFile, list: LibraryFile[]) {
    const access = resolveAccess(file, data?.files.find((entry) => entry.id === file.id)?.folderId ?? null, fullMap);
    return (
      <tr key={file.id} {...dragSource({ kind: 'file', id: file.id })} onClick={() => setPreview({ file, list })}>
        <td>
          <span className="lb-row-name">
            <FileGlyph type={file.type} size={16} />
            <span title={file.title}>{file.title}</span>
          </span>
        </td>
        <td className="lb-col-cat">
          <span className="lb-cat">
            <CategoryDot name={file.category} color={categoryColor(file.category)} />
            {file.category}
          </span>
        </td>
        {showAccess ? (
          <td className="lb-col-access">
            <AccessFaces access={access} technicians={techMap} />
          </td>
        ) : null}
        <td className="lb-col-date">{brDate(file.updatedAt)}</td>
        <td className="lb-col-size">{fileSize(file.size)}</td>
        <td className="lb-col-menu" onClick={(event) => event.stopPropagation()}>
          {itemMenu('file', file.id)}
        </td>
      </tr>
    );
  }

  // ---------- page

  const totalFiles = view.files.length;
  const totalFolders = view.folders.length;
  const heading = !data
    ? 'Carregando…'
    : totalFiles === 0 && totalFolders === 0
      ? mode === 'admin'
        ? 'Nenhum arquivo ainda.'
        : 'Nenhum documento liberado para você ainda.'
      : `${totalFiles === 1 ? '1 arquivo' : `${totalFiles} arquivos`}${totalFolders ? ` em ${totalFolders === 1 ? '1 pasta' : `${totalFolders} pastas`}` : ''}.`;
  const viewingAs = viewAs ? techMap.get(viewAs)?.name : null;
  const placeTitle = searching ? 'Resultado da busca' : place.kind === 'recent' ? 'Recentes' : place.kind === 'trash' ? 'Lixeira' : path.at(-1)?.name ?? 'Biblioteca';

  return (
    <div className="mg-dashboard lb">
      <header className="mg-page-heading">
        <div>
          <div className="mg-eyebrow">
            <span /> BASE DE CONHECIMENTO
          </div>
          <h1>
            Biblioteca<span>.</span>
          </h1>
          <p>{heading}</p>
        </div>
        {isAdmin ? (
          <div className="mg-header-actions lb-header-actions">
            <TutorialVideoButton page="biblioteca" />
            <button type="button" className="mg-button" onClick={() => setCategoriesOpen(true)}>
              <Tags size={16} /> Categorias
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="mg-button mg-button-dark" disabled={Boolean(viewAs)}>
                  <Plus size={17} /> Novo
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => setFolderDialog({ folder: null, parentId: currentFolderId })}>
                  <FolderPlus size={16} /> Nova pasta
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <UploadCloud size={16} /> Enviar arquivos
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                openFiles(event.target.files, currentFolderId);
                event.target.value = '';
              }}
            />
          </div>
        ) : null}
      </header>

      {error ? (
        <div className="lb-alert" role="alert">
          {error}
          <button type="button" className="lb-icon-btn" aria-label="Fechar" onClick={() => setError('')}>
            <X size={15} />
          </button>
        </div>
      ) : null}

      <div className="lb-shell">
        {/* ---------- side rail */}
        <aside className="lb-rail" aria-label="Navegação da biblioteca">
          <nav className="lb-nav">
            <button type="button" className={place.kind === 'folder' && !currentFolderId && !searching ? 'is-on' : ''} onClick={() => go({ kind: 'folder', id: null })} {...dropZone(null)}>
              <Home size={17} /> Todos os arquivos
            </button>
            <button type="button" className={place.kind === 'recent' && !searching ? 'is-on' : ''} onClick={() => go({ kind: 'recent' })}>
              <Clock3 size={17} /> Recentes
            </button>
            {isAdmin ? (
              <button type="button" className={place.kind === 'trash' ? 'is-on' : ''} onClick={() => go({ kind: 'trash' })}>
                <Trash2 size={17} /> Lixeira
              </button>
            ) : null}
          </nav>

          {tree.length ? (
            <div className="lb-tree">
              <p className="lb-rail-title">Pastas</p>
              <ul>
                {tree.map(({ folder, depth }) => (
                  <li key={folder.id}>
                    <button
                      type="button"
                      className={currentFolderId === folder.id && place.kind === 'folder' && !searching ? 'is-on' : ''}
                      style={{ paddingLeft: 10 + depth * 16 }}
                      onClick={() => go({ kind: 'folder', id: folder.id })}
                      {...dropZone(folder.id)}
                    >
                      <FolderGlyph color={folder.color} size={19} />
                      <span>{folder.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {isAdmin && technicians.length ? (
            <div className="lb-viewas">
              <p className="lb-rail-title">
                Ver como
                <HelpDot label="Ver como" text={'Mostra a biblioteca exatamente como um técnico vê: só as pastas e os arquivos liberados para ele.\n\nNada muda enquanto você olha.'} />
              </p>
              <select className="lb-input is-compact" value={viewAs} onChange={(event) => setViewAs(event.target.value)} aria-label="Ver como">
                <option value="">Administrador (tudo)</option>
                {technicians
                  .filter((technician) => technician.active)
                  .map((technician) => (
                    <option key={technician.id} value={technician.id}>
                      {technician.name}
                    </option>
                  ))}
              </select>
            </div>
          ) : null}
        </aside>

        {/* ---------- canvas */}
        <section className={`lb-canvas${dragFiles ? ' is-dragging' : ''}`} {...pageDrop}>
          {viewingAs ? (
            <div className="lb-viewing">
              <Eye size={16} />
              <span>
                Vendo como <strong>{viewingAs}</strong>
              </span>
              <button type="button" className="lb-link" onClick={() => setViewAs('')}>
                Voltar
              </button>
            </div>
          ) : null}

          <div className="lb-toolbar">
            <nav className="lb-crumbs" aria-label="Caminho">
              {place.kind === 'folder' && !searching ? (
                <>
                  <button type="button" onClick={() => go({ kind: 'folder', id: null })} {...dropZone(null)}>
                    Biblioteca
                  </button>
                  {path.map((folder) => (
                    <span key={folder.id} className="lb-crumb">
                      <ChevronRight size={15} aria-hidden="true" />
                      <button type="button" onClick={() => go({ kind: 'folder', id: folder.id })} aria-current={folder.id === currentFolderId ? 'page' : undefined} {...dropZone(folder.id)}>
                        {folder.name}
                      </button>
                    </span>
                  ))}
                </>
              ) : (
                <strong>{placeTitle}</strong>
              )}
            </nav>
            <div className="lb-tools">
              {place.kind !== 'trash' ? (
              <label className="lb-search">
                <Search size={16} aria-hidden="true" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar na biblioteca" aria-label="Buscar na biblioteca" />
                {query ? (
                  <button type="button" className="lb-icon-btn" aria-label="Limpar busca" onClick={() => setQuery('')}>
                    <X size={14} />
                  </button>
                ) : null}
              </label>
              ) : null}
              {place.kind !== 'trash' ? (
                <>
                  <button
                    type="button"
                    className="lb-tool"
                    onClick={() => setSort(sort === 'recent' ? 'name' : 'recent')}
                    title={sort === 'recent' ? 'Ordenado pelos mais recentes' : 'Ordenado pelo nome'}
                  >
                    <ArrowDownUp size={15} /> {sort === 'recent' ? 'Recentes' : 'Nome'}
                  </button>
                  <div className="lb-layout" role="radiogroup" aria-label="Exibição">
                    <button type="button" role="radio" aria-checked={layout === 'grid'} aria-label="Grade" onClick={() => changeLayout('grid')}>
                      <LayoutGrid size={16} />
                    </button>
                    <button type="button" role="radio" aria-checked={layout === 'list'} aria-label="Lista" onClick={() => changeLayout('list')}>
                      <List size={16} />
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          {place.kind !== 'trash' && placeCategories.length > 1 ? (
            <div className="lb-chip-row lb-filter" role="radiogroup" aria-label="Categoria">
              <button type="button" role="radio" aria-checked={!category} className={`lb-chip${!category ? ' is-on' : ''}`} onClick={() => setCategory(null)}>
                Todas
              </button>
              {placeCategories.map((entry) => (
                <button
                  key={entry.name}
                  type="button"
                  role="radio"
                  aria-checked={category === entry.name}
                  className={`lb-chip${category === entry.name ? ' is-on' : ''}`}
                  onClick={() => setCategory(category === entry.name ? null : entry.name)}
                >
                  <CategoryDot name={entry.name} color={entry.color} />
                  {entry.name}
                  <small>{entry.count}</small>
                </button>
              ))}
            </div>
          ) : null}

          {!data ? (
            <div className="lb-loading">
              <Loader2 className="animate-spin" size={22} />
            </div>
          ) : place.kind === 'trash' && !searching ? (
            <TrashList trash={trash} onRestore={restore} />
          ) : (
            <>
              {shown.folders.length ? (
                <section className="lb-section">
                  {!shown.flat || shown.files.length ? <h2 className="lb-section-title">Pastas</h2> : null}
                  <div className="lb-folders">
                    {shown.folders.map((folder) => (
                      folderTile(folder)
                    ))}
                  </div>
                </section>
              ) : null}

              {shown.files.length ? (
                <section className="lb-section">
                  {shown.folders.length ? <h2 className="lb-section-title">Arquivos</h2> : null}
                  {layout === 'grid' ? (
                    <div className="lb-files">
                      {shown.files.map((file) => (
                        fileCard(file, shown.files)
                      ))}
                    </div>
                  ) : (
                    <div className="lb-table-wrap">
                      <table className="lb-table">
                        <thead>
                          <tr>
                            <th>Nome</th>
                            <th className="lb-col-cat">Categoria</th>
                            {showAccess ? <th className="lb-col-access">Quem vê</th> : null}
                            <th className="lb-col-date">Atualizado</th>
                            <th className="lb-col-size">Tamanho</th>
                            <th className="lb-col-menu" aria-label="Ações" />
                          </tr>
                        </thead>
                        <tbody>
                          {shown.files.map((file) => (
                            fileRow(file, shown.files)
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ) : null}

              {!shown.folders.length && !shown.files.length ? (
                searching ? (
                  <p className="lb-empty-line">Nada encontrado para “{query.trim()}”.</p>
                ) : category ? (
                  <p className="lb-empty-line">Nenhum arquivo de {category} aqui.</p>
                ) : readOnly ? (
                  <p className="lb-empty-line">{place.kind === 'recent' ? 'Nenhum arquivo ainda.' : 'Nada por aqui.'}</p>
                ) : (
                  <div className="lb-dropzone">
                    <FolderGlyph color={path.at(-1)?.color ?? 'violet'} size={64} open />
                    <p>{currentFolderId ? 'Pasta vazia.' : 'Comece criando uma pasta ou enviando arquivos.'}</p>
                    <div className="lb-dropzone-actions">
                      <button type="button" className="lb-btn" onClick={() => setFolderDialog({ folder: null, parentId: currentFolderId })}>
                        <FolderPlus size={16} /> Nova pasta
                      </button>
                      <button type="button" className="lb-btn is-dark" onClick={() => fileInput.current?.click()}>
                        <UploadCloud size={16} /> Enviar arquivos
                      </button>
                    </div>
                    <small>ou arraste arquivos para cá</small>
                  </div>
                )
              ) : null}
            </>
          )}

          {dragFiles ? (
            <div className="lb-drop-overlay" aria-hidden="true">
              <UploadCloud size={30} />
              <strong>Solte para enviar para {path.at(-1)?.name ?? 'Biblioteca'}</strong>
            </div>
          ) : null}
        </section>
      </div>

      {notice ? (
        <div className="lb-toast" role="status">
          {notice}
        </div>
      ) : null}

      <UploadTray jobs={uploads.jobs} onClose={uploads.clear} />

      {/* ---------- dialogs */}
      {uploadFiles && data ? (
        <UploadDialog
          files={uploadFiles.files}
          folderId={uploadFiles.folderId}
          folders={data.folders}
          categories={categories}
          technicians={technicians}
          onClose={() => setUploadFiles(null)}
          onStart={(jobs) => {
            setUploadFiles(null);
            void uploads.start(jobs);
          }}
        />
      ) : null}

      {folderDialog && data ? (
        <FolderDialog
          folder={folderDialog.folder}
          parentId={folderDialog.parentId}
          folders={data.folders}
          technicians={technicians}
          onClose={() => setFolderDialog(null)}
          onSaved={(folder) => {
            setFolderDialog(null);
            setNotice(folderDialog.folder ? 'Pasta salva.' : `Pasta “${folder.name}” criada.`);
            void load();
          }}
        />
      ) : null}

      {fileDialog && data ? (
        <FileDialog
          file={fileDialog}
          folders={data.folders}
          categories={categories}
          technicians={technicians}
          onClose={() => setFileDialog(null)}
          onSaved={(file) => {
            setFileDialog(null);
            setPreview((current) => (current && current.file.id === file.id ? { ...current, file } : current));
            setNotice('Arquivo salvo.');
            void load();
          }}
        />
      ) : null}

      {moveDialog && data ? (
        <MoveDialog
          items={moveDialog.items}
          initialTarget={moveDialog.target}
          folders={data.folders}
          technicians={technicians}
          onClose={() => setMoveDialog(null)}
          onMoved={() => {
            setMoveDialog(null);
            setPreview(null);
            setNotice('Movido.');
            void load();
          }}
        />
      ) : null}

      {categoriesOpen ? <CategoriesDialog categories={categories} onClose={() => setCategoriesOpen(false)} onChanged={load} /> : null}

      {archive ? (
        <Confirm
          title={archive.kind === 'folder' ? `Mover a pasta “${archive.name}” para a lixeira?` : `Mover “${archive.name}” para a lixeira?`}
          description={
            archive.kind === 'folder' && archive.inside
              ? `Vai junto o que está dentro (${archive.inside} ${archive.inside === 1 ? 'item' : 'itens'}). Dá para restaurar pela Lixeira.`
              : 'Some da biblioteca de todos. Dá para restaurar pela Lixeira.'
          }
          action="Mover para a lixeira"
          danger
          onCancel={() => setArchive(null)}
          onConfirm={doArchive}
        />
      ) : null}

      {preview && data ? (
        <PreviewDialog
          file={preview.file}
          files={preview.list}
          folders={data.folders}
          categories={categories}
          technicians={techMap}
          canEdit={!readOnly}
          showAccess={showAccess}
          onOpen={(file) => setPreview({ file, list: preview.list })}
          onClose={() => setPreview(null)}
          onEdit={() => setFileDialog(preview.file)}
          onMove={() => {
            const item = moveItemOf({ kind: 'file', id: preview.file.id });
            if (item) setMoveDialog({ items: [item] });
          }}
          onArchive={() => askArchive('file', preview.file.id)}
        />
      ) : null}
    </div>
  );
}

/** What is in the trash: what was put there on its own (a folder brings back what went with it). */
function TrashList({ trash, onRestore }: { trash: Trash | null; onRestore: (kind: 'folder' | 'file', id: string, name: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!trash) {
    return (
      <div className="lb-loading">
        <Loader2 className="animate-spin" size={22} />
      </div>
    );
  }
  const archivedFolders = new Map(trash.folders.map((folder) => [folder.id, folder]));
  // Hidden: what went to the trash inside a folder (same moment) — restoring the folder brings it back.
  const wentWith = (parentId: string | null, deletedAt: string) => Boolean(parentId && archivedFolders.get(parentId)?.deletedAt === deletedAt);
  const folders = trash.folders.filter((folder) => !wentWith(folder.parentId, folder.deletedAt));
  const files = trash.files.filter((file) => !wentWith(file.folderId, file.deletedAt));
  const inside = (folder: { id: string; deletedAt: string }) =>
    trash.files.filter((file) => file.deletedAt === folder.deletedAt && file.folderId && (file.folderId === folder.id || descendantOf(file.folderId, folder.id))).length +
    trash.folders.filter((entry) => entry.id !== folder.id && entry.deletedAt === folder.deletedAt && descendantOf(entry.id, folder.id)).length;
  function descendantOf(id: string, ancestor: string): boolean {
    const seen = new Set<string>();
    let current = archivedFolders.get(id)?.parentId ?? null;
    while (current && !seen.has(current)) {
      if (current === ancestor) return true;
      seen.add(current);
      current = archivedFolders.get(current)?.parentId ?? null;
    }
    return id === ancestor;
  }

  if (!folders.length && !files.length) return <p className="lb-empty-line">A lixeira está vazia.</p>;
  const rows = [
    ...folders.map((folder) => ({ kind: 'folder' as const, id: folder.id, name: folder.name, deletedAt: folder.deletedAt, color: folder.color, type: '', detail: (() => { const n = inside(folder); return n ? `Pasta com ${n} ${n === 1 ? 'item' : 'itens'}` : 'Pasta vazia'; })() })),
    ...files.map((file) => ({ kind: 'file' as const, id: file.id, name: file.title, deletedAt: file.deletedAt, color: '', type: file.type, detail: file.category })),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  return (
    <ul className="lb-trash">
      {rows.map((row) => (
        <li key={`${row.kind}-${row.id}`}>
          {row.kind === 'folder' ? <FolderGlyph color={row.color} size={26} /> : <FileGlyph type={row.type} size={17} />}
          <span className="lb-trash-name">
            <strong>{row.name}</strong>
            <small>
              {row.detail} · na lixeira desde {brDate(row.deletedAt)}
            </small>
          </span>
          <button
            type="button"
            className="lb-btn"
            disabled={busy === row.id}
            onClick={async () => {
              setBusy(row.id);
              await onRestore(row.kind, row.id, row.name);
              setBusy(null);
            }}
          >
            {busy === row.id ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />} Restaurar
          </button>
        </li>
      ))}
    </ul>
  );
}
