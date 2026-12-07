'use client';

// A file opened: the preview on the left, what it is and who sees it on the right, arrows to the next one.
import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FolderInput, Pencil, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { accessLabel, folderMap, folderPath, resolveAccess, type LibraryFile, type LibraryFolder } from '@/lib/library/access';
import { AccessFaces, brDate, CategoryDot, FileGlyph, fileKind, fileSize, isImage, isPdf, type Category, type Technician } from './kit';

export function PreviewDialog({
  file,
  files,
  folders,
  categories,
  technicians,
  canEdit,
  showAccess,
  onOpen,
  onClose,
  onEdit,
  onMove,
  onArchive,
}: {
  file: LibraryFile;
  /** The list it was opened from, for the arrows. */
  files: LibraryFile[];
  folders: LibraryFolder[];
  categories: Category[];
  technicians: Map<string, Technician>;
  canEdit: boolean;
  showAccess: boolean;
  onOpen: (file: LibraryFile) => void;
  onClose: () => void;
  onEdit: () => void;
  onMove: () => void;
  onArchive: () => void;
}) {
  const index = files.findIndex((entry) => entry.id === file.id);
  const previous = index > 0 ? files[index - 1] : null;
  const next = index >= 0 && index < files.length - 1 ? files[index + 1] : null;
  const map = folderMap(folders);
  const access = resolveAccess(file, file.folderId, map);
  const path = folderPath(file.folderId, map);
  const category = categories.find((entry) => entry.name.toLocaleLowerCase('pt-BR') === file.category.toLocaleLowerCase('pt-BR'));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === 'ArrowLeft' && previous) onOpen(previous);
      if (event.key === 'ArrowRight' && next) onOpen(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next, onOpen]);

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="lb-preview gap-0 overflow-hidden p-0 sm:max-w-6xl">
        <div className="lb-preview-stage">
          {isImage(file) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={file.id} src={file.url} alt={file.title} />
          ) : isPdf(file) ? (
            <iframe key={file.id} src={`${file.url}#toolbar=1&view=FitH`} title={file.title} />
          ) : (
            <div className="lb-preview-none">
              <FileGlyph type={file.type} size={40} />
              <p>{fileKind(file.type).label} sem prévia</p>
              <a className="lb-btn is-dark" href={`${file.url}?download=1`}>
                <Download size={16} /> Baixar
              </a>
            </div>
          )}
          {previous ? (
            <button type="button" className="lb-preview-nav is-prev" aria-label="Anterior" onClick={() => onOpen(previous)}>
              <ChevronLeft size={22} />
            </button>
          ) : null}
          {next ? (
            <button type="button" className="lb-preview-nav is-next" aria-label="Próximo" onClick={() => onOpen(next)}>
              <ChevronRight size={22} />
            </button>
          ) : null}
        </div>

        <aside className="lb-preview-side">
          <div className="lb-preview-title">
            <FileGlyph type={file.type} size={18} />
            <DialogTitle className="text-lg font-semibold leading-snug">{file.title}</DialogTitle>
          </div>
          <DialogDescription className="sr-only">Detalhes do arquivo</DialogDescription>

          <dl className="lb-facts">
            {showAccess ? (
            <div>
              <dt>Quem vê</dt>
              <dd className="lb-facts-access">
                <AccessFaces access={access} technicians={technicians} max={4} />
                <span>{accessLabel(access, (id) => technicians.get(id)?.name)}</span>
                {access.inheritedFrom ? <small>pela pasta {map.get(access.inheritedFrom)?.name}</small> : null}
              </dd>
            </div>
            ) : null}
            <div>
              <dt>Categoria</dt>
              <dd>
                <CategoryDot name={file.category} color={category?.color} /> {file.category}
              </dd>
            </div>
            <div>
              <dt>Pasta</dt>
              <dd>{path.length ? path.map((folder) => folder.name).join(' / ') : 'Biblioteca'}</dd>
            </div>
            <div>
              <dt>Atualizado</dt>
              <dd>{brDate(file.updatedAt)}</dd>
            </div>
            <div>
              <dt>Tamanho</dt>
              <dd>
                {fileSize(file.size)} ({file.type})
              </dd>
            </div>
            {file.uploadedBy ? (
              <div>
                <dt>Enviado por</dt>
                <dd className="lb-break">{file.uploadedBy}</dd>
              </div>
            ) : null}
          </dl>

          <div className="lb-preview-actions">
            <a className="lb-btn is-dark" href={`${file.url}?download=1`}>
              <Download size={16} /> Baixar
            </a>
            <a className="lb-btn" href={file.url} target="_blank" rel="noreferrer">
              <ExternalLink size={16} /> Abrir em outra aba
            </a>
            {canEdit ? (
              <>
                <button type="button" className="lb-btn" onClick={onEdit}>
                  <Pencil size={16} /> Editar
                </button>
                <button type="button" className="lb-btn" onClick={onMove}>
                  <FolderInput size={16} /> Mover
                </button>
                <button type="button" className="lb-btn is-danger" onClick={onArchive}>
                  <Trash2 size={16} /> Mover para a lixeira
                </button>
              </>
            ) : null}
          </div>
          {files.length > 1 && index >= 0 ? <p className="lb-quiet lb-preview-count">{index + 1} de {files.length}</p> : null}
        </aside>
      </DialogContent>
    </Dialog>
  );
}
