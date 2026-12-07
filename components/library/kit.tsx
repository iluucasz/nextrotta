'use client';

// Small pieces of the Biblioteca: the folder drawing, the file icon by type, the faces of who sees an item.
import { FileArchive, FileImage, FileSpreadsheet, FileText, FileVideo, File as FileIcon, Globe2, Lock, Presentation } from 'lucide-react';
import type { LibraryFile, LibraryFolder, ResolvedAccess } from '@/lib/library/access';
import { libraryColor } from '@/lib/library/palette';

export type Technician = { id: string; name: string; qra: string | null; active: boolean };
export type Category = { name: string; color: string | null; count: number };
export type LibraryData = {
  viewer: 'admin' | 'technician';
  folders: LibraryFolder[];
  files: LibraryFile[];
  categories: Array<{ name: string; color: string }>;
  technicians: Technician[];
};

/** fetch with JSON in and out; a failure becomes an Error with the API's message. */
export async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Não foi possível concluir. Tente de novo.');
  return data as T;
}

export const brDate = (value: string) =>
  value ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value)) : '—';

export function fileSize(bytes: number | null): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || '?';

const IMAGE = ['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP'];
export const isImage = (file: Pick<LibraryFile, 'type'>) => IMAGE.includes(file.type.toUpperCase());
export const isPdf = (file: Pick<LibraryFile, 'type'>) => file.type.toUpperCase() === 'PDF';

/** The kind of a file, for its icon and tint. */
export function fileKind(type: string): { icon: typeof FileIcon; tone: string; label: string } {
  const t = type.toUpperCase();
  if (t === 'PDF') return { icon: FileText, tone: 'pdf', label: 'PDF' };
  if (IMAGE.includes(t) || t === 'HEIC' || t === 'SVG') return { icon: FileImage, tone: 'image', label: 'Imagem' };
  if (['XLS', 'XLSX', 'CSV', 'ODS'].includes(t)) return { icon: FileSpreadsheet, tone: 'sheet', label: 'Planilha' };
  if (['DOC', 'DOCX', 'ODT', 'TXT', 'RTF'].includes(t)) return { icon: FileText, tone: 'doc', label: 'Documento' };
  if (['PPT', 'PPTX', 'ODP', 'KEY'].includes(t)) return { icon: Presentation, tone: 'slide', label: 'Apresentação' };
  if (['MP4', 'MOV', 'AVI', 'WEBM'].includes(t)) return { icon: FileVideo, tone: 'video', label: 'Vídeo' };
  if (['ZIP', 'RAR', '7Z'].includes(t)) return { icon: FileArchive, tone: 'zip', label: 'Compactado' };
  return { icon: FileIcon, tone: 'other', label: t || 'Arquivo' };
}

/** A folder drawn as a folder (tab and body), in its color. */
export function FolderGlyph({ color, size = 44, open = false }: { color: string; size?: number; open?: boolean }) {
  const tone = libraryColor(color);
  return (
    <svg width={size} height={(size * 34) / 44} viewBox="0 0 44 34" aria-hidden="true" className="lb-folder-glyph">
      <path d="M3 6.5A3.5 3.5 0 0 1 6.5 3h9.6a3.5 3.5 0 0 1 2.6 1.15l2.4 2.6h16.4A3.5 3.5 0 0 1 41 10.25V12H3z" fill={tone.ink} opacity="0.55" />
      <rect x="3" y={open ? 11 : 9} width="38" height={open ? 21 : 23} rx="3.5" fill={tone.ink} />
      <rect x="3" y={open ? 11 : 9} width="38" height="3" rx="1.5" fill="#fff" opacity="0.18" />
    </svg>
  );
}

export function FileGlyph({ type, size = 20 }: { type: string; size?: number }) {
  const kind = fileKind(type);
  const Icon = kind.icon;
  return (
    <span className={`lb-file-glyph is-${kind.tone}`} aria-hidden="true">
      <Icon size={size} />
    </span>
  );
}

export function CategoryDot({ name, color }: { name: string; color: string | null | undefined }) {
  return <i className="lb-dot" style={{ background: libraryColor(color, name).ink }} aria-hidden="true" />;
}

/** Who sees an item, as faces (technicians), a globe (the whole team) or a lock (admins only). */
export function AccessFaces({ access, technicians, max = 3 }: { access: ResolvedAccess; technicians: Map<string, Technician>; max?: number }) {
  if (access.audience === 'Global') {
    return (
      <span className="lb-access is-all" title="Toda a equipe">
        <Globe2 size={14} /> Equipe
      </span>
    );
  }
  if (access.audience === 'Administrativo') {
    return (
      <span className="lb-access is-admins" title="Só administradores">
        <Lock size={13} /> Admins
      </span>
    );
  }
  const people = access.sharedWith.map((id) => technicians.get(id)?.name ?? 'Técnico removido');
  const shown = people.slice(0, max);
  return (
    <span className="lb-faces" title={people.join(', ')}>
      {shown.map((name, index) => (
        <span key={`${name}-${index}`} className="lb-face">
          {initials(name)}
        </span>
      ))}
      {people.length > max ? <span className="lb-face is-more">+{people.length - max}</span> : null}
    </span>
  );
}
