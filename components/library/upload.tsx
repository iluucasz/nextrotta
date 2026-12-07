'use client';

// Sending files: the dialog that asks where they go and who sees them, and the tray that shows them going up.
import { useCallback, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Loader2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MODAL_BODY_CLASS, MODAL_FOOTER_CLASS, MODAL_HEADER_CLASS, MODAL_TITLE_CLASS, ModalNotice, ModalSection } from '@/components/modal-kit';
import type { LibraryFolder } from '@/lib/library/access';
import { guessTechnician } from '@/lib/library/match';
import { AccessPicker, type AccessValue } from './access-picker';
import { CategoryField, FIELD, folderTree, inheritedLabel } from './dialogs';
import { FileGlyph, fileSize, type Category, type Technician } from './kit';

/** The most a request may carry on the hosting (4.5 MB), with room for the form around the file. */
export const MAX_UPLOAD_BYTES = 4.4 * 1024 * 1024;

export type UploadJob = {
  key: string;
  file: File;
  folderId: string | null;
  category: string;
  audience: string;
  sharedWith: string[];
  status: 'waiting' | 'sending' | 'done' | 'error';
  progress: number;
  error?: string;
};

const extensionOf = (name: string) => (name.includes('.') ? name.split('.').pop() ?? '' : '');

export function UploadDialog({
  files,
  folderId,
  folders,
  categories,
  technicians,
  onClose,
  onStart,
}: {
  files: File[];
  folderId: string | null;
  folders: LibraryFolder[];
  categories: Category[];
  technicians: Technician[];
  onClose: () => void;
  onStart: (jobs: UploadJob[]) => void;
}) {
  const active = useMemo(() => technicians.filter((technician) => technician.active), [technicians]);
  const byId = useMemo(() => new Map(technicians.map((technician) => [technician.id, technician])), [technicians]);
  const [list, setList] = useState(files);
  const [target, setTarget] = useState<string | null>(folderId);
  const [category, setCategory] = useState('');
  const [access, setAccess] = useState<AccessValue>({ audience: 'Pasta', sharedWith: [] });
  // "Cada arquivo para um técnico": a guess from each file name, changeable before sending.
  const [owners, setOwners] = useState<Record<string, string>>(() =>
    Object.fromEntries(files.map((file) => [file.name, guessTechnician(file.name, active) ?? ''])),
  );
  const [error, setError] = useState('');
  const tree = useMemo(() => folderTree(folders), [folders]);
  const tooBig = list.filter((file) => file.size > MAX_UPLOAD_BYTES);
  const sendable = list.filter((file) => file.size <= MAX_UPLOAD_BYTES);
  const each = access.audience === 'Each';

  function send() {
    if (!sendable.length) return setError('Nenhum arquivo para enviar.');
    if (access.audience === 'Individual' && !access.sharedWith.length) return setError('Marque ao menos um técnico.');
    if (each && sendable.some((file) => !owners[file.name])) return setError('Escolha o técnico de cada arquivo.');
    onStart(
      sendable.map((file, index) => ({
        key: `${Date.now()}-${index}-${file.name}`,
        file,
        folderId: target,
        category,
        audience: each ? 'Individual' : access.audience,
        sharedWith: each ? [owners[file.name]] : access.audience === 'Individual' ? access.sharedWith : [],
        status: 'waiting',
        progress: 0,
      })),
    );
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className={MODAL_HEADER_CLASS}>
          <DialogTitle className={MODAL_TITLE_CLASS}>{list.length === 1 ? 'Enviar 1 arquivo' : `Enviar ${list.length} arquivos`}</DialogTitle>
          <DialogDescription className="sr-only">Onde os arquivos ficam e quem vê.</DialogDescription>
        </DialogHeader>
        <div className={`${MODAL_BODY_CLASS} lb-modal space-y-6`}>
          <ul className="lb-upload-list">
            {list.map((file) => {
              const big = file.size > MAX_UPLOAD_BYTES;
              return (
                <li key={file.name} className={big ? 'is-bad' : ''}>
                  <FileGlyph type={extensionOf(file.name)} size={17} />
                  <span className="lb-upload-name">
                    <strong title={file.name}>{file.name}</strong>
                    <small>{big ? 'Passa de 4,4 MB: diminua e envie de novo' : fileSize(file.size)}</small>
                  </span>
                  {each && !big ? (
                    <select
                      className={`${FIELD} is-compact${owners[file.name] ? '' : ' is-empty'}`}
                      value={owners[file.name] ?? ''}
                      aria-label={`Técnico de ${file.name}`}
                      onChange={(event) => setOwners((current) => ({ ...current, [file.name]: event.target.value }))}
                    >
                      <option value="">Escolher técnico</option>
                      {active.map((technician) => (
                        <option key={technician.id} value={technician.id}>
                          {technician.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {list.length > 1 ? (
                    <button type="button" className="lb-icon-btn" aria-label={`Tirar ${file.name}`} onClick={() => setList((current) => current.filter((entry) => entry !== file))}>
                      <X size={15} />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <div className="lb-upload-grid">
            <ModalSection title="Pasta">
              <select className={FIELD} value={target ?? ''} onChange={(event) => setTarget(event.target.value || null)} aria-label="Pasta">
                <option value="">Biblioteca (início)</option>
                {tree.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {`${' '.repeat(depth)}${folder.name}`}
                  </option>
                ))}
              </select>
            </ModalSection>
            <ModalSection title="Categoria">
              <CategoryField value={category} onChange={setCategory} categories={categories} />
            </ModalSection>
          </div>

          <ModalSection title="Quem vê">
            <AccessPicker value={access} onChange={setAccess} technicians={technicians} inheritLabel={inheritedLabel(target, folders, byId)} allowEach={technicians.length > 0} />
          </ModalSection>

          {tooBig.length ? <ModalNotice tone="warning">{tooBig.length === 1 ? '1 arquivo é grande demais e fica de fora.' : `${tooBig.length} arquivos são grandes demais e ficam de fora.`}</ModalNotice> : null}
          {error ? <ModalNotice tone="error">{error}</ModalNotice> : null}
        </div>
        <DialogFooter className={MODAL_FOOTER_CLASS}>
          <button type="button" className="lb-btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="lb-btn is-dark" onClick={send} disabled={!sendable.length}>
            {sendable.length === 1 ? 'Enviar' : `Enviar ${sendable.length}`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function sendOne(job: UploadJob, onProgress: (value: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', job.file);
    form.append('title', job.file.name.replace(/\.[^/.]+$/, ''));
    form.append('category', job.category);
    form.append('audience', job.audience);
    form.append('shared_with', JSON.stringify(job.sharedWith));
    if (job.folderId) form.append('folder_id', job.folderId);
    const request = new XMLHttpRequest();
    request.open('POST', '/api/documents');
    request.upload.onprogress = (event) => (event.lengthComputable ? onProgress(event.loaded / event.total) : undefined);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) return resolve();
      let message = request.status === 413 ? 'Arquivo grande demais.' : 'Não foi possível enviar.';
      try {
        message = JSON.parse(request.responseText).error || message;
      } catch {
        // keep the plain message
      }
      reject(new Error(message));
    };
    request.onerror = () => reject(new Error('Sem conexão. Tente de novo.'));
    request.send(form);
  });
}

/** The queue: one file at a time (each is its own request), then `onDone` once the batch ends. */
export function useUploads(onDone: () => void) {
  const queue = useRef<UploadJob[]>([]);
  const running = useRef(false);
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const sync = () => setJobs([...queue.current]);
  const patch = (key: string, change: Partial<UploadJob>) => {
    queue.current = queue.current.map((job) => (job.key === key ? { ...job, ...change } : job));
    sync();
  };

  const start = useCallback(
    async (batch: UploadJob[]) => {
      queue.current = [...queue.current.filter((job) => job.status !== 'done'), ...batch];
      sync();
      if (running.current) return;
      running.current = true;
      // Work through whatever is waiting, including what is added while sending.
      for (let job = queue.current.find((entry) => entry.status === 'waiting'); job; job = queue.current.find((entry) => entry.status === 'waiting')) {
        const key = job.key;
        patch(key, { status: 'sending', progress: 0 });
        try {
          await sendOne(job, (progress) => patch(key, { progress }));
          patch(key, { status: 'done', progress: 1 });
        } catch (failure) {
          patch(key, { status: 'error', error: failure instanceof Error ? failure.message : 'Não foi possível enviar.' });
        }
      }
      running.current = false;
      onDone();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onDone],
  );

  const clear = useCallback(() => {
    queue.current = queue.current.filter((job) => job.status === 'sending' || job.status === 'waiting');
    sync();
  }, []);

  return { jobs, start, clear };
}

export function UploadTray({ jobs, onClose }: { jobs: UploadJob[]; onClose: () => void }) {
  const [open, setOpen] = useState(true);
  if (!jobs.length) return null;
  const done = jobs.filter((job) => job.status === 'done').length;
  const failed = jobs.filter((job) => job.status === 'error').length;
  const busy = jobs.some((job) => job.status === 'sending' || job.status === 'waiting');
  const title = busy ? `Enviando ${done + failed + 1} de ${jobs.length}` : failed ? `${failed} não ${failed === 1 ? 'foi enviado' : 'foram enviados'}` : `${done} ${done === 1 ? 'arquivo enviado' : 'arquivos enviados'}`;

  return (
    <aside className="lb-tray" aria-live="polite">
      <header>
        <strong>{title}</strong>
        <button type="button" className="lb-icon-btn" aria-label={open ? 'Recolher' : 'Abrir'} onClick={() => setOpen(!open)}>
          <ChevronDown size={16} style={{ transform: open ? undefined : 'rotate(180deg)' }} />
        </button>
        {!busy ? (
          <button type="button" className="lb-icon-btn" aria-label="Fechar" onClick={onClose}>
            <X size={16} />
          </button>
        ) : null}
      </header>
      {open ? (
        <ul>
          {jobs.map((job) => (
            <li key={job.key}>
              <FileGlyph type={extensionOf(job.file.name)} size={15} />
              <span className="lb-tray-name">
                <span title={job.file.name}>{job.file.name}</span>
                {job.status === 'sending' ? (
                  <i className="lb-tray-bar">
                    <b style={{ width: `${Math.round(job.progress * 100)}%` }} />
                  </i>
                ) : null}
                {job.status === 'error' ? <small>{job.error}</small> : null}
              </span>
              {job.status === 'done' ? <CheckCircle2 size={17} className="lb-ok" /> : null}
              {job.status === 'error' ? <AlertCircle size={17} className="lb-bad" /> : null}
              {job.status === 'sending' ? <Loader2 size={16} className="animate-spin" /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </aside>
  );
}
