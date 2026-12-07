'use client';

import { VideoModalButton } from '@/components/parts/admin/tab-video';
import { TUTORIAL_FILES } from '@/lib/tutorial-files';

/**
 * One tutorial per screen of the company's system. Keys are the page names used in `<TutorialVideoButton page="..." />`.
 * A video is either on YouTube (unlisted, `id` here) or in our own Blob store (`lib/tutorial-files.ts`, served by
 * `/api/tutorials/[page]`); a screen with neither shows no button. The series and how it is produced are in the
 * owner's tutoriais-do-sistema folder.
 */
const TUTORIAL_VIDEOS: Record<string, { id?: string; title: string }> = {
  operacao: { id: 'dzch-UwNkJw', title: 'Operação' },
  'dashboard-gerencial': { id: '0Ad_Emf0nAo', title: 'Dashboard Gerencial' },
  servicos: { id: 'w0BB3S8XvcA', title: 'Serviços' },
  biblioteca: { title: 'Biblioteca' },
};

/** The "Vídeo tutorial" button for the title bar of a screen. Renders nothing while that screen has no video. */
export function TutorialVideoButton({ page }: { page: string }) {
  const video = TUTORIAL_VIDEOS[page];
  const file = TUTORIAL_FILES[page] ? `/api/tutorials/${page}` : undefined;
  if (!video || (!video.id && !file)) return null;
  return (
    <VideoModalButton
      title={`Como usar ${video.title}`}
      description={`Vídeo que mostra, passo a passo, como usar a tela ${video.title}.`}
      desktop={video.id}
      file={file}
    />
  );
}
